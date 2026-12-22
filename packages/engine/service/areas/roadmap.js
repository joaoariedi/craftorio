// @ts-check
// Service area: roadmaps (packages/engine/domains/roadmap/roadmap.js). Settles each started roadmap from its runs and starts
// the current stage's items while there are free run slots; called after every run and when a
// workspace opens. Also the roadmap as the Backlog shows it (item statuses from their runs, #112)
// and Start (the whole roadmap, or one stage, #141). A live roadmap's refill (#164): areas/live-roadmap.js.
// Cost (#206): the view gives each item and stage its estimate (packages/engine/domains/usage/cost-estimate.js, from the
// project's past runs) and each item with a run its real cost; a real start that would pass the
// budget cap (areas/budget.js) pauses the roadmap instead (budgetStop) and notifies the owner.
// Cut lines (#260): a roadmap that reached one starts its release run (areas/releases.js roadmapRelease).
// Move on (#395): parkItem / parkStage park the items whose runs wait at a human gate (`gateRun`: the
// gate's step name, also for a run interrupted there) and dispatch; nothing answers the gate.
// A PR a person merges (#797): an item waits for it (`roadmapRun`). Its state is read on a dispatch, a
// sync (fresh, syncWaitingPrs) and when the Roadmap opens (checkWaitingPrs), never on a draw or a poll.
// A local base behind origin (#805, areas/local-push.js): a person's Start asks about the next items
// (baseQuestion) unless the project states `runDefaults.base_behind`; a dispatch never asks: it applies the
// person's choice, else the project's, else goes on from the base as it is (localBaseNotices).
// Stack (#807): a run at its PR's review gate waits for that merge (mergeGateOf); a stacked item starts
// from its parent's branch (stackInputs) and its card names it (`stackedOn`).
// Memory (#128): a real start the memory guard holds leaves `memoryHold` (the reason) on the view and one
// notification per wait; the runs area's timer dispatches again and the start clears it.
// Inputs (#133): a planned or failed item whose inputs its workflow's start would refuse carries
// `inputErrors` on the view (run-inputs inputErrors, resolveInputs' words); the file is not changed.
// Already fixed (#208): before the view and each dispatch, a planned Security item whose package a later scan
// found fixed on the base is skipped (ctx.finishFixedSecurityPackages of fronts/analyser/channels/security.js).
// Simulated issues (#38): a real start of an item with a local issue marked simulated is refused (the item records
// the error, local-backlog.js simulatedRefusal): whatever planned it, a real run never takes simulated work.
// Finished (#417): the "Roadmap finished" notice is the catalogue's (notifications.js roadmapFinishedNotice).
// Run queue (#424): queuedRoadmapItems lists the items advance would start that no free run slot lets start (areas/runs.js runQueue); queuedItemStart (#916): what one would start with.
// Second look (#587): every minute checkStillRoadmaps logs and dispatches a running roadmap that stood still with a
// free slot and an item nothing holds (an event that should have moved it was missed).
// Files (#640, service/roadmap-files.js): every dispatch checks the planned items' expected files against the base
// (moved, split, gone) and builds the order again; each start looks once more; the view adds the free lane (freeLane).

const fs = require('fs');
const path = require('path');
const { loadWorkflow } = require('../../engine/workflow');
const simulation = require('../../engine/simulation');
const { workItemFolder } = require('../../engine/work-item');
const workspace = require('../../domains/workspace/workspace');
const projects = require('../../domains/project/projects');
const { noBaseBranch, projectBaseBranch } = require('../../domains/project');
const backlog = require('../../domains/backlog/backlog');
const localIssues = require('../../domains/backlog/local-backlog');
const claimsOf = require('../../domains/backlog/claims');
const { execCli } = require('../../domains/backlog/issues');
const { parentTasks } = require('../../domains/po/po-split');
const budget = require('../../domains/usage/budget');
const costEstimate = require('../../domains/usage/cost-estimate');
const roadmaps = require('../../domains/roadmap/roadmap');
const { freeLane, markWaits } = require('../../domains/roadmap/roadmap-schedule');
const roadmapFiles = require('../roadmap-files');
const runs = require('../../domains/run/runs');
const { once, readOnce } = require('../../engine/read-once');
const { whenRead } = require('../../engine/run-log');
const runPr = require('../../domains/run/run-pr');
const notifier = require('../../domains/workspace/notifications');
const seedRuns = require('../seed-runs');
const chain = require('@craftorio/shared/chain-model');
const DocModel = require('@craftorio/shared/doc-model');
const RoadmapModel = require('@craftorio/shared/roadmap-model');
const RunProgress = require('@craftorio/shared/run-progress-model');
const { inputErrors } = require('@craftorio/shared/run-inputs');
const {
  clientError,
  refuseConfiguring,
} = require('../common');
const { named, timedAs } = require('../../engine/blocking');

// #587: how often a running roadmap is looked at for a free slot an event missed (checkStillRoadmaps)
const STILL_CHECK_MS = 60e3;

// #381: whether the backlog's issues hold `key` open (an issue it never read, e.g. older than the issues it reads, never holds)
function openIssues(cache) {
  const keys = new Set((cache?.issues || []).filter((i) => i.state !== 'closed').map(RoadmapModel.issueKey));
  return (key) => keys.has(key);
}

