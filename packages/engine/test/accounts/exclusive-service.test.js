// #918 acceptance (written before the code): the service starts and ends exclusive use, and refuses what would change the
// distribution meanwhile, from any window.
// Seam: the service's channels, as a window calls them (two of them over HTTP and WebSocket in one test); what is saved is
// read back through the store. Every run is simulated: no model and no CLI is called.
// The contract this file pins (the names the issue leaves open are assumptions; the developer implements them):
// - accounts:exclusiveOptions { accountId } → { ok: true, durations, blocked, needsConfirmation, waiting }
//     durations          durationOptions' list: [{ id, available, until }]
//     blocked            null when it can start, else { reason, message, reasons? }: the refusal a start would get now. The
//                        confirmation is not one: needsConfirmation tells it
//     needsConfirmation  boolean: whether the start needs confirmCharges
//     waiting            [{ agent, provider, run }]: agent, the workflow's name for it or the assistant's name; provider, the
//                        CLI's id; run { id, title } of a run in progress, with no id for the next queued one, null for an
//                        assistant
// - accounts:startExclusiveUse { revision, accountId, duration?, confirmCharges? } → { ok: true, revision, waiting }
// - accounts:endExclusiveUse { revision } → { ok: true, revision }
// - accounts:list has exclusiveUse: { accountId, since, until } in force, else null.
// - the new reasons:
//     cannot-start-exclusive  the account is paused, signed out now or of a type to confirm (`reasons`, as cannot-resume)
//     policy-forbids-api      an API account under Subscriptions only
//     charges-not-confirmed   an API account without confirmCharges: true
//     duration-not-available  the renewal of the window is not known
//     exclusive-use           a change that is locked meanwhile; its message names exclusive use
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');
const WebSocket = require('ws');

// as in service.test.js: the machine's own CLIs and Keychain are never reached
const realExecFileSync = childProcess.execFileSync;
childProcess.execFileSync = /** @type {any} */ ((file, ...rest) => {
  if (file === 'security') throw new Error('security: the item could not be found');
  return /** @type {any} */ (realExecFileSync)(file, ...rest);
});
const providers = require('../../engine/providers');
providers.resolveCommandAsync = async () => null; // no CLI is installed

const { chooseAccount } = require('../../domains/accounts/choice');
const { recordCall } = require('../../domains/accounts/ledger');
const { readConfig, readState, writeConfig, writeState } = require('../../domains/accounts/store');
const { readSettings, writeSettings } = require('../../domains/workspace/settings');
const { createServer } = require('../../server');
const { makeService, roadmapIssue, startRunAtWork, untilTrue, watchRuns } = require('../service/helpers');

const SECRET = 'sk-ant-oat-918-never-shown';
const ENV_KEYS = ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CODEX_API_KEY', 'OPENAI_API_KEY', 'XAI_API_KEY', 'CRAFTORIO_E2E_CLI_MISSING', 'CRAFTORIO_E2E_CLI_READY', 'CRAFTORIO_E2E_CLI_SIGNED_OUT'];
const HOUR = 3600e3;
const TIMEOUT = { timeout: 60000 };
const HAIKU = 'claude-haiku-5-5'; // in the price table, which an API account needs
const LUNA = 'gpt-6-luna';
const iso = (at) => new Date(at).toISOString();
const inHours = (n) => iso(Date.now() + n * HOUR);

const OPTIONS = 'accounts:exclusiveOptions';
const START = 'accounts:startExclusiveUse';
const END = 'accounts:endExclusiveUse';
// a valid request of each new channel, on the accounts of setup()
const REQUESTS = { [OPTIONS]: { accountId: 'work' }, [START]: { revision: 1, accountId: 'work' }, [END]: { revision: 1 } };

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const textOf = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);

