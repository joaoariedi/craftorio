// #911 acceptance (written before the code): with the Alternating strategy each new run takes the next eligible account
// after the last one used.
// Seams: pickAccount / releaseRun / renewRun (domains/accounts/run-choice.js), a simulated run, and two processes of
// fixtures/run-choice-writer.js.
// The contract this file pins:
// - a pick made by Alternating has the reason 'next-in-turn'.
// - <workspace>/accounts/runs.json: { runs, turns? }, one turn per provider and `simulated` value:
//   { provider, simulated, accountId, place }. place: the account's index among all the accounts of its provider in the
//   owner's order, paused ones included.
require('../../domains/run').useRunComposition();
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { spawn } = require('child_process');
const { inOrder } = require('../../domains/accounts/choice');
const { pickAccount, releaseRun, renewRun } = require('../../domains/accounts/run-choice');
const { readConfig, readState, writeConfig, writeState } = require('../../domains/accounts/store');
const { readSettings, writeSettings } = require('../../domains/workspace/settings');
const { setupWorkspace } = require('../../domains/workspace/workspace');
const { runOptionsFromSettings } = require('../../engine/run-settings');
const { WorkflowRun } = require('../../engine/workflow');

process.env.CRAFTORIO_SIMULATION_ONLY = '1';
process.env.CRAFTORIO_MOCK_DELAY_SCALE = '0.02';

const HOUR = 3600e3;
const MODEL = 'claude-haiku-5-5'; // in the price table, which an API account needs
const inMs = (ms) => new Date(Date.now() + ms).toISOString();
const windowsAt = (usedPercent) => Object.fromEntries([['five-hour', 2 * HOUR], ['weekly', 48 * HOUR]]
  .map(([name, left]) => [name, { reading: { usedPercent, readAt: inMs(0), end: inMs(/** @type {number} */ (left)), noLimit: false } }]));
const account = (id, more = {}) => ({ id, name: id.toUpperCase(), provider: 'claude', type: 'subscription', dir: null, ...more });
const PAUSED = { paused: true };

