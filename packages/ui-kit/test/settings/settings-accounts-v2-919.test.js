// #919 acceptance (written before the code): Settings' page "Agents and accounts", with Accounts v2 on
// (packages/ui-kit/views/settings/settings-accounts-v2.js). Seam: the whole page in a small real DOM
// (agent-chat-page-harness.js), with fake answers of the engine, opened and used as a person does.
// The contract this file pins (the names the issue leaves open are assumptions; the developer implements them):
// - The page reads listAccounts() and nextRunAccount(), and lists again on onAccountsChanged. Beside what
//   accounts:list already answers, each account has position and today { usd, tokens: { input, output, cache, total },
//   complete, estimated }, and the list has waiting [{ runId, title, agent, provider, reason, nextAttempt }].
// - Tabs: role tablist / tab / tabpanel in the Agents section, each tab with aria-selected and aria-controls.
// - data-testid: accounts-v2-count, accounts-v2-list, accounts-v2-row (data-account-id) with accounts-v2-name (its title is
//   the full name) and accounts-v2-state, accounts-v2-waiting, accounts-v2-interval (the select: 30, 60, 120),
//   accounts-v2-loading, accounts-v2-empty, accounts-v2-error, accounts-v2-retry.
// - In English the states are written exactly as the issue names them; the other texts are matched by their key words.
const test = require('node:test');
const assert = require('node:assert/strict');
const I18n = require('@craftorio/shared/i18n');
const { textOf } = require('../mini-dom');
const { deferred, loadPage, settle } = require('../agent-chat-page-harness');

test.afterEach(() => I18n.setLanguage('en'));

// ---- What the engine answers --------------------------------------------------------------------------------

const NO_USE = { usd: 0, tokens: { input: 0, output: 0, cache: 0, total: 0 }, complete: true, estimated: false };
const usedToday = (total, usd = 0) => ({ ...NO_USE, usd, tokens: { input: total, output: 0, cache: 0, total } });
const UNKNOWN = { usedPercent: null, leftPercent: null, source: 'unknown', tokens: null, readAt: null, start: null, end: null, noLimit: false };
const used = (usedPercent, end, source = 'official') => ({ ...UNKNOWN, usedPercent, leftPercent: 100 - usedPercent, source, tokens: 1000, end });
const NO_LIMIT = { ...UNKNOWN, source: 'official', noLimit: true };

const subscription = (id, fields = {}) => ({
  id, name: `Account ${id}`, provider: 'claude', type: 'subscription', dir: null, state: 'connected', available: true, reasons: [], limits: {}, position: 0, today: NO_USE,
  windows: { 'five-hour': used(10, '2030-01-10T17:20:00.000Z'), weekly: used(20, '2030-01-12T12:00:00.000Z') }, ...fields,
});
const api = (id, { usd = null, minUsd = null, balanceSource = 'estimate', periods = [], ...fields } = {}) => {
  const { windows: _none, ...account } = subscription(id);
  return { ...account, type: 'api', limits: minUsd === null ? {} : { minBalanceUsd: minUsd }, balance: { usd, minUsd, source: balanceSource }, periods, ...fields };
};
const period = (name, usd, capUsd, source = 'official') => ({ period: name, usd, capUsd, leftUsd: capUsd - usd, resetsAt: '2030-01-11T03:00:00.000Z', source });
const held = (state, reasons) => ({ state, reasons, available: false });

// eight accounts of three providers, four of them available, in the order they were registered
const EIGHT = [
  subscription('personal', { windows: { 'five-hour': used(38, '2030-01-10T17:20:00.000Z'), weekly: NO_LIMIT } }),
  subscription('team', { provider: 'codex', ...held('paused', ['paused']) }),
  subscription('work', { type: null, ...held('connected', ['type-to-confirm']) }),
  api('production', { provider: 'codex', usd: 47.8, minUsd: 5 }),
  api('company', { periods: [period('day', 32.7, 100), period('month', 485, 500)] }),
  subscription('reserve', held('limit-reached', ['quota'])),
  subscription('projects', held('session-expired', ['sign-in-again'])),
  subscription('grok', { provider: 'grok', windows: { 'five-hour': UNKNOWN, weekly: UNKNOWN }, today: usedToday(8300) }),
].map((account, position) => ({ ...account, position }));
const IDS = EIGHT.map((a) => a.id);

