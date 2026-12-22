// #907 acceptance (written before the code): the service lists the accounts and accepts each change on its own.
// Seam: the service's channels, as a window calls them; what is saved is read back through the store.
// The contract this file pins (the names the issue leaves open are assumptions; the developer implements them):
// - accounts:list → { ok: true, revision, distribution, accounts }
//   distribution: { strategy, strategyInForce, threshold, reserve, policy, order }
//   accounts, in the owner's order: { id, name, provider, type, dir, state, available, reasons, ... } and
//     a subscription: windows: { 'five-hour' | weekly: { usedPercent, leftPercent, source, ... } }
//     an API account: balance: { usd, minUsd, source }, periods: [{ period, usd, capUsd, leftUsd, source, ... }]
// - a change → { ok: true, revision } (config.json's), a refusal → { ok: false, reason, message }; cannot-resume also
//   has `reasons`, the account's own.
// The machine's own CLIs and Keychain are never reached, as in import.test.js: the CLIs' home is the test's and the two
// system boundaries left are replaced before the service loads. The one real run is node on a fake CLI (no model).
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

const { recordCall } = require('../../domains/accounts/ledger');
const { readConfig, readState, writeConfig, writeState } = require('../../domains/accounts/store');
const { writeSettings } = require('../../domains/workspace/settings');
const { allowRealRuns, makeService, untilTrue, watchRuns } = require('../service/helpers');

const SECRET = 'sk-ant-oat-907-never-shown';
const ENV_KEYS = ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CODEX_API_KEY', 'OPENAI_API_KEY', 'XAI_API_KEY'];
const HOOKS = ['CRAFTORIO_E2E_CLI_MISSING', 'CRAFTORIO_E2E_CLI_READY', 'CRAFTORIO_E2E_CLI_SIGNED_OUT'];
const HOUR = 3600e3;
const inHours = (n) => new Date(Date.now() + n * HOUR).toISOString();

// a valid request of each channel, on the accounts of setup()
const REQUESTS = {
  'accounts:add': { name: 'New', provider: 'codex', type: 'subscription', dir: '/profiles/new' },
  'accounts:confirmType': { accountId: 'work', type: 'api' },
  'accounts:pause': { accountId: 'work' },
  'accounts:remove': { accountId: 'work' },
  'accounts:rename': { accountId: 'work', name: 'Renamed' },
  'accounts:resume': { accountId: 'work' },
  'accounts:saveDistribution': { threshold: 75 },
  'accounts:setLimits': { accountId: 'key', limits: { dailyUsd: 20 } },
  'accounts:updateBalance': { accountId: 'key', usd: 30 },
};
const CHANNELS = [
  'accounts:approveCall',
  'accounts:list',
  'accounts:nextRun', // #916: in next-run.test.js
  ...['accounts:endExclusiveUse', 'accounts:exclusiveOptions', 'accounts:startExclusiveUse'], // #918: in exclusive-service.test.js
  ...Object.keys(REQUESTS),
];
// #918: one that is over stays in the file and locks nothing
const EXPIRED = { since: '2026-12-15T09:00:00.000Z', until: '2026-12-15T14:00:00.000Z' };

function setEnv(t, values) {
  const before = Object.keys(values).map((k) => [k, process.env[k]]);
  const put = (k, v) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };
  for (const [k, v] of Object.entries(values)) put(k, v);
  t.after(() => { for (const [k, v] of before) put(/** @type {string} */ (k), v); });
}

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const textOf = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
const signInClaude = (dir) => write(path.join(dir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: SECRET, refreshToken: SECRET } }));
const signInFile = (dir) => write(path.join(dir, 'auth.json'), JSON.stringify({ key: SECRET }));

