// #929 acceptance (written before the code): Settings › Agents and accounts in a narrow accounts container (under 900 px, a
// container query, never @media): rows as stacked cards, and the tabs Accounts, Distribution and More, with Tools, Fallbacks
// and Model limits under More. Seam: the whole page in a small real DOM (agent-chat-page-harness.js, loaded inside each
// test) and the stylesheet packages/ui-kit/views/settings/settings-accounts-v2.css read as text.
// Assumptions (the issue leaves them open; the developer implements them):
// - A fake DOM has no container width, so which mode is in force cannot be seen here: the More button is always in the
//   DOM (CSS may hide it above 900 px; it is not looked for as shown), and its behaviour is tested as a person would use it
//   in narrow mode. The wide tab row stays as it is (settings-accounts-v2-919 / distribution-924 still pass).
// - data-testid accounts-v2-tab-more: the More button beside the tablist, aria-haspopup="menu", aria-expanded, named by
//   settings.accounts_v2.tab.more. data-testid accounts-v2-tab-more-menu: its role="menu", whose entries (role menuitem,
//   or the moved tabs themselves) carry the tab's id as data-acv2-tab, data-menu-id or id="agents-tab-<id>".
// - More is "current" while Tools, Fallbacks or Model limits is open: aria-current (true / page), aria-selected="true",
//   data-current or the class active, any of them.
// - Keyboard as the app's Menu (menu.js): Enter, Space and ArrowDown open on the first entry, the arrows move, Escape closes
//   and gives the focus back to More, a choice closes the menu and opens its panel.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const I18n = require('@craftorio/shared/i18n');
const { textOf } = require('../mini-dom');

const harness = () => require('../agent-chat-page-harness');
const CATALOGS = path.join(__dirname, '..', '..', '..', 'shared', 'i18n');
const CSS = path.join(__dirname, '..', '..', 'views', 'settings', 'settings-accounts-v2.css');
const catalog = (lang) => JSON.parse(fs.readFileSync(path.join(CATALOGS, `${lang}.json`), 'utf8'));

test.afterEach(() => I18n.setLanguage('en'));

const MOVED = ['tools', 'fallbacks', 'limits'];
const isShown = (el) => !!el && el.isConnected && !el.closest('.hidden, [hidden]');
const isCurrent = (el) => ['true', 'page'].includes(el.getAttribute('aria-current') ?? '') || el.getAttribute('aria-selected') === 'true'
  || el.hasAttribute('data-current') || el.classList.contains('active');
const entryId = (el) => el.dataset.acv2Tab || el.dataset.menuId || (el.id || '').replace(/^agents-tab-/, '');

async function open() {
  const { loadPage, settle } = harness();
  const saved = { setupDone: true, accountsV2: true, timeZone: 'America/Sao_Paulo' };
  const page = await loadPage({
    api: {
      getSettings: async () => structuredClone(saved),
      setSettings: async () => structuredClone(saved),
      accountStatus: async () => ({ signedIn: true, loginCommand: null }),
      listAccounts: async () => ({
        ok: true, revision: 1, exclusiveUse: null, waiting: [], connectionTypes: [], accounts: [],
        distribution: { strategy: 'priority', strategyInForce: 'priority', threshold: 90, reserve: false, policy: 'subscriptions-only', order: [] },
      }),
      nextRunAccount: async () => ({ ok: true, next: null }),
    },
  });
  const doc = page.document;
  const agents = () => doc.querySelector('[data-spage="agents"]');
  const active = () => (doc.activeElement?.isConnected ? doc.activeElement : null);
  const s = {
    page,
    more() {
      const el = agents().querySelector('[data-testid="accounts-v2-tab-more"]');
      assert.equal(!!el, true, 'the More button is in the page');
      return el;
    },
    menu: () => Array.from(doc.querySelectorAll('[data-testid="accounts-v2-tab-more-menu"], [role="menu"]')).find(isShown) ?? null,
    entries() {
      const menu = s.menu();
      assert.equal(!!menu, true, 'the More menu is open');
      return Array.from(menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="tab"]'));
    },
    entry: (id) => s.entries().find((el) => entryId(el) === id),
    tab: (id) => doc.getElementById(`agents-tab-${id}`),
    selected: () => Array.from(agents().querySelectorAll('[role="tablist"] [role="tab"]')).filter((el) => el.getAttribute('aria-selected') === 'true').map((el) => el.dataset.acv2Tab),
    panelShown: (id) => isShown(doc.getElementById(`agents-panel-${id}`)),
    focused: () => active(),
    async click(el) { el.click(); await settle(30); },
    // a key on what has the focus; Enter and Space click a button, as a browser does
    async key(key) {
      const el = active();
      assert.equal(!!el, true, 'something has the focus');
      const event = page.dom.keydown(el, key);
      if (!event.defaultPrevented && el.localName === 'button' && ['Enter', ' '].includes(key)) el.click();
      await settle(30);
    },
    async openMore() { s.more().focus(); await s.click(s.more()); },
  };
  page.sandbox.Settings.open('agents', {});
  await settle(30);
  return s;
}

