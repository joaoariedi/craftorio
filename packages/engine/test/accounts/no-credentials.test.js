// #930 acceptance (written before the code): after a whole journey of Accounts v2, a credential is kept nowhere by the
// app. A fake test key is given wherever an account could hold one:
// - the environment the CLI inherits (ANTHROPIC_API_KEY, CLAUDE_CODE_OAUTH_TOKEN, ...), also passed to it on purpose by
//   the workflow (`env: { passthrough }`);
// - the account's own folder (its .credentials.json, as the provider's sign-in leaves it), outside the workspace;
// - the account setup: a key field offered to config.json, state.json and the accounts:add channel, which refuse it or
//   drop it.
// Then the journey: a run started through the service on the fake CLI of fixtures/fake-claude-account.js (no model is
// called), whose first account answers with its usage limit, so the run switches to the second one; then exclusive use
// of the second account, which reaches its limit too, so a second run waits for an account (stopped while it waits).
// Then the workspace (accounts/, runs/ with each run's events and session logs, settings.json, ...) is scanned file by
// file, and so is what the app gave the CLI (the fake's calls.jsonl, outside the workspace).
// Seams: the service's channels (settings:set, accounts:add, run:start, run events), the exported store functions.
// Mocks only at the boundaries: the CLI (a fake on node), the machine's Keychain and CLI lookup, as in service.test.js.
const { after, before, describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');

// as in service.test.js: the machine's own CLIs and Keychain are never reached
const realExecFileSync = childProcess.execFileSync;
childProcess.execFileSync = /** @type {any} */ ((file, ...rest) => {
  if (file === 'security') throw new Error('security: the item could not be found');
  return /** @type {any} */ (realExecFileSync)(file, ...rest);
});
const providers = require('../../engine/providers');
providers.resolveCommandAsync = async () => null; // no CLI is installed

const { startExclusiveUse } = require('../../domains/accounts/exclusive');
const { readConfig, readState, writeConfig, writeState } = require('../../domains/accounts/store');
const { allowRealRuns, makeService } = require('../service/helpers');

const KEY = 'sk-ant-test-FAKEKEY-930-never-kept-anywhere';
const ENV_KEYS = ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_AUTH_TOKEN', 'CODEX_API_KEY', 'OPENAI_API_KEY', 'XAI_API_KEY', 'CLAUDE_CONFIG_DIR', 'HOME', 'USERPROFILE'];
const FAKE_CLI = path.join(__dirname, '..', 'fixtures', 'fake-claude-account.js').replace(/\\/g, '/');
const HOUR = 3600e3;
const iso = (at) => new Date(at).toISOString();

async function waitFor(fn, what, ms = 40000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => { setTimeout(r, 20); });
  }
}

const filesUnder = (dir) => (fs.existsSync(dir)
  ? fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name))
  : []);
// the files under `dir` whose bytes hold the key, also in a JSON-escaped form
const holdingKey = (dir) => filesUnder(dir).filter((f) => fs.readFileSync(f).includes(KEY));

const workflow = (record) => `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: no-credentials-930 }
env: { passthrough: [ANTHROPIC_API_KEY, CLAUDE_CODE_OAUTH_TOKEN] }
providers:
  claude: { type: claude-code, command: node, args: ["${FAKE_CLI}", "--record", "${record.replace(/\\/g, '/')}"], resume_args: ["--resume", "{{ session_id }}"] }
agents:
  a: { provider: claude, model: claude-haiku-5-5, session: ephemeral }
steps:
  - { id: work, agent: a, prompt: "do the work" }
`;

// what the refusal of a write said, or null when it was accepted
async function refusal(fn) {
  try { await fn(); return null; } catch (e) { return String(e?.message ?? e); }
}

