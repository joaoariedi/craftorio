// #908 internals: the entries of accounts/runs.json one by one, and the run's account rules (engine/run/accounts.js) and
// recovery helpers without a run. The whole behaviour is in run-choice.test.js.
require('../../domains/run').useRunComposition();
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { findAccount, pickAccount, releaseRun, renewRun, runsInProgress } = require('../../domains/accounts/run-choice');
const { readConfig, writeConfig } = require('../../domains/accounts/store');
const { setupWorkspace } = require('../../domains/workspace/workspace');
const { methods } = require('../../engine/run/accounts');
const { cutConversation } = require('../../engine/run/resume');

const DEAD = 999999999;
const account = (id, more = {}) => ({ id, name: id.toUpperCase(), provider: 'claude', type: 'subscription', dir: `/profiles/${id}`, ...more });

async function setup(t, accounts = [account('a'), account('b')]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'run-choice-internals-908-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const ws = setupWorkspace(path.join(root, 'ws'), { persist: false });
  const save = (list) => writeConfig(ws, { accounts: list, order: list.map((a) => a.id) }, { revision: readConfig(ws).revision });
  await save(accounts);
  const file = path.join(ws.root, 'accounts', 'runs.json');
  return {
    ws, file, save,
    entries: () => JSON.parse(fs.readFileSync(file, 'utf8')).runs,
    write: (...runs) => fs.writeFileSync(file, JSON.stringify({ runs })),
  };
}
const request = (runId, more = {}) => ({ runId, provider: 'claude', simulated: false, model: 'claude-opus-5-5', ...more });
const entry = (runId, more = {}) => ({
  runId, provider: 'claude', accountId: 'b', name: 'B', reason: 'reserve', time: '2026-12-16T10:00:00.000Z', pid: process.pid, host: os.hostname(), simulated: false, ...more,
});

test('#908 asking again returns the recorded account and its reason, under this process', async (t) => {
  const s = await setup(t);
  s.write(entry('r1', { pid: DEAD }));
  const pick = await pickAccount(s.ws, request('r1'));
  assert.deepEqual([pick.account.id, pick.reason], ['b', 'reserve']);
  assert.deepEqual(s.entries(), [entry('r1')]);
});

test('#908 the account of a recovered run\'s log comes before a new choice, unless it was removed', async (t) => {
  const s = await setup(t);
  const keep = { id: 'b', reason: 'reserve' };
  assert.equal((await pickAccount(s.ws, request('r1', { keep }))).account.id, 'b');
  assert.equal((await pickAccount(s.ws, request('r2', { keep: { id: 'gone', reason: 'reserve' } }))).account.id, 'a');
});

test('#908 a write drops the entries of dead processes, and keeps the other hosts\' and the run\'s own', async (t) => {
  const s = await setup(t);
  s.write(entry('dead', { pid: DEAD }), entry('far', { pid: DEAD, host: 'another-host' }), entry('r1', { provider: 'codex', pid: DEAD }));
  await pickAccount(s.ws, request('r1'));
  assert.deepEqual(s.entries().map((e) => `${e.runId} ${e.provider}`), ['far claude', 'r1 codex', 'r1 claude']);
  assert.deepEqual(runsInProgress(s.ws, { simulated: false }).map((e) => e.runId), ['far', 'r1']);
  await releaseRun(s.ws, 'r1');
  assert.deepEqual(s.entries().map((e) => e.runId), ['far']);
});

test('#908 a wait records nothing, and renewing or releasing a run with no account creates no file', async (t) => {
  const s = await setup(t, [account('a', { paused: true })]);
  assert.equal((await pickAccount(s.ws, request('r1'))).wait.nextAttempt, null);
  await renewRun(s.ws, request('r1', { keep: { id: 'gone', reason: 'reserve' } }));
  await releaseRun(s.ws, 'r1');
  assert.equal(fs.existsSync(s.file), false);
  assert.equal(findAccount(s.ws, 'gone'), null);
});

test('#908 an entry with a field of its own makes the file damaged, and the message does not repeat the value', async (t) => {
  const s = await setup(t);
  s.write({ ...entry('r1'), dir: '/profiles/secret' });
  await assert.rejects(pickAccount(s.ws, request('r2')), (e) => /runs\.json/.test(e.message) && !e.message.includes('/profiles/secret'));
  await assert.rejects(releaseRun(s.ws, 'r1'), /runs\.json/);
});

