// #984: Settings has one section menu, the app's own submenu (#sidebar-menu); the page itself has none. While the
// submenu is hidden (the collapsed sidebar) a compact select reaches every section, and the search lists the sections
// that match. Acceptance tests written before the code, on the whole page in the mini DOM
// (agent-chat-page-harness.js: real menu items, select and events).
// The contract assumed here:
// - #view-settings holds no section menu (no data-testid="settings-tabs", .settings-tab or .settings-nav) and no title
//   "Settings" of its own: its first heading is the open section's;
// - the compact select is a native select, data-testid="settings-nav-select", its accessible name the text
//   settings.nav.label, with one optgroup per group (App, Factory, System) and one option per section, in the submenu's
//   order, its text the section's readable name; option values are free. CSS alone shows it, under .shell.menu-collapsed;
// - the search field stays data-testid="settings-search", its empty state settings-search-empty. Its results are in
//   data-testid="settings-search-results": a <button> data-testid="settings-search-result" per matching section, in the
//   submenu's order, its text the section's name. A click opens the section with its best match in view; Enter in the
//   field opens the best match of all. With an empty field no result is shown;
// - the sections stay .settings-page[data-spage], the closed ones .hidden, in the scrolling .settings-body;
// - each section's summary (settings.summary.<id>) is in its page, in the text or a title attribute, outside the closed
//   tabs of Agents and accounts;
// - a finding captured in Settings records the open section's id as its tab.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { elements, parseHtml, styleSheet } = require('../css-layout');
const { loadPage, settle } = require('../agent-chat-page-harness');

const SECTIONS = ['general', 'interface', 'notifications', 'agents', 'execution', 'backlog', 'budget', 'oracle', 'data', 'advanced', 'about'];
const GROUPS_EN = [
  ['App', ['General', 'Interface', 'Notifications']],
  ['Factory', ['Agents & CLIs', 'Execution', 'Backlog and roadmap', 'Budget', 'Oracle']],
  ['System', ['Data and cache', 'Advanced', 'About']],
];
const GROUPS_PT = [
  ['App', ['Geral', 'Interface', 'Notificações']],
  ['Fábrica', ['Agentes & CLIs', 'Execução', 'Backlog e roadmap', 'Orçamento', 'Oracle']],
  ['Sistema', ['Dados e cache', 'Avançado', 'Sobre']],
];
const NO_ACCOUNTS = { ok: true, revision: 1, exclusiveUse: null, waiting: [], accounts: [], distribution: {} };

