// #917 acceptance (written before the code): for the time the owner chose, all work runs on one account, or waits.
// Seams: domains/accounts/exclusive.js, chooseAccount and describeAccount (choice.js), supportTurn and runAgentTurn (what
// every call outside a run goes through), a run built from the workspace's Settings or recovered from its events, and the
// service's channel accounts:nextRun over a real queue. No model is called: providers.runTurn is replaced, or simulated.
// In the runs the clock is node:test's (Date and setTimeout), frozen until `pass` moves it.
// The contract this file pins (the names the issue leaves open are assumptions; the developer implements them):
// - exclusive.js:
//     durationOptions(ws, { accountId, now }) → [{ id, available, until }], in this order: 'window-renewal', 'five-hours',
//       'midnight', 'until-turned-off'. until: UTC ISO, or null (until turned off, or not available).
//     startExclusiveUse(ws, { accountId, duration, revision, now }) → a promise of the saved configuration. duration: an
//       id of the list, 'five-hours' when none is given. A refusal rejects (an outdated revision: code STALE_REVISION).
//     endExclusiveUse(ws, { revision }) → the same; it saves `exclusiveUse: null`.
//     exclusiveUseAt(config, now) → the `exclusiveUse` in force at `now` (epoch ms), else null.
// - the reason of the pick, and of every other account in `skipped`, is 'exclusive-use'.
// - a choice's wait has `exclusiveUse`, the chosen account's id, and run.waiting_credits has it as `exclusive_use`.
require('../../domains/run').useRunComposition();
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runAgentTurn } = require('../../domains/accounts/agent-turn');
const { chooseAccount, describeAccount } = require('../../domains/accounts/choice');
const { recordCall } = require('../../domains/accounts/ledger');
const { pickAccount } = require('../../domains/accounts/run-choice');
const { readConfig, readState, writeConfig, writeState } = require('../../domains/accounts/store');
const { followSupport, supportTurn } = require('../../domains/accounts/support-turn');
const { readSettings, writeSettings } = require('../../domains/workspace/settings');
const { layout, setupWorkspace } = require('../../domains/workspace/workspace');
const providers = require('../../engine/providers');
const { runOptionsFromSettings } = require('../../engine/run-settings');
const { WorkflowRun } = require('../../engine/workflow');
const { makeService, roadmapIssue, startRunAtWork, until: eventually } = require('../service/helpers');

process.env.CRAFTORIO_SIMULATION_ONLY = '1';
process.env.CRAFTORIO_MOCK_DELAY_SCALE = '0.02';

// required inside each test: the module does not exist before the change
const exclusive = () => require('../../domains/accounts/exclusive');

const MINUTE = 60e3;
const HOUR = 60 * MINUTE;
const TIMEOUT = { timeout: 60000 };
const HAIKU = 'claude-haiku-5-5'; // in the price table, which an API account needs
const OPUS = 'claude-opus-5-5'; // not in it
const LUNA = 'gpt-6-luna';
const iso = (at) => new Date(at).toISOString();

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exclusive-917-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  return dir;
}
const fileOf = (ws, name) => path.join(ws.root, 'accounts', name);
const textOf = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
const changeConfig = (ws, patch) => writeConfig(ws, patch, { revision: readConfig(ws).revision });

// ---- The choice: a workspace and a fixed `now` ---------------------------------------------------------------------

const NOW = Date.parse('2026-12-16T15:00:00.000Z');
const READ_AT = iso(NOW - HOUR);
const WINDOW_END = iso(NOW + 2 * HOUR);
const SOONER = iso(NOW + HOUR);
const LATER = iso(NOW + 5 * HOUR);

const reading = (usedPercent, end) => ({ reading: { usedPercent, readAt: READ_AT, end, noLimit: false } });
const NO_LIMIT = { reading: { usedPercent: null, readAt: READ_AT, end: null, noLimit: true } };
const used = (fiveHour) => ({ windows: { 'five-hour': reading(fiveHour, WINDOW_END), weekly: reading(10, iso(NOW + 80 * HOUR)) } });
const sub = (id, { state = {}, ...fields } = {}) => ({ id, fields: { type: 'subscription', ...fields }, state: { ...used(10), ...state } });
const apiKey = (id, { limits = { dailyUsd: 10 }, state = {}, spent = 0 } = {}) => ({ id, fields: { type: 'api' }, limits, state, spent });
const codex = sub('x', { provider: 'codex' });

