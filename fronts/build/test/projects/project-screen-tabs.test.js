// The project's screens (the owner's redesign of 2026-11-28, proposal B with C's panel; #985: reached from the
// sidebar, not from tabs): the Summary's cards (fronts/analyser/views/project/project-summary.js), the Reports
// screen's "Run all" and "Update the stale ones" (project-seeds.js), the sidebar's Reports count and the Settings
// screen (project.js). On the real page
// (packages/ui-kit/test/renderer-app-harness.js) read through ./project-page-helpers.js, as project-tabs-730.test.js
// reads it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('@craftorio/ui-kit/test/renderer-app-harness');
const H = require('@craftorio/ui-kit/test/page-pieces');
const { clickRendered, loadProjectPage, openFromSidebar, openScreens, pageMarkup, region, sidebarCount } = require('../../../analyser/test/project-page-helpers');

const PROJECTS = [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/one', folder: 'C:/work/one', exists: true, isGit: true, defaultWorkflow: 'feature.yaml' }];
const RUNS = [
  { runId: '20261128-100000-aaaaaaaa', workflow: 'feature.yaml', status: 'running', startedAt: '2026-11-28T10:00:00Z', title: 'Export the sales report' },
  { runId: '20261127-100000-bbbbbbbb', workflow: 'fix.yaml', status: 'success', startedAt: '2026-11-27T10:00:00Z', title: 'Fix the date filter' },
];
const REPORT = {
  report: { id: 'r1', date: '2026-11-25T10:00:00Z', report: { summary: 'Billing rules are split between the API and the export. The rest is fine.', areas: [] }, head: {} },
  findings: [
    { index: 0, kind: 'duplication', title: 'Discount rule duplicated', severity: 'high', status: 'new', files: [{ path: 'src/billing.js' }], evidence: 'Two copies.', refactor: 'One module.' },
    { index: 1, kind: 'oversized-unit', title: 'Export too large', severity: 'medium', status: 'kept', files: [{ path: 'tools/export.py' }], evidence: 'Long.', refactor: 'Split.', filed: { issue: 12 } },
  ],
  gone: [], runsSince: 2, previousId: null,
};
const SEEDS = [
  { id: 'churn-complexity', name: 'Churn × complexity', summary: 'Hotspots', lastRun: { date: '2026-11-27T10:00:00Z', costUsd: 0.2 }, commitsSince: 0 },
  { id: 'dependency-map', name: 'Dependency map', summary: 'Modules', lastRun: { date: '2026-11-20T10:00:00Z', costUsd: 0.3 }, commitsSince: 12 },
  { id: 'pipeline-anatomy', name: 'Pipeline anatomy', summary: 'CI', lastRun: null, commitsSince: 0 },
];
const PERF = {
  project: { isGit: true }, from: '2026-10-29', to: '2026-11-28', runsWithCommits: 10, sharedLimit: 0.5,
  files: [{ file: 'src/a.js', runs: 3, share: 0.3, lines: 10 }, { file: 'src/b.js', runs: 8, share: 0.8, lines: 20 }, { file: 'src/c.js', runs: 5, share: 0.5, lines: 30 }, { file: 'src/d.js', runs: 1, share: 0.1, lines: 40 }],
  conflicts: [{ files: ['src/b.js'] }],
};

const API = {
  listProjects: async () => PROJECTS,
  getSettings: async () => ({ lastProject: 'p1' }),
  listProjectRuns: async () => ({ runs: RUNS, project: PROJECTS[0], local: { ahead: 2, base: 'main', issues: [] } }),
  getBacklog: async () => ({ platform: 'github', syncedAt: '2026-10-01T00:00:00Z', issues: [], epics: [] }),
  getRepositoryPerformance: async () => PERF,
  envDetails: async () => [],
  architectureFacts: async () => ({ state: 'ok', model: { complexity: { status: 'measured' }, danger_zone: [{ file: 'src/billing.js', score: 1.2 }], files: [], languages: [], excluded: {}, mass_changes: [], window: {} }, exclude: [], gate: [] }),
  architectureReport: async () => JSON.parse(JSON.stringify(REPORT)),
  listArchitectureReports: async () => [],
  architectureEstimate: async () => ({ estimate: null }),
  architectureCity: async () => ({ state: 'not-git', model: null, validation: null, refresh: null, mapRun: null }),
  listSeeds: async () => JSON.parse(JSON.stringify(SEEDS)),
  seedEstimate: async ({ seedId }) => ({ costUsd: seedId === 'pipeline-anatomy' ? 0.5 : 0.25, free: false }),
  runSeed: async () => ({}),
  seedHistory: async () => [],
};
const page = ({ storage = {}, api = {} } = {}) => loadApp({ storage: { 'craftorio.currentProject': 'p1', ...storage }, api: { ...API, ...api } });

async function openProject(opts) {
  const app = page(opts);
  await app.boot();
  app.run("openProjectView('p1')");
  await app.settle(20);
  return app;
}
const summary = (app) => region(app, 'project-overview');
const cardText = (app, id) => H.visibleText(H.findEl(summary(app), (e) => e.attrs['data-testid'] === `project-summary-${id}`)?.inner || '');

// ---- the Summary ----------------------------------------------------------------------------------------

test('the Summary has a card per screen: Quality, Security, Reports, Conflict map, Recent runs, City and Project, each with its Open', async () => {
  const app = await openProject();
  assert.deepEqual(openScreens(app), ['summary']);
  const ids = H.findAll(summary(app), (e) => /^project-summary-open-/.test(e.attrs['data-testid'] || '')).map((e) => e.attrs['data-pv-goto']);
  assert.deepEqual(ids, ['quality', 'security', 'reports', 'code:conflicts', 'runs', 'code:city', 'settings']);
});

test('the Summary\'s Quality card: the verdict in one sentence, the top findings with their score, the Danger Zone, open and filed', async () => {
  const app = await openProject();
  const text = cardText(app, 'quality');
  assert.ok(text.includes('Billing rules are split between the API and the export.'), text);
  assert.equal(text.includes('The rest is fine.'), false, 'one sentence');
  assert.ok(text.includes('src/billing.js') && text.includes('tools/export.py'), text);
  assert.match(text, /1 file in the Danger Zone/);
  assert.match(text, /1 finding open/);
  assert.match(text, /1 became an issue/);
});

test('the Summary\'s Reports card lists each report with its status and how many to update', async () => {
  const app = await openProject();
  const text = cardText(app, 'reports');
  for (const s of ['Churn × complexity', 'Dependency map', 'Pipeline anatomy', 'Never run']) assert.ok(text.includes(s), `"${s}" in ${text}`);
  assert.match(text, /2 reports to update/);
});

test('#985 the sidebar\'s Reports item carries how many reports to update, its name kept and the count in words in its tooltip', async () => {
  const count = sidebarCount(await loadProjectPage({ api: API }), 'reports');
  assert.deepEqual([count?.text, count?.label, count?.title], ['2', 'Reports', '2 reports to update']);
});

test('the Summary\'s Conflict map card: the 3 files most runs edited, their runs and share, the conflicts that named them', async () => {
  const app = await openProject();
  const text = cardText(app, 'conflicts');
  const order = ['src/b.js', 'src/c.js', 'src/a.js'].map((f) => text.indexOf(f));
  assert.equal(order.every((i) => i >= 0), true, text);
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'most runs first');
  assert.equal(text.includes('src/d.js'), false, 'three files');
  assert.match(text, /8 runs · 80%/);
  assert.match(text, /1 conflict/);
});

