// #910 acceptance (written before the code): a terminal with the provider's own sign-in, on one account's profile.
// Seam: the service's channels, as a window calls them: term:open with { kind: 'account-sign-in', accountId, cols, rows },
// term:kill and the term:data / accounts:changed events. What is saved is read back through the store.
// No process starts: node-pty, the boundary a real terminal goes through, is replaced by a fake that records what it
// was asked to run, so a "real" terminal here is its file, arguments and environment. As in service.test.js, the CLI
// lookup and the macOS Keychain are replaced too and the CLIs' home is the test's.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');
const { inspect } = require('util');

const realExecFileSync = childProcess.execFileSync;
childProcess.execFileSync = /** @type {any} */ ((file, ...rest) => {
  if (file === 'security') throw new Error('security: the item could not be found');
  return /** @type {any} */ (realExecFileSync)(file, ...rest);
});
const providers = require('../../engine/providers');
providers.resolveCommandAsync = async () => null; // no CLI is installed

const FOLDER_VARIABLES = ['CLAUDE_CONFIG_DIR', 'CODEX_HOME'];
const foldersOf = (env) => Object.fromEntries(FOLDER_VARIABLES.filter((k) => env[k] !== undefined).map((k) => [k, env[k]]));

// Each program a terminal was asked to run. `foldersThere`: whether the folders in its environment existed by then;
// `own`: the folder variables of this process at that moment; `exit()`: the program ends by itself
/** @type {any[]} */
const spawned = [];
const fakePty = {
  spawn(file, args, { cols, rows, env }) {
    let ended = false;
    let onExit = (/** @type {any} */ _exit) => {};
    const exit = () => { if (!ended) { ended = true; onExit({ exitCode: 0 }); } };
    spawned.push({ file, args, cols, rows, folders: foldersOf(env), foldersThere: Object.values(foldersOf(env)).every((d) => fs.existsSync(d)), own: foldersOf(process.env), exit });
    // no pid: closing the terminal must not signal a process of this machine
    return { pid: undefined, onData() {}, onExit(fn) { onExit = fn; }, write() {}, resize() {}, kill() { setImmediate(exit); } };
  },
};
const ptyFile = require.resolve('node-pty');
require.cache[ptyFile] = /** @type {any} */ ({ id: ptyFile, filename: ptyFile, loaded: true, exports: fakePty });
const { Terminals } = require('../../domains/machine/terminals');
// node-pty is loaded once, at the first terminal: here, before a test pretends to be on another platform
new Terminals(() => {}).open({ title: 'load', file: 'none', cwd: os.tmpdir(), env: {} });

const { readConfig, readState, writeConfig, writeState } = require('../../domains/accounts/store');
const { writeSettings } = require('../../domains/workspace/settings');
const { setupWorkspace } = require('../../domains/workspace/workspace');
const { allowRealRuns, makeService, untilTrue } = require('../service/helpers');

const SECRET = 'sk-ant-oat-910-never-shown';
const ENV_KEYS = [
  ...FOLDER_VARIABLES, 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CODEX_API_KEY', 'OPENAI_API_KEY', 'XAI_API_KEY',
  'CRAFTORIO_E2E_CLI_MISSING', 'CRAFTORIO_E2E_CLI_READY', 'CRAFTORIO_E2E_CLI_SIGNED_OUT', 'CRAFTORIO_E2E_PLATFORM',
];
const PLATFORMS = /** @type {NodeJS.Platform[]} */ (['linux', 'darwin', 'win32']);
const LONG_AGO = '2026-01-02T03:04:05.000Z';
const seen = (state) => ({ signIn: { state, at: LONG_AGO } });

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const signInClaude = (dir) => write(path.join(dir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: SECRET, refreshToken: SECRET } }));
const signInFile = (dir) => write(path.join(dir, 'auth.json'), JSON.stringify({ key: SECRET }));

