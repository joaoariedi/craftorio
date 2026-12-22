// #913 acceptance (written before the code): with Accounts v2 on, the Oracle, the Product Owner and the refactor ranking
// run on an account of the owner's distribution, respect the limits before each call, go to another account at a
// provider's usage limit and are recorded in the accounts ledger.
// Seams: the service's channels (oracle:ask, po:ask, refactor:prioritize), the functions that are one call each
// (askSplitFiles, proposeCommit, planPrioritized, the Oracle's oneTurn, questionTurn and wake), <workspace>/accounts/ (ledger.jsonl, runs.json, the state) and
// the Oracle's own files. No model is called: providers.runTurn, the system boundary, is replaced, or the CLI is
// test/fixtures/fake-claude-account.js.
// What the issue leaves open and this file pins:
// - the call gets its account as `accountEnv`, the account's folder in the CLI's variable;
// - a refusal's text has the next attempt as HH:MM in the owner's time zone, or "not known" / "unknown";
// - with every account at its limit during one question, the text has the earliest of their times.
// Settings' list of before has only a disabled account here, so a caller that still reads it fails.
require('../../domains/run').useRunComposition();
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { recordCall } = require('../../domains/accounts/ledger');
const { updateBalance } = require('../../domains/accounts/limits');
const { readConfig, readState, writeConfig, writeState } = require('../../domains/accounts/store');
const { createOracle } = require('../../domains/oracle/oracle');
const { askSplitFiles } = require('../../domains/po/po-split-files');
const { planPrioritized, proposeCommit } = require('../../domains/po/product-owner');
const { rankProject } = require('../../domains/refactor/refactor-priority');
const { PROVIDERS } = require('../../domains/workflow/workflow-builder');
const { writeSettings } = require('../../domains/workspace/settings');
const providers = require('../../engine/providers');
const { allowRealRuns, makeService, roadmapProject } = require('../service/helpers');

const SKILLS = path.join(__dirname, '..', '..', '..', '..', 'skills');
const FAKE = path.join(__dirname, '..', 'fixtures', 'fake-claude-account.js');
const MODEL = 'claude-opus-5-5';
const HOUR = 3600e3;
const TIMEOUT = { timeout: 60000 };
const inMs = (ms) => new Date(Date.now() + ms).toISOString();
// a provider states its reset in whole seconds
const inSeconds = (ms) => new Date(Math.floor((Date.now() + ms) / 1000) * 1000).toISOString();
const localTime = (iso) => new Date(Date.parse(iso) - 3 * HOUR).toISOString().slice(11, 16); // America/Sao_Paulo, UTC-3
const NOT_KNOWN = /not known|unknown/i;

// ---- The replaced CLI ------------------------------------------------------------------------------------------------

let sessions = 0;
const spawned = (o) => {
  o.onItem?.({ kind: 'spawn', command: 'node', args: [], cwd: o.cwd, env: [] });
  o.onSpawn?.({ pid: 2 ** 30, shim: false }); // a pid no process has
};
const failure = (message, partial = null) => Object.assign(new Error(message), partial ? { partial: { usage: null, costUsd: null, modelCalls: 0, ...partial } } : {});
const limitMessage = (until) => `Claude returned an error: success Claude AI usage limit reached|${Date.parse(until) / 1000}`;

// → cli.calls: the options of each runTurn; cli.reply(options): the next results, or what it throws;
// cli.fields: the JSON of the answers, one object that every caller accepts; cli.answer(fields): a result
function fakeCli(t) {
  const real = providers.runTurn;
  const cli = {
    calls: [],
    fields: { summary: 'Fine.', groups: [], conflicts: [], enrich: [], paths: ['src/a.js'], reason: 'It moved.', ranking: [] },
    answer: (fields = {}) => ({
      text: `All good.\n\`\`\`json\n${JSON.stringify(cli.fields)}\n\`\`\``,
      usage: { input: 100, output: 10, cache_read: 5, cache_write: 3, reasoning: 7 }, costUsd: 1, providerSessionId: `cli-${++sessions}`, exitCode: 0, ...fields,
    }),
    reply: () => cli.answer(),
  };
  providers.runTurn = async (o) => { cli.calls.push(o); spawned(o); return cli.reply(o); };
  t.after(() => { providers.runTurn = real; });
  return cli;
}

// a conversation's session keeps its id while it is resumed
const keepSessions = (s) => { s.cli.reply = (o) => s.cli.answer({ providerSessionId: o.providerSessionId || `session-${s.cli.calls.length}` }); };

// ---- Workspace --------------------------------------------------------------------------------------------------------

