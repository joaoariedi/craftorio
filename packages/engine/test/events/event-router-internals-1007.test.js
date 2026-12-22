// #1007: the internal details of the routing that event-router-1007.test.js leaves out: what a failed write, a write on
// its way and a restart do to the one delivery, and the router's own refusals.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const events = require('../../domains/events');

const NAME = 'project.clone.failed';
const TIME = new Date(Date.now() - 3600 * 1000).toISOString();
const ROUTED = { state: 'routed', consumers: ['desk'] };
const UNMAPPED = { state: 'unmapped', consumers: [] };

const recordWith = (id, subject = null) => ({
  schema: 1,
  id,
  kind: 'failure',
  name: NAME,
  module: 'project',
  scope: { kind: 'project', projectId: 'shop', itemId: null, runId: null },
  correlation: { id: 'attempt-1', subject, parentEventId: null, channel: null },
  time: { occurredAt: TIME, recordedAt: null, lastSeenAt: TIME },
  count: 1,
  cause: null,
  evidence: { facts: { code: 'E_CLONE' }, refs: [], truncated: false, redacted: false },
  actions: [],
  context: { screen: null },
  routing: { ...UNMAPPED },
  resolution: { state: 'open', by: null, at: null, previousId: null },
});

const nextTurn = () => new Promise((resolve) => { setImmediate(resolve); });
async function rest(hub) {
  for (let round = 0; round < 4; round += 1) {
    await hub.flush();
    await nextTurn();
  }
}

// a workspace, and a way to open a hub on it whose events go to `desk`; got: what desk received
function scratch(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'event-router-internals-1007-'));
  const hubs = [];
  t.after(async () => {
    for (const hub of hubs) await rest(hub);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const open = (rule = { consumers: ['desk'] }) => {
    const got = [];
    const router = events.createEventRouter({ ruleFor: () => rule, log: () => {} });
    router.registerConsumer('desk', (record) => { got.push(record); });
    const hub = events.createEventHub({ root, home: root, log: () => {}, router: () => router });
    hubs.push(hub);
    return { got, hub };
  };
  return { root, open };
}
const saved = async (hub) => (await hub.readProject('shop')).records.map(({ id, count, routing }) => [id, count, routing]);

test('#1007 a repeat that comes while the first write fails does not take the delivery away', async (t) => {
  const { root, open } = scratch(t);
  const { got, hub } = open();
  const blocked = path.join(root, 'events');
  fs.writeFileSync(blocked, '');
  hub.receive(recordWith('evt_1', 'repo-a'));
  const failing = hub.flush();
  await Promise.resolve(); // the batch has started: the repeat is an entry of its own
  hub.receive(recordWith('evt_2', 'repo-a'));
  await failing;
  fs.rmSync(blocked);
  await rest(hub);
  assert.deepEqual(got.map(({ id, count }) => [id, count]), [['evt_1', 2]]);
  assert.deepEqual(await saved(hub), [['evt_1', 2, ROUTED]]);
});

for (const subject of [null, 'repo-a']) {
  test(`#1007 a write on its way does not put the old state over a routing already saved (subject ${subject})`, async (t) => {
    const { open } = scratch(t);
    const { got, hub } = open();
    const realOpen = fs.promises.open;
    let letGo;
    const gate = new Promise((resolve) => { letGo = resolve; });
    const reached = new Promise((resolve) => {
      t.mock.method(fs.promises, 'open', async (...args) => {
        resolve();
        await gate;
        return realOpen.apply(fs.promises, args);
      });
    });
    hub.receive(recordWith('evt_1', subject));
    const batch = hub.flush();
    await reached;
    hub.flushSync(); // saves the record
    await nextTurn(); // it is delivered
    hub.flushSync(); // saves its routing state
    assert.deepEqual(await saved(hub), [['evt_1', 1, ROUTED]]);
    letGo();
    await batch; // its line has the state from before
    await rest(hub);
    assert.deepEqual(await saved(hub), [['evt_1', 1, ROUTED]]);
    assert.equal(got.length, 1);
  });
}

test('#1007 a queue that fills up while a routing state waits joins no other record to it', async (t) => {
  const { open } = scratch(t);
  const { hub } = open();
  hub.receive(recordWith('evt_1'));
  await hub.flush();
  await nextTurn(); // delivered: its state waits for the next batch, first in the queue
  const BURST = 1200; // over the queue's limit of 1000
  for (let i = 0; i < BURST; i += 1) hub.receive(recordWith(`evt_burst_${i}`));
  await rest(hub);
  const records = await saved(hub);
  assert.deepEqual(records.find(([id]) => id === 'evt_1'), ['evt_1', 1, ROUTED]);
  assert.equal(records.reduce((sum, [, count]) => sum + count, 0), BURST + 1);
});

test('#1007 an unmapped record that continues after a restart is not delivered, as it was saved before', async (t) => {
  const { open } = scratch(t);
  const before = open(null).hub;
  before.receive(recordWith('evt_1', 'repo-a'));
  await rest(before);
  const { got, hub } = open();
  hub.receive(recordWith('evt_2', 'repo-a'));
  await rest(hub);
  assert.equal(got.length, 0);
  assert.deepEqual(await saved(hub), [['evt_1', 2, UNMAPPED]]);
});

test('#1007 a consumer gets a copy: what it changes reaches neither the others nor the file', async (t) => {
  const { open } = scratch(t);
  const { hub, got } = open({ consumers: ['desk'] });
  hub.receive(recordWith('evt_1'));
  await rest(hub);
  got[0].count = 99;
  got[0].evidence.facts.code = 'changed';
  const [record] = (await hub.readProject('shop')).records;
  assert.deepEqual([record.count, record.evidence.facts.code], [1, 'E_CLONE']);

  const router = events.createEventRouter({ ruleFor: () => ({ consumers: ['a', 'b'] }) });
  const counts = [];
  router.registerConsumer('a', (r) => { r.count = 99; });
  router.registerConsumer('b', (r) => { counts.push(r.count); });
  router.route(recordWith('evt_2'));
  assert.deepEqual(counts, [1]);
});

test('#1007 a rule that throws leaves the event unmapped, and a log that throws changes nothing', () => {
  const log = () => { throw new Error('no console'); };
  const noRule = events.createEventRouter({ ruleFor: () => { throw new Error('broken'); }, log });
  assert.equal(noRule.route(recordWith('evt_1')), null);
  const router = events.createEventRouter({ ruleFor: () => ({ consumers: ['desk'] }), log });
  router.registerConsumer('desk', () => { throw new Error('broken'); });
  assert.deepEqual(router.route(recordWith('evt_2')), ROUTED);
});

test('#1007 a consumer name is taken once', () => {
  const router = events.createEventRouter({ ruleFor: () => null });
  router.registerConsumer('desk', () => {});
  assert.throws(() => router.registerConsumer('desk', () => {}), /desk is already registered/);
});
