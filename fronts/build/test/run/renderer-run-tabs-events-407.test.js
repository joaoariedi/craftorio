// #407 acceptance tests (written before the code): the Run screen (fronts/build/views/run/run.js,
// run-header.js) with ONE tab row, a way back to the Runs list, the Events as a table, and the
// "Saved to issue" date in the interface language.
// - One tab row: a single role="tablist" on the Run screen whose tabs read Overview, Activity, Deliveries and comparison,
//   Diagnostics, 3D; every role="tab" has aria-controls naming an element with
//   role="tabpanel"; a run still opens on Overview (the only selected tab, its panel shown).
// - Way back: a breadcrumb "Runs › …" in the header; its "Runs" opens the Runs list
//   (Workflows › Runs: state.view 'workflows', state.workflowsTab 'runs').
// - Events as a table: one table row per event (time, translated type label with the raw code in a
//   <code>, step, one-line summary), a "View JSON" button per row, no raw JSON until asked; type
//   chips (Steps, Sessions, Logs, Actions), a search box and a "showing N of M" count.
// - pt-BR: the "Saved to issue" date is formatted in pt-BR (dd/mm/yyyy), and the new tab and chip
//   names are translated.
// Seams: the whole page (packages/ui-kit/test/agent-chat-page-harness.js: index.html parsed into
// mini-dom, every page script loaded), a past run opened through its public entry point
// (openPastRun, its events from the fake api.runEvents), clicks and typing on the rendered DOM.
// Required hooks (the developer adds them; everything else is found by role or text):
//   [data-testid="run-breadcrumb"]   the header's breadcrumb (its first link/button reads "Runs")
//   [data-testid="run-event"]        each event's row (the test id the E2E steps already use): a <tr> inside a <tbody> of a <table>
//   [data-testid="run-event-type"]   the row's type cell: the translated label and a <code> with the raw type
//   [data-testid="run-events-chip"]  each type filter chip (a button), text "Steps" / "Sessions" / "Logs" / "Actions" (a count may follow)
//   [data-testid="run-events-search"] the events' search box (an <input>; filters on `input`)
//   [data-testid="run-events-count"] the "showing N of M" text
// The events' panel is the element the Diagnostics tab's aria-controls names. Assumptions: "Saved to
// issue" reads run.issueSaves (as engine runs:readRun returns it), seeded here on the opened run;
// a row's "View JSON" button reads "View JSON" in English. pt-BR is applied the way Settings does
// (InterfaceLanguage.apply) once the run is open.
const test = require('node:test');
const assert = require('node:assert/strict');
const I18n = require('@craftorio/shared/i18n');
const { textOf } = require('@craftorio/ui-kit/test/mini-dom');
const { loadPage, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');

const RUN_ID = '20261201-100000-ab407407';
test.afterEach(() => I18n.setLanguage('en'));

const ev = (seq, type, extra = {}) => ({ seq, ts: `2026-12-01T10:00:0${seq}.000Z`, run_id: RUN_ID, type, ...extra });
// six events: one workflow, one step transition, two session streams, one log, one action
const EVENTS = [
  ev(1, 'workflow.started', { workflow: 'feature', version: '1', mock: true, inputs: { task: 'Tabs and events' }, steps: [{ id: 'develop' }, { id: 'review' }] }),
  ev(2, 'step.transition', { step_id: 'develop', from: 'develop', to: 'review', when: 'success' }),
  ev(3, 'session.stream', { session_id: 's-dev', step_id: 'develop', turn: 1, item: { kind: 'text', text: 'Reading the code' } }),
  ev(4, 'session.stream', { session_id: 's-dev', step_id: 'develop', turn: 1, item: { kind: 'text', text: 'Writing the tests' } }),
  ev(5, 'log', { level: 'info', step_id: 'develop', message: 'deps-407 installed' }),
  ev(6, 'action.executed', { step_id: 'develop', command: 'npm test', exit_code: 0, extra: { marker: 'json-only-407' } }),
];

const flat = (el) => textOf(el).replace(/\s+/g, ' ').trim();

/** The Run screen showing a past run (openPastRun), its events from api.runEvents, in `lang`.
 *  `byRun` gives other runs' events (api.runEvents(runId)); RUN_ID's default to EVENTS. */
async function openRun(lang = 'en', byRun = {}) {
  const all = { [RUN_ID]: EVENTS, ...byRun };
  const page = await loadPage({
    api: {
      runEvents: async (id) => (all[id] || []).map((e) => JSON.parse(JSON.stringify(e))),
      listActiveRuns: async () => [],
      listRuns: async () => ({ runs: [] }),
    },
  });
  page.sandbox.__runId = RUN_ID;
  page.run('openPastRun(__runId)');
  await settle(30);
  if (lang !== 'en') {
    // the owner picks the language in Settings while the Run screen shows (InterfaceLanguage.apply: the
    // screens' markup drawn again in it). Applied once the Run screen shows: Home's show() needs DOM
    // parts mini-dom lacks, and would stop the redraw before the Run screen.
    page.sandbox.__lang = lang;
    page.run('InterfaceLanguage.apply({ language: { interface: __lang } })');
    await settle(20);
  }
  assert.equal(page.run('I18n.getLanguage()'), lang, `the page shows ${lang}`);
  const view = page.$('#view-run');
  assert.equal(view === null, false, 'the Run screen (#view-run) is on the page');
  assert.equal(page.run('state.view'), 'run', 'openPastRun shows the Run screen');
  assert.equal(page.run('state.events.length'), all[RUN_ID].length, 'the run\'s events were replayed');
  return page;
}

const view = (page) => page.$('#view-run');
const tablists = (page) => view(page).querySelectorAll('[role="tablist"]');
const tabs = (page) => view(page).querySelectorAll('[role="tab"]');
const tabNamed = (page, re) => tabs(page).find((t) => re.test(flat(t))) || null;

// the element a tab's aria-controls names (null without one: mini-dom's getElementById('') would match any id-less element)
function panelOf(page, tab) {
  const id = tab.getAttribute('aria-controls');
  return id ? page.document.getElementById(id) : null;
}

// hidden by a class, the attribute, or an ancestor's
function isHidden(el) {
  for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentNode) {
    if (cur.classList.contains('hidden') || cur.hasAttribute('hidden')) return true;
  }
  return false;
}

