// The view registry: a screen in `apps/desktop/renderer/views/<view>/` registers itself, so adding one only
// adds files (its folder; `npm run docs` lists its <script>/<link> lines in index.html).
// load: early (registerView exists before app.js and the views)
//   registerView({ id, nav: { area, label, icon, title, tab, lab }, section, menu, navTab, navSection, markup, modals, mount, show })
// `lab: true` (#215): a screen not finished yet, in the menu only in Developer mode, with a LAB badge.
// `markup` is the screen's whole `<section id="view-<id>" class="view hidden">`, added to the content
// container; `modals` its own dialogs, added to the body; `nav` the screen's label, icon and tooltip in the
// menu, or a list of them (the Workflows tabs, by `tab`). #622 where the screen sits is nav-groups.js's AREAS
// alone: the bar of areas (nav.nav-rail, a button `rail-<area>` each) and, beside it, the chosen area's menu
// (nav.sidebar, data-testid area-menu: its title, the project selector in Plan, Build and Understand, its
// items in `.sidebar-menu`, #411); `nav.area` only names the area (checked by a test). Each item opens its
// view with showView(view, { tab, section }); paintNav lights the open screen's item (aria-current page)
// and its area (aria-current true) on every showView, so deep links, notifications and shortcuts follow.
// #657 the bar and every area's items are drawn from AREAS alone as this file loads, before any screen: a screen
// that registers fills its items in. Until the page is ready (ViewRegistry.ready, app.js init: the screens are in and
// the workspace is read) an item opens `#view-loading`, a line naming the screen, and then the screen itself.
// ViewRegistry.settle, once every script ran, takes out the items of the screens this page does not have.
// `section`: the screen is drawn in another screen's section (the Roadmap, in the Backlog's);
// `menu`: the view whose item is lit on a screen that has none (Analytics lights Home); `navTab()`: the tab
// the screen shows, which picks its item (Workflows' Runs or Workflows, a project's screen, a Settings section);
// `navSection()` (#985): the section open on that tab, for items that differ by section (a project's settings).
// `panel` (#255): the markup of a screen that is a tab of another one (Analytics, in Home), instead
// of `markup`: that screen places it in its own section, or draws an empty `#view-<id>` placeholder
// when the panel's screen registers later (a front's screen loads after the shell's, phase 3), which
// the panel then takes the place of.
// `mount()` runs once, right after the markup is in place; `show(opts)` each time showView opens it, with
// showView's options (#245: navigation by view id and tab, `showView('settings', { tab: 'budget' })`).
// `fromMenu()`: runs before show() when the sidebar's entry is clicked (not when another screen opens
// it): a screen with a detail of its own goes back to its top level there (Documents: the list).
// #329 the interface language: `markup` may be a function (drawn again when the language changes,
// redrawMarkup); the menu's texts come from the catalog (packages/shared/i18n.js) by key, `nav.<id>`
// (`nav.<id>.<tab>` for a tab, `nav.<id>.title` for the hover text; an area's and a group's title and an
// item's own label are keys of AREAS), else the entry's own text, so the views keep their English `nav`;
// relabelNav repaints them.
// #503 the shell's own icons: index.html marks each with `<span data-icon="name">` (its bell, the drawers'
// close buttons, the terminal dock's buttons…), which fillPageIcons swaps for the kit's icon once the page is
// parsed (any name of Icons.names(); an unknown name is reported, never left empty); every menu entry gives its
// `nav.icon` as the kit's markup (Icons.icon(name)).
const viewRegistry = new Map();

function fillPageIcons(root = document) {
  const names = window.Icons.names();
  for (const el of root.querySelectorAll('[data-icon]')) {
    if (names.includes(el.dataset.icon)) el.outerHTML = window.Icons.icon(el.dataset.icon);
    else console.warn(`index.html: data-icon="${el.dataset.icon}" is not a kit icon (packages/ui-kit/icons.js)`);
  }
}
document.addEventListener?.('DOMContentLoaded', () => fillPageIcons());

// The catalog's text of a key, else `fallback` (a view without a catalog entry keeps its English).
function navText(key, fallback) {
  const text = window.I18n?.t(key);
  return text && text !== key ? text : fallback;
}
const navKey = (id, entry) => (entry.tab ? `nav.${id}.${entry.tab}` : `nav.${id}`);
const markupOf = (markup) => (typeof markup === 'function' ? markup() : markup);