// An open workspace with Accounts v2 on and three accounts, all signed in, at revision 1:
//   work     a Claude subscription, whose 5-hour window renews in 2 hours
//   key      a Claude API account with a daily cap
//   default  a Codex subscription on the CLI's default folder
// config, change, settings: as in service.test.js; on: false leaves the flag off and saves no accounts, until turnOn()
async function setup(t, { config = {}, change = {}, on = true, settings = {} } = {}) {
  /** @type {string[]} */
  const projectIds = [];
  /** @type {any} */
  let api = null;
  // the first hook to run: a queued item must not start when the test's runs are stopped
  t.after(async () => { for (const projectId of projectIds) await api['roadmap:pause']({ projectId }); });
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'accounts-918-home-'));
  const env = ENV_KEYS.map((k) => /** @type {const} */ ([k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];
  t.after(() => { for (const [k, v] of env) if (v !== undefined) process.env[k] = v; });
  const made = makeService(t, { cliHome: home });
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 }));
  ({ api } = made);
  const { service } = made;
  const ws = service.workspace();
  const profile = (id) => path.join(home, 'profiles', id);
  const credentials = (id) => path.join(profile(id), '.credentials.json');
  for (const id of ['work', 'key']) write(credentials(id), JSON.stringify({ claudeAiOauth: { accessToken: SECRET, refreshToken: SECRET } }));
  write(path.join(home, '.codex', 'auth.json'), JSON.stringify({ key: SECRET }));
  const files = { config: path.join(ws.root, 'accounts', 'config.json'), state: path.join(ws.root, 'accounts', 'state.json') };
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
  const s = {
    api, call, changed, credentials, files, home, projectIds, send, service, ws,
    exclusiveUse: () => readConfig(ws).exclusiveUse,
    async turnOn() {
      writeSettings(ws, { accountsV2: true, accountsAlternating: true, timeZone: 'UTC', ...settings });
      const accounts = [
        { id: 'work', name: 'Work', provider: 'claude', type: 'subscription', dir: profile('work') },
        { id: 'key', name: 'Key', provider: 'claude', type: 'api', dir: profile('key') },
        { id: 'default', name: 'System default', provider: 'codex', type: 'subscription', dir: null },
      ].map((a) => ({ ...a, ...change[a.id] }));
      await writeConfig(ws, /** @type {any} */ ({
        accounts, order: ['key', 'work', 'default'], limits: { key: { dailyUsd: 10 } }, importedAt: '2026-12-16T09:00:00.000Z', ...config,
      }), { revision: 0 });
      const reading = { usedPercent: 10, readAt: iso(Date.now()), end: inHours(2), noLimit: false };
      await writeState(ws, { accounts: { work: { windows: { 'five-hour': { reading } } } } }, { revision: 0 });
    },
    async options(accountId) {
      const answer = await call(OPTIONS, { accountId });
      assert.equal(answer.ok, true, JSON.stringify(answer));
      return answer;
    },
    async accepts(channel, arg) {
      const answer = await send(channel, arg);
      assert.equal(answer.ok, true, JSON.stringify(answer));
      assert.equal(answer.revision, revision(), 'the configuration revision in force');
      return answer;
    },
    // a refusal says why, leaves config.json as it is and emits nothing (a sign-in found on the way may be recorded)
    async refuses(channel, arg, reason) {
      const before = textOf(files.config);
      const events = changed.length;
      const answer = await send(channel, arg);
      assert.deepEqual({ ok: answer.ok, reason: answer.reason }, { ok: false, reason }, `${channel} ${JSON.stringify(arg)}`);
      assert.equal(typeof answer.message === 'string' && answer.message.length > 0, true, 'a message');
      assert.equal(textOf(files.config), before);
      assert.equal(changed.length, events, 'a refusal emits nothing');
      return answer;
    },
  };
  if (on) await s.turnOn();
  return s;
}

// The clock the service reads, frozen until the returned function moves it
function freeze(t) {
  const now = Math.floor(Date.now() / 1000) * 1000;
  t.mock.timers.enable({ apis: ['Date'], now });
  return { now, pass: (ms) => t.mock.timers.tick(ms) };
}

