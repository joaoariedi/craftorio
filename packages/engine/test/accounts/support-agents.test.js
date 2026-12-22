// #914 acceptance (written before the code): with Accounts v2 on, the model calls outside the steps of a run (the run
// analysis, the sessions report, the Supervisor chat, the watch, Join both, the mockup designer and its review) run on
// an account of the owner's distribution, respect the limits before each call and are recorded in the accounts ledger.
// Seams: each caller's own function or channel with the service open on a scratch workspace, <workspace>/accounts/
// (ledger.jsonl, runs.json) and the callers' own files. No model is called: providers.runTurn, the system boundary, is
// replaced. A live run is a real one of the service, whose own turns are replaced too.
// The contract this file pins (the names the issue leaves open are assumptions; the developer implements them):
// - the call gets its account as `accountEnv`, the account's folder in the CLI's variable.
// - a refusal that rejects has `code` CALL_REFUSED, `reason` (text) and `nextAttempt` (UTC ISO, or null), and a one-line
//   message with the time as HH:MM in the owner's time zone, or with "not known" / "unknown".
// - `startReason` is `account-change` in the callers' usage.jsonl for a conversation that moved.
// Settings' list of before has only a disabled account here, so a caller that still reads it fails.
require('../../domains/run').useRunComposition();
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildChatMessage } = require('@craftorio/shared/mockup-model');
const { recordCall } = require('../../domains/accounts/ledger');
const { updateBalance } = require('../../domains/accounts/limits');
const { readConfig, readState, writeConfig, writeState } = require('../../domains/accounts/store');
const { analyzeRun, analyzeSessions } = require('../../domains/supervisor/supervisor');
const { createSupervisorChat } = require('../../domains/supervisor/supervisor-chat');
const { PROVIDERS } = require('../../domains/workflow/workflow-builder');
const { writeSettings } = require('../../domains/workspace/settings');
const providers = require('../../engine/providers');
const { proposeJoin, stacked } = require('../../fronts/plan/domains/docs-join');
const { designerTurn, reviewTurn } = require('../../fronts/plan/domains/mockup-designer');
const { createScreen, readChat } = require('../../fronts/plan/domains/mockups');
const { allowRealRuns, makeService } = require('../service/helpers');

const MODEL = 'claude-haiku-5-5'; // it has a price, so an API account can take it
const SKILLS = path.join(__dirname, '..', '..', '..', '..', 'skills');
const NO_PROCESS = 2 ** 30; // a pid no process has
const HOUR = 3600e3;
const TIMEOUT = { timeout: 60000 };
const inMs = (ms) => new Date(Date.now() + ms).toISOString();

// ---- Workflows of the live runs ------------------------------------------------------------------------------------

const GATE = '{ id: approve, type: human_approval, message: "Go on?" }';
const TURN = '{ id: draft, agent: a, prompt: "do draft" }';
const workflow = (...steps) => `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: support-914 }
providers:
  claude: { type: claude-code, command: node, args: [], resume_args: ["--resume", "{{ session_id }}"] }
orchestrator: { provider: claude, model: ${MODEL} }
agents:
  a: { provider: claude, model: ${MODEL}, session: ephemeral }
steps:
${steps.map((s) => `  - ${s}`).join('\n')}
`;
const AT_WORK = workflow(TURN, GATE); // at its gate it already has its Claude account
const NOT_YET = workflow(GATE, TURN); // at its gate it has none yet

// ---- The replaced CLI ------------------------------------------------------------------------------------------------

// one answer that every caller accepts
const FIELDS = { summary: 'Fine.', root_cause: 'None.', recommendations: [], uses: [], complexity: 'Low.', patterns: [], suggestions: [], findings: [] };
let sessions = 0;
const answer = (fields = {}) => ({
  text: `All good.\n\`\`\`json\n${JSON.stringify(FIELDS)}\n\`\`\``,
  usage: { input: 100, output: 10, cache_read: 5, cache_write: 3, reasoning: 7 }, costUsd: 1, providerSessionId: `cli-${++sessions}`, exitCode: 0, ...fields,
});
const spawned = (o) => {
  o.onItem?.({ kind: 'spawn', command: 'node', args: [], cwd: o.cwd, env: [] });
  o.onSpawn?.({ pid: NO_PROCESS, shim: false });
};

