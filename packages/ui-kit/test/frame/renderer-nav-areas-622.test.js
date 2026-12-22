// #622 New menu 1: the thin bar of areas and the menu beside it. The sidebar's groups (#254) give way to
// areas: Home, Plan, Build, Understand, Projects, Automation on the bar, Terminals and Settings at its foot;
// each area holds its screens (by view id, a tab optional) and Plan, Build and Understand share one project
// selector. Checked here: the areas and their order, their names in both languages, the screens each one
// holds, that no screen registered today is left without a place (areaOf), that a view's nav entry names
// its area, and that the bar follows `showView` (deep links, notifications, palette, shortcuts) and names
// each icon button (aria-label and tooltip).
// The areas are packages/ui-kit/nav-groups.js (pure, no DOM: window.NavGroups in the page, module.exports
// in Node), required inside each test so this file loads before the new code exists. The views are the
// real page (test/renderer-app-harness.js loads index.html's scripts in a vm sandbox).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { loadApp, navEntries } = require('../renderer-app-harness');

const NAV_GROUPS = path.join(__dirname, '..', '..', 'nav-groups.js');
const I18N = path.join(__dirname, '..', '..', '..', 'shared', 'i18n');

const navGroups = () => {
  delete require.cache[require.resolve(NAV_GROUPS)];
  return require(NAV_GROUPS);
};

// the areas, top to bottom of the bar
function areas() {
  const { AREAS } = navGroups();
  assert.ok(Array.isArray(AREAS), 'NavGroups.AREAS is not an array');
  return AREAS;
}

const itemsOf = (id) => {
  const area = areas().find((a) => a.id === id);
  assert.ok(area, `no "${id}" area`);
  return area.items || [];
};

const catalog = (lang) => {
  const file = path.join(I18N, `${lang}.json`);
  delete require.cache[require.resolve(file)];
  return require(file);
};

// views no area holds, each reached another way: the run screen, its Artifacts and its chat (inside a run);
// the first-run setup (before the menu); the Oracle (its own icon at the bar's foot) and the Supervisor
// (a drawer); Write & Review and AI Arena (out of the menu since #648, opened from Documents).
// The project's tabs (`project`) and Analytics (a tab of Home) are not here: they keep a place.
const INSIDE_ANOTHER_SCREEN = ['arena', 'artifacts', 'duo', 'oracle', 'run', 'runchat', 'setup', 'supervisor'];

// the bar's button for an area: made by the page (createElement) or wired by a selector (index.html's markup)
const testidOf = (el) => el.dataset?.testid ?? el.getAttribute?.('data-testid');
function railButtons(app) {
  const made = app.created.filter((el) => /^rail-/.test(String(testidOf(el) ?? '')));
  const wired = [...app.elements.entries()]
    .filter(([sel]) => /^\[data-testid="rail-[\w-]+"\]$/.test(sel))
    .map(([sel, el]) => { if (!testidOf(el)) el.dataset.testid = /"(rail-[\w-]+)"/.exec(sel)[1]; return el; });
  return [...made, ...wired];
}
const currentRail = (app) => railButtons(app)
  .filter((el) => el.getAttribute('aria-current') === 'true')
  .map((el) => String(testidOf(el)));

test('the bar holds home, plan, build, understand, projects, automation, then terminals and settings at its foot; Plan, Build and Understand are of the chosen project', () => {
  const list = areas();
  assert.deepEqual(list.map((a) => a.id),
    ['home', 'plan', 'build', 'understand', 'projects', 'automation', 'terminals', 'settings']);
  assert.deepEqual(list.filter((a) => a.foot === true).map((a) => a.id), ['terminals', 'settings']);
  assert.deepEqual(list.filter((a) => a.project === true).map((a) => a.id), ['plan', 'build', 'understand']);
});

test('each area\'s name is an i18n key, in English Home, Plan, Build, Understand, Projects, Automation, Terminals, Settings, and translated in pt-BR', () => {
  const en = catalog('en');
  const pt = catalog('pt-BR');
  const list = areas();
  assert.deepEqual(list.map((a) => en[a.label]),
    ['Home', 'Plan', 'Build', 'Understand', 'Projects', 'Automation', 'Terminals', 'Settings']);
  for (const a of list) {
    const value = pt[a.label];
    assert.equal(typeof value, 'string', `pt-BR.json has no "${a.label}"`);
    assert.ok(value.trim().length > 0, `pt-BR "${a.label}" is empty`);
    assert.notEqual(value, a.label, `pt-BR "${a.label}" is the key itself`);
  }
});

