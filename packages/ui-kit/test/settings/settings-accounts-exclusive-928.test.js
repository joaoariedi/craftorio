// #928 acceptance (written before the code): the banner of exclusive use (packages/ui-kit/views/settings/
// settings-accounts-exclusive-banner.js) in the Accounts and Distribution tabs of Settings › Agents and accounts, its end, and
// Distribution read-only meanwhile. Seam: the whole page in a small real DOM (agent-chat-page-harness.js, loaded inside each
// test, so a missing piece fails each test on its own), used as a person does, on a fake engine whose accounts:list answers
// exclusiveUse { accountId, since, until | null }, whose accounts:endExclusiveUse (api.endExclusiveUse(revision)) refuses an
// old revision, and that tells every saved change (accounts:changed → api.onAccountsChanged), as the real one does.
// The contract this file pins (names the issue leaves open are assumptions; the developer implements them):
// - data-testid accounts-v2-exclusive-banner: the banner, shown in the Accounts tab and in the Distribution tab (one shared
//   above both or one in each), with the account's name, its end in the workspace's time zone with the zone's name or
//   "no end", the strategy that is suspended, and accounts-v2-exclusive-banner-end: the button Return to distribution.
// - data-testid accounts-v2-row-end-exclusive (with data-account-id): End, on the row of the account in exclusive use only.
// - A refused end is said in the banner, in accounts-v2-notice or in another role="alert" of the page.
// - Distribution read-only: every control is aria-disabled="true", never `disabled`, and one of the elements its
//   aria-describedby names is in the banner or says "exclusive use"; its handlers send nothing. The limits dialog still
//   opens, with its fields read-only in the same way. The next run's card (accounts-v2-dist-next) is not shown.
// - The end: the page asks accounts:list again when `until` passes and draws what the list says; it never ends exclusive use
//   from its own clock. The clock here is the page's own (its Date, setTimeout and setInterval), moved by the test; a timer
//   of one second or less runs on the real clock, as the page's short delays need.
// - Texts are matched by their key words; times are 24h ("17:00") in America/Sao_Paulo, as TimeZone.formatTime writes them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const I18n = require('@craftorio/shared/i18n');
const CONTRACT = require('@craftorio/contract/contract.json');
const { textOf } = require('../mini-dom');

const harness = () => require('../agent-chat-page-harness');
const REPO = path.join(__dirname, '..', '..', '..', '..');

test.afterEach(() => I18n.setLanguage('en'));

// ---- What the engine answers ----------------------------------------------------------------------------------

const UNKNOWN = { usedPercent: null, leftPercent: null, source: 'unknown', tokens: null, readAt: null, start: null, end: null, noLimit: false, models: null, complete: true, outdated: false };
const NO_USE = { usd: 0, tokens: { input: 0, output: 0, cache: 0, total: 0 }, complete: true, estimated: false, models: [], tokensComplete: true };
const subscription = (id, fields = {}) => ({
  id, name: `Account ${id}`, provider: 'claude', type: 'subscription', dir: null, state: 'connected', available: true, reasons: [], limits: {}, today: NO_USE,
  windows: { 'five-hour': UNKNOWN, weekly: UNKNOWN }, ...fields,
});
const period = (name, capUsd) => ({ period: name, usd: 3, capUsd, leftUsd: capUsd - 3, resetsAt: '2030-01-11T03:00:00.000Z', source: 'official', complete: true });
const PREPAID = subscription('prepaid', { type: 'api', windows: undefined, limits: { minBalanceUsd: 5 }, balance: { usd: 47.8, minUsd: 5, source: 'estimate', complete: true }, periods: [] });
const POSTPAID = subscription('postpaid', { type: 'api', windows: undefined, limits: { dailyUsd: 100 }, balance: { usd: null, minUsd: null, source: 'unknown', complete: true }, periods: [period('day', 100)] });
const ABC = ['a', 'b', 'c'].map((id) => subscription(id));

const SINCE = '2030-01-10T15:00:00.000Z';
const UNTIL = '2030-01-10T20:00:00.000Z'; // 17:00 in America/Sao_Paulo
const exclusiveOn = (accountId, until = UNTIL) => ({ accountId, since: SINCE, until });

