// #899 acceptance (written before the code): the three flags of the new accounts, off by default, and the store of
// <workspace>/accounts/ (packages/engine/domains/accounts/store.js).
// The contract this file pins (names are assumptions, the issue gives none; the developer implements them):
// - settings.json, flat booleans: accountsV2, accountsAlternating, accountsSmart.
// - readConfig(ws) → { accounts, order, strategy, strategyInForce, threshold, reserve, policy, limits, exclusiveUse,
//   revision }, sync; ws is the workspace layout. `strategy` is the saved one, `strategyInForce` the one that applies
//   with today's flags (never saved). No file yet: the defaults at revision 0, and nothing is created. A damaged file throws.
// - writeConfig(ws, patch, { revision }) → Promise of the configuration as read back, one revision later. The keys
//   not in the patch are kept. An outdated revision rejects with code 'STALE_REVISION'.
// - readState(ws) → { accounts: { <account id>: { blockedUntil, … } }, revision } and writeState(ws, patch,
//   { revision }): state.json, by the same rules.
// - strategy: 'priority' | 'alternating' | 'smart'; the default policy is 'subscriptions-only'; threshold in percent.
// - an account: { id, name, provider, type: 'subscription' | 'api', dir }; `limits` is keyed by account id.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { spawn, spawnSync } =require('child_process');
const { layout } = require('../../domains/workspace/workspace');
const { readSettings, writeSettings } = require('../../domains/workspace/settings');

// required inside each test: the module does not exist before the change
const load = () => require('../../domains/accounts/store');

const FLAGS = ['accountsV2', 'accountsAlternating', 'accountsSmart'];
const WORK = { id: 'a1', name: 'Work', provider: 'claude', type: 'subscription', dir: '/profiles/work' };
const KEY = 'sk-test-899-never-saved';

function newWorkspace(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'accounts-899-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return layout(dir);
}
function workspaceWithV2(t) {
  const ws = newWorkspace(t);
  writeSettings(ws, { accountsV2: true });
  return ws;
}
const accountsDir = (ws) => path.join(ws.root, 'accounts');
const configFile = (ws) => path.join(accountsDir(ws), 'config.json');
const savedConfig = (ws) => JSON.parse(fs.readFileSync(configFile(ws), 'utf8'));
// every file of accounts/ with its text
const snapshot = (ws) => fs.readdirSync(accountsDir(ws)).sort().map((f) => [f, fs.readFileSync(path.join(accountsDir(ws), f), 'utf8')]);

test('#899 the three flags are off in a new workspace and in one saved before them', (t) => {
  const ws = newWorkspace(t);
  const off = { accountsV2: false, accountsAlternating: false, accountsSmart: false };
  const flags = () => { const s = readSettings(ws); return Object.fromEntries(FLAGS.map((f) => [f, s[f]])); };
  assert.deepEqual(flags(), off);
  fs.writeFileSync(ws.settings, JSON.stringify({ confirmStop: false }));
  assert.deepEqual(flags(), off);
});

for (const flag of FLAGS) {
  test(`#899 ${flag} is saved and read back without turning the other flags on`, (t) => {
    const ws = newWorkspace(t);
    writeSettings(ws, { [flag]: true });
    writeSettings(ws, { confirmStop: false }); // a later save of another setting keeps it
    const s = readSettings(ws);
    assert.deepEqual(FLAGS.filter((f) => s[f] === true), [flag]);
    writeSettings(ws, { [flag]: false });
    assert.equal(readSettings(ws)[flag], false);
  });
}

test('#899 a new configuration has Priority, Subscriptions only, threshold 90% and the reserve off', (t) => {
  const config = load().readConfig(workspaceWithV2(t));
  assert.equal(config.strategy, 'priority');
  assert.equal(config.strategyInForce, 'priority');
  assert.equal(config.policy, 'subscriptions-only');
  assert.equal(config.threshold, 90);
  assert.equal(config.reserve, false);
  assert.deepEqual(config.accounts, []);
  assert.equal(config.revision, 0);
});

test('#899 with the flags off, reading the settings and the accounts creates no accounts/ folder', (t) => {
  const { readConfig, readState } = load();
  const ws = newWorkspace(t);
  writeSettings(ws, { confirmStop: false });
  readSettings(ws);
  readConfig(ws);
  readState(ws);
  assert.equal(fs.existsSync(accountsDir(ws)), false);
});

test('#899 a write is read back, one revision later, and keeps what it does not name', async (t) => {
  const { readConfig, writeConfig } = load();
  const ws = workspaceWithV2(t);
  const first = await writeConfig(ws, { accounts: [WORK], order: ['a1'], reserve: true }, { revision: 0 });
  assert.equal(first.revision, 1);
  await writeConfig(ws, { threshold: 75 }, { revision: 1 });
  const config = readConfig(ws);
  assert.deepEqual(config.accounts, [WORK]);
  assert.deepEqual(config.order, ['a1']);
  assert.equal(config.reserve, true);
  assert.equal(config.threshold, 75);
  assert.equal(config.revision, 2);
});