// the run's rules on a bare object
function runOf(ws, { providers = {}, recover = undefined } = {}) {
  const events = [];
  const run = Object.assign({
    runId: 'r1', wf: { providers }, machine: { simulated: false }, abort: new AbortController(), orchestrator: {}, setStatus() {},
    emitEvent: (type, data) => events.push({ type, ...data }),
  }, methods);
  run.setupAccounts({}, 1000, null, { accountsV2: true, accountsWorkspace: ws, recover });
  return Object.assign(run, { events });
}
const agent = (provider) => ({ provider, model: 'claude-opus-5-5' });

test('#908 a provider under a name of the workflow takes the accounts of its CLI; one that is no CLI has none', async (t) => {
  const s = await setup(t);
  const run = runOf(s.ws, { providers: { mine: { type: 'claude-code' }, fake: { type: 'mock' } } });
  assert.equal((await run.turnAccount('x', agent('mine'), 'step')).id, 'a');
  assert.equal(await run.turnAccount('x', agent('fake'), 'step'), null);
});

test('#908 two agents that find their account removed share the new pick', async (t) => {
  const s = await setup(t);
  const run = runOf(s.ws);
  assert.equal((await run.turnAccount('x', agent('claude'), 'step')).id, 'a');
  await s.save([account('b'), account('c')]);
  const both = await Promise.all(['x', 'y'].map((name) => run.turnAccount(name, agent('claude'), 'step')));
  assert.deepEqual(both.map((a) => a.id), ['b', 'b']);
  assert.deepEqual(s.entries().map((e) => e.accountId), ['b']);
});

test('#908 a failed pick is asked again at the next turn', async (t) => {
  const s = await setup(t);
  const run = runOf(s.ws);
  fs.writeFileSync(s.file, '{');
  await assert.rejects(run.turnAccount('x', agent('claude'), 'step'), /runs\.json/);
  fs.rmSync(s.file);
  assert.equal((await run.turnAccount('x', agent('claude'), 'step')).id, 'a');
});

test('#908 an account with an empty name still gives the CLI its folder', async (t) => {
  const s = await setup(t);
  assert.deepEqual(runOf(s.ws).sessionAccountEnv({ account: null, accountId: 'a', accountDir: '/profiles/a' }, 'claude-code'), { CLAUDE_CONFIG_DIR: '/profiles/a' });
});

test('#908 a recovered run counts as in progress again from its start, with no new session', async (t) => {
  const s = await setup(t);
  const run = runOf(s.ws, { recover: { events: [{ type: 'workflow.started', accounts_v2: true }] } });
  run.recovered = {};
  run.seedAccounts([
    { provider: 'mock', simulates: 'claude', account_id: 'a', choice_reason: 'below-threshold' },
    { provider: 'claude', account_id: 'b', choice_reason: 'reserve' },
  ]);
  await run.renewAccounts();
  assert.deepEqual(s.entries().map((e) => [e.runId, e.accountId, e.reason, e.pid]), [['r1', 'b', 'reserve', process.pid]]);
});

test('#908 a damaged config.json leaves a recovered conversation behind instead of running it on another folder', async (t) => {
  const s = await setup(t);
  const run = runOf(s.ws);
  const session = { provider: 'claude', account: 'A', accountId: 'a', accountDir: null };
  assert.equal(run.restoreSessionAccount(session), true);
  assert.equal(session.accountDir, '/profiles/a');
  fs.writeFileSync(path.join(s.ws.root, 'accounts', 'config.json'), '{');
  assert.equal(run.restoreSessionAccount(session), false);
  await assert.rejects(run.turnAccount('x', agent('claude'), 'step'), /config\.json/);
});

test('#908 a cut conversation goes on only on its account, by id when both sides have one', () => {
  const goesOn = (opened, now) => cutConversation({
    resume: { providerSessionId: 'ps', provider: 'claude', ...opened }, session: { provider: 'claude', ...now }, providers: { claude: { resume_args: ['--resume'] } }, simulated: false,
  });
  assert.equal(goesOn({ account: 'Old', accountId: 'a' }, { account: 'New', accountId: 'a' }), true);
  assert.equal(goesOn({ account: 'A', accountId: 'a' }, { account: 'A', accountId: 'b' }), false);
  assert.equal(goesOn({ account: 'A' }, { account: 'A', accountId: 'a' }), true);
});
