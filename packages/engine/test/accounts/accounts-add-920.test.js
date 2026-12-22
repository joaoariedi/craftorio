// #920 acceptance (written before the code): an account is added without a folder, with its limits, and gets no work
// before its sign-in. Seam: the service's channels, as a window calls them; what is saved is read back through the store.
// The contract this file pins (the names the issue leaves open are assumptions; the developer implements them):
// - accounts:add { revision, name, provider, type, dir?, limits? } → { ok: true, revision, accountId }. With no `dir`, Claude
//   and Codex get <home>/.craftorio/accounts/<accountId>; Grok, and Claude on macOS, the CLI's default folder (null).
// - accounts:confirmType { revision, accountId, type, limits? }.
// - accounts:list also answers connectionTypes [{ provider, type, offered, reason }], one per provider and type. reason is
//   null when offered, else type-not-proved (API), one-account-only (Grok) or one-account-on-macos (Claude).
// - Refusals keep their codes: invalid-limit, not-an-api-account, exclusive-use, one-account-only, stale-revision.
// Simulated terminals only: no process starts. As in service.test.js, the CLI lookup and the macOS Keychain are replaced
// before the service loads, and the home is the test's.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');

const realExecFileSync = childProcess.execFileSync;
childProcess.execFileSync = /** @type {any} */ ((file, ...rest) => {
  if (file === 'security') throw new Error('security: the item could not be found');
  return /** @type {any} */ (realExecFileSync)(file, ...rest);
});
const providers = require('../../engine/providers');
providers.resolveCommandAsync = async () => null; // no CLI is installed

const { chooseAccount } = require('../../domains/accounts/choice');
const { readConfig, writeConfig, writeState } = require('../../domains/accounts/store');
const { writeSettings } = require('../../domains/workspace/settings');
const { makeService, untilTrue } = require('../service/helpers');

const SECRET = 'sk-ant-oat-920-never-kept';
const LONG_AGO = '2026-01-02T03:04:05.000Z';
const ENV_KEYS = [
  'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CONFIG_DIR', 'CODEX_API_KEY', 'CODEX_HOME', 'OPENAI_API_KEY', 'XAI_API_KEY',
  'CRAFTORIO_E2E_CLI_MISSING', 'CRAFTORIO_E2E_CLI_READY', 'CRAFTORIO_E2E_CLI_SIGNED_OUT', 'CRAFTORIO_E2E_PLATFORM',
];
const MODELS = { claude: 'claude-opus-5-5', codex: 'codex', grok: 'grok' };

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const textOf = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
const filesUnder = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));

// What the provider's sign-in leaves on the account's folder
const SIGN_INS = {
  claude: (dir) => write(path.join(dir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'test', refreshToken: 'test' } })),
  codex: (dir) => write(path.join(dir, 'auth.json'), '{}'),
  grok: (dir) => { write(path.join(dir, 'auth.json'), '{}'); process.env.CRAFTORIO_E2E_CLI_READY = 'grok'; },
};

