// #245: characterization of the page before app.js is split (the boot registry, the design kit's
// `$`/`esc`/`errMsg`, navigation through the frame). Every check goes through the whole page as it
// loads (index.html's scripts in order) and what it renders or asks the api, never through the file
// that defines a helper today, so the split keeps these green when the page behaves the same.
// Harness: packages/ui-kit/test/renderer-app-harness.js (the real page in a vm with a fake DOM).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, text } = require('../renderer-app-harness');

const RESTART = 'This feature needs an app restart (the app was updated while running).';
const ACTIVE = [{ runId: 'r-1', workflow: 'feature.yaml', ts: '2026-12-01T10:00:00Z', gates: [{ approval_id: 'a1', step_id: 'approve_plan' }] }];

function page({ settings = { setupDone: true }, active, appInfo } = {}) {
  const api = { getSettings: async () => settings };
  if (active) api.listActiveRuns = async () => active;
  if (appInfo) api.appInfo = async () => appInfo;
  return loadApp({ api });
}

const scriptErrors = (app) => app.errors.map((e) => `${e.script}: ${e.message}`);

test('#245 pin: the whole page loads and boots with no script error', async () => {
  const app = page();
  assert.deepEqual(scriptErrors(app), []);
  await app.boot();
  assert.deepEqual(scriptErrors(app), []);
});

test('#245 pin: the page-wide helpers are globals of the page', () => {
  const app = page();
  const kinds = app.run('[typeof $, typeof esc, typeof errMsg, typeof showToast, typeof showView, typeof confirmDialog, typeof fmtCost, typeof fmtDur]');
  assert.deepEqual(Array.from(kinds), Array(8).fill('function'));
});

