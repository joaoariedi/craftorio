// The Run screen's tab row after the redesign (2026-11-28, the owner's Claude Design proposal): the run's title
// leads the row; a live run at a human gate reads "Waiting for you"; at most two actions show as buttons, the
// one the run's state calls for first, and every other action is an entry of the row's ⋮ menu with its old id;
// the run's stations (the Roadmap lane's) and its time and cost sit under the row; a failed run's banner says
// where it stopped and carries Resume from step… (the accent button) without a second question action.
// The page is the real one (test/renderer-app-harness.js), as in renderer-run-tabs-410.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('@craftorio/ui-kit/test/renderer-app-harness');

/** The Run screen showing run r1 → { app, el(id) (the fake element, or null) }. */
async function runScreen({ status = 'running', past = false, events = [], gate = false, trail = [] } = {}) {
  const app = loadApp({ api: { runChain: async () => null, listActiveRuns: async () => [], listRuns: async () => ({ runs: [] }) } });
  await app.boot();
  app.sandbox.__run = { id: 'r1', status, title: 'Add a /health endpoint', startedAt: Date.now() - 90000, finishedAt: status === 'running' ? null : Date.now(), workflow: 'software-development', file: 'software-development.yaml', inputs: {} };
  app.sandbox.__events = events;
  app.sandbox.__past = past;
  app.sandbox.__gate = gate;
  app.sandbox.__trail = trail;
  app.run(`(() => {
    const v = newRunView(); v.past = __past; v.run = __run; v.events = __events;
    if (__gate) v.approvals.set('a1', { approval_id: 'a1', run_id: 'r1', step_id: 'developer_check', message: 'Check it', choices: [{ id: 'approve', label: 'Approve' }] });
    if (__trail.length) { v.trail = new RunProgress.StepTrail(); for (const ev of __trail) v.trail.apply(ev); }
    state.runs.set('r1', v); state.runId = 'r1';
  })()`);
  app.run("showView('run')");
  await app.settle();
  app.run('render()');
  await app.settle();
  const el = (id) => app.created.find((c) => c.id === id) || app.elements.get(`#${id}`) || null;
  return { app, el };
}
const html = (e) => String(e?.innerHTML || '');
const plan = (app, r, ids, opts) => JSON.parse(app.run(`JSON.stringify(runActionPlan(${JSON.stringify(r)}, ${JSON.stringify(ids)}, ${JSON.stringify(opts || {})}))`));

test('runActionPlan: a live run shows no action button (Stop belongs to the row), all go to ⋮', async () => {
  const { app } = await runScreen();
  const p = plan(app, { status: 'running' }, ['btn-run-oracle', 'btn-run-watch', 'btn-run-diff', 'btn-run-analytics']);
  assert.deepEqual(p.buttons, []);
  assert.deepEqual(p.menu, ['btn-run-oracle', 'btn-run-watch', 'btn-run-diff', 'btn-run-analytics']);
});

test('runActionPlan: a failed run leaves Resume to its fail banner: no button on the row', async () => {
  const { app } = await runScreen();
  const p = plan(app, { status: 'failed' }, ['btn-run-oracle', 'btn-run-resume', 'btn-run-analytics'], { failBanner: true });
  assert.deepEqual(p.buttons, []);
  assert.equal(p.menu.length, 3, 'nothing is gone: every action is a ⋮ entry');
});

test('runActionPlan: an ended run with changes leads with Review changes (accent), then Resume from step…', async () => {
  const { app } = await runScreen();
  const p = plan(app, { status: 'success' }, ['btn-run-oracle', 'btn-run-resume', 'btn-run-diff', 'btn-run-analytics', 'btn-run-replay-map'], { past: true });
  assert.deepEqual(p.buttons, ['btn-run-diff', 'btn-run-resume']);
  assert.equal(p.primary, true);
  assert.deepEqual(p.menu, ['btn-run-oracle', 'btn-run-analytics', 'btn-run-replay-map']);
});

test('runActionPlan: an ended run without changes leads with Resume from step…, then Ask the Oracle', async () => {
  const { app } = await runScreen();
  assert.deepEqual(plan(app, { status: 'cancelled' }, ['btn-run-oracle', 'btn-run-resume', 'btn-run-analytics'], { past: true }).buttons, ['btn-run-resume', 'btn-run-oracle']);
});

test('runActionPlan: an accepted Write & Review run leads with Save to issue', async () => {
  const { app } = await runScreen();
  assert.deepEqual(plan(app, { status: 'success' }, ['btn-run-oracle', 'btn-run-resume', 'btn-run-save-issue', 'btn-run-analytics'], { past: true }).buttons, ['btn-run-save-issue']);
});

