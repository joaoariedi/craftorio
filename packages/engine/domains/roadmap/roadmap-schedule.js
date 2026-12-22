// @ts-check
// #381 A deterministic schedule from the issues' dependency links (packages/shared/issue-links.js: the `links` the
// backlog sync reads, else the body's `## Depends on` / `## Blocks`) and their predicted files (`## Expected files`,
// packages/engine/engine/expected-files.js), with no model call:
// - scheduleOrder(issues): topological waves (ties in input order); two issues of one wave that share an expected
//   file are never side by side (the later one moves to a next wave, the pair is a `conflict`); a cycle is reported
//   (`cycles`) and neither it nor what depends on it is scheduled; a dependency outside the input is `missing`;
// - filesWait(issue, running): the running issue it shares an expected file with, and the reason the item shows;
// - dependencyMap(issues): the short text agents get instead of re-deducing the order (the Product Owner's report,
//   a group run's task): '#362 after #328; #363, #364 independent; cycle #1, #2'; dependencyNote: the same, '' without links;
// - startable(roadmap, stage, { canStart, closed }): roadmap.js stageStep's items to start: a planned item waits for its
//   parent (#738 parentWaits), never starts in a cycle ('cycle #1, #2'), waits for an unfinished item (planned, running,
//   waiting for its merge, any stage) holding an issue it depends on ('waits for #413'), for an open issue it depends
//   on outside the roadmap ('depends on #99, not in the roadmap'), for a running item it shares a file with
//   ('waits for #413: same file settings.js') unless the owner allowed it (`allowSharedFiles`, the card's "Run
//   anyway"); the reason goes to the item's `waitReason` (the screen's, never stored: roadmap.js persisted);
// - markWaits(roadmap, { closed, open }): the same reasons on the screen's copy (service roadmapView); `open(key)`
//   (the backlog knows the issue open) makes an outside issue the backlog never read hold nothing;
// - stuckWaits(roadmap, at): when a stage's waits never end by itself (every planned item waits, nothing of the roadmap
//   at work), the text naming them ('#415 waits for #413, planned in a later stage'); stageStart(roadmap, at, ...):
//   roadmap.js stageStep's items to start, or the roadmap paused with that text.
// #640 Files as they are now: an item's checked `fileMap` (roadmap-files.js) replaces its issues' lists, a running
// item's `changedFiles` (what its run really changed) count too, a folder meets a file under it (#647: and a pattern the
// files it matches; every path an Expected files line lists counts, not only the first; #967: one its description
// names does not, expected-files.js listedEntries); an item with files to review never starts beside another ('files to review: lost.js'); rebuildOrder(roadmap, previous): who waits for whom
// and why, what changed since `previous`, the clashes with the order set by hand (sameOrder: nothing new);
// freeLane(roadmap, { issues }): small or technical-debt issues that meet nothing at work, offered while an item waits.
// #618 #1035 Two items share a file without waiting (sharedEntries, the one rule every caller above goes through) only
// when every pair of their paths that meet is proven independent (packages/engine/engine/edit-scopes.js compareEdits: the
// edits both issues' texts declare, a running item's against what its run really changed, `changedKeys`): today a
// translation catalog with disjoint keys. Anything else shared holds. An item that waits for a file also gets `waitFiles`
// ({ waitsFor, files: [{ path, why? }] }, `why`: keys_missing | keys_overlap | keys_undeclared), what the card translates;
// a file wait of rebuildOrder keeps the verdict of each shared file (`overlaps`), never the keys of a run's diff.
// #1036 An item whose refinement waits for the owner (roadmap-issues.js refinementStops) holds no file: startable still
// returns it (the dispatch reads its issues again) and compares nobody with it; rebuildOrder lists no file wait for it.
// One in refinement (inRefinement) keeps its files: markWaits names it to the later items, freeLane counts it.

'use strict';

const path = require('path');
const { parseIssueLinks } = require('@craftorio/shared/issue-links');
const {
  isFinished,
  isLocalRef,
  issueKey,
  issueLabel,
} = require('@craftorio/shared/roadmap-model');
const { complexityOf } = require('@craftorio/shared/issue-complexity');
const { issueTypeOf } = require('@craftorio/shared/issue-types');
const {
  compareEdits,
  diffEdits,
  editOf,
  firstReason,
} = require('../../engine/edit-scopes');
const {
  declaredEdits,
  listedEntries,
  touches,
} = require('../../engine/expected-files');
const { itemIssues } = require('../backlog/issues');
const { parentWaits } = require('./roadmap-dependency');
const { inRefinement, refinementStops } = require('./roadmap-issues');
const {
  pickable,
  plannedKeys,
} = require('./roadmap-pickable');

