// #215 shortcuts to lab screens while Developer mode is off (the default): Home leaves out the Inbox, Discovery and
// Ready stages and the production-error row, and a link to a lab screen shows its lab panel, which names the
// switch (#388; before, Home with a toast). "Enrich in Documents" (writeDocForCard) starts its run: Documents is a regular screen since #351. Through
// the page (renderer-app-harness.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, text } = require('../renderer-app-harness');

const api = (developerMode, extra = {}) => ({
  listProjects: async () => [{ id: 'p1', name: 'Demo', repo: 'o/r' }],
  getSettings: async () => ({ lastProject: 'p1', developerMode }),
  listDiscoveryCards: async () => [{ id: 'c1', column: 'inbox' }],
  listDiscoveryWaiting: async () => [{ id: 'c1', column: 'inbox', title: 'Idea', question: { author: 'oracle', text: 'Which?', ts: new Date().toISOString() } }],
  getBacklog: async () => ({ issues: [], epics: [], roadmap: { stages: [] } }),
  monitorState: async () => ({ groups: [{ fingerprint: 'f1', title: 'TypeError: x', count: 2, state: 'new' }] }),
  ...extra,
});

async function home(developerMode, extra) {
  const app = loadApp({ storage: { 'craftorio.currentProject': 'p1' }, api: api(developerMode, extra) });
  await app.boot();
  app.run("showView('dashboard')");
  await app.settle(30);
  return app;
}
const stages = (app) => [...String(app.el('#home-body').innerHTML).matchAll(/data-testid="home-stage-card" data-home-phase="([a-z]+)"/g)].map((m) => m[1]);

test('Developer mode off: Home has no Inbox, Discovery or Ready stage, no question row and no error row', async () => {
  const app = await home(false);
  const body = String(app.el('#home-body').innerHTML);
  assert.ok(!stages(app).some((s) => ['inbox', 'discovery', 'ready'].includes(s)), stages(app).join());
  assert.doesNotMatch(body, /data-home-card=/);
  assert.doesNotMatch(body, /data-home-errors=/);
  assert.equal(app.run("ViewRegistry.available('inbox')"), false);
  assert.equal(app.run("ViewRegistry.available('backlog')"), true);
});

test('Developer mode on: the lab stages and rows come back', async () => {
  const app = await home(true);
  assert.ok(stages(app).includes('inbox'));
  assert.match(String(app.el('#home-body').innerHTML), /data-home-errors="f1"/);
});

test('Developer mode off: a link to a lab screen shows its lab panel, which names the switch (#388: no toast)', async () => {
  const app = await home(false);
  app.run("showView('errors')");
  await app.settle();
  assert.equal(app.run('state.view'), 'errors');
  assert.match(text(app.el('#view-lab-locked').innerHTML), /Developer mode/);
  assert.equal(app.el('#toast').classList.contains('hidden'), true);
});

// a settings change pushed while Home is open (Settings › Execution in another window, interface-language.js)
async function pushSettings(app, settings) {
  for (const fn of app.apiHandlers.onSettingsChanged || []) fn(settings);
  await app.settle(30);
}

test('Developer mode turned on while Home is open: the lab stages and the error row show without leaving Home', async () => {
  const app = await home(false);
  assert.doesNotMatch(String(app.el('#home-body').innerHTML), /data-home-errors=/);
  await pushSettings(app, { lastProject: 'p1', developerMode: true });
  assert.equal(app.run('state.view'), 'dashboard');
  assert.ok(stages(app).includes('inbox'), stages(app).join());
  assert.match(String(app.el('#home-body').innerHTML), /data-home-errors="f1"/);
});

test('Developer mode turned off while Home is open: the lab stages and the error row go away at once', async () => {
  const app = await home(true);
  await pushSettings(app, { lastProject: 'p1', developerMode: false });
  const body = String(app.el('#home-body').innerHTML);
  assert.ok(!stages(app).some((s) => ['inbox', 'discovery', 'ready'].includes(s)), stages(app).join());
  assert.doesNotMatch(body, /data-home-errors=/);
});

test('#351 Developer mode off: Enrich in Documents starts its run (Documents is a regular screen)', async () => {
  let started = 0;
  const app = await home(false, { startRun: async () => { started++; return { runId: 'r1' }; } });
  const out = await app.run("writeDocForCard({ projectId: 'p1', title: 'Spec', issue: { number: 1, title: 'Spec' } })");
  assert.equal(out, 'r1');
  assert.equal(started, 1);
});
