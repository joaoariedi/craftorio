// #924 the simulated accounts of Settings › Agents and accounts › Distribution (scripts/screenshot/views/settings.js, --mode
// accounts-v2-distribution): the captures show rows in the states the owner can order, and nothing is locked by an
// exclusive use. Plain Node, read through the engine's own rules.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const settings = require('../scripts/screenshot/views/settings');
const { describeAccount } = require('@craftorio/engine/domains/accounts/choice');
const { readConfig } = require('@craftorio/engine/domains/accounts/store');
const workspace = require('@craftorio/engine/domains/workspace/workspace');

const MODE = 'accounts-v2-distribution';

test('#924 --mode accounts-v2-distribution is offered, with Priority and no exclusive use', async (t) => {
  assert.equal(settings.modes.includes(MODE), true, 'the mode is listed');
  const { config } = await seeded(t);
  assert.equal(config.exclusiveUse ?? null, null);
  assert.equal(config.strategy, 'priority');
});

test('#924 --mode accounts-v2-distribution has paused, expired, type-to-confirm, prepaid and postpaid accounts', async (t) => {
  assert.equal(settings.modes.includes(MODE), true, 'the mode is listed');
  const { ws, config } = await seeded(t);
  const told = config.accounts.map((a) => describeAccount(ws, { accountId: a.id }));
  const limits = config.accounts.filter((a) => a.type === 'api').map((a) => config.limits[a.id] ?? {});
  const has = {
    paused: told.some((a) => a.state === 'paused'),
    expired: told.some((a) => a.state === 'session-expired'),
    'type to confirm': told.some((a) => a.reasons.includes('type-to-confirm')),
    prepaid: limits.some((l) => l.minBalanceUsd !== undefined),
    postpaid: limits.some((l) => l.minBalanceUsd === undefined && (l.dailyUsd || l.weeklyUsd || l.monthlyUsd)),
  };
  assert.deepEqual(Object.keys(has).filter((what) => !has[what]), []);
});

async function seeded(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'accounts-distribution-924-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ws = workspace.setupWorkspace(dir, { persist: false });
  await settings.seed({ args: { mode: MODE }, ws, workspace, project: { id: 'demo-app' } });
  return { ws, config: readConfig(ws) };
}