// An open workspace with Accounts v2 on and three accounts, at revision 1:
//   work     a Claude subscription on a folder of its own, also registered in Settings under the same name
//   key      a Claude API account with a daily cap
//   default  a Codex subscription on the CLI's default folder
// config: keys saved over these; change: fields of one account ({ work: { paused: true } }); on: false leaves the flag
// off and saves no accounts
async function setup(t, { config = {}, change = {}, on = true, settings = {} } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'accounts-907-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 }));
  setEnv(t, Object.fromEntries([...ENV_KEYS, ...HOOKS].map((k) => [k, undefined])));
  const { service, api } = makeService(t, { cliHome: home });
  const ws = service.workspace();
  const workDir = path.join(home, 'profiles', 'work');
  signInClaude(workDir);
  const files = { config: path.join(ws.root, 'accounts', 'config.json'), state: path.join(ws.root, 'accounts', 'state.json') };
  if (on) {
    writeSettings(ws, { accountsV2: true, timeZone: 'UTC', providers: { claude: { accounts: [{ name: 'Work', dir: workDir, enabled: true }] } }, ...settings });
    const accounts = [
      { id: 'work', name: 'Work', provider: 'claude', type: 'subscription', dir: workDir },
      { id: 'key', name: 'Key', provider: 'claude', type: 'api', dir: path.join(home, 'profiles', 'key') },
      { id: 'default', name: 'System default', provider: 'codex', type: 'subscription', dir: null },
    ].map((a) => ({ ...a, ...change[a.id] }));
    await writeConfig(ws, /** @type {any} */ ({
      accounts, order: ['key', 'work', 'default'], limits: { key: { dailyUsd: 10 } }, importedAt: '2026-12-16T09:00:00.000Z', ...config,
    }), { revision: 0 });
  }
  /** @type {any[]} */
  const changed = []; // what each accounts:changed carried
  service.events.on('accounts:changed', (payload) => changed.push(payload));

  // the call as a promise, whether the channel answers at once or not
  const call = async (channel, arg) => {
    assert.equal(typeof api[channel], 'function', `the service has no channel ${channel}`);
    return api[channel](arg);
  };
  const revision = () => readConfig(ws).revision;
  const send = (channel, arg = {}) => call(channel, { revision: revision(), ...arg });
  const saved = () => ({ config: textOf(files.config), state: textOf(files.state) });
  return {
    api, call, changed, files, home, revision, saved, send, service, workDir, ws,
    account: (id) => /** @type {any} */ (readConfig(ws).accounts.find((a) => a.id === id)),
    listed: async (id) => (await call('accounts:list')).accounts.find((a) => a.id === id),
    async accepts(channel, arg) {
      const answer = await send(channel, arg);
      assert.equal(answer.ok, true, JSON.stringify(answer));
      assert.equal(answer.revision, revision(), 'the configuration revision in force');
      return answer;
    },
    // a refusal says why and changes nothing (a refused resume may record the sign-in it found)
    async refuses(channel, arg, reason) {
      const before = saved();
      const events = changed.length;
      const answer = await send(channel, arg);
      assert.deepEqual({ ok: answer.ok, reason: answer.reason }, { ok: false, reason });
      assert.equal(typeof answer.message === 'string' && answer.message.length > 0, true, 'a message');
      assert.equal(saved().config, before.config);
      if (channel !== 'accounts:resume') assert.equal(saved().state, before.state);
      assert.equal(changed.length, events, 'a refusal emits nothing');
      return answer;
    },
  };
}

const badRequest = (pattern) => (/** @type {any} */ e) => {
  assert.equal(e.status, 400, e.message);
  assert.match(e.message, pattern);
  assert.equal(e.message.includes(SECRET), false, 'the message never repeats the value');
  return true;
};

// ---- List ----------------------------------------------------------------------------------------------

test('#907 the list has the revision, the distribution and the accounts in the owner\'s order', async (t) => {
  const s = await setup(t, { config: { strategy: 'smart', threshold: 80, reserve: true, policy: 'api-reserve' }, change: { work: { paused: true } } });
  const list = await s.call('accounts:list');
  assert.equal(list.ok, true);
  assert.equal(list.revision, 1);
  const { strategy, strategyInForce, threshold, reserve, policy, order } = list.distribution;
  assert.deepEqual({ strategy, strategyInForce, threshold, reserve, policy, order }, {
    strategy: 'smart', strategyInForce: 'priority', threshold: 80, reserve: true, policy: 'api-reserve', order: ['key', 'work', 'default'],
  });
  assert.deepEqual(list.accounts.map(({ id, name, provider, type, dir }) => ({ id, name, provider, type, dir })), [
    { id: 'key', name: 'Key', provider: 'claude', type: 'api', dir: path.join(s.home, 'profiles', 'key') },
    { id: 'work', name: 'Work', provider: 'claude', type: 'subscription', dir: s.workDir },
    { id: 'default', name: 'System default', provider: 'codex', type: 'subscription', dir: null },
  ]);
  assert.deepEqual(list.accounts.map(({ state, available }) => ({ state, available })), [
    { state: 'connected', available: true }, { state: 'paused', available: false }, { state: 'connected', available: true },
  ]);
});

test('#907 the list gives every reason of an account, not only the first', async (t) => {
  const s = await setup(t, { change: { work: { paused: true, type: null } } });
  await writeState(s.ws, { accounts: { work: { blockedUntil: inHours(2) } } }, { revision: 0 });
  const { state, reasons } = await s.listed('work');
  assert.deepEqual({ state, reasons }, { state: 'paused', reasons: ['paused', 'quota', 'type-to-confirm'] });
});

test('#907 a subscription shows each window, an unknown figure as null and never zero', async (t) => {
  const s = await setup(t);
  const reading = { usedPercent: 40, readAt: new Date().toISOString(), end: inHours(2), noLimit: false };
  await writeState(s.ws, { accounts: { work: { windows: { 'five-hour': { reading } } } } }, { revision: 0 });
  const { windows } = await s.listed('work');
  const figure = ({ usedPercent, leftPercent, source }) => ({ usedPercent, leftPercent, source });
  assert.deepEqual(figure(windows['five-hour']), { usedPercent: 40, leftPercent: 60, source: 'official' });
  assert.deepEqual(figure(windows.weekly), { usedPercent: null, leftPercent: null, source: 'unknown' });
});