// A workspace with these accounts, in this order, under Alternating with its flag on. used: { <id>: percent }, else 10
async function setup(t, accounts = [account('a'), account('b'), account('c')], { config = {}, settings = {}, used = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alternating-911-'));
  /** @type {(() => any)[]} */
  const stops = []; // runs and processes, ended before the folder is removed
  t.after(async () => {
    for (const stop of stops) await stop();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  const ws = setupWorkspace(path.join(root, 'ws'), { persist: false });
  writeSettings(ws, { accountsV2: true, accountsAlternating: true, timeZone: 'UTC', memoryGuard: { enabled: false, limitPercent: 25, floorPercent: 0 }, ...settings });
  const change = (patch) => writeConfig(ws, patch, { revision: readConfig(ws).revision });
  const setUsed = (percents) => writeState(ws, /** @type {any} */ ({
    accounts: Object.fromEntries(accounts.filter((a) => a.type === 'subscription').map(({ id }) => [id, { windows: windowsAt(percents[id] ?? 10) }])),
  }), { revision: readState(ws).revision });
  await change({ accounts, order: accounts.map((a) => a.id), strategy: 'alternating', importedAt: inMs(0), ...config });
  await setUsed(used);

  const file = path.join(ws.root, 'accounts', 'runs.json');
  const saved = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  let count = 0;
  const pick = (runId, more = {}) => pickAccount(ws, { runId, provider: 'claude', simulated: false, model: MODEL, ...more });
  // a run that starts and ends: the id of its account, or 'wait'
  const next = async (more = {}) => {
    const runId = `run-${++count}`;
    const answer = await pick(runId, more);
    await releaseRun(ws, runId);
    return answer.wait ? 'wait' : answer.account.id;
  };
  return {
    root, ws, file, stops, change, setUsed, saved, pick, next,
    async takes(times) {
      const ids = [];
      for (let i = 0; i < times; i++) ids.push(await next());
      return ids.join(' ');
    },
    changeAccount: (id, fields) => change({ accounts: readConfig(ws).accounts.map((a) => (a.id === id ? { ...a, ...fields } : a)) }),
    remove: (id) => change({ accounts: readConfig(ws).accounts.filter((a) => a.id !== id), order: readConfig(ws).order.filter((o) => o !== id) }),
  };
}

// ---- The order of the turns -----------------------------------------------------------------------------------------

test('#911 runs one after the other take turns between the eligible accounts', async (t) => {
  const s = await setup(t, [account('a'), account('b', PAUSED), account('c')]);
  assert.equal(await s.takes(4), 'a c a c');
});

test('#911 an account that resumes takes its place in the order again', async (t) => {
  const s = await setup(t, [account('a'), account('b', PAUSED), account('c')]);
  assert.equal(await s.takes(3), 'a c a');
  await s.changeAccount('b', { paused: false });
  assert.equal(await s.takes(3), 'b c a');
});

test('#911 the next turn follows the last account\'s place in the owner\'s order of now', async (t) => {
  const s = await setup(t);
  assert.equal(await s.takes(1), 'a');
  await s.change({ order: ['a', 'c', 'b'] });
  assert.equal(await s.takes(3), 'c b a');
});

test('#911 only the accounts passed over in this turn are skipped', async (t) => {
  const s = await setup(t, [account('a'), account('b', PAUSED), account('c')]);
  await s.next();
  const answer = /** @type {any} */ (await s.pick('r1'));
  assert.equal(answer.account.id, 'c');
  assert.deepEqual(answer.skipped.map((e) => e.accountId), ['b']);
});

test('#911 each provider has its own turn, also in a run that uses two', async (t) => {
  const s = await setup(t, [account('a'), account('x', { provider: 'codex' }), account('b'), account('y', { provider: 'codex' })]);
  const picks = [];
  for (const runId of ['r1', 'r2', 'r3']) {
    for (const [provider, model] of [['claude', MODEL], ['codex', 'gpt-6-luna']]) picks.push((await s.pick(runId, { provider, model })).account.id);
  }
  assert.equal(picks.join(' '), 'a x b y a x');
});

// ---- Passes first -----------------------------------------------------------------------------------------------------

test('#911 an account above its threshold waits while another is below it, and takes turns once all are above', async (t) => {
  const s = await setup(t, undefined, { config: { reserve: true }, used: { b: 95 } });
  assert.equal(await s.takes(3), 'a c a');
  await s.setUsed({ a: 95, b: 95, c: 95 });
  assert.equal(await s.takes(3), 'b c a');
});

test('#911 under api-reserve an API account waits while a subscription is eligible, whoever is next', async (t) => {
  const s = await setup(t, [account('a'), account('b', { type: 'api' }), account('c')], { config: { policy: 'api-reserve', limits: { b: { dailyUsd: 10 } } } });
  assert.equal(await s.takes(3), 'a c a');
  await s.change({ accounts: readConfig(s.ws).accounts.map((a) => (a.id === 'b' ? a : { ...a, paused: true })) });
  assert.equal(await s.takes(1), 'b');
});

// ---- Removed account ----------------------------------------------------------------------------------------------------

test('#911 after the last account is removed, the one now in its place is next', async (t) => {
  // the paused account of the provider counts for the place, the one of another provider does not
  const s = await setup(t, [account('x', { provider: 'codex' }), account('p', PAUSED), account('a'), account('b'), account('c')]);
  assert.equal(await s.takes(2), 'a b');
  await s.remove('b');
  assert.equal(await s.takes(2), 'c a');
});

test('#911 after the last account is removed from the end of the order, the first one is next', async (t) => {
  const s = await setup(t);
  assert.equal(await s.takes(3), 'a b c');
  await s.remove('c');
  assert.equal(await s.takes(2), 'a b');
});

test('#911 with no turn recorded the first eligible account is picked', async (t) => {
  const s = await setup(t, [account('a', PAUSED), account('b'), account('c')]);
  assert.equal(await s.takes(2), 'b c');
});

// ---- What moves the turn ------------------------------------------------------------------------------------------------

test('#911 a run that asks again stays on its account and does not move the turn', async (t) => {
  const s = await setup(t);
  const ids = [];
  for (const runId of ['r1', 'r2', 'r1', 'r1', 'r3']) ids.push((await s.pick(runId)).account.id);
  assert.equal(ids.join(' '), 'a b a a c');
});

test('#911 a recovered run stays on its account and does not move the turn', async (t) => {
  const s = await setup(t);
  const keep = { id: 'c', reason: 'next-in-turn' };
  assert.equal(await s.takes(1), 'a');
  await renewRun(s.ws, { runId: 'recovered', provider: 'claude', simulated: false, keep });
  assert.equal((await s.pick('recovered', { keep })).account.id, 'c');
  assert.equal((await s.pick('recovered-2', { keep })).account.id, 'c');
  assert.equal(await s.takes(1), 'b');
});

test('#911 a recovered run whose account was removed takes the next turn', async (t) => {
  const s = await setup(t);
  assert.equal((await s.pick('r1')).account.id, 'a');
  assert.equal(await s.takes(1), 'b');
  await s.remove('a');
  const keep = { id: 'a', reason: 'next-in-turn' };
  await renewRun(s.ws, { runId: 'r1', provider: 'claude', simulated: false, keep });
  assert.equal((await s.pick('r1', { keep })).account.id, 'c');
  assert.equal(await s.takes(1), 'b');
});

test('#911 a run whose process crashed has still used its turn', async (t) => {
  const s = await setup(t);
  assert.equal((await s.pick('crashed')).account.id, 'a');
  const { runs, turns } = s.saved();
  fs.writeFileSync(s.file, JSON.stringify({ runs: runs.map((e) => ({ ...e, pid: 999999999 })), turns }));
  assert.equal(await s.takes(2), 'b c');
  assert.deepEqual(s.saved().runs, []);
});

test('#911 a wait does not move the turn', async (t) => {
  const s = await setup(t);
  assert.equal(await s.takes(1), 'a');
  const { accounts } = readConfig(s.ws);
  await s.change({ accounts: accounts.map((a) => ({ ...a, paused: true })) });
  assert.equal(await s.takes(2), 'wait wait');
  await s.change({ accounts });
  assert.equal(await s.takes(1), 'b');
});

test('#911 simulated runs take turns of their own and never move the turn of the real ones', async (t) => {
  const s = await setup(t);
  const ids = [];
  for (const simulated of [false, true, true, false, true, false]) ids.push(await s.next({ simulated }));
  assert.equal(ids.join(' '), 'a a b b c c');
});

// ---- accounts/runs.json ---------------------------------------------------------------------------------------------------

test('#911 the end of a run removes its entry and keeps the last turn', async (t) => {
  const s = await setup(t, [account('p', PAUSED), account('a'), account('b')]);
  await s.pick('r1');
  const turns = [{ provider: 'claude', simulated: false, accountId: 'a', place: 1 }];
  assert.deepEqual(s.saved().turns, turns);
  await releaseRun(s.ws, 'r1');
  assert.deepEqual(s.saved(), { runs: [], turns });
});

test('#911 a runs file saved before this change is read, and its runs stay', async (t) => {
  const s = await setup(t);
  const entry = {
    runId: 'old', provider: 'claude', accountId: 'b', name: 'B', reason: 'below-threshold', time: '2026-12-16T10:00:00.000Z', pid: process.pid, host: os.hostname(), simulated: false,
  };
  fs.writeFileSync(s.file, JSON.stringify({ runs: [entry] }));
  assert.equal(await s.takes(2), 'a b');
  assert.deepEqual(s.saved().runs, [entry]);
});

test('#911 a saved turn is followed, and one with an unknown field makes the file damaged', async (t) => {
  const s = await setup(t);
  const turn = { provider: 'claude', simulated: false, accountId: 'a', place: 0 };
  fs.writeFileSync(s.file, JSON.stringify({ runs: [], turns: [turn] }));
  assert.equal(await s.takes(1), 'b');
  const damaged = JSON.stringify({ runs: [], turns: [{ ...turn, dir: '/profiles/secret' }] });
  fs.writeFileSync(s.file, damaged);
  await assert.rejects(s.pick('r1'), (e) => /runs\.json/.test(e.message) && !e.message.includes('/profiles/secret'));
  assert.equal(fs.readFileSync(s.file, 'utf8'), damaged);
});

// ---- Flag, reason, the other strategies ---------------------------------------------------------------------------------

test('#911 with the flag off Priority applies, and turning it on again brings Alternating back with no new save', async (t) => {
  const s = await setup(t);
  assert.equal(await s.takes(2), 'a b');
  writeSettings(s.ws, { accountsAlternating: false });
  const { revision } = readConfig(s.ws);
  assert.equal(await s.takes(2), 'a a');
  assert.equal((await s.pick('off')).reason, 'below-threshold');
  assert.equal(readConfig(s.ws).strategy, 'alternating');
  writeSettings(s.ws, { accountsAlternating: true });
  // a pick of Priority records the turn too: the last account used is a
  assert.equal(await s.takes(2), 'b c');
  assert.equal(readConfig(s.ws).revision, revision);
});

test('#911 every pick of Alternating has the reason next-in-turn, whatever its pass', async (t) => {
  const s = await setup(
    t,
    [account('a'), account('b', { type: 'api' }), account('c')],
    { config: { policy: 'subscriptions-and-api', reserve: true, limits: { b: { dailyUsd: 10 } } }, used: { c: 95 } },
  );
  const picks = [await s.pick('r1'), await s.pick('r2')];
  await s.change({ accounts: readConfig(s.ws).accounts.map((a) => (a.id === 'c' ? a : { ...a, paused: true })) });
  picks.push(await s.pick('r3'));
  assert.deepEqual(picks.map((p) => [p.account.id, p.reason]), [['a', 'next-in-turn'], ['b', 'next-in-turn'], ['c', 'next-in-turn']]);
  assert.deepEqual(s.saved().runs.map((e) => e.reason), Array(3).fill('next-in-turn'));
});

for (const [strategy, settings] of /** @type {[any, object][]} */ ([['priority', {}], ['smart', { accountsSmart: true }]])) {
  test(`#911 ${strategy} still picks the first account, with the reason of its pass`, async (t) => {
    const s = await setup(t, undefined, { config: { strategy }, settings });
    const picks = [await s.pick('r1'), await s.pick('r2')];
    assert.deepEqual(picks.map((p) => [p.account.id, p.reason]), Array(2).fill(['a', 'below-threshold']));
  });
}

test('#911 the turns do not change the order the accounts are listed in', async (t) => {
  const s = await setup(t);
  assert.equal(await s.takes(2), 'a b');
  assert.deepEqual(inOrder(readConfig(s.ws)).map((a) => a.id), ['a', 'b', 'c']);
});

// ---- Whole runs, two processes --------------------------------------------------------------------------------------------

const WORKFLOW = (name, steps) => `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: ${name} }
agents:
  a: { provider: claude, model: claude-opus-5-5, session: ephemeral }
  b: { provider: claude, model: claude-opus-5-5, session: ephemeral }
steps:
${steps.map((step) => `  - ${step}`).join('\n')}
`;

// A simulated run of these steps, to its end: "<account> <reason>" of each session's answer, its child runs' included
async function sessionsOf(s, steps) {
  const file = path.join(s.root, 'run-911.yaml');
  fs.writeFileSync(file, WORKFLOW('run-911', steps));
  fs.writeFileSync(path.join(s.root, 'child-911.yaml'), WORKFLOW('child-911', ['{ id: echo, agent: a, prompt: "echo" }']));
  const settings = runOptionsFromSettings({ settings: readSettings(s.ws), ws: s.ws, mock: true });
  const run = new WorkflowRun({ file, inputs: {}, mock: true, runsDir: s.ws.runs, skillsDirs: [], ...settings });
  /** @type {string[]} */
  const sessions = [];
  const listen = (ev) => {
    if (ev.type === 'session.message_received') sessions.push(`${ev.session.account_id} ${ev.session.choice_reason}`);
  };
  /** @type {any} */
  let result;
  run.on('event', (ev) => { listen(ev); if (ev.type === 'workflow.finished') result = ev; });
  run.on('child', (child) => child.on('event', listen));
  const ended = run.start();
  s.stops.push(() => { run.stop(); return ended; });
  await ended;
  assert.equal(result.status, 'success', result.error);
  return sessions;
}

test('#911 the agents of a run share its turn, and their sessions say next-in-turn', { timeout: 60000 }, async (t) => {
  const s = await setup(t);
  const steps = ['{ id: draft, agent: a, prompt: "draft" }', '{ id: revise, agent: b, prompt: "revise" }'];
  assert.deepEqual(await sessionsOf(s, steps), Array(2).fill('a next-in-turn'));
  assert.deepEqual(await sessionsOf(s, steps), Array(2).fill('b next-in-turn'));
});

test('#911 a child run takes a turn of its own, and its parent stays on its account', { timeout: 60000 }, async (t) => {
  const s = await setup(t);
  const steps = ['{ id: draft, agent: a, prompt: "draft" }', '{ id: child, type: workflow, workflow: child-911.yaml }', '{ id: revise, agent: b, prompt: "revise" }'];
  assert.deepEqual(await sessionsOf(s, steps), ['a next-in-turn', 'b next-in-turn', 'a next-in-turn']);
});

// a process of fixtures/run-choice-writer.js: next() → its next line, start() → the run it left at its gate
function writer(s) {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'fixtures', 'run-choice-writer.js'), s.ws.root], {
    env: { ...process.env, CRAFTORIO_LOCKS_DIR: path.join(s.root, 'locks') }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
  let errors = '';
  child.stderr.on('data', (d) => { errors += d; });
  const ended = new Promise((resolve) => { child.on('close', resolve); });
  s.stops.push(() => { child.kill('SIGKILL'); return ended; });
  const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const next = async () => {
    const { value, done } = await lines.next();
    if (done) { await ended; throw new Error(`the writer process ended: ${errors.slice(0, 600)}`); }
    return value;
  };
  return { next, start: async () => { child.stdin.write('start\n'); return JSON.parse(await next()); } };
}

test('#911 runs started at once by two processes take consecutive turns', { timeout: 80000 }, async (t) => {
  const s = await setup(t);
  const writers = [writer(s), writer(s)];
  for (const w of writers) assert.equal(await w.next(), 'ready');
  const rounds = [];
  // several rounds: one alone could miss the moment both read the same file
  for (let round = 0; round < 4; round++) {
    const started = await Promise.all(writers.map((w) => w.start()));
    rounds.push(started.map((r) => r.error ?? r.accountId).sort().join(' '));
  }
  assert.deepEqual(rounds, ['a b', 'a c', 'b c', 'a b']);
});
