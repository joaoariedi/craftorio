// #902 acceptance (written before the code): turning Accounts v2 on brings in the accounts the owner already has.
// Seam: the service, as the app uses it (settings:set, opening a workspace) and the store (readConfig, writeConfig),
// so no name of the import module is pinned here.
// The machine's own CLIs and Keychain are never reached: the CLIs' home is the test's (host.cliHome), the simulation
// hooks of domains/machine/simulated-clis.js answer for Codex and Grok, and the two system boundaries left are
// replaced below, before the service loads: the CLI lookup and macOS's `security`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');

let keychainHasClaude = false;
const realExecFileSync = childProcess.execFileSync;
childProcess.execFileSync = /** @type {any} */ ((file, ...rest) => {
  if (file !== 'security') return /** @type {any} */ (realExecFileSync)(file, ...rest);
  if (keychainHasClaude) return Buffer.from('');
  throw new Error('security: the item could not be found');
});
let lookUpCli = async (/** @type {string} */ _id) => null; // no CLI is installed
const providers = require('../../engine/providers');
providers.resolveCommandAsync = /** @type {any} */ ((id) => lookUpCli(id));

const { acquireSlot } = require('../../engine/machine-slot');
const { readConfig, writeConfig } = require('../../domains/accounts/store');
const { readSettings, writeSettings } = require('../../domains/workspace/settings');
const { makeService, untilTrue } = require('../service/helpers');

const TOKEN = 'sk-ant-oat-902-never-copied';
const EMAIL = 'owner-902@example.com';
const ENV_KEYS = ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CODEX_API_KEY', 'OPENAI_API_KEY', 'XAI_API_KEY'];
const HOOKS = ['CRAFTORIO_E2E_CLI_MISSING', 'CRAFTORIO_E2E_CLI_READY', 'CRAFTORIO_E2E_CLI_SIGNED_OUT'];

function setEnv(t, values) {
  const before = Object.keys(values).map((k) => [k, process.env[k]]);
  const put = (k, v) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };
  for (const [k, v] of Object.entries(values)) put(k, v);
  t.after(() => { for (const [k, v] of before) put(/** @type {string} */ (k), v); });
}

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
// what each CLI leaves in its config folder once signed in
const SIGN_IN = {
  claude: (dir) => write(path.join(dir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: TOKEN, refreshToken: TOKEN } })),
  codex: (dir) => write(path.join(dir, 'auth.json'), JSON.stringify({ OPENAI_API_KEY: TOKEN, email: EMAIL })),
  grok: (dir) => write(path.join(dir, 'auth.json'), JSON.stringify({ key: TOKEN, email: EMAIL })),
};

// An open workspace with the flag off and an empty CLI home.
// signedIn: the CLIs signed in on their default folder; accounts: the settings' own ({ <provider>: [...] })
function setup(t, { signedIn = [], accounts = {} } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'accounts-902-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 }));
  setEnv(t, Object.fromEntries([...ENV_KEYS, ...HOOKS].map((k) => [k, undefined])));
  const signIn = (ids) => {
    for (const id of ids) SIGN_IN[id](path.join(home, `.${id}`));
    process.env.CRAFTORIO_E2E_CLI_READY = ids.join(',');
  };
  signIn(signedIn);
  const { service, api } = makeService(t, { cliHome: home });
  const ws = service.workspace();
  const providerSettings = Object.fromEntries(Object.entries(accounts).map(([id, list]) => [id, { accounts: list }]));
  writeSettings(ws, { providers: providerSettings });
  return {
    api, home, signIn, ws,
    file: path.join(ws.root, 'accounts', 'config.json'),
    turnOn: () => api['settings:set']({ accountsV2: true }),
    turnOff: () => api['settings:set']({ accountsV2: false }),
    reopen: () => service.setWorkspace(ws),
  };
}

