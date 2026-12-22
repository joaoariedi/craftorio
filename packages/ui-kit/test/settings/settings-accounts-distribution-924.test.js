// #924 acceptance (written before the code): the Distribution tab of Settings › Agents and accounts
// (packages/ui-kit/views/settings/settings-accounts-distribution.js): the order, the threshold, the reserve, the API policy
// and the limits of each account. Seam: the whole page in a small real DOM (agent-chat-page-harness.js), used as a person
// does, on a fake engine that keeps the accounts, refuses an old revision and tells every saved change, as the real one does.
// The contract this file pins (the names the issue leaves open are assumptions; the developer implements them):
// - The tab Distribution is the second one; its panel is the element its aria-controls names.
// - data-testid, all of them accounts-v2-…:
//   dist-strategy          holds input[type=radio][value=priority], the only one, checked while Priority is in force, and a line on it
//   dist-threshold         the global select; dist-reserve: the checkbox
//   dist-policy            holds three input[type=radio]: subscriptions-only, api-reserve, subscriptions-and-api
//   dist-policy-help       the line on the selected one
//   dist-list, dist-row    a row has data-account-id and draggable="true" and takes the browser's drag events: dropped on the
//                          upper half of another row it goes before it, on the lower half after it
//   dist-name, dist-state  inside a row; the title of the name is the whole name
//   dist-up, dist-down, dist-account-threshold (a subscription's select, "" is the default), dist-limits (an API account's
//                          button): each with data-account-id. At the ends up and down are aria-disabled, never disabled
//   dist-announce          the live region that says a move; dist-refusal: role alert, a save refused or failed
//   dist-loading, dist-empty, dist-empty-accounts (the button to the Accounts tab), dist-error, dist-retry
//   limits-form            the dialog's content, inside a role="dialog", with limits-billing (the select prepaid | postpaid, only
//                          for an account with no limits), limits-min-balance, limits-daily, -weekly, -monthly, limits-save, limits-cancel.
//                          A wrong amount has aria-invalid="true" and its reason in the elements of aria-describedby
// - What was saved is read from the fake engine, and not from the shape of a request. Texts are matched by their key words.
const test = require('node:test');
const assert = require('node:assert/strict');
const I18n = require('@craftorio/shared/i18n');
const CONTRACT = require('@craftorio/contract/contract.json');
const { textOf } = require('../mini-dom');
const { deferred, loadPage, settle } = require('../agent-chat-page-harness');

test.afterEach(() => I18n.setLanguage('en'));

// ---- What the engine answers ----------------------------------------------------------------------------------

const UNKNOWN = { usedPercent: null, leftPercent: null, source: 'unknown', tokens: null, readAt: null, start: null, end: null, noLimit: false, models: null, complete: true, outdated: false };
const used = (usedPercent, end) => ({ ...UNKNOWN, usedPercent, leftPercent: 100 - usedPercent, source: 'official', tokens: 1000, end });
const NO_USE = { usd: 0, tokens: { input: 0, output: 0, cache: 0, total: 0 }, complete: true, estimated: false, models: [], tokensComplete: true };
const CAPS = { day: 'dailyUsd', week: 'weeklyUsd', month: 'monthlyUsd' };

const subscription = (id, fields = {}) => ({
  id, name: `Account ${id}`, provider: 'claude', type: 'subscription', dir: null, state: 'connected', available: true, reasons: [], limits: {}, today: NO_USE,
  windows: { 'five-hour': used(38, '2030-01-10T17:20:00.000Z'), weekly: used(61, '2030-01-12T12:00:00.000Z') }, ...fields,
});
const api = (id, limits = {}, { usd = null, spent = 0, ...fields } = {}) => {
  const { windows: _none, ...account } = subscription(id);
  return { ...account, type: 'api', limits, usd, spent, ...fields };
};
const held = (state, ...reasons) => ({ state, reasons, available: false });

// an account as accounts:list answers it: an API one's figures follow its limits
function listed({ usd, spent, ...account }) {
  if (account.type !== 'api') return account;
  const { limits } = account;
  const periods = Object.entries(CAPS).filter(([, key]) => limits[key] !== undefined).map(([period, key]) => (
    { period, usd: spent, capUsd: limits[key], leftUsd: Math.max(0, limits[key] - spent), resetsAt: '2030-01-11T03:00:00.000Z', source: 'official', complete: true }));
  return { ...account, balance: { usd, minUsd: limits.minBalanceUsd ?? null, source: usd === null ? 'unknown' : 'estimate', complete: true }, periods };
}

// the service's own words, which the page never shows for a refusal it knows
const RAW = 'Raw words of the service.';
const refuse = (reason) => ({ ok: false, reason, message: RAW });

const ABCD = ['a', 'b', 'c', 'd'].map((id) => subscription(id));
const PREPAID = api('key', { threshold: 80, minBalanceUsd: 5, dailyUsd: 20 }, { usd: 47.8 });
const POSTPAID = api('key', { threshold: 80, dailyUsd: 100, monthlyUsd: 1200 }, { spent: 32.7 });

// ---- The page ---------------------------------------------------------------------------------------------------

const plain = (value) => JSON.parse(JSON.stringify(value));
const isShown = (el) => !!el && el.isConnected && !el.closest('.hidden, [hidden]');
// the text with a space between two elements, which a person sees apart
const wordsOf = (el) => (el.childNodes.length ? Array.from(el.childNodes).map(wordsOf).join(' ') : el.textContent || '').replace(/\s+/g, ' ').trim();
const asArgs = (method, args) => {
  const { params } = CONTRACT.entries.find((c) => c.method === method);
  return plain(Object.fromEntries(args.map((value, i) => [params[i] ?? `extra-${i}`, value])));
};

