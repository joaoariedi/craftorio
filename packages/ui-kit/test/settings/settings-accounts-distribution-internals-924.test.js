// #924 what the acceptance tests of the Distribution tab leave out (packages/ui-kit/views/settings/settings-accounts-distribution.js):
// a limits dialog whose account another window changes, the changes behind a refused one, and a row's select whose list is open.
// Same seam as settings-accounts-distribution-924.test.js, on a smaller fake engine.
const test = require('node:test');
const assert = require('node:assert/strict');
const I18n = require('@craftorio/shared/i18n');
const { deferred, loadPage, settle } = require('../agent-chat-page-harness');

test.afterEach(() => I18n.setLanguage('en'));

const TODAY = { usd: 0, tokens: { total: 0 }, complete: true, estimated: false, models: [], tokensComplete: true };
const account = (id, fields = {}) => ({ id, name: `Account ${id}`, provider: 'claude', type: 'subscription', state: 'connected', available: true, reasons: [], limits: {}, today: TODAY, windows: {}, ...fields });
const apiAccount = (id, limits, fields = {}) => account(id, { type: 'api', windows: undefined, limits, balance: { usd: null, minUsd: limits.minBalanceUsd ?? null, source: 'unknown' }, periods: [], ...fields });

async function open(accounts) {
  const engine = { revision: 1, accounts, distribution: { strategy: 'priority', strategyInForce: 'priority', threshold: 90, reserve: false, policy: 'subscriptions-only' }, hold: null, refusal: null };
  const saving = (change) => async (revision, ...args) => {
    await engine.hold;
    if (engine.refusal) return { ok: false, reason: engine.refusal, message: 'raw' };
    if (revision !== engine.revision) return { ok: false, reason: 'stale-revision', message: 'raw' };
    change(...args);
    engine.revision += 1;
    return { ok: true, revision: engine.revision };
  };
  const setLimits = (id, limits) => { engine.accounts = engine.accounts.map((a) => (a.id === id ? { ...a, limits } : a)); };
  const page = await loadPage({
    api: {
      getSettings: async () => ({ setupDone: true, accountsV2: true, timeZone: 'America/Sao_Paulo' }),
      accountStatus: async () => ({ signedIn: true, loginCommand: null }),
      listAccounts: async () => structuredClone({ ok: true, revision: engine.revision, exclusiveUse: null, waiting: [], connectionTypes: [], recordedSince: null, distribution: { ...engine.distribution, order: engine.accounts.map((a) => a.id) }, accounts: engine.accounts.map((a, position) => ({ ...a, position })) }),
      nextRunAccount: async () => ({ ok: true, next: null }),
      saveAccountDistribution: saving((_strategy, threshold, reserve) => {
        if (threshold !== undefined) engine.distribution.threshold = threshold;
        if (reserve !== undefined) engine.distribution.reserve = reserve;
      }),
      setAccountLimits: saving((id, limits) => setLimits(id, JSON.parse(JSON.stringify(limits)))),
    },
  });
  const find = (id) => page.document.querySelector(`[data-testid="accounts-v2-${id}"]`);
  const { Event } = page.dom.classes;
  page.sandbox.Settings.open('agents', {});
  await settle(30);
  page.document.getElementById('agents-tab-distribution').click();
  await settle(20);
  return {
    engine, find, page, setLimits,
    limitsOf: (id) => engine.accounts.find((a) => a.id === id).limits,
    click: async (id) => { find(id).click(); await settle(30); },
    change: async (id, value) => { find(id).value = value; find(id).dispatchEvent(new Event('change', { bubbles: true })); await settle(30); },
    type: (id, text) => page.dom.type(find(id), text),
    async refresh() { for (const fn of page.handlers.onAccountsChanged) fn({}); await settle(30); },
  };
}

test('#924 a cap not touched in the dialog keeps what another window saved, also after a stale save', async () => {
  const s = await open([apiAccount('key', { dailyUsd: 100, monthlyUsd: 1200 })]);
  await s.click('dist-limits');
  s.type('limits-daily', '30');
  s.setLimits('key', { dailyUsd: 100, weeklyUsd: 50, monthlyUsd: 900 });
  s.engine.revision += 1;
  await s.click('limits-save');
  assert.deepEqual(['daily', 'weekly', 'monthly'].map((f) => s.find(`limits-${f}`).value), ['30', '50.00', '900.00']);
  await s.click('limits-save');
  assert.deepEqual(s.limitsOf('key'), { dailyUsd: 30, weeklyUsd: 50, monthlyUsd: 900 });
});

test('#924 a saved amount the field rounds is not changed by saving another one', async () => {
  const s = await open([apiAccount('key', { dailyUsd: 10.125, monthlyUsd: 1200 })]);
  await s.click('dist-limits');
  s.type('limits-monthly', '1000');
  await s.click('limits-save');
  assert.deepEqual(s.limitsOf('key'), { dailyUsd: 10.125, monthlyUsd: 1000 });
});

test('#924 the dialog closes when its account leaves the list, and follows how another window says it is charged', async () => {
  const s = await open([apiAccount('key', {})]);
  await s.click('dist-limits');
  assert.equal(!!s.find('limits-billing'), true);
  s.setLimits('key', { weeklyUsd: 40 });
  await s.refresh();
  assert.deepEqual([!!s.find('limits-billing'), s.find('limits-weekly').value], [false, '40.00']);
  s.engine.accounts = [account('other')];
  await s.refresh();
  assert.equal(s.find('limits-form'), null);
});

test('#924 the changes behind a refused one are dropped, and the page shows the saved values', async () => {
  const s = await open([account('a'), account('b')]);
  const first = deferred();
  s.engine.hold = first.promise;
  s.engine.refusal = 'exclusive-use';
  await s.change('dist-threshold', '60');
  await s.click('dist-reserve');
  first.resolve();
  await settle(60);
  assert.equal(s.page.callsTo('saveAccountDistribution').length, 1);
  assert.deepEqual([s.find('dist-threshold').value, s.find('dist-reserve').checked, !!s.find('dist-refusal')], ['90', false, true]);
  s.engine.refusal = null;
  await s.click('dist-reserve');
  assert.deepEqual([s.engine.distribution.reserve, s.find('dist-refusal')], [true, null]);
});

test('#924 a row is not drawn again while the list of its select is open, and is as it closes', async () => {
  const s = await open([account('a'), account('b')]);
  const select = s.find('dist-account-threshold');
  select.setAttribute('aria-expanded', 'true');
  s.engine.accounts = s.engine.accounts.map((a) => ({ ...a, name: `New ${a.id}` }));
  await s.refresh();
  assert.equal(select.isConnected, true);
  select.setAttribute('aria-expanded', 'false');
  select.dispatchEvent(new s.page.dom.classes.Event('focusin', { bubbles: true }));
  await settle(20);
  assert.deepEqual([select.isConnected, s.find('dist-name').textContent], [false, 'New a']);
});