const badRequest = (pattern) => (/** @type {any} */ e) => {
  assert.equal(e.status, 400, e.message);
  assert.match(e.message, pattern);
  assert.equal(e.message.includes(SECRET), false, 'the message never repeats the value');
  return true;
};

// ---- Options ---------------------------------------------------------------------------------------------------------

test('#918 the options of an account are the four durations with their ends, and asking writes nothing', async (t) => {
  const { now } = freeze(t);
  const s = await setup(t);
  const before = [textOf(s.files.config), textOf(s.files.state)];
  const { durations, blocked, needsConfirmation } = await s.options('work');
  const midnight = new Date(now);
  midnight.setUTCHours(24, 0, 0, 0);
  assert.deepEqual(durations, [
    { id: 'window-renewal', available: true, until: iso(now + 2 * HOUR) },
    { id: 'five-hours', available: true, until: iso(now + 5 * HOUR) },
    { id: 'midnight', available: true, until: midnight.toISOString() },
    { id: 'until-turned-off', available: true, until: null },
  ]);
  assert.deepEqual({ blocked, needsConfirmation }, { blocked: null, needsConfirmation: false });
  assert.deepEqual([textOf(s.files.config), textOf(s.files.state)], before);
  assert.equal(s.changed.length, 0);
});

test('#918 the options of an unknown account are refused', async (t) => {
  const s = await setup(t);
  const { ok, reason } = await s.call(OPTIONS, { accountId: 'gone' });
  assert.deepEqual({ ok, reason }, { ok: false, reason: 'unknown-account' });
});

// ---- Start -----------------------------------------------------------------------------------------------------------

for (const [duration, hours] of /** @type {[string | undefined, number | null][]} */ ([[undefined, 5], ['window-renewal', 2], ['until-turned-off', null]])) {
  test(`#918 a start with ${duration ?? 'no duration'} is in the list with its start and its end`, async (t) => {
    const { now } = freeze(t);
    const s = await setup(t);
    assert.equal((await s.call('accounts:list')).exclusiveUse, null);
    const before = readConfig(s.ws);
    await s.accepts(START, { accountId: 'work', ...(duration ? { duration } : {}) });
    const exclusiveUse = { accountId: 'work', since: iso(now), until: hours && iso(now + hours * HOUR) };
    assert.deepEqual((await s.call('accounts:list')).exclusiveUse, exclusiveUse);
    assert.deepEqual(readConfig(s.ws), { ...before, revision: before.revision + 1, exclusiveUse }, 'nothing else is saved');
    assert.equal(s.changed.length, 1);
    for (const value of ['work', 'Work', 'claude']) assert.equal(JSON.stringify(s.changed[0] ?? null).includes(value), false, 'no account data in the event');
  });
}

test('#918 a start on another account replaces the one in force', async (t) => {
  const s = await setup(t);
  await s.accepts(START, { accountId: 'work' });
  await s.accepts(START, { accountId: 'default' });
  assert.equal((await s.call('accounts:list')).exclusiveUse.accountId, 'default');
});

// ---- Refused accounts ------------------------------------------------------------------------------------------------

for (const [reason, change, before = () => {}] of /** @type {[string, any, ((s: any) => void)?][]} */ ([
  ['paused', { work: { paused: true } }],
  ['type-to-confirm', { work: { type: null } }],
  ['sign-in-again', {}, (s) => fs.rmSync(s.credentials('work'))], // nothing saved says so: it is checked now
])) {
  test(`#918 an account with ${reason} cannot start, and the options say so`, async (t) => {
    const s = await setup(t, { change });
    before(s);
    const { blocked } = await s.options('work');
    const refused = await s.refuses(START, { accountId: 'work' }, 'cannot-start-exclusive');
    for (const answer of [blocked, refused]) {
      assert.deepEqual([answer?.reason, answer?.reasons], ['cannot-start-exclusive', [reason]]);
    }
  });
}