test('#907 an API account shows its balance and the use and what is left of each cap', async (t) => {
  const s = await setup(t, { config: { limits: { key: { minBalanceUsd: 5, dailyUsd: 10, monthlyUsd: 40 } } } });
  await recordCall(s.ws, { id: 'c1', time: new Date().toISOString(), accountId: 'key', model: 'model-a', tokens: null, usd: 4, runId: null });
  const before = await s.listed('key');
  assert.deepEqual([before.balance.usd, before.balance.minUsd, before.balance.source], [null, 5, 'unknown']);
  assert.deepEqual(before.reasons, ['unknown-balance']);
  assert.deepEqual(before.periods.map(({ period, usd, capUsd, leftUsd }) => ({ period, usd, capUsd, leftUsd })), [
    { period: 'day', usd: 4, capUsd: 10, leftUsd: 6 }, { period: 'month', usd: 4, capUsd: 40, leftUsd: 36 },
  ]);
  for (const { source } of before.periods) assert.equal(['official', 'estimate'].includes(source), true, `source ${source}`);
  await s.accepts('accounts:updateBalance', { accountId: 'key', usd: 20 });
  const { balance } = await s.listed('key');
  assert.equal(balance.usd, 20);
  assert.notEqual(balance.source, 'unknown');
});

// ---- Changes ---------------------------------------------------------------------------------------------

const inAccount = (id, fields) => (config) => ({ accounts: config.accounts.map((a) => (a.id === id ? { ...a, ...fields } : a)) });
for (const [channel, arg, patch, change] of /** @type {[string, any, (config: any) => any, any?][]} */ ([
  ['accounts:pause', { accountId: 'work' }, inAccount('work', { paused: true })],
  ['accounts:resume', { accountId: 'work' }, inAccount('work', { paused: false }), { work: { paused: true } }],
  ['accounts:rename', { accountId: 'work', name: 'Renamed' }, inAccount('work', { name: 'Renamed' })],
  ['accounts:confirmType', { accountId: 'work', type: 'subscription' }, inAccount('work', { type: 'subscription' }), { work: { type: null } }],
  ['accounts:setLimits', { accountId: 'work', limits: { threshold: 70 } }, (c) => ({ limits: { ...c.limits, work: { threshold: 70 } } })],
  ['accounts:setLimits', { accountId: 'key', limits: { minBalanceUsd: 0 } }, (c) => ({ limits: { ...c.limits, key: { minBalanceUsd: 0 } } })],
  ['accounts:saveDistribution', { threshold: 75, policy: 'api-reserve' }, () => ({ threshold: 75, policy: 'api-reserve' })],
])) {
  test(`#907 ${channel} ${JSON.stringify(arg)} saves that and keeps the rest`, async (t) => {
    const locked = ['accounts:saveDistribution', 'accounts:setLimits'].includes(channel); // #918
    const s = await setup(t, { change, config: { reserve: true, exclusiveUse: { accountId: 'key', ...(locked ? EXPIRED : {}) } } });
    const settled = (config) => ({ ...config, accounts: config.accounts.map((a) => ({ ...a, paused: a.paused === true })) });
    const before = readConfig(s.ws);
    await s.accepts(channel, arg);
    assert.deepEqual(settled(readConfig(s.ws)), settled({ ...before, ...patch(before), revision: before.revision + 1 }));
  });
}

test('#907 a new balance is saved in state.json and leaves the configuration and its revision as they are', async (t) => {
  const s = await setup(t);
  await writeState(s.ws, { accounts: { key: { blockedUntil: null }, work: { blockedUntil: null } } }, { revision: 0 });
  const before = s.saved().config;
  const answer = await s.accepts('accounts:updateBalance', { accountId: 'key', usd: 12.5 });
  assert.equal(answer.revision, 1);
  assert.equal(s.saved().config, before);
  const { accounts } = readState(s.ws);
  assert.equal(accounts.key.balance?.usd, 12.5);
  assert.deepEqual(accounts.work, { blockedUntil: null });
});

for (const [channel, paused] of /** @type {[string, boolean][]} */ ([['accounts:pause', true], ['accounts:resume', false]])) {
  test(`#907 ${channel} on an account already ${paused ? 'paused' : 'in use'} succeeds and writes nothing`, async (t) => {
    const s = await setup(t, { change: { work: { paused } } });
    const before = s.saved();
    await s.accepts(channel, { accountId: 'work' });
    assert.deepEqual(s.saved(), before);
  });
}

test('#907 a change on an account that does not exist is refused', async (t) => {
  const s = await setup(t);
  for (const [channel, arg] of Object.entries(REQUESTS).filter(([, a]) => 'accountId' in a)) {
    await s.refuses(channel, { ...arg, accountId: 'gone' }, 'unknown-account');
  }
});

// ---- Add -------------------------------------------------------------------------------------------------