for (const [strategy, flag] of [['alternating', 'accountsAlternating'], ['smart', 'accountsSmart']]) {
  test(`#899 a saved ${strategy} strategy gives way to Priority while its flag is off, and stays saved`, async (t) => {
    const { readConfig, writeConfig } = load();
    const ws = workspaceWithV2(t);
    writeSettings(ws, { [flag]: true });
    await writeConfig(ws, { strategy }, { revision: 0 });
    assert.equal(readConfig(ws).strategyInForce, strategy);

    writeSettings(ws, { accountsAlternating: true, accountsSmart: true, [flag]: false }); // only its own flag counts
    assert.equal(readConfig(ws).strategyInForce, 'priority');
    assert.equal(readConfig(ws).strategy, strategy);

    await writeConfig(ws, { threshold: 80 }, { revision: 1 }); // another change does not lose it
    assert.equal(savedConfig(ws).strategy, strategy);
    writeSettings(ws, { [flag]: true });
    assert.equal(readConfig(ws).strategyInForce, strategy);
  });
}

test('#899 a write based on an old revision is refused and changes nothing', async (t) => {
  const { writeConfig } = load();
  const ws = workspaceWithV2(t);
  await writeConfig(ws, { threshold: 80 }, { revision: 0 });
  await writeConfig(ws, { threshold: 85 }, { revision: 1 });
  const before = snapshot(ws);
  await assert.rejects(writeConfig(ws, { threshold: 70 }, { revision: 1 }), { code: 'STALE_REVISION' });
  assert.deepEqual(snapshot(ws), before);
});

test('#899 a write that names no revision is refused and changes nothing', async (t) => {
  const { writeConfig } = load();
  const ws = workspaceWithV2(t);
  await writeConfig(ws, { threshold: 80 }, { revision: 0 });
  const before = snapshot(ws);
  await assert.rejects(async () => writeConfig(ws, { threshold: 70 }, {}));
  assert.deepEqual(snapshot(ws), before);
});

// a process of test/fixtures/accounts-writer.js: { next() → its next line of output, write(revision) → its result }
function writer(t, ws, locks, threshold) {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'fixtures', 'accounts-writer.js'), ws.root, String(threshold)], {
    env: { ...process.env, CRAFTORIO_LOCKS_DIR: locks }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
  let errors = '';
  child.stderr.on('data', (d) => { errors += d; });
  const ended = new Promise((resolve) => child.on('close', resolve));
  t.after(() => { child.kill('SIGKILL'); return ended; });
  const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const next = async () => {
    const { value, done } = await lines.next();
    if (done) { await ended; throw new Error(`the writer process ended: ${errors.slice(0, 600)}`); }
    return value;
  };
  return { next, write: async (revision) => { child.stdin.write(`${revision}\n`); return JSON.parse(await next()); } };
}

test('#899 two processes writing at once leave one valid file and one refusal', { timeout: 60000 }, async (t) => {
  const { readConfig } = load();
  const ws = workspaceWithV2(t);
  const locks = path.join(ws.root, 'test-locks');
  const thresholds = [70, 80];
  const writers = thresholds.map((threshold) => writer(t, ws, locks, threshold));
  for (const w of writers) assert.equal(await w.next(), 'ready');
  // several rounds: one alone could miss the moment both read the same revision
  for (let revision = 0; revision < 5; revision++) {
    const results = await Promise.all(writers.map((w) => w.write(revision)));
    const won = results.findIndex((r) => r.ok);
    assert.deepEqual(results.map((r) => (r.ok ? 'saved' : r.code)).sort(), ['STALE_REVISION', 'saved'], JSON.stringify(results));
    assert.equal(savedConfig(ws).threshold, thresholds[won]);
    assert.equal(readConfig(ws).revision, revision + 1);
  }
});

for (const [where, patch] of [
  ['the configuration', { apiKey: KEY }],
  ['an account', { accounts: [{ ...WORK, apiKey: KEY }] }],
  ['the limits of an account', { limits: { a1: { apiKey: KEY } } }],
  ['the exclusive use', { exclusiveUse: { accountId: 'a1', apiKey: KEY } }],
]) {
  test(`#899 a field the store does not know in ${where} is refused, and the key reaches no file or message`, async (t) => {
    const { writeConfig } = load();
    const ws = workspaceWithV2(t);
    await writeConfig(ws, { accounts: [WORK], order: ['a1'] }, { revision: 0 });
    const before = snapshot(ws);
    await assert.rejects(writeConfig(ws, patch, { revision: 1 }), (e) => {
      assert.match(e.message, /apiKey/);
      assert.equal(e.message.includes(KEY), false);
      return true;
    });
    assert.deepEqual(snapshot(ws), before);
  });
}

