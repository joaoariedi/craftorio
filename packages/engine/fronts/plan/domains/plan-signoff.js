// @ts-check
// #331 Plan sign-off: the issues filed from an accepted plan (write-doc's file_issues, workflows/write-doc.yaml) go
// under an epic, as its sub-issues, and onto the Roadmap at the stage chosen at sign-off (the preview is
// fronts/plan/views/docs/docs-signoff.js, design frame C5b).
// placePlanIssues({ roadmapDir, projectId, platform, repo, issues, epic, epics, stage, workflow, epicDir,
//                   issuesLanguage?, exec?, execution?, cap? }) → { epic, linked, stage: { id, number } | null }:
// - the epic: packages/engine/domains/backlog/epics.js applyEpic (a new one is created, every issue linked to it);
// - stage 'new': a new stage after every existing one (roadmap.propose: the roadmap's state is kept, a running one
//   goes on and the new items wait their turn); 'next': the issues join the next open stage after the current one
//   (RoadmapModel.openStageAfterCurrent, roadmap.saveStages: ids and run states kept), a new stage when there is
//   none; 'none': the roadmap is not touched (nor created). One item holding every issue, running `workflow` once (one PR);
//   #376 execution 'each' (the plan does not recommend one PR for all): one item per issue; an unknown mode is refused;
//   #833 there the small issues next to each other share an item (the PO's rule: their complexity summing ≤ `cap`,
//   the PO's largest group, PoCalibration.groupCap).
// - no issue filed: nothing is done (no empty epic), { epic: null, linked: [], stage: null };
// - the epic created and a sub-issue link or the roadmap failing: the error carries `epic` (a retry places them
//   without a second epic).
// Used by packages/engine/fronts/plan/channels/plan-signoff.js (file_issues' end, docs:place-issues).
// The record (<runDir>/plan-signoff.json, written by that channel) read back:
// - latestPlaced({ runsDir, runDir, projectId, items }) → Map item → its latest record with a result (run ids start
//   with their time, newest first; `runId` added), for the asked items of the project only; #568 `any: true` its
//   latest record, filed or not; #746 `keptDir`: else the record of a plan approved with no run (readKept/writeKept,
//   <keptDir>/<projectId>.plan-signoffs.json, the Documents screen's "Create issues" from the plan's card);
// - withSignoffIssues(items, placed, { onRoadmap?, stateOf? }): docs:list's rows (channels/docs.js) with the issues
//   filed at their plan's sign-off as `issues` ([{ number, state, url? }], the synced Backlog's state else open) and
//   `roadmap` (onRoadmap(number) of one of them, else whether the record placed them on a stage), for a row whose
//   epic gave none (a new epic is not in the synced Backlog yet): the card and the editor then know them and never
//   offer to create them again (DocModel.itemState, docs-primary.js atLastStage).
const fs = require('fs');
const path = require('path');
const epics = require('@craftorio/engine/domains/backlog/epics');
const roadmaps = require('@craftorio/engine/domains/roadmap/roadmap');
const PlanStepSize = require('@craftorio/shared/plan-step-size');
const PoCalibration = require('@craftorio/shared/po-calibration');
const RoadmapModel = require('@craftorio/shared/roadmap-model');
const { writeJsonSafe } = require('@craftorio/engine/domains/workspace');

const STAGES = ['new', 'next', 'none'];
const EXECUTIONS = ['each', 'together']; // #376 one execution per issue, or one for all (the plan recommends one PR)

// The created issues as ONE roadmap item: the plan's steps ship together in one run and one pull request, as the
// Backlog's "Uma execução para todas" does (an item with several issues runs them as a group, backlog.js groupTask);
// #376 'each': one item per issue, so each step of the plan runs on its own.
// #746 a local issue (created by the Documents screen in the local backlog) keeps `local: true` (shown "L-<n>")
// #833 and the complexity "Create issues" filed it with (`complexity`, its `complexity:n` label), kept in the record
// only: the roadmap's issue refs never carry it (roadmapRef)
const refOf = (i) => ({ number: i.number, title: i.title, url: i.url, ...(i.local ? { local: true } : {}), ...(Number(i.complexity) > 0 ? { complexity: Number(i.complexity) } : {}) });
/** @param {ReturnType<typeof refOf>} issue */
const roadmapRef = ({ complexity, ...ref }) => ref;
// #833 the Product Owner's bundling (#162, #205): small issues (PlanStepSize's low) of one plan, next to each other,
// share one run while the sum of their complexity stays within `cap`, the PO's largest group (PoCalibration.groupCap
// of its saved calibration and cost: the channel passes it; the defaults' when none); an issue of unknown size runs
// alone
const DEFAULT_CAP = PoCalibration.groupCap(PoCalibration.DEFAULT, PoCalibration.cost.DEFAULT);
function itemsOf(issues, workflow, execution = 'together', cap = DEFAULT_CAP) {
  const refs = issues.map(refOf);
  if (execution === 'together') return [{ workflow, issues: refs.map(roadmapRef) }];
  const items = [];
  let open = null;
  let sum = 0;
  for (const ref of refs) {
    const size = ref.complexity || 0;
    const small = size > 0 && PlanStepSize.levelOf(size) === 'low';
    if (small && open && sum + size <= cap) {
      open.issues.push(roadmapRef(ref));
      sum += size;
      continue;
    }
    const item = { workflow, issues: [roadmapRef(ref)] };
    items.push(item);
    open = small ? item : null;
    sum = small ? size : 0;
  }
  return items;
}

