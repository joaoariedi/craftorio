// #909 acceptance (written before the code, the handoff note and the supervisor after it): with Accounts v2 on, every model call of a run is checked against the
// general budget and the account's limits before it starts, and recorded in the accounts ledger after it ends.
// Seams: a run built from the workspace's Settings (runOptionsFromSettings), its events, and the ledger
// (<workspace>/accounts/ledger.jsonl, readTotals). No model is called: providers.runTurn, the system boundary, is
// replaced. Most runs are not simulated, because a simulated call never counts for the real account and skips the
// general budget.
// The contract this file pins:
// - a call refused by the general budget or the ledger fails the run with the reason.
// - a call refused by the account's own limits never starts, and the run's log has the account's name and the limit (daily,
//   weekly, monthly, minimum). With no other account and no fallback the run waits (#912, run-wait-fallback.test.js).
// - a ledger line's accountId is the account's id (`simulation:<id>` in a simulated run), its runId the run's.
require('../../domains/run').useRunComposition();
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readTotals, recordCall } = require('../../domains/accounts/ledger');
const { updateBalance } = require('../../domains/accounts/limits');
const { readConfig, readState, writeConfig } = require('../../domains/accounts/store');
const { readSettings, writeSettings } = require('../../domains/workspace/settings');
const { setupWorkspace } = require('../../domains/workspace/workspace');
const providers = require('../../engine/providers');
const { runOptionsFromSettings } = require('../../engine/run-settings');
const { WorkflowRun } = require('../../engine/workflow');

process.env.CRAFTORIO_SIMULATION_ONLY = '1';
process.env.CRAFTORIO_MOCK_DELAY_SCALE = '0.02';

const MODEL = 'claude-haiku-5-5'; // US$ 0.10 in and US$ 0.50 out per million tokens
const MILLION = 1e6;
const NO_PROCESS = 2 ** 30; // a pid no process has

// ---- Workflows ------------------------------------------------------------------------------------------------

const CLAUDE = 'claude: { type: claude-code, command: node, args: [], resume_args: ["--resume", "{{ session_id }}"] }';
const CODEX = 'codex: { type: codex-cli, command: node, args: [] }';
const turn = (id, agent = 'a') => `{ id: ${id}, agent: ${agent}, prompt: "do ${id}" }`;
const GATE = '{ id: approve, type: human_approval, message: "Go on?" }';

// agent: more fields of agents a and b
const workflow = (steps, { agent = '', session = 'ephemeral', provider = CLAUDE } = {}) => `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: call-limits-909 }
providers:
  ${provider}
  ${CODEX}
agents:
  a: { provider: claude, model: ${MODEL}, session: ${session}${agent} }
  b: { provider: claude, model: ${MODEL}, session: ${session}${agent} }
steps:
${steps.map((s) => `  - ${s}`).join('\n')}
`;
const RETRIES = ', retry: { max_attempts: 3, initial_delay: 10ms }';
const TWO_STEPS = workflow([turn('first'), turn('second')]);
const GATED = workflow([turn('first'), GATE, turn('second')]);

// ---- Workspace, runs and the replaced CLI ------------------------------------------------------------------------

async function waitFor(fn, what, ms = 20000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => { setTimeout(r, 10); });
  }
}

