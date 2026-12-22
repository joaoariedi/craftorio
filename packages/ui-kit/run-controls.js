// The Run screen's Stop button (#412), wired by run.js, and renderRunControls (its state).
// stopRuns, the roadmap stage menu's Stop (#412). Moved out of app.js; uses app.js globals (api,
// state, confirmDialog, errMsg, selectedView, showToast) and runLabel (run-meta.js),
// all read when called, never as it loads.

// Stops the run the Run screen shows (only that one).
async function stopRun() {
  const r = state.run;
  if (r?.status !== 'running') return;
  // a run past a human gate holds work the owner already approved: always ask (#112)
  const passed = ((await api.listActiveRuns().catch(() => [])) || []).find((x) => x.runId === r.id)?.passedGates || [];
  const why = passed.length ? t('run_controls.passed_human_gates', { count: passed.length, gates: passed.join(', ') }) : '';
  // its `type: workflow` steps' child runs in progress stop with it: always ask (#175)
  const kids = (r.childRuns || []).filter((c) => c.run_id && c.status === 'running');
  const children = kids.length ? t('run_controls.child_runs_will_stop', { count: kids.length, runs: kids.map((c) => c.label || c.run_id).join(', ') }) : '';
  if ((state.settings.confirmStop || passed.length || kids.length) && !(await confirmDialog(t('run_controls.stop_workflow'), t('run_controls.stop_and_resume', { why, children, r: runLabel(r) }), t('run_controls.stop')))) return;
  api.stopRun(r.id);
}

// #412: stops several runs (a roadmap stage's live runs), naming them first; false when not confirmed.
// The engine marks each cancelled item failed and pauses the roadmap (Resume / Retry / Skip).
async function stopRuns(runIds, what) {
  if (!runIds.length) return false;
  if (!(await confirmDialog(t('run_controls.stop_what', { what }), t('run_controls.runs_will_stop_no_gate', { count: runIds.length, runs: runIds.join(', ') }), t('run_controls.stop')))) return false;
  for (const id of runIds) await api.stopRun(id).catch((e) => showToast(t('run_controls.could_not_stop_the_run'), `${id}: ${errMsg(e)}`));
  return true;
}

// Stop is hidden in the past-run view.
function renderRunControls(r) {
  const running = r?.status === 'running' && !selectedView().past;
  $('#btn-stop').classList.toggle('hidden', !running);
  $('#btn-stop').title = running ? t('run_controls.stop_r_only_this_run', { r: runLabel(r) }) : '';
}
