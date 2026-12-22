// The Refactor tab's cadence (#357): "Add a refactor to the roadmap every X runs", off by default,
// X from 3 to 50. Pure: which runs count (the project's real finished runs, never a simulated or
// unfinished one), how many runs until the next refactor, which proposal is picked (the top ranked
// one with an issue and no unfinished roadmap item) and the roadmap stage it goes to (the Product
// Owner's placement rules: the earliest stage after every stage holding an item that shares a file
// with it, or that touches a file the conflict map records merge conflicts on as it does). #132: Send
// to Refactor, Add to roadmap now and a finding's Create issue and prioritize plan where placeRefactor
// puts it, enabled, like the cadence; "run it now" after the stage in progress (placeRunNow). The
// disabled waiting stage of #435 is only recognised on roadmaps saved before (isWaitingStage,
// dropWaitingSuffix): nothing creates one any more. The service
// (packages/engine/fronts/analyser/channels/refactor.js) stores the cadence and adds the item through packages/engine/domains/roadmap/roadmap.js.
// #161: placeRefactor is the quick rule of Create issue and prioritize (Settings › prioritizeMode 'quick'; the
// default queues the issue for the Product Owner): a manifest and a lock file are no clash between two
// dependency findings, and an issue prioritized within PRIORITIZED_WINDOW_MS of the last one joins its stage.

'use strict';

const I18n = require('@craftorio/shared/i18n');
const RoadmapModel = require('@craftorio/shared/roadmap-model');
const { MANIFESTS } = require('../../engine/manifests');
const {
  NPM_LOCKS,
  OSV_LOCKS,
} = require('../security');

const CADENCE_MIN = 3;
const CADENCE_MAX = 50;
const DEFAULT_CADENCE = Object.freeze({ on: false, every: 10 });
const UNFINISHED_RUN = new Set(['running', 'interrupted']);

/** The project's real (not simulated) finished runs, finished after `since` when given. */
function countedRuns(runs, project, since = null) {
  const from = since ? Date.parse(since) : -Infinity;
  return (runs || []).filter((r) => r && !r.mock && r.finishedAt && !UNFINISHED_RUN.has(r.status)
    && r.projectId === project?.id && Date.parse(r.finishedAt) > from).length;
}

/** The runs still to finish before the next refactor joins the roadmap (0 when due). */
const runsUntilNext = ({ runs, project, every, since = null }) => Math.max(0, every - countedRuns(runs, project, since));

/** A valid cadence { on, every }; throws when every is not a whole number from 3 to 50. */
function cleanCadence({ on, every } = {}) {
  if (!Number.isInteger(every) || every < CADENCE_MIN || every > CADENCE_MAX) {
    throw new Error(`A refactor every ${every} runs is out of range: pick a whole number from ${CADENCE_MIN} to ${CADENCE_MAX}.`);
  }
  return { on: !!on, every };
}

/** The issue numbers of the roadmap's items not finished yet (roadmap-model isFinished). */
const unfinishedNumbers = (roadmap) => new Set((roadmap?.stages || []).flatMap((s) => s.items || [])
  .filter((x) => !RoadmapModel.isFinished(x)).flatMap((x) => RoadmapModel.itemIssues(x).map((i) => Number(i.number))));
/** #207: the same as issue keys (roadmap-model issueKey: a local issue's "L-n" never names the platform's #n). */
const unfinishedKeys = (roadmap) => new Set((roadmap?.stages || []).flatMap((s) => s.items || [])
  .filter((x) => !RoadmapModel.isFinished(x)).flatMap((x) => RoadmapModel.itemIssues(x).map(RoadmapModel.issueKey)));

/** The top ranked open proposal with an issue and no unfinished roadmap item, or null (nothing ready). */
function pickNext(proposals, roadmap) {
  const busy = unfinishedNumbers(roadmap);
  const ready = (proposals || []).filter((p) => p && p.status !== 'dismissed' && Number.isInteger(p.rank) && p.issue && !busy.has(Number(p.issue)));
  return ready.sort((a, b) => a.rank - b.rank)[0] || null;
}

