// #985: the sidebar is the only top-level navigation of a project: its page has no tabs of its own, the menu's
// items carry the counts the tabs had, exactly one of them is current, and a compact select replaces the menu while
// it is collapsed. Acceptance tests written before the code, on the whole page in the mini DOM
// (packages/ui-kit/test/agent-chat-page-harness.js: real menu items, select and events).
// The contract assumed here:
// - a screen's panel keeps its id #project-panel-<id>, is a role="region" with an aria-label, the others hidden;
//   the Code screen's views stay #project-panel-city and #project-panel-conflicts;
// - the page has no role="tab" of a project screen and no data-testid="project-tab-<id>"; the page's head is
//   followed by the open screen (a hidden or collapsed-only element between them aside);
// - a count is an element inside its menu item: data-testid="nav-count-security" | "nav-count-reports", class
//   nav-badge, the tone class ProjectSecurityView.countTone gives the worst finding, the words in its title; the
//   element is absent at zero;
// - the compact select is a native select, data-testid="project-nav-select", in the project page, with an
//   aria-label and two optgroups named after the areas (Understand, Projects), one option per menu item in the menu's
//   order; an option's text starts with the item's name and holds its count; option values are free. CSS alone hides
//   it while the menu shows (checked by the E2E scenario, not here); with no project chosen it is absent;
// - a Security finding's "Show on the map" (data-testid="security-finding-map") shows the file's notice in
//   #project-code-file, empty once it is gone.
const test = require('node:test');
const assert = require('node:assert/strict');
const { deferred, loadPage, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');
const { loadProjectPage, sidebarCount } = require('../../../analyser/test/project-page-helpers');
const { demoState, service } = require('../../../analyser/test/security/project-security-helpers');
const store = require('@craftorio/engine/domains/security/security-findings');

const PROJECTS = [
  { id: 'p1', name: 'Project One', repo: 'https://github.com/o/one', folder: 'C:/work/one', exists: true, isGit: true },
  { id: 'p2', name: 'Project Two', repo: 'https://github.com/o/two', folder: 'C:/work/two', exists: true, isGit: true },
];
const SEEDS = [
  { id: 'churn-complexity', name: 'Churn × complexity', summary: 'Hotspots', lastRun: { date: '2026-11-27T10:00:00Z', costUsd: 0.2 }, commitsSince: 0 },
  { id: 'dependency-map', name: 'Dependency map', summary: 'Modules', lastRun: { date: '2026-11-20T10:00:00Z', costUsd: 0.3 }, commitsSince: 12 },
  { id: 'pipeline-anatomy', name: 'Pipeline anatomy', summary: 'CI', lastRun: null, commitsSince: 0 },
];
const never = service();
const found = service({ state: demoState() }); // 7 open findings, the worst critical

// the page's calls; p1's security is `security`, p2 never ran a tool
const apiOf = (extra = {}, security = never) => ({
  listProjects: async () => PROJECTS,
  getSettings: async () => ({ lastProject: 'p1' }),
  listProjectRuns: async (id) => ({ runs: [], project: PROJECTS.find((p) => p.id === id), local: null }),
  getBacklog: async () => ({ platform: 'github', syncedAt: '2026-10-01T00:00:00Z', issues: [], epics: [] }),
  getRepositoryPerformance: async () => ({ project: { isGit: true }, files: [], conflicts: [] }),
  architectureFacts: async () => ({ state: 'ok', model: null }),
  architectureReport: async () => ({ report: null, findings: [], gone: [] }),
  architectureCity: async () => ({ state: 'not-git', model: null, validation: null, refresh: null, mapRun: null }),
  architectureEstimate: async () => ({ estimate: null }),
  securityTools: async ({ projectId }) => (projectId === 'p1' ? security : never).api.securityTools(),
  securityFindings: async ({ projectId }) => (projectId === 'p1' ? security : never).api.securityFindings(),
  ...extra,
});
const open = ({ api, security, ...opts } = {}) => loadProjectPage({ api: apiOf(api, security), ...opts });

const flat = (el) => String(el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const all = (page, sel) => Array.from(page.document.querySelectorAll(sel));
const shown = (el) => !!el && !el.closest('.hidden') && !el.closest('[hidden]');
const nameOf = (item) => flat(item.querySelector('.nav-label'));
const menuItem = (page, name) => all(page, 'nav.sidebar .nav-item').find((el) => ['project', 'projects'].includes(el.dataset.view) && nameOf(el) === name);
const lit = (page) => all(page, 'nav.sidebar .nav-item[aria-current="page"]').map(nameOf);
const PANELS = ['summary', 'runs', 'code', 'quality', 'security', 'probe', 'reports', 'settings'];
const openPanels = (page) => PANELS.filter((id) => shown(page.$(`#project-panel-${id}`)));
const codeView = (page) => ['city', 'conflicts'].filter((id) => shown(page.$(`#project-panel-${id}`)));
const settingsSection = (page) => page.$('[data-testid="project-settings-menu"] [aria-current="page"]')?.dataset.section ?? null;

async function click(page, el, what = 'element') {
  assert.equal(!!el, true, `no ${what} to click`);
  el.click();
  await settle(30);
}
const openItem = (page, name) => click(page, menuItem(page, name), `"${name}" item in the sidebar`);
const run = async (page, code) => { page.run(code); await settle(30); };

const collapse = (page) => click(page, page.$('[data-testid="area-menu-toggle"]'), 'menu toggle');
const compact = (page) => page.$('#view-project select[data-testid="project-nav-select"]');
function needCompact(page) {
  const sel = compact(page);
  assert.equal(!!sel, true, 'the project page has the compact select (data-testid="project-nav-select")');
  return sel;
}
const option = (page, name) => Array.from(needCompact(page).options).find((o) => flat(o) === name || flat(o).startsWith(`${name} `));
const chosen = (page) => { const sel = needCompact(page); return flat(sel.options[sel.selectedIndex]); };
async function pick(page, name) {
  const opt = option(page, name);
  assert.equal(!!opt, true, `the compact select has no "${name}" option`);
  const sel = compact(page);
  sel.value = opt.value;
  sel.dispatchEvent(new page.dom.classes.Event('change', { bubbles: true }));
  await settle(30);
}

// ---- one top-level navigation ---------------------------------------------------------------------------

test('#985 a project\'s page shows its head, then the open screen: no tabs of its own in between', async () => {
  const page = await open();
  assert.deepEqual(all(page, '#view-project [role="tab"]').map(flat), []);
  assert.equal(all(page, '[data-testid^="project-tab-"]').length, 0, 'no project-tab-<id>');
  assert.equal(all(page, '#view-project > [role="tablist"]').length, 0, 'no tab list');
  assert.deepEqual(openPanels(page), ['summary']);
});

test('#985 each screen of a project is a region with a name of its own', async () => {
  const page = await open();
  assert.deepEqual(PANELS.map((id) => [page.$(`#project-panel-${id}`)?.getAttribute('role'), page.$(`#project-panel-${id}`)?.getAttribute('aria-label')]),
    ['Summary', 'Runs', 'Code', 'Quality', 'Security', 'Probe', 'Reports', 'Settings'].map((name) => ['region', name]));
});

// ---- every destination ----------------------------------------------------------------------------------

test('#985 Code map opens the City after the Conflict map was the last view, and Conflict map opens the Conflict map after the City', async () => {
  const page = await open();
  const seen = [];
  for (const name of ['Conflict map', 'Code map', 'Conflict map']) {
    await openItem(page, name);
    seen.push([openPanels(page).join(), codeView(page).join(), lit(page).join()]);
  }
  assert.deepEqual(seen, [['code', 'conflicts', 'Conflict map'], ['code', 'city', 'Code map'], ['code', 'conflicts', 'Conflict map']]);
});

test('#985 the City / Conflict map switch of the Code screen still works and moves the lit item', async () => {
  const page = await open();
  await openItem(page, 'Code map');
  await click(page, page.$('[data-testid="project-code-conflicts"]'), 'Conflict map switch');
  assert.deepEqual([codeView(page), lit(page)], [['conflicts'], ['Conflict map']]);
  await click(page, page.$('[data-testid="project-code-city"]'), 'City switch');
  assert.deepEqual([codeView(page), lit(page)], [['city'], ['Code map']]);
});

test('#985 Tests opens the Quality screen and is the lit item when it was the one clicked; Quality is when Quality was', async () => {
  const page = await open();
  await openItem(page, 'Tests');
  assert.deepEqual([openPanels(page), lit(page)], [['quality'], ['Tests']]);
  await openItem(page, 'Quality');
  assert.deepEqual([openPanels(page), lit(page)], [['quality'], ['Quality']]);
});

// ---- the counts -----------------------------------------------------------------------------------------

test('#985 the Security item shows its open findings in the worst one\'s colour, its tooltip in words, its name kept', async () => {
  const page = await open({ security: found });
  const count = sidebarCount(page, 'security');
  assert.deepEqual([count?.text, count?.title, count?.label], ['7', '7 open findings', 'Security']);
  assert.match(count.className, /\bnav-badge\b/);
  assert.match(count.className, /\bpsec-count-high\b/, 'the worst finding is critical');
});

test('#985 a count disappears when nothing is open any more', async () => {
  let security = found;
  const page = await open({ api: { securityFindings: async () => security.api.securityFindings(), securityTools: async () => security.api.securityTools() } });
  assert.equal(sidebarCount(page, 'security')?.text, '7', 'the count before');
  security = service({ state: store.emptyState() });
  await run(page, "showView('backlog')");
  await run(page, "showView('project')");
  assert.equal(sidebarCount(page, 'security'), null);
});

test('#985 an answer that arrives after the person left the project page still updates the count', async () => {
  const answer = deferred();
  const page = await open({ security: found, api: { securityFindings: () => answer.promise } });
  await run(page, "showView('backlog')");
  assert.equal(sidebarCount(page, 'security'), null, 'no count before the answer');
  answer.resolve(await found.api.securityFindings());
  await settle(30);
  assert.equal(page.run('state.view'), 'backlog');
  assert.equal(sidebarCount(page, 'security')?.text, '7');
});

test('#985 a count never stays for another project: gone when the project changes while another screen is open', async () => {
  const page = await open({ security: found, api: { listSeeds: async (arg) => (String(arg?.projectId ?? arg) === 'p2' ? [] : SEEDS) } });
  assert.deepEqual([sidebarCount(page, 'security')?.text, sidebarCount(page, 'reports')?.text], ['7', '2'], 'p1\'s counts');
  await run(page, "showView('backlog')");
  await run(page, "CurrentProject.set('p2')");
  assert.equal(page.run('state.view'), 'backlog');
  assert.deepEqual([sidebarCount(page, 'security'), sidebarCount(page, 'reports')], [null, null]);
});

test('#985 a language change draws the counts\' tooltips again in the new language', async () => {
  const page = await open({ security: found, api: { listSeeds: async () => SEEDS } });
  await run(page, "InterfaceLanguage.apply({ language: { interface: 'pt-BR' } })");
  const [security, reports] = [sidebarCount(page, 'security'), sidebarCount(page, 'reports')];
  assert.deepEqual([security?.label, security?.text, security?.title], ['Segurança', '7', '7 achados abertos']);
  assert.deepEqual([reports?.label, reports?.text, reports?.title], ['Relatórios', '2', '2 relatórios para atualizar']);
});

// ---- the active item ------------------------------------------------------------------------------------

test('#985 a Summary card\'s link lights the item of the screen it opens, and only that one', async () => {
  for (const [card, item] of [['conflicts', 'Conflict map'], ['reports', 'Reports'], ['project', 'How it works']]) {
    const page = await open();
    await click(page, page.$(`[data-testid="project-summary-open-${card}"]`), `Summary link "${card}"`);
    assert.deepEqual(lit(page), [item], `the ${card} card`);
  }
});

test('#985 a section change inside the project\'s settings moves the lit item: Workflows, Workflow parameters and Documents light How it works', async () => {
  for (const last of ['General', 'Advanced']) {
    const page = await open();
    const seen = [];
    for (const section of ['workflows', 'params', 'documents']) {
      await openItem(page, last);
      await click(page, page.$(`[data-testid="project-settings-nav-${section}"]`), `${section} section`);
      seen.push([settingsSection(page), lit(page).join()]);
    }
    assert.deepEqual(seen, [['workflows', 'How it works'], ['params', 'How it works'], ['documents', 'How it works']], `${last} was the last item clicked`);
  }
});

test('#985 General and Advanced opened from the settings\' own section list light their own items', async () => {
  const page = await open();
  await openItem(page, 'How it works');
  const seen = [];
  for (const section of ['general', 'advanced', 'how']) {
    await click(page, page.$(`[data-testid="project-settings-nav-${section}"]`), `${section} section`);
    seen.push(lit(page).join());
  }
  assert.deepEqual(seen, ['General', 'Advanced', 'How it works']);
});

test('#985 the Documents screen\'s link opens the project\'s Documents section and lights How it works, even after General', async () => {
  const page = await open();
  await openItem(page, 'General');
  await run(page, "showView('docs')");
  await run(page, "showView('project', { tab: 'settings', section: 'documents' })");
  assert.deepEqual([openPanels(page), settingsSection(page), lit(page)], [['settings'], 'documents', ['How it works']]);
});

test('#985 a link that opens a settings section lights its item while the project is still being read', async () => {
  const answer = deferred();
  const page = await open({ api: { listProjectRuns: () => answer.promise } });
  page.run('state.projects = []; state.pv = null;');
  await run(page, "showView('project', { tab: 'settings', section: 'general' })");
  assert.deepEqual(lit(page), ['General']);
  answer.resolve({ runs: [], project: PROJECTS[0], local: null });
  await settle(30);
  assert.deepEqual([settingsSection(page), lit(page)], ['general', ['General']]);
});

// ---- the compact select ---------------------------------------------------------------------------------

test('#985 the compact select lists the sidebar\'s Understand and Projects items, in two named groups and in order', async () => {
  const page = await open();
  await collapse(page);
  const sel = needCompact(page);
  assert.notEqual(String(sel.getAttribute('aria-label') ?? '').trim(), '', 'it has an accessible name');
  const groups = Array.from(sel.querySelectorAll('optgroup')).map((g) => [g.getAttribute('label'), Array.from(g.querySelectorAll('option')).map(flat)]);
  assert.deepEqual(groups, [
    ['Understand', ['Summary', 'Security', 'Quality', 'Tests', 'Probe', 'Activity', 'Code map', 'Conflict map', 'Reports']],
    ['Projects', ['All projects', 'How it works', 'General', 'Advanced']],
  ]);
});

test('#985 a pick in the compact select opens the item\'s screen, which it then names, as the sidebar does', async () => {
  const page = await open();
  await collapse(page);
  const seen = [];
  for (const name of ['Security', 'Tests', 'Activity', 'Conflict map', 'Code map', 'Reports', 'Advanced', 'How it works', 'Quality', 'Summary']) {
    await pick(page, name);
    seen.push([name, openPanels(page).join(), chosen(page), lit(page).join()]);
  }
  assert.deepEqual(seen, [
    ['Security', 'security'], ['Tests', 'quality'], ['Activity', 'runs'], ['Conflict map', 'code'], ['Code map', 'code'],
    ['Reports', 'reports'], ['Advanced', 'settings'], ['How it works', 'settings'], ['Quality', 'quality'], ['Summary', 'summary'],
  ].map(([name, panel]) => [name, panel, name, name]));
  await pick(page, 'All projects');
  assert.equal(page.run('state.view'), 'projects');
});

test('#985 the compact select follows a section change inside the project\'s settings', async () => {
  const page = await open();
  await openItem(page, 'General');
  assert.equal(chosen(page), 'General');
  await click(page, page.$('[data-testid="project-settings-nav-documents"]'), 'Documents section');
  assert.equal(chosen(page), 'How it works');
});

test('#985 the compact select shows the same counts as the sidebar, beside the names', async () => {
  const page = await open({ security: found, api: { listSeeds: async () => SEEDS } });
  assert.match(flat(option(page, 'Security')), /^Security\b.*\b7\b/);
  assert.match(flat(option(page, 'Reports')), /^Reports\b.*\b2\b/);
  assert.equal(flat(option(page, 'Quality')), 'Quality');
});

test('#985 the compact select is drawn again when the interface language changes', async () => {
  const page = await open();
  const name = needCompact(page).getAttribute('aria-label');
  await run(page, "InterfaceLanguage.apply({ language: { interface: 'pt-BR' } })");
  const sel = needCompact(page);
  assert.deepEqual(Array.from(sel.options).map(flat), ['Resumo', 'Segurança', 'Qualidade', 'Testes', 'Sonda', 'Atividade', 'Mapa do código', 'Mapa de conflitos', 'Relatórios',
    'Todos os projetos', 'Como funciona', 'Geral', 'Avançado']);
  assert.deepEqual(Array.from(sel.querySelectorAll('optgroup')).map((g) => g.getAttribute('label')), ['Entender', 'Projetos']);
  assert.notEqual(sel.getAttribute('aria-label'), name, 'its accessible name');
});

test('#985 collapsing and expanding the sidebar keeps the open screen', async () => {
  const page = await open();
  await openItem(page, 'Tests');
  await collapse(page);
  assert.deepEqual([openPanels(page), chosen(page)], [['quality'], 'Tests'], 'collapsed');
  await collapse(page);
  assert.deepEqual([openPanels(page), lit(page)], [['quality'], ['Tests']], 'expanded again');
});

test('#985 with a project chosen the page has the compact select; with none it keeps its message and has no select', async () => {
  needCompact(await open());
  const page = await loadPage({ api: apiOf({ listProjects: async () => [], getSettings: async () => ({}) }) });
  await run(page, "showView('project', { tab: 'security' })");
  assert.equal(all(page, '[data-testid="project-none"]').length, 1, 'the message');
  assert.equal(compact(page) === null, true, 'no compact select');
});

// ---- the opened file ------------------------------------------------------------------------------------

// the Code screen opened on the file of a Security finding, its notice shown
async function openedFile() {
  const state = demoState();
  store.applyRun(state, {
    toolId: 'semgrep', runStamp: 'run-1', now: new Date('2026-11-29T09:12:00Z'),
    raws: [{ tool: 'semgrep', kind: 'code', severity: 'high', cvss: null, title: 'Detected eval', package: '', version: '', ecosystem: '', ids: [], rule: 'eval-detected', file: 'src/main.js', line: 12, commit: '', fixedIn: null, major: null, path: [], urls: [] }],
  });
  const page = await open({ security: service({ state }), tab: 'security' });
  await click(page, page.$('[data-testid="security-finding-map"][data-file="src/main.js"]'), 'finding\'s link to the map');
  assert.deepEqual(openPanels(page), ['code']);
  assert.match(notice(page), /src\/main\.js:12/, 'the notice of the opened file');
  return page;
}
const notice = (page) => flat(page.$('#project-code-file'));

test('#985 a file opened from a Security finding loses its notice once the person moves to another screen by the sidebar', async () => {
  const page = await openedFile();
  await openItem(page, 'Quality');
  await openItem(page, 'Code map');
  assert.equal(notice(page), '');
});

test('#985 a file opened from a Security finding loses its notice once the person moves by the compact select', async () => {
  const page = await openedFile();
  await collapse(page);
  await pick(page, 'Quality');
  await pick(page, 'Code map');
  assert.equal(notice(page), '');
});

for (const [by, leave] of [
  ['the sidebar', (page) => openItem(page, 'All projects')],
  ['the compact select', async (page) => { await collapse(page); await pick(page, 'All projects'); }],
]) {
  test(`#985 a file opened from a Security finding loses its notice once the person leaves for All projects by ${by} and opens the project again from its card`, async () => {
    const page = await openedFile();
    await leave(page);
    assert.equal(page.run('state.view'), 'projects');
    await click(page, page.$('[data-testid="project-card"][data-id="p1"]'), 'card of Project One');
    assert.deepEqual([page.run('state.view'), openPanels(page)], ['project', ['code']], 'the remembered screen');
    assert.equal(notice(page), '');
  });
}

test('#985 a file opened from a Security finding keeps its notice when only the interface language changes', async () => {
  const page = await openedFile();
  await run(page, "InterfaceLanguage.apply({ language: { interface: 'pt-BR' } })");
  assert.deepEqual(openPanels(page), ['code']);
  assert.match(notice(page), /src\/main\.js:12/);
});

// ---- findings -------------------------------------------------------------------------------------------

// where a finding captured now says the person was: the context saved with it
async function savedContext(page, saved) {
  // the mini DOM draws no pictures
  page.dom.classes.Element.prototype.getContext = () => new Proxy({}, { get: () => () => ({ width: 0 }), set: () => true });
  page.dom.classes.Element.prototype.toDataURL = () => 'data:image/png;base64,';
  await page.sandbox.Findings.open();
  await settle(5);
  await click(page, page.$('[data-testid="findings-save"]'), 'Save of the findings overlay');
  page.sandbox.Findings.close();
  return saved.at(-1)?.context ?? null;
}

test('#985 a finding captured on a project page records the project screen that was open, without its count', async () => {
  const saved = [];
  const page = await open({ security: found, tab: 'security', api: { saveFinding: async (f) => { saved.push(f); return { id: 'f1', dir: 'C:/f1' }; } } });
  const context = await savedContext(page, saved);
  assert.equal(context?.view, 'project');
  assert.match(String(context.tab), /^security$/i);
});

test('#985 a finding captured on the project\'s Workflow parameters records the project\'s settings, never the work kind selected there', async () => {
  const saved = [];
  const page = await open({ api: { saveFinding: async (f) => { saved.push(f); return { id: 'f1', dir: 'C:/f1' }; } } });
  await openItem(page, 'How it works');
  await click(page, page.$('[data-testid="project-settings-nav-params"]'), 'Workflow parameters section');
  const kind = flat(page.$('[data-testid^="params-kind-"][aria-selected="true"]'));
  assert.notEqual(kind, '', 'a work kind is selected');
  const context = await savedContext(page, saved);
  assert.equal(context?.view, 'project');
  assert.equal(typeof context.tab, 'string');
  assert.notEqual(context.tab.toLowerCase(), kind.toLowerCase());
  assert.doesNotMatch(context.tab, /feature/i);
});