for (const [what, text] of [['cut short', '{ "accounts": [{ "id": "a1"'], ['empty', ''], ['not an object', '[]']]) {
  test(`#899 a damaged config.json (${what}) is reported and never replaced`, async (t) => {
    const { readConfig, writeConfig } = load();
    const ws = workspaceWithV2(t);
    fs.mkdirSync(accountsDir(ws), { recursive: true });
    fs.writeFileSync(configFile(ws), text);
    assert.throws(() => readConfig(ws), /config\.json/);
    await assert.rejects(writeConfig(ws, { threshold: 80 }, { revision: 0 }), /config\.json/);
    assert.equal(fs.readFileSync(configFile(ws), 'utf8'), text);
  });
}

for (const policy of ['subscriptions-only', 'api-reserve', 'subscriptions-and-api']) {
  test(`#899 a whole configuration with the ${policy} policy is read back as it was saved`, async (t) => {
    const { readConfig, writeConfig } = load();
    const ws = workspaceWithV2(t);
    const whole = {
      accounts: [WORK, { id: 'a2', name: 'Pré-pago', provider: 'codex', type: 'api', dir: null }],
      order: ['a2', 'a1'],
      strategy: 'priority',
      threshold: 50,
      reserve: true,
      policy,
      limits: { a1: { threshold: 95 }, a2: { minBalanceUsd: 0, dailyUsd: 2.5, weeklyUsd: 10, monthlyUsd: 30 } },
      exclusiveUse: { accountId: 'a1', since: '2026-12-15T12:00:00.000Z', until: null },
    };
    await writeConfig(ws, whole, { revision: 0 });
    assert.deepEqual(readConfig(ws), { ...whole, strategyInForce: 'priority', revision: 1 });
    // ending the exclusive use leaves the saved rules as they were
    await writeConfig(ws, { exclusiveUse: null }, { revision: 1 });
    assert.deepEqual(readConfig(ws), { ...whole, exclusiveUse: null, strategyInForce: 'priority', revision: 2 });
  });
}

for (const [field, patch] of [
  ['threshold', { threshold: KEY }],
  ['dailyUsd', { limits: { a1: { dailyUsd: KEY } } }],
  ['type', { accounts: [{ ...WORK, type: KEY }] }],
]) {
  test(`#899 a key typed as ${field} is refused and the message does not repeat it`, async (t) => {
    const { writeConfig } = load();
    const ws = workspaceWithV2(t);
    await assert.rejects(writeConfig(ws, patch, { revision: 0 }), (e) => {
      assert.match(e.message, new RegExp(field));
      assert.equal(e.message.includes(KEY), false);
      return true;
    });
    assert.equal(fs.existsSync(accountsDir(ws)), false);
  });
}

test('#899 the lock left by a process that died does not stop the next write', { timeout: 60000 }, async (t) => {
  const { readConfig, writeConfig } = load();
  const ws = workspaceWithV2(t);
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  fs.mkdirSync(accountsDir(ws), { recursive: true });
  // write.slot: the lock file docs/agents/storage/files.md names
  fs.writeFileSync(path.join(accountsDir(ws), 'write.slot'), JSON.stringify({ pid: dead, host: os.hostname(), token: 'left', started: Date.now() }));
  await writeConfig(ws, { threshold: 80 }, { revision: 0 });
  assert.equal(readConfig(ws).threshold, 80);
  assert.deepEqual(fs.readdirSync(accountsDir(ws)), ['config.json']);
});

test('#899 config.json and state.json have revisions of their own, also when written at once', async (t) => {
  const { readConfig, readState, writeConfig, writeState } = load();
  const ws = workspaceWithV2(t);
  await writeConfig(ws, { threshold: 80 }, { revision: 0 });
  await Promise.all([
    writeConfig(ws, { threshold: 85 }, { revision: 1 }),
    writeState(ws, { accounts: { a1: { blockedUntil: null } } }, { revision: 0 }),
  ]);
  assert.equal(readConfig(ws).threshold, 85);
  assert.equal(readConfig(ws).revision, 2);
  assert.deepEqual(readState(ws), { accounts: { a1: { blockedUntil: null } }, revision: 1 });
});

test('#899 state.json keeps when a blocked account returns, refusing an old revision and an unknown field', async (t) => {
  const { readState, writeState } = load();
  const ws = workspaceWithV2(t);
  assert.deepEqual(readState(ws).accounts, {});
  const blockedUntil = '2026-12-16T03:00:00.000Z';
  await writeState(ws, { accounts: { a1: { blockedUntil } } }, { revision: 0 });
  assert.equal(readState(ws).accounts.a1.blockedUntil, blockedUntil);
  assert.equal(fs.existsSync(path.join(accountsDir(ws), 'state.json')), true);

  const before = snapshot(ws);
  await assert.rejects(writeState(ws, { accounts: {} }, { revision: 0 }), { code: 'STALE_REVISION' });
  await assert.rejects(writeState(ws, { accounts: { a1: { apiKey: KEY } } }, { revision: 1 }), /apiKey/);
  assert.deepEqual(snapshot(ws), before);
});