test('#918 the options of an account that is signed out now do not save the sign-in they found', async (t) => {
  const s = await setup(t);
  fs.rmSync(s.credentials('work'));
  const before = [textOf(s.files.config), textOf(s.files.state)];
  assert.equal((await s.options('work')).blocked?.reason, 'cannot-start-exclusive');
  assert.deepEqual([textOf(s.files.config), textOf(s.files.state)], before);
  assert.equal(s.changed.length, 0);
});

test('#918 an old "sign in again" does not stop an account that is signed in now', async (t) => {
  const s = await setup(t);
  const { accounts, revision } = readState(s.ws);
  await writeState(s.ws, { accounts: { work: { ...accounts.work, signIn: { state: 'sign-in-again', at: '2026-12-16T09:00:00.000Z' } } } }, { revision });
  await s.accepts(START, { accountId: 'work' });
});

test('#918 under Subscriptions only an API account is refused, also with the charges confirmed', async (t) => {
  const s = await setup(t);
  assert.equal((await s.options('key')).blocked?.reason, 'policy-forbids-api');
  await s.refuses(START, { accountId: 'key', confirmCharges: true }, 'policy-forbids-api');
});

test('#918 an unknown account, an outdated revision and an unknown renewal are refused', async (t) => {
  const s = await setup(t);
  await s.refuses(START, { accountId: 'gone' }, 'unknown-account');
  await s.refuses(START, { accountId: 'default', duration: 'window-renewal' }, 'duration-not-available');
  await s.accepts('accounts:rename', { accountId: 'work', name: 'Renamed' });
  await s.refuses(START, { accountId: 'work', revision: 1 }, 'stale-revision');
  await s.refuses(END, { revision: 1 }, 'stale-revision');
});

// ---- Charges ---------------------------------------------------------------------------------------------------------

for (const policy of ['api-reserve', 'subscriptions-and-api']) {
  test(`#918 under ${policy} an API account starts only with the charges confirmed`, async (t) => {
    const s = await setup(t, { config: { policy } });
    const { blocked, needsConfirmation } = await s.options('key');
    assert.deepEqual({ blocked, needsConfirmation }, { blocked: null, needsConfirmation: true });
    await s.refuses(START, { accountId: 'key' }, 'charges-not-confirmed');
    await s.refuses(START, { accountId: 'key', confirmCharges: false }, 'charges-not-confirmed');
    await s.accepts(START, { accountId: 'key', confirmCharges: true });
    assert.equal(s.exclusiveUse()?.accountId, 'key');
  });
}

for (const [reason, limits] of /** @type {[string, any][]} */ ([['min-balance', { minBalanceUsd: 5 }], ['daily-cap', { dailyUsd: 3 }]])) {
  test(`#918 an API account at its ${reason} starts, and work still waits for it`, async (t) => {
    const s = await setup(t, { config: { policy: 'subscriptions-and-api', limits: { key: limits } } });
    const { accounts, revision } = readState(s.ws);
    await writeState(s.ws, { accounts: { ...accounts, key: { balance: { usd: 5, updatedAt: inHours(-1) } } } }, { revision });
    await recordCall(s.ws, { id: 'c1', time: iso(Date.now()), accountId: 'key', model: HAIKU, tokens: null, usd: 3, runId: null });
    await s.accepts(START, { accountId: 'key', confirmCharges: true });
    const answer = /** @type {any} */ (chooseAccount(s.ws, { provider: 'claude', model: HAIKU, runId: 'run-1', now: Date.now() }));
    assert.equal(answer.wait?.exclusiveUse, 'key');
    assert.equal(answer.skipped.find((x) => x.accountId === 'key').reasons.includes(reason), true);
  });
}

// ---- Locked changes --------------------------------------------------------------------------------------------------

