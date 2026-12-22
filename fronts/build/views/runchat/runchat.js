// Old chat links and the saved preference now open Activity in the same Run screen.
// Dedicated writing and arena workflows still own their conversations.
window.openRunChat = function openRunChat({ runId, workflow, running = false }) {
  if (workflow === 'writer-reviewer' && window.openDuoRun) return window.openDuoRun(runId, { running });
  if (workflow === 'ai-arena' && window.openArenaRun) return window.openArenaRun(runId, { running });
  const known = state.runs.has(runId);
  if (!known && running) followRunActivity(runId, workflow);
  if (known || running) {
    state.runId = runId;
    showView('run');
  } else {
    window.openPastRun(runId);
  }
  switchTab('activity');
};