// a file path, from a string or a finding's { path }
const pathOf = (f) => (typeof f === 'string' ? f : f?.path || f?.file || '');

/** A proposal's files: its files' paths, then its target, without repeats. */
const filesOf = (p) => [...new Set([...(p?.files || []).map(pathOf), ...(p?.target ? [p.target] : [])].filter(Boolean))];

// the files the conflict map records merge conflicts on (packages/engine/domains/project/conflict-map.js files[].conflicts)
const conflictFiles = (conflictMap) => new Set((conflictMap?.files || []).filter((f) => f.conflicts > 0).map((f) => f.file));

// #161: the dependency files two dependency findings both touch (the lock files security-tools.js reads, the
// manifests project-map.js reads, and the manifests of those locks neither lists; a .NET project file by its
// extension); an item touching only these is a dependency finding
const DEPENDENCY_FILES = new Set([...OSV_LOCKS, ...NPM_LOCKS.map(([name]) => name), ...MANIFESTS, 'composer.json', 'Gemfile', 'go.sum', 'mix.exs', 'Pipfile', 'pubspec.yaml']);
const DEPENDENCY_EXTENSIONS = ['.csproj', '.fsproj', '.vbproj'];
const baseName = (f) => String(f).split(/[\\/]/).pop() || '';
const isDependencyFile = (f) => DEPENDENCY_FILES.has(baseName(f)) || DEPENDENCY_EXTENSIONS.some((x) => baseName(f).endsWith(x));
const onlyDependencyFiles = (files) => files.length > 0 && files.every(isDependencyFile);

// whether an item touches what the refactor touches: a shared file, or both touch conflicting files; #161:
// between two dependency findings the manifest and the lock file are no clash
function clashes(item, files, hubs) {
  const own = (item.files || []).map(pathOf);
  if (onlyDependencyFiles(own) && onlyDependencyFiles([...files])) return false;
  if (own.some((f) => files.has(f))) return true;
  return hubs.size > 0 && own.some((f) => hubs.has(f)) && [...files].some((f) => hubs.has(f));
}

// an entry no item goes to: a disabled stage (#284) or a release entry (#555, it keeps no items)
const notForItems = (s) => !!s.disabled || RoadmapModel.isRelease(s);

// #161: issues prioritized within these minutes of the last one join its stage
const PRIORITIZED_WINDOW_MS = 10 * 60e3;

// #161: the stage of the item prioritized last, when that was less than the window before `now`, the item is
// not finished and its stage takes items; -1 otherwise
function recentStage(stages, now) {
  const at = typeof now === 'string' ? Date.parse(now) : Number(now);
  if (!Number.isFinite(at)) return -1;
  let best = -1;
  let bestAt = -Infinity;
  stages.forEach((s, n) => (s.items || []).forEach((x) => {
    const t = Date.parse(x.prioritizedAt || '');
    if (Number.isFinite(t) && t > bestAt) { bestAt = t; best = RoadmapModel.isFinished(x) ? -1 : n; }
  }));
  if (best < 0 || at - bestAt > PRIORITIZED_WINDOW_MS || notForItems(stages[best])) return -1;
  return best;
}

/**
 * The 0-based stage the refactor goes to (stages.length: a new stage at the end): after the last stage
 * it clashes with, never in a stage already finished, a disabled one (#284) nor a release entry (#555).
 * #161: with `now` (ms or ISO), the stage of an issue prioritized within the last few minutes first (the issue
 * asks it to join that stage, even on a shared file: refactor-cadence-161.test.js).
 */
function placeRefactor({ roadmap, files, conflictMap = null, now = null }) {
  const mine = new Set((files || []).map(pathOf).filter(Boolean));
  const hubs = conflictFiles(conflictMap);
  const stages = roadmap?.stages || [];
  if (now != null) {
    const recent = recentStage(stages, now);
    if (recent >= 0) return { stage: recent };
  }
  let last = -1;
  stages.forEach((s, n) => { if ((s.items || []).some((x) => clashes(x, mine, hubs))) last = n; });
  // #132: a disabled stage's open item (#284) does not keep the finished stages after it open
  const open = stages.findIndex((s) => !notForItems(s) && (s.items || []).some((x) => !RoadmapModel.isFinished(x)));
  let stage = Math.max(last + 1, open < 0 ? stages.length : open);
  while (stage < stages.length && notForItems(stages[stage])) stage++;
  return { stage };
}