module.exports = (ctx) => {
  const dispatchRoadmaps = (/** @type {{ readPrs?: boolean }} */ options = {}) => named('roadmap dispatch', () => dispatchNow(options));
  // a call while one is going runs again right after it (a run that ends meanwhile is never missed)
  let roadmapBusy = false;
  let roadmapAgain = false;
  // "<projectId>:<itemId>" of the items whose Retry the owner confirmed over a kept worktree's work
  // (#112): their next start goes ahead; kept in memory, so after a restart the start asks again
  const keptWorkAllowed = new Set();
  const allowKeptWork = (projectId, itemId) => keptWorkAllowed.add(`${projectId}:${itemId}`);
  // #805: projectId → the choice of a person's Start, for the dispatch that follows it; kept in memory
  const baseChoices = new Map();
  // #128: projectId → why its next real start waits for memory (memoryProblem's text); kept in memory,
  // like the runs area's 30 s retry
  const memoryHolds = new Map();
  // #640: each planned item's files against the base, the order built again, the running runs' changed files
  const fileCheck = roadmapFiles(ctx, {
    readProject: (id) => projects.readProject(ctx.ws.projects, id),
    runEvents: (runId) => runs.runEvents(findRun(runId)?.runDir),
    redispatch: () => dispatchRoadmaps(),
  });

  const refreshHold = require('../issue-refresh').createRefresh(ctx, {
    baseCommit: fileCheck.baseCommit, runOf: (id) => {
      const r = findRun(id);
      const status = roadmapRun(id);
      const pr = status?.pr || r?.pr;
      return { ...status, pr, mergedAt: pr?.mergedAt || r?.finishedAt,
        mergedCommit: status?.mergedCommit || pr?.mergedCommit || r?.localMerge?.commit };
    }, redispatch: () => dispatchRoadmaps(),
  });

  // #208: a planned Security item whose package a later scan found fixed on the base is skipped before the
  // roadmap is read or its stage starts (ctx.finishFixedSecurityPackages of fronts/analyser/channels/security.js)
  const skipFixedSecurity = (projectId) => {
    try { ctx.finishFixedSecurityPackages?.(path.basename(String(projectId))); } catch (e) { console.error('roadmap: security packages:', e.message); }
  };

  // #640: a project's runs in progress (roadmap:get lists none), each as `running` for linkRuns
  const liveRuns = (projectId) => (typeof ctx.activeRuns === 'function' ? ctx.activeRuns() : [])
    .filter((r) => r.projectId === path.basename(String(projectId))).map((r) => ({ ...r, status: 'running' }));

  // #975: `fn` once the logs the roadmap's draw asks (whether an ended run's PR merged: mergedPullRequest) were read:
  // at once when little is left to read, as after the first draw; else a Promise, the logs read in slices. Each run,
  // workflow and the project's run defaults are read once for the answer (engine/read-once.js)
  const whenRoadmapRead = (projectId, fn) => readOnce(() => whenLogsRead(projectId, () => readOnce(fn)));
  function whenLogsRead(projectId, fn) {
    const { ws } = ctx;
    const ended = roadmaps.readRoadmap(ws.backlog, path.basename(String(projectId))).stages.flatMap((s) => s.items)
      .filter((x) => x.runId && (!RoadmapModel.isFinished(x) || x.status === 'parked') && !ctx.active.has(x.runId))
      .map((x) => findRun(resumedItem(x).runId)).filter((r) => r?.status === 'success' && !r.mock && !r.localMerge);
    return whenRead(ended.map((r) => ({ reader: roadmaps.mergeLog, runDir: r.runDir })), () => {
      if (ctx.ws !== ws) throw new Error('The workspace changed.');
      return fn();
    });
  }

  // A project's roadmap for the screen: item statuses derived from their runs (#112), each running
  // item with `waiting` (at a human gate), and each item with a run its progress (#194, `run`: the
  // trail, groups, state and the typical step times of its workflow's past runs, for the card's ring).
  // A paused roadmap shows what the scheduler will settle (#237: a stage run on its own that finished
  // while paused, e.g. after an edit of the file the scheduler has not seen, shows "Stage N done").
  // `issues`: the backlog's issues when the caller has read them already (the Backlog, #389)
  function roadmapView(projectId, list = [], issues = null) {
    // #384: each run read once per draw (an item's run, its resume chain, its earlier runs)
    const found = new Map();
    const find = (runId) => (found.has(runId) ? found.get(runId) : found.set(runId, findRun(runId)).get(runId));
    const runOfItem = (runId) => roadmapRun(runId, find);
    skipFixedSecurity(projectId);
    const read = roadmaps.readRoadmap(ctx.ws.backlog, path.basename(String(projectId)));
    const stored = { ...read, stages: read.stages.map((s) => ({ ...s, items: s.items.map((x) => resumedItem(x, find)) })) };
    const roadmap = stored.state === 'paused' ? roadmaps.advance(stored, { runOf: runOfItem, canStart: () => false }).roadmap : roadmaps.withStatus(stored, runOfItem);
    // the backlog's issues: their complexity:n labels scale each item's estimate (#215)
    const known = issues || backlog.readBacklog(ctx.ws.backlog, path.basename(String(projectId)))?.issues || [];
    // #381: why each planned item waits (links, cycles, shared files), as the scheduler sees it, for the card
    markWaits(roadmap, { open: openIssues({ issues: known }) });
    const byId = new Map(list.map((r) => [r.runId, r]));
    // a run the caller did not list (roadmap:get lists none): its index row
    const runOf = (runId) => byId.get(runId) || find(runId);
    // #384: the item's earlier runs, oldest first, with their status
    const runHistory = (x) => RoadmapModel.earlierRuns(x).map((id) => ({ runId: id, status: runOf(id)?.status || null }));
    // past runs of the same workflow file, simulated with simulated and real with real
    const history = new Map();
    const typical = (file, mock) => {
      const key = `${file}|${!!mock}`;
      if (!history.has(key)) history.set(key, RunProgress.typicalStepTimes(list.filter((r) => r.file === file && !!r.mock === !!mock)));
      return history.get(key);
    };
    const runView = (x) => {
      const r = runOf(x.runId);
      if (!r) return null;
      const live = ctx.active.get(x.runId);
      const progress = live?.trail?.steps || r.progress || [];
      // a run read from disk that waits at a gate (its trail's last step), when no live process says so
      const waiting = !!r.waiting || (r.status === 'running' && progress.at(-1)?.status === 'waiting');
      const { times, runs: count } = typical(r.file, r.mock);
      // gate: the "What happened" line of the gate a live run waits at (#213), for the waiting badge
      const gate = live?.pendingGates?.()[0]?.brief?.headline || null;
      // #395: the gate the run waits at (live, or interrupted there by a closed app), by its step's name
      const atGate = gateOf(x.runId, find);
      return {
        status: r.status, mock: !!r.mock, startedAt: r.startedAt || null, finishedAt: r.finishedAt || null, waiting, gate, atGate,
        progress, groups: r.groups || [], agentNames: r.agentNames || null, stepNames: r.stepNames || null, workflow: r.workflow || null, error: r.error || null,
        stepTimes: times, history: count,
        // #645: it waits for its turn to test on this computer: { holder, place, ahead } (engine/suite-slot.js)
        suiteWait: live?.suiteWait || null,
        tested: r.tested || null, // #71: 'no tests' / 'not green' (#396)
        // #614: the commit the run merged (the card's Merge station is done with it); #797: or its PR did
        mergedCommit: r.localMerge?.commit || r.outputs?.merged_commit || x.mergedCommit || null,
      };
    };
    // #133: each workflow's declared inputs, loaded once per draw, the repository's workflows read once
    // (projectWorkflowFiles: its git calls); null when it cannot be loaded: nothing marked
    const defs = new Map();
    let fileOf = null;
    const defsOf = (file) => {
      if (!defs.has(file)) {
        try {
          fileOf = fileOf || ctx.projectWorkflowFiles(path.basename(String(projectId)));
          defs.set(file, loadWorkflow(fileOf(file)).inputs || {});
        } catch { defs.set(file, null); }
      }
      return defs.get(file);
    };
    const prices = workspace.readSettings(ctx.ws).prices || {};
    const folder = projectFolder(projectId); // #702: the project's folder, once, for sdlcOf
    return costEstimate.withEstimates({
      ...roadmap,
      // #128: why the next real start waits for memory, while the roadmap runs (null otherwise)
      memoryHold: (roadmap.state === 'running' && memoryHolds.get(path.basename(String(projectId)))) || null,
      // #640: small work that meets nothing at work while an item waits (null: no lane is free)
      // with their runs (linkRuns: an issue a run works on is never offered): the caller's list, else the live runs
      freeLane: freeLane(roadmap, { issues: backlog.linkRuns(known, list.length ? list : liveRuns(projectId)) }),
      stages: roadmap.stages.map((s) => ({
        ...s,
        // #368: the stage's pause line ({ state: 'pausing' | 'paused', ... }), on the stage it paused at
        pause: stagePause(roadmap, s),
        items: s.items.map((x) => {
          const run = x.runId ? runView(x) : null;
          const waiting = x.status === 'running' && (byId.get(x.runId)?.waiting || run?.waiting);
          const earlier = runHistory(x);
          // #807: the branch and PR a stacked item builds on, for its card (none once the parent merged)
          const stack = x.stacksOn && !RoadmapModel.isFinished(x) ? roadmaps.stackBase(roadmap, x.id, { runOf: parentRun }) : null;
          const stackedOn = stack?.branch && !stack.parentMerged ? { stackedOn: { branch: stack.branch, prNumber: stack.prNumber, prUrl: stack.prUrl } } : {};
          // #807: the effective run mode of an item waiting for its merge (the project's runDefaults too), for its notice
          const mode = x.status === 'waiting_merge' ? { effectiveMode: itemMode(projectId, x) } : {};
          // #702: the work item (docs/work/<item>/) and its plan's status, for Start Test on a built plan
          const sdlc = sdlcOf(folder, x);
          // #133: what the item's start would refuse of its inputs, shown before it starts
          const refused = ['planned', 'failed'].includes(x.status) && x.inputs && x.workflow ? inputErrors(x.inputs, defsOf(x.workflow)) : [];
          return { ...x, ...(waiting ? { waiting: true } : {}), ...(run ? { run } : {}), ...(run?.tested ? { tested: run.tested } : {}), ...(earlier.length ? { runHistory: earlier } : {}), ...stackedOn, ...mode, ...(sdlc ? { sdlc } : {}), ...(refused.length ? { inputErrors: refused } : {}) };
        }),
      })),
    }, list, { issues: known, prices });
  }

  // #702: a roadmap item's work item: its `inputs.item`, else the docs/work/<item>/plan.md its body or its
  // issues name (chain-model planItem); `status` is plan.md's (DocModel.planStatus: `built` when its
  // Progress is N of N); `testRunning`: its Test run (`testRunId`) is still alive, else Start Test is
  // offered again (after a rejected Test). Null when the item names no work item or the project has no
  // folder (`folder`: the project's, resolved once per roadmap by projectFolder).
  const projectRecord = (projectId) => projects.listProjects(ctx.ws.projects).find((p) => p.id === path.basename(String(projectId))) || null;
  const projectFolder = (projectId) => projectRecord(projectId)?.folder || null;
  function sdlcOf(folder, x) {
    const texts = [x.body, ...(x.issues || []).map((i) => (i && typeof i === 'object' ? `${i.title || ''}\n${i.body || ''}` : ''))];
    const asked = x.inputs?.item || texts.map(chain.planItem).find(Boolean);
    if (!asked || !DocModel.isItemName(asked) || !folder) return null;
    const item = workItemFolder(folder, asked); // #182 an issue filed before the rename names the old id
    const testRunning = !!(x.testRunId && ctx.runAlive(x.testRunId));
    let text = '';
    try { text = fs.readFileSync(path.join(folder, 'docs', 'work', item, 'plan.md'), 'utf8'); } catch { return { item, status: null, testRunning }; }
    return { item, status: DocModel.planStatus(text) || null, testRunning };
  }

  // #702: the issues a Test run checks (their @visual baselines, #696; the ui_review's list): the roadmap
  // item's own, else the `#n` of the plan's Progress rows (owner/repo from the item's issue URL when it has one)
  function testIssues(folder, x, item) {
    const own = (x.issues || []).map((i) => (i && typeof i === 'object' ? i.url || i.number : i)).filter(Boolean);
    if (x.url) own.unshift(x.url);
    if (own.length) return [...new Set(own.map(String))];
    let text = '';
    try { text = fs.readFileSync(path.join(folder, 'docs', 'work', item, 'plan.md'), 'utf8'); } catch { return []; }
    const numbers = DocModel.progressRows(text).flatMap((r) => [...String(r.cells[0]).matchAll(/#(\d+)\b/g)].map((m) => m[1]));
    return [...new Set(numbers)].map((n) => `#${n}`);
  }

  // #702 Start Test (the Roadmap's button on a built work item): starts sdlc-test.yaml on the item, never by
  // itself; the run's id is kept on the item (`testRunId`) for its card. Refused unless the plan is built.
  // #579: on the item's base, else the branch the project works on (projectBaseBranch); refused when neither is known.
  async function startTest(projectId, itemId) {
    const id = path.basename(String(projectId));
    const x = roadmaps.findItem(roadmaps.readRoadmap(ctx.ws.backlog, id), String(itemId));
    if (!x) throw clientError(`Roadmap item ${itemId} not found.`);
    const project = projectRecord(id);
    const folder = project?.folder || null;
    const sdlc = sdlcOf(folder, x);
    if (sdlc?.status !== 'built') throw clientError(`Start Test needs a built plan: every Progress row of docs/work/${sdlc?.item || '<item>'}/plan.md done.`);
    if (sdlc.testRunning) return { runId: x.testRunId };
    const base = x.inputs?.base_branch || x.inputs?.base || await projectBaseBranch(project);
    if (!base) throw clientError(noBaseBranch(project));
    const issues = testIssues(folder, x, sdlc.item);
    const inputs = { project_path: folder, base_branch: base, item: sdlc.item, ...(issues.length ? { issues } : {}) };
    const started = await ctx.startWorkflowRun({ file: 'sdlc-test.yaml', inputs, mock: !!x.mock, projectId: id });
    const runId = started?.runId || null;
    if (runId) {
      roadmaps.updateRoadmap(ctx.ws.backlog, id, (r) => {
        const it = roadmaps.findItem(r, x.id);
        if (it) it.testRunId = runId;
        return r;
      });
    }
    return { runId };
  }

  // #384: an item whose run was resumed (#250) shows the run that resumed it (the latest of the chain),
  // the earlier ones in its `runs`, also when its file still names the earlier run (adoptResumed, #100,
  // records it when the resume starts); a done or skipped item keeps its run, a parked one (#395) follows it
  const findRun = (runId) => once(`run ${runId}`, () => runs.findRun(ctx.ws.runs, runId));
  function resumedItem(x, find = findRun) {
    if (!x.runId || (RoadmapModel.isFinished(x) && x.status !== 'parked')) return x;
    const chain = [];
    while (chain.length < 20) {
      const next = find(chain.at(-1) || x.runId)?.resumedBy?.runId;
      if (!next || next === x.runId || chain.includes(next)) break;
      chain.push(next);
    }
    return chain.length ? { ...x, runId: chain.at(-1), runs: [...new Set([...(x.runs || []), x.runId, ...chain])], error: null } : x;
  }

  // #206: whether the budget cap stops this start: the roadmap pauses with the stage's estimate
  // (its items not started yet) and the owner is notified (Raise for today / Resume anyway on the roadmap).
  function budgetStop(projectId, item, roadmap) {
    const settings = workspace.readSettings(ctx.ws);
    const caps = budget.budgetSettings(settings);
    if (!budget.hasCaps(caps)) return false;
    const list = runs.listRuns(ctx.ws.runs);
    const issues = backlog.readBacklog(ctx.ws.backlog, path.basename(String(projectId)))?.issues || [];
    const estimate = (x) => costEstimate.estimateItem(x, list, { issues, prices: settings.prices || {} });
    const next = estimate(item);
    // #143: the start's estimate in both units (a token cap reads the tokens)
    const block = ctx.budgetBlock(roadmap, { usd: next?.usd || 0, tokens: next?.tokens || 0 });
    if (!block) return false;
    const stage = roadmap.stages.find((s) => s.items.some((x) => x.id === item.id));
    const planned = (stage?.items || []).filter((x) => x.status === 'planned' && !x.runId).map((x) => estimate(x));
    const sum = (field) => {
      const known = planned.map((e) => e?.[field]).filter((v) => v != null);
      return known.length ? known.reduce((a, v) => a + v, 0) : null;
    };
    const stageUsd = sum('usd') != null ? Math.round(sum('usd') * 100) / 100 : null;
    const stageTokens = sum('tokens');
    const message = budget.pauseMessage(block, { usd: stageUsd, tokens: stageTokens });
    roadmaps.budgetPause(ctx.ws.backlog, projectId, { period: block.period, unit: block.unit, spentUsd: block.spentUsd, limitUsd: block.limitUsd, nextUsd: block.nextUsd, stageUsd, ...(block.unit === 'tokens' ? { spentTokens: block.spentTokens, limitTokens: block.limitTokens, nextTokens: block.nextTokens, stageTokens } : {}), at: new Date().toISOString() }, message);
    ctx.notify({ kind: 'run', event: 'failed', title: 'Budget reached', body: message.slice(0, 180), target: { view: 'roadmap', projectId } }, { projectId });
    return true;
  }

  // #797 `readPrs: false` (a workspace that opens): the roadmaps settle on what is known, their starts
  // never wait for gh (30 s a read); the Roadmap's opening reads the PRs, and so does any later dispatch
  async function dispatchNow({ readPrs = true } = {}) {
    if (!ctx.ws) return;
    if (roadmapBusy) { roadmapAgain = true; return; }
    roadmapBusy = true;
    let read = readPrs;
    try {
      do {
        roadmapAgain = false;
        for (const projectId of roadmaps.roadmapProjects(ctx.ws.backlog)) {
          try {
            await whenRoadmapRead(projectId, () => {}); // #975: before anything below reads the roadmap
            // before advanceRoadmap reads the roadmap: an edit made during the read is never overwritten
            if (read && roadmaps.readRoadmap(ctx.ws.backlog, projectId).state !== 'planned') await refreshWaitingPrs(projectId);
            skipFixedSecurity(projectId);
            // #640: the planned items' files against the base as it is now (a merge may have moved them), a planned roadmap too
            await fileCheck.checkRoadmap(projectId, roadmapRun);
            await advanceRoadmap(projectId);
          } catch (e) { console.error('roadmap:', projectId, e); }
        }
        read = true;
      } while (roadmapAgain);
    } finally {
      roadmapBusy = false;
    }
  }

  // The state of a roadmap item's run: live (a gate keeps it open), else what it recorded; merged =
  // a local merge, a PR/MR merge action, or a simulation that succeeded (simulations never merge);
  // a run of a workflow that never merges (`metadata.merges: false`, e.g. backlog-refresh, #161)
  // counts as merged when it succeeds.
  // #797: any other run that succeeded with a PR is a person's to merge on the platform: `pr` with what
  // the cache last read (never read here: this runs on every draw), merged or `prClosed` as it says.
  function roadmapRun(runId, find = findRun) {
    const live = runId && ctx.active.get(runId);
    // #640: what the run changed, as the last dispatch read it (fileCheck.changedOf: never git here)
    if (live) return { status: 'running', waiting: live.approvals.size > 0, ...mergeGateOf(runId, find, live), ...fileCheck.changedOf(runId) };
    // its index row when current (#389: no events.jsonl parsed per item and per read)
    const r = runId ? find(runId) : null;
    if (!r) return null;
    if (['pending', 'running'].includes(r.status)) return { status: r.status, error: r.error, merged: false, ...mergeGateOf(runId, find, null, r), ...fileCheck.changedOf(runId) };
    const merged = r.status === 'success' && (r.mock || !!r.localMerge || roadmaps.mergedPullRequest(r.runDir) || neverMerges(r.file, r.projectId));
    // #548: a partial run's missing tasks reach its item (roadmap-status.js)
    if (r.status === 'partial') return { status: r.status, error: r.error, merged, missingTasks: r.missingTasks || [] };
    if (merged || r.status !== 'success' || !r.pr) return { status: r.status, error: r.error, merged };
    const pr = endedRunPr(r);
    return { status: r.status, error: r.error, merged: pr.state === 'merged', mergedCommit: pr.mergedCommit, prClosed: pr.state === 'closed', pr };
  }

  // #797: the PR of a run that ended, as last read; one the project cannot place (a number, no repository) can never be read
  function endedRunPr(r) {
    const pr = r.pr.url ? r.pr : runPr.prOnProject(r.pr, projectOf(r.projectId));
    return pr.url ? ctx.withPrState(pr, r.mock) : { ...pr, state: 'unknown', detail: 'could not read the PR: the project has no repository to find it on', checkedAt: null };
  }
  const projectOf = (projectId) => { try { return projects.readProject(ctx.ws.projects, projectId); } catch { return null; } };

  // #807: a run that waits at its PR's review gate (pr_review: live, or another app's run read from disk)
  // waits for that merge → { atMergeGate, pr } (the item is waiting_merge); a PR seen merged or closed: {}.
  // A live stacked run whose checks passed and that follows its parent's PR until it merges (stackHold,
  // transitions.js holdForStackParent) waits for its own PR's merge too: the next stage may stack on it.
  // #809: so does a run in its PR monitor (pr_monitor, live: `prMonitor`), with the monitor's last card
  // (ci, review, conflicts, comments, result, error) on its PR; pr_review stays for the runs before it
  function mergeGateOf(runId, find, live, /** @type {Record<string, any> | null} */ row = null) {
    const last = row?.progress?.at(-1);
    const atGate = live ? !!live.stackHold || !!live.prMonitor || (live.pendingGates?.() || []).some((g) => g.step_id === 'pr_review')
      : last?.step === 'pr_monitor' || (last?.status === 'waiting' && last.step === 'pr_review');
    const r = atGate ? row || find(runId) : null;
    if (!r?.pr) return {};
    const pr = endedRunPr(r);
    if (runPr.prEnded(pr.state)) return {};
    // a run this app does not run (another app's, read from disk): its last pr.monitor event (runs.js prMonitor)
    const card = live ? live.prMonitorCard : r.prMonitor;
    const error = live ? live.prMonitorError : r.prMonitor?.error;
    // #810: the last merge and close from the app that did not land (live: the run's; from disk: the last read's
    // merge_error / close_error)
    const mergeError = live ? live.prMergeError : r.prMonitor?.merge_error;
    const closeError = live ? live.prCloseError : r.prMonitor?.close_error;
    return { atMergeGate: true, pr: card ? { ...pr, ...monitorCardOf(card, error, { mergeError, closeError }) } : pr };
  }
  // #809: the engine's card (pr.monitor's fields) on a roadmap item's PR, with why its last read failed;
  // #810: with its merge choices (Merge, Merge ignoring protection, Close) and a failed merge's or close's message;
  // #524: with the run's auto-merge state (`autoMerge`: a merge about to land holds the next stage, roadmap-stack.js)
  const monitorCardOf = (c, error, /** @type {{ mergeError?: any, closeError?: any }} */ { mergeError, closeError } = {}) => ({
    ci: c.ci, review: c.review, conflicts: c.conflicts, comments: c.comments, result: c.result, checkedAt: c.checked_at || null, error: error || null,
    mergeOptions: c.merge_options || null, ...(mergeError ? { mergeError } : {}), ...(closeError ? { closeError } : {}),
    ...(c.auto_merge ? { autoMerge: c.auto_merge } : {}),
  });

  // #797: reads the PRs a project's items wait for (`maxAgeMs`: 0 reads them again, else the cache's 5
  // minutes keep it from polling) → the PRs read. A failed read comes back `unknown`, never an error.
  // A read that changes what a card says pushes backlog:changed: no file changes with it, and nothing
  // else redraws the screen when no run is active (a failed read says why at once)
  async function refreshWaitingPrs(projectId, options) {
    const id = path.basename(String(projectId));
    const items = roadmaps.withStatus(roadmaps.readRoadmap(ctx.ws.backlog, id), roadmapRun).stages.flatMap((s) => s.items).filter((x) => x.pr);
    const prs = await Promise.all(items.map((x) => ctx.refreshPr(x.pr, options)));
    const changed = prs.some((pr, n) => pr.state !== items[n].pr.state || pr.detail !== items[n].pr.detail);
    if (changed) ctx.events?.emit('backlog:changed', { projectId: id, file: 'roadmap', watching: !!ctx.backlogWatching?.() });
    return prs;
  }

  // #797: a sync reads the waiting PRs fresh (a merge done a minute ago counts), then the roadmap goes on; #618: also when it `changed` a planned item's text
  async function syncWaitingPrs(projectId, { changed = false } = {}) {
    if ((await refreshWaitingPrs(projectId, { maxAgeMs: 0 })).length || changed) await dispatchRoadmaps();
  }

  // #797: opening the Roadmap reads them in the background, and only a PR that ended moves the roadmap
  function checkWaitingPrs(projectId) {
    refreshWaitingPrs(projectId)
      .then((prs) => (prs.some((pr) => runPr.prEnded(pr.state)) ? dispatchRoadmaps() : null))
      .catch((e) => console.error('roadmap PRs:', projectId, e.message));
  }

  // #395: roadmapRun, with `waiting` and `gate` (the step's name) when the run waits at a human gate:
  // live, or interrupted there (a closed app; its trail's last step waits), so Move on can park it
  function gateRun(runId, find = findRun) {
    const base = roadmapRun(runId, find);
    const gate = base && gateOf(runId, find);
    return gate ? { ...base, waiting: true, gate } : base;
  }
  // the name of the human gate a run waits at, or null (cheap: no events.jsonl read, #389)
  function gateOf(runId, find = findRun) {
    const live = runId && ctx.active.get(runId);
    if (live) {
      const open = live.pendingGates?.()[0];
      return open ? live.displayNames?.().steps?.[open.step_id] || open.step_id : null;
    }
    const r = runId ? find(runId) : null;
    const last = r?.status === 'interrupted' ? r.progress?.at(-1) : null;
    if (last?.status !== 'waiting') return null;
    const step = last.step || '';
    return r.stepNames?.[step] || step || 'its gate';
  }

  // #395 Move on: the item parked, or the stage's items at a gate parked and its planned ones skipped
  // (refused while a turn of the stage runs); the runs keep waiting at their gates, then the next stage starts
  async function parkItem({ projectId, itemId }) {
    const id = path.basename(String(projectId));
    try {
      roadmaps.itemAction(ctx.ws.backlog, id, String(itemId), 'park', { alive: ctx.runAlive, runOf: (runId) => gateRun(runId) });
    } catch (e) { throw clientError(e.message); }
    await dispatchRoadmaps();
  }
  async function parkStage({ projectId, stageId }) {
    const id = path.basename(String(projectId));
    try {
      roadmaps.parkStage(ctx.ws.backlog, id, String(stageId), { runOf: (runId) => gateRun(runId) });
    } catch (e) { throw clientError(e.message); }
    await dispatchRoadmaps();
  }

  // #395: whether a run is a parked item's (the roadmap moved on past it): while it waits at its gate
  // it holds no run slot (areas/runs.js slotProblem), so the next stage can start.
  // #807: so does the run of an item the roadmap went past at its PR's review gate: Move on of the
  // merge-wait notice skips it (a skipped item keeps a live run only there), Stack stacks the next stage on it.
  // A stacked run that only follows its parent's PR (stackHold) holds none either: it may wait for days,
  // nor does a run in its PR monitor (#809, prMonitor: no agent, it waits for a person's merge)
  function parkedRun(runId, projectId) {
    if (!ctx.ws || !runId || !projectId) return false;
    const live = ctx.active.get(runId);
    if (live?.stackHold || live?.prMonitor) return true;
    try {
      const r = roadmaps.readRoadmap(ctx.ws.backlog, path.basename(String(projectId)));
      const items = r.stages.flatMap((s) => s.items);
      const stackedOn = new Set(items.map((x) => x.stacksOn).filter(Boolean));
      return items.some((x) => x.runId === runId && (['parked', 'skipped'].includes(x.status) || stackedOn.has(x.id)));
    } catch { return false; }
  }

  // #738: a parent item's run for dependencyBase → { branch (develop's output), merged, prNumber, prUrl } or null.
  // #807 (#389: no events.jsonl parsed per item and per read): the PR from the run's index row, the
  // branch read from its events once and kept by run id (a run's branch never changes once known)
  const parentBranches = new Map();
  function parentRun(runId) {
    const r = runId ? findRun(runId) : null;
    if (!r?.runDir) return null;
    if (!parentBranches.has(runId)) {
      let events = [];
      try { events = runs.runEvents(r.runDir); } catch { /* no events: no branch */ }
      const branch = events.filter((e) => e.type === 'step.finished' && typeof e.output?.branch === 'string' && e.output.branch.trim()).at(-1)?.output.branch.trim() || null;
      if (branch) parentBranches.set(runId, branch);
      else return { branch: null, merged: !!roadmapRun(runId)?.merged, prNumber: r.pr?.number || null, prUrl: r.pr?.url || null };
    }
    return { branch: parentBranches.get(runId), merged: !!roadmapRun(runId)?.merged, prNumber: r.pr?.number || null, prUrl: r.pr?.url || null };
  }

  // #738 split implementations in a Fork + PR run: a dependent item starts from its parent's branch on
  // the fork while the parent is not merged (inputs.parent_branch), from the synced base once it is; with
  // the project's dependentPr 'depends-on' its PR says "Depends on #<parent's PR>" (inputs.depends_on),
  // else (wait and rebase) its ci step waits for the parent's PR to merge (inputs.parent_pr, wait.parent)
  function dependencyInputs(roadmap, item, inputs, wf, project) {
    if (!item.dependsOn || inputs.mode !== 'fork' || !wf.inputs?.parent_branch) return {};
    const dep = roadmaps.dependencyBase(roadmap, item.id, { runOf: parentRun, policy: project.fork?.dependentPr });
    if (!dep) return {};
    return {
      ...(dep.branch && !dep.parentMerged ? { parent_branch: dep.branch } : {}),
      ...(dep.prNote && !dep.parentMerged && wf.inputs?.depends_on ? { depends_on: dep.prNote.replace(/^Depends on /, '') } : {}),
      ...(dep.parentPr && wf.inputs?.parent_pr ? { parent_pr: dep.parentPr } : {}),
    };
  }

  // #807 Stack: an item stacked on a stage that waits for its merge starts from that stage's branch and opens
  // its PR against it (inputs.parent_branch / parent_pr); a parent merged meanwhile is part of the base already
  function stackInputs(roadmap, item, inputs, wf) {
    if (!item.stacksOn || inputs.mode === 'fork' || inputs.mode === 'local' || !wf.inputs?.parent_branch) return {};
    const base = roadmaps.stackBase(roadmap, item.id, { runOf: parentRun });
    if (!base?.branch || base.parentMerged) return {};
    return { parent_branch: base.branch, ...(base.prUrl && wf.inputs?.parent_pr ? { parent_pr: base.prUrl } : {}) };
  }

  // #807: an item's effective run mode, as its start resolves it (its inputs, the workflow's default, the
  // project's runDefaults): Stack is refused in Fork + PR mode also when the item's inputs do not say it
  const workflowOf = (projectId, file) => once(`workflow ${file} of ${projectId}`, () => loadWorkflow(ctx.projectWorkflowFile(projectId, file)));
  function itemMode(projectId, item) {
    try {
      const project = projects.readProject(ctx.ws.projects, path.basename(String(projectId)));
      const wf = workflowOf(project.id, item.workflow);
      return String(itemInputs(item, wf, project, null, { atStart: false }).mode || '');
    } catch { return String(item?.inputs?.mode || ''); }
  }

  // #357: the inputs only the roadmap sets on an item's run (a stacked or dependent item's parent)
  const ROADMAP_ONLY_INPUTS = ['parent_branch', 'parent_pr', 'depends_on'];

  // an item's run inputs: its saved inputs over the project's run defaults (backlog.runInputs), then the project's
  // workflow parameters of the file's kind (#267, the item's own saved values win); `notices` gets their log line;
  // #579 `atStart`: the branch the project works on read (runStartDefaults), not for a status read (itemMode)
  /** @param {any[] | null} [notices] */
  function itemInputs(item, wf, project, notices = null, { atStart = true } = {}) {
    // #357: parent_branch / parent_pr / depends_on are the roadmap's to set at the start (stackInputs,
    // dependencyInputs): a value saved on the item (the assign dialog keeps every form field) is dropped
    const saved = { ...(item.inputs || {}) };
    for (const k of ROADMAP_ONLY_INPUTS) delete saved[k];
    const own = { ...item, inputs: saved };
    const defaults = atStart ? seedRuns.runStartDefaults(ctx, project) : seedRuns.runDefaultsNow(ctx, project);
    const inputs = backlog.runInputs(own, wf, project.folder, defaults);
    return seedRuns.withProjectParams(ctx, { file: item.workflow, inputs, projectId: project.id, run: saved, notices });
  }

  function neverMerges(file, projectId) {
    if (!file) return false;
    try { return workflowOf(projectId, file).metadata?.merges === false; } catch { return false; }
  }

  // An item that reads its issues from the platform at its start (#168): a real item of a project with a
  // repository, none of whose issues is local (#35: the local backlog, also once a repository was added).
  // #207: a local issue by its own identity (the item's copies are marked on read, roadmap-issues.js withLocalCopies),
  // never by a number the platform's issue or PR may share
  function platformReader(project, mockOf) {
    return (item) => !mockOf(item) && !!project?.repo && !backlog.itemIssues(item).some(RoadmapModel.isLocalRef);
  }

  // #128: a real start held for memory leaves its reason on the roadmap, with one notification per
  // wait (not one per retry); true when the start waits. `pass` records a hold in this dispatch.
  async function heldForMemory(projectId, pass) {
    const why = await ctx.memoryHold();
    if (!why) return false;
    if (!memoryHolds.has(projectId)) ctx.notify({ kind: 'run', event: 'failed', title: 'Waiting for memory', body: why.slice(0, 180), target: { view: 'roadmap', projectId } }, { projectId });
    memoryHolds.set(projectId, why);
    pass.held = true;
    return true;
  }

  // #128: a dispatch where no real start was held for memory ends the wait (the item started, was
  // removed or disabled, or a slot was taken first): the reason goes, the next wait notifies again
  function endMemoryPass(projectId, pass) {
    if (!pass.held) memoryHolds.delete(projectId);
  }

  // #38: a real start of an item with a simulated local issue throws (the item records it). By issueKey against the
  // local backlog: the item's copy of an issue may not carry the flag. A simulated start (`mock`) is never refused.
  function refuseSimulatedStart(projectId, open, mock) {
    if (mock) return;
    const simulated = new Set((localIssues.readLocalIssues(ctx.ws.backlog, projectId) || []).filter((i) => i.simulated).map((i) => RoadmapModel.issueKey({ ...i, local: true })));
    const refusal = localIssues.simulatedRefusal(open.map((i) => (simulated.has(RoadmapModel.issueKey(i)) ? { ...i, simulated: true } : i)), RoadmapModel.issueLabel);
    if (refusal) throw clientError(`${refusal} Start it as a simulated run, or remove the simulated issues.`);
  }

  // An item left with no issue to start: every issue closed (#168), or every open one claimed by another tool
  // (backlog/claims.js).
  function skipNothingToStart(projectId, item, open) {
    if (!open.length) roadmaps.skipClosed(ctx.ws.backlog, projectId, item.id);
    else roadmaps.skipItem(ctx.ws.backlog, projectId, item.id, 'Every issue is claimed by another tool.', 'every_issue_is_claimed');
  }

  // What advanceRoadmap (and the run queue, #424) gives roadmaps.advance for `projectId`'s roadmap `before`: the
  // backlog cache, whether an item runs simulated (mockOf), whether it reads its issues from the platform, and the
  // closed-issue test (an item whose issues are all closed is skipped, not started)
  function advanceEnv(projectId, before) {
    const cache = backlog.readBacklog(ctx.ws.backlog, projectId);
    // #207: by issueKey ("L-<n>" for a local issue): a closed L-206 never skips the platform's #206, nor the other way round
    const closedKeys = new Set((cache?.issues || []).filter((i) => i.state === 'closed').map(RoadmapModel.issueKey));
    const mockOf = (item) => !!item.mock || !!before.simulated;
    // a missing project fails each start below (the item records the error), not the whole step
    let known = null;
    try { known = projects.readProject(ctx.ws.projects, projectId); } catch { /* reported at the start */ }
    // an item that reads its issues from the platform at its start (#168) is never skipped on the
    // cache's state (an issue reopened since the sync still runs): the fresh read decides below
    const fromPlatform = platformReader(known, mockOf);
    return {
      cache, mockOf, fromPlatform,
      closed: (n, item) => !(item && fromPlatform(item)) && closedKeys.has(n),
      // #381: a dependency outside the roadmap holds only while the backlog knows it open (an unknown one never)
      open: openIssues(cache),
    };
  }

  // The issues read before a start, kept in the item's copy and (#956, read from the platform) in the synced backlog,
  // so a save of the roadmap before the next sync never brings an older text back
  function keepRead(projectId, read, real) {
    roadmaps.refreshCopies(ctx.ws.backlog, projectId, read);
    if (real) backlog.cacheReadIssues(ctx.ws.backlog, projectId, read);
  }

  async function advanceRoadmap(projectId) {
    const { ws } = ctx;
    const before = roadmaps.readRoadmap(ws.backlog, projectId);
    // a planned roadmap has no run to follow; a paused one still refreshes its items from their runs (#112)
    if (before.state === 'planned') return;
    const { cache, mockOf, fromPlatform, closed, open } = advanceEnv(projectId, before);
    const { roadmap, start, refill, release } = roadmaps.advance(before, {
      runOf: roadmapRun, closed, open, canStart: (item) => !ctx.slotProblem({ mock: mockOf(item), projectId }),
    });
    // derived statuses are not stored (roadmaps.persisted): only a stored change is written
    const changed = JSON.stringify({ ...roadmaps.persisted(roadmap), updatedAt: null }) !== JSON.stringify({ ...before, updatedAt: null });
    if (changed) roadmaps.updateRoadmap(ws.backlog, projectId, (cur) => (cur.updatedAt === before.updatedAt ? roadmap : null));
    notifyAdvance(projectId, before, roadmap);
    // #749: a stage that ended in this step (with a real item) starts the base check once, on the
    // base tip; the next stage starts meanwhile (its runs wait for the suite slot)
    checkEndedStages(projectId, before, roadmap, mockOf);
    // #279: a stage that ended may update the app (areas/app-update.js): its cycle paused every
    // roadmap, nothing more starts here
    if (!before.simulated && appUpdateStarted(before, roadmap, mockOf)) return;
    // a live roadmap's last stage ended (#164): the Product Owner adds the next stages (not awaited:
    // its answer takes minutes; the refill dispatches the roadmap again)
    if (refill) ctx.refillRoadmap(projectId);
    // a cut line (#260): the release run starts and everything after the line waits for it; a line
    // whose release shipped meanwhile lets the next stage start in the same dispatch
    if (release && await ctx.roadmapRelease(projectId, roadmap, release)) roadmapAgain = true;
    const basesChecked = new Map(); // #805: a stage's items on one base fetch once
    const memoryPass = { held: false };
    // #640: the items at work, and the ones this step starts (with their run, #1035: what it changed is read), for each start's last look
    const atWork = roadmap.stages.flatMap((s) => s.items).filter((x) => x.status === 'running');
    const startedNow = [];
    for (const item of start) {
      // a slot may have been taken by the previous start
      if (ctx.slotProblem({ mock: mockOf(item), projectId })) break;
      // #206: the budget cap stops a real start whose estimate would pass it (never a run in progress
      // nor a gate): the roadmap pauses with the next stage's estimate, the owner raises or resumes
      if (!mockOf(item) && budgetStop(projectId, item, roadmap)) break;
      // #276: low memory holds a real start (not an error of the item): a timer dispatches again once it recovers
      if (!mockOf(item) && await heldForMemory(projectId, memoryPass)) break;
      try {
        const project = projects.readProject(ws.projects, projectId);
        const wf = loadWorkflow(ctx.projectWorkflowFile(projectId, item.workflow));
        // the platform is the source of truth (#168): the issues are read again now, the task is built
        // from what was read and the item's copy updated (a simulation reads the synced cache only)
        const platform = backlog.platformOf(project, cache?.platform || workspace.readSettings(ws).backlogPlatform);
        const { issues: read, warnings } = await backlog.freshIssues({ item, platform, repo: project.repo, cache, fromPlatform: fromPlatform(item) });
        keepRead(projectId, read, fromPlatform(item));
        // a closed issue of a group is left out; the others start. A shared pool (backlog/claims.js): an issue
        // another claim took since the item was planned is left out too
        const open = read.filter((i) => i.state !== 'closed');
        const claims = claimsOf.claimSettings(workspace.readSettings(ws));
        const { keep: claimable, warnings: claimWarnings } = claimsOf.claimableIssues(open, claims);
        if (!claimable.length) {
          skipNothingToStart(projectId, item, open);
          // its slot is free again: the next step starts the following item (or the next stage)
          roadmapAgain = true;
          continue;
        }
        warnings.push(...claimWarnings);
        if (await refreshHold({ projectId, project, platform, item, open: claimable, roadmap, mock: mockOf(item), warnings })) continue;
        // #640: the last look: the item's files (its issues just read) against the base now and what is at work
        const hold = await fileCheck.startHold(projectId, { ...item, issues: claimable }, [...atWork, ...startedNow]);
        if (hold) { console.log(`roadmap: ${projectId} item ${item.id} does not start: ${hold}`); continue; }
        refuseSimulatedStart(projectId, claimable, mockOf(item));
        // the ones that start are claimed (our label, the account as assignee) BEFORE the run starts
        await claimsOf.claimForStart({
          issues: claimable, claims, mock: mockOf(item), fromPlatform: fromPlatform(item), platform, repo: project.repo, exec: execCli,
        });
        const taken = [];
        const inputs = itemInputs(backlog.withIssuesRead(item, claimable), wf, project, taken);
        const baseNotices = await localBaseNotices({ file: item.workflow, inputs, project, mock: mockOf(item) }, basesChecked);
        const started = await ctx.startWorkflowRun({
          file: item.workflow, inputs: { ...inputs, ...dependencyInputs(roadmap, item, inputs, wf, project), ...stackInputs(roadmap, item, inputs, wf) }, mock: mockOf(item),
          projectId, issues: backlog.recordedIssues(claimable), notices: [...warnings.map((message) => ({ level: 'warn', message })), ...baseNotices, ...taken],
          issueTasks: Object.fromEntries(claimable.filter((issue) => typeof issue.body === 'string')
            .map((issue) => [RoadmapModel.issueKey(issue), parentTasks(issue.body).map(({ n, text }) => ({ n, text }))])),
          allowKeptWork: keptWorkAllowed.has(`${projectId}:${item.id}`),
          then: item.then || null,
          agentOverrides: item.agentOverrides || null,
        });
        keptWorkAllowed.delete(`${projectId}:${item.id}`);
        roadmaps.markStarted(ws.backlog, projectId, item.id, { runId: started.runId });
        startedNow.push({ ...item, issues: claimable, status: 'running', runId: started.runId });
      } catch (e) {
        // #527: a base-health fix item whose issue a live run works on is skipped, the roadmap goes on
        if (item.source === 'base-health' && e.runId) {
          roadmaps.skipItem(ws.backlog, projectId, item.id, e.message);
          console.log(`roadmap: base-health item ${item.id} skipped: ${e.message}`);
          roadmapAgain = true;
          continue;
        }
        roadmaps.markStarted(ws.backlog, projectId, item.id, { error: e.message });
        ctx.notify({ kind: 'run', event: 'failed', title: 'Roadmap paused', body: `Could not start an item: ${e.message}`.slice(0, 180) });
        break;
      }
    }
    endMemoryPass(projectId, memoryPass);
    if (basesChecked.size) baseChoices.delete(projectId);
  }

  // #805: what an item's run logs about its local base, with nobody to ask: the choice of the Start that
  // led here, else the project's decision, else it goes on from the base as it is
  async function localBaseNotices({ file, inputs, project, mock }, checked) {
    const target = ctx.localRunTarget({ file, inputs, projectId: project.id });
    if (!target) return [];
    const key = `${target.repo}|${target.base}|${mock}`;
    const chosen = baseChoices.get(project.id);
    const choice = chosen?.choice ?? project.runDefaults?.base_behind ?? 'continue';
    if (!checked.has(key)) checked.set(key, chosen?.updated?.get(`${target.repo}|${target.base}`) ?? ctx.prepareLocalBase({ target, choice, mock }));
    return (await checked.get(key)).notices;
  }

  // #805: the local bases of the items a person's Start would start now, by repository and base
  function startBases(project, r, stage) {
    const targets = new Map();
    for (const item of roadmaps.itemsToStart(r, { stage, runOf: roadmapRun })) {
      let target = null;
      try {
        const wf = loadWorkflow(ctx.projectWorkflowFile(project.id, item.workflow));
        target = ctx.localRunTarget({ file: item.workflow, inputs: itemInputs(item, wf, project), projectId: project.id });
      } catch { /* the item's start reports it */ }
      if (target) targets.set(`${target.repo}|${target.base}`, target);
    }
    return targets;
  }

  // #805: the question of a person's Start ({ confirm, baseCheck }) about the local bases of the items it would
  // start now, or null: the project states its decision, or no base is behind. Nothing moves, nothing starts.
  async function baseQuestion(id, r, { simulated, stage }) {
    const project = projectOf(id);
    if (!project || project.runDefaults?.base_behind) return null;
    for (const target of startBases(project, r, stage).values()) {
      const answer = await ctx.prepareLocalBase({ target, ask: true, mock: simulated });
      if (answer.confirm) return answer;
    }
    return null;
  }

  // #805: a person's "Update the base first", before anything starts: a refusal is their screen's error
  // (prepareLocalBase throws). → what each base's first run logs (localBaseNotices)
  async function updateBases(id, r, { simulated, stage }) {
    const project = projectOf(id);
    const updated = new Map();
    if (!project) return updated;
    for (const [key, target] of startBases(project, r, stage)) updated.set(key, await ctx.prepareLocalBase({ target, choice: 'update', ask: true, mock: simulated }));
    return updated;
  }

  // The owner's notice of a roadmap step that paused or finished the roadmap
  function notifyAdvance(projectId, before, roadmap) {
    if (before.state !== 'running') return;
    // a stage run on its own (#141) that finished pauses the roadmap without a failure
    if (roadmap.state === 'paused' && before.scope && !roadmap.scope && !roadmap.pausedBy) {
      ctx.notify({ kind: 'run', event: 'succeeded', title: 'Roadmap stage done', body: String(roadmap.error || '').slice(0, 180) });
    } else if (roadmap.state === 'paused') {
      ctx.notify({ kind: 'run', event: 'failed', title: 'Roadmap paused', body: String(roadmap.error || '').slice(0, 180) });
    }
    if (roadmap.state === 'done') {
      // #284: a disabled stage with work left was skipped, not done: the notice says so
      const off = roadmap.stages.filter((s) => s.disabled && RoadmapModel.hasUnfinished(s)).length;
      // #417: in the interface language, naming the project, opening its Roadmap
      ctx.notify(notifier.roadmapFinishedNotice({ project: { id: projectId, name: projectOf(projectId)?.name || projectId }, off }), { projectId });
    }
  }

  // The stage that ended in this step (with a real item), as the event of the app update's trigger
  // (the only one since #285); true when its cycle started.
  function appUpdateStarted(before, roadmap, mockOf) {
    const at = RoadmapModel.currentStage(before);
    const stage = at >= 0 ? roadmap.stages.find((s) => s.id === before.stages[at].id) : null;
    return !!stage && stage.items.some((x) => !mockOf(x)) && !RoadmapModel.hasUnfinished(stage) && ctx.appUpdateEvent({ type: 'stage-done' });
  }

  // #749: projectId -> the stage ids open after the previous step: a stage a skip at its start
  // (skipClosed, skipItem) or a Move on (parkStage) finished between two steps ended too
  const openSeen = new Map();
  // #749: a stage of a real roadmap that ended in this step, with a real item (roadmaps.endedStages):
  // the base check after the stage (areas/base-health.js afterStageEnded), never awaited
  function checkEndedStages(projectId, before, roadmap, mockOf) {
    if (before.simulated || typeof ctx.afterStageEnded !== 'function') return;
    const seen = openSeen.get(projectId) || [];
    openSeen.set(projectId, roadmaps.openStages(roadmap));
    if (!roadmaps.endedStages(before, roadmap, (x) => !mockOf(x), seen).length) return;
    try {
      Promise.resolve(ctx.afterStageEnded(projectId)).catch((e) => console.error('base health:', e.message));
    } catch (e) { console.error('base health:', e.message); }
  }

  // Start: a roadmap with real items is refused in simulation-only mode (automated checks), like assignments.
  // `stage` (a stage id): run only that stage (#141); only its items count as real then.
  // #805 `ask`: a person is there (roadmap:start), so a base behind answers the question and nothing starts;
  // `baseChoice`: their answer, for this start's dispatch.
  async function startRoadmap({ projectId, simulated = false, stage = null, baseChoice = null, ask = false }) {
    const { ws } = ctx;
    const id = path.basename(String(projectId));
    refuseConfiguring(projectOf(id)); // #599: a project in configuration starts no roadmap
    const r = roadmaps.readRoadmap(ws.backlog, id);
    const stages = stage ? r.stages.filter((s) => s.id === stage) : r.stages;
    // a disabled stage (#284) starts nothing: its real items do not make this start a real one
    if (!simulated && RoadmapModel.unfinishedItems({ stages }).some((x) => !x.mock)) {
      simulation.refuseReal('real runs from a roadmap');
    }
    const question = ask && !baseChoice ? await baseQuestion(id, r, { simulated: !!simulated, stage }) : null;
    if (question) return question;
    const updated = ask && baseChoice === 'update' ? await updateBases(id, r, { simulated: !!simulated, stage }) : null;
    if (baseChoice) baseChoices.set(id, { choice: baseChoice, updated });
    else baseChoices.delete(id);
    // #368: the paused runs first, where they paused (each takes its item's place, adoptResumed), then the new items
    await resumePausedItems(id, stages, !!simulated);
    roadmaps.setState(ws.backlog, id, 'running', { simulated: !!simulated, stage: stage ? String(stage) : null });
    await dispatchRoadmaps();
    return ctx.withIssueRuns(backlog.readBacklog(ws.backlog, id));
  }

  // The owner's Resume or Start continues every item of the enabled `stages` whose run ended paused
  // (#368), as a simulation when the roadmap runs as one; a run that cannot resume (no free slot, a
  // refused real run) keeps its item paused and the owner is told why.
  async function resumePausedItems(projectId, stages, simulated) {
    const enabled = stages.filter((s) => !s.disabled);
    const paused = roadmaps.withStatus({ stages: enabled }, roadmapRun).stages.flatMap((s) => s.items).filter((x) => x.status === 'paused');
    for (const item of paused) {
      try {
        await ctx.resumeRun({ runId: item.runId, mock: simulated || !!item.mock });
      } catch (e) {
        ctx.notify({ kind: 'run', event: 'failed', title: 'Paused run not resumed', body: `Run ${item.runId}: ${e.message}`.slice(0, 180), target: { view: 'roadmap', projectId } }, { projectId });
      }
    }
  }

  // #368: a stage's "Pause after current turn": the roadmap pauses at the stage (no new item starts)
  // and each run of the stage in progress in this app pauses after its current turn (a run at a gate
  // at once, the gate unanswered). A run another app window owns goes on: it is paused there.
  function pauseStage({ projectId, stageId }) {
    const id = path.basename(String(projectId));
    const r = roadmaps.withStatus(roadmaps.readRoadmap(ctx.ws.backlog, id), roadmapRun);
    const stage = r.stages.find((s) => s.id === stageId);
    if (!stage) throw clientError('This stage is no longer in the roadmap.');
    const may = RoadmapModel.allowedActions(r, stage).pauseStage;
    if (!may.allowed) throw clientError(may.reason);
    roadmaps.pauseStage(ctx.ws.backlog, id, stage.id);
    for (const x of stage.items) {
      const run = x.runId && ctx.active.get(x.runId);
      // a run stopping meanwhile refuses the pause: the others still pause
      try { if (run && ['pending', 'running'].includes(run.status)) run.pause(); } catch (e) { console.error('roadmap stage pause:', x.runId, e.message); }
    }
    return ctx.withIssueRuns(backlog.readBacklog(ctx.ws.backlog, id));
  }

  // A stage the roadmap paused at (#368), as the screen shows it: pausing while one of its runs still
  // finishes its turn (that run's pauseState), else paused since `at`; null for any other stage.
  function stagePause(r, stage) {
    const line = roadmaps.stagePauseLine(r, stage);
    if (!line) return null;
    const live = stage.items.map((x) => x.runId && ctx.active.get(x.runId)).find((run) => run?.pausing);
    return live ? live.pauseState() : line;
  }

  // #424: when each roadmap item was first seen in the run queue ("<projectId>:<itemId>" → ms; no time is stored)
  const queuedSince = new Map();
  // #424: the run queue's roadmap items (areas/runs.js runQueue): the items of a started roadmap that advanceRoadmap's
  // own rule (roadmaps.advance: the stage run on its own, a pending release, waitsFor, a stacked stage, closed issues)
  // would start now, but that no free run slot lets start (its canStart refuses them on slotProblem). Nothing written.
  function queuedRoadmapItems(projectId = null) {
    const out = [];
    const ids = projectId ? [projectId] : roadmaps.roadmapProjects(ctx.ws.backlog);
    for (const id of ids) {
      const r = roadmaps.readRoadmap(ctx.ws.backlog, id);
      if (r.state !== 'running') continue;
      const { mockOf, closed, open } = advanceEnv(id, r);
      const held = [];
      const { roadmap } = roadmaps.advance(r, {
        runOf: roadmapRun, closed, open,
        canStart: (item) => { const busy = ctx.slotProblem({ mock: mockOf(item), projectId: id }); if (busy) held.push(item); return !busy; },
      });
      for (const x of held) {
        const at = roadmap.stages.findIndex((s) => (s.items || []).some((i) => i.id === x.id));
        const key = `${id}:${x.id}`;
        if (!queuedSince.has(key)) queuedSince.set(key, Date.now());
        const issue = x.issues?.[0] || null;
        out.push({
          runId: null, itemId: x.id, projectId: id, stage: RoadmapModel.stageNumber(roadmap, at), title: x.title || issue?.title || x.workflowName || x.workflow,
          issue: issue?.number ?? null, reason: 'slot', since: new Date(queuedSince.get(key)).toISOString(), returning: false,
        });
      }
    }
    const listed = new Set(out.map((x) => `${x.projectId}:${x.itemId}`));
    for (const key of queuedSince.keys()) if (!listed.has(key) && (!projectId || key.startsWith(`${projectId}:`))) queuedSince.delete(key);
    return out;
  }

  // #916: what a queued item's start gives its run, without its parent's branch and from the synced issues (the start reads them again)
  function queuedItemStart({ projectId, itemId }) {
    const roadmap = roadmaps.readRoadmap(ctx.ws.backlog, projectId);
    const item = roadmaps.findItem(roadmap, itemId);
    if (!item) throw clientError('This item is no longer in the roadmap.');
    const { cache, mockOf } = advanceEnv(projectId, roadmap);
    const inputs = async () => {
      const { issues } = await backlog.freshIssues({ item, platform: null, repo: null, cache, fromPlatform: false });
      return itemInputs(backlog.withIssuesRead(item, issues.filter((i) => i.state !== 'closed')), workflowOf(projectId, item.workflow), projects.readProject(ctx.ws.projects, projectId));
    };
    return { file: item.workflow, mock: mockOf(item), agentOverrides: item.agentOverrides || null, inputs };
  }

  // #587: a started roadmap moves on events (a run's end, an edit, the start-up); one an event missed stood
  // still with a free slot. The second look: the running roadmaps with an item advance would start now in a
  // free slot that nothing holds (a slot, the memory guard #128; a paused roadmap is never looked at) are
  // logged with how long they stood still (since their last change) and dispatched by the same rules as
  // always. A dispatch under way is left alone (it starts them, never twice). → [{ projectId, items, since, stillMs }]
  async function checkStillRoadmaps() {
    if (!ctx.ws || roadmapBusy) return [];
    const still = [];
    for (const id of roadmaps.roadmapProjects(ctx.ws.backlog)) {
      try {
        const r = roadmaps.readRoadmap(ctx.ws.backlog, id);
        if (r.state !== 'running' || memoryHolds.has(id)) continue;
        const { mockOf, closed, open } = advanceEnv(id, r);
        const { start } = roadmaps.advance(r, { runOf: roadmapRun, closed, open, canStart: (item) => !ctx.slotProblem({ mock: mockOf(item), projectId: id }) });
        if (!start.length) continue;
        const since = r.updatedAt || null;
        const stillMs = since ? Math.max(0, Date.now() - Date.parse(since)) : null;
        still.push({ projectId: id, items: start.map((x) => x.id), since, stillMs });
        const labels = start.map((x) => (x.number != null ? `#${x.number}` : x.title || x.id)).join(', ');
        console.warn(`roadmap ${id} stood still with a free slot${stillMs != null ? ` for ${Math.round(stillMs / 1000)} s (since its last change at ${since})` : ''}, ready to start: ${labels}; dispatching it.`);
      } catch (e) { console.error('roadmap still check:', id, /** @type {Error} */ (e).message); }
    }
    // #640: a base that moved with no run ending (a push from outside the app): its items' files are checked again
    let moved = false;
    for (const id of roadmaps.roadmapProjects(ctx.ws.backlog)) moved = moved || await fileCheck.baseMoved(id).catch(() => false);
    if (still.length || moved) await dispatchRoadmaps();
    return still;
  }

  // #587: the second look runs every STILL_CHECK_MS while a workspace is open (areas/workspace.js starts it
  // after the start-up dispatch; the service's shutdown stops it, `close`: for good, a start-up dispatch that
  // ends after the shutdown starts no timer)
  let stillTimer = null;
  let stillClosed = false;
  function stopStillRoadmaps({ close = false } = {}) {
    if (stillTimer) clearInterval(stillTimer);
    stillTimer = null;
    stillClosed = close;
  }
  function watchStillRoadmaps() {
    if (stillClosed) return;
    stopStillRoadmaps();
    stillTimer = setInterval(timedAs('roadmap still check', () => { checkStillRoadmaps().catch((e) => console.error('roadmap still check:', e.message)); }), STILL_CHECK_MS);
    stillTimer.unref?.();
  }

  return {
    allowKeptWork,
    checkStillRoadmaps,
    checkWaitingPrs,
    dispatchRoadmaps,
    gateRun,
    itemMode,
    parkItem,
    parkStage,
    parkedRun,
    pauseStage,
    queuedItemStart,
    queuedRoadmapItems,
    roadmapView,
    startRoadmap,
    startTest,
    stopStillRoadmaps,
    syncWaitingPrs,
    watchStillRoadmaps,
    whenRoadmapRead,
  };
};