const RAW = 'Raw words of the service.';
const refuse = (reason) => ({ ok: false, reason, message: RAW });
const PICK = { ok: true, next: { run: { title: 'Login no Windows' }, provider: 'claude', model: 'claude-opus-5-5', account: { id: 'a', name: 'Account a' }, reason: 'below-threshold' } };

// ---- The page's clock -------------------------------------------------------------------------------------------------

// Run inside the page before its scripts: its Date, setTimeout and setInterval follow `offset`; advance(ms) moves it and runs
// what fell due. A timeout of 1 s or less stays on the real clock.
const CLOCK = `(() => {
  const RealDate = Date;
  const realTimeout = window.setTimeout;
  const realClear = window.clearTimeout;
  const clock = { offset: 0, seq: 0, timers: [] };
  const now = () => RealDate.now() + clock.offset;
  class PageDate extends RealDate {
    constructor(...args) { if (args.length) super(...args); else super(now()); }
    static now() { return now(); }
  }
  window.Date = PageDate;
  const later = (fn, ms, every, args) => { const id = ++clock.seq; clock.timers.push({ id, at: now() + Math.max(0, Number(ms) || 0), every, fn: () => fn(...args) }); return id; };
  const drop = (id) => { clock.timers = clock.timers.filter((t) => t.id !== id); };
  window.setTimeout = (fn, ms = 0, ...args) => (Number(ms) > 1000 ? later(fn, ms, 0, args) : realTimeout(fn, ms, ...args));
  window.clearTimeout = (id) => (typeof id === 'number' ? drop(id) : realClear(id));
  window.setInterval = (fn, ms = 0, ...args) => later(fn, Math.max(1, Number(ms) || 0), Math.max(1, Number(ms) || 0), args);
  window.clearInterval = drop;
  clock.advance = (ms) => {
    clock.offset += ms;
    for (;;) {
      const due = clock.timers.filter((t) => t.at <= now()).sort((x, y) => x.at - y.at)[0];
      if (!due) break;
      if (due.every) due.at += due.every; else drop(due.id);
      try { due.fn(); } catch { /* another screen's timer, as the harness's own timers do */ }
    }
  };
  return clock;
})()`;

// ---- The page ---------------------------------------------------------------------------------------------------

const plain = (value) => JSON.parse(JSON.stringify(value));
const isShown = (el) => !!el && el.isConnected && !el.closest('.hidden, [hidden]');
// the text with a space between two elements, which a person sees apart
const wordsOf = (el) => (el.childNodes.length ? Array.from(el.childNodes).map(wordsOf).join(' ') : el.textContent || '').replace(/\s+/g, ' ').trim();
const asArgs = (method, args) => {
  const { params } = CONTRACT.entries.find((c) => c.method === method);
  return plain(Object.fromEntries(args.map((value, i) => [params[i] ?? `extra-${i}`, value])));
};

