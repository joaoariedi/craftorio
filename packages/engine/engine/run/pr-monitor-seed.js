// @ts-check
// The state a PR monitor step starts from (#809, #611, split from transitions.js like pr-fix.js): `monitorSeen`
// (a read's fingerprint, a change of it is a change of the card), `prMonitorSeed` (what a run recovered in its
// monitor knows before its first read, resume.js seedRecovery) and `startPrMonitorStep` (a second monitor of the
// same run, a hotfix's PR/MR to the work branch, starts afresh; #644: it opens the run's wait for the merge, which
// `leavePrMonitor` closes, so max_total_duration leaves it out). transitions.js spreads `prMonitorSeedMethods`
// into its methods and re-exports prMonitorSeed.

'use strict';

// #809: a read's fingerprint (pollPrMonitor), a change of it is a change of the card (#811: with the head and the requests)
const monitorSeen = (/** @type {any} */ r) => JSON.stringify([r.state, r.ci, r.review, r.conflicts, r.comments, r.result, r.head || null, (r.requests || []).map((/** @type {any} */ q) => [q.id, q.trusted])]);

// #809: what a run recovered in its PR monitor (resume.js seedRecovery) knows before its first read, from
// its log's `pr.monitor` events: it waits in the monitor (no run slot, areas/runs.js slotProblem), its last
// card, and when the card last changed (the slower pace after a day survives a restart)
function prMonitorSeed(/** @type {any[]} */ events, /** @type {string} */ stepId) {
  /** @type {{ prMonitor: string, prMonitorCard: object | null, prMonitorSeen: string | undefined, prMonitorChangedAt: number | undefined, prFixRounds: number, prFixInterrupted: object | null, prConflict?: object, prConflictTurns: number }} */
  const seed = { prMonitor: stepId, prMonitorCard: null, prMonitorSeen: undefined, prMonitorChangedAt: undefined, prFixRounds: 0, prFixInterrupted: null, prConflictTurns: 0 };
  for (const ev of events || []) {
    // #667: the last conflict's outcome (run/pr-conflict.js): a resolved one, or one the owner took, is not tried nor
    // asked again; one whose question the restart cut (`asked` last) asks again, with no other developer turn. The
    // developer's turns taken count towards the cap (MAX_CONFLICT_TURNS) after a restart.
    if (ev.type === 'pr.conflict' && ev.step_id === stepId) {
      seed.prConflict = { key: String(ev.key || ''), phase: ev.status, files: Array.isArray(ev.files) ? ev.files : [] };
      seed.prConflictTurns = Math.max(seed.prConflictTurns, Number(ev.turns) || 0);
    }
    // #811: the fix rounds taken count towards the limit after a restart; a round the restart cut (its last
    // `pr.fix` still `requested`) is told failed at the start (resume.js startRecovered), or the card keeps it running
    if (ev.type === 'pr.fix' && ev.step_id === stepId && (Number(ev.round) || 0) >= seed.prFixRounds) {
      seed.prFixRounds = Number(ev.round) || 0;
      seed.prFixInterrupted = ev.status === 'requested' ? { url: ev.url, round: seed.prFixRounds, ids: ev.ids, note: ev.note, requests: ev.requests } : null;
    }
    if (ev.type !== 'pr.monitor' || ev.step_id !== stepId || ev.error) continue;
    const seen = monitorSeen(ev);
    if (seen !== seed.prMonitorSeen) seed.prMonitorChangedAt = Date.parse(ev.ts) || undefined;
    seed.prMonitorSeen = seen;
    const { state, detail, checked_at: checkedAt, ci, review, conflicts, comments, result, merge_options: mergeOptions, head, requests, auto_merge: autoMerge } = ev; // #422: and the auto-merge's state
    seed.prMonitorCard = { state, detail, checked_at: checkedAt, ci, review, conflicts, comments, result, ...(mergeOptions ? { merge_options: mergeOptions } : {}), ...(head ? { head } : {}), ...(requests ? { requests } : {}), ...(autoMerge ? { auto_merge: autoMerge } : {}) };
  }
  return seed;
}

const prMonitorSeedMethods = {
  // #611: a run with two monitors (a hotfix's PR/MR to production, then to the work branch) watches the second one
  // afresh: the first one's card, merge commit, closer and draft state (#621) never leak into it. The first read after a restart keeps
  // prMonitorSeed's card (nothing watched yet in this process).
  startPrMonitorStep(/** @type {{ id: string }} */ step) {
    if (this.prMonitorWatched && this.prMonitorWatched !== step.id) {
      for (const k of ['prMonitorCard', 'prMonitorSeen', 'prMonitorChangedAt', 'prMergedCommit', 'prClosedBy', 'prMergeError', 'prCloseError', 'draftNoCheckSince', 'draftReady', 'draftReadyError', 'draftSaid', 'prConflict', 'prConflictTurns']) this[k] = undefined;
    }
    this.prMonitorWatched = step.id;
    this.openWait?.(step.id); // #644: waiting for the merge is not work (an agent the watcher calls is: turns.js workingTurn)
  },

  // #644: the monitor's PR/MR merged or closed (transitions.js endPrMonitor): the run no longer waits in it
  leavePrMonitor(/** @type {{ id: string }} */ step) {
    this.prMonitor = null;
    this.closeWait?.(step.id);
  },
};

module.exports = {
  monitorSeen,
  prMonitorSeed,
  prMonitorSeedMethods,
};
