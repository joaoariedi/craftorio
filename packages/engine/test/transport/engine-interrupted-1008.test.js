// #1008: a served engine that is killed leaves no word of it, so the next start records that the previous one was
// interrupted. A real `npm run serve` (the craftorio-engine bin, its guard and the engine under it) on a scratch workspace
// and home, simulation only. The engine itself (the lock's pid) is killed with SIGKILL, as a task manager or a power loss
// would; the next start on the same workspace records one engine.process.interrupted, at the last heartbeat
// (<workspace>/engine-heartbeat.json), with an unknown cause (R22). An orderly stop records nothing, a second start
// nothing more, and a kill during a stall links the record to the stall, whose notice stays the only one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { callChannel } = require('../service/contract/harness');
const { instanceRecords, scratch, start, workspaceRecords } = require('../helpers/startup-events-1006');

const BIN = path.join(__dirname, '..', '..', 'bin', 'craftorio-engine.js');
const HOLD = path.join(__dirname, '..', 'fixtures', 'hold-engine-975.js');
const TOKEN = 'events-1006-0123456789'; // the scratch helper's CRAFTORIO_SERVER_TOKEN
const LIMIT = { timeout: 240e3 };
const NAME = 'engine.process.interrupted';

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

// a home of its own and its workspace → { dir, home, ws, env, holdFile }
function place(t) {
  const s = scratch(t);
  const holdFile = path.join(s.dir, 'hold');
  const env = { ...s.env, CRAFTORIO_MOCK_DELAY_SCALE: '0.02', CRAFTORIO_ENGINE_STALL_MS: '1000', HOLD_ENGINE_FILE: holdFile, LC_ALL: 'en_US.UTF-8' };
  return { ...s, ws: path.join(s.dir, 'workspace'), env, holdFile };
}

// the served engine on the place's workspace, listening and done with its start → { url, p, engine, exited, hold(ms), agent() }
async function serve(t, at) {
  const p = start(t, ['--require', HOLD, BIN, '--port', '0', '--workspace', at.ws], at.env);
  const out = () => p.stdout() + p.stderr();
  await until('the server listens', () => {
    if (p.child.exitCode !== null) throw new Error(`the server exited (${p.child.exitCode}):\n${out()}`);
    return /Health check[^\n]*http:\S+\/health/.test(p.stdout());
  });
  const engine = JSON.parse(fs.readFileSync(path.join(at.ws, '.lock'), 'utf8')).pid;
  return {
    url: new URL(/Open: (http:\S+)/.exec(p.stdout())[1]).origin, p, engine, exited: p.closed, out,
    async hold(ms) {
      fs.rmSync(`${at.holdFile}.agent`, { force: true });
      fs.writeFileSync(at.holdFile, String(ms));
      await until('the thread is held', () => fs.existsSync(`${at.holdFile}.agent`));
    },
    agent: () => Number(fs.readFileSync(`${at.holdFile}.agent`, 'utf8')),
  };
}

const heartbeatFile = (at) => path.join(at.ws, 'engine-heartbeat.json');
function heartbeat(at) {
  try { return JSON.parse(fs.readFileSync(heartbeatFile(at), 'utf8')); } catch { return null; }
}
// the engine beats: its heartbeat is on disk, not stopped
const beating = (at, pid) => until('the heartbeat is written', () => {
  const h = heartbeat(at);
  return h && h.stopped === false && h.pid === pid && h;
}, 30e3);

// killed as a task manager would: the engine itself, then its guard ends too
async function kill(s) {
  process.kill(s.engine, 'SIGKILL');
  await until('the guard ends with its engine', async () => { await Promise.race([s.exited, sleep(200)]); return s.p.child.exitCode !== null || s.p.child.signalCode !== null; }, 20e3);
  await until('the engine is gone', () => !alive(s.engine), 10e3);
}

// the interruption records of this home and workspace (wherever the start saved them)
const interruptions = (at) => [...instanceRecords(at.home), ...workspaceRecords(at.ws)].filter((r) => r.name === NAME);