// Puts the issues on the roadmap; returns the stage's { id, number }.
function placeOnRoadmap({ roadmapDir, projectId, issues, stage, workflow, execution = 'together', cap = DEFAULT_CAP }) {
  const known = issues.map(refOf).map(roadmapRef);
  const before = roadmaps.readRoadmap(roadmapDir, projectId);
  const at = stage === 'next' ? RoadmapModel.openStageAfterCurrent(before) : -1;
  if (at >= 0) {
    const target = before.stages[at];
    const stages = before.stages.map((s, k) => (k === at ? { ...s, items: [...s.items, ...itemsOf(issues, workflow, execution, cap)] } : s));
    const after = roadmaps.saveStages(roadmapDir, projectId, stages, { issues: known });
    const k = after.stages.findIndex((s) => s.id === target.id);
    return { id: target.id, number: RoadmapModel.stageNumber(after, k) };
  }
  const { roadmap } = roadmaps.propose(roadmapDir, projectId, { stages: [{ name: '', items: itemsOf(issues, workflow, execution, cap) }] }, { issues: known });
  const ids = new Set(before.stages.map((s) => s.id));
  const k = roadmap.stages.findIndex((s) => !ids.has(s.id));
  return k < 0 ? null : { id: roadmap.stages[k].id, number: RoadmapModel.stageNumber(roadmap, k) };
}

/**
 * @param {{ roadmapDir: string, projectId: string, platform: string, repo: string, issues?: any[], epic: any,
 *   epics?: any[], stage?: string, workflow: string, epicDir: string, issuesLanguage?: string | null, exec?: any,
 *   execution?: string, cap?: number }} args
 */
async function placePlanIssues({ roadmapDir, projectId, platform, repo, issues = [], epic, epics: known = [], stage = 'new', workflow, epicDir, issuesLanguage = null, exec, execution = 'together', cap = DEFAULT_CAP }) {
  if (!STAGES.includes(stage)) throw new Error(`Unknown roadmap stage choice "${stage}".`);
  if (!EXECUTIONS.includes(execution)) throw new Error(`Unknown execution mode "${execution}".`);
  const filed = (issues || []).filter((i) => i && Number(i.number));
  if (!filed.length) return { epic: null, linked: [], stage: null };
  let res = null;
  try {
    res = await epics.applyEpic({ platform, repo, epic, issues: filed.map((i) => i.number), epics: known, dir: epicDir, issuesLanguage, ...(exec ? { exec } : {}) });
    const placed = stage === 'none' ? null : placeOnRoadmap({ roadmapDir, projectId, issues: filed, stage, workflow, execution, cap });
    return { epic: res.epic, linked: res.linked, stage: placed };
  } catch (e) {
    // applyEpic's own error carries the epic when a link failed after it was created
    /** @type {Error & { epic?: object | null }} */
    const err = e instanceof Error ? e : new Error(String(e));
    throw Object.assign(err, { epic: res?.epic || err.epic || null });
  }
}

