// #254 Menu by the flow: the sidebar in groups (Plan & Design, Code & Build, Workflows, AI) built from
// the views' own `nav` entries, Home at the top, Night watch and Settings at the end; a group
// collapses (remembered); Roadmap is a screen of its own (Code & Build › Roadmap); the Workflows tabs
// are menu items. Projects lived inside Settings until #354 brought it back to the menu (Code & Build,
// before Backlog: test/renderer-projects-354.test.js).
// #622 replaced the groups with areas (a thin bar and the menu beside it): their tests moved to
// renderer-nav-areas-622.test.js; what is left here are the screens and links #254 brought.
// The views are the real page (test/renderer-app-harness.js loads index.html's scripts in a vm sandbox).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, navEntries, text } = require('../renderer-app-harness');

test('Dashboard is a Home entry, the Supervisor is a drawer and Artifacts is a tab of Runs', () => {
  const app = loadApp();
  const entries = navEntries(app.defs);
  const labels = entries.map((e) => text(e.label));
  assert.ok(labels.includes('Dashboard'));
  for (const gone of ['Supervisor', 'Artifacts']) {
    assert.ok(!labels.includes(gone), `"${gone}" is still a menu entry: ${labels.join(', ')}`);
  }
  // #648: the Write & Review and AI Arena screens left the menu
  for (const gone of ['Write & Review', 'AI Arena']) {
    assert.ok(!labels.includes(gone), `"${gone}" is still a menu entry: ${labels.join(', ')}`);
  }
  // #622: Home is an area of the bar now (renderer-nav-areas-622.test.js), the Workflows tabs Runs and Workflows of Automation
});

// a click on a sidebar entry, through the sidebar's delegated listener (app.js)
async function clickNav(app, dataset) {
  const target = app.sandbox.document.createElement('button');
  target.className = 'nav-item';
  Object.assign(target.dataset, dataset);
  const sidebar = app.el('nav.sidebar');
  const ev = { type: 'click', target, currentTarget: sidebar, preventDefault() {}, stopPropagation() {} };
  await sidebar.onclick?.(ev);
  for (const fn of sidebar.listeners.click || []) await fn(ev);
  await app.settle();
}

test('Workflows › Definitions and Workflows › Pipelines in the menu open the Workflows screen on that tab', async () => {
  const app = loadApp();
  await app.boot();
  await clickNav(app, { view: 'workflows', tab: 'definitions' });
  assert.equal(app.state().view, 'workflows');
  assert.equal(app.state().workflowsTab, 'definitions');
  await clickNav(app, { view: 'workflows', tab: 'pipelines' });
  assert.equal(app.state().view, 'workflows');
  assert.equal(app.state().workflowsTab, 'pipelines');
});

test('the Backlog keeps its Board and Epics tabs; Roadmap is no longer one of its tabs', () => {
  const app = loadApp();
  const markup = app.defs.get('backlog').markup;
  assert.match(markup, /data-bl-tab="board"/);
  assert.match(markup, /data-bl-tab="epics"/);
  assert.doesNotMatch(markup, /data-bl-tab="roadmap"/);
});

test('Roadmap is a screen of its own, and the links that opened the Backlog\'s Roadmap tab open it', async () => {
  const app = loadApp();
  await app.boot();
  assert.ok(app.defs.has('roadmap'), 'no view registers the id "roadmap"');
  app.run("showView('backlog')");
  await app.settle();
  app.run('window.BacklogActions.showRoadmap()');
  await app.settle();
  assert.equal(app.state().view, 'roadmap');
  app.run("showView('backlog')");
  await app.settle();
  app.run('window.BacklogActions.openStage(1)');
  await app.settle();
  assert.equal(app.state().view, 'roadmap');
});