async function onPlatform(platform, work) {
  const own = /** @type {PropertyDescriptor} */ (Object.getOwnPropertyDescriptor(process, 'platform'));
  Object.defineProperty(process, 'platform', { ...own, value: platform });
  try { return await work(); } finally { Object.defineProperty(process, 'platform', own); }
}

// An open workspace with Accounts v2 on and three accounts; no profile folder exists yet:
//   work     a Claude subscription on a folder of its own
//   other    a Codex subscription on a folder of its own
//   default  a Codex subscription on the CLI's default folder
// change: fields of one account ({ work: { type: null } }), `dir` a name in the test's profiles folder; state: the accounts of state.json; real: the terminals are
// real ones (on the fake node-pty) instead of simulated
async function setup(t, { change = {}, state = {}, on = true, real = false } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sign-in-910-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 }));
  const before = ENV_KEYS.map((k) => [k, process.env[k]]);
  for (const k of ENV_KEYS) delete process.env[k];
  t.after(() => { for (const [k, v] of before) { if (v === undefined) delete process.env[String(k)]; else process.env[String(k)] = v; } });
  const { service, api } = makeService(t, { cliHome: home });
  const profile = (name) => path.join(home, 'profiles', name);
  const accounts = [
    { id: 'work', name: 'Work', provider: 'claude', type: 'subscription', dir: 'work' },
    { id: 'other', name: 'Other', provider: 'codex', type: 'subscription', dir: 'other' },
    { id: 'default', name: 'System default', provider: 'codex', type: 'subscription', dir: null },
  ].map((a) => ({ ...a, ...change[a.id] })).map((a) => ({ ...a, dir: a.dir && profile(a.dir) }));
  // the same accounts in another workspace, for the test that changes it
  const fill = async (ws) => {
    writeSettings(ws, { accountsV2: on, timeZone: 'UTC' });
    await writeConfig(ws, /** @type {any} */ ({ accounts, order: accounts.map((a) => a.id), importedAt: LONG_AGO }), { revision: 0 });
    await writeState(ws, /** @type {any} */ ({ accounts: state }), { revision: 0 });
  };
  const ws = service.workspace();
  await fill(ws);
  if (real) allowRealRuns(t, api);
  spawned.length = 0;

  /** @type {Map<any, string>} */
  const output = new Map(); // what each terminal wrote
  service.events.on('term:data', ({ id, data }) => output.set(id, (output.get(id) ?? '') + data));
  /** @type {{ payload: any, work: any }[]} */
  const changed = []; // what each accounts:changed carried, and the sign-in of `work` saved by then
  service.events.on('accounts:changed', (payload) => changed.push({ payload, work: signInOf('work') }));

  const signInOf = (id) => { try { return readState(ws).accounts[id]?.signIn?.state; } catch { return 'damaged'; } };
  const request = async (arg) => api['term:open'](arg);
  const open = (accountId, size = {}) => request({ kind: 'account-sign-in', accountId, ...size });
  return {
    api, changed, fill, home, open, output, profile, request, service, signInOf, ws,
    state: (id) => JSON.stringify(readState(ws).accounts[id] ?? null),
    close: (id) => api['term:kill']({ id }),
    // refused with a client error that says `why` and repeats nothing of `values`
    async refuses(arg, why, values = []) {
      await assert.rejects(request({ kind: 'account-sign-in', ...arg }), (/** @type {any} */ e) => {
        assert.equal(e.status, 400, e.message);
        assert.match(e.message, why);
        for (const v of values) assert.equal(e.message.includes(v), false, 'the message repeats a value it was given');
        return true;
      });
    },
    // the terminal of `accountId` opens now, and it is the only one that did since the setup
    async onlyOpens(accountId) {
      const { id } = await open(accountId);
      if (real) { assert.equal(spawned.length, 1, 'one program'); return; }
      await untilTrue(() => output.has(id));
      assert.deepEqual([...output.keys()], [id]);
      assert.equal(spawned.length, 0, 'no process in simulation');
    },
  };
}

// ---- Right folder ------------------------------------------------------------------------------------------

