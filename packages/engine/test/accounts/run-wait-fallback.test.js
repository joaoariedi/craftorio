// #912 acceptance (written before the code): with Accounts v2 on, a run whose account reaches its limit switches to
// another account with a summary, then takes the fallback, then waits with the reason and the next attempt.
// Seams: a run built from the workspace's Settings (runOptionsFromSettings), or recovered from its events, the engine
// service over a restart, the run's events, accounts/runs.json and accounts/state.json.
// No model is called: providers.runTurn, the system boundary, is replaced (fakeCalls), except in the simulated run of
// the mock provider and in the service's run, on the fake CLI of fixtures/fake-claude-account.js.
// Where time matters the clock is node:test's (Date and setTimeout), frozen until `pass` moves it.
// The contract this file pins:
// - agent.account_switch: from, to, from_id, to_id, reason (the message), choice_reason, until (null: not known).
// - run.waiting_credits: reason (usage-limit, out-of-credits, account-limit, none-eligible, no-accounts) and
//   next_attempt, the same instant as until. Each new wait, after a check that found nothing, is an event of its own.
// - no entry of the run in accounts/runs.json while it waits.
// Also pinned elsewhere: the flag off (platform/*-312, -584, -651), accounts-out.json and a wait with no session
// (run-choice.test.js), a refused handoff follow-up (run-call-limits.test.js).
require('../../domains/run').useRunComposition();
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { updateBalance } = require('../../domains/accounts/limits');
const { readConfig, readState, writeConfig, writeState } = require('../../domains/accounts/store');
const { readSettings, writeSettings } = require('../../domains/workspace/settings');
const { setupWorkspace } = require('../../domains/workspace/workspace');
const providers = require('../../engine/providers');
const { runOptionsFromSettings } = require('../../engine/run-settings');
const { WorkflowRun } = require('../../engine/workflow');
const { createService } = require('../../service');

process.env.CRAFTORIO_SIMULATION_ONLY = '1';
process.env.CRAFTORIO_MOCK_DELAY_SCALE = '0.02';

const MINUTE = 60e3;
const HOUR = 60 * MINUTE;
const TIMEOUT = { timeout: 60000 };
const OUT_OF_CREDITS = 'Credit balance is too low';
const LIMIT = 'Claude usage limit reached';
const limitUntil = (at) => `Claude AI usage limit reached|${at / 1000}`;
const iso = (at) => new Date(at).toISOString();

// ---- Workflows --------------------------------------------------------------------------------------------------

const turn = (id, agent = 'a') => `{ id: ${id}, agent: ${agent}, prompt: "do ${id}" }`;
const GATE = '{ id: approve, type: human_approval, message: "Go on?" }';
const BOTH = '{ id: both, agents: [a, b], prompt: "go" }';

// b's model tells its calls from a's
const workflow = (steps, { session = 'ephemeral', agent = '', more = '' } = {}) => `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: wait-fallback-912 }
providers:
  claude: { type: claude-code, command: node, args: [], resume_args: ["--resume", "{{ session_id }}"] }
  codex: { type: codex-cli, command: node, args: [] }
${more}agents:
  a: { provider: claude, model: claude-haiku-5-5, session: ${session}${agent} }
  b: { provider: claude, model: claude-sonnet-5-5, session: ${session}${agent} }
steps:
${steps.map((s) => `  - ${s}`).join('\n')}
`;
const ONE_TURN = workflow([turn('work')]);
const FALLBACK = { agent: ', fallbacks: ["codex:gpt-6-luna"]' };

// ---- Workspace, clock, calls and runs ----------------------------------------------------------------------------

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

// Replaces the clock, at a whole second: → the time it starts at
function freeze(t) {
  const now = Math.floor(Date.now() / 1000) * 1000;
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  return now;
}
const pass = (t, ms) => t.mock.timers.tick(ms);

const account = (id, more = {}) => ({ id, name: id[0].toUpperCase() + id.slice(1), provider: 'claude', type: 'subscription', ...more });
const FIRST = account('first');
const SECOND = account('second');
const THIRD = account('third');
const CODEX = account('codex', { provider: 'codex' });
const API = { type: 'api' };
const PAUSED = { paused: true };