async function setUp(t, accounts, config = {}, settings = {}) {
  const ws = layout(tempDir(t));
  writeSettings(ws, { timeZone: 'UTC', accountsV2: true, ...settings });
  await writeConfig(ws, /** @type {any} */ ({
    accounts: accounts.map(({ id, fields }) => ({ id, name: `Account ${id}`, provider: 'claude', ...fields })),
    order: accounts.map((a) => a.id),
    limits: Object.fromEntries(accounts.filter((a) => a.limits).map((a) => [a.id, a.limits])),
    ...config,
  }), { revision: 0 });
  await writeState(ws, /** @type {any} */ ({ accounts: Object.fromEntries(accounts.map((a) => [a.id, a.state])) }), { revision: 0 });
  for (const { id, spent } of accounts) {
    if (spent) await recordCall(ws, { id: `call-${id}`, time: READ_AT, accountId: id, model: HAIKU, tokens: null, usd: spent, runId: null });
  }
  return ws;
}
const use = (accountId, until = null) => ({ exclusiveUse: { accountId, since: READ_AT, until } });
const choose = (ws, request = {}) => /** @type {any} */ (chooseAccount(ws, { provider: 'claude', model: HAIKU, runId: 'run-1', now: NOW, ...request }));
const picked = (answer) => (answer.wait ? 'wait' : answer.account.id);
const skippedOf = (answer, id) => answer.skipped.find((s) => s.accountId === id);
const reasonsOf = (answer, id) => Array.from(skippedOf(answer, id)?.reasons ?? []);

for (const [what, chosen, config, settings] of /** @type {[string, any, any, any][]} */ ([
  ['Priority, as the last of the order', sub('z'), {}, {}],
  ['Alternating', sub('z'), { strategy: 'alternating' }, { accountsAlternating: true }],
  ['Smart', sub('z', { state: used(80) }), { strategy: 'smart' }, { accountsSmart: true }],
  ['Subscriptions only, as an API account', apiKey('z'), { policy: 'subscriptions-only' }, {}],
])) {
  test(`#917 the chosen account is picked under ${what}, and every other account of any provider is skipped`, async (t) => {
    const ws = await setUp(t, [sub('a'), sub('b', { paused: true }), codex, chosen], { ...config, ...use('z') }, settings);
    const answer = choose(ws);
    assert.deepEqual([picked(answer), answer.reason], ['z', 'exclusive-use']);
    assert.deepEqual(answer.skipped.map((s) => s.accountId).sort(), ['a', 'b', 'x']);
    for (const id of ['a', 'b', 'x']) assert.equal(reasonsOf(answer, id).includes('exclusive-use'), true, id);
    assert.equal(reasonsOf(answer, 'b').includes('paused'), true, 'its own reason is kept');
    assert.deepEqual([skippedOf(answer, 'a').state, skippedOf(answer, 'b').state], ['connected', 'paused']);
  });
}

for (const [what, chosen] of /** @type {[string, any][]} */ ([['a subscription', sub('a')], ['an API account', apiKey('a')]])) {
  for (const until of [LATER, null]) {
    test(`#917 another provider than that of ${what} waits ${until ? 'until the end of exclusive use' : 'with no known next attempt'}`, async (t) => {
      const ws = await setUp(t, [chosen, codex], use('a', until));
      const answer = choose(ws, { provider: 'codex', model: LUNA });
      assert.equal(picked(answer), 'wait');
      assert.deepEqual([answer.wait.nextAttempt, answer.wait.exclusiveUse], [until, 'a']);
      assert.equal(reasonsOf(answer, 'x').includes('exclusive-use'), true);
      assert.deepEqual(reasonsOf(answer, 'a').filter((r) => ['quota', 'policy'].includes(r)), [], 'no reason the chosen account does not have');
    });
  }
}

for (const [reason, chosen, request = {}] of /** @type {[string, any, any?][]} */ ([
  ['paused', sub('a', { paused: true })],
  ['sign-in-again', sub('a', { state: { signIn: { state: 'sign-in-again', at: READ_AT } } })],
  ['type-to-confirm', sub('a', { type: null })],
  ['model-not-supported', sub('a'), { model: LUNA }],
  ['unknown-price', apiKey('a'), { model: 'claude-custom-unmetered' }],
  ['min-balance', apiKey('a', { limits: { minBalanceUsd: 5 }, state: { balance: { usd: 5, updatedAt: READ_AT } } })],
  ['daily-cap', apiKey('a', { spent: 10 })],
])) {
  test(`#917 ${reason} still holds the chosen account back, and no other account is used`, async (t) => {
    const answer = choose(await setUp(t, [chosen, sub('b')], { policy: 'subscriptions-and-api', ...use('a') }), request);
    assert.equal(picked(answer), 'wait');
    assert.equal(answer.wait.exclusiveUse, 'a');
    assert.equal(reasonsOf(answer, 'a').includes(reason), true);
  });
}

for (const [percent, reserve, expected] of /** @type {[number, boolean, string][]} */ ([[95, false, 'wait'], [95, true, 'a'], [100, true, 'wait']])) {
  test(`#917 at ${percent}% with the reserve ${reserve ? 'on' : 'off'} the chosen account ${expected === 'wait' ? 'stops' : 'goes on'}`, async (t) => {
    const answer = choose(await setUp(t, [sub('a', { state: used(percent) }), sub('b')], { reserve, ...use('a') }));
    assert.equal(picked(answer), expected);
    if (expected === 'a') assert.equal(answer.reason, 'exclusive-use');
  });
}

