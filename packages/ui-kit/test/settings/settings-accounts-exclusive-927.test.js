// #927 acceptance (written before the code): "Use only this account" in a row's ⋯ menu of Settings › Agents and accounts,
// and its dialog (packages/ui-kit/views/settings/settings-accounts-exclusive.js, loaded before settings-accounts-actions.js
// by both index.html). Seam: the whole page in a small real DOM (agent-chat-page-harness.js, loaded inside each test, so a
// missing piece fails each test on its own), used as a person does, on a fake engine that answers accounts:exclusiveOptions
// (api.exclusiveUseOptions), accounts:startExclusiveUse (api.startExclusiveUse), refuses an old revision and tells every
// saved change (accounts:changed), as the real one does (packages/engine/service/channels/accounts.js).
// The contract this file pins (names the issue leaves open are assumptions; the developer implements them):
// - data-testid accounts-v2-menu-exclusive: the menu entry, before accounts-v2-menu-rename and -remove. A refused entry is
//   aria-disabled="true" (the app's Menu `disabledReason`), its reason in its title (or aria-describedby).
// - data-testid accounts-v2-exclusive-dialog: the dialog itself, role="dialog", opened with the kit's Dialog (focus trap,
//   Escape) as Rename is. Inside it:
//   accounts-v2-exclusive-duration-<id>  one per duration (window-renewal, five-hours, midnight, until-turned-off), the
//                                        option holding its input[type=radio][value=<id>] (in a role="radiogroup") and its
//                                        end in the workspace's time zone with the zone's name; an unavailable one is
//                                        disabled or aria-disabled, with its reason in the option
//   accounts-v2-exclusive-waiting        what will wait (agent, provider, run title), or a line saying nothing will
//   accounts-v2-exclusive-charges        the input[type=checkbox] of an API account's charges, above Start
//   accounts-v2-exclusive-start          the main action; disabled or aria-disabled until the charges are accepted
//   accounts-v2-exclusive-refusal        a start refused, or the reason a blocked account cannot start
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

// ---- The accounts -------------------------------------------------------------------------------------------

const UNKNOWN = { usedPercent: null, leftPercent: null, source: 'unknown', tokens: null, readAt: null, start: null, end: null, noLimit: false, models: null, complete: true, outdated: false };
const NO_USE = { usd: 0, tokens: { input: 0, output: 0, cache: 0, total: 0 }, complete: true, estimated: false, models: [], tokensComplete: true };
const account = (id, fields = {}) => ({
  id, name: `Account ${id}`, provider: 'claude', type: 'subscription', dir: null, state: 'connected', available: true, reasons: [], limits: {}, today: NO_USE,
  windows: { 'five-hour': UNKNOWN, weekly: UNKNOWN }, ...fields,
});
const held = (state, ...reasons) => ({ state, available: false, reasons });
const PAUSED = held('paused', 'paused');
const SIGNED_OUT = held('session-expired', 'sign-in-again');
const period = (name, capUsd) => ({ period: name, usd: 3, capUsd, leftUsd: capUsd - 3, resetsAt: '2030-01-11T03:00:00.000Z', source: 'official', complete: true });
const API = {
  type: 'api', windows: undefined, limits: { minBalanceUsd: 5, dailyUsd: 20, monthlyUsd: 1200 },
  balance: { usd: 47.8, minUsd: 5, source: 'estimate', complete: true }, periods: [period('day', 20), period('month', 1200)],
};

// ---- What accounts:exclusiveOptions answers -----------------------------------------------------------------------

const DURATIONS = ['window-renewal', 'five-hours', 'midnight', 'until-turned-off'];
// 16:20, 17:00 and 00:00 in America/Sao_Paulo
const UNTIL = { 'window-renewal': '2030-01-10T19:20:00.000Z', 'five-hours': '2030-01-10T20:00:00.000Z', midnight: '2030-01-11T03:00:00.000Z', 'until-turned-off': null };
const WAITING = [
  { agent: 'Developer', provider: 'codex', run: { id: 'r1', title: 'Fix the login page' } },
  { agent: 'Reviewer', provider: 'grok', run: { title: 'Translate the README' } },
];
const options = (more = {}) => ({
  ok: true, durations: DURATIONS.map((id) => ({ id, available: true, until: UNTIL[id] })), blocked: null, needsConfirmation: false, waiting: WAITING, ...more,
});
const RAW = 'Raw words of the service.';
const refusal = (reason, more = {}) => ({ ok: false, reason, message: RAW, ...more });