// accounts: in the order they were registered; order: the owner's priority, when it is another one
async function open(accounts, { order = null, distribution = {}, exclusive = null, lang = 'en', on = true, tab = 'Distribution', reads = null } = {}) {
  let page;
  const emit = () => { for (const fn of page.handlers.onAccountsChanged || []) fn({}); };
  const engine = {
    accounts: accounts.map((a, position) => ({ ...a, position })),
    distribution: { strategy: 'priority', strategyInForce: 'priority', threshold: 90, reserve: false, policy: 'subscriptions-only', order: order ?? accounts.map((a) => a.id), ...distribution },
    revision: 1,
    reads, // replaces the list: a function, given the one that answers it
    answer: null, // replaces what a save does: an answer, or a function
    hold: null, // a promise every save waits for
    set: (id, fields) => { engine.accounts = engine.accounts.map((a) => (a.id === id ? { ...a, ...fields } : a)); },
    limitsOf: (id) => engine.accounts.find((a) => a.id === id).limits,
    // a change saved by another window; its event comes later when `quiet`
    async elsewhere(change, { quiet = false } = {}) {
      change();
      engine.revision += 1;
      if (!quiet) emit();
      await settle(30);
    },
  };
  const save = (method, change) => async (...args) => {
    await engine.hold;
    const answer = typeof engine.answer === 'function' ? await engine.answer() : engine.answer;
    if (answer) return plain(answer);
    const { revision, ...request } = asArgs(method, args);
    if (revision !== engine.revision) return refuse('stale-revision');
    const refusal = change(request);
    if (refusal) return refusal;
    engine.revision += 1;
    emit();
    return { ok: true, revision: engine.revision };
  };
  const saved = { setupDone: true, accountsV2: on, timeZone: 'America/Sao_Paulo' };
  const list = () => ({
    ok: true, revision: engine.revision, exclusiveUse: exclusive && { accountId: exclusive, since: '2029-12-01T10:00:00.000Z', until: null }, waiting: [], connectionTypes: [], recordedSince: '2029-12-01T10:00:00.000Z',
    distribution: engine.distribution, accounts: engine.distribution.order.map((id) => listed(engine.accounts.find((a) => a.id === id))),
  });
  page = await loadPage({
    api: {
      getSettings: async () => structuredClone(saved),
      setSettings: async () => structuredClone(saved),
      accountStatus: async () => ({ signedIn: true, loginCommand: null }),
      listAccounts: async () => plain(engine.reads ? await engine.reads(list) : list()),
      nextRunAccount: async () => ({ ok: true, next: null }),
      saveAccountDistribution: save('saveAccountDistribution', (given) => {
        const now = engine.distribution;
        const { strategy = now.strategy, order: wanted = now.order } = given;
        if ([...wanted].sort().join() !== [...now.order].sort().join()) return refuse('invalid-order');
        if (wanted.join() !== now.order.join() && strategy !== 'priority') return refuse('order-not-priority');
        engine.distribution = { ...now, ...given, strategyInForce: given.strategy ?? now.strategyInForce };
        return null;
      }),
      setAccountLimits: save('setAccountLimits', ({ accountId, limits }) => { engine.set(accountId, { limits }); return null; }),
    },
  });
  if (lang !== 'en') { page.sandbox.__lang = lang; page.run('I18n.setLanguage(__lang)'); }
  const doc = page.document;
  const { Event } = page.dom.classes;
  const all = (id, root = doc) => Array.from(root.querySelectorAll(`[data-testid="accounts-v2-${id}"]`));
  const must = (el, what) => { assert.equal(isShown(el), true, `${what} is shown`); return el; };
  const fire = async (el, type, init = {}) => { el.dispatchEvent(new Event(type, { bubbles: true, cancelable: true, ...init })); await settle(); };
  const s = {
    engine, page,
    // The five tabs with a panel; More (#929) is a role=tab menu button without one.
    tabs: () => Array.from(doc.querySelectorAll('[data-spage="agents"] [role="tablist"] [role="tab"][data-acv2-tab]')),
    tab: (name) => must(s.tabs().find((el) => textOf(el) === name), `the tab ${name}`),
    selected: () => s.tabs().filter((el) => el.getAttribute('aria-selected') === 'true').map(textOf),
    openTab: async (name) => { s.tab(name).click(); await settle(20); },
    panel: () => must(doc.getElementById(s.tabs()[1].getAttribute('aria-controls')), 'the panel of Distribution'),
    shown: (id) => all(id).some(isShown),
    part: (id) => must(all(id).find(isShown), `accounts-v2-${id}`),
    said: (id) => wordsOf(s.part(id)),
    rows: () => all('dist-row').filter(isShown),
    ids: () => s.rows().map((el) => el.dataset.accountId),
    row: (id) => must(s.rows().find((el) => el.dataset.accountId === id), `the row of ${id}`),
    text: (id) => wordsOf(s.row(id)),
    // a control of a row, found by its account as the page itself does
    control(what, id) {
      const el = must(all(`dist-${what}`, s.row(id))[0], `${what} of ${id}`);
      assert.equal(el.dataset.accountId, id);
      return el;
    },
    isOff: (what, id) => s.control(what, id).getAttribute('aria-disabled') === 'true',
    hasFocus: (what, id) => doc.activeElement === s.control(what, id),
    async press(what, id) { const el = s.control(what, id); el.focus(); el.click(); await settle(30); },
    async choose(select, value) { select.focus(); select.value = value; await fire(select, 'change'); await settle(30); },
    async click(el) { el.click(); await settle(30); },
    radios: (id) => Array.from(s.part(id).querySelectorAll('input[type="radio"]')),
    radio: (id, value) => { const el = s.radios(id).find((r) => r.value === value); assert.equal(!!el, true, `the option ${value}`); return el; },
    policy: () => s.radios('dist-policy').filter((r) => r.checked).map((r) => r.value),
    // every save asked for, in the order it was sent
    sent: () => page.calls.filter(([name]) => ['saveAccountDistribution', 'setAccountLimits'].includes(name)).map(([name, args]) => asArgs(name, args)),
    // a drag with the browser's events, one step at a time. Each row is 100 px high, in the order it has now
    async drag(id) {
      const data = {};
      const dataTransfer = {
        types: [], effectAllowed: 'all', dropEffect: 'move', files: [], items: [],
        setData(type, v) { data[type] = String(v); if (!this.types.includes(type)) this.types.push(type); },
        getData: (type) => data[type] ?? '', clearData() {}, setDragImage() {},
      };
      const point = (target, half) => {
        s.rows().forEach((row, n) => { row.getBoundingClientRect = () => ({ top: n * 100, bottom: (n + 1) * 100, height: 100, y: n * 100, left: 0, right: 800, width: 800, x: 0 }); });
        return { dataTransfer, clientX: 100, clientY: s.ids().indexOf(target) * 100 + (half === 'upper' ? 10 : 90) };
      };
      const source = s.row(id);
      assert.equal(source.getAttribute('draggable'), 'true', `the row of ${id} can be dragged`);
      await fire(source, 'dragstart', point(id, 'upper'));
      return {
        inPage: () => source.isConnected,
        async over(target, half) { for (const type of ['dragenter', 'dragover']) await fire(s.row(target), type, point(target, half)); },
        async drop(target, half) {
          await fire(s.row(target), 'drop', point(target, half));
          await fire(source.isConnected ? source : s.row(id), 'dragend', { dataTransfer });
          await settle(30);
        },
        async leave() { await fire(source, 'dragend', { dataTransfer }); await settle(30); },
      };
    },
    async openLimits(id = 'key') {
      const button = s.control('limits', id);
      button.focus();
      await s.click(button);
      const dialog = must(s.part('limits-form').closest('[role="dialog"]'), 'the dialog');
      const field = (what) => must(all(`limits-${what}`, dialog)[0], `the field ${what}`);
      const d = {
        dialog, field,
        isOpen: () => isShown(dialog),
        has: (what) => isShown(all(`limits-${what}`, dialog)[0]),
        amount: (what) => Number(field(what).value.replace(',', '.')),
        type: (what, text) => page.dom.type(field(what), text),
        choose: (what, value) => s.choose(field(what), value),
        press: (what) => s.click(field(what)),
        text: () => wordsOf(dialog),
        invalid: () => ['min-balance', 'daily', 'weekly', 'monthly'].filter((what) => d.has(what) && field(what).getAttribute('aria-invalid') === 'true'),
        why: (what) => (field(what).getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean).map((x) => doc.getElementById(x)).filter(isShown).map(textOf).join(' '),
      };
      return d;
    },
  };
  page.sandbox.Settings.open('agents', {});
  await settle(30);
  if (tab) {
    s.tabs()[1]?.click();
    await settle(20);
    if (lang === 'en') assert.deepEqual(s.selected(), [tab], 'the tab Distribution is open');
  }
  return s;
}

