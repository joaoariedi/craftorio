// #919 the simulated accounts of Settings › Agents and accounts (scripts/screenshot/views/settings.js): the capture shows
// every state of an account, the empty list and the damaged file. Plain Node, read through the engine's own rules.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { seed } = require('../scripts/screenshot/views/settings');
const { describeAccount } = require('@craftorio/engine/domains/accounts/choice');
const { readConfig } = require('@craftorio/engine/domains/accounts/store');
const workspace = require('@craftorio/engine/domains/workspace/workspace');

async function seeded(t, mode) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'accounts-v2-919-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ws = workspace.setupWorkspace(dir, { persist: false });
  await seed({ args: { mode }, ws, workspace, project: { id: 'demo-app' } });
  return ws;
}

test('#919 --mode accounts-v2 has an account in each state and one in exclusive use', async (t) => {
  const ws = await seeded(t, 'accounts-v2');
  const config = readConfig(ws);
  const states = new Set(config.accounts.map((a) => describeAccount(ws, { accountId: a.id }).state));
  assert.deepEqual([...states].sort(), ['cap-reached', 'connected', 'limit-reached', 'paused', 'protected-balance', 'provider-unavailable', 'session-expired']);
  assert.equal(describeAccount(ws, { accountId: config.exclusiveUse.accountId }).available, true);
});

test('#919 the empty list and the damaged file', async (t) => {
  assert.deepEqual(readConfig(await seeded(t, 'accounts-v2-empty')).accounts, []);
  const damaged = await seeded(t, 'accounts-v2-error');
  assert.throws(() => readConfig(damaged), /damaged/);
});