/** @typedef {import('@craftorio/shared/types').EditVerdict} EditVerdict */
/** @typedef {{ number: number, body?: string, links?: { dependsOn?: number[], blocks?: number[] } }} LinkedIssue */

const linksOf = (/** @type {LinkedIssue} */ i) => i.links || parseIssueLinks(i.body);

/**
 * Each issue's dependencies (its `dependsOn`, and the issues whose `blocks` name it), in order, each once.
 * @param {LinkedIssue[]} issues
 * @returns {Map<number, number[]>}
 */
function dependencies(issues) {
  const deps = new Map(issues.map((i) => [i.number, [...(linksOf(i).dependsOn || [])]]));
  for (const i of issues) {
    for (const b of linksOf(i).blocks || []) {
      const list = deps.get(b);
      if (list && !list.includes(i.number)) list.push(i.number);
    }
  }
  for (const [n, list] of deps) deps.set(n, [...new Set(list)].filter((d) => d !== n));
  return deps;
}

// the cycles among the known issues (Tarjan's strongly connected components of more than one issue), each sorted
function findCycles(numbers, deps) {
  let index = 0;
  const idx = new Map();
  const low = new Map();
  const stack = [];
  const on = new Set();
  const out = [];
  const visit = (n) => {
    idx.set(n, index); low.set(n, index); index += 1;
    stack.push(n); on.add(n);
    for (const d of deps.get(n) || []) {
      if (!deps.has(d)) continue;
      if (!idx.has(d)) { visit(d); low.set(n, Math.min(low.get(n), low.get(d))); } else if (on.has(d)) low.set(n, Math.min(low.get(n), idx.get(d)));
    }
    if (low.get(n) !== idx.get(n)) return;
    const comp = [];
    let m;
    do { m = stack.pop(); on.delete(m); comp.push(m); } while (m !== n);
    if (comp.length > 1) out.push(comp.sort((a, b) => a - b));
  };
  for (const n of numbers) if (!idx.has(n)) visit(n);
  return out.sort((a, b) => a[0] - b[0]);
}

/** @param {Map<number, number[]>} deps @param {number} n @returns {number[]} */
const depsOf = (deps, n) => deps.get(n) || [];

// #967: the files an issue's body lists, without the ones a description only names
const listedFiles = (body) => listedEntries(body).map((e) => e.path);
// #640: an issue's files: the checked map's (`files`, asIssue) else its body's list
const filesOf = (i) => i.files || listedFiles(i.body);
// #640: two entries meet: the same path, or a file under a folder entry (either side; `src/home/` never meets `src/home-page/x.js`);
// #647: or a file a pattern entry matches (`src/*.js` meets `src/a.js`)
const meet = (a, b) => a === b || touches(a, b) || touches(b, a);
// the names a wait shows: each path's last part
const baseNames = (files) => files.map((f) => path.posix.basename(f.replace(/\/$/, ''))).join(', ');

// #1035: the edit an issue's text declares for each path it lists, read once per issue (a pass compares every pair)
const declared = new WeakMap();
function declaredOf(i) {
  if (!declared.has(i)) declared.set(i, new Map(declaredEdits(i.body).map((e) => [e.path, e])));
  return declared.get(i);
}

// #1035: an issue's edits on one path: what it declares (a path only its checked map names has no scope) and what its run
// really changed there. `changedKeys` null: the run could not be read, so it may have changed any listed file too
function editsOn(i, file) {
  const own = filesOf(i).includes(file) ? [declaredOf(i).get(file) || editOf(file, null, 'declared')] : [];
  const touched = i.changedKeys === null || (i.changed || []).includes(file);
  return [...own, ...(touched ? diffEdits({ changedFiles: [file], changedKeys: i.changedKeys }) : [])];
}