// ---- The tab ------------------------------------------------------------------------------------------------------

test('#924 Distribution is the second tab, is reached with the arrow keys and has no Save row', async () => {
  const s = await open(ABCD, { tab: null });
  assert.deepEqual(s.tabs().map(textOf), ['Accounts', 'Distribution', 'Tools', 'Fallbacks', 'Model limits']);
  s.tab('Accounts').focus();
  s.page.dom.keydown(s.page.document.activeElement, 'ArrowRight');
  await settle(20);
  assert.deepEqual([s.selected(), textOf(s.page.document.activeElement)], [['Distribution'], 'Distribution']);
  assert.equal(s.panel().getAttribute('role'), 'tabpanel');
  assert.equal(isShown(s.page.$('#btn-fallbacks-save')), false);
  await s.openTab('Fallbacks');
  assert.deepEqual([isShown(s.page.$('#btn-fallbacks-save')), s.shown('dist-list')], [true, false]);
});

test('#924 the strategy leads, then the threshold with the reserve, the policy and the limits per account', async () => {
  const s = await open(ABCD);
  const inOrder = Array.from(s.panel().querySelectorAll('*'));
  const at = ['dist-strategy', 'dist-threshold', 'dist-reserve', 'dist-policy', 'dist-list'].map((id) => inOrder.indexOf(s.part(id)));
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
  assert.equal(at.includes(-1), false);
});

test('#924 Priority is the only strategy, selected, with a line on what it does', async () => {
  const s = await open(ABCD);
  assert.deepEqual(s.radios('dist-strategy').map((r) => [r.value, r.checked]), [['priority', true]]);
  assert.match(s.said('dist-strategy'), /priority/i);
  assert.match(s.said('dist-strategy'), /\border\b/i);
  assert.doesNotMatch(wordsOf(s.panel()), /alternating|smart/i);
});

test('#924 guard: with the flag off there is no tab and no account is read', async () => {
  const s = await open(ABCD, { on: false, tab: null });
  assert.deepEqual([s.tabs().length, s.shown('dist-list'), s.page.callsTo('listAccounts').length, s.sent().length], [0, false, 0, 0]);
});

// ---- The rows --------------------------------------------------------------------------------------------------------

test('#924 every account is listed in priority order, each with its logo, its state in words and its own limit control', async () => {
  const accounts = [
    subscription('fine'),
    subscription('paused', held('paused', 'paused')),
    subscription('expired', held('session-expired', 'sign-in-again')),
    subscription('untyped', { type: null, ...held('connected', 'type-to-confirm') }),
    api('prepaid', { minBalanceUsd: 5 }, { usd: 47.8 }),
    api('postpaid', { dailyUsd: 100 }, { spent: 32.7 }),
    api('unlimited', {}, held('connected', 'no-limits')),
  ];
  const order = ['postpaid', 'untyped', 'expired', 'fine', 'unlimited', 'paused', 'prepaid'];
  const s = await open(accounts, { order });
  assert.deepEqual(s.ids(), order);
  for (const id of order) {
    assert.notEqual(wordsOf(s.row(id).querySelector('[data-testid="accounts-v2-dist-state"]')), '', `the state of ${id}`);
    assert.equal(s.row(id).querySelectorAll('svg, img').length > 0, true, `the logo of ${id}`);
  }
  assert.match(s.text('paused'), /paused/i);
  assert.match(s.text('expired'), /session expired/i);
  assert.match(s.text('untyped'), /type to confirm/i);
  assert.match(s.text('unlimited'), /no limits?\b/i);
  for (const id of ['fine', 'paused', 'expired']) assert.equal(s.control('account-threshold', id).localName, 'select');
  for (const id of ['prepaid', 'postpaid', 'unlimited']) assert.equal(s.control('limits', id).localName, 'button');
});