const readings = (usedPercent) => Object.fromEntries([['five-hour', 2 * HOUR], ['weekly', 48 * HOUR]]
  .map(([name, left]) => [name, { reading: { usedPercent, readAt: inMs(0), end: inMs(/** @type {number} */ (left)), noLimit: false } }]));
const readLines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

// The service on a workspace with two Claude subscriptions, acc-1 and acc-2 in this order, both with room left.
// oldEnabled: Settings' list of before has an enabled account; replaced: providers.runTurn is the fake;
// simulationOnly: CRAFTORIO_SIMULATION_ONLY stays on
async function setup(t, { on = true, oldEnabled = false, replaced = true, simulationOnly = false, strategy = 'priority' } = {}) {
  const { service, api } = makeService(t);
  const ws = service.workspace();
  const cli = replaced ? fakeCli(t) : null;
  if (!simulationOnly) allowRealRuns(t, api);
  // a command every machine has: the callers look for it before the call
  const { command, args } = PROVIDERS.claude;
  PROVIDERS.claude.command = process.execPath;
  t.after(() => { Object.assign(PROVIDERS.claude, { command, args }); });

  const dirs = Object.fromEntries(['acc-1', 'acc-2', 'old'].map((id) => [id, path.join(ws.root, 'profiles', id)]));
  for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true });
  const price = { input: 5, output: 25, cache_read: 0.5 }; // an API account only takes a model with a price
  const settings = (patch) => writeSettings(ws, patch);
  settings({
    accountsV2: on, accountsAlternating: strategy === 'alternating', timeZone: 'America/Sao_Paulo', prices: { [MODEL]: price },
    oracle: { dailyBudgetUsd: 1000 }, providers: { claude: { accounts: [{ name: 'First', dir: dirs.old, enabled: oldEnabled }] } },
  });
  const change = (patch) => writeConfig(ws, patch, { revision: readConfig(ws).revision });
  const list = [['acc-1', 'First'], ['acc-2', 'Second']].map(([id, name]) => ({ id, name, provider: 'claude', type: 'subscription', dir: dirs[id] }));
  await change({ accounts: list, order: ['acc-1', 'acc-2'], strategy, policy: 'subscriptions-and-api', importedAt: inMs(0) });
  const state = (byId = {}) => writeState(ws, /** @type {any} */ ({
    accounts: Object.fromEntries(['acc-1', 'acc-2'].map((id) => [id, { windows: readings(10), ...byId[id] }])),
  }), { revision: readState(ws).revision });
  await state();

  const accounts = path.join(ws.root, 'accounts');
  const oracleDir = path.join(ws.root, 'oracle');
  return {
    api, change, cli, dirs, list, oracleDir, settings, state, t, ws,
    lines: () => readLines(path.join(accounts, 'ledger.jsonl')),
    runsFile: path.join(accounts, 'runs.json'),
    entries: () => { try { return JSON.parse(fs.readFileSync(path.join(accounts, 'runs.json'), 'utf8')).runs; } catch { return []; } },
    stateOf: (id) => readState(ws).accounts[id],
    oracleState: path.join(oracleDir, 'state.json'),
    changeAccount: (id, fields) => change({ accounts: readConfig(ws).accounts.map((a) => (a.id === id ? { ...a, ...fields } : a)) }),
    onlyAccount: (fields = {}, limits = {}) => change({ accounts: [{ ...list[0], ...fields }], order: ['acc-1'], limits: { 'acc-1': limits } }),
    block: (id, until = inMs(HOUR)) => state({ [id]: { blockedUntil: until } }),
  };
}

// the account whose folder each call got, null for a call with none
const accountsOf = (s, calls = s.cli.calls) => calls.map((o) => {
  const dir = o.accountEnv?.CLAUDE_CONFIG_DIR;
  return Object.keys(s.dirs).find((id) => s.dirs[id] === dir) ?? dir ?? null;
});
const sessionOf = (o) => o.providerSessionId ?? null;

// ---- The callers -------------------------------------------------------------------------------------------------------
// Each gives ask(question): one call → { text } when it was answered, { refused } when it was not (what the person reads).

const posted = ({ message, refused }) => {
  if (refused) return { refused: refused.text };
  return message.error ? { refused: message.text } : { text: message.text };
};
const rejects = (call) => async (question) => {
  try { return { text: JSON.stringify(await call(question)) }; } catch (error) { return { refused: error.message }; }
};
const answered = (out) => assert.equal(out.refused ?? null, null, 'the call was answered');