for (const [what, chosen, until, expected] of /** @type {[string, any, string | null, string | null][]} */ ([
  ['the return of the chosen account, when it comes first', sub('a', { state: used(100) }), LATER, WINDOW_END],
  ['the end of exclusive use, when it comes first', sub('a', { state: used(100) }), SOONER, SOONER],
  ['the return, until turned off', sub('a', { state: used(100) }), null, WINDOW_END],
  ['not known, when the return is not', sub('a', { paused: true }), LATER, null],
])) {
  test(`#917 the next attempt is ${what}`, async (t) => {
    const { wait } = choose(await setUp(t, [chosen, sub('b')], use('a', until)));
    assert.deepEqual([wait?.nextAttempt, wait?.exclusiveUse], [expected, 'a']);
  });
}

test('#917 from its end on the saved rules choose again, with exclusiveUse still in the file', async (t) => {
  const ws = await setUp(t, [sub('a'), sub('b')], use('b', LATER));
  const end = Date.parse(LATER);
  assert.deepEqual([picked(choose(ws, { now: end - 1 })), picked(choose(ws, { now: end }))], ['b', 'a']);
  assert.equal(choose(ws, { now: end }).reason, 'below-threshold');
  const { exclusiveUseAt } = exclusive();
  const config = readConfig(ws);
  assert.deepEqual([exclusiveUseAt(config, end - 1)?.accountId, exclusiveUseAt(config, end)], ['b', null]);
});

test('#917 exclusive use of an account no longer in the list is not in force', async (t) => {
  const ws = await setUp(t, [sub('a')], use('gone'));
  assert.equal(exclusive().exclusiveUseAt(readConfig(ws), NOW), null);
  assert.equal(choose(ws).reason, 'below-threshold');
});

// ---- Durations, start and end --------------------------------------------------------------------------------------

const optionOf = (ws, id, now = NOW) => exclusive().durationOptions(ws, { accountId: 'a', now }).find((o) => o.id === id);
const start917 = (ws, request = {}) => exclusive().startExclusiveUse(ws, { accountId: 'a', revision: readConfig(ws).revision, now: NOW, ...request });

test('#917 the four durations, each with its end', async (t) => {
  const options = exclusive().durationOptions(await setUp(t, [sub('a')]), { accountId: 'a', now: NOW });
  assert.deepEqual(options.map(({ id, available, until }) => ({ id, available, until })), [
    { id: 'window-renewal', available: true, until: WINDOW_END },
    { id: 'five-hours', available: true, until: LATER },
    { id: 'midnight', available: true, until: '2026-12-17T00:00:00.000Z' },
    { id: 'until-turned-off', available: true, until: null },
  ]);
});

for (const [duration, until] of /** @type {[string | undefined, string | null][]} */ ([
  [undefined, LATER], ['window-renewal', WINDOW_END], ['five-hours', LATER], ['midnight', '2026-12-17T00:00:00.000Z'], ['until-turned-off', null],
])) {
  test(`#917 starting with ${duration ?? 'no duration'} saves its end, and only exclusiveUse changes until it is ended`, async (t) => {
    const ws = await setUp(t, [sub('a'), sub('b'), apiKey('k')], { order: ['b', 'a', 'k'], strategy: 'smart', policy: 'api-reserve', reserve: true, threshold: 80 });
    const before = readConfig(ws);
    await start917(ws, duration ? { duration } : {});
    const during = readConfig(ws);
    assert.deepEqual(during, { ...before, revision: before.revision + 1, exclusiveUse: { accountId: 'a', since: iso(NOW), until } });
    await exclusive().endExclusiveUse(ws, { revision: during.revision });
    assert.deepEqual(readConfig(ws), { ...before, revision: before.revision + 2, exclusiveUse: null });
  });
}

for (const [change, now, fiveHours, midnight] of [
  ['forward', '2027-03-14T05:30:00.000Z', '2027-03-14T10:30:00.000Z', '2027-03-15T04:00:00.000Z'],
  ['back', '2026-11-01T04:30:00.000Z', '2026-11-01T09:30:00.000Z', '2026-11-02T05:00:00.000Z'],
]) {
  test(`#917 on the day the clocks go ${change}, 5 hours are elapsed hours and midnight is the workspace's`, async (t) => {
    const ws = await setUp(t, [sub('a')], {}, { timeZone: 'America/New_York' });
    assert.deepEqual(['five-hours', 'midnight'].map((id) => optionOf(ws, id, Date.parse(now)).until), [fiveHours, midnight]);
  });
}