// → cli.calls: the calls outside a run, each as the options of runTurn; cli.ofRuns: the live runs' own;
// cli.reply(options): the next results, or what it throws; cli.spawns: whether the process starts before the reply
function fakeCli(t) {
  const real = providers.runTurn;
  const cli = { calls: [], ofRuns: [], spawns: true, reply: () => answer() };
  providers.runTurn = async (o) => {
    if (o.hint?.stepId === 'draft') { cli.ofRuns.push(o); spawned(o); return answer(); }
    cli.calls.push(o);
    if (cli.spawns) spawned(o);
    return cli.reply(o);
  };
  t.after(() => { providers.runTurn = real; });
  return cli;
}

// ---- Workspace --------------------------------------------------------------------------------------------------------

async function waitFor(fn, what, ms = 20000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => { setTimeout(r, 10); });
  }
}

const readings = (usedPercent) => Object.fromEntries([['five-hour', 2 * HOUR], ['weekly', 48 * HOUR]]
  .map(([name, left]) => [name, { reading: { usedPercent, readAt: inMs(0), end: inMs(/** @type {number} */ (left)), noLimit: false } }]));
const readLines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

// The service on a workspace with two Claude subscriptions, acc-1 and acc-2 in this order, both with room left.
// oldEnabled: Settings' list of before has an enabled account (it has the new one's name, in another folder)
async function setup(t, { on = true, oldEnabled = false, real = true, strategy = 'priority', ...host } = {}) {
  const watched = new Set();
  let api = null;
  // before the service's own hook: a watch has nothing left to say when its run is stopped
  t.after(() => { for (const runId of watched) api['supervisor:watchRun']({ runId, on: false }); });
  const made = makeService(t, host);
  ({ api } = made);
  const { service } = made;
  const ws = service.workspace();
  const cli = real ? fakeCli(t) : null;
  if (real) allowRealRuns(t, api);
  // a command every machine has: the callers look for it before the call
  const { command } = PROVIDERS.claude;
  PROVIDERS.claude.command = process.execPath;
  t.after(() => { PROVIDERS.claude.command = command; });

  const dirs = Object.fromEntries(['acc-1', 'acc-2', 'old'].map((id) => [id, path.join(ws.root, 'profiles', id)]));
  for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true });
  const settings = (patch) => writeSettings(ws, patch);
  settings({
    accountsV2: on, accountsAlternating: strategy === 'alternating', timeZone: 'America/Sao_Paulo',
    providers: { claude: { accounts: [{ name: 'First', dir: dirs.old, enabled: oldEnabled }] } },
  });
  const change = (patch) => writeConfig(ws, patch, { revision: readConfig(ws).revision });
  const list = [['acc-1', 'First'], ['acc-2', 'Second']].map(([id, name]) => ({ id, name, provider: 'claude', type: 'subscription', dir: dirs[id] }));
  await change({ accounts: list, order: ['acc-1', 'acc-2'], strategy, policy: 'subscriptions-and-api', importedAt: inMs(0) });
  const state = (byId = {}) => writeState(ws, /** @type {any} */ ({
    accounts: Object.fromEntries(['acc-1', 'acc-2'].map((id) => [id, { windows: readings(10), ...byId[id] }])),
  }), { revision: readState(ws).revision });
  await state();

  const accounts = path.join(ws.root, 'accounts');
  return {
    api, change, cli, dirs, list, service, settings, state, watched, ws,
    ledger: path.join(accounts, 'ledger.jsonl'),
    lines: () => readLines(path.join(accounts, 'ledger.jsonl')),
    entries: () => { try { return JSON.parse(fs.readFileSync(path.join(accounts, 'runs.json'), 'utf8')).runs; } catch { return []; } },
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

// a real run of the service, waiting at its gate; approve() lets it go to its end
async function liveRun(s, text) {
  fs.writeFileSync(path.join(s.ws.workflows, 'support-914.yaml'), text);
  const events = [];
  s.service.events.on('run:event', (ev) => events.push(ev));
  const { runId } = await s.api['run:start']({ file: 'support-914.yaml', inputs: {}, mock: false });
  const of = (type) => events.find((e) => e.run_id === runId && e.type === type);
  await waitFor(() => of('approval.requested') || of('workflow.finished'), 'the gate of the run');
  assert.equal(of('workflow.finished')?.error ?? null, null, 'the run waits at its gate');
  return {
    runId,
    async approve() {
      s.api['approval:resolve']({ runId, id: of('approval.requested').approval_id, answer: true });
      await waitFor(() => of('workflow.finished'), 'the end of the run');
      assert.equal(of('workflow.finished').status, 'success', of('workflow.finished').error);
    },
  };
}

// ---- The callers -------------------------------------------------------------------------------------------------------
// Each gives ask(question): one call → { text } when it was answered, { refused, error } when it was not (refused: what
// the person reads; error: the rejection, for a caller that rejects).

const rejects = (call) => async (question) => {
  try { return { text: JSON.stringify(await call(question)) }; } catch (error) { return { refused: error.message, error }; }
};
const posted = (message) => (message.role === 'system' && message.error ? { refused: message.text } : { text: message.text, message });

function analysisOf(s, runId) {
  return rejects((question) => s.api['supervisor:analyze']({ runId, question }));
}

// the first ask turns the watch on (its greeting is the call); the next ones are questions
function watchOf(s, runId) {
  const state = () => s.api['supervisor:watchState'](runId);
  return async (question) => {
    if (s.watched.has(runId)) s.api['supervisor:watchAsk']({ runId, question });
    else {
      s.watched.add(runId);
      s.api['supervisor:watchRun']({ runId, on: true, options: { model: MODEL } });
    }
    await waitFor(() => !state().busy, 'the answer of the watch');
    return posted(state().messages.at(-1));
  };
}

function chatOf(s) {
  return createSupervisorChat({
    dir: () => s.ws.supervisor, tools: () => [], bridge: { start: async () => ({ url: 'http://127.0.0.1:9', token: 'token-914' }) },
    mcpCommand: () => ({ command: process.execPath, args: ['-e', ''], env: {} }), skillsDirs: () => [SKILLS], resolveCommand: () => true, refuseReal: () => {},
  });
}

const screens = new WeakMap(); // one screen per workspace
function screenOf(s) {
  if (!screens.has(s)) {
    const html = '<!doctype html><html><body><main data-mid="m1">Home</main></body></html>';
    screens.set(s, { workspace: s.ws.root, projectId: 'p1', slug: createScreen(s.ws.root, 'p1', { title: 'Home', html }).slug, model: MODEL });
  }
  return screens.get(s);
}
function design(s, message, options = {}) {
  const screen = screenOf(s);
  return designerTurn({ ...screen, payload: buildChatMessage({ mockup: screen.slug, version: '', message }), skillsDirs: [SKILLS], ...options });
}

const CONFLICT = { section: 'S', mine: { text: '## S\n\nMine.' }, theirs: { text: '## S\n\nTheirs.', author: 'Ana' } };
const report = (s, options = {}) => analyzeSessions({
  report: 'No session.', from: '2026-12-01', to: '2026-12-15', scope: 'runs', question: '', reportsDir: s.ws.reports, skillsDirs: [SKILLS], resolveCommand: () => true, model: MODEL, ...options,
});

// a run that already ended
function endedRun(s, runId, { mock = false } = {}) {
  fs.writeFileSync(path.join(s.ws.workflows, 'ended-914.yaml'), AT_WORK);
  const runDir = path.join(s.ws.runs, runId);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'events.jsonl'), `${JSON.stringify({ type: 'workflow.started', file: 'ended-914.yaml', ...(mock ? { mock } : {}) })}\n{"type":"workflow.finished","status":"success"}\n`);
  return runDir;
}

