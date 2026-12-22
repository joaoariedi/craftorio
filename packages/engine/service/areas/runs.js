// @ts-check
// Service area: the runs in progress. Starts a run (concurrency limits, budgets, the project it
// belongs to, no second live run of the same issues, #112), records what it emits (events.jsonl,
// the index, notifications, 'run:event') and reacts as it ends (the roadmaps, issue tracker, the run's chain #134).
// Runs in progress live in `active` by run id (several with Settings › Execution › Concurrent runs) until they end.

const fs = require('fs');
const path = require('path');
const { aliasInputs } = require('@craftorio/shared/default-workflow');
const { issueLabel } = require('@craftorio/shared/roadmap-model');
const {
  loadWorkflow,
  WorkflowRun,
} = require('../../engine/workflow');
const { childRunTotal } = require('../../engine/run/costs');
const { issueName, sameWork } = require('../../engine/work-item');
const { shownContract } = require('../../engine/refactor-contract');
const { loadRepositoryWorkflow } = require('../../engine/run/load');
const { Recorder } = require('../../engine/recorder');
const { resolveCommand } = require('../../engine/providers');
const simulation = require('../../engine/simulation');
const {
  cleanupWorktrees,
  samePath,
  worktreeRuns,
} = require('../../engine/worktree');
const { cleanupRunCopies } = require('../../engine/run/throwaway-copy');
const {
  memoryProblem,
  sharedMemoryGuard,
} = require('../../engine/memory-guard');
const {
  agentOptionsFromSettings,
  configureGuardFromSettings,
  runOptionsFromSettings,
} = require('../../engine/run-settings');
const { pruneBuildCache } = require('../../engine/build-cache');
const { pruneDepsCache } = require('../../engine/deps-cache');
const workspace = require('../../domains/workspace/workspace');
const projects = require('../../domains/project/projects');
const { docsLocation, docsRunInputs } = require('../../domains/project/docs-location');
const { projectPlatformInputs } = require('../project-platform-inputs'); // #579 #39: the run's git_platform
const workflows = require('../../domains/workflow/workflows');
const roadmaps = require('../../domains/roadmap/roadmap');
const agents = require('../../domains/agents/agents');
const backlog = require('../../domains/backlog/backlog');
const usage = require('../../domains/usage/usage');
const sessionCache = require('../../domains/session/session-cache');
const actionsUsage = require('../../domains/usage/actions-usage');
const runs = require('../../domains/run/runs');
const runOwner = require('../../domains/run/run-owner');
const { readEvents } = require('../../domains/supervisor/supervisor');
const { prOfOutput, useRunComposition } = require('../../domains/run');
const { buildFixRequest } = require('../../engine/run/pr-fix');
const notifier = require('../../domains/workspace/notifications');
const nightLimits = require('../../domains/night/night-limits');
const machineProfile = require('../../domains/machine/machine-profile');
const DocModel = require('@craftorio/shared/doc-model');
const { createRunQueue, givesSlotBack } = require('../run-queue');
const { createRunQueuePush } = require('../run-queue-push');
const { createRunsOverview } = require('../runs-overview');
const { prActions, prCardChanged, prMonitorProbe } = require('../run-pr-actions');
const {
  commitIdentity,
  identityNotice,
} = require('../../domains/machine/git-identity');
const { clientError, num, refuseConfiguring } = require('../common');
const { named } = require('../../engine/blocking');

// how often a child run waiting for a slot of Settings › Execution checks again (#175)
const SLOT_POLL_MS = 1000;
// how often a start refused for low memory (#276) checks whether memory recovered
const MEMORY_RETRY_MS = 30e3;

