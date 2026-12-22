// #914 internals of supportTurn (domains/accounts/support-turn.js) that the callers' acceptance tests do not reach: a
// live run that ends during the call, a recovered run's account, a budget that cannot be read, an aborted call, and the
// handoff note's limits. No service and no model: the source and the call are the test's.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runsInProgress } = require('../../domains/accounts/run-choice');
const { readConfig, writeConfig } = require('../../domains/accounts/store');
const { followSupport, handoffNote, supportTurn } = require('../../domains/accounts/support-turn');
const { writeSettings } = require('../../domains/workspace/settings');

const MODEL = 'claude-haiku-5-5';
const REQUEST = { type: 'claude-code', model: MODEL };

async function setup(t, source = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'support-turn-914-'));
  const ws = { root, settings: path.join(root, 'settings.json') };
  writeSettings(ws, { accountsV2: true, timeZone: 'America/Sao_Paulo' });
  const accounts = ['a', 'b'].map((id) => ({ id, name: id.toUpperCase(), provider: 'claude', type: 'subscription', dir: path.join(root, id) }));
  await writeConfig(ws, /** @type {any} */ ({ accounts, order: ['a', 'b'] }), { revision: readConfig(ws).revision });
  const stop = followSupport({ workspace: () => ws, liveRun: () => null, budget: async () => null, ...source });
  t.after(() => { stop(); fs.rmSync(root, { recursive: true, force: true }); });
  return ws;
}
const answer = { text: 'ok', usage: null, costUsd: 0 };

test('#914 a live run that ends during the call leaves no entry picked for it', async (t) => {
  let live = /** @type {any} */ ({ runId: 'r1', accountsV2: true });
  const ws = await setup(t, { liveRun: () => live });
  const during = await supportTurn({ ...REQUEST, runId: 'r1' }, async () => {
    const entries = runsInProgress(ws, { simulated: false }).map((e) => [e.runId, e.accountId]);
    live = null;
    return { ...answer, entries };
  });
  assert.deepEqual(during.entries, [['r1', 'a']]);
  assert.deepEqual(runsInProgress(ws, { simulated: false }), []);
});

test('#914 a recovered run not recorded again yet gives the account of its log', async (t) => {
  const run = { runId: 'r1', accountsV2: true, accountsBefore: new Map([['claude', { id: 'b', reason: 'below-threshold' }]]) };
  await setup(t, { liveRun: () => run });
  const id = await supportTurn({ ...REQUEST, runId: 'r1' }, async ({ account }) => ({ ...answer, id: account?.id }));
  assert.equal(id.id, 'b');
});

test('#914 a budget that cannot be read refuses the call, with its reason', async (t) => {
  await setup(t, { budget: async () => { throw new Error('usage\nunreadable'); } });
  await assert.rejects(supportTurn(REQUEST, async () => assert.fail('no call')), (/** @type {any} */ e) => {
    assert.deepEqual([e.code, e.reason, e.nextAttempt], ['CALL_REFUSED', 'usage unreadable', null]);
    assert.equal(e.message, 'usage unreadable. The next attempt is not known.');
    return true;
  });
});

test('#914 an API account whose ledger cannot be written takes no call: the refusal says why, with no next attempt', { skip: process.getuid?.() === 0 && 'root writes a read-only file' }, async (t) => {
  const ws = await setup(t);
  const key = { id: 'key', name: 'Work key', provider: 'claude', type: 'api', dir: null };
  await writeConfig(ws, /** @type {any} */ ({ accounts: [key], order: ['key'], policy: 'subscriptions-and-api', limits: { key: { dailyUsd: 5 } } }), { revision: readConfig(ws).revision });
  const ledger = path.join(ws.root, 'accounts', 'ledger.jsonl');
  fs.writeFileSync(ledger, '');
  fs.chmodSync(ledger, 0o444);
  t.after(() => { if (fs.existsSync(ledger)) fs.chmodSync(ledger, 0o644); });
  await assert.rejects(supportTurn(REQUEST, async () => assert.fail('no call')), (/** @type {any} */ e) => {
    assert.deepEqual([e.code, e.nextAttempt], ['CALL_REFUSED', null]);
    assert.match(e.reason, /"Work key".*ledger/);
    assert.equal(e.message.includes('\n'), false);
    return true;
  });
  assert.deepEqual(runsInProgress(ws, { simulated: false }), []);
});

test('#914 a call stopped while its account is chosen does not start, and is no refusal', async (t) => {
  const stop = new AbortController();
  const ws = await setup(t, { budget: async () => { stop.abort(); return null; } });
  await assert.rejects(supportTurn({ ...REQUEST, signal: stop.signal }, async () => assert.fail('no call')), (/** @type {any} */ e) => e.code !== 'CALL_REFUSED');
  assert.deepEqual(runsInProgress(ws, { simulated: false }), []);
});

test('#914 without a source, or for a provider that is no CLI, the call gets no account', async (t) => {
  const none = { account: null, options: {} };
  assert.deepEqual(await supportTurn(REQUEST, async (turn) => turn), none);
  await setup(t);
  assert.deepEqual(await supportTurn({ ...REQUEST, type: 'mock' }, async (turn) => turn), none);
});

test('#914 the handoff note has the last 12 messages, 400 characters each, one line per message', () => {
  const messages = Array.from({ length: 14 }, (_, i) => ({ text: `m${i}\n${'x'.repeat(500)}` }));
  const [title, ...lines] = handoffNote(messages, () => 'Person').split('\n');
  assert.equal(title, '## Handoff note (the conversation so far)');
  assert.equal(lines.length, 12);
  assert.equal(lines[0], `- Person: m2 ${'x'.repeat(397)}`);
  assert.equal(handoffNote([], () => 'Person'), '');
});
