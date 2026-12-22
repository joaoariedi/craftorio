// #923 acceptance (written before the code): what `accounts:list` adds for the details of an API account, and what a new
// balance does to it. Seam: the service's channels, as a window calls them, on accounts written with the accounts' own store
// and calls written with the ledger's recordCall. No model and no CLI is called.
// The contract this file pins, from the issue:
// - today.models: [{ model, usd, tokens, share, complete, estimated }], tokens being input + output, most tokens first, a tie
//   by the model's id; share is 0 to 1 of the day's tokens; a model with no known cost has usd 0 and complete false
// - today.tokensComplete: false when a call of the day reported no tokens or the ledger has a damaged line
// - periods[].complete and balance.complete: false when a call they count has no known cost or the ledger has a damaged line
// Assumption: balance.complete says nothing of a balance that was never given, so it is not checked there.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { recordCall } = require('../../domains/accounts/ledger');
const { writeConfig, writeState } = require('../../domains/accounts/store');
const { writeSettings } = require('../../domains/workspace/settings');
const { makeService } = require('../service/helpers');

const HOUR = 3600e3;
const DAY = 24 * HOUR;
const OPUS = 'claude-opus-5-5';
const SONNET = 'claude-sonnet-5-5';
const HAIKU = 'claude-haiku-5-5';
const PRICED = 'model-priced'; // by the owner: $2 for a million input tokens
const UNPRICED = 'model-with-no-price';

const tokens = (input, output = 0, cache = 0) => ({ input, output, cache_read: cache, cache_write: cache });

// A zone where it is about noon now, so a call of a moment ago is always of today (Etc/GMT-3 is UTC+3)
function noonZone() {
  const east = 12 - new Date().getUTCHours();
  if (!east) return 'UTC';
  return `Etc/GMT${east > 0 ? '-' : '+'}${Math.abs(east)}`;
}

// The API accounts "key", with these limits, and "other". balance: what "key" had an hour ago, null for never given
async function setup(t, { limits = { dailyUsd: 10, weeklyUsd: 40, monthlyUsd: 100 }, balance = null } = {}) {
  const { service, api } = makeService(t);
  const ws = service.workspace();
  const now = Date.now();
  writeSettings(ws, { accountsV2: true, timeZone: noonZone(), prices: { [PRICED]: { input: 2, output: 10 } } });
  const account = (id) => ({ id, name: `Account ${id}`, provider: 'claude', type: 'api', dir: path.join(ws.root, 'profiles-923', id), paused: false });
  await writeConfig(ws, /** @type {any} */ ({
    accounts: [account('key'), account('other')], order: ['key', 'other'], limits: { key: limits, other: { dailyUsd: 10 } }, importedAt: '2026-12-01T10:00:00.000Z',
  }), { revision: 0 });
  if (balance !== null) {
    await writeState(ws, /** @type {any} */ ({ accounts: { key: { balance: { usd: balance, updatedAt: new Date(now - HOUR).toISOString() } } } }), { revision: 0 });
  }

  let calls = 0;
  const list = async () => {
    const answer = await api['accounts:list']();
    assert.equal(answer.ok, true, JSON.stringify(answer));
    return answer;
  };
  const key = async () => (await list()).accounts.find((a) => a.id === 'key');
  return {
    list, key, ws, api,
    // ago: ms before now; a call with no time given is of this moment
    call: (model, used, usd, { ago = 0, ...more } = {}) => recordCall(ws, { id: `call-${++calls}`, time: new Date(Date.now() - ago).toISOString(), accountId: 'key', model, tokens: used, usd, runId: null, ...more }),
    damage: () => fs.appendFileSync(path.join(ws.root, 'accounts', 'ledger.jsonl'), '{"id":"cut","time":"2026-12-16T14:0\n'),
    today: async () => (await key()).today,
    complete: async () => Object.fromEntries((await key()).periods.map((p) => [p.period, p.complete])),
    async updateBalance(usd) {
      const { revision } = await list();
      const answer = await api['accounts:updateBalance']({ revision, accountId: 'key', usd });
      assert.equal(answer.ok, true, JSON.stringify(answer));
      return answer;
    },
  };
}

