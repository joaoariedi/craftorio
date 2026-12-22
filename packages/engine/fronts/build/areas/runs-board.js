// @ts-check
// Service area: the Runs board (LAB screen Workflows › Runs v2, fronts/build/views/workflows/workflows-runs.js). Reads
// the runs as the run lists do (runs.listRunsAsync, the index), adds what only this process knows (a
// live run's status, trail, sessions and open gates; the PR's cached state; Settings › prices), the
// roadmap item each run belongs to and each workflow's definition, and hands them to the pure model
// (../domains/runs-board-model.js). runs:board and runs:board-detail (../channels/runs-board.js).

const runs = require('@craftorio/engine/domains/run/runs');
const projects = require('@craftorio/engine/domains/project/projects');
const roadmaps = require('@craftorio/engine/domains/roadmap/roadmap');
const workspace = require('@craftorio/engine/domains/workspace/workspace');
const { runCost } = require('@craftorio/shared/session-cost');
const model = require('../domains/runs-board-model');

module.exports = (ctx) => {
  // run id → { stage (1-based), name, retryOf (the item's run before it) } of the roadmap item it ran; read at most every 2 s
  let stageCache = { at: 0, map: new Map() };
  function roadmapStages() {
    if (Date.now() - stageCache.at < 2000) return stageCache.map;
    const map = new Map();
    for (const projectId of roadmaps.roadmapProjects(ctx.ws.backlog)) {
      (roadmaps.readRoadmap(ctx.ws.backlog, projectId).stages || []).forEach((s, i) => {
        for (const x of s.items || []) (x.runs || []).forEach((id, n) => map.set(id, { stage: i + 1, name: s.name || null, retryOf: n > 0 ? x.runs[n - 1] : null }));
      });
    }
    stageCache = { at: Date.now(), map };
    return map;
  }

  // a recorded run with what this process adds (the live run's own state wins while it runs)
  // the run's project as the run lists name it ({ id, name }), and the roadmap run it retries (#112; a resume is no retry)
  function withListFacts(r, projectList, stages) {
    const owner = runs.projectOf(r, projectList);
    const prev = stages.get(r.runId)?.retryOf;
    return { ...r, project: owner ? { id: owner.id, name: owner.name } : null, retryOf: prev && prev !== r.resumedFrom ? prev : null };
  }
  function withLive(r, gatesOf, prices) {
    const live = ctx.active.get(r.runId);
    const current = !!live && ['running', 'pending'].includes(live.status);
    const sessions = current ? [...live.sessions.values()].map((s) => live.snapshot(s)) : r.sessions || [];
    const cost = runCost(sessions, prices);
    const [creditWait] = current ? live.creditWaits || [] : []; // #821: the oldest (a Set keeps the order)
    return {
      ...r,
      status: current ? 'running' : r.status,
      current,
      progress: current ? live.trail.steps : r.progress,
      sessions,
      usd: cost.usd,
      costApprox: cost.approx || r.costApprox,
      costUnknown: cost.unknown,
      costPartial: cost.partial,
      gates: current ? gatesOf.get(r.runId) || [] : [],
      creditsSince: creditWait ? new Date(creditWait.since).toISOString() : null,
      pr: ctx.withPrState(live?.pr || r.pr, r.mock),
      title: r.title || (current && ctx.liveTitle ? ctx.liveTitle(live).title : null),
    };
  }

  const liveIds = () => new Set([...ctx.active.entries()].filter(([, run]) => run.status === 'running').map(([id]) => id));
  const marked = (r) => (typeof ctx.withLocalRunIssues === 'function' ? ctx.withLocalRunIssues(r, r.projectId) : r);
  const openGates = () => new Map(ctx.activeRuns().map((a) => [a.runId, a.gates || []]));
  async function readAll() {
    const settings = workspace.readSettings(ctx.ws);
    const gatesOf = openGates();
    const list = await runs.listRunsAsync(ctx.ws.runs, { live: liveIds() });
    const projectList = projects.listProjects(ctx.ws.projects);
    const stages = roadmapStages();
    return { settings, list: list.map((r) => withLive(withListFacts(marked(r), projectList, stages), gatesOf, settings.prices || {})) };
  }
  const workflowOf = (r) => ctx.runWorkflow(ctx.active.has(r.runId) ? r.runId : 'disk', r.file) || {};

  async function runsBoard(query = {}) {
    const { settings, list } = await readAll();
    const stages = roadmapStages();
    const board = model.board({ runs: list, now: Date.now(), tz: settings.timeZone || null, query, workflowOf, roadmapOf: (id) => stages.get(id) || null });
    // #423: the run slots in use vs the runs that only wait (a merge, a person), the "Now" card's line
    // #424: the run queue and the runs that only wait, the "Queue" and "Waiting" sections
    return { ...board, slots: ctx.runSlots?.() || null, queue: ctx.runQueue?.() || null };
  }

  // one run (runs.findRun: its row of the index), not the whole listing: the screen asks on every refresh and click
  async function runsBoardDetail(runId) {
    const found = runs.findRun(ctx.ws.runs, runId, { live: liveIds() });
    if (!found) return null;
    const settings = workspace.readSettings(ctx.ws);
    const run = withLive(withListFacts(marked(found), projects.listProjects(ctx.ws.projects), roadmapStages()), openGates(), settings.prices || {});
    const stages = roadmapStages();
    return model.detail({ run, workflow: workflowOf(run), now: Date.now(), roadmapOf: (id) => stages.get(id) || null });
  }

  return { runsBoard, runsBoardDetail };
};