const projects = new WeakMap(); // one project per workspace
async function projectOf(s) {
  if (!projects.has(s)) projects.set(s, await roadmapProject(s.api, s.ws, s.t, [1, 2], 'planning-913'));
  return projects.get(s);
}

const oracleChat = (s) => async (question) => posted(await s.api['oracle:ask']({ question, mock: false }));
const productOwner = (mode) => async (s) => {
  const { id } = await projectOf(s);
  return async (question) => posted(await s.api['po:ask']({ projectId: id, question, mock: false, mode, attachments: [], issues: [] }));
};
async function ranking(s) {
  const { id } = await projectOf(s);
  const proposal = await s.api['refactor:add']({ projectId: id, target: 'src/a.js', improvement: 'Split it', evidence: 'It is long' });
  if (s.cli) s.cli.fields.ranking = [{ id: proposal.id, rank: 1, reason: 'It is long.', complexity: 2 }];
  return rejects(() => s.api['refactor:prioritize']({ projectId: id }));
}
// a function of the Product Owner that takes its options: one call
const direct = (call, input) => async (s) => {
  const { id, folder } = await projectOf(s);
  return rejects(() => call({
    ...input, mock: false, backlogDir: s.ws.backlog, projectId: id, folder, agent: { model: MODEL }, skillsDirs: [SKILLS], resolveCommand: () => true, budget: null,
  }));
};
const splitFiles = direct(askSplitFiles, { path: 'src/', candidates: ['src/a.js', 'src/b.js'], issues: [{ number: 1, title: 'Issue 1', body: 'Do it' }] });
const cardCommit = direct(proposeCommit, { workflows: [], card: { id: 'c1', title: 'Weekly totals', type: 'prd', document: '## Acceptance criteria\n\n- [ ] Totals per week' } });
const prioritizedQueue = direct(planPrioritized, { queue: [{ number: 1, title: 'Split it', source: 'quality', files: ['src/a.js'] }], roadmap: { stages: [] } });
// an Oracle of its own in `dir`, as the app makes one when it starts
function openOracle(s, dir = path.join(s.ws.root, 'oracle-913')) {
  return createOracle({
    dir: () => dir, tools: () => [], bridge: { start: async () => ({ url: 'http://127.0.0.1:9', token: 'token-913' }) },
    mcpCommand: () => ({ command: process.execPath, args: ['-e', ''], env: {} }), skillsDirs: () => [SKILLS], resolveCommand: () => true, refuseReal: () => {},
    agent: () => ({ model: MODEL, effort: 'high' }), settings: () => ({ oracle: { dailyBudgetUsd: 1000 } }),
  });
}

const GATE = { runId: 'run-913', approvalId: 'approval-913', brief: 'The suite failed in test/queue.test.js.' };
// the analysis of a gate: what it posts in the chat
// #1103: a gate already advised is not advised again, so a second analysis takes another gate
const gateAnalysis = (oracle) => async (approvalId = GATE.approvalId) => {
  await oracle.wake({ gates: [{ ...GATE, approvalId }], mock: false });
  return posted({ message: oracle.history().findLast((m) => m.approvalId === approvalId) });
};
const wakeUp = (oracle) => async (line) => posted(await oracle.wake({ lines: [line], mock: false }));

// one caller for each of the three files
const AGENTS = { 'the Oracle': oracleChat, 'the Product Owner': productOwner('plan'), 'the refactor ranking': ranking };
// and the other calls that go through them
const CALLERS = {
  ...AGENTS,
  'an issue draft': productOwner('issue'),
  'the question about a split path': splitFiles,
  'an Oracle analysis': (s) => rejects((prompt) => openOracle(s).oneTurn({ prompt, model: MODEL, startReason: 'review' })),
  'an Oracle question turn': (s) => rejects((prompt) => openOracle(s).questionTurn(prompt)),
  'an Oracle gate analysis': (s) => gateAnalysis(openOracle(s)),
  'an Oracle wake-up': (s) => wakeUp(openOracle(s)),
  'the commit of a discovery card': cardCommit,
  'the plan of the prioritized queue': prioritizedQueue,
};

// ---- Account per conversation, and its record ----------------------------------------------------------------------------

for (const [name, caller] of Object.entries(CALLERS)) {
  test(`#913 ${name} runs on the first eligible account, in its folder, and adds one ledger line`, TIMEOUT, async (t) => {
    const s = await setup(t);
    await s.block('acc-1');
    const ask = await caller(s);
    answered(await ask('Question one'));
    assert.deepEqual(accountsOf(s), ['acc-2']);
    assert.deepEqual(s.lines().map(({ accountId, runId, usd }) => ({ accountId, runId, usd })), [{ accountId: 'acc-2', runId: null, usd: 1 }]);
    assert.deepEqual(s.entries(), [], 'no entry is left in runs.json');
  });
}