const CALLERS = {
  'the run analysis': (s) => { endedRun(s, 'ended'); return analysisOf(s, 'ended'); },
  'the sessions report': (s) => rejects(() => report(s)),
  'the Supervisor chat': (s) => { const chat = chatOf(s); return async (question) => posted((await chat.ask({ question, mock: false, model: MODEL })).message); },
  'the watch': async (s) => watchOf(s, (await liveRun(s, NOT_YET)).runId),
  'Join both': (s) => async () => {
    const out = await proposeJoin({ conflict: CONFLICT, cwd: s.ws.root, model: MODEL });
    if (!out.error) return { text: out.text };
    assert.equal(out.text, stacked(CONFLICT), 'the two versions are returned');
    return { refused: out.error };
  },
  'the mockup designer': (s) => rejects((question) => design(s, question)),
  'the screen review': (s) => rejects(() => reviewTurn(screenOf(s))),
};
const answered = (out) => assert.equal(out.refused ?? null, null, 'the call was answered');

// ---- Account per call, and its record ------------------------------------------------------------------------------------

for (const [name, caller] of Object.entries(CALLERS)) {
  test(`#914 ${name} runs on the first eligible account, in its folder, and adds one ledger line`, TIMEOUT, async (t) => {
    const s = await setup(t);
    await s.block('acc-1');
    const ask = await caller(s);
    answered(await ask('Question one'));
    assert.deepEqual(accountsOf(s), ['acc-2']);
    assert.deepEqual(s.lines().map(({ accountId, model, runId, usd }) => ({ accountId, model, runId, usd })), [{ accountId: 'acc-2', model: MODEL, runId: null, usd: 1 }]);
    assert.equal(fs.existsSync(path.join(s.ws.root, 'accounts-out.json')), false, 'the limits of Settings\' accounts are not written');
    if (name !== 'the watch') assert.deepEqual(s.entries(), [], 'no entry is left in runs.json');
  });

  test(`#914 ${name} records a call that failed after its process started, and not one that never started`, TIMEOUT, async (t) => {
    const s = await setup(t);
    const ask = await caller(s);
    s.cli.reply = () => { throw Object.assign(new Error('Process exited with code 1. boom'), { partial: { usage: null, costUsd: 0.4, modelCalls: 1 } }); };
    assert.match((await ask('Question one')).refused, /boom/);
    assert.deepEqual(s.lines().map((l) => [l.accountId, l.runId, l.usd]), [['acc-1', null, 0.4]]);
    s.cli.spawns = false;
    s.cli.reply = () => { throw new Error('spawn ENOENT boom'); };
    assert.match((await ask('Question two')).refused, /boom/);
    assert.equal(s.lines().length, 1);
  });
}