const listOf = (accounts, more = {}) => ({
  ok: true, revision: 1, exclusiveUse: null, waiting: [], accounts: accounts.map((a, position) => ({ ...a, position: a.position || position })),
  distribution: { strategy: 'priority', strategyInForce: 'priority', threshold: 90, reserve: false, policy: 'subscriptions-only', order: accounts.map((a) => a.id) }, ...more,
});

// ---- The page -----------------------------------------------------------------------------------------------

const isShown = (el) => !!el && !el.closest('.hidden, [hidden]');

// Settings on Agents and accounts. answers: what listAccounts and nextRunAccount answer, changed as a test goes (a function
// is called); settings: the saved ones, where a save replaces each key whole, as the engine does
async function open({ list = listOf(EIGHT), next = { ok: true, next: null }, settings = {}, link = {}, lang = 'en', show = true } = {}) {
  /** @type {{ list: any, next: any }} */
  const answers = { list, next };
  const saved = { setupDone: true, accountsV2: true, timeZone: 'America/Sao_Paulo', accountCooldownMinutes: 60, ...settings };
  const answer = async (what) => structuredClone(typeof what === 'function' ? await what() : what);
  const page = await loadPage({
    api: {
      getSettings: async () => structuredClone(saved),
      setSettings: async (patch) => structuredClone(Object.assign(saved, JSON.parse(JSON.stringify(patch)))),
      accountStatus: async () => ({ signedIn: true, loginCommand: null }),
      listAccounts: () => answer(answers.list),
      nextRunAccount: () => answer(answers.next),
    },
  });
  if (lang !== 'en') {
    page.sandbox.__lang = lang;
    page.run('I18n.setLanguage(__lang)');
  }
  const agents = () => page.$('[data-spage="agents"]');
  const part = (id) => agents().querySelector(`[data-testid="accounts-v2-${id}"]`);
  const s = {
    answers, page, part, saved,
    visit: async (options = {}) => { page.sandbox.Settings.open('agents', options); await settle(30); },
    // The five tabs with a panel; More (#929) is a role=tab menu button without one.
    tabs: () => Array.from(agents().querySelectorAll('[role="tablist"] [role="tab"][data-acv2-tab]')),
    tab(name) {
      const tab = s.tabs().find((el) => textOf(el) === name);
      assert.equal(!!tab, true, `the tab ${name}`);
      return tab;
    },
    openTab: async (name) => { s.tab(name).click(); await settle(); },
    selected: () => s.tabs().filter((el) => el.getAttribute('aria-selected') === 'true').map(textOf),
    // whether an element is in view, with its tab open
    shows: (selector) => isShown(agents()) && isShown(agents().querySelector(selector)),
    said(id) {
      assert.equal(isShown(part(id)), true, `accounts-v2-${id} is shown`);
      return textOf(part(id));
    },
    rows: () => Array.from(agents().querySelectorAll('[data-testid="accounts-v2-list"] [data-testid="accounts-v2-row"]')),
    ids: () => s.rows().map((el) => el.dataset.accountId),
    row(id) {
      const row = s.rows().find((el) => el.dataset.accountId === id);
      assert.equal(isShown(row), true, `the row of ${id} is shown`);
      return row;
    },
    text: (id) => textOf(s.row(id)),
    state: (id) => textOf(s.row(id).querySelector('[data-testid="accounts-v2-state"]')),
    // the engine says that the accounts changed
    async changed() { for (const fn of page.handlers.onAccountsChanged || []) fn({}); await settle(30); },
    patches: () => page.callsTo('setSettings').map(([patch]) => JSON.parse(JSON.stringify(patch))),
    async choose(select, value) { select.value = value; select.dispatchEvent(new page.dom.classes.Event('change', { bubbles: true })); await settle(); },
    async save() { page.$('#btn-fallbacks-save').click(); await settle(20); },
  };
  if (show) await s.visit(link);
  return s;
}