for (const [channel, arg] of /** @type {[string, any][]} */ ([
  ['accounts:saveDistribution', { strategy: 'alternating' }],
  ['accounts:saveDistribution', { order: ['work', 'key', 'default'] }],
  ['accounts:saveDistribution', { threshold: 75 }],
  ['accounts:saveDistribution', { reserve: true }],
  ['accounts:saveDistribution', { policy: 'api-reserve' }],
  ['accounts:setLimits', { accountId: 'default', limits: { threshold: 70 } }],
  ['accounts:setLimits', { accountId: 'key', limits: { minBalanceUsd: 5 } }],
  ['accounts:setLimits', { accountId: 'key', limits: { dailyUsd: 20 } }],
  // it would skip the confirmation of the charges
  ['accounts:confirmType', { accountId: 'work', type: 'api' }],
])) {
  test(`#918 ${channel} ${JSON.stringify(arg)} is refused during exclusive use and saved after it`, async (t) => {
    const s = await setup(t);
    await s.accepts(START, { accountId: 'work' });
    const { message } = await s.refuses(channel, arg, 'exclusive-use');
    assert.match(message, /exclusive use/i);
    await s.accepts(END);
    await s.accepts(channel, arg);
  });
}

test('#918 the type of another account can be confirmed as API during exclusive use', async (t) => {
  const s = await setup(t, { change: { default: { type: null } } });
  await s.accepts(START, { accountId: 'work' });
  await s.accepts('accounts:confirmType', { accountId: 'default', type: 'api' });
  assert.equal(readConfig(s.ws).accounts.find((a) => a.id === 'default')?.type, 'api');
  assert.equal(s.exclusiveUse()?.accountId, 'work');
});

test('#918 a new balance is accepted during exclusive use', async (t) => {
  const s = await setup(t);
  await s.accepts(START, { accountId: 'work' });
  await s.accepts('accounts:updateBalance', { accountId: 'key', usd: 12.5 });
  assert.equal(readState(s.ws).accounts.key.balance?.usd, 12.5);
});

test('#918 the account in exclusive use cannot be removed until the end; another one can', async (t) => {
  const s = await setup(t);
  await s.accepts(START, { accountId: 'work' });
  const { message } = await s.refuses('accounts:remove', { accountId: 'work' }, 'exclusive-use');
  assert.match(message, /exclusive use/i);
  await s.accepts('accounts:remove', { accountId: 'default' });
  await s.accepts(END);
  await s.accepts('accounts:remove', { accountId: 'work' });
  assert.deepEqual(readConfig(s.ws).accounts.map((a) => a.id), ['key']);
});

// A window: its calls over HTTP and the accounts:changed it receives
async function connect(t, port, token) {
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${token}` };
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Authorization: headers.authorization } });
  t.after(() => socket.terminate());
  let received = 0;
  socket.on('message', (data) => { if (JSON.parse(String(data)).channel === 'accounts:changed') received += 1; });
  await new Promise((resolve, reject) => { socket.on('open', resolve); socket.on('error', reject); });
  return {
    received: () => received,
    async call(channel, arg) {
      const res = await fetch(`http://127.0.0.1:${port}/api/${channel}`, { method: 'POST', headers, body: JSON.stringify({ arg }) });
      const { result, error } = /** @type {any} */ (await res.json());
      return { status: res.status, error, ...result };
    },
  };
}

test('#918 what one window starts reaches the other, whose changes are refused until either ends it', TIMEOUT, async (t) => {
  const s = await setup(t);
  const token = 'test-token-0123456789abcdef';
  const server = createServer({ service: s.service, token });
  t.after(() => new Promise((r) => { server.close(r); }));
  await new Promise((r) => { server.listen(0, '127.0.0.1', () => r(null)); });
  const { port } = /** @type {any} */ (server.address());
  const [one, two] = [await connect(t, port, token), await connect(t, port, token)];

  const started = await one.call(START, { revision: 1, accountId: 'work' });
  assert.deepEqual([started.ok, started.revision], [true, 2], JSON.stringify(started));
  await untilTrue(() => one.received() === 1 && two.received() === 1);
  // based on the configuration from before the start, then on the one in force
  assert.equal((await two.call('accounts:saveDistribution', { revision: 1, threshold: 75 })).reason, 'stale-revision');
  const { revision, exclusiveUse } = await two.call('accounts:list', {});
  assert.equal(exclusiveUse?.accountId, 'work');
  assert.equal((await two.call('accounts:saveDistribution', { revision, threshold: 75 })).reason, 'exclusive-use');
  const flag = await two.call('settings:set', { accountsV2: false });
  assert.equal(flag.status, 400);
  assert.match(flag.error, /exclusive use/i);

  assert.equal((await two.call(END, { revision })).ok, true);
  await untilTrue(() => one.received() === 2 && two.received() === 2);
  const after = await one.call('accounts:list', {});
  assert.equal(after.exclusiveUse, null);
  assert.equal((await one.call('accounts:saveDistribution', { revision: after.revision, threshold: 75 })).ok, true);
});