// ---- The page -----------------------------------------------------------------------------------------------

const isShown = (el) => !!el && el.isConnected && !el.closest('.hidden, [hidden]');
const isOff = (el) => !!el.disabled || el.getAttribute('aria-disabled') === 'true';
const plain = (value) => JSON.parse(JSON.stringify(value));
// the text with a space between two elements, which a person sees apart
const wordsOf = (el) => (el.childNodes.length ? Array.from(el.childNodes).map(wordsOf).join(' ') : el.textContent || '').replace(/\s+/g, ' ').trim();

async function open(accounts = [account('one'), account('two')], { answer = options(), lang = 'en' } = {}) {
  const { loadPage, settle } = harness();
  let page;
  const emit = (name, payload) => { for (const fn of page.handlers[name] || []) fn(payload); };
  const engine = {
    accounts: accounts.map((a, position) => ({ ...a, position })),
    revision: 1,
    exclusive: null,
    options: answer, // what accounts:exclusiveOptions answers: an answer, or a function
    start: null, // replaces what a start does: an answer, or a function
  };
  const saved = { setupDone: true, accountsV2: true, timeZone: 'America/Sao_Paulo' };
  page = await loadPage({
    api: {
      getSettings: async () => structuredClone(saved),
      setSettings: async () => structuredClone(saved),
      accountStatus: async () => ({ signedIn: true, loginCommand: null }),
      listAccounts: async () => plain({
        ok: true, revision: engine.revision, exclusiveUse: engine.exclusive, waiting: [], connectionTypes: [], recordedSince: null,
        distribution: { strategy: 'priority', strategyInForce: 'priority', threshold: 90, reserve: false, policy: 'subscriptions-and-api', order: engine.accounts.map((a) => a.id) },
        accounts: engine.accounts,
      }),
      nextRunAccount: async () => ({ ok: true, next: null }),
      exclusiveUseOptions: async () => plain(typeof engine.options === 'function' ? await engine.options() : engine.options),
      startExclusiveUse: async (revision, accountId, duration = 'five-hours') => {
        const own = typeof engine.start === 'function' ? await engine.start() : engine.start;
        if (own) return plain(own);
        if (revision !== engine.revision) return refusal('stale-revision');
        engine.exclusive = { accountId, since: '2030-01-10T15:00:00.000Z', until: UNTIL[duration] ?? null };
        engine.revision += 1;
        emit('onAccountsChanged', {});
        return { ok: true, revision: engine.revision, waiting: WAITING };
      },
    },
  });
  if (lang !== 'en') { page.sandbox.__lang = lang; page.run('I18n.setLanguage(__lang)'); }
  const doc = page.document;
  const nameOf = (el) => el.getAttribute('aria-label') || textOf(el);
  const must = (el, what) => { assert.equal(isShown(el), true, `${what} is shown`); return el; };
  const rows = () => Array.from(doc.querySelectorAll('[data-testid="accounts-v2-row"]')).filter(isShown);
  const active = () => (doc.activeElement?.isConnected ? doc.activeElement : null);
  const testid = (id, root = doc) => Array.from(root.querySelectorAll(`[data-testid="${id}"]`)).find(isShown) ?? null;
  const s = {
    engine, page, nameOf,
    settle, emit,
    row: (id) => must(rows().find((el) => el.dataset.accountId === id), `the row of ${id}`),
    state: (id) => textOf(s.row(id).querySelector('[data-testid="accounts-v2-state"]')),
    more: (id) => must(s.row(id).querySelector('[data-testid="accounts-v2-more"]'), `the menu button of ${id}`),
    async click(el) { el.click(); await settle(30); },
    // a key on what has the focus; Enter and Space click a button, as a browser does
    async key(key, extra = {}) {
      const el = must(active(), 'the focused control');
      const event = page.dom.keydown(el, key, extra);
      if (!event.defaultPrevented && el.localName === 'button' && ['Enter', ' '].includes(key)) el.click();
      await settle(30);
    },
    menu: () => Array.from(doc.querySelectorAll('[role="menu"]')).find(isShown) ?? null,
    entries: () => Array.from(must(s.menu(), 'the menu').querySelectorAll('[role="menuitem"]')),
    entry: () => must(testid('accounts-v2-menu-exclusive', s.menu()), 'the entry Use only this account'),
    async openMenu(id) { s.more(id).focus(); await s.click(s.more(id)); return must(s.menu(), 'the menu'); },
    dialog: () => testid('accounts-v2-exclusive-dialog'),
    isOpen: () => !!s.dialog(),
    // the dialog of the account, opened from its menu
    async openDialog(id = 'one') {
      await s.openMenu(id);
      await s.click(s.entry());
      return must(s.dialog(), 'the dialog');
    },
    part: (id) => must(testid(`accounts-v2-exclusive-${id}`, must(s.dialog(), 'the dialog')), `accounts-v2-exclusive-${id}`),
    has: (id) => !!s.dialog() && !!testid(`accounts-v2-exclusive-${id}`, s.dialog()),
    said: (id) => wordsOf(s.part(id)),
    text: () => wordsOf(must(s.dialog(), 'the dialog')),
    radios: () => Array.from(s.dialog().querySelectorAll('input[type="radio"]')),
    radio: (id) => { const el = s.radios().find((r) => r.value === id); assert.equal(!!el, true, `the duration ${id}`); return el; },
    option: (id) => wordsOf(s.part(`duration-${id}`)),
    start: () => s.part('start'),
    // the requests of a start, each argument under the name the contract gives it
    sent() {
      const { params } = CONTRACT.entries.find((c) => c.method === 'startExclusiveUse');
      return page.callsTo('startExclusiveUse').map((args) => plain(Object.fromEntries(args.map((value, i) => [params[i] ?? `extra-${i}`, value]).filter(([, v]) => v !== undefined))));
    },
    lists: () => page.callsTo('listAccounts').length,
    focusIn: () => !!active() && s.dialog()?.contains(active()) === true,
  };
  page.sandbox.Settings.open('agents', {});
  await settle(30);
  return s;
}