test('#907 a new account gets a random id, goes last and its folder is not created', async (t) => {
  const s = await setup(t);
  const dir = path.join(s.home, 'profiles', 'new');
  await s.accepts('accounts:add', { name: 'New', provider: 'claude', type: 'subscription', dir });
  const { accounts, order } = readConfig(s.ws);
  assert.equal(accounts.length, 4);
  const { id, name, provider, type, dir: folder } = accounts[3];
  assert.deepEqual({ name, provider, type, dir: folder }, { name: 'New', provider: 'claude', type: 'subscription', dir });
  assert.deepEqual(order, ['key', 'work', 'default', id]);
  assert.equal(fs.existsSync(dir), false);
  // the same account again, once removed, gets another id
  await s.accepts('accounts:remove', { accountId: id });
  await s.accepts('accounts:add', { name: 'New', provider: 'claude', type: 'subscription', dir });
  assert.notEqual(readConfig(s.ws).accounts[3].id, id);
});

test('#907 an account added on a signed-in folder saves no credential of it', async (t) => {
  const s = await setup(t);
  const dir = path.join(s.home, 'profiles', 'signed-in');
  signInClaude(dir);
  await s.accepts('accounts:add', { name: 'New', provider: 'claude', type: 'api', dir });
  assert.equal(JSON.stringify(s.saved()).includes(SECRET), false);
});

test('#907 an unknown provider is refused', async (t) => {
  const s = await setup(t);
  await s.refuses('accounts:add', { name: 'X', provider: 'nobody', type: 'api', dir: '/profiles/x' }, 'unknown-provider');
});

test('#907 a second account on the same folder is refused, the CLI\'s default folder included', async (t) => {
  const s = await setup(t);
  const add = (provider, dir) => s.refuses('accounts:add', { name: 'Again', provider, type: 'subscription', dir }, 'duplicate-folder');
  await add('claude', s.workDir + path.sep); // written another way
  await add('codex', null);
  await add('codex', path.join(s.home, '.codex')); // the default folder, by its path
  // the same folder for another CLI is another account
  await s.accepts('accounts:add', { name: 'Codex work', provider: 'codex', type: 'subscription', dir: s.workDir });
});

test('#907 Grok has one account: the first is added, a second is refused', async (t) => {
  const s = await setup(t);
  await s.accepts('accounts:add', { name: 'Grok', provider: 'grok', type: 'subscription', dir: null });
  await s.refuses('accounts:add', { name: 'Grok B', provider: 'grok', type: 'subscription', dir: null }, 'one-account-only');
});

// ---- Resume ----------------------------------------------------------------------------------------------

test('#907 a resume checks the sign-in now: an old "sign in again" does not keep a signed-in account paused', async (t) => {
  const s = await setup(t, { change: { work: { paused: true } } });
  await writeState(s.ws, { accounts: { work: { signIn: { state: 'sign-in-again', at: '2026-12-16T09:00:00.000Z' } } } }, { revision: 0 });
  await s.accepts('accounts:resume', { accountId: 'work' });
  const { state, available } = await s.listed('work');
  assert.deepEqual({ state, available }, { state: 'connected', available: true });
});

test('#907 an account whose folder is signed out is not resumed', async (t) => {
  const s = await setup(t, { change: { work: { paused: true } } });
  fs.rmSync(path.join(s.workDir, '.credentials.json'));
  const { reasons } = await s.refuses('accounts:resume', { accountId: 'work' }, 'cannot-resume');
  assert.equal(reasons.includes('sign-in-again'), true, JSON.stringify(reasons));
  assert.equal(s.account('work').paused, true);
});

for (const [provider, signIn] of /** @type {[string, (dir: string) => void][]} */ ([
  ['claude', signInClaude],
  ['codex', signInFile],
  ['grok', (dir) => { signInFile(dir); process.env.CRAFTORIO_E2E_CLI_READY = 'grok'; }],
])) {
  test(`#907 a ${provider} account on the CLI's default folder resumes only while that folder is signed in`, async (t) => {
    const s = await setup(t, { change: { default: { provider, paused: true } } });
    // the last sign-in the app saw is not the answer
    await writeState(s.ws, { accounts: { default: { signIn: { state: 'signed-in', at: '2026-12-16T09:00:00.000Z' } } } }, { revision: 0 });
    const { reasons } = await s.refuses('accounts:resume', { accountId: 'default' }, 'cannot-resume');
    assert.equal(reasons.includes('sign-in-again'), true, JSON.stringify(reasons));
    signIn(path.join(s.home, `.${provider}`));
    await s.accepts('accounts:resume', { accountId: 'default' });
    assert.notEqual(s.account('default').paused, true);
  });
}

test('#907 a resume with no quota left is refused with the account\'s reasons', async (t) => {
  const s = await setup(t, { change: { work: { paused: true } } });
  await writeState(s.ws, { accounts: { work: { blockedUntil: inHours(2) } } }, { revision: 0 });
  const { reasons } = await s.refuses('accounts:resume', { accountId: 'work' }, 'cannot-resume');
  assert.equal(reasons.includes('quota'), true, JSON.stringify(reasons));
});