// ---- Today by model --------------------------------------------------------------------------------------------

test('#923 today\'s models go from most to least tokens, each with its dollars, tokens and share, and a tie goes by the id', async (t) => {
  const s = await setup(t);
  await s.call(SONNET, tokens(100, 100), 2);
  await s.call(OPUS, tokens(500, 50), 0.5);
  await s.call(HAIKU, tokens(150, 50), 0.125);
  await s.call(OPUS, tokens(40, 10), 0.25);
  const known = { complete: true, estimated: false };
  assert.deepEqual((await s.today()).models, [
    { model: OPUS, usd: 0.75, tokens: 600, share: 0.6, ...known },
    { model: HAIKU, usd: 0.125, tokens: 200, share: 0.2, ...known },
    { model: SONNET, usd: 2, tokens: 200, share: 0.2, ...known },
  ]);
});

test('#923 the models add up to today\'s tokens, which leave the cache out, and to today\'s dollars', async (t) => {
  const s = await setup(t);
  await s.call(OPUS, tokens(700, 33, 9000), 1.5);
  await s.call(SONNET, tokens(11, 3, 500), 0.25);
  const { usd, tokens: { total }, models } = await s.today();
  const sum = (field) => models?.reduce((all, m) => all + m[field], 0);
  assert.deepEqual([total, usd, sum('tokens'), sum('usd')], [747, 1.75, 747, 1.75]);
});

test('#923 the calls of another day, of another account and of a simulation are in no model of today', async (t) => {
  const s = await setup(t);
  await s.call(OPUS, tokens(10), 1);
  await s.call('yesterday', tokens(99), 1, { ago: DAY });
  await s.call('other-account', tokens(99), 1, { accountId: 'other' });
  await s.call('simulated', tokens(99), 1, { simulated: true });
  assert.deepEqual((await s.today()).models?.map(({ model, share }) => [model, share]), [[OPUS, 1]]);
});

test('#923 a day with no call has no models and nothing missing', async (t) => {
  const s = await setup(t);
  const { models, tokensComplete, complete } = await s.today();
  assert.deepEqual([models, tokensComplete, complete], [[], true, true]);
});

test('#923 only the model whose dollars were calculated from tokens is an estimate', async (t) => {
  const s = await setup(t);
  await s.call(PRICED, tokens(1000000), null);
  await s.call(OPUS, tokens(10), 1);
  assert.deepEqual((await s.today()).models?.map(({ model, usd, complete, estimated }) => [model, usd, complete, estimated]), [
    [PRICED, 2, true, true], [OPUS, 1, true, false],
  ]);
});

test('#923 a model with no known cost has zero dollars and is not complete, and one known in part keeps what is known', async (t) => {
  const s = await setup(t);
  await s.call(UNPRICED, tokens(30), null);
  await s.call(OPUS, tokens(10), 0.5);
  await s.call(OPUS, null, null);
  assert.deepEqual((await s.today()).models?.map(({ model, usd, complete }) => [model, usd, complete]), [[UNPRICED, 0, false], [OPUS, 0.5, false]]);
});

// ---- Whether the day's tokens are all known ------------------------------------------------------------------------

test('#923 a call with a cost and no tokens leaves today\'s tokens not complete and its dollars complete', async (t) => {
  const s = await setup(t);
  await s.call(OPUS, tokens(10), 1);
  await s.call(OPUS, null, 2);
  const { usd, complete, tokensComplete } = await s.today();
  assert.deepEqual([usd, complete, tokensComplete], [3, true, false]);
});

test('#923 a call with tokens and no known cost leaves today\'s dollars not complete and its tokens complete', async (t) => {
  const s = await setup(t);
  await s.call(UNPRICED, tokens(10), null);
  const { complete, tokensComplete } = await s.today();
  assert.deepEqual([complete, tokensComplete], [false, true]);
});

test('#923 a call of another day with no tokens leaves today\'s tokens complete', async (t) => {
  const s = await setup(t);
  await s.call(OPUS, tokens(10), 1);
  await s.call(OPUS, null, 1, { ago: DAY });
  assert.equal((await s.today()).tokensComplete, true);
});