// exclusive: the exclusive use the list answers; tab: the tab opened first
async function open(accounts = ABC, { exclusive = null, lang = 'en', tab = 'distribution', next = PICK } = {}) {
  const { loadPage, settle, deferred } = harness();
  let page;
  let clock = null;
  const emit = () => { for (const fn of page.handlers.onAccountsChanged || []) fn({}); };
  const engine = {
    accounts: accounts.map((a, position) => ({ ...a, position })),
    distribution: { strategy: 'priority', strategyInForce: 'priority', threshold: 90, reserve: false, policy: 'subscriptions-and-api', order: accounts.map((a) => a.id) },
    revision: 1,
    exclusive,
    next,
    answer: null, // replaces what a save of Distribution does: an answer, or a function
    end: null, // replaces what an end does: an answer, or a function
    // a change saved by another window; its event comes later when `quiet`
    async elsewhere(change, { quiet = false } = {}) {
      change();
      engine.revision += 1;
      if (!quiet) emit();
      await settle(30);
    },
  };
  const save = (method, change) => async (...args) => {
    const answer = typeof engine.answer === 'function' ? await engine.answer() : engine.answer;
    if (answer) return plain(answer);
    const { revision, ...request } = asArgs(method, args);
    if (revision !== engine.revision) return refuse('stale-revision');
    if (engine.exclusive) return refuse('exclusive-use');
    change(request);
    engine.revision += 1;
    emit();
    return { ok: true, revision: engine.revision };
  };
  const saved = { setupDone: true, accountsV2: true, timeZone: 'America/Sao_Paulo' };
  page = await loadPage({
    api: {
      getSettings: async () => structuredClone(saved),
      setSettings: async () => structuredClone(saved),
      accountStatus: async () => ({ signedIn: true, loginCommand: null }),
      listAccounts: async () => plain({
        ok: true, revision: engine.revision, exclusiveUse: engine.exclusive, waiting: [], connectionTypes: [], recordedSince: '2029-12-01T10:00:00.000Z',
        distribution: engine.distribution, accounts: engine.distribution.order.map((id) => engine.accounts.find((a) => a.id === id)),
      }),
      nextRunAccount: async () => plain(engine.next),
      saveAccountDistribution: save('saveAccountDistribution', (given) => { engine.distribution = { ...engine.distribution, ...given }; }),
      setAccountLimits: save('setAccountLimits', ({ accountId, limits }) => { engine.accounts = engine.accounts.map((a) => (a.id === accountId ? { ...a, limits } : a)); }),
      updateAccountBalance: async () => ({ ok: true, revision: engine.revision }),
      endExclusiveUse: async (revision) => {
        const own = typeof engine.end === 'function' ? await engine.end() : engine.end;
        if (own) return plain(own);
        if (revision !== engine.revision) return refuse('stale-revision');
        engine.exclusive = null;
        engine.revision += 1;
        emit();
        return { ok: true, revision: engine.revision };
      },
    },
    afterScript: (_src, { run }) => { clock ??= run(CLOCK); },
  });
  if (lang !== 'en') { page.sandbox.__lang = lang; page.run('I18n.setLanguage(__lang)'); }
  const doc = page.document;
  const { Event } = page.dom.classes;
  const agents = () => doc.querySelector('[data-spage="agents"]');
  const all = (id, root = doc) => Array.from(root.querySelectorAll(`[data-testid="accounts-v2-${id}"]`));
  const must = (el, what) => { assert.equal(isShown(el), true, `${what} is shown`); return el; };
  const s = {
    engine, page, clock, settle, deferred,
    tabs: () => Array.from(agents().querySelectorAll('[role="tablist"] [role="tab"]')),
    async openTab(id) { must(doc.getElementById(`agents-tab-${id}`), `the tab ${id}`).click(); await settle(30); },
    shown: (id) => all(id).some(isShown),
    part: (id) => must(all(id).find(isShown), `accounts-v2-${id}`),
    said: (id) => wordsOf(s.part(id)),
    banner: () => s.part('exclusive-banner'),
    hasBanner: () => s.shown('exclusive-banner'),
    rows: () => all('dist-row').filter(isShown),
    ids: () => s.rows().map((el) => el.dataset.accountId),
    row: (id) => must(s.rows().find((el) => el.dataset.accountId === id), `the row of ${id}`),
    accountRow: (id) => must(all('row').filter(isShown).find((el) => el.dataset.accountId === id), `the account row of ${id}`),
    control: (what, id) => must(all(`dist-${what}`, s.row(id))[0], `${what} of ${id}`),
    radios: (id) => Array.from(s.part(id).querySelectorAll('input[type="radio"]')),
    radio: (id, value) => { const el = s.radios(id).find((r) => r.value === value); assert.equal(!!el, true, `the option ${value}`); return el; },
    async click(el) { el.click(); await settle(30); },
    async choose(select, value) { select.focus(); select.value = value; select.dispatchEvent(new Event('change', { bubbles: true, cancelable: true })); await settle(30); },
    // what the page says on a refusal: the banner, the notice and any alert of the section
    // the refusal notice alone (accounts-v2-notice or an alert), never the banner nor what it holds
    notice: () => Array.from(agents().querySelectorAll('[data-testid="accounts-v2-notice"], [role="alert"]'))
      .filter((el) => isShown(el) && !el.closest('[data-testid="accounts-v2-exclusive-banner"]') && !el.querySelector('[data-testid="accounts-v2-exclusive-banner"]'))
      .map(wordsOf).join(' '),
    told: () => Array.from(agents().querySelectorAll('[data-testid="accounts-v2-exclusive-banner"], [data-testid="accounts-v2-notice"], [role="alert"]')).filter(isShown).map(wordsOf).join(' '),
    // every save of Distribution asked for
    sent: () => page.calls.filter(([name]) => ['saveAccountDistribution', 'setAccountLimits'].includes(name)).map(([name, args]) => asArgs(name, args)),
    ends: () => page.callsTo('endExclusiveUse').map((args) => asArgs('endExclusiveUse', args)),
    lists: () => page.callsTo('listAccounts').length,
    // [aria-disabled, disabled, described by the banner's reason]
    lockOf(el) {
      const why = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean).map((id) => doc.getElementById(id)).filter(Boolean);
      const byBanner = why.some((x) => !!x.closest('[data-testid="accounts-v2-exclusive-banner"]') || /exclusive use/i.test(wordsOf(x)));
      return [el.getAttribute('aria-disabled'), el.hasAttribute('disabled'), byBanner];
    },
    async openLimits(id) {
      const button = s.control('limits', id);
      button.focus();
      await s.click(button);
      const dialog = must(s.part('limits-form').closest('[role="dialog"]'), 'the limits dialog');
      return { dialog, field: (what) => must(all(`limits-${what}`, dialog)[0], `the field ${what}`), save: () => s.click(must(all('limits-save', dialog)[0], 'Save')) };
    },
  };
  page.sandbox.Settings.open('agents', {});
  await settle(30);
  if (tab !== 'accounts') await s.openTab(tab);
  return s;
}