// ---- The flag --------------------------------------------------------------------------------------------------------

// settings:set as a promise: its refusal is thrown at once
const set = async (s, patch) => s.api['settings:set'](patch);

for (const [what, ends] of /** @type {[string, (s: any, clock: any) => any][]} */ ([
  ['the owner ends it', (s) => s.accepts(END)],
  ['it expires', (_s, clock) => clock.pass(5 * HOUR)],
])) {
  test(`#918 Accounts v2 cannot be turned off during exclusive use, and can once ${what}`, async (t) => {
    const clock = freeze(t);
    const s = await setup(t);
    await s.accepts(START, { accountId: 'work' });
    const before = textOf(s.ws.settings);
    let pushed = 0;
    s.service.events.on('settings:changed', () => { pushed += 1; });
    await assert.rejects(set(s, { timeZone: 'Asia/Tokyo', accountsV2: false }), (/** @type {any} */ e) => {
      assert.match(e.message, /\bend\b/i);
      assert.match(e.message, /expire/i);
      return badRequest(/exclusive use/i)(e);
    });
    assert.deepEqual([textOf(s.ws.settings), pushed], [before, 0], 'nothing of the request is saved');
    await ends(s, clock);
    assert.equal(readSettings(s.ws).accountsV2, true, 'it stays on until the owner turns it off');
    assert.equal((await set(s, { accountsV2: false })).accountsV2, false);
  });
}

test('#918 other settings are saved during exclusive use', async (t) => {
  const s = await setup(t);
  await s.accepts(START, { accountId: 'work' });
  await set(s, { timeZone: 'Asia/Tokyo' });
  await set(s, { accountsV2: true, accountsAlternating: false });
  const { timeZone, accountsV2, accountsAlternating } = readSettings(s.ws);
  assert.deepEqual({ timeZone, accountsV2, accountsAlternating }, { timeZone: 'Asia/Tokyo', accountsV2: true, accountsAlternating: false });
});

test('#918 with a damaged config.json Accounts v2 can be turned off', async (t) => {
  const s = await setup(t);
  await s.accepts(START, { accountId: 'work' });
  write(s.files.config, '{ "accounts": [');
  assert.equal((await set(s, { accountsV2: false })).accountsV2, false);
});

// ---- End -------------------------------------------------------------------------------------------------------------

// the account work on Claude goes to now, null when it waits
const claudeGoesTo = (s) => /** @type {any} */ (chooseAccount(s.ws, { provider: 'claude', model: HAIKU, runId: 'run-1', now: Date.now() })).account?.id ?? null;

test('#918 ending it brings the saved rules back, with one event and nothing else changed', async (t) => {
  const s = await setup(t, { config: { threshold: 80, reserve: true, limits: { key: { dailyUsd: 10 }, work: { threshold: 70 } } } });
  const before = readConfig(s.ws);
  await s.accepts(START, { accountId: 'default' });
  assert.equal(claudeGoesTo(s), null, 'fixture: Claude waits meanwhile');
  const events = s.changed.length;
  await s.accepts(END);
  assert.equal(s.changed.length, events + 1);
  assert.deepEqual(readConfig(s.ws), { ...before, revision: before.revision + 2, exclusiveUse: null });
  assert.equal(claudeGoesTo(s), 'work');
});

