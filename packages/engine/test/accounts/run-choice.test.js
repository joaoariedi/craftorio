// #908 acceptance (written before the code): with Accounts v2 on, a run starts on the account the owner's distribution
// picked and keeps it for that provider until it ends.
// Seams: a run built from the workspace's Settings (runOptionsFromSettings), the engine service over a restart, and
// <workspace>/accounts/runs.json. Every turn is simulated or runs the fake CLI of fixtures/fake-claude-account.js.
// The contract this file pins (the names the issue leaves open are assumptions; the developer implements them):
// - a session's snapshot: `account` (the name), `account_id` and `choice_reason` (chooseAccount's reason).
// - accounts/runs.json: { runs: [{ runId, provider, accountId, name, reason, pid, host, simulated, ... }] }, one entry
//   per run and provider. No file, or an empty list, when no run is in progress.
// - domains/accounts/run-choice.js runsInProgress(ws, { simulated }) → the entries that count for a simulated or a real
//   run: an entry whose pid is dead on this host never does, a simulated one never does for a real run.
// - the flag in workflow.started is a field with "accounts" in its name (a log without it is a run with the flag off).
require('../../domains/run').useRunComposition();
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { spawn } = require('child_process');
const { readConfig, readState, writeConfig, writeState } = require('../../domains/accounts/store');
const { readSettings, writeSettings } = require('../../domains/workspace/settings');
const { setupWorkspace } = require('../../domains/workspace/workspace');
const { Recorder } = require('../../engine/recorder');
const { runOptionsFromSettings } = require('../../engine/run-settings');
const { WorkflowRun } = require('../../engine/workflow');
const { createService } = require('../../service');

// required inside a test: the module does not exist before the change
const runsInProgress = (ws, query) => require('../../domains/accounts/run-choice').runsInProgress(ws, query);

const FAKE_CLI = path.join(__dirname, '..', 'fixtures', 'fake-claude-account.js').replace(/\\/g, '/');
const SECRET = 'sk-ant-oat-908-never-recorded';
const HOUR = 3600e3;
const inMs = (ms) => new Date(Date.now() + ms).toISOString();

process.env.CRAFTORIO_SIMULATION_ONLY = '1';
process.env.CRAFTORIO_MOCK_DELAY_SCALE = '0.02';

// ---- Workflows ------------------------------------------------------------------------------------------------

const workflow = (name, agents, steps, providers = '') => `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: ${name} }
${providers}agents:
${agents.map((a) => `  ${a}`).join('\n')}
steps:
${steps.map((s) => `  - ${s}`).join('\n')}
`;
const agent = (name, more = '') => `${name}: { provider: claude, model: claude-opus-5-5, session: ephemeral${more} }`;
const turn = (id, name = 'a') => `{ id: ${id}, agent: ${name}, prompt: "do ${id}" }`;
const GATE = '{ id: approve, type: human_approval, message: "Go on?" }';

const ONE_TURN = workflow('one-turn-908', [agent('a')], [turn('work')]);
const GATED = workflow('gated-908', [agent('a'), agent('b')], [turn('draft'), GATE, turn('revise', 'b')]);
const CHILD = workflow('child-908', [agent('a')], [turn('echo')]);
const PARENT = workflow('parent-908', [agent('a')], [GATE, '{ id: child, type: workflow, workflow: child-908.yaml }']);
// one agent with one conversation over two steps, on the fake CLI
const conversation = (record, between) => workflow(
  'conversation-908',
  ['writer: { provider: claude, model: claude-opus-5-5, session: persistent }'],
  [turn('draft', 'writer'), ...between, turn('revise', 'writer')],
  `providers:
  claude: { type: claude-code, command: node, args: ["${FAKE_CLI}", "--record", "${record.replace(/\\/g, '/')}"], resume_args: ["--resume", "{{ session_id }}"] }
`,
);

// ---- Workspace --------------------------------------------------------------------------------------------------

async function waitFor(fn, what, ms = 30000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => { setTimeout(r, 20); });
  }
}

function setEnv(t, values) {
  const put = (k, v) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };
  const before = Object.keys(values).map((k) => [k, process.env[k]]);
  for (const [k, v] of Object.entries(values)) put(k, v);
  t.after(() => { for (const [k, v] of before) put(k, v); });
}