for (const [reason, limits] of /** @type {[string, any][]} */ ([['min-balance', { minBalanceUsd: 5 }], ['daily-cap', { dailyUsd: 3 }]])) {
  test(`#907 a resume blocked by ${reason} is refused with that reason`, async (t) => {
    const s = await setup(t, { change: { key: { paused: true } }, config: { limits: { key: limits } } });
    signInClaude(path.join(s.home, 'profiles', 'key'));
    await writeState(s.ws, { accounts: { key: { balance: { usd: 5, updatedAt: new Date(Date.now() - HOUR).toISOString() } } } }, { revision: 0 });
    await recordCall(s.ws, { id: 'c1', time: new Date().toISOString(), accountId: 'key', model: 'model-a', tokens: null, usd: 3, runId: null });
    const { reasons } = await s.refuses('accounts:resume', { accountId: 'key' }, 'cannot-resume');
    assert.equal(reasons.includes(reason), true, JSON.stringify(reasons));
    assert.equal(s.account('key').paused, true);
  });
}

test('#907 an account whose type is still to confirm resumes and stays unavailable for that reason', async (t) => {
  const s = await setup(t, { change: { work: { paused: true, type: null } } });
  await s.accepts('accounts:resume', { accountId: 'work' });
  const { available, reasons } = await s.listed('work');
  assert.deepEqual({ available, reasons }, { available: false, reasons: ['type-to-confirm'] });
});

// ---- Distribution ----------------------------------------------------------------------------------------

test('#907 a strategy whose flag is off is refused, and saved once it is on', async (t) => {
  const s = await setup(t);
  await s.refuses('accounts:saveDistribution', { strategy: 'smart' }, 'strategy-off');
  await s.refuses('accounts:saveDistribution', { strategy: 'alternating' }, 'strategy-off');
  writeSettings(s.ws, { accountsSmart: true });
  await s.accepts('accounts:saveDistribution', { strategy: 'smart' });
  assert.equal((await s.call('accounts:list')).distribution.strategyInForce, 'smart');
  await s.refuses('accounts:saveDistribution', { strategy: 'alternating' }, 'strategy-off');
});

test('#907 the order changes only when the strategy that results is Priority', async (t) => {
  const s = await setup(t, { settings: { accountsSmart: true } });
  const order = ['default', 'work', 'key'];
  await s.refuses('accounts:saveDistribution', { strategy: 'smart', order }, 'order-not-priority');
  // the order as it is, is no change
  await s.accepts('accounts:saveDistribution', { strategy: 'smart', order: ['key', 'work', 'default'] });
  await s.refuses('accounts:saveDistribution', { order }, 'order-not-priority');
  await s.accepts('accounts:saveDistribution', { strategy: 'priority', order });
  assert.deepEqual(readConfig(s.ws).order, order);
});

// Priority is in force meanwhile, but the strategy that results from the save is still the saved one
test('#907 a saved strategy whose flag was turned off still refuses another order, until Priority is chosen', async (t) => {
  const s = await setup(t, { config: { strategy: 'smart' } });
  const order = ['default', 'work', 'key'];
  await s.refuses('accounts:saveDistribution', { order }, 'order-not-priority');
  await s.accepts('accounts:saveDistribution', { threshold: 75 }); // the other keys can still change
  await s.accepts('accounts:saveDistribution', { strategy: 'priority', order });
  const { strategy, threshold, order: saved } = readConfig(s.ws);
  assert.deepEqual({ strategy, threshold, order: saved }, { strategy: 'priority', threshold: 75, order });
});

test('#907 an order that misses, repeats or invents an account is refused', async (t) => {
  const s = await setup(t);
  for (const order of [['work', 'key'], ['work', 'key', 'default', 'work'], ['work', 'work', 'default'], ['work', 'key', 'gone'], []]) {
    await s.refuses('accounts:saveDistribution', { order }, 'invalid-order');
  }
});

// ---- Limits ----------------------------------------------------------------------------------------------

test('#907 an API account needs a minimum balance or a cap above zero', async (t) => {
  const s = await setup(t);
  await s.refuses('accounts:setLimits', { accountId: 'key', limits: {} }, 'invalid-limit');
  await s.refuses('accounts:setLimits', { accountId: 'key', limits: { dailyUsd: 0 } }, 'invalid-limit');
});

test('#907 a threshold outside 50 to 95 in steps of 5 is refused', async (t) => {
  const s = await setup(t);
  const before = s.saved();
  for (const threshold of [45, 52, 100]) {
    for (const [channel, arg] of /** @type {[string, any][]} */ ([
      ['accounts:saveDistribution', { threshold }], ['accounts:setLimits', { accountId: 'work', limits: { threshold } }],
    ])) {
      // the schema (400) or the service may be the one that refuses it
      const outcome = await s.send(channel, arg).then((a) => a.reason, (e) => e.status);
      assert.equal(['invalid-limit', 400].includes(outcome), true, `${channel} ${threshold}: ${outcome}`);
    }
  }
  assert.deepEqual(s.saved(), before);
  assert.equal(s.changed.length, 0);
});

test('#907 a dollar limit or a balance on an account that is not API is refused', async (t) => {
  const s = await setup(t, { change: { default: { type: null } } });
  for (const accountId of ['work', 'default']) {
    await s.refuses('accounts:setLimits', { accountId, limits: { dailyUsd: 5 } }, 'not-an-api-account');
    await s.refuses('accounts:setLimits', { accountId, limits: { minBalanceUsd: 5 } }, 'not-an-api-account');
    await s.refuses('accounts:updateBalance', { accountId, usd: 5 }, 'not-an-api-account');
  }
});