test('live controls retain their names, the chain shortcut and the Oracle menu', async () => {
  const { el } = await runScreen();
  const actions = html(el('run-actions'));
  assert.match(actions, /data-chain="edit"[^>]*><svg class="ui-icon"/);
  assert.match(actions, /data-chain="edit"[^>]*aria-label="\+ When it finishes…"/);
  for (const id of ['btn-run-oracle', 'btn-run-watch', 'btn-run-analytics']) assert.ok(actions.includes(`id="${id}"`));
  assert.doesNotMatch(actions, /run-pause/);
  assert.match(html(el('btn-stop')), /class="sr-only">Stop</);
});

test('the tab row: a finished run with changes shows Review changes as the accent button and the rest in a closed ⋮ menu', async () => {
  const { el } = await runScreen({ status: 'success', past: true, events: [{ type: 'worktree.ready', run_id: 'r1' }] });
  const row = html(el('run-actions'));
  assert.match(row, /<button type="button" class="btn sm primary" id="btn-run-diff"/);
  assert.match(row, /data-testid="run-actions-more"[^>]*><svg class="ui-icon"[^>]*>(?:(?!<\/button>).)*<\/svg><\/button>/, 'the kit\'s "more" icon (#503)');
  assert.match(row, /<div class="run-actions-pop hidden" data-run-more-pop>/, 'the menu is closed');
  assert.match(row, /role="menuitem"[^>]*id="btn-run-analytics"/, 'Open in Analytics is a ⋮ entry with its old id');
  assert.match(row, /aria-haspopup="menu" aria-expanded="false"/);
});

test('the tab row: the run\'s title, its workflow and Simulated lead the row (the Workflow panel no longer repeats them)', async () => {
  const { el } = await runScreen({ status: 'success', past: true });
  const title = html(el('run-screen-title'));
  assert.match(title, /data-testid="run-title-text"[^>]*>Add a \/health endpoint</);
  assert.match(title, /software-development/);
  assert.doesNotMatch(html(el('run-summary')), /run-title-text/);
});

test('a live run at a human gate reads "Waiting for you" (data-status="waiting"), as the run chat and the Roadmap say it', async () => {
  const { el } = await runScreen({ status: 'running', gate: true });
  const pill = el('run-screen-status');
  assert.equal(pill.dataset.status, 'waiting');
  assert.equal(pill.dataset.tone, 'warning');
  assert.equal(pill.textContent, 'Waiting for you');
});

test('a live run with no gate keeps "Running" (data-status="running")', async () => {
  const { el } = await runScreen({ status: 'running' });
  assert.equal(el('run-screen-status').dataset.status, 'running');
});

test('a failed check is red while the run is still polling and the station only shows its glyph', async () => {
  const { app, el } = await runScreen({ trail: [
    { type: 'step.started', step_id: 'pr_monitor', run_id: 'r1' },
    { type: 'step.probe', step_id: 'pr_monitor', probe: 'pr_checks', action: 'poll', state: 'pending', wake: false, reason_key: 'run.watcher_failed_log' },
  ] });
  const banner = el('run-screen-status');
  assert.equal(banner.dataset.status, 'running');
  assert.equal(banner.dataset.tone, 'error');
  assert.match(banner.textContent, /failed job/);
  const stations = app.run('runStationsHtml(selectedView())');
  assert.match(stations, /data-tone="error" class="run-station st-running run-st-live"/);
  assert.doesNotMatch(stations, /run-st-pill/);
  assert.equal(app.run("runTone('running', 'run.watcher_checks_running')"), 'info');
});

test('the stations row shows the run\'s time and cost', async () => {
  const { app } = await runScreen({ status: 'success', past: true });
  app.run("state.settings = { ...state.settings, costUnit: 'dollars' }"); // #143: tokens is the default; this test reads US$
  app.run('render()');
  await app.settle();
  const el = (id) => app.created.find((c) => c.id === id) || app.elements.get(`#${id}`) || null;
  assert.match(String(el('run-stats').textContent), /\$|US\$/);
});

test('a failed run\'s banner: where it stopped (the trail\'s last step), Resume from step… as the only primary action', async () => {
  const ts = new Date().toISOString();
  const trail = [{ type: 'step.started', step_id: 'secret_scan', ts, run_id: 'r1' }];
  const { el } = await runScreen({ status: 'failed', past: true, trail });
  const banner = html(el('run-fail-banner'));
  assert.match(banner, /data-testid="run-fail-where">Stopped at /);
  assert.match(banner, /class="btn sm primary" id="btn-banner-resume"/);
  assert.doesNotMatch(banner, /id="btn-banner-(?:sup|oracle)"/);
});

