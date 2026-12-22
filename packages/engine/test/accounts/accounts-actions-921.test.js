// #921 acceptance (written before the screen's code): what the row actions of Agents and accounts promise about the work in
// progress and the history. Seam: the service's channels, as a window calls them. The service side already existed (#907), so
// these tests guard it. Every run is simulated: no model and no CLI is called.
// The removal, which keeps the folder, and its refusals are in service.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { recordCall } = require('../../domains/accounts/ledger');
const { readConfig, writeConfig, writeState } = require('../../domains/accounts/store');
const { writeSettings } = require('../../domains/workspace/settings');
const { makeService, resolveAndWait, until, watchRuns } = require('../service/helpers');

const HOUR = 3600e3;
const HAIKU = 'claude-haiku-5-5'; // in the price table

// two turns with a gate between them, where the run stays in progress
const WORKFLOW = `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: actions-921 }
agents:
  a: { provider: claude, model: ${HAIKU}, session: ephemeral }
  b: { provider: claude, model: ${HAIKU}, session: ephemeral }
steps:
  - { id: draft, agent: a, prompt: "do draft" }
  - { id: approve, type: human_approval, message: "Go on?" }
  - { id: revise, agent: b, prompt: "do revise" }
`;

// Two Claude subscriptions, first and second in the owner's order. state: what the app learned of them
async function setup(t, { state = {}, limits = {} } = {}) {
  const { service, api } = makeService(t);
  const ws = service.workspace();
  const { gates, finished } = watchRuns(service);
  /** @type {any[]} */
  const events = [];
  service.events.on('run:event', (ev) => events.push(ev));
  writeSettings(ws, { accountsV2: true, timeZone: 'UTC' });
  const dirOf = (id) => path.join(ws.root, 'profiles-921', id);
  const ids = ['first', 'second'];
  for (const id of ids) fs.mkdirSync(dirOf(id), { recursive: true });
  await writeConfig(ws, /** @type {any} */ ({
    accounts: ids.map((id) => ({ id, name: `Account ${id}`, provider: 'claude', type: 'subscription', dir: dirOf(id) })),
    order: ids, strategy: 'priority', limits, importedAt: new Date().toISOString(),
  }), { revision: 0 });
  if (Object.keys(state).length) await writeState(ws, /** @type {any} */ ({ accounts: state }), { revision: 0 });
  fs.writeFileSync(path.join(ws.workflows, 'actions-921.yaml'), WORKFLOW);
  return {
    api, finished, gates, ws,
    async send(channel, arg) {
      const answer = await api[channel]({ revision: readConfig(ws).revision, ...arg });
      assert.equal(answer.ok, true, JSON.stringify(answer));
    },
    async listed(id) {
      const answer = await api['accounts:list']();
      assert.equal(answer.ok, true, JSON.stringify(answer));
      return answer.accounts.find((a) => a.id === id);
    },
    // a simulated run that waits at its gate, its first turn done
    async runAtGate() {
      const { runId } = await api['run:start']({ file: 'actions-921.yaml', inputs: {}, mock: true });
      await until(() => gates.has(runId) || finished.has(runId));
      assert.equal(finished.has(runId), false, 'the run waits at its gate');
      return runId;
    },
    // the account that answered each step of a run
    used: (runId) => Object.fromEntries(events.filter((e) => e.run_id === runId && e.type === 'session.message_received').map((e) => [e.step_id, e.session.account_id ?? null])),
  };
}

test('#921 a run in progress finishes on the account that was paused, and the next run uses another one', { timeout: 60000 }, async (t) => {
  const s = await setup(t);
  const running = await s.runAtGate();
  await s.send('accounts:pause', { accountId: 'first' });
  const next = await s.runAtGate();
  await resolveAndWait(s.api, running, s.gates.get(running), true);
  assert.deepEqual([s.finished.get(running), s.used(running)], ['success', { draft: 'first', revise: 'first' }]);
  assert.deepEqual(s.used(next), { draft: 'second' });
});

test('#921 an account paused at its quota is still Paused after the quota renews', async (t) => {
  const now = Date.now();
  const s = await setup(t, { state: { first: { blockedUntil: new Date(now + 2 * HOUR).toISOString() } } });
  await s.send('accounts:pause', { accountId: 'first' });
  const before = await s.listed('first');
  assert.deepEqual([before.state, before.reasons], ['paused', ['paused', 'quota']]);
  t.mock.timers.enable({ apis: ['Date'], now: now + 3 * HOUR });
  const after = await s.listed('first');
  t.mock.timers.reset();
  assert.deepEqual([after.state, after.reasons, after.available], ['paused', ['paused'], false]);
});

test('#921 a renamed account keeps its id, its limits and its use of the day', async (t) => {
  const s = await setup(t, { limits: { first: { threshold: 70 } } });
  await recordCall(s.ws, {
    id: 'call-921', time: new Date().toISOString(), accountId: 'first', model: HAIKU, tokens: { input: 1000, output: 200, cache_read: 0, cache_write: 0 }, usd: 2, runId: null,
  });
  const before = await s.listed('first');
  await s.send('accounts:rename', { accountId: 'first', name: 'Studio' });
  const after = await s.listed('first');
  assert.equal(after.name, 'Studio');
  assert.deepEqual([after.limits, after.today, after.position], [before.limits, before.today, before.position]);
  assert.deepEqual([after.limits.threshold, after.today.usd, after.today.tokens.total], [70, 2, 1200]);
});
