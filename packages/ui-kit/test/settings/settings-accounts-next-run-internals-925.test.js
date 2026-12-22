// #925, the developer's cases of the next run's card (packages/ui-kit/views/settings/settings-accounts-distribution.js), beside the
// acceptance ones: the words of Smart's reason for each shape of `comparison`, and when a flag makes the page read again.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, settle } = require('../agent-chat-page-harness');

const NAMES = { a: 'Alfa', b: 'Bravo', c: 'Chave', d: 'Delta' };
const score = (accountId, pointsLeft, hoursLeft, window = 'weekly') => ({ accountId, window, pointsLeft, hoursLeft, perHour: pointsLeft / hoursLeft });

// Distribution open under Smart, with this pick as the forecast
async function open(id, reason, comparison, states = {}) {
  const settings = { setupDone: true, accountsV2: true, accountsAlternating: true, accountsSmart: true };
  const accounts = Object.entries(NAMES).map(([key, name], position) => ({
    id: key, name, provider: 'claude', type: 'subscription', position, state: states[key] ?? 'connected', available: true, reasons: [], limits: {}, windows: {},
    today: { usd: 0, tokens: { total: 0 }, complete: true, estimated: false },
  }));
  const distribution = { strategy: 'smart', strategyInForce: 'smart', threshold: 90, reserve: true, policy: 'subscriptions-and-api', order: Object.keys(NAMES) };
  const next = { run: { title: 'Run' }, provider: 'claude', model: 'claude-opus-5-5', account: { id, name: NAMES[id] }, reason, comparison };
  const page = await loadPage({
    api: {
      getSettings: async () => ({ ...settings }),
      accountStatus: async () => ({ signedIn: true, loginCommand: null }),
      listAccounts: async () => ({ ok: true, revision: 1, exclusiveUse: null, waiting: [], connectionTypes: [], distribution, accounts }),
      nextRunAccount: async () => JSON.parse(JSON.stringify({ ok: true, next })),
    },
  });
  page.sandbox.Settings.open('agents', {});
  await settle(30);
  return {
    page,
    settings,
    reason: () => page.document.querySelector('[data-testid="accounts-v2-dist-next-reason"]').textContent.replace(/\s+/g, ' ').trim(),
    rows: () => Array.from(page.document.querySelectorAll('[data-testid="accounts-v2-dist-row"]')).map((row) => [
      row.hasAttribute('data-next'), row.querySelector('[data-testid="accounts-v2-dist-state"]').textContent.trim()]),
    aside: () => page.document.querySelector('.acv2-next-renews')?.textContent.trim() ?? null,
  };
}

test('#925 the best subscription that does not renew first is explained by its quota per hour', async () => {
  const s = await open('a', 'below-threshold', { subscriptions: [score('a', 80, 4), score('b', 1, 2)] });
  assert.match(s.reason(), /^Alfa goes first among the subscriptions: it has the most quota to use per hour/);
  assert.match(s.reason(), /Bravo has 1 point of its week left/);
  assert.equal(s.aside(), 'Renews in 4 hr');
});

test('#925 a time is said in its two largest units, and never as zero', async () => {
  const s = await open('a', 'below-threshold', { subscriptions: [score('a', 20, 1 / 60), score('b', 20, 52.5), score('d', 20, 24.1, 'five-hour')] });
  assert.match(s.reason(), /Alfa has 20 points of its week left to use and renews in 1 min\./);
  assert.match(s.reason(), /renews in 2 days 4 hr\./);
  assert.match(s.reason(), /Delta has 20 points of its 5 hours left to use and renews in 1 day\./);
});

test('#925 one subscription is not compared, and in the reserve the card says so', async () => {
  const one = await open('a', 'below-threshold', { subscriptions: [score('a', 20, 2)] });
  assert.match(one.reason(), /^It is the first available subscription in your order/);
  assert.doesNotMatch(one.reason(), /among the subscriptions/);
  const reserve = await open('a', 'reserve', { subscriptions: [score('a', 8, 2), score('b', 8, 9)] });
  assert.match(reserve.reason(), /^The available subscriptions reached their switching threshold, so the reserve is used\. Alfa goes first/);
});

test('#925 with a prepaid account expected, the best subscription and the runs of each are told, with no renewal of its own', async () => {
  const s = await open('c', 'within-limits', { subscriptions: [score('a', 20, 9), score('b', 60, 3)], runs: [{ accountId: 'b', runs: 2 }, { accountId: 'c', runs: 0 }] });
  assert.match(s.reason(), /^Bravo goes first among the subscriptions: its remaining quota renews sooner/);
  assert.match(s.reason(), /between the subscription and the prepaid accounts.*: Bravo \(2\) and Chave \(0\)\.$/);
  assert.equal(s.aside(), null);
  const prepaid = await open('c', 'within-limits', { subscriptions: [], runs: [{ accountId: 'c', runs: 0 }, { accountId: 'gone', runs: 0 }] });
  assert.match(prepaid.reason(), /^The runs in progress decide between the prepaid accounts.*: Chave \(0\) and a removed account \(0\)\.$/);
});

test('#925 with only postpaid accounts left the reason is the one of the code', async () => {
  const s = await open('c', 'within-limits', { subscriptions: [] });
  assert.equal(s.reason(), 'It is an API account still within the limits you set.');
});

test('#925 only a change of a strategy flag reads the accounts again', async () => {
  const s = await open('a', 'below-threshold', { subscriptions: [score('a', 20, 2)] });
  const emit = async (patch) => {
    Object.assign(s.settings, patch);
    for (const fn of s.page.handlers.onSettingsChanged) fn({ ...s.settings });
    await settle(30);
    return s.page.callsTo('listAccounts').length;
  };
  const before = s.page.callsTo('listAccounts').length;
  assert.equal(await emit({ costUnit: 'dollars' }), before);
  assert.equal(await emit({ accountsSmart: false }), before + 1);
});

test('#925 only the row of the expected account is marked, and a state other than Connected stays said', async () => {
  const s = await open('b', 'below-threshold', { subscriptions: [score('b', 20, 2)] });
  assert.deepEqual(s.rows(), [[false, 'Connected'], [true, 'Next run'], [false, 'Connected'], [false, 'Connected']]);
  const limited = await open('b', 'reserve', { subscriptions: [score('b', 20, 2)] }, { b: 'limit-reached' });
  assert.equal(limited.rows()[1][0], true);
  assert.notEqual(limited.rows()[1][1], 'Next run');
});