const importedAt = (ws) => { try { return /** @type {any} */ (readConfig(ws)).importedAt; } catch { return undefined; } };
async function imported(ws) {
  await untilTrue(() => importedAt(ws)).catch(() => assert.fail('accounts/config.json records no import (importedAt)'));
  return readConfig(ws);
}
// time for an import that should not happen: the probes answer at once here, a whole import takes a few ms
const settle = () => new Promise((r) => setTimeout(r, 300));
const brief = (config) => config.accounts.map((a) => ({ name: a.name, provider: a.provider, dir: a.dir }));
const systemDefault = (provider) => ({ name: 'System default', provider, dir: null });
const byProvider = (a, b) => a.provider.localeCompare(b.provider);

// every file under a folder with its text
function contents(dir) {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    .map((e) => path.join(e.parentPath, e.name)).sort().map((f) => [path.relative(dir, f), fs.readFileSync(f, 'utf8')]);
}

// ---- The first activation ----------------------------------------------------------------------

test('#902 the first activation brings in the registered accounts, then each signed-in default folder', async (t) => {
  const s = setup(t, {
    signedIn: ['claude', 'codex', 'grok'],
    accounts: {
      codex: [{ name: 'Team', dir: '/profiles/team', enabled: true }],
      claude: [
        { name: 'Work', dir: '/profiles/work', enabled: true },
        { name: 'Off', dir: '/profiles/off', enabled: false },
        { name: 'No folder', dir: '', enabled: true },
      ],
    },
  });
  s.turnOn();
  const config = await imported(s.ws);
  const registered = [
    { name: 'Team', provider: 'codex', dir: '/profiles/team' },
    { name: 'Work', provider: 'claude', dir: '/profiles/work' },
    { name: 'Off', provider: 'claude', dir: '/profiles/off' },
  ];
  assert.equal(config.accounts.length, 6);
  assert.equal(config.order.length, 6);
  const inOrder = brief({ accounts: config.order.map((id) => config.accounts.find((a) => a.id === id)) });
  assert.deepEqual(inOrder.slice(0, 3), registered);
  assert.deepEqual(inOrder.slice(3).sort(byProvider), ['claude', 'codex', 'grok'].map(systemDefault));
});

test('#902 every imported account waits for its type to be confirmed', async (t) => {
  const s = setup(t, { signedIn: ['claude', 'codex', 'grok'], accounts: { claude: [{ name: 'Work', dir: '/profiles/work', enabled: true }] } });
  s.turnOn();
  const { accounts } = await imported(s.ws);
  assert.deepEqual(accounts.map((a) => a.type), [null, null, null, null]);
});

test('#902 a workspace opened with the flag already on is imported', async (t) => {
  const s = setup(t, { signedIn: ['claude'] });
  writeSettings(s.ws, { accountsV2: true }); // set in settings.json, not through settings:set
  s.reopen();
  assert.deepEqual(brief(await imported(s.ws)), [systemDefault('claude')]);
});

test('#902 turning the flag on answers with the saved settings at once, the import follows', async (t) => {
  const s = setup(t, { signedIn: ['claude'] });
  const answer = s.turnOn();
  assert.equal(typeof answer.then, 'undefined');
  assert.equal(answer.accountsV2, true);
  assert.equal(readSettings(s.ws).accountsV2, true);
  assert.equal(fs.existsSync(s.file), false);
  assert.equal((await imported(s.ws)).accounts.length, 1);
});

test('#902 the import records its own time and no use from before it', async (t) => {
  const s = setup(t, { signedIn: ['claude'] });
  const before = Date.now();
  s.turnOn();
  await imported(s.ws);
  const at = importedAt(s.ws);
  assert.equal(new Date(at).toISOString(), at);
  assert.ok(Date.parse(at) >= before && Date.parse(at) <= Date.now(), at);
  assert.deepEqual(fs.readdirSync(path.dirname(s.file)), ['config.json']); // no ledger.jsonl, no state.json
});

// ---- No duplicates, stable ids -----------------------------------------------------------------