test('Plan holds Inbox, Discovery, Documents and Mockups, in that order', () => {
  assert.deepEqual(itemsOf('plan').map((i) => i.view), ['inbox', 'discovery', 'docs', 'mockups']);
});

test('Build holds Backlog, Roadmap, Pull requests and Releases, in that order', () => {
  assert.deepEqual(itemsOf('build').map((i) => i.view), ['backlog', 'roadmap', 'pulls', 'releases']);
});

test('Automation holds Runs (the Workflows screen on its Runs tab), Workflows, Agents, Skills, Night watch and Usage, then the Developer-mode items', () => {
  const items = itemsOf('automation');
  const regular = items.filter((i) => !i.group);
  assert.deepEqual(regular.map((i) => i.view), ['workflows', 'workflows', 'agents', 'skills', 'nightwatch', 'usage']);
  assert.equal(regular[0].tab, 'runs');
  const firstDeveloper = items.findIndex((i) => i.group === 'developer');
  assert.ok(firstDeveloper >= regular.length, 'a Developer-mode item comes before a regular one');
});

test('Understand holds Probe right after Tests (#627) and no What matters item yet, and each of its items opens a registered view', () => {
  const app = loadApp();
  const items = itemsOf('understand');
  assert.ok(items.length > 0, 'Understand holds no item');
  const names = items.map((i) => `${i.view}:${i.tab ?? ''}`);
  for (const n of names) assert.doesNotMatch(n, /matters|importa/i);
  const tests = items.findIndex((i) => i.label === 'nav.item.tests');
  assert.deepEqual(names.slice(tests + 1, tests + 3), ['project:probe', 'project:runs'], names.join(', '));
  const unknown = items.map((i) => i.view).filter((v) => !app.defs.has(v));
  assert.deepEqual(unknown, []);
});

test('no screen is lost: every registered view has an area, but the ones reached another way (the run, a drawer, the first-run setup)', () => {
  const { areaOf } = navGroups();
  const app = loadApp();
  const homeless = [...app.defs.keys()]
    .filter((id) => !INSIDE_ANOTHER_SCREEN.includes(id))
    .filter((id) => areaOf(id) === null);
  assert.deepEqual(homeless, []);
});

test('areaOf gives null for a view no area holds, so a new screen without a place is caught', () => {
  const { areaOf } = navGroups();
  assert.equal(areaOf('no-such-view-622'), null);
});

test('areaOf: Home is the dashboard, Sessions are Terminals, Settings is Settings, Errors is in Automation\'s Developer-mode group', () => {
  const { areaOf } = navGroups();
  assert.equal(areaOf('dashboard'), 'home');
  assert.equal(areaOf('sessions'), 'terminals');
  assert.equal(areaOf('settings'), 'settings');
  assert.equal(areaOf('errors'), 'automation');
  const errors = itemsOf('automation').find((i) => i.view === 'errors');
  assert.equal(errors?.group, 'developer');
});

test('Settings holds the App, Factory and System groups, in that order, each with items that open the Settings screen', () => {
  const items = itemsOf('settings');
  const groups = [...new Set(items.map((i) => i.group))];
  assert.deepEqual(groups, ['app', 'factory', 'system']);
  for (const g of groups) assert.ok(items.filter((i) => i.group === g).length > 0, `the "${g}" group is empty`);
  assert.deepEqual([...new Set(items.map((i) => i.view))], ['settings']);
});

test('a view\'s nav entry names its area, one of the bar\'s', () => {
  const ids = areas().map((a) => a.id);
  const app = loadApp();
  const wrong = navEntries(app.defs)
    .filter((e) => !ids.includes(e.area))
    .map((e) => `${e.id}${e.tab ? `:${e.tab}` : ''}=${e.area}`);
  assert.deepEqual(wrong, []);
});

test('showView(\'roadmap\') makes Build the current area in the bar, and no other', async () => {
  const app = loadApp();
  await app.boot();
  app.run("showView('roadmap')");
  await app.settle();
  assert.deepEqual(currentRail(app), ['rail-build']);
});

test('showView(\'sessions\') makes Terminals the current area in the bar, and no other', async () => {
  const app = loadApp();
  await app.boot();
  app.run("showView('sessions')");
  await app.settle();
  assert.deepEqual(currentRail(app), ['rail-terminals']);
});

// ---- review of #622: what the first round did not check ---------------------------------------------

// the menu items the page drew (buttons of a view, a tab optional), and the one lit (aria-current page)
const navButtons = (app) => app.created.filter((el) => el.classList.contains('nav-item') && el.dataset.view);
const litItem = (app) => navButtons(app)
  .filter((el) => el.getAttribute('aria-current') === 'page')
  .map((el) => `${el.dataset.view}${el.dataset.tab ? `:${el.dataset.tab}` : ''}`);