test('#914 a chat question stopped by the person is recorded with what it spent', TIMEOUT, async (t) => {
  const s = await setup(t);
  const stop = new AbortController();
  s.cli.reply = () => { stop.abort(); throw Object.assign(new Error('Stopped.'), { partial: { usage: null, costUsd: 0.2, modelCalls: 1 } }); };
  const { message } = await chatOf(s).ask({ question: 'Question one', mock: false, model: MODEL, signal: stop.signal });
  assert.equal(message.stopped, true);
  assert.deepEqual(s.lines().map((l) => [l.accountId, l.runId, l.usd]), [['acc-1', null, 0.2]]);
});

test('#914 a ledger line that cannot be written does not lose the answer', TIMEOUT, async (t) => {
  const s = await setup(t);
  s.cli.reply = () => { fs.mkdirSync(s.ledger, { recursive: true }); return answer(); }; // a folder in the file's place
  answered(await CALLERS['the sessions report'](s)());
  assert.deepEqual(accountsOf(s), ['acc-1']);
});

// ---- Blocked call, nothing eligible ----------------------------------------------------------------------------------------

const localTime = (iso) => new Date(Date.parse(iso) - 3 * HOUR).toISOString().slice(11, 16); // America/Sao_Paulo, UTC-3
const NOT_KNOWN = /not known|unknown/i;
const spend = (s, usd) => recordCall(s.ws, { id: `other-${usd}`, time: inMs(0), accountId: 'acc-1', model: MODEL, usd });
// the Supervisor chat spent US$ 6 this month, of a budget of US$ 5
function overBudget(s, budget = {}) {
  fs.mkdirSync(s.ws.supervisor, { recursive: true });
  fs.appendFileSync(path.join(s.ws.supervisor, 'usage.jsonl'), `${JSON.stringify({
    ts: inMs(0), agent: 'supervisor', provider: 'claude', model: MODEL, tokens: null, costUsd: 6, sessionId: 's-1', session: 'fresh', startReason: 'first',
  })}\n`);
  s.settings({ budgets: { claude: { monthlyUsd: 5, blockOnLimit: true, ...budget } } });
}

// With one account: each puts it at one limit → what the message says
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
  'a blocking monthly budget that was reached': async (s) => {
    await s.onlyAccount();
    await s.state();
    overBudget(s);
    return /budget/i;
  },
};