const menuNames = (page) => Array.from(page.document.querySelectorAll('#sidebar-menu .nav-label')).map(textOf);
// the section's own entry in the app's submenu, Settings' only menu (#984; the compact select's name is settings-single-navigation-984.test.js's)
const sectionName = (page) => textOf(page.$('#sidebar-menu .nav-item[data-view="settings"][data-tab="agents"] .nav-label'));
const titles = (page) => Array.from(page.document.querySelectorAll('[data-spage="agents"] h1, [data-spage="agents"] h2')).filter(isShown).map(textOf);

// ---- The page and its tabs -------------------------------------------------------------------------------------

test('#919 with Accounts v2 on the menu, the section\'s entry in it and the title say Agents and accounts', async () => {
  const { page } = await open();
  assert.deepEqual([menuNames(page).includes('Agents and accounts'), sectionName(page), titles(page).includes('Agents and accounts')], [true, 'Agents and accounts', true]);
  assert.equal(menuNames(page).includes('Agents & CLIs'), false);
});

test('#919 the tabs are Accounts, open first, Distribution (#924), Tools, Fallbacks and Model limits', async () => {
  const s = await open();
  assert.deepEqual(s.tabs().map(textOf), ['Accounts', 'Distribution', 'Tools', 'Fallbacks', 'Model limits']);
  assert.deepEqual(s.selected(), ['Accounts']);
  assert.equal(isShown(s.part('list')), true);
});

const SECTIONS = { Tools: ['#set-orchestrator', '#set-tools', '#btn-tools-refresh', '#btn-setup-again'], Fallbacks: ['#set-fallbacks', '#btn-fallbacks-save'], 'Model limits': ['#set-model-limits', '#btn-fallbacks-save'] };
test('#919 each tab shows its panel alone, with today\'s sections', async () => {
  const s = await open();
  for (const name of ['Accounts', ...Object.keys(SECTIONS)]) {
    await s.openTab(name);
    assert.deepEqual(s.selected(), [name]);
    const panels = s.tabs().map((tab) => s.page.document.getElementById(tab.getAttribute('aria-controls')));
    assert.deepEqual(panels.map((p) => p?.getAttribute('role')), Array(5).fill('tabpanel'));
    assert.deepEqual(panels.map(isShown), s.tabs().map((tab) => textOf(tab) === name));
    for (const selector of SECTIONS[name] ?? []) assert.equal(s.shows(selector), true, `${selector} in ${name}`);
    assert.equal(isShown(s.part('list')), name === 'Accounts');
  }
});

test('#919 the arrow keys, Home and End move between the tabs', async () => {
  const s = await open();
  s.tab('Accounts').focus();
  const reached = [];
  for (const key of ['ArrowRight', 'ArrowRight', 'ArrowLeft', 'End', 'Home']) {
    s.page.dom.keydown(s.page.document.activeElement, key);
    await settle();
    reached.push(textOf(s.page.document.activeElement));
  }
  assert.deepEqual(reached, ['Distribution', 'Tools', 'Distribution', 'Model limits', 'Accounts']);
});

test('#919 guard: with the flag off it is today\'s page and no accounts channel is called', async () => {
  const { page, tabs } = await open({ settings: { accountsV2: false } });
  assert.deepEqual([sectionName(page), menuNames(page).includes('Agents & CLIs'), tabs().length], ['Agents & CLIs', true, 0]);
  for (const selector of ['#set-tools', '#set-fallbacks', '#set-accounts', '#set-account-cooldown', '#set-model-limits']) assert.equal(isShown(page.$(selector)), true, selector);
  assert.deepEqual([page.callsTo('listAccounts').length, page.callsTo('nextRunAccount').length], [0, 0]);
});

// ---- The list ---------------------------------------------------------------------------------------------------

test('#919 the accounts of every provider are in one list, with how many are available', async () => {
  const s = await open();
  assert.deepEqual(s.ids(), IDS);
  assert.equal(s.said('count'), '4 of 8 available');
});

