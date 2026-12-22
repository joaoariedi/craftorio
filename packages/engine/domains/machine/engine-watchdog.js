// @ts-check
// Whether a served engine answers (#975), known outside the thread that may be held (bin/craftorio-engine.js):
// - `startWatchdog` starts a thread of its own (engine-watchdog-worker.js) and tells it, through shared memory, that
//   this thread goes on (a beat), the work in progress and the channels waiting (engine/blocking.js followWork).
// - That thread answers GET http://127.0.0.1:<port>/health: { answering, since, starting, work, waiting }, 200 when the
//   engine answers and 503 when not.
// - After STALL_MS without a beat it writes <workspace>/engine-stalls/<start>.json: { startedAt, endedAt, lastedMs, work,
//   waiting }; endedAt null: the engine was ended while it was held. `onStall(record)` is called when the engine
//   answers again; `unreportedStalls(folder)` gives those an earlier engine could not tell. `markReported` after it
//   was shown: each is shown once.
// - #1008: given `heartbeat` (<workspace>/engine-heartbeat.json, outside engine-stalls/ so the stall list and its
//   trimming never see it), that thread keeps { pid, startedAt, lastBeatAt, stopped: false } there while the engine
//   beats. An orderly stop calls `markStopped()` (stopped: true, the thread writes no more). The next start, once it
//   holds the workspace lock, reads `interruptedHeartbeat(file)`: one not stopped means the engine was ended without
//   stopping (a kill, a power loss); `endedStallOf(folder, pid)` is that engine's stall still in progress, if any.
// It only says it: nothing here restarts the engine or answers a gate. Names and times only.
// Docs: docs/agents/engine/engine-thread.md.

const fs = require('fs');
const path = require('path');
const { Worker } = require('worker_threads');
const { followWork } = require('../../engine/blocking');
const {
  AT,
  HEART,
  SIZE,
  SLOTS,
} = require('./engine-watchdog-board');

const BEAT_MS = 250;
const STALL_MS = 30e3;
// the records kept, the newest ones
const KEPT = 50;

const read = (/** @type {string} */ file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

/**
 * @param {{ folder: string, heartbeat?: string | null, port?: number, stallMs?: number, onStall?: (stall: any) => void, onError?: (message: string) => void }} o
 *   port: the health check's (0, or a taken one: any free port); heartbeat: the file kept while the engine beats (#1008)
 * @returns {{ port: Promise<number | null>, ready: () => void, stop: () => void, markStopped: () => void }} port: the one it listens on, null: none
 */
function startWatchdog({ folder, heartbeat = null, port = 0, stallMs = STALL_MS, onStall = () => {}, onError = () => {} }) {
  const board = new Int32Array(new SharedArrayBuffer(SIZE * Int32Array.BYTES_PER_ELEMENT));
  const file = path.join(__dirname, 'engine-watchdog-worker.js');
  // from source text: it loads from the packaged app.asar too (as worker-client.js); no --require of this process
  const worker = new Worker(`require(${JSON.stringify(file)});`, { eval: true, execArgv: [], workerData: { board: board.buffer, folder, heartbeat, port, stallMs } });
  worker.unref();

  const ids = new Map(); // a name → its id on the board, sent once
  const idOf = (name) => {
    let id = ids.get(name);
    if (id === undefined) { ids.set(name, id = ids.size + 1); worker.postMessage({ id, name }); }
    return id;
  };
  const put = (at, slots) => (list) => {
    const count = Math.min(list.length, slots);
    for (let i = 0; i < count; i++) Atomics.store(board, at + 1 + i, idOf(list[i]));
    Atomics.store(board, at, count);
  };
  followWork({ work: put(AT.work, SLOTS.work), waiting: put(AT.waiting, SLOTS.waiting) });
  const beat = setInterval(() => { Atomics.add(board, AT.beat, 1); }, BEAT_MS);
  beat.unref();

  let stopped = false;
  const listening = new Promise((resolve) => {
    worker.on('message', (m) => {
      if (m.error) onError(m.error);
      if ('port' in m) resolve(m.port);
      if (m.stall) onStall(m.stall);
    });
    worker.on('error', (/** @type {any} */ e) => { onError(`it stopped: ${e.message}`); resolve(null); });
    worker.on('exit', () => { if (!stopped) followWork(null); clearInterval(beat); resolve(null); });
  });
  return {
    port: listening,
    ready: () => { Atomics.store(board, AT.ready, 1); },
    stop() {
      stopped = true;
      followWork(null);
      clearInterval(beat);
      worker.terminate();
    },
    // #1008: the heartbeat says the engine stopped in order; the thread waits for none of it and writes it no more
    markStopped() {
      if (!heartbeat) return;
      try {
        for (let tries = 0; tries < 20; tries++) {
          const was = Atomics.compareExchange(board, AT.heart, HEART.free, HEART.stopped);
          if (was === HEART.stopped) return;
          if (was === HEART.free) break;
          Atomics.wait(board, AT.heart, HEART.writing, 50); // the thread is writing it: a few ms
        }
        Atomics.store(board, AT.heart, HEART.stopped);
        const beat = read(heartbeat);
        if (!beat) return; // none written: nothing to say it was interrupted
        fs.writeFileSync(`${heartbeat}.tmp`, JSON.stringify({ ...beat, stopped: true }, null, 2));
        fs.renameSync(`${heartbeat}.tmp`, heartbeat);
      } catch (e) { onError(`the heartbeat could not be marked stopped: ${e.code || 'error'}`); }
    },
  };
}

/** #1008: the heartbeat an engine left without stopping in order, null when it stopped or left none (or none readable). @param {string} file */
function interruptedHeartbeat(file) {
  const beat = read(file);
  return beat && beat.stopped === false && typeof beat.lastBeatAt === 'string' ? beat : null;
}

/** #1008: the stall the engine of this pid was in when it was ended, not reported yet; null when none. @param {string} folder @param {number} pid */
function endedStallOf(folder, pid) {
  return filesIn(folder).map((f) => read(path.join(folder, f)))
    .find((s) => s?.id && s.endedAt === null && !s.reported && String(s.id).endsWith(`-${pid}`)) || null;
}

const filesIn = (/** @type {string} */ folder) => { try { return fs.readdirSync(folder).filter((f) => f.endsWith('.json')).sort(); } catch { return []; } };

/** The stalls nobody was told of yet, the oldest first; the records over the last KEPT are deleted. @param {string} folder */
function unreportedStalls(folder) {
  const files = filesIn(folder);
  for (const f of files.splice(0, Math.max(0, files.length - KEPT))) fs.rmSync(path.join(folder, f), { force: true });
  return files.map((f) => read(path.join(folder, f))).filter((s) => s?.id && s.startedAt && !s.reported);
}

/** @param {string} folder @param {{ id: string }} stall */
function markReported(folder, stall) {
  const file = path.join(folder, `${path.basename(stall.id)}.json`);
  const record = read(file);
  if (record) fs.writeFileSync(file, JSON.stringify({ ...record, reported: true }, null, 2));
}

module.exports = {
  endedStallOf,
  interruptedHeartbeat,
  markReported,
  STALL_MS,
  startWatchdog,
  unreportedStalls,
};
