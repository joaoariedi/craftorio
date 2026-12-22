// #923 the simulated API accounts of Settings › Agents and accounts (scripts/screenshot/views/settings.js, --mode
// accounts-v2): the captures of an expanded one show a prepaid account with several models today, a postpaid one under its
// caps, an unknown balance, incomplete spending and a cap reached. Plain Node, read through the engine's own rules.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { seed } = require('../scripts/screenshot/views/settings');
const { readTotals } = require('@craftorio/engine/domains/accounts/ledger');
const { checkLimits, readCaps } = require('@craftorio/engine/domains/accounts/limits');
const workspace = require('@craftorio/engine/domains/workspace/workspace');

test('#923 --mode accounts-v2 has an API account in each state of the details', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'accounts-api-usage-923-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ws = workspace.setupWorkspace(dir, { persist: false });
  await seed({ args: { mode: 'accounts-v2' }, ws, workspace, project: { id: 'demo-app' } });
  const today = (accountId) => readTotals(ws, { accountId, period: 'day' });
  const blockedBy = (accountId) => checkLimits(ws, { accountId }).blockedBy;

  assert.deepEqual([today('codex-api').byModel.length, today('codex-api').estimated, blockedBy('codex-api')], [2, true, []]);
  assert.deepEqual([readCaps(ws, { accountId: 'claude-product' }).length, blockedBy('claude-product')], [3, []]);
  assert.deepEqual(blockedBy('claude-lab'), ['unknown-balance']);
  const [trial] = readCaps(ws, { accountId: 'claude-trial' });
  assert.deepEqual([trial.usd, trial.complete], [12.4, false]);
  assert.deepEqual(blockedBy('claude-company'), ['daily-cap']);
});
