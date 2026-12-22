// #310: the workflow filter of Workflows › Runs, now the runs screen (fronts/build/views/workflows/workflows-runs.js,
// window.RunsBoard, its data the engine's runs:board). The toolbar shows a <select data-testid="runs-workflow-filter">
// beside the status chips: "All workflows" and each workflow of the board's `workflows` answer
// ({ id, name, count }) with its count. Picking one reads the board again with `workflow` set
// (api.runsBoard); the choice stays across tab visits and is not saved for the next start; a deep link
// to a run (showRunInList) clears it. The views are the real page (test/renderer-app-harness.js loads
// index.html's scripts in a vm); the fake DOM parses nothing, so the control is found in the markup
// strings the view produced and its change is sent to the box's delegated listener.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');

const SD = 'software-development.yaml';
const BF = 'bug-fix.yaml';
const summary = { running: 0, activeAgents: 0, waiting: { count: 0, sinceMinutes: null, step: null, runId: null }, last24h: { success: 0, failed: 0, rate: null, prevRate: null }, spent: { usd: 0, tokens: 0, perRunUsd: null, approx: false }, avgMinutes: null, avgRounds: null };
const view = (id, file) => ({ id, runId: id, title: id, status: 'success', chip: 'success', workflow: file, workflowName: file.replace(/\.yaml$/, ''), origin: { kind: 'manual' }, startedAt: '2026-10-01T10:00:00Z', minutes: 5, rounds: 1, usd: 0, tokens: 0, stations: [], result: { kind: 'none' } });

// api.runsBoard: the runs of the asked workflow (or every one), with the per-workflow counts.
function boardStub({ none = false } = {}) {
  const runs = none ? [] : [view('sd1', SD), view('sd2', SD), view('sd3', SD), view('bf1', BF)];
  return async (q = {}) => {
    const shown = q.workflow && q.workflow !== 'all' ? runs.filter((r) => r.workflow === q.workflow) : runs;
    return {
      source: 'engine', summary, attention: { items: [], total: 0 }, running: [],
      done: shown.length ? [{ key: '2026-10-01', day: 'today', totals: { runs: shown.length, success: shown.length, failed: 0, usd: 0 }, collapsed: false, runs: shown }] : [],
      counts: { all: shown.length, running: 0, waiting: 0, success: shown.length, failed: 0 },
      workflows: [{ id: SD, name: 'software-development', count: 3 }, { id: BF, name: 'bug-fix', count: 1 }],
      origins: ['manual', 'roadmap', 'pipeline', 'child'], hiddenSim: 0, totalRuns: none ? 4 : runs.length,
    };
  };
}
const api = (opts) => ({ runsBoard: boardStub(opts), runsBoardDetail: async () => null, listRuns: async () => ({ runs: [] }) });

async function openRuns(app) {
  await app.boot();
  app.run("state.workflowsTab = 'runs'; showView('workflows')");
  await app.settle(20);
}
const boardHtml = (app) => String(app.el('#runsboard-body').innerHTML || '');
function filterOf(app) {
  const html = boardHtml(app);
  const m = /<select\b[^>]*data-testid="runs-workflow-filter"[^>]*>([\s\S]*?)<\/select>/.exec(html);
  return m ? { tag: m[0], options: m[1] } : null;
}
// a change of a toolbar control, through the box's delegated listener (the fake DOM does not bubble)
async function change(app, id, value) {
  const target = { id, value, checked: !!value, tagName: id === 'rnb-sim' ? 'INPUT' : 'SELECT' };
  for (const fn of app.el('#runsboard-body').listeners.change || []) await fn({ type: 'change', target, preventDefault() {}, stopPropagation() {} });
  await app.settle(20);
}
const calls = (app) => app.callsTo('runsBoard').map(([q]) => q || {});
const lastWorkflow = (app) => calls(app).at(-1)?.workflow ?? null;

