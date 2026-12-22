// Dashboard pending decisions and active runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, text } = require('../renderer-app-harness');

const NOW = Date.now();
const iso = (minsAgo) => new Date(NOW - minsAgo * 60000).toISOString();
const PROJECTS = [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/work/one' }];
const BASE_API = {
  listProjects: async () => PROJECTS,
  getSettings: async () => ({ lastProject: 'p1' }),
  listWorkflows: async () => [{ file: 'software-development.yaml', name: 'software-development', category: 'build' }],
  getBacklog: async () => ({ issues: [], epics: [], roadmap: { stages: [] } }),
};
async function home(api = {}) {
  const app = loadApp({ storage: { 'craftorio.currentProject': 'p1' }, api: { ...BASE_API, ...api } });
  await app.boot();
  app.run("showView('dashboard')");
  await app.settle(30);
  return app;
}
const body = (app) => String(app.el('#home-body').innerHTML || '');
const kinds = (app) => [...body(app).matchAll(/data-testid="home-needs-item" data-kind="([^"]+)"/g)].map((m) => m[1]);

test('"What needs you" comes first, before the flow, with the total pending count', async () => {
  const app = await home({ listActiveRuns: async () => [{ runId: 'g1', workflow: 'software-development', projectId: 'p1', status: 'running', waiting: 1, startedAt: iso(30), gates: [{ approval_id: 'a1', step_id: 'review', message: 'Approve?', requested_at: iso(20) }] }] });
  const html = body(app);
  assert.ok(html.indexOf('data-testid="home-needs-you"') < html.indexOf('data-testid="home-flow-strip"'), 'needs before the flow');
  assert.match(html, /class="home-chip">1</);
});

test('a PR with a URL opens its preview directly', async () => {
  const url = 'https://github.com/o/r/pull/42';
  const app = await home({ listPullRequests: async () => ({ projects: [{ projectId: 'p1', groups: { needYou: [{ number: 42, title: 'Add a /health endpoint', state: 'ready', url }], waiting: [], others: [] } }] }) });
  assert.ok(kinds(app).includes('pr'));
  const row = /data-kind="pr">([\s\S]*?)data-home-pulls="([^"]+)"[^>]*>([^<]+)</.exec(body(app));
  assert.ok(row);
  assert.match(text(row[1]), /#42 Add a \/health endpoint/);
  assert.equal(row[2], url);
  assert.equal(row[3], 'Review PR');
  const opened = [];
  app.sandbox.window.PullsPreview = { open: (target) => opened.push(target) };
  await app.click('[data-home-pulls]', { dataset: { homePulls: url }, within: ['#view-dashboard'] });
  assert.deepEqual(opened, [url]);
  assert.equal(app.state().view, 'dashboard');
});

test('a failed roadmap item that has a run opens that run', async () => {
  const app = await home({
    getBacklog: async () => ({ issues: [], roadmap: { stages: [{ name: 'Payments', items: [{ status: 'failed', workflow: 'w', runId: 'failed-run' }] }] } }),
  });
  assert.match(body(app), /data-home-run="failed-run"[^>]*>Open run</);
  const opened = [];
  app.sandbox.__opened = opened;
  app.run('showRun = (runId) => __opened.push(runId)');
  await app.click('[data-home-run]', { dataset: { homeRun: 'failed-run' }, within: ['#view-dashboard'] });
  assert.deepEqual(opened, ['failed-run']);
});

test('a failed document run opens its editor from the pending item', async () => {
  const runId = 'failed-doc-run';
  const app = await home({
    listDocItems: async () => [{ item: 'refunds', runId, runDoc: 'spec' }],
    getBacklog: async () => ({ issues: [], roadmap: { stages: [{ name: 'Payments', items: [{ status: 'failed', workflow: 'write-doc', runId }] }] } }),
  });
  const opened = [];
  app.sandbox.window.DocsActions = { openDoc: (...args) => opened.push(args) };
  assert.match(body(app), /data-home-doc="failed-doc-run"[^>]*>Open document</);
  await app.click('[data-home-doc]', { dataset: { homeDoc: runId }, within: ['#view-dashboard'] });
  assert.deepEqual(opened[0]?.slice(0, 2), ['refunds', 'spec']);
  assert.equal(opened[0]?.[2].runId, runId);
});

// #215: Errors is a lab screen, so its Diagnose row needs Developer mode
test('a new production error is a row with Diagnose; a diagnosed one is not', async () => {
  const app = await home({ getSettings: async () => ({ lastProject: 'p1', developerMode: true }), monitorState: async () => ({ groups: [
    { fingerprint: 'f1', title: 'TypeError: x is undefined', where: 'api/runs.ts', count: 38, state: 'new' },
    { fingerprint: 'f2', title: 'Old error', state: 'intent' },
  ] }) });
  assert.deepEqual(kinds(app).filter((k) => k === 'error'), ['error']);
  assert.match(body(app), /TypeError: x is undefined/);
  assert.match(body(app), /38 times/);
  assert.match(body(app), /data-home-errors="f1"[^>]*>Diagnose</);
  assert.doesNotMatch(body(app), /Old error/);
});

test('the day\'s budget at 80 % or more is a usage row; below it is not', async () => {
  const at = async (spent) => home({ getUsage: async () => ({ spending: { day: { spentUsd: spent, limitUsd: 20 } } }) });
  const high = await at(18.4);
  await high.settle(20);
  assert.ok(kinds(high).includes('usage'));
  assert.match(body(high), /Daily budget at 92%/);
  const low = await at(10);
  await low.settle(20);
  assert.ok(!kinds(low).includes('usage'));
});

test('Running lists the selected project’s active runs and opens the chosen run', async () => {
  const live = (runId, title, projectId) => ({ runId, title, projectId, workflow: 'software-development', status: 'running', waiting: 0, startedAt: iso(12), gates: [] });
  const app = await home({ listActiveRuns: async () => [
    live('r1', 'Fix the login page', 'p1'),
    live('r2', 'Other project work', 'p2'),
  ] });
  assert.match(body(app), /data-testid="home-live-run" data-home-run="r1"/);
  assert.match(text(body(app)), /Fix the login page/);
  assert.doesNotMatch(text(body(app)), /Other project work/);
  const opened = [];
  app.sandbox.__opened = opened;
  app.run('showRun = (runId) => __opened.push(runId)');
  await app.click('[data-testid="home-live-run"]', { dataset: { homeRun: 'r1' }, within: ['#view-dashboard'] });
  assert.deepEqual(opened, ['r1']);
});