// An open workspace with Accounts v2 on, at revision 1, on `platform` until the test ends. accounts: the ones already
// there, on folders of their own unless they say another; state: theirs in state.json
async function setup(t, { accounts = [], config = {}, state = {}, platform = 'linux' } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'accounts-920-home-'));
  const before = ['HOME', 'USERPROFILE', ...ENV_KEYS].map((k) => /** @type {const} */ ([k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];
  Object.assign(process.env, { HOME: home, USERPROFILE: home });
  const { service, api } = makeService(t, { cliHome: home });
  const own = /** @type {PropertyDescriptor} */ (Object.getOwnPropertyDescriptor(process, 'platform'));
  Object.defineProperty(process, 'platform', { ...own, value: platform });
  t.after(() => {
    Object.defineProperty(process, 'platform', own);
    for (const [k, v] of before) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  });
  const ws = service.workspace();
  const saved = accounts.map((a) => ({ name: a.id, type: 'subscription', dir: path.join(home, 'profiles', a.id), ...a }));
  writeSettings(ws, { accountsV2: true, timeZone: 'UTC' });
  await writeConfig(ws, /** @type {any} */ ({ accounts: saved, order: saved.map((a) => a.id), importedAt: LONG_AGO, ...config }), { revision: 0 });
  await writeState(ws, /** @type {any} */ ({ accounts: state }), { revision: 0 });
  /** @type {any[]} */
  const changed = [];
  service.events.on('accounts:changed', (payload) => changed.push(payload));
  /** @type {Map<any, string>} */
  const output = new Map(); // what each terminal wrote
  service.events.on('term:data', ({ id, data }) => output.set(id, (output.get(id) ?? '') + data));

  const onDisk = () => ['config.json', 'state.json'].map((name) => textOf(path.join(ws.root, 'accounts', name)));
  const send = async (channel, arg) => api[channel]({ revision: readConfig(ws).revision, ...arg });
  const listed = async (id) => {
    const { state: now, available, reasons, dir } = (await api['accounts:list']()).accounts.find((a) => a.id === id);
    return { state: now, available, reasons, dir };
  };
  return {
    api, changed, home, listed, send, service, ws,
    async accepts(channel, arg) {
      const answer = await send(channel, arg);
      assert.equal(answer.ok, true, JSON.stringify(answer));
      return answer;
    },
    // a refusal says why, saves nothing and tells no window
    async refuses(channel, arg, reason) {
      const was = [...onDisk(), changed.length];
      const answer = await send(channel, arg);
      assert.equal(answer.ok, false, JSON.stringify(answer));
      if (reason) assert.equal(answer.reason, reason);
      assert.equal(typeof answer.message === 'string' && answer.message.length > 0, true, 'a message');
      assert.deepEqual([...onDisk(), changed.length], was);
    },
    // an account added as the screen does, with no folder; answers its id
    async add(provider, name = 'New') {
      const answer = await send('accounts:add', { name, provider, type: 'subscription' });
      assert.equal(answer.ok, true, JSON.stringify(answer));
      assert.equal(typeof answer.accountId, 'string', 'the answer names the new account');
      return answer.accountId;
    },
    // the sign-in terminal of the account opens, `during` happens, it closes and the sign-in was checked
    async signInTerminal(accountId, during = (/** @type {any} */ _id) => {}) {
      const told = changed.length;
      const { id } = await api['term:open']({ kind: 'account-sign-in', accountId, cols: 80, rows: 24 });
      await untilTrue(() => output.has(id));
      await during(id);
      api['term:kill']({ id });
      await untilTrue(() => changed.length > told);
      return output.get(id) ?? '';
    },
    picked: (provider) => chooseAccount(ws, { provider, model: MODELS[provider] }).account?.id ?? null,
  };
}

const exclusiveOn = (accountId) => ({ exclusiveUse: { accountId, since: LONG_AGO, until: null } });
const signedIn = { signIn: { state: 'signed-in', at: LONG_AGO } };
const expired = { signIn: { state: 'sign-in-again', at: LONG_AGO } };
const untyped = { id: 'old', provider: 'claude', type: null };

// ---- The folder and the answer ---------------------------------------------------------------------------------

for (const provider of ['claude', 'codex']) {
  test(`#920 a ${provider} account added without a folder gets one named by its id, outside the workspace and not created`, async (t) => {
    const s = await setup(t);
    const id = await s.add(provider);
    const [account] = readConfig(s.ws).accounts;
    assert.deepEqual([account.id, account.dir], [id, path.join(s.home, '.craftorio', 'accounts', id)]);
    assert.equal(path.relative(s.ws.root, String(account.dir)).startsWith('..'), true, 'outside the workspace');
    assert.equal(fs.existsSync(String(account.dir)), false);
  });
}

for (const [provider, platform] of [['grok', 'linux'], ['claude', 'darwin']]) {
  test(`#920 a ${provider} account added without a folder on ${platform} uses the CLI's default one`, async (t) => {
    const s = await setup(t, { platform });
    const id = await s.add(provider);
    assert.deepEqual(readConfig(s.ws).accounts.map((a) => [a.id, a.dir ?? null]), [[id, null]]);
  });
}

test('#920 an account added with a folder keeps it, and the answer names the account too', async (t) => {
  const s = await setup(t);
  const dir = path.join(s.home, 'mine');
  const { accountId, revision } = await s.accepts('accounts:add', { name: 'Mine', provider: 'codex', type: 'subscription', dir });
  assert.deepEqual(readConfig(s.ws).accounts.map((a) => [a.id, a.dir]), [[accountId, dir]]);
  assert.equal(revision, 2);
  assert.equal((await s.listed(accountId)).state, 'connected');
});

// ---- Limits in the same write -----------------------------------------------------------------------------------

const API_ACCOUNT = { name: 'Company', provider: 'codex', type: 'api', dir: '/profiles/company' };

for (const limits of [{ minBalanceUsd: 0 }, { dailyUsd: 10.5, weeklyUsd: 40, monthlyUsd: 100 }]) {
  test(`#920 an account added with ${JSON.stringify(limits)} is saved with them in one write`, async (t) => {
    const s = await setup(t);
    const { accountId, revision } = await s.accepts('accounts:add', { ...API_ACCOUNT, limits });
    assert.deepEqual(readConfig(s.ws).limits, { [accountId]: limits });
    assert.deepEqual([revision, s.changed.length], [2, 1]);
  });
}

const BAD_LIMITS = /** @type {[any, string, string][]} */ ([
  [{}, 'api', 'invalid-limit'],
  [{ minBalanceUsd: -1 }, 'api', 'invalid-limit'],
  [{ dailyUsd: 0 }, 'api', 'invalid-limit'],
  [{ dailyUsd: 10, weeklyUsd: -5 }, 'api', 'invalid-limit'],
  [{ dailyUsd: 10 }, 'subscription', 'not-an-api-account'],
]);

test('#920 limits that are not valid refuse the new account, and nothing is saved', async (t) => {
  const s = await setup(t);
  for (const [limits, type, reason] of BAD_LIMITS) await s.refuses('accounts:add', { ...API_ACCOUNT, type, limits }, reason);
  await s.refuses('accounts:add', { ...API_ACCOUNT, limits: { dailyUsd: 10 }, revision: 0 }, 'stale-revision');
});

test('#920 limits that are not valid leave the type to confirm, and nothing is saved', async (t) => {
  const s = await setup(t, { accounts: [untyped] });
  for (const [limits, type, reason] of BAD_LIMITS) await s.refuses('accounts:confirmType', { accountId: 'old', type, limits }, reason);
});

test('#920 a type confirmed with its limits is saved in one write', async (t) => {
  const s = await setup(t, { accounts: [untyped], state: { old: signedIn } });
  assert.deepEqual((await s.listed('old')).reasons, ['type-to-confirm']);
  await s.accepts('accounts:confirmType', { accountId: 'old', type: 'api', limits: { dailyUsd: 10 } });
  const { accounts, limits, revision } = readConfig(s.ws);
  assert.deepEqual([accounts[0].type, limits, revision, s.changed.length], ['api', { old: { dailyUsd: 10 } }, 2, 1]);
  assert.equal((await s.listed('old')).available, true);
});

for (const [what, state, limits, reason] of /** @type {[string, any, any, string][]} */ ([
  ['an expired session', expired, { dailyUsd: 10 }, 'sign-in-again'],
  ['a balance not known', signedIn, { minBalanceUsd: 5 }, 'unknown-balance'],
])) {
  test(`#920 a confirmed type does not make available an account held back by ${what}`, async (t) => {
    const s = await setup(t, { accounts: [untyped], state: { old: state } });
    await s.accepts('accounts:confirmType', { accountId: 'old', type: 'api', limits });
    const { available, reasons } = await s.listed('old');
    assert.deepEqual({ available, reasons }, { available: false, reasons: [reason] });
  });
}

test('#920 during exclusive use an account is added with its limits, and a type is not confirmed with them', async (t) => {
  const s = await setup(t, { accounts: [{ id: 'work', provider: 'codex' }, untyped], config: exclusiveOn('work') });
  const { accountId } = await s.accepts('accounts:add', { ...API_ACCOUNT, limits: { dailyUsd: 10 } });
  assert.deepEqual(readConfig(s.ws).limits, { [accountId]: { dailyUsd: 10 } });
  await s.refuses('accounts:confirmType', { accountId: 'old', type: 'api', limits: { dailyUsd: 10 } }, 'exclusive-use');
  await s.accepts('accounts:confirmType', { accountId: 'old', type: 'subscription' });
});

// ---- No work before the sign-in -----------------------------------------------------------------------------------

for (const [provider, platform] of [['codex', 'linux'], ['claude', 'linux'], ['grok', 'linux'], ['claude', 'darwin']]) {
  test(`#920 a new ${provider} account on ${platform} is Session expired and never chosen until its sign-in is found`, async (t) => {
    const s = await setup(t, { platform });
    const id = await s.add(provider);
    const standing = async () => {
      const { state, available, reasons } = await s.listed(id);
      return { state, available, reasons, picked: s.picked(provider) };
    };
    const out = { state: 'session-expired', available: false, reasons: ['sign-in-again'], picked: null };
    assert.deepEqual(await standing(), out);
    await s.signInTerminal(id); // closed without finishing
    assert.deepEqual(await standing(), out);
    const dir = (await s.listed(id)).dir ?? path.join(s.home, `.${provider}`);
    await s.signInTerminal(id, () => SIGN_INS[provider](dir));
    assert.deepEqual(await standing(), { state: 'connected', available: true, reasons: [], picked: id });
  });
}

test('#920 an account whose sign-in state cannot be saved does not enter the list', async (t) => {
  const s = await setup(t);
  write(path.join(s.ws.root, 'accounts', 'state.json'), '{ "accounts": {');
  await assert.rejects(s.send('accounts:add', { name: 'New', provider: 'codex', type: 'subscription' }), /state\.json/);
  assert.equal(readConfig(s.ws).accounts.length, 0);
});

// ---- The terminal ---------------------------------------------------------------------------------------------------

test('#920 the sign-in terminal opens on the new account\'s folder, and a key typed in it is kept nowhere', async (t) => {
  const s = await setup(t);
  const id = await s.add('codex');
  const shown = await s.signInTerminal(id, (term) => s.service.notifications['term:input']({ id: term, data: `${SECRET}\r` }));
  assert.equal(shown.includes('codex login'), true, shown);
  assert.equal(shown.includes(path.join(s.home, '.craftorio', 'accounts', id)), true, shown);
  const files = [...filesUnder(s.ws.root), ...filesUnder(s.home)];
  assert.equal(files.some((f) => f.endsWith('config.json')), true, 'the search reads the workspace');
  assert.deepEqual(files.filter((f) => fs.readFileSync(f).includes(SECRET)), []);
});

// ---- The types each provider can add ---------------------------------------------------------------------------------

const NOT_PROVED = { offered: false, reason: 'type-not-proved' };
const OFFERED = { offered: true, reason: null };

for (const [what, platform, accounts, subscriptions] of /** @type {[string, string, any[], Record<string, any>][]} */ ([
  ['with no account', 'linux', [], {}],
  ['with an account of each CLI', 'linux', ['claude', 'codex', 'grok'], { grok: { offered: false, reason: 'one-account-only' } }],
  ['with no account on macOS', 'darwin', [], {}],
  ['with an account of each CLI on macOS', 'darwin', ['claude', 'codex', 'grok'], {
    claude: { offered: false, reason: 'one-account-on-macos' }, grok: { offered: false, reason: 'one-account-only' },
  }],
])) {
  test(`#920 the list says which connection types can be added: ${what}`, async (t) => {
    const s = await setup(t, { platform, accounts: accounts.map((provider) => ({ id: provider, provider, dir: null })) });
    const { connectionTypes } = await s.api['accounts:list']();
    assert.equal(Array.isArray(connectionTypes), true, 'accounts:list answers connectionTypes');
    const given = Object.fromEntries(connectionTypes.map(({ provider, type, offered, reason }) => [`${provider} ${type}`, { offered, reason }]));
    const expected = ['claude', 'codex', 'grok'].flatMap((p) => [[`${p} subscription`, subscriptions[p] ?? OFFERED], [`${p} api`, p === 'claude' ? subscriptions[p] ?? OFFERED : NOT_PROVED]]);
    assert.deepEqual(given, Object.fromEntries(expected));
    assert.equal(connectionTypes.length, 6);
  });
}

test('#920 a second Grok account, and a second Claude account on macOS, are refused without a folder too', async (t) => {
  const s = await setup(t, { platform: 'darwin', accounts: [{ id: 'grok', provider: 'grok', dir: null }, { id: 'claude', provider: 'claude', dir: null }] });
  await s.refuses('accounts:add', { name: 'Grok B', provider: 'grok', type: 'subscription' }, 'one-account-only');
  await s.refuses('accounts:add', { name: 'Claude B', provider: 'claude', type: 'subscription' });
  await s.add('codex');
});