for (const [name, caller] of Object.entries(CALLERS)) {
  test(`#914 ${name} starts no call at a limit and says when to try again, or that it is not known`, TIMEOUT, async (t) => {
    const s = await setup(t);
    const ask = await caller(s);
    for (const [limit, put] of Object.entries(BLOCKS)) {
      const says = await put(s);
      const before = s.lines().length;
      const { refused, error } = await ask(`At ${limit}`);
      assert.equal(s.cli.calls.length, 0, `no CLI starts with ${limit}`);
      assert.match(refused ?? '', says, limit);
      assert.equal(refused.includes('\n'), false, `one line with ${limit}`);
      if (error) assert.equal(error.code, 'CALL_REFUSED', limit);
      assert.equal(s.lines().length, before, `no ledger line with ${limit}`);
    }
    if (name === 'the mockup designer') {
      assert.deepEqual(readChat(s.ws.root, 'p1', screenOf(s).slug).map((m) => [m.role, m.text]), Object.keys(BLOCKS).map((limit) => ['user', `At ${limit}`]), 'the owner\'s messages are kept');
    }
    s.settings({ budgets: {} });
    answered(await ask('After the limits'));
    assert.deepEqual(accountsOf(s), ['acc-1']);
  });
}

test('#914 the refusal carries its code, its reason and the next attempt, null when it is not known', TIMEOUT, async (t) => {
  const s = await setup(t);
  const ask = CALLERS['the run analysis'](s);
  const refusal = async () => {
    const { error } = await ask('Why?');
    assert.equal(error?.code, 'CALL_REFUSED', error?.message);
    assert.equal(typeof error.reason === 'string' && error.reason !== '', true, 'the reason');
    return error.nextAttempt;
  };
  const [early, late] = [inMs(HOUR), inMs(3 * HOUR)];
  await s.state({ 'acc-1': { blockedUntil: late }, 'acc-2': { blockedUntil: early } });
  assert.equal(await refusal(), early, 'the first account that returns');
  await s.change({ accounts: s.list.map((a) => ({ ...a, paused: true })) });
  assert.equal(await refusal(), null, 'every account paused');
  await s.change({ accounts: [], order: [] });
  assert.equal(await refusal(), null, 'no account');
  assert.equal(s.cli.calls.length, 0);
});

test('#914 a reached budget that does not block lets the call start', TIMEOUT, async (t) => {
  const s = await setup(t);
  overBudget(s, { blockOnLimit: false });
  answered(await CALLERS['Join both'](s)());
  assert.deepEqual(accountsOf(s), ['acc-1']);
});

test('#914 a budget that counts the use outside the app is checked with it', TIMEOUT, async (t) => {
  const cliHome = fs.mkdtempSync(path.join(os.tmpdir(), 'support-agents-914-'));
  t.after(() => fs.rmSync(cliHome, { recursive: true, force: true }));
  const transcripts = path.join(cliHome, '.claude', 'projects', 'other');
  fs.mkdirSync(transcripts, { recursive: true });
  // US$ 10 of tokens in the person's own terminal
  fs.writeFileSync(path.join(transcripts, 'outside.jsonl'), `${JSON.stringify({
    type: 'assistant', sessionId: 'outside', timestamp: inMs(0), cwd: cliHome, requestId: 'r1',
    message: { id: 'm1', role: 'assistant', model: MODEL, content: [], usage: { input_tokens: 100e6, output_tokens: 1 } },
  })}\n`);
  const s = await setup(t, { cliHome });
  const ask = CALLERS['Join both'](s);
  s.settings({ budgets: { claude: { monthlyUsd: 5, blockOnLimit: true, countOutside: false } } });
  answered(await ask());
  s.settings({ budgets: { claude: { monthlyUsd: 5, blockOnLimit: true, countOutside: true } } });
  assert.match((await ask()).refused ?? '', /budget/i);
  assert.deepEqual(accountsOf(s), ['acc-1']);
});

for (const name of ['the run analysis', 'the sessions report']) {
  test(`#914 ${name}: the call in progress passes the cap and is used; its second call is refused`, TIMEOUT, async (t) => {
    const s = await setup(t);
    await s.onlyAccount({ type: 'api' }, { dailyUsd: 2 });
    const ask = CALLERS[name](s);
    s.cli.reply = () => answer({ text: 'not the JSON asked for', costUsd: 3 });
    const { error } = await ask('Why?');
    assert.equal(error?.code, 'CALL_REFUSED', error?.message);
    assert.equal(s.cli.calls.length, 1);
    assert.deepEqual(s.lines().map((l) => l.usd), [3]);
  });

  test(`#914 ${name}: both calls are recorded, on the same account`, TIMEOUT, async (t) => {
    const s = await setup(t);
    const ask = CALLERS[name](s);
    s.cli.reply = () => (s.cli.calls.length === 1 ? answer({ text: 'not the JSON asked for' }) : answer());
    answered(await ask('Why?'));
    assert.deepEqual(accountsOf(s), ['acc-1', 'acc-1']);
    assert.deepEqual(s.lines().map((l) => l.accountId), ['acc-1', 'acc-1']);
    assert.deepEqual(s.entries(), []);
  });

  test(`#914 ${name}: its second call goes to another eligible account when the first one's reached its limit`, TIMEOUT, async (t) => {
    const s = await setup(t);
    const ask = CALLERS[name](s);
    s.cli.reply = async () => {
      if (s.cli.calls.length > 1) return answer();
      await s.block('acc-1');
      return answer({ text: 'not the JSON asked for' });
    };
    answered(await ask('Why?'));
    assert.deepEqual(accountsOf(s), ['acc-1', 'acc-2']);
    assert.deepEqual(s.lines().map((l) => l.accountId), ['acc-1', 'acc-2']);
  });
}

