// Service area: the workspace's SQLite index (packages/engine/domains/workspace/store.js, #76). Opened with the workspace;
// without it (node:sqlite missing, a locked or broken file) everything still works on the plain
// files, the notification center and the gate history excepted. What the engine emits is written
// to it here: the run's row, its pending gates and the memory guard's events (#1033).

const fs = require('fs');
const { releaseUsageIndex } = require('../../domains/local/local-usage');
const { MEMORY_EVENTS } = require('../../domains/machine/machine-profile');
const runs = require('../../domains/run/runs');
const { importGuardEvents } = require('../../domains/workspace');
const { openStore } = require('../../domains/workspace/store');
const { timedAs } = require('../../engine/blocking');

// #389: the background rebuild of the run index starts once the window had time for its first reads,
// and pauses between two runs so that what the screens ask for answers first
const REBUILD_DELAY_MS = 3000;
const REBUILD_PAUSE_MS = 20;

module.exports = (ctx) => {
  let store = null;
  let storeError = null;

  // recovering: the ids of the runs the start-up recovers (#607): their old gate closes too, without an
  // "interrupted" notice; #451: the gate a recovered run keeps open opens again with its run.recovered
  function openIndex({ recovering = [] } = {}) {
    closeIndex();
    storeError = null;
    try { store = openStore(ctx.ws); } catch (e) { storeError = e.message; console.error('index.db:', e.message); return; }
    // gates still open from the last time are of runs that did not survive: interrupted, never phantom
    // gates; a run alive here or in another process (#112, ctx.runAlive) keeps its own
    try {
      const alive = store.gates({ state: 'open', limit: 1000 }).map((g) => g.runId).filter((id) => ctx.runAlive?.(id));
      // (the runs group's, optional: #179 service/groups.js, the workspace group declares no other group)
      for (const g of store.interruptGates([...(ctx.active?.keys() || []), ...alive])) {
        if (recovering.includes(g.runId)) continue;
        ctx.notify({
          kind: 'run', event: 'gate_interrupted', title: `Gate interrupted: ${g.stepId || g.approvalId}`,
          body: `${g.headline || g.message ? `${String(g.headline || g.message).slice(0, 180)}\n` : ''}The app closed while run ${g.runId} waited here. Resume it from the run screen.`,
          target: { runId: g.runId },
        });
      }
    } catch (e) { console.error('index.db gates:', e.message); }
    // the run index catches up with runs/ in the background (a new or rebuilt index, or a new
    // READ_VERSION, reads every run once, one at a time: #389), after the window's first reads
    setTimeout(timedAs('run index rebuild', () => {
      if (ctx.ws) runs.rebuildIndexAsync(ctx.ws.runs, { pauseMs: REBUILD_PAUSE_MS }).catch((e) => console.error('run index:', e.message));
    }), REBUILD_DELAY_MS).unref?.();
    // #1033: and, once per index, the memory guard's events an older version left in the runs' logs
    setTimeout(timedAs('memory guard history', () => {
      if (ctx.ws) importGuardEvents(ctx.ws.runs, { pauseMs: REBUILD_PAUSE_MS }).catch((e) => console.error('memory guard history:', e.message));
    }), REBUILD_DELAY_MS).unref?.();
  }

  function closeIndex() {
    releaseUsageIndex(); // #389: the usage worker's pending saves to this index are dropped first
    try { store?.close(); } catch { /* already closed */ }
    store = null;
  }

  // What the engine emitted, written to the index: the run's row, its gates, the memory guard's events.
  function indexEvent(run, ev) {
    if (!store) return;
    try {
      // #451: a recovered run's kept gate (restoreGate) has no approval.requested of its own
      const opened = ev.type === 'approval.requested' ? ev.approval_id : ev.type === 'run.recovered' ? ev.kept_gate : null;
      if (opened) {
        const gate = run.pendingGates().find((g) => g.approval_id === opened);
        if (gate) store.openGate(run.runId, gate); // answered by a listener already: no gate to keep
      } else if (ev.type === 'approval.resolved') store.closeGate(run.runId, ev.approval_id, ev.withdrawn ? 'withdrawn' : 'resolved');
      else if (ev.type === 'workflow.finished') store.closeRunGates(run.runId, 'closed');
      else if (MEMORY_EVENTS.has(ev.type)) store.putGuardEvent(run.runId, ev);
      // summary.json is written with workflow.finished; workflow.started reaches events.jsonl through a
      // stream, so its row is read a moment later (a listing in between indexes it anyway)
      if (ev.type === 'workflow.finished') runs.indexRun(ctx.ws.runs, run.runId);
      if (ev.type === 'workflow.started') setTimeout(() => { try { if (store) runs.indexRun(ctx.ws.runs, run.runId); } catch { /* the next listing */ } }, 1000);
    } catch (e) { console.error('index.db:', e.message); }
  }

  // #1033: the memory guard's events since `from` (epoch ms), without opening a run's log; [] without the index. A run
  // deleted since the last listing is left out (its rows go with that listing, store.js deleteRuns).
  function memoryGuardEvents(from) {
    if (!store) return [];
    try {
      const events = store.guardEvents(from);
      if (!events.length) return [];
      // One directory read instead of a synchronous filesystem probe for every run.
      const kept = new Set(fs.readdirSync(ctx.ws.runs));
      return events.filter((e) => kept.has(e.run_id));
    } catch (e) { console.error('index.db:', e.message); return []; }
  }

  return {
    closeIndex,
    indexEvent,
    memoryGuardEvents,
    openIndex,
    // the workspace's index, null when it could not be opened (storeError says why)
    get store() { return store; },
    get storeError() { return storeError; },
  };
};