// A workspace with these accounts, in this order, the subscriptions with room left
async function setup(t, accounts = [FIRST, SECOND], { config = {}, settings = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'run-wait-fallback-912-'));
  /** @type {(() => any)[]} */
  const stops = []; // runs and services, ended before the folder is removed
  t.after(async () => {
    for (const stop of stops) await stop();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  const ws = setupWorkspace(path.join(root, 'ws'), { persist: false });
  writeSettings(ws, { accountsV2: true, timeZone: 'UTC', memoryGuard: { enabled: false, limitPercent: 25, floorPercent: 0 }, ...settings });
  const list = accounts.map((a) => ({ dir: path.join(root, 'profiles', a.id), ...a }));
  for (const { dir } of list) fs.mkdirSync(dir, { recursive: true });
  const change = (patch) => writeConfig(ws, /** @type {any} */ (patch), { revision: readConfig(ws).revision });
  await change({ accounts: list, order: list.map((a) => a.id), importedAt: iso(Date.now()), ...config });
  const reading = (left) => ({ reading: { usedPercent: 10, readAt: iso(Date.now()), end: iso(Date.now() + left), noLimit: false } });
  await writeState(ws, /** @type {any} */ ({
    accounts: Object.fromEntries(list.filter((a) => a.type === 'subscription').map(({ id }) => [id, { windows: { 'five-hour': reading(2 * HOUR), weekly: reading(48 * HOUR) } }])),
  }), { revision: readState(ws).revision });
  const file = (name) => path.join(ws.root, 'accounts', name);
  const saved = () => JSON.parse(fs.readFileSync(file('runs.json'), 'utf8'));
  return {
    root, ws, stops, change, file, saved,
    entries: () => saved().runs.map((e) => `${e.provider} ${e.accountId}`),
    changeAccount: (id, fields) => change({ accounts: readConfig(ws).accounts.map((a) => (a.id === id ? { ...a, ...fields } : a)) }),
    remove: (id) => change({ accounts: readConfig(ws).accounts.filter((a) => a.id !== id), order: readConfig(ws).order.filter((o) => o !== id) }),
  };
}

let sessions = 0;
const NOTE = '```handoff\n- Goal: the note of the agent\n```';

// Replaces the call of a CLI. out: { <account id>: the message it fails with }, read at each call. → the calls made
function fakeCalls(t, out = {}, { costUsd = 0, before = /** @type {(call: any) => any} */ (() => {}) } = {}) {
  /** @type {any[]} */
  const calls = [];
  t.mock.method(providers, 'runTurn', async (o) => {
    const [dir] = Object.values(o.accountEnv);
    const call = { account: dir ? path.basename(String(dir)) : null, step: o.hint.stepId, model: o.model, prompt: o.prompt, resumed: o.providerSessionId || null, session: `cli-${++sessions}` };
    calls.push(call);
    o.onItem({ kind: 'spawn', command: 'node', args: [], cwd: o.cwd, env: [] });
    o.onSpawn?.({ pid: 2 ** 30, shim: false });
    await before(call);
    if (out[call.account]) throw new Error(out[call.account]);
    return { text: `done\n\n${NOTE}`, usage: { input: 100, output: 10, cache_read: 0, cache_write: 0, reasoning: 0 }, costUsd, providerSessionId: call.session, exitCode: 0 };
  });
  return calls;
}
const on = (calls) => calls.map((c) => c.account);

function start(s, text, { mock = false, ...options } = {}) {
  const file = path.join(s.root, 'wf.yaml');
  fs.writeFileSync(file, text);
  const settings = runOptionsFromSettings({ settings: readSettings(s.ws), ws: s.ws, mock });
  const run = new WorkflowRun({ file, inputs: {}, mock, runsDir: s.ws.runs, skillsDirs: [], ...settings, ...options });
  /** @type {any[]} */
  const events = [];
  run.on('event', (ev) => events.push(structuredClone(ev)));
  const ended = run.start();
  const stop = () => { run.stop(); return ended; };
  s.stops.push(stop);
  const of = (type) => events.filter((e) => e.type === type);
  const result = () => of('workflow.finished')[0];
  const goesOn = (what) => assert.equal(result() === undefined, true, `${what}: ${result()?.status} ${result()?.error || ''}`);
  // waits for a point the run gets to by itself: one that stays in a wait for an account never does
  const reaches = (fn, what) => {
    let since = performance.now();
    return waitFor(() => {
      if (!run.creditWaits.size) since = performance.now();
      if (performance.now() - since > 2000) throw new Error(`the run waits for an account instead of reaching ${what}`);
      return fn();
    }, what);
  };
  return {
    run, events, of, stop, goesOn,
    accountsOf: (step) => of('session.message_received').filter((e) => e.step_id === step).map((e) => e.session.account_id),
    // the nth wait of the run, once it is in it
    async wait(n = 1) {
      await waitFor(() => of('run.waiting_credits').length >= n || result(), `wait ${n} for an account`);
      goesOn('the run waits');
      return of('run.waiting_credits')[n - 1];
    },
    async atGate() {
      await reaches(() => run.approvals.size || result(), 'the gate');
      goesOn('the run waits at its gate');
    },
    approve: () => run.resolveApproval([...run.approvals.keys()][0], true),
    async ends(status = 'success') {
      await reaches(result, 'its end');
      await ended;
      assert.equal(result().status, status, result().error);
      return result();
    },
  };
}

// The app closed with the run as it is now, `closed` done meanwhile, and opened again
async function reopen(s, text, run, closed, options = {}) {
  const events = structuredClone(run.events);
  await run.stop();
  await closed();
  return start(s, text, { ...options, recover: { runId: run.run.runId, events, worktree: null } });
}

// ---- Switch ----------------------------------------------------------------------------------------------------------

for (const [what, message, until] of /** @type {[string, string, (now: number) => string | null][]} */ ([
  ['the provider\'s usage limit', 'reset', (now) => iso(now + 3 * HOUR)],
  ['out of credits', OUT_OF_CREDITS, () => null],
])) {
  test(`#912 at ${what} the same turn repeats on the next account, in a new conversation from the handoff note`, TIMEOUT, async (t) => {
    const now = freeze(t);
    const text = message === 'reset' ? limitUntil(now + 3 * HOUR) : message;
    const s = await setup(t);
    const out = {};
    const calls = fakeCalls(t, out);
    const run = start(s, workflow([turn('draft'), GATE, turn('revise')], { session: 'persistent' }));
    await run.atGate();
    Object.assign(out, { first: text });
    run.approve();
    await run.ends();

    assert.deepEqual(calls.map((c) => [c.step, c.account]), [['draft', 'first'], ['revise', 'first'], ['revise', 'second']]);
    assert.deepEqual([calls[1].resumed, calls[2].resumed], [calls[0].session, null]);
    assert.match(calls[2].prompt, /<handoff_note>\n- Goal: the note of the agent/);
    assert.deepEqual(run.of('agent.account_switch').map(({ agent, step_id, provider, from, to, from_id, to_id, reason, choice_reason, until: back }) => (
      { agent, step_id, provider, from, to, from_id, to_id, reason, choice_reason, until: back })), [{
      agent: 'a', step_id: 'revise', provider: 'claude', from: 'First', to: 'Second', from_id: 'first', to_id: 'second', reason: text, choice_reason: 'below-threshold', until: until(now),
    }]);
  });
}

for (const [what, limits, says, balance] of /** @type {[string, any, RegExp, number | null][]} */ ([
  ['its own cap', { dailyUsd: 0.5 }, /daily/i, null],
  ['its minimum balance', { minBalanceUsd: 5 }, /minimum/i, 3],
  ['missing limits', {}, /neither a minimum balance nor a spending cap/i, null],
  ['an unknown balance', { minBalanceUsd: 5 }, /balance was never given/i, null],
])) {
  test(`#912 an API account stopped by ${what} starts no call and the turn runs on the next account`, TIMEOUT, async (t) => {
    const s = await setup(t, [account('first', API), SECOND], { config: { policy: 'subscriptions-and-api', limits: { first: { dailyUsd: 100 } } } });
    const calls = fakeCalls(t, {}, { costUsd: 1 });
    const run = start(s, workflow([turn('draft'), GATE, turn('revise')], { session: 'persistent' }));
    await run.atGate();
    await s.change({ limits: { first: limits } });
    if (balance) await updateBalance(s.ws, { accountId: 'first', usd: balance, now: Date.now() });
    run.approve();
    await run.ends();

    assert.deepEqual(calls.map((c) => [c.step, c.account]), [['draft', 'first'], ['revise', 'second']]);
    const [change, ...more] = run.of('agent.account_switch');
    assert.equal(more.length, 0);
    assert.deepEqual([change.from_id, change.to_id, change.choice_reason], ['first', 'second', 'below-threshold']);
    assert.match(change.reason, says);
    assert.equal(readState(s.ws).accounts.first?.blockedUntil ?? null, null, 'an own limit is no block of the provider');
  });
}

// Alternating would give a second choice the third account
for (const [when, ready] of /** @type {[string, (calls: any[]) => boolean][]} */ ([
  ['together', (calls) => calls.length >= 2],
  ['one after the other', (calls) => calls.some((c) => c.account === 'second')],
])) {
  test(`#912 two agents that reach the limit of the same account ${when} end on the same new account`, TIMEOUT, async (t) => {
    const s = await setup(t, [FIRST, SECOND, THIRD], { config: { strategy: 'alternating' }, settings: { accountsAlternating: true } });
    const calls = fakeCalls(t, { first: LIMIT }, {
      before: async (call) => {
        if (call.account !== 'first') return;
        await waitFor(() => calls.filter((c) => c.account === 'first').length === 2, 'both agents on the first account');
        if (call.model === 'claude-sonnet-5-5') await waitFor(() => ready(calls), 'the other agent', 5000);
      },
    });
    const run = start(s, workflow([BOTH, GATE]));
    await run.atGate();
    assert.deepEqual(run.accountsOf('both'), ['second', 'second']);
    assert.deepEqual(s.entries(), ['claude second'], 'one entry for the run and its provider');
  });
}

test('#912 an agent with an open session on an account another agent used up moves at its next turn, with no call on it', TIMEOUT, async (t) => {
  const now = freeze(t);
  const s = await setup(t);
  const out = {};
  const calls = fakeCalls(t, out);
  const run = start(s, workflow([turn('draft', 'b'), GATE, turn('work'), turn('review', 'b')], { session: 'persistent' }));
  await run.atGate();
  Object.assign(out, { first: limitUntil(now + 3 * HOUR) });
  run.approve();
  await run.ends();
  assert.deepEqual(calls.map((c) => [c.step, c.account]), [['draft', 'first'], ['work', 'first'], ['work', 'second'], ['review', 'second']]);
  assert.equal(calls[3].resumed, null, 'a new conversation');
  assert.match(calls[3].prompt, /<handoff_note>\n- Goal: the note of the agent/);
  assert.deepEqual(run.of('agent.account_switch').map((e) => [e.agent, e.step_id, e.from_id, e.to_id, e.choice_reason, e.until]), [
    ['a', 'work', 'first', 'second', 'below-threshold', iso(now + 3 * HOUR)],
    ['b', 'review', 'first', 'second', 'below-threshold', iso(now + 3 * HOUR)],
  ]);
});

// ---- The limit and the other runs ------------------------------------------------------------------------------------

test('#912 another run that starts before the return skips the account that reached its limit', TIMEOUT, async (t) => {
  const now = freeze(t);
  const s = await setup(t);
  const calls = fakeCalls(t, { first: limitUntil(now + 3 * HOUR) });
  await start(s, ONE_TURN).ends();
  pass(t, HOUR);
  await start(s, ONE_TURN).ends();
  assert.deepEqual(on(calls), ['first', 'second', 'second']);
  assert.equal(readState(s.ws).accounts.first.blockedUntil, iso(now + 3 * HOUR));
});

test('#912 a simulated limit moves the simulated run and changes nothing in state.json', TIMEOUT, async (t) => {
  const s = await setup(t);
  const before = fs.readFileSync(s.file('state.json'), 'utf8');
  const run = start(s, ONE_TURN, { mock: true, mockSequences: { usage_limits: ['claude@First'] } });
  await run.ends();
  assert.deepEqual(run.accountsOf('work'), ['second']);
  assert.equal(fs.readFileSync(s.file('state.json'), 'utf8'), before);
});

// ---- Order: account, fallback, wait --------------------------------------------------------------------------------------

test('#912 the fallback is not taken while another account of the provider is eligible', TIMEOUT, async (t) => {
  const s = await setup(t, [FIRST, SECOND, CODEX]);
  const calls = fakeCalls(t, { first: LIMIT });
  const run = start(s, workflow([turn('work')], FALLBACK));
  await run.ends();
  assert.deepEqual(on(calls), ['first', 'second']);
  assert.equal(run.of('agent.fallback').length, 0);
});

test('#912 with no eligible account left the fallback gets its own pick by the policy, also for an agent that starts later', TIMEOUT, async (t) => {
  const s = await setup(t, [FIRST, SECOND, account('codex-key', { provider: 'codex', ...API }), CODEX], {
    config: { policy: 'subscriptions-only', limits: { 'codex-key': { dailyUsd: 100 } } },
  });
  const calls = fakeCalls(t, { first: LIMIT, second: LIMIT });
  const run = start(s, workflow([turn('work'), GATE, turn('review', 'b')], FALLBACK));
  await run.atGate();
  assert.deepEqual(on(calls), ['first', 'second', 'codex']);
  assert.equal(s.entries().includes('codex codex'), true, 'the fallback\'s account is recorded');
  run.approve();
  await run.ends();
  assert.deepEqual(calls.slice(3).map((c) => [c.step, c.account]), [['review', 'codex']], 'no call on an account known to be out');
  assert.deepEqual(run.of('agent.fallback').map((e) => e.agent), ['a', 'b']);
  assert.equal(run.of('run.waiting_credits').length, 0);
});

test('#912 with the fallback out too the run waits', TIMEOUT, async (t) => {
  const s = await setup(t, [FIRST, CODEX]);
  const calls = fakeCalls(t, { first: LIMIT, codex: 'usage limit reached' });
  const run = start(s, workflow([turn('work')], FALLBACK));
  const wait = await run.wait();
  assert.deepEqual([wait.provider, wait.reason], ['codex', 'usage-limit']);
  assert.deepEqual(on(calls), ['first', 'codex']);
});

// ---- Wait ----------------------------------------------------------------------------------------------------------------

const nextDay = (now) => new Date(now).setUTCHours(24, 0, 0, 0);
for (const { reason, what, accounts = [FIRST], limits = {}, out = () => ({}), step = 'draft', next = (now) => now + HOUR } of /** @type {any[]} */ ([
  { reason: 'usage-limit', what: 'a usage limit with its reset', out: (now) => ({ first: limitUntil(now + 3 * HOUR) }), next: (now) => now + 3 * HOUR },
  { reason: 'usage-limit', what: 'a usage limit with no reset', out: () => ({ first: LIMIT }) },
  { reason: 'out-of-credits', what: 'out of credits', out: () => ({ first: OUT_OF_CREDITS }) },
  { reason: 'account-limit', what: 'a reached cap', accounts: [account('first', API)], limits: { first: { dailyUsd: 1 } }, step: 'revise', next: nextDay },
  { reason: 'none-eligible', what: 'every account paused', accounts: [account('first', PAUSED)] },
  { reason: 'no-accounts', what: 'no account of the provider', accounts: [CODEX] },
])) {
  test(`#912 the wait says ${reason} and its next attempt after ${what}, and Stop ends it`, TIMEOUT, async (t) => {
    const now = freeze(t);
    const s = await setup(t, accounts, { config: { policy: 'subscriptions-and-api', limits } });
    const calls = fakeCalls(t, out(now), { costUsd: 1 });
    const run = start(s, workflow([turn('draft'), turn('revise')]));
    const wait = await run.wait();
    assert.deepEqual(
      { agent: wait.agent, step_id: wait.step_id, provider: wait.provider, reason: wait.reason, next_attempt: wait.next_attempt, until: wait.until },
      { agent: 'a', step_id: step, provider: 'claude', reason, next_attempt: iso(next(now)), until: iso(next(now)) },
    );
    const made = calls.length;
    await run.stop();
    await run.ends('cancelled');
    assert.equal(calls.length, made);
  });
}

test('#912 a waiting run has no entry in runs.json and does not move the turn of Alternating', TIMEOUT, async (t) => {
  const s = await setup(t, [FIRST, account('second', PAUSED)], { config: { strategy: 'alternating' }, settings: { accountsAlternating: true } });
  fakeCalls(t, { first: LIMIT });
  await start(s, ONE_TURN).wait();
  assert.deepEqual(s.entries(), []);
  assert.deepEqual(s.saved().turns.map((e) => [e.provider, e.accountId]), [['claude', 'first']]);
});

test('#912 the wait ends at the earliest return; an account paused meanwhile is not picked, one resumed is', TIMEOUT, async (t) => {
  const now = freeze(t);
  const s = await setup(t, [FIRST, SECOND, account('third', PAUSED)]);
  const calls = fakeCalls(t, { first: limitUntil(now + 3 * HOUR), second: limitUntil(now + 90 * MINUTE) });
  const run = start(s, ONE_TURN);
  assert.equal((await run.wait()).next_attempt, iso(now + 90 * MINUTE));
  await s.changeAccount('second', PAUSED);
  await s.changeAccount('third', { paused: false });
  pass(t, 90 * MINUTE);
  await run.ends();
  assert.deepEqual(on(calls), ['first', 'second', 'third']);
});

test('#912 when the account that returns was removed meanwhile, the run waits for the next return', TIMEOUT, async (t) => {
  const now = freeze(t);
  const s = await setup(t);
  const out = { first: limitUntil(now + 3 * HOUR), second: limitUntil(now + 90 * MINUTE) };
  const calls = fakeCalls(t, out);
  const run = start(s, ONE_TURN);
  await run.wait();
  await s.remove('second');
  pass(t, 90 * MINUTE);
  assert.equal((await run.wait(2)).next_attempt, iso(now + 3 * HOUR));
  assert.deepEqual(on(calls), ['first', 'second']);
  Object.assign(out, { first: null });
  pass(t, 90 * MINUTE);
  await run.ends();
  assert.deepEqual(on(calls), ['first', 'second', 'first']);
});

for (const minutes of [30, 60, 120]) {
  test(`#912 with no known return the run checks again every ${minutes} minutes, the owner's interval`, TIMEOUT, async (t) => {
    const now = freeze(t);
    const interval = minutes * MINUTE;
    const s = await setup(t, [account('first', PAUSED)], { settings: { accountCooldownMinutes: minutes } });
    const calls = fakeCalls(t);
    const run = start(s, ONE_TURN);
    for (const n of [1, 2, 3]) {
      assert.equal((await run.wait(n)).next_attempt, iso(now + n * interval));
      if (n === 3) break;
      pass(t, interval - 1);
      await settle();
      assert.equal(run.of('run.waiting_credits').length, n, 'no check before the interval');
      pass(t, 1);
    }
    await s.changeAccount('first', { paused: false });
    pass(t, interval);
    await run.ends();
    assert.deepEqual(on(calls), ['first']);
  });
}

test('#912 out of credits the run tries again at each interval until there are credits, with no switch to the same account', TIMEOUT, async (t) => {
  const now = freeze(t);
  const s = await setup(t, [FIRST], { settings: { accountCooldownMinutes: 30 } });
  const out = { first: OUT_OF_CREDITS };
  const calls = fakeCalls(t, out);
  const run = start(s, ONE_TURN);
  for (const n of [1, 2]) {
    const wait = await run.wait(n);
    assert.deepEqual([wait.reason, wait.next_attempt], ['out-of-credits', iso(now + n * 30 * MINUTE)]);
    assert.equal(calls.length, n);
    if (n === 2) Object.assign(out, { first: null });
    pass(t, 30 * MINUTE);
  }
  await run.ends();
  assert.deepEqual(on(calls), ['first', 'first', 'first']);
  assert.equal(run.of('agent.account_switch').length, 0);
});

for (const restart of [false, true]) {
  test(`#912 two agents that wait together both go on when the account is back${restart ? ', also after a restart' : ''}`, TIMEOUT, async (t) => {
    const now = freeze(t);
    const s = await setup(t, [FIRST]);
    const out = { first: limitUntil(now + 90 * MINUTE) };
    let run;
    // one after the other: two that ask for the same slot at once would wait on the frozen clock
    const turns = async ({ model }) => {
      if (calls.length < 3) await waitFor(() => calls.length === 2, 'both agents on the account');
      if (model === 'claude-sonnet-5-5') await waitFor(() => run.of(calls.length < 3 ? 'run.waiting_credits' : 'session.message_received').length, 'the other agent');
    };
    const calls = fakeCalls(t, out, { before: turns });
    run = start(s, workflow([BOTH]));
    await run.wait(2);
    assert.deepEqual(run.of('run.waiting_credits').map((e) => [e.agent, e.next_attempt]).sort(), [['a', iso(now + 90 * MINUTE)], ['b', iso(now + 90 * MINUTE)]]);
    if (restart) {
      run = await reopen(s, workflow([BOTH]), run, () => {});
      await waitFor(() => run.run.creditWaits.size === 2 || calls.length > 2 || run.of('workflow.finished').length, 'both waits to go on');
    }
    pass(t, 90 * MINUTE - 1);
    await settle();
    assert.equal(calls.length, 2, 'no call before the next attempt');
    Object.assign(out, { first: null });
    pass(t, 1);
    await run.ends();
    assert.deepEqual(calls.slice(2).map((c) => c.model).sort(), ['claude-haiku-5-5', 'claude-sonnet-5-5']);
  });
}

test('#912 with the flag off the switch and the wait have none of the new fields', TIMEOUT, async (t) => {
  const now = freeze(t);
  const s = await setup(t);
  fakeCalls(t, { first: limitUntil(now + HOUR), second: limitUntil(now + HOUR) });
  const claude = ['first', 'second'].map((id) => ({ name: id, dir: path.join(s.root, 'profiles', id), enabled: true }));
  const run = start(s, ONE_TURN, { accountsV2: false, accounts: { claude } });
  await run.wait();
  const events = [...run.of('agent.account_switch'), ...run.of('run.waiting_credits')];
  assert.deepEqual(events.map((e) => e.type), ['agent.account_switch', 'run.waiting_credits']);
  const [change, wait] = events;
  assert.deepEqual(['from_id', 'to_id', 'choice_reason'].filter((k) => k in change), []);
  assert.deepEqual(['reason', 'next_attempt'].filter((k) => k in wait), []);
});

// ---- Still a failure -------------------------------------------------------------------------------------------------------

for (const { what, says, budget, breakIt = () => {} } of /** @type {any[]} */ ([
  { what: 'a reached general budget', says: /Monthly budget for Claude Code reached/, budget: { claude: { name: 'Claude Code', limitUsd: 1, usedUsd: 0, blockOnLimit: true } } },
  { what: 'a ledger that cannot be read', says: /ledger/i, breakIt: (s) => { fs.rmSync(s.file('ledger.jsonl')); fs.mkdirSync(s.file('ledger.jsonl')); } },
  { what: 'a damaged config.json', says: /config\.json/, breakIt: (s) => fs.writeFileSync(s.file('config.json'), '{') },
])) {
  test(`#912 ${what} fails the step with no switch, fallback or wait`, TIMEOUT, async (t) => {
    const s = await setup(t, [account('first', API), SECOND, CODEX], { config: { policy: 'subscriptions-and-api', limits: { first: { dailyUsd: 100 } } } });
    const calls = fakeCalls(t, {}, { costUsd: 1 });
    const run = start(s, workflow([turn('draft'), GATE, turn('revise')], { session: 'persistent', ...FALLBACK }), budget ? { budget } : {});
    await run.atGate();
    breakIt(s);
    run.approve();
    assert.match((await run.ends('failed')).error, says);
    assert.deepEqual(on(calls), ['first']);
    assert.deepEqual(['agent.account_switch', 'agent.fallback', 'run.waiting_credits'].flatMap((type) => run.of(type)).length, 0);
  });
}

test('#912 an automatic retrospective at a limit makes its one turn and fails, with no switch', TIMEOUT, async (t) => {
  const s = await setup(t);
  fs.mkdirSync(path.join(s.ws.runs, 'analyzed'), { recursive: true });
  fs.writeFileSync(path.join(s.ws.runs, 'analyzed', 'events.jsonl'), '{"type":"workflow.started","workflow":"feature"}\n');
  const calls = fakeCalls(t, { first: LIMIT });
  const run = start(s, ONE_TURN, {
    mock: true,
    file: path.resolve(__dirname, '../../../../workflows/retrospective.yaml'),
    inputs: { run_id: 'analyzed' },
    retrospectiveTrigger: { kind: 'repeat', workflow: 'feature', step: 'suite', runId: 'analyzed', focus: 'npm test failed' },
    admitRetrospective: async () => true,
  });
  assert.match((await run.ends('failed')).error, /usage limit/);
  assert.deepEqual(on(calls), ['first']);
});

// ---- Restart ------------------------------------------------------------------------------------------------------------------

// a simulation leaves nothing in state.json: which accounts are out comes from the run's own log
for (const mock of [false, true]) {
  test(`#912 a ${mock ? 'simulated' : 'real'} run closed while it waited goes on waiting, with the same reason and next attempt`, TIMEOUT, async (t) => {
    const now = freeze(t);
    const s = await setup(t);
    const out = { first: limitUntil(now + 3 * HOUR), second: limitUntil(now + 90 * MINUTE) };
    const calls = fakeCalls(t, out);
    const before = start(s, ONE_TURN, { mock });
    const wait = await before.wait();
    pass(t, 20 * MINUTE);
    const after = await reopen(s, ONE_TURN, before, () => pass(t, 20 * MINUTE), { mock });
    await waitFor(() => after.run.creditWaits.size || calls.length > 2 || after.of('workflow.finished').length, 'the wait to go on');
    after.goesOn('the run waits');
    const last = [...before.of('run.waiting_credits'), ...after.of('run.waiting_credits')].at(-1);
    assert.deepEqual([last.reason, last.next_attempt], ['usage-limit', iso(now + 90 * MINUTE)]);
    assert.deepEqual([wait.reason, wait.next_attempt], [last.reason, last.next_attempt]);

    pass(t, 50 * MINUTE - 1);
    await settle();
    assert.deepEqual(on(calls), ['first', 'second'], 'no call before the next attempt');
    Object.assign(out, { second: null });
    pass(t, 1);
    await after.ends();
    assert.deepEqual(on(calls), ['first', 'second', 'second']);
  });
}

test('#912 after a restart an agent with an open session on the limited account makes no call before the next attempt either', TIMEOUT, async (t) => {
  const now = freeze(t);
  const s = await setup(t, [FIRST]);
  let limited = true;
  let after;
  // a reaches the limit once b has answered: b keeps its conversation on that account. Never two calls that end at
  // once: they would wait for the same slot on the frozen clock
  const calls = fakeCalls(t, {}, {
    before: async ({ model }) => {
      const b = model === 'claude-sonnet-5-5';
      if (!limited && b) await waitFor(() => after.of('session.message_received').length, 'the answer of a');
      if (!limited || b) return;
      await waitFor(() => first.of('session.message_received').length, 'the answer of b');
      throw new Error(limitUntil(now + 90 * MINUTE));
    },
  });
  const text = workflow([BOTH], { session: 'persistent' });
  const first = start(s, text);
  await first.wait();
  after = await reopen(s, text, first, () => pass(t, 20 * MINUTE));
  await waitFor(() => after.run.creditWaits.size || calls.length > 2 || after.of('workflow.finished').length, 'the wait to go on');
  await settle();
  assert.deepEqual(calls.slice(2).map((c) => [c.model, c.account]), [], 'no call before the next attempt');
  limited = false;
  pass(t, 70 * MINUTE);
  await after.ends();
});

test('#912 a simulated run recovered after two fallbacks in a row keeps the return its provider gave', TIMEOUT, async (t) => {
  const now = freeze(t);
  const s = await setup(t, [FIRST, account('codex', { provider: 'codex', ...PAUSED }), account('grok', { provider: 'grok', ...PAUSED })]);
  const calls = fakeCalls(t, { first: limitUntil(now + 3 * HOUR) });
  const text = workflow([turn('work')], {
    agent: ', fallbacks: ["codex:gpt-6-luna", "grok:grok-5"]',
    more: '  grok: { type: grok-cli, command: node, args: [] }\n',
  });
  const before = start(s, text, { mock: true });
  await before.wait();
  assert.equal(before.of('agent.fallback').length, 2);
  const after = await reopen(s, text, before, () => pass(t, 10 * MINUTE), { mock: true });
  await waitFor(() => after.run.creditWaits.size || after.of('workflow.finished').length, 'the wait to go on');
  pass(t, HOUR); // past the wait on the last fallback, before the first account is back
  await settle();
  after.goesOn('the run waits');
  assert.deepEqual(on(calls), ['first'], 'no call on the account before its return');
});

test('#912 a run opened after its next attempt passed chooses at once, among the accounts of now', TIMEOUT, async (t) => {
  const now = freeze(t);
  const s = await setup(t, [FIRST, account('second', PAUSED)]);
  const calls = fakeCalls(t, { first: limitUntil(now + HOUR) });
  const before = start(s, ONE_TURN);
  await before.wait();
  const after = await reopen(s, ONE_TURN, before, async () => {
    await s.changeAccount('first', PAUSED);
    await s.changeAccount('second', { paused: false });
    pass(t, 5 * HOUR);
  });
  await after.ends();
  assert.deepEqual(on(calls), ['first', 'second']);
  assert.equal(after.of('run.waiting_credits').length, 0);
});

test('#912 a run that had switched stays on its new account after a restart, by id, whatever the names', TIMEOUT, async (t) => {
  const now = freeze(t);
  const text = workflow([turn('draft'), GATE, turn('revise'), turn('review', 'b')], { session: 'persistent' });
  const s = await setup(t);
  const out = { first: limitUntil(now + HOUR) };
  const calls = fakeCalls(t, out);
  const before = start(s, text);
  await before.atGate();
  Object.assign(out, { first: null });
  const after = await reopen(s, text, before, async () => {
    await s.changeAccount('second', { name: 'Moved' });
    await s.changeAccount('first', { name: 'Second' });
    pass(t, 2 * HOUR); // the first account is back
  });
  await after.atGate();
  after.approve();
  await after.ends();
  assert.deepEqual(calls.map((c) => [c.step, c.account]), [['draft', 'first'], ['draft', 'second'], ['revise', 'second'], ['review', 'second']]);
  assert.equal(calls[2].resumed, calls[1].session, 'the same conversation');
});

// The app itself: its service closed and opened again, on the fake CLI
test('#912 the app opened again goes on with the wait, and no call starts before the next attempt', { timeout: 90000 }, async (t) => {
  const s = await setup(t, [FIRST]);
  const record = path.join(s.root, 'calls.jsonl').replace(/\\/g, '/');
  const cli = path.join(__dirname, '..', 'fixtures', 'fake-claude-account.js').replace(/\\/g, '/');
  // the "CLI" is node on a fake that calls no model: the simulation-only guard is lifted for this test
  delete process.env.CRAFTORIO_SIMULATION_ONLY;
  t.after(() => { process.env.CRAFTORIO_SIMULATION_ONLY = '1'; });
  fs.writeFileSync(path.join(s.ws.workflows, 'restart-912.yaml'), ONE_TURN.replace('command: node, args: [], resume_args', `command: node, args: ["${cli}", "--record", "${record}"], resume_args`));
  const limit = path.join(s.root, 'profiles', 'first', 'limit');
  const back = (Math.ceil(Date.now() / 1000) + 8) * 1000;
  fs.writeFileSync(limit, limitUntil(back));

  const boot = () => {
    const service = createService({ host: { trashItem: async () => {}, appVersion: '9.9.9', isPackaged: false, cliHome: s.root } });
    /** @type {any[]} */
    const events = [];
    service.events.on('run:event', (ev) => events.push(ev));
    let down = false;
    const close = async () => {
      if (down) return;
      down = true;
      service.shutdown();
      await waitFor(() => service.api['runs:active']().length === 0, 'the service to be idle');
    };
    s.stops.push(close);
    service.setWorkspace(setupWorkspace(s.ws.root, { persist: false }));
    return { api: service.api, events, close };
  };
  const waits = (events) => events.filter((e) => e.type === 'run.waiting_credits').map((e) => [e.reason, e.next_attempt]);

  const before = boot();
  await before.api['run:start']({ file: 'restart-912.yaml', inputs: {}, mock: false });
  await waitFor(() => before.events.some((e) => ['run.waiting_credits', 'workflow.finished'].includes(e.type)), 'the wait');
  await before.close();
  fs.rmSync(limit);
  const after = boot();
  const finished = () => after.events.find((e) => e.type === 'workflow.finished');
  await waitFor(finished, 'the end of the run', 40000);
  assert.equal(finished().status, 'success', finished().error);
  assert.deepEqual([...waits(before.events), ...waits(after.events)].at(-1), ['usage-limit', iso(back)]);
  const sent = after.events.filter((e) => e.type === 'session.message_sent').map((e) => Date.parse(e.ts));
  assert.deepEqual(sent.map((at) => at >= back), [true]);
});

// ---- Waiting is not work ---------------------------------------------------------------------------------------------------------

for (const restart of [false, true]) {
  test(`#912 the hours waiting for an account do not count in max_total_duration${restart ? ', also after a restart' : ''}`, TIMEOUT, async (t) => {
    freeze(t);
    const text = workflow([turn('draft'), turn('revise')], { more: 'orchestrator: { limits: { max_total_duration: 8h } }\n' });
    const s = await setup(t, [FIRST], { settings: { accountCooldownMinutes: 120 } });
    const out = { first: OUT_OF_CREDITS };
    fakeCalls(t, out);
    let run = start(s, text);
    for (let n = 1; n <= 6; n++) { // 12 h
      await run.wait(n);
      pass(t, 2 * HOUR);
    }
    await run.wait(7);
    if (restart) {
      run = await reopen(s, text, run, () => pass(t, HOUR));
      await waitFor(() => run.run.creditWaits.size || run.of('workflow.finished').length, 'the wait to go on');
    }
    Object.assign(out, { first: null });
    pass(t, 2 * HOUR);
    await run.ends();
    assert.equal(run.of('limit.exceeded').length, 0);
  });
}