const LOCKED = ['true', false, true];

// ---- The banner -----------------------------------------------------------------------------------------------------

for (const tab of ['accounts', 'distribution']) {
  test(`#928 during exclusive use the ${tab} tab shows the banner with the account's name`, async () => {
    const s = await open(ABC, { exclusive: exclusiveOn('b'), tab });
    assert.match(s.said('exclusive-banner'), /Account b\b/);
  });
}

test('#928 the banner says the end in the workspace\'s time zone with its name', async () => {
  const s = await open(ABC, { exclusive: exclusiveOn('b') });
  assert.match(s.said('exclusive-banner'), /17:00/);
  assert.match(s.said('exclusive-banner'), /America\/Sao_Paulo|São Paulo|Sao Paulo/);
});

test('#928 an exclusive use with no end says "no end"', async () => {
  const s = await open(ABC, { exclusive: exclusiveOn('b', null) });
  assert.match(s.said('exclusive-banner'), /no end/i);
  assert.doesNotMatch(s.said('exclusive-banner'), /\d{1,2}:\d{2}/);
});

test('#928 the banner says the strategy is suspended and offers Return to distribution', async () => {
  const s = await open(ABC, { exclusive: exclusiveOn('b') });
  assert.match(s.said('exclusive-banner'), /priority/i);
  assert.match(s.said('exclusive-banner'), /suspend/i);
  assert.match(textOf(s.part('exclusive-banner-end')), /return to distribution/i);
});

test('#928 guard: without exclusive use there is no banner, no End and nothing is locked', async () => {
  const s = await open(ABC);
  assert.deepEqual([s.hasBanner(), s.shown('row-end-exclusive'), s.part('dist-reserve').getAttribute('aria-disabled') === 'true', s.shown('dist-next')], [false, false, false, true]);
  await s.click(s.part('dist-reserve'));
  assert.deepEqual([s.sent().length, s.engine.distribution.reserve], [1, true]);
});

// ---- Ending it ----------------------------------------------------------------------------------------------------------

test('#928 only the row of the account in exclusive use offers End', async () => {
  const s = await open(ABC, { exclusive: exclusiveOn('b'), tab: 'accounts' });
  assert.deepEqual(['a', 'b', 'c'].map((id) => endsIn(s, id).length), [0, 1, 0]);
});
// the End buttons of an account's row
const endsIn = (s, id) => Array.from(s.accountRow(id).querySelectorAll('[data-testid="accounts-v2-row-end-exclusive"]')).filter(isShown);