test('right after the start, with no screen opened by hand, Home is the current area and the menu beside the bar is Home\'s', async () => {
  const app = loadApp();
  await app.boot();
  assert.deepEqual(currentRail(app), ['rail-home']);
  assert.equal(app.el('nav.sidebar').getAttribute('aria-label'), 'Home');
});

test('a view\'s nav entry names the area that holds it (nav.area is areaOf of its view)', () => {
  const { areaOf } = navGroups();
  const app = loadApp();
  const wrong = navEntries(app.defs)
    .filter((e) => e.area !== areaOf(e.id))
    .map((e) => `${e.id}${e.tab ? `:${e.tab}` : ''}: nav.area=${e.area}, areaOf=${areaOf(e.id)}`);
  assert.deepEqual(wrong, []);
});

// two projects, the first chosen; the project page's calls answered empty (as the analyser's page tests do)
const PROJECTS = [
  { id: 'p1', name: 'Project One', repo: 'https://github.com/o/one', folder: 'C:/work/one', exists: true, isGit: true },
  { id: 'p2', name: 'Project Two', repo: 'https://github.com/o/two', folder: 'C:/work/two', exists: true, isGit: true },
];
async function projectPage(tab) {
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      listProjects: async () => PROJECTS,
      getSettings: async () => ({ lastProject: 'p1' }),
      listProjectRuns: async (id) => ({ runs: [], project: PROJECTS.find((p) => p.id === id) || PROJECTS[0], local: null }),
      getBacklog: async () => ({ platform: 'github', syncedAt: '2026-10-01T00:00:00Z', issues: [], epics: [] }),
      getRepositoryPerformance: async () => ({ project: { isGit: true }, files: [], conflicts: [] }),
      envDetails: async () => [],
      architectureFacts: async () => ({ state: 'ok', model: null }),
      architectureReport: async () => ({ report: null, findings: [], gone: [] }),
      listArchitectureReports: async () => [],
      architectureEstimate: async () => ({ estimate: null }),
      listSeeds: async () => [],
    },
  });
  await app.boot();
  app.run(`openProjectView('p1', { tab: '${tab}' })`);
  await app.settle(20);
  return app;
}

test('changing the project on Understand › Security stays on Security: the same screen, its item still lit', async () => {
  const app = await projectPage('security');
  assert.deepEqual(litItem(app), ['project:security'], 'Security is lit before the change');
  app.run("CurrentProject.set('p2')");
  await app.settle(20);
  assert.equal(app.state().view, 'project');
  assert.deepEqual(litItem(app), ['project:security']);
  assert.deepEqual(currentRail(app), ['rail-understand']);
});

test('a Summary card\'s link to another screen of the project lights that screen\'s item in Understand\'s menu', async () => {
  const app = await projectPage('summary');
  assert.deepEqual(litItem(app), ['project:summary'], 'Summary is lit before the click');
  const section = app.el('#view-project');
  const target = app.sandbox.document.createElement('button');
  target.dataset.pvGoto = 'security';
  const ev = { type: 'click', target, currentTarget: section, preventDefault() {}, stopPropagation() {} };
  await section.onclick?.(ev);
  for (const fn of section.listeners.click || []) await fn(ev);
  await app.settle();
  assert.equal(app.state().pv?.tab, 'security', 'the click opened the Security screen');
  assert.deepEqual(litItem(app), ['project:security']);
});

test('Understand › Security opened before any project is chosen shows the "no project chosen" state and no screen of a project', async () => {
  const app = loadApp({ api: { listProjects: async () => [], getSettings: async () => ({}) } });
  await app.boot();
  app.run("showView('project', { tab: 'security' })");
  await app.settle(20);
  assert.equal(app.state().view, 'project');
  assert.match(String(app.el('#project-head').innerHTML), /data-testid="project-none"/);
  const shown = ['summary', 'runs', 'code', 'quality', 'security', 'reports', 'settings'].filter((id) => !app.el(`#project-panel-${id}`).classList.contains('hidden'));
  assert.deepEqual(shown, []);
  assert.deepEqual(currentRail(app), ['rail-understand']);
});

// the lit item with its Settings section (Projects › How it works, General, Advanced share view and tab)
const litWithSection = (app) => navButtons(app)
  .filter((el) => el.getAttribute('aria-current') === 'page')
  .map((el) => [el.dataset.view, el.dataset.tab, el.dataset.section].filter(Boolean).join(':'));