test('#914 the budget counts what a run in progress has spent so far', TIMEOUT, async (t) => {
  const s = await setup(t);
  await liveRun(s, AT_WORK); // its turn cost US$ 1
  const ask = CALLERS['Join both'](s);
  const limit = (monthlyUsd) => s.settings({ budgets: { claude: { monthlyUsd, blockOnLimit: true } } });
  limit(0.5);
  assert.match((await ask()).refused ?? '', /budget/i);
  assert.equal(s.cli.calls.length, 0);
  limit(2);
  answered(await ask());
});

// ---- Live run ----------------------------------------------------------------------------------------------------------------

const ABOUT_A_RUN = { 'the run analysis': analysisOf, 'the watch': watchOf };
for (const [name, about] of Object.entries(ABOUT_A_RUN)) {
  test(`#914 ${name} of a live run uses the run's account, paused or not, and never moves at its limit`, TIMEOUT, async (t) => {
    const s = await setup(t);
    const { runId } = await liveRun(s, AT_WORK);
    assert.deepEqual(accountsOf(s, s.cli.ofRuns), ['acc-1']);
    const ask = about(s, runId);
    await s.change({ order: ['acc-2', 'acc-1'] });
    answered(await ask('Question one'));
    await s.changeAccount('acc-1', { paused: true });
    answered(await ask('Question two'));
    assert.deepEqual(accountsOf(s), ['acc-1', 'acc-1']);
    assert.deepEqual(s.lines().filter((l) => l.runId === null).map((l) => l.accountId), ['acc-1', 'acc-1']);

    const until = inMs(5 * HOUR);
    await s.changeAccount('acc-1', { paused: false });
    await s.block('acc-1', until);
    const { refused, error } = await ask('Question three');
    assert.match(refused ?? '', new RegExp(`\\b${localTime(until)}\\b`));
    if (error) assert.deepEqual([error.code, error.nextAttempt], ['CALL_REFUSED', until]);
    assert.equal(s.cli.calls.length, 2, 'it did not move to the other account');
    assert.deepEqual(s.entries().map((e) => [e.runId, e.accountId]), [[runId, 'acc-1']], 'the run keeps its entry');
  });

  test(`#914 ${name} of a live run with no account yet picks the one the run uses later`, TIMEOUT, async (t) => {
    const s = await setup(t);
    const run = await liveRun(s, NOT_YET);
    answered(await about(s, run.runId)('Question one'));
    assert.deepEqual(accountsOf(s), ['acc-1']);
    assert.deepEqual(s.entries().map((e) => [e.runId, e.accountId]), [[run.runId, 'acc-1']]);
    await s.change({ order: ['acc-2', 'acc-1'] });
    if (name === 'the watch') s.api['supervisor:watchRun']({ runId: run.runId, on: false });
    await run.approve();
    assert.deepEqual(accountsOf(s, s.cli.ofRuns), ['acc-1']);
    await waitFor(() => s.entries().length === 0, 'the entry to go with the run', 5000);
  });

  test(`#914 ${name} of a live run that started with Accounts v2 off has a pick of its own`, TIMEOUT, async (t) => {
    const s = await setup(t, { on: false });
    const { runId } = await liveRun(s, NOT_YET);
    s.settings({ accountsV2: true });
    answered(await about(s, runId)('Question one'));
    assert.deepEqual(accountsOf(s), ['acc-1']);
    assert.deepEqual(s.entries(), []);
  });
}

// ---- Conversations --------------------------------------------------------------------------------------------------------------

