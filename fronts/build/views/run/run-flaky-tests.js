// @ts-check
// #697: the known flaky tests a run met, in the Run screen's summary: every suite round of the run that moved a
// failed file to `flaky` (packages/engine/engine/suite-flaky.js: it failed in the whole round and passed rerun
// alone, recorded in the project's list, packages/engine/engine/flaky-tests.js), a clean round later included.
// One line per test file, the latest round's entry: its name, "passed alone" and how often the project met it
// ("4th time this week": the output's `week`, else `count`; the ordinal: packages/shared/i18n.js formatOrdinal).
// run.js calls flakyTestsHtml from renderRunSummary; it uses app.js globals (state, esc, t, I18n), read when called.

// the flaky entries of every suite output of the run, one per file (the latest), [] when none
function flakyTestsOf(runId) {
  const byFile = new Map();
  for (const e of state.runs.get(runId)?.events || []) {
    if (e.type !== 'step.finished' || e.output?.kind !== 'suite' || !Array.isArray(e.output.flaky)) continue;
    for (const f of e.output.flaky) if (f?.file) { byFile.delete(f.file); byFile.set(f.file, f); }
  }
  return [...byFile.values()];
}

function flakyTestsHtml(runId) {
  const flaky = flakyTestsOf(runId);
  if (!flaky.length) return '';
  const rows = flaky.map((f) => {
    const test = f.failures?.[0]?.test || '';
    const often = f.week ? t('run.flaky_this_week', { nth: I18n.formatOrdinal(f.week) }) : f.count ? t('run.flaky_times', { count: f.count }) : '';
    return `<li class="run-flaky-test" data-testid="run-flaky-test">
      <span class="mono text-cut" title="${esc(test ? `${f.file}: ${test}` : f.file)}">${esc(f.file)}</span>
      <span class="badge warn">${t('run.flaky_passed_alone')}</span>${often ? ` <span class="small muted">${esc(often)}</span>` : ''}</li>`;
  }).join('');
  return `<div class="run-flaky-tests fit-box" data-testid="run-flaky-tests">
    <div><b title="${esc(t('run.flaky_tests_help'))}">${t('run.flaky_tests')}</b></div>
    <ul class="small">${rows}</ul></div>`;
}