for (const [name, caller] of Object.entries(AGENTS)) {
  test(`#913 ${name} uses an account in the CLI's own folder without going back to Settings' accounts`, TIMEOUT, async (t) => {
    const s = await setup(t);
    await s.onlyAccount({ dir: null });
    answered(await (await caller(s))('Question one'));
    assert.deepEqual(s.cli.calls.map((o) => o.accountEnv), [{}]);
    assert.deepEqual(s.lines().map((l) => l.accountId), ['acc-1']);
  });
}

test('#913 the Oracle\'s chat keeps its account, by id, through a rename, a change of order and a restart', TIMEOUT, async (t) => {
  const s = await setup(t);
  keepSessions(s);
  const ask = async (question) => {
    const oracle = openOracle(s); // a new one each time, as after a restart
    try { answered(posted(await oracle.ask({ question, mock: false }))); } finally { oracle.release(); }
  };
  await ask('Question one');
  await s.changeAccount('acc-1', { name: 'Renamed' });
  await ask('Question two');
  await s.change({ order: ['acc-2', 'acc-1'] });
  await ask('Question three');
  assert.deepEqual(accountsOf(s), ['acc-1', 'acc-1', 'acc-1']);
  assert.deepEqual(s.cli.calls.map(sessionOf), [null, 'session-1', 'session-1']);
});

test('#913 a paused account keeps the Oracle\'s open session; the next session leaves it', TIMEOUT, async (t) => {
  const s = await setup(t);
  keepSessions(s);
  const ask = oracleChat(s);
  answered(await ask('Question one'));
  await s.changeAccount('acc-1', { paused: true });
  answered(await ask('Question two'));
  const saved = JSON.parse(fs.readFileSync(s.oracleState, 'utf8'));
  fs.writeFileSync(s.oracleState, JSON.stringify({ ...saved, lastTurnAt: inMs(-2 * HOUR) })); // idle for too long
  answered(await ask('Question three'));
  assert.deepEqual(accountsOf(s), ['acc-1', 'acc-1', 'acc-2']);
  assert.deepEqual(s.cli.calls.map(sessionOf), [null, 'session-1', null]);
});

test('#913 with Alternating each new conversation takes the next turn, a resumed one does not', TIMEOUT, async (t) => {
  const s = await setup(t, { strategy: 'alternating' });
  keepSessions(s);
  const oracle = oracleChat(s);
  const po = await AGENTS['the Product Owner'](s);
  const rank = await ranking(s);
  for (const ask of [oracle, oracle, po, oracle, rank, po]) answered(await ask('A question'));
  assert.deepEqual(accountsOf(s), ['acc-1', 'acc-1', 'acc-2', 'acc-1', 'acc-1', 'acc-2']);
  await s.api['oracle:reset']({});
  answered(await oracle('After the reset'));
  answered(await po('A question'));
  assert.deepEqual(accountsOf(s).slice(-2), ['acc-1', 'acc-2']);
  assert.deepEqual(s.entries(), []);
});

test('#913 a wake-up continues the Oracle\'s chat on its account; a gate analysis takes a turn of its own and leaves the chat as it is', TIMEOUT, async (t) => {
  const s = await setup(t, { strategy: 'alternating' });
  keepSessions(s);
  const oracle = openOracle(s);
  t.after(() => oracle.release());
  const chat = async (question) => posted(await oracle.ask({ question, mock: false }));
  for (const ask of [chat, gateAnalysis(oracle), wakeUp(oracle), chat]) answered(await ask('What happened?'));
  assert.deepEqual(accountsOf(s), ['acc-1', 'acc-2', 'acc-1', 'acc-1']);
  assert.deepEqual(s.cli.calls.map(sessionOf), [null, null, 'session-1', 'session-1']);
  assert.deepEqual(s.entries(), []);
});

// ---- Blocked call ----------------------------------------------------------------------------------------------------------

const spend = (s, usd) => recordCall(s.ws, { id: `other-${usd}`, time: inMs(0), accountId: 'acc-1', model: MODEL, usd });