for (const [what, tab, button] of /** @type {[string, string, (s: any) => any][]} */ ([
  ['Return to distribution', 'distribution', (s) => s.part('exclusive-banner-end')],
  ['End on the row', 'accounts', (s) => endsIn(s, 'b')[0]],
])) {
  test(`#928 ${what} ends exclusive use on the current revision, and the banner goes`, async () => {
    const s = await open(ABC, { exclusive: exclusiveOn('b'), tab });
    await s.engine.elsewhere(() => {}); // another change: the revision is now 2
    const el = button(s);
    assert.equal(!!el, true, what);
    await s.click(el);
    assert.deepEqual([s.ends(), s.hasBanner()], [[{ revision: 2 }], false]);
  });
}

test('#928 Return clicked twice while the end is saved is sent once', async () => {
  const s = await open(ABC, { exclusive: exclusiveOn('b') });
  const pending = s.deferred();
  s.engine.end = () => pending.promise;
  const end = s.part('exclusive-banner-end');
  await s.click(end);
  await s.click(end);
  assert.equal(s.ends().length, 1);
  pending.resolve(null);
  await s.settle(30);
});

test('#928 a refused end is said, and the banner stays', async () => {
  const s = await open(ABC, { exclusive: exclusiveOn('b') });
  await s.engine.elsewhere(() => {}, { quiet: true }); // the event of another window has not arrived
  await s.click(s.part('exclusive-banner-end'));
  assert.match(s.told(), /changed/i);
  assert.deepEqual([s.ends().length, s.hasBanner()], [1, true]);
});

// ---- Distribution read-only ------------------------------------------------------------------------------------------------

test('#928 during exclusive use the strategy, the threshold, the reserve and the policy are aria-disabled with the banner\'s reason', async () => {
  const s = await open(ABC, { exclusive: exclusiveOn('b') });
  const controls = [s.radio('dist-strategy', 'priority'), s.part('dist-threshold'), s.part('dist-reserve'), ...s.radios('dist-policy')];
  assert.deepEqual(controls.map(s.lockOf), controls.map(() => LOCKED));
});

test('#928 during exclusive use the order arrows and each account\'s threshold are aria-disabled with the banner\'s reason', async () => {
  const s = await open(ABC, { exclusive: exclusiveOn('b') });
  const controls = s.ids().flatMap((id) => [s.control('up', id), s.control('down', id), s.control('account-threshold', id)]);
  assert.deepEqual(controls.map(s.lockOf), controls.map(() => LOCKED));
});

test('#928 during exclusive use a change of Distribution sends nothing', async () => {
  const s = await open(ABC, { exclusive: exclusiveOn('b') });
  await s.choose(s.part('dist-threshold'), '60');
  await s.click(s.part('dist-reserve'));
  await s.click(s.radio('dist-policy', 'subscriptions-only'));
  await s.click(s.control('down', 'a'));
  await s.choose(s.control('account-threshold', 'c'), '70');
  assert.deepEqual([s.sent().length, s.engine.distribution.threshold, s.engine.distribution.reserve, s.ids()], [0, 90, false, ['a', 'b', 'c']]);
});

for (const [kind, account, fields] of /** @type {[string, any, string[]][]} */ ([['prepaid', PREPAID, ['min-balance']], ['postpaid', POSTPAID, ['daily', 'weekly', 'monthly']]])) {
  test(`#928 during exclusive use the limits dialog of a ${kind} account is read-only and saves nothing`, async () => {
    const s = await open([account, subscription('b')], { exclusive: exclusiveOn('b') });
    const d = await s.openLimits(kind);
    assert.deepEqual(fields.map((what) => s.lockOf(d.field(what))), fields.map(() => LOCKED));
    s.page.dom.type(d.field(fields[0]), '9');
    await d.save();
    assert.equal(s.page.callsTo('setAccountLimits').length, 0);
  });
}

test('#928 during exclusive use the next run\'s card is hidden', async () => {
  const s = await open(ABC, { exclusive: exclusiveOn('b') });
  assert.deepEqual([s.hasBanner(), s.shown('dist-next')], [true, false]);
});