/** Clicks the Diagnostics tab and returns the panel its aria-controls names. */
async function openEvents(page) {
  const tab = tabNamed(page, /^diagnostics\b/i);
  assert.equal(tab === null, false, 'the Run screen has an Diagnostics tab');
  tab.click();
  await settle(10);
  const id = tab.getAttribute('aria-controls');
  assert.equal(typeof id === 'string' && id.length > 0, true, 'the Diagnostics tab has aria-controls');
  const panel = page.document.getElementById(id);
  assert.equal(panel === null, false, `#${id} (the Diagnostics tab's panel) exists`);
  return panel;
}

const rowsOf = (panel) => panel.querySelectorAll('[data-testid="run-event"]');
const visibleRows = (panel) => rowsOf(panel).filter((r) => !isHidden(r));
const chip = (panel, re) => panel.querySelectorAll('[data-testid="run-events-chip"]').find((c) => re.test(flat(c))) || null;
const countText = (panel) => flat(panel.querySelector('[data-testid="run-events-count"]'));

// ---- one tab row ------------------------------------------------------------------------------------

test('#407 one tab row: the Run screen has exactly one role="tablist", with Overview, Activity, Deliveries and comparison, Events and 3D', { timeout: 60000 }, async () => {
  const page = await openRun('en');
  assert.equal(tablists(page).length, 1, 'one tablist on the Run screen');
  const names = tablists(page)[0].querySelectorAll('[role="tab"]').map((t) => flat(t).toLowerCase());
  for (const want of ['overview', 'activity', 'deliveries and comparison', 'diagnostics', '3d']) {
    assert.equal(names.some((n) => n === want || n.startsWith(`${want} `)), true, `a tab reads "${want}" (tabs: ${names.join(' | ')})`);
  }
});

