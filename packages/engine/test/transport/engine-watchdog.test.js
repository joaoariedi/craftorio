// #975: a served engine whose thread is held says so and can still be ended. A real `npm run serve` (the craftorio-engine
// bin) on a scratch workspace and home, simulation only, its thread held by one synchronous call
// (test/fixtures/hold-engine-975.js): its health check answers from outside the thread, the stall is recorded and told
// once, SIGTERM ends it with what it had started, and the next start opens the same workspace and goes on with the run
// that was waiting. The stall counts from 1 s here (CRAFTORIO_ENGINE_STALL_MS), not 30.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { callChannel } = require('../service/contract/harness');

const BIN = path.join(__dirname, '..', '..', 'bin', 'craftorio-engine.js');
const HOLD = path.join(__dirname, '..', 'fixtures', 'hold-engine-975.js');
const TOKEN = 'engine-watchdog-975-0123456789';
const LIMIT = { timeout: 180e3 };

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
async function until(what, get, ms = 60e3) {
  for (const end = Date.now() + ms; Date.now() < end;) {
    const value = await get();
    if (value) return value;
    await sleep(50);
  }
  throw new Error(`${what}: not within ${ms / 1000} s`);
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'watchdog-975-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* EBUSY: the OS cleans it */ } });
  return dir;
}

// the served engine on <dir>/workspace, listening → { url, health, child, out(), exited, hold(ms), agent() }
async function serve(t, dir, { args = [], stallMs = 1000 } = {}) {
  const home = path.join(dir, 'home');
  const holdFile = path.join(dir, 'hold');
  fs.mkdirSync(home, { recursive: true });
  const env = {
    ...process.env, CRAFTORIO_SIMULATION_ONLY: '1', CRAFTORIO_AUTH: 'off', CRAFTORIO_MOCK_DELAY_SCALE: '0.02', CRAFTORIO_SERVER_TOKEN: TOKEN,
    CRAFTORIO_ENGINE_STALL_MS: String(stallMs), HOLD_ENGINE_FILE: holdFile,
    LC_ALL: 'en_US.UTF-8', // the notices' language, unset in the workspace, is the computer's
    CRAFTORIO_USER_DATA: path.join(home, 'user-data'), HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData'),
  };
  delete env.CRAFTORIO_WORKSPACE;
  delete env.NODE_TEST_CONTEXT;
  const child = spawn(process.execPath, ['--require', HOLD, BIN, '--port', '0', '--workspace', path.join(dir, 'workspace'), ...args], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let text = '';
  child.stdout.on('data', (c) => { text += c; });
  child.stderr.on('data', (c) => { text += c; });
  const exited = new Promise((resolve) => { child.once('exit', resolve); });
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill(); await exited; });
  const health = await until('the server listens', () => {
    if (child.exitCode !== null) throw new Error(`the server exited (${child.exitCode}):\n${text}`);
    return /Health check[^\n]*(http:\S+\/health)/.exec(text)?.[1];
  });
  return {
    url: new URL(/Open: (http:\S+)/.exec(text)[1]).origin, health, child, out: () => text, exited,
    // held for `ms` from when it resolves
    async hold(ms) {
      fs.rmSync(`${holdFile}.agent`, { force: true });
      fs.writeFileSync(holdFile, String(ms));
      await until('the thread is held', () => fs.existsSync(`${holdFile}.agent`));
    },
    agent: () => Number(fs.readFileSync(`${holdFile}.agent`, 'utf8')),
  };
}