// With one account: each puts it at one limit → what the person reads
const BLOCKS = {
  'a subscription at its usage limit': async (s) => {
    const until = inMs(5 * HOUR);
    await s.onlyAccount();
    await s.block('acc-1', until);
    return new RegExp(`\\b${localTime(until)}\\b`);
  },
  'an API account at its minimum balance': async (s) => {
    await s.onlyAccount({ type: 'api' }, { minBalanceUsd: 5 });
    await s.state();
    await updateBalance(s.ws, { accountId: 'acc-1', usd: 4, now: Date.now() - 1000 });
    return NOT_KNOWN;
  },
  'an API account at a cap': async (s) => {
    await s.onlyAccount({ type: 'api' }, { dailyUsd: 2 });
    await s.state();
    await spend(s, 3);
    return /\b00:00\b/; // the owner's midnight
  },
  'no account registered': async (s) => {
    await s.change({ accounts: [], order: [] });
    return /no .*account.*registered/i;
  },
};

for (const [name, caller] of Object.entries(AGENTS)) {
  test(`#913 ${name} starts no call at a limit and says why, with the next attempt or that it is not known`, TIMEOUT, async (t) => {
    const s = await setup(t);
    const ask = await caller(s);
    for (const [limit, put] of Object.entries(BLOCKS)) {
      const says = await put(s);
      const before = s.lines().length;
      const { refused } = await ask(`At ${limit}`);
      assert.equal(s.cli.calls.length, 0, `no CLI starts with ${limit}`);
      assert.match(refused ?? '', says, limit);
      assert.equal(s.lines().length, before, `no ledger line with ${limit}`);
      assert.deepEqual(s.entries(), [], `no entry with ${limit}`);
    }
    await s.onlyAccount();
    await s.state();
    answered(await ask('After the limits'));
    assert.deepEqual(accountsOf(s), ['acc-1']);
  });

  test(`#913 ${name}: a call in progress may finish above the cap, the next one does not start`, TIMEOUT, async (t) => {
    const s = await setup(t);
    await s.onlyAccount({ type: 'api' }, { dailyUsd: 2 });
    const ask = await caller(s);
    s.cli.reply = () => s.cli.answer({ costUsd: 3 });
    answered(await ask('Question one'));
    assert.match((await ask('Question two')).refused ?? '', /\b00:00\b/);
    assert.deepEqual([s.cli.calls.length, s.lines().map((l) => l.usd)], [1, [3]]);
  });

  test(`#913 ${name} is still refused by the general monthly budget, with an eligible account`, TIMEOUT, async (t) => {
    const s = await setup(t);
    const ask = await caller(s);
    answered(await ask('Question one'));
    // the Supervisor spent US$ 6 this month, of a budget of US$ 5
    fs.mkdirSync(s.ws.supervisor, { recursive: true });
    fs.appendFileSync(path.join(s.ws.supervisor, 'usage.jsonl'), `${JSON.stringify({
      ts: inMs(0), agent: 'supervisor', provider: 'claude', model: MODEL, tokens: null, costUsd: 6, sessionId: 's-1', session: 'fresh', startReason: 'first',
    })}\n`);
    s.settings({ budgets: { claude: { monthlyUsd: 5, blockOnLimit: true } } });
    assert.match((await ask('Question two')).refused ?? '', /budget/i);
    assert.deepEqual(accountsOf(s), ['acc-1'], 'only the first call was made, on its account');
    assert.equal(s.lines().length, 1);
  });
}

// ---- The Oracle's change of account ----------------------------------------------------------------------------------------

const MOVES = {
  'is at its limit': (s) => s.block('acc-1'),
  'needs a new sign-in': (s) => s.state({ 'acc-1': { signIn: { state: 'sign-in-again', at: inMs(0) } } }),
  'was removed': (s) => s.change({ accounts: [s.list[1]], order: ['acc-2'] }),
};
for (const [why, move] of Object.entries(MOVES)) {
  test(`#913 the Oracle starts a new session on another account when its own ${why}`, TIMEOUT, async (t) => {
    const s = await setup(t);
    keepSessions(s);
    const ask = oracleChat(s);
    answered(await ask('Question one'));
    await move(s);
    answered(await ask('Question two'));
    answered(await ask('Question three'));
    assert.deepEqual(accountsOf(s), ['acc-1', 'acc-2', 'acc-2']);
    assert.deepEqual(s.cli.calls.map(sessionOf), [null, null, 'session-2'], 'the old session is not sent to the other account');
    assert.match(s.cli.calls[1].prompt, /Where the conversation stands[\s\S]*Question one/);
    const chat = JSON.stringify(s.api['oracle:history']());
    for (const n of ['one', 'two', 'three']) assert.equal(chat.includes(`Question ${n}`), true, `question ${n} is still in the chat`);
  });
}

