// #627 (acceptance tests, written before the code): the launch of a probe from the Start panel goes to the live runs'
// indicator (a circle, the pulse with its count, then the words), with the sidebar open or folded and with reduced
// motion; and, while the probe's guard waits, its row in the live runs' panel shows the question itself.
// Seam: the whole page (../agent-chat-page-harness.js, ../run-launch-page.js), with a fake window.api.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, settle } = require('../agent-chat-page-harness');
const L = require('../run-launch-page');

const PROJECT = { id: 'p1', name: 'Web Shop', repo: 'https://github.com/acme/web-shop.git', folder: '/ws/web-shop', exists: true, isGit: true, active: true };
const workflow = (name) => ({ file: `${name}.yaml`, name, category: 'build', steps: [], inputs: { repo_path: { type: 'string', required: true } } });

async function startPanel(name, { others = [], folded = false, reduced = false } = {}) {
  const engine = L.fakeEngine({ others });
  const page = await loadPage({
    api: {
      getSettings: async () => ({ setupDone: true, openRunOnStart: false }),
      setSettings: async (s) => ({ setupDone: true, openRunOnStart: false, ...s }),
      listProjects: async () => [PROJECT],
      listWorkflows: async () => [workflow('probe'), workflow('feature')],
      ...engine.api,
    },
  });
  engine.attach(page);
  const flight = L.holdFlight(page);
  if (reduced) L.reduceMotion(page);
  if (folded) await L.fold(page);
  await page.run(`openDrawer({ workflow: '${name}.yaml', project: 'p1' })`);
  await settle(10);
  page.$('#btn-start').click();
  await settle(10);
  assert.equal(page.callsTo('startRun').length, 1, `Start reached api.startRun ("${L.flat(page.$('#start-error'))}")`);
  return { page, flight };
}

test('#627 a probe started from the Start panel flies to the indicator, which pulses with 1, then it is said where the run is', async () => {
  const { page, flight } = await startPanel('probe');
  await L.inTheAir(page, flight);
  assert.equal(page.$('#drawer').classList.contains('open'), false, 'the panel closed first');
  await L.landed(page, flight, { count: 1 });
  assert.notEqual(page.run('state.view'), 'run', 'the run is not opened by itself');
});

test('#627 with the sidebar folded the cue goes to the folded button, with the real number of live runs', async () => {
  const others = [L.liveRun('other-1', 'feature', 'p1'), L.liveRun('other-2', 'fix', 'p1')];
  const { page, flight } = await startPanel('probe', { others, folded: true });
  await L.inTheAir(page, flight);
  await L.landed(page, flight, { folded: true, count: 3 });
  assert.equal(L.tids(page, 'rail-queue').length, 1, 'no second indicator');
});

test('#627 with reduced motion there is no circle, and the same count and words appear', async () => {
  const { page, flight } = await startPanel('probe', { reduced: true });
  assert.equal(!!(await L.waitFor(() => L.cue(page).said, 6000)), true, 'the words appear (run-launch-said)');
  assert.deepEqual([flight.count(), L.cue(page).dot, L.cue(page).count], [0, false, '1']);
});

test('#627 another workflow started from the Start panel behaves as before: no circle, no pulse, nothing said', async () => {
  const { page, flight } = await startPanel('feature');
  await settle(50);
  const { dot, pulsing, count, said } = L.cue(page);
  assert.deepEqual([flight.count(), dot, pulsing, count, said], [0, false, false, '1', '']);
});

// ---- the probe's question in the panel -------------------------------------------------------------------------------

const QUESTION = 'The tests point to a database that does not look like a test one: postgres://orders.internal:5432/orders, from the variable DATABASE_URL in .env. Should the probe go on and run them against it?';
const GATE = {
  approval_id: 'g1', step_id: 'guard', message: QUESTION,
  choices: [{ id: 'approve', label: 'Run the tests anyway' }, { id: 'reject', label: 'Stop here' }],
  shape: {
    what: QUESTION,
    recommend: { option: 'reject', reason: 'nothing ran against it yet.' },
    options: [{ id: 'approve', label: 'Run the tests anyway', consequence: 'the tests use that database.' }, { id: 'reject', label: 'Stop here', consequence: 'nothing runs.' }],
  },
};

async function waitingProbe() {
  const engine = L.fakeEngine({ others: [L.liveRun('probe-1', 'probe', 'p1', { waiting: 1, gates: [GATE] })] });
  const page = await loadPage({ api: { getSettings: async () => ({ setupDone: true }), listProjects: async () => [PROJECT], ...engine.api } });
  engine.attach(page);
  engine.push({ run_id: 'probe-1', seq: 1, type: 'workflow.started', workflow: 'probe', version: '1', mock: true, project_id: 'p1', inputs: {}, steps: [{ id: 'copy' }, { id: 'guard' }] });
  engine.push({ run_id: 'probe-1', seq: 2, type: 'approval.requested', ...GATE });
  await settle(20);
  page.$('#nav-run-queue').click();
  await settle(10);
  const row = () => L.tids(page, 'run-queue-panel-item').find((el) => el.dataset.rq === 'probe-1') || null;
  assert.equal(row() === null, false, 'the panel lists the probe');
  return { engine, page, row };
}
const questionOf = (row) => row()?.querySelector('[data-testid="run-queue-question"]') || null;

test('#627 while the probe waits, its row shows the question itself, its full text on hover', async () => {
  const { row } = await waitingProbe();
  assert.equal(row().dataset.kind, 'decision', 'in the decision group, as today');
  assert.equal(L.flat(questionOf(row)), QUESTION);
  assert.equal(questionOf(row).getAttribute('title'), QUESTION);
});

test('#627 the probe\'s row opens the question on the run', async () => {
  const { page, row } = await waitingProbe();
  assert.equal(questionOf(row) === null, false, 'the row shows the question');
  row().click();
  await settle(10);
  assert.deepEqual([page.run('state.view'), page.run('state.runId')], ['run', 'probe-1']);
});

test('#627 once answered, the question leaves the panel', async () => {
  const { engine, page, row } = await waitingProbe();
  assert.equal(questionOf(row) === null, false, 'the row shows the question');
  Object.assign(engine.live[0], { waiting: 0, gates: [] });
  engine.push({ run_id: 'probe-1', seq: 3, type: 'approval.resolved', approval_id: 'g1', step_id: 'guard', answer: 'reject' });
  await L.waitFor(() => !L.tid(page, 'run-queue-question'));
  assert.equal(L.tid(page, 'run-queue-question') === null, true);
});