// ---- Outdated revision ------------------------------------------------------------------------------------

test('#907 every change made on an old revision is refused', async (t) => {
  const s = await setup(t);
  await s.accepts('accounts:saveDistribution', { reserve: true });
  for (const [channel, arg] of Object.entries(REQUESTS)) await s.refuses(channel, { ...arg, revision: 1 }, 'stale-revision');
});

test('#907 of two changes sent on the same revision only one is saved', async (t) => {
  const s = await setup(t);
  const answers = await Promise.all(['One', 'Two'].map((name) => s.send('accounts:rename', { accountId: 'work', name })));
  assert.deepEqual(answers.map((a) => a.reason ?? 'saved').sort(), ['saved', 'stale-revision']);
  assert.equal(s.account('work').name, answers[0].ok ? 'One' : 'Two');
  assert.equal(s.revision(), 2);
  assert.equal(s.changed.length, 1);
});

// ---- Removal ---------------------------------------------------------------------------------------------

test('#907 a removal keeps the profile folder and takes the account out of everything else', async (t) => {
  const s = await setup(t, { config: { limits: { key: { dailyUsd: 10 }, work: { threshold: 70 } }, exclusiveUse: { accountId: 'work', ...EXPIRED } } });
  await s.accepts('accounts:remove', { accountId: 'work' });
  const { accounts, order, limits, exclusiveUse } = readConfig(s.ws);
  assert.deepEqual(accounts.map((a) => a.id), ['key', 'default']);
  assert.deepEqual({ order, limits, exclusiveUse }, { order: ['key', 'default'], limits: { key: { dailyUsd: 10 } }, exclusiveUse: null });
  assert.equal(await s.listed('work'), undefined);
  assert.equal(String(textOf(path.join(s.workDir, '.credentials.json'))).includes(SECRET), true, 'the folder and its files are still there');
});

test('#907 a removal keeps the exclusive use of another account', async (t) => {
  const s = await setup(t, { config: { exclusiveUse: { accountId: 'key' } } });
  await s.accepts('accounts:remove', { accountId: 'work' });
  assert.equal(readConfig(s.ws).exclusiveUse?.accountId, 'key');
});

// A run recorded by another process of the app (pid: its owner) with one session.
// account: the name Settings gave the session, none for the CLI's default folder; accountId: the id a run with the
// flag on records with it (#908)
function recordedRun(s, { pid = process.ppid, mock = false, provider = 'claude', account = undefined, accountId = undefined, closed = false, finished = false } = {}) {
  const dir = path.join(s.ws.runs, '20261216-100000-0000907a');
  const ts = new Date().toISOString();
  const session = {
    id: 's1', agent: 'a', provider, model: 'm', status: closed ? 'closed' : 'idle', opened_at: ts, closed_at: closed ? ts : null,
    turns: 1, tokens: { input: 1, output: 1 }, cost_usd: 0, ...(account ? { account } : {}), ...(accountId ? { account_id: accountId } : {}),
  };
  const events = [
    { ts, type: 'workflow.started', workflow: 'w', file: 'w.yaml', inputs: {}, mock },
    { ts, type: 'session.opened', session_id: 's1', session: { ...session, status: 'idle', closed_at: null } },
    ...(closed ? [{ ts, type: 'session.closed', session_id: 's1', status: 'closed', session }] : []),
    ...(finished ? [{ ts, type: 'workflow.finished', status: 'success' }] : []),
  ];
  write(path.join(dir, 'events.jsonl'), `${events.map((e) => JSON.stringify(e)).join('\n')}\n`);
  if (finished) write(path.join(dir, 'summary.json'), JSON.stringify({ run_id: path.basename(dir), workflow: 'w', status: 'success', started_at: ts, finished_at: ts, duration_ms: 1, inputs: {}, sessions: [session] }));
  else write(path.join(dir, 'owner.json'), JSON.stringify({ pid, host: os.hostname(), started_at: ts, heartbeat_at: ts }));
}
// Settings' Claude accounts when the removal is asked
const inSettings = (...list) => ({ providers: { claude: { accounts: list.map(([name, dir]) => ({ name, dir, enabled: true })) } } });

for (const [what, accountId, run, settings] of /** @type {[string, string, any, ((s: any) => any)?][]} */ ([
  ['a session on the account', 'work', { account: 'Work' }],
  ['a session on its folder, under another name in Settings', 'work', { account: 'Old name' }, (s) => inSettings(['Old name', s.workDir + path.sep])],
  ['a session on its name, no longer in Settings', 'work', { account: 'Work' }, () => inSettings()],
  ['a session with no account name, on the default folder', 'default', { provider: 'codex' }],
])) {
  test(`#907 a live run in another process blocks the removal: ${what}`, async (t) => {
    const s = await setup(t);
    if (settings) writeSettings(s.ws, settings(s));
    recordedRun(s, run);
    await s.refuses('accounts:remove', { accountId }, 'live-run');
  });
}

