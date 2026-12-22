const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { layout } = require('../../domains/workspace/workspace');
const { writeSettings } = require('../../domains/workspace/settings');
const { writeConfig } = require('../../domains/accounts/store');
const { readAccount } = require('../../domains/accounts/readings');
const { codexRefresh: quotaRefresh, claudeRefresh } = require('../../service/license-usage');
const { usageEvent } = require('../../service/claude-quota');
const { planOf } = require('../../service/codex-quota');

const resetsAt = Math.floor(Date.now() / 1000) + 3600;
const primary = { windowDurationMins: 10080, usedPercent: 60, resetsAt };
test('weekly primary is not a five-hour quota, invalid data does not become zero', () => {
  const secondary = { windowDurationMins: 300, usedPercent: 0, resetsAt };
  assert.deepEqual(planOf({ rateLimitsByLimitId: { codex: { primary, secondary } } }).windows.map(w => [w.windowMinutes, w.usedPercent]), [[10080, 60], [300, 0]]);
  for (const bad of [{ usedPercent: null }, { resetsAt: 1 }, { usedPercent: 120 }, { windowDurationMins: 15 }]) {
    assert.equal(planOf({ rateLimits: { primary: { ...primary, ...bad } } }), null);
  }
  assert.equal(planOf({ rateLimits: { limitId: 'other', primary } }), null);
});

test('read each eligible profile once, retain its last reading on failure, keep omitted windows unknown', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quota-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ws = layout(dir);
  writeSettings(ws, { timeZone: 'UTC', accountsV2: true });
  const accounts = [{ id: 'a1', name: 'Default', provider: 'codex', type: null, dir: null }];
  await writeConfig(ws, { accounts }, { revision: 0 });
  const queries = [];
  const refresh = quotaRefresh(async folder => {
    queries.push(folder);
    return planOf({ rateLimits: { primary } });
  });
  const rows = [...accounts, { provider: 'claude' }, { provider: 'codex', type: 'api' }, { provider: 'codex', paused: true }];
  let changes = 0;
  const args = [ws, rows, dir, () => changes++];
  await Promise.all([refresh(...args), refresh(...args)]);
  await quotaRefresh(async () => { throw Error('offline'); })(...args);
  assert.deepEqual(queries, [dir]);
  assert.equal(changes, 1);
  const { windows } = readAccount(ws, { accountId: 'a1' });
  assert.equal(windows.weekly.usedPercent, 60);
  assert.equal(windows.weekly.source, 'official');
  assert.equal(windows['five-hour'].noLimit, false);
  assert.equal(windows['five-hour'].usedPercent, null);
});

const quota = utilization => ({ utilization, resets_at: new Date(resetsAt * 1000).toISOString() });
const event = (weekly, five = null) => usageEvent({ rate_limits_available: true, rate_limits: { seven_day: weekly, five_hour: five } });
test('Claude usage is a percentage, not a fraction, and missing or expired windows stay absent', () => {
  assert.deepEqual(event(quota(20), quota(0)).rate_limit_info.unifiedWindows, {
    five_hour: { utilization: 0, resetsAt }, seven_day: { utilization: 0.2, resetsAt },
  });
  for (const invalid of [null, quota(null), quota(101), { ...quota(5), resets_at: '2000-01-01' }]) assert.equal(event(invalid), null);
  assert.equal(usageEvent({ rate_limits_available: false, rate_limits: { seven_day: quota(20) } }), null);
});
test('Claude profiles keep independent weekly readings and never probe API accounts', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-quota-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ws = layout(dir);
  writeSettings(ws, { timeZone: 'UTC', accountsV2: true });
  const accounts = ['one','two','three'].map(id => ({ id, name: id, provider: 'claude',
    type: id === 'three' ? 'api' : 'subscription', dir: path.join(dir, id) }));
  await writeConfig(ws, { accounts }, { revision: 0 });
  const queried = [];
  await claudeRefresh(async folder => {
    queried.push(folder);
    return event(quota(folder === accounts[0].dir ? 100 : 20));
  })(ws, accounts, dir, () => {});
  assert.deepEqual(queried, accounts.slice(0, 2).map(a => a.dir));
  assert.deepEqual(accounts.map(({id}) => readAccount(ws, { accountId: id }).windows.weekly.usedPercent), [100, 20, null]);
});

test('Claude login probe distinguishes an explicit rejection from unavailable status', () => {
  const { loginState } = require('../../service/claude-console');
  const out = JSON.stringify({ loggedIn: false });
  assert.equal(loginState({ code: 1 }, out), 'signed-out');
  assert.equal(loginState(null, out), 'signed-out');
  assert.equal(loginState({ code: 1, killed: true }, out), null);
  assert.equal(loginState(null, 'unreadable'), null);
  assert.equal(loginState(null, '{}'), null);
});

test('missing quota preserves the account unless the CLI explicitly reports a sign-out', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-login-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ws = layout(dir);
  writeSettings(ws, { timeZone: 'UTC', accountsV2: true });
  const accounts = [{ id: 'one', name: 'one', provider: 'claude', type: 'subscription', dir }];
  await writeConfig(ws, { accounts }, { revision: 0 });
  const refresh = status => claudeRefresh(async () => null, async () => status)(ws, accounts, dir, () => {});
  await refresh(null);
  assert.equal(readAccount(ws, { accountId: 'one' }).signIn, 'unknown');
  await refresh('signed-out');
  assert.equal(readAccount(ws, { accountId: 'one' }).signIn, 'sign-in-again');
});