for (const [what, chosen] of /** @type {[string, any][]} */ ([
  ['no reading', { ...sub('a'), state: {} }],
  ['no 5-hour limit', sub('a', { state: { windows: { 'five-hour': NO_LIMIT } } })],
  ['an API account', apiKey('a')],
])) {
  test(`#917 with ${what} the renewal of the window is not available, and starting with it writes nothing`, async (t) => {
    const ws = await setUp(t, [chosen]);
    const { available, until } = optionOf(ws, 'window-renewal');
    assert.deepEqual({ available, until }, { available: false, until: null });
    const before = textOf(fileOf(ws, 'config.json'));
    await assert.rejects(start917(ws, { duration: 'window-renewal' }));
    assert.equal(textOf(fileOf(ws, 'config.json')), before);
  });
}

test('#917 an outdated revision or an unknown account is refused, with nothing written', async (t) => {
  const ws = await setUp(t, [sub('a')]);
  await start917(ws);
  const before = textOf(fileOf(ws, 'config.json'));
  await assert.rejects(start917(ws, { revision: 1 }), { code: 'STALE_REVISION' });
  await assert.rejects(exclusive().endExclusiveUse(ws, { revision: 1 }), { code: 'STALE_REVISION' });
  await assert.rejects(start917(ws, { accountId: 'ghost' }));
  assert.equal(textOf(fileOf(ws, 'config.json')), before);
});

test('#917 the other accounts keep their description before, during and after, and state.json is not written', async (t) => {
  const ws = await setUp(t, [sub('a'), sub('b'), sub('c', { paused: true }), sub('d', { state: used(100) }), apiKey('k'), codex]);
  const others = () => ['b', 'c', 'd', 'k', 'x'].map((accountId) => describeAccount(ws, { accountId, now: NOW }));
  const state = textOf(fileOf(ws, 'state.json'));
  const before = others();
  await start917(ws);
  assert.equal(picked(choose(ws)), 'a');
  assert.deepEqual(others(), before);
  await exclusive().endExclusiveUse(ws, { revision: readConfig(ws).revision });
  assert.deepEqual(others(), before);
  assert.equal(textOf(fileOf(ws, 'state.json')), state);
});

// ---- Calls outside a run --------------------------------------------------------------------------------------------

const CLAUDE_CALL = { type: 'claude-code', model: HAIKU };
const LIMIT = 'Claude usage limit reached';

// a and b of Claude and x of Codex, exclusive use of b
async function support(t, { until = /** @type {string | null} */ (null), paused = false, liveRun = /** @type {(id: string) => any} */ (() => null), reply = /** @type {() => any} */ (() => ({ text: 'ok', usage: null, costUsd: 0 })) } = {}) {
  const root = tempDir(t);
  const ws = /** @type {any} */ ({ root, settings: path.join(root, 'settings.json') });
  writeSettings(ws, { accountsV2: true, timeZone: 'America/Sao_Paulo' });
  const accounts = [['a', 'claude'], ['b', 'claude'], ['x', 'codex']].map(([id, provider]) => ({ id, name: id.toUpperCase(), provider, type: 'subscription', dir: path.join(root, id), paused: id === 'b' && paused }));
  await changeConfig(ws, { accounts, order: ['a', 'b', 'x'] });
  const stop = followSupport({ workspace: () => ws, liveRun, budget: async () => null });
  t.after(stop);
  /** @type {any[]} */
  const calls = [];
  t.mock.method(providers, 'runTurn', async (o) => { calls.push(o); return reply(); });
  return { ws, calls, begin: () => changeConfig(ws, { exclusiveUse: { accountId: 'b', since: iso(Date.now()), until } }) };
}
const accountFor = (request) => supportTurn({ ...CLAUDE_CALL, ...request }, async ({ account }) => /** @type {any} */ (account)?.id);

test('#917 a call outside a run uses the chosen account, also in a conversation that was on another one', async (t) => {
  const { begin } = await support(t);
  await begin();
  assert.deepEqual([await accountFor({}), await accountFor({ accountId: 'a', keepPaused: true }), await accountFor({ accountId: 'b' })], ['b', 'b', 'b']);
});

// the real-run guard is lifted: the call is replaced
function allowReal(t) {
  process.env.CRAFTORIO_SIMULATION_ONLY = '0';
  t.after(() => { process.env.CRAFTORIO_SIMULATION_ONLY = '1'; });
}
const AGENT_CALL = { provider: { type: 'claude-code' }, model: HAIKU, prompt: 'the question' };

test('#917 the Oracle\'s session of another account is left, and a new one starts on the chosen account', async (t) => {
  const { begin, calls } = await support(t);
  await begin();
  allowReal(t);
  const answer = await runAgentTurn({ ...AGENT_CALL, providerSessionId: 's-1', sessionAccountId: 'a', freshPrompt: () => 'the whole conversation' });
  assert.deepEqual([answer.accountId, answer.startedFresh], ['b', true]);
  assert.deepEqual(calls.map((c) => [c.providerSessionId, c.prompt]), [[null, 'the whole conversation']]);
});