// ---- The menu entry -----------------------------------------------------------------------------------------------

test('#927 the ⋯ menu has Use only this account first, before Rename and Remove', async () => {
  const s = await open();
  await s.openMenu('one');
  assert.deepEqual(s.entries().map((el) => el.dataset.testid), ['accounts-v2-menu-exclusive', 'accounts-v2-menu-rename', 'accounts-v2-menu-remove']);
  assert.equal(s.nameOf(s.entries()[0]), 'Use only this account');
});

for (const [what, fields, words] of /** @type {[string, any, RegExp][]} */ ([
  ['paused', PAUSED, /paus|resume/i],
  ['signed out', SIGNED_OUT, /sign(ed)?[- ]?(in|out)|session/i],
])) {
  test(`#927 the entry of a ${what} account is refused with its reason, and opens nothing`, async () => {
    const s = await open([account('one', fields), account('two')]);
    await s.openMenu('one');
    const entry = s.entry();
    const why = [entry.getAttribute('title') || '', ...(entry.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean).map((id) => textOf(s.page.document.getElementById(id)))].join(' ');
    assert.equal(entry.getAttribute('aria-disabled'), 'true');
    assert.match(why, words);
    await s.click(entry);
    assert.deepEqual([s.isOpen(), s.page.callsTo('exclusiveUseOptions').length], [false, 0]);
  });
}

test('#927 the entry asks the service for the options of its account', async () => {
  const s = await open();
  await s.openDialog('two');
  assert.deepEqual(s.page.callsTo('exclusiveUseOptions').map(plain), [['two']]);
  assert.equal(s.dialog().getAttribute('role') === 'dialog' || !!s.dialog().closest('[role="dialog"]'), true, 'it is a dialog');
});

// ---- The durations -----------------------------------------------------------------------------------------------------

test('#927 the four durations are a radio group in the service\'s order, with Five hours selected', async () => {
  const s = await open();
  await s.openDialog();
  assert.deepEqual(s.radios().map((r) => [r.value, r.checked]), [['window-renewal', false], ['five-hours', true], ['midnight', false], ['until-turned-off', false]]);
  assert.equal(!!s.radios()[0].closest('[role="radiogroup"]') || s.radios().every((r) => r.name && r.name === s.radios()[0].name), true, 'one group');
});