test('#924 a row shows its main figures: the windows, the balance or what was spent', async () => {
  const s = await open([subscription('a'), api('prepaid', { minBalanceUsd: 5 }, { usd: 47.8 }), api('postpaid', { dailyUsd: 100 }, { spent: 32.7 })]);
  assert.match(s.text('a'), /38\s?%.*61\s?%/);
  assert.match(s.text('prepaid'), /47\.80/);
  assert.match(s.text('postpaid'), /32\.70/);
});

test('#924 a long name is whole on hover, and any name is shown as text', async () => {
  const name = `${'A very long account name '.repeat(8)}<b>end</b>`;
  const s = await open([subscription('a', { name })]);
  const el = s.row('a').querySelector('[data-testid="accounts-v2-dist-name"]');
  assert.deepEqual([el.getAttribute('title'), textOf(el), el.querySelectorAll('b').length], [name, name, 0]);
});

test('#924 missing windows are hidden and unknown API balances stay explicit', async () => {
  const s = await open([subscription('a', { windows: { 'five-hour': UNKNOWN, weekly: UNKNOWN } }), api('key', { minBalanceUsd: 5 }, held('connected', 'unknown-balance'))]);
  assert.doesNotMatch(s.text('a'), /unknown|not known/i);
  assert.match(s.text('key'), /unknown|not known/i);
  for (const id of ['a', 'key']) {
    assert.doesNotMatch(s.text(id), /(^|[^\d.,])0\s?%|\$\s?0(\.00)?\b/);
    assert.doesNotMatch(s.row(id).outerHTML, /width:\s*0/);
    assert.equal(s.row(id).querySelectorAll('.acv2-bar').length, 0);
  }
});

// ---- The order --------------------------------------------------------------------------------------------------------

test('#924 Move up and Move down save the new order, and the row is drawn in its new place', async () => {
  const s = await open(ABCD);
  await s.press('down', 'a');
  assert.deepEqual([s.engine.distribution.order, s.ids()], [['b', 'a', 'c', 'd'], ['b', 'a', 'c', 'd']]);
  await s.press('up', 'd');
  assert.deepEqual([s.engine.distribution.order, s.ids(), s.sent().length], [['b', 'a', 'd', 'c'], ['b', 'a', 'd', 'c'], 2]);
});

for (const [what, id, target, half, order] of /** @type {[string, string, string, string, string[]][]} */ ([
  ['down, after another one', 'a', 'c', 'lower', ['b', 'c', 'a', 'd']],
  ['up, before another one', 'd', 'b', 'upper', ['a', 'd', 'b', 'c']],
  ['to the end', 'a', 'd', 'lower', ['b', 'c', 'd', 'a']],
  ['to the start', 'c', 'a', 'upper', ['c', 'a', 'b', 'd']],
])) {
  test(`#924 a row dragged ${what}, saves that order once`, async () => {
    const s = await open(ABCD);
    const drag = await s.drag(id);
    await drag.over(target, half);
    await drag.drop(target, half);
    assert.deepEqual([s.engine.distribution.order, s.ids(), s.sent().length], [order, order, 1]);
  });
}

test('#924 a drag left outside the list, or dropped where the row was, saves nothing', async () => {
  const s = await open(ABCD);
  const left = await s.drag('a');
  await left.over('c', 'lower');
  await left.leave();
  const same = await s.drag('b');
  await same.over('b', 'lower');
  await same.drop('b', 'lower');
  assert.deepEqual([s.sent().length, s.ids()], [0, ['a', 'b', 'c', 'd']]);
});

for (const [where, target, half] of /** @type {[string, string, string][]} */ ([
  ['on itself', 'b', 'lower'],
  ['on the lower half of the row before it', 'a', 'lower'],
  ['on the upper half of the row after it', 'c', 'upper'],
])) {
  test(`#924 a row dropped ${where} has not moved: nothing is saved or announced`, async () => {
    const s = await open(ABCD);
    const drag = await s.drag('b');
    await drag.over(target, half);
    await drag.drop(target, half);
    const said = textOf(s.page.document.querySelector('[data-testid="accounts-v2-dist-announce"]'));
    assert.deepEqual([s.sent().length, s.ids(), said], [0, ['a', 'b', 'c', 'd'], '']);
  });
}

test('#924 Move up on the first row and Move down on the last do nothing and keep the focus', async () => {
  const s = await open(ABCD);
  for (const [what, id] of [['up', 'a'], ['down', 'd']]) {
    assert.deepEqual([s.isOff(what, id), s.control(what, id).hasAttribute('disabled')], [true, false]);
    await s.press(what, id);
    assert.equal(s.hasFocus(what, id), true, `${what} of ${id} keeps the focus`);
  }
  assert.deepEqual([s.isOff('down', 'a'), s.isOff('up', 'd'), s.sent().length, s.ids()], [false, false, 0, ['a', 'b', 'c', 'd']]);
});

test('#924 a move is announced with the account\'s name and its new position', async () => {
  const s = await open(ABCD);
  const region = s.page.document.querySelector('[data-testid="accounts-v2-dist-announce"]');
  assert.equal(!!region, true, 'the live region is there before the move');
  assert.equal(region.getAttribute('role') === 'status' || region.getAttribute('aria-live') === 'polite', true, 'it is a live region');
  await s.press('down', 'b');
  const said = textOf(s.page.document.querySelector('[data-testid="accounts-v2-dist-announce"]'));
  assert.match(said, /Account b\b/);
  assert.match(said, /\b3\b/);
});

