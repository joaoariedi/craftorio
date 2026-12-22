// @ts-check
// Service area: what a project's Probe screen reads and what a probe's end changes (#627). The report is the
// probe's own (domains/probe/report-store.js), the comparison of what was said with what was seen is
// domains/project/said-and-seen.js; this area keeps that comparison's state on the project's record
// (projects.js keepProbeState: { applied, settings, checks, differences, adjusted }), never beside the reports,
// where any .json is read as one.
// - afterProbeRun(run, ev): the hook service/areas/runs.js calls when a run ends. Once per report of a real probe, the
//   test and checks commands that worked replace the saved ones that differ, every other run default kept. Left as they
//   are: an empty command (the probe ran what it found), `off`, and one changed after the probe started (the run's
//   inputs hold the saved ones of its start). Written before it returns: the screen reads right after the run's end;
// - probeReport({ projectId }) → { report | null, limits (the last probe's time and cost), facts, decisions }:
//   a fact is { key, value (saved), status: checked | unchecked | different | seen, at?, said?, seen?, undo }: `said` and
//   `undo` while an adjustment holds; the install and build commands are only seen (the project has no setting for
//   them); a decision is { key, value, status: unchecked | cannot_see }, never with a seen value;
// - probeUndo({ projectId, key }): the saved command back, kept so that the next probe does not adjust it again while
//   both stay the same → the same answer as probeReport.
// A setting changed since (in any screen) loses its mark and its undo as the state is read (saidAndSeen.change).

'use strict';

const ImportRules = require('@craftorio/shared/import-rules');
const { checksOff } = require('@craftorio/shared/run-inputs');
const { keepProbeState, saidAndSeen, updateProject } = require('@craftorio/engine/domains/project');
const { estimateLimits } = require('@craftorio/engine/domains/probe/report');
const { lastReport } = require('@craftorio/engine/domains/probe/report-store');
const { projectOf } = require('@craftorio/engine/service/seed-runs');

const WORKFLOW = 'probe';
// the facts the project has a setting for (project-run-defaults.js OVERRIDABLE), then the ones only seen
const SAVED = ['test_command', 'check_command'];
const ONLY_SEEN = ['install_command', 'build_command'];

const textOf = (/** @type {any} */ v) => String(v ?? '').trim();
const savedOf = (/** @type {any} */ p, /** @type {string} */ key) => textOf(p.runDefaults?.[key]);

/** The state kept, brought to the settings in force: one changed since loses its mark. @param {any} p */
function stateOf(p) {
  return SAVED.reduce((state, key) => saidAndSeen.change(state, key, savedOf(p, key)), p.probeState || {});
}

/** What the report saw work, by setting. @param {any} report @returns {{ key: string, value: string, where: string }[]} */
const seenIn = (report) => (report && !report.simulated ? saidAndSeen.seenOf(report) : []).map((s) => ({ ...s, value: textOf(s.value) }));

/** @param {any} p @param {any} state @param {any} report */
function factsOf(p, state, report) {
  const seen = new Map(seenIn(report).map((s) => [s.key, s.value]));
  const saved = SAVED.map((key) => {
    const adjusted = state.adjusted?.[key];
    const other = adjusted?.seen ?? state.differences?.[key]?.seen ?? (savedOf(p, key) ? null : seen.get(key));
    return {
      key,
      value: savedOf(p, key),
      ...saidAndSeen.statusOf(state, key),
      ...(adjusted ? { said: adjusted.said } : {}),
      ...(other ? { seen: other } : {}),
      undo: !!adjusted,
    };
  });
  const only = ONLY_SEEN.filter((key) => seen.has(key)).map((key) => ({ key, value: '', status: 'seen', seen: seen.get(key), undo: false }));
  return [...saved, ...only];
}

/** @param {any} p */
function decisionsOf(p) {
  const release = (p.workflows || []).find((/** @type {any} */ w) => w.name === 'release')?.variant;
  const answers = ImportRules.fromSettings({ auto_merge: p.autoMerge, release });
  const values = { how_changes_land: p.runDefaults?.mode, when_release: answers.when_release, ai_merge: answers.ai_merge };
  return Object.entries(values).map(([key, value]) => ({ key, value: value || null, status: saidAndSeen.statusOf({}, key).status }));
}

module.exports = (/** @type {any} */ ctx) => {
  const reportOf = (/** @type {string} */ projectId) => lastReport(ctx.ws.root, projectId);

  function probeReport(/** @type {{ projectId: string }} */ { projectId }) {
    const p = projectOf(ctx, projectId);
    const report = reportOf(p.id);
    return { report, limits: estimateLimits(report), facts: factsOf(p, stateOf(p), report), decisions: decisionsOf(p) };
  }

  /** The commands of `state` that differ from the saved ones saved, then the state. @param {any} p @param {any} state */
  function save(p, state) {
    const changed = SAVED.filter((key) => textOf(state.settings[key]) !== savedOf(p, key));
    if (changed.length) {
      const commands = Object.fromEntries(changed.map((key) => [key, state.settings[key]]));
      updateProject(ctx.ws.projects, p.id, { runDefaults: { ...p.runDefaults, ...commands } });
    }
    keepProbeState(ctx.ws.projects, p.id, state);
  }

  function probeUndo(/** @type {{ projectId: string, key: string }} */ { projectId, key }) {
    const p = projectOf(ctx, projectId);
    const state = stateOf(p);
    if (state.adjusted?.[key]) save(p, saidAndSeen.undo(state, key));
    return probeReport({ projectId });
  }

  function afterProbeRun(/** @type {any} */ run, /** @type {any} */ ev) {
    if (run.wf?.metadata?.name !== WORKFLOW || !run.projectId || run.mock || !ctx.ws) return;
    const p = projectOf(ctx, run.projectId);
    const report = reportOf(p.id);
    // a probe stopped before its report leaves the one before it, applied already
    if (!report || report.simulated || report.run_id !== run.runId || p.probeState?.applied === report.run_id) return;
    const adjustable = (/** @type {string} */ key) => SAVED.includes(key) && !checksOff(savedOf(p, key)) && textOf(run.inputs?.[key]) === savedOf(p, key);
    const seen = seenIn(report).filter((s) => adjustable(s.key));
    const { state } = saidAndSeen.compare(stateOf(p), seen, { at: report.finished_at || ev?.ts });
    save(p, { ...state, applied: report.run_id });
  }

  return {
    afterProbeRun,
    probeReport,
    probeUndo,
  };
};
