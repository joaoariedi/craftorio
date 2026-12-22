// @ts-check
// What held the engine's thread (#657): while a synchronous call runs, no channel answers. `timed(what, fn)` runs a
// synchronous piece of work and records how long it took; the engine's synchronous git (engine-git.js) and the
// synchronous part of every channel (service/areas/engine-load.js) go through it. `heldSince(at)` gives the ones that ended
// since a moment, summed by name, the longest first: what the engine's load log names when its event loop ran late.
// `heldTotals()` gives each one's calls, total and longest since the process started: which synchronous calls are short,
// and which are not. In memory only; each thread has its own (a worker's work never holds the engine).
// #975, so that every hold has a name:
// - many short calls add up: the ones of a name within BUCKET_MS are kept as one.
// - `named(what, fn)` is `timed` whose name also follows what `fn` starts: while `traceWork()` is on, the code after an
//   `await`, a timer or a callback of it is recorded as "<what> (later)". `timedAs(what, fn)`: fn, always run that way
//   (a periodic check, a listener). Work nobody named is recorded by the kind of callback that ran it.
// - `followWork({ work, waiting })` is told the work in progress (the names, outermost first) and the channels not
//   answered yet (`shareWaiting`): what the watchdog of a served engine reads while this thread is held
//   (domains/machine/engine-watchdog.js).
// #1013: a synchronous throw inside `named` / `timedAs` (the periodic checks) is recorded once, by the outermost one,
// as shared.unclassified.failed (@craftorio/shared/event-record recordAtBoundary), and rethrown unchanged. `namedOnly`
// names without recording, for a caller whose door records the failure itself (a channel). `timed` records nothing.

'use strict';

const { createHook, executionAsyncResource } = require('async_hooks');
const { performance } = require('perf_hooks');
const { recordAtBoundary } = require('@craftorio/shared/event-record');

// the last pieces of work kept for heldSince; those shorter than SHORT_MS join the others of their name
const KEPT = 2000;
const SHORT_MS = 5;
const BUCKET_MS = 50;

/** @typedef {{ what: string, ms: number, from: number, at: number }} Held */
/** @type {Held[]} */
const held = [];
/** @type {Map<string, Held>} the bucket of each name's short calls */
const short = new Map();
/** @type {Map<string, { count: number, total: number, max: number }>} */
const totals = new Map();

/** Records `ms` of synchronous work that ends now. @param {string} what @param {number} ms */
function noteHeld(what, ms) {
  const t = totals.get(what);
  if (t) { t.count++; t.total += ms; t.max = Math.max(t.max, ms); } else totals.set(what, { count: 1, total: ms, max: ms });
  const at = performance.now();
  const bucket = ms < SHORT_MS ? short.get(what) : undefined;
  if (bucket && at - bucket.from < BUCKET_MS) { bucket.ms += ms; bucket.at = at; return; }
  const entry = { what, ms, from: at - ms, at };
  if (ms < SHORT_MS) short.set(what, entry);
  held.push(entry);
  if (held.length > KEPT) held.shift();
}

/** @type {string[]} the work in progress, outermost first */
const stack = [];
/** @type {string | null} the name what is started now will run under */
let context = null;
// the named work inside the callback that runs now (ms): the rest of it has no name
let inside = 0;
/** @typedef {{ work: (names: string[]) => void, waiting: (channels: string[]) => void } | null} Follower */
/** @type {Follower} */
let follower = null;

function timed(/** @type {string} */ what, /** @type {() => any} */ fn) {
  const before = inside;
  const start = performance.now();
  stack.push(what);
  follower?.work(stack);
  try { return fn(); } finally {
    stack.pop();
    follower?.work(stack);
    const ms = performance.now() - start;
    noteHeld(what, ms);
    inside = before + ms;
  }
}

// the named work running now (synchronous): only the outermost one records a throw (#1013)
let depth = 0;

function nameWork(/** @type {string} */ what, /** @type {() => any} */ fn, /** @type {boolean} */ records) {
  const outer = context;
  context = what;
  depth++;
  try { return timed(what, fn); } catch (e) {
    if (records && depth === 1) recordAtBoundary(e, { name: 'shared.unclassified.failed', module: 'shared', evidence: { facts: { work: what } } });
    throw e;
  } finally { depth--; context = outer; }
}

function named(/** @type {string} */ what, /** @type {() => any} */ fn) {
  return nameWork(what, fn, true);
}