test('#407 one tab row: every role="tab" has aria-controls naming an element with role="tabpanel"', { timeout: 60000 }, async () => {
  const page = await openRun('en');
  const all = tabs(page);
  assert.equal(all.length, 6, `six tabs (found ${all.length})`);
  const broken = all.filter((t) => {
    const id = t.getAttribute('aria-controls');
    const panel = id ? page.document.getElementById(id) : null;
    return !panel || panel.getAttribute('role') !== 'tabpanel';
  }).map((t) => `${flat(t)} → ${t.getAttribute('aria-controls')}`);
  assert.deepEqual(broken, [], 'tabs without a role="tabpanel" behind their aria-controls');
});

test('#407 one tab row: a run opens on Overview, the only selected tab, its panel shown', { timeout: 60000 }, async () => {
  const page = await openRun('en');
  const selected = tabs(page).filter((t) => t.getAttribute('aria-selected') === 'true').map((t) => flat(t).toLowerCase().replace(/\s*\d+$/, ''));
  assert.deepEqual(selected, ['overview']);
  const tab = tabNamed(page, /^overview\b/i);
  const panel = panelOf(page, tab);
  assert.equal(panel === null, false, 'the Overview tab names its panel (aria-controls)');
  assert.equal(isHidden(panel), false, 'the Overview panel shows');
  const activity = tabNamed(page, /^activity$/i);
  const activityPanel = panelOf(page, activity);
  assert.equal(isHidden(activityPanel), true);
  panel.querySelector('[data-testid="run-overview-activity"]').click();
  await settle(10);
  assert.equal(activity.getAttribute('aria-selected'), 'true');
  assert.equal(isHidden(activityPanel), false);
  await openEvents(page);
  assert.equal(isHidden(activityPanel), true);
});

// ---- way back ---------------------------------------------------------------------------------------

test('#407 way back: the header\'s breadcrumb starts with "Runs", which opens the Runs list', { timeout: 60000 }, async () => {
  const page = await openRun('en');
  const crumb = view(page).querySelector('[data-testid="run-breadcrumb"]');
  assert.equal(crumb === null, false, 'the Run screen has [data-testid="run-breadcrumb"]');
  const first = crumb.querySelector('a, button');
  assert.equal(first === null, false, 'the breadcrumb has a link or button');
  assert.match(flat(first), /^runs$/i);
  first.click();
  await settle(10);
  assert.equal(page.run('state.view'), 'workflows');
  assert.equal(page.run('state.workflowsTab'), 'runs');
});

// ---- events as a table --------------------------------------------------------------------------------

test('#407 events: one table row per event, each with "View JSON", and no raw JSON until asked', { timeout: 60000 }, async () => {
  const page = await openRun('en');
  const panel = await openEvents(page);
  const rows = rowsOf(panel);
  assert.equal(rows.length, EVENTS.length, 'one row per event');
  assert.deepEqual(rows.map((r) => r.localName), EVENTS.map(() => 'tr'), 'each row is a <tr>');
  assert.equal(rows.every((r) => r.closest('tbody') !== null && r.closest('table') !== null), true, 'the rows sit in a table\'s <tbody>');
  assert.equal(panel.querySelectorAll('pre').length, 0, 'no <pre> before View JSON');
  assert.equal(flat(panel).includes('json-only-407'), false, 'the raw JSON is not rendered yet');
  const buttons = rows.map((r) => r.querySelectorAll('button').find((b) => /view json/i.test(flat(b))) || null);
  assert.equal(buttons.filter((b) => b !== null).length, EVENTS.length, 'a View JSON button on every row');
  buttons[5].click(); // the action.executed row
  await settle(10);
  assert.equal(flat(panel).includes('json-only-407'), true, 'the event\'s JSON shows after View JSON');
  assert.match(flat(panel), /"command"\s*:\s*"npm test"/);
});

