// @ts-check
// #424: the run queue (channel runs:queue, the Runs screen's Queue and Waiting sections, the sidebar's queue
// indicator), built by areas/runs.js from its own state. `queued`: who waits for a free run slot, in the order they
// get it: the runs going back to work (slotAgain, #423: `slotQueued`) first, then the new child runs waiting in
// waitForSlot (`slotWaiters`, filled through childEntry), then the roadmaps' items no slot lets start
// (areas/roadmap.js queuedRoadmapItems). `waiting`: the live runs that only wait (onlyWaits) and are not queued: for
// a gate's answer (first, also in a PR monitor) or a person's merge (PR monitor). "Since": a run going back, when
// slotAgain queued it (`slotQueuedAt`); a merge, when its PR monitor step began (`prMonitorSince`); the first time
// the queue saw it (`seen`, in memory) only when neither is set.
// #916 nextNewRun: the first queued run that has not started yet, with what its start gets (a child's, kept by childEntry;
// an item's is areas/roadmap.js queuedItemStart). Only for the service: the queue's entries, which every window receives,
// never have it.
// #741 `documents`: the document runs (write-doc of a Documents item, DocModel.isDocItemRun) waiting for the person, on hold like a pull request
// and never among `waiting`: { runId, projectId, title (the document's), item, document, waitsFor, questions?, gate,
// since }. waitsFor (DocModel.gateStop): 'interview' (its interview_answers gate, `questions` asked), 'review' (edit),
// 'sign' (approval), 'issues' (issues_blocked), else 'gate'. A failed document run is in neither list: it shows as failed.

const DocModel = require('@craftorio/shared/doc-model');

/**
 * @typedef {{ file: string, inputs: any, mock: boolean, agentOverrides?: any, orchestrator?: string | null, resume?: any, workspaceWorkflow?: boolean }} ChildStart
 *   what startWorkflowRun was given for it
 * @typedef {{ title: string, issue: number | null, start: ChildStart }} QueueEntry
 * @param {{ active: Map<string, any>, onlyWaits: (r: any) => boolean, runLabel: (r: any) => string, isDocumentRun?: (r: any) => boolean, ctx: any }} deps
 */