test('#927 each duration with an end says it in the workspace\'s time zone, with the zone\'s name', async () => {
  const s = await open();
  await s.openDialog();
  const ends = /** @type {[string, RegExp][]} */ ([['window-renewal', /16:20/], ['five-hours', /17:00/], ['midnight', /00:00/]]);
  assert.deepEqual(ends.map(([id, time]) => time.test(s.option(id))), [true, true, true]);
  assert.match(s.text(), /America\/Sao_Paulo|São Paulo|Sao Paulo/);
});

test('#927 Until turned off has no end time', async () => {
  const s = await open();
  await s.openDialog();
  assert.doesNotMatch(s.option('until-turned-off'), /\d{1,2}:\d{2}/);
});

test('#927 a duration the service says is not available is refused with its reason', async () => {
  const durations = DURATIONS.map((id) => ({ id, available: id !== 'window-renewal', until: id === 'window-renewal' ? null : UNTIL[id] }));
  const s = await open(undefined, { answer: options({ durations }) });
  await s.openDialog();
  assert.deepEqual(s.radios().map(isOff), [true, false, false, false]);
  assert.match(s.option('window-renewal'), /not (available|known)|unavailable|unknown/i);
});

test('#927 Start sends the chosen duration on the revision of the list on screen', async () => {
  const s = await open();
  s.engine.revision = 4;
  s.page.sandbox.SettingsAccountsV2.refresh();
  await s.settle(30);
  await s.openDialog();
  await s.click(s.radio('midnight'));
  await s.click(s.start());
  const [sent] = s.sent();
  assert.deepEqual([s.sent().length, sent.revision, sent.accountId, sent.duration], [1, 4, 'one', 'midnight']);
});

// ---- What will wait ---------------------------------------------------------------------------------------------------------

test('#927 the dialog lists what will wait: the agent, its provider and its run', async () => {
  const s = await open();
  await s.openDialog();
  const waiting = s.said('waiting');
  for (const words of [/Developer/, /codex/i, /Fix the login page/, /Reviewer/, /grok/i, /Translate the README/]) assert.match(waiting, words);
});

test('#927 with nothing to wait the dialog says so in one line', async () => {
  const s = await open(undefined, { answer: options({ waiting: [] }) });
  await s.openDialog();
  assert.match(s.said('waiting'), /\b(no|none|nothing)\b/i);
  assert.doesNotMatch(s.said('waiting'), /Developer|Reviewer/);
});

test('#927 the dialog says the runs in progress finish on their own account', async () => {
  const s = await open();
  await s.openDialog();
  assert.match(s.text(), /in progress/i);
  assert.match(s.text(), /finish/i);
});

// ---- The charges of an API account -------------------------------------------------------------------------------------------

async function openApi() {
  const s = await open([account('key', API), account('two')], { answer: options({ needsConfirmation: true }) });
  await s.openDialog('key');
  return s;
}

test('#927 an API account asks to accept the charges with a box not ticked, above Start', async () => {
  const s = await openApi();
  const box = s.part('charges');
  const order = Array.from(s.dialog().querySelectorAll('*'));
  assert.deepEqual([box.localName, box.type, box.checked, order.indexOf(box) < order.indexOf(s.start())], ['input', 'checkbox', false, true]);
});

test('#927 the charges say the minimum balance and the caps of the account', async () => {
  const s = await openApi();
  for (const amount of [/\b5\.00\b/, /\b20\.00\b/, /1,?200\.00/]) assert.match(s.text(), amount);
});

test('#927 Start is refused until the charges are accepted, then sends confirmCharges', async () => {
  const s = await openApi();
  assert.equal(isOff(s.start()), true, 'Start before the box is ticked');
  await s.click(s.start());
  assert.equal(s.sent().length, 0);
  await s.click(s.part('charges'));
  assert.equal(isOff(s.start()), false, 'Start once the box is ticked');
  await s.click(s.start());
  assert.deepEqual(s.sent().map((r) => [r.accountId, r.confirmCharges]), [['key', true]]);
});

