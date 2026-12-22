// #412: every Settings section fits, a search finds a setting, each section says it saves by itself.
// Seam: the Settings markup (packages/ui-kit/views/settings/settings-markup.js window.SettingsMarkup, drawn in a vm
// with the real select.js and the English catalog, as renderer-settings-sections.test.js does) and the catalogs
// (packages/shared/i18n/en.json, pt-BR.json).
//
// Contract:
// - each item of the menu (#984: the app's submenu, the only one) is one line: its visible text is the section's name
//   alone; the summary that used to be a second line is no longer inside it, but still reachable in the section's own
//   page (its text or a title attribute in it);
// - the Settings view has a search field: an <input type="search"> whose accessible name (aria-label,
//   aria-labelledby or a <label>) says "Search settings";
// - every section's page says, once and before its first control, that changes are saved automatically;
// - the new texts are catalog keys (settings.*) in English and translated in pt-BR (the key parity and order of
//   the two catalogs is i18n-catalog-lines-35.test.js's).
// The search's behaviour (its results, the setting in view, the empty state) is settings-single-navigation-984.test.js's
// and the e2e's.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { t } = require('../settings-source-329');
const { elements, visibleText } = require('../page-pieces');
const { withIcons } = require('../kit-icons');
const { loadPage } = require('../agent-chat-page-harness');

const DIR = path.join(__dirname, '..', '..', 'views', 'settings');
const SECTIONS = ['general', 'interface', 'notifications', 'agents', 'execution', 'backlog', 'budget', 'oracle', 'data', 'advanced', 'about'];
const SAVED = /saved automatically/i;
const decode = (s) => String(s).replace(/&amp;/g, '&');

function drawnMarkup() {
  const sandbox = { t, selfHealingHtml: () => '', appUpdateHtml: () => '', console };
  sandbox.window = sandbox;
  sandbox.Select = require('../../select');
  vm.createContext(withIcons(sandbox));
  vm.runInContext(fs.readFileSync(path.join(DIR, 'settings-markup.js'), 'utf8'), sandbox);
  return String(sandbox.SettingsMarkup());
}
const hasClass = (el, c) => String(el.attrs.class || '').split(/\s+/).includes(c);
const catalog = (lang) => require(`@craftorio/shared/i18n/${lang}.json`);
const flat = (v) => (typeof v === 'string' ? v : Object.values(v || {}).join(' '));

test('#412 each menu item is one line: the section name alone, no summary inside it', async () => {
  const page = await loadPage({ api: { getSettings: async () => ({ setupDone: true }) } });
  const items = Array.from(page.document.querySelectorAll('#sidebar-menu .nav-item[data-view="settings"]'));
  assert.deepEqual(items.map((el) => [el.dataset.tab, el.textContent.trim()]), SECTIONS.map((id) => [id, decode(t(`settings.tabs.${id}`))]));
});

test('#412 the summary is still reachable in its section\'s page', () => {
  const all = elements(drawnMarkup());
  const within = (el, page) => { for (let n = el; n; n = n.parent) if (n === page) return true; return false; };
  for (const id of SECTIONS) {
    const summary = decode(t(`settings.summary.${id}`));
    const page = all.find((e) => e.attrs['data-spage'] === id);
    const inTitle = all.some((e) => decode(e.attrs.title || '') === summary && within(e, page));
    const inText = !!page && visibleText(page.inner).includes(summary);
    assert.equal(inTitle || inText, true, `${id}: "${summary}" in the section's page`);
  }
});

test('#412 Settings has a search field named "Search settings"', () => {
  const all = elements(drawnMarkup());
  const inputs = all.filter((e) => e.name === 'input' && String(e.attrs.type || '').toLowerCase() === 'search');
  assert.equal(inputs.length, 1, 'one <input type="search"> in the Settings view');
  const input = inputs[0];
  const names = [];
  if (input.attrs['aria-label']) names.push(input.attrs['aria-label']);
  for (const ref of String(input.attrs['aria-labelledby'] || '').split(/\s+/).filter(Boolean)) {
    const el = all.find((e) => e.attrs.id === ref);
    if (el) names.push(visibleText(el.inner));
  }
  if (input.attrs.id) for (const l of all.filter((e) => e.name === 'label' && e.attrs.for === input.attrs.id)) names.push(visibleText(l.inner));
  for (let n = input.parent; n; n = n.parent) if (n.name === 'label') names.push(visibleText(n.inner));
  assert.equal(names.some((s) => /search settings/i.test(s)), true, `its accessible name says "Search settings" (got ${JSON.stringify(names)})`);
});

test('#412 every section says, in its header, that changes are saved automatically', () => {
  const pages = elements(drawnMarkup()).filter((e) => 'data-spage' in e.attrs);
  assert.deepEqual(pages.map((e) => e.attrs['data-spage']), SECTIONS);
  for (const page of pages) {
    const id = page.attrs['data-spage'];
    const text = visibleText(page.inner);
    const count = (text.match(new RegExp(SAVED.source, 'gi')) || []).length;
    assert.equal(count, 1, `${id}: the note once`);
    const note = page.inner.search(SAVED);
    const firstControl = page.inner.search(/<(input|select|textarea)\b/i);
    assert.equal(firstControl === -1 || note < firstControl, true, `${id}: the note sits in the header, before the first control`);
  }
});

test('#412 the catalogs hold the new texts: the search label, the note and the empty state, translated in pt-BR', () => {
  const en = catalog('en');
  const pt = catalog('pt-BR');
  const settingsKeys = Object.keys(en).filter((k) => k.startsWith('settings.'));
  const find = (re) => settingsKeys.filter((k) => re.test(flat(en[k])));
  const wanted = {
    'the search label': find(/search settings/i),
    'the saved automatically note': find(SAVED),
    'the empty state': find(/\bno\b.*\b(settings?|match(es|ing)?|results?)\b/i),
  };
  for (const [what, keys] of Object.entries(wanted)) {
    assert.equal(keys.length > 0, true, `en.json has a settings.* key for ${what}`);
    for (const key of keys) {
      assert.equal(key in pt, true, `pt-BR.json has ${key}`);
      assert.notEqual(flat(pt[key]), flat(en[key]), `pt-BR translates ${key}`);
    }
  }
});