const namesExclusiveUse = (nextAttempt) => (/** @type {any} */ e) => {
  assert.deepEqual([e.code, e.nextAttempt], ['CALL_REFUSED', nextAttempt], e.message);
  assert.match(e.message, /exclusive use/i);
  assert.doesNotMatch(e.message, /undefined/);
  return true;
};

test('#917 a call stopped by the chosen account\'s limit is not repeated on another account', async (t) => {
  const { begin, calls, ws } = await support(t, { reply: () => { throw new Error(LIMIT); } });
  await begin();
  allowReal(t);
  await assert.rejects(runAgentTurn(AGENT_CALL), (/** @type {any} */ e) => namesExclusiveUse(readState(ws).accounts.b?.blockedUntil)(e));
  assert.equal(calls.length, 1);
});

for (const [what, options, request, hour] of /** @type {[string, any, any, RegExp][]} */ ([
  ['the chosen account cannot take it', { paused: true }, {}, /not known/],
  ['it needs another provider', { until: '2099-12-16T15:30:00.000Z' }, { type: 'codex-cli', model: LUNA }, /12:30/],
])) {
  test(`#917 a call outside a run is refused when ${what}, naming exclusive use and the next attempt`, async (t) => {
    const { begin } = await support(t, options);
    await begin();
    await assert.rejects(supportTurn({ ...CLAUDE_CALL, ...request }, async () => assert.fail('no call')), (/** @type {any} */ e) => {
      assert.match(e.message, hour);
      return namesExclusiveUse(options.until ?? null)(e);
    });
  });
}

test('#917 a call about a live run stays on that run\'s account, while any other call moves', async (t) => {
  const { begin, ws } = await support(t, { liveRun: (runId) => ({ runId, accountsV2: true }) });
  await pickAccount(ws, { runId: 'r1', provider: 'claude', model: HAIKU, simulated: false });
  await begin();
  assert.deepEqual([await accountFor({ runId: 'r1' }), await accountFor({})], ['a', 'b']);
});

// ---- Runs -------------------------------------------------------------------------------------------------------------

const realTimeout = setTimeout; // the waits of the test itself, also with the clock replaced

async function waitFor(fn, what, ms = 15000) {
  const end = performance.now() + ms;
  while (!fn()) {
    if (performance.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => { realTimeout(r, 5); });
  }
}
// long enough for a call that must not happen to happen
const settle = () => new Promise((r) => { realTimeout(r, 60); });

function freeze(t) {
  const now = Math.floor(Date.now() / 1000) * 1000;
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  return now;
}
const pass = (t, ms) => t.mock.timers.tick(ms);
async function passMinutes(t, minutes) {
  for (let i = 0; i < minutes; i++) {
    pass(t, MINUTE);
    await settle();
  }
}

const turn = (id) => `{ id: ${id}, agent: a, prompt: "do ${id}" }`;
const gate = (id) => `{ id: ${id}, type: human_approval, message: "Go on?" }`;
const FALLBACK = `, fallbacks: ["codex:${LUNA}"]`;
const workflow = (steps, agent = '') => `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: exclusive-917 }
providers:
  claude: { type: claude-code, command: node, args: [] }
  codex: { type: codex-cli, command: node, args: [] }
agents:
  a: { provider: claude, model: ${HAIKU}, session: ephemeral${agent} }
steps:
${steps.map((s) => `  - ${s}`).join('\n')}
`;
const ONE_TURN = workflow([turn('work')], FALLBACK);

const account = (id, more = {}) => ({ id, name: `Account ${id}`, provider: 'claude', type: 'subscription', ...more });
const FIRST = account('first');
const SECOND = account('second');
const CODEX = account('codex', { provider: 'codex' });
const PAUSED = { paused: true };
const limitUntil = (at) => `Claude AI usage limit reached|${at / 1000}`;

async function setup(t, accounts, chosen = /** @type {string | null} */ (null), until = /** @type {number | null} */ (null)) {
  const root = tempDir(t);
  /** @type {(() => any)[]} */
  const stops = [];
  t.after(async () => { for (const stop of stops) await stop(); });
  const ws = setupWorkspace(path.join(root, 'ws'), { persist: false });
  writeSettings(ws, { accountsV2: true, timeZone: 'UTC', accountCooldownMinutes: 60, memoryGuard: { enabled: false, limitPercent: 25, floorPercent: 0 } });
  const list = accounts.map((a) => ({ dir: path.join(root, 'profiles', a.id), ...a }));
  for (const { dir } of list) fs.mkdirSync(dir, { recursive: true });
  const exclusiveUse = (accountId, end = /** @type {number | null} */ (null)) => changeConfig(ws, { exclusiveUse: accountId && { accountId, since: iso(Date.now()), until: end && iso(end) } });
  await changeConfig(ws, { accounts: list, order: list.map((a) => a.id), importedAt: iso(Date.now()) });
  if (chosen) await exclusiveUse(chosen, until);
  return { root, ws, stops, exclusiveUse };
}