test('#927 a subscription has no box and accepts no charges', async () => {
  const s = await open();
  await s.openDialog();
  assert.equal(s.has('charges'), false);
  await s.click(s.start());
  assert.deepEqual(s.sent().map((r) => r.confirmCharges === true), [false]);
});

test('#927 an account the policy blocks shows the reason and has no Start', async () => {
  const message = 'The Subscriptions only policy does not allow an API account in exclusive use.';
  const s = await open([account('key', API), account('two')], { answer: options({ needsConfirmation: true, blocked: { reason: 'policy-forbids-api', message } }) });
  await s.openDialog('key');
  assert.match(s.text(), /subscriptions only/i);
  const starts = Array.from(s.dialog().querySelectorAll('button')).filter(isShown).filter((b) => b.dataset.testid === 'accounts-v2-exclusive-start' || /^start\b/i.test(s.nameOf(b)));
  assert.deepEqual([starts.length, s.sent().length], [0, 0]);
});

test('#927 an API account the policy blocks has no charges box to tick', async () => {
  const message = 'The Subscriptions only policy does not allow an API account in exclusive use.';
  const s = await open([account('key', API), account('two')], { answer: options({ needsConfirmation: true, blocked: { reason: 'policy-forbids-api', message } }) });
  await s.openDialog('key');
  const boxes = Array.from(s.dialog().querySelectorAll('input[type="checkbox"]')).filter(isShown);
  assert.deepEqual([s.has('charges'), boxes.length], [false, 0]);
});

test('#927 limits changed in another window while the charges are asked show the new minimum and caps', async () => {
  const s = await openApi();
  const key = s.engine.accounts.find((a) => a.id === 'key');
  key.balance = { ...key.balance, minUsd: 8 };
  key.limits = { minBalanceUsd: 8, dailyUsd: 30, monthlyUsd: 1500 };
  key.periods = [period('day', 30), period('month', 1500)];
  s.engine.revision += 1;
  s.emit('onAccountsChanged', {});
  await s.settle(60);
  for (const amount of [/\b8\.00\b/, /\b30\.00\b/, /1,?500\.00/]) assert.match(s.text(), amount);
  for (const old of [/\b20\.00\b/, /1,?200\.00/]) assert.doesNotMatch(s.text(), old);
});

test('#927 while a start is on its way Start is refused and a second click sends nothing', async () => {
  const s = await open();
  let answer;
  s.engine.start = () => new Promise((resolve) => { answer = resolve; });
  await s.openDialog();
  await s.click(s.start());
  assert.equal(isOff(s.start()), true, 'Start while the first start is on its way');
  await s.click(s.start());
  assert.equal(s.sent().length, 1);
  answer({ ok: false, reason: 'cannot-start-exclusive', message: RAW });
  await s.settle(60);
  assert.deepEqual([s.isOpen(), s.sent().length], [true, 1]);
});

// ---- The answer of a start -----------------------------------------------------------------------------------------------------

test('#927 a start that works closes the dialog, reads the list again and the row says Exclusive use', async () => {
  const s = await open();
  await s.openDialog();
  const before = s.lists();
  await s.click(s.start());
  assert.deepEqual([s.isOpen(), s.lists() > before, s.state('one'), s.state('two')], [false, true, 'Exclusive use', 'Connected']);
});

test('#927 a refused start is said in the dialog, which stays open, and is not sent again', async () => {
  const s = await open();
  s.engine.start = { ok: false, reason: 'cannot-start-exclusive', reasons: ['paused'], message: 'This account cannot start exclusive use: paused.' };
  await s.openDialog();
  await s.click(s.start());
  await s.settle(60);
  assert.match(s.said('refusal'), /paused/i);
  assert.deepEqual([s.isOpen(), s.sent().length], [true, 1]);
});

test('#927 a start on a stale revision says the accounts changed, reads them again and is not repeated by itself', async () => {
  const s = await open();
  await s.openDialog();
  s.engine.revision = 7; // changed in another window, whose event has not arrived
  const before = s.lists();
  await s.click(s.start());
  await s.settle(60);
  assert.match(s.said('refusal'), /changed/i);
  assert.deepEqual([s.sent().length, s.lists() > before], [1, true]);
});

// ---- Keyboard and focus -----------------------------------------------------------------------------------------------------------

