// #920 acceptance (written before the code): adding an account, its sign-in and the confirmation of a type, in Settings ›
// Agents and accounts (packages/ui-kit/views/settings/settings-accounts-add.js). Seam: the whole page in a small real DOM
// (agent-chat-page-harness.js), the real terminal dock on a fake xterm, and fake answers of the engine.
// The contract this file pins (the names the issue leaves open are assumptions; the developer implements them):
// - listAccounts() also answers connectionTypes [{ provider, type, offered, reason }]. A choice not offered is absent or
//   disabled. addAccount and confirmAccountType take the parameters contract.json lists for them, in its order.
// - data-testid: accounts-v2-add (the header's button) and accounts-v2-empty-add; one form for both uses, accounts-v2-form,
//   with accounts-v2-form-provider, -type (subscription, api) and -billing (prepaid, postpaid; API only) as selects; -name,
//   -min-balance, -daily, -weekly, -monthly as text fields; -submit, -cancel, -refusal. To confirm a type it has neither
//   provider nor name. In the rows accounts-v2-sign-in and accounts-v2-confirm-type; accounts-v2-signing-in, the notice
//   while the terminal is open; accounts-v2-sign-in-error.
// - An invalid field has aria-invalid="true" and its reason in the elements of aria-describedby.
const test = require('node:test');
const assert = require('node:assert/strict');
const I18n = require('@craftorio/shared/i18n');
const CONTRACT = require('@craftorio/contract/contract.json');
const { textOf } = require('../mini-dom');
const { deferred, loadPage, settle } = require('../agent-chat-page-harness');

test.afterEach(() => I18n.setLanguage('en'));

// ---- What the engine answers --------------------------------------------------------------------------------

const UNKNOWN = { usedPercent: null, leftPercent: null, source: 'unknown', tokens: null, readAt: null, start: null, end: null, noLimit: false };
const NO_USE = { usd: 0, tokens: { input: 0, output: 0, cache: 0, total: 0 }, complete: true, estimated: false };
const account = (id, fields = {}) => ({
  id, name: `Account ${id}`, provider: 'claude', type: 'subscription', dir: null, state: 'connected', available: true, reasons: [], limits: {}, today: NO_USE,
  windows: { 'five-hour': UNKNOWN, weekly: UNKNOWN }, ...fields,
});
const EXPIRED = { state: 'session-expired', available: false, reasons: ['sign-in-again'] };
const expired = (id, fields = {}) => account(id, { ...EXPIRED, ...fields });
const UNTYPED = account('old', { type: null, available: false, reasons: ['type-to-confirm'] });

// which types can be added: API only where `api` is on, and no subscription of the providers in `full`
const typesOf = ({ api = false, full = [] } = {}) => ['claude', 'codex', 'grok'].flatMap((provider) => [
  { provider, type: 'subscription', offered: !full.includes(provider), reason: full.includes(provider) ? 'one-account-only' : null },
  { provider, type: 'api', offered: api && provider !== 'grok', reason: api && provider !== 'grok' ? null : 'type-not-proved' },
]);
const listOf = (accounts, { revision = 1, types = typesOf() } = {}) => ({
  ok: true, revision, exclusiveUse: null, waiting: [], connectionTypes: types, accounts: accounts.map((a, position) => ({ ...a, position })),
  distribution: { strategy: 'priority', strategyInForce: 'priority', threshold: 90, reserve: false, policy: 'subscriptions-only', order: accounts.map((a) => a.id) },
});
const WITH_API = { types: typesOf({ api: true }) };

// ---- The page -----------------------------------------------------------------------------------------------

class FakeTerminal {
  constructor(options) { this.options = { ...options }; this.cols = 80; this.rows = 24; }
  loadAddon() {} open() {} onData() {} onResize() {} attachCustomKeyEventHandler() {} focus() {} write() {} dispose() {}
  hasSelection() { return false; }
}

const isShown = (el) => !!el && !el.closest('.hidden, [hidden]');
const plain = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