test('#913 with nothing eligible the Oracle\'s saved session is kept, and resumed when its account is back', TIMEOUT, async (t) => {
  const s = await setup(t);
  keepSessions(s);
  const ask = oracleChat(s);
  answered(await ask('Question one'));
  const until = inMs(HOUR);
  await s.state({ 'acc-1': { blockedUntil: until }, 'acc-2': { blockedUntil: inMs(3 * HOUR) } });
  assert.match((await ask('Question two')).refused ?? '', new RegExp(`\\b${localTime(until)}\\b`), 'the first account that returns');
  assert.equal(s.cli.calls.length, 1);
  await s.state();
  answered(await ask('Question three'));
  assert.deepEqual([accountsOf(s).at(-1), sessionOf(s.cli.calls.at(-1))], ['acc-1', 'session-1']);
});

test('#913 with nothing eligible an Oracle session due for a new one stays as it was', TIMEOUT, async (t) => {
  const s = await setup(t);
  const ask = oracleChat(s);
  answered(await ask('Question one'));
  const saved = JSON.parse(fs.readFileSync(s.oracleState, 'utf8'));
  const full = { ...saved, contextTokens: 5e6 }; // past the size that starts a new session
  fs.writeFileSync(s.oracleState, JSON.stringify(full));
  await s.state({ 'acc-1': { blockedUntil: inMs(HOUR) }, 'acc-2': { blockedUntil: inMs(HOUR) } });
  assert.notEqual((await ask('Question two')).refused ?? null, null);
  assert.deepEqual(JSON.parse(fs.readFileSync(s.oracleState, 'utf8')), full);
});

test('#913 an Oracle session opened with the flag in its other position is not resumed', TIMEOUT, async (t) => {
  const s = await setup(t, { oldEnabled: true }); // Settings' account has the same name, in another folder
  const ask = oracleChat(s);
  for (const [on, question] of /** @type {const} */ ([[true, 'Question one'], [false, 'Question two'], [true, 'Question three']])) {
    s.settings({ accountsV2: on });
    answered(await ask(question));
  }
  assert.deepEqual(s.cli.calls.map((o, i) => [accountsOf(s)[i], sessionOf(o)]), [['acc-1', null], [null, null], ['acc-1', null]]);
  assert.match(s.cli.calls[1].prompt, /Where the conversation stands[\s\S]*Question one/);
  assert.match(s.cli.calls[2].prompt, /Where the conversation stands[\s\S]*Question two/);
});

// ---- Limit during the call ---------------------------------------------------------------------------------------------------

for (const [name, caller] of Object.entries(AGENTS)) {
  test(`#913 ${name} at a provider's usage limit asks again at once on the other account, and the first one is blocked until the time stated`, TIMEOUT, async (t) => {
    const s = await setup(t);
    const ask = await caller(s);
    const until = inSeconds(5 * HOUR);
    s.cli.reply = () => {
      if (s.cli.calls.length === 1) throw failure(limitMessage(until), {});
      return s.cli.answer();
    };
    answered(await ask('Question one'));
    assert.deepEqual(accountsOf(s), ['acc-1', 'acc-2']);
    assert.equal(s.stateOf('acc-1').blockedUntil, until);
    assert.equal(s.stateOf('acc-2').blockedUntil ?? null, null);
    assert.deepEqual(s.lines().map((l) => [l.accountId, l.runId, l.usd]), [['acc-2', null, 1]], 'the refused attempt spent nothing');
    assert.deepEqual(s.entries(), []);
  });

  test(`#913 ${name}: a usage limit with no time blocks for the Settings cooldown, and an attempt that spent is recorded`, TIMEOUT, async (t) => {
    const s = await setup(t);
    s.settings({ accountCooldownMinutes: 30 });
    const ask = await caller(s);
    s.cli.reply = () => {
      if (s.cli.calls.length === 1) throw failure('You\'ve hit your weekly limit', { costUsd: 0.4, modelCalls: 1 });
      return s.cli.answer();
    };
    const from = Date.now();
    answered(await ask('Question one'));
    const blocked = Date.parse(s.stateOf('acc-1').blockedUntil ?? '');
    assert.equal(blocked >= from + 30 * 60e3 && blocked <= Date.now() + 30 * 60e3, true, 'blocked for 30 minutes');
    assert.deepEqual(s.lines().map((l) => [l.accountId, l.runId, l.usd]), [['acc-1', null, 0.4], ['acc-2', null, 1]]);
  });

  test(`#913 ${name} with every account at its usage limit tries each one once and says when to try again`, TIMEOUT, async (t) => {
    const s = await setup(t);
    const ask = await caller(s);
    const times = [inSeconds(5 * HOUR), inSeconds(3 * HOUR)];
    s.cli.reply = () => { throw failure(limitMessage(times[s.cli.calls.length - 1] ?? times[0]), {}); };
    const { refused } = await ask('Question one');
    assert.match(refused ?? '', new RegExp(`\\b${localTime(times[1])}\\b`));
    assert.deepEqual(accountsOf(s), ['acc-1', 'acc-2']);
    assert.deepEqual(['acc-1', 'acc-2'].map((id) => s.stateOf(id).blockedUntil), times);
    assert.deepEqual([s.lines(), s.entries()], [[], []]);
  });

  test(`#913 ${name}: a cancel, a timeout or another error is not repeated and blocks nothing`, TIMEOUT, async (t) => {
    const s = await setup(t);
    const ask = await caller(s);
    const before = JSON.stringify(readState(s.ws).accounts);
    const errors = ['Cancelled', 'Timed out after 900s', 'Process exited with code 1. boom'];
    for (const error of errors) {
      s.cli.reply = () => { throw failure(error, { costUsd: 0.2, modelCalls: 1 }); };
      assert.equal((await ask(`Question: ${error}`)).refused?.includes(error), true, error);
    }
    assert.deepEqual(accountsOf(s), ['acc-1', 'acc-1', 'acc-1']);
    assert.equal(JSON.stringify(readState(s.ws).accounts), before, 'the accounts\' state is as it was');
    assert.deepEqual(s.lines().map((l) => [l.accountId, l.usd]), [['acc-1', 0.2], ['acc-1', 0.2], ['acc-1', 0.2]]);
    assert.deepEqual(s.entries(), []);
  });
}