// ask(question): one turn; history(): the questions the person sees; saved: the session's file; usage: the file with
// the reason a session started
const CONVERSATIONS = {
  'the Supervisor chat': async (s) => ({
    ask: async (question) => posted((await chatOf(s).ask({ question, mock: false, model: MODEL })).message), // a new chat each time, as after a restart
    history: () => JSON.stringify(chatOf(s).history()),
    saved: path.join(s.ws.supervisor, 'chat.json'), usage: path.join(s.ws.supervisor, 'usage.jsonl'),
  }),
  'the mockup designer': async (s) => {
    const folder = path.join(s.ws.root, 'mockups', 'p1', 'chat');
    return {
      ask: rejects((question) => design(s, question)),
      history: () => JSON.stringify(readChat(s.ws.root, 'p1', screenOf(s).slug)),
      saved: path.join(folder, `${screenOf(s).slug}.session.json`), usage: path.join(folder, 'usage.jsonl'),
    };
  },
  // on a run that gives no account: it started with the flag off
  'the watch': async (s) => {
    s.settings({ accountsV2: false });
    const { runId } = await liveRun(s, NOT_YET);
    s.settings({ accountsV2: true });
    const ask = watchOf(s, runId);
    answered(await ask()); // its greeting
    return { ask, history: () => JSON.stringify(s.api['supervisor:watchState'](runId).messages) };
  },
};
const MOVES = {
  'is at its limit': (s) => s.block('acc-1'),
  'was removed': (s) => s.change({ accounts: [s.list[1]], order: ['acc-2'] }),
};

for (const [name, conversation] of Object.entries(CONVERSATIONS)) {
  for (const [why, move] of Object.entries(MOVES)) {
    test(`#914 ${name} keeps its account when the order changes, and starts again on another one when it ${why}`, TIMEOUT, async (t) => {
      const s = await setup(t);
      const c = await conversation(s);
      s.cli.reply = (o) => answer({ providerSessionId: o.providerSessionId || `session-${s.cli.calls.length}` });
      answered(await c.ask('Question one'));
      const opened = s.cli.calls.at(-1).providerSessionId || `session-${s.cli.calls.length}`;
      await s.change({ order: ['acc-2', 'acc-1'] });
      answered(await c.ask('Question two'));
      const second = s.cli.calls.at(-1);
      assert.deepEqual([accountsOf(s).at(-1), second.providerSessionId], ['acc-1', opened]);

      await move(s);
      answered(await c.ask('Question three'));
      const third = s.cli.calls.at(-1);
      assert.deepEqual([accountsOf(s).at(-1), third.providerSessionId ?? null], ['acc-2', null]);
      for (const question of ['Question one', 'Question two']) assert.equal(third.prompt.includes(question), true, `the summary has ${question}`);
      assert.equal(third.prompt.split('Question three').length - 1, 1, 'the current question is there once');
      if (c.usage) assert.equal(readLines(c.usage).at(-1).startReason, 'account-change');

      const moved = `session-${s.cli.calls.length}`;
      answered(await c.ask('Question four'));
      assert.deepEqual([accountsOf(s).at(-1), s.cli.calls.at(-1).providerSessionId], ['acc-2', moved]);
      for (const n of ['one', 'two', 'three', 'four']) assert.equal(c.history().includes(`Question ${n}`), true, `question ${n} is still in the chat`);
    });
  }
}

for (const name of ['the Supervisor chat', 'the mockup designer']) {
  test(`#914 ${name} saves the account's id: a rename does not start a new session`, TIMEOUT, async (t) => {
    const s = await setup(t);
    const c = await CONVERSATIONS[name](s);
    s.cli.reply = () => answer({ providerSessionId: 'kept' });
    answered(await c.ask('Question one'));
    assert.equal(Object.values(JSON.parse(fs.readFileSync(c.saved, 'utf8'))).includes('acc-1'), true, 'the id is in the session\'s file');
    await s.changeAccount('acc-1', { name: 'Renamed' });
    answered(await c.ask('Question two'));
    assert.deepEqual([accountsOf(s).at(-1), s.cli.calls.at(-1).providerSessionId], ['acc-1', 'kept']);
  });

  test(`#914 ${name} does not resume a session opened with the flag in its other position`, TIMEOUT, async (t) => {
    const s = await setup(t, { oldEnabled: true }); // Settings' account has the same name, in another folder
    const c = await CONVERSATIONS[name](s);
    const seen = [];
    for (const on of [true, false, true]) {
      s.settings({ accountsV2: on });
      answered(await c.ask(`Question with the flag ${on}`));
      seen.push([accountsOf(s).at(-1), s.cli.calls.at(-1).providerSessionId ?? null]);
    }
    assert.deepEqual(seen, [['acc-1', null], [null, null], ['acc-1', null]]);
  });
}

