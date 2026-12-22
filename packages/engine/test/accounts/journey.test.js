// #930 acceptance (written before the code): the whole journey of Accounts v2, end to end, in simulated runs.
// (a) A run with two Claude subscriptions (and a prepaid and a postpaid API account the policy leaves out) switches
//     account when the mock plays the first one's usage limit, waits while exclusive use holds its next agent back (on
//     the fake clock), goes on when it ends, and the saved strategy of accounts/config.json chooses again.
// (a') Out of credits on the first account (the mock's credits_out per account): the run switches the same way.
// (b) With the app closed, exclusive use ends on the fake clock while nothing runs: the next start chooses with the
//     saved rules.
// (c) Two runs in separate processes, each with two calls at once: every call is recorded once in the ledger, and no
//     limit (a provider's block, a protected balance, a reached cap) is ignored.
// Seams: runs built from the workspace's Settings (runOptionsFromSettings) on the mock provider, their events, the
// exported functions of domains/accounts (store, exclusive, run-choice, limits, ledger) and the files they write.
// Mocks only at the boundaries: the clock (node:test's Date and setTimeout), the processes (child_process).
// readings.js writes nothing for a simulated call: the asserts are on config.json, runs.json, the ledger and the events.
// These may pass before the change: the issue adds checks.
require('../../domains/run').useRunComposition();
const { after, before, describe, mock, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { spawn } = require('child_process');
const { exclusiveUseAt, startExclusiveUse } = require('../../domains/accounts/exclusive');
const { recordCall } = require('../../domains/accounts/ledger');
const { updateBalance } = require('../../domains/accounts/limits');
const { forecastAccount } = require('../../domains/accounts/run-choice');
const { readConfig, readState, writeConfig, writeState } = require('../../domains/accounts/store');
const { readSettings, writeSettings } = require('../../domains/workspace/settings');
const { setupWorkspace } = require('../../domains/workspace/workspace');
const { runOptionsFromSettings } = require('../../engine/run-settings');
const { WorkflowRun } = require('../../engine/workflow');

process.env.CRAFTORIO_SIMULATION_ONLY = '1';
process.env.CRAFTORIO_MOCK_DELAY_SCALE = '0.02';

const MINUTE = 60e3;
const HOUR = 60 * MINUTE;
const HAIKU = 'claude-haiku-5-5';
const iso = (at) => new Date(at).toISOString();

// ---- Clock ------------------------------------------------------------------------------------------------------------

const realTimeout = setTimeout; // the test's own waits, also with the clock replaced
const realInterval = setInterval;
const realClear = clearInterval;

async function waitFor(fn, what, ms = 20000) {
  const end = performance.now() + ms;
  while (!fn()) {
    if (performance.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => { realTimeout(r, 5); });
  }
}
const settle = (ms = 80) => new Promise((r) => { realTimeout(r, ms); });

// Replaces the clock at a whole second. The mock provider's short delays are timers too: `pump` moves the clock a few ms
// at a time, about as fast as real time, so they end; `pass` jumps over hours. → { now, pass, stop }
function freeze() {
  const now = Math.floor(Date.now() / 1000) * 1000;
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const pump = realInterval(() => mock.timers.tick(2), 1);
  return {
    now,
    pass: (ms) => mock.timers.tick(ms),
    stop: () => { realClear(pump); mock.timers.reset(); },
  };
}

// ---- Workspace -------------------------------------------------------------------------------------------------------

const reading = (left) => ({ reading: { usedPercent: 10, readAt: iso(Date.now()), end: iso(Date.now() + left), noLimit: false } });
const room = () => ({ windows: { 'five-hour': reading(2 * HOUR), weekly: reading(48 * HOUR) } });

const SUB_A = { id: 'sub-a', name: 'Sub A', provider: 'claude', type: 'subscription' };
const SUB_B = { id: 'sub-b', name: 'Sub B', provider: 'claude', type: 'subscription' };
const PREPAID = { id: 'pre', name: 'Prepaid key', provider: 'claude', type: 'api' };
const POSTPAID = { id: 'post', name: 'Postpaid key', provider: 'claude', type: 'api' };
const CODEX = { id: 'cx', name: 'Codex', provider: 'codex', type: 'subscription' };

// A workspace with Accounts v2 on, these accounts in this order, the subscriptions with room left
async function workspace(prefix, accounts, { config = {}, settings = {}, state = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const ws = setupWorkspace(path.join(root, 'ws'), { persist: false });
  writeSettings(ws, { accountsV2: true, timeZone: 'UTC', memoryGuard: { enabled: false, limitPercent: 25, floorPercent: 0 }, ...settings });
  const list = accounts.map((a) => ({ ...a, dir: path.join(root, 'profiles', a.id) }));
  for (const { dir } of list) fs.mkdirSync(dir, { recursive: true });
  await writeConfig(ws, /** @type {any} */ ({ accounts: list, order: list.map((a) => a.id), importedAt: iso(Date.now()), ...config }), { revision: 0 });
  const known = Object.fromEntries(list.filter((a) => a.type === 'subscription').map(({ id }) => [id, { ...room(), ...state[id] }]));
  await writeState(ws, /** @type {any} */ ({ accounts: known }), { revision: readState(ws).revision });
  const file = (name) => path.join(ws.root, 'accounts', name);
  return {
    root, ws, file,
    lines: () => (fs.existsSync(file('ledger.jsonl')) ? fs.readFileSync(file('ledger.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []),
    entries: () => (fs.existsSync(file('runs.json')) ? JSON.parse(fs.readFileSync(file('runs.json'), 'utf8')).runs : []),
    remove: () => fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }),
  };
}

const workflow = (name, steps) => `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: ${name} }
providers:
  claude: { type: claude-code, command: node, args: [] }
  codex: { type: codex-cli, command: node, args: [] }
agents:
  a: { provider: claude, model: ${HAIKU}, session: ephemeral }
  b: { provider: codex, model: gpt-6-luna, session: ephemeral }
steps:
${steps.map((s) => `  - ${s}`).join('\n')}
`;
const turn = (id, agent = 'a') => `{ id: ${id}, agent: ${agent}, prompt: "do ${id}" }`;
const GATE = '{ id: approve, type: human_approval, message: "Go on?" }';

// A simulated run started as the service does, its options read from Settings
function start(s, text, options = {}) {
  const file = path.join(s.root, 'wf.yaml');
  fs.writeFileSync(file, text);
  const settings = runOptionsFromSettings({ settings: readSettings(s.ws), ws: s.ws, mock: true });
  const run = new WorkflowRun({ file, inputs: {}, mock: true, runsDir: s.ws.runs, skillsDirs: [], ...settings, ...options });
  /** @type {any[]} */
  const events = [];
  run.on('event', (ev) => events.push(structuredClone(ev)));
  const ended = run.start();
  const of = (type) => events.filter((e) => e.type === type);
  const result = () => of('workflow.finished')[0];
  const goesOn = (what) => assert.equal(result() === undefined, true, `${what}: ${result()?.status} ${result()?.error || ''}`);
  return {
    run, events, of, ended,
    sessionsOf: (step) => of('session.message_received').filter((e) => e.step_id === step).map((e) => e.session),
    async atGate() {
      await waitFor(() => run.approvals.size || result(), 'the gate');
      goesOn('the run waits at its gate');
    },
    approve: () => run.resolveApproval([...run.approvals.keys()][0], true),
    async waiting() {
      await waitFor(() => run.creditWaits.size || result(), 'a wait for an account');
      goesOn('the run waits for an account');
      return of('run.waiting_credits').at(-1);
    },
    async ends() {
      await waitFor(result, 'the end of the run');
      await ended;
      return result();
    },
    stop: () => { run.stop(); return ended.catch(() => {}); },
  };
}

// ---- (a) A run: switch, wait, exclusive use, back to the saved strategy --------------------------------------------

describe('#930 the journey of a simulated run with Accounts v2 on', () => {
  /** @type {any} */
  const seen = {};
  /** @type {any} */
  let s;
  /** @type {any} */
  let clock;
  /** @type {any} */
  let run;

  before(async () => {
    clock = freeze();
    s = await workspace('journey-930-', [SUB_A, SUB_B, PREPAID, POSTPAID, CODEX], {
      config: { strategy: 'alternating', policy: 'subscriptions-only', limits: { pre: { minBalanceUsd: 5 }, post: { dailyUsd: 10 } } },
      settings: { accountsAlternating: true, accountCooldownMinutes: 60 },
    });
    await updateBalance(s.ws, { accountId: 'pre', usd: 50, now: Date.now() });
    const { revision, strategyInForce, ...saved } = readConfig(s.ws);
    seen.saved = saved;
    run = start(s, workflow('journey-930', [turn('draft'), GATE, turn('review', 'b')]), { mockSequences: { usage_limits: ['claude@Sub A'] } });
    await run.atGate();
    seen.switches = run.of('agent.account_switch');
    seen.draft = run.sessionsOf('draft');
    const started = await startExclusiveUse(s.ws, { accountId: 'sub-b', duration: 'five-hours', revision: readConfig(s.ws).revision, now: Date.now() });
    seen.exclusiveUse = started.exclusiveUse;
    run.approve();
    seen.wait = await run.waiting();
    clock.pass(4 * HOUR);
    await settle(200);
    seen.after4h = { waits: run.run.creditWaits.size, review: run.sessionsOf('review').length, status: run.of('workflow.finished')[0]?.status ?? null };
    clock.pass(HOUR + 2 * MINUTE);
    seen.result = await run.ends();
    seen.review = run.sessionsOf('review');
    seen.all = run.of('session.message_received').map((e) => e.session);
    seen.config = readConfig(s.ws);
    seen.lines = s.lines();
    seen.runId = run.run.runId;
    seen.entries = s.entries();
  });

  after(async () => {
    if (run) await run.stop();
    clock?.stop();
    s?.remove();
  });

  test('#930 the run ends with success', () => {
    assert.equal(seen.result.status, 'success', seen.result.error);
  });

  test('#930 at the usage limit the mock plays on the first subscription the run switches to the second one', () => {
    assert.deepEqual(seen.switches.map((e) => [e.agent, e.step_id, e.from_id, e.to_id]), [['a', 'draft', 'sub-a', 'sub-b']]);
    assert.deepEqual(seen.draft.map((x) => x.account_id), ['sub-b']);
  });

  test('#930 the saved strategy chose both accounts of the first step', () => {
    assert.deepEqual(seen.switches.map((e) => e.choice_reason), ['next-in-turn']);
    assert.deepEqual(seen.draft.map((x) => x.choice_reason), ['next-in-turn']);
  });

  test('#930 during exclusive use of a Claude account the Codex agent waits, until the end of exclusive use', () => {
    assert.deepEqual(
      { agent: seen.wait.agent, step_id: seen.wait.step_id, provider: seen.wait.provider, exclusive_use: seen.wait.exclusive_use, next_attempt: seen.wait.next_attempt },
      { agent: 'b', step_id: 'review', provider: 'codex', exclusive_use: 'sub-b', next_attempt: seen.exclusiveUse.until },
    );
  });

  test('#930 the wait holds on the fake clock while exclusive use is in force: no call, no end', () => {
    assert.deepEqual(seen.after4h, { waits: 1, review: 0, status: null });
  });

  test('#930 after exclusive use the agent goes on, on the account the saved strategy chooses', () => {
    assert.deepEqual(seen.review.map((x) => [x.account_id, x.choice_reason]), [['cx', 'next-in-turn']]);
  });

  test('#930 after exclusive use accounts/config.json has the saved strategy, order, policy and limits, and exclusive use is no longer in force', () => {
    const { revision, strategyInForce, exclusiveUse, ...rest } = seen.config;
    const { exclusiveUse: before, ...saved } = seen.saved;
    assert.deepEqual(rest, saved);
    assert.equal(strategyInForce, 'alternating');
    assert.equal(exclusiveUseAt(seen.config, Date.now()), null);
  });

  test('#930 the API accounts the policy leaves out never get a call', () => {
    assert.deepEqual(seen.all.filter((x) => ['pre', 'post'].includes(x.account_id)), []);
  });

  test('#930 every answered call of the run is recorded once in the ledger, as a simulated one', () => {
    const ids = seen.lines.map((l) => l.id);
    assert.equal(new Set(ids).size, ids.length, 'no call recorded twice');
    assert.deepEqual(seen.lines.map((l) => [l.accountId, l.runId]).sort(), [['simulation:cx', seen.runId], ['simulation:sub-b', seen.runId]]);
    assert.equal(seen.lines.length, seen.all.length);
  });

  test('#930 the ended run leaves no entry in accounts/runs.json', () => {
    assert.deepEqual(seen.entries, []);
  });
});

// ---- (a') Out of credits on one account: the run switches, as at a usage limit ---------------------------------------

describe('#930 a run whose first account is out of credits', () => {
  /** @type {any} */
  const seen = {};
  /** @type {any} */
  let s;

  before(async () => {
    s = await workspace('journey-credits-930-', [SUB_A, SUB_B]);
    const run = start(s, workflow('journey-credits-930', [turn('work')]), { mockSequences: { credits_out: ['claude@Sub A'] } });
    seen.result = await run.ends();
    seen.switches = run.of('agent.account_switch');
    seen.work = run.sessionsOf('work');
  });

  after(() => { s?.remove(); });

  test('#930 out of credits on the first subscription the run switches to the second one and ends with success', () => {
    assert.equal(seen.result.status, 'success', seen.result.error);
    // the switch says the provider's message (#912)
    assert.deepEqual(seen.switches.map((e) => [e.step_id, e.from_id, e.to_id, /credit balance is too low/i.test(e.reason)]), [['work', 'sub-a', 'sub-b', true]]);
    assert.deepEqual(seen.work.map((x) => x.account_id), ['sub-b']);
  });
});

// ---- (b) The app closed: exclusive use ends on the clock, the next start chooses with the saved rules ----------------

describe('#930 exclusive use that ends while the app is closed', () => {
  /** @type {any} */
  const seen = {};
  /** @type {any} */
  let s;
  /** @type {any} */
  let clock;

  before(async () => {
    clock = freeze();
    s = await workspace('journey-closed-930-', [SUB_A, SUB_B], {
      config: { strategy: 'alternating' }, settings: { accountsAlternating: true },
    });
    const started = await startExclusiveUse(s.ws, { accountId: 'sub-b', duration: 'five-hours', revision: readConfig(s.ws).revision, now: Date.now() });
    seen.exclusiveUse = started.exclusiveUse;
    seen.forecastBefore = forecastAccount(s.ws, { provider: 'claude', model: HAIKU, simulated: true });
    seen.filesBefore = ['config.json', 'state.json'].map((name) => fs.readFileSync(s.file(name), 'utf8'));
    // the app is closed: nothing runs, only the clock moves
    clock.pass(5 * HOUR + MINUTE);
    seen.filesClosed = ['config.json', 'state.json'].map((name) => fs.readFileSync(s.file(name), 'utf8'));
    seen.inForce = exclusiveUseAt(readConfig(s.ws), Date.now());
    const run = start(s, workflow('journey-closed-930', [turn('work')]));
    seen.result = await run.ends();
    seen.work = run.sessionsOf('work');
  });

  after(() => {
    clock?.stop();
    s?.remove();
  });

  test('#930 before its end the next start would get the account in exclusive use', () => {
    assert.deepEqual([seen.forecastBefore.account?.id, seen.forecastBefore.reason], ['sub-b', 'exclusive-use']);
  });

  test('#930 while the app is closed nothing is written, and at its end exclusive use is no longer in force', () => {
    assert.deepEqual(seen.filesClosed, seen.filesBefore);
    assert.equal(seen.inForce, null);
  });

  test('#930 the next start chooses with the saved strategy, not the account of the ended exclusive use', () => {
    assert.equal(seen.result.status, 'success', seen.result.error);
    assert.deepEqual(seen.work.map((x) => [x.account_id, x.choice_reason]), [['sub-a', 'next-in-turn']]);
  });
});

// ---- (c) Two processes, two calls at once each -----------------------------------------------------------------------

// a process of fixtures/accounts-journey-run.js: ready, then go() → its run's result
function runProcess(s, at) {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'fixtures', 'accounts-journey-run.js'), s.ws.root, String(at)], {
    env: { ...process.env, CRAFTORIO_LOCKS_DIR: path.join(s.root, 'locks') }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
  let errors = '';
  child.stderr.on('data', (d) => { errors += d; });
  const ended = new Promise((resolve) => { child.on('close', resolve); });
  const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const next = async () => {
    const { value, done } = await lines.next();
    if (done) { await ended; throw new Error(`the run process ended: ${errors.slice(0, 800)}`); }
    return value;
  };
  return {
    next,
    go: async () => { child.stdin.write('go\n'); return JSON.parse(await next()); },
    kill: () => { if (child.exitCode === null) child.kill('SIGKILL'); return ended; },
  };
}

describe('#930 two runs in separate processes, two calls at once each', () => {
  /** @type {any} */
  const seen = {};
  /** @type {any} */
  let s;
  /** @type {any[]} */
  let processes = [];

  before(async () => {
    // one instant for the preparation and both processes, at noon UTC of today: a UTC midnight between the spending
    // recorded here and the processes' choice would renew post's daily cap
    const at = Math.floor(Date.now() / (24 * HOUR)) * 24 * HOUR + 12 * HOUR;
    mock.timers.enable({ apis: ['Date'], now: at });
    try {
      // sub-a: blocked by its provider for an hour; pre: at its protected minimum; post: past its daily cap; sub-b: room
      s = await workspace('journey-processes-930-', [SUB_A, PREPAID, POSTPAID, SUB_B], {
        config: { policy: 'subscriptions-and-api', limits: { pre: { minBalanceUsd: 5 }, post: { dailyUsd: 5 } } },
        state: { 'sub-a': { blockedUntil: iso(Date.now() + HOUR) } },
      });
      await updateBalance(s.ws, { accountId: 'pre', usd: 3, now: Date.now() });
      await recordCall(s.ws, { id: 'real-930', time: iso(Date.now()), accountId: 'post', model: HAIKU, tokens: null, usd: 10, runId: null });
    } finally {
      mock.timers.reset();
    }
    processes = [runProcess(s, at), runProcess(s, at)];
    for (const p of processes) assert.equal(await p.next(), 'ready');
    seen.results = await Promise.all(processes.map((p) => p.go()));
    seen.lines = s.lines();
    seen.entries = s.entries();
  }, { timeout: 120000 });

  after(async () => {
    for (const p of processes) await p.kill();
    s?.remove();
  });

  test('#930 both runs end with success, each with its two calls', () => {
    assert.deepEqual(seen.results.map((r) => [r.status, r.accounts.length]), [['success', 2], ['success', 2]], JSON.stringify(seen.results));
  });

  test('#930 every call of both runs is recorded once in the ledger, under its run', () => {
    const simulated = seen.lines.filter((l) => l.runId !== null);
    const ids = simulated.map((l) => l.id);
    assert.equal(new Set(ids).size, ids.length, 'no call recorded twice');
    const perRun = (runId) => simulated.filter((l) => l.runId === runId).length;
    assert.deepEqual(seen.results.map((r) => perRun(r.runId)), [2, 2]);
    assert.equal(simulated.length, 4);
  });

  test('#930 no limit is ignored: the blocked subscription, the protected balance and the reached cap get no call', () => {
    assert.deepEqual(seen.results.flatMap((r) => r.accounts), ['sub-b', 'sub-b', 'sub-b', 'sub-b']);
    assert.deepEqual(seen.lines.filter((l) => l.runId !== null).map((l) => l.accountId), ['simulation:sub-b', 'simulation:sub-b', 'simulation:sub-b', 'simulation:sub-b']);
  });

  test('#930 the real spending is untouched by the simulated calls', () => {
    assert.deepEqual(seen.lines.filter((l) => l.runId === null).map((l) => [l.id, l.accountId, l.usd]), [['real-930', 'post', 10]]);
  });

  test('#930 both ended runs leave no entry in accounts/runs.json', () => {
    assert.deepEqual(seen.entries, []);
  });
});