// #622 the bar of areas (nav.nav-rail) and the menu beside it (nav.sidebar, data-testid area-menu): drawn from
// NavGroups.AREAS as this file loads (#657). Each area has its list of items in the menu's scrolling part
// (.sidebar-menu), the shown one first and the others hidden, so a badge a screen hangs on its item
// (`nav.sidebar .nav-item[data-view="pulls"]`) is there whatever the area. Kept here, not looked up in the page.
const nav = {
  drawn: false,
  collapsed: false, // the owner's saved choice
  foldable: false, // #929 the open page folds the menu on a phone's window (foldMenu)
  keptOpen: false, // #929 the owner opened the menu that page folded
  pending: 0, // the folded runs button's number
  live: false, // #627 that number counts live runs (a launch), not pending actions
  rail: new Map(), // an area's id → its button in the bar
  lists: new Map(), // an area's id → its list in the menu
  groups: new Map(), // `<area>:<group>` → { el, box, title, label }
  items: [], // { area, item, index, btn, entry } in AREAS' order; entry: the view's nav entry, null until it registers
  settled: false, // every script of the page ran: an item without a screen has none (#657)
  ready: false, // the screens may be opened (#657)
  waiting: null, // the item clicked before that, opened once ready
  shown: null, // the area whose menu shows
  lit: null, // the open screen's item
  picked: null, // the item last clicked: of two items on the same view and tab (Quality, Tests), the lit one
  last: new Map(), // an area's id → its item last open (the bar's button opens it again)
};
const areaById = (id) => window.NavGroups.AREAS.find((a) => a.id === id);
const areaName = (area) => navText(area.label, area.id);

function labelRailButton(btn, area) {
  const label = area.id === 'settings' ? navText('nav.rail.settings', areaName(area)) : areaName(area);
  btn.setAttribute('aria-label', label);
  btn.setAttribute('title', areaName(area));
  btn.querySelector('.rail-label').textContent = label;
}

// The two shell pages share this preference. Storage may be disabled in a private browser.
const MENU_COLLAPSED = 'craftorio.menu.collapsed';
// #929 a page that needs the submenu's width on a phone's window (foldMenu) folds the menu while it is open and the
// window is narrow, without touching the owner's saved choice; Expand there keeps it open until the page is left
const NARROW = '(max-width: 720px)';
const narrowWindow = () => !!window.matchMedia?.(NARROW)?.matches;
const foldedByPage = () => nav.foldable && narrowWindow();
const menuFolded = () => (foldedByPage() ? !nav.keptOpen : nav.collapsed);
function paintMenuControls() {
  if (!nav.toggle) return;
  const { toggle, queue, shell, foldable, keptOpen, pending, live } = nav;
  const collapsed = menuFolded();
  shell.classList.toggle('menu-collapsed', collapsed);
  shell.classList.toggle('menu-kept-open', foldable && keptOpen);
  toggle.title = collapsed ? navText('nav.expand_menu', 'Expand menu') : navText('nav.collapse_menu', 'Collapse menu');
  toggle.setAttribute('aria-label', toggle.title);
  toggle.setAttribute('aria-expanded', String(!collapsed));
  // the bar's runs button is there whenever the menu may fold: the stylesheet shows it once folded, and before any
  // script on a narrow window (settings.css)
  queue.hidden = !collapsed && !(foldable && !keptOpen);
  if (queue.hidden) return;
  queue.querySelector('strong').textContent = pending ? String(pending) : '';
  queue.querySelector('.rail-label').textContent = navText('nav.rail.queue', 'Runs');
  queue.title = pending ? window.I18n.t(live ? 'nav.open_live' : 'nav.open_pending', { count: pending }) : navText('nav.rail.queue', 'Runs');
  queue.setAttribute('aria-label', queue.title);
}

function setMenuCollapsed(value) {
  if (!nav.toggle || nav.collapsed === value) return;
  nav.collapsed = value;
  paintMenuControls();
  try { localStorage.setItem(MENU_COLLAPSED, value ? '1' : '0'); } catch { /* in memory only */ }
}