test('#924 after a move the focus stays on the control used, also at the end of the list and after the list is read again', async () => {
  const s = await open(ABCD);
  await s.press('up', 'b');
  assert.deepEqual([s.ids()[0], s.hasFocus('up', 'b'), s.isOff('up', 'b')], ['b', true, true]);
  await s.engine.elsewhere(() => s.engine.set('c', { name: 'Renamed elsewhere' }));
  assert.match(s.text('c'), /Renamed elsewhere/);
  assert.equal(s.hasFocus('up', 'b'), true);
});

test('#924 the Accounts tab keeps its own order when the priority changes', async () => {
  const s = await open(ABCD);
  await s.press('down', 'a');
  assert.deepEqual(s.engine.distribution.order, ['b', 'a', 'c', 'd']);
  await s.openTab('Accounts');
  const rows = Array.from(s.page.document.querySelectorAll('[data-testid="accounts-v2-row"]')).filter(isShown);
  assert.deepEqual(rows.map((el) => el.dataset.accountId), ['a', 'b', 'c', 'd']);
});

// ---- The strategy that was saved -------------------------------------------------------------------------------------------

test('#924 a saved strategy that is off shows Priority in force, and the first new order saves Priority too', async () => {
  const s = await open(ABCD, { distribution: { strategy: 'alternating', strategyInForce: 'priority' } });
  assert.deepEqual(s.radios('dist-strategy').map((r) => [r.value, r.checked]), [['priority', true]]);
  await s.press('down', 'a');
  assert.deepEqual([s.engine.distribution.strategy, s.engine.distribution.order, s.shown('dist-refusal')], ['priority', ['b', 'a', 'c', 'd'], false]);
});

test('#924 with another strategy in force Priority is not selected and the order is locked until it is chosen', async () => {
  const s = await open(ABCD, { distribution: { strategy: 'smart', strategyInForce: 'smart' } });
  assert.deepEqual(s.radios('dist-strategy').map((r) => [r.value, r.checked]), [['priority', false]]);
  assert.deepEqual(s.ids().flatMap((id) => [s.isOff('up', id), s.isOff('down', id)]), Array(8).fill(true));
  assert.deepEqual(s.rows().map((row) => row.getAttribute('draggable') === 'true'), Array(4).fill(false));
  await s.press('down', 'a');
  assert.equal(s.sent().length, 0);
  await s.click(s.radio('dist-strategy', 'priority'));
  assert.deepEqual([s.engine.distribution.strategy, s.isOff('down', 'a')], ['priority', false]);
  await s.press('down', 'a');
  assert.deepEqual(s.ids(), ['b', 'a', 'c', 'd']);
});

// ---- The threshold and the reserve --------------------------------------------------------------------------------------------

const STEPS = ['50', '55', '60', '65', '70', '75', '80', '85', '90', '95'];

test('#924 the global threshold offers 50% to 95% in steps of 5, starts at 90% and is saved at once', async () => {
  const s = await open(ABCD);
  const select = s.part('dist-threshold');
  assert.deepEqual(Array.from(select.options).map((o) => o.value), STEPS);
  assert.deepEqual(Array.from(select.options).map((o) => textOf(o).replace(/\s/g, '')), STEPS.map((n) => `${n}%`));
  assert.equal(select.value, '90');
  await s.choose(select, '75');
  assert.deepEqual([s.engine.distribution.threshold, s.part('dist-threshold').value, s.sent().length], [75, '75', 1]);
});

test('#924 a subscription\'s threshold also offers the default, with its current value', async () => {
  const s = await open([subscription('a'), subscription('b', { limits: { threshold: 70 } })], { distribution: { threshold: 85 } });
  const select = s.control('account-threshold', 'a');
  assert.deepEqual(Array.from(select.options).map((o) => o.value), ['', ...STEPS]);
  assert.match(textOf(select.options[0]), /default.*85\s?%/i);
  assert.deepEqual([select.value, s.control('account-threshold', 'b').value], ['', '70']);
  await s.choose(s.part('dist-threshold'), '60');
  assert.match(textOf(s.control('account-threshold', 'a').options[0]), /default.*60\s?%/i);
});

test('#924 a subscription\'s own threshold is saved at once, and the default removes it', async () => {
  const s = await open(ABCD);
  await s.choose(s.control('account-threshold', 'b'), '70');
  assert.deepEqual([s.engine.limitsOf('b'), s.engine.limitsOf('a')], [{ threshold: 70 }, {}]);
  await s.choose(s.control('account-threshold', 'b'), '');
  assert.deepEqual([s.engine.limitsOf('b'), s.control('account-threshold', 'b').value, s.sent().length], [{}, '', 2]);
});

test('#924 the reserve is a switch saved at once', async () => {
  const s = await open(ABCD);
  assert.deepEqual([s.part('dist-reserve').type, s.part('dist-reserve').checked], ['checkbox', false]);
  await s.click(s.part('dist-reserve'));
  assert.deepEqual([s.engine.distribution.reserve, s.part('dist-reserve').checked], [true, true]);
  await s.click(s.part('dist-reserve'));
  assert.deepEqual([s.engine.distribution.reserve, s.part('dist-reserve').checked], [false, false]);
});

// ---- The policy -----------------------------------------------------------------------------------------------------------------

test('#924 the policy is one control of three, each saved at once, with a line on the selected one', async () => {
  const s = await open(ABCD);
  assert.deepEqual([s.radios('dist-policy').map((r) => r.value), s.policy()], [['subscriptions-only', 'api-reserve', 'subscriptions-and-api'], ['subscriptions-only']]);
  for (const name of ['Subscriptions only', 'API as reserve', 'Subscriptions and API']) assert.equal(s.said('dist-policy').includes(name), true, name);
  const lines = new Set([s.said('dist-policy-help')]);
  for (const value of ['api-reserve', 'subscriptions-and-api']) {
    await s.click(s.radio('dist-policy', value));
    assert.deepEqual([s.engine.distribution.policy, s.policy()], [value, [value]]);
    lines.add(s.said('dist-policy-help'));
  }
  assert.deepEqual([lines.size, lines.has(''), s.sent().length], [3, false, 2]);
});

