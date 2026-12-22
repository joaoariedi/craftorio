// #915 internals: the pure comparison of Smart (domains/accounts/smart.js), and what chooseAccount skips when an API
// account is left for later or takes the work.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chooseAccount } = require('../../domains/accounts/choice');
const { compareSubscriptions, shareByRuns } = require('../../domains/accounts/smart');
const { writeConfig, writeState } = require('../../domains/accounts/store');
const { writeSettings } = require('../../domains/workspace/settings');
const { layout } = require('../../domains/workspace/workspace');

const NOW = Date.parse('2026-12-16T15:00:00.000Z');
const after = (hours) => new Date(NOW + hours * 3600e3).toISOString();

test('#915 with nothing to compare there is no best subscription and nothing is missing', () => {
  assert.deepEqual(compareSubscriptions([], NOW), { best: null, subscriptions: [], missing: [] });
});

test('#915 with no subscription the prepaid accounts share the work by runs, and with none nobody wins', () => {
  assert.equal(shareByRuns(null, ['p1', 'p2'], new Map([['p1', 1]])).winner, 'p2');
  assert.deepEqual(shareByRuns(null, [], new Map()), { winner: null, runs: [] });
});

// A subscription `s` at this weekly percentage between two postpaid accounts
async function choose(t, policy, usedPercent) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-internals-915-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const ws = layout(dir);
  writeSettings(ws, { timeZone: 'UTC', accountsV2: true, accountsSmart: true });
  const account = (id, type) => ({ id, name: id, provider: 'claude', type, paused: false });
  await writeConfig(ws, /** @type {any} */ ({
    accounts: [account('p1', 'api'), account('s', 'subscription'), account('p2', 'api')],
    order: ['p1', 's', 'p2'],
    limits: { p1: { dailyUsd: 10 }, p2: { dailyUsd: 10 } },
    strategy: 'smart',
    policy,
    threshold: 90,
    reserve: false,
  }), { revision: 0 });
  const reading = (percent) => ({ reading: { usedPercent: percent, readAt: after(-1), end: after(2), noLimit: false } });
  await writeState(ws, /** @type {any} */ ({ accounts: { s: { windows: { 'five-hour': reading(10), weekly: reading(usedPercent) } } } }), { revision: 0 });
  const answer = /** @type {any} */ (chooseAccount(ws, { provider: 'claude', model: 'claude-haiku-5-5', now: NOW }));
  return { id: answer.account.id, comparison: answer.comparison, skipped: answer.skipped.map((e) => [e.accountId, ...e.reasons]) };
}

for (const policy of ['api-reserve', 'subscriptions-and-api']) {
  test(`#915 under ${policy}, the postpaid accounts kept for later are skipped by the policy`, async (t) => {
    const answer = await choose(t, policy, 50);
    assert.equal(answer.id, 's');
    assert.deepEqual(answer.skipped, [['p1', 'policy'], ['p2', 'policy']]);
    assert.equal(answer.comparison.runs, undefined);
  });

  test(`#915 under ${policy}, a postpaid account that takes the work does not skip the next one`, async (t) => {
    const answer = await choose(t, policy, 95);
    assert.equal(answer.id, 'p1');
    assert.deepEqual(answer.skipped, [['s', 'quota']]);
    assert.deepEqual(answer.comparison, { subscriptions: [] });
  });
}
