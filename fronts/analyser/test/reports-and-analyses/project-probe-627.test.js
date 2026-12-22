// #627 (acceptance tests, written before the code): the Probe screen of a project (Understand › Probe): the last
// report told step by step in its own words, what was adjusted (with Undo), the decisions only shown, the next probe
// and its trigger, and each state of the screen.
// Seam: the rendered page (../project-page-helpers.js loadProjectPage) with a fake window.api; probeReport answers
// { report, limits, facts, decisions } and undoProbeAdjustment({ projectId, key }) the same. The data-testids:
// project-probe (data-state never | loading | running | waiting | finished | stopped | simulated | error), probe-summary,
// probe-step (data-step, data-status) with probe-step-outcome / -time / -waited / -todo, probe-broken-before,
// probe-unnoticed, probe-comparison, probe-fact (data-key) with probe-fact-undo, probe-decision (data-key), probe-run,
// probe-open-pr, probe-limits, probe-open-run, probe-run-error, probe-retry, probe-schedule (data-state on | off | none).
const test = require('node:test');
const assert = require('node:assert/strict');
const { deferred, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');
const L = require('@craftorio/ui-kit/test/run-launch-page');
const { loadProjectPage } = require('../project-page-helpers');

const PROJECT = { id: 'p1', name: 'Web Shop', repo: 'https://github.com/acme/web-shop.git', folder: '/ws/web-shop', exists: true, isGit: true, active: true };
const FIRST = { first: true, newly_failing: [], fixed: [] };
const step = (id, status, more = {}) => ({ id, status, worked: status === 'pass', duration_ms: 1000, what_to_do: '', ...more });
const REPORT = {
  run_id: 'old-probe', project_id: 'p1', started_at: '2026-12-16T10:00:00.000Z', finished_at: '2026-12-16T10:11:00.000Z', duration_ms: 660000, cost_usd: 0.42, complete: true,
  steps: [step('copy', 'pass', { tries: 1 }), step('install', 'pass', { tries: 1 }), step('suite', 'fail', { tries: 1, what_to_do: 'Fix the cart tests.' })],
  broken_before: ['cart totals rounds down'],
  break: { file: 'src/payments.js', description: 'a + b became a - b', noticed: false },
  unnoticed: [{ file: 'src/payments.js', description: 'a + b became a - b' }],
  commands: { install: 'npm ci' }, comparison: FIRST,
};
const DECISIONS = [
  { key: 'how_changes_land', value: 'remote', status: 'unchecked' },
  { key: 'when_release', value: 'milestone', status: 'cannot_see' },
  { key: 'ai_merge', value: 'see_first', status: 'cannot_see' },
];
const answerOf = (report, more = {}) => ({ report, limits: report ? { known: true, duration_ms: report.duration_ms, cost_usd: report.cost_usd } : { known: false }, facts: [], decisions: DECISIONS, ...more });
const triggers = (more = {}) => ({ enabled: true, configuring: false, intervalMs: 60000, rules: [], refused: [], problems: [], lastEvent: null, lastError: null, runs: [], ...more });

async function screen({ report = REPORT, answer = answerOf(report), project = {}, others, start, lang = 'en', trigger = triggers(), api = {}, before } = {}) {
  const engine = L.fakeEngine({ others, answer: start });
  const shop = { ...PROJECT, ...project };
  const page = await loadProjectPage({
    tab: 'probe',
    api: {
      getSettings: async () => ({ setupDone: true, lastProject: 'p1', language: { interface: lang } }),
      listProjects: async () => [shop],
      listProjectRuns: async () => ({ runs: [], project: shop, local: null }),
      listWorkflows: async () => [{ file: 'probe.yaml', name: 'probe', category: 'build', steps: [], inputs: {} }],
      probeReport: async () => structuredClone(answer),
      triggersStatus: async () => structuredClone(trigger),
      ...engine.api, ...api,
    },
  });
  engine.attach(page);
  before?.({ engine, page });
  const flight = L.holdFlight(page);
  await settle(20);
  return { page, engine, flight, root: L.need(page, 'project-probe', 'the Probe screen') };
}
const stateOf = (page) => L.need(page, 'project-probe', 'the Probe screen').dataset.state;
const textOf = (page, id) => L.flat(L.need(page, id));
const rowOf = (page, id) => {
  const row = L.tids(page, 'probe-step').find((el) => el.dataset.step === id);
  assert.equal(!!row, true, `the report has the step "${id}" (probe-step)`);
  return row;
};
const within = (el, id) => el.querySelector(`[data-testid="${id}"]`);
const keyed = (page, id, key) => {
  const el = L.tids(page, id).find((x) => x.dataset.key === key);
  assert.equal(!!el, true, `the screen shows ${key} (${id})`);
  return el;
};
async function press(page, id) {
  L.need(page, id).click();
  await settle(15);
}

// ---- where it is -----------------------------------------------------------------------------------------------------

test('#627 Probe is an item of Understand that opens its screen', async () => {
  const { page } = await screen();
  const item = Array.from(page.document.querySelectorAll('nav.sidebar .nav-item')).find((el) => el.dataset.tab === 'probe');
  assert.equal(!!item, true, 'the sidebar has the item');
  assert.equal(L.flat(item.querySelector('.nav-label')), 'Probe');
  page.run("openProjectView('p1', { tab: 'security' })");
  await settle(10);
  assert.equal(L.shown(L.tid(page, 'project-probe')), false);
  item.click();
  await settle(15);
  assert.equal(L.shown(L.tid(page, 'project-probe')), true);
});

// ---- the states ------------------------------------------------------------------------------------------------------

test('#627 never run: the probe is offered here, with its time and cost not known yet', async () => {
  const { page } = await screen({ report: null });
  assert.equal(stateOf(page), 'never');
  assert.match(textOf(page, 'probe-limits'), /not known|unknown/i);
  assert.doesNotMatch(textOf(page, 'probe-limits'), /\$\s?0/);
  assert.equal(L.need(page, 'probe-run').disabled, false);
  assert.equal(L.tids(page, 'probe-step').length, 0);
});

test('#627 loading, then the report once it is read', async () => {
  const read = deferred();
  const { page } = await screen({ api: { probeReport: () => read.promise } });
  assert.equal(stateOf(page), 'loading');
  read.resolve(answerOf(REPORT));
  await settle(15);
  assert.equal(stateOf(page), 'finished');
});

test('#627 a report that cannot be read says so, and Try again reads it', async () => {
  let fail = true;
  const { page } = await screen({ api: { probeReport: async () => { if (fail) throw new Error('EACCES: permission denied'); return answerOf(REPORT); } } });
  assert.equal(stateOf(page), 'error');
  fail = false;
  await press(page, 'probe-retry');
  assert.equal(stateOf(page), 'finished');
});

test('#627 a probe stopped before the tests and a simulated one have their own view', async () => {
  const stopped = { ...REPORT, complete: false, steps: [step('copy', 'pass'), step('suite', 'skipped')], broken_before: [], unnoticed: [], break: undefined };
  const seen = [];
  for (const report of [REPORT, stopped, { ...REPORT, simulated: true }]) {
    const { page } = await screen({ report });
    seen.push([stateOf(page), textOf(page, 'probe-summary')]);
  }
  assert.deepEqual(seen.map(([state]) => state), ['finished', 'stopped', 'simulated']);
  assert.match(seen[1][1], /stopped/i);
  assert.match(seen[2][1], /simulat/i);
});

test('#627 while a probe is live the screen shows it running, with a way to the run and no second start', async () => {
  const { page } = await screen({ others: [L.liveRun('probe-1', 'probe', 'p1')] });
  assert.equal(stateOf(page), 'running');
  const button = L.tid(page, 'probe-run');
  assert.equal(L.shown(button) && !button.disabled, false, 'no second start');
  await press(page, 'probe-open-run');
  assert.deepEqual([page.run('state.view'), page.run('state.runId')], ['run', 'probe-1']);
});

test('#627 a probe of another project, or another workflow of this one, does not count as this project\'s probe', async () => {
  const { page } = await screen({ others: [L.liveRun('probe-x', 'probe', 'p2'), L.liveRun('feature-1', 'feature', 'p1')] });
  assert.equal(stateOf(page), 'finished');
});

test('#627 a probe that stopped to ask is shown as waiting for an answer', async () => {
  const gate = { approval_id: 'g1', step_id: 'guard', message: 'Is this a test database?', choices: [{ id: 'approve', label: 'Yes' }, { id: 'reject', label: 'No' }] };
  const { page } = await screen({ others: [L.liveRun('probe-1', 'probe', 'p1', { waiting: 1, gates: [gate] })] });
  assert.equal(stateOf(page), 'waiting');
});

// ---- the report ------------------------------------------------------------------------------------------------------

test('#627 the report leads with one sentence, then each step with its time and what to do, what was broken before and what nobody noticed', async () => {
  const { page } = await screen();
  assert.notEqual(textOf(page, 'probe-summary'), '');
  assert.deepEqual(L.tids(page, 'probe-step').map((el) => [el.dataset.step, el.dataset.status]), [['suite', 'fail'], ['copy', 'pass'], ['install', 'pass']]);
  assert.match(L.flat(within(rowOf(page, 'suite'), 'probe-step-todo')), /Fix the cart tests\./);
  assert.match(textOf(page, 'probe-broken-before'), /cart totals rounds down/);
  assert.match(textOf(page, 'probe-unnoticed'), /src\/payments\.js/);
});

test('#627 each outcome has words of its own, and what could not run is not told as a fault of the project', async () => {
  const steps = [
    step('once', 'pass', { tries: 1 }), step('twice', 'pass', { tries: 2 }), step('thrice', 'pass', { tries: 3 }), step('broken', 'fail', { tries: 3 }),
    step('stuck', 'could_not_run', { tries: 3 }), step('tool', 'missing_tool', { tries: 1, tool: 'cargo' }), step('empty', 'none', { tries: 1 }),
    step('skipped', 'skipped'), step('unasked', 'not_asked', { asked: false }),
  ];
  const { page } = await screen({ report: { ...REPORT, steps } });
  const words = Object.fromEntries(steps.map(({ id }) => [id, L.flat(within(rowOf(page, id), 'probe-step-outcome'))]));
  assert.equal(new Set(Object.values(words)).size, steps.length, JSON.stringify(words));
  assert.match(words.twice, /second|2nd/i);
  assert.match(words.thrice, /third|3rd/i);
  for (const id of ['stuck', 'tool']) assert.doesNotMatch(words[id], /fail|broken|wrong/i, id);
});

test('#627 a report saved before the tries were kept opens, its steps told without that detail', async () => {
  const { page } = await screen({ report: { ...REPORT, steps: [step('install', 'pass')] } });
  const words = L.flat(within(rowOf(page, 'install'), 'probe-step-outcome'));
  assert.notEqual(words, '');
  assert.doesNotMatch(words, /second|third|undefined|NaN|\btr(y|ies)\b/i);
});

test('#627 the time in the queue is shown apart from the step\'s time', async () => {
  const { page } = await screen({ report: { ...REPORT, steps: [step('build', 'pass', { duration_ms: 60000 }), step('suite', 'pass', { duration_ms: 60000, waited_ms: 240000 })] } });
  const suite = rowOf(page, 'suite');
  assert.match(L.flat(within(suite, 'probe-step-time')), /\b1\s?m/i);
  assert.match(L.flat(within(suite, 'probe-step-waited')), /\b4\s?m/i);
  assert.equal(within(rowOf(page, 'build'), 'probe-step-waited') === null, true, 'a step that did not wait says nothing of it');
});

test('#627 a break that could not be checked is not listed as unnoticed', async () => {
  const { page, root } = await screen({ report: { ...REPORT, break: { ...REPORT.break, noticed: null }, unnoticed: [] } });
  const box = L.tid(page, 'probe-unnoticed');
  assert.equal(L.shown(box) && L.flat(box).includes('src/payments.js'), false);
  assert.match(L.flat(root), /could not be checked|not checked/i, 'it is said as not checked');
});

test('#627 the comparison: nothing to compare with at the first probe, then what stopped and what started working', async () => {
  const first = await screen();
  assert.match(textOf(first.page, 'probe-comparison'), /nothing to compare|first probe/i);
  const next = await screen({ report: { ...REPORT, comparison: { first: false, newly_failing: ['suite'], fixed: ['install'] } } });
  const text = textOf(next.page, 'probe-comparison');
  assert.doesNotMatch(text, /nothing to compare|first probe/i);
  assert.match(text, /tests/i);
  assert.match(text, /install/i);
});

// ---- said and seen ---------------------------------------------------------------------------------------------------

const LONG = `make test ARGS="${'--filter cart '.repeat(12).trim()}"`;
const ADJUSTED = { key: 'test_command', value: LONG, status: 'checked', at: REPORT.finished_at, said: 'npm test', seen: LONG, undo: true };

test('#627 an adjusted command shows what was said and what was seen, whole on hover, and Undo puts the saved one back', async () => {
  const undone = answerOf(REPORT, { facts: [{ key: 'test_command', value: 'npm test', status: 'different', at: REPORT.finished_at, seen: LONG, undo: false }] });
  const { page } = await screen({ answer: answerOf(REPORT, { facts: [ADJUSTED] }), api: { undoProbeAdjustment: async () => undone } });
  const fact = keyed(page, 'probe-fact', 'test_command');
  assert.match(L.flat(fact), /npm test/);
  assert.match(L.flat(fact), /make test/);
  assert.equal(Array.from(fact.querySelectorAll('[title]')).some((el) => el.getAttribute('title').includes(LONG)), true, 'the whole command on hover');
  await press(page, 'probe-fact-undo');
  assert.deepEqual(structuredClone(page.callsTo('undoProbeAdjustment')), [[{ projectId: 'p1', key: 'test_command' }]]);
  assert.equal(within(keyed(page, 'probe-fact', 'test_command'), 'probe-fact-undo') === null, true, 'nothing left to undo');
});

test('#627 a fact that cannot be undone has no Undo', async () => {
  const { page } = await screen({ answer: answerOf(REPORT, { facts: [{ key: 'check_command', value: 'npm run lint', status: 'unchecked', undo: false }] }) });
  const fact = keyed(page, 'probe-fact', 'check_command');
  assert.equal(within(fact, 'probe-fact-undo') === null, true);
  assert.match(L.flat(fact), /not checked/i);
});

test('#627 the decisions are only shown: not checked, or the probe cannot see them, with nothing that changes them', async () => {
  const { page } = await screen();
  const rows = ['how_changes_land', 'when_release', 'ai_merge'].map((key) => keyed(page, 'probe-decision', key));
  assert.match(L.flat(rows[0]), /not checked/i);
  for (const row of rows.slice(1)) assert.match(L.flat(row), /the probe cannot see this/i);
  assert.equal(rows.reduce((n, row) => n + row.querySelectorAll('button, input, select, textarea').length, 0), 0);
});

// ---- the next probe --------------------------------------------------------------------------------------------------

test('#627 Run again starts one probe with the pull request choice, and uses the same launch cue', async () => {
  const { page, flight } = await screen();
  assert.equal(textOf(page, 'probe-options'), 'Run again');
  assert.equal(L.shown(L.tid(page, 'probe-run')), false);
  await press(page, 'probe-options');
  const box = L.need(page, 'probe-open-pr');
  assert.equal(box.checked, false, 'off by default');
  box.click();
  await press(page, 'probe-run');
  const runs = page.callsTo('startRun').map(([o]) => [o.file, o.projectId, o.inputs.open_pr]);
  assert.deepEqual(structuredClone(runs), [['probe.yaml', 'p1', true]]);
  await L.inTheAir(page, flight);
  await L.landed(page, flight, { count: 1 });
  assert.deepEqual([page.run('state.view'), stateOf(page)], ['project', 'running']);
});

test('#627 a project without a remote repository has no pull request choice', async () => {
  const { page } = await screen({ project: { repo: null } });
  await press(page, 'probe-options');
  assert.equal(L.shown(L.tid(page, 'probe-open-pr')), false);
  await press(page, 'probe-run');
  assert.deepEqual(page.callsTo('startRun').map(([o]) => o.inputs.open_pr), [false]);
});

test('#627 a start refused on the screen says why, with no movement', async () => {
  const { page, flight } = await screen({ start: async () => { throw new Error('1 of 1 runs in progress: wait for one to finish'); } });
  await press(page, 'probe-options');
  await press(page, 'probe-run');
  assert.match(textOf(page, 'probe-run-error'), /1 of 1 runs in progress/);
  assert.deepEqual([flight.count(), L.cue(page).pulsing, L.cue(page).said], [0, false, '']);
});

test('#627 the schedule: the probe\'s config_changed trigger turned on, turned off, or not declared', async () => {
  const rule = { on: 'config_changed', workflow: 'probe' };
  const seen = [];
  for (const trigger of [triggers({ rules: [rule] }), triggers({ enabled: false, rules: [rule] }), triggers({ rules: [{ on: 'ci_failed', workflow: 'fix' }] })]) {
    const { page } = await screen({ trigger });
    const box = L.need(page, 'probe-schedule');
    seen.push([box.dataset.state, L.flat(box)]);
  }
  assert.deepEqual(seen.map(([state]) => state), ['on', 'off', 'none']);
  assert.equal(new Set(seen.map(([, text]) => text)).size, 3, 'each said in its own words');
});

// ---- in Portuguese ---------------------------------------------------------------------------------------------------

test('#627 the screen in Portuguese: its own words, with no key left untranslated', async () => {
  for (const [report, label] of [[null, 'Rodar agora'], [REPORT, 'Lançar de novo']]) {
    const { page, root } = await screen({ report, lang: 'pt-BR' });
    assert.equal(textOf(page, report ? 'probe-options' : 'probe-run'), label);
    assert.doesNotMatch(L.flat(root), /\b[a-z]+_[a-z_]+\.[a-z_]+\b/, 'no catalog key on screen');
    assert.match(L.flat(root), /a sonda não vê isto|ainda não|sonda/i);
  }
});

test('#627 a missed change stays visible above successful execution and optional steps', async () => {
  const report = { ...REPORT, steps: [step('suite', 'pass'), step('pr', 'not_asked')], broken_before: [],
    unnoticed: [{ file: 'cart.js', description: 'cart.js:35: ">" became "<=" in cart' }] };
  const { page, root } = await screen({ report });
  const alert = root.querySelector('.probe-attention');
  assert.ok(alert.contains(L.need(page, 'probe-unnoticed')));
  assert.match(L.flat(alert), /cart\.js:35/);
  assert.match(L.flat(alert), /“>” to “<=”/);
  assert.match(textOf(page, 'probe-summary'), /original rule/);
  assert.equal(root.querySelectorAll('.probe-progress .probe-meter .done').length, 1);
  assert.equal(alert.querySelector('.probe-meter'), null);
  assert.match(L.flat(root.querySelector('[data-group="not_requested"]')), /optional step not requested/);
});

test('#627 the Oracle invites only the matching probe and closing leaves the run in view', async () => {
  const { page } = await screen();
  page.run("state.view = 'run'; state.runId = 'old-probe'");
  const show = (id) => page.run(`window.Actions.call('showRunResult', { projectId: 'p1', workflow: 'probe.yaml', id: '${id}' })`);
  await show('another-probe');
  assert.equal(page.document.querySelector('#run-result'), null);
  await show('old-probe');
  const dialog = L.need(page, 'run-result');
  assert.equal(dialog.getAttribute('role'), 'dialog');
  assert.match(L.flat(dialog), /What did the tests miss/);
  dialog.querySelector('[data-dialog-cancel]').click();
  assert.equal(page.document.querySelector('#run-result'), null);
  assert.equal(page.run('state.view'), 'run');
  await show('old-probe');
  L.need(page, 'run-result-open').click();
  await settle(20);
  assert.equal(page.run('state.view'), 'project');
  assert.equal(stateOf(page), 'finished');
});