test('#407 events: a step.transition row shows a translated label and the raw code step.transition in a <code>', { timeout: 60000 }, async () => {
  const page = await openRun('en');
  const panel = await openEvents(page);
  const cells = rowsOf(panel).map((r) => r.querySelector('[data-testid="run-event-type"]')).filter((c) => c !== null);
  const cell = cells.find((c) => c.querySelectorAll('code').some((x) => flat(x) === 'step.transition')) || null;
  assert.equal(cell === null, false, 'a row\'s type cell has <code>step.transition</code>');
  const codeText = cell.querySelectorAll('code').map((x) => flat(x)).join(' ');
  const label = flat(cell).replace(codeText, '').trim();
  assert.match(label, /[A-Za-z]{3,}/, `a human label next to the code (cell: "${flat(cell)}")`);
  assert.equal(label.includes('.'), false, `the label is not the raw code (label: "${label}")`);
});

test('#407 events: chips Steps, Sessions, Logs and Actions; Sessions keeps only the session rows and the count reads 2 of 6', { timeout: 60000 }, async () => {
  const page = await openRun('en');
  const panel = await openEvents(page);
  for (const re of [/^steps\b/i, /^sessions\b/i, /^logs\b/i, /^actions\b/i]) {
    assert.equal(chip(panel, re) === null, false, `a chip ${re}`);
  }
  assert.match(countText(panel), /6\s+of\s+6/i, 'all six shown before filtering');
  chip(panel, /^sessions\b/i).click();
  await settle(10);
  const rows = visibleRows(panel);
  assert.equal(rows.length, 2, 'two rows after the Sessions chip');
  assert.equal(rows.every((r) => /session\.stream/.test(flat(r))), true, 'only session.* rows');
  assert.match(countText(panel), /2\s+of\s+6/i);
});

test('#407 events: the search box narrows the rows by text and updates the count', { timeout: 60000 }, async () => {
  const page = await openRun('en');
  const panel = await openEvents(page);
  const box = panel.querySelector('[data-testid="run-events-search"]');
  assert.equal(box === null, false, 'the Events panel has [data-testid="run-events-search"]');
  page.dom.type(box, 'deps-407');
  await settle(10);
  const rows = visibleRows(panel);
  assert.equal(rows.length, 1, 'one row matches "deps-407"');
  assert.match(flat(rows[0]), /deps-407/);
  assert.match(countText(panel), /1\s+of\s+6/i);
});

// ---- pt-BR ------------------------------------------------------------------------------------------

test('#407 pt-BR: the "Saved to issue" date follows the interface language (dd/mm/yyyy, not en-US)', { timeout: 60000 }, async () => {
  const page = await openRun('pt-BR');
  page.sandbox.__saves = [{ number: 12, url: 'https://github.com/o/r/issues/12', mode: 'comment', at: '2026-03-04T15:06:00.000Z' }];
  page.run('state.run.issueSaves = __saves; scheduleRender()');
  await settle(10);
  const line = view(page).querySelectorAll('a').find((a) => flat(a) === '#12')?.parentNode || null;
  assert.equal(line === null, false, 'the run shows its "Saved to issue #12" line');
  const text = flat(line);
  assert.match(text, /04\/03\/2026/, text);
  assert.doesNotMatch(text, /\b3\/4\/2026\b|\b[AP]M\b/, text);
});