/** #435 "run it now": placeRefactor's stage, never before nor inside the stage in progress. */
function placeRunNow({ roadmap, files, conflictMap = null, now = null }) {
  const stages = roadmap?.stages || [];
  const current = RoadmapModel.currentStage(roadmap || { stages: [] });
  let { stage } = placeRefactor({ roadmap, files, conflictMap, now });
  if (current >= 0) stage = Math.max(stage, current + 1);
  while (stage < stages.length && notForItems(stages[stage])) stage++;
  return { stage };
}

// #435 (legacy since #132): the stage Send to Refactor planned in, disabled until the owner enabled it; its
// name's suffix (packages/engine/domains/roadmap/roadmap.js drops it once the stage is enabled)
const WAITING_SUFFIX = '(waiting for your OK)';
const WAITING_STAGE_NAME = `Refactor ${WAITING_SUFFIX}`;
// #36: such a stage was named in the interface language (refactor_cadence.waiting_suffix); every language's
// suffix, and the English one, is recognized and dropped whatever the language now
const SUFFIX_KEY = 'refactor_cadence.waiting_suffix';
const waitingSuffixes = () => [...new Set([WAITING_SUFFIX, ...I18n.languages().map((l) => I18n.t(SUFFIX_KEY, {}, l))])].map((s) => s.toLowerCase());

/** Whether stage `s` (or an issueStages entry) is the refactor stage waiting for the owner: disabled, marked or named so. */
const isWaitingStage = (s) => !!s?.disabled && (!!s.waiting || waitingSuffixes().some((x) => String(s.name || '').toLowerCase().includes(x)));

/** Stage name `name` without the waiting stage's suffix (an enabled stage no longer waits), in any language. */
function dropWaitingSuffix(name) {
  const text = String(name || '');
  const suffix = waitingSuffixes().find((x) => text.toLowerCase().endsWith(x));
  return suffix ? text.slice(0, -suffix.length).trimEnd() : text;
}

/**
 * The proposals as the tab lists them: each with its issue's state on the platform (`issueState`,
 * from the synced backlog's `issues`) and its roadmap item's (`roadmapStatus`, `roadmapStage`, from
 * packages/engine/domains/roadmap/roadmap.js issueStages: number → { stage, status }), whether that stage waits for the owner's OK
 * (`roadmapWaiting`, #435), whether that item is unfinished (`roadmapUnfinished`, from
 * unfinishedNumbers) and its files (`targetFiles`, filesOf).
 */
function withIssueStatus(proposals, stages, issues = [], unfinished = new Set()) {
  // #207: stages and issues by key: a proposal of a project with no repository names a local issue (issueKeyOf)
  const byKey = new Map((issues || []).map((i) => [RoadmapModel.issueKey(i), i]));
  return (proposals || []).map((p) => {
    const n = Number(p.issue) || null;
    const key = n ? RoadmapModel.issueKeyOf(n, { issues }) : null;
    const placed = n ? stages.get(key) : null;
    return {
      ...p, issueState: n ? byKey.get(key)?.state || null : null, roadmapStatus: placed?.status || null, roadmapStage: placed?.stage || null,
      roadmapWaiting: isWaitingStage(placed), roadmapUnfinished: !!n && unfinished.has(n), targetFiles: filesOf(p),
    };
  });
}

module.exports = {
  CADENCE_MAX,
  CADENCE_MIN,
  cleanCadence,
  countedRuns,
  DEFAULT_CADENCE,
  dropWaitingSuffix,
  filesOf,
  isWaitingStage,
  notForItems,
  pathOf,
  pickNext,
  placeRefactor,
  placeRunNow,
  PRIORITIZED_WINDOW_MS,
  runsUntilNext,
  unfinishedKeys,
  unfinishedNumbers,
  WAITING_STAGE_NAME,
  WAITING_SUFFIX,
  withIssueStatus,
};