test('#919 the rows follow the registration, not the order of the answer, after a change and after the page opens again', async () => {
  const shuffled = [...EIGHT].reverse();
  const s = await open({ list: listOf(EIGHT, { accounts: shuffled }) });
  assert.deepEqual(s.ids(), IDS);
  s.answers.list = listOf(EIGHT, { accounts: [...shuffled.slice(3), ...shuffled.slice(0, 3)].map((a) => (a.id === 'personal' ? { ...a, ...held('paused', ['paused']) } : a)) });
  await s.changed();
  assert.deepEqual([s.ids(), s.state('personal')], [IDS, 'Paused']);
  s.page.run("showView('dashboard')");
  await s.visit();
  assert.deepEqual(s.ids(), IDS);
});

test('#919 a row has the logo, the name, the provider and the type', async () => {
  const s = await open();
  for (const [id, provider, type] of /** @type {[string, RegExp, RegExp][]} */ ([
    ['personal', /claude/i, /subscription/i], ['team', /codex/i, /subscription/i], ['grok', /grok/i, /subscription/i],
    ['production', /codex/i, /prepaid/i], ['company', /claude/i, /postpaid/i],
  ])) {
    assert.equal(textOf(s.row(id).querySelector('[data-testid="accounts-v2-name"]')), `Account ${id}`);
    assert.match(s.text(id), provider);
    assert.match(s.text(id), type);
    assert.equal(s.row(id).querySelectorAll('svg, img').length > 0, true, `the logo of ${id}`);
  }
});

test('#919 a long name is whole on hover, and any name is shown as text', async () => {
  const name = `${'A very long account name '.repeat(8)}<b>end</b>`;
  const s = await open({ list: listOf([subscription('long', { name })]) });
  const el = s.row('long').querySelector('[data-testid="accounts-v2-name"]');
  assert.deepEqual([el.getAttribute('title'), el.querySelectorAll('b').length], [name, 0]);
});

test('#919 every row can be reached with the keyboard', async () => {
  const s = await open();
  const reachable = (el) => el.matches('[tabindex="0"], button, a[href]') || el.querySelectorAll('[tabindex="0"], button, a[href]').length > 0;
  assert.deepEqual(s.rows().map(reachable), IDS.map(() => true));
});

test('#919 a subscription shows its available windows with their renewal in the workspace\'s time zone', async () => {
  const s = await open();
  assert.match(s.text('personal'), /38\s?%/);
  assert.match(s.text('personal'), /14:20/); // 17:20 UTC in São Paulo
  assert.doesNotMatch(s.text('personal'), /weekly|unknown/i);
  assert.match(s.text('team'), /10\s?%.*20\s?%/);
  assert.match(s.text('team'), /14:20.*09:00/);
  assert.doesNotMatch(s.text('team'), /no weekly limit/i);
});

test('#919 a prepaid account shows its balance and minimum, a postpaid one the period with the fewest dollars left', async () => {
  const s = await open();
  assert.match(s.text('production'), /47\.80/);
  assert.match(s.text('production'), /\b5\.00/);
  assert.match(s.text('company'), /month/i);
  assert.match(s.text('company'), /485\.00/);
  assert.match(s.text('company'), /500\.00/);
  assert.doesNotMatch(s.text('company'), /\b100\.00/);
});

// ---- States and reasons -------------------------------------------------------------------------------------------

const STATES = [
  ['connected', [], 'Connected'],
  ['paused', ['paused'], 'Paused'],
  ['session-expired', ['sign-in-again'], 'Session expired'],
  ['limit-reached', ['quota'], 'Limit reached'],
  ['cap-reached', ['daily-cap'], 'Cap reached'],
  ['protected-balance', ['min-balance'], 'Protected balance'],
  ['provider-unavailable', ['unavailable'], 'Provider unavailable'],
];