function createRunQueue({ active, onlyWaits, runLabel, isDocumentRun = () => false, ctx }) {
  /** @type {Map<any, QueueEntry & { since: number }>} slot → the child run waiting for it */
  const slotWaiters = new Map();
  /** @type {Map<string, number>} "<returning|merge>:<runId>" → when the queue first saw it */
  const seen = new Map();
  const seenAt = (/** @type {string} */ key) => {
    if (!seen.has(key)) seen.set(key, Date.now());
    return seen.get(key);
  };
  // a key stays while its run still goes back (slotQueued) or still waits for a merge (prMonitor)
  const stillSeen = (/** @type {string} */ key) => {
    const [kind, runId] = key.split(/:(.*)/s);
    const r = active.get(runId);
    return kind === 'returning' ? !!r?.slotQueued : !!r?.prMonitor;
  };
  const iso = (/** @type {number | null | undefined} */ ms) => new Date(ms || Date.now()).toISOString();
  const issueOf = (/** @type {any} */ r) => r.issues?.[0]?.number ?? null;
  const titleOf = (/** @type {any} */ r) => {
    try { return String(ctx.liveTitle?.(r)?.title || runLabel(r)); } catch { return runLabel(r); }
  };

  // The queue entry of a new child run (null for a run with no parent: it never waits for a slot), named like a
  // run in a refusal (runLabel)
  /** @returns {QueueEntry | null} */
  function childEntry(/** @type {any} */ parent, /** @type {any} */ issues, /** @type {ChildStart} */ start) {
    if (!parent) return null;
    return { title: runLabel({ file: start.file, inputs: start.inputs }), issue: issues?.[0]?.number ?? null, start };
  }

  // A child run waits for `slot` (waitForSlot): listed once, from the first poll, until its wait ends
  function addWaiter(/** @type {any} */ slot, /** @type {QueueEntry | null | undefined} */ entry) {
    if (entry && !slotWaiters.has(slot)) slotWaiters.set(slot, { since: Date.now(), ...entry });
  }

  // Its wait for a slot ended (started, aborted or failed)
  const dropWaiter = (/** @type {any} */ slot) => slotWaiters.delete(slot);

  // A run that only waits: for a gate's answer when one is open (also in its PR monitor: a failed fix asks a gate,
  // engine/run/pr-fix.js), else for its PR's merge; the PR's link is kept either way while it is in its monitor
  function waitingOf(/** @type {any} */ r) {
    const gate = r.pendingGates?.()?.[0] || null;
    const merge = !gate && !!r.prMonitor;
    return {
      runId: r.runId, title: titleOf(r), issue: issueOf(r), waits: gate ? 'gate' : 'merge',
      pr: r.prMonitor ? r.pr?.number ?? null : null, prUrl: r.prMonitor ? r.pr?.url || null : null, gate: gate?.approval_id || null,
      since: gate?.requested_at || iso(merge ? r.prMonitorSince || seenAt(`merge:${r.runId}`) : r.startedAt),
    };
  }

  function runQueue(/** @type {string | null} */ projectId = null) {
    const mine = (/** @type {any} */ r) => !projectId || r.projectId === projectId;
    const live = [...active.values()].filter(mine);
    // `pr` only for a fix round of its PR monitor (engine/run/pr-fix.js waits for the slot with prMonitor still set)
    const returning = live.filter((r) => r.slotQueued).map((r) => ({
      runId: r.runId, title: titleOf(r), issue: issueOf(r), reason: 'returning', since: iso(r.slotQueuedAt || seenAt(`returning:${r.runId}`)), returning: true,
      ...(r.prMonitor && r.pr?.number ? { pr: r.pr.number } : {}),
    }));
    // a new child has no run of its own yet: its link is its parent run
    const children = [...slotWaiters].filter(([slot]) => mine(slot)).map(([slot, w]) => ({
      runId: null, parentRunId: slot.parentRunId || null, title: w.title, issue: w.issue, reason: 'slot', since: iso(w.since), returning: false,
    }));
    let items = [];
    try { items = ctx.queuedRoadmapItems?.(projectId) || []; } catch (e) { console.error('run queue: roadmap items:', /** @type {Error} */ (e).message); }
    const queued = [...returning, ...children, ...items].map((x, i) => ({ position: i + 1, ...x }));
    const waiting = live.filter((r) => onlyWaits(r) && !r.slotQueued && !isDocumentRun(r)).map(waitingOf);
    const documents = live.filter((r) => isDocumentRun(r) && r.status !== 'failed' && r.pendingGates?.()?.length).map(documentOf);
    for (const k of [...seen.keys()]) if (!stillSeen(k)) seen.delete(k);
    return { queued, waiting, documents };
  }

  /** @returns {{ run: { title: string, issue: number | null, projectId: string | null, itemId: string | null, parentRunId: string | null }, child: ChildStart | null } | null} */
  function nextNewRun() {
    const row = runQueue().queued.find((x) => !x.returning);
    if (!row) return null;
    const { title, issue, itemId = null, parentRunId = null } = row;
    // the children come first, in slotWaiters' order
    const [slot, waiter] = itemId ? [] : [...slotWaiters][0];
    return { run: { title, issue, projectId: row.projectId ?? slot?.projectId ?? null, itemId, parentRunId }, child: waiter?.start ?? null };
  }

  // #741 a document run waiting for the person: the document's title and where it stopped
  function documentOf(/** @type {any} */ r) {
    const gate = r.pendingGates()[0];
    const waitsFor = DocModel.gateStop(gate.step_id);
    const asked = r.ctx?.steps?.interview?.output?.questions;
    const title = typeof r.inputs?.title === 'string' && r.inputs.title.trim() ? r.inputs.title.trim() : titleOf(r);
    return {
      runId: r.runId, projectId: r.projectId || null, title, item: r.inputs?.item || null, document: r.inputs?.document || null, waitsFor,
      ...(waitsFor === 'interview' && Array.isArray(asked) ? { questions: asked.length } : {}),
      gate: gate.approval_id || null, since: gate.requested_at || iso(r.startedAt),
    };
  }

  return {
    addWaiter,
    childEntry,
    dropWaiter,
    nextNewRun,
    runQueue,
    slotWaiters,
  };
}

/**
 * #423, #614: whether with this event the run starts only waiting and gives its slot back, so the roadmaps look for the
 * next item: a human gate, its PR monitor, or the first read of its pull request's checks that keeps waiting (tests left
 * to the pull request; `ciWait` is set right after it, transitions.js pollAgain, so it is empty only on the first one).
 * @param {any} run
 * @param {any} ev
 */
const givesSlotBack = (run, ev) => ev.type === 'approval.requested'
  || (ev.type === 'step.started' && ev.step_type === 'pr_monitor')
  || (ev.type === 'step.probe' && ev.probe === 'pr_checks' && ['poll', 'rerun'].includes(ev.action) && run.inputs?.tests_where === 'ci' && !run.ciWait);

module.exports = { givesSlotBack, createRunQueue };