for (const [what, run, settings] of /** @type {[string, any, ((s: any) => any)?][]} */ ([
  ['a crashed run (its pid is dead)', { account: 'Work', pid: 999999999 }],
  ['a finished run', { account: 'Work', finished: true }],
  ['a simulated run', { account: 'Work', mock: true }],
  ['a live run whose session on it is closed', { account: 'Work', closed: true }],
  ['a live run on the default folder', {}],
  ['a live run on the same name in Settings with another folder', { account: 'Work' }, (s) => inSettings(['Work', path.join(s.home, 'profiles', 'other')])],
  ['a live run on another provider\'s account of the same name', { account: 'Work', provider: 'codex' }],
])) {
  test(`#907 the removal is not blocked by ${what}`, async (t) => {
    const s = await setup(t);
    if (settings) writeSettings(s.ws, settings(s));
    recordedRun(s, run);
    await s.accepts('accounts:remove', { accountId: 'work' });
  });
}

const FAKE_CLI = path.join(__dirname, '..', 'fixtures', 'fake-claude-unrecognized-model.js').replace(/\\/g, '/');
// one agent turn, then a human gate, where a persistent session is still open and an ephemeral one is closed
const runWorkflow = (session) => `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: fixture-accounts-907 }
providers:
  claude: { type: claude-code, command: node, args: ["${FAKE_CLI}", "-p"] }
agents:
  a: { provider: claude, model: claude-opus-5-5, session: ${session} }
steps:
  - { id: work, agent: a, prompt: "do the work" }
  - { id: review, type: human_approval, message: "Accept the work?" }
`;
// a run of this process waiting at its gate; its one turn ran on Settings' account Work
async function runAtGate(t, s, { session, mock }) {
  fs.writeFileSync(path.join(s.ws.workflows, 'fixture-accounts-907.yaml'), runWorkflow(session));
  const { gates, finished } = watchRuns(s.service);
  /** @type {any[]} */
  const turns = [];
  s.service.events.on('run:event', (ev) => { if (ev.type === 'session.message_received') turns.push(ev.session?.account); });
  if (!mock) allowRealRuns(t, s.api);
  const { runId } = await s.api['run:start']({ file: 'fixture-accounts-907.yaml', inputs: {}, mock });
  await untilTrue(() => gates.has(runId) || finished.has(runId));
  process.env.CRAFTORIO_SIMULATION_ONLY = '1'; // the turn is over: nothing real starts from here on
  assert.equal(finished.has(runId), false, 'the run waits at its gate');
  assert.deepEqual(turns, ['Work']);
  return runId;
}

test('#907 a live run of this process blocks the removal of its account until it ends', async (t) => {
  const s = await setup(t);
  const runId = await runAtGate(t, s, { session: 'persistent', mock: false });
  await s.refuses('accounts:remove', { accountId: 'work' }, 'live-run');
  s.api['run:stop']({ runId });
  await untilTrue(() => s.api['runs:active']().length === 0);
  await s.accepts('accounts:remove', { accountId: 'work' });
});

for (const [what, run] of /** @type {[string, any][]} */ ([
  ['whose session on it is closed', { session: 'ephemeral', mock: false }],
  ['that is simulated', { session: 'persistent', mock: true }],
])) {
  test(`#907 the removal is not blocked by a live run of this process ${what}`, async (t) => {
    const s = await setup(t);
    await runAtGate(t, s, run);
    await s.accepts('accounts:remove', { accountId: 'work' });
  });
}

// #908: a session of a run with the flag on names its account by id
for (const [what, settings] of /** @type {[string, (s: any) => any][]} */ ([
  ['recorded under the name it had before a rename', () => inSettings()],
  ['when Settings has that name on another folder', (s) => inSettings(['Work', path.join(s.home, 'profiles', 'other')])],
])) {
  test(`#908 a live run blocks the removal of its account by id ${what}`, async (t) => {
    const s = await setup(t);
    await s.accepts('accounts:rename', { accountId: 'work', name: 'Renamed' });
    writeSettings(s.ws, settings(s));
    recordedRun(s, { account: 'Work', accountId: 'work' });
    await s.refuses('accounts:remove', { accountId: 'work' }, 'live-run');
  });
}

test('#908 a live run on another account does not block the removal, even under this one\'s name', async (t) => {
  const s = await setup(t);
  recordedRun(s, { account: 'Work', accountId: 'key' });
  await s.accepts('accounts:remove', { accountId: 'work' });
});

test('#908 a live run of this process blocks the removal of its account after a rename', async (t) => {
  const s = await setup(t);
  const runId = await runAtGate(t, s, { session: 'persistent', mock: false });
  await s.accepts('accounts:rename', { accountId: 'work', name: 'Renamed' });
  writeSettings(s.ws, inSettings());
  await s.refuses('accounts:remove', { accountId: 'work' }, 'live-run');
  s.api['run:stop']({ runId });
  await untilTrue(() => s.api['runs:active']().length === 0);
  await s.accepts('accounts:remove', { accountId: 'work' });
});