test('#927 Escape closes the dialog without starting and gives the focus back to the ⋯ button', async () => {
  const s = await open();
  await s.openDialog();
  assert.equal(s.focusIn(), true, 'the focus is in the dialog');
  await s.key('Escape');
  const focused = s.page.document.activeElement;
  assert.deepEqual([s.isOpen(), s.sent().length, focused === s.more('one')], [false, 0, true]);
});

test('#927 Tab and Shift+Tab keep the focus inside the dialog', async () => {
  const s = await open();
  await s.openDialog();
  const focusable = Array.from(s.dialog().querySelectorAll('button, input, select, textarea, [tabindex]:not([tabindex="-1"])')).filter((el) => isShown(el) && !el.disabled);
  focusable.at(-1).focus();
  await s.key('Tab');
  const afterTab = s.focusIn();
  focusable[0].focus();
  await s.key('Tab', { shiftKey: true });
  assert.deepEqual([afterTab, s.focusIn()], [true, true]);
});

// ---- Loading and language ------------------------------------------------------------------------------------------------------------

for (const app of ['desktop', 'web']) {
  test(`#927 ${app}'s index.html loads settings-accounts-exclusive.js before settings-accounts-actions.js`, () => {
    const html = fs.readFileSync(path.join(REPO, 'apps', app, 'renderer', 'index.html'), 'utf8');
    const at = (name) => html.indexOf(`views/settings/${name}"`);
    assert.deepEqual([at('settings-accounts-exclusive.js') > -1, at('settings-accounts-exclusive.js') < at('settings-accounts-actions.js')], [true, true]);
  });
}

const ENGLISH = /settings\.accounts|\b(accept|account|balance|cancel|charges?|end|exclusive|finish|five|hours?|in progress|midnight|minimum|nothing|only|renewal|start|the|turned off|until|wait(ing|s)?|will)\b/i;

test('#927 in Brazilian Portuguese the menu entry and the dialog have no English word', async () => {
  const waiting = [{ agent: 'Desenvolvedor', provider: 'codex', run: { id: 'r1', title: 'Corrigir o login' } }];
  const s = await open([account('key', { ...API, name: 'Equipe' }), account('two', { name: 'Pessoal' })], { lang: 'pt-BR', answer: options({ needsConfirmation: true, waiting }) });
  await s.openMenu('key');
  const texts = [s.nameOf(s.entry())];
  await s.click(s.entry());
  texts.push(s.text());
  for (const el of Array.from(s.dialog().querySelectorAll('[aria-label], [title]'))) texts.push(el.getAttribute('aria-label') || '', el.getAttribute('title') || '');
  for (const text of texts.filter(Boolean)) assert.doesNotMatch(text, ENGLISH);
});

// The refusals are said in the page's language, never with the service's own (English) words (RAW, or the message below)
const BLOCKED = { reason: 'policy-forbids-api', message: 'The Subscriptions only policy does not allow an API account in exclusive use.' };
for (const [what, setUp, where] of /** @type {[string, (s: any) => void, string][]} */ ([
  ['a start on a stale revision', (s) => { s.engine.revision = 7; }, 'refusal'],
  ['a start the service refuses', (s) => { s.engine.start = refusal('cannot-start-exclusive', { reasons: ['paused'] }); }, 'refusal'],
])) {
  test(`#927 in Brazilian Portuguese ${what} is said with no English word`, async () => {
    const s = await open([account('one', { name: 'Equipe' }), account('two', { name: 'Pessoal' })], { lang: 'pt-BR' });
    await s.openDialog();
    setUp(s);
    await s.click(s.start());
    await s.settle(60);
    const said = s.said(where);
    assert.notEqual(said, '', 'the refusal is said');
    assert.doesNotMatch(said, ENGLISH);
  });
}

test('#927 in Brazilian Portuguese an API account the policy blocks is said with no English word', async () => {
  const s = await open([account('key', { ...API, name: 'Equipe' }), account('two', { name: 'Pessoal' })], { lang: 'pt-BR', answer: options({ needsConfirmation: true, blocked: BLOCKED }) });
  await s.openDialog('key');
  assert.match(s.text(), /Somente assinaturas/i);
  assert.doesNotMatch(s.text(), ENGLISH);
});