// The toggle and a second click on the shown area: open or fold what the person sees. A page's fold is undone for as
// long as that page stays open; the saved choice changes only when the menu is not folded by a page.
function toggleMenu(open) {
  if (foldedByPage()) {
    nav.keptOpen = !!open;
    paintMenuControls();
  } else setMenuCollapsed(!open);
}

/** #929 a page asks for the submenu's width on a phone's window (`on`: it is open), or gives it back */
function foldMenu(on) {
  if (nav.foldable === on) return;
  nav.foldable = on;
  if (!on) nav.keptOpen = false;
  paintMenuControls();
}

function drawMenuControls() {
  const strip = document.getElementById('area-project');
  const shell = strip?.closest?.('.shell');
  if (!shell) return;
  const sidebar = shell.querySelector('nav.sidebar');
  const foot = shell.querySelector('.nav-rail-foot');
  if (!sidebar || !foot) return;
  sidebar.id = 'area-menu';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'area-menu-toggle';
  toggle.dataset.testid = 'area-menu-toggle';
  toggle.setAttribute('aria-controls', sidebar.id);
  toggle.innerHTML = window.Icons.icon('compare') + window.Icons.icon('chevron-left');
  toggle.onclick = () => {
    if (document.getElementById('project-selector')?.getAttribute('aria-expanded') === 'true') {
      document.getElementById('nav-project-close').click();
    }
    toggleMenu(menuFolded());
    toggle.focus({ preventScroll: true });
  };
  strip.append(toggle);
  const queue = document.createElement('button');
  queue.type = 'button';
  queue.className = 'rail-btn rail-queue';
  queue.dataset.testid = 'rail-queue';
  queue.setAttribute('aria-haspopup', 'dialog');
  queue.setAttribute('aria-controls', 'run-queue-panel');
  queue.innerHTML = window.Icons.icon('circle-play') + '<strong></strong><span class="rail-label"></span>';
  queue.onclick = () => window.RunQueue?.toggleRail?.(queue);
  foot.prepend(queue);
  Object.assign(nav, { shell, toggle, queue });
  try { nav.collapsed = localStorage.getItem(MENU_COLLAPSED) === '1'; } catch { /* open by default */ }
  paintMenuControls();
  // the window widened or narrowed under a page that folds the menu
  const narrow = window.matchMedia?.(NARROW);
  const followWidth = () => { if (nav.foldable) paintMenuControls(); };
  if (narrow?.addEventListener) narrow.addEventListener('change', followWidth);
  else narrow?.addListener?.(followWidth);
}

function railButton(area) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'rail-btn';
  btn.id = `rail-${area.id}`;
  btn.dataset.testid = `rail-${area.id}`;
  btn.dataset.area = area.id;
  btn.innerHTML = window.Icons.icon(area.icon) + '<span class="rail-label"></span>';
  labelRailButton(btn, area);
  btn.onclick = () => {
    // Changing areas keeps the compact rail. Re-select the current area to see its submenu.
    if (menuFolded() && area.id === nav.shown) return toggleMenu(true);
    openArea(area.id);
  };
  return btn;
}

// a group's title and box in an area's list (Settings' App, Factory, System; Automation's Developer mode)
function groupBox(list, area, id) {
  const def = area.groups[id];
  const el = document.createElement('div');
  el.className = 'nav-group';
  el.dataset.group = id;
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', navText(def.label, id));
  const title = document.createElement('div');
  title.className = 'nav-group-title';
  title.setAttribute('aria-hidden', 'true');
  title.textContent = navText(def.label, id);
  const box = document.createElement('div');
  box.className = 'nav-group-items';
  el.append(title, box);
  if (def.lab) {
    el.dataset.lab = '1';
    el.classList.toggle('hidden', !labShown());
  }
  list.append(el);
  const group = { el, box, title, def };
  nav.groups.set(`${area.id}:${id}`, group);
  return group;
}