// A workspace with one Claude account, `main`: an API one with the limits given, unless `account` says otherwise.
// others: accounts after it
async function setup(t, { on = true, account = {}, limits = { dailyUsd: 100 }, others = [] } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'run-call-limits-909-'));
  const ws = setupWorkspace(path.join(root, 'ws'), { persist: false });
  const opened = [];
  const ledger = path.join(ws.root, 'accounts', 'ledger.jsonl');
  t.after(async () => {
    for (const stop of opened) await stop();
    if (fs.existsSync(ledger)) fs.chmodSync(ledger, 0o700);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  writeSettings(ws, { accountsV2: on, timeZone: 'UTC', memoryGuard: { enabled: false, limitPercent: 25, floorPercent: 0 } });
  const change = (patch) => writeConfig(ws, patch, { revision: readConfig(ws).revision });
  const main = { id: 'main', name: 'Work key', provider: 'claude', type: 'api', dir: null, ...account };
  if (on) {
    await change({
      accounts: [main, ...others], order: ['main', ...others.map((a) => a.id)], policy: 'subscriptions-and-api', limits: { main: limits }, importedAt: new Date().toISOString(),
    });
  }
  return {
    root, ws, opened, ledger, change, main,
    lines: () => (fs.existsSync(ledger) ? fs.readFileSync(ledger, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []),
    today: () => readTotals(ws, { accountId: 'main', period: 'day' }),
    // what another run spent on the account meanwhile
    spend: (usd) => recordCall(ws, { id: `other-${usd}`, time: new Date().toISOString(), accountId: 'main', model: MODEL, usd }),
  };
}

let sessions = 0;
const answer = (fields = {}) => ({
  text: 'done', usage: { input: 100, output: 10, cache_read: 5, cache_write: 3, reasoning: 7 }, costUsd: 1,
  providerSessionId: `cli-${++sessions}`, exitCode: 0, ...fields,
});
// an attempt that ended without its result, as runCli rejects (providers.js)
const stopped = (message, partial) => Object.assign(new Error(message), partial ? { partial } : {});
// the CLI's process started, as runCli tells it
const spawned = (o) => {
  o.onItem({ kind: 'spawn', command: 'node', args: [], cwd: o.cwd, env: [] });
  o.onSpawn({ pid: NO_PROCESS, shim: false });
};

// Replaces the call of a CLI: reply(options, n) gives the nth call's result or throws. → the calls made
function fakeCalls(t, reply, { spawns = true } = {}) {
  const real = providers.runTurn;
  const calls = [];
  providers.runTurn = async (o) => {
    calls.push(o);
    if (spawns) spawned(o);
    return reply(o, calls.length);
  };
  t.after(() => { providers.runTurn = real; });
  return calls;
}

function start(s, text, { mock = false, ...options } = {}) {
  const file = path.join(s.root, 'wf.yaml');
  fs.writeFileSync(file, text);
  const settings = runOptionsFromSettings({ settings: readSettings(s.ws), ws: s.ws, mock });
  const run = new WorkflowRun({ file, inputs: {}, mock, runsDir: s.ws.runs, skillsDirs: [], ...settings, ...options });
  const events = [];
  run.on('event', (ev) => events.push(ev));
  const ended = run.start();
  s.opened.push(() => { run.stop(); return ended; });
  const of = (type) => events.filter((e) => e.type === type);
  const result = () => of('workflow.finished')[0];
  return {
    run, events, of,
    warnings: () => of('log').filter((e) => e.level === 'warn').map((e) => e.message),
    // the run's end; a run that waits for credits would never end
    async end() {
      await waitFor(() => result() || of('run.waiting_credits').length, 'the end of the run');
      assert.equal(of('run.waiting_credits').length, 0, 'the run does not wait for credits');
      await ended;
      return result();
    },
    async atGate() {
      await waitFor(() => of('approval.requested').length || result(), 'the gate');
      assert.equal(result() === undefined, true, `the run waits at its gate: ${result()?.error}`);
    },
    approve: () => run.resolveApproval(of('approval.requested')[0].approval_id, true),
  };
}

async function succeeds(run) {
  const result = await run.end();
  assert.equal(result.status, 'success', result.error);
}

// the account's own limit refused a call, for these reasons, and the run waits: its one account is blocked
async function blocked(run, ...reasons) {
  const waits = () => run.of('run.waiting_credits');
  await waitFor(() => waits().length || run.of('workflow.finished').length, 'the wait for an account');
  assert.equal(waits().length, 1, `the run waits: ${run.of('workflow.finished')[0]?.error}`);
  assert.equal(waits()[0].reason, 'account-limit');
  const errors = run.of('log').filter((e) => e.level === 'error').map((e) => e.message);
  assert.equal(errors.some((m) => reasons.every((reason) => reason.test(m))), true, `the log says why: ${errors.join(' | ')}`);
  run.run.stop();
  await waitFor(() => run.of('workflow.finished').length, 'the end of the run');
  assert.equal(run.of('workflow.finished')[0].status, 'cancelled');
}

// the run failed because a call was refused: for this reason, with no other way tried
async function refused(run, ...reasons) {
  const result = await run.end();
  assert.equal(result.status, 'failed');
  for (const reason of reasons) assert.match(result.error, reason);
  assert.equal(run.of('agent.fallback').length, 0, 'no fallback');
}

// ---- Blocked call, and the call in progress -------------------------------------------------------------------------

for (const { limit, limits, says } of [
  { limit: 'protected minimum', limits: { minBalanceUsd: 5 }, says: /\bmin(imum)?\b/i },
  { limit: 'daily cap', limits: { dailyUsd: 2 }, says: /daily/i },
  { limit: 'weekly cap', limits: { weeklyUsd: 2 }, says: /weekly/i },
  { limit: 'monthly cap', limits: { monthlyUsd: 2 }, says: /monthly/i },
]) {
  test(`#909 a call that passes the ${limit} finishes and is used; the next call does not start`, async (t) => {
    const s = await setup(t, { limits });
    if (limits.minBalanceUsd) await updateBalance(s.ws, { accountId: 'main', usd: 7, now: Date.now() - 1000 });
    const calls = fakeCalls(t, () => answer({ text: 'the long answer', costUsd: 3 }));
    const run = start(s, TWO_STEPS);
    await blocked(run, /Work key/, says);
    assert.equal(calls.length, 1);
    assert.deepEqual(run.of('session.message_received').map((e) => [e.step_id, e.text]), [['first', 'the long answer']]);
    assert.deepEqual(s.lines().map((l) => l.usd), [3]);
  });
}

test('#909 the next attempt of the same turn is refused too: no retry on the account, the fallback takes the turn', async (t) => {
  const s = await setup(t, { limits: { dailyUsd: 2 }, others: [{ id: 'codex', name: 'Codex', provider: 'codex', type: 'subscription', dir: null }] });
  const calls = fakeCalls(t, (o) => {
    if (o.hint.provider === 'codex') return answer();
    throw stopped('Process exited with code 1. boom', { usage: null, costUsd: 2, modelCalls: 1 });
  });
  const run = start(s, workflow([turn('work')], { agent: `${RETRIES}, fallbacks: ["codex:gpt-6-luna"]` }));
  await succeeds(run);
  assert.deepEqual(calls.map((o) => o.hint.provider), ['claude', 'codex']);
  assert.match(run.of('agent.fallback')[0].reason, /Work key.*daily/i);
});

test('#909 an account named like a usage-limit message is refused as any other, never as the provider\'s limit', async (t) => {
  const s = await setup(t, { account: { name: 'Claude usage limit reached' }, limits: { dailyUsd: 1 } });
  const calls = fakeCalls(t, () => answer());
  const run = start(s, workflow([turn('first'), turn('second')], { agent: RETRIES }));
  await blocked(run, /Claude usage limit reached/, /daily/i);
  assert.equal(calls.length, 1);
  assert.equal(readState(s.ws).accounts.main?.blockedUntil ?? null, null, 'the provider blocked nothing');
});

// ---- Open session ----------------------------------------------------------------------------------------------------

test('#909 a session opened before the limit was reached is checked on its next turn', async (t) => {
  const s = await setup(t, { limits: { dailyUsd: 10 } });
  const calls = fakeCalls(t, () => answer());
  const run = start(s, workflow([turn('first'), GATE, turn('second')], { session: 'persistent' }));
  await run.atGate();
  await s.spend(9);
  run.approve();
  await blocked(run, /Work key/, /daily/i);
  assert.equal(calls.length, 1);
});

test('#909 the account\'s type is read at each call: one changed to API during the run is checked', async (t) => {
  const s = await setup(t, { account: { type: 'subscription' }, limits: { dailyUsd: 1 } });
  const calls = fakeCalls(t, () => answer());
  const run = start(s, GATED);
  await run.atGate();
  await s.change({ accounts: [{ ...s.main, type: 'api' }] });
  run.approve();
  await blocked(run, /Work key/, /daily/i);
  assert.equal(calls.length, 1);
});

test('#909 an open session whose account is removed during the run goes on, and its calls are still recorded', async (t) => {
  const s = await setup(t, { limits: { dailyUsd: 100 } });
  const calls = fakeCalls(t, () => answer());
  const run = start(s, workflow([turn('first'), GATE, turn('second')], { session: 'persistent' }));
  await run.atGate();
  await s.change({ accounts: [], order: [], limits: {} });
  run.approve();
  await succeeds(run);
  assert.equal(calls.length, 2);
  assert.deepEqual(s.lines().map((l) => l.accountId), ['main', 'main']);
});

// ---- The run's other calls: the handoff note and the supervisor -------------------------------------------------------

test('#909 the follow-up that asks for a handoff note is refused at the limit, and the step keeps its answer', async (t) => {
  const s = await setup(t, { limits: { dailyUsd: 2 } });
  const calls = fakeCalls(t, () => answer({ costUsd: 3 }));
  const run = start(s, workflow([turn('work')], { session: 'handoff' }));
  await succeeds(run);
  assert.equal(calls.length, 1);
  assert.equal(run.warnings().some((m) => /handoff note.*Work key.*daily/i.test(m)), true, 'the run logs why there is no note');
});

test('#909 the follow-up that asks for a handoff note is recorded as a call of its own', async (t) => {
  const s = await setup(t);
  fakeCalls(t, (o, n) => answer({ costUsd: n }));
  await succeeds(start(s, workflow([turn('work')], { session: 'handoff' })));
  assert.deepEqual(s.lines().map((l) => l.usd), [1, 2]);
});

const supervised = (provider) => `${workflow([turn('first'), turn('second')], { provider: `${CLAUDE}\n  helper: { type: custom-cli, command: node, args: [] }` })}orchestrator: { supervisor: { provider: ${provider}, model: ${MODEL} } }\n`;
const bySupervisor = (o) => o.hint.stepId.endsWith(':supervisor');
const RETRY = '```json\n{ "action": "retry", "explanation": "try again" }\n```';

test('#909 with a supervisor that has room of its own, the run waits and no call starts on the blocked account', async (t) => {
  const s = await setup(t, { limits: { dailyUsd: 2 } });
  const calls = fakeCalls(t, (o) => answer(bySupervisor(o) ? { text: RETRY } : { costUsd: 3 }));
  const run = start(s, supervised('helper'));
  await blocked(run, /Work key/, /daily/i);
  assert.deepEqual(calls.filter((o) => !bySupervisor(o)).map((o) => o.hint.stepId), ['first']);
  assert.deepEqual(s.lines().map((l) => l.usd), [3]);
});

test('#909 a supervisor on the blocked account makes no call either, and the run waits with the reason', async (t) => {
  const s = await setup(t, { limits: { dailyUsd: 2 } });
  const calls = fakeCalls(t, () => answer({ costUsd: 3 }));
  const run = start(s, supervised('claude'));
  await blocked(run, /Work key/, /daily/i);
  assert.equal(calls.length, 1);
});

// ---- General budget ----------------------------------------------------------------------------------------------------

const budget = (blockOnLimit) => ({ claude: { name: 'Claude Code', limitUsd: 1, usedUsd: 0, blockOnLimit } });
const crashesOnce = (o, n) => {
  if (n === 1) throw stopped('Process exited with code 1. boom', { usage: null, costUsd: 1, modelCalls: 1 });
  return answer();
};

test('#909 a reached monthly budget stops the next attempt although the account has room', async (t) => {
  const s = await setup(t);
  const calls = fakeCalls(t, crashesOnce);
  const run = start(s, workflow([turn('work')], { agent: RETRIES }), { budget: budget(true) });
  await refused(run, /Monthly budget for Claude Code reached/);
  assert.equal(calls.length, 1);
});

test('#909 a reached monthly budget that only warns stops no attempt', async (t) => {
  const s = await setup(t);
  const calls = fakeCalls(t, crashesOnce);
  const run = start(s, workflow([turn('work')], { agent: RETRIES }), { budget: budget(false) });
  await succeeds(run);
  assert.equal(calls.length, 2);
});

// ---- Record ------------------------------------------------------------------------------------------------------------

test('#909 two runs with two calls each at the same time leave four lines, each counted once', async (t) => {
  const s = await setup(t);
  const calls = fakeCalls(t, async () => {
    await waitFor(() => calls.length === 4, 'the four calls together');
    return answer({ costUsd: 1.5 });
  });
  const both = workflow(['{ id: both, agents: [a, b], prompt: "go" }']);
  const runs = [start(s, both), start(s, both)];
  for (const run of runs) await succeeds(run);
  const lines = s.lines();
  assert.equal(new Set(lines.map((l) => l.id)).size, 4);
  assert.equal(lines.length, 4);
  assert.deepEqual(runs.map(({ run }) => lines.filter((l) => l.runId === run.runId).length), [2, 2]);
  assert.equal(s.today().usd, 6);
});

test('#909 a finished call is recorded with its account, model, run, tokens and reported cost', async (t) => {
  const s = await setup(t);
  fakeCalls(t, () => answer({ costUsd: 0.75 }));
  const run = start(s, workflow([turn('work')]));
  await succeeds(run);
  assert.deepEqual(s.lines().map(({ id, time, ...line }) => line), [{
    accountId: 'main', model: MODEL, tokens: { input: 100, output: 10, cache_read: 5, cache_write: 3 }, usd: 0.75, source: 'official', runId: run.run.runId,
  }]);
});

test('#909 the cost the CLI gave at another model\'s rates is not recorded: the tokens are priced instead', async (t) => {
  const s = await setup(t);
  fakeCalls(t, () => answer({
    usage: { input: MILLION, output: MILLION, cache_read: 0, cache_write: 0, reasoning: 0 }, costUsd: 9, unrecognized: { model: MODEL, cliVersion: '2.0.0' },
  }));
  await succeeds(start(s, workflow([turn('work')])));
  assert.deepEqual(s.lines().map((l) => [l.source, l.usd.toFixed(4)]), [['estimate', '0.6000']]);
});

test('#909 a simulated run is checked against the real spending and its own calls never count in it', async (t) => {
  const s = await setup(t, { limits: { dailyUsd: 10 } });
  const run = start(s, GATED, { mock: true });
  await run.atGate();
  assert.deepEqual(s.lines().map((l) => l.accountId), ['simulation:main']);
  assert.equal(s.today().usd, 0);
  await s.spend(10);
  run.approve();
  await blocked(run, /Work key/, /daily/i);
  assert.deepEqual(run.of('session.message_received').map((e) => e.step_id), ['first']);
});

// ---- Stopped call --------------------------------------------------------------------------------------------------------

for (const { name, error, line, complete } of [
  {
    name: 'a timeout with the cost the CLI reported',
    error: () => stopped('Timed out after 5s', { usage: { input: 10, output: 1 }, costUsd: 0.25, modelCalls: 1 }),
    line: ['official', '0.2500'],
    complete: true,
  },
  {
    name: 'a crash with tokens only, estimated from them',
    error: () => stopped('Process exited with code 1. boom', { usage: { input: MILLION, output: MILLION, cache_read: 0, cache_write: 0, reasoning: 0 }, costUsd: null, modelCalls: 2 }),
    line: ['estimate', '0.6000'],
    complete: true,
  },
  {
    name: 'a crash that reported nothing, as an unknown cost',
    error: () => stopped('Process exited with code 1. boom', { usage: null, costUsd: null, modelCalls: 0 }),
    line: ['unknown', null],
    complete: false,
  },
]) {
  test(`#909 a stopped attempt is recorded once: ${name}`, async (t) => {
    const s = await setup(t);
    fakeCalls(t, () => { throw error(); });
    const result = await start(s, workflow([turn('work')])).end();
    assert.equal(result.status, 'failed');
    assert.deepEqual(s.lines().map((l) => [l.source, l.usd === null ? null : l.usd.toFixed(4)]), [line]);
    assert.equal(s.today().complete, complete);
  });
}

test('#909 a call cancelled with the run is recorded once', async (t) => {
  const s = await setup(t);
  fakeCalls(t, (o) => new Promise((_, reject) => {
    o.signal.addEventListener('abort', () => reject(stopped('Cancelled', { usage: null, costUsd: 0.5, modelCalls: 1 })), { once: true });
    setImmediate(() => run.run.stop());
  }));
  const run = start(s, workflow([turn('work')]));
  const result = await run.end();
  assert.equal(result.status, 'cancelled');
  assert.deepEqual(s.lines().map((l) => [l.runId, l.usd]), [[run.run.runId, 0.5]]);
});

test('#909 a stopped attempt and the one that follows it have a line each', async (t) => {
  const s = await setup(t);
  fakeCalls(t, (o, n) => {
    if (n === 1) throw stopped('Process exited with code 1. boom', { usage: null, costUsd: 2, modelCalls: 1 });
    return answer({ costUsd: 3 });
  });
  await succeeds(start(s, workflow([turn('work')], { agent: RETRIES })));
  const lines = s.lines();
  assert.deepEqual(lines.map((l) => l.usd), [2, 3]);
  assert.notEqual(lines[0].id, lines[1].id);
});

test('#909 an attempt whose process never started leaves no line, the next one does', async (t) => {
  const s = await setup(t);
  fakeCalls(t, (o, n) => {
    if (n === 1) throw stopped('Working directory is busy'); // before the spawn
    if (n === 2) { // the spawn itself failed: announced, with no process
      o.onItem({ kind: 'spawn', command: 'node', args: [], cwd: o.cwd, env: [] });
      throw stopped('spawn EAGAIN', { usage: null, costUsd: null, modelCalls: 0 });
    }
    spawned(o);
    return answer({ costUsd: 4 });
  }, { spawns: false });
  await succeeds(start(s, workflow([turn('work')], { agent: RETRIES })));
  assert.deepEqual(s.lines().map((l) => l.usd), [4]);
});

// ---- Ledger failure --------------------------------------------------------------------------------------------------------

const BREAKS = [
  { how: 'read', breakIt: (s) => fs.mkdirSync(s.ledger), repair: (s) => fs.rmdirSync(s.ledger), skip: false },
  {
    how: 'written',
    breakIt: (s) => { fs.writeFileSync(s.ledger, ''); fs.chmodSync(s.ledger, 0o444); },
    repair: (s) => fs.chmodSync(s.ledger, 0o644),
    skip: process.getuid?.() === 0 && 'root writes a read-only file',
  },
];

for (const { how, breakIt, repair, skip } of BREAKS) {
  test(`#909 while the ledger cannot be ${how}, the finished call keeps its answer and the next API call is refused`, { skip }, async (t) => {
    const s = await setup(t);
    const calls = fakeCalls(t, () => { breakIt(s); return answer(); });
    const run = start(s, TWO_STEPS);
    await refused(run, /ledger/i);
    assert.equal(calls.length, 1);
    assert.deepEqual(run.of('session.message_received').map((e) => e.text), ['done']);
    assert.equal(run.warnings().some((m) => /ledger/i.test(m)), true, 'the run logs the record that failed');
  });

  test(`#909 the record missed while the ledger could not be ${how} is written once when it works again`, { skip }, async (t) => {
    const s = await setup(t);
    fakeCalls(t, (o, n) => { if (n === 1) breakIt(s); return answer({ costUsd: n }); });
    const run = start(s, workflow([turn('first'), GATE, turn('second'), turn('third')]));
    await run.atGate();
    repair(s);
    run.approve();
    await succeeds(run);
    assert.deepEqual(s.lines().map((l) => l.usd).sort(), [1, 2, 3]);
  });

  test(`#909 while the ledger cannot be ${how}, a subscription goes on with a warning in the run's log`, { skip }, async (t) => {
    const s = await setup(t, { account: { type: 'subscription' }, limits: {} });
    const calls = fakeCalls(t, (o, n) => { if (n === 1) breakIt(s); return answer(); });
    const run = start(s, workflow([turn('first'), turn('second')], { session: 'persistent' }));
    await succeeds(run);
    assert.equal(calls.length, 2);
    assert.equal(run.warnings().some((m) => /ledger/i.test(m)), true);
  });
}

// ---- Unchanged --------------------------------------------------------------------------------------------------------------

test('#909 with Accounts v2 off nothing is recorded and the budget is checked once per turn', async (t) => {
  const s = await setup(t, { on: false });
  const calls = fakeCalls(t, crashesOnce);
  const run = start(s, workflow([turn('work')], { agent: RETRIES }), { budget: budget(true) });
  await succeeds(run);
  assert.equal(calls.length, 2, 'the budget reached by the first attempt does not stop the second');
  assert.equal(fs.existsSync(path.join(s.ws.root, 'accounts')), false);
});

test('#909 a subscription is recorded but not stopped by dollar limits, and the run\'s own figures stay the same', async (t) => {
  const s = await setup(t, { account: { type: 'subscription' }, limits: { dailyUsd: 0.5, minBalanceUsd: 5 } });
  fakeCalls(t, () => answer());
  const run = start(s, TWO_STEPS);
  await succeeds(run);
  assert.deepEqual(s.lines().map((l) => [l.accountId, l.usd]), [['main', 1], ['main', 1]]);
  const usage = { input: 100, output: 10, cache_read: 5, cache_write: 3, reasoning: 7 };
  assert.deepEqual(run.of('session.message_received').map((e) => [e.cost_usd, e.usage]), [[1, usage], [1, usage]]);
});

test('#909 a session with no account is neither checked nor recorded', async (t) => {
  const s = await setup(t, { limits: { dailyUsd: 1 } });
  await s.spend(1);
  const calls = fakeCalls(t, () => answer());
  const run = start(s, workflow([turn('first'), turn('second')], { provider: 'claude: { type: custom-cli, command: node, args: [] }' }));
  await succeeds(run);
  assert.equal(calls.length, 2);
  assert.deepEqual(s.lines().map((l) => l.id), ['other-1']);
});