module.exports = (ctx) => {
  // #499: the service hands the run its composition (steps, operations, services, template filters) before any run
  useRunComposition();
  const { events } = ctx;
  const active = new Map();
  // Starts under way (between the limit check and the run entering `active`): counted like runs.
  const reserved = new Set();
  // #729: each active run's latest Oracle advice per gate (approval_id) and for the run (banner / wait)
  /** @type {WeakMap<object, Map<string, any>>} */
  const oracleAdviceOf = new WeakMap();
  // the latest advice per gate (approval_id) and for the run (banner / wait), for activeRuns (a wait that ended
  // sends `cleared`: its advice goes)
  /** @param {object} run @param {any} ev */
  function noteAdvice(run, ev) {
    if (ev?.type !== 'oracle.advice') return;
    if (ev.cleared) oracleAdviceOf.get(run)?.delete(ev.key || 'run');
    else if (ev.oracleAdvice) {
      if (!oracleAdviceOf.has(run)) oracleAdviceOf.set(run, new Map());
      oracleAdviceOf.get(run)?.set(ev.approval_id || ev.key || 'run', ev.oracleAdvice);
    }
  }
  // a recovered run keeps the advice its kept gates already have (events.jsonl); a wait's or the banner's is not
  // carried: the watcher and the banner emit theirs again
  /** @param {any} run @param {any} recover */
  function seedAdvice(run, recover) {
    if (!recover) return;
    for (const ev of readEvents(run.runDir)) if (ev.approval_id) noteAdvice(run, ev);
  }
  // Budget baseline time of each active run, and real runs that finished while others were running:
  // their usage is not in the baseline of those runs, so the per-turn budget check adds it.
  const budgetAt = new Map();
  let finishedPeers = []; // [{ finishedAt, sessions }]
  // the roadmap dispatches scheduled as runs end, cancelled by the service's shutdown (#186)
  const dispatchTimers = new Set();
  function stopDispatchTimers() {
    for (const t of dispatchTimers) clearTimeout(t);
    dispatchTimers.clear();
    stopOverviewPush();
    stopQueuePush();
    if (memoryRetry) { clearInterval(memoryRetry); memoryRetry = null; }
    // the stray check (#390) runs again with the next workspace
    sharedMemoryGuard()?.watchStrays(null);
  }

  // ---- memory guard (#276) --------------------------------------------------------------
  // Settings › Execution › Memory guard configures the app's guard (packages/engine/engine/memory-guard.js) that
  // real runs use. A new real run does not start while free memory is under its floor: the refusal
  // names the reason like slotProblem, and a timer dispatches the roadmaps again once
  // memory recovers (they only dispatch at app start, when a run ends and on a screen action).
  let memoryRetry = null;
  // the same guard configuration a run's options take (engine/run-settings.js, #862)
  const applyMemorySettings = () => configureGuardFromSettings(workspace.readSettings(ctx.ws));
  const memoryNow = async (guard) => {
    const m = guard ? await guard.freeMemory() : null;
    return m ? memoryProblem({ freeBytes: m.freeBytes, floorBytes: guard.floorBytes }) : '';
  };
  // '' or why a new real run cannot start now for memory
  async function memoryHold() {
    // automated checks start no real run, so no sampler either
    if (simulation.simulationOnly()) return '';
    const guard = applyMemorySettings();
    const why = await memoryNow(guard);
    if (why && !memoryRetry) {
      memoryRetry = setInterval(async () => {
        if (!ctx.ws || await memoryNow(applyMemorySettings())) return;
        clearInterval(memoryRetry);
        memoryRetry = null;
        Promise.resolve().then(() => ctx.dispatchRoadmaps?.()).catch((e) => console.error('roadmap dispatch:', e));
      }, MEMORY_RETRY_MS);
      memoryRetry.unref?.();
    }
    return why;
  }

  // #390: the guard also flags a process under a finished run's worktree that keeps using CPU. Its
  // runs are the folders of worktrees/ (<runId> and <runId>-base); each stray is a notification,
  // memory:stopStray stops it. Started with the workspace (strays of an earlier app session too),
  // never in automated checks. #406: a folder is live while any run uses it, here or in another app
  // process (a run resumed into an earlier run's worktree too), and a stray under it is named with
  // the last run that used it (run ids start with their start time). #414: a run's temp folder
  // (runs/<id>/tmp, where its tests write) is one more folder of run <id>, live while that run is.
  function watchStrayProcesses() {
    if (simulation.simulationOnly() || !ctx.ws) return;
    const guard = applyMemorySettings();
    if (!guard) return;
    const subdirs = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return []; } };
    const runsOfWorktrees = () => {
      const names = subdirs(ctx.ws.worktrees);
      const tmpIds = subdirs(ctx.ws.runs).filter((id) => fs.existsSync(path.join(ctx.ws.runs, id, 'tmp')));
      if (!names.length && !tmpIds.length) return [];
      const ids = names.map((name) => name.replace(/-(base|green)$/, ''));
      // a run using a worktree started after the run it is named after
      const since = [...ids, ...tmpIds].reduce((a, b) => (a && a < b ? a : b), '');
      const used = worktreeRuns(ctx.ws.runs, ctx.ws.worktrees, { since });
      const inUse = activeWorktreeDirs();
      const worktrees = names.map((name, i) => {
        const id = ids[i];
        const main = path.join(ctx.ws.worktrees, id);
        const users = used.filter((r) => r.dirs.some((d) => samePath(d, main)));
        const live = active.has(id) || runAlive(id) || inUse.some((d) => samePath(d, main)) || users.some((r) => r.live);
        return { id: [id, ...users.map((r) => r.runId)].sort().pop(), worktree: path.join(ctx.ws.worktrees, name), live };
      });
      const tmps = tmpIds.map((id) => ({
        id, worktree: path.join(ctx.ws.runs, id, 'tmp'), live: active.has(id) || runAlive(id) || used.some((r) => r.runId === id && r.live),
      }));
      return [...worktrees, ...tmps];
    };
    guard.watchStrays({
      runs: runsOfWorktrees,
      onStray: (s) => {
        console.warn(`memory guard: process ${s.pid} of finished run ${s.runId} keeps using CPU: ${s.commandLine}`);
        ctx.notify(notifier.strayNotice(s));
      },
    });
  }
  const strayGuard = () => {
    const guard = sharedMemoryGuard();
    if (!guard) throw new Error('The memory guard is off (Settings › Execution): it watches no process.');
    return guard;
  };
  const strayProcesses = () => sharedMemoryGuard()?.strayProcesses() || [];
  const stopStray = (pid) => strayGuard().stopStray(pid);

  // The runs in progress are written down until they end: still there at the next start = they
  // died with the app. The file holds a list (one object in older versions).
  const marked = new Map(); // run id -> { runId, workflow, project, mock }
  // #607: the marks found at start-up (keepInterruptedMarks), kept in the file next to the live runs'
  // until their run ends here (a recovered one) or notifyInterruptedRun reports them
  let leftMarks = [];
  function writeMarks() {
    const list = [...marked.values(), ...leftMarks.filter((m) => !marked.has(m.runId))];
    try {
      if (list.length) fs.writeFileSync(ctx.ws.activeRun, JSON.stringify(list));
      else fs.rmSync(ctx.ws.activeRun, { force: true });
    } catch (e) { console.error('active run marker:', e.message); }
  }
  function markActiveRun(runId, info) {
    if (info) marked.set(runId, info);
    else {
      marked.delete(runId);
      leftMarks = leftMarks.filter((m) => m.runId !== runId);
    }
    writeMarks();
  }
  const keepInterruptedMarks = (list, { replace = false } = {}) => {
    leftMarks = [...(replace ? [] : leftMarks), ...list];
    writeMarks();
  };
  // Notifies each run the app had in progress when it last closed; returns the first notice. A run
  // this process runs (recovered at start-up, #607) is not one of them.
  function notifyInterruptedRun() {
    const { ws } = ctx;
    if (!ws) return null;
    /** @type {any[] | null} */
    let list = null;
    try { list = /** @type {any[]} */ ([]).concat(JSON.parse(fs.readFileSync(ws.activeRun, 'utf8'))); } catch { return null; }
    leftMarks = [];
    writeMarks();
    const interrupted = list.filter((info) => info?.runId && !active.has(String(info.runId)) && runs.readRun(ws.runs, path.basename(String(info.runId)))?.status === 'interrupted');
    const notices = interrupted.map((info) => notifier.interruptedNotice(info));
    notices.forEach((n) => ctx.notify(n));
    // the Oracle's wake-ups (#123, packages/engine/domains/oracle/oracle-wake.js)
    interrupted.forEach((info) => events.emit('run:interrupted', info));
    return notices[0] || null;
  }
  // #607: a run the start-up claimed but could not start again, reported at once (notifyInterruptedRun
  // may have run while it started); its mark goes, so it is never reported twice
  function reportInterruptedRun(info) {
    markActiveRun(String(info.runId), null);
    ctx.notify(notifier.interruptedNotice(info));
    events.emit('run:interrupted', info);
  }

  const isRunning = () => active.size > 0 || reserved.size > 0;
  // The run in progress with this id; without an id, the only one in progress (older callers).
  const liveRun = (runId) => (runId ? active.get(String(runId)) : active.size === 1 ? [...active.values()][0] : null) || null;
  const usageOf = (run) => [...run.sessions.values()].map((s) => ({ provider: s.provider, model: s.model, tokens: s.tokens, costUsd: s.costUsd, cliOnlyUsd: s.cliOnlyUsd || 0 }));

  // ---- concurrent runs ------------------------------------------------------------------
  // Settings › Execution › Concurrent runs. Disabled: one run at a time, simulations included.
  // The maximum is the machine profile's (#367): this machine's proposal in auto, the owner's in manual.
  function concurrency() {
    const settings = workspace.readSettings(ctx.ws);
    const c = { ...workspace.DEFAULT_SETTINGS.concurrentRuns, ...(settings.concurrentRuns || {}) };
    // #741: the document runs' own limit, apart from the code runs' slots (also with Concurrent runs off)
    const documents = Math.max(1, Math.floor(num(c.documents) || workspace.DEFAULT_SETTINGS.concurrentRuns.documents));
    if (!c.enabled) return { enabled: false, max: 1, perProject: null, countSimulations: true, documents };
    const max = machineProfile.resolveLimits(settings, machineProfile.readMachine()).concurrentRuns;
    return {
      documents, enabled: true, max: Math.max(1, Math.floor(num(max) || 1)),
      perProject: num(c.perProject) ? Math.max(1, Math.floor(/** @type {number} */ (num(c.perProject)))) : null, countSimulations: !!c.countSimulations,
    };
  }

  // Why a run ({ mock, projectId, parentRunId }) cannot start now ('' = it can). `self` is its own reservation.
  // Child runs of `type: workflow` steps count like any run (#175), and a parent waiting for its children
  // lends them its slot: it does not count for its own descendants, nor for anyone while one of its
  // children holds the slot (a limit of 1 runs the children one at a time instead of never).
  const parentOf = (r) => r?.parent?.run_id || r?.parentRunId || null;

  // #741: a document run (the write-doc workflow behind the Documents screen), told from its workflow: a live run's
  // loaded workflow, a reservation's (a run still starting) workflow file; never from the run's name (DocModel's rule)
  const isDocumentRun = (r) => DocModel.isWriteDocRun(r);
  // #741: one of a Documents screen item (inputs.item): on hold in the queue, no badge; without an item a common run
  const isDocumentOnHold = (r) => DocModel.isDocItemRun(r);

  // The runs of `all` that hold a slot. A parent lends its slot to its children (#175) and to the
  // asking run when it is one of its `ancestors`; slotProblem and the suite workers' share (#272) count them.
  // #741: the code runs' slots by default; `documents` gives the document runs holding one of their own limit's
  function slotHolders(all, { ancestors = new Set(), countSimulations = false, documents = false } = {}) {
    const lends = (r) => !!r.runId && (ancestors.has(r.runId) || all.some((x) => parentOf(x) === r.runId));
    return all.filter((r) => isDocumentRun(r) === documents && (countSimulations || !r.mock) && !lends(r) && !onlyWaits(r));
  }

  // #423: a live run that only waits holds no slot: in its PR monitor (#809, may wait days for a merge), at an open
  // human gate (#395's parked items included), queued for a slot again (slotAgain), #614 on the CI's checks (`ciWait`,
  // tests_where ci); `waits`: a run recovered while it waited (startWorkflowRun). Every gate's answer waits for a slot
  // again (gates.js requestApproval); `editing`: an edit request's turn at a human_edit gate (#647) holds a slot.
  const onlyWaits = (r) => !!r.slotQueued || !!r.waits || !!r.ciWait || (!r.editing && (!!r.prMonitor || r.approvals?.size > 0));
  const recoveredWaiting = (recover) => !!(recover?.prMonitor || recover?.atGate || recover?.ciWait); // areas/recover.js

  // #423: the Roadmap's and the Runs list's "3/3 working · 5 waiting" (runs:slots): the runs holding a slot, the
  // limit (the project's when it has one), the live runs that only wait; of one project when `projectId` is given
  function runSlots(projectId = null) {
    const c = concurrency();
    const mine = (r) => !projectId || r.projectId === projectId;
    const live = [...active.values()];
    return {
      used: slotHolders(live, { countSimulations: c.countSimulations }).filter(mine).length,
      max: projectId && c.perProject ? c.perProject : c.max,
      waiting: live.filter((r) => mine(r) && onlyWaits(r) && !isDocumentOnHold(r)).length, // #741: on hold apart
      onCi: /* #614 "· 2 on their pull request" */ live.filter((r) => mine(r) && !!r.ciWait && !r.slotQueued).length,
    };
  }

  const { addWaiter, childEntry, dropWaiter, nextNewRun, runQueue } = createRunQueue({ active, onlyWaits, runLabel, isDocumentRun: isDocumentOnHold, ctx }); // #424, #741
  const { queueMoved, stopQueuePush } = createRunQueuePush({ runQueue: () => runQueue(), ctx }); // #657

  // #423: a run that only waited has work again (a human gate's answer, a PR monitor's fix round): it waits for a
  // free slot like any run (not counted meanwhile), then counts again in the tick its reservation goes
  // (#741: a document run, for a document slot: the slot carries its workflow)
  async function slotAgain(run) {
    const slot = { mock: !!run.mock, projectId: run.projectId || null, parentRunId: parentOf(run), file: run.file, wf: run.wf };
    const signal = run.abort?.signal || null;
    Object.assign(run, { slotQueued: true, slotQueuedAt: Date.now() }); // #424: the run queue's "since"
    queueMoved();
    try {
      await waitForSlot(slot, signal, (busy) => run.emitEvent?.('log', { level: 'info', message: `Waiting for a free run slot before working again: ${busy}` }));
    } catch (e) {
      if (signal?.aborted) throw new Error('Cancelled');
      throw e;
    } finally {
      run.slotQueued = false;
      queueMoved();
      reserved.delete(slot);
    }
  }

  // #741: `file` / `wf` (the asking run's workflow) tell a document run, bounded by its own limit only
  /** @param {{ mock: any, projectId: any, parentRunId?: any, file?: string | null, wf?: any }} ask */
  function slotProblem({ mock, projectId, parentRunId = null, file = null, wf = null }, /** @type {object | null} */ self = null) {
    const c = concurrency();
    if (mock && !c.countSimulations) return '';
    const all = [...active.values(), ...[...reserved].filter((x) => x !== self)];
    const ancestors = new Set();
    for (let id = parentRunId; id && !ancestors.has(id); id = parentOf(active.get(id))) ancestors.add(id);
    if (isDocumentRun({ file, wf })) {
      const docs = slotHolders(all, { ancestors, countSimulations: c.countSimulations, documents: true });
      return docs.length >= c.documents
        ? `${docs.length} of ${c.documents} document runs in progress (${runLabels(docs)}): wait for one to finish, or raise the document runs limit in Settings › Execution.`
        : '';
    }
    const taken = slotHolders(all, { ancestors, countSimulations: c.countSimulations });
    // #356: the refusal names the runs in the way and the setting that lets one more start
    if (taken.length >= c.max) {
      return c.enabled
        ? `${taken.length} of ${c.max} runs in progress (${runLabels(taken)}): wait for one to finish, or raise the limit in Settings › Execution.`
        : `A workflow is already running (${runLabels(taken)}): wait for it to finish, or allow several workflows at once in Settings › Execution.`;
    }
    const mine = projectId ? taken.filter((r) => r.projectId === projectId) : [];
    if (c.perProject && mine.length >= c.perProject) {
      return `${mine.length} of ${c.perProject} runs of this project in progress (${runLabels(mine)}): wait for one to finish, or raise the limit per project in Settings › Execution.`;
    }
    return '';
  }

  // "write-doc "Resumo do mês"" per run holding a slot; a reservation (a run still starting) has no workflow yet
  function runLabel(r) {
    if (!r.wf && !r.file) return 'a workflow starting';
    const name = r.wf?.metadata?.name || path.basename(String(r.file), '.yaml');
    let title = typeof r.inputs?.title === 'string' ? r.inputs.title.trim() : '';
    if (!title && r.runId) try { title = String(ctx.liveTitle?.(r)?.title || ''); } catch { title = ''; }
    return title && title !== name ? `${name} "${title}"` : name;
  }
  const runLabels = (list) => list.map(runLabel).join(', ');

  // Usage of the other real runs that count toward a run's budget (see WorkflowRun peerSessions).
  const activePeerSessions = (run = null) => [...active.values()].filter((r) => r !== run && !r.mock).flatMap(usageOf);

  function peerSessions(run) {
    const since = budgetAt.get(run.runId) ?? Date.now();
    return [
      ...activePeerSessions(run),
      ...finishedPeers.filter((f) => f.finishedAt >= since).flatMap((f) => f.sessions),
    ];
  }

  function runEnded(run) {
    run.owner?.release();
    active.delete(run.runId);
    budgetAt.delete(run.runId);
    if (!run.mock && active.size) finishedPeers.push({ finishedAt: Date.now(), sessions: usageOf(run) });
    const oldest = Math.min(...budgetAt.values());
    finishedPeers = finishedPeers.filter((f) => f.finishedAt >= oldest); // none left when nothing runs
  }

  // What follows a run's end (its workflow.finished event): its chain, epic, refresh, release and
  // conflict map, then the roadmap's next items (the plain queue is retired, #446).
  function afterRunFinished(run, ev) {
    // #35: an issue run on a project with no remote files its drafts locally, before its chain reads `issues`
    try { ctx.fileRunLocally?.(run, ev); } catch (e) { console.error('local backlog:', e.message); }
    // #73: a run that merged locally closes its local issues, before the chain and the roadmap read them
    try { ctx.closeMergedIssues?.(run, ev); } catch (e) { console.error('local backlog:', e.message); }
    // the epic first (the chain may sync the backlog), then what the run's chain starts (#134)
    // (the backlog group's hooks, #179: service/groups.js; optional calls, that group may not be composed)
    (ctx.placeFiledInEpic?.(run, ev) ?? Promise.resolve()).catch((e) => console.error('issue tracker epic:', e.message))
      .then(() => ctx.continueChain?.(run, ev)).catch((e) => console.error('run chain:', e.message));
    // a Backlog Refresh run edited or closed issues: the Backlog syncs the project (#161)
    ctx.afterBacklogRefresh?.(run)?.catch((e) => console.error('backlog refresh sync:', e.message));
    // a release run (#260): a shipped release is recorded and its cut line lets the roadmap go on
    ctx.afterRelease?.(run, ev)?.catch((e) => console.error('release:', e.message));
    // #285: a merged ci run with a release-flow template switches the project's release flow
    ctx.afterFlowSwitch?.(run, ev)?.catch((e) => console.error('release flow:', e.message));
    // #405: a base check deferred while this release run held the base runs now
    try { ctx.afterBaseReleased(run); } catch (e) { console.error('base health:', e.message); }
    // #627: a probe's commands that worked replace the saved ones that differ (the Analyser front's, optional)
    try { ctx.afterProbeRun?.(run, ev); } catch (e) { console.error('probe:', e.message); }
    // a merged run changes the conflict map the Product Owner plans with (#150)
    ctx.afterRunConflictMap(run, ev).catch((e) => console.error('conflict map:', e.message));
    dispatchSoon();
  }

  // a roadmap's next items (its stage may be over, a slot may be free); a shutdown cancels it (#186: it would run
  // after the workspace was closed, e.g. a test's removed one)
  function dispatchSoon() {
    const dispatch = setTimeout(() => {
      dispatchTimers.delete(dispatch);
      if (!ctx.ws) return;
      Promise.resolve().then(() => ctx.dispatchRoadmaps?.()).catch((e) => console.error('roadmap dispatch:', e));
    }, 1000);
    dispatchTimers.add(dispatch);
  }

  // What the UI shows of each run in progress (the Run menu list). `gates` are the gates the run
  // waits at (approval_id, step_id, message, choices, feedback, requested_at): the sidebar, the
  // Backlog and a reloaded window all read them here, never only from the events they saw live.
  // With the index open the gates come from its table (written as the engine emits them).
  function activeRuns() {
    // #423: which runs hold a code slot (the others only wait: "waiting · out of the queue"). #741: a document run
    // never holds one, so with concurrent runs off it never blocks a code run's Start (start-drawer.js oneRunAtATime)
    const live = [...active.values()];
    const { countSimulations } = concurrency();
    const holders = new Set(slotHolders(live, { countSimulations }));
    return [...active.values()].map((r) => {
      let gates = openGates(r);
      // #729: each gate with the Oracle's latest advice (it only recommends; the owner answers)
      const advice = oracleAdviceOf.get(r);
      if (advice?.size) gates = gates.map((g) => advice.has(g.approval_id) ? { ...g, oracleAdvice: advice.get(g.approval_id) } : g);
      // while Phone gates is on, each gate with its phone page link (#226; Home's "What needs you", #255)
      const phoneLink = ctx.phoneGateLink?.();
      if (phoneLink) gates = gates.map((g) => ({ ...g, phoneUrl: phoneLink(r.runId, g.approval_id) }));
      return {
        runId: r.runId, workflow: r.wf.metadata?.name || path.basename(r.file), file: path.basename(r.file), mock: r.mock,
        breaking: !!r.ctx?.breaking, contract: shownContract(r.ctx?.contract) || null, // badges: #288, #495 move / change
        // Runs recovered from earlier #714 records can still carry the body on their issue refs.
        projectId: r.projectId, issues: r.issues?.map(({ body, ...issue }) => issue) ?? null,
        startedAt: r.startedAt ? new Date(r.startedAt).toISOString() : null,
        status: r.status, waiting: gates.length, gates, holdsSlot: holders.has(r), inputs: r.inputs, agent_names: r.agentNames(), display: r.displayNames(),
        document: isDocumentOnHold(r), // #741: a document run waits on hold, no attention badge
        automaticRetrospective: !!r.retrospectiveTrigger, // #785: its failure is a quiet note, not a sidebar card

        // #368: pausing after the current turn ({ state: 'pausing', step, agents?, command?, at }), else null
        pause: r.pauseState(),
        // #729: the Oracle's latest advice of a waiting state (key wait), null when none
        oracleAdvice: advice?.get('wait') || null,
        ...ctx.liveTitle(r), pr: ctx.withPrState(r.pr, r.mock), passedGates: passedGates(r),
        // what happens with its result when it finishes, and the run whose chain started it (#134)
        chain: r.then || r.from ? { then: r.then, from: r.from, state: r.then ? 'waiting' : undefined } : null,
        // `type: workflow` steps (#174): the run that started this one, the runs this one started
        parentRun: r.parent || null, childRuns: r.childRuns.length ? r.childRuns : null,
        // #320: what Continue at a gate will re-read, per agent (the phone page's gate line)
        ...(gates.length && r.sessions ? { nextTurns: sessionCache.agentNextTurns([...r.sessions.values()].map((s) => r.snapshot(s))) } : {}),
      };
    });
  }
  // #596: every project's runs summary (runs:overview, pushed on runs:changed) and the gates a run waits at
  const { openGates, runsOverview, stopOverviewPush } = createRunsOverview({ active, runLabel, ctx, runs, projects });
  // The human gates a run in progress has passed (decided, or confirmed at resume): stopping it asks first (#112).
  const passedGates = (run) => run.wf.steps.filter((s) => s.type === 'human_approval' && run.ctx.steps[s.id]?.output).map((s) => s.id);

  // #472: the project's "install dependencies without running their scripts"; a repository the run
  // cloned from a URL with no project to hold the setting is not the user's checkout: on, with a notice.
  // #166: on by default for every run; only a project whose owner turned it off installs with the scripts
  function installScriptsOff(project, fromUrl, notices) {
    if (project) return project.ignoreInstallScripts !== false;
    if (fromUrl) notices.push({ level: 'info', message: 'dependencies install without their scripts (--ignore-scripts): the repository was cloned from a URL and has no project setting' });
    return true;
  }

  // #485: the project's repository workflow of that name wins (its committed text at HEAD), refused
  // until the owner accepted it and capped even then (packages/engine/engine/run/load.js); else, and always with
  // workspaceOnly (the Start drawer's pick), the workspace's. A path (a resumed run's recorded file)
  // is that file, unless it is a repository workflow's copy: that one is checked again
  // #554: the owner's edited workspace copy of that name (modified or custom) wins, unless the project
  // prefers the repository's workflows; when the repository's copy runs, the edited copy's per-agent
  // provider / model / effort come with it (ownerCopy, WorkflowRun)
  function runWorkflowFile(project, file, settings, workspaceOnly = false) {
    const projectId = project?.id || null;
    const resumed = path.isAbsolute(String(file || ''));
    const own = resumed && !ctx.isRepositoryCopy(file);
    const fromRepo = projectId && !workspaceOnly && !own ? ctx.repositoryWorkflow(projectId, file) : null;
    if (!fromRepo) return ctx.workflowPath(file);
    const edited = workflows.editedWorkspaceCopy([file, fromRepo.file], ctx.workflowDirs());
    // #648: the edited copy's own file, not its name (an old name like writer-reviewer.yaml is an alias)
    if (edited && !resumed && !project.preferRepositoryWorkflows) return { file: path.join(ctx.ws.workflows, edited), dir: ctx.ws.workflows, fallback: false };
    const wf = loadRepositoryWorkflow(fromRepo.path, { accepted: fromRepo.accepted, policy: { tools: settings.repositoryWorkflowTools }, commit: fromRepo.commit });
    return { file: fromRepo.path, fallback: false, repository: true, ownerCopy: edited ? ownerCopy(path.join(ctx.ws.workflows, edited), wf) : null };
  }

  // #97: whether the file runWorkflowFile found is a bundled default, which follows the chosen orchestrator AI
  const isBundledRun = (wfFile) => (wfFile.repository || ctx.isRepositoryCopy?.(wfFile.file) ? false : workflows.isBundledWorkflowFile(wfFile.file, ctx.ws.workflows));

  // The project of a run: the one its start names, else the one whose folder is among its inputs
  // #259 docs_repo (a separate documents repository, itself a project) never names the run's project
  function projectOfRun(forcedProject, inputs) {
    const all = projects.listProjects(ctx.ws.projects);
    if (forcedProject) return all.find((p) => p.id === forcedProject) || null;
    const folders = Object.entries(inputs || {}).filter(([k, v]) => k !== 'docs_repo' && typeof v === 'string' && /[\\/]/.test(v)).map(([, v]) => path.resolve(v).toLowerCase());
    return all.find((p) => p.folder && folders.includes(path.resolve(p.folder).toLowerCase())) || null;
  }

  // A run's inputs as its workflow gets them: where the project's documents are, then
  // #630: an old workflow name brings its variant's inputs, under the run's own (an old
  // `mode: validated` is the validation, so the alias's mode stays); #579: the project's platform
  const workflowInputs = async (project, wfFile, inputs) => projectPlatformInputs(project, wfFile.file, aliasInputs(wfFile, await withDocsInputs(project, wfFile.file, inputs)));

  // #916: the queue's first new run, for the account forecast (areas/accounts.js): `start()` gives what decides its agents
  // (engine/run/first-agent.js), by the functions startWorkflowRun uses, and throws where the start would. Nothing starts
  function nextQueuedRun() {
    const next = nextNewRun();
    if (!next) return null;
    const { run } = next;
    const queued = next.child ?? ctx.queuedItemStart(run);
    const start = async () => {
      const settings = workspace.readSettings(ctx.ws);
      const given = typeof queued.inputs === 'function' ? await queued.inputs() : queued.inputs;
      const project = projectOfRun(run.projectId, given);
      const wfFile = runWorkflowFile(project, queued.file, settings, queued.workspaceWorkflow);
      const options = agentOptionsFromSettings(settings);
      return {
        ...options, orchestrator: queued.orchestrator || options.orchestrator, file: wfFile.file, bundledWorkflow: isBundledRun(wfFile),
        ownerCopy: wfFile.ownerCopy, agentOverrides: queued.agentOverrides, inputs: await workflowInputs(project, wfFile, given), runsDir: ctx.ws.runs,
      };
    };
    return { run, file: queued.file, simulated: !!queued.mock, resumed: !!queued.resume, parent: active.get(run.parentRunId) || null, start };
  }

  // #554: { agents: { <agent>: { provider?, model?, effort? } }, providers } of the owner's workspace
  // copy, for the agents the repository's copy (wf) also has; templated values are left out
  function ownerCopy(file, wf) {
    let mine;
    try { mine = loadWorkflow(file); } catch { return null; }
    const agents = {};
    for (const [name, a] of Object.entries(mine.agents || {})) {
      if (!Object.hasOwn(wf.agents || {}, name)) continue;
      const pick = Object.fromEntries(['provider', 'model', 'effort'].filter((k) => a?.[k] && !String(a[k]).includes('{{')).map((k) => [k, String(a[k])]));
      if (Object.keys(pick).length) agents[name] = pick;
    }
    return Object.keys(agents).length ? { agents, providers: mine.providers || {} } : null;
  }

  // #259 a workflow that declares `docs_folder` gets where the project's documents are (docs-location.js): its
  // own repository's docs/work (docs_repo and docs_branch empty: today's prompts and worktree), or a separate
  // documents repository. The project's setting wins over what the caller passed; a project whose Settings
  // documents project is missing starts with its own docs/work and a warning in the run log; one whose
  // manifest's documents repository is not added is refused (#308).
  async function withDocsInputs(project, file, inputs) {
    let declares = {};
    try { declares = loadWorkflow(file).inputs || {}; } catch { declares = {}; }
    if (!Object.hasOwn(declares, 'docs_folder') || !project) return inputs;
    let location = null;
    try { location = docsLocation(ctx.ws.projects, project); } catch (e) {
      console.warn(`Documents: ${e.message}`);
      location = null;
    }
    // #308 the manifest's documents repository is not a workspace project yet (or its clone failed): refused, so
    // nothing is written to the product's own docs/work (docs:create refuses the same way)
    if (location?.missing) {
      throw clientError(`The documents of ${project.name || project.id} live in ${location.missingRepo}, which is not in the workspace: add it from the Documents screen first.`);
    }
    const { docs_push: docsPush, ...given } = await docsRunInputs(location || { repo: null, folder: 'docs/work', separate: false });
    // #290 docs_push only reaches a workflow that declares it (sdlc-record), never write-doc's inputs
    return { ...inputs, ...given, ...(Object.hasOwn(declares, 'docs_push') ? { docs_push: docsPush } : {}) };
  }

  // #290 a separate documents repository of the run's project ({ repo, folder }, WorkflowRun's `docs`): a Code &
  // Build run whose issue an item there lists in its front matter chains sdlc-record for it; else undefined
  function runDocs(project) {
    if (!project) return undefined;
    try {
      const location = docsLocation(ctx.ws.projects, project);
      return location.separate && location.repo ? { repo: location.repo, folder: location.folder } : undefined;
    } catch { return undefined; }
  }

  // mockSequences: simulation scenario ({ field: [value per visit] }, invalid_answers), ignored for real runs
  // allowKeptWork: the owner chose to start these issues again although an ended run kept commits
  // for them (run:start's confirmation, a confirmed roadmap Retry); otherwise that start is refused (#112)
  // notices: [{ level, message }] the starter logs in the run (e.g. an issue read from the cache, #168)
  // attachments: { <input>: [path | { path, name }] } images attached to inputs (#129, WorkflowRun)
  // then / from: the run's chain (#134, WorkflowRun): what follows it, and the run whose chain started it
  // parent: the run whose `type: workflow` step starts this one (#174, WorkflowRun): it takes a slot of
  // Settings › Execution like any run (#175, slotProblem: its parent lends it its own) and, when none is
  // free, waits for one instead of failing; signal: the parent's abort signal (stops that wait);
  // onSlotWait: (why) => void, called once when it has to wait
  // onFinished: (workflow.finished event) => void, called when the run ends (the parent's step waits on it)
  // agentOverrides: { <agent>: { provider?, model?, effort? } } this run's choice per agent (#262, WorkflowRun);
  // every run also gets Settings' fallback chains per provider and limits per model (runOptionsFromSettings, engine/run-settings.js)
  // workspaceWorkflow: the workspace's `file` even when the project's repository declares one (#485)
  // A new run's issues already in work (#112) refuse it, naming the run that holds them (err.runId).
  function refuseDuplicateWork(issues, allowKeptWork) {
    // the same issues never get a second live run, from this app or another one: resume that run instead
    const twin = liveRunForIssues(issues);
    if (twin) {
      const err = /** @type {Error & { runId?: string }} */ (new Error(`${twin.issues.map(issueName).join(', ')} already has a live run, ${twin.runId}${twin.runningElsewhere ? ' (in another app window or a terminal)' : ''}: open or resume that run instead of starting the same work twice.`));
      err.runId = twin.runId;
      throw err;
    }
    // automation (queue, roadmap) cannot ask: it stops and names the run that holds the same work
    const kept = allowKeptWork ? null : ctx.keptWorkForIssues(issues);
    if (kept) {
      const err = /** @type {Error & { runId?: string }} */ (new Error(`${kept.error.title}. ${kept.error.text} Choose with Retry on the roadmap item, Resume on the queue or Start on the issue.`));
      err.runId = kept.runId;
      throw err;
    }
  }

  // #147: a new run's issues carry their complexity label (the context allowance); a resumed or
  // recovered one keeps what workflow.started recorded
  function runIssues(projectId, issues, resume, recover) {
    return resume || recover ? issues : backlog.withComplexityLabels(ctx.ws.backlog, projectId, issues);
  }

  // recover (#607, areas/recover.js): { runId, events, worktree, personas, owner } a run the app died in,
  // continued in its own folder with its own id; `owner` is its owner.json, already taken over
  // #253: a release run of a version removed from the Roadmap shows it again (areas/releases.js; a ctx
  // without the releases area, as some tests build, has nothing to take back)
  const releaseStarted = (run, recover) => ctx.releaseRunStarted?.(run, recover);
  async function startWorkflowRun(/** @type {import('../../../shared/types').RunStart & { automaticRetrospective?: { trigger: any, admit: (promptBytes: number, model?: string) => Promise<boolean>, evidence: string } }} */ { file, inputs, mock, mockSequences = null, resume = null, recover = null, projectId: forcedProject = null, issues = null, issueTasks, allowKeptWork = false, notices: startNotices = [], attachments = null, then = null, from = null, parent = null, onFinished = null, signal = null, onSlotWait = null, agentOverrides = null, workspaceWorkflow = false, orchestrator = null, automaticRetrospective }) {
    // simulation-only (automated checks): a real run is refused, never turned into a simulation
    if (!mock) simulation.refuseReal('a real run');
    // a resumed run continues that work, a recovered run (#607) is that run
    if (!resume && !recover) refuseDuplicateWork(issues, allowKeptWork);
    const { ws } = ctx;
    // #276: the memory guard's settings for this real run; a new one waits while memory is low
    // (a child run starts inside its parent's run, which already passed the check)
    if (!mock) {
      applyMemorySettings();
      const low = parent ? '' : await memoryHold();
      if (low) throw new Error(low);
    }
    // #809: a run recovered in its PR monitor (areas/recover.js) needs no slot: it never waits for one; #423: nor
    // does one recovered at an open human gate (it waits for a slot again after the answer, slotAgain)
    const slot = { mock: !!mock, projectId: forcedProject, parentRunId: parent?.run_id || null, waits: recoveredWaiting(recover), file }; // #741: file, a document slot or a code one
    const queued = childEntry(parent, issues, { file, inputs, mock: !!mock, agentOverrides, orchestrator, resume, workspaceWorkflow });
    // a child waits for its slot (waitForSlot reserves it); any other run fails when none is free
    if (parent) await waitForSlot(slot, signal, onSlotWait, queued);
    else {
      const busy = slot.waits ? '' : slotProblem(slot);
      if (busy) throw new Error(busy);
      reserved.add(slot);
    }
    let run;
    try {
      // repo_path can be a git URL: clones (or updates) it into <workspace>/repos.
      const fromUrl = workspace.isGitUrl(inputs?.repo_path);
      if (fromUrl) inputs = { ...inputs, repo_path: (await workspace.cloneRepo(inputs.repo_path, ws.repos)).dir };
      const settings = workspace.readSettings(ws);
      const project = projectOfRun(forcedProject, inputs);
      const projectId = forcedProject || project?.id || null;
      if (!recover) refuseConfiguring(project); // #599: a project in configuration starts no run (a recovered one is that run)
      // the project is known now: its own limit applies (a child already waited with its parent's
      // project; one whose project only shows now waits again for a slot of that project)
      const projectChanged = projectId !== slot.projectId;
      slot.projectId = projectId;
      if (parent) {
        if (projectChanged) {
          reserved.delete(slot);
          await waitForSlot(slot, signal, onSlotWait, queued);
        }
      } else {
        const busyProject = slot.waits ? '' : slotProblem(slot, slot);
        if (busyProject) throw new Error(busyProject);
      }
      // the finished runs', the Oracle's and the Product Owner's spend, and the CLIs' own for the budgets that count
      // it; a simulated run checks no budget. A run that ends from here on counts as a peer (finishedPeers)
      const budget = mock ? {} : await ctx.monthBudget({ ws, settings, outside: true });
      const baselineAt = Date.now();
      const wfFile = automaticRetrospective ? { file: path.join(workflows.BUNDLED_WORKFLOWS_DIR, 'retrospective.yaml'), fallback: false, repository: false, ownerCopy: null } :
        runWorkflowFile(project, file, settings, workspaceWorkflow);
      const notices = [...(startNotices || [])];
      if (wfFile.fallback) {
        const msg = `workflow ${path.basename(wfFile.file)} is not in ${ws.workflows}; using the copy bundled with the app (${wfFile.file})`;
        console.warn(msg);
        notices.push({ level: 'warn', message: msg });
      }
      await warnGitIdentity({ mock, inputs, project }, notices);
      inputs = await workflowInputs(project, wfFile, inputs);
      run = new WorkflowRun({
        file: wfFile.file, inputs, mock, runsDir: ws.runs, skillsDirs: [ws.skills], notices,
        retrospectiveTrigger: automaticRetrospective?.trigger,
        retrospectiveEvidence: automaticRetrospective?.evidence,
        admitRetrospective: automaticRetrospective?.admit,
        // Run locally at gates: the project's override of the workflow's orchestrator.local_preview
        localPreview: project?.localPreview?.command ? project.localPreview : null,
        sensitivePaths: project?.sensitivePaths,
        ignoreInstallScripts: installScriptsOff(project, fromUrl, notices),
        budget, prices: settings.prices, projectId, issues: runIssues(projectId, issues, resume, recover), issueTasks, resume, recover, attachments, mockSequences: mock ? mockSequences : null, then, from,
        agentOverrides, ownerCopy: wfFile.ownerCopy, docs: runDocs(project),
        bundledWorkflow: isBundledRun(wfFile),
        // #862: the options Settings give every run (memory guard, idle warning, models, fallbacks,
        // accounts, language, test workers), shared with the CLI (scripts/run.js)
        // #272: the real runs holding a slot when a suite step starts share the machine's test workers
        // (not a parent lending its slot, a parked run or one in its PR monitor); the asking run counts at least once
        ...runOptionsFromSettings({ settings, ws, mock, activeRuns: () => Math.max(1, slotHolders([...active.values()]).length) }),
        // #97: a child run's parent's orchestrator AI over the setting (a resumed or recovered run keeps its recorded one)
        ...(orchestrator ? { orchestrator } : {}),
        // #908: and its parent's Accounts v2 flag and workspace (a resumed child too)
        ...active.get(parent?.run_id)?.childAccountOptions(),
        // #337: tonight's limits, read at each check (a raise reaches the run at its next one)
        nightLimits: () => nightLimits.tonightLimits(ws.oracle || path.join(ws.root, 'oracle')),
        // `type: workflow` steps (#174): each child is a normal run of this service, linked to this one
        parent, startChild: (spec) => startChildRun(run, spec),
        // simulation runs never touch git: the agents are mocked and work in the repository folder
        worktreesDir: mock ? null : ws.worktrees,
        // concurrent runs share the monthly budgets
        peerSessions: () => peerSessions(run),
        // `persona: random` agents become one of the user's agents (Agents menu)
        personas: agents.listAgents(ws.agents).filter((a) => !a.system && !a.error),
        // CI waiting on a PR whose account ran out of Actions minutes reports it instead of waiting
        actionsQuota: async (owner) => actionsUsage.quotaExhausted(await actionsUsage.getActionsUsage({ owner, includedMinutes: +settings.actionsIncludedMinutes || 0, timeZone: settings.timeZone })),
        // #381: the project map's analyze step runs the Oracle's architecture analysis with the service's Oracle
        architectureOracle: () => ({ oracle: ctx.oracleService?.(), agent: agents.readAgent(ws.agents, agents.ORACLE_ID) }),
        // #378: the Refactor proposals workflow ranks with the Refactor tab's Product Owner (channels/refactor.js)
        refactorPriorityOptions: (projectId) => ctx.refactorPriorityOptions?.(projectId) || null,
        probe: prMonitorProbe(ctx, () => run),
        // #423: back to work after only waiting (a gate's answer, a PR fix round): the slot queue
        waitForSlot: () => slotAgain(run),
        fixRequest: buildFixRequest, // #423: a red check's or a conflict's fix round: each failed check's name and link, quoted as data
      });
      if (!mock) {
        // the runs in progress have not written their usage to disk yet
        const problems = usage.preflight(run.wf, usage.withPeerUsage(budget, peerSessions(run), settings.prices), resolveCommand, run.inputs);
        if (problems.length) throw new Error(problems.join('\n'));
      }
      budgetAt.set(run.runId, baselineAt);
      if (recover?.ciWait) Object.assign(run, { ciWait: recover.ciWait }); // #614: it goes on waiting without a slot
      active.set(run.runId, run);
      // runs/<id>/owner.json with a heartbeat (#112): another app process sees the run as running, not interrupted
      run.owner = recover?.owner || runOwner.claimRun(run.runDir);
    } finally {
      reserved.delete(slot);
    }
    releaseStarted(run, recover);
    const recorder = new Recorder(run.runDir, run.wf.observability?.capture?.redact);
    const runInfo = {
      runId: run.runId, workflow: run.wf.metadata?.name || path.basename(run.file), mock: !!run.mock,
      project: run.projectId ? projects.listProjects(ws.projects).find((p) => p.id === run.projectId)?.name || run.projectId : null,
      // the run's display title (#84), read when a notice is made: the owner can change it meanwhile
      get title() { return ctx.liveTitle(run).title; },
    };
    // a resumed run shows the PR of the run it resumes until one of its steps reports one
    // (a recovered run, its own)
    const prOf = recover?.runId || resume?.runId;
    run.pr = prOf ? runs.runPr(ws.runs, prOf) : null;
    seedAdvice(run, recover);
    run.on('event', (ev) => {
      try { recorder.write(ev); } catch (e) { console.error('recorder:', e); }
      ctx.indexEvent(run, ev);
      const pr = ev.type === 'step.finished' ? prOfOutput(ev.output) : null;
      if (pr) run.pr = pr;
      if (run.pr) ctx.refreshLivePr(run, pr || ev.type === 'workflow.finished' ? 0 : 15000).catch((e) => console.error('run PR:', e.message));
      if (ev.type === 'workflow.finished') runEnded(run);
      // a local preview lives only while its gate is open (the build front's area, phase 4: an engine
      // without that front has no previews to stop)
      if (ev.type === 'approval.resolved' || ev.type === 'workflow.finished') {
        ctx.stopLocalPreview?.({ runId: run.runId, reason: ev.type === 'approval.resolved' ? 'the gate was answered' : 'the run ended' });
      }
      if (ev.type === 'worktree.merged') ctx.afterLocalMerge(run, ev).catch((e) => console.error('after local merge:', e));
      // #405: pre-existing failures are tracked, and a merge starts the base check (areas/base-health.js)
      try {
        if (ev.type === 'step.finished') ctx.afterStepFinished(run, ev).catch((e) => console.error('base health:', e.message));
        if (ev.type === 'worktree.merged') ctx.afterBaseMerge(run, ev);
      } catch (e) { console.error('base health:', e.message); }
      // #787: the whole suite after a hotfix ended: a red one files the fix issue, notifies and starts the base's CI
      if (ev.type === 'step.finished' && ctx.afterHotfixStep) ctx.afterHotfixStep(run, ev).catch((e) => console.error('hotfix verify:', e.message));
      if (ev.type === 'workflow.started' || ev.type === 'run.then') ctx.recordChain?.(run, ev);
      noteAdvice(run, ev);
      events.emit('run:event', ev);
      prCardChanged(ctx, run, ev);
      replyPrFix(run, ev); // #811: a fixed round answers its threads
      onLifecycle(ev);
    });
    // the run's start, end and waits: the active-run mark, the caller's onFinished, the notice and the
    // roadmaps' dispatch
    function onLifecycle(ev) {
      if (ev.type === 'workflow.started' || ev.type === 'run.recovered') markActiveRun(run.runId, runInfo);
      if (ev.type === 'workflow.finished') markActiveRun(run.runId, null);
      if (ev.type === 'workflow.finished' && onFinished) {
        try { onFinished(ev); } catch (e) { console.error('run finished:', e.message); }
      }
      // a gate's notice carries its phone page link while Phone gates is on (#226)
      // #417: its issues keyed as the Backlog shows them (L-1 for a local issue; an older run's marked first, #207)
      const issues = ctx.withLocalRunIssues && Array.isArray(run.issues) ? ctx.withLocalRunIssues({ issues: run.issues }, run.projectId).issues : run.issues;
      // #741: a document run's interview gate sends the document's one nudge (notifications area), never the run's notice
      if (ev.type === 'approval.requested' && ev.step_id === 'interview_answers' && isDocumentOnHold(run) && ctx.documentWaits) ctx.documentWaits(run, ev);
      else ctx.notify(notifier.runNotice(ev, runInfo, { gateLink: ctx.phoneGateLink() }), { projectId: run.projectId, issue: issues?.map(issueLabel).join(', ') || null });
      if (ev.type === 'workflow.finished') afterRunFinished(run, ev);
      // #423: a run that starts only waiting (run-queue.js givesSlotBack) gives its slot back: the roadmaps' next
      // items may start in its place, as after a run's end
      if (givesSlotBack(run, ev)) dispatchSoon();
    }
    run.once('interrupted', () => runEnded(run)); // #651: stopped for a restart, no workflow.finished; its mark stays
    adoptResumedRun(run, resume);
    named('run', () => run.start()); // #975: what the run does later is the run's, not its start channel's
    return { runId: run.runId, runDir: run.runDir };
  }

  // A failed roadmap item's run resumed from a step (#100): the new run takes its place. #587: a roadmap its
  // failure paused runs again: the dispatch fills its other free slots (else they waited for the next event)
  function adoptResumedRun(run, resume) {
    if (!resume?.runId || !run.projectId) return;
    try {
      if (roadmaps.adoptResumed(ctx.ws.backlog, run.projectId, resume.runId, run.runId)) dispatchSoon();
    } catch (e) { console.error('roadmap resume:', e); }
  }

  // A child run waits until slotProblem lets it start (#175), the limit per project included, then
  // reserves the slot in the same tick as the check that let it through: children of a foreach step
  // start together and must see each other's reservation. The parent's stop ends the wait. #424: `queued`
  // (run-queue.js childEntry) lists a new child's wait in the run queue meanwhile.
  async function waitForSlot(slot, signal, onWait, queued) {
    let told = false;
    for (let busy = slotProblem(slot, slot); busy; busy = slotProblem(slot, slot)) {
      if (signal?.aborted) break;
      if (!told) { told = true; onWait?.(busy); addWaiter(slot, queued); queueMoved(); }
      await new Promise((resolve) => setTimeout(resolve, SLOT_POLL_MS));
    }
    if (dropWaiter(slot)) queueMoved();
    if (signal?.aborted) throw new Error('Cancelled: the parent run was stopped before this child run could start.');
    reserved.add(slot);
  }

  // A child run of a `type: workflow` step (#174, WorkflowRun startChild): started like any run of the
  // parent's project and mode, its gates waiting for the owner; resolves `finished` when it ends.
  // previous: { run_id, status } the child a resumed parent's previous run started for this item (#175):
  // reused when it succeeded, else resumed from where it stopped (the step Resume from step… suggests,
  // its gate when that step lies past a decided one: a gate always asks again), else started afresh.
  async function startChildRun(parentRun, /** @type {{ file: string, inputs: any, parent: any, label?: string, signal?: AbortSignal | null, previous?: any }} */ { file, inputs, parent, label, signal = null, previous = null }) {
    let done;
    const finished = new Promise((resolve) => { done = resolve; });
    const step = `${parentRun.wf.metadata?.name || path.basename(parentRun.file)}, step ${parent.step_id}${label ? `: ${label}` : ''}`;
    const child = {
      parent, signal,
      onFinished: (ev) => done({ status: ev.status, outputs: ev.outputs || {}, error: ev.error, ...childRunTotal(ev.summary) }),
      onSlotWait: (why) => parentRun.emitEvent('log', { level: 'info', step_id: parent.step_id, message: `${parent.step_id}: a child run${label ? ` (${label})` : ''} waits for a free slot: ${why}` }),
      notices: [{ level: 'info', message: `Child run of ${parentRun.runId} (${step}).` }],
    };
    const old = previous?.run_id && ctx.ws ? runs.readRun(ctx.ws.runs, path.basename(String(previous.run_id))) : null;
    if (old?.status === 'success') {
      return { runId: old.runId, reused: true, stop: () => {}, finished: Promise.resolve({ status: 'success', outputs: old.outputs || {}, error: null, cost_usd: old.costUsd + (old.childrenCostUsd || 0) }) };
    }
    let started = null;
    if (old && old.status !== 'running') {
      try {
        // a child paused with its parent (#368) continues where it paused
        const o = old.status === 'paused' ? null : ctx.resumeOptions({ runId: old.runId });
        const at = o?.steps.find((s) => s.id === o.suggested);
        const fromStep = o ? at?.blockedBy || o.suggested : old.paused?.step;
        if (!fromStep) throw new Error('no step to resume from');
        child.notices = [{ level: 'info', message: `Child run of ${parentRun.runId} (${step}), resuming ${old.runId} from ${fromStep}.` }];
        started = { ...(await ctx.resumeRun({ runId: old.runId, step: o ? fromStep : undefined, mock: parentRun.mock }, child)), resumedFrom: old.runId };
      } catch (e) {
        if (signal?.aborted) throw e;
        parentRun.emitEvent('log', { level: 'warn', step_id: parent.step_id, message: `${parent.step_id}: child run ${old.runId} could not be resumed (${e.message}); starting it again.` });
      }
    }
    // #97: a child runs on its parent's orchestrator AI, not on a setting changed since
    started ||= await startWorkflowRun({ file, inputs, mock: parentRun.mock, projectId: parentRun.projectId, orchestrator: parentRun.orchestratorAI, ...child });
    return {
      runId: started.runId, finished, stop: () => active.get(started.runId)?.stop(),
      pause: () => active.get(started.runId)?.pause(), cancelPause: () => active.get(started.runId)?.cancelPause(),
      ...(started.resumedFrom ? { resumedFrom: started.resumedFrom } : {}),
    };
  }

  // Provider config of a run's workflow: the live one, or the workflow file named in its events.
  // Not projectWorkflowFile (#799): the run lists call this per row and that one runs git; a workflow
  // only the repository declares only leaves its provider config out of the row.
  function runWorkflow(runId, file) {
    const live = active.get(runId);
    if (live) return live.wf;
    try { return loadWorkflow(ctx.workflowPath(file).file); } catch { return {}; }
  }

  const runIsLive = (runId) => ['pending', 'running'].includes(active.get(runId)?.status);
  // Whether a run is alive in this process or in another app process on the workspace (#112).
  const runAlive = (runId) => {
    const id = path.basename(String(runId || ''));
    return !!id && (runIsLive(id) || (!!ctx.ws && runOwner.runOwnedElsewhere(path.join(ctx.ws.runs, id))));
  };

  // A live run (any app process) of one of these issues, or null (#112: no duplicate work). #699: the same
  // issue is the same repository's too (sameWork): #2 of another repository is other work.
  function liveRunForIssues(issues) {
    const wanted = (issues || []).filter((i) => i != null && i !== '');
    if (!wanted.length || !ctx.ws) return null;
    const holds = (r) => (r.issues || []).some((i) => wanted.some((w) => sameWork(w, i)));
    const mine = [...active.values()].find(holds);
    if (mine) return { runId: mine.runId, issues: mine.issues, runningElsewhere: null };
    return runs.listRuns(ctx.ws.runs).find((r) => r.status === 'running' && r.runningElsewhere && holds(r)) || null;
  }

  // Before a restart (the code changed on disk, #83): refuses while runs are in progress unless
  // the user confirmed interrupting them. Returns the runs the restart interrupts (to resume after it). A start still under way
  // (e.g. cloning its repository) has no run to resume yet: the restart waits until it resolves.
  function prepareRestart({ interruptRuns = false } = {}) {
    if (reserved.size) {
      throw new Error(`${reserved.size} run${reserved.size > 1 ? 's are' : ' is'} starting: restart when ${reserved.size > 1 ? 'they have' : 'it has'} started, to have ${reserved.size > 1 ? 'them' : 'it'} listed for resume.`);
    }
    const list = activeRuns().map((r) => ({ runId: r.runId, workflow: r.workflow }));
    if (list.length && !interruptRuns) {
      throw new Error(`${list.length} run${list.length > 1 ? 's are' : ' is'} in progress: confirm the restart to interrupt ${list.length > 1 ? 'them' : 'it'} (${list.map((r) => r.runId).join(', ')}).`);
    }
    return { interrupted: list };
  }

  // run worktrees left behind (#202): every run not in progress here, live in another app process
  // or waiting at a human gate loses its folder (its branch keeps the work), and the scratch of
  // runs that ended days ago goes (#201). At startup and every 30 minutes; one pass at a time. Then the dependency
  // cache's entries no worktree links any more (#198: unused for 14 days, or over the size cap)
  let cleaning = null;
  const cleanupRunWorktrees = () => {
    cleaning ??= named('worktree cleanup', cleanupPass).finally(() => { cleaning = null; });
    return cleaning;
  };
  // the worktree folders the runs of `active` use (a resumed run's is the earlier run's, #406)
  const activeWorktreeDirs = () => [...active.values()].flatMap((r) => [r.worktree?.dir, r.resume?.worktree?.dir, path.join(ctx.ws.worktrees, r.runId), path.join(ctx.ws.worktrees, `${r.runId}-base`), path.join(ctx.ws.worktrees, `${r.runId}-green`)]).filter(Boolean);
  const cleanupPass = async () => {
    if (!ctx.ws) return [];
    const removed = await cleanupWorktrees({
      worktreesDir: ctx.ws.worktrees, runsDir: ctx.ws.runs,
      active: activeWorktreeDirs,
    });
    cleanupRunCopies({ runsDir: ctx.ws.runs, active: () => [...active.keys(), ...[...active.values()].map((r) => r.throwawayCopy).filter(Boolean)] }); // #598
    try { pruneDepsCache({ cacheDir: path.join(ctx.ws.cache, 'deps') }); } catch (e) { console.error('dependency cache cleanup:', e.message); }
    // #200: the Rust build cache under its 30 GB cap, never a slot a run's checkout holds
    try { pruneBuildCache({ cacheDir: path.join(ctx.ws.cache, 'cargo') }); } catch (e) { console.error('build cache cleanup:', e.message); }
    return removed;
  };

  const {
    askRunPrFix,
    closeRunPr,
    mergeRunPr,
    replyPrFix,
  } = prActions(ctx, liveRun, active);

  return {
    active,
    activePeerSessions,
    activeRuns,
    askRunPrFix,
    cleanupRunWorktrees,
    closeRunPr,
    isRunning,
    keepInterruptedMarks,
    liveRun,
    liveRunForIssues,
    memoryHold,
    mergeRunPr,
    nextQueuedRun,
    notifyInterruptedRun,
    passedGates,
    prepareRestart,
    reportInterruptedRun,
    runAlive,
    runIsLive,
    runQueue,
    runSlots,
    runsOverview,
    runWorkflow,
    slotProblem,
    startWorkflowRun,
    stopDispatchTimers,
    stopStray,
    strayProcesses,
    watchStrayProcesses,
  };
};

// #134: a real run's agents commit with the project's effective Git identity: a start notice before the first
// commit when it is missing or a machine address (Git would make up `<user>@<host>.local`). Warns, never refuses:
// the run's own merges already fall back to an identity of their own (worktree.js identityArgs). A simulated
// run commits nothing of the owner's: no check.
async function warnGitIdentity({ mock, inputs, project }, notices) {
  const dir = inputs?.repo_path || project?.folder;
  if (mock || !dir || !fs.existsSync(dir)) return;
  const notice = identityNotice(await commitIdentity(dir));
  if (!notice) return;
  console.warn(notice.message);
  notices.push(notice);
}