// the bar's areas (the foot's take their slot among the Oracle's and the notices' buttons) and their lists
// (false on a page without them: a screen drawn alone, the tests' stubs)
function drawNav() {
  if (nav.drawn) return nav.drawn === true;
  const top = document.getElementById?.('nav-rail-areas');
  const menu = document.getElementById?.('sidebar-menu'); // #411 the menu's scrolling part
  nav.drawn = top && menu ? true : 'none';
  if (nav.drawn !== true) return false;
  for (const area of window.NavGroups.AREAS) {
    const btn = railButton(area);
    nav.rail.set(area.id, btn);
    const slot = area.foot && document.getElementById?.(`rail-slot-${area.id}`);
    if (slot && typeof slot.replaceWith === 'function' && slot.parentNode) slot.replaceWith(btn);
    else top.append(btn);
    const list = document.createElement('div');
    list.className = 'area-list hidden';
    list.dataset.area = area.id;
    menu.append(list);
    nav.lists.set(area.id, list);
    for (const id of Object.keys(area.groups || {})) groupBox(list, area, id);
    area.items.forEach((item, index) => placeItem(area, item, index));
  }
  // app.js takes the menu's clicks once it starts
  menu.addEventListener?.('click', (e) => {
    const n = nav.settled ? null : e.target.closest?.('.nav-item')?._navItem;
    if (n) openNavItem(n);
  });
  drawMenuControls();
  document.getElementById('nav-rail').addEventListener('keydown', railKeys);
  return true;
}

// Up/Down (Home/End) move the focus between the bar's buttons; Tab leaves the bar
function railKeys(e) {
  const keys = { ArrowUp: -1, ArrowDown: 1, Home: -Infinity, End: Infinity };
  if (!(e.key in keys)) return;
  const buttons = [...document.querySelectorAll('nav.nav-rail button[data-testid^="rail-"]')]
    .filter((b) => !b.classList.contains('hidden') && !b.hidden);
  const at = buttons.indexOf(e.target.closest?.('button'));
  if (at < 0 || !buttons.length) return;
  e.preventDefault();
  const step = keys[e.key];
  const next = Number.isFinite(step) ? (at + step + buttons.length) % buttons.length : (step < 0 ? 0 : buttons.length - 1);
  buttons[next].focus({ preventScroll: true });
}

// an item's label, tooltip and icon: the item's own (a project's tab, a Settings section), else its view's nav
// entry (`nav.<id>` in the catalog, else the entry's English)
const entryOf = (n) => n.entry || { tab: n.item.tab };
function itemLabel(n) {
  if (n.item.label) return navText(n.item.label, n.entry?.label || n.item.view);
  return navText(navKey(n.item.view, entryOf(n)), n.entry?.label || n.item.view);
}
// an item's tooltip: its view's, else its label, which the menu may cut with an ellipsis (an item with a label of
// its own is another place of the view)
const itemTitle = (n) => (n.item.label ? itemLabel(n) : navText(`${navKey(n.item.view, entryOf(n))}.title`, n.entry?.title || itemLabel(n)));

// an item's texts, icon and LAB badge, from AREAS and from its view's entry once it registered. Written again only
// when they changed: what a screen hung on the button meanwhile (a count) stays
function paintItem(n) {
  const { btn, item, entry } = n;
  const lab = !!(item.lab || entry?.lab);
  const html = `${item.icon ? window.Icons.icon(item.icon) : entry?.icon || ''}<span class="nav-label">${itemLabel(n)}</span>${lab ? LAB_BADGE : ''}`;
  btn._navEntry = entry;
  if (itemTitle(n)) btn.title = itemTitle(n);
  if (n.html === html) return;
  n.html = html;
  btn.innerHTML = html;
  if (!lab) return;
  btn.dataset.lab = '1';
  btn.classList.toggle('hidden', !labShown());
}

// an item in its area's list at its place (AREAS' order)
function placeItem(area, item, index) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'nav-item';
  btn.dataset.view = item.view;
  if (item.tab) btn.dataset.tab = item.tab;
  if (item.section) btn.dataset.section = item.section;
  btn.dataset.area = area.id;
  const n = { area, item, index, btn, entry: null, html: null };
  btn._navItem = n;
  paintItem(n);
  const group = item.group && nav.groups.get(`${area.id}:${item.group}`);
  const box = group ? group.box : nav.lists.get(area.id);
  const later = nav.items.find((o) => o.area === area && o.index > index && (o.item.group || '') === (item.group || ''));
  const firstGroup = !group && [...nav.groups.entries()].find(([k]) => k.startsWith(`${area.id}:`))?.[1].el;
  box.insertBefore(btn, later?.btn || firstGroup || null);
  nav.items.push(n);
  nav.items.sort((a, b) => window.NavGroups.AREAS.indexOf(a.area) - window.NavGroups.AREAS.indexOf(b.area) || a.index - b.index);
  return n;
}