async function call(s, channel, arg = null) {
  const res = await callChannel(s.url, TOKEN, channel, arg);
  assert.equal(res.status, 200, `${channel}: ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body.result;
}
async function ask(s) {
  const at = Date.now();
  const res = await fetch(s.health);
  const body = await res.json();
  return { status: res.status, body, ms: Date.now() - at };
}
const stalls = (dir) => {
  const folder = path.join(dir, 'workspace', 'engine-stalls');
  try { return fs.readdirSync(folder).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(folder, f), 'utf8'))); } catch { return []; }
};
const stallNotices = async (s) => (await call(s, 'notifications:list', {})).items.filter((n) => n.type === 'oracle.engine-stalled');
const oracleNotices = async (s) => (await call(s, 'oracle:history')).filter((m) => m.kind === 'notice' && /a long read/.test(m.text));

test('#975 the health check answers while the engine is held, and the stall is recorded and told once', LIMIT, async (t) => {
  const dir = scratch(t);
  const s = await serve(t, dir);
  const free = await until('the engine answers', async () => { const a = await ask(s); return a.status === 200 && a; });
  assert.equal(free.body.answering, true);
  assert.equal(free.body.since, null);

  await s.hold(6000);
  const asked = callChannel(s.url, TOKEN, 'projects:list', null); // waits for the thread
  const held = await until('the health check says it', async () => { const a = await ask(s); return a.status === 503 && a; }, 5000);
  assert.ok(held.ms < 1000, `it answered in ${held.ms} ms`);
  assert.equal(held.body.answering, false);
  assert.ok(Date.parse(held.body.since) <= Date.now());
  assert.ok(held.body.work.includes('a long read'), JSON.stringify(held.body));
  // written while the thread is still held
  const record = await until('the record is written', () => stalls(dir)[0], 5000);
  assert.equal(record.endedAt, null);
  assert.ok(record.work.includes('a long read'));

  assert.equal((await asked).status, 200);
  const [ended] = await until('the stall ended', () => { const all = stalls(dir); return all[0]?.reported && all; });
  assert.ok(ended.endedAt);
  assert.ok(ended.lastedMs >= 1000 && ended.lastedMs < 20e3, `${ended.lastedMs} ms`);
  const [notice] = await until('the notice', async () => { const n = await stallNotices(s); return n.length && n; });
  assert.match(notice.body, /a long read/);
  assert.equal((await until('the Oracle panel', async () => { const n = await oracleNotices(s); return n.length && n; })).length, 1);

  // names and times only
  const said = JSON.stringify([free.body, held.body, ended]);
  assert.ok(!said.includes(TOKEN) && !said.includes(dir), said);

  // told once: not again at the next start
  process.kill(s.agent(), 'SIGKILL');
  s.child.kill();
  await s.exited;
  const next = await serve(t, dir);
  assert.equal((await stallNotices(next)).length, 1);
  assert.equal((await oracleNotices(next)).length, 1);
});

test('#975 the health check listens on its own port, and on a free one when it is taken', LIMIT, async (t) => {
  const taken = net.createServer();
  await new Promise((r) => { taken.listen(0, '127.0.0.1', r); });
  t.after(() => taken.close());
  const { port } = taken.address();
  const s = await serve(t, scratch(t), { args: ['--health-port', String(port)] });
  assert.notEqual(new URL(s.health).port, String(port));
  assert.equal(new URL(s.health).hostname, '127.0.0.1');
  assert.equal((await fetch(new URL('/api/version', s.health))).status, 404, 'nothing but the health check');
});

// #1008: the heartbeat lives in the workspace, outside engine-stalls/, so the stall list never takes it for a stall
test('#1008 the heartbeat file is written and is not taken for a stall', LIMIT, async (t) => {
  const dir = scratch(t);
  const s = await serve(t, dir);
  const file = path.join(dir, 'workspace', 'engine-heartbeat.json');
  const beat = await until('the heartbeat is written', () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }, 30e3);
  assert.equal(beat.stopped, false);
  assert.ok(Number.isInteger(beat.pid) && beat.pid !== s.child.pid, 'the engine\'s pid, not its guard\'s');
  assert.ok(Date.parse(beat.lastBeatAt) >= Date.parse(beat.startedAt));
  assert.equal(fs.existsSync(`${file}.tmp`) && !fs.existsSync(file), false);
  const { unreportedStalls } = require('../../domains/machine/engine-watchdog');
  assert.deepEqual(unreportedStalls(path.join(dir, 'workspace', 'engine-stalls')).map((r) => r.id), []);
  assert.deepEqual(stalls(dir), []);
});

// #1008, in this process: the watchdog's own heartbeat API
test('#1008 interruptedHeartbeat gives only a readable heartbeat not marked stopped', (t) => {
  const { interruptedHeartbeat } = require('../../domains/machine/engine-watchdog');
  const dir = scratch(t);
  const file = path.join(dir, 'engine-heartbeat.json');
  assert.equal(interruptedHeartbeat(file), null, 'none written');
  fs.writeFileSync(file, '{ not json');
  assert.equal(interruptedHeartbeat(file), null, 'unreadable');
  fs.writeFileSync(file, JSON.stringify({ pid: 41, startedAt: '2026-12-17T10:00:00.000Z', lastBeatAt: '2026-12-17T10:05:00.000Z', stopped: true }));
  assert.equal(interruptedHeartbeat(file), null, 'stopped in order');
  fs.writeFileSync(file, JSON.stringify({ pid: 41, startedAt: '2026-12-17T10:00:00.000Z', lastBeatAt: '2026-12-17T10:05:00.000Z', stopped: false }));
  const beat = interruptedHeartbeat(file);
  assert.equal(beat?.pid, 41);
  assert.equal(beat?.lastBeatAt, '2026-12-17T10:05:00.000Z');
});

test('#1008 endedStallOf gives the unreported stall in progress of that engine only', (t) => {
  const { endedStallOf } = require('../../domains/machine/engine-watchdog');
  const folder = path.join(scratch(t), 'engine-stalls');
  fs.mkdirSync(folder);
  const put = (id, fields) => fs.writeFileSync(path.join(folder, `${id}.json`), JSON.stringify({ id, startedAt: '2026-12-17T10:00:00.000Z', endedAt: null, work: [], waiting: [], reported: false, ...fields }));
  assert.equal(endedStallOf(folder, 41), null, 'no stall');
  put('2026-12-17T10-00-00-000Z-41', { endedAt: '2026-12-17T10:00:05.000Z' }); // ended: the engine answered again
  put('2026-12-17T10-01-00-000Z-41', { reported: true }); // already told
  put('2026-12-17T10-02-00-000Z-42', {}); // another engine's
  assert.equal(endedStallOf(folder, 41), null);
  put('2026-12-17T10-03-00-000Z-41', {});
  assert.equal(endedStallOf(folder, 41)?.id, '2026-12-17T10-03-00-000Z-41');
  assert.equal(endedStallOf(path.join(folder, 'missing'), 41), null, 'no folder');
});

test('#1008 markStopped leaves the heartbeat stopped, also while the thread keeps writing it', { timeout: 60e3 }, async (t) => {
  const { startWatchdog } = require('../../domains/machine/engine-watchdog');
  const dir = scratch(t);
  const heartbeat = path.join(dir, 'engine-heartbeat.json');
  const errors = [];
  const w = startWatchdog({ folder: path.join(dir, 'engine-stalls'), heartbeat, onError: (m) => errors.push(m) });
  t.after(() => w.stop());
  w.ready();
  assert.equal(typeof await w.port, 'number');
  const read = () => { try { return JSON.parse(fs.readFileSync(heartbeat, 'utf8')); } catch { return null; } };
  const first = await until('the heartbeat is written', () => read(), 15e3);
  assert.equal(first.stopped, false);
  assert.equal(first.pid, process.pid);
  // the thread rewrites it every few seconds: mark it stopped while it may be writing, several times
  for (let i = 0; i < 5; i++) { w.markStopped(); await sleep(150); }
  assert.equal(read().stopped, true);
  await sleep(4500); // past the thread's next writes
  const left = read();
  assert.equal(left.stopped, true, 'the thread writes it no more');
  assert.equal(left.startedAt, first.startedAt);
  assert.ok(!fs.existsSync(path.join(dir, 'engine-stalls', 'engine-heartbeat.json')));
  assert.deepEqual(errors, []);
});

test('#1008 without a heartbeat file the watchdog writes none and markStopped does nothing', { timeout: 30e3 }, async (t) => {
  const { startWatchdog } = require('../../domains/machine/engine-watchdog');
  const dir = scratch(t);
  const w = startWatchdog({ folder: path.join(dir, 'engine-stalls') });
  t.after(() => w.stop());
  w.ready();
  await w.port;
  await sleep(2500);
  w.markStopped();
  assert.deepEqual(fs.readdirSync(dir), []);
});

// on Windows Node ends a process at once on any signal: there is no SIGTERM to handle
test('#975 SIGTERM ends a held engine with what it started, and the next start goes on with its runs', { ...LIMIT, skip: process.platform === 'win32' && 'no SIGTERM on Windows' }, async (t) => {
  const dir = scratch(t);
  const s = await serve(t, dir);
  const { runId } = await call(s, 'run:start', { file: 'writer-reviewer.yaml', mock: true, inputs: { prompt: 'A one-line release note.', goal: 'One clear line.' } });
  const waits = async (engine) => (await call(engine, 'runs:active')).find((r) => r.runId === runId && r.gates.length);
  await until('the run waits at its gate', () => waits(s));
  const lock = JSON.parse(fs.readFileSync(path.join(dir, 'workspace', '.lock'), 'utf8'));
  assert.ok(alive(lock.pid));

  await s.hold(120e3);
  const agent = s.agent();
  t.after(() => { try { process.kill(agent, 'SIGKILL'); } catch { /* gone, as it must */ } });
  await until('the stall is recorded', () => stalls(dir)[0], 10e3);
  const at = Date.now();
  s.child.kill('SIGTERM');
  await s.exited;
  assert.ok(Date.now() - at < 10e3, `it took ${Date.now() - at} ms`);
  assert.ok(!alive(lock.pid), 'the engine ended');
  await until('what the engine started ended', () => !alive(agent), 2000);

  const next = await serve(t, dir);
  const run = await until('the run goes on, at the same gate', () => waits(next));
  assert.equal(run.gates[0].step_id, 'edit');
  const [notice] = await until('the stall of the engine that was ended is told', async () => { const n = await stallNotices(next); return n.length && n; });
  assert.match(notice.body, /until the engine was ended/);
  assert.equal(stalls(dir)[0].reported, true);
});

test('#975 SIGTERM ends an engine that answers by its orderly stop, and Ctrl+C with a second signal too', { ...LIMIT, skip: process.platform === 'win32' && 'no SIGTERM on Windows' }, async (t) => {
  for (const signals of [['SIGTERM'], ['SIGINT', 'SIGINT']]) {
    const dir = scratch(t);
    const s = await serve(t, dir);
    for (const signal of signals) s.child.kill(signal);
    assert.equal(await s.exited, 0);
    assert.ok(!fs.existsSync(path.join(dir, 'workspace', '.lock')), 'the workspace is free');
    assert.doesNotMatch(s.out(), /did not stop/);
  }
});