// ---- No credential, damaged files ---------------------------------------------------------------------------

test('#907 a request with an unknown field is refused with its name and never its value', async (t) => {
  const s = await setup(t);
  const before = s.saved();
  await assert.rejects(s.call('accounts:list', { apiKey: SECRET }), badRequest(/apiKey/));
  for (const [channel, arg] of Object.entries(REQUESTS)) {
    await assert.rejects(s.send(channel, { ...arg, apiKey: SECRET }), badRequest(/apiKey/), channel);
  }
  await assert.rejects(s.send('accounts:setLimits', { accountId: 'key', limits: { dailyUsd: 5, token: SECRET } }), badRequest(/token/));
  assert.deepEqual(s.saved(), before);
  assert.equal(s.changed.length, 0);
});

test('#907 a value the schema refuses is not repeated, and a call with no argument is refused', async (t) => {
  const s = await setup(t);
  await assert.rejects(s.send('accounts:confirmType', { accountId: 'work', type: SECRET }), badRequest(/type/));
  await assert.rejects(s.send('accounts:add', { ...REQUESTS['accounts:add'], type: SECRET }), badRequest(/type/));
  await assert.rejects(s.send('accounts:saveDistribution', { policy: SECRET }), badRequest(/policy/));
  for (const channel of Object.keys(REQUESTS)) await assert.rejects(s.call(channel), badRequest(/revision/), channel);
});

test('#907 a damaged file is an error, not a refusal, and is left as it is', async (t) => {
  const s = await setup(t);
  const damaged = '{ "accounts": {';
  write(s.files.state, damaged);
  await assert.rejects(s.call('accounts:list'), /state\.json/);
  await assert.rejects(s.send('accounts:updateBalance', { accountId: 'key', usd: 5 }), /state\.json/);
  write(s.files.config, damaged);
  await assert.rejects(s.call('accounts:list'), /config\.json/);
  await assert.rejects(s.call('accounts:pause', { accountId: 'work', revision: 1 }), /config\.json/);
  assert.deepEqual(s.saved(), { config: damaged, state: damaged });
});

// ---- The event ---------------------------------------------------------------------------------------------

// nothing of an account in what the windows receive
function assertNoAccountData(payload, s) {
  const sent = JSON.stringify(payload ?? null);
  for (const value of ['work', 'Work', 'Key', 'System default', 'claude', 'codex', s.home]) {
    assert.equal(sent.includes(value), false, `accounts:changed carries ${value}: ${sent}`);
  }
}

test('#907 each saved change emits accounts:changed once, with no account data', async (t) => {
  const s = await setup(t);
  // the removal last, the resume after the pause: each one changes something
  const inTurn = ['add', 'confirmType', 'rename', 'pause', 'saveDistribution', 'setLimits', 'updateBalance'].map((name) => `accounts:${name}`);
  for (const [i, channel] of inTurn.entries()) {
    await s.accepts(channel, REQUESTS[channel]);
    assert.equal(s.changed.length, i + 1, channel);
  }
  await s.accepts('accounts:setLimits', { accountId: 'work', limits: { dailyUsd: 5 } }); // an API account by now
  await s.accepts('accounts:resume', REQUESTS['accounts:resume']);
  await s.accepts('accounts:remove', REQUESTS['accounts:remove']);
  assert.equal(s.changed.length, inTurn.length + 3);
  for (const payload of s.changed) assertNoAccountData(payload, s);
});

test('#907 a finished import emits accounts:changed, with no account data', async (t) => {
  const s = await setup(t, { on: false });
  signInClaude(path.join(s.home, '.claude'));
  s.api['settings:set']({ accountsV2: true });
  await untilTrue(() => s.changed.length > 0);
  assert.deepEqual(readConfig(s.ws).accounts.map((a) => a.name), ['System default'], 'the event follows the import');
  for (const payload of s.changed) assertNoAccountData(payload, s);
});

test('#907 accounts:changed is one of the events pushed to the windows', () => {
  assert.equal(require('../../service/manifest').PUSHED_EVENTS.includes('accounts:changed'), true);
});

// ---- Unchanged ----------------------------------------------------------------------------------------------

test('#907 with Accounts v2 off every channel is refused and no file is created', async (t) => {
  const s = await setup(t, { on: false });
  const { ok, reason } = await s.call('accounts:list');
  assert.deepEqual({ ok, reason }, { ok: false, reason: 'accounts-v2-off' });
  for (const [channel, arg] of Object.entries(REQUESTS)) await s.refuses(channel, arg, 'accounts-v2-off');
  assert.equal(fs.existsSync(path.dirname(s.files.config)), false);
});

test('#907 an outside session can call none of the new channels', async (t) => {
  const s = await setup(t, { on: false });
  const allowed = require('../../control/allowlist').CHANNELS;
  assert.deepEqual(Object.keys(s.api).filter((c) => c.startsWith('accounts:')).sort(), [...CHANNELS].sort());
  assert.deepEqual([...allowed].filter((c) => c.startsWith('accounts:')), []);
});