const flat = (el) => String(el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const all = (page, sel) => Array.from(page.document.querySelectorAll(sel));
const shown = (el) => !!el && !el.closest('.hidden, [hidden]');

// Settings opened on its first section; `saved` holds the saved settings, which a test may change
async function open({ saved = {}, api = {} } = {}) {
  Object.assign(saved, { setupDone: true, ...saved });
  const page = await loadPage({
    api: {
      getSettings: async () => structuredClone(saved),
      accountStatus: async () => ({ signedIn: true, loginCommand: null }),
      listAccounts: async () => structuredClone(NO_ACCOUNTS),
      nextRunAccount: async () => ({ ok: true, next: null }),
      ...api,
    },
  });
  await run(page, "showView('settings')");
  return page;
}
const run = async (page, code) => { page.run(code); await settle(30); };
async function click(el, what) {
  assert.equal(!!el, true, `no ${what} to click`);
  el.click();
  await settle(30);
}

const menuItems = (page) => all(page, '#sidebar-menu .nav-item[data-view="settings"]');
const openItem = (page, id) => click(menuItems(page).find((el) => el.dataset.tab === id), `"${id}" item in the submenu`);
const lit = (page) => menuItems(page).filter((el) => el.getAttribute('aria-current') === 'page').map((el) => el.dataset.tab);
const openSections = (page) => all(page, '#view-settings [data-spage]').filter(shown).map((el) => el.dataset.spage);

function select(page) {
  const sel = page.$('#view-settings select[data-testid="settings-nav-select"]');
  assert.equal(!!sel, true, 'Settings has the compact select (data-testid="settings-nav-select")');
  return sel;
}
const groups = (page) => Array.from(select(page).querySelectorAll('optgroup')).map((g) => [g.getAttribute('label'), Array.from(g.querySelectorAll('option')).map(flat)]);
const optionNames = (page) => Array.from(select(page).options).map(flat);
const chosen = (page) => { const sel = select(page); return flat(sel.options[sel.selectedIndex]); };
async function pick(page, name) {
  const sel = select(page);
  const option = Array.from(sel.options).find((o) => flat(o) === name);
  assert.equal(!!option, true, `the compact select offers "${name}"`);
  sel.value = option.value;
  sel.dispatchEvent(new page.dom.classes.Event('change', { bubbles: true }));
  await settle(30);
}

const field = (page) => page.$('[data-testid="settings-search"]');
async function search(page, query) {
  field(page).focus();
  page.dom.type(field(page), query);
  await settle(30);
}
const results = (page) => all(page, '[data-testid="settings-search-results"] button[data-testid="settings-search-result"]').filter(shown);
const resultNames = (page) => results(page).map(flat);
const openResult = (page, name) => click(results(page).find((el) => flat(el) === name), `"${name}" search result`);
const saysNoMatch = (page) => shown(page.$('[data-testid="settings-search-empty"]'));
// whether the row holding the control was put in view, by itself or by a part of it
const inView = (page, control) => {
  const row = page.$(control)?.closest('.s-row');
  return !!row && [row, ...row.querySelectorAll('*')].some((el) => el.scrolledIntoView);
};

// ---- one menu ---------------------------------------------------------------------------------------------

test('#984 the app\'s submenu lists the eleven sections, and Settings draws no section menu of its own', async () => {
  const page = await open();
  assert.deepEqual(menuItems(page).map((el) => el.dataset.tab), SECTIONS);
  assert.equal(all(page, '#view-settings [data-testid="settings-tabs"], #view-settings .settings-tab, #view-settings .settings-nav').length, 0);
});

test('#984 the open section\'s title is the page\'s first heading: "Settings" is not repeated', async () => {
  const page = await open();
  for (const [id, title] of [['general', 'General'], ['agents', 'Agents & CLIs'], ['advanced', 'Advanced']]) {
    await openItem(page, id);
    assert.equal(all(page, '#view-settings h1, #view-settings h2, #view-settings h3').filter(shown).map(flat)[0], title);
  }
});

// ---- the compact select -------------------------------------------------------------------------------------

test('#984 the compact select offers the eleven sections under App, Factory and System, with an accessible name', async () => {
  const page = await open();
  assert.deepEqual(groups(page), GROUPS_EN);
  assert.equal(select(page).getAttribute('aria-label'), 'Settings sections');
});

test('#984 a pick in the compact select opens that section and lights only its item', async () => {
  const page = await open();
  const names = GROUPS_EN.flatMap(([, list]) => list);
  const seen = [];
  for (const name of [...names.slice(1), names[0]]) {
    await pick(page, name);
    seen.push([name, openSections(page), lit(page), chosen(page)]);
  }
  assert.deepEqual(seen, [...names.slice(1), names[0]].map((name) => {
    const id = SECTIONS[names.indexOf(name)];
    return [name, [id], [id], name];
  }));
});

// The kit's search list on the page's selects: mini-dom has no HTMLSelectElement, `size` or `label`, so they are added
// as a browser has them (as select-383.test.js does) and select.js runs again, now listening
function withSearchList(page) {
  page.sandbox.HTMLSelectElement = class { static [Symbol.hasInstance](el) { return !!el && el.localName === 'select'; } };
  const proto = page.dom.classes.Element.prototype;
  Object.defineProperty(proto, 'size', { configurable: true, get() { return Number(this.getAttribute('size')) || 0; } });
  Object.defineProperty(proto, 'label', { configurable: true, get() { return this.getAttribute('label') ?? (this.localName === 'option' ? this.textContent : ''); } });
  page.run(fs.readFileSync(path.join(__dirname, '..', '..', 'select.js'), 'utf8'));
}

test('#984 by keyboard, Enter opens the compact select\'s list, the arrows and Enter open a section, Esc opens none', async () => {
  const page = await open();
  withSearchList(page);
  const key = async (k) => { page.dom.keydown(page.document.activeElement, k); await settle(30); };
  const listOpen = () => all(page, '[data-testid="select-popover"]').length === 1;
  const onSelect = () => page.document.activeElement === select(page);
  select(page).focus();
  await key('Enter');
  assert.equal(listOpen(), true, 'Enter opens the list');
  // General is the current one: Interface, Notifications, then Factory's first
  for (const k of ['ArrowDown', 'ArrowDown', 'ArrowDown', 'Enter']) await key(k);
  assert.deepEqual([openSections(page), lit(page), chosen(page), listOpen(), onSelect()], [['agents'], ['agents'], 'Agents & CLIs', false, true]);
  for (const k of ['Enter', 'ArrowDown', 'Escape']) await key(k);
  assert.deepEqual([openSections(page), chosen(page), listOpen(), onSelect()], [['agents'], 'Agents & CLIs', false, true]);
});

test('#984 a section picked in the compact select shows from its top',async () => {
  const page = await open();
  page.$('.settings-body').scrollTop = 640;
  await pick(page, 'Oracle');
  assert.deepEqual([openSections(page), page.$('.settings-body').scrollTop], [['oracle'], 0]);
});

test('#984 the compact select follows the submenu, the search and the links of other screens', async () => {
  const page = await open();
  const seen = [chosen(page)];
  await openItem(page, 'budget');
  seen.push(chosen(page));
  await search(page, 'App version');
  page.dom.keydown(field(page), 'Enter');
  await settle(30);
  seen.push(chosen(page));
  for (const tab of ['phone', 'advanced']) {
    await run(page, "showView('dashboard')");
    await run(page, `showView('settings', { tab: '${tab}' })`);
    seen.push(chosen(page));
  }
  page.sandbox.Settings.open('agents', { highlight: 'gh' });
  await settle(30);
  seen.push(chosen(page));
  assert.deepEqual(seen, ['General', 'Budget', 'About', 'Notifications', 'Advanced', 'Agents & CLIs']);
});

test('#984 collapsing and expanding the sidebar keeps the open section', async () => {
  const page = await open();
  await openItem(page, 'execution');
  const toggle = () => click(page.$('[data-testid="area-menu-toggle"]'), 'menu toggle');
  await toggle();
  assert.deepEqual([openSections(page), chosen(page)], [['execution'], 'Execution'], 'collapsed');
  await pick(page, 'Budget');
  await toggle();
  assert.deepEqual([openSections(page), lit(page)], [['budget'], ['budget']], 'expanded again');
});

// the app's stylesheets on the drawn page, in a shell with the sidebar expanded or collapsed
for (const viewport of [1366, 1100]) {
  test(`#984 at ${viewport}px the compact select shows only while the sidebar is collapsed`, async () => {
    const page = await open();
    select(page);
    const { computed } = styleSheet(['style.css', 'views/settings/settings.css'], { viewport });
    const visible = (shell) => {
      const root = parseHtml(`<div class="${shell}">${page.$('#view-settings').outerHTML}</div>`);
      for (let el = elements(root).find((e) => e.attrs['data-testid'] === 'settings-nav-select'); el?.tag && el.tag !== '#root'; el = el.parent) {
        if (computed(el).display === 'none') return false;
      }
      return true;
    };
    assert.deepEqual([visible('shell'), visible('shell menu-collapsed')], [false, true]);
  });
}

// ---- the search --------------------------------------------------------------------------------------------

test('#984 the search lists the sections with a match, in the menu\'s order, and leaves the open section as it is', async () => {
  const page = await open();
  await openItem(page, 'budget');
  await search(page, 'language');
  assert.deepEqual(resultNames(page), ['General', 'Interface']);
  assert.equal(saysNoMatch(page), false);
  assert.deepEqual(openSections(page), ['budget']);
});

test('#984 a section is found by its own name', async () => {
  const page = await open();
  await search(page, 'data and cache');
  assert.deepEqual(resultNames(page), ['Data and cache']);
});

test('#984 a click on a result opens that section with its match in view, its item the only one lit', async () => {
  const page = await open();
  await search(page, 'language');
  await openResult(page, 'Interface');
  assert.deepEqual([openSections(page), lit(page), inView(page, '#set-voice-language')], [['interface'], ['interface'], true]);
});

test('#984 a result opened keeps the focus and the list, so the next one is a Tab away', async () => {
  const page = await open();
  await search(page, 'language');
  const result = results(page).find((el) => flat(el) === 'Interface');
  result.focus();
  await openResult(page, 'Interface');
  assert.deepEqual([page.document.activeElement === result, resultNames(page)], [true, ['General', 'Interface']]);
});

test('#984 Enter in the field opens the best match with the setting in view',async () => {
  const page = await open();
  await search(page, 'Developer mode');
  page.dom.keydown(field(page), 'Enter');
  await settle(30);
  assert.deepEqual([openSections(page), lit(page), inView(page, '[data-setting="developerMode"]')], [['advanced'], ['advanced'], true]);
});

test('#984 a name no setting has lists nothing and says so', async () => {
  const page = await open();
  await search(page, 'language');
  assert.notEqual(results(page).length, 0, 'results first');
  await search(page, 'no such setting xyz');
  assert.deepEqual([resultNames(page), saysNoMatch(page)], [[], true]);
});

test('#984 an emptied field shows no list and no message', async () => {
  const page = await open();
  await search(page, 'language');
  assert.notEqual(results(page).length, 0, 'results first');
  await search(page, '');
  assert.deepEqual([resultNames(page), saysNoMatch(page)], [[], false]);
});

test('#984 a setting drawn only when its section opens is found before that', async () => {
  const page = await open();
  await search(page, 'App version');
  assert.deepEqual(resultNames(page), ['About']);
});

test('#984 a result in a closed tab of Agents and accounts opens that tab', async () => {
  const page = await open({ saved: { accountsV2: true } });
  const model = page.$('#set-model-limits [data-ml-model]').dataset.mlModel;
  await search(page, model);
  assert.deepEqual(resultNames(page), ['Agents and accounts']);
  await openResult(page, 'Agents and accounts');
  const row = page.$(`#set-model-limits [data-ml-model="${model}"]`);
  assert.deepEqual([openSections(page), shown(row), row.scrolledIntoView], [['agents'], true, true]);
});

// ---- unsaved edits ----------------------------------------------------------------------------------------

const fallbacks = (page) => page.$('#set-fallbacks [data-fb-provider="claude"]');
const limit = (page) => page.$('#set-model-limits [data-ml="timeout_factor"]');
async function typeUnsaved(page) {
  await openItem(page, 'agents');
  page.dom.type(fallbacks(page), 'codex:unsaved');
  page.dom.type(limit(page), '7');
}

test('#984 text not saved in Fallbacks and Model limits survives leaving and coming back by the compact select', async () => {
  const page = await open();
  await typeUnsaved(page);
  await pick(page, 'General');
  assert.deepEqual(openSections(page), ['general']);
  await pick(page, 'Agents & CLIs');
  assert.deepEqual([openSections(page), fallbacks(page).value, limit(page).value], [['agents'], 'codex:unsaved', '7']);
});

test('#984 text not saved in Fallbacks and Model limits survives leaving and coming back by the search', async () => {
  const page = await open();
  await typeUnsaved(page);
  await search(page, 'Developer mode');
  await openResult(page, 'Advanced');
  assert.deepEqual(openSections(page), ['advanced']);
  await search(page, 'Agents & CLIs');
  await openResult(page, 'Agents & CLIs');
  assert.deepEqual([openSections(page), fallbacks(page).value, limit(page).value], [['agents'], 'codex:unsaved', '7']);
});

// ---- the agents section's name --------------------------------------------------------------------------------

// what each place calls the section, with a search that finds it on
const agentsNames = (page) => ({
  submenu: flat(menuItems(page).find((el) => el.dataset.tab === 'agents').querySelector('.nav-label')),
  select: optionNames(page)[SECTIONS.indexOf('agents')],
  result: resultNames(page).at(-1),
  title: flat(page.$('#settings-clis-title')),
});
const named = (name) => ({ submenu: name, select: name, result: name, title: name });

for (const [accountsV2, name] of [[false, 'Agents & CLIs'], [true, 'Agents and accounts']]) {
  test(`#984 with Accounts v2 ${accountsV2 ? 'on' : 'off'} every place calls the section ${name}`, async () => {
    const page = await open({ saved: { accountsV2 } });
    await search(page, 'agents');
    assert.deepEqual(agentsNames(page), named(name));
    assert.doesNotMatch(flat(page.$('#view-settings')), /&amp;/);
  });
}

test('#984 turning Accounts v2 on and off renames the section everywhere at once', async () => {
  const saved = { accountsV2: false };
  const page = await open({ saved });
  await search(page, 'agents');
  const seen = [];
  for (const accountsV2 of [true, false]) {
    saved.accountsV2 = accountsV2;
    for (const fn of page.handlers.onSettingsChanged || []) fn({ ...saved });
    await settle(30);
    seen.push(agentsNames(page));
  }
  assert.deepEqual(seen, [named('Agents and accounts'), named('Agents & CLIs')]);
});

test('#984 the search reads names, not markup: "&amp;" finds nothing', async () => {
  const page = await open();
  await search(page, '&amp;');
  assert.deepEqual([resultNames(page), saysNoMatch(page)], [[], true]);
});

// ---- language, summaries, findings -------------------------------------------------------------------------------

test('#984 a language change renames the compact select\'s options, groups and accessible name at once, and back', async () => {
  const page = await open();
  await openItem(page, 'budget');
  await run(page, "InterfaceLanguage.apply({ language: { interface: 'pt-BR' } })");
  assert.deepEqual([groups(page), select(page).getAttribute('aria-label'), chosen(page)], [GROUPS_PT, 'Seções das configurações', 'Orçamento']);
  await run(page, "InterfaceLanguage.apply({ language: { interface: 'en' } })");
  assert.deepEqual([groups(page), select(page).getAttribute('aria-label'), chosen(page)], [GROUPS_EN, 'Settings sections', 'Budget']);
});

test('#984 a language change leaves no search result in the language before, and the search finds the new names', async () => {
  const page = await open();
  await search(page, 'budget');
  assert.deepEqual(resultNames(page), ['Budget']);
  await run(page, "InterfaceLanguage.apply({ language: { interface: 'pt-BR' } })");
  assert.equal(resultNames(page).includes('Budget'), false);
  await search(page, 'orcamento');
  assert.equal(resultNames(page).includes('Orçamento'), true);
});

const SUMMARIES = Object.fromEntries(SECTIONS.map((id) => [id, JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'shared', 'i18n', 'en.json'), 'utf8'))[`settings.summary.${id}`]]));
for (const accountsV2 of [false, true]) {
  test(`#984 each section's page gives its summary, with Accounts v2 ${accountsV2 ? 'on' : 'off'}`, async () => {
    const page = await open({ saved: { accountsV2 } });
    const missing = [];
    for (const id of SECTIONS) {
      await openItem(page, id);
      const section = page.$(`[data-spage="${id}"]`);
      // in an element's own text, alone or within a sentence, or as a tooltip
      const ownText = (el) => Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.nodeValue).join(' ');
      const reachable = [section, ...section.querySelectorAll('*')].filter(shown).some((el) => ownText(el).includes(SUMMARIES[id]) || el.getAttribute('title') === SUMMARIES[id]);
      if (!reachable) missing.push(id);
    }
    assert.deepEqual(missing, []);
  });
}

test('#984 a finding captured in Settings records the open section, however it was opened', async () => {
  const saved = [];
  const page = await open({ api: { saveFinding: async (f) => { saved.push(f); return { id: 'f1', dir: 'C:/f1' }; } } });
  // the mini DOM draws no pictures
  page.dom.classes.Element.prototype.getContext = () => new Proxy({}, { get: () => () => ({ width: 0 }), set: () => true });
  page.dom.classes.Element.prototype.toDataURL = () => 'data:image/png;base64,';
  const capture = async () => {
    await page.sandbox.Findings.open();
    await settle(5);
    await click(page.$('[data-testid="findings-save"]'), 'Save of the findings overlay');
    page.sandbox.Findings.close();
  };
  await openItem(page, 'budget');
  await capture();
  await pick(page, 'Advanced');
  await capture();
  assert.deepEqual(saved.map((f) => [f.context.view, f.context.tab]), [['settings', 'budget'], ['settings', 'advanced']]);
});
