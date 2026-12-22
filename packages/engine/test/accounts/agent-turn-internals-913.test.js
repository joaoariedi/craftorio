// #913 internals that the callers' acceptance tests (planning-agents.test.js) do not reach: in runAgentTurn
// (domains/accounts/agent-turn.js) a limit that cannot be saved, the flag turned off between two attempts, an account
// whose name reads like a limit, a sign-in error; in oracle-session.js the saved session of a simulated turn.
// No service and no model: the source and providers.runTurn are the test's.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runAgentTurn } = require('../../domains/accounts/agent-turn');
const { readConfig, readState, writeConfig, writeState } = require('../../domains/accounts/store');
const { followSupport } = require('../../domains/accounts/support-turn');
const { rotationOf, turnAccount } = require('../../domains/oracle/oracle-session');
const { writeSettings } = require('../../domains/workspace/settings');
const providers = require('../../engine/providers');

const OPTS = { provider: { type: 'claude-code' }, model: 'claude-haiku-5-5', prompt: 'ask' };
const LIMIT = 'You\'ve hit your weekly limit';

async function setup(t, reply, names = ['A', 'B']) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-turn-913-'));
  const ws = { root, settings: path.join(root, 'settings.json') };
  writeSettings(ws, { accountsV2: true });
  const accounts = names.map((name) => ({ id: name[0].toLowerCase(), name, provider: 'claude', type: 'subscription', dir: path.join(root, name[0]) }));
  await writeConfig(ws, /** @type {any} */ ({ accounts, order: accounts.map((a) => a.id) }), { revision: readConfig(ws).revision });
  const stop = followSupport({ workspace: () => ws, liveRun: () => null, budget: async () => null });
  const { env } = process;
  process.env = { ...env, CRAFTORIO_SIMULATION_ONLY: '0' };
  const real = providers.runTurn;
  const calls = /** @type {any[]} */ ([]);
  providers.runTurn = /** @type {any} */ (async (/** @type {any} */ o) => { calls.push(o); return reply(ws, calls.length); });
  t.after(() => { providers.runTurn = real; process.env = env; stop(); fs.rmSync(root, { recursive: true, force: true }); });
  return { ws, calls };
}

test('#913 a usage limit that cannot be saved is not asked again on the same account', async (t) => {
  const { calls } = await setup(t, (ws) => {
    fs.writeFileSync(path.join(ws.root, 'accounts', 'state.json'), '{ damaged');
    throw new Error(LIMIT);
  });
  t.mock.method(console, 'error', () => {});
  await assert.rejects(runAgentTurn(OPTS));
  assert.equal(calls.length, 1);
});

test('#913 the flag turned off during a limited call ends it with the provider\'s message', async (t) => {
  const { calls } = await setup(t, (ws) => { writeSettings(ws, { accountsV2: false }); throw new Error(LIMIT); });
  await assert.rejects(runAgentTurn(OPTS), { message: LIMIT });
  assert.equal(calls.length, 1);
});

test('#913 the last refusal has what the last attempt spent', async (t) => {
  const partial = { costUsd: 0.4 };
  const { calls } = await setup(t, () => { throw Object.assign(new Error(LIMIT), { partial }); });
  await assert.rejects(runAgentTurn(OPTS), (/** @type {any} */ e) => e.code === 'CALL_REFUSED' && e.partial === partial);
  assert.equal(calls.length, 2);
});

test('#913 an account named like a usage limit is refused once, not repeated', async (t) => {
  const { ws, calls } = await setup(t, () => assert.fail('no call'), ['A usage limit reached']);
  const blockedUntil = new Date(Date.now() + 3600e3).toISOString();
  await writeState(ws, { accounts: { a: { blockedUntil } } }, { revision: readState(ws).revision });
  await assert.rejects(runAgentTurn(OPTS), { code: 'CALL_REFUSED' });
  assert.equal(calls.length, 0);
  assert.equal(readState(ws).accounts.a.blockedUntil, blockedUntil);
});

const EXPIRED = 'Failed to authenticate: OAuth session expired and could not be refreshed';

for (const message of [EXPIRED, 'Not logged in · Please run /login\n\nstderr: ' + LIMIT]) {
  test('#913 an expired login is saved before switching, never as quota: ' + message.split('\n')[0], async t => {
    const { ws, calls } = await setup(t, (_, n) => {
      if (n === 1) throw new Error(message);
      return { costUsd: 0 };
    });
    const result = await runAgentTurn({ ...OPTS, providerSessionId: 'private', sessionAccountId: 'a', freshPrompt: () => 'handoff' });
    assert.equal(result.accountId, 'b');
    assert.equal(result.startedFresh, true);
    assert.equal(calls[1].providerSessionId, null);
    assert.equal(calls[1].prompt, 'handoff');
    assert.equal(readState(ws).accounts.a.signIn?.state, 'sign-in-again');
    assert.equal(readState(ws).accounts.a.blockedUntil, undefined);
    assert.equal((await runAgentTurn(OPTS)).accountId, 'b');
    await require('../../domains/accounts/readings').recordSignIn(ws, { accountId: 'a', status: { signedIn: true } });
    assert.equal((await runAgentTurn(OPTS)).accountId, 'a');
  });
}

for (const kind of ['cost', 'tokens', 'model', 'tool', 'single']) {
  test('#913 expired login after ' + kind + ' records the failure without replay', async t => {
    const { ws, calls } = await setup(t, () => {
      if (kind === 'tool') calls[0].onItem({ kind: 'tool_call' });
      const partial = { costUsd: kind === 'cost' ? 1 : 0, usage: { input: kind === 'tokens' ? 5 : 0 }, modelCalls: kind === 'model' ? 1 : 0 };
      throw Object.assign(new Error(EXPIRED), { partial });
    });
    await assert.rejects(runAgentTurn({ ...OPTS, singleAttempt: kind === 'single' }), /OAuth session expired/);
    assert.equal(calls.length, 1);
    assert.equal(readState(ws).accounts.a.signIn?.state, 'sign-in-again');
  });
}

test('#913 expired last account requires sign-in without a second call', async t => {
  const { calls } = await setup(t, () => { throw new Error(EXPIRED); }, ['A']);
  await assert.rejects(runAgentTurn(OPTS), { code: 'CALL_REFUSED' });
  assert.equal(calls.length, 1);
});

test('#913 a simulated turn keeps the session of an account, whatever the flag', async (t) => {
  await setup(t, () => assert.fail('no call'));
  const st = { sessionId: 's', model: 'm', account: null, accountId: 'a' };
  assert.deepEqual(turnAccount(st, true), { account: null, v2: false });
  const next = { model: 'm', account: null, full: false };
  assert.equal(rotationOf(st, { ...next, mock: true, v2: false }), null);
  assert.equal(rotationOf(st, { ...next, mock: false, v2: true }), null);
  assert.equal(rotationOf(st, { ...next, mock: false, v2: false }), 'account-change');
});