test('#923 a damaged line of the ledger leaves today\'s tokens, every period and the balance not complete', async (t) => {
  const s = await setup(t, { limits: { minBalanceUsd: 5, dailyUsd: 10, monthlyUsd: 100 }, balance: 42 });
  await s.call(OPUS, tokens(10), 1);
  s.damage();
  assert.deepEqual([(await s.today()).tokensComplete, await s.complete(), (await s.key()).balance.complete], [false, { day: false, month: false }, false]);
});

// ---- Whether the spending of a period is all known -------------------------------------------------------------------

test('#923 a period whose calls all have a cost is complete, also when it was calculated from tokens', async (t) => {
  const s = await setup(t);
  await s.call(OPUS, tokens(10), 1);
  await s.call(PRICED, tokens(1000000), null);
  const { periods } = await s.key();
  assert.deepEqual(periods.map((p) => [p.period, p.complete, p.source]), [['day', true, 'estimate'], ['week', true, 'estimate'], ['month', true, 'estimate']]);
});

test('#923 a call of unknown cost leaves the periods that count it not complete, with the spending that is known', async (t) => {
  const s = await setup(t);
  await s.call(OPUS, tokens(10), 4);
  await s.call(UNPRICED, tokens(10), null);
  const { periods } = await s.key();
  assert.deepEqual(periods.map((p) => [p.period, p.usd, p.leftUsd, p.complete]), [['day', 4, 6, false], ['week', 4, 36, false], ['month', 4, 96, false]]);
});

test('#923 a period none of whose spending is known is not complete and keeps its unknown amount', async (t) => {
  const s = await setup(t, { limits: { dailyUsd: 10 } });
  await s.call(UNPRICED, tokens(10), null);
  const [{ usd, leftUsd, source, complete }] = (await s.key()).periods;
  assert.deepEqual({ usd, leftUsd, source, complete }, { usd: null, leftUsd: null, source: 'unknown', complete: false });
});

test('#923 a call of unknown cost of another day, account or simulation leaves the day complete', async (t) => {
  const s = await setup(t);
  await s.call(OPUS, tokens(10), 1);
  await s.call(UNPRICED, tokens(10), null, { ago: DAY });
  await s.call(UNPRICED, tokens(10), null, { accountId: 'other' });
  await s.call(UNPRICED, tokens(10), null, { simulated: true });
  assert.equal((await s.complete()).day, true);
});

test('#923 guard: the figures a period and the balance already had keep their values', async (t) => {
  const s = await setup(t, { limits: { minBalanceUsd: 5, dailyUsd: 10 }, balance: 42 });
  await s.call(OPUS, tokens(10), 4);
  const { balance, periods } = await s.key();
  const [{ period, usd, capUsd, leftUsd, source }] = periods;
  assert.deepEqual([{ period, usd, capUsd, leftUsd, source }, { usd: balance.usd, minUsd: balance.minUsd, source: balance.source }], [
    { period: 'day', usd: 4, capUsd: 10, leftUsd: 6, source: 'official' }, { usd: 38, minUsd: 5, source: 'estimate' },
  ]);
});

// ---- The balance ---------------------------------------------------------------------------------------------------------

test('#923 a balance lowered by calls that all have a cost is complete', async (t) => {
  const s = await setup(t, { limits: { minBalanceUsd: 5 }, balance: 42 });
  await s.call(OPUS, tokens(10), 2);
  const { usd, complete } = (await s.key()).balance;
  assert.deepEqual([usd, complete], [40, true]);
});

test('#923 a call of unknown cost after the balance was given leaves it not complete, one before it does not', async (t) => {
  const s = await setup(t, { limits: { minBalanceUsd: 5 }, balance: 42 });
  await s.call(UNPRICED, tokens(10), null, { ago: 2 * HOUR });
  const before = (await s.key()).balance.complete;
  await s.call(UNPRICED, tokens(10), null);
  const { usd, complete } = (await s.key()).balance;
  assert.deepEqual([before, usd, complete], [true, 42, false]);
});

