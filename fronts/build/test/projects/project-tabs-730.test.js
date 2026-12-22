// #730 acceptance, as the project screen's redesign of 2026-11-28 and #985 changed it: a project's page
// (fronts/analyser/views/project/project.js) has the screens Summary, Runs, Code, Quality, Security, Reports and
// Settings, each reached from the sidebar (#985: the page has no top tabs of its own); the City and the Conflict
// map are the Code screen's two views, #730's Health is Quality; a screen remembered by its old name opens its new
// home; no Architecture screen with its Facts / City switch, no Refactor one. On the real page
// (packages/ui-kit/test/renderer-app-harness.js) read through ./project-page-helpers.js, as
// renderer-project-conflict-map-354.test.js and fronts/build/test/renderer-projects-354.test.js read it.
// The contract assumed here:
// - a screen's panel is #project-panel-<id> (summary | runs | code | quality | security | reports | settings), the
//   others hidden; the Code screen's views are buttons with data-pv-code="city" | "conflicts" and aria-pressed;
// - the Code screen reads the city (api.architectureCity(projectId)), the Quality tab the facts and the report
//   (api.architectureFacts(projectId, …), api.architectureReport(projectId, …));
// - neither carries the old switch (data-testid="architecture-mode-facts" / "architecture-mode-city");
// - a tab remembered from before (craftorio.projectTabs: 'refactor' or 'architecture') opens the Summary, an old
//   name its new home;
// - the labels are i18n texts of packages/shared/i18n/en.json and pt-BR.json.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadApp } = require('@craftorio/ui-kit/test/renderer-app-harness');
const H = require('@craftorio/ui-kit/test/page-pieces');
const { clickRendered, openFromSidebar, openScreens, pageMarkup, region, sidebarLabels, tabsOf } = require('../../../analyser/test/project-page-helpers');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const PROJECTS = [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/one', folder: 'C:/work/one', exists: true, isGit: true }];

function page({ storage = {} } = {}) {
  return loadApp({
    storage: { 'craftorio.currentProject': 'p1', ...storage },
    api: {
      listProjects: async () => PROJECTS,
      getSettings: async () => ({ lastProject: 'p1' }),
      listProjectRuns: async () => ({ runs: [], project: PROJECTS[0], local: { ahead: 0, base: 'main', issues: [] } }),
      getBacklog: async () => ({ platform: 'github', syncedAt: '2026-10-01T00:00:00Z', issues: [], epics: [] }),
      getRepositoryPerformance: () => new Promise(() => {}),
      envDetails: async () => [],
      speechStatus: async () => ({ path: null, command: 'whisper', installHint: '', models: [], model: 'base', languages: ['en'], language: 'en' }),
      architectureFacts: async () => ({ state: 'not-git', model: null, exclude: [], gate: [] }),
      architectureReport: async () => ({ report: null, findings: [], gone: [], runsSince: null, previousId: null }),
      architectureCity: async () => ({ state: 'not-git', model: null, validation: null, refresh: null, mapRun: null }),
      architectureEstimate: async () => ({ estimate: null }),
    },
  });
}

async function openProject(t, opts) {
  const app = page(opts);
  await app.boot();
  app.run("openProjectView('p1')");
  await app.settle(10);
  return app;
}
const switchShown = (app) => /data-testid="architecture-mode-(facts|city)"|data-arch-mode=/.test(pageMarkup(app, { defs: true }));
const projectIdsOf = (app, method) => app.callsTo(method).map((args) => String(args[0]));

test('#985 the seven screens of a project are not tabs of its page any more', async (t) => {
  const app = await openProject(t);
  assert.deepEqual(tabsOf(region(app, 'project-page')).map((x) => x.label), []);
});

test('#985 each of the sidebar\'s project items opens its screen: summary, security, quality (Tests too), probe (#627), runs, code, reports, settings', async (t) => {
  const app = await openProject(t);
  const opened = [];
  for (const label of sidebarLabels(app)) {
    await openFromSidebar(app, label);
    opened.push([label, openScreens(app).join()]);
  }
  assert.deepEqual(opened, [
    ['Summary', 'summary'], ['Security', 'security'], ['Quality', 'quality'], ['Tests', 'quality'], ['Probe', 'probe'], ['Activity', 'runs'],
    ['Code map', 'code'], ['Conflict map', 'code'], ['Reports', 'reports'],
    ['How it works', 'settings'], ['General', 'settings'], ['Advanced', 'settings'],
  ]);
});

// the Code screen's switch: City first, Conflict map second, remembered for the project
const codeViews = (app) => H.findAll(pageMarkup(app), (e) => e.attrs['data-pv-code'] !== undefined);
const codeView = (app) => [...new Set(codeViews(app).filter((e) => e.attrs['aria-pressed'] === 'true').map((e) => e.attrs['data-pv-code']))];

test('the Code screen shows the City first and switches to the Conflict map, remembered for the project', async (t) => {
  const app = await openProject(t);
  await openFromSidebar(app, 'Code map');
  assert.deepEqual([...new Set(codeViews(app).map((e) => H.visibleText(e.inner)))], ['City', 'Conflict map']);
  assert.deepEqual(codeView(app), ['city']);
  await clickRendered(app, codeViews(app).find((e) => e.attrs['data-pv-code'] === 'conflicts'));
  await app.settle(10);
  assert.deepEqual(codeView(app), ['conflicts']);
  assert.equal(app.callsTo('getRepositoryPerformance').some((args) => args[0]?.projectId === 'p1'), true, 'the Conflict map of p1 is read');
  const next = await openProject(t, { storage: Object.fromEntries(app.sandbox.localStorage.store) });
  assert.deepEqual(openScreens(next), ['code']);
  assert.deepEqual(codeView(next), ['conflicts']);
});

test('a tab remembered by its old name opens its new home: overview → Summary, city → Code (City), health → Quality, conflicts → Code (Conflict map)', async (t) => {
  for (const [old, screen, view] of [['overview', 'summary', null], ['city', 'code', 'city'], ['health', 'quality', null], ['conflicts', 'code', 'conflicts']]) {
    const app = await openProject(t, { storage: { 'craftorio.projectTabs': JSON.stringify({ p1: old }) } });
    assert.deepEqual(openScreens(app), [screen], `remembered "${old}"`);
    if (view) assert.deepEqual(codeView(app), [view], `remembered "${old}": its view`);
  }
});

test('openProjectView with an old tab name (the city\'s "Open in Facts", the Conflict map links) opens its new home', async (t) => {
  const app = await openProject(t);
  app.run("openProjectView('p1', { tab: 'health' })");
  await app.settle(10);
  assert.deepEqual(openScreens(app), ['quality']);
  app.run("openProjectView('p1', { tab: 'conflicts' })");
  await app.settle(10);
  assert.deepEqual(openScreens(app), ['code']);
  assert.deepEqual(codeView(app), ['conflicts']);
});

test('#730 the sidebar has no Architecture and no Refactor screen of a project', async (t) => {
  const app = await openProject(t);
  const all = sidebarLabels(app);
  assert.equal(all.includes('Architecture'), false, `items: ${all.join(', ')}`);
  assert.equal(all.includes('Refactor'), false, `items: ${all.join(', ')}`);
});

test('#730 the Code screen shows the city (architecture:city) with no Facts / City switch', async (t) => {
  const app = await openProject(t);
  await openFromSidebar(app, 'Code map');
  assert.deepEqual(openScreens(app), ['code']);
  assert.equal(projectIdsOf(app, 'architectureCity').includes('p1'), true, 'the city of p1 is read');
  assert.equal(switchShown(app), false, 'no Facts / City switch');
});

test('#730 the Quality screen reads the facts and the Oracle\'s report, with no Facts / City switch', async (t) => {
  const app = await openProject(t);
  await openFromSidebar(app, 'Quality');
  assert.deepEqual(openScreens(app), ['quality']);
  assert.equal(projectIdsOf(app, 'architectureFacts').includes('p1'), true, 'the facts of p1 are read');
  assert.equal(projectIdsOf(app, 'architectureReport').includes('p1'), true, 'the report of p1 is read');
  assert.equal(switchShown(app), false, 'no Facts / City switch');
});

test('#730 a project last shown on the old Refactor tab opens on the Summary', async (t) => {
  const app = await openProject(t, { storage: { 'craftorio.projectTabs': JSON.stringify({ p1: 'refactor' }) } });
  assert.deepEqual(openScreens(app), ['summary']);
});

test('#730 the Quality screen opened is remembered for the project in the next window', async (t) => {
  const app = await openProject(t);
  await openFromSidebar(app, 'Quality');
  const next = await openProject(t, { storage: Object.fromEntries(app.sandbox.localStorage.store) });
  assert.deepEqual(openScreens(next), ['quality']);
});

test('#730 the screens\' names are in en.json and pt-BR.json', () => {
  const read = (lang) => JSON.parse(fs.readFileSync(path.join(ROOT, 'packages', 'shared', 'i18n', `${lang}.json`), 'utf8'));
  const projectTexts = (cat) => Object.entries(cat).filter(([k]) => k.startsWith('project.')).map(([, v]) => v);
  const en = projectTexts(read('en'));
  const pt = projectTexts(read('pt-BR'));
  const enTabs = ['Summary', 'Runs', 'Code', 'Quality', 'Reports', 'Settings', 'City', 'Conflict map'];
  const ptTabs = ['Resumo', 'Execuções', 'Código', 'Qualidade', 'Relatórios', 'Configurações', 'Cidade', 'Mapa de conflitos'];
  assert.deepEqual(enTabs.filter((s) => !en.includes(s)), [], 'en.json project.* has every screen');
  assert.deepEqual(ptTabs.filter((s) => !pt.includes(s)), [], 'pt-BR.json project.* has every screen');
});
