// #627 (internals): the Probe screen's reads: a probe that ends while the report is being read is read once more, the
// trigger that cannot be read is said so, an Undo that fails and a late answer of another project, and every state of the screenshots (scripts/screenshot/probe-states.js) is a
// mode of --view project. Seam: the rendered page (../project-page-helpers.js) with a fake window.api.
const test = require('node:test');
const assert = require('node:assert/strict');
const { deferred, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');
const L = require('@craftorio/ui-kit/test/run-launch-page');
const { loadProjectPage } = require('../project-page-helpers');

const PROJECT = { id: 'p1', name: 'Web Shop', repo: null, folder: '/ws/web-shop', exists: true, isGit: true, active: true };
const answerOf = (minutes) => ({
  report: {
    run_id: 'r', finished_at: '2026-12-16T10:11:00.000Z', duration_ms: minutes * 60000, cost_usd: 0.4, complete: true,
    steps: [{ id: 'install', status: 'pass', worked: true, duration_ms: 1000, what_to_do: '' }], broken_before: [], unnoticed: [], commands: {}, comparison: { first: true, newly_failing: [], fixed: [] },
  },
  limits: { known: true, duration_ms: minutes * 60000, cost_usd: 0.4 }, facts: [], decisions: [],
});

async function screen(api, others) {
  const engine = L.fakeEngine({ others });
  const page = await loadProjectPage({
    tab: 'probe',
    api: {
      getSettings: async () => ({ setupDone: true, lastProject: 'p1' }), listProjects: async () => [PROJECT],
      listProjectRuns: async () => ({ runs: [], project: PROJECT, local: null }), triggersStatus: async () => null, ...engine.api, ...api,
    },
  });
  engine.attach(page);
  await settle(20);
  return { engine, page };
}

test('#627 a probe that ends while the report is being read: the new report shows, never the old one', async () => {
  const first = deferred();
  let reads = 0;
  const { engine, page } = await screen({ probeReport: () => { reads += 1; return reads === 1 ? first.promise : Promise.resolve(answerOf(22)); } }, [L.liveRun('probe-1', 'probe', 'p1')]);
  engine.live.length = 0;
  engine.push({ run_id: 'probe-1', seq: 2, type: 'workflow.finished', status: 'success' });
  await settle(10);
  first.resolve(answerOf(11));
  await settle(20);
  assert.equal(L.need(page, 'project-probe').dataset.state, 'finished');
  assert.match(L.flat(L.need(page, 'probe-limits')), /22m/);
});

test('#627 a trigger that cannot be read is said as that, never as not declared', async () => {
  const { page } = await screen({ probeReport: async () => answerOf(11), triggersStatus: async () => { throw new Error('offline'); } });
  assert.equal(L.need(page, 'probe-schedule').dataset.state, 'unknown');
});

test('#627 what was adjusted is folded under its number, and stays open when the screen is drawn again', async () => {
  const facts = (undo) => [{ key: 'test_command', value: 'make test', status: undo ? 'checked' : 'different', at: '2026-12-16T10:11:00.000Z', said: 'npm test', seen: 'make test', undo }];
  const { page } = await screen({ probeReport: async () => ({ ...answerOf(11), facts: facts(true) }), undoProbeAdjustment: async () => ({ ...answerOf(11), facts: facts(false) }) });
  const fold = () => L.need(page, 'probe-facts');
  assert.equal(fold().hasAttribute('open'), false);
  assert.equal(L.flat(L.need(page, 'probe-facts-toggle')), '1 adjustment made');
  L.need(page, 'probe-facts-toggle').click();
  L.need(page, 'probe-fact-undo').click();
  await settle(10);
  assert.equal(L.flat(L.need(page, 'probe-facts-toggle')), 'Nothing was adjusted');
  assert.equal(fold().hasAttribute('open'), true);
});

test('#627 an Undo reaches the record the page holds, its other run defaults kept', async () => {
  const fact = (value, undo) => [{ key: 'test_command', value, status: undo ? 'checked' : 'different', said: 'npm test', seen: 'make test', undo }];
  const adjusted = { ...PROJECT, runDefaults: { test_command: 'make test', mode: 'local' } };
  const { page } = await screen({
    listProjects: async () => [adjusted], listProjectRuns: async () => ({ runs: [], project: adjusted, local: null }),
    probeReport: async () => ({ ...answerOf(11), facts: fact('make test', true) }), undoProbeAdjustment: async () => ({ ...answerOf(11), facts: fact('npm test', false) }),
  });
  L.need(page, 'probe-facts-toggle').click();
  L.need(page, 'probe-fact-undo').click();
  await settle(10);
  const held = JSON.parse(page.run('JSON.stringify([state.pv.project.runDefaults, state.projects.find((p) => p.id === "p1").runDefaults])'));
  assert.deepEqual(held, Array(2).fill({ test_command: 'npm test', mode: 'local' }));
});

test('#627 the break on purpose nobody noticed is highlighted once, outside the successful steps', async () => {
  const answer = answerOf(11);
  const brk = { file: 'a.js', description: 'a + b became a - b' };
  Object.assign(answer.report, { break: { ...brk, noticed: false }, unnoticed: [brk], steps: [{ ...answer.report.steps[0], id: 'break' }] });
  const { page } = await screen({ probeReport: async () => answer });
  const finding = L.need(page, 'probe-unnoticed');
  assert.match(L.flat(finding), /The tests missed a deliberate change/);
  assert.match(L.flat(finding), /a\.js/);
  assert.equal(L.tids(page, 'probe-unnoticed').length, 1);
  assert.equal(page.document.querySelector('[data-group="passed"] [data-step="break"]'), null);
});

test('#627 an Undo that fails says why, and the adjustment stays with its Undo', async () => {
  const facts = [{ key: 'test_command', value: 'make test', status: 'checked', at: '2026-12-16T10:11:00.000Z', said: 'npm test', seen: 'make test', undo: true }];
  const { page } = await screen({ probeReport: async () => ({ ...answerOf(11), facts }), undoProbeAdjustment: async () => { throw new Error('EBUSY: project.json'); } });
  L.need(page, 'probe-facts-toggle').click();
  L.need(page, 'probe-fact-undo').click();
  await settle(10);
  assert.match(L.flat(page.document.body), /EBUSY: project\.json/);
  assert.equal(L.need(page, 'probe-fact-undo').disabled, false);
});

test('#627 a report that arrives after another project was opened is not shown on that project', async () => {
  const late = deferred();
  const other = { ...PROJECT, id: 'p2', name: 'Blog' };
  const { page } = await screen({
    listProjects: async () => [PROJECT, other],
    listProjectRuns: async (id) => ({ runs: [], project: id === 'p2' ? other : PROJECT, local: null }),
    probeReport: ({ projectId }) => (projectId === 'p1' ? late.promise : Promise.resolve({ report: null, limits: { known: false }, facts: [], decisions: [] })),
  });
  page.run("openProjectView('p2', { tab: 'probe' })");
  await settle(20);
  late.resolve(answerOf(11));
  await settle(20);
  assert.equal(page.run('state.pv.id'), 'p2');
  assert.equal(L.need(page, 'project-probe').dataset.state, 'never');
});

test('#627 a probe waiting for an answer opens on its question from the screen', async () => {
  const gate = { approval_id: 'g1', step_id: 'guard', message: 'Is this a test database?', choices: [{ id: 'approve', label: 'Yes' }, { id: 'reject', label: 'No' }] };
  const { page } = await screen({ probeReport: async () => answerOf(11) }, [L.liveRun('probe-1', 'probe', 'p1', { waiting: 1, gates: [gate] })]);
  L.need(page, 'probe-open-run').click();
  await settle(10);
  assert.deepEqual([page.run('state.view'), page.run('state.runId')], ['run', 'probe-1']);
});

test('#627 the screenshot states are modes of the project view', () => {
  const { MODES } = require('../../../../scripts/screenshot/probe-states');
  const view = require('../../../../scripts/screenshot/views/project');
  assert.deepEqual(MODES.filter((mode) => !view.modes.includes(mode)), []);
  assert.equal(view.tabs.includes('probe'), true);
});
