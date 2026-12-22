// #920 --view settings --mode accounts-v2-add: the captures of the form with an API type, which the service does not
// offer today, and of the sign-in terminal, which must never be a real CLI.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { demoAccountsAdd } = require('../scripts/screenshot/channels');
const { modes, seed } = require('../scripts/screenshot/views/settings');
const { connectionTypes } = require('@craftorio/engine/domains/accounts/connections');
const { readConfig } = require('@craftorio/engine/domains/accounts/store');
const workspace = require('@craftorio/engine/domains/workspace/workspace');

test('#920 --mode accounts-v2-add offers API where the provider takes another account, and no other mode does', () => {
  const list = { revision: 1, accounts: [], connectionTypes: connectionTypes([{ provider: 'grok' }]) };
  const shown = demoAccountsAdd('accounts-v2-add')['accounts:list'](list);
  const offered = (provider, type) => shown.connectionTypes.find((c) => c.provider === provider && c.type === type).offered;
  assert.equal(offered('codex', 'api'), true);
  assert.equal(offered('grok', 'api'), false);
  assert.equal(shown.revision, 1);
  assert.equal(demoAccountsAdd('accounts-v2'), null);
});

test('#920 --mode accounts-v2-add has an account to sign in and one to confirm, with simulation-only on', async (t) => {
  const before = process.env.CRAFTORIO_SIMULATION_ONLY;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'accounts-add-920-'));
  t.after(() => {
    if (before === undefined) delete process.env.CRAFTORIO_SIMULATION_ONLY; else process.env.CRAFTORIO_SIMULATION_ONLY = before;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  delete process.env.CRAFTORIO_SIMULATION_ONLY;
  const ws = workspace.setupWorkspace(dir, { persist: false });
  await seed({ args: { mode: 'accounts-v2-add' }, ws, workspace, project: { id: 'demo-app' } });
  assert.ok(modes.includes('accounts-v2-add'));
  assert.equal(process.env.CRAFTORIO_SIMULATION_ONLY, '1');
  assert.ok(readConfig(ws).accounts.some((a) => a.type === null));
});