test('#919 the eight states are written in words', async () => {
  const accounts = [...STATES.map(([state, reasons]) => subscription(String(state), { state, reasons, available: !reasons.length })), subscription('exclusive')];
  const s = await open({ list: listOf(accounts, { exclusiveUse: { accountId: 'exclusive', since: '2026-12-16T09:00:00.000Z', until: null } }) });
  assert.deepEqual(s.rows().map((row) => s.state(row.dataset.accountId)), [...STATES.map(([, , text]) => text), 'Exclusive use']);
});

test('#919 an account in exclusive use that something holds back shows its own state and the exclusive use', async () => {
  const s = await open({ list: listOf([subscription('a', held('limit-reached', ['quota'])), subscription('b')], { exclusiveUse: { accountId: 'a', since: '2026-12-16T09:00:00.000Z', until: null } }) });
  assert.equal(s.state('a'), 'Limit reached');
  assert.match(s.text('a'), /exclusive use/i);
  assert.doesNotMatch(s.text('b'), /exclusive use/i);
});

test('#919 a type to confirm, an unknown balance and no limits are written, and are not counted as available', async () => {
  const s = await open({
    list: listOf([
      subscription('untyped', { type: null, ...held('connected', ['type-to-confirm']) }),
      api('unread', { minUsd: 5, balanceSource: 'unknown', ...held('connected', ['unknown-balance']) }),
      api('unlimited', held('connected', ['no-limits'])),
      subscription('fine'),
    ]),
  });
  assert.equal(s.said('count'), '1 of 4 available');
  assert.match(s.text('untyped'), /type to confirm/i);
  assert.match(s.text('unread'), /balance unknown|unknown balance/i);
  assert.match(s.text('unlimited'), /no limits?\b/i);
  assert.doesNotMatch(s.text('fine'), /type to confirm|unknown|no limits?\b/i);
});

// ---- Sources --------------------------------------------------------------------------------------------------------

// unknown is never zero, unlimited or an empty bar
function assertNoFigure(row) {
  assert.doesNotMatch(textOf(row), /(^|[^\d.,])0\s?%|unlimited|no (weekly |5-hour )?limit/i);
  assert.equal(row.querySelectorAll('[role="progressbar"], [role="meter"], progress, meter').length, 0);
  assert.doesNotMatch(row.outerHTML, /width:\s*0/);
}

test('#919 official and estimated quotas are labelled, absent readings are omitted', async () => {
  const both = (source) => ({ 'five-hour': used(30, '2030-01-10T17:20:00.000Z', source), weekly: used(40, '2030-01-12T12:00:00.000Z', source) });
  const s = await open({ list: listOf([subscription('a', { windows: both('official') }), subscription('b', { windows: both('estimate') }), subscription('c', { windows: { 'five-hour': UNKNOWN, weekly: UNKNOWN } })]) });
  const words = (id) => ['official', 'estimate', 'unknown'].filter((word) => s.text(id).toLowerCase().includes(word));
  assert.deepEqual([words('a'), words('b'), words('c')], [['official'], ['estimate'], []]);
  assertNoFigure(s.row('c'));
});

test('#919 without a percentage the row shows the tokens used and says the capacity is unknown', async () => {
  const s = await open({ list: listOf([subscription('a', { windows: { 'five-hour': { ...UNKNOWN, tokens: 12500, end: '2030-01-10T17:20:00.000Z' }, weekly: UNKNOWN } })]) });
  assert.match(s.text('a'), /12[.,]5/); // 12,500 or 12.5k
  assert.match(s.text('a'), /capacity.*unknown|unknown capacity/i);
  assertNoFigure(s.row('a'));
});

test('#919 Grok without a window still shows its use of the day', async () => {
  const s = await open();
  assert.doesNotMatch(s.text('grok'), /unknown/i);
  assert.match(s.text('grok'), /today/i);
  assert.match(s.text('grok'), /8[.,]3/); // 8,300 or 8.3k
  assertNoFigure(s.row('grok'));
});

// ---- Waiting work -----------------------------------------------------------------------------------------------------