// #839 each filed stage is a roadmap stage. The roadmap's proposal removes issues already placed.
function placeRefinedStages({ roadmapDir, projectId, stages, workflow, sequential = false }) {
  const before = roadmaps.readRoadmap(roadmapDir, projectId);
  const known = stages.flatMap((stage) => stage.issues.map((issue) => ({ ...roadmapRef(refOf(issue)), links: { dependsOn: issue.dependsOn || [] } })));
  const stageOf = (name, issues) => ({ name, items: issues.map((issue) => ({ workflow, issues: [roadmapRef(refOf(issue))] })) });
  const proposal = stages.flatMap(({ name, issues }) => sequential ? issues.map((issue) => stageOf(issue.title, [issue])) : [stageOf(name, issues)]);
  const { roadmap } = roadmaps.propose(roadmapDir, projectId, { stages: proposal }, { issues: known });
  const keys = new Set(known.map(RoadmapModel.issueKey));
  const added = roadmap.stages.map((stage, at) => ({ stage, at })).filter(({ stage }) =>
    stage.items?.some((item) => RoadmapModel.itemIssues(item).some((issue) => keys.has(RoadmapModel.issueKey(issue)))));
  const references = added.map(({ stage, at }) => ({ id: stage.id, number: RoadmapModel.stageNumber(roadmap, at) }));
  const fresh = references.find(({ id }) => !before.stages.some((stage) => stage.id === id));
  return (fresh || references[0]) ? { ...(fresh || references[0]), stages: references } : null;
}

const FILE = 'plan-signoff.json';

// #746 the sign-offs of plans approved with no run on them (the screen's "Create issues" from the plan's card): one
// record per item in <keptDir>/<projectId>.plan-signoffs.json ({ item: record }, record.runId null)
const keptFile = (keptDir, projectId) => path.join(keptDir, `${path.basename(String(projectId))}.plan-signoffs.json`);
/** @param {string} keptDir @param {string} projectId @returns {Record<string, any>} */
function readKept(keptDir, projectId) {
  try { return JSON.parse(fs.readFileSync(keptFile(keptDir, projectId), 'utf8')) || {}; } catch { return {}; }
}
/** @param {string} keptDir @param {string} projectId @param {any} record */
function writeKept(keptDir, projectId, record) {
  const all = readKept(keptDir, projectId);
  writeJsonSafe(keptFile(keptDir, projectId), { ...all, [record.item]: { ...record, runId: null } });
  return { ...record, runId: null };
}

/**
 * #746 `keptDir`: the records kept with no run (writeKept) answer the items no run's record did.
 * @param {{ runsDir: string, runDir: (runId: string) => string, projectId: string, items: string[], any?: boolean, keptDir?: string | null }} args
 */
function latestPlaced({ runsDir, runDir, projectId, items, any = false, keptDir = null }) {
  const out = latestOfRuns({ runsDir, runDir, projectId, items, any });
  if (keptDir && out.size < new Set(items || []).size) {
    const kept = readKept(keptDir, projectId);
    for (const item of items || []) if (!out.has(item) && kept[item]?.result) out.set(item, kept[item]);
  }
  return out;
}

/** @param {{ runsDir: string, runDir: (runId: string) => string, projectId: string, items: string[], any?: boolean }} args */
function latestOfRuns({ runsDir, runDir, projectId, items, any = false }) {
  const wanted = new Set(items || []);
  /** @type {Map<string, any>} */
  const out = new Map();
  if (!wanted.size) return out;
  let names = [];
  try { names = fs.readdirSync(runsDir).sort().reverse(); } catch { return out; }
  for (const name of names) {
    if (out.size === wanted.size) break;
    // a folder runDir refuses (no events.jsonl: a Product Owner turn's folder, a half-written run) has no record
    let dir;
    try { dir = runDir(name); } catch { continue; }
    const file = path.join(dir, FILE);
    if (!fs.existsSync(file)) continue;
    let record = null;
    try { record = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
    if (record?.projectId !== projectId || !wanted.has(record.item) || (!any && !record.result) || out.has(record.item)) continue;
    out.set(record.item, { ...record, runId: record.runId || name });
  }
  return out;
}

/**
 * @param {any[]} items @param {Map<string, any>} placed
 * @param {{ onRoadmap?: ((n: number) => boolean) | null, stateOf?: ((n: number) => string | null) | null }} [opts]
 */
function withSignoffIssues(items, placed, { onRoadmap = null, stateOf = null } = {}) {
  return items.map((it) => {
    const record = placed.get(it.item);
    const created = (record?.result?.created || []).filter((i) => i && Number(i.number));
    if (!created.length || (Array.isArray(it.issues) && it.issues.length)) return it;
    const issues = created.map((i) => ({ number: Number(i.number), state: (stateOf && stateOf(Number(i.number))) || 'open', ...(i.url ? { url: i.url } : {}) }));
    const roadmap = typeof onRoadmap === 'function' ? issues.some((i) => onRoadmap(i.number)) : !!record.result.stage;
    return { ...it, issues, roadmap };
  });
}

module.exports = {
  EXECUTIONS,
  latestPlaced,
  placeOnRoadmap,
  placePlanIssues,
  placeRefinedStages,
  readKept,
  refOf,
  STAGES,
  withSignoffIssues,
  writeKept,
};