test('#407 pt-BR: the single tab row has six tabs, none of them in English (Overview, Activity, Deliveries and comparison, Events)', { timeout: 60000 }, async () => {
  const page = await openRun('pt-BR');
  assert.equal(tablists(page).length, 1, 'one tablist on the Run screen');
  const names = tablists(page)[0].querySelectorAll('[role="tab"]').map((t) => flat(t).replace(/\s*\d+$/, ''));
  assert.equal(names.length, 6, names.join(' | '));
  assert.ok(names.some(name => /terminais/i.test(name)));
  assert.equal(names[1], 'Atividade');
  assert.deepEqual(names.filter((n) => /^(overview|activity|deliveries and comparison|diagnostics|artifacts|sessions|events)$/i.test(n)), []);
});

test('#407 pt-BR: the events\' chips are translated (not Steps, Sessions, Actions)', { timeout: 60000 }, async () => {
  const page = await openRun('pt-BR');
  const tab = tabs(page).find((t) => /^diagnóstico\b/i.test(flat(t))) || null;
  assert.equal(tab === null, false, `an "Diagnóstico" tab (tabs: ${tabs(page).map((t) => flat(t)).join(' | ')})`);
  tab.click();
  await settle(10);
  const panel = panelOf(page, tab);
  assert.equal(panel === null, false, 'the Diagnóstico tab names its panel (aria-controls)');
  const chips = panel.querySelectorAll('[data-testid="run-events-chip"]').map((c) => flat(c).replace(/\s*\d+$/, ''));
  assert.equal(chips.length >= 4, true, `four chips or more (found: ${chips.join(' | ')})`);
  assert.deepEqual(chips.filter((c) => /^(steps|sessions|actions)$/i.test(c)), []);
});

// ---- review round 1 ---------------------------------------------------------------------------------

const OTHER_ID = '20261201-110000-cd407407';
// another run with as many events as EVENTS (6), each naming "other-407"
const OTHER_EVENTS = EVENTS.map((e) => ({ ...e, run_id: OTHER_ID, ...(e.message ? { message: 'other-407 log' } : {}), note: 'other-407' }));

/** Opens another past run on the same page, the way the Runs list does (openPastRun). */
async function openOther(page, id) {
  page.sandbox.__otherId = id;
  page.run('openPastRun(__otherId)');
  await settle(30);
  assert.equal(page.run('state.view'), 'run', 'the Run screen shows the other run');
}

test('#407 events: two runs with the same number of events, the Diagnostics tab shows the rows of the run on screen', { timeout: 60000 }, async () => {
  const page = await openRun('en', { [OTHER_ID]: OTHER_EVENTS });
  let panel = await openEvents(page);
  assert.equal(rowsOf(panel).some((r) => /deps-407 installed/.test(flat(r))), true, 'the first run\'s log row');
  await openOther(page, OTHER_ID);
  panel = await openEvents(page);
  const rows = rowsOf(panel);
  assert.equal(rows.length, OTHER_EVENTS.length, 'one row per event of the run shown');
  assert.equal(rows.some((r) => /deps-407 installed/.test(flat(r))), false, 'no row of the first run is left');
  assert.equal(rows.some((r) => /other-407 log/.test(flat(r))), true, 'the shown run\'s log row');
});

test('#407 events: a workflow.finished row whose summary is an object never reads "[object Object]"', { timeout: 60000 }, async () => {
  const finished = ev(7, 'workflow.finished', { status: 'success', summary: { steps: 2, cost_usd: 0.12, outcome: 'merged' } });
  const page = await openRun('en', { [OTHER_ID]: [...OTHER_EVENTS, { ...finished, run_id: OTHER_ID }] });
  await openOther(page, OTHER_ID);
  const panel = await openEvents(page);
  const row = rowsOf(panel).find((r) => /workflow\.finished/.test(flat(r))) || null;
  assert.equal(row === null, false, 'a workflow.finished row');
  assert.equal(flat(row).includes('[object Object]'), false, flat(row));
});