// the items of `id`'s view take what its nav entries say (one taken out by settle comes back)
function drawItems(id, entries) {
  if (!drawNav()) return;
  window.NavGroups.AREAS.forEach((area) => area.items.forEach((item, index) => {
    if (item.view !== id) return;
    const n = nav.items.find((o) => o.item === item) || placeItem(area, item, index);
    n.entry = entries.find((e) => e.tab && e.tab === item.tab) || entries.find((e) => !e.tab) || entries[0] || null;
    paintItem(n);
  }));
}

// #657 every script of the page ran: the items of the screens it does not have (a front left out) go
function settleNav() {
  nav.settled = true;
  const gone = nav.items.filter((n) => !viewRegistry.has(n.item.view));
  nav.items = nav.items.filter((n) => !gone.includes(n));
  for (const n of gone) n.btn.remove?.();
  if (gone.includes(nav.waiting)) showView(state.view);
}

// #657 the screens may be opened: the one asked for meanwhile opens now. True when there was one
function readyNav() {
  nav.ready = true;
  const asked = nav.waiting;
  if (asked) openNavItem(asked);
  return !!asked;
}

// #657 an item clicked before its screen can open: the line that says so in the screen's place, its item lit
function showLoading(n) {
  nav.waiting = n;
  const text = window.I18n?.t('nav.opening_screen', { screen: itemLabel(n) }) || itemLabel(n);
  let section = document.getElementById('view-loading');
  if (!section) {
    section = document.createElement('section');
    section.id = 'view-loading';
    section.className = 'view';
    section.dataset.testid = 'view-loading';
    document.querySelector('main.content').appendChild(section);
  }
  if (window.ActivityLine) section.innerHTML = window.ActivityLine.html({ state: 'running', text, testid: 'view-loading-line' });
  else section.textContent = text; // clicked before activity-line.js loaded
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('hidden', v.id !== section.id));
  paintNav();
}

/** Shows the menu of the area `id` beside the bar and makes it the bar's current one. */
function showArea(id) {
  const area = id && areaById(id);
  if (!area || !drawNav()) return;
  nav.shown = id;
  for (const [aid, btn] of nav.rail) {
    if (aid === id) btn.setAttribute('aria-current', 'true');
    else btn.removeAttribute('aria-current');
  }
  for (const [aid, list] of nav.lists) list.classList.toggle('hidden', aid !== id);
  const list = nav.lists.get(id);
  if (list.parentNode && list.parentNode.firstChild !== list) list.parentNode.prepend(list); // the shown list first
  const menu = document.querySelector('nav.sidebar');
  menu.setAttribute('aria-label', areaName(area));
  if (area.label) menu.dataset.i18nAriaLabel = area.label; // a live language switch names the shown area
  menu.dataset.area = id;
  $('#area-menu-title').textContent = areaName(area);
}

/** Opens an item of the menu: its screen, on its tab and section (#622). */
function openNavItem(n) {
  nav.picked = n;
  if (!nav.ready) return showLoading(n);
  const { view, tab, section } = n.item;
  if (view === 'workflows') state.workflowsTab = tab || 'runs';
  viewRegistry.get(view)?.fromMenu?.();
  showView(view, tab ? { tab, section } : undefined);
}

/**
 * #985: the items of the areas `ids` as the menu shows them, for a screen that draws on them or offers them too
 * (a project's counts and compact select): [{ id, name, items: [{ key, label, lit, item, btn, navItem }] }], without
 * an area that has none. `navItem` is what openNavItem takes.
 */
function areaItems(ids) {
  return ids.map(areaById).map((area) => ({
    id: area.id,
    name: areaName(area),
    items: nav.items.filter((n) => n.area === area && !n.btn.classList.contains('hidden'))
      .map((n) => ({ key: `${area.id}-${n.index}`, label: itemLabel(n), lit: n === nav.lit, item: n.item, btn: n.btn, navItem: n })),
  })).filter((area) => area.items.length);
}