const ODD_NAME = "it's my work & $co"; // legal in a folder's name on every platform

for (const platform of PLATFORMS) {
  for (const [what, provider, folder, command, variable] of /** @type {[string, string, string | null, string, string | null][]} */ ([
    // on macOS Claude has its default folder only
    ...(platform === 'darwin' ? [] : [['a Claude account', 'claude', ODD_NAME, 'claude /login', 'CLAUDE_CONFIG_DIR']]),
    ['a Claude account on the default folder', 'claude', null, 'claude /login', null],
    ['a Codex account', 'codex', ODD_NAME, 'codex login', 'CODEX_HOME'],
    ['a Codex account on the default folder', 'codex', null, 'codex login', null],
    ['the Grok account', 'grok', null, 'grok login', null],
  ])) {
    test(`#910 ${platform}: ${what} signs in with "${command}" and ${variable ? `its folder in ${variable}` : 'no folder variable'}`, async (t) => {
      const s = await setup(t, { real: true, change: { work: { provider, dir: folder } } });
      const dir = folder && s.profile(folder);
      await onPlatform(platform, async () => {
        await s.open('work', { cols: 120, rows: 40 });
        await s.request({ kind: 'command', command });
      });
      const [signIn, plain] = spawned;
      assert.deepEqual(signIn.folders, variable ? { [variable]: dir } : {});
      // the shell of the command terminals, with the fixed command: the folder is never in its text
      assert.deepEqual([signIn.file, signIn.args], [plain.file, plain.args]);
      assert.equal(JSON.stringify(signIn.args).includes(command), true, JSON.stringify(signIn.args));
      assert.deepEqual([signIn.cols, signIn.rows], [120, 40]);
      assert.deepEqual([signIn.own, foldersOf(process.env)], [{}, {}], 'process.env stays the same');
    });
  }
}

// every imported account starts with its type still to confirm
for (const [provider, dir] of /** @type {[string, null | undefined][]} */ ([['claude', undefined], ['codex', undefined], ['grok', null]])) {
  test(`#910 a ${provider} account whose type is still to confirm can sign in`, async (t) => {
    const s = await setup(t, { change: { work: { provider, type: null, ...(dir === null ? { dir } : {}) } } });
    await onPlatform('linux', () => s.onlyOpens('work'));
  });
}

// ---- Missing folder ------------------------------------------------------------------------------------------

test('#910 a missing profile folder exists by the time the real terminal starts', async (t) => {
  const s = await setup(t, { real: true });
  assert.equal(fs.existsSync(s.profile('other')), false);
  await s.open('other');
  assert.deepEqual([spawned[0].folders, spawned[0].foldersThere], [{ CODEX_HOME: s.profile('other') }, true]);
  assert.equal(fs.existsSync(s.profile('work')), false, 'no other account\'s folder is created');
});

test('#910 a profile folder that exists keeps its files', async (t) => {
  const s = await setup(t, { real: true });
  signInFile(s.profile('other'));
  await s.open('other');
  assert.deepEqual(fs.readdirSync(s.profile('other')), ['auth.json']);
  assert.equal(spawned.length, 1);
});

test('#910 a profile folder that cannot be created opens no terminal, and the next request works', async (t) => {
  const s = await setup(t, { real: true });
  write(path.join(s.home, 'profiles'), 'a file where the profiles folder goes');
  await assert.rejects(s.open('other'));
  assert.equal(spawned.length, 0);
  fs.rmSync(path.join(s.home, 'profiles'));
  await s.onlyOpens('other');
});

test('Claude API sign-in uses only the saved account folder and the fixed key prompt on the fake terminal', async (t) => {
  const s = await setup(t, { real: true, change: { work: { type: 'api' } } });
  await onPlatform('linux', () => s.open('work'));
  assert.equal(spawned[0].file, process.execPath);
  assert.deepEqual(spawned[0].args, [require.resolve('../../service/claude-key-login')]);
  assert.deepEqual(spawned[0].folders, { CLAUDE_CONFIG_DIR: s.profile('work') });
  await assert.rejects(s.request({ kind: 'command', command: 'claude auth login --console' }));
});