const WAITING = { runId: 'run-1', title: 'Fix the login', agent: 'writer', provider: 'claude', reason: 'none-eligible', nextAttempt: '2030-01-10T17:20:00.000Z' };
const NEXT_RUN = { title: 'Add the export', issue: 12, projectId: 'demo', itemId: 'i1', parentRunId: null };
const waitOf = (nextAttempt) => ({ ok: true, next: { run: NEXT_RUN, provider: 'claude', model: 'claude-opus-5-5', wait: { reason: 'none-eligible', nextAttempt } } });

test('#919 a run that waits gives a notice, which follows the changes and leaves when nothing waits', async () => {
  const s = await open();
  assert.equal(isShown(s.part('list')), true);
  assert.equal(isShown(s.part('waiting')), false);
  s.answers.list = listOf(EIGHT, { waiting: [WAITING] });
  await s.changed();
  assert.match(s.said('waiting'), /Fix the login/);
  assert.match(s.said('waiting'), /14:20/);
  s.answers.list = listOf(EIGHT, { waiting: [{ ...WAITING, title: null }] }); // a run with no title of its own
  await s.changed();
  assert.match(s.said('waiting'), /14:20/);
  assert.doesNotMatch(s.said('waiting'), /null|undefined/);
  s.answers.list = listOf(EIGHT);
  await s.changed();
  assert.equal(isShown(s.part('waiting')), false);
});

test('#919 the notice gives each reason in its own words', async () => {
  const s = await open();
  const said = new Set();
  const reasons = ['usage-limit', 'out-of-credits', 'account-limit', 'none-eligible', 'no-accounts'];
  for (const reason of reasons) {
    s.answers.list = listOf(EIGHT, { waiting: [{ ...WAITING, reason }] });
    await s.changed();
    const text = s.said('waiting');
    assert.equal(text.includes(reason), false, `the code ${reason} is not a text`);
    said.add(text);
  }
  assert.equal(said.size, reasons.length);
});

test('#919 the next queued run with no account gives the notice too, and says when no time is known', async () => {
  const s = await open({ next: waitOf('2030-01-10T18:45:00.000Z') });
  assert.match(s.said('waiting'), /Add the export/);
  assert.match(s.said('waiting'), /15:45/);
  s.answers.next = waitOf(null);
  await s.changed();
  assert.match(s.said('waiting'), /Add the export/);
  assert.match(s.said('waiting'), /unknown|not known|no known/i);
  assert.doesNotMatch(s.said('waiting'), /\d\d:\d\d|1970|null|invalid/i);
});

test('#919 a next run that has an account gives no notice', async () => {
  const s = await open({ next: { ok: true, next: { run: NEXT_RUN, provider: 'claude', model: 'claude-opus-5-5', account: { id: 'personal', name: 'Account personal' }, reason: 'below-threshold' } } });
  assert.equal(isShown(s.part('list')), true);
  assert.equal(isShown(s.part('waiting')), false);
});

// ---- The interval ---------------------------------------------------------------------------------------------------------

test('#919 the interval offers 30 minutes, 1 hour and 2 hours, and is saved at once', async () => {
  const s = await open();
  const select = s.part('interval');
  assert.equal(isShown(select), true);
  assert.deepEqual(Array.from(select.options).map((o) => [o.value, textOf(o)]), [['30', '30 minutes'], ['60', '1 hour'], ['120', '2 hours']]);
  assert.equal(select.value, '60');
  await s.choose(select, '120');
  assert.deepEqual(s.patches(), [{ accountCooldownMinutes: 120 }]);
});

test('#919 another saved interval is the current one until the owner picks one', async () => {
  const s = await open({ settings: { accountCooldownMinutes: 45 } });
  assert.equal(s.part('interval').value, '45');
  assert.match(textOf(Array.from(s.part('interval').options).find((o) => o.value === '45')), /45/);
  assert.deepEqual(s.patches(), []);
  await s.choose(s.part('interval'), '30');
  assert.equal(s.saved.accountCooldownMinutes, 30);
});

// ---- The states of the page --------------------------------------------------------------------------------------------------