const SESSION_TYPES = ['session.opened', 'session.closed', 'session.message_sent', 'session.message_received'];
const SESSION_EVENTS = [
  { ...EVENTS[0], run_id: OTHER_ID },
  ...[
    ['session.opened', { session: { id: 's-dev', agent: 'developer', provider: 'claude', model: 'claude-opus-5-5', status: 'idle' } }],
    ['session.message_sent', { step_id: 'develop', turn: 1, prompt: 'Implement the change' }],
    ['session.message_received', { step_id: 'develop', turn: 1, duration_ms: 1200, usage: { input_tokens: 10, output_tokens: 5 }, session: { status: 'idle' } }],
    ['session.closed', { status: 'closed', session: { status: 'closed' } }],
  ].map(([type, extra], i) => ({ ...ev(i + 2, type, { session_id: 's-dev', ...extra }), run_id: OTHER_ID })),
];

/** The label of each type cell (the cell's text without its <code>), by raw type. */
function typeLabels(panel) {
  const out = {};
  for (const r of rowsOf(panel)) {
    const cell = r.querySelector('[data-testid="run-event-type"]');
    const code = cell ? cell.querySelectorAll('code').map((x) => flat(x)).join(' ') : '';
    if (cell && code) out[code] = flat(cell).replace(code, '').trim();
  }
  return out;
}

test('#407 pt-BR: session.opened, session.closed, session.message_sent and session.message_received have translated labels', { timeout: 60000 }, async () => {
  const en = await openRun('en', { [OTHER_ID]: SESSION_EVENTS });
  await openOther(en, OTHER_ID);
  const enLabels = typeLabels(await openEvents(en));
  const pt = await openRun('pt-BR', { [OTHER_ID]: SESSION_EVENTS });
  await openOther(pt, OTHER_ID);
  const tab = tabs(pt).find((t) => /^diagnóstico\b/i.test(flat(t))) || null;
  assert.equal(tab === null, false, 'an "Diagnóstico" tab');
  tab.click();
  await settle(10);
  const ptLabels = typeLabels(panelOf(pt, tab));
  for (const type of SESSION_TYPES) {
    const label = ptLabels[type] || '';
    assert.match(label, /\p{L}{3,}/u, `${type}: a label next to its code (pt-BR: "${label}")`);
    assert.equal(label.includes('.') || label.includes('_'), false, `${type}: not the raw code ("${label}")`);
    assert.notEqual(label, enLabels[type], `${type}: the pt-BR label differs from the English one ("${label}")`);
  }
});

test('#407 the archived conversation and its sibling tabs stay on the same run', { timeout: 60000 }, async () => {
  const page = await openRun('en');
  for (const name of ['activity', 'deliveries and comparison', 'diagnostics', 'activity', 'overview']) {
    const tab = tabNamed(page, new RegExp(`^${name}\\b`, 'i'));
    tab.click();
    await settle(20);
    assert.equal(page.run('state.view'), 'run');
    assert.equal(page.run('state.runId'), RUN_ID);
    assert.equal(page.run('selectedView().past'), true);
    const selected = tabs(page).filter((t) => t.getAttribute('aria-selected') === 'true');
    assert.equal(selected.length, 1);
    assert.equal(selected[0], tab);
    assert.equal(isHidden(panelOf(page, tab)), false);
  }
});

test('Overview follows visit outcomes and only shows a merge when it was recorded', { timeout: 60000 }, async () => {
  const page = await openRun('en', { [RUN_ID]: [
    EVENTS[0],
    ev(2, 'step.started', { step_id: 'develop', visit: 1, step_type: 'check' }),
    ev(3, 'step.finished', { step_id: 'develop', visit: 1, output: { status: 'skipped' }, duration_ms: 800 }),
    ev(4, 'step.started', { step_id: 'develop', visit: 2, step_type: 'suite' }),
    ev(5, 'step.finished', { step_id: 'develop', visit: 2, output: { kind: 'suite', passed: 21, failed: 0 }, duration_ms: 900 }),
    ev(6, 'worktree.merged', { commit: 'ab345678901234567890' }),
    ev(7, 'workflow.finished', { status: 'success' }),
  ] });
  const panel = page.$('#run-overview');
  assert.match(flat(panel), /ab3456789/);
  assert.match(flat(panel), /21 passed/);
  assert.match(flat(panel.querySelector('[data-overview="0"]')), /Skipped/);
  assert.match(flat(panel.querySelector('[data-overview="1"]')), /Succeeded/);
  assert.equal(page.run('selectedView().trail.steps[0].status'), 'done', 'the shared trail stays intact');
});