const readings = (usedPercent) => Object.fromEntries([['five-hour', 2 * HOUR], ['weekly', 48 * HOUR]]
  .map(([name, left]) => [name, { reading: { usedPercent, readAt: inMs(0), end: inMs(/** @type {number} */ (left)), noLimit: false } }]));

// A workspace with two Claude subscriptions (first, second, in this order) and a Codex one, all with room left, while
// Settings' list of before has other accounts. accounts: { <id>: fields over the account's, null leaves it out }
async function setup(t, { on = true, accounts = {}, order = ['first', 'second', 'codex'], state = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'run-choice-908-'));
  const home = path.join(root, 'home');
  const profile = (id) => path.join(home, 'profiles-908', id);
  for (const dir of [...['first', 'second', 'codex', 'old', 'old-codex'].map(profile), path.join(home, '.claude')]) fs.mkdirSync(dir, { recursive: true });
  const ws = setupWorkspace(path.join(root, 'ws'), { persist: false });
  /** @type {{ stop: () => any }[]} */
  const opened = []; // runs and services, ended before the folder is removed
  t.after(async () => {
    for (const o of opened) await o.stop();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  writeSettings(ws, {
    accountsV2: on, timeZone: 'UTC', memoryGuard: { enabled: false, limitPercent: 25, floorPercent: 0 },
    providers: {
      claude: { accounts: [{ name: 'Old list', dir: profile('old'), enabled: true }] },
      codex: { accounts: [{ name: 'Old Codex', dir: profile('old-codex'), enabled: true }] },
    },
  });
  const list = [['first', 'First', 'claude'], ['second', 'Second', 'claude'], ['codex', 'Codex', 'codex']]
    .filter(([id]) => accounts[id] !== null)
    .map(([id, name, provider]) => ({ id, name, provider, type: 'subscription', dir: profile(id), ...accounts[id] }));
  const change = (patch) => writeConfig(ws, patch, { revision: readConfig(ws).revision });
  if (on) {
    await change({ accounts: list, order, importedAt: inMs(0) });
    const known = Object.fromEntries(list.map(({ id }) => [id, { windows: readings(10), ...state[id] }]));
    await writeState(ws, /** @type {any} */ ({ accounts: known }), { revision: readState(ws).revision });
  }
  return {
    change, home, opened, profile, root, ws,
    runsFile: path.join(ws.root, 'accounts', 'runs.json'),
    outFile: path.join(ws.root, 'accounts-out.json'),
    changeAccount: (id, fields) => change({ accounts: readConfig(ws).accounts.map((a) => (a.id === id ? { ...a, ...fields } : a)) }),
    entries() { return fs.existsSync(this.runsFile) ? JSON.parse(fs.readFileSync(this.runsFile, 'utf8')).runs : []; },
  };
}

// A simulated run started as the CLI does, its options read from Settings. at(step): its human gate, once open
function start(s, text, options = {}) {
  const file = path.join(s.root, 'wf.yaml');
  fs.writeFileSync(file, text);
  fs.writeFileSync(path.join(s.root, 'child-908.yaml'), CHILD);
  const settings = runOptionsFromSettings({ settings: readSettings(s.ws), ws: s.ws, mock: true });
  const run = new WorkflowRun({ file, inputs: {}, mock: true, runsDir: s.ws.runs, skillsDirs: [], ...settings, ...options });
  const recorder = new Recorder(run.runDir, run.wf.observability?.capture?.redact);
  /** @type {any[]} */
  const events = [];
  /** @type {any[]} */
  const childEvents = [];
  run.on('event', (ev) => { recorder.write(ev); events.push(ev); });
  run.on('child', (child) => child.on('event', (ev) => childEvents.push(ev)));
  const ended = run.start();
  s.opened.push({ stop: () => { run.stop(); return ended; } });
  const result = () => events.find((e) => e.type === 'workflow.finished');
  const gate = () => events.find((e) => e.type === 'approval.requested');
  return {
    run, events, childEvents,
    waits: () => events.filter((e) => e.type === 'run.waiting_credits'),
    async atGate() {
      await waitFor(() => gate() || result(), 'the gate');
      assert.equal(result() === undefined, true, `the run waits at its gate: ${result()?.error}`);
    },
    approve: () => run.resolveApproval(gate().approval_id, true),
    async waiting() {
      await waitFor(() => events.some((e) => e.type === 'run.waiting_credits') || result(), 'the wait for credits');
      assert.equal(result() === undefined, true, `the run waits: ${result()?.status} ${result()?.error || ''}`);
    },
    async end() { await ended; return result(); },
  };
}

const answered = (events, step) => events.filter((e) => e.type === 'session.message_received' && e.step_id === step).map((e) => e.session);
const idsOf = (events, step) => answered(events, step).map((session) => session.account_id ?? null);
const namesOf = (events, step) => answered(events, step).map((session) => session.account ?? null);

async function succeeds(run) {
  const result = await run.end();
  assert.equal(result.status, 'success', result.error);
}

// ---- Pick ---------------------------------------------------------------------------------------------------------

test('#908 a run starts on the first eligible account in the owner\'s order, and its session says which and why', async (t) => {
  const s = await setup(t, { order: ['second', 'first'], state: { second: { blockedUntil: inMs(HOUR) } } });
  const run = start(s, ONE_TURN);
  await succeeds(run);
  const [session] = answered(run.events, 'work');
  assert.deepEqual(
    { account: session.account, account_id: session.account_id, choice_reason: session.choice_reason },
    { account: 'First', account_id: 'first', choice_reason: 'below-threshold' },
  );
});

test('#908 the run in progress is in accounts/runs.json with its account, its reason and its process', async (t) => {
  const s = await setup(t);
  const run = start(s, GATED);
  await run.atGate();
  const entries = s.entries();
  assert.equal(entries.length, 1);
  const { runId, provider, accountId, name, reason, pid, host, simulated } = entries[0];
  assert.deepEqual({ runId, provider, accountId, name, reason, pid, host, simulated }, {
    runId: run.run.runId, provider: 'claude', accountId: 'first', name: 'First', reason: 'below-threshold', pid: process.pid, host: os.hostname(), simulated: true,
  });
});

// ---- One account ----------------------------------------------------------------------------------------------------

test('#908 two agents that start together share one pick', async (t) => {
  const s = await setup(t);
  const run = start(s, workflow('together-908', [agent('a'), agent('b')], ['{ id: both, agents: [a, b], prompt: "go" }', GATE]));
  await run.atGate();
  assert.deepEqual(idsOf(run.events, 'both'), ['first', 'first']);
  assert.equal(s.entries().length, 1, 'one entry for the run and its provider');
});

test('#908 a later agent stays on the account after the order changes and the account is paused', async (t) => {
  const s = await setup(t);
  const run = start(s, GATED);
  await run.atGate();
  await s.change({ order: ['second', 'first', 'codex'] });
  await s.changeAccount('first', { paused: true });
  run.approve();
  await succeeds(run);
  assert.deepEqual([...idsOf(run.events, 'draft'), ...idsOf(run.events, 'revise')], ['first', 'first']);
});

// ---- Processes --------------------------------------------------------------------------------------------------------

// a process of fixtures/run-choice-writer.js: next() → its next line of output, start() → the run it left at its gate
function writer(t, s) {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'fixtures', 'run-choice-writer.js'), s.ws.root], {
    env: { ...process.env, CRAFTORIO_LOCKS_DIR: path.join(s.root, 'locks') }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
  let errors = '';
  child.stderr.on('data', (d) => { errors += d; });
  const ended = new Promise((resolve) => { child.on('close', resolve); });
  const kill = () => { child.kill('SIGKILL'); return ended; };
  s.opened.push({ stop: kill });
  const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const next = async () => {
    const { value, done } = await lines.next();
    if (done) { await ended; throw new Error(`the writer process ended: ${errors.slice(0, 600)}`); }
    return value;
  };
  return { kill, next, start: async () => { child.stdin.write('start\n'); return JSON.parse(await next()); } };
}

