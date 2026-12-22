// @ts-check
// A run's events.jsonl read once (#975): a log only grows, so each reader keeps what it made of the part already read
// and reads the rest from there. A live run's log (tens or hundreds of MB, most of it streamed CLI output) was parsed
// whole at every listing, and held the engine's thread for seconds.
// - logReader({ start, add, weight? }): `add(state, line)` folds one line of the log into the state `start()` made.
//   read(file) is synchronous (it throws what fs throws); warm(file) reads the same in slices of SLICE bytes, with a
//   turn of the event loop after each; unread(file) says how many bytes read(file) would read now.
// - lightEvents(runDir): the parsed events without the streamed output (session.stream), but for its usage items.
// - eachEvent(file, fn, wanted?): every event of a log, the streamed ones too, in slices (nothing is kept); with
//   `wanted(line)`, only the lines it accepts are parsed. eachEventNow(file, fn): the same at once, for a worker thread.
// - whenRead(parts, fn): fn() at once when little is left to read (READ_NOW bytes), else a Promise of it after `warm`:
//   what a channel that draws from logs goes through, so that its synchronous part stays short.
// A log that does not continue what was read (rewritten, cut) is read again from its start. The state belongs to the
// reader: a caller never changes it.

'use strict';

const fs = require('fs');
const path = require('path');

const SLICE = 1 << 20;
// what a synchronous read may take at once: about 50 ms of reading and parsing
const READ_NOW = 8 << 20;
// the end of the part already read, compared before going on from it
const MARK = 64;
// what the kept states may weigh together (in characters of the lines they kept); the last one read always stays
const KEPT_WEIGHT = 96 << 20;
const NEWLINE = 10;

/**
 * @typedef {{ offset: number, mark: Buffer, key: string, weight: number, state: any }} Log
 * @typedef {{ start: () => any, add: (state: any, line: string) => number | void, keptWeight?: number }} Fold `add` may return what the line weighs once kept
 */

const keyOf = (/** @type {fs.Stats} */ st) => `${st.mtimeMs}:${st.size}`;
const isJson = (/** @type {string} */ line) => { try { JSON.parse(line); return true; } catch { return false; } };

/** @param {Fold} fold */
function logReader({ start, add, keptWeight = KEPT_WEIGHT }) {
  /** @type {Map<string, Log>} the least recently read first */
  const logs = new Map();
  /** @type {Map<string, Promise<any>>} */
  const warming = new Map();
  const blank = () => ({ offset: 0, mark: Buffer.alloc(0), key: '', weight: 0, state: start() });

  function keep(/** @type {string} */ file, /** @type {Log} */ log) {
    logs.delete(file);
    logs.set(file, log);
    let total = 0;
    for (const l of logs.values()) total += l.weight;
    for (const [f, l] of logs) {
      if (total <= keptWeight || f === file) break;
      logs.delete(f);
      total -= l.weight;
    }
  }

  // Folds the whole lines of `bytes` (what the log has from log.offset on); `last`: nothing follows them, so a line
  // without its newline counts when it is complete. Returns whether it moved on.
  function take(/** @type {Log} */ log, /** @type {Buffer} */ bytes, /** @type {boolean} */ last) {
    let end = bytes.lastIndexOf(NEWLINE) + 1;
    if (last && end < bytes.length && isJson(bytes.toString('utf8', end))) end = bytes.length;
    if (!end) return false;
    for (const line of bytes.toString('utf8', 0, end).split('\n')) if (line) log.weight += add(log.state, line) || 0;
    log.offset += end;
    log.mark = Buffer.from(bytes.subarray(Math.max(0, end - MARK), end));
    return true;
  }

  // the log as read so far when `file` continues it, else a blank one
  function known(/** @type {string} */ file, /** @type {fs.Stats} */ st, /** @type {number} */ fd) {
    const log = logs.get(file);
    if (!log || st.size < log.offset) return blank();
    const seen = Buffer.alloc(log.mark.length);
    fs.readSync(fd, seen, 0, seen.length, log.offset - seen.length);
    return seen.equals(log.mark) ? log : blank();
  }

  /** What the fold made of the whole log, reading only what is new. @param {string} file */
  function read(file) {
    const st = fs.statSync(file);
    const same = logs.get(file);
    if (same?.key === keyOf(st)) { keep(file, same); return same.state; }
    const fd = fs.openSync(file, 'r');
    try {
      const log = known(file, st, fd);
      for (let size = SLICE; log.offset < st.size;) {
        const bytes = Buffer.allocUnsafe(Math.min(size, st.size - log.offset));
        const n = fs.readSync(fd, bytes, 0, bytes.length, log.offset);
        const last = !n || log.offset + n >= st.size;
        // no whole line in it: a line longer than the slice, or the cut line of a log being written
        if (!take(log, bytes.subarray(0, n), last)) { if (last) break; size *= 2; }
      }
      log.key = keyOf(st);
      keep(file, log);
      return log.state;
    } finally { fs.closeSync(fd); }
  }

  async function readInSlices(/** @type {string} */ file) {
    const handle = await fs.promises.open(file, 'r');
    try {
      const st = await handle.stat();
      const log = known(file, st, handle.fd);
      for (let size = SLICE; log.offset < st.size;) {
        const from = log.offset;
        const bytes = Buffer.allocUnsafe(Math.min(size, st.size - from));
        const { bytesRead: n } = await handle.read(bytes, 0, bytes.length, from);
        if (log.offset !== from) continue; // read(file) went on meanwhile
        const last = !n || from + n >= st.size;
        if (!take(log, bytes.subarray(0, n), last)) { if (last) break; size *= 2; }
      }
      log.key = keyOf(st);
      keep(file, log);
    } finally { await handle.close(); }
  }

  /** read(file) without holding the thread; a log that cannot be read is left to read(file). @param {string} file */
  function warm(file) {
    const going = warming.get(file);
    if (going) return going;
    const done = readInSlices(file).catch(() => {}).finally(() => warming.delete(file));
    warming.set(file, done);
    return done;
  }

  /** The bytes read(file) would read now (0: none, or no such file). @param {string} file */
  function unread(file) {
    try {
      const st = fs.statSync(file);
      const log = logs.get(file);
      if (log?.key === keyOf(st)) return 0;
      return log && st.size >= log.offset ? st.size - log.offset : st.size;
    } catch { return 0; }
  }

  return { read, unread, warm };
}