test('Overview reports failed checks, retries and hung suites without an error field', { timeout: 60000 }, async () => {
  const page = await openRun('en', { [RUN_ID]: [
    EVENTS[0],
    ev(2, 'step.started', { step_id: 'develop', visit: 1, step_type: 'check' }),
    ev(3, 'step.finished', { step_id: 'develop', visit: 1, output: { status: 'fail' }, duration_ms: 800 }),
    ev(4, 'step.started', { step_id: 'develop', visit: 2, step_type: 'check' }),
    ev(5, 'step.finished', { step_id: 'develop', visit: 2, output: { status: 'pass' }, duration_ms: 900 }),
    ev(6, 'step.started', { step_id: 'review', visit: 1, step_type: 'suite' }),
    ev(7, 'step.finished', { step_id: 'review', visit: 1, output: { kind: 'suite', status: 'hang' }, duration_ms: 900 }),
    ev(8, 'workflow.finished', { status: 'failed' }),
  ] });
  const panel = page.$('#run-overview');
  assert.match(flat(panel.querySelector('[data-overview="0"]')), /Failed/);
  assert.match(flat(panel.querySelector('[data-overview="1"]')), /Succeeded/);
  assert.match(flat(panel.querySelector('[data-overview="2"]')), /Failed/);
  assert.match(flat(panel), /ran again/);
  panel.querySelector('[data-overview="1"]').focus();
  page.run("selectedView().trail.steps.push({step:'publish',visit:1,status:'running'});RunOverview.render(selectedView())");
  assert.equal(page.run('document.activeElement.dataset.overview'), '1');
});

test('Overview maps machine outcomes like the run chat without interpreting agent decisions as checks', { timeout: 60000 }, async () => {
  const visits = [['test_ids', 'missing'], ['secret_scan', 'error'], ['suite', 'unexpected'], ['agent', 'revise']];
  const page = await openRun('en', { [RUN_ID]: [EVENTS[0], ...visits.flatMap(([step, status], i) => [
    ev(2 + 2 * i, 'step.started', { step_id: step, step_type: step }),
    ev(3 + 2 * i, 'step.finished', { step_id: step, output: { kind: step, status }, duration_ms: 800 }),
  ])] });
  const panel = page.$('#run-overview');
  visits.forEach(([step], i) => {
    assert.match(flat(panel.querySelector('[data-overview="' + i + '"]')), step === 'agent' ? /Succeeded/ : /Failed/, step);
  });
});

// #822: a step that ended without an error but routed on a failure: the badge follows its result, not the step's status
for (const [step, field, results] of [
  ['ci', 'ci_status', [['failed', /Failed/], ['pending', /Waiting|Pending/], ['success', /Succeeded/]]],
  ['review', 'verdict', [['changes_requested', /Sent back|Changes requested/i], ['approved', /Succeeded/]]],
]) {
  test(`#822 Recent activity: each ${step} visit's badge follows its ${field}`, { timeout: 60000 }, async () => {
    const page = await openRun('en', { [RUN_ID]: [EVENTS[0], ...results.flatMap(([result], i) => [
      ev(2 + 2 * i, 'step.started', { step_id: step, visit: i + 1, step_type: 'agent' }),
      ev(3 + 2 * i, 'step.finished', { step_id: step, visit: i + 1, output: { [field]: result }, duration_ms: 800 }),
    ])] });
    const badges = results.map((_, i) => flat(page.$('#run-overview').querySelector(`[data-overview="${i}"] [data-testid="status-label"]`)));
    results.forEach(([result, label], i) => assert.match(badges[i], label, `visit ${i + 1} (${result}) of: ${badges.join(' | ')}`));
  });
}