test('#913 an Oracle gate analysis goes to the other account at a usage limit, and with none left the chat says when to try again', TIMEOUT, async (t) => {
  const s = await setup(t);
  const oracle = openOracle(s);
  t.after(() => oracle.release());
  const analyze = gateAnalysis(oracle);
  const times = [inSeconds(5 * HOUR), inSeconds(3 * HOUR)];
  s.cli.reply = () => {
    if (s.cli.calls.length === 1) throw failure(limitMessage(times[0]), {});
    return s.cli.answer();
  };
  answered(await analyze());
  s.cli.reply = () => { throw failure(limitMessage(times[1]), {}); };
  assert.match((await analyze('approval-913-again')).refused ?? '', new RegExp(`\\b${localTime(times[1])}\\b`));
  assert.deepEqual(accountsOf(s), ['acc-1', 'acc-2', 'acc-2']);
  assert.deepEqual(s.lines().map((l) => l.accountId), ['acc-2']);
});

test('#913 with three accounts a call at its usage limit goes through the others in order, once each', TIMEOUT, async (t) => {
  const s = await setup(t);
  s.dirs['acc-3'] = path.join(s.ws.root, 'profiles', 'acc-3');
  await s.change({ accounts: [...s.list, { ...s.list[0], id: 'acc-3', name: 'Third', dir: s.dirs['acc-3'] }], order: ['acc-1', 'acc-2', 'acc-3'] });
  const ask = await AGENTS['the Product Owner'](s);
  s.cli.reply = () => {
    if (s.cli.calls.length < 3) throw failure(limitMessage(inSeconds(HOUR)), {});
    return s.cli.answer();
  };
  answered(await ask('Question one'));
  assert.deepEqual(accountsOf(s), ['acc-1', 'acc-2', 'acc-3']);
  assert.deepEqual(s.lines().map((l) => l.accountId), ['acc-3']);
});

test('#913 a usage limit in a resumed Oracle session opens a new session on the other account, from the summary', TIMEOUT, async (t) => {
  const s = await setup(t);
  keepSessions(s);
  const ask = oracleChat(s);
  answered(await ask('Question one'));
  s.cli.reply = (o) => {
    if (accountsOf(s, [o])[0] === 'acc-1') throw failure(limitMessage(inSeconds(HOUR)), {});
    return s.cli.answer({ providerSessionId: 'moved' });
  };
  answered(await ask('Question two'));
  answered(await ask('Question three'));
  assert.deepEqual(accountsOf(s), ['acc-1', 'acc-1', 'acc-2', 'acc-2']);
  assert.deepEqual(s.cli.calls.map(sessionOf), [null, 'session-1', null, 'moved']);
  const { prompt } = s.cli.calls[2];
  assert.match(prompt, /Where the conversation stands[\s\S]*Question one/);
  assert.equal(prompt.includes('Question two'), true, 'the question is asked again');
  assert.deepEqual(readLines(path.join(s.oracleDir, 'usage.jsonl')).map((l) => l.startReason ?? null), ['first', 'account-change', null]);
});