// Replaces the call of a CLI. out: { <account id>: the message it fails with }, read at each call → the accounts called
function fakeCalls(t, out = {}) {
  /** @type {string[]} */
  const calls = [];
  t.mock.method(providers, 'runTurn', async (o) => {
    const id = path.basename(String(Object.values(o.accountEnv)[0]));
    calls.push(id);
    o.onItem({ kind: 'spawn', command: 'node', args: [], cwd: o.cwd, env: [] });
    o.onSpawn?.({ pid: 2 ** 30, shim: false });
    if (out[id]) throw new Error(out[id]);
    return { text: 'done', usage: { input: 100, output: 10, cache_read: 0, cache_write: 0, reasoning: 0 }, costUsd: 0, providerSessionId: `cli-${calls.length}`, exitCode: 0 };
  });
  return calls;
}

function start(s, text, { mock = false, ...options } = {}) {
  const file = path.join(s.root, 'wf.yaml');
  fs.writeFileSync(file, text);
  const settings = runOptionsFromSettings({ settings: readSettings(s.ws), ws: s.ws, mock });
  const run = new WorkflowRun({ file, inputs: {}, mock, runsDir: s.ws.runs, skillsDirs: [], ...settings, ...options });
  /** @type {any[]} */
  const events = [];
  run.on('event', (ev) => events.push(structuredClone(ev)));
  const ended = run.start();
  s.stops.push(() => { run.stop(); return ended; });
  const of = (type) => events.filter((e) => e.type === type);
  const result = () => of('workflow.finished')[0];
  const reaches = async (fn, what) => {
    await waitFor(() => fn() || result(), what);
    assert.equal(result() === undefined, true, `${what}: ${result()?.status} ${result()?.error || ''}`);
  };
  return {
    run, events, of,
    async wait() {
      await reaches(() => run.creditWaits.size, 'a wait for an account');
      return of('run.waiting_credits').at(-1);
    },
    atGate: () => reaches(() => run.approvals.size, 'the gate'),
    approve: () => run.resolveApproval([...run.approvals.keys()][0], true),
    async ends() {
      await waitFor(result, 'the end of the run', 5000);
      await ended;
      assert.equal(result().status, 'success', result().error);
    },
  };
}

// The app closed with the run as it is now, `closed` done meanwhile, and opened again
async function reopen(s, text, run, closed, options = {}) {
  const events = structuredClone(run.events);
  await run.run.stop();
  await closed();
  return start(s, text, { ...options, recover: { runId: run.run.runId, events, worktree: null } });
}

for (const [what, end, next, after] of /** @type {[string, number, number, string][]} */ ([
  ['its return, where it goes on', 5 * HOUR, 3 * HOUR, 'first'],
  ['the end of exclusive use, where the saved rules choose', 2 * HOUR, 2 * HOUR, 'second'],
])) {
  test(`#917 at the limit of the chosen account a run waits until ${what}, with no other account or fallback`, TIMEOUT, async (t) => {
    const now = freeze(t);
    const s = await setup(t, [SECOND, FIRST, CODEX], 'first', now + end);
    const out = { first: limitUntil(now + 3 * HOUR) };
    const calls = fakeCalls(t, out);
    const run = start(s, ONE_TURN);
    const { provider, reason, next_attempt: attempt, exclusive_use: chosen } = await run.wait();
    assert.deepEqual({ provider, reason, attempt, chosen }, { provider: 'claude', reason: 'usage-limit', attempt: iso(now + next), chosen: 'first' });
    assert.deepEqual([calls, run.of('agent.fallback').length, run.of('agent.account_switch').length], [['first'], 0, 0]);
    Object.assign(out, { first: null });
    pass(t, next);
    await run.ends();
    assert.deepEqual(calls, ['first', after]);
  });
}

// the wait is one hour long (the cooldown) in every case: nothing but exclusive use ends it earlier
for (const { what, accounts, chosen, lasts = null, change, minutes = 1, expected } of /** @type {any[]} */ ([
  { what: 'is turned off', accounts: [FIRST, CODEX], chosen: 'codex', change: (s) => s.exclusiveUse(null), expected: ['first'] },
  { what: 'is turned off and only the fallback is left', accounts: [account('first', PAUSED), CODEX], chosen: 'first', change: (s) => s.exclusiveUse(null), expected: ['codex'] },
  { what: 'changes account', accounts: [FIRST, SECOND, CODEX], chosen: 'codex', change: (s) => s.exclusiveUse('second'), expected: ['second'] },
  { what: 'expires', accounts: [account('first', PAUSED), SECOND], chosen: 'first', lasts: 3 * MINUTE, change: () => {}, minutes: 2, expected: ['second'] },
])) {
  test(`#917 a run that cannot open a session waits without its fallback, and chooses again within a minute when exclusive use ${what}`, TIMEOUT, async (t) => {
    const now = freeze(t);
    const s = await setup(t, accounts, chosen, lasts && now + lasts);
    const calls = fakeCalls(t);
    const run = start(s, ONE_TURN);
    const wait = await run.wait();
    assert.deepEqual([wait.provider, wait.next_attempt, wait.exclusive_use], ['claude', iso(now + HOUR), chosen]);
    await passMinutes(t, 2);
    assert.deepEqual([calls, run.of('run.waiting_credits').length, run.of('agent.fallback').length], [[], 1, 0], 'the same wait while it is in force');
    await change(s);
    await passMinutes(t, minutes);
    await run.ends();
    assert.deepEqual(calls, expected);
  });
}