// ---- Refusals: in simulation and for a real terminal --------------------------------------------------------

for (const real of [false, true]) {
  const mode = real ? 'real' : 'simulated';

  test(`#910 ${mode}: an unknown or missing account is refused`, async (t) => {
    const s = await setup(t, { real });
    await s.refuses({ accountId: SECRET }, /account/i, [SECRET]);
    for (const accountId of [undefined, null, '', 42, ['work']]) await s.refuses({ accountId }, /account/i);
    await s.refuses({}, /account/i);
    await s.onlyOpens('other');
  });

  test(`#910 ${mode}: any other field is refused, and its value is not repeated`, async (t) => {
    const s = await setup(t, { real });
    for (const field of ['command', 'cwd', 'dir', 'env', 'folder', 'provider', 'runId', 'sessionId']) {
      await s.refuses({ accountId: 'other', cols: 80, rows: 24, [field]: SECRET }, /\S/, [SECRET]);
    }
    assert.equal(fs.existsSync(s.profile('other')), false, 'a refused request creates no folder');
    await s.onlyOpens('other');
  });

  test(`#910 ${mode}: with Accounts v2 off the request is refused`, async (t) => {
    const s = await setup(t, { real, on: false });
    await s.refuses({ accountId: 'other' }, /accounts v2/i);
    assert.equal(fs.existsSync(s.profile('other')), false);
    writeSettings(s.ws, { accountsV2: true });
    await s.onlyOpens('other');
  });

  test(`#910 ${mode}: unsupported API providers are refused, with the reason`, async (t) => {
    const s = await setup(t, { real, change: { work: { type: 'api' }, default: { provider: 'grok', type: 'api' } } });
    await s.refuses({ accountId: 'default' }, /\bAPI\b/);
    assert.equal(fs.existsSync(s.profile('work')), false);
    await s.onlyOpens('other');
    const codex = await setup(t, { real, change: { other: { type: 'api' } } });
    await codex.refuses({ accountId: 'other' }, /\bAPI\b/);
    await codex.onlyOpens('default');
  });

  test(`#910 ${mode}: on macOS a Claude account outside the default folder is refused, with the reason`, async (t) => {
    const s = await setup(t, { real, change: { default: { provider: 'claude' } } });
    await onPlatform('darwin', async () => {
      await s.refuses({ accountId: 'work' }, /macOS/i, [s.profile('work')]);
      assert.equal(fs.existsSync(s.profile('work')), false);
      await s.onlyOpens('default');
    });
  });
}

// ---- Simulation ------------------------------------------------------------------------------------------------

for (const [accountId, command] of [['work', 'claude /login'], ['other', 'codex login']]) {
  test(`#910 in simulation the terminal shows "${command}" and the folder, and starts and creates nothing`, async (t) => {
    const s = await setup(t);
    const { id } = await onPlatform('linux', () => s.open(accountId));
    await untilTrue(() => s.output.get(id)?.includes(command));
    assert.equal(s.output.get(id)?.includes(s.profile(accountId)), true, s.output.get(id));
    assert.equal(spawned.length, 0);
    assert.equal(fs.existsSync(s.profile(accountId)), false);
  });
}

test('#910 in simulation the Grok account shows its plain sign-in command', async (t) => {
  const s = await setup(t, { change: { work: { provider: 'grok', dir: null } } });
  const { id } = await s.open('work');
  await untilTrue(() => s.output.get(id)?.includes('grok login'));
  assert.equal(spawned.length, 0);
});

// ---- After sign-in ---------------------------------------------------------------------------------------------

// the checks a wrong second event or a late write would need to show up
const settled = () => new Promise((resolve) => { setTimeout(resolve, 60); });