test('the Runs tab shows a workflow filter (a <select>): "All workflows" and each workflow with its run count', async () => {
  const app = loadApp({ api: api() });
  await openRuns(app);
  const filter = filterOf(app);
  assert.ok(filter, 'no <select data-testid="runs-workflow-filter"> in the Runs tab');
  assert.match(text(filter.options), /All workflows/);
  for (const [file, count] of [[SD, 3], [BF, 1]]) {
    const opt = new RegExp(`<option\\b[^>]*value="${file.replace(/\./g, '\\.')}"[^>]*>([^<]*)</option>`).exec(filter.options);
    assert.ok(opt, `no option for ${file}`);
    assert.match(opt[1], new RegExp(`\\(${count}\\)`), `the option of ${file} shows its count`);
  }
});

test('picking a workflow reads the board again with { workflow } set; "All workflows" clears it', async () => {
  const app = loadApp({ api: api() });
  await openRuns(app);
  assert.equal(lastWorkflow(app), 'all', 'the first read asks for every workflow');
  const before = calls(app).length;
  await change(app, 'rnb-workflow', SD);
  assert.ok(calls(app).length > before, 'picking a workflow reads again');
  assert.equal(lastWorkflow(app), SD);
  assert.match(filterOf(app).tag + filterOf(app).options, new RegExp(`value="${SD.replace(/\./g, '\\.')}" selected`));
  await change(app, 'rnb-workflow', 'all');
  assert.equal(lastWorkflow(app), 'all');
});

test('the picked workflow combines with the status chip, the search and Simulated in the same request', async () => {
  const app = loadApp({ api: api() });
  await openRuns(app);
  app.run("window.RunsBoard.setQuery({ status: 'failed', q: 'login', showSim: true })");
  await change(app, 'rnb-workflow', BF);
  const last = calls(app).at(-1);
  assert.equal(last.workflow, BF);
  assert.equal(last.status, 'failed');
  assert.equal(last.q, 'login');
  assert.equal(last.showSim, true);
});

test('the picked workflow stays after another tab and back, and is not saved for the next start', async () => {
  const app = loadApp({ api: api() });
  await openRuns(app);
  await change(app, 'rnb-workflow', SD);
  app.run("showWorkflowsTab('definitions')");
  await app.settle(20);
  const before = calls(app).length;
  app.run("showWorkflowsTab('runs')");
  await app.settle(20);
  assert.ok(calls(app).length > before, 'back on Runs, the board reads again');
  assert.equal(lastWorkflow(app), SD, 'still the picked workflow');
  // the next start, on what this window left in localStorage (#657: the board as it last showed without a filter)
  const next = loadApp({ api: api(), storage: Object.fromEntries(app.sandbox.localStorage.store) });
  await openRuns(next);
  assert.deepEqual(calls(next).map((q) => q.workflow), calls(next).map(() => 'all'), 'an app restart starts on "All workflows"');
  assert.match(filterOf(next).options, /value="all" selected/);
  const kept = JSON.parse(app.sandbox.localStorage.getItem('craftorio.last.runs-board'));
  assert.equal(JSON.parse(kept.value.query).workflow, 'all', 'the board read with the filter is not kept');
});

test('a workflow with no runs shows the empty message, not an error', async () => {
  const app = loadApp({ api: api({ none: true }) });
  await openRuns(app);
  await change(app, 'rnb-workflow', BF);
  assert.equal(lastWorkflow(app), BF);
  assert.doesNotMatch(boardHtml(app), /Could not read the runs/);
  assert.match(text(boardHtml(app)), /No finished run matches the filters/);
});

test('opening a run in the list (showRunInList) clears the picked workflow and reads every period, the run open', async () => {
  const app = loadApp({ api: api() });
  await openRuns(app);
  await change(app, 'rnb-workflow', BF);
  app.run("showRunInList('sd1')");
  await app.settle(20);
  const last = calls(app).at(-1);
  assert.equal(last.workflow, 'all', 'the run shows whatever workflow it ran');
  assert.equal(last.period, 'all');
  assert.equal(last.open, 'sd1');
  assert.equal(app.run('state.wr.expanded.has("sd1")'), true, 'its card opens');
});