// #822: every answer the bundled workflows' reviews give when they send the change back, and a CI that never ran
for (const [name, type, output, label] of [
  ['feature.yaml, the reviewer', 'agent', { results: { reviewer: { verdict: 'changes_requested' }, ui_reviewer: { verdict: 'approved' } } }, 'Sent back'],
  ['feature.yaml, the second reviewer', 'agent', { results: { reviewer: { verdict: 'approved' }, second_reviewer: { verdict: 'changes_requested' } } }, 'Sent back'],
  ['feature.yaml, all approved', 'agent', { results: { reviewer: { verdict: 'approved' }, second_reviewer: { verdict: 'approved' } } }, 'Succeeded'],
  ['fix.yaml, not approved', 'agent', { approved: false, findings: ['a.js:1: wrong'] }, 'Sent back'],
  ['fix.yaml, approved', 'agent', { approved: true, findings: [] }, 'Succeeded'],
  ['a human gate that was rejected', 'human_approval', { approved: false }, 'Succeeded'],
  ['a CI that did not run', 'agent', { ci_status: 'untested' }, 'Not run'],
]) {
  test(`#822 Recent activity and Diagnostics: ${name} reads "${label}"`, { timeout: 60000 }, async () => {
    const page = await openRun('en', { [RUN_ID]: [
      EVENTS[0],
      ev(2, 'step.started', { step_id: 'code_review', visit: 1, step_type: type }),
      ev(3, 'step.finished', { step_id: 'code_review', visit: 1, output, duration_ms: 800 }),
    ] });
    assert.equal(flat(page.$('#run-overview').querySelector('[data-overview="0"] [data-testid="status-label"]')), label);
    tabNamed(page, /^diagnostics\b/i).click();
    await settle(20);
    assert.equal(flat(page.$('#run-diagnostics').querySelector('[data-rd-step="0"] [data-testid="status-label"]')), label);
  });
}

test('Merged PR fills one shared receipt with its recorded details and opens Deliveries', { timeout: 60000 }, async () => {
  const page = await openRun('en', { [RUN_ID]: [
    EVENTS[0],
    ev(2, 'step.finished', { step_id: 'develop', output: { files_changed: ['a.js', 'b.js'] } }),
    ev(3, 'pr.monitor', { state: 'merged', number: 734, url: 'https://github.com/acme/app/pull/734' }),
    ev(4, 'step.finished', { step_id: 'pr_monitor', output: { commit: 'ab34567890123456' } }),
    ev(5, 'workflow.finished', { status: 'success' }),
  ] });
  const monitor = page.$('#run-pr-monitor');
  assert.match(flat(monitor), /#734/);
  assert.match(flat(monitor), /ab3456789/);
  const links = monitor.querySelectorAll('[data-pr-open]');
  assert.equal(links.length, 1);
  assert.match(flat(links[0]), /#734/);
  assert.equal(links[0].dataset.prOpen, 'https://github.com/acme/app/pull/734');
  monitor.querySelector('.rb-trigger').click();
  assert.equal(monitor.querySelector('.rb-expanded').hidden, false);
  assert.ok(monitor.querySelector('.pr-open-link'));
  assert.equal(flat(page.$('#run-overview .ro-result')), '');
  for (const name of ['activity', 'deliveries and comparison', 'diagnostics']) {
    tabNamed(page, new RegExp('^' + name, 'i')).click();
    await settle(20);
    assert.equal(monitor.querySelectorAll('.ro-receipt').length, 1);
    assert.match(flat(monitor), /ab3456789/);
    assert.ok(monitor.querySelector('[data-overview="artifacts"]'));
  }
  monitor.querySelector('[data-overview="artifacts"]').click();
  await settle(20);
  assert.equal(page.run('state.tab'), 'artifacts');
});