test('#902 an account registered on the default folder is reused with its name and folder', async (t) => {
  const s = setup(t, { signedIn: ['claude'] });
  const dir = path.join(s.home, '.claude') + path.sep; // the same folder, written another way
  writeSettings(s.ws, { providers: { claude: { accounts: [{ name: 'Personal', dir, enabled: true }] } } });
  s.turnOn();
  assert.deepEqual(brief(await imported(s.ws)), [{ name: 'Personal', provider: 'claude', dir }]);
});

test('#902 two registered entries of one provider on the same folder are imported once', async (t) => {
  const s = setup(t, {
    accounts: { codex: [{ name: 'First', dir: '/profiles/team', enabled: true }, { name: 'Again', dir: '/profiles/team/', enabled: true }] },
  });
  s.turnOn();
  const config = await imported(s.ws);
  assert.deepEqual(brief(config), [{ name: 'First', provider: 'codex', dir: '/profiles/team' }]);
  assert.deepEqual(config.order, config.accounts.map((a) => a.id));
});

test('#902 the ids are unique and do not come from the name or the folder', async (t) => {
  const accounts = { claude: [{ name: 'Work', dir: '/profiles/work', enabled: true }], codex: [{ name: 'Work', dir: '/profiles/work', enabled: true }] };
  const ids = [];
  for (const s of [setup(t, { accounts }), setup(t, { accounts })]) {
    s.turnOn();
    ids.push(...(await imported(s.ws)).accounts.map((a) => a.id));
  }
  // the same accounts in another workspace get other ids: nothing of the account is in them
  assert.equal(ids.length, 4);
  assert.equal(new Set(ids).size, 4);
});

// ---- A second activation -----------------------------------------------------------------------

test('#902 turning the flag off and on or reopening adds nothing, changes no id and undoes no rename', async (t) => {
  const s = setup(t, { signedIn: ['claude'], accounts: { claude: [{ name: 'Work', dir: '/profiles/work', enabled: true }] } });
  s.turnOn();
  const { accounts, revision } = await imported(s.ws);
  await writeConfig(s.ws, { accounts: accounts.map((a) => ({ ...a, name: `${a.name}, renamed` })) }, { revision });
  const saved = fs.readFileSync(s.file, 'utf8');
  s.signIn(['claude', 'codex']); // signed in after the import: the owner adds it
  s.turnOff();
  s.turnOn();
  await settle();
  assert.equal(fs.readFileSync(s.file, 'utf8'), saved);
  s.reopen();
  await settle();
  assert.equal(fs.readFileSync(s.file, 'utf8'), saved);
});

test('#902 an import that finds nothing is recorded, so a later sign-in is not brought in', async (t) => {
  const s = setup(t);
  s.turnOn();
  assert.deepEqual((await imported(s.ws)).accounts, []);
  s.signIn(['claude']);
  s.reopen();
  await settle();
  assert.deepEqual(readConfig(s.ws).accounts, []);
});

test('#902 two activations at once import each account once', async (t) => {
  const s = setup(t, { signedIn: ['claude', 'codex'], accounts: { claude: [{ name: 'Work', dir: '/profiles/work', enabled: true }] } });
  s.turnOn();
  s.turnOff();
  s.turnOn();
  const { order } = await imported(s.ws);
  await settle();
  const config = readConfig(s.ws);
  assert.equal(config.accounts.length, 3);
  assert.deepEqual(config.order, order);
});

// Starts the import while another process holds the store's lock and, once the import waits for it, saves `data` as that
// process would: the import's revision is outdated by then
async function importAfterAnotherWrite(s, data) {
  const dir = path.dirname(s.file);
  const slot = await acquireSlot('write', { dir, holder: 'another process' });
  try {
    s.turnOn();
    await untilTrue(() => fs.readdirSync(dir).some((f) => f.endsWith('.wait')));
    fs.writeFileSync(s.file, JSON.stringify(data));
  } finally {
    slot.release();
  }
}

test('#902 a configuration saved during the import is kept, and the import is tried again', async (t) => {
  const s = setup(t, { signedIn: ['claude'] });
  await importAfterAnotherWrite(s, { threshold: 75, revision: 1 });
  const config = await imported(s.ws);
  assert.equal(config.threshold, 75);
  assert.deepEqual(brief(config), [systemDefault('claude')]);
});