/**
 * The expected files of the first issue that meet the second one's, in order, each with its verdict (edit-scopes.js
 * compareEdits, for every pair of paths that meet; several pairs: the first reason of its table); #640: against the second
 * one's files and what its run really changed (`changed`, a running item's).
 * @returns {Array<{ path: string, verdict: EditVerdict['verdict'], reason: EditVerdict['reason'] }>}
 */
function overlapsOf(a, b) {
  const theirs = [...new Set([...filesOf(b), ...(b.changed || [])])];
  return filesOf(a).flatMap((file) => {
    const met = theirs.filter((t) => meet(file, t));
    return met.length ? [{ path: file, ...firstReason(met.map((t) => compareEdits(editsOn(a, file), editsOn(b, t)).reason)) }] : [];
  });
}

/**
 * The expected files that keep two issues apart: every one that meets and is not proven independent. #618: a catalog
 * says `why`; the card has no text for a file no format reads.
 * @returns {Array<{ path: string, why?: string }>}
 */
const sharedEntries = (a, b) => overlapsOf(a, b).filter((o) => o.verdict !== 'independent')
  .map(({ path: file, reason }) => ({ path: file, ...(reason === 'unsupported_format' ? {} : { why: reason }) }));
const sharedFiles = (a, b) => sharedEntries(a, b).map((e) => e.path);

/**
 * The issues in waves: each after everything it depends on, never beside an issue that shares an expected file.
 * @param {LinkedIssue[]} issues
 * @returns {{ waves: number[][], order: number[], cycles: number[][], missing: Array<{ number: number, dependsOn: number }>,
 *   conflicts: Array<{ issues: [number, number], files: string[] }> }}
 */
function scheduleOrder(issues) {
  const list = (Array.isArray(issues) ? issues : []).filter((i) => i && Number.isInteger(i.number));
  const deps = dependencies(list);
  const missing = list.flatMap((i) => depsOf(deps, i.number).filter((d) => !deps.has(d)).map((d) => ({ number: i.number, dependsOn: d })));
  const cycles = findCycles(list.map((i) => i.number), deps);
  const placed = new Set();
  const blocked = new Set(cycles.flat());
  const waves = [];
  /** @type {Array<{ issues: [number, number], files: string[] }>} */
  const conflicts = [];
  const seen = new Set();
  let left = list.filter((i) => !blocked.has(i.number));
  for (;;) {
    const ready = left.filter((i) => depsOf(deps, i.number).every((d) => placed.has(d) || !deps.has(d)));
    if (!ready.length) break;
    const wave = [];
    for (const i of ready) {
      const other = wave.find((w) => sharedFiles(w, i).length);
      if (!other) { wave.push(i); continue; }
      const key = `${other.number}-${i.number}`;
      if (!seen.has(key)) { seen.add(key); conflicts.push({ issues: [other.number, i.number], files: sharedFiles(other, i) }); }
    }
    for (const i of wave) placed.add(i.number);
    waves.push(wave.map((i) => i.number));
    left = left.filter((i) => !placed.has(i.number));
  }
  // what is left depends (directly or not) on a cycle: reported through the cycle, never scheduled
  return { waves, order: waves.flat(), cycles, missing, conflicts };
}

/**
 * The running issue that shares an expected file with `issue`, or null.
 * @param {LinkedIssue} issue
 * @param {LinkedIssue[]} running
 * @returns {{ waitsFor: number, files: string[], reason: string } | null}
 */
function filesWait(issue, running) {
  const wait = firstShared(issue, running);
  if (!wait) return null;
  const files = wait.files.map((e) => e.path);
  return { waitsFor: wait.waitsFor, files, reason: `waits for #${wait.waitsFor}: same file${files.length > 1 ? 's' : ''} ${baseNames(files)}` };
}

// #618: filesWait's data, each file with why its catalog holds (an item's `waitFiles`)
function firstShared(issue, running) {
  for (const r of Array.isArray(running) ? running : []) {
    const files = sharedEntries(issue, r);
    if (files.length) return { waitsFor: r.number, files };
  }
  return null;
}

/**
 * The order in one line: who comes after whom, the independent issues, the cycles.
 * @param {LinkedIssue[]} issues
 * @returns {string}
 */