test('#245 pin: esc escapes the five HTML characters and reads null and undefined as empty', () => {
  const app = page();
  assert.equal(app.run(`esc('<a href="x">&\\'')`), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
  assert.equal(app.run("esc('ação <b>')"), 'ação &lt;b&gt;');
  assert.equal(app.run('esc(null)'), '');
  assert.equal(app.run('esc(undefined)'), '');
  assert.equal(app.run('esc(0)'), '0');
});

test('#245 pin: errMsg drops the IPC prefix, turns a missing channel into the restart message', () => {
  const app = page();
  assert.equal(app.run(`errMsg(new Error("Error invoking remote method 'runs:start': Error: boom"))`), 'boom');
  assert.equal(app.run(`errMsg(new Error("Error invoking remote method 'runs:start': plain"))`), 'plain');
  assert.equal(app.run(`errMsg(new Error("No handler registered for 'x:y'"))`), RESTART);
  assert.equal(app.run(`errMsg(new Error("Unknown channel: x:y"))`), RESTART);
  assert.equal(app.run(`errMsg(new Error("api.fooBar is not a function"))`), RESTART);
  assert.equal(app.run("errMsg('a string')"), 'a string');
  assert.equal(app.run('errMsg(null)'), 'null');
  assert.equal(app.run('errMsg({})'), '[object Object]');
});

test('#245 pin: $ is the document\'s querySelector', () => {
  const app = page();
  assert.equal(app.run("$('#toast') === document.querySelector('#toast')"), true);
});

test('#245 pin: the cost and duration formatters', () => {
  const app = page();
  assert.equal(app.run('fmtCost(1.234)'), '$1.2340');
  assert.equal(app.run('fmtCost(0)'), '$0.0000');
  assert.equal(app.run('fmtDur(65000)'), '1m05s');
  assert.equal(app.run('fmtDur(3725000)'), '1h02m');
});

test('#245 pin: a toast shows its title and detail escaped, with a close button', () => {
  const app = page();
  app.run("showToast('Title <x>', 'detail & more')");
  const toast = app.el('#toast');
  assert.equal(toast.hidden, false);
  assert.match(String(toast.innerHTML), /class="toast-close"/);
  assert.match(String(toast.innerHTML), /<b>Title &lt;x&gt;<\/b><span>detail &amp; more<\/span>/);
});

test('#245 pin: boot reads the workspace and the settings before the runs, and listens to the run feeds', async () => {
  const app = page();
  await app.boot();
  const names = app.apiCalls.map(([n]) => n);
  for (const n of ['getWorkspace', 'getSettings', 'appInfo', 'listWorkflows', 'listProjects', 'listSkills', 'listActiveRuns', 'getUsage']) {
    assert.ok(names.includes(n), `boot calls ${n}`);
  }
  assert.ok(names.indexOf('getWorkspace') < names.indexOf('listActiveRuns'), 'the workspace before the runs');
  assert.ok(names.indexOf('listWorkflows') < names.indexOf('listActiveRuns'), 'the workflows before the runs');
  const feeds = Object.keys(app.apiHandlers);
  for (const n of ['onEvent', 'onRunMeta', 'onWatch', 'onTermData', 'onTermExit', 'onAuthChange', 'onKeepAwakeChange']) {
    assert.ok(feeds.includes(n), `boot listens to ${n}`);
  }
});

test('#245 pin: with no run, the sidebar lists none and Home shows the first-run welcome', async () => {
  const app = page();
  await app.boot();
  assert.equal(app.state().view, 'dashboard');
  assert.doesNotMatch(app.el('#nav-runs').innerHTML, /data-testid="run-queue-sidebar-item"/);
  assert.match(app.el('#nav-runs').innerHTML, /data-all>History/);
  const welcome = text(app.el('#home-body').innerHTML);
  assert.match(welcome, /^Welcome: two steps to your first run/);
  assert.match(welcome, /2\. Run a workflow/);
  assert.doesNotMatch(welcome, /3\. Run a workflow/);
  assert.equal(app.el('#btn-start').textContent, 'Start workflow');
});

test('#245 pin: an active run at a gate is listed in the sidebar, counted, and shown on Home; View all opens Runs (#771)', async () => {
  const app = page({ active: ACTIVE });
  await app.boot();
  await app.settle(30);
  assert.deepEqual(scriptErrors(app), []);
  const nav = text(app.el('#nav-runs').innerHTML);
  assert.match(nav, /feature\.yaml/);
  assert.match(nav, /Waiting for you · Approve plan/);
  assert.match(app.el('#nav-runs').innerHTML, /data-rq="r-1" data-kind="decision"/);
  assert.match(text(app.el('#nav-run-queue').innerHTML), /^Needs you\s*1$/);
  const home = text(app.el('#home-body').innerHTML);
  assert.match(home, /^What needs you 1\b/);
  assert.match(home, /Approve plan Open run/);
  assert.equal(app.el('#btn-start').textContent, 'A workflow is already running');

  // The only run is already selected. View all still opens the list, even from a different workflow tab.
  app.run("showView('workflows', { tab: 'definitions' })");
  assert.equal(app.state().workflowsTab, 'definitions');
  await app.click('#nav-run-queue');
  assert.match(app.el('#run-queue-panel').innerHTML, /data-testid="run-queue-all"/);
  await app.click('#queue-view-all', { attrs: { 'data-all': '' }, within: ['#run-queue-panel'] });
  assert.equal(app.state().view, 'workflows');
  assert.equal(app.state().workflowsTab, 'runs');
  assert.deepEqual(scriptErrors(app), []);
});

test('#245 pin: the first-run Setup opens on boot only while setupDone is false', async () => {
  const first = page({ settings: { setupDone: false } });
  await first.boot();
  assert.equal(first.run('Setup.isOpen()'), true);
  const done = page();
  await done.boot();
  assert.equal(done.run('Setup.isOpen()'), false);
});

test('#245 pin: boot opens the start view the app asks for, Home for an unknown one', async () => {
  const settings = page({ appInfo: { startView: 'settings' } });
  await settings.boot();
  assert.equal(settings.state().view, 'settings');
  const unknown = page({ appInfo: { startView: 'nope' } });
  await unknown.boot();
  assert.equal(unknown.state().view, 'dashboard');
});

test('#245 pin: navigating to Settings and back to Home repaints Home', async () => {
  const app = page({ active: ACTIVE });
  await app.boot();
  await app.settle(30);
  app.run("showView('settings')");
  await app.settle(10);
  assert.equal(app.state().view, 'settings');
  app.el('#home-body').innerHTML = '';
  app.run("showView('dashboard')");
  await app.settle(30);
  assert.equal(app.state().view, 'dashboard');
  assert.match(text(app.el('#home-body').innerHTML), /^What needs you 1\b/);
  assert.deepEqual(scriptErrors(app), []);
});