test('#908 runs picked at once by two processes are all recorded, each with one account', { timeout: 80000 }, async (t) => {
  const s = await setup(t);
  const writers = [writer(t, s), writer(t, s)];
  for (const w of writers) assert.equal(await w.next(), 'ready');
  const started = [];
  // several rounds: one alone could miss the moment both read the same file
  for (let round = 0; round < 4; round++) started.push(...await Promise.all(writers.map((w) => w.start())));
  assert.deepEqual(started.map((r) => r.error ?? r.accountId), Array(8).fill('first'));
  assert.deepEqual(s.entries().map((e) => `${e.runId} ${e.accountId}`).sort(), started.map((r) => `${r.runId} first`).sort());
});

test('#908 the run of a process that crashed no longer counts as in progress', { timeout: 60000 }, async (t) => {
  const s = await setup(t);
  const w = writer(t, s);
  assert.equal(await w.next(), 'ready');
  const { runId, error } = await w.start();
  assert.equal(error, undefined);
  const counted = () => runsInProgress(s.ws, { simulated: true }).map((e) => e.runId);
  assert.deepEqual(counted(), [runId]);
  await w.kill();
  assert.deepEqual(counted(), []);
});

test('#908 a simulated run never counts for a real one', async (t) => {
  const s = await setup(t);
  const run = start(s, GATED);
  await run.atGate();
  assert.deepEqual(runsInProgress(s.ws, { simulated: true }).map((e) => e.runId), [run.run.runId]);
  assert.deepEqual(runsInProgress(s.ws, { simulated: false }), []);
});

