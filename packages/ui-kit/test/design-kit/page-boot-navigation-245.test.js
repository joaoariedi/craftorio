// #245 the frame never names a part above it: the run kit and the screens register their boot steps
// (packages/ui-kit/page-boot.js PageBoot, run in layer order, a failing step logged without stopping the
// others), and a link opens a screen on a tab through the frame (view-registry.js showView(view, { tab })).
// The registry is loaded alone (it has no DOM); navigation goes through the real page in a vm over a
// small real DOM (agent-chat-page-harness.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { loadPage, settle } = require('../agent-chat-page-harness');

const PAGE_BOOT = path.join(__dirname, '..', '..', 'page-boot.js');
/** A fresh PageBoot: page-boot.js keeps its steps in the module, so each test loads its own copy. */
function freshPageBoot() {
  delete require.cache[require.resolve(PAGE_BOOT)];
  return require(PAGE_BOOT);
}

test('#245 PageBoot runs a phase\'s steps by layer (3 the run kit before 4 the screens), then in the order they registered', () => {
  const PageBoot = freshPageBoot();
  const ran = [];
  PageBoot.register('start', () => ran.push('screen A'), { layer: 4, name: 'screenA' });
  PageBoot.register('start', () => ran.push('kit A'), { layer: 3, name: 'kitA' });
  PageBoot.register('start', () => ran.push('screen B'), { layer: 4, name: 'screenB' });
  PageBoot.register('start', () => ran.push('kit B'), { name: 'kitB' });
  PageBoot.register('home', () => ran.push('home step'), { layer: 3 });
  PageBoot.run('start');
  assert.deepEqual(ran, ['kit A', 'kit B', 'screen A', 'screen B']);
});

test('#245 PageBoot runs only the asked phase, and a phase with no step runs nothing', () => {
  const PageBoot = freshPageBoot();
  const ran = [];
  PageBoot.register('runs', () => ran.push('runs'), { layer: 3 });
  PageBoot.register('ready', () => ran.push('ready'), { layer: 4 });
  PageBoot.run('opened');
  assert.deepEqual(ran, []);
  PageBoot.run('ready');
  assert.deepEqual(ran, ['ready']);
});

test('#245 a boot step that throws is logged with its phase and name, and the steps after it still run', (t) => {
  const PageBoot = freshPageBoot();
  const logged = [];
  t.mock.method(console, 'error', (msg) => { logged.push(String(msg)); });
  const ran = [];
  PageBoot.register('start', () => ran.push('screen'), { layer: 4, name: 'screen' });
  PageBoot.register('start', () => { throw new Error('boom'); }, { layer: 3, name: 'brokenKit' });
  PageBoot.register('start', () => ran.push('kit'), { layer: 3, name: 'kit' });
  PageBoot.run('start');
  assert.deepEqual(ran, ['kit', 'screen']);
  assert.deepEqual(logged, ['boot start: brokenKit failed']);
});

/** The ids of the elements matching `sel` that carry the class `active`, read from `attr`. */
function activeOf(page, sel, attr) {
  return Array.from(page.sandbox.document.querySelectorAll(sel))
    .filter((b) => b.classList.contains('active'))
    .map((b) => String(b.getAttribute(attr)));
}

const openPage = () => loadPage({ api: { getSettings: async () => ({ setupDone: true }) } });

test('#245 showView(\'settings\', { tab: \'budget\' }) opens Settings on its Budget section', async () => {
  const page = await openPage();
  page.run('showView("dashboard")');
  await settle(10);
  page.run('showView("settings", { tab: "budget" })');
  await settle(20);
  assert.equal(page.run('state.view'), 'settings');
  assert.deepEqual(activeOf(page, '#sidebar-menu .nav-item[data-view="settings"]', 'data-tab'), ['budget']);
  assert.equal(page.$('[data-spage="budget"]').classList.contains('hidden'), false, 'the section is shown');
});

test('#245 showView(\'workflows\', { tab }) opens Workflows on that tab, and again on another one', async () => {
  const page = await openPage();
  page.run('showView("workflows", { tab: "pipelines" })');
  await settle(20);
  assert.equal(page.run('state.view'), 'workflows');
  assert.equal(page.run('state.workflowsTab'), 'pipelines');
  assert.deepEqual(activeOf(page, '[data-wtab]', 'data-wtab'), ['pipelines']);
  page.run('showView("workflows", { tab: "runs" })');
  await settle(20);
  assert.equal(page.run('state.workflowsTab'), 'runs');
  assert.deepEqual(activeOf(page, '[data-wtab]', 'data-wtab'), ['runs']);
});