test('#902 an import another process recorded meanwhile is not repeated', async (t) => {
  const s = setup(t, { signedIn: ['claude'] });
  const theirs = {
    accounts: [{ id: 'theirs', name: 'System default', provider: 'claude', type: null, dir: null }],
    order: ['theirs'], importedAt: '2026-12-16T10:00:00.000Z', revision: 1,
  };
  await importAfterAnotherWrite(s, theirs);
  await settle();
  assert.deepEqual(JSON.parse(fs.readFileSync(s.file, 'utf8')), theirs);
});

// ---- Which default folders count ---------------------------------------------------------------

test('#902 several registered Grok accounts and a signed-in default give one Grok account, with no folder', async (t) => {
  const s = setup(t, {
    signedIn: ['grok'],
    accounts: { grok: [{ name: 'Grok A', dir: '/profiles/grok-a', enabled: true }, { name: 'Grok B', dir: '/profiles/grok-b', enabled: true }] },
  });
  s.turnOn();
  assert.deepEqual(brief(await imported(s.ws)), [{ name: 'Grok A', provider: 'grok', dir: null }]);
});

test('#902 a default folder whose CLI is signed out is not imported', async (t) => {
  const s = setup(t, { signedIn: ['codex', 'grok'] });
  fs.mkdirSync(path.join(s.home, '.claude')); // used once, no credentials
  setEnv(t, { CRAFTORIO_E2E_CLI_READY: undefined, CRAFTORIO_E2E_CLI_SIGNED_OUT: 'codex,grok' });
  s.turnOn();
  assert.deepEqual((await imported(s.ws)).accounts, []);
});

test('#902 an API key in the app\'s environment creates no account', async (t) => {
  const s = setup(t);
  // Codex and Grok answer "signed in" with nothing in their default folders, as with a key in the environment
  setEnv(t, { ...Object.fromEntries(ENV_KEYS.map((k) => [k, TOKEN])), CRAFTORIO_E2E_CLI_READY: 'codex,grok' });
  fs.mkdirSync(path.join(s.home, '.claude'));
  s.turnOn();
  assert.deepEqual((await imported(s.ws)).accounts, []);
});

for (const [what, found, expected] of /** @type {[string, boolean, any[]][]} */ ([
  ['a Claude sign-in kept in the Keychain is imported', true, [systemDefault('claude')]],
  ['a Keychain without a Claude sign-in gives no account', false, []],
])) {
  test(`#902 on macOS ${what}`, async (t) => {
    const s = setup(t);
    fs.mkdirSync(path.join(s.home, '.claude'));
    const platform = /** @type {PropertyDescriptor} */ (Object.getOwnPropertyDescriptor(process, 'platform'));
    t.after(() => { Object.defineProperty(process, 'platform', platform); keychainHasClaude = false; });
    Object.defineProperty(process, 'platform', { ...platform, value: 'darwin' });
    keychainHasClaude = found;
    s.turnOn();
    assert.deepEqual(brief(await imported(s.ws)), expected);
  });
}

// ---- Credentials, failures and what stays as it was ---------------------------------------------

test('#902 the import changes no profile folder and no credential or e-mail reaches accounts/', async (t) => {
  const s = setup(t, { signedIn: ['claude', 'codex', 'grok'] });
  write(path.join(s.home, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: EMAIL } }));
  const work = path.join(s.home, 'profiles', 'work');
  SIGN_IN.claude(work);
  write(path.join(work, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: EMAIL } }));
  writeSettings(s.ws, { providers: { claude: { accounts: [{ name: 'Work', dir: work, enabled: true }] } } });
  const before = contents(s.home);
  s.turnOn();
  assert.equal((await imported(s.ws)).accounts.length, 4);
  assert.deepEqual(contents(s.home), before);
  const saved = contents(path.dirname(s.file)).map(([, text]) => text).join('\n');
  assert.equal(saved.includes(TOKEN), false);
  assert.equal(saved.includes(EMAIL), false);
});