function dependencyMap(issues) {
  const list = (Array.isArray(issues) ? issues : []).filter((i) => i && Number.isInteger(i.number));
  const deps = dependencies(list);
  const needed = new Set([...deps.values()].flat());
  const after = list.filter((i) => depsOf(deps, i.number).length).map((i) => `#${i.number} after ${depsOf(deps, i.number).map((d) => `#${d}`).join(', ')}`);
  const alone = list.filter((i) => !depsOf(deps, i.number).length && !needed.has(i.number)).map((i) => `#${i.number}`);
  const cycles = findCycles(list.map((i) => i.number), deps).map((c) => `cycle ${c.map((n) => `#${n}`).join(', ')}`);
  return [...after, ...(alone.length ? [`${alone.join(', ')} independent`] : []), ...cycles].join('; ');
}

/**
 * The dependency map when the issues carry at least one link (an order or a cycle), else '': a list of independent
 * issues alone says nothing an agent needs (backlog.js groupTask, the Product Owner's report).
 * @param {LinkedIssue[]} issues
 * @returns {string}
 */
function dependencyNote(issues) {
  const text = dependencyMap(issues);
  return / after #|(^|; )cycle /.test(text) ? text : '';
}

// an item's platform issues: a link "#n" names one of them, never a local L-n (#207)
const linked = (item) => itemIssues(item).filter((i) => !isLocalRef(i));

// an item as one issue for the checks: its first issue's number, the text of all its issues, their links; #640: its
// checked file map's files (roadmap-files.js), the paths to review, what its run really changed (roadmap-status.js; #618:
// with the catalogs' keys)
const asIssue = (item) => {
  const issues = itemIssues(item);
  const map = item.fileMap;
  return {
    number: issues[0]?.number, body: issues.map((i) => i.body || '').join('\n'), numbers: linked(item).map((i) => i.number), deps: issues.flatMap((i) => linksOf(i).dependsOn || []),
    ...(Array.isArray(map?.files) ? { files: map.files } : {}), review: Array.isArray(map?.review) ? map.review : [], changed: item.changedFiles || [], changedKeys: item.changedKeys,
  };
};

// #640: an item with files to review never starts beside another (running, or chosen in the same step): its own
// paths, else the first other's, name why
function reviewWait(own, others) {
  if (!others.length) return '';
  if (own.review.length) return `files to review: ${baseNames(own.review)}`;
  const other = others.find((o) => o.review.length);
  return other ? `waits for #${other.number}: its files to review ${baseNames(other.review)}` : '';
}

/**
 * What the roadmap's links say about its items: the issues of its unfinished items (each with its item), the issues on
 * the roadmap at all, the cycles among the unfinished ones (scheduleOrder).
 * @param {any} roadmap
 */
function linkState(roadmap) {
  const items = roadmap.stages.flatMap((s) => s.items || []);
  const open = items.filter((x) => !isFinished(x));
  const holder = new Map(open.flatMap((x) => linked(x).map((i) => [i.number, x])));
  const onRoadmap = new Set(items.flatMap((x) => linked(x).map((i) => i.number)));
  const { cycles } = scheduleOrder(open.flatMap(linked));
  return { holder, onRoadmap, cycles };
}

// why an item waits, '' when nothing holds it: a cycle its issues are in, an unfinished item holding an issue it depends
// on, an open issue it depends on outside the roadmap (`holds(key)`, outsideHolds), a running (or just chosen) item
// changing the same expected file (unless the owner allowed it; #618: with the files, `waitFiles`)
function waitOf(item, state, others, holds) {
  const own = asIssue(item);
  const cycle = state.cycles.find((c) => c.some((n) => own.numbers.includes(n)));
  if (cycle) return { waitReason: `cycle ${cycle.map((n) => `#${n}`).join(', ')}` };
  const deps = own.deps.filter((d) => !own.numbers.includes(d));
  const held = deps.find((d) => state.holder.has(d) && state.holder.get(d) !== item);
  if (held) return { waitReason: `waits for #${held}` };
  const outside = deps.find((d) => !state.onRoadmap.has(d) && holds(issueKey({ number: d })));
  if (outside) return { waitReason: `depends on #${outside}, not in the roadmap` };
  return filesWaitOf(item, others);
}

// the part of waitOf an item's files decide
function filesWaitOf(item, others) {
  const own = asIssue(item);
  const near = others.map(asIssue);
  const review = reviewWait(own, near);
  if (review || item.allowSharedFiles) return { waitReason: review };
  const waitFiles = firstShared(own, near);
  return waitFiles ? { waitReason: filesWait(own, near)?.reason || '', waitFiles } : { waitReason: '' };
}

/**
 * #640 Why an item's files keep it from starting beside `others` (running, or started in the same step), or '': its
 * files (or theirs) to review, a file it shares with one of them (unless the owner allowed it). The service's last
 * look right before a start (packages/engine/service/roadmap-files.js) uses it with the item's fresh file map.
 * @param {any} item @param {any[]} others
 * @returns {string}
 */
const filesHold = (item, others) => filesWaitOf(item, others).waitReason;

// whether a dependency outside the roadmap holds: with `open(key)` (the backlog knows the issue open) only an issue known
// open does, an issue the backlog never read does not; without it, any issue not `closed(key)` does
/** @param {{ open?: (key: any) => boolean, closed: (key: any, item: any) => boolean }} options @returns {(key: any) => boolean} */
const outsideHolds = ({ open, closed }) => (open ? (key) => open(key) : (key) => !closed(key, null));

// #1036: whether an item runs simulated (the service's mockOf): the refinement never applies to it
const simulated = (roadmap, item) => !!(item.mock || roadmap.simulated);

/**
 * The planned items of `stage` that start now (roadmap.js stageStep); the others get a `waitReason`.
 * The items are the roadmap's copies (roadmap-status.js withStatus): the reason is the screen's.
 * #1036: an item its refinement stops is returned too (the dispatch skips it once its issues are closed) but holds nobody.
 * @param {any} roadmap
 * @param {any} stage
 * @param {{ canStart?: (item: any) => boolean, closed?: (key: any, item: any) => boolean, open?: (key: any) => boolean }} [options]
 * @returns {any[]}
 */
function startable(roadmap, stage, { canStart = () => true, closed = () => false, open } = {}) {
  const state = linkState(roadmap);
  const holds = outsideHolds({ open, closed });
  const running = roadmap.stages.flatMap((s) => s.items || []).filter((x) => x.status === 'running');
  const chosen = [];
  return stage.items.filter((x) => {
    if (x.status !== 'planned') return false;
    delete x.waitReason;
    delete x.waitFiles;
    if (parentWaits(roadmap, x)) return false;
    const wait = waitOf(x, state, [...running, ...chosen], holds);
    if (wait.waitReason) Object.assign(x, wait);
    if (wait.waitReason || !canStart(x)) return false;
    // the backlog's own answer: `closed(key, item)` never tells one of an item read from the platform
    if (!refinementStops(x, { mock: simulated(roadmap, x), closed: (key) => closed(key, null) })) chosen.push(x);
    return true;
  });
}

/**
 * The screen's copy of a roadmap (service roadmapView): each planned item that waits gets its `waitReason`, as startable
 * would give it against the running items and (#1036) the earlier ones in refinement. Returns the same roadmap.
 * @param {any} roadmap
 * @param {{ closed?: (key: any, item: any) => boolean, open?: (key: any) => boolean }} [options]
 */
function markWaits(roadmap, { closed = () => false, open } = {}) {
  const state = linkState(roadmap);
  const holds = outsideHolds({ open, closed });
  const items = roadmap.stages.flatMap((s) => s.items || []);
  const running = items.filter((x) => x.status === 'running');
  // only the stage at work (the first enabled one with an unfinished item): a later stage's items wait for their stage
  const current = roadmap.stages.find((s) => !s.disabled && (s.items || []).some((x) => !isFinished(x)));
  const refining = [];
  for (const x of (current?.items || []).filter((i) => i.status === 'planned' && !i.waitReason)) {
    const wait = waitOf(x, state, [...running, ...refining], holds);
    if (wait.waitReason) Object.assign(x, wait);
    else if (inRefinement(x, { mock: simulated(roadmap, x) }) && !parentWaits(roadmap, x)) refining.push(x);
  }
  return roadmap;
}

/**
 * A wait that never ends by itself (a cycle, an item of a later stage, an open issue outside the roadmap), after
 * startable gave stage `at` nothing to start: every planned item of it has a `waitReason` and no item of the roadmap
 * is at work (running, waiting for its merge, paused). The text naming each wait, else ''.
 * @param {any} roadmap
 * @param {number} at
 * @returns {string}
 */
function stuckWaits(roadmap, at) {
  const planned = roadmap.stages[at].items.filter((x) => x.status === 'planned');
  const busy = roadmap.stages.some((s) => (s.items || []).some((x) => !isFinished(x) && !['planned', 'failed', 'partial'].includes(x.status)));
  if (!planned.length || busy || !planned.every((x) => x.waitReason)) return '';
  const later = new Set(roadmap.stages.slice(at + 1).flatMap((s) => (s.items || []).flatMap((x) => linked(x).map((i) => `waits for #${i.number}`))));
  const label = (x) => itemIssues(x).map(issueLabel).join(', ');
  return planned.map((x) => `${label(x)} ${x.waitReason}${later.has(x.waitReason) ? ', planned in a later stage' : ''}`).join('; ');
}

/**
 * roadmap.js stageStep's last part: the items of stage `at` to start (startable) and, when none starts and the waits
 * never end by themselves (stuckWaits), the roadmap paused naming them (`pause`: roadmap.js pauseRoadmap).
 * @param {any} roadmap
 * @param {number} at
 * @param {{ canStart?: (item: any) => boolean, closed?: (key: any, item: any) => boolean, open?: (key: any) => boolean,
 *   name: string, pause: (roadmap: any, message: string) => any }} options
 * @returns {{ roadmap: any, start: any[] }}
 */
function stageStart(roadmap, at, { name, pause, ...options }) {
  const start = startable(roadmap, roadmap.stages[at], options);
  const stuck = start.length ? '' : stuckWaits(roadmap, at);
  return { roadmap: stuck ? pause(roadmap, `${name}: ${stuck}. Fix the links or move the items, then Resume.`) : roadmap, start };
}

// a wait's identity: who waits for whom
const pairKey = (w) => `${w.number}>${w.waitsFor}`;

/**
 * #640 The roadmap's order built again from its items' file maps (pure; the stages are not changed): each pair that
 * waits, with its reason (a dependency: 'waits for #413'; a file two unfinished items share: the later one listed waits
 * for the earlier one, never a running one for a planned one, nor (#1036) anyone for one its refinement stops), what
 * changed against `previous` (a wait `added` or `removed`), and where the order set by hand clashes with a dependency
 * (an item listed before the one it depends on).
 * A finished item holds nobody.
 * @param {any} roadmap
 * @param {{ waits?: any[] } | null} [previous] the order built last time (none: no change to tell)
 * @returns {{ waits: import('@craftorio/shared/types').RoadmapWait[],
 *   changes: Array<{ number: number, waitsFor: number, change: 'added' | 'removed', reason: string }>,
 *   clashes: Array<{ number: number, waitsFor: number, reason: string }> }}
 */
function rebuildOrder(roadmap, previous = null) {
  const open = roadmap.stages.flatMap((s) => s.items || []).filter((x) => !isFinished(x)).map((x) => ({ x, i: asIssue(x) })).filter(({ i }) => Number.isInteger(i.number));
  const { holder } = linkState(roadmap);
  const at = new Map(open.map(({ x }, n) => [x, n]));
  /** @type {Map<string, import('@craftorio/shared/types').RoadmapWait>} */
  const waits = new Map();
  const clashes = [];
  for (const { x, i } of open) {
    for (const d of i.deps.filter((n) => !i.numbers.includes(n) && holder.has(n) && holder.get(n) !== x)) {
      const w = { number: i.number, waitsFor: d, files: [], reason: `waits for #${d}` };
      if (!waits.has(pairKey(w))) waits.set(pairKey(w), w);
      if (at.get(x) < at.get(holder.get(d))) clashes.push({ number: i.number, waitsFor: d, reason: `#${i.number} depends on #${d}, listed after it` });
    }
  }
  open.forEach((a, n) => {
    for (const b of open.slice(n + 1)) {
      if (a.x.status === 'running' && b.x.status === 'running') continue;
      const [waiter, held] = b.x.status === 'running' ? [a, b] : [b, a];
      // the owner let the waiting one run beside items that share its files (the card's "Run anyway"): no wait
      if (waiter.x.allowSharedFiles || refinementStops(held.x, { mock: simulated(roadmap, held.x) })) continue;
      const shared = filesWait(waiter.i, [held.i]);
      const w = shared && { number: waiter.i.number, waitsFor: held.i.number, files: shared.files, reason: shared.reason, overlaps: overlapsOf(waiter.i, held.i) };
      if (w && !waits.has(pairKey(w))) waits.set(pairKey(w), w);
    }
  });
  const before = new Map((previous?.waits || []).map((w) => [pairKey(w), w]));
  const changes = previous ? [
    ...[...waits.values()].filter((w) => !before.has(pairKey(w))).map((w) => ({ number: w.number, waitsFor: w.waitsFor, change: /** @type {const} */ ('added'), reason: w.reason })),
    ...[...before.values()].filter((w) => !waits.has(pairKey(w))).map((w) => ({ number: w.number, waitsFor: w.waitsFor, change: /** @type {const} */ ('removed'), reason: String(w.reason || '') })),
  ] : [];
  return { waits: [...waits.values()], changes, clashes };
}

/**
 * #640 Whether two orders say the same (the same pairs that wait and clash): the stored order's `changes` (what changed
 * last time) are kept when a dispatch finds nothing new; its waits and clashes are the new ones (their reasons and files).
 * @param {any} a @param {any} b
 */
const sameOrder = (a, b) => ['waits', 'clashes'].every((k) => JSON.stringify((a?.[k] || []).map(pairKey).sort()) === JSON.stringify((b?.[k] || []).map(pairKey).sort()));

// #640: work a free lane may take: complexity 2 or less, or technical debt (type:refactor)
const SMALL_COMPLEXITY = 2;
const FREE_LANE_OFFERS = 5;
const isSmall = (i) => (complexityOf(i) ?? Infinity) <= SMALL_COMPLEXITY || issueTypeOf(i) === 'refactor';

/**
 * #640 A free lane while the feature's next item waits (a planned item with a `waitReason`; none: null): the backlog's
 * issues new work may pick up (roadmap-pickable.js, the live roadmap's rule), small or technical debt, with a list of
 * expected files that meets nothing of the feature (the running items' files and what their runs really changed, the
 * files of the planned items that wait and, #1036, of the ones in refinement). Offered, never started. `why` says why
 * there is no offer.
 * @param {any} roadmap the roadmap with its items' statuses and wait reasons (advance's, or the view's markWaits)
 * @param {{ issues?: any[] }} [options] the backlog's issues with their runs (backlog.js linkRuns)
 * @returns {{ offers: Array<{ number: number, title: string, files: string[] }>, why: string } | null}
 */
function freeLane(roadmap, { issues = [] } = {}) {
  const items = roadmap.stages.flatMap((s) => s.items || []);
  const waiting = items.filter((x) => x.status === 'planned' && x.waitReason);
  if (!waiting.length) return null;
  const refining = items.filter((x) => x.status === 'planned' && !x.waitReason && inRefinement(x, { mock: simulated(roadmap, x) }));
  const near = [...items.filter((x) => x.status === 'running'), ...refining, ...waiting].map(asIssue);
  const taken = { planned: plannedKeys(roadmap) };
  const small = (Array.isArray(issues) ? issues : [])
    .filter((i) => pickable(i, taken) && isSmall(i))
    .map((i) => ({ i, files: listedFiles(i.body) }))
    .filter(({ files }) => files.length);
  const offers = small.filter(({ i, files }) => !near.some((r) => sharedFiles({ files, body: i.body }, r).length))
    .slice(0, FREE_LANE_OFFERS).map(({ i, files }) => ({ number: i.number, title: String(i.title || ''), files }));
  const names = near.map((r) => `#${r.number}`).join(', ');
  const why = offers.length ? '' : small.length ? `Every small or technical-debt issue meets a file of ${names}.` : 'No open small or technical-debt issue off the roadmap lists its expected files.';
  return { offers, why };
}

/**
 * The owner's override kept on a cleaned item (roadmap.js cleanItem): run beside items that share its files.
 * @param {any} raw the item as saved
 * @param {any} old the item before the save
 * @returns {{ allowSharedFiles?: true }}
 */
const sharedFilesField = (raw, old) => ((raw?.allowSharedFiles ?? old?.allowSharedFiles) ? { allowSharedFiles: true } : {});

module.exports = {
  dependencyMap,
  dependencyNote,
  filesHold,
  filesWait,
  freeLane,
  markWaits,
  rebuildOrder,
  sameOrder,
  scheduleOrder,
  sharedFilesField,
  stageStart,
  startable,
  stuckWaits,
};
