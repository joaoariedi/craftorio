// Settings as a page of sections (the app's Settings, in the pattern of the project's Settings #267).
// Seam: the Settings markup (packages/ui-kit/views/settings/settings-markup.js window.SettingsMarkup, drawn in a vm
// with the real select.js and the English catalog, as renderer-settings-modes-215.test.js does); the menu, which is
// the app's (#984: Settings draws none of its own), and opening a section run on the whole page in the mini DOM.
//
// Contract:
// - the app's submenu (#sidebar-menu) lists eleven sections in order, each an item [data-view="settings"][data-tab]
//   named by its label alone, with an icon; the first is open (aria-current="page"); a section's summary is in its
//   page (#412, renderer-settings-search-412.test.js); the compact select is settings-single-navigation-984.test.js's;
// - every section has its page (data-spage), all hidden but the first; no page without a menu item;
// - each setting is in its section: the page of an input, by its id or data-setting;
// - a long description shows its first sentence, the rest behind "more" (the details.help-more after it), all of
//   it still there;
// - both catalogs name every section, summary, lead and menu caption;
// - opening a section shows it from its top, whatever the scroll of the one before.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { t } = require('../settings-source-329');
const { elements } = require('../page-pieces');
const { t: translate } = require('@craftorio/shared/i18n');
const { withIcons } = require('../kit-icons');
const { loadPage, settle } = require('../agent-chat-page-harness');

const DIR = path.join(__dirname, '..', '..', 'views', 'settings');
const SECTIONS = ['general', 'interface', 'notifications', 'agents', 'execution', 'backlog', 'budget', 'oracle', 'data', 'advanced', 'about'];

function drawnMarkup() {
  const sandbox = { t, selfHealingHtml: () => '', appUpdateHtml: () => '', console };
  sandbox.window = sandbox;
  sandbox.Select = require('../../select');
  vm.createContext(withIcons(sandbox));
  vm.runInContext(fs.readFileSync(path.join(DIR, 'settings-markup.js'), 'utf8'), sandbox);
  return String(sandbox.SettingsMarkup());
}
const hasClass = (el, c) => String(el.attrs.class || '').split(/\s+/).includes(c);
const pageOf = (el) => { for (let n = el?.parent; n; n = n.parent) if ('data-spage' in n.attrs) return n.attrs['data-spage']; return null; };

const menuItems = (page) => Array.from(page.document.querySelectorAll('#sidebar-menu .nav-item[data-view="settings"]'));
const lit = (page) => menuItems(page).filter((el) => el.getAttribute('aria-current') === 'page').map((el) => el.dataset.tab);
async function openSettings() {
  const page = await loadPage({ api: { getSettings: async () => ({ setupDone: true }) } });
  page.run("showView('settings')");
  await settle(20);
  return page;
}

test('the menu lists the eleven sections in order, each with a label and an icon; the first is open', async () => {
  const page = await openSettings();
  const items = menuItems(page);
  assert.deepEqual(items.map((el) => el.dataset.tab), SECTIONS);
  for (const item of items) {
    const id = item.dataset.tab;
    assert.equal(item.textContent.trim(), t(`settings.tabs.${id}`).replace('&amp;', '&'), `${id}: named by its label alone`);
    assert.equal(item.querySelectorAll('svg[aria-hidden="true"]').length, 1, `${id}: an icon`);
  }
  assert.deepEqual(lit(page), ['general']);
});

test('every section has its page, hidden but the first', () => {
  const pages = elements(drawnMarkup()).filter((e) => 'data-spage' in e.attrs);
  assert.deepEqual(pages.map((e) => e.attrs['data-spage']), SECTIONS);
  for (const page of pages) assert.equal(hasClass(page, 'hidden'), page.attrs['data-spage'] !== 'general', page.attrs['data-spage']);
});

