// #657: a list shows the last state it knew at once and the engine's answer when it arrives (last-state.js, in the menu's
// runs of run-queue.js, Home and the Runs screen); the run queue is drawn from what the engine pushes, not asked for in
// a loop. Seam: the real page on a small real DOM, opened twice on the same localStorage.
const test = require('node:test');
const assert = require('node:assert/strict');
const { deferred, loadPage, settle } = require('../agent-chat-page-harness');
const { makeStorage } = require('../renderer-app-harness');
const { createLastState, MAX_CHARS } = require('../../last-state');

const queueOf = (...titles) => ({ queued: [], waiting: titles.map((title, i) => ({ runId: `r${i}`, title, waits: 'merge', since: '2026-12-01T10:00:00Z' })), documents: [] });
const left = (page) => Object.fromEntries(page.sandbox.localStorage.store);
const menuRuns = (page) => page.$('#nav-runs').textContent + page.$('#nav-run-queue').textContent;
// the menu's runs keep three rows; the panel lists every one
function panelText(page) {
  page.$('#nav-run-queue').click();
  const text = page.$('#run-queue-panel').textContent;
  page.$('#run-queue-panel [data-close]').click();
  return text;
}

test('#657 the menu\'s runs are the last window\'s until the engine answers, then the engine\'s', async () => {
  const first = await loadPage({ api: { runQueue: async () => queueOf('Fix the login') } });
  assert.match(panelText(first), /Fix the login/);

  const answer = deferred();
  const next = await loadPage({ storage: left(first), api: { runQueue: () => answer.promise } });
  assert.match(panelText(next), /Fix the login/, 'nothing is shown while the engine is asked');
  answer.resolve(queueOf('Add the report'));
  await settle(20);
  assert.match(panelText(next), /Add the report/);
  assert.doesNotMatch(panelText(next), /Fix the login/);
});

test('#657 the queue the engine pushes is drawn without asking for it, and a read that fails keeps it', async () => {
  let fail = false;
  const page = await loadPage({ api: { runQueue: async () => { if (fail) throw new Error('away'); return queueOf(); } } });
  const asked = page.callsTo('runQueue').length;
  assert.equal(page.handlers.onRunQueueChanged.length, 1);
  page.handlers.onRunQueueChanged[0](queueOf('Pushed run'));
  assert.match(panelText(page), /Pushed run/);
  for (const fn of page.handlers.onEvent || []) fn({ type: 'step.started', run_id: 'another' });
  await settle(5);
  assert.equal(page.callsTo('runQueue').length, asked, 'the queue was asked for again');
  fail = true;
  await page.sandbox.RunQueue.refresh();
  assert.match(panelText(page), /Pushed run/);
  assert.notEqual(menuRuns(page).trim(), '');
});

const summary = { running: 0, activeAgents: 0, waiting: { count: 0, sinceMinutes: null, step: null, runId: null }, last24h: { success: 0, failed: 0, rate: null, prevRate: null }, spent: { usd: 0, tokens: 0, perRunUsd: null, approx: false }, avgMinutes: null, avgRounds: null };
function boardOf(title) {
  const run = { id: 'b1', runId: 'b1', title, status: 'success', chip: 'success', workflow: 'bug-fix.yaml', workflowName: 'bug-fix', origin: { kind: 'manual' }, startedAt: '2026-12-01T10:00:00Z', minutes: 5, rounds: 1, usd: 0, tokens: 0, stations: [], result: { kind: 'none' } };
  return {
    source: 'engine', summary, attention: { items: [], total: 0 }, running: [],
    done: [{ key: '2026-12-01', day: 'today', totals: { runs: 1, success: 1, failed: 0, usd: 0 }, collapsed: false, runs: [run] }],
    counts: { all: 1, running: 0, waiting: 0, success: 1, failed: 0 }, workflows: [], origins: ['manual'], hiddenSim: 0, totalRuns: 1,
  };
}