/** The bar's button of an area: its menu, and the screen last open in it (else its first one shown). */
function openArea(id) {
  showArea(id);
  const opens = ({ item }) => viewAvailable(item.view) || (!nav.settled && !viewRegistry.has(item.view) && (!item.lab || labShown()));
  const shown = (n) => n.area.id === id && opens(n) && !(n.item.group && n.area.groups[n.item.group]?.lab && !labShown());
  const n = [nav.last.get(id)].find((x) => x && shown(x)) || nav.items.find(shown);
  if (n) openNavItem(n);
}

// #330 a language change repaints a drawn markup in place (redrawMarkup): each text node and labelled
// attribute that still shows the previous language's text takes the new one, matched node by node with
// the markup drawn before. What the screen drew since (its lists, states, chats, terminals) stays and
// its show() draws it again, so mount() runs once. A markup whose structure changed, or a page without
// a DOM walker (the tests' stub), draws the screen again and mounts it again. A mount that adds markup
// elsewhere (a drawer in the shell, a dock in another screen) draws it with ViewRegistry.draw(container,
// () => html) to be repainted too.
const LABELLED = ['title', 'placeholder', 'aria-label', 'alt'];
const drawnMarkups = []; // { source, def (a view's own markup), html, nodes: the live nodes in document order }

// the nodes and their element and text descendants, in document order
function nodesOf(tops) {
  const out = [];
  for (const top of tops) {
    out.push(top);
    const walker = document.createTreeWalker(top, 5); // NodeFilter.SHOW_ELEMENT | SHOW_TEXT
    for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n);
  }
  return out;
}

function parsedNodes(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  return nodesOf([...tpl.content.childNodes]);
}

/** Puts the new texts on the live nodes still showing the old ones; false when the structure differs. */
function repaintNodes(live, before, after) {
  if (live.length !== after.length || before.length !== after.length) return false;
  if (after.some((n, i) => n.nodeName !== before[i].nodeName || n.nodeName !== live[i].nodeName)) return false;
  after.forEach((n, i) => {
    const el = live[i];
    if (!el.isConnected) return;
    if (n.nodeType === 3) {
      if (el.nodeValue === before[i].nodeValue) el.nodeValue = n.nodeValue;
      return;
    }
    if (n.nodeType !== 1) return; // a comment drawn at a markup's top level: nothing to repaint
    for (const name of LABELLED) {
      const was = before[i].getAttribute(name);
      const now = n.getAttribute(name);
      if (now != null && now !== was && el.getAttribute(name) === was) el.setAttribute(name, now);
    }
  });
  return true;
}

// draws a markup (a string, or a function drawn again in a new language) at the end of container,
// remembering its nodes for a repaint; `def` when it is that view's own markup
function drawInto(container, source, def) {
  const html = markupOf(source);
  const last = container.lastChild;
  container.insertAdjacentHTML('beforeend', html);
  if (typeof document.createTreeWalker !== 'function') return;
  const tops = [];
  for (let n = last ? last.nextSibling : container.firstChild; n; n = n.nextSibling) tops.push(n);
  drawnMarkups.push({ source, def, html, nodes: nodesOf(tops) });
}

function registerView(def) {
  const { id, nav: navEntry, markup, modals, panel, section } = def;
  if (markup) drawInto(document.querySelector('main.content'), markup, def);
  if (modals) drawInto(document.body, modals);
  // #255 a panel of another screen's section (Analytics in Home) registered after that screen drew
  // its placeholder `#view-<id>` (phase 3: a front's screen loads after the shell's): the panel
  // takes the placeholder's place, so the order the layers load in does not matter
  if (panel && section) {
    const placeholder = document.getElementById?.(`view-${id}`);
    if (placeholder && !placeholder.children?.length && typeof placeholder.insertAdjacentHTML === 'function') {
      placeholder.insertAdjacentHTML('afterend', markupOf(panel));
      placeholder.remove();
    }
  }
  drawItems(id, [].concat(navEntry || []));
  viewRegistry.set(id, def);
  def.mount?.();
}
window.registerView = registerView;