// The page on its accounts. add, confirm, term: what addAccount, confirmAccountType and termOpen answer (a function is called)
async function open({ list = listOf([account('first')]), add = { ok: true, revision: 2, accountId: 'new' }, confirm = { ok: true, revision: 2 }, term = { id: 'pty-1' }, lang = 'en', on = true } = {}) {
  const answers = { list, add, confirm, term };
  const answer = async (key) => plain(typeof answers[key] === 'function' ? await answers[key]() : answers[key]);
  const saved = { setupDone: true, accountsV2: on, timeZone: 'UTC' };
  const page = await loadPage({
    api: {
      getSettings: async () => structuredClone(saved),
      setSettings: async () => structuredClone(saved),
      accountStatus: async () => ({ signedIn: true, loginCommand: null }),
      listAccounts: () => answer('list'),
      nextRunAccount: async () => ({ ok: true, next: null }),
      addAccount: () => answer('add'),
      confirmAccountType: () => answer('confirm'),
      termOpen: () => answer('term'),
      termKill: async () => true,
    },
  });
  page.sandbox.Terminal = FakeTerminal;
  if (lang !== 'en') { page.sandbox.__lang = lang; page.run('I18n.setLanguage(__lang)'); }
  const part = (id) => page.document.querySelector(`[data-testid="accounts-v2-${id}"]`);
  const get = (id, root = page.document) => {
    const el = root.querySelector(`[data-testid="accounts-v2-${id}"]`);
    assert.equal(isShown(el), true, `accounts-v2-${id} is shown`);
    return el;
  };
  // the requests sent, each argument under the name the contract gives it
  const sent = (method) => page.callsTo(method).map((args) => {
    const { params } = CONTRACT.entries.find((c) => c.method === method);
    assert.equal(args.length <= params.length, true, `${method} takes ${params.join(', ')}`);
    return plain(Object.fromEntries(args.map((value, i) => [params[i], value])));
  });
  const emit = async (name, payload) => { for (const fn of page.handlers[name] || []) fn(payload); await settle(30); };
  const s = {
    answers, page, get, sent,
    shown: (id) => isShown(part(id)),
    said: (id) => textOf(get(id)),
    field: (id) => get(`form-${id}`),
    click: async (id) => { get(id).click(); await settle(30); },
    async fill(values) {
      for (const [id, value] of Object.entries(values)) {
        const el = s.field(id);
        if (['provider', 'type', 'billing'].includes(id)) {
          el.value = value;
          el.dispatchEvent(new page.dom.classes.Event('change', { bubbles: true }));
        } else page.dom.type(el, value);
        await settle();
      }
    },
    // the values of a fixed choice that can be picked
    choices: (id) => Array.from(s.field(id).options).filter((o) => !o.disabled).map((o) => o.value),
    // the reason beside an invalid field, '' when it is not marked
    problem(id) {
      const el = s.field(id);
      if (el.getAttribute('aria-invalid') !== 'true') return '';
      return (el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean).map((ref) => textOf(page.document.getElementById(ref)) || '').join(' ').trim();
    },
    focused: () => page.document.activeElement?.dataset?.testid ?? '',
    row(id) {
      const row = page.document.querySelector(`[data-testid="accounts-v2-row"][data-account-id="${id}"]`);
      assert.equal(isShown(row), true, `the row of ${id} is shown`);
      return row;
    },
    state: (id) => textOf(s.row(id).querySelector('[data-testid="accounts-v2-state"]')),
    has: (id, button) => isShown(s.row(id).querySelector(`[data-testid="accounts-v2-${button}"]`)),
    press: async (id, button) => { get(button, s.row(id)).click(); await settle(30); },
    lists: async (next) => { answers.list = next; await emit('onAccountsChanged', {}); },
    tabs: () => page.document.querySelectorAll('#term-tabs .term-tab').length,
    // the owner closes the terminal; the engine checks the sign-in and tells the new list
    async closeTerminal(next) {
      page.$('#term-tabs .term-close').click();
      await emit('onTermExit', { id: 'pty-1', exitCode: 0 });
      await s.lists(next);
    },
  };
  page.sandbox.Settings.open('agents', {});
  await settle(30);
  return s;
}

// The form open and filled, the provider first
async function openForm({ fill = {}, ...options } = {}) {
  const s = await open({ list: listOf([account('first')], WITH_API), ...options });
  await s.click('add');
  await s.fill({ provider: 'codex', ...fill });
  return s;
}

const PREPAID = { type: 'api', billing: 'prepaid', name: 'Company', 'min-balance': '5' };
const POSTPAID = { type: 'api', billing: 'postpaid', name: 'Company', daily: '10' };

