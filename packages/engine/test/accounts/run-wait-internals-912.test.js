// #912 internals: what a recovered run reads of its accounts in its log, its wait clock, and the two operations of
// run-choice.js one by one. The whole behaviour is in run-wait-fallback.test.js.
require('../../domains/run').useRunComposition();
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { moveAccount, pickAccount, recordLimit } = require('../../domains/accounts/run-choice');
const { readConfig, readState, writeConfig } = require('../../domains/accounts/store');
const { writeSettings } = require('../../domains/workspace/settings');
const { setupWorkspace } = require('../../domains/workspace/workspace');
const { methods } = require('../../engine/run/accounts');
const { accountsFromEvents, waitClockFromEvents } = require('../../engine/run/resume');

const MINUTE = 60e3;
const T0 = Date.parse('2026-12-16T10:00:00.000Z');
const iso = (minutes) => new Date(T0 + minutes * MINUTE).toISOString();
const at = (minutes, type, fields = {}) => ({ type, ts: iso(minutes), ...fields });
const opened = (minutes, id, agent = 'a') => at(minutes, 'session.opened', { session: { agent, account_id: id } });
const limited = (minutes, agent = 'a') => at(minutes, 'log', { kind: 'usage_limit', agent });
const waiting = (minutes, until, fields = {}) => at(minutes, 'run.waiting_credits', {
  agent: 'a', step_id: 'work', provider: 'claude', until: iso(until), next_attempt: iso(until), reason: 'usage-limit', ...fields,
});
const read = (events) => {
  const { left, out, waits } = accountsFromEvents(events, { cooldownMs: 60 * MINUTE, typeOf: () => 'claude-code' });
  return { left: [...left], out: Object.fromEntries([...out].map(([id, ms]) => [id, new Date(ms).toISOString()])), waits: [...waits.keys()] };
};

// ---- The log ----------------------------------------------------------------------------------------------------------

test('#912 a switch at a provider\'s limit leaves the account out until its return, else for the cooldown', () => {
  const change = (until) => at(2, 'agent.account_switch', { agent: 'a', from_id: 'first', to_id: 'second', until });
  const run = (until) => read([opened(0, 'first'), limited(1), change(until), opened(2, 'second')]);
  assert.deepEqual(run(iso(90)), { left: ['first'], out: { first: iso(90) }, waits: [] });
  assert.deepEqual(run(null), { left: ['first'], out: { first: iso(61) }, waits: [] });
});

test('#912 an account left at a limit of its own is not out: its limits are read again', () => {
  const { left, out } = read([opened(0, 'key'), at(1, 'agent.account_switch', { agent: 'a', from_id: 'key', to_id: 'second', until: iso(600) })]);
  assert.deepEqual([left, out], [['key'], {}]);
});

test('#912 a fallback at a provider\'s limit leaves the account out until the reset its message gives', () => {
  const reason = `Claude AI usage limit reached|${Date.parse(iso(10)) / 1000}`;
  const { left, out } = read([opened(0, 'first'), limited(1), at(1, 'agent.fallback', { agent: 'a', from: 'claude:opus', reason })]);
  assert.deepEqual([left, out], [['first'], { first: iso(10) }]);
});

test('#912 a wait stays open over a recovery, and ends with the agent\'s next session, its step or the run', () => {
  const wait = [opened(0, 'first'), limited(1), waiting(1, 30)];
  assert.deepEqual(read(wait), { left: ['first'], out: { first: iso(30) }, waits: ['a'] });
  assert.deepEqual(read([...wait, at(5, 'run.recovered')]).waits, ['a']);
  assert.deepEqual(read([...wait, opened(5, 'codex', 'b')]).waits, ['a'], 'the session of another agent');
  assert.deepEqual(read([...wait, opened(30, 'first')]), { left: [], out: { first: iso(30) }, waits: [] });
  for (const end of [at(5, 'step.finished', { step_id: 'work' }), at(5, 'workflow.finished')]) assert.deepEqual(read([...wait, end]).waits, []);
});