// #215 lab screens: a view whose nav entry says `lab: true` is not finished yet; its entry shows only
// in Developer mode (app.js developerMode, read when the entry is drawn and on paintLabNav), with
// the LAB badge, and a link to it elsewhere while Developer mode is off (isLabView) shows its lab
// panel in its place (#388, app.js showView): the notice and the switch. A shortcut drawn by another screen (a Home stage or
// row, "Capture an idea", "Enrich in Documents") asks viewAvailable(id) and is left out, or disabled
// with its reason, while its screen is hidden.
// LAB is the same tag in every interface language (the badge is aria-hidden).
const LAB_BADGE = '<span class="nav-badge nav-lab" data-testid="nav-lab-badge" aria-hidden="true">LAB</span>'; // i18n-ignore
const labShown = () => typeof developerMode === 'function' && developerMode();
const isLabView = (id) => [].concat(viewRegistry.get(id)?.nav || []).some((e) => e && e.lab);
/** A screen registered and not hidden as a lab screen (#215): what a shortcut to it asks. */
function viewAvailable(id) { return viewRegistry.has(id) && (!isLabView(id) || labShown()); }
/** Shows (on) or hides the lab entries of the menu (#215). */
function paintLabNav(on) {
  for (const n of nav.items) if (n.btn.dataset.lab) n.btn.classList.toggle('hidden', !on);
  for (const g of nav.groups.values()) if (g.def.lab) g.el.classList.toggle('hidden', !on); // #622 Developer mode's group
  for (const btn of document.querySelectorAll('.nav-item[data-lab]')) btn.classList.toggle('hidden', !on);
}

/** Repaints the menu's texts in the current interface language (#329): the items, the groups' titles, the bar. */
function relabelNav() {
  paintMenuControls();
  for (const n of nav.items) {
    const title = itemTitle(n);
    if (title) n.btn.title = title;
    const span = n.btn.querySelector('.nav-label');
    if (span) span.innerHTML = itemLabel(n);
    n.html = null; // the next paint compares nothing with the language before
  }
  for (const g of nav.groups.values()) {
    const text = navText(g.def.label, g.el.dataset.group);
    g.el.setAttribute('aria-label', text);
    g.title.textContent = text;
  }
  for (const [id, btn] of nav.rail) {
    labelRailButton(btn, areaById(id));
  }
  if (nav.shown) showArea(nav.shown);
}

// #23 a screen drawn again keeps what other screens drew into it with ViewRegistry.draw (the Oracle's
// dock on Home) and the classes they put on it: their live nodes move into the new element, with their
// state and handlers, since only the redrawn screen mounts again
function keepDrawnInto(old, now) {
  if (typeof document.createTreeWalker !== 'function') return; // no DOM walker (the tests' stub): nothing drawn was remembered
  for (const cls of old.classList) now.classList.add(cls);
  for (const drawn of drawnMarkups) {
    if (drawn.def) continue;
    for (const n of drawn.nodes) if (n.parentNode === old) now.appendChild(n);
  }
}

/**
 * Puts the screens whose markup or modals are functions in the new language (#329, #330): repainted in
 * place, else (structure changed, no DOM walker) the markup drawn again and mounted again; the screen
 * showing is shown again.
 */
function redrawMarkup() {
  const repainted = new Set();
  for (const drawn of drawnMarkups) {
    if (typeof drawn.source !== 'function') continue;
    const html = drawn.source();
    if (!repaintNodes(drawn.nodes, parsedNodes(drawn.html), parsedNodes(html))) continue;
    drawn.html = html;
    if (drawn.def) repainted.add(drawn.def);
  }
  for (const [id, def] of viewRegistry) {
    if (typeof def.markup !== 'function') continue;
    const old = document.getElementById(`view-${id}`);
    if (!old) continue;
    const hidden = old.classList.contains('hidden');
    if (!repainted.has(def)) {
      const html = def.markup();
      old.insertAdjacentHTML('afterend', html);
      old.remove();
      const drawn = drawnMarkups.find((d) => d.def === def);
      const now = document.getElementById(`view-${id}`);
      if (drawn && now) Object.assign(drawn, { html, nodes: nodesOf([now]) });
      if (now) keepDrawnInto(old, now);
      now?.classList.toggle('hidden', hidden);
      def.mount?.();
    }
    if (!hidden) def.show?.();
  }
}
window.ViewRegistry = {
  areaItems,
  available: viewAvailable,
  /** @param {number} count @param {{ live?: boolean }} [opts] live: the count of live runs, shown after a launch (#627) */
  setQueueCount(count, { live = false } = {}) {
    if (nav.pending === count && nav.live === live) return;
    Object.assign(nav, { live, pending: count });
    paintMenuControls();
  },
  draw: (container, source) => drawInto(container, source),
  foldMenu,
  // the registered screens' ids (the smoke checks every screen of the composition registered, scripts/smoke.js)
  has: (id) => viewRegistry.has(id),
  ids: () => [...viewRegistry.keys()],
  isLabView,
  LAB_BADGE,
  openArea,
  openNavItem,
  paintLabNav,
  ready: readyNav,
  redrawMarkup,
  relabelNav,
  repaintNodes,
  settle: settleNav,
};