// the error of a damaged state.json names the file
const logsTheFailure = (logged) => logged.some((m) => m.mock.calls.some((c) => /state\.json/.test(inspect(c.arguments))));

const CLOSINGS = /** @type {[string, boolean, (s: any, id: any) => void][]} */ ([
  ['a real terminal whose program ends', true, () => spawned[0].exit()],
  ['a real terminal the owner closes', true, (s, id) => s.close(id)],
  ['a simulated terminal the owner closes', false, (s, id) => s.close(id)],
]);

for (const [what, real, close] of CLOSINGS) {
  test(`#910 ${what}: the sign-in is checked again and saved, then accounts:changed goes out once`, async (t) => {
    const s = await setup(t, { real, state: { work: seen('sign-in-again'), other: seen('signed-in'), default: seen('sign-in-again') } });
    const others = [s.state('other'), s.state('default')];
    const { id } = await onPlatform('linux', () => s.open('work'));
    signInClaude(s.profile('work')); // the owner signs in
    await settled();
    assert.deepEqual([s.changed.length, s.signInOf('work')], [0, 'sign-in-again'], 'nothing before the terminal closes');
    close(s, id);
    await untilTrue(() => s.changed.length > 0);
    assert.equal(s.changed[0].work, 'signed-in', 'the event follows the save');
    await settled();
    assert.equal(s.changed.length, 1);
    const sent = JSON.stringify(s.changed[0].payload ?? null);
    for (const value of ['work', 'Work', 'claude', s.home, SECRET]) assert.equal(sent.includes(value), false, sent);
    assert.deepEqual([s.state('other'), s.state('default')], others, 'the other accounts keep their state');
    assert.equal(fs.existsSync(s.profile('other')), false);
    assert.equal(JSON.stringify(readState(s.ws)).includes(SECRET), false, 'no credential is saved');
    assert.deepEqual(foldersOf(process.env), {});
  });

  test(`#910 ${what}: an account removed meanwhile gets nothing saved`, async (t) => {
    const s = await setup(t, { real });
    const { id } = await onPlatform('linux', () => s.open('work'));
    signInClaude(s.profile('work'));
    const removal = await s.api['accounts:remove']({ revision: readConfig(s.ws).revision, accountId: 'work' });
    assert.equal(removal.ok, true, JSON.stringify(removal));
    close(s, id);
    // a later sign-in is saved, and by then the removed account still has nothing
    signInFile(path.join(s.home, '.codex'));
    const next = await s.open('default');
    s.close(next.id);
    await untilTrue(() => s.signInOf('default') === 'signed-in');
    await settled();
    assert.equal(s.state('work'), 'null');
  });

  test(`#910 ${what}: a failed check is logged and the service goes on`, async (t) => {
    const s = await setup(t, { real });
    const logged = [t.mock.method(console, 'error', () => {}), t.mock.method(console, 'warn', () => {})];
    const { id } = await onPlatform('linux', () => s.open('work'));
    signInClaude(s.profile('work'));
    const file = path.join(s.ws.root, 'accounts', 'state.json');
    write(file, '{ "accounts": {');
    close(s, id);
    await untilTrue(() => logsTheFailure(logged));
    await settled(); // an unhandled rejection fails the test
    assert.equal(fs.readFileSync(file, 'utf8'), '{ "accounts": {');
    assert.equal(typeof (await s.open('default')).id, 'string');
  });
}

test('#910 a folder still signed out when the terminal closes is saved as such', async (t) => {
  const s = await setup(t, { state: { other: seen('signed-in') } });
  const { id } = await s.open('other');
  s.close(id);
  await untilTrue(() => s.changed.length > 0);
  assert.equal(s.signInOf('other'), 'sign-in-again');
});

