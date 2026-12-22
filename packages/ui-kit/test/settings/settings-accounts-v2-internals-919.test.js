// #919 the insides of Settings › Agents and accounts (packages/ui-kit/views/settings/settings-accounts-v2.js) that the
// acceptance test leaves open: the flag turned off with the page drawn, the focus on a row through a refresh, an old
// answer that comes late, figures that are not all known, another workspace, a run that starts to wait and an
// interval that cannot be saved.
const test = require('node:test');
const assert = require('node:assert/strict');
const { textOf } = require('../mini-dom');
const { deferred, loadPage, settle } = require('../agent-chat-page-harness');

const NO_USE = { usd: 0, tokens: { input: 0, output: 0, cache: 0, total: 0 }, complete: true, estimated: false };
const account = (id, position, fields = {}) => ({
  id, name: id, provider: 'claude', type: 'api', dir: null, state: 'connected', available: true, reasons: [], limits: {}, position, today: NO_USE,
  balance: { usd: null, minUsd: null, source: 'unknown' }, periods: [], ...fields,
});
const listOf = (...accounts) => ({ ok: true, revision: 1, exclusiveUse: null, waiting: [], accounts, distribution: {} });

async function open(answers, api = {}) {
  const saved = { setupDone: true, accountsV2: true, timeZone: 'UTC' };
  const page = await loadPage({
    api: {
      getSettings: async () => structuredClone(saved),
      accountStatus: async () => ({ signedIn: true, loginCommand: null }),
      listAccounts: async () => answers.list(),
      nextRunAccount: async () => ({ ok: true, next: null }),
      ...api,
    },
  });
  page.sandbox.Settings.open('agents');
  await settle(30);
  const row = (id) => page.$(`[data-testid="accounts-v2-row"][data-account-id="${id}"]`);
  const fire = async (event, value = {}) => { for (const fn of page.handlers[event] || []) fn(value); await settle(30); };
  return { fire, page, row, saved };
}

test('#919 the flag turned off with the page open gives today\'s page back', async () => {
  const { fire, page, saved } = await open({ list: () => listOf(account('a', 0)) });
  saved.accountsV2 = false;
  await fire('onSettingsChanged', { ...saved });
  const section = page.$('[data-spage="agents"]');
  assert.equal(section.querySelectorAll('[role="tab"], [role="tabpanel"], [data-acv2]').length, 0);
  for (const selector of ['#set-tools', '#set-fallbacks', '#set-accounts', '#set-account-cooldown', '#set-model-limits', '#btn-fallbacks-save']) {
    assert.equal(!!page.$(selector) && !page.$(selector).closest('.hidden'), true, selector);
  }
  assert.equal(page.$('#set-accounts').innerHTML === '', false, 'today\'s accounts are drawn');
  assert.equal(textOf(page.$('#settings-clis-title')), 'Agents & CLIs');
  assert.equal(textOf(page.$('#sidebar-menu .nav-item[data-view="settings"][data-tab="agents"] .nav-label')), 'Agents & CLIs');
});

test('#919 the page follows the engine only from the first time the flag is on, and once', async () => {
  const { fire, page, saved } = await open({ list: () => listOf(account('a', 0)) }, { getSettings: async () => ({ setupDone: true, timeZone: 'UTC' }) });
  const listeners = () => ['onAccountsChanged', 'onRunQueueChanged'].map((event) => (page.handlers[event] || []).length);
  const off = listeners();
  for (const accountsV2 of [true, false, true]) {
    page.sandbox.__settings = { ...saved, accountsV2 };
    page.run('state.settings = __settings');
    await fire('onSettingsChanged', page.sandbox.__settings);
  }
  assert.deepEqual(listeners(), off.map((n) => n + 1));
  assert.equal(!!page.$('[data-testid="accounts-v2-row"][data-account-id="a"]'), true);
});

test('#919 a refresh keeps the focus on its row',async () => {
  let name = 'first';
  const { fire, page, row } = await open({ list: () => listOf(account('a', 0), account('b', 1, { name })) });
  row('b').focus();
  name = 'second';
  await fire('onAccountsChanged');
  assert.match(textOf(row('b')), /second/);
  assert.equal(page.document.activeElement === row('b'), true);
});

test('#919 an answer older than the one drawn is left out', async () => {
  const slow = deferred();
  const answers = { list: () => listOf(account('a', 0)) };
  const { fire, row } = await open(answers);
  answers.list = () => slow.promise;
  await fire('onAccountsChanged');
  answers.list = () => listOf(account('a', 0, { name: 'new' }));
  await fire('onAccountsChanged');
  slow.resolve(listOf(account('a', 0, { name: 'old' })));
  await settle(30);
  assert.match(textOf(row('a')), /new/);
});