// ---- The limits dialog ------------------------------------------------------------------------------------------------------------

test('#924 a prepaid account\'s dialog has the minimum to keep, and saving it keeps the other limits', async () => {
  const s = await open([PREPAID]);
  const d = await s.openLimits();
  assert.deepEqual([d.has('min-balance'), d.has('billing'), d.amount('min-balance')], [true, false, 5]);
  assert.match(d.text(), /Account key/);
  d.type('min-balance', '7,50');
  await d.press('save');
  assert.deepEqual([d.isOpen(), s.engine.limitsOf('key'), s.hasFocus('limits', 'key')], [false, { threshold: 80, minBalanceUsd: 7.5, dailyUsd: 20 }, true]);
});

test('#924 a postpaid account\'s dialog has the three caps and the time zone; an emptied one is removed and the others stay', async () => {
  const s = await open([POSTPAID]);
  const d = await s.openLimits();
  assert.deepEqual(['min-balance', 'billing', 'daily', 'weekly', 'monthly'].map(d.has), [false, false, true, true, true]);
  assert.deepEqual([d.amount('daily'), d.field('weekly').value, d.amount('monthly')], [100, '', 1200]);
  assert.match(d.text(), /America\/Sao_Paulo/);
  d.type('daily', '30');
  d.type('monthly', '');
  await d.press('save');
  assert.deepEqual([d.isOpen(), s.engine.limitsOf('key'), s.sent().length], [false, { threshold: 80, dailyUsd: 30 }, 1]);
});

for (const [billing, field, others, limits] of /** @type {[string, string, string[], object][]} */ ([
  ['prepaid', 'min-balance', ['daily', 'weekly', 'monthly'], { minBalanceUsd: 12 }],
  ['postpaid', 'weekly', ['min-balance'], { weeklyUsd: 12 }],
])) {
  test(`#924 an API account with no limits chooses ${billing} first, then gives its limit`, async () => {
    const s = await open([api('key', {}, held('connected', 'no-limits'))]);
    const d = await s.openLimits();
    assert.deepEqual(Array.from(d.field('billing').options).map((o) => o.value).filter(Boolean), ['prepaid', 'postpaid']);
    await d.choose('billing', billing);
    assert.deepEqual([d.has(field), others.some(d.has)], [true, false]);
    d.type(field, '12');
    await d.press('save');
    assert.deepEqual([d.isOpen(), s.engine.limitsOf('key')], [false, limits]);
  });
}

for (const [what, leave] of /** @type {[string, (s: any, d: any) => Promise<any>][]} */ ([
  ['Cancel', (_s, d) => d.press('cancel')],
  ['Escape', async (s, d) => { s.page.dom.keydown(d.field('daily'), 'Escape'); await settle(30); }],
])) {
  test(`#924 ${what} closes the dialog, saves nothing and gives the focus back to its button`, async () => {
    const s = await open([POSTPAID]);
    const d = await s.openLimits();
    d.type('daily', '30');
    await leave(s, d);
    assert.deepEqual([d.isOpen(), s.sent().length, s.hasFocus('limits', 'key')], [false, 0, true]);
  });
}

for (const [what, account, field, amount] of /** @type {[string, any, string, string][]} */ ([
  ['a negative minimum', PREPAID, 'min-balance', '-5'],
  ['a minimum that is not a number', PREPAID, 'min-balance', 'ten'],
  ['a minimum with three decimals', PREPAID, 'min-balance', '10.555'],
  ['a negative cap', POSTPAID, 'weekly', '-5'],
  ['a cap that is not a number', POSTPAID, 'daily', 'ten'],
  ['a cap with three decimals', POSTPAID, 'monthly', '10.555'],
  ['a cap of zero', POSTPAID, 'daily', '0'],
])) {
  test(`#924 ${what} is refused beside the field, which keeps its text, and nothing is sent`, async () => {
    const s = await open([account]);
    const d = await s.openLimits();
    d.type(field, amount);
    await d.press('save');
    assert.deepEqual([d.isOpen(), d.invalid(), d.field(field).value, s.sent().length], [true, [field], amount, 0]);
    assert.match(d.why(field), /amount|cap|minimum|US\$|number/i);
  });
}

test('#924 a postpaid account with no cap is refused beside a field, and nothing is sent', async () => {
  const s = await open([POSTPAID]);
  const d = await s.openLimits();
  for (const field of ['daily', 'weekly', 'monthly']) d.type(field, '');
  await d.press('save');
  assert.deepEqual([d.isOpen(), d.invalid().length > 0, s.sent().length], [true, true, 0]);
  assert.match(d.why(d.invalid()[0]), /at least one/i);
});

test('#924 a minimum of US$ 0 is accepted', async () => {
  const s = await open([PREPAID]);
  const d = await s.openLimits();
  d.type('min-balance', '0');
  await d.press('save');
  assert.deepEqual([d.isOpen(), s.engine.limitsOf('key').minBalanceUsd], [false, 0]);
});

// ---- Two windows ---------------------------------------------------------------------------------------------------------------------

test('#924 what another window changed appears without a reload', async () => {
  const s = await open(ABCD);
  await s.engine.elsewhere(() => {
    s.engine.distribution = { ...s.engine.distribution, threshold: 65, reserve: true, policy: 'api-reserve', order: ['d', 'c', 'b', 'a'] };
    s.engine.set('a', { limits: { threshold: 55 } });
  });
  assert.deepEqual([s.part('dist-threshold').value, s.part('dist-reserve').checked, s.policy(), s.ids(), s.control('account-threshold', 'a').value], ['65', true, ['api-reserve'], ['d', 'c', 'b', 'a'], '55']);
});