test('#914 the Supervisor chat on another model starts a new session on the same account, from a summary', TIMEOUT, async (t) => {
  const s = await setup(t);
  const c = await CONVERSATIONS['the Supervisor chat'](s);
  answered(await c.ask('Question one'));
  await s.change({ order: ['acc-2', 'acc-1'] });
  const { message } = await chatOf(s).ask({ question: 'Question two', mock: false, model: 'claude-sonnet-5-5' });
  assert.equal(message.error ?? null, null, message.text);
  const second = s.cli.calls.at(-1);
  assert.deepEqual([accountsOf(s).at(-1), second.providerSessionId ?? null, second.prompt.includes('Question one')], ['acc-1', null, true]);
  assert.equal(readLines(c.usage).at(-1).startReason, 'model-change');
});

test('#914 the mockup designer on another provider gets an account of that provider', TIMEOUT, async (t) => {
  const s = await setup(t);
  const codex = path.join(s.ws.root, 'profiles', 'acc-3');
  await s.change({ accounts: [...s.list, { id: 'acc-3', name: 'Third', provider: 'codex', type: 'subscription', dir: codex }], order: ['acc-1', 'acc-2', 'acc-3'] });
  await design(s, 'Question one');
  await design(s, 'Question two', { provider: 'codex', model: 'gpt-6.2-sol' });
  await design(s, 'Question three');
  assert.deepEqual(s.cli.calls.map((o) => o.accountEnv), [{ CLAUDE_CONFIG_DIR: s.dirs['acc-1'] }, { CODEX_HOME: codex }, { CLAUDE_CONFIG_DIR: s.dirs['acc-1'] }]);
  assert.deepEqual(s.cli.calls.map((o) => o.providerSessionId ?? null), [null, null, null]);
  assert.deepEqual(s.lines().map((l) => l.accountId), ['acc-1', 'acc-3', 'acc-1']);
});

test('#914 with Alternating a new conversation takes the next turn, a later message of the same one does not', TIMEOUT, async (t) => {
  const s = await setup(t, { strategy: 'alternating' });
  const chat = await CONVERSATIONS['the Supervisor chat'](s);
  const join = CALLERS['Join both'](s);
  answered(await chat.ask('Question one'));
  answered(await chat.ask('Question two'));
  answered(await join());
  answered(await chat.ask('Question three'));
  answered(await join());
  assert.deepEqual(accountsOf(s), ['acc-1', 'acc-1', 'acc-2', 'acc-1', 'acc-1']);
  assert.deepEqual(s.entries(), []);
});

// ---- Unchanged -------------------------------------------------------------------------------------------------------------------

test('#914 with Accounts v2 off no caller gets an account of the distribution, and nothing is recorded', TIMEOUT, async (t) => {
  const s = await setup(t, { on: false, oldEnabled: true });
  for (const [name, caller] of Object.entries(CALLERS)) {
    const ask = await caller(s);
    answered(await ask('Question one'));
    assert.equal(s.cli.calls.at(-1).accountEnv === undefined, true, `${name} follows the accounts of Settings`);
  }
  assert.equal(s.cli.calls.length, Object.keys(CALLERS).length);
  assert.deepEqual([s.lines(), s.entries()], [[], []]);
});

test('#914 simulated calls cost nothing and write nothing to the accounts', TIMEOUT, async (t) => {
  const s = await setup(t, { real: false });
  const runDir = endedRun(s, 'simulated', { mock: true });
  const analysis = await analyzeRun({ runDir, question: 'Why?', workflowsDir: s.ws.workflows, skillsDirs: [SKILLS], resolveCommand: () => true });
  const { costUsd } = await report(s, { mock: true });
  const chat = await chatOf(s).ask({ question: 'Where am I?', mock: true });
  const join = await proposeJoin({ conflict: CONFLICT, cwd: s.ws.root, simulated: true });
  const designer = await design(s, 'Bigger title', { simulated: true });
  const review = await reviewTurn({ ...screenOf(s), simulated: true });
  assert.deepEqual([analysis.costUsd, costUsd, chat.message.costUsd, join.costUsd, designer.costUsd, review.costUsd], [0, 0, 0, 0, 0, 0]);
  assert.deepEqual([s.lines(), s.entries()], [[], []]);
});