test('#657 the Runs screen shows the board of the last window until the engine answers', async () => {
  const open = async (page) => { page.run("state.workflowsTab = 'runs'; showView('workflows')"); await settle(20); };
  const first = await loadPage({ api: { runsBoard: async () => boardOf('The run of yesterday'), runsBoardDetail: async () => null } });
  await open(first);
  assert.match(first.$('#runsboard-body').textContent, /The run of yesterday/);

  const answer = deferred();
  const next = await loadPage({ storage: left(first), api: { runsBoard: () => answer.promise, runsBoardDetail: async () => null } });
  await open(next);
  assert.match(next.$('#runsboard-body').textContent, /The run of yesterday/, 'an empty board while the engine is asked');
  answer.resolve(boardOf('The run of today'));
  await settle(20);
  assert.match(next.$('#runsboard-body').textContent, /The run of today/);
  assert.doesNotMatch(next.$('#runsboard-body').textContent, /The run of yesterday/);
});

test('#657 the projects of the last window are there before the engine lists them', async () => {
  const project = { id: 'p1', name: 'Project One', repo: '', folder: 'C:/work/one', exists: true, isGit: true };
  const first = await loadPage({ api: { listProjects: async () => [project] } });
  const answer = deferred();
  const next = await loadPage({ storage: left(first), api: { listProjects: () => answer.promise } });
  assert.deepEqual(next.run('state.projects.map((p) => p.name).join()'), 'Project One');
  answer.resolve([{ ...project, name: 'Renamed' }]);
  await settle(20);
  assert.equal(next.run('state.projects.map((p) => p.name).join()'), 'Renamed');
});

test('#657 a project moved to GitLab since the last window: the menu says Merge requests once the engine lists it', async () => {
  const project = { id: 'p1', name: 'Project One', repo: 'https://github.com/acme/one', folder: 'C:/work/one', exists: true, isGit: true };
  const pulls = { listPullRequests: async () => ({ projects: [] }) };
  const label = (page) => page.$('nav.sidebar .nav-item[data-view="pulls"] .nav-label').textContent;
  const first = await loadPage({ api: { ...pulls, listProjects: async () => [project] } });
  assert.equal(label(first), 'Pull requests');

  const answer = deferred();
  const next = await loadPage({ storage: left(first), api: { ...pulls, listProjects: () => answer.promise } });
  assert.equal(next.callsTo('listPullRequests').length, 0, 'the pull requests are read for a project the engine has not listed yet');
  answer.resolve([{ ...project, repo: 'https://gitlab.com/acme/one' }]);
  await settle(20);
  assert.equal(label(next), 'Merge requests');
});

test('#657 the last state is of its workspace, plain data only, and never an older one than what was shown', () => {
  const storage = makeStorage();
  let workspace = 'C:/one';
  const open = () => createLastState({ storage: () => storage, workspace: () => workspace });
  open().save('list', [{ a: 1 }]);
  assert.deepEqual(open().read('list'), [{ a: 1 }], 'the next window reads it');
  workspace = null;
  assert.deepEqual(open().read('list'), [{ a: 1 }], 'before the page knows its workspace');
  workspace = 'C:/two';
  assert.equal(open().read('list'), null, 'another workspace\'s');

  const mine = open();
  for (const value of [{ m: new Map([[1, 2]]) }, 'x'.repeat(MAX_CHARS + 1)]) {
    mine.save('list', [1]);
    mine.save('list', value);
    assert.equal(mine.read('list'), value, 'this window keeps it in memory');
    assert.equal(open().read('list'), null, 'the older one stayed for the next window');
  }
  mine.save('list', [1]);
  mine.save('list', [2], { disk: false });
  assert.deepEqual([mine.read('list'), open().read('list')], [[2], [1]]);
  assert.equal(createLastState({ storage: () => null, workspace: () => null }).read('none'), null);
});