test('#918 when the time runs out the locks go away, with nothing written and no event', async (t) => {
  const clock = freeze(t);
  const s = await setup(t);
  await s.accepts(START, { accountId: 'default' });
  const [config, events] = [textOf(s.files.config), s.changed.length];
  clock.pass(5 * HOUR - 1);
  await s.refuses('accounts:saveDistribution', { threshold: 75 }, 'exclusive-use');
  clock.pass(1);
  assert.equal((await s.call('accounts:list')).exclusiveUse, null);
  assert.deepEqual([textOf(s.files.config), s.changed.length], [config, events]);
  assert.equal(claudeGoesTo(s), 'work');
  await s.accepts('accounts:saveDistribution', { threshold: 75 });
  await s.accepts('accounts:setLimits', { accountId: 'work', limits: { threshold: 70 } });
  await s.accepts('accounts:remove', { accountId: 'default' });
});

// ---- Waiting agents --------------------------------------------------------------------------------------------------

const PROVIDERS = 'providers:\n  claude: { type: claude-code, command: claude }\n  codex: { type: codex-cli, command: codex }';
const agent = (name, provider, model) => `  ${name}: { provider: ${provider}, model: ${model}, session: ephemeral, capabilities: { tools: [read] } }`;
// the run has a Claude account at its gate, and no Codex one
const AT_GATE = `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: gate-918 }
${PROVIDERS}
agents:
${agent('writer', 'claude', HAIKU)}
${agent('checker', 'codex', LUNA)}
${agent('closer', 'claude', HAIKU)}
steps:
  - { id: draft, agent: writer, prompt: "draft" }
  - { id: approve, type: human_approval, message: "Go on?" }
  - { id: check, agent: checker, prompt: "check" }
  - { id: close, agent: closer, prompt: "close" }
`;
const QUEUED = `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: queued-918 }
inputs:
  task: { type: string, required: true }
  repo_path: { type: string, required: true }
  issue: { type: string, default: "" }
  issues: { type: array, default: [] }
${PROVIDERS}
agents:
${agent('planner', 'claude', HAIKU)}
${agent('reviewer', 'codex', LUNA)}
steps:
  - { id: plan, agent: planner, prompt: "plan" }
  - { id: review, agent: reviewer, prompt: "review" }
`;
const ASSISTANTS = [/oracle/i, /product.?owner/i, /refactor/i, /supervisor/i];

const inRuns = (waiting) => waiting.filter((w) => w.run).map(({ agent: name, provider, run }) => ({ agent: name, provider, id: run.id ?? null }));
function assertAssistants(waiting) {
  const assistants = waiting.filter((w) => !w.run);
  assert.equal(assistants.length, ASSISTANTS.length, JSON.stringify(assistants));
  for (const name of ASSISTANTS) assert.equal(assistants.filter((w) => name.test(w.agent)).length, 1, `${name}: ${JSON.stringify(assistants)}`);
  for (const { provider } of assistants) assert.equal(provider, 'claude');
}

test('#918 of a run in progress, only the agents of another provider it has no account of will wait', TIMEOUT, async (t) => {
  const s = await setup(t);
  fs.writeFileSync(path.join(s.ws.workflows, 'gate-918.yaml'), AT_GATE);
  const { gates, finished } = watchRuns(s.service);
  const { runId } = await s.api['run:start']({ file: 'gate-918.yaml', inputs: {}, mock: true });
  await untilTrue(() => gates.has(runId) || finished.has(runId));
  assert.equal(finished.has(runId), false, 'fixture: the run waits at its gate');

  // its Claude agents go on with the account it has; the assistants are no part of a run
  const onCodex = (await s.options('default')).waiting;
  assert.deepEqual(inRuns(onCodex), []);
  assertAssistants(onCodex);

  const onClaude = (await s.options('work')).waiting;
  assert.deepEqual(inRuns(onClaude), [{ agent: 'checker', provider: 'codex', id: runId }]);
  assert.equal(onClaude.length, 1, 'no assistant waits for a Claude account');
  assert.equal(typeof onClaude[0].run.title, 'string');
  assert.deepEqual((await s.accepts(START, { accountId: 'work' })).waiting, onClaude, 'the start answers them too');
});