test('#924 a save on an outdated revision is refused, the current values are shown and nothing is sent again by itself', async () => {
  const s = await open(ABCD);
  await s.engine.elsewhere(() => { s.engine.distribution = { ...s.engine.distribution, threshold: 65, order: ['d', 'c', 'b', 'a'] }; }, { quiet: true });
  await s.click(s.part('dist-reserve'));
  await settle(30);
  assert.deepEqual([s.part('dist-threshold').value, s.part('dist-reserve').checked, s.ids(), s.sent().length], ['65', false, ['d', 'c', 'b', 'a'], 1]);
  assert.match(s.said('dist-refusal'), /another window|changed/i);
  assert.equal(s.said('dist-refusal').includes(RAW), false, 'in the page\'s own words');
  await s.click(s.part('dist-reserve'));
  assert.deepEqual([s.engine.distribution.reserve, s.sent().map((r) => r.revision)], [true, [1, 2]]);
});

test('#924 a stale save of the dialog keeps what was typed, and sent again it keeps the limits of the other window', async () => {
  const s = await open([POSTPAID]);
  const d = await s.openLimits();
  d.type('daily', '30');
  await s.engine.elsewhere(() => s.engine.set('key', { limits: { ...POSTPAID.limits, threshold: 55 } }), { quiet: true });
  await d.press('save');
  assert.deepEqual([d.isOpen(), d.field('daily').value, s.sent().length], [true, '30', 1]);
  assert.match(d.text(), /another window|changed/i);
  assert.equal(d.text().includes(RAW), false, 'in the page\'s own words');
  await d.press('save');
  assert.deepEqual([d.isOpen(), s.engine.limitsOf('key')], [false, { threshold: 55, dailyUsd: 30, monthlyUsd: 1200 }]);
});

// ---- A refused or failed save ------------------------------------------------------------------------------------------------------------

const CONTROLS = /** @type {[string, (s: any) => Promise<any>, (s: any) => any, any][]} */ ([
  ['the threshold', (s) => s.choose(s.part('dist-threshold'), '60'), (s) => s.part('dist-threshold').value, '90'],
  ['the reserve', (s) => s.click(s.part('dist-reserve')), (s) => s.part('dist-reserve').checked, false],
  ['the policy', (s) => s.click(s.radio('dist-policy', 'api-reserve')), (s) => s.policy(), ['subscriptions-only']],
  ['an account\'s threshold', (s) => s.choose(s.control('account-threshold', 'a'), '60'), (s) => s.control('account-threshold', 'a').value, ''],
  ['the order', (s) => s.press('down', 'a'), (s) => s.ids(), ['a', 'b', 'c', 'd']],
]);

for (const [what, change, read, before] of CONTROLS) {
  test(`#924 during exclusive use ${what} goes back to the saved value, and the message says to end it or wait`, async () => {
    const s = await open(ABCD);
    s.engine.answer = refuse('exclusive-use');
    await change(s);
    assert.deepEqual([read(s), s.sent().length], [before, 1]);
    assert.equal(s.part('dist-refusal').closest('[role="alert"]') !== null || s.part('dist-refusal').querySelector('[role="alert"]') !== null, true, 'it is an alert');
    assert.match(s.said('dist-refusal'), /exclusive use/i);
    assert.match(s.said('dist-refusal'), /\bend\b.*(wait|expire)/i);
    assert.equal(s.said('dist-refusal').includes(RAW), false);
  });
}

test('#924 a save that fails puts the value back and says why', async () => {
  const s = await open(ABCD);
  s.engine.answer = () => { throw new Error('accounts/config.json is damaged'); };
  await s.choose(s.part('dist-threshold'), '60');
  assert.equal(s.part('dist-threshold').value, '90');
  assert.match(s.said('dist-refusal'), /accounts\/config\.json is damaged/);
});

test('#924 a refusal of the dialog is said in it, with what was typed kept', async () => {
  const s = await open([PREPAID]);
  const d = await s.openLimits();
  s.engine.answer = refuse('exclusive-use');
  d.type('min-balance', '9');
  await d.press('save');
  assert.deepEqual([d.isOpen(), d.field('min-balance').value], [true, '9']);
  assert.match(d.text(), /exclusive use/i);
  assert.equal(d.text().includes(RAW), false);
});

// ---- Quick successive saves ------------------------------------------------------------------------------------------------------------------

test('#924 two changes made quickly are sent one at a time, each on the latest revision, and both are kept', async () => {
  const s = await open(ABCD);
  const first = deferred();
  s.engine.hold = first.promise;
  await s.choose(s.part('dist-threshold'), '60');
  await s.click(s.part('dist-reserve'));
  assert.equal(s.sent().length, 1, 'the second waits for the first');
  first.resolve();
  await settle(60);
  assert.deepEqual(s.sent().map((r) => r.revision), [1, 2]);
  assert.deepEqual([s.engine.distribution.threshold, s.engine.distribution.reserve, s.shown('dist-refusal')], [60, true, false]);
  assert.deepEqual([s.part('dist-threshold').value, s.part('dist-reserve').checked], ['60', true]);
});

test('#924 Move down pressed twice quickly moves the account two places', async () => {
  const s = await open(ABCD);
  const first = deferred();
  s.engine.hold = first.promise;
  await s.press('down', 'a');
  await s.press('down', 'a');
  first.resolve();
  await settle(60);
  assert.deepEqual([s.engine.distribution.order, s.ids(), s.shown('dist-refusal')], [['b', 'c', 'a', 'd'], ['b', 'c', 'a', 'd'], false]);
});

test('#924 two quick changes are both saved when Settings is left before the first answer', async () => {
  const s = await open(ABCD);
  const first = deferred();
  s.engine.hold = first.promise;
  await s.choose(s.part('dist-threshold'), '60');
  await s.click(s.part('dist-reserve'));
  s.page.run("showView('dashboard')");
  await settle(20);
  first.resolve();
  await settle(60);
  assert.deepEqual([s.engine.distribution.threshold, s.engine.distribution.reserve, s.sent().map((r) => r.revision)], [60, true, [1, 2]]);
});

// ---- A list read again while in use ----------------------------------------------------------------------------------------------------------