for (const [provider, signIn] of /** @type {[string, (dir: string) => void][]} */ ([
  ['claude', signInClaude],
  ['codex', signInFile],
  ['grok', (dir) => { signInFile(dir); process.env.CRAFTORIO_E2E_CLI_READY = 'grok'; }],
])) {
  test(`#910 a ${provider} account on the CLI's default folder has that folder checked`, async (t) => {
    const s = await setup(t, { change: { work: { provider, dir: null }, default: { dir: 'third' } }, state: { work: seen('sign-in-again') } });
    const { id } = await s.open('work');
    signIn(path.join(s.home, `.${provider}`));
    s.close(id);
    await untilTrue(() => s.changed.length > 0);
    assert.equal(s.signInOf('work'), 'signed-in');
  });
}

test('#910 the sign-in is saved in the workspace the terminal was opened in', async (t) => {
  const s = await setup(t);
  const { id } = await onPlatform('linux', () => s.open('work'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sign-in-910-next-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const next = setupWorkspace(root, { persist: false });
  await s.fill(next); // the same account ids
  s.service.setWorkspace(next);
  signInClaude(s.profile('work'));
  s.close(id);
  await untilTrue(() => s.signInOf('work') === 'signed-in');
  await settled();
  assert.equal(readState(next).accounts.work === undefined, true);
});

for (const real of [false, true]) {
  test(`#910 the app closes with a ${real ? 'real' : 'simulated'} sign-in terminal open: a failed check is only logged`, async (t) => {
    const s = await setup(t, { real });
    const logged = [t.mock.method(console, 'error', () => {}), t.mock.method(console, 'warn', () => {})];
    await onPlatform('linux', () => s.open('work'));
    write(path.join(s.ws.root, 'accounts', 'state.json'), '{ "accounts": {');
    assert.doesNotThrow(() => s.service.shutdown());
    await untilTrue(() => logsTheFailure(logged));
    await settled(); // an unhandled rejection fails the test
  });
}

test('Claude Console status rejects subscription, missing login, and other providers', () => {
  const { consoleSignedIn } = require('../../service/claude-console');
  const status = { loggedIn: true, apiProvider: 'firstParty', authMethod: 'oauth_token' };
  assert.equal(consoleSignedIn(status), true);
  for (const override of [{ loggedIn: false }, { authMethod: 'claude.ai' }, { subscriptionType: 'max' }, { apiProvider: 'bedrock' }, { authMethod: null }]) {
    assert.equal(consoleSignedIn({ ...status, ...override }), false);
  }
});

test('API key prompt validates before writing private Claude credentials', { skip: process.platform !== 'linux' }, async t => {
  const { connect } = require('../../service/claude-key-login');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'key-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, '.claude.json');
  const key = 'sk-ant-api03-' + 'fake'.repeat(10);
  await assert.rejects(connect(dir, key, async () => ({ ok: false, status: 401 })), /invalid/);
  assert.ok(!fs.existsSync(file));
  await connect(dir, key, async (url, opts) => {
    assert.equal(new URL(url).origin, 'https://api.anthropic.com');
    assert.equal(opts.redirect, 'error');
    return { ok: true };
  });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(JSON.parse(fs.readFileSync(file)).primaryApiKey, key);
});

test('Claude key input distinguishes local errors from provider refusals without echoing input', async t => {
  const { connect, parseKey, reason } = require('../../service/claude-key-login');
  const key = 'sk-ant-api03-' + 'dummy'.repeat(12);
  for (const input of [key, ' "' + key + '" ', "export ANTHROPIC_API_KEY='" + key + "'", 'ANTHROPIC_API_KEY=' + key]) {
    assert.equal(parseKey(input), key);
  }
  for (const [input, code] of [['', 'empty'], ['sk-ant-oat-example', 'kind'], [key + key, 'duplicate'], ['sk-ant-api03-...', 'format']]) {
    await assert.rejects(connect('unused', input, () => assert.fail()), { message: code });
  }
  if (process.platform !== 'linux') return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-refusal-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const status of [401, 403, 429]) {
    await assert.rejects(connect(dir, key, async () => ({ ok: false, status })), e => reason(e).includes(String(status)) && !reason(e).includes(key));
  }
  assert.deepEqual(fs.readdirSync(dir), []);
});
