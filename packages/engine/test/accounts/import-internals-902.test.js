// #902: internal details of the accounts import (packages/engine/domains/accounts/import.js and importAccounts of
// packages/engine/service/areas/settings.js) the acceptance tests leave out. No CLI is started: the lookup and the
// tool runner are replaced before the settings area loads.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const providers = require('../../engine/providers');
providers.resolveCommandAsync = /** @type {any} */ (async (id) => ({ file: id, shell: false }));
const common = require('../../service/common');
// Codex and Grok that are signed in only through a key in their environment
common.runTool = /** @type {any} */ (async (_file, _args, env) => {
  const seen = { ...process.env, ...env };
  return { ok: !!(seen.XAI_API_KEY || seen.OPENAI_API_KEY || seen.CODEX_API_KEY), out: '' };
});

const settingsArea = require('../../service/areas/settings');
const { importAccounts } = require('../../domains/accounts/import');
const { readConfig, writeConfig } = require('../../domains/accounts/store');
const { writeSettings } = require('../../domains/workspace/settings');
const { layout } = require('../../domains/workspace');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'accounts-902-internals-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

test('#902 a key in the environment does not sign in a default folder that exists', async (t) => {
  const home = tempDir(t);
  const ws = layout(tempDir(t));
  for (const id of ['codex', 'grok']) {
    fs.mkdirSync(path.join(home, `.${id}`));
    fs.writeFileSync(path.join(home, `.${id}`, 'auth.json'), '{}');
  }
  for (const key of ['XAI_API_KEY', 'OPENAI_API_KEY', 'CODEX_API_KEY']) {
    const before = process.env[key];
    process.env[key] = 'key-902';
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
  }
  writeSettings(ws, { accountsV2: true });
  await settingsArea({ ws, host: { cliHome: home } }).importAccounts();
  const config = readConfig(ws);
  assert.ok(config.importedAt);
  assert.deepEqual(config.accounts, []);
});

test('#902 accounts already in the store stay first, and the same folder is not added again', async (t) => {
  const ws = layout(tempDir(t));
  const mine = /** @type {const} */ ({ id: 'mine', name: 'Mine', provider: 'claude', type: 'subscription', dir: null });
  await writeConfig(ws, { accounts: [mine], order: ['mine'] }, { revision: 0 });
  await importAccounts(ws, {
    registered: { claude: [{ name: 'Same folder', dir: '/home/me/.claude' }, { name: 'Work', dir: '/profiles/work' }] },
    defaultDirs: { claude: '/home/me/.claude' },
    signedIn: ['claude'],
  });
  const { accounts, order } = readConfig(ws);
  assert.deepEqual(accounts.map((a) => a.name), ['Mine', 'Work']);
  assert.deepEqual(accounts[0], mine);
  assert.deepEqual(order, accounts.map((a) => a.id));
});
