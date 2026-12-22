// #922 the simulated use of Settings › Agents and accounts (scripts/screenshot/views/settings.js, --mode accounts-v2): the
// capture of an expanded row shows several models in the week and in the 5 hours, and a window that is not known.
// Plain Node: the seed's own files, with the windows read through the engine's rules.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { seed } = require('../scripts/screenshot/views/settings');
const { readAccount } = require('@craftorio/engine/domains/accounts/readings');
const { readConfig } = require('@craftorio/engine/domains/accounts/store');
const workspace = require('@craftorio/engine/domains/workspace/workspace');

async function seeded(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'accounts-usage-922-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ws = workspace.setupWorkspace(dir, { persist: false });
  await seed({ args: { mode: 'accounts-v2' }, ws, workspace, project: { id: 'demo-app' } });
  const { accounts, importedAt } = readConfig(ws);
  return {
    importedAt,
    calls: fs.readFileSync(path.join(dir, 'accounts', 'ledger.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line)),
    subscriptions: accounts.filter((a) => a.type === 'subscription').map(({ id }) => ({ id, windows: readAccount(ws, { accountId: id }).windows })),
  };
}

test('#922 a subscription of the capture has calls of several models in its week and in its 5 hours', async (t) => {
  const { calls, subscriptions } = await seeded(t);
  const modelsIn = (id, { start, end }) => new Set(calls.filter((c) => (
    start && c.accountId === id && Date.parse(c.time) >= Date.parse(start) && Date.parse(c.time) < Date.parse(end))).map((c) => c.model)).size;
  const shown = subscriptions.filter(({ id, windows }) => ['five-hour', 'weekly'].every((name) => modelsIn(id, windows[name]) >= 2));
  assert.equal(shown.length > 0, true);
});

test('#922 the capture records use since before its calls', async (t) => {
  const { calls, importedAt } = await seeded(t);
  assert.deepEqual(calls.filter((c) => Date.parse(c.time) < Date.parse(importedAt)).map((c) => c.id), []);
});

test('#922 guard: the capture has a subscription with a window that is not known', async (t) => {
  const { subscriptions } = await seeded(t);
  assert.equal(subscriptions.some(({ windows }) => windows.weekly.source === 'unknown' && !windows.weekly.noLimit), true);
});