test('the Summary\'s Recent runs card shows the page\'s runs; a click opens the run', async () => {
  const app = await openProject();
  assert.ok(cardText(app, 'runs').includes('Export the sales report'), cardText(app, 'runs'));
  const opened = [];
  app.sandbox.showRun = (id) => { opened.push(String(id)); };
  const run = H.findEl(summary(app), (e) => e.attrs['data-pv-run'] === RUNS[1].runId);
  await clickRendered(app, run);
  assert.deepEqual(opened, [RUNS[1].runId]);
});

test('the Summary\'s Project card: folder, repository, default workflow and the commits not pushed', async () => {
  const app = await openProject();
  const text = cardText(app, 'project');
  for (const s of ['C:/work/one', 'https://github.com/o/one', 'Default workflow']) assert.ok(text.includes(s), `"${s}" in ${text}`);
  assert.match(text, /2 commits/);
});

test('a Summary card\'s Open opens its screen; the Conflict map\'s opens the Code screen on the Conflict map', async () => {
  const app = await openProject();
  const open = (goto) => H.findEl(summary(app), (e) => e.attrs['data-pv-goto'] === goto);
  await clickRendered(app, open('quality'));
  await app.settle(20);
  assert.deepEqual(openScreens(app), ['quality']);
  await openFromSidebar(app, 'Summary');
  await clickRendered(app, open('code:conflicts'));
  await app.settle(20);
  assert.deepEqual(openScreens(app), ['code']);
  assert.equal(app.state().pv.codeView, 'conflicts');
});

// ---- Reports (Run all and Update the stale ones: project-seeds-run-all.test.js, in a mini DOM) ---------------

async function reportsTab() {
  const app = await openProject();
  await openFromSidebar(app, 'Reports');
  return app;
}

test('Reports: the head has "Update the stale ones (2)" and "Run all"', async () => {
  const app = await reportsTab();
  const text = H.visibleText(region(app, 'project-reports-panel'));
  assert.match(text, /Update the stale ones \(2\)/);
  assert.match(text, /Run all/);
});

test('Reports: each report is a card in a grid with Run, Open result, History and Make it a tool', async () => {
  const app = await reportsTab();
  const grid = H.findEl(region(app, 'project-reports-panel'), (e) => e.attrs['data-testid'] === 'seed-grid');
  assert.ok(grid, 'the grid');
  for (const id of ['seed-run-dependency-map', 'seed-open-dependency-map', 'seed-history-dependency-map', 'seed-make-tool-dependency-map']) {
    assert.ok(H.findEl(grid.inner, (e) => e.attrs['data-testid'] === id), id);
  }
});

// ---- Settings ------------------------------------------------------------------------------------------

test('Settings holds the Project settings, the Ways of working interview, the workflows and the triggers', async () => {
  const app = await openProject();
  await openFromSidebar(app, 'How it works');
  const markup = region(app, 'project-settings-panel');
  for (const id of ['project-settings-box', 'project-workflows', 'project-triggers']) assert.match(markup, new RegExp(`id="${id}"`), id);
  const wow = H.findEl(markup, (e) => e.attrs['data-testid'] === 'project-ways-of-working');
  assert.ok(wow, 'the Ways of working button');
  const opened = [];
  app.sandbox.ProjectWaysOfWorking = { open: (p) => opened.push(String(p.id)) };
  await app.click('#pv-ways-of-working');
  assert.deepEqual(opened, ['p1']);
});

test('the page\'s head has no Ways of working button any more (it is on Settings)', async () => {
  const app = await openProject();
  assert.equal(String(app.el('#project-head').innerHTML || '').includes('project-ways-of-working'), false);
  assert.equal(/data-testid="project-ways-of-working"/.test(pageMarkup(app, { defs: false }).split('project-settings-panel')[0] || ''), false);
});
