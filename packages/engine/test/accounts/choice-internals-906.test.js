// #906: what the acceptance tests leave open in domains/accounts/choice.js: who counts as passed over, an account
// that does not exist and a price that is only partly a number.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { layout } = require('../../domains/workspace/workspace');
const { writeSettings } = require('../../domains/workspace/settings');
const { writeConfig, writeState } = require('../../domains/accounts/store');
const { chooseAccount, describeAccount } = require('../../domains/accounts/choice');

const NOW = Date.parse('2026-12-16T15:00:00.000Z');
const READ_AT = '2026-12-16T14:00:00.000Z';
const END = '2026-12-16T17:00:00.000Z';
const MODEL = 'claude-haiku-5-5';

// accounts: id → the percentage of its five-hour window, or 'api'
async function setUp(t, accounts, config = {}, settings = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'choice-internals-906-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const ws = layout(dir);
  writeSettings(ws, { timeZone: 'UTC', accountsV2: true, ...settings });
  const ids = Object.keys(accounts);
  const apis = ids.filter((id) => accounts[id] === 'api');
  await writeConfig(ws, /** @type {any} */ ({
    accounts: ids.map((id) => ({ id, name: id, provider: 'claude', type: apis.includes(id) ? 'api' : 'subscription' })),
    order: ids,
    limits: Object.fromEntries(apis.map((id) => [id, { dailyUsd: 10 }])),
    ...config,
  }), { revision: 0 });
  const windows = (usedPercent) => ({ 'five-hour': { reading: { usedPercent, readAt: READ_AT, end: END, noLimit: false } } });
  await writeState(ws, /** @type {any} */ ({
    accounts: Object.fromEntries(ids.filter((id) => !apis.includes(id)).map((id) => [id, { windows: windows(accounts[id]) }])),
  }), { revision: 0 });
  return ws;
}
const choose = (ws, model = MODEL) => chooseAccount(ws, { provider: 'claude', model, now: NOW });

test('#906 an account after the pick that no pass tried is not listed as skipped', async (t) => {
  const answer = choose(await setUp(t, { a: 100, b: 10, c: 100 }));
  assert.equal(answer.wait, undefined);
  assert.deepEqual(answer.skipped, [{ accountId: 'a', state: 'limit-reached', reasons: ['quota'] }]);
});

test('#906 a pick from the reserve lists the accounts the first pass tried, also after it in the order', async (t) => {
  const answer = choose(await setUp(t, { a: 92, b: 100 }, { reserve: true }));
  assert.equal(answer.wait ? 'wait' : answer.account.id, 'a');
  assert.deepEqual(answer.skipped, [{ accountId: 'b', state: 'limit-reached', reasons: ['quota'] }]);
});

test('#906 under api-reserve an API account ahead of the picked subscription was passed over by the policy', async (t) => {
  const answer = choose(await setUp(t, { api: 'api', a: 10 }, { policy: 'api-reserve' }));
  assert.deepEqual(answer.skipped, [{ accountId: 'api', state: 'connected', reasons: ['policy'] }]);
});

test('#906 an account that is not in config.json has no description', async (t) => {
  const ws = await setUp(t, { a: 10 });
  assert.throws(() => describeAccount(ws, { accountId: 'ghost', now: NOW }), /No account "ghost"/);
});

test('#906 a price whose cache figure is not a number counts as unknown', async (t) => {
  const prices = { 'claude-opus-5-5': { input: 5, output: 25, cache_read: 'cheap' } };
  const answer = choose(await setUp(t, { api: 'api' }, { policy: 'subscriptions-and-api' }, { prices }), 'claude-opus-5-5');
  assert.deepEqual(answer.skipped[0].reasons, ['unknown-price']);
});