// ---- Ended run --------------------------------------------------------------------------------------------------------

const FAILS = workflow('fails-908', [agent('a')], [turn('work'), GATE, '{ id: check, agent: a, prompt: "check", transitions: [{ goto: fail }] }']);
for (const [status, text, finish] of /** @type {[string, string, (run: any) => void][]} */ ([
  ['success', GATED, (run) => run.approve()],
  ['failed', FAILS, (run) => run.approve()],
  ['cancelled', GATED, (run) => run.run.stop()],
  ['paused', GATED, (run) => run.run.pause()],
])) {
  test(`#908 a run that ends ${status} leaves no entry while the app stays open`, async (t) => {
    const s = await setup(t);
    const run = start(s, text);
    await run.atGate();
    assert.equal(s.entries().length, 1);
    finish(run);
    assert.equal((await run.end()).status, status);
    await waitFor(() => s.entries().length === 0, 'the entry to be removed', 5000);
  });
}

test('#908 an entry that cannot be removed is logged and does not change the run\'s result', async (t) => {
  const s = await setup(t);
  const run = start(s, GATED);
  await run.atGate();
  assert.equal(s.entries().length, 1);
  fs.writeFileSync(s.runsFile, '{ "runs": [');
  run.approve();
  await succeeds(run);
  await waitFor(() => run.events.some((e) => e.type === 'log' && /runs\.json/.test(e.message)), 'the log of the failure', 5000);
  assert.equal(fs.readFileSync(s.runsFile, 'utf8'), '{ "runs": [', 'the damaged file is left as it is');
});

// ---- The service: the flag, restarts, child runs -------------------------------------------------------------------------

// The engine service on the workspace; booted again on the same one, it recovers the runs left by stopApp()
function boot(s) {
  const service = createService({ host: { trashItem: async () => {}, appVersion: '9.9.9', isPackaged: false, cliHome: s.home } });
  const { api } = service;
  /** @type {any[]} */
  const events = [];
  service.events.on('run:event', (ev) => events.push(ev));
  const idle = () => waitFor(() => api['runs:active']().length === 0, 'the service to be idle');
  let down = false;
  const stopApp = async () => {
    if (down) return;
    down = true;
    service.shutdown();
    await idle();
  };
  s.opened.push({ stop: stopApp });
  service.setWorkspace(setupWorkspace(s.ws.root, { persist: false }));
  const finished = (runId) => events.find((e) => e.type === 'workflow.finished' && e.run_id === runId);
  const gate = (runId) => api['runs:active']().find((r) => r.runId === runId)?.gates?.[0];
  return {
    api, events, stopApp,
    onEvent: (listener) => service.events.on('run:event', listener),
    async start(text, { mock = true } = {}) {
      fs.writeFileSync(path.join(s.ws.workflows, 'run-choice-908.yaml'), text);
      fs.writeFileSync(path.join(s.ws.workflows, 'child-908.yaml'), CHILD);
      const { runId } = await api['run:start']({ file: 'run-choice-908.yaml', inputs: {}, mock });
      return runId;
    },
    async atGate(runId) {
      await waitFor(() => gate(runId) || finished(runId), 'the gate');
      assert.equal(finished(runId) === undefined, true, `the run waits at its gate: ${finished(runId)?.error}`);
    },
    approve: (runId) => api['approval:resolve']({ runId, id: gate(runId).approval_id, answer: true }),
    async ends(runId) {
      await waitFor(() => finished(runId), `run ${runId} to end`);
      await idle();
      assert.equal(finished(runId).status, 'success', finished(runId).error);
    },
  };
}