test('#919 spending that is not known is said, and the period whose rest is known decides', async () => {
  const period = (name, usd, capUsd, source) => ({ period: name, usd, capUsd, leftUsd: usd === null ? null : capUsd - usd, resetsAt: '2030-01-11T03:00:00.000Z', source });
  const { row } = await open({
    list: () => listOf(
      account('mixed', 0, { periods: [period('day', null, 10, 'unknown'), period('week', 3, 70, 'estimate')] }),
      account('none', 1, { periods: [period('month', null, 90, 'unknown')], today: { ...NO_USE, complete: false } }),
    ),
  });
  assert.match(textOf(row('mixed')), /Spent this week.*3\.00.*70\.00.*67\.00 left.*estimate/);
  assert.match(textOf(row('none')), /Spent this month.*unknown.*90\.00.*Use today: unknown/);
  assert.doesNotMatch(textOf(row('none')), /\b0\.00/);
});

test('#919 an expired subscription says where to sign in, in place of its old figures, and a daily cap says the day once', async () => {
  const day = { period: 'day', usd: 31.2, capUsd: 40, leftUsd: 8.8, resetsAt: '2030-01-11T03:00:00.000Z', source: 'official' };
  const { row } = await open({
    list: () => listOf(
      account('old', 0, { type: 'subscription', state: 'session-expired', available: false, reasons: ['sign-in-again'], windows: { 'five-hour': { usedPercent: 12, leftPercent: 88, source: 'estimate', tokens: 10, end: null, noLimit: false } } }),
      account('daily', 1, { periods: [day], today: { ...NO_USE, usd: 31.2 } }),
    ),
  });
  assert.match(textOf(row('old')), /Session expired.*Sign in from the built-in terminal/);
  assert.doesNotMatch(textOf(row('old')), /12\s?%/);
  assert.equal(textOf(row('daily')).match(/31\.20/g).length, 1);
});

// The app signs in to subscriptions only: accounts:sign-in refuses an API account
test('#919 an API account whose session expired is not sent to the sign-in of the built-in terminal, and keeps its figures', async () => {
  const { row } = await open({
    list: () => listOf(account('key', 0, { state: 'session-expired', available: false, reasons: ['sign-in-again'], balance: { usd: 12, minUsd: 5, source: 'estimate' } })),
  });
  assert.match(textOf(row('key')), /Session expired/);
  assert.doesNotMatch(textOf(row('key')), /terminal/i);
  assert.match(textOf(row('key')), /12\.00/);
  assert.match(textOf(row('key')), /5\.00/);
});

test('#919 in another workspace the accounts of the one before are not shown while the new ones are read', async () => {
  const workspace = (root) => ({ root, runs: '/r', repos: '/p', projects: '/pr', skills: '/s', agents: '/a', workflows: '/w', registry: 'reg' });
  let current = workspace('/one');
  const answers = { list: () => listOf(account('before', 0)) };
  const { page, row } = await open(answers, {
    getWorkspace: async () => current,
    changeWorkspace: async () => { current = workspace('/two'); return current; },
  });
  assert.equal(!!row('before'), true);
  const slow = deferred();
  answers.list = () => slow.promise;
  page.$('#btn-ws-change').click();
  await settle(30);
  page.sandbox.Settings.open('agents');
  await settle(30);
  assert.equal(textOf(page.$('#set-ws-path')), '/two', 'fixture: the workspace changed');
  assert.equal(!!row('before'), false, 'the account of the workspace before is not shown');
  slow.resolve(listOf(account('after', 0)));
  await settle(30);
  assert.deepEqual([!!row('before'), !!row('after')], [false, true]);
});

test('#919 a run that starts to wait gives the notice with no change of the accounts, in words also when its reason is not known', async () => {
  let waiting = [];
  const { fire, page } = await open({ list: () => ({ ...listOf(account('a', 0)), waiting }) });
  const notice = () => page.$('[data-testid="accounts-v2-waiting"]');
  assert.equal(!!notice(), false);
  waiting = [{ runId: 'r1', title: 'Fix the login', agent: 'writer', provider: 'claude', reason: null, nextAttempt: null }];
  await fire('onEvent', { type: 'run.waiting_credits', run_id: 'r1' });
  for (let i = 0; i < 50 && !notice(); i++) await new Promise((resolve) => { setTimeout(resolve, 100); });
  assert.equal(!!notice(), true, 'the notice is shown');
  assert.match(textOf(notice()), /Fix the login/);
  assert.doesNotMatch(textOf(notice()), /null|undefined/);
});

test('#919 an interval that cannot be saved goes back to the saved one, with the error', async () => {
  const { page } = await open({ list: () => listOf(account('a', 0)) }, { setSettings: async () => { throw new Error('the disk is full'); } });
  const select = () => page.$('[data-testid="accounts-v2-interval"]');
  select().value = '120';
  select().dispatchEvent(new page.dom.classes.Event('change', { bubbles: true }));
  await settle(30);
  assert.equal(select().value, '60');
  assert.match(textOf(page.$('[data-spage="agents"]')), /the disk is full/);
});