async function call(s, channel, arg = null) {
  const res = await callChannel(s.url, TOKEN, channel, arg);
  assert.equal(res.status, 200, `${channel}: ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body.result;
}
const notices = async (s) => (await call(s, 'notifications:list', {})).items;

function checkRecord(record, at, lastBeatAt) {
  assert.equal(record.kind, 'failure');
  assert.equal(record.module, 'transport');
  assert.equal(record.cause, 'unknown');
  assert.equal(record.scope.projectId, null);
  const said = JSON.stringify(record);
  assert.ok(said.includes(lastBeatAt), `the last beat ${lastBeatAt} is in the record: ${said}`);
  assert.ok(!said.includes(at.dir) && !said.includes(TOKEN), `names and times only: ${said}`);
}

test('#1008 a served engine keeps a heartbeat in its workspace, outside the stall records', LIMIT, async (t) => {
  const at = place(t);
  const s = await serve(t, at);
  const first = await beating(at, s.engine);
  assert.ok(Date.parse(first.startedAt) <= Date.parse(first.lastBeatAt), JSON.stringify(first));
  assert.ok(Date.parse(first.lastBeatAt) <= Date.now());
  const later = await until('the last beat moves on', () => { const h = heartbeat(at); return h && h.lastBeatAt !== first.lastBeatAt && h; }, 30e3);
  assert.ok(Date.parse(later.lastBeatAt) > Date.parse(first.lastBeatAt));
  assert.equal(later.startedAt, first.startedAt);
  assert.equal(fs.existsSync(path.join(at.ws, 'engine-stalls', 'engine-heartbeat.json')), false);
  assert.deepEqual(interruptions(at).length, 0, 'a first start records no interruption');
});

test('#1008 a killed engine is recorded once at the next start, at its last heartbeat and with an unknown cause', LIMIT, async (t) => {
  const at = place(t);
  const s = await serve(t, at);
  await beating(at, s.engine);
  const killedAt = Date.now();
  await kill(s);
  const left = heartbeat(at);
  assert.equal(left.stopped, false, 'a kill leaves the heartbeat not stopped');
  assert.ok(Date.parse(left.lastBeatAt) <= killedAt);

  const next = await serve(t, at);
  const [record, ...more] = await until('the interruption is recorded', () => { const r = interruptions(at); return r.length && r; }, 20e3);
  assert.equal(more.length, 0);
  checkRecord(record, at, left.lastBeatAt);
  // the new engine beats in its place
  await beating(at, next.engine);
  assert.equal((await notices(next)).filter((n) => /interrupt/i.test(`${n.type} ${n.title} ${n.body}`)).length, 0, 'the record sends no notice');
});

// the second start is ended by SIGTERM, an orderly stop: Windows has none
test('#1008 two starts after one kill record one interruption', { ...LIMIT, skip: process.platform === 'win32' && 'no SIGTERM on Windows' }, async (t) => {
  const at = place(t);
  const s = await serve(t, at);
  await beating(at, s.engine);
  await kill(s);

  const second = await serve(t, at);
  await until('the interruption is recorded', () => interruptions(at).length, 20e3);
  await beating(at, second.engine);
  second.p.child.kill('SIGTERM');
  assert.equal(await second.exited, 0);

  const third = await serve(t, at);
  await beating(at, third.engine);
  await sleep(2000);
  assert.equal(interruptions(at).length, 1);
});

// on Windows Node ends a process at once on any signal: there is no orderly SIGTERM
test('#1008 an orderly stop leaves the heartbeat stopped and records no interruption', { ...LIMIT, skip: process.platform === 'win32' && 'no SIGTERM on Windows' }, async (t) => {
  for (const signals of [['SIGTERM'], ['SIGINT', 'SIGINT']]) {
    const at = place(t);
    const s = await serve(t, at);
    await beating(at, s.engine);
    for (const signal of signals) s.p.child.kill(signal);
    assert.equal(await s.exited, 0);
    const left = heartbeat(at);
    assert.ok(left === null || left.stopped === true, `stopped or removed: ${JSON.stringify(left)}`);

    const next = await serve(t, at);
    await beating(at, next.engine);
    await sleep(2000);
    assert.equal(interruptions(at).length, 0);
  }
});

test('#1008 a kill during a stall records one interruption linked to the stall, and only the stall notice', LIMIT, async (t) => {
  const at = place(t);
  const s = await serve(t, at);
  await beating(at, s.engine);
  await s.hold(120e3);
  const agent = s.agent();
  t.after(() => { try { process.kill(agent, 'SIGKILL'); } catch { /* gone */ } });
  const folder = path.join(at.ws, 'engine-stalls');
  const stall = await until('the stall is recorded', () => {
    try {
      const [one] = fs.readdirSync(folder).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(folder, f), 'utf8')));
      return one && one.endedAt === null && one;
    } catch { return null; }
  }, 20e3);
  await kill(s);
  const left = heartbeat(at);
  assert.equal(left.stopped, false);

  const next = await serve(t, at);
  const [record, ...more] = await until('the interruption is recorded', () => { const r = interruptions(at); return r.length && r; }, 20e3);
  assert.equal(more.length, 0);
  checkRecord(record, at, left.lastBeatAt);
  assert.ok(JSON.stringify(record).includes(stall.id), `linked to the stall ${stall.id}: ${JSON.stringify(record)}`);

  const stallNotices = await until('the stall notice', async () => { const n = (await notices(next)).filter((x) => x.type === 'oracle.engine-stalled'); return n.length && n; });
  assert.equal(stallNotices.length, 1);
  assert.match(stallNotices[0].body, /until the engine was ended/);
  await sleep(1000);
  const all = await notices(next);
  assert.equal(all.filter((n) => n.type === 'oracle.engine-stalled').length, 1);
  assert.equal(all.filter((n) => /interrupt/i.test(`${n.type} ${n.title} ${n.body}`)).length, 0, 'no second notice');
});

test('#1008 an unreadable heartbeat never stops the start, and is replaced', LIMIT, async (t) => {
  const at = place(t);
  fs.mkdirSync(at.ws, { recursive: true });
  fs.writeFileSync(heartbeatFile(at), '{ not json');
  const s = await serve(t, at);
  assert.equal(s.p.child.exitCode, null, 'it started');
  await beating(at, s.engine);
});
