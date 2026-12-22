// @ts-check
// The thread beside a served engine's own (#975, engine-watchdog.js starts it): it goes on while the engine's thread is
// held. It reads the board the engine's thread writes (its beat, the work in progress, the channels waiting), answers
// GET /health on 127.0.0.1 and writes the record of a stall (STALL_MS without a beat). While the engine beats it also
// keeps the heartbeat file the next start reads (#1008): { pid, startedAt, lastBeatAt, stopped: false }.
// Silence counts only while this thread itself ran on time: a computer that slept, or a process that got no CPU, stops
// both threads, and that is no stall. What it says and writes is names and times, never an argument, a path or a token.

const fs = require('fs');
const http = require('http');
const path = require('path');
const { parentPort, workerData } = require('worker_threads');
const { performance } = require('perf_hooks');
const { AT, HEART, SLOTS } = require('./engine-watchdog-board');

const { folder, heartbeat, port, stallMs } = workerData;
const engine = /** @type {import('worker_threads').MessagePort} */ (parentPort); // only ever a worker thread
const board = new Int32Array(workerData.board);
const TICK_MS = 500;
// a tick this late: this thread was stopped too, the time is not the engine's
const SLEPT_MS = 5000;
// no beat for this long: the engine does not answer
const HELD_MS = 2000;
// a stall's record is written again this often while it lasts: what a killed engine leaves says how long
const REWRITE_MS = 5000;
const KEPT_NAMES = 10;
// the heartbeat file (#1008) is written again this often while the engine beats
const HEARTBEAT_MS = 2000;

const names = new Map(); // id → the name of a piece of work or of a channel (engine-watchdog.js sends each once)
engine.on('message', ({ id, name }) => { names.set(id, name); });

let beat = -1;
let silent = 0; // ms without a beat, as counted by the ticks on time
let last = performance.now();
let stall = null; // the record of the stall in progress
let written = 0;

function listed(at, slots) {
  const count = Math.min(Atomics.load(board, at), slots);
  const out = [];
  for (let i = 1; i <= count; i++) {
    const name = names.get(Atomics.load(board, at + i));
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}
const ready = () => Atomics.load(board, AT.ready) === 1;
const work = () => { const w = listed(AT.work, SLOTS.work); return w.length || ready() ? w : ['start-up']; };
const waiting = () => listed(AT.waiting, SLOTS.waiting);
const joined = (before, now) => [...new Set([...before, ...now])].slice(0, KEPT_NAMES);

// whole or absent: the next start reads it, whatever killed this process
function write() {
  const file = path.join(folder, `${stall.id}.json`);
  try {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(stall, null, 2));
    fs.renameSync(`${file}.tmp`, file);
    written = performance.now();
  } catch (e) { engine.postMessage({ error: `the stall could not be recorded: ${e.code || 'error'}` }); }
}

// #1008: when the engine last beat, and that it did not stop in order (whole or absent, as write()); the next start reads
// it. Never once the engine stopped in order: the file is then the engine thread's (markStopped in engine-watchdog.js)
const beganAt = new Date().toISOString();
let lastBeatAt = null;
let beatWritten = -Infinity;
let heartFailed = false;
function writeHeartbeat(now) {
  if (!heartbeat || now - beatWritten < HEARTBEAT_MS) return;
  if (Atomics.compareExchange(board, AT.heart, HEART.free, HEART.writing) !== HEART.free) return;
  try {
    fs.writeFileSync(`${heartbeat}.tmp`, JSON.stringify({ pid: process.pid, startedAt: beganAt, lastBeatAt, stopped: false }, null, 2));
    fs.renameSync(`${heartbeat}.tmp`, heartbeat);
    beatWritten = now;
  } catch (e) {
    beatWritten = now; // tried again later, said once
    if (!heartFailed) engine.postMessage({ error: `the heartbeat could not be written: ${e.code || 'error'}` });
    heartFailed = true;
  } finally {
    Atomics.store(board, AT.heart, HEART.free);
    Atomics.notify(board, AT.heart);
  }
}

function tick() {
  const now = performance.now();
  const passed = now - last;
  last = now;
  const at = Atomics.load(board, AT.beat);
  if (at !== beat) {
    beat = at;
    lastBeatAt = new Date().toISOString();
    writeHeartbeat(now);
    const lasted = silent;
    silent = 0;
    if (stall) {
      stall = { ...stall, endedAt: new Date().toISOString(), lastedMs: Math.round(lasted) };
      write();
      engine.postMessage({ stall });
      stall = null;
    }
    return;
  }
  if (passed >= SLEPT_MS) return;
  silent += passed;
  if (silent < stallMs) return;
  const startedAt = stall?.startedAt || new Date(Date.now() - silent).toISOString();
  const before = stall;
  stall = {
    id: before?.id || `${startedAt.replace(/[:.]/g, '-')}-${process.pid}`, startedAt, endedAt: null, lastedMs: Math.round(silent),
    work: joined(before?.work || [], work()), waiting: joined(before?.waiting || [], waiting()), reported: false,
  };
  if (!before || now - written >= REWRITE_MS) write();
}
setInterval(tick, TICK_MS);

// what a script or a person asks to know whether the engine answers
function health() {
  tick();
  const answering = ready() && silent < HELD_MS;
  return { answering, since: silent >= HELD_MS ? new Date(Date.now() - silent).toISOString() : null, starting: !ready(), work: work(), waiting: waiting() };
}

const server = http.createServer((req, res) => {
  const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
  if (req.method !== 'GET' || String(req.url).split('?')[0] !== '/health') return json(404, { error: 'GET /health' });
  const answer = health();
  return json(answer.answering ? 200 : 503, answer);
});
let asked = port;
server.on('error', (/** @type {NodeJS.ErrnoException} */ e) => {
  // its port is another program's: any free one, which the start's lines name
  if (asked !== 0 && ['EADDRINUSE', 'EACCES'].includes(String(e.code))) { asked = 0; server.listen(0, '127.0.0.1'); return; }
  engine.postMessage({ port: null, error: `the health check could not listen: ${e.code || 'error'}` });
});
server.on('listening', () => engine.postMessage({ port: /** @type {import('net').AddressInfo} */ (server.address()).port }));
server.listen(asked, '127.0.0.1');