test('a gate only shows ready Oracle advice for an available option', async () => {
  const { app } = await runScreen({ gate: true });
  const advice = (value) => app.run(`runOracleAdvice(${JSON.stringify(value)}, [{ id: 'approve' }])`);
  assert.equal(advice(undefined), null);
  assert.equal(advice({ state: 'pending', option: 'approve', reason: 'Waiting' }), null);
  assert.equal(advice({ state: 'ready', reason: 'OK' }), null);
  assert.equal(advice({ state: 'ready', option: 'other', reason: 'OK' }), null);
  assert.equal(advice({ state: 'ready', option: 'approve', reason: 'OK' }).reason, 'OK');
});

test('#767 late Oracle advice moves the workflow default, preserving a manual choice, feedback and focus', async () => {
  const { app } = await runScreen({ gate: true });
  const doc = app.sandbox.document;
  const card = doc.createElement('div'), field = doc.createElement('textarea'), confirm = doc.createElement('button');
  card.className = 'run-gate';
  card.dataset.recommend = 'approve';
  const options = [{ key: 'approve', label: 'Approve' }, { key: 'change', label: 'Change' }];
  const rows = options.map(({ key, label }) => {
    const row = doc.createElement('div'), radio = doc.createElement('input'), button = doc.createElement('button');
    radio.className = 'gate-option-radio';
    radio.setAttribute('aria-label', label);
    button.dataset.choice = key;
    button.closest = () => row;
    row.contains = (node) => node === radio;
    row.querySelector = (sel) => sel === '.gate-option-radio' ? radio : button;
    return { row, radio, button };
  });
  card.querySelector = (sel) => sel === '.run-gate-feedback' ? field : confirm;
  card.querySelectorAll = (sel) => rows.map(({ row, button }) => sel === '.gate-option' ? row : button);
  const [approve, change] = rows;
  // The renderer harness has no native radio-group behaviour.
  let picked = approve.radio;
  for (const { radio } of rows) Object.defineProperty(radio, 'checked', {
    get: () => picked === radio, set(on) { if (on || picked === radio) picked = on ? radio : null; },
  });
  const shape = { options, recommend: { key: 'approve' } };
  const advice = { state: 'ready', option: 'change', reason: 'Missing coverage' };
  const sync = app.run('syncRunGateAdvice');
  sync(card, shape, null);
  assert.equal(card.dataset.recommend, 'approve');
  assert.equal(sync(card, shape, advice) === change.button, true);
  assert.equal(card.dataset.recommend, 'change');
  assert.equal(card._oracleRecommendation.reason, advice.reason);
  assert.equal(approve.button.getAttribute('aria-checked'), 'false');
  assert.equal(change.radio.checked, true);
  assert.equal(change.row.dataset.recommended, 'true');
  assert.match(confirm.textContent, /Change/);
  sync(card, shape, null);
  assert.equal(card.dataset.recommend, 'approve');
  assert.equal(approve.radio.checked, true);
  card._manualPick = true;
  doc.activeElement = approve.radio;
  sync(card, shape, advice);
  assert.equal(change.radio.checked, false);
  assert.equal(doc.activeElement === approve.radio, true);
  assert.equal(card.dataset.recommend, 'change');
  assert.match(confirm.textContent, /Approve/);
  card._manualPick = false;
  field.value = 'My feedback';
  doc.activeElement = field;
  sync(card, shape, advice);
  assert.equal(change.radio.checked, false);
  assert.equal(field.value, 'My feedback');
  assert.equal(doc.activeElement === field, true);
});

test('Oracle banners only accompany failure, pause and the wait for a failed job log', async () => {
  const { app } = await runScreen();
  const banner = (status, wait) => app.run(`runBannerAdvice({ status: '${status}', oracleAdvice: 'ready' }, { wait: '${wait}' })`);
  assert.equal(banner('success'), null);
  assert.equal(banner('running', 'run.watcher_checks_running'), null);
  assert.equal(banner('running', 'run.watcher_failed_log'), 'ready');
  assert.equal(banner('paused'), 'ready');
  assert.equal(banner('failed'), 'ready');
  const options = (status, option) => app.run(`runRecoveryOptions('${status}', '${option}', [{ step: 'test' }]).join(',')`);
  assert.equal(options('paused', 'resume'), 'resume,stay_paused');
  assert.equal(options('paused', 'stay_paused'), 'resume,stay_paused');
  assert.equal(options('failed', 'resume_test'), 'resume_test,other');
  assert.equal(options('failed', 'resume_unknown'), '');
  assert.equal(options('running', 'resume'), '');
  assert.equal(options('paused', 'unknown'), '');
});
