// #917 internals: the corners of exclusive use that the acceptance tests (exclusive.test.js) leave open. No model is called.
require('../../domains/run').useRunComposition();
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chooseAccount } = require('../../domains/accounts/choice');
const { exclusiveUseAt, startExclusiveUse } = require('../../domains/accounts/exclusive');
const { readConfig, writeConfig } = require('../../domains/accounts/store');
const { followSupport, supportTurn } = require('../../domains/accounts/support-turn');
const { methods } = require('../../engine/run/accounts');
const { accountsFromEvents } = require('../../engine/run/resume');

const HAIKU = 'claude-haiku-5-5';
const NOW = Date.parse('2026-12-16T15:00:00.000Z');
const iso = (at) => new Date(at).toISOString();
const ONE = { id: 'a', name: 'A', provider: 'claude', type: 'subscription' };

async function setUp(t, config = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'exclusive-internals-917-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const ws = { root, settings: path.join(root, 'settings.json') };
  fs.writeFileSync(ws.settings, JSON.stringify({ accountsV2: true, timeZone: 'UTC' }));
  await writeConfig(ws, /** @type {any} */ ({ accounts: [ONE], order: ['a'], ...config }), { revision: 0 });
  return ws;
}

test('#917 a provider with no account waits for exclusive use too, and the chosen account gets no reason of its own', async (t) => {
  const ws = await setUp(t, { exclusiveUse: { accountId: 'a' } });
  const answer = chooseAccount(ws, { provider: 'grok', model: 'a-model-nobody-knows', now: NOW });
  assert.deepEqual(answer, {
    wait: { reason: 'no-accounts', nextAttempt: null, exclusiveUse: 'a' },
    skipped: [{ accountId: 'a', state: 'connected', reasons: [] }],
  });
});

test('#917 an end that is no time is not in force, and an unknown duration writes nothing', async (t) => {
  const ws = await setUp(t);
  const config = readConfig(ws);
  assert.equal(exclusiveUseAt({ ...config, exclusiveUse: { accountId: 'a', until: 'soon' } }, NOW), null);
  await assert.rejects(startExclusiveUse(ws, { accountId: 'a', duration: /** @type {any} */ ('a-week'), revision: config.revision, now: NOW }));
  assert.deepEqual(readConfig(ws), config);
});

test('#917 the refusal of a call on another provider does not blame the chosen account', async (t) => {
  const ws = await setUp(t, { accounts: [{ ...ONE, paused: true }], exclusiveUse: { accountId: 'a' } });
  t.after(followSupport({ workspace: () => ws, liveRun: () => null, budget: async () => null }));
  await assert.rejects(supportTurn({ type: 'codex-cli', model: 'gpt-6-luna' }, async () => assert.fail('no call')), {
    reason: 'Exclusive use of "A" is on, so no other account can take this call, and this call needs a Codex CLI account.',
  });
});

test('#917 a wait is over when config.json cannot be read, so that the next choice says so', async (t) => {
  const ws = await setUp(t, { exclusiveUse: { accountId: 'a' } });
  const still = (id) => methods.stillExclusive.call({ accountsWorkspace: ws }, id);
  assert.deepEqual([still('a'), still('b'), still(undefined)], [true, false, true]);
  fs.writeFileSync(path.join(ws.root, 'accounts', 'config.json'), '{');
  assert.equal(still('a'), false);
});

test('#917 the return of a limited account is its own, never the end of exclusive use, also after a second restart', () => {
  const MINUTE = 60e3;
  const wait = { type: 'run.waiting_credits', ts: iso(NOW), agent: 'dev', provider: 'claude', reason: 'usage-limit', next_attempt: iso(NOW + 10 * MINUTE), exclusive_use: 'a' };
  const events = [
    { type: 'session.opened', ts: iso(NOW), session: { agent: 'dev', account_id: 'a' } },
    { type: 'log', ts: iso(NOW), kind: 'usage_limit', agent: 'dev' },
    { ...wait, limited_until: iso(NOW + 180 * MINUTE) },
    wait, // the recovered run goes on with it
  ];
  const { out, waits } = accountsFromEvents(events, { cooldownMs: 60 * MINUTE, typeOf: () => 'claude-code' });
  assert.deepEqual([out.get('a'), waits.get('dev').exclusiveUse, waits.get('dev').until], [NOW + 180 * MINUTE, 'a', NOW + 10 * MINUTE]);
});

test('#917 the return of a limited account is kept when exclusive use ends and the run takes its fallback before a restart', () => {
  const MINUTE = 60e3;
  const events = [
    { type: 'session.opened', ts: iso(NOW), session: { agent: 'dev', account_id: 'a' } },
    { type: 'log', ts: iso(NOW), kind: 'usage_limit', agent: 'dev' },
    { type: 'run.waiting_credits', ts: iso(NOW), agent: 'dev', provider: 'claude', reason: 'usage-limit', next_attempt: iso(NOW + 180 * MINUTE), exclusive_use: 'a', limited_until: iso(NOW + 180 * MINUTE) },
    // exclusive use is turned off: the new choice finds no account, and its message has no reset time (openAccount)
    { type: 'agent.fallback', ts: iso(NOW + 10 * MINUTE), agent: 'dev', from: `claude:${HAIKU}`, to: 'codex:gpt-6-luna', reason: 'No claude account can take the work now (none-eligible).' },
    { type: 'session.opened', ts: iso(NOW + 10 * MINUTE), session: { agent: 'dev', account_id: 'b' } },
  ];
  const { left, out, waits } = accountsFromEvents(events, { cooldownMs: 60 * MINUTE, typeOf: () => 'claude-code' });
  assert.equal(iso(out.get('a')), iso(NOW + 180 * MINUTE));
  assert.deepEqual([Array.from(left), waits.size], [['a'], 0]);
});

test('#917 the wait after a limit has the return of the limited account, only under exclusive use', async (t) => {
  const accountsWorkspace = await setUp(t);
  const until = Math.floor(Date.now() / 1000) * 1000 + 3 * 3600e3;
  const error = new Error(`Claude AI usage limit reached|${until / 1000}`);
  const leave = (wait) => methods.leaveAccount.call({
    accountAfter: async () => ({ wait }),
    accountCooldownMs: 3600e3,
    accountOut: new Map(),
    accountProvider: () => 'claude',
    accountStops: new Map(),
    accountsWorkspace,
    machine: { simulated: true },
  }, 'dev', { provider: 'claude', model: HAIKU }, { accountId: 'a' }, 'claude-code', error);
  const plain = { reason: 'none-eligible', nextAttempt: null };
  assert.deepEqual(await leave(plain), { wait: plain });
  assert.deepEqual(await leave({ ...plain, exclusiveUse: 'a' }), { wait: { ...plain, exclusiveUse: 'a', limitedUntil: iso(until) } });
});