test('#928 guard: during exclusive use Update balance stays enabled', async () => {
  const s = await open([PREPAID, subscription('b')], { exclusive: exclusiveOn('prepaid'), tab: 'accounts' });
  await s.click(s.accountRow('prepaid').querySelector('[data-testid="accounts-v2-usage-toggle"]'));
  const update = s.part('balance-update');
  assert.equal(update.getAttribute('aria-disabled') === 'true' || update.hasAttribute('disabled'), false);
});

// ---- Two windows and a stale page ------------------------------------------------------------------------------------------

test('#928 exclusive use started in another window shows the banner and locks Distribution without a reload', async () => {
  const s = await open(ABC);
  await s.engine.elsewhere(() => { s.engine.exclusive = exclusiveOn('c'); });
  assert.match(s.said('exclusive-banner'), /Account c\b/);
  assert.deepEqual(s.lockOf(s.part('dist-reserve')), LOCKED);
});

// The refusals are checked in the refusal notice: the banner drawn after the list is read again does not count
test('#928 a save from a window whose list is stale is refused as changed, then the page shows the banner and the lock', async () => {
  const s = await open(ABC);
  // the start in another window moved the revision on, and its event has not arrived (the service checks the revision first)
  await s.engine.elsewhere(() => { s.engine.exclusive = exclusiveOn('c'); }, { quiet: true });
  await s.click(s.part('dist-reserve'));
  await s.settle(30);
  assert.match(s.notice(), /changed/i);
  assert.deepEqual([s.hasBanner(), s.lockOf(s.part('dist-reserve'))], [true, LOCKED]);
});

test('#928 a save the service refuses for exclusive use shows that refusal, then the banner and the lock', async () => {
  const s = await open(ABC);
  // exclusive use began on the revision the page holds (the page was not told): the service answers exclusive-use
  s.engine.exclusive = exclusiveOn('c');
  await s.click(s.part('dist-reserve'));
  await s.settle(30);
  // settings.accounts_v2.dist.refused.exclusive-use
  assert.match(s.notice(), /cannot change during exclusive use/i);
  assert.deepEqual([s.hasBanner(), s.lockOf(s.part('dist-reserve'))], [true, LOCKED]);
});

// Limits edited in a dialog opened before another window started exclusive use: nothing is saved, and when the save
// was sent, its refusal is said (in the dialog or above the tab); the page then shows the banner
const limitsOf = (s, id) => s.engine.accounts.find((a) => a.id === id).limits;
const saidAround = (s, dialog) => `${dialog.isConnected ? wordsOf(dialog) : ''} ${s.told()}`;

test('#928 limits edited before another window starts exclusive use are not saved, and the page shows the banner', async () => {
  const s = await open([PREPAID, subscription('b')]);
  const d = await s.openLimits('prepaid');
  s.page.dom.type(d.field('min-balance'), '9');
  await s.engine.elsewhere(() => { s.engine.exclusive = exclusiveOn('b'); });
  const save = Array.from(d.dialog.querySelectorAll('[data-testid="accounts-v2-limits-save"]')).find(isShown);
  if (isShown(d.dialog) && save) await s.click(save);
  await s.settle(30);
  const sent = s.page.callsTo('setAccountLimits').length;
  assert.deepEqual([limitsOf(s, 'prepaid'), s.hasBanner()], [{ minBalanceUsd: 5 }, true]);
  if (sent) assert.match(saidAround(s, d.dialog), /changed|exclusive use/i);
});

// While it lasts the dialog shows the limits in force, not the draft, and the draft comes back once exclusive use ends
test('#928 limits edited before another window starts exclusive use show the saved value during it and the draft after it', async () => {
  const s = await open([PREPAID, subscription('b')]);
  const d = await s.openLimits('prepaid');
  const saved = d.field('min-balance').value;
  s.page.dom.type(d.field('min-balance'), '9');
  await s.engine.elsewhere(() => { s.engine.exclusive = exclusiveOn('b'); });
  const during = [isShown(d.dialog), d.field('min-balance').value, s.hasBanner()];
  await s.engine.elsewhere(() => { s.engine.exclusive = null; });
  const after = [isShown(d.dialog), d.field('min-balance').value, s.hasBanner()];
  assert.equal(saved === '9', false, 'the saved value is not the draft');
  assert.deepEqual({ during, after, limits: limitsOf(s, 'prepaid'), sent: s.page.callsTo('setAccountLimits').length },
    { during: [true, saved, true], after: [true, '9', false], limits: { minBalanceUsd: 5 }, sent: 0 });
});

