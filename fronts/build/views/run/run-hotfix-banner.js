// @ts-check
// #787: a hotfix run (Fix with `hotfix` on) says so on every tab: the tests before the merge (module tests, smoke
// tests, each with what it said once it ran: passed, failed, nothing selected, none configured), the ones it
// postponed (the full suite after the merge; the E2E in the base's CI, or left to the person in Local). Once the
// step hotfix_verify ("Verifying after the hotfix") runs, its verdict: running, green (the run closes) or red, with
// "Revert the hotfix", which answers the hotfix_red gate's `revert` choice (a person's click, never automation).
// run.js calls renderHotfixBanner from its render and wires onHotfixBannerClick on #run-hotfix-banner; it uses the
// app.js and run.js globals (selectedView, $, esc, t, api, showToast, errMsg, scheduleRender), read when called.

const HOTFIX_VERIFY = 'hotfix_verify';
const HOTFIX_RED = 'hotfix_red';

function hotfixVerdict(v) {
  const events = v.events || [];
  const started = (id) => events.some((e) => e.type === 'step.started' && e.step_id === id);
  // red is the workflow's own decision (hotfix-lane.yaml: hotfix_verify goes to hotfix_red), never recomputed here
  if (started(HOTFIX_RED)) return 'red';
  const done = events.findLast((e) => e.type === 'step.finished' && e.step_id === HOTFIX_VERIFY);
  if (done) return done.output?.status === 'pass' ? 'green' : 'not_run';
  return started(HOTFIX_VERIFY) ? 'running' : null;
}

// what a check before the merge said (its last step.finished): pass, fail, not_run (nothing selected), skipped (the
// run went past it without running it: no smoke configured), or null while it has not run yet
function hotfixCheckState(events, id, next) {
  const done = events.findLast((e) => e.type === 'step.finished' && e.step_id === id);
  const s = done?.output?.status;
  if (s === 'pass' || s === 'not_run') return s;
  if (s) return 'fail';
  return events.some((e) => e.type === 'step.started' && e.step_id === next) ? 'skipped' : null;
}

// "Before the merge: module tests (passed), smoke tests (none configured)."; the E2E's place after the merge by mode
function hotfixTestsText(r, events) {
  const named = (key, state) => `${t(key)}${state ? ` (${t(`run.hotfix_test_${state}`)})` : ''}`;
  const ran = t('run.hotfix_ran', {
    module: named('run.hotfix_module_tests', hotfixCheckState(events, 'hotfix_tests', 'hotfix_smoke')),
    smoke: named('run.hotfix_smoke_tests', hotfixCheckState(events, 'hotfix_smoke', 'hotfix_review')),
  });
  const postponed = t('run.hotfix_postponed', { e2e: t(r.inputs?.mode === 'local' ? 'run.hotfix_e2e_local' : 'run.hotfix_e2e_ci') });
  return { ran, postponed };
}

function renderHotfixBanner() {
  const v = selectedView();
  const r = v.run;
  const box = $('#run-hotfix-banner');
  const on = !!r && !!globalThis.RunInputs?.isOn(r.inputs?.hotfix);
  const verdict = on ? hotfixVerdict(v) : null;
  const gate = verdict === 'red' ? [...v.approvals.values()].find((g) => g.step_id === HOTFIX_RED) : null;
  box.classList.toggle('hidden', !on);
  const tests = on ? hotfixTestsText(r, v.events || []) : null;
  const key = JSON.stringify([r?.id, on, verdict, gate?.approval_id, tests, window.I18n?.getLanguage?.()]);
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  if (!on || !tests) { box.innerHTML = ''; return; }
  const tone = { green: 'success', red: 'danger', running: 'info', not_run: 'warning' }[verdict];
  const revert = verdict === 'red'
    ? `<button type="button" class="btn sm danger" data-hotfix-revert="${esc(gate?.approval_id || '')}" data-run="${esc(gate?.run_id || r.id)}" data-testid="run-hotfix-revert"${gate ? '' : ' disabled'}>${esc(t('run.hotfix_revert'))}</button>`
    : '';
  const verdictHtml = verdict
    ? `<div class="run-hotfix-verdict" data-testid="run-hotfix-verdict" data-verdict="${esc(verdict)}"><b>${esc(t('run.hotfix_verify_step'))}</b> <span class="pill" data-tone="${tone}">${esc(t(`run.hotfix_verdict_${verdict}`))}</span>${revert}</div>`
    : '';
  box.innerHTML = `<div class="run-hotfix-head"><span class="pill" data-tone="warning">${esc(t('run.hotfix'))}</span>`
    + ` <span data-testid="run-hotfix-ran">${esc(tests.ran)}</span>`
    + ` <span class="muted" data-testid="run-hotfix-postponed">${esc(tests.postponed)}</span></div>${verdictHtml}`;
}

function onHotfixBannerClick(e) {
  const b = e.target.closest('[data-hotfix-revert]');
  if (!b || !b.dataset.hotfixRevert) return;
  b.disabled = true;
  api.resolveApproval(b.dataset.hotfixRevert, 'revert', '', b.dataset.run)
    .then((ok) => {
      if (ok === false) { b.disabled = false; showToast(t('run.the_gate_did_not_accept_the'), ''); return; }
      showToast(t('run.hotfix_revert_started'), '');
      scheduleRender();
    })
    .catch((err) => { b.disabled = false; showToast(t('run.could_not_answer_the_gate'), errMsg(err)); });
}