const STREAM = '"type":"session.stream"';
const USAGE = '"kind":"usage"';
const light = logReader({
  start: () => [],
  add: (events, line) => {
    if (line.includes(STREAM) && !line.includes(USAGE)) return 0;
    let event;
    try { event = JSON.parse(line); } catch { return 0; }
    if (!event || (event.type === 'session.stream' && event.item?.kind !== 'usage')) return 0;
    events.push(event);
    return line.length;
  },
});

const logOf = (/** @type {string} */ runDir) => path.join(runDir, 'events.jsonl');

/** A run's events without its streamed output (its usage items stay), as read so far: never changed by the caller.
 * Throws when the log cannot be read. @param {string} runDir @returns {Record<string, any>[]} */
const lightEvents = (runDir) => light.read(logOf(runDir));

/** lightEvents' reading of the log, in slices: what an asynchronous caller awaits first. @param {string} runDir */
const warmLight = (runDir) => light.warm(logOf(runDir));

/** Every event of `file`, in order, without holding the thread; throws when it cannot be read.
 * @param {string} file @param {(event: Record<string, any>) => void} fn @param {(line: string) => boolean} [wanted] */
async function eachEvent(file, fn, wanted) {
  await fs.promises.access(file, fs.constants.R_OK);
  await eventsReader(fn, wanted).warm(file);
}
/** eachEvent in one go: only where it holds nobody (a worker thread). @param {string} file @param {(event: Record<string, any>) => void} fn */
function eachEventNow(file, fn) { eventsReader(fn).read(file); }
const eventsReader = (/** @type {(event: Record<string, any>) => void} */ fn, /** @type {((line: string) => boolean) | undefined} */ wanted = undefined) => logReader({
  start: () => null,
  add: (_, line) => {
    if (wanted && !wanted(line)) return;
    let event;
    try { event = JSON.parse(line); } catch { return; }
    if (event) fn(event);
  },
});

/**
 * `fn()` once the logs it reads were read: at once when little is left, else after reading them in slices.
 * @template T @param {{ reader: { unread(file: string): number, warm(file: string): Promise<any> }, runDir: string }[]} parts
 * @param {() => T} fn @returns {T | Promise<T>}
 */
function whenRead(parts, fn) {
  const cold = parts.map((p) => ({ ...p, file: logOf(p.runDir) })).filter((p) => p.reader.unread(p.file) > 0);
  if (cold.reduce((sum, p) => sum + p.reader.unread(p.file), 0) <= READ_NOW) return fn();
  return (async () => {
    for (const p of cold) await p.reader.warm(p.file);
    return fn();
  })();
}

module.exports = {
  eachEvent,
  eachEventNow,
  light,
  lightEvents,
  logReader,
  READ_NOW,
  warmLight,
  whenRead,
};