test('#919 the page says it is loading until the list arrives', async () => {
  const pending = deferred();
  const s = await open({ list: () => pending.promise });
  assert.equal(isShown(s.part('loading')), true);
  assert.deepEqual([isShown(s.part('empty')), isShown(s.part('error'))], [false, false]);
  pending.resolve(listOf(EIGHT));
  await settle(30);
  assert.deepEqual([isShown(s.part('loading')), s.ids().length], [false, 8]);
});

test('#919 with no account the page says so, with the interval still there', async () => {
  const s = await open({ list: listOf([]) });
  assert.notEqual(s.said('empty'), '');
  assert.deepEqual([s.rows().length, isShown(s.part('error')), isShown(s.part('interval'))], [0, false, true]);
});

for (const [what, fails] of /** @type {[string, () => any][]} */ ([
  ['a damaged accounts file', () => { throw new Error('accounts/config.json is damaged and was left as it is: not valid JSON'); }],
  ['a refusal', () => ({ ok: false, reason: 'accounts-v2-off', message: 'Accounts v2 is off in this workspace.' })],
])) {
  test(`#919 ${what} shows an error with Try again, and the other tabs work`, async () => {
    const s = await open({ list: fails });
    assert.notEqual(s.said('error'), '');
    assert.deepEqual([isShown(s.part('loading')), isShown(s.part('empty'))], [false, false]);
    await s.openTab('Fallbacks');
    assert.equal(s.shows('#set-fallbacks'), true);
    await s.openTab('Accounts');
    assert.equal(s.said('retry'), 'Try again');
    s.answers.list = listOf(EIGHT);
    s.part('retry').click();
    await settle(30);
    assert.deepEqual([s.ids().length, isShown(s.part('error'))], [8, false]);
  });
}

test('#919 a refresh that fails keeps the last list, with the error', async () => {
  const s = await open();
  s.answers.list = () => { throw new Error('accounts/state.json is damaged and was left as it is: not valid JSON'); };
  await s.changed();
  assert.notEqual(s.said('error'), '');
  assert.deepEqual([s.ids(), s.said('count')], [IDS, '4 of 8 available']);
});

// ---- Today's sections, from their tabs ---------------------------------------------------------------------------------------

// an account of today's list as an older version saved it: drawn and collected again it would change
const OLD_ACCOUNTS = [{ name: 'Old', dir: '/profiles/old' }];
const OLD = { providers: { claude: { accounts: OLD_ACCOUNTS } }, accountCooldownMinutes: 45 };
const FALLBACK = 'codex:gpt-6-luna';

const fallbackField = (s) => s.page.$('#set-fallbacks [data-fb-provider="claude"]');
const limitField = (s) => s.page.$('#set-model-limits [data-ml="timeout_factor"]');

for (const [what, prepare] of /** @type {[string, (s: any) => void][]} */ ([
  ['', () => {}],
  [', also with no block of today\'s accounts', (s) => s.page.$('#set-accounts')?.remove()],
])) {
  test(`#919 one Save writes the fallbacks and the model limits, and neither today's accounts nor the interval${what}`, async () => {
    const s = await open({ settings: OLD });
    prepare(s);
    await s.openTab('Fallbacks');
    s.page.dom.type(fallbackField(s), FALLBACK);
    await s.openTab('Model limits');
    const model = limitField(s).closest('[data-ml-model]').dataset.mlModel;
    s.page.dom.type(limitField(s), '2');
    await s.save();
    assert.deepEqual(s.saved.providers.claude, { accounts: OLD_ACCOUNTS, fallbacks: [FALLBACK] });
    assert.deepEqual(s.saved.models, { [model]: { timeout_factor: 2 } });
    assert.deepEqual([s.patches().length, 'accountCooldownMinutes' in s.patches()[0], s.saved.accountCooldownMinutes], [1, false, 45]);
  });
}

test('#919 a Save after a new interval keeps it', async () => {
  const s = await open({ settings: OLD });
  await s.choose(s.part('interval'), '120');
  await s.openTab('Fallbacks');
  s.page.dom.type(fallbackField(s), FALLBACK);
  await s.save();
  assert.deepEqual([s.saved.accountCooldownMinutes, s.saved.providers.claude.fallbacks], [120, [FALLBACK]]);
});