// ---- The catalogs -----------------------------------------------------------------------------------------------------

test('#929 the More tab has its name in English and in Brazilian Portuguese', () => {
  const [en, pt] = [catalog('en')['settings.accounts_v2.tab.more'], catalog('pt-BR')['settings.accounts_v2.tab.more']];
  assert.deepEqual([typeof en, typeof pt, !!en && !!pt && en !== pt], ['string', 'string', true]);
});

// ---- The More button and its menu ----------------------------------------------------------------------------------------

test('#929 More is a menu button beside the tabs, named by its catalog entry, closed at first', async () => {
  const s = await open();
  const more = s.more();
  const name = more.getAttribute('aria-label') || textOf(more);
  assert.deepEqual([name, more.getAttribute('aria-haspopup'), more.getAttribute('aria-expanded')], [catalog('en')['settings.accounts_v2.tab.more'], 'menu', 'false']);
  assert.equal(!!more.closest('[data-testid="accounts-v2-tabs"]') || more.parentElement === s.tab('accounts').closest('[role="tablist"]').parentElement, true, 'beside the tab row');
});

test('#929 More\'s menu holds Tools, Fallbacks and Model limits, with their tabs\' ids', async () => {
  const s = await open();
  await s.openMore();
  assert.deepEqual([s.entries().map(entryId), s.entries().map(textOf), s.more().getAttribute('aria-expanded')], [MOVED, ['Tools', 'Fallbacks', 'Model limits'], 'true']);
});

test('#929 choosing Model limits in More closes the menu, opens its panel and marks More current', async () => {
  const s = await open();
  await s.openMore();
  await s.click(s.entry('limits'));
  assert.deepEqual([!!s.menu(), s.panelShown('limits'), s.panelShown('accounts'), isCurrent(s.more())], [false, true, false, true]);
});

test('#929 More is not current while Accounts or Distribution is open', async () => {
  const s = await open();
  const marks = [isCurrent(s.more())];
  await s.openMore();
  await s.click(s.entry('fallbacks'));
  marks.push(isCurrent(s.more()));
  await s.click(s.tab('distribution'));
  marks.push(isCurrent(s.more()));
  assert.deepEqual(marks, [false, true, false]);
});

for (const id of MOVED) {
  test(`#929 openTab('${id}') opens its panel and marks More current`, async () => {
    const s = await open();
    s.page.sandbox.SettingsAccountsV2.openTab(id);
    assert.deepEqual([s.panelShown(id), isCurrent(s.more())], [true, true]);
  });
}

test('#929 reveal() of a field of Fallbacks opens its panel and marks More current', async () => {
  const s = await open();
  const field = s.page.$('#set-fallbacks');
  assert.equal(!!field, true, 'a part of Fallbacks');
  s.page.sandbox.SettingsAccountsV2.reveal(field);
  assert.deepEqual([s.panelShown('fallbacks'), isCurrent(s.more())], [true, true]);
});

// ---- Keyboard ----------------------------------------------------------------------------------------------------------------

for (const [what, key] of [['Enter', 'Enter'], ['Space', ' '], ['ArrowDown', 'ArrowDown']]) {
  test(`#929 ${what} on More opens its menu on Tools, the arrows move and Escape gives the focus back to More`, async () => {
    const s = await open();
    s.more().focus();
    await s.key(key);
    const on = () => (s.focused() && s.menu()?.contains(s.focused()) ? entryId(s.focused()) : 'not in the menu');
    const visited = [on()];
    for (const move of ['ArrowDown', 'ArrowDown', 'ArrowUp']) { await s.key(move); visited.push(on()); }
    assert.deepEqual(visited, ['tools', 'fallbacks', 'limits', 'fallbacks']);
    await s.key('Escape');
    assert.deepEqual([!!s.menu(), s.focused() === s.more(), s.more().getAttribute('aria-expanded')], [false, true, 'false']);
  });
}

test('#929 Enter on an entry of More closes the menu and opens that panel', async () => {
  const s = await open();
  s.more().focus();
  await s.key('Enter');
  await s.key('ArrowDown');
  await s.key('Enter');
  assert.deepEqual([!!s.menu(), s.panelShown('fallbacks'), isCurrent(s.more())], [false, true, true]);
});