for (const [what, start] of /** @type {[string, (s: any) => void][]} */ ([
  ['turning the flag on', (s) => { assert.equal(s.turnOn().accountsV2, true); }],
  ['opening the workspace', (s) => { writeSettings(s.ws, { accountsV2: true }); s.reopen(); }],
])) {
  test(`#902 with a damaged config.json, ${what} works, the error is logged and the file is left as it is`, async (t) => {
    const s = setup(t, { signedIn: ['claude'] });
    const damaged = '{ "accounts": [{ "id"';
    write(s.file, damaged);
    const log = t.mock.method(console, 'error', () => {});
    start(s);
    const logged = () => log.mock.calls.flatMap((c) => c.arguments).some((a) => /config\.json/.test(String(/** @type {any} */ (a)?.message || a)));
    await untilTrue(logged);
    await settle();
    assert.equal(fs.readFileSync(s.file, 'utf8'), damaged);
    assert.equal(readSettings(s.ws).accountsV2, true);
  });
}

test('#902 a CLI whose probe fails does not stop the other accounts', async (t) => {
  const s = setup(t, { signedIn: ['claude', 'codex', 'grok'] });
  process.env.CRAFTORIO_E2E_CLI_READY = 'grok'; // Codex is probed for real, and its lookup fails
  t.mock.method(console, 'error', () => {});
  const installed = lookUpCli;
  t.after(() => { lookUpCli = installed; });
  lookUpCli = async () => { throw new Error('the lookup failed'); };
  s.turnOn();
  const found = (await imported(s.ws)).accounts.map((a) => a.provider);
  assert.deepEqual(found.filter((p) => p !== 'codex').sort(), ['claude', 'grok']);
});

test('#902 with the flag off nothing is imported, and saving another setting never starts the import', async (t) => {
  const s = setup(t, { signedIn: ['claude'] });
  s.api['settings:set']({ confirmStop: false });
  s.reopen();
  await settle();
  assert.equal(fs.existsSync(path.dirname(s.file)), false);
  writeSettings(s.ws, { accountsV2: true }); // set by hand with the workspace open: the next opening imports
  s.api['settings:set']({ confirmStop: true });
  await settle();
  assert.equal(fs.existsSync(path.dirname(s.file)), false);
  s.reopen();
  assert.equal((await imported(s.ws)).accounts.length, 1);
});

test('#902 the flag turned off while the CLIs are probed imports nothing, and turning it on again does', async (t) => {
  const s = setup(t, { signedIn: ['claude', 'codex'] });
  process.env.CRAFTORIO_E2E_CLI_READY = ''; // Codex is probed for real, and its lookup waits
  const installed = lookUpCli;
  t.after(() => { lookUpCli = installed; });
  let probing = false;
  let answer = () => {};
  const answered = new Promise((resolve) => { answer = () => resolve(null); });
  lookUpCli = async () => { probing = true; await answered; return null; };
  s.turnOn();
  await untilTrue(() => probing);
  s.turnOff();
  answer();
  await settle();
  assert.equal(fs.existsSync(path.dirname(s.file)), false);
  s.turnOn();
  // Codex has no CLI to ask here: its own auth.json decides, as in Settings (provider-accounts.js accountStatus)
  assert.deepEqual(brief(await imported(s.ws)).sort(byProvider), ['claude', 'codex'].map(systemDefault));
});

test('#902 the settings\' own account list is not modified',async (t) => {
  const accounts = { claude: [{ name: 'Work', dir: '/profiles/work', enabled: true }, { name: 'Off', dir: '/profiles/off', enabled: false }] };
  const s = setup(t, { signedIn: ['claude'], accounts });
  s.turnOn();
  assert.equal((await imported(s.ws)).accounts.length, 3);
  assert.deepEqual(readSettings(s.ws).providers, { claude: { accounts: accounts.claude } });
});