test('#917 a run in progress stays on its account, also after a restart, and at a limit moves only to the chosen one', TIMEOUT, async (t) => {
  freeze(t);
  const s = await setup(t, [FIRST, SECOND, account('third')]);
  const out = {};
  const calls = fakeCalls(t, out);
  const text = workflow([turn('draft'), gate('one'), turn('revise'), gate('two'), turn('review')], FALLBACK);
  const before = start(s, text);
  await before.atGate();
  await s.exclusiveUse('third');
  const run = await reopen(s, text, before, () => {});
  await run.atGate();
  run.approve();
  await waitFor(() => calls.length === 2, 'the second turn');
  await run.atGate();
  Object.assign(out, { first: LIMIT });
  run.approve();
  await run.ends();
  assert.deepEqual(calls, ['first', 'first', 'first', 'third']);
  assert.deepEqual(run.of('agent.account_switch').map((e) => [e.from_id, e.to_id, e.choice_reason]), [['first', 'third', 'exclusive-use']]);
});

for (const { when, mock, closed = () => {}, opened = () => {} } of /** @type {any[]} */ ([
  { when: 'after the app opened again', mock: true, opened: (s) => s.exclusiveUse(null) },
  { when: 'while the app was closed', mock: false, closed: (s) => s.exclusiveUse(null) },
])) {
  test(`#917 a wait recovered after a restart keeps the chosen account, and ends within a minute when exclusive use ended ${when}`, TIMEOUT, async (t) => {
    const now = freeze(t);
    const s = await setup(t, [FIRST, SECOND], 'first');
    const calls = fakeCalls(t, { first: limitUntil(now + 3 * HOUR) });
    const before = start(s, ONE_TURN, { mock });
    assert.equal((await before.wait()).exclusive_use, 'first');
    const after = await reopen(s, ONE_TURN, before, () => closed(s), { mock });
    await waitFor(() => after.run.creditWaits.size || after.of('workflow.finished').length, 'the wait to go on');
    if (mock) assert.equal(after.of('run.waiting_credits').length, 1, 'still in force: the wait goes on');
    for (const wait of after.of('run.waiting_credits')) assert.deepEqual([wait.exclusive_use, wait.next_attempt], ['first', iso(now + 3 * HOUR)]);
    await opened(s);
    await passMinutes(t, 1);
    await after.ends();
    assert.deepEqual(calls, ['first', 'second']);
  });
}

// simulated: its limit is in no file, only in the run's log
test('#917 after a restart the end of exclusive use is not taken as the return of the account that reached its limit', TIMEOUT, async (t) => {
  const now = freeze(t);
  const s = await setup(t, [FIRST, CODEX]);
  const out = {};
  const calls = fakeCalls(t, out);
  const text = workflow([turn('draft'), gate('one'), turn('revise')]);
  const before = start(s, text, { mock: true });
  await before.atGate();
  await s.exclusiveUse('codex', now + 10 * HOUR);
  Object.assign(out, { first: limitUntil(now + 90 * MINUTE) });
  before.approve();
  const wait = await before.wait();
  assert.deepEqual([wait.next_attempt, wait.exclusive_use], [iso(now + 10 * HOUR), 'codex']);
  Object.assign(out, { first: null });
  const after = await reopen(s, text, before, async () => {
    pass(t, 2 * HOUR); // past the account's own return
    await s.exclusiveUse(null);
  }, { mock: true });
  await waitFor(() => after.run.creditWaits.size || after.of('workflow.finished').length, 'the run to go on');
  await passMinutes(t, 1);
  await after.ends();
  assert.deepEqual(calls, ['first', 'first', 'first']);
});

test('#917 a run with Accounts v2 off ignores exclusive use', TIMEOUT, async (t) => {
  const s = await setup(t, [FIRST, SECOND], 'second');
  const calls = fakeCalls(t);
  const claude = ['first', 'second'].map((id) => ({ name: id, dir: path.join(s.root, 'profiles', id), enabled: true }));
  await start(s, ONE_TURN, { accountsV2: false, accounts: { claude } }).ends();
  assert.deepEqual(calls, ['first']);
});

// ---- The forecast of the next run ---------------------------------------------------------------------------------------