test('each setting is in its section', () => {
  const all = elements(drawnMarkup());
  const byId = (id) => all.find((e) => e.attrs.id === id);
  const bySetting = (name) => all.find((e) => e.attrs['data-setting'] === name);
  const where = {
    general: ['set-ws-path', 'set-time-zone-now', 'set-language'],
    interface: ['set-cost-unit', 'set-voice'],
    notifications: ['set-notif-retention', 'set-phone'],
    agents: ['set-orchestrator', 'set-tools', 'set-fallbacks', 'set-accounts', 'set-model-limits'],
    execution: ['set-engine', 'set-concurrency', 'set-memory-guard', 'set-triggers'],
    backlog: ['set-backlog-platform', 'set-prioritize-mode', 'set-live-cap'],
    budget: ['set-budget-day', 'set-budget-night', 'set-live-budget', 'set-oracle-budget'],
    oracle: ['set-oracle-self-healing-row', 'set-app-update-row', 'set-oracle-wake', 'set-oracle-compact', 'set-oracle-park'],
    data: ['set-ws-folders', 'btn-index-rebuild', 'btn-deps-clear', 'btn-build-clear'],
    advanced: ['set-control-status', 'set-findings-list'],
    about: ['set-about'],
  };
  for (const [section, ids] of Object.entries(where)) for (const id of ids) assert.equal(pageOf(byId(id)), section, `#${id}`);
  const settings = {
    interface: ['openRunOnStart', 'confirmStop', 'showOccupancyChip', 'cityGlow', 'askInstallLizard'],
    notifications: ['notifyRuns', 'notifySessions', 'notifyPO', 'notifyOracle'],
    advanced: ['simulationMode', 'developerMode', 'controlChannel', 'findingsButton'],
  };
  for (const [section, names] of Object.entries(settings)) for (const name of names) assert.equal(pageOf(bySetting(name)), section, name);
});

test('a long description shows its first sentence, the rest behind "more", and loses none of its text', () => {
  const html = drawnMarkup();
  const pairs = [...html.matchAll(/<span>([^<>]+)<\/span><details class="help-more"><summary[^>]*>more<\/summary><p[^>]*>([^<>]+)<\/p><\/details>/g)];
  assert.ok(pairs.length > 5, `several long descriptions (got ${pairs.length})`);
  const texts = new Set(Object.values(require('@craftorio/shared/i18n/en.json')));
  for (const [, first, rest] of pairs) {
    assert.ok(texts.has(`${first} ${rest}`), `the two parts are the catalog's text: ${first}`);
    assert.match(first, /[.!?]$/, `a whole sentence: ${first}`);
    assert.ok(rest.length >= 40, `a rest worth hiding: ${rest}`);
  }
});

test('both catalogs name every section, its summary, its lead and the menu captions', () => {
  for (const lang of ['en', 'pt-BR']) {
    const keys = [
      ...SECTIONS.flatMap((id) => [`settings.tabs.${id}`, `settings.summary.${id}`, ...(id === 'agents' ? [] : [`settings.lead.${id}`])]),
      'settings.nav.app', 'settings.nav.factory', 'settings.nav.system', 'settings.nav.label', 'common.more',
    ];
    for (const key of keys) assert.notEqual(translate(key, {}, lang), key, `${lang}: ${key}`);
  }
});

// the owner's finding (2026-12-04): a section opened from the menu showed where the one before it was scrolled to
test('opening a section from the menu shows it from its top', async () => {
  const page = await openSettings();
  const body = page.$('.settings-body');
  const open = () => Array.from(page.document.querySelectorAll('.settings-page')).filter((p) => !p.classList.contains('hidden')).map((p) => p.dataset.spage);
  body.scrollTop = 640;
  menuItems(page).find((el) => el.dataset.tab === 'oracle').click();
  await settle(20);
  assert.equal(body.scrollTop, 0, 'the section starts at its top');
  assert.deepEqual([open(), lit(page)], [['oracle'], ['oracle']]);
  page.run("showView('settings', { tab: 'phone' })");
  await settle(20);
  assert.deepEqual([open(), lit(page)], [['notifications'], ['notifications']], 'the old Phone gates tab is in Notifications');
});
