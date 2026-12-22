// @ts-check
// How fast the engine answers (#657): how long each channel takes and how late the event loop runs, with the slow ones
// logged with what was running. Docs: docs/agents/engine/engine-thread.md.
// - timeCall(channel, run): every channel goes through it (service/index.js). It records the time to the answer and the
//   channel's own synchronous part (engine/blocking.js), and logs an answer slower than SLOW_MS.
// - The beat: a timer due every BEAT_MS. One that fires over LATE_MS late says the thread was held that long: it is
//   logged with the synchronous work that ended meanwhile and the channels still waiting. A computer that slept or gave
//   the process no time is not the engine's doing: only the time the loop was busy counts (eventLoopUtilization).
// - engineLoad() (channel engine:load): the report since the engine started: each channel's calls, p50, p95, longest
//   answer and longest synchronous part; the longest times the thread was held; the synchronous calls' totals.
// - #975: the work outside the channels and the code after an `await` are timed too, under their own names
//   (engine/blocking.js named, traceWork); the channels waiting are shared with the watchdog of a served engine.
// The log says each subject at most once per SAID_MS (the report counts them all), with the time. Names and times only:
// never an argument.

'use strict';

const { performance } = require('perf_hooks');
const {
  heldSince,
  heldTotals,
  namedOnly,
  shareWaiting,
  traceWork,
} = require('../../engine/blocking');

const BEAT_MS = 100;
const LATE_MS = 250;
const SLOW_MS = 500;
const SAID_MS = 10e3;
// the answers kept per channel for its percentiles, and the longest holds kept
const KEPT = 500;
const WORST = 20;
const NAMED = 3;

/** The value `share` (0 to 1) of `list` is at or under; 0 for an empty list. @param {number[]} list @param {number} share */
function percentile(list, share) {
  const sorted = [...list].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)] : 0;
}

module.exports = () => {
  /** @type {Map<string, { count: number, times: number[], max: number, syncMax: number }>} */
  const channels = new Map();
  /** @type {Map<symbol, { channel: string, at: number }>} the calls not answered yet */
  const waiting = new Map();
  /** @type {{ ms: number, at: string, by: { what: string, ms: number }[], waiting: string[] }[]} */
  const worst = [];
  const late = { count: 0, total: 0, max: 0 };
  /** @type {Map<string, number>} what was said in the log → when */
  const said = new Map();
  const since = new Date().toISOString();

  function say(/** @type {string} */ subject, /** @type {string} */ text) {
    const now = performance.now();
    if (now - (said.get(subject) ?? -Infinity) < SAID_MS) return;
    said.set(subject, now);
    console.warn(`engine load: ${new Date().toISOString()} ${text}`);
  }
  const list = (/** @type {{ what: string, ms: number }[]} */ by) => by.slice(0, NAMED).map((h) => `${h.what} ${h.ms} ms`).join(', ');

  const waitingNow = () => [...new Set([...waiting.values()].map((c) => c.channel))];
  const stopTrace = traceWork();

  function answered(/** @type {symbol} */ id) {
    const call = waiting.get(id);
    if (!call) return;
    waiting.delete(id);
    shareWaiting(waitingNow);
    const ms = performance.now() - call.at;
    const c = channels.get(call.channel);
    if (!c) return;
    c.count++;
    c.max = Math.max(c.max, ms);
    c.times.push(ms);
    if (c.times.length > KEPT) c.times.shift();
    if (ms < SLOW_MS) return;
    const by = heldSince(call.at);
    say(`channel ${call.channel}`, `${call.channel} answered in ${Math.round(ms)} ms${by.length ? `; held by: ${list(by)}` : ''}`);
  }

  /**
   * Runs a channel's handler and records its time (sync or async); its result or error is unchanged.
   * @template T @param {string} channel @param {() => T} run @returns {T}
   */
  function timeCall(channel, run) {
    const id = Symbol(channel);
    const at = performance.now();
    waiting.set(id, { channel, at });
    shareWaiting(waitingNow);
    if (!channels.has(channel)) channels.set(channel, { count: 0, times: [], max: 0, syncMax: 0 });
    const c = /** @type {{ syncMax: number }} */ (channels.get(channel));
    let out;
    try {
      out = namedOnly(`channel ${channel}`, run); // the channel's door records a failure (#1010, #1013)
    } catch (e) {
      answered(id);
      throw e;
    } finally {
      c.syncMax = Math.max(c.syncMax, performance.now() - at);
    }
    const promise = /** @type {{ then?: Function } | null | undefined} */ (/** @type {unknown} */ (out));
    if (promise && typeof promise.then === 'function') promise.then(() => answered(id), () => answered(id));
    else answered(id);
    return out;
  }

  let due = performance.now() + BEAT_MS;
  let usage = performance.eventLoopUtilization();
  const beat = setInterval(() => {
    const now = performance.now();
    const start = due - BEAT_MS;
    const busy = performance.eventLoopUtilization(usage).active;
    const ms = Math.min(now - due, busy);
    usage = performance.eventLoopUtilization();
    due = now + BEAT_MS;
    if (ms < LATE_MS) return;
    late.count++;
    late.total += ms;
    late.max = Math.max(late.max, ms);
    const by = heldSince(start);
    const asked = [...waiting.values()].map((c) => c.channel);
    worst.push({ ms: Math.round(ms), at: new Date().toISOString(), by: by.slice(0, NAMED), waiting: asked });
    worst.sort((a, b) => b.ms - a.ms);
    worst.length = Math.min(worst.length, WORST);
    say('late', `nothing was answered for ${Math.round(ms)} ms; ${by.length ? `held by: ${list(by)}` : 'held by work that is not timed'}${asked.length ? `; waiting: ${[...new Set(asked)].join(', ')}` : ''}`);
  }, BEAT_MS);
  beat.unref?.();

  return {
    /** The report of the channel engine:load. */
    engineLoad: () => ({
      since,
      channels: [...channels].filter(([, c]) => c.count).map(([channel, c]) => ({
        channel, count: c.count, p50: Math.round(percentile(c.times, 0.5)), p95: Math.round(percentile(c.times, 0.95)), max: Math.round(c.max), syncMax: Math.round(c.syncMax),
      })).sort((a, b) => b.p95 - a.p95 || b.max - a.max),
      late: { count: late.count, total: Math.round(late.total), max: Math.round(late.max), worst: worst.map((w) => ({ ...w })) },
      sync: heldTotals(),
    }),
    stopEngineLoad: () => { clearInterval(beat); stopTrace(); },
    timeCall,
  };
};