const QUEUED = `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: next-917 }
inputs:
  task: { type: string, required: true }
  repo_path: { type: string, required: true }
  issue: { type: string, default: "" }
  issues: { type: array, default: [] }
providers:
  claude: { type: claude-code, command: claude }
  codex: { type: codex-cli, command: codex }
agents:
  a: { provider: claude, model: "${OPUS}", session: ephemeral, capabilities: { tools: [read] }${FALLBACK} }
steps:
  - ${turn('work')}
`;

// A service whose only run slot is held by a simulated run, with one roadmap item that waits for it
async function queued(t, accounts, exclusiveUse) {
  let projectId = '';
  let api = /** @type {any} */ (null);
  // the first hook to run: the item must not start when the test's runs are stopped
  t.after(async () => { if (projectId) await api['roadmap:pause']({ projectId }); });
  const root = tempDir(t);
  const { service, ...made } = makeService(t, { cliHome: path.join(root, 'home') });
  ({ api } = made);
  const ws = service.workspace();
  /** @type {any[]} */
  const events = [];
  service.events.on('run:event', (ev) => events.push(ev));
  api['settings:set']({ timeZone: 'UTC', concurrentRuns: { enabled: true, max: 1, perProject: null, countSimulations: true } });
  const { runId: holder } = await startRunAtWork(t, service, api, { file: 'fixture-service.yaml', inputs: {}, mock: true });
  writeSettings(ws, { accountsV2: true });
  const list = accounts.map((a) => ({ dir: path.join(root, 'profiles', a.id), ...a }));
  for (const { dir } of list) fs.mkdirSync(dir, { recursive: true });
  await changeConfig(ws, { accounts: list, order: list.map((a) => a.id), importedAt: iso(Date.now()), exclusiveUse });
  fs.writeFileSync(path.join(ws.workflows, 'next-917.yaml'), QUEUED);
  projectId = (await api['projects:create']({ name: 'demo', folder: fs.mkdtempSync(path.join(root, 'project-')) })).id;
  fs.mkdirSync(ws.backlog, { recursive: true });
  fs.writeFileSync(path.join(ws.backlog, `${projectId}.json`), JSON.stringify({ projectId, platform: 'github', repo: 'https://github.com/o/r', issues: [roadmapIssue(1)] }));
  await api['roadmap:save']({ projectId, stages: [{ name: 'One', items: [{ workflow: 'next-917.yaml', number: 1, mock: true }] }] });
  await api['roadmap:start']({ projectId, simulated: true });
  return {
    files: () => ['config.json', 'state.json', 'runs.json'].map((name) => textOf(fileOf(ws, name))),
    async next() {
      const answer = await api['accounts:nextRun']({});
      assert.equal(answer.ok, true, JSON.stringify(answer));
      return answer.next;
    },
    // the slot is freed and the item starts → the events of its run, up to the first of `type`
    async starts(type) {
      const from = events.length;
      api['run:stop']({ runId: holder });
      const own = () => events.slice(from).filter((e) => e.run_id !== holder);
      await eventually(() => own().some((e) => e.type === type));
      return own();
    },
  };
}

test('#917 the forecast of the next run is the chosen account, as at its start', TIMEOUT, async (t) => {
  const s = await queued(t, [FIRST, SECOND, CODEX], { accountId: 'second', since: iso(Date.now()), until: null });
  const { account: expected, reason } = await s.next();
  assert.deepEqual({ expected, reason }, { expected: { id: 'second', name: 'Account second' }, reason: 'exclusive-use' });
  const { session } = (await s.starts('session.message_received')).find((e) => e.type === 'session.message_received');
  assert.deepEqual([session.account_id, session.choice_reason], ['second', 'exclusive-use']);
});

for (const [what, accounts, chosen, hours] of /** @type {[string, any[], string, number | null][]} */ ([
  ['is the one its fallback leads to', [FIRST, CODEX], 'codex', 5],
  ['of its provider cannot take it', [account('first', PAUSED), SECOND, CODEX], 'first', null],
])) {
  test(`#917 the forecast is the wait of the agent's own provider when the chosen account ${what}, as at the start`, TIMEOUT, async (t) => {
    const until = hours && iso(Date.now() + hours * HOUR);
    const s = await queued(t, accounts, { accountId: chosen, since: iso(Date.now()), until });
    const files = s.files();
    const { provider, model, account: none, wait } = await s.next();
    assert.deepEqual({ provider, model, account: none ?? null }, { provider: 'claude', model: OPUS, account: null });
    assert.deepEqual([Object.keys(wait).sort(), wait.nextAttempt], [['nextAttempt', 'reason'], until]);
    assert.deepEqual(s.files(), files, 'the forecast writes nothing');

    const events = await s.starts('run.waiting_credits');
    const waits = events.find((e) => e.type === 'run.waiting_credits');
    assert.deepEqual([waits.provider, waits.reason, waits.exclusive_use], ['claude', wait.reason, chosen]);
    if (until) assert.equal(waits.next_attempt, until);
    assert.equal(events.some((e) => e.type === 'agent.fallback'), false);
  });
}