// ---- The form ------------------------------------------------------------------------------------------------

for (const [what, fill, expected] of /** @type {[string, any, any][]} */ ([
  ['a subscription', { type: 'subscription', name: 'Team' }, { type: 'subscription', name: 'Team' }],
  ['a prepaid account, with a comma', { ...PREPAID, 'min-balance': '5,50' }, { type: 'api', name: 'Company', limits: { minBalanceUsd: 5.5 } }],
  ['a prepaid account with a minimum of US$ 0', { ...PREPAID, 'min-balance': '0' }, { type: 'api', name: 'Company', limits: { minBalanceUsd: 0 } }],
  ['a postpaid account with one cap', { ...POSTPAID, daily: '', monthly: '100' }, { type: 'api', name: 'Company', limits: { monthlyUsd: 100 } }],
  ['a postpaid account with the three caps', { ...POSTPAID, daily: '12.50', weekly: '40,25', monthly: '100' }, { type: 'api', name: 'Company', limits: { dailyUsd: 12.5, weeklyUsd: 40.25, monthlyUsd: 100 } }],
])) {
  test(`#920 Add and sign in sends ${what}, with no folder`, async () => {
    const s = await openForm({ fill });
    await s.click('form-submit');
    assert.deepEqual(s.sent('addAccount'), [{ revision: 1, provider: 'codex', ...expected }]);
  });
}

test('#920 only the types the service offers can be picked, and a second Grok account cannot', async () => {
  const s = await open({ list: listOf([account('grok', { provider: 'grok' })], { types: typesOf({ full: ['grok'] }) }) });
  await s.click('add');
  assert.deepEqual(s.choices('provider').sort(), ['claude', 'codex']);
  for (const provider of ['claude', 'codex']) {
    await s.fill({ provider });
    assert.deepEqual(s.choices('type'), ['subscription']);
  }
});

test('#920 prepaid asks for the minimum balance only, postpaid for the three caps only, a subscription for none', async () => {
  const s = await openForm();
  const amounts = () => ['min-balance', 'daily', 'weekly', 'monthly'].filter((id) => s.shown(`form-${id}`));
  await s.fill({ type: 'subscription' });
  assert.deepEqual([s.shown('form-billing'), amounts()], [false, []]);
  await s.fill({ type: 'api', billing: 'prepaid' });
  assert.deepEqual(amounts(), ['min-balance']);
  await s.fill({ billing: 'postpaid' });
  assert.deepEqual(amounts(), ['daily', 'weekly', 'monthly']);
});

test('#920 every field has a label', async () => {
  const s = await openForm({ fill: POSTPAID });
  const doc = s.page.document;
  const label = (el) => el.getAttribute('aria-label')
    || (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean).map((id) => textOf(doc.getElementById(id))).join(' ')
    || textOf(el.id ? doc.querySelector(`label[for="${el.id}"]`) : null) || textOf(el.closest('label'));
  for (const id of ['provider', 'type', 'billing', 'name', 'daily', 'weekly', 'monthly']) assert.equal(Boolean(label(s.field(id))), true, `the label of ${id}`);
});

test('#920 Add and sign in is the only primary button, and while it saves a second click adds nothing', async () => {
  const pending = deferred();
  const s = await openForm({ add: () => pending.promise, fill: { type: 'subscription', name: 'Team' } });
  const primary = Array.from(s.get('form').querySelectorAll('button')).filter((b) => isShown(b) && b.classList.contains('primary')).map(textOf);
  assert.deepEqual([primary, s.said('form-submit')], [['Add and sign in'], 'Add and sign in']);
  await s.click('form-submit');
  assert.equal(s.field('submit').disabled, true);
  await s.click('form-submit');
  assert.equal(s.sent('addAccount').length, 1);
  pending.resolve({ ok: true, revision: 2, accountId: 'new' });
  await settle(30);
});

for (const [button, list] of /** @type {[string, any][]} */ ([['add', listOf([account('first')])], ['empty-add', listOf([])]])) {
  test(`#920 the form opens from accounts-v2-${button}, and Cancel closes it and gives the focus back`, async () => {
    const s = await open({ list });
    await s.click(button);
    assert.equal(s.shown('form'), true);
    await s.click('form-cancel');
    assert.deepEqual([s.shown('form'), s.focused(), s.sent('addAccount').length], [false, `accounts-v2-${button}`, 0]);
  });
}