for (const [name, field, value, from] of /** @type {[string, (s: any) => any, string, string][]} */ ([
  ['Fallbacks', fallbackField, 'not an entry', 'Model limits'],
  ['Model limits', limitField, '-1', 'Fallbacks'],
])) {
  test(`#919 an invalid field of ${name} opens its tab, gets the focus and saves nothing`, async () => {
    const s = await open();
    s.page.dom.type(field(s), value);
    await s.openTab(from);
    await s.save();
    assert.deepEqual(s.selected(), [name]);
    assert.equal(s.page.document.activeElement === field(s), true, 'the field has the focus');
    assert.equal(isShown(field(s)), true);
    assert.equal(s.patches().length, 0);
  });
}

// ---- Links and search ------------------------------------------------------------------------------------------------------------

test('#919 a link to a CLI opens Tools with that CLI in view, also from another tab', async () => {
  const s = await open({ link: { highlight: 'gh' } });
  const cli = () => s.page.$('#set-tools [data-testid="setup-cli-gh"]');
  assert.deepEqual([s.selected(), isShown(cli()), cli().scrolledIntoView], [['Tools'], true, true]);
  await s.openTab('Model limits');
  await s.visit({ highlight: 'gh' });
  assert.deepEqual([s.selected(), isShown(cli())], [['Tools'], true]);
});

test('#919 the search finds a setting of a closed tab and opens its tab', async () => {
  const s = await open();
  s.page.run("showSettingsTab('general')");
  const model = limitField(s).closest('[data-ml-model]').dataset.mlModel;
  const field = s.page.$('#set-search');
  s.page.dom.type(field, model);
  await settle(20);
  const results = Array.from(s.page.document.querySelectorAll('[data-testid="settings-search-results"] [data-testid="settings-search-result"]'));
  assert.deepEqual(results.filter(isShown).map(textOf), ['Agents and accounts'], 'the section is found');
  s.page.dom.keydown(field, 'Enter');
  await settle(20);
  assert.deepEqual([s.selected(), s.shows(`[data-ml-model="${model}"]`)], [['Model limits'], true]);
});

// ---- Brazilian Portuguese ------------------------------------------------------------------------------------------------------------

const ENGLISH = /Agents and accounts|available|Connected|Paused|Session expired|Limit reached|official|estimate|unknown|prepaid|postpaid|Try again/;

test('#919 in Brazilian Portuguese the page is Agentes e contas, with its texts translated', async () => {
  const s = await open({ lang: 'pt-BR', list: listOf(EIGHT, { waiting: [WAITING] }) });
  const { page } = s;
  assert.deepEqual([sectionName(page), menuNames(page).includes('Agentes e contas'), titles(page).includes('Agentes e contas')], ['Agentes e contas', true, true]);
  assert.equal(textOf(s.tabs()[0]), 'Contas');
  assert.equal(s.said('count'), '4 de 8 disponíveis');
  assert.equal(s.state('team'), 'Pausada');
  for (const text of [s.said('waiting'), ...IDS.map(s.text)]) assert.doesNotMatch(text, ENGLISH);
});

test('#919 the page changes language when it is shown again', async () => {
  const s = await open();
  assert.equal(s.said('count'), '4 of 8 available');
  s.page.run("I18n.setLanguage('pt-BR')");
  await settle(20);
  await s.visit();
  assert.deepEqual([s.said('count'), titles(s.page).includes('Agentes e contas')], ['4 de 8 disponíveis', true]);
});

test('a weekly-only plan omits the empty five-hour window and preserves official zero', async () => {
  const s = await open({ list: listOf([subscription('single', { provider: 'codex', type: null, windows: {
    'five-hour': UNKNOWN, weekly: used(0, '2030-01-12T12:00:00.000Z'),
  } })]) });
  assert.equal(s.row('single').querySelectorAll('.acv2-figure').length, 1);
  assert.match(s.text('single'), /0%/);
  assert.doesNotMatch(s.text('single'), /unknown|no use today|5 hours/i);
});