// #245 navigation by view id and tab, out of app.js: showView opens a screen (and passes `opts`, e.g.
// `{ tab }`, to its show()), paintNav lights its menu entry, and a lab screen hidden while Developer mode
// is off shows its lab panel instead (#388, lab-panel.js; labScreenBlocked, labHiddenReason). They read the page's state
// (page-state.js) when called.
// opts (#245): what the screen opens on, passed to its show(): `{ tab }` a tab of Settings or of Workflows
function showView(view, opts) {
  // #388: a toast never follows the person to another screen
  if (view !== state.view) hideToast($('#toast'));
  // #215, #388: a lab screen hidden from the menu, reached by a link elsewhere (a Home card, a
  // notification, a deep link), shows its lab panel in its place: what it is and the switch
  const locked = labScreenBlocked(view);
  nav.waiting = null; // what opens now wins over an item still waiting (#657)
  state.view = view;
  const def = viewRegistry.get(view);
  // a screen drawn in another one's section (#254: the Roadmap, in the Backlog's)
  const section = locked ? 'lab-locked' : def?.section || view;
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('hidden', v.id !== `view-${section}`));
  window.LabPanel?.toggle(locked ? view : null);
  if (!locked) def?.show?.(opts);
  paintNav();
  window.dispatchEvent?.(new Event('navigation-view-shown'));
  window.reportNotifyContext?.(); // the frame tells the engine what the window shows (app.js)
}
// #622 the open screen's item in the menu (a screen without one names the view whose item it lights in `menu`),
// matched on the tab its view says it shows (`navTab()`: Workflows, a project, Settings) and on its open section (`navSection()`), and its area in the bar.
// A screen no area holds (the run) keeps the area shown.
function paintNav() {
  const view = viewRegistry.get(state.view)?.menu || state.view;
  const tab = viewRegistry.get(view)?.navTab?.() || null;
  const section = viewRegistry.get(view)?.navSection?.() || null;
  const onSection = (item) => !item.section || !section || item.section === section || (item.lights || []).includes(section);
  const fits = nav.items.filter((n) => n.item.view === view
    && (!n.item.tab || !tab || n.item.tab === tab || (n.item.lights || []).includes(tab))
    && onSection(n.item));
  const lit = nav.waiting || fits.find((n) => n === nav.picked) || fits[0] || null;
  nav.lit = lit;
  for (const n of nav.items) {
    n.btn.classList.toggle('active', n === lit);
    if (n === lit) n.btn.setAttribute('aria-current', 'page');
    else n.btn.removeAttribute('aria-current');
  }
  const area = lit?.area.id || window.NavGroups.areaOf(view) || nav.shown;
  if (lit && !nav.waiting) nav.last.set(area, lit);
  showArea(area);
}
// #657 the whole menu at once, Home's shown: no screen has loaded yet (a page without the menu draws none)
if (window.NavGroups?.AREAS && document.getElementById?.('sidebar-menu') && drawNav()) paintNav();
/** True when `view` is a lab screen hidden while Developer mode is off (#215); showView then draws its lab panel (#388). */
function labScreenBlocked(view) {
  return !developerMode() && !!window.ViewRegistry?.isLabView(view);
}
/** Why a shortcut to the lab screen `view` is disabled: it names the screen and the switch (#215). */
function labHiddenReason(view) {
  const key = `nav.${view}`;
  const name = t(key);
  return t('settings.execution.developer_lab_hidden', { screen: name && name !== key ? name : view });
}