// ---- Record of a resumed session -----------------------------------------------------------------------------------------------

test('#913 a resumed Oracle session records only the cost of its call, also after a restart', TIMEOUT, async (t) => {
  const s = await setup(t, { replaced: false });
  PROVIDERS.claude.args = [FAKE, '--record', path.join(s.ws.root, 'calls.jsonl')];
  const total = (usd) => fs.writeFileSync(path.join(s.dirs['acc-1'], 'cost'), String(usd)); // the session's running total
  const ask = oracleChat(s);
  total(1);
  answered(await ask('Question one'));
  total(1.5);
  answered(await ask('Question two'));

  // After a restart the totals in memory are gone. Same here: the saved session gets an id this process never saw
  const { sessionId } = JSON.parse(fs.readFileSync(s.oracleState, 'utf8'));
  const unseen = '00000000-0000-4000-8000-000000000913';
  for (const file of [s.oracleState, path.join(s.oracleDir, 'usage.jsonl')]) fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll(sessionId, unseen));
  fs.writeFileSync(path.join(s.dirs['acc-1'], `session-${unseen}`), '');
  total(1.75);
  answered(await ask('Question three'));

  assert.deepEqual(readLines(path.join(s.ws.root, 'calls.jsonl')).map((c) => c.resumed), [null, sessionId, unseen]);
  assert.deepEqual(s.lines().map((l) => [l.accountId, l.usd]), [['acc-1', 1], ['acc-1', 0.5], ['acc-1', 0.25]]);
});

// ---- Simulation, and the flag off ----------------------------------------------------------------------------------------------

test('#913 a real call refused under simulation only picks no account and writes nothing', TIMEOUT, async (t) => {
  const s = await setup(t, { replaced: false, simulationOnly: true, strategy: 'alternating' });
  const split = await splitFiles(s);
  const oracle = openOracle(s);
  for (const ask of [split, rejects((prompt) => oracle.oneTurn({ prompt, model: MODEL }))]) {
    assert.match((await ask('A question')).refused ?? '', /Simulation only/);
  }
  assert.equal(fs.existsSync(s.runsFile), false, 'no turn of Alternating was taken');
  assert.deepEqual(s.lines(), []);
});

test('#913 an Oracle drill still reaches the model, on an account', TIMEOUT, async (t) => {
  const s = await setup(t, { simulationOnly: true });
  process.env.CRAFTORIO_ORACLE_DRILL = '1';
  t.after(() => { delete process.env.CRAFTORIO_ORACLE_DRILL; });
  const oracle = openOracle(s);
  t.after(() => oracle.release());
  answered(posted(await oracle.ask({ question: 'Question one', mock: false })));
  assert.deepEqual([accountsOf(s), s.cli.calls.map((o) => o.oracleTurn)], [['acc-1'], [true]]);
});

test('#913 simulated answers pick no account and record nothing', TIMEOUT, async (t) => {
  const s = await setup(t, { strategy: 'alternating' });
  const { id } = await projectOf(s);
  await ranking(s);
  await s.api['oracle:ask']({ question: 'Question one', mock: true });
  await s.api['po:ask']({ projectId: id, question: 'Question one', mock: true, mode: 'plan', attachments: [], issues: [] });
  await rankProject({ refactorRoot: s.ws.refactor, backlogDir: s.ws.backlog, projectId: id, model: null, mock: true, options: () => ({}) });
  assert.deepEqual([s.cli.calls.length, s.lines(), fs.existsSync(s.runsFile)], [0, [], false]);
});

test('#913 with Accounts v2 off the three agents make the same call as before', TIMEOUT, async (t) => {
  const s = await setup(t, { on: false, oldEnabled: true });
  for (const [name, caller] of Object.entries(AGENTS)) {
    answered(await (await caller(s))('Question one'));
    const call = s.cli.calls.at(-1);
    assert.deepEqual(['accountEnv', 'onSpawn'].filter((k) => call[k] !== undefined), [], `${name} follows the accounts of Settings`);
  }
  assert.equal(s.cli.calls.length, 3);
  assert.deepEqual([s.lines(), s.entries()], [[], []]);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(s.oracleState, 'utf8'))).sort(), [
    'account', 'cacheReadTokens', 'compactNext', 'contextTokens', 'lastTurnAt', 'lastTurnFresh', 'model', 'sessionId', 'sessionStartedAt',
  ]);
});