test('#928 limits edited before a start whose event has not arrived are refused as changed, not saved', async () => {
  const s = await open([PREPAID, subscription('b')]);
  const d = await s.openLimits('prepaid');
  s.page.dom.type(d.field('min-balance'), '9');
  await s.engine.elsewhere(() => { s.engine.exclusive = exclusiveOn('b'); }, { quiet: true });
  await d.save();
  await s.settle(30);
  assert.match(saidAround(s, d.dialog), /changed/i);
  assert.deepEqual([s.page.callsTo('setAccountLimits').length, limitsOf(s, 'prepaid'), s.hasBanner()], [1, { minBalanceUsd: 5 }, true]);
});

// ---- The end reached -----------------------------------------------------------------------------------------------------------

test('#928 when the end passes the page reads the list again and draws what it says', async () => {
  const s = await open(ABC, { exclusive: exclusiveOn('b', new Date(Date.now() + 30000).toISOString()) });
  assert.equal(s.hasBanner(), true, 'the banner before the end');
  const before = s.lists();
  s.engine.exclusive = null; // the engine ended it, with no event
  s.clock.advance(35000);
  await s.settle(30);
  assert.deepEqual([s.lists() > before, s.hasBanner()], [true, false]);
});

test('#928 when the end passes but the list still says exclusive use, the banner stays: the page never decides from its clock', async () => {
  const s = await open(ABC, { exclusive: exclusiveOn('b', new Date(Date.now() + 30000).toISOString()) });
  const before = s.lists();
  s.clock.advance(35000);
  await s.settle(30);
  assert.deepEqual([s.lists() > before, s.hasBanner(), s.lockOf(s.part('dist-reserve'))], [true, true, LOCKED]);
});

// ---- Loading and language ------------------------------------------------------------------------------------------------------------

for (const app of ['desktop', 'web']) {
  test(`#928 ${app}'s index.html loads settings-accounts-exclusive-banner.js`, () => {
    const html = fs.readFileSync(path.join(REPO, 'apps', app, 'renderer', 'index.html'), 'utf8');
    assert.equal(html.includes('views/settings/settings-accounts-exclusive-banner.js"'), true);
  });
}

const ENGLISH = /settings\.accounts|\b(account|distribution|end|exclusive|no end|priority|return|strategy|suspended|the|until|use)\b/i;

test('#928 in Brazilian Portuguese the banner and the row\'s End have no English word', async () => {
  const s = await open(ABC.map((a) => ({ ...a, name: 'Equipe' })), { exclusive: exclusiveOn('b', null), lang: 'pt-BR', tab: 'accounts' });
  const banner = s.banner();
  const texts = [wordsOf(banner), textOf(endsIn(s, 'b')[0]), ...Array.from(banner.querySelectorAll('[aria-label], [title]')).flatMap((el) => [el.getAttribute('aria-label') || '', el.getAttribute('title') || ''])];
  for (const text of texts.filter(Boolean)) assert.doesNotMatch(text, ENGLISH);
});

// The refusals of a save are said in the page's language, never with the service's own (English) words
for (const [what, startElsewhere] of /** @type {[string, (s: any) => Promise<void>][]} */ ([
  ['the accounts changed', (s) => s.engine.elsewhere(() => { s.engine.exclusive = exclusiveOn('c'); }, { quiet: true })],
  ['exclusive use', async (s) => { s.engine.exclusive = exclusiveOn('c'); }],
])) {
  test(`#928 in Brazilian Portuguese the refusal of a save because ${what} has no English word`, async () => {
    const s = await open(ABC.map((a) => ({ ...a, name: 'Equipe' })), { lang: 'pt-BR' });
    await startElsewhere(s);
    await s.click(s.part('dist-reserve'));
    await s.settle(30);
    const said = s.notice();
    assert.notEqual(said, '', 'the refusal is said');
    assert.doesNotMatch(said, ENGLISH);
  });
}