// ---- Invalid values --------------------------------------------------------------------------------------------

for (const [what, fill, invalid] of /** @type {[string, any, string[]][]} */ ([
  ['an empty name', { type: 'subscription', name: '  ' }, ['name']],
  ['an empty minimum', { ...PREPAID, 'min-balance': '' }, ['min-balance']],
  ['a negative minimum', { ...PREPAID, 'min-balance': '-1' }, ['min-balance']],
  ['a minimum that is text', { ...PREPAID, 'min-balance': 'five' }, ['min-balance']],
  ['a cap of zero', { ...POSTPAID, daily: '0' }, ['daily']],
  ['a negative cap beside a valid one', { ...POSTPAID, weekly: '-5' }, ['weekly']],
  ['a cap that is text', { ...POSTPAID, monthly: '10 dollars' }, ['monthly']],
  ['an empty name and a bad minimum', { ...PREPAID, name: '', 'min-balance': '-1' }, ['name', 'min-balance']],
])) {
  test(`#920 ${what} shows its reason beside the field, takes the focus and sends nothing`, async () => {
    const s = await openForm({ fill });
    await s.click('form-submit');
    for (const id of invalid) assert.notEqual(s.problem(id), '', `the reason of ${id}`);
    assert.deepEqual([s.focused(), s.sent('addAccount').length], [`accounts-v2-form-${invalid[0]}`, 0]);
  });
}

test('#920 postpaid with no cap says that one is needed, and is sent once it has one', async () => {
  const s = await openForm({ fill: { ...POSTPAID, daily: '' } });
  await s.click('form-submit');
  assert.match(s.said('form'), /at least one/i);
  assert.deepEqual([s.focused(), s.sent('addAccount').length], ['accounts-v2-form-daily', 0]);
  await s.fill({ weekly: '20' });
  await s.click('form-submit');
  assert.deepEqual(s.sent('addAccount').map((a) => a.limits), [{ weeklyUsd: 20 }]);
});

// ---- Refusals and refreshes --------------------------------------------------------------------------------------

test('#920 a refusal or a failure of the service is shown in the form, and what was typed stays', async () => {
  const s = await openForm({ fill: POSTPAID });
  const said = new Set();
  for (const add of [
    { ok: false, reason: 'one-account-only', message: 'This CLI has one account only, and it is already in the list.' },
    { ok: false, reason: 'invalid-limit', message: 'The limits are not valid.' },
    () => { throw new Error('accounts/config.json is damaged'); },
  ]) {
    s.answers.add = add;
    await s.click('form-submit');
    said.add(s.said('form-refusal'));
    assert.deepEqual([s.field('name').value, s.field('daily').value, s.field('submit').disabled], ['Company', '10', false]);
  }
  assert.deepEqual([said.size, said.has('')], [3, false]);
  assert.equal(s.page.callsTo('termOpen').length, 0);
});

test('#920 after a stale revision the list is read again, and the same form can be sent on the new one', async () => {
  const s = await openForm({ fill: POSTPAID, add: { ok: false, reason: 'stale-revision', message: 'The accounts changed since they were read.' } });
  s.answers.list = listOf([account('first')], { ...WITH_API, revision: 7 });
  await s.click('form-submit');
  assert.notEqual(s.said('form-refusal'), '');
  s.answers.add = { ok: true, revision: 8, accountId: 'new' };
  await s.click('form-submit');
  const request = { name: 'Company', provider: 'codex', type: 'api', limits: { dailyUsd: 10 } };
  assert.deepEqual(s.sent('addAccount'), [{ revision: 1, ...request }, { revision: 7, ...request }]);
});

test('#920 a change from another window keeps what is typed and the focus', async () => {
  const s = await openForm({ fill: POSTPAID });
  s.field('daily').focus();
  await s.lists(listOf([account('first'), account('other')], { ...WITH_API, revision: 2 }));
  assert.equal(s.state('other'), 'Connected');
  assert.deepEqual(['provider', 'type', 'billing', 'name', 'daily'].map((id) => s.field(id).value), ['codex', 'api', 'postpaid', 'Company', '10']);
  assert.equal(s.focused(), 'accounts-v2-form-daily');
});

// ---- No credential --------------------------------------------------------------------------------------------------