describe('#930 no credential is kept after a journey of Accounts v2', () => {
  /** @type {any} */
  const seen = {};
  /** @type {(() => any)[]} */
  const cleanups = [];
  /** @type {(() => any)[]} */
  const serviceHooks = [];
  // makeService and allowRealRuns register their cleanup on a test context: here, on the file's `after`. They run in the
  // order they were registered, as node:test runs t.after hooks (makeService stops the runs and shuts the service down
  // before it removes the workspace: an open SQLite index holds the folder on Windows), then the file's own cleanups
  const shim = /** @type {any} */ ({ after: (fn) => { serviceHooks.push(fn); } });

  before(async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'no-credentials-930-home-'));
    const env = ENV_KEYS.map((k) => /** @type {const} */ ([k, process.env[k]]));
    cleanups.push(() => { for (const [k, v] of env) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
    cleanups.push(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
    delete process.env.CLAUDE_CONFIG_DIR;
    Object.assign(process.env, { HOME: home, USERPROFILE: home, ANTHROPIC_API_KEY: KEY, CLAUDE_CODE_OAUTH_TOKEN: KEY, ANTHROPIC_AUTH_TOKEN: KEY, CODEX_API_KEY: KEY, OPENAI_API_KEY: KEY, XAI_API_KEY: KEY });

    const { service, api } = makeService(shim, { cliHome: home });
    const ws = service.workspace();
    seen.ws = ws;
    seen.home = home;
    allowRealRuns(shim, api); // the "CLI" is node on a fake that calls no model
    await api['settings:set']({ accountsV2: true, timeZone: 'UTC' });

    // the accounts, each signed in on its own folder with the key
    const profile = (id) => path.join(home, 'profiles', id);
    for (const id of ['sub-a', 'sub-b']) {
      fs.mkdirSync(profile(id), { recursive: true });
      fs.writeFileSync(path.join(profile(id), '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: KEY, refreshToken: KEY } }));
    }
    fs.writeFileSync(path.join(profile('sub-a'), 'limit'), `Claude AI usage limit reached|${Math.floor((Date.now() + 3 * HOUR) / 1000)}`);
    const accounts = [
      { id: 'sub-a', name: 'Sub A', provider: 'claude', type: 'subscription', dir: profile('sub-a') },
      { id: 'sub-b', name: 'Sub B', provider: 'claude', type: 'subscription', dir: profile('sub-b') },
    ];

    // the account setup offered the key: config.json, state.json and the channel
    seen.configRefusal = await refusal(() => writeConfig(ws, /** @type {any} */ ({ accounts: [{ ...accounts[0], apiKey: KEY }] }), { revision: readConfig(ws).revision }));
    seen.stateRefusal = await refusal(() => writeState(ws, /** @type {any} */ ({ accounts: { 'sub-a': { token: KEY } } }), { revision: readState(ws).revision }));
    await writeConfig(ws, /** @type {any} */ ({ accounts, order: accounts.map((a) => a.id), importedAt: iso(Date.now()) }), { revision: readConfig(ws).revision });
    const reading = (left) => ({ reading: { usedPercent: 10, readAt: iso(Date.now()), end: iso(Date.now() + left), noLimit: false } });
    const room = { windows: { 'five-hour': reading(2 * HOUR), weekly: reading(48 * HOUR) } };
    await writeState(ws, /** @type {any} */ ({ accounts: { 'sub-a': room, 'sub-b': room } }), { revision: readState(ws).revision });
    try {
      seen.addAnswer = JSON.stringify(await api['accounts:add']({
        revision: readConfig(ws).revision, name: 'Key account', provider: 'claude', type: 'api', dir: profile('key'), limits: { dailyUsd: 5 }, apiKey: KEY, key: KEY,
      }) ?? null);
    } catch (e) {
      seen.addAnswer = String(e?.message ?? e);
    }

    // the journey: a run on the fake CLI, switched from the limited account to the other one
    /** @type {any[]} */
    const events = [];
    service.events.on('run:event', (ev) => events.push(ev));
    fs.writeFileSync(path.join(ws.workflows, 'no-credentials-930.yaml'), workflow(path.join(home, 'calls.jsonl')));
    await api['run:start']({ file: 'no-credentials-930.yaml', inputs: {}, mock: false });
    await waitFor(() => events.some((e) => e.type === 'workflow.finished'), 'the end of the run');
    await waitFor(() => api['runs:active']().length === 0, 'the service to be idle');
    seen.events = [...events];
    seen.calls = fs.existsSync(path.join(home, 'calls.jsonl')) ? fs.readFileSync(path.join(home, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];

    // the rest of the journey: exclusive use of the second account, which then reaches its limit too, so the next run
    // waits for an account (its wait is written to the run folder); the run is stopped while it waits
    const started = await startExclusiveUse(ws, { accountId: 'sub-b', duration: 'five-hours', revision: readConfig(ws).revision, now: Date.now() });
    seen.exclusiveUse = started.exclusiveUse;
    fs.writeFileSync(path.join(profile('sub-b'), 'limit'), `Claude AI usage limit reached|${Math.floor((Date.now() + 3 * HOUR) / 1000)}`);
    events.length = 0;
    await api['run:start']({ file: 'no-credentials-930.yaml', inputs: {}, mock: false });
    await waitFor(() => events.some((e) => e.type === 'run.waiting_credits' || e.type === 'workflow.finished'), 'the wait of the second run');
    for (const r of api['runs:active']()) api['run:stop']({ runId: r.runId });
    await waitFor(() => api['runs:active']().length === 0, 'the service to be idle');
    seen.waitEvents = [...events];
  }, { timeout: 120000 });

  // every hook runs, also after one fails; the first failure is thrown at the end
  after(async () => {
    /** @type {unknown[]} */
    const errors = [];
    for (const fn of [...serviceHooks, ...cleanups.reverse()]) {
      try { await fn(); } catch (e) { errors.push(e); }
    }
    if (errors.length) throw errors[0];
  });

  test('#930 the journey happened: the run switched account on the fake CLI and ended with success', () => {
    const finished = seen.events.find((e) => e.type === 'workflow.finished');
    assert.equal(finished?.status, 'success', finished?.error);
    assert.deepEqual(seen.events.filter((e) => e.type === 'agent.account_switch').map((e) => [e.from_id, e.to_id]), [['sub-a', 'sub-b']]);
    assert.deepEqual(seen.calls.map((c) => path.basename(c.configDir)), ['sub-a', 'sub-b']);
  });

  test('#930 the journey went on: exclusive use of the second account, then a run that waited for an account', () => {
    assert.equal(seen.exclusiveUse?.accountId, 'sub-b');
    const waits = seen.waitEvents.filter((e) => e.type === 'run.waiting_credits');
    assert.equal(waits.length > 0, true, JSON.stringify(seen.waitEvents.filter((e) => e.type === 'workflow.finished')));
    assert.equal(waits[0].exclusive_use, 'sub-b');
  });

  test('#930 what the app gave the CLI (its prompt, arguments and account folder, recorded outside the workspace) never holds the key', () => {
    const calls = path.join(seen.home, 'calls.jsonl');
    assert.equal(fs.readFileSync(calls, 'utf8').trim().split('\n').length > 2, true, 'both runs called the CLI');
    assert.equal(fs.readFileSync(calls).includes(KEY), false);
  });

  test('#930 the scan finds the key where it was given on purpose: the accounts\' own folders, outside the workspace', () => {
    const found = holdingKey(path.join(seen.home, 'profiles')).map((f) => path.relative(seen.home, f).split(path.sep).join('/')).sort();
    assert.deepEqual(found, ['profiles/sub-a/.credentials.json', 'profiles/sub-b/.credentials.json']);
    assert.equal(path.relative(seen.ws.root, path.join(seen.home, 'profiles')).startsWith('..'), true, 'the folders are outside the workspace');
  });

  test('#930 no file of the workspace holds the key: accounts, settings, run folders and their logs', () => {
    assert.equal(filesUnder(seen.ws.runs).length > 0, true, 'the run folder was written');
    assert.equal(filesUnder(path.join(seen.ws.root, 'accounts')).length > 0, true, 'the accounts folder was written');
    assert.deepEqual(holdingKey(seen.ws.root), []);
  });

  test('#930 no run event a window got holds the key', () => {
    assert.equal(JSON.stringify([...seen.events, ...seen.waitEvents]).includes(KEY), false);
  });

  test('#930 config.json and state.json refuse a key field, and their refusal never repeats the key', () => {
    for (const message of [seen.configRefusal, seen.stateRefusal]) {
      assert.equal(typeof message, 'string', 'the write is refused');
      assert.equal(message.includes(KEY), false, message);
    }
  });

  test('#930 the answer of accounts:add offered a key never repeats it', () => {
    assert.equal(String(seen.addAnswer).includes(KEY), false, seen.addAnswer);
  });
});