test('#923 a new balance starts complete again, whatever was unknown before it', async (t) => {
  const s = await setup(t, { limits: { minBalanceUsd: 5 }, balance: 42 });
  await s.call(UNPRICED, tokens(10), null, { ago: HOUR / 2 });
  const before = (await s.key()).balance.complete;
  await s.updateBalance(30);
  const { usd, complete } = (await s.key()).balance;
  assert.deepEqual([before, usd, complete], [false, 30, true]);
});

test('#923 guard: a call recorded after a new balance lowers it by its cost, a simulated one does not', async (t) => {
  const s = await setup(t, { limits: { minBalanceUsd: 5 }, balance: 2 });
  await s.updateBalance(42);
  await s.call(OPUS, tokens(10), 1.5);
  await s.call(OPUS, tokens(10), 9, { simulated: true });
  assert.equal((await s.key()).balance.usd, 40.5);
});

test('#923 guard: a larger balance makes an account at its minimum available again, and the revision does not change', async (t) => {
  const s = await setup(t, { limits: { minBalanceUsd: 5 }, balance: 5 });
  const before = await s.list();
  const { revision } = await s.updateBalance(42);
  const after = await s.list();
  const seen = ({ accounts }) => [accounts[0].state, accounts[0].available, accounts.filter((a) => a.available).length];
  assert.deepEqual([seen(before), seen(after)], [['protected-balance', false, 1], ['connected', true, 2]]);
  assert.deepEqual([revision, after.revision], [before.revision, before.revision]);
});

for (const [what, usd] of /** @type {[string, number][]} */ ([['equal to', 5], ['under', 4.99], ['of US$ 0, under', 0]])) {
  test(`#923 guard: a new balance ${what} the minimum keeps the account at Protected balance`, async (t) => {
    const s = await setup(t, { limits: { minBalanceUsd: 5 }, balance: 2 });
    await s.updateBalance(usd);
    const { state, available, balance } = await s.key();
    assert.deepEqual([state, available, balance.usd], ['protected-balance', false, usd]);
  });
}

test('prepaid progress starts again at each manually reported balance', async t => {
  const s = await setup(t, { limits: { minBalanceUsd: 1 }, balance: 200 });
  await s.call(OPUS, tokens(10), 50);
  const before = (await s.key()).balance;
  assert.deepEqual([before.initialUsd, before.usd, before.minUsd], [200, 150, 1]);
  await s.updateBalance(300);
  const after = (await s.key()).balance;
  assert.deepEqual([after.initialUsd, after.usd, after.minUsd], [300, 300, 1]);
});

test('the API asks only after a missing report and one approval is scoped and consumed at dispatch', async t => {
  const s = await setup(t, { limits: { dailyUsd: 10 } });
  assert.deepEqual((await s.key()).unpricedModels, []);
  await s.call(OPUS, tokens(10), null);
  const key = await s.key();
  assert.ok(key.unpricedModels.includes('claude-opus-5-5'));
  assert.ok(!key.unpricedModels.includes('claude-haiku-5-5'));
  const { revision } = await s.list();
  const approve = s.api['accounts:approveCall'];
  const request = { revision, accountId: 'key', model: OPUS, confirmCharges: true };
  assert.equal((await approve({ ...request, confirmCharges: false })).ok, false);
  assert.equal((await approve({ ...request, revision: 0 })).ok, false);
  assert.equal((await approve(request)).ok, true);
  assert.deepEqual((await s.key()).approvedModels, [OPUS]);
  assert.deepEqual((await s.list()).accounts.find(a => a.id === 'other').approvedModels, []);
  const { guardTurn } = require('../../domains/accounts/guarded-turn');
  const call = () => guardTurn(s.ws, {
    accountId: 'key', model: OPUS, providerType: 'claude-code', runId: null, simulated: false,
    checkBudget() {}, started: () => true, warn: assert.fail,
    call: async () => ({ usage: tokens(10), costUsd: null }),
  });
  const results = await Promise.allSettled([call(), call()]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  await assert.rejects(call(), { code: 'CALL_REFUSED' });
  assert.deepEqual((await s.key()).approvedModels, []);
});