test('#929 guard: the arrow keys still move along the tab row', async () => {
  const s = await open();
  s.tab('accounts').focus();
  await s.key('ArrowRight');
  assert.deepEqual([s.selected(), s.focused() === s.tab('distribution')], [['distribution'], true]);
});

// ---- The stylesheet -------------------------------------------------------------------------------------------------------------

// The @container blocks of the sheet whose condition is a width under 900 px, each with its rules
function narrowRules(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const blocks = [];
  const at = /@(container|media)\b([^{]*)\{/g;
  let m;
  while ((m = at.exec(text))) {
    let depth = 1;
    let i = at.lastIndex;
    for (; i < text.length && depth; i++) depth += text[i] === '{' ? 1 : text[i] === '}' ? -1 : 0;
    const body = text.slice(at.lastIndex, i - 1);
    const rules = Array.from(body.matchAll(/([^{}]+)\{([^{}]*)\}/g)).map(([, selector, decls]) => ({
      selectors: selector.split(',').map((x) => x.trim()),
      decls: Object.fromEntries(decls.split(';').map((d) => d.split(':')).filter((d) => d.length > 1).map(([k, ...v]) => [k.trim(), v.join(':').trim()])),
    }));
    blocks.push({ kind: m[1], condition: m[2], rules });
  }
  const narrow = (b) => /\b(899|900)px\b/.test(b.condition) && /max-width|width\s*<=?/.test(b.condition);
  return { container: blocks.filter((b) => b.kind === 'container' && narrow(b)), media: blocks.filter((b) => b.kind === 'media') };
}

// one track, or areas, or a block or a column of flex: the parts of a row one under the other
const stacks = ({ decls }) => {
  const tracks = (decls['grid-template-columns'] || '').replace(/\([^)]*\)/g, '()').split(/\s+/).filter(Boolean);
  return tracks.length === 1 || 'grid-template-areas' in decls || decls.display === 'block' || (decls.display === 'flex' && decls['flex-direction'] === 'column');
};

test('#929 under 900 px of its container an account row becomes a stacked card', () => {
  const { container } = narrowRules(fs.readFileSync(CSS, 'utf8'));
  const rows = container.flatMap((b) => b.rules).filter((r) => r.selectors.some((x) => /\.acv2-row$/.test(x)));
  assert.equal(rows.some(stacks), true, 'a container rule at 900px stacks .acv2-row');
});

// A phone's window (390 px, the web app) on Agents and accounts: the page takes the submenu's width whichever way the
// owner left the menu (open or collapsed), and the Oracle and the runs stay one click away on the bar of areas or in the
// menu. The app's stylesheets cascade onto the drawn shell (css-layout.js, with :has()); `hidden` and .hidden hide too.
const SHELL_CSS = ['style.css', 'notification-center.css', 'run-queue.css', 'menu.css', 'views/settings/settings-accounts-v2.css', 'views/settings/settings.css', 'views/oracle/oracle.css'];
for (const menu of ['open', 'collapsed']) {
  test(`#929 at 390 px with the menu ${menu}, Agents and accounts takes the submenu's width and keeps the Oracle and the runs`, async () => {
    const { elements, parseHtml, styleSheet } = require('../css-layout');
    const s = await open();
    const doc = s.page.document;
    if (menu === 'collapsed') await s.click(doc.querySelector('[data-testid="area-menu-toggle"]'));
    const { computed } = styleSheet(SHELL_CSS, { viewport: 390, has: true });
    const root = parseHtml(doc.querySelector('.shell').outerHTML);
    const shown = (el) => { for (let n = el; n?.tag && n.tag !== '#root'; n = n.parent) if (computed(n).display === 'none') return false; return true; };
    const anyShown = (...ids) => elements(root).some((el) => ids.includes(el.attrs['data-testid']) && shown(el));
    assert.deepEqual({
      page: anyShown('agents-panel-accounts') || elements(root).some((el) => el.attrs['data-spage'] === 'agents' && shown(el)),
      submenu: anyShown('area-menu'),
      oracle: anyShown('sidebar-oracle', 'rail-oracle'),
      runs: anyShown('sidebar-queue-indicator', 'rail-queue'),
    }, { page: true, submenu: false, oracle: true, runs: true });
  });
}

test('#929 the tabs change with a container query at 900 px, never with a @media rule', () => {
  const { container, media } = narrowRules(fs.readFileSync(CSS, 'utf8'));
  const tabRules = container.flatMap((b) => b.rules).filter((r) => r.selectors.some((x) => /tab|more/i.test(x)));
  const mediaOnPage = media.filter((b) => b.rules.some((r) => r.selectors.some((x) => /acv2|tab/.test(x))));
  assert.deepEqual([tabRules.length > 0, mediaOnPage.length], [true, 0]);
});