// named, but a throw is left to the caller to record: a channel's door records its own failure (#1010)
function namedOnly(/** @type {string} */ what, /** @type {() => any} */ fn) {
  return nameWork(what, fn, false);
}

// ---- the work that runs later (traceWork) ---------------------------------------------------------
const NAME = Symbol('work');
/** @type {{ id: number, name: string | null, kind: string, start: number, outer: string | null, inside: number }[]} */
const callbacks = [];
const laterName = new Map(); // name → "<name> (later)", made once
const later = (/** @type {string} */ name) => laterName.get(name) || laterName.set(name, `${name} (later)`).get(name);
const kindName = new Map(); // kind of callback → "callback <kind>", made once: this runs for every callback
const unnamed = (/** @type {string} */ kind) => kindName.get(kind) || kindName.set(kind, `callback ${kind}`).get(kind);

function ended(/** @type {typeof callbacks[number]} */ c) {
  const ms = performance.now() - c.start;
  stack.pop();
  follower?.work(stack);
  if (c.name) noteHeld(later(c.name), ms);
  else if (ms > inside) noteHeld(unnamed(c.kind), ms - inside);
  context = c.outer;
  inside = c.inside + ms;
}

const hook = createHook({
  init(_id, _type, _trigger, /** @type {any} */ resource) { if (context) resource[NAME] = context; },
  before(id) {
    /** @type {{ [NAME]?: string }} */
    const resource = executionAsyncResource() || {};
    const name = resource[NAME] || null;
    const kind = name ? '' : resource.constructor?.name || 'unknown';
    callbacks.push({ id, name, kind, start: performance.now(), outer: context, inside });
    context = name;
    inside = 0;
    stack.push(name ? later(name) : unnamed(kind));
    follower?.work(stack);
  },
  after(id) {
    // a callback that threw has no `after`: it ends with the one around it
    if (callbacks.at(-1)?.id === id || callbacks.some((c) => c.id === id)) while (callbacks.length) { const c = /** @type {typeof callbacks[number]} */ (callbacks.pop()); ended(c); if (c.id === id) break; }
  },
});
let tracing = 0;

/** Records the work that runs later too, until the function it returns is called (counted: the last one stops it). */
function traceWork() {
  if (!tracing++) hook.enable();
  let on = true;
  return () => {
    if (!on) return;
    on = false;
    if (--tracing) return;
    hook.disable();
    stack.length = Math.max(0, stack.length - callbacks.length);
    callbacks.length = 0;
  };
}

/**
 * `follow` is told the work in progress and the channels waiting as they change; null: nobody is.
 * @param {Follower} follow
 */
function followWork(follow) { follower = follow; }
/** The channels not answered yet, for the follower. @param {() => string[]} channels */
const shareWaiting = (channels) => follower?.waiting(channels());

/** The work that ended since `at` (performance.now()), summed by name, the longest first. @param {number} at */
function heldSince(at) {
  /** @type {Map<string, number>} */
  const sums = new Map();
  for (const h of held) if (h.at >= at) sums.set(h.what, (sums.get(h.what) || 0) + h.ms);
  return [...sums].map(([what, ms]) => ({ what, ms: Math.round(ms) })).filter((h) => h.ms > 0).sort((a, b) => b.ms - a.ms);
}

/** Every piece of work since the process started: { what, count, total, max } in ms, the longest call first. */
const heldTotals = () => [...totals].map(([what, t]) => ({ what, count: t.count, total: Math.round(t.total), max: Math.round(t.max) })).sort((a, b) => b.max - a.max || b.total - a.total);

module.exports = {
  followWork,
  heldSince,
  heldTotals,
  /**
   * timed, its name kept by what `fn` starts; its result or error is unchanged.
   * @type {<T>(what: string, fn: () => T) => T}
   */
  named,
  /**
   * named, a throw not recorded (the caller's door records it: the channels, service/areas/engine-load.js).
   * @type {<T>(what: string, fn: () => T) => T}
   */
  namedOnly,
  noteHeld,
  shareWaiting,
  /**
   * Runs `fn` (synchronous) and records its time under `what`; its result or error is unchanged.
   * @type {<T>(what: string, fn: () => T) => T}
   */
  timed,
  /**
   * `fn`, each call of it named `what`.
   * @type {<A extends any[], T>(what: string, fn: (...args: A) => T) => (...args: A) => T}
   */
  timedAs: (what, fn) => (...args) => named(what, () => fn(...args)),
  traceWork,
};