test('#924 a list read again during a drag does not cancel it', async () => {
  const s = await open(ABCD);
  const drag = await s.drag('a');
  await drag.over('b', 'lower');
  await s.engine.elsewhere(() => s.engine.set('d', { name: 'Renamed elsewhere' }));
  assert.equal(drag.inPage(), true, 'the dragged row is still in the page');
  await drag.over('c', 'lower');
  await drag.drop('c', 'lower');
  assert.deepEqual([s.engine.distribution.order, s.shown('dist-refusal')], [['b', 'c', 'a', 'd'], false]);
  assert.match(s.text('d'), /Renamed elsewhere/);
});

test('#924 a list read again keeps the dialog open, with what was typed and the focus', async () => {
  const s = await open([POSTPAID, subscription('b')]);
  const d = await s.openLimits();
  d.field('weekly').focus();
  d.type('weekly', '45');
  await s.engine.elsewhere(() => s.engine.set('b', { name: 'Renamed elsewhere' }));
  assert.match(s.text('b'), /Renamed elsewhere/);
  assert.deepEqual([d.isOpen(), d.field('weekly').value, s.page.document.activeElement === d.field('weekly')], [true, '45', true]);
});

// ---- The states of the tab --------------------------------------------------------------------------------------------------------------------------

test('#924 the tab says it is loading until the list arrives', async () => {
  const pending = deferred();
  const s = await open(ABCD, { reads: async (list) => { await pending.promise; return list(); } });
  assert.deepEqual([s.shown('dist-loading'), s.shown('dist-empty'), s.shown('dist-error'), s.rows().length], [true, false, false, 0]);
  pending.resolve();
  await settle(30);
  assert.deepEqual([s.shown('dist-loading'), s.ids()], [false, ['a', 'b', 'c', 'd']]);
});

test('#924 a list that cannot be read shows the error, and Try again reads it', async () => {
  const s = await open(ABCD, { reads: () => { throw new Error('accounts/config.json is damaged'); } });
  assert.match(s.said('dist-error'), /accounts\/config\.json is damaged/);
  assert.deepEqual([s.shown('dist-loading'), s.shown('dist-empty'), s.rows().length, textOf(s.part('dist-retry'))], [false, false, 0, 'Try again']);
  s.engine.reads = null;
  await s.click(s.part('dist-retry'));
  assert.deepEqual([s.shown('dist-error'), s.ids()], [false, ['a', 'b', 'c', 'd']]);
});

test('#924 with no account the tab says so and leads to the Accounts tab', async () => {
  const s = await open([]);
  assert.notEqual(s.said('dist-empty'), '');
  assert.deepEqual([s.rows().length, s.shown('dist-error'), s.shown('dist-loading')], [0, false, false]);
  await s.click(s.part('dist-empty-accounts'));
  assert.deepEqual(s.selected(), ['Accounts']);
});

test('#924 a refresh that fails keeps the last values, with the error, until Try again works', async () => {
  const s = await open(ABCD);
  s.engine.reads = () => { throw new Error('accounts/config.json is damaged'); };
  await s.engine.elsewhere(() => {});
  assert.match(s.said('dist-error'), /accounts\/config\.json is damaged/);
  assert.deepEqual([s.ids(), s.part('dist-threshold').value], [['a', 'b', 'c', 'd'], '90']);
  s.engine.reads = null;
  await s.click(s.part('dist-retry'));
  assert.deepEqual([s.shown('dist-error'), s.ids().length], [false, 4]);
});

// ---- Brazilian Portuguese ------------------------------------------------------------------------------------------------------

const ENGLISH = /settings\.accounts|\b(accounts?|amount|and|at least|available|balance|cancel|cap|changed|connected|daily|default|distribution|down|each|end|exclusive|first|hours|left|limits?|minimum|monthly|only|order|paused|policy|position|priority|reached|reserve|save|session|spent|strategy|subscriptions?|the|threshold|unknown|until|up|wait|weekly|when|window|with)\b/i;

// every text of an element that a person sees or hears
const heardIn = (el) => [wordsOf(el), ...[el, ...Array.from(el.querySelectorAll('*'))].flatMap((x) => [x.getAttribute('aria-label'), x.getAttribute('title')])].filter(Boolean);

test('#924 in Brazilian Portuguese the tab, a move and a refusal have no English word', async () => {
  const accounts = [
    subscription('a'), subscription('b', held('paused', 'paused')), subscription('c', held('session-expired', 'sign-in-again')), subscription('d', { type: null, ...held('connected', 'type-to-confirm') }),
    api('e', { minBalanceUsd: 5 }, held('connected', 'unknown-balance')), api('f', { dailyUsd: 100 }, { spent: 100, ...held('cap-reached', 'daily-cap') }), api('g', {}, held('connected', 'no-limits')),
  ].map((a) => ({ ...a, name: 'Equipe' }));
  const s = await open(accounts, { lang: 'pt-BR' });
  assert.equal(textOf(s.tabs()[1]), 'Distribuição');
  for (const name of ['Somente assinaturas', 'API como reserva', 'Assinaturas e API']) assert.equal(s.said('dist-policy').includes(name), true, name);
  await s.press('down', 'a');
  assert.deepEqual(s.ids().slice(0, 2), ['b', 'a']);
  s.engine.answer = refuse('exclusive-use');
  await s.click(s.part('dist-reserve'));
  assert.equal(s.shown('dist-refusal'), true);
  for (const text of heardIn(s.panel())) assert.doesNotMatch(text, ENGLISH);
});

test('#924 in Brazilian Portuguese the limits dialog, a wrong amount and a stale save have no English word', async () => {
  const s = await open([{ ...POSTPAID, name: 'Equipe' }], { lang: 'pt-BR' });
  const d = await s.openLimits();
  d.type('daily', '0');
  await d.press('save');
  assert.deepEqual(d.invalid(), ['daily']);
  for (const text of heardIn(d.dialog)) assert.doesNotMatch(text, ENGLISH);
  d.type('daily', '30');
  s.engine.answer = refuse('stale-revision');
  await d.press('save');
  assert.deepEqual([d.isOpen(), s.sent().length], [true, 1]);
  for (const text of heardIn(d.dialog)) assert.doesNotMatch(text, ENGLISH);
});
