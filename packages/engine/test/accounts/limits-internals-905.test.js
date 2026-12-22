// #905: internal details of the limits (packages/engine/domains/accounts/limits.js) the acceptance tests
// (limits.test.js) leave out: files edited by hand, a zone that does not exist, a balance with no minimum and an
// update that cannot be saved.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { layout } = require('../../domains/workspace/workspace');
const { writeSettings } = require('../../domains/workspace/settings');
const { writeConfig, writeState } = require('../../domains/accounts/store');
const { recordCall } = require('../../domains/accounts/ledger');
const { checkLimits, updateBalance } = require('../../domains/accounts/limits');

const NOW = Date.parse('2026-12-16T15:00:00.000Z');
const CALL = { id: 'c1', time: '2026-12-16T14:00:00.000Z', accountId: 'a1', model: 'model-a', tokens: null, usd: 1, runId: null };
const QUERY = { accountId: 'a1', now: NOW };

async function withLimits(t, limits, settings = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'limits-internals-905-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const ws = layout(dir);
  writeSettings(ws, { timeZone: 'UTC', ...settings });
  await writeConfig(ws, { limits: { a1: limits } }, { revision: 0 });
  return ws;
}

test('#905 a balance whose time is not a real instant raises an error instead of ignoring the calls', async (t) => {
  const ws = await withLimits(t, { minBalanceUsd: 5 });
  await writeState(ws, { accounts: { a1: { balance: { usd: 20, updatedAt: '2026-13-01T00:00:00.000Z' } } } }, { revision: 0 });
  assert.throws(() => checkLimits(ws, QUERY), /valid time/);
});

test('#905 a cap of zero saved by hand blocks', async (t) => {
  const ws = await withLimits(t, { dailyUsd: 0 });
  assert.deepEqual(checkLimits(ws, QUERY).blockedBy, ['daily-cap']);
});

test('#905 with a zone that does not exist the answer names UTC, the one the periods were cut in', async (t) => {
  const ws = await withLimits(t, { dailyUsd: 5 });
  const settings = JSON.parse(fs.readFileSync(ws.settings, 'utf8'));
  fs.writeFileSync(ws.settings, JSON.stringify({ ...settings, timeZone: 'Mars/Olympus' }));
  const { periods, timeZone } = checkLimits(ws, QUERY);
  assert.equal(timeZone, 'UTC');
  assert.equal(periods[0].resetsAt, '2026-12-17T00:00:00.000Z');
});

test('#905 a balance left from before is not part of the answer of an account with caps only', async (t) => {
  const ws = await withLimits(t, { dailyUsd: 5 });
  await updateBalance(ws, { accountId: 'a1', usd: 0, now: NOW - 864e5 });
  await recordCall(ws, CALL);
  const { allowed, balance, estimated } = checkLimits(ws, QUERY);
  assert.deepEqual({ allowed, balance, estimated }, { allowed: true, balance: null, estimated: false });
});

test('#905 a call of unknown cost in an earlier month, after the update, leaves a prepaid answer incomplete', async (t) => {
  const ws = await withLimits(t, { minBalanceUsd: 5 });
  await updateBalance(ws, { accountId: 'a1', usd: 20, now: Date.parse('2026-10-30T12:00:00.000Z') });
  await recordCall(ws, { ...CALL, time: '2026-11-05T10:00:00.000Z', usd: null });
  const { allowed, balance, complete } = checkLimits(ws, QUERY);
  assert.deepEqual({ allowed, balance, complete }, { allowed: true, balance: { usd: 20, minUsd: 5 }, complete: false });
});

test('#905 Update balance gives up with STALE_REVISION when another write always comes first, and saves nothing', async (t) => {
  const ws = await withLimits(t, { minBalanceUsd: 5 });
  await writeState(ws, { accounts: { a1: { blockedUntil: null } } }, { revision: 0 });
  const file = path.join(ws.root, 'accounts', 'state.json');
  const before = fs.readFileSync(file, 'utf8');
  const read = fs.readFileSync;
  let reads = 0;
  // every read finds a later revision; it settles after many, so endless retries fail this test instead of hanging it
  t.mock.method(fs, 'readFileSync', (name, ...args) => {
    const text = read(name, ...args);
    if (name !== file) return text;
    reads = Math.min(reads + 1, 1000);
    return JSON.stringify({ ...JSON.parse(text), revision: reads });
  });
  await assert.rejects(updateBalance(ws, { accountId: 'a1', usd: 9, now: NOW }), { code: 'STALE_REVISION' });
  t.mock.restoreAll();
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('#905 Update balance refuses a damaged state.json and leaves it as it is', async (t) => {
  const ws = await withLimits(t, { minBalanceUsd: 5 });
  const file = path.join(ws.root, 'accounts', 'state.json');
  fs.writeFileSync(file, '{ "accounts"');
  await assert.rejects(updateBalance(ws, { accountId: 'a1', usd: 9, now: NOW }), /state\.json is damaged/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{ "accounts"');
});

for (const limits of [{}, { minBalanceUsd: 5 }]) {
  test(`#905 a ledger that cannot be read raises an error also when ${JSON.stringify(limits)} blocks without it`, async (t) => {
    const ws = await withLimits(t, limits);
    fs.mkdirSync(path.join(ws.root, 'accounts', 'ledger.jsonl'));
    assert.throws(() => checkLimits(ws, QUERY), /EISDIR|EPERM|EACCES/);
  });
}