test('#918 of the queue, only the first agent of the next new run will wait, when it is of another provider', TIMEOUT, async (t) => {
  const s = await setup(t, { on: false });
  await set(s, { timeZone: 'UTC', concurrentRuns: { enabled: true, max: 1, perProject: null, countSimulations: true } });
  // the only slot is held by a run that started with Accounts v2 off: exclusive use does not reach it
  await startRunAtWork(t, s.service, s.api, { file: 'fixture-service.yaml', inputs: {}, mock: true });
  await s.turnOn();
  fs.writeFileSync(path.join(s.ws.workflows, 'queued-918.yaml'), QUEUED);
  const { id: projectId } = await s.api['projects:create']({ name: 'demo', folder: fs.mkdtempSync(path.join(s.home, 'project-')) });
  s.projectIds.push(projectId);
  fs.mkdirSync(s.ws.backlog, { recursive: true });
  fs.writeFileSync(path.join(s.ws.backlog, `${projectId}.json`), JSON.stringify({ projectId, platform: 'github', repo: 'https://github.com/o/r', issues: [1, 2].map(roadmapIssue) }));
  await s.api['roadmap:save']({ projectId, stages: [{ name: 'One', items: [1, 2].map((number) => ({ workflow: 'queued-918.yaml', number, mock: true })) }] });
  await s.api['roadmap:start']({ projectId, simulated: true });
  assert.equal(s.api['runs:queue']().queued.length, 2, 'fixture: both items wait for the slot');

  const { waiting } = await s.options('default');
  assert.deepEqual(inRuns(waiting), [{ agent: 'planner', provider: 'claude', id: null }]);
  assert.equal(waiting.find((w) => w.run).run.title, 'Issue 1');
  assertAssistants(waiting);
  assert.deepEqual((await s.options('work')).waiting, [], 'none will wait');
});

// ---- Unchanged -------------------------------------------------------------------------------------------------------

test('#918 pausing, resuming, renaming and adding accounts work during exclusive use', async (t) => {
  const s = await setup(t);
  await s.accepts(START, { accountId: 'default' });
  await s.accepts('accounts:pause', { accountId: 'work' });
  await s.accepts('accounts:resume', { accountId: 'work' });
  await s.accepts('accounts:rename', { accountId: 'work', name: 'Renamed' });
  await s.accepts('accounts:add', { name: 'New', provider: 'codex', type: 'subscription', dir: path.join(s.home, 'profiles', 'new') });
  assert.equal(s.exclusiveUse()?.accountId, 'default');
});

test('#918 with Accounts v2 off the new channels are refused and no file is created', async (t) => {
  const s = await setup(t, { on: false });
  for (const [channel, arg] of Object.entries(REQUESTS)) {
    const { ok, reason } = await s.call(channel, arg);
    assert.deepEqual({ ok, reason }, { ok: false, reason: 'accounts-v2-off' }, channel);
  }
  assert.equal(fs.existsSync(path.dirname(s.files.config)), false);
});

test('#918 a request with an unknown field or duration is refused, and its value is not repeated', async (t) => {
  const s = await setup(t);
  const before = textOf(s.files.config);
  for (const [channel, arg] of Object.entries(REQUESTS)) await assert.rejects(s.call(channel, { ...arg, apiKey: SECRET }), badRequest(/apiKey/), channel);
  await assert.rejects(s.call(START, { ...REQUESTS[START], duration: SECRET }), badRequest(/duration/));
  assert.equal(textOf(s.files.config), before);
});

test('#918 an outside session can call none of the new channels', async (t) => {
  const s = await setup(t, { on: false });
  const allowed = [...require('../../control/allowlist').CHANNELS];
  for (const channel of Object.keys(REQUESTS)) {
    assert.deepEqual([typeof s.api[channel], allowed.includes(channel)], ['function', false], channel);
  }
});