test('#920 no field takes a credential in any state, and the form says the sign-in is at the provider, in the terminal', async () => {
  const s = await openForm();
  for (const fill of [{ type: 'subscription' }, { type: 'api', billing: 'prepaid' }, { type: 'api', billing: 'postpaid' }]) {
    await s.fill({ ...fill, name: ' ' });
    await s.click('form-submit'); // with its errors
    const known = ['name', 'min-balance', 'daily', 'weekly', 'monthly'].map((id) => `accounts-v2-form-${id}`);
    const others = Array.from(s.get('form').querySelectorAll('input, textarea')).filter((el) => el.type === 'password' || !known.includes(el.dataset.testid));
    assert.equal(others.length, 0, 'a field the form should not have');
    for (const word of [/sign[- ]?in/i, /provider/i, /terminal/i]) assert.match(s.said('form'), word);
  }
});

// ---- The sign-in ------------------------------------------------------------------------------------------------------

const added = (fields) => listOf([account('first'), { ...account('new', { name: 'Team', provider: 'codex' }), ...fields }], { revision: 2 });

// the account is added and its terminal open
async function signingIn(options = {}) {
  const s = await openForm({ fill: { type: 'subscription', name: 'Team' }, ...options });
  s.answers.list = added(EXPIRED);
  await s.click('form-submit');
  await s.lists(added(EXPIRED));
  return s;
}

test('#920 the terminal opens on the new account with its id and size only, and the page says to close it when done', async () => {
  const s = await signingIn();
  assert.deepEqual(s.page.callsTo('termOpen').map(plain), [[{ kind: 'account-sign-in', accountId: 'new', cols: 80, rows: 24 }]]);
  assert.deepEqual([s.shown('form'), s.tabs()], [false, 1]);
  assert.match(s.said('signing-in'), /Team/);
  assert.match(s.said('signing-in'), /close.*terminal|terminal.*close/i);
});

for (const [what, fields, state, again] of /** @type {[string, any, string, boolean][]} */ ([
  ['finished', {}, 'Connected', false],
  ['closed without finishing', EXPIRED, 'Session expired', true],
])) {
  test(`#920 a sign-in ${what} leaves the row ${state}`, async () => {
    const s = await signingIn();
    await s.closeTerminal(added(fields));
    assert.deepEqual([s.shown('signing-in'), s.state('new'), s.has('new', 'sign-in'), s.state('first')], [false, state, again, 'Connected']);
  });
}

test('#920 a terminal that cannot open leaves the account in the list, with the reason and Sign in', async () => {
  const s = await signingIn({ term: () => { throw new Error('The profile folder cannot be created.'); } });
  assert.match(s.said('sign-in-error'), /The profile folder cannot be created\./);
  assert.deepEqual([s.shown('signing-in'), s.state('new'), s.has('new', 'sign-in')], [false, 'Session expired', true]);
});

for (const [what, next] of /** @type {[string, any][]} */ ([
  ['is signed in', added({})],
  ['leaves the list', listOf([account('first')], { revision: 3 })],
])) {
  test(`#920 the reason a terminal did not open goes away once its account ${what}`, async () => {
    const s = await signingIn({ term: () => { throw new Error('The profile folder cannot be created.'); } });
    assert.equal(s.shown('sign-in-error'), true);
    await s.lists(next);
    assert.equal(s.shown('sign-in-error'), false);
  });
}

test('#920 the reason a terminal did not open is shown while the list read before the account was added is still on the page', async () => {
  const s = await openForm({ fill: { type: 'subscription', name: 'Team' }, term: () => { throw new Error('The profile folder cannot be created.'); } });
  const pending = deferred();
  s.answers.list = () => pending.promise;
  await s.click('form-submit');
  assert.match(s.said('sign-in-error'), /The profile folder cannot be created\./);
  pending.resolve(added(EXPIRED));
  await settle(30);
  assert.deepEqual([s.state('new'), s.shown('sign-in-error')], ['Session expired', true]);
});

test('#920 a paused subscription whose session expired stays Paused and says that it needs a new sign-in', async () => {
  const s = await open({ list: listOf([account('first'), expired('held', { state: 'paused', reasons: ['paused', 'sign-in-again'] })]) });
  assert.equal(s.state('held'), 'Paused');
  assert.match(textOf(s.row('held')), /Sign in again to use it/);
});