// A run left at its gate when the app closed, `between` done while it was closed, and the app opened again: the events
// of the rest of the run
async function overRestart(s, text, between, { mock = true } = {}) {
  const before = boot(s);
  const runId = await before.start(text, { mock });
  await before.atGate(runId);
  await before.stopApp();
  await between(path.join(s.ws.runs, runId), before.events);
  const after = boot(s);
  await after.atGate(runId);
  after.approve(runId);
  await after.ends(runId);
  return { before: before.events, after: after.events, runId };
}

const rewriteEvents = (runDir, change) => {
  const file = path.join(runDir, 'events.jsonl');
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.stringify(change(JSON.parse(l))));
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
};

test('#908 turning Accounts v2 off during a run does not change that run', async (t) => {
  const s = await setup(t);
  const app = boot(s);
  const runId = await app.start(GATED);
  await app.atGate(runId);
  app.api['settings:set']({ accountsV2: false });
  app.approve(runId);
  await app.ends(runId);
  assert.deepEqual(idsOf(app.events, 'revise'), ['first']);
});

test('#908 turning Accounts v2 off before a restart does not change the recovered run', async (t) => {
  const s = await setup(t);
  const { after } = await overRestart(s, GATED, () => writeSettings(s.ws, { accountsV2: false }));
  assert.deepEqual(idsOf(after, 'revise'), ['first']);
});

for (const [what, strip] of /** @type {[string, boolean][]} */ ([
  ['started with the flag off', false], ['whose workflow.started has no flag field', true],
])) {
  test(`#908 a recovered run ${what} follows today's path, also with the flag on by then`, async (t) => {
    const s = await setup(t);
    writeSettings(s.ws, { accountsV2: false });
    const { after } = await overRestart(s, GATED, (runDir) => {
      writeSettings(s.ws, { accountsV2: true });
      if (strip) {
        rewriteEvents(runDir, (ev) => (ev.type === 'workflow.started'
          ? Object.fromEntries(Object.entries(ev).filter(([key]) => !/accounts/i.test(key))) : ev));
      }
    });
    assert.deepEqual(namesOf(after, 'revise'), ['Old list']);
    assert.deepEqual(idsOf(after, 'revise'), [null]);
  });
}

test('#908 a recovered run continues on its account by id, renamed and no longer the first', async (t) => {
  const s = await setup(t);
  const { after } = await overRestart(s, GATED, async () => {
    await s.changeAccount('first', { name: 'Renamed' });
    await s.change({ order: ['second', 'first', 'codex'] });
  });
  assert.deepEqual(idsOf(after, 'revise'), ['first']);
});