test('changing the project on Projects › General keeps General: its item lit and its section open', async () => {
  const app = await projectPage('summary');
  const general = navButtons(app).find((el) => el.dataset.section === 'general');
  assert.ok(general, 'no General item in the Projects menu');
  app.sandbox.__pick622 = general._navItem;
  app.run('ViewRegistry.openNavItem(__pick622)');
  await app.settle(20);
  assert.deepEqual(litWithSection(app), ['project:settings:general'], 'General is lit before the change');
  app.run("CurrentProject.set('p2')");
  await app.settle(20);
  assert.equal(app.state().view, 'project');
  assert.equal(app.state().pv?.id, 'p2', 'the page follows the project chosen');
  assert.equal(app.state().pv?.tab, 'settings');
  assert.deepEqual(litWithSection(app), ['project:settings:general']);
  assert.deepEqual(currentRail(app), ['rail-projects']);
  const box = String(app.el('#project-settings-box').innerHTML);
  const open = /data-testid="project-settings-nav-(\w+)" aria-current="page"/.exec(box)?.[1] ?? null;
  assert.equal(open, 'general', 'the open section of the project\'s settings');
});

// #608: the menu's How it works opens the project's own How it works section (it opened Workflows before)
test('Projects › How it works lights its item and opens the How it works section of the project\'s settings', async () => {
  const app = await projectPage('summary');
  // the first of the project's settings items, whatever section it names
  const how = navButtons(app).find((el) => el.dataset.view === 'project' && el.dataset.tab === 'settings');
  assert.ok(how, 'no How it works item in the Projects menu');
  app.sandbox.__pick608 = how._navItem;
  app.run('ViewRegistry.openNavItem(__pick608)');
  await app.settle(20);
  assert.deepEqual(litWithSection(app), ['project:settings:how']);
  assert.deepEqual(currentRail(app), ['rail-projects']);
  const box = String(app.el('#project-settings-box').innerHTML);
  const open = /data-testid="project-settings-nav-(\w+)" aria-current="page"/.exec(box)?.[1] ?? null;
  assert.equal(open, 'how', 'the open section of the project\'s settings');
});

test('a switch of the interface language repaints the bar\'s names and tooltips, the groups\' titles and the area menu\'s name', async (t) => {
  const pt = catalog('pt-BR');
  const key = (id) => areas().find((a) => a.id === id).label;
  const app = loadApp();
  t.after(() => app.run("I18n.setLanguage('en')"));
  await app.boot();
  app.run("showView('settings')");
  await app.settle();
  app.run("I18n.setLanguage('pt-BR'); ViewRegistry.relabelNav()");
  await app.settle();
  const plan = railButtons(app).find((el) => testidOf(el) === 'rail-plan');
  assert.equal(plan?.getAttribute('aria-label'), pt[key('plan')]);
  assert.equal(plan?.getAttribute('title'), pt[key('plan')]);
  assert.equal(app.el('nav.sidebar').getAttribute('aria-label'), pt[key('settings')]);
  const factory = app.created.find((el) => el.classList.contains('nav-group') && el.dataset.group === 'factory');
  const factoryName = factory?.getAttribute('aria-label');
  assert.equal(typeof factoryName, 'string', 'no Factory group in the Settings menu');
  assert.notEqual(factoryName, 'Factory', 'the Factory group\'s title is still in English');
  assert.ok(Object.values(pt).includes(factoryName), `"${factoryName}" is no pt-BR text`);
});

test('each area\'s button in the bar has a name (aria-label) and a tooltip (title)', async () => {
  const ids = areas().map((a) => a.id);
  const app = loadApp();
  await app.boot();
  const buttons = railButtons(app);
  for (const id of ids) {
    const btn = buttons.find((el) => testidOf(el) === `rail-${id}`);
    assert.ok(btn, `no rail-${id} button in the bar`);
    const label = String(btn.getAttribute('aria-label') ?? '').trim();
    const title = String(btn.getAttribute('title') ?? btn.title ?? '').trim();
    assert.ok(label.length > 0, `rail-${id} has no aria-label`);
    assert.ok(title.length > 0, `rail-${id} has no title`);
  }
});

test('the collapsed rail stays compact when switching areas and reopens on reselect', async () => {
  const { loadPage } = require('../agent-chat-page-harness');
  const page = await loadPage();
  const toggle = page.$('[data-testid="area-menu-toggle"]');
  const plan = page.$('[data-testid="rail-plan"]');
  toggle.click();
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  plan.click();
  assert.equal(plan.getAttribute('aria-current'), 'true');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  plan.click();
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
});