test('#912 the wait clock counts a wait for an account up to its next attempt, not while another agent works', () => {
  const total = (...events) => waitClockFromEvents([at(0, 'workflow.started'), ...events]).total / MINUTE;
  assert.equal(total(waiting(10, 40), at(20, 'session.status'), at(60, 'session.updated')), 30);
  assert.equal(total(waiting(10, 40), at(20, 'session.message_sent', { session_id: 's2', turn: 1 }), at(30, 'session.message_received', { session_id: 's2', turn: 1 }), at(40, 'session.updated')), 20);
  assert.equal(total(waiting(10, 40, { next_attempt: undefined }), at(60, 'session.updated')), 0, 'the flag off');
});

// ---- The operations ------------------------------------------------------------------------------------------------------

async function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'run-wait-internals-912-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const ws = setupWorkspace(path.join(root, 'ws'), { persist: false });
  writeSettings(ws, { accountsV2: true });
  const accounts = ['a', 'b'].map((id) => ({ id, name: id.toUpperCase(), provider: 'claude', type: 'subscription', dir: `/profiles/${id}` }));
  await writeConfig(ws, /** @type {any} */ ({ accounts, order: ['a', 'b'] }), { revision: readConfig(ws).revision });
  return { ws, entries: () => JSON.parse(fs.readFileSync(path.join(ws.root, 'accounts', 'runs.json'), 'utf8')).runs.map((e) => `${e.runId} ${e.accountId}`) };
}
const request = (runId, more = {}) => ({ runId, provider: 'claude', simulated: false, model: 'claude-opus-5-5', ...more });

test('#912 leaving an account ignores the run\'s entry and its log, and a wait removes only that entry', async (t) => {
  const s = await setup(t);
  await pickAccount(s.ws, request('r1'));
  await pickAccount(s.ws, request('r2'));
  const soon = Date.now() + 10 * MINUTE;
  const keep = { id: 'a', reason: 'reserve' };
  const moved = await moveAccount(s.ws, request('r1', { keep, out: new Map([['a', soon]]) }));
  assert.equal(moved.account.id, 'b');
  assert.deepEqual(s.entries(), ['r2 a', 'r1 b']);
  const none = await moveAccount(s.ws, request('r1', { out: new Map([['a', soon], ['b', soon + MINUTE]]) }));
  assert.deepEqual(none.wait, { reason: 'none-eligible', nextAttempt: new Date(soon).toISOString() });
  assert.deepEqual(s.entries(), ['r2 a']);
});

test('#912 a limit is saved for the other runs, except a simulated one or one of an account removed meanwhile', async (t) => {
  const s = await setup(t);
  const limit = { type: 'claude-code', message: 'Claude usage limit reached', now: Date.now(), simulated: false };
  await recordLimit(s.ws, { ...limit, accountId: 'a', simulated: true });
  await recordLimit(s.ws, { ...limit, accountId: 'gone' });
  assert.deepEqual(readState(s.ws).accounts, {});
  await recordLimit(s.ws, { ...limit, accountId: 'a' });
  assert.equal(readState(s.ws).accounts.a.blockedUntil, new Date(limit.now + 60 * MINUTE).toISOString());
});

// ---- A wait on a fallback, over a restart -----------------------------------------------------------------------------------

test('#912 a recovered agent goes on with the wait of its fallback before it chooses on its own provider', async (t) => {
  const s = await setup(t);
  const events = [];
  const run = Object.assign({
    runId: 'r1', wf: { providers: {} }, machine: { simulated: false }, abort: new AbortController(), orchestrator: {}, setStatus() {},
    asWait: (key, promise) => promise,
    emitEvent: (type, data) => events.push({ type, at: Date.now(), ...data }),
  }, methods);
  run.setupAccounts({}, 1000, null, { accountsV2: true, accountsWorkspace: s.ws });
  const until = Date.now() + 200;
  run.seedAccounts([], { left: new Set(), out: new Map(), waits: new Map([['x', { provider: 'codex', reason: 'usage-limit', stepId: 'work', until }]]) });
  const account = await run.turnAccount('x', { provider: 'claude', model: 'claude-opus-5-5' }, 'work');
  assert.equal(Date.now() >= until, true, 'nothing before the next attempt');
  assert.equal(account.id, 'a');
  assert.deepEqual(events.map((e) => [e.type, e.provider, e.reason, e.next_attempt]), [['run.waiting_credits', 'codex', 'usage-limit', new Date(until).toISOString()]]);
});