// The calls the fake CLI got, as { configDir, resumed, session }
function fakeCli(t, s, between = [GATE]) {
  const record = path.join(s.root, 'calls.jsonl');
  // the "CLI" is node on a fake that calls no model: the simulation-only guard is lifted for this test
  setEnv(t, { CRAFTORIO_SIMULATION_ONLY: undefined, CLAUDE_CONFIG_DIR: undefined, HOME: s.home, USERPROFILE: s.home });
  return {
    text: conversation(record, between),
    calls: () => (fs.existsSync(record) ? fs.readFileSync(record, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []),
  };
}

for (const [what, accounts, folder, between] of /** @type {[string, any, (s: any) => string, (s: any) => any][]} */ ([
  ['of a renamed account', {}, (s) => s.profile('first'), (s) => s.changeAccount('first', { name: 'Renamed' })],
  ['of the CLI\'s default folder (dir: null)', { first: { name: 'System default', dir: null } }, (s) => path.join(s.home, '.claude'), () => {}],
])) {
  test(`#908 a recovered run goes on in the conversation ${what}`, { timeout: 60000 }, async (t) => {
    const s = await setup(t, { accounts });
    const cli = fakeCli(t, s);
    await overRestart(s, cli.text, () => between(s), { mock: false });
    const [draft, revise, ...more] = cli.calls();
    assert.equal(more.length, 0);
    assert.deepEqual([draft.configDir, revise.configDir], [folder(s), folder(s)]);
    assert.equal(revise.resumed, draft.session);
  });
}

test('#908 a recovered run whose account was removed picks another one and starts a new conversation', { timeout: 60000 }, async (t) => {
  const s = await setup(t);
  const cli = fakeCli(t, s);
  const { after } = await overRestart(s, cli.text, () => s.change({ accounts: readConfig(s.ws).accounts.filter((a) => a.id !== 'first'), order: ['second', 'codex'] }), { mock: false });
  const [draft, revise] = cli.calls();
  assert.deepEqual([draft.configDir, revise.configDir], [s.profile('first'), s.profile('second')]);
  assert.equal(revise.resumed, null);
  assert.deepEqual(idsOf(after, 'revise'), ['second']);
});

test('#908 the new conversation after a removed account starts from the agent\'s handoff note', async (t) => {
  const s = await setup(t);
  const persistent = workflow('note-908', ['writer: { provider: claude, model: claude-opus-5-5, session: persistent }'], [turn('draft', 'writer'), GATE, turn('revise', 'writer')]);
  const { after } = await overRestart(s, persistent, () => s.change({ accounts: readConfig(s.ws).accounts.filter((a) => a.id !== 'first'), order: ['second', 'codex'] }));
  assert.deepEqual(idsOf(after, 'revise'), ['second']);
  const sent = after.find((e) => e.type === 'session.message_sent' && e.step_id === 'revise');
  assert.match(sent.prompt, /<handoff_note>/);
});

// Resume from a step starts a new run, which continues the agent's conversation only on the account that opened it
const withoutIds = (runDir) => rewriteEvents(runDir, (ev) => JSON.parse(JSON.stringify(ev, (key, value) => (key === 'account_id' ? undefined : value))));
for (const [what, continues, between] of /** @type {[string, boolean, (s: any, runDir: string) => any][]} */ ([
  ['continues on the same account after a rename', true, (s) => s.changeAccount('first', { name: 'Renamed' })],
  ['does not continue on another account of the same name', false, (s) => s.change({ accounts: readConfig(s.ws).accounts.map((a) => (a.id === 'first' ? { ...a, id: 'again' } : a)), order: ['again', 'second'] })],
  ['recorded with no id continues on the account of that name', true, (s, runDir) => withoutIds(runDir)],
  ['recorded with no id does not continue on another name', false, async (s, runDir) => { withoutIds(runDir); await s.changeAccount('first', { name: 'Renamed' }); }],
])) {
  test(`#908 a resumed conversation ${what}`, { timeout: 60000 }, async (t) => {
    const s = await setup(t);
    const cli = fakeCli(t, s, []);
    const app = boot(s);
    const runId = await app.start(cli.text, { mock: false });
    await app.ends(runId);
    assert.deepEqual(idsOf(app.events, 'draft'), ['first']);
    await between(s, path.join(s.ws.runs, runId));
    const before = cli.calls();
    const { runId: resumed } = await app.api['runs:resume']({ runId, step: 'revise' });
    await app.ends(resumed);
    const [call, ...more] = cli.calls().slice(before.length);
    assert.equal(more.length, 0);
    assert.equal(call.configDir, s.profile('first'));
    assert.equal(call.resumed, continues ? before[0].session : null);
  });
}

test('#908 a child run follows its parent\'s flag and accounts after Settings changed', async (t) => {
  const s = await setup(t);
  const run = start(s, PARENT);
  await run.atGate();
  writeSettings(s.ws, { accountsV2: false });
  run.approve();
  await succeeds(run);
  assert.deepEqual(idsOf(run.childEvents, 'echo'), ['first']);
});

for (const [from, to, id, name] of /** @type {[boolean, boolean, string | null, string][]} */ ([
  [true, false, 'first', 'First'], [false, true, null, 'Old list'],
])) {
  test(`#908 a child run started by the service keeps its parent's flag ${from ? 'on' : 'off'} after Settings turned it ${to ? 'on' : 'off'}`, async (t) => {
    const s = await setup(t);
    writeSettings(s.ws, { accountsV2: from });
    const app = boot(s);
    const runId = await app.start(PARENT);
    await app.atGate(runId);
    writeSettings(s.ws, { accountsV2: to });
    app.approve(runId);
    await app.ends(runId);
    assert.deepEqual(idsOf(app.events, 'echo'), [id]);
    assert.deepEqual(namesOf(app.events, 'echo'), [name]);
  });
}

// The resumed parent is a new run, which reads Settings as they are; the child it resumes follows it, not a later change
for (const [from, to, id, name] of /** @type {[boolean, boolean, string | null, string][]} */ ([
  [true, false, 'first', 'First'], [false, true, null, 'Old list'],
])) {
  test(`#908 a child run resumed by the service keeps its parent's flag ${from ? 'on' : 'off'} after Settings turned it ${to ? 'on' : 'off'}`, async (t) => {
    const s = await setup(t);
    writeSettings(s.ws, { accountsV2: from });
    const app = boot(s);
    fs.writeFileSync(path.join(s.ws.workflows, 'gated-child-908.yaml'), GATED);
    const runId = await app.start(workflow('resumes-child-908', [agent('a')], ['{ id: child, type: workflow, workflow: gated-child-908.yaml }']));
    const childOf = (parent) => app.events.find((e) => e.type === 'workflow.child_started' && e.run_id === parent);
    await waitFor(() => childOf(runId), 'the child run');
    const first = childOf(runId).child_run_id;
    await app.atGate(first);
    app.api['run:stop']({ runId });
    await waitFor(() => app.api['runs:active']().length === 0, 'both runs to stop');

    // Settings change as the resumed parent starts, before it resumes its child
    app.onEvent((ev) => { if (ev.type === 'workflow.started' && ev.resumed_from?.run_id === runId) writeSettings(s.ws, { accountsV2: to }); });
    const { runId: resumed } = await app.api['runs:resume']({ runId, step: 'child' });
    await waitFor(() => childOf(resumed), 'the resumed child run');
    assert.equal(childOf(resumed).resumed_from, first, 'the child is resumed, not started again');
    const second = childOf(resumed).child_run_id;
    await app.atGate(second);
    app.approve(second);
    await app.ends(resumed);
    const revised = app.events.filter((e) => e.run_id === second);
    assert.deepEqual(idsOf(revised, 'revise'), [id]);
    assert.deepEqual(namesOf(revised, 'revise'), [name]);
  });
}

// ---- No eligible account, limits ---------------------------------------------------------------------------------------

test('#908 with no eligible account the run waits until the next attempt, then starts on the account that is back', async (t) => {
  const back = inMs(1500);
  const s = await setup(t, { accounts: { second: { paused: true } }, state: { first: { blockedUntil: back } } });
  const run = start(s, ONE_TURN);
  await run.waiting();
  const [wait] = run.waits();
  assert.deepEqual({ agent: wait.agent, step_id: wait.step_id, provider: wait.provider, until: wait.until }, { agent: 'a', step_id: 'work', provider: 'claude', until: back });
  await succeeds(run);
  assert.deepEqual(idsOf(run.events, 'work'), ['first']);
});

test('#908 with no known return the run asks again after the cooldown', async (t) => {
  const s = await setup(t, { accounts: { first: { paused: true }, second: { paused: true } } });
  const run = start(s, ONE_TURN, { accountCooldownMs: 300 });
  await run.waiting();
  await s.changeAccount('second', { paused: false });
  await succeeds(run);
  assert.deepEqual(idsOf(run.events, 'work'), ['second']);
});

for (const [what, accounts] of /** @type {[string, any][]} */ ([
  ['every account is paused', { first: { paused: true }, second: { paused: true } }],
  ['the provider has no account', { first: null, second: null }],
])) {
  test(`#908 when ${what} the run waits the cooldown, never uses Settings' list, and Stop ends the wait`, async (t) => {
    const s = await setup(t, { accounts, order: [] });
    const asked = Date.now();
    const run = start(s, ONE_TURN, { accountCooldownMs: HOUR });
    await run.waiting();
    const until = Date.parse(run.waits()[0].until);
    assert.equal(Math.abs(until - asked - HOUR) < 60e3, true, `until is about an hour away: ${run.waits()[0].until}`);
    run.run.stop();
    assert.equal((await run.end()).status, 'cancelled');
    assert.deepEqual(idsOf(run.events, 'work'), []);
  });
}

test('#908 a usage limit with no other eligible account does not move the run: it waits', async (t) => {
  const s = await setup(t, { accounts: { second: { paused: true } } });
  const run = start(s, ONE_TURN, { accountCooldownMs: HOUR, mockSequences: { usage_limits: ['claude@First'] } });
  await run.waiting();
  run.run.stop();
  await run.end();
  assert.deepEqual(run.events.filter((e) => e.type === 'session.opened' && e.session.agent === 'a').map((e) => e.session.account_id), ['first']);
  assert.equal(run.events.some((e) => e.type === 'agent.account_switch'), false);
});

test('#908 after a usage limit the run continues on the same account, the only eligible one', { timeout: 60000 }, async (t) => {
  const s = await setup(t, { accounts: { second: { paused: true } } });
  const cli = fakeCli(t, s);
  const limit = path.join(s.profile('first'), 'limit');
  fs.writeFileSync(limit, `Claude AI usage limit reached|${Math.ceil(Date.now() / 1000) + 4}`);
  const app = boot(s);
  const runId = await app.start(cli.text, { mock: false });
  await waitFor(() => app.events.some((e) => e.type === 'run.waiting_credits'), 'the wait for credits');
  fs.rmSync(limit);
  await app.atGate(runId);
  app.approve(runId);
  await app.ends(runId);
  assert.deepEqual(cli.calls().map((c) => c.configDir), Array(3).fill(s.profile('first')), 'the limit, the same turn again, the next one');
});

test('#908 a usage limit of every account takes the configured fallback, whose provider gets its own pick', async (t) => {
  const s = await setup(t);
  const providers = 'providers:\n  claude: { type: claude-code }\n  codex: { type: codex-cli }\n';
  const run = start(s, workflow('fallback-908', [agent('a', ', fallbacks: ["codex:gpt-6-luna"]')], [turn('work'), GATE], providers), { mockSequences: { usage_limits: ['claude'] } });
  await run.atGate();
  assert.deepEqual(idsOf(run.events, 'work'), ['codex']);
  // #912: the provider's other account comes before the fallback
  assert.deepEqual(run.events.filter((e) => e.type === 'agent.account_switch').map((e) => [e.from, e.to]), [['First', 'Second']]);
  assert.deepEqual(s.entries().filter((e) => e.provider === 'codex').map((e) => e.accountId), ['codex']);
});

test('#908 a run with the flag on neither reads nor writes accounts-out.json', async (t) => {
  const s = await setup(t);
  const text = JSON.stringify({ 'simulation:claude|First': inMs(HOUR), 'simulation:claude|': inMs(HOUR) });
  fs.writeFileSync(s.outFile, text);
  const run = start(s, GATED);
  await run.atGate();
  assert.deepEqual(idsOf(run.events, 'draft'), ['first']);
  const limited = start(s, ONE_TURN, { accountCooldownMs: HOUR, mockSequences: { usage_limits: ['claude'] } });
  await limited.waiting();
  assert.equal(fs.readFileSync(s.outFile, 'utf8'), text);
});

// ---- Damaged files, secrets, flag off --------------------------------------------------------------------------------------

for (const name of ['config.json', 'state.json', 'runs.json']) {
  test(`#908 a damaged ${name} fails the turn with its name, and is left as it is`, async (t) => {
    const s = await setup(t);
    const file = path.join(s.ws.root, 'accounts', name);
    fs.writeFileSync(file, '{ "accounts": [');
    const run = start(s, ONE_TURN);
    const result = await run.end();
    assert.equal(result.status, 'failed');
    assert.equal(String(result.error).includes(name), true, result.error);
    assert.equal(fs.readFileSync(file, 'utf8'), '{ "accounts": [');
  });
}

test('#908 neither the account\'s folder nor a credential is recorded', async (t) => {
  const s = await setup(t);
  fs.writeFileSync(path.join(s.profile('first'), '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: SECRET } }));
  const run = start(s, GATED);
  await run.atGate();
  const inProgress = fs.readFileSync(s.runsFile, 'utf8');
  run.approve();
  await succeeds(run);
  assert.deepEqual(idsOf(run.events, 'revise'), ['first']);
  const files = fs.readdirSync(run.run.runDir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
    .map((f) => fs.readFileSync(path.join(f.parentPath, f.name), 'utf8'));
  for (const text of [inProgress, JSON.stringify(run.events), ...files]) {
    assert.equal(text.includes('profiles-908'), false, 'the folder');
    assert.equal(text.includes(SECRET), false, 'the credential');
  }
});

test('#908 with the flag off a run writes no file in accounts/', async (t) => {
  const s = await setup(t, { on: false });
  const run = start(s, ONE_TURN);
  await succeeds(run);
  assert.deepEqual(namesOf(run.events, 'work'), ['Old list']);
  assert.equal(fs.existsSync(path.dirname(s.runsFile)), false);
});
