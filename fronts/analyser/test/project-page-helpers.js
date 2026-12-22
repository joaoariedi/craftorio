// A test helper (not a test): reads and clicks what the real page (test/renderer-app-harness.js)
// rendered, for the tests of #354 (Projects back in the menu, a project's page with its tabs, the
// Conflict map tab). The harness's fake DOM keeps markup strings only, so:
// - region(app, testid): the markup inside every element carrying data-testid="<testid>" (in what was
//   written into an element, inserted, or a view's own markup), plus what was written into the
//   elements with an id found inside it (a static container filled later through `$('#id')`);
// - clickRendered(app, el): clicks a parsed element (roadmap-status-helpers' findEl) through a fake
//   target carrying its attributes, its own `#id` element when it has one, then the elements holding
//   its markup and the open screen's section (delegated listeners), then the document;
// - tabsOf(markup): the role="tab" elements, with their label and aria-selected;
// - #985, the sidebar as the page's only top-level navigation: openScreens(app) (the project screens whose panel
//   shows), sidebarLabels(app) (the project items of the menu) and openFromSidebar(app, label) (a click on one);
// - loadProjectPage({ api, storage, tab }): the whole page in the mini DOM (packages/ui-kit/test/agent-chat-page-harness.js),
//   open on project p1, for what needs real elements (a count on a menu item, the compact select), and
//   sidebarCount(page, id): the count drawn on the menu's Security or Reports item (null: none).
// Exports functions only (never registers a test).
const H = require('@craftorio/ui-kit/test/page-pieces');

const SCREENS = ['summary', 'runs', 'code', 'quality', 'security', 'probe', 'reports', 'settings'];

/** Every markup string the page holds now: what was written into an element or inserted, then the views' own markup. */
function pageMarkup(app, { defs = true } = {}) {
  const parts = [];
  for (const el of [...app.elements.values(), ...app.created]) {
    parts.push(String(el.innerHTML || ''));
    for (const [, html] of el.inserted || []) parts.push(String(html || ''));
  }
  if (defs) for (const def of app.defs.values()) parts.push(String(def.markup || ''), String(def.modals || ''));
  return parts.join('\n');
}

/** The fake element of `#id` when the page made or asked for one, else null (never creates it). */
function existing(app, id) {
  return app.created.find((e) => e.id === id) || app.elements.get(`#${id}`) || null;
}

/** The markup of the element(s) with data-testid="<testid>", with what was written into the ids inside them. */
function region(app, testid) {
  const parts = [];
  const seen = new Set();
  const follow = (html, depth) => {
    parts.push(html);
    if (depth > 3) return;
    for (const m of String(html).matchAll(/\bid="([\w-]+)"/g)) {
      if (seen.has(m[1])) continue;
      seen.add(m[1]);
      const el = existing(app, m[1]);
      if (el && el.innerHTML) follow(String(el.innerHTML), depth + 1);
    }
  };
  const direct = app.elements.get(`[data-testid="${testid}"]`);
  if (direct?.innerHTML) follow(String(direct.innerHTML), 0);
  for (const el of H.findAll(pageMarkup(app), (e) => e.attrs['data-testid'] === testid)) follow(el.inner, 0);
  return parts.join('\n');
}

/** True when an element with data-testid="<testid>" is in the page's markup. */
const hasTestId = (app, testid, opts) => !!H.findEl(pageMarkup(app, opts), (e) => e.attrs['data-testid'] === testid);

const camel = (s) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
let clicks = 0;

/** Clicks a parsed element of the page's markup (see the header). */
async function clickRendered(app, el, within = []) {
  const sel = el.attrs.id ? `#${el.attrs.id}` : `[data-test-click-${(clicks += 1)}]`;
  const target = app.el(sel);
  for (const [k, v] of Object.entries(el.attrs)) {
    if (k.startsWith('data-')) target.dataset[camel(k.slice(5))] = v;
    else if (k === 'class') target.className = v;
    else if (k !== 'id') target.attrs[k] = v;
  }
  target.tagName = el.name.toUpperCase();
  target.textContent = H.visibleText(el.inner);
  const holders = [];
  for (const [key, fake] of app.elements) {
    if (key === sel) continue;
    const inside = String(fake.innerHTML || '').includes(el.outer) || (fake.inserted || []).some(([, html]) => String(html).includes(el.outer));
    if (inside) holders.push(key);
  }
  const def = app.defs.get(app.state().view);
  const section = `#view-${def?.section || app.state().view}`;
  await app.click(sel, { within: [...holders, ...within, section] });
  await app.settle(10);
}

/** The role="tab" elements of some markup: [{ label, selected, el }]. */
function tabsOf(markup) {
  return H.findAll(markup, (e) => e.attrs.role === 'tab').map((el) => ({ label: H.visibleText(el.inner), selected: el.attrs['aria-selected'] === 'true', el }));
}

/** The ids of the project screens whose panel the page has and shows: ['summary'] (one, once the page is drawn). */
const openScreens = (app) => SCREENS.filter((id) => pageMarkup(app).includes(`id="project-panel-${id}"`) && !app.el(`#project-panel-${id}`).classList.contains('hidden'));

// the menu's items that open a project screen, as the page made them
const projectItems = (app) => app.created.filter((el) => el.classList.contains('nav-item') && el.dataset.view === 'project');
const itemLabel = (el) => H.visibleText(H.findEl(String(el.innerHTML), (e) => /\bnav-label\b/.test(e.attrs.class || ''))?.inner || '');

/** The names of the menu's items that open a project screen, in order. */
const sidebarLabels = (app) => projectItems(app).map(itemLabel);

/** Opens the project screen of the menu's item `label` (Summary, Activity, Code map, How it works…). */
async function openFromSidebar(app, label) {
  const item = projectItems(app).find((el) => itemLabel(el) === label);
  if (!item) throw new Error(`the menu has no "${label}" item; items: ${sidebarLabels(app).join(', ')}`);
  app.sandbox.__openFromSidebar = item._navItem;
  app.run('ViewRegistry.openNavItem(__openFromSidebar)');
  await app.settle(20);
}

/** The whole page in the mini DOM, open on project p1 (on `tab`, by its name or an old one, when given). */
async function loadProjectPage({ api = {}, storage = {}, tab = null } = {}) {
  const { loadPage, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');
  const page = await loadPage({ api, storage: { 'craftorio.currentProject': 'p1', ...storage } });
  page.run(`openProjectView('p1', ${JSON.stringify(tab ? { tab } : {})})`);
  await settle(30);
  return page;
}

/** The count on the menu's item of `id` ('security' | 'reports'): { text, title, className, label }, or null. */
function sidebarCount(page, id) {
  const el = page.document.querySelector(`nav.sidebar .nav-item [data-testid="nav-count-${id}"]`);
  if (!el) return null;
  const item = el.closest('.nav-item');
  return { text: el.textContent.trim(), title: el.getAttribute('title') || '', className: el.className, label: item.querySelector('.nav-label')?.textContent.trim() || '' };
}

module.exports = { clickRendered, existing, hasTestId, loadProjectPage, openFromSidebar, openScreens, pageMarkup, region, sidebarCount, sidebarLabels, tabsOf };