test('#920 Sign in is on expired subscriptions and Claude Console accounts, and a second click shows the open tab, also in another run', async () => {
  const s = await open({ list: listOf([account('fine'), expired('out', { provider: 'codex' }), expired('paid', { type: 'api', windows: undefined, balance: { usd: 1, minUsd: 0, source: 'estimate' }, periods: [] })]) });
  assert.deepEqual(['fine', 'out', 'paid'].map((id) => s.has(id, 'sign-in')), [false, true, true]);
  await s.press('out', 'sign-in');
  s.page.run("state.runs.set('another', Object.assign(newRunView(), { run: { id: 'another' } })); state.runId = 'another';");
  await s.press('out', 'sign-in');
  assert.deepEqual([s.page.callsTo('termOpen').length, s.tabs()], [1, 1]);
  assert.match(s.said('signing-in'), /Account out/);
});

// ---- Confirm type --------------------------------------------------------------------------------------------------------

for (const [what, fill, expected] of /** @type {[string, any, any][]} */ ([
  ['a subscription', { type: 'subscription' }, { type: 'subscription' }],
  ['a prepaid API account', { type: 'api', billing: 'prepaid', 'min-balance': '0' }, { type: 'api', limits: { minBalanceUsd: 0 } }],
  ['a postpaid API account', { type: 'api', billing: 'postpaid', weekly: '20,5' }, { type: 'api', limits: { weeklyUsd: 20.5 } }],
])) {
  test(`#920 the row of an account with no type lets the owner confirm it as ${what}`, async () => {
    const s = await open({ list: listOf([account('first'), UNTYPED]) }); // the service offers no API account
    assert.deepEqual([s.has('first', 'confirm-type'), s.has('old', 'confirm-type')], [false, true]);
    await s.press('old', 'confirm-type');
    assert.deepEqual([s.shown('form-provider'), s.shown('form-name')], [false, false]);
    await s.fill(fill);
    await s.click('form-submit');
    assert.deepEqual(s.sent('confirmAccountType'), [{ revision: 1, accountId: 'old', ...expected }]);
    assert.deepEqual([s.shown('form'), s.page.callsTo('termOpen').length], [false, 0]);
  });
}

test('#920 confirming an API account with no cap sends nothing, and Cancel gives the focus back to its row', async () => {
  const s = await open({ list: listOf([UNTYPED]) });
  await s.press('old', 'confirm-type');
  await s.fill({ type: 'api', billing: 'postpaid' });
  await s.click('form-submit');
  assert.deepEqual([s.focused(), s.sent('confirmAccountType').length], ['accounts-v2-form-daily', 0]);
  await s.click('form-cancel');
  assert.deepEqual([s.shown('form'), s.focused()], [false, 'accounts-v2-confirm-type']);
});

// ---- Languages and the flag -------------------------------------------------------------------------------------------------

const ENGLISH = /\b(add|cancel|name|type|subscription|prepaid|postpaid|minimum|balance|daily|weekly|monthly|confirm|close|sign|must|least|provider)\b/i;

test('#920 in Brazilian Portuguese the form, its errors, the rows and the open sign-in are translated', async () => {
  const s = await openForm({ lang: 'pt-BR', fill: { ...POSTPAID, name: '', daily: '0' } });
  await s.click('form-submit');
  for (const text of [s.said('add'), s.said('form'), s.problem('name'), s.problem('daily')]) assert.doesNotMatch(text, ENGLISH);
  await s.fill({ billing: 'prepaid' });
  assert.doesNotMatch(s.said('form'), ENGLISH);
  await s.click('form-cancel');
  await s.lists(listOf([expired('out', { name: 'Equipe' }), UNTYPED]));
  for (const [id, button] of [['out', 'sign-in'], ['old', 'confirm-type']]) assert.doesNotMatch(textOf(s.get(button, s.row(id))), ENGLISH);
  await s.press('out', 'sign-in');
  assert.match(s.said('signing-in'), /Equipe/);
  assert.doesNotMatch(s.said('signing-in'), ENGLISH);
});

test('#920 guard: with the flag off the page has none of this', async () => {
  const s = await open({ on: false });
  assert.deepEqual([s.shown('add'), s.shown('form'), s.page.callsTo('listAccounts').length], [false, false, 0]);
});
