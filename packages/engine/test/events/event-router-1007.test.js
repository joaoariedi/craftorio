// #1007: a saved event is handed to the consumers its rule names, and its routing state is saved after it.
// Acceptance tests written before the code. The seams, exported by packages/engine/domains/events/index.js:
// - createEventRouter({ ruleFor, log })   ruleFor(name) answers the event's rule, or null when it has none:
//     { existing?: string[], consumers?: string[], discard?: boolean }
//       existing: what already reacts by itself, in effect without a registration; recorded by name, never called
//       consumers: the names that are in effect only once registered
//       discard: true stops the forwarding
//     log(text) takes one line for the app log (default console.warn)
//   The router has registerConsumer(name, consume); consume(record) receives the saved record, and its answer (or
//   promise) is not waited for
// - createEventHub({ …, router })   router: a function that answers the connected router, or null; asked at each save,
//   as engine-events.js connects the router after its hubs exist
// - connectEventRouter(router)      engine-events.js: for every hub of the process; null disconnects. Its tests are in
//   test/service/event-policies-1007.test.js, on the service area that calls it
// The hub delivers on its own after a save: these tests only flush, never call the router's delivery.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { connectHub } = require('@craftorio/shared/event-record');
const events = require('../../domains/events');

const NAME = 'project.clone.failed';
const SHOP = { kind: 'project', projectId: 'shop', itemId: null, runId: null };
const TIME = new Date(Date.now() - 3600 * 1000).toISOString();
let made = 0;

// a record of schema 1 as the recorder hands it over: by default a failed clone with no subject, so never a repeat
function recordWith({ subject = null, facts = { code: 'E_CLONE' }, kind = 'failure', ...fields } = {}) {
  made += 1;
  return {
    schema: 1,
    id: `evt_test_${made}`,
    kind,
    name: NAME,
    module: 'project',
    scope: SHOP,
    correlation: { id: 'attempt-1', subject, parentEventId: null, channel: null },
    time: { occurredAt: TIME, recordedAt: null, lastSeenAt: TIME },
    count: 1,
    cause: null,
    evidence: { facts, refs: [], truncated: false, redacted: false },
    actions: [],
    context: { screen: null },
    routing: { state: 'unmapped', consumers: [] },
    resolution: { state: ['failure', 'wait'].includes(kind) ? 'open' : 'noted', by: null, at: null, previousId: null },
    ...fields,
  };
}

// a scratch workspace; open(router) makes a hub on it, and a second open is a restart
function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'event-router-1007-'));
  const home = path.join(dir, 'home');
  const root = path.join(home, 'ws');
  fs.mkdirSync(root, { recursive: true });
  const hubs = [];
  t.after(async () => {
    for (const hub of hubs) await rest(hub);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const open = (router, options = {}) => {
    const hub = events.createEventHub({ root, home, log: () => {}, router: () => router, ...options });
    hubs.push(hub);
    return hub;
  };
  return { dir, home, root, open };
}

// a router whose only rules are `rules`, and the consumers of `consumers` registered
function routerWith(rules, consumers = {}, log = () => {}) {
  const router = events.createEventRouter({ ruleFor: (name) => rules[name] || null, log });
  for (const [name, consume] of Object.entries(consumers)) router.registerConsumer(name, consume);
  return router;
}
const TO_DESK = { [NAME]: { consumers: ['desk'] } };
// a consumer that keeps what it received
function keeper() {
  const got = [];
  return { got, consume: (record) => { got.push(record); } };
}

// until the hub has nothing left to write or deliver
async function rest(hub) {
  for (let round = 0; round < 4; round += 1) {
    await hub.flush();
    await new Promise((resolve) => { setImmediate(resolve); });
  }
}
async function save(hub, ...records) {
  records.forEach((record) => hub.receive(record));
  await rest(hub);
}

const shopFile = (root) => path.join(root, 'events', 'projects', 'shop', 'events.jsonl');
const linesOf = (root, id) => (fs.existsSync(shopFile(root)) ? fs.readFileSync(shopFile(root), 'utf8') : '')
  .split('\n').filter(Boolean).map((line) => JSON.parse(line)).filter((r) => r.id === id);
const shop = async (hub) => (await hub.readProject('shop')).records;
const byId = async (hub, id) => (await shop(hub)).find((r) => r.id === id);
const routed = (...consumers) => ({ state: 'routed', consumers });
const UNMAPPED = { state: 'unmapped', consumers: [] };
const DISCARDED = { state: 'discarded', consumers: [] };

// --- Storage first ---

test('#1007 a consumer is called when the record is already in the file', async (t) => {
  const { root, open } = scratch(t);
  const seen = [];
  const hub = open(routerWith(TO_DESK, { desk: ({ id }) => { seen.push([id, linesOf(root, id).length]); } }));
  const record = recordWith();
  await save(hub, record);
  assert.deepEqual(seen, [[record.id, 1]]);
});

test('#1007 a failed write delivers nothing until a later batch saves the record', async (t) => {
  const { root, open } = scratch(t);
  const { got, consume } = keeper();
  const hub = open(routerWith(TO_DESK, { desk: consume }));
  const record = recordWith();
  const blocked = path.join(root, 'events'); // a file where the folder goes
  fs.writeFileSync(blocked, '');
  await save(hub, record);
  assert.equal(got.length, 0);
  fs.rmSync(blocked);
  await rest(hub);
  assert.deepEqual(got.map((r) => r.id), [record.id]);
  assert.deepEqual((await byId(hub, record.id)).routing, routed('desk'));
});

test('#1007 a synchronous flush saves the record and calls no consumer inside it', async (t) => {
  const { root, open } = scratch(t);
  const { got, consume } = keeper();
  const hub = open(routerWith(TO_DESK, { desk: consume }));
  const record = recordWith();
  hub.receive(record);
  hub.flushSync();
  assert.deepEqual([linesOf(root, record.id).length, got.length], [1, 0]);
});

// --- The routing state ---

for (const [which, subject] of [['with a subject', 'repo-a'], ['with no subject', null]]) {
  test(`#1007 the state of an event ${which} is one more line with the same id and position`, async (t) => {
    const { root, open } = scratch(t);
    const hub = open(routerWith({ [NAME]: { existing: ['current-notice'], consumers: ['desk', 'later'] } }, { desk: () => {} }));
    const record = recordWith({ subject });
    await save(hub, record);
    const lines = linesOf(root, record.id);
    assert.deepEqual(lines.map((r) => r.routing.state), ['unmapped', 'routed']);
    assert.deepEqual([...lines[1].routing.consumers].sort(), ['current-notice', 'desk'], 'the one not registered is left out');
    assert.equal(lines[1].position, lines[0].position);
    assert.equal(lines[1].count, 1);
  });

  test(`#1007 a full queue keeps the state and the count of an event ${which}`, async (t) => {
    const { open } = scratch(t);
    const record = recordWith({ subject });
    const BURST = 1200; // over the queue's limit of 1000: the hub joins the repeats of one name and scope
    let hub = null;
    const fill = () => { for (let i = 0; i < BURST; i += 1) hub.receive(recordWith()); };
    const consume = ({ id }) => {
      if (id !== record.id) return;
      fill(); // full before the routing state is queued,
      queueMicrotask(fill); // and again while that state waits for its write
    };
    hub = open(routerWith(TO_DESK, { desk: consume }));
    await save(hub, record);
    const saved = await byId(hub, record.id);
    assert.deepEqual([saved.routing, saved.count], [routed('desk'), 1]);
    const all = await shop(hub);
    assert.equal(all.reduce((sum, { count }) => sum + count, 0), 2 * BURST + 1);
  });
}

test('#1007 a reader with a cursor from before the routing receives the new state', async (t) => {
  const { dir, root, open } = scratch(t);
  const copy = path.join(dir, 'home', 'copy'); // the files as they are when the consumer is called
  const hub = open(routerWith(TO_DESK, { desk: () => { fs.cpSync(root, copy, { recursive: true }); } }));
  const record = recordWith();
  await save(hub, record);
  const ask = [events.createOwnerContext(), { projects: ['shop'], globalEvents: false }];
  const before = await open(null, { root: copy }).readAfter(...ask, null);
  assert.deepEqual(before.records.map((r) => [r.id, r.routing]), [[record.id, UNMAPPED]]);
  const news = await hub.readAfter(...ask, before.cursor);
  assert.deepEqual(news.records.map((r) => [r.id, r.routing]), [[record.id, routed('desk')]]);
});

// --- Nothing is lost by default ---

test('#1007 an event with no rule stays unmapped after a restart, and a later rule connects a consumer to the next one', async (t) => {
  const { root, open } = scratch(t);
  const early = keeper();
  const first = recordWith({ name: 'project.surprise.failed', facts: { code: 'E_NEW' } });
  await save(open(routerWith(TO_DESK, { desk: early.consume })), first);
  assert.equal(early.got.length, 0);

  const late = keeper();
  const hub = open(routerWith({ 'project.surprise.failed': { consumers: ['desk'] } }, { desk: late.consume }));
  const kept = await byId(hub, first.id);
  assert.deepEqual([kept.routing, kept.evidence.facts], [UNMAPPED, { code: 'E_NEW' }]);
  const next = recordWith({ name: 'project.surprise.failed' }); // recorded as the first one was
  await save(hub, next);
  assert.deepEqual(late.got.map((r) => r.id), [next.id]);
  assert.deepEqual((await byId(hub, next.id)).routing, routed('desk'));
  assert.deepEqual(linesOf(root, first.id).map((r) => r.routing), [UNMAPPED], 'the earlier event is not sent again');
});

test('#1007 a rule with no consumer in effect leaves the event unmapped, with one line', async (t) => {
  const { root, open } = scratch(t);
  const record = recordWith();
  await save(open(routerWith(TO_DESK)), record);
  assert.deepEqual(linesOf(root, record.id).map((r) => r.routing), [UNMAPPED]);
});

test('#1007 only an explicit rule discards an event, and its record stays in the history', async (t) => {
  const { open } = scratch(t);
  const { got, consume } = keeper();
  const hub = open(routerWith({ [NAME]: { consumers: ['desk'], discard: true } }, { desk: consume }));
  const record = recordWith();
  await save(hub, record);
  assert.equal(got.length, 0);
  const saved = await byId(open(null), record.id); // after a restart
  assert.deepEqual([saved.routing, saved.evidence.facts], [DISCARDED, { code: 'E_CLONE' }]);
});

// --- One delivery per record ---

test('#1007 a repeat, its count and the closing deliver nothing more and keep the state', async (t) => {
  const { open } = scratch(t);
  const { got, consume } = keeper();
  const hub = open(routerWith(TO_DESK, { desk: consume }));
  const first = recordWith({ subject: 'repo-a' });
  await save(hub, first);
  await save(hub, recordWith({ subject: 'repo-a' }));
  await save(hub, recordWith({ subject: 'repo-a', kind: 'success', name: 'project.clone.completed', facts: {} }));
  assert.deepEqual(got.map((r) => r.id), [first.id]);
  const saved = await byId(hub, first.id);
  assert.deepEqual([saved.routing, saved.count, saved.resolution.state], [routed('desk'), 2, 'resolved']);
});

for (const [state, rule, routing] of [
  ['routed', { consumers: ['desk'] }, routed('desk')],
  ['discarded', { discard: true }, DISCARDED],
]) {
  test(`#1007 a repeat after a restart keeps a record ${state} and does not deliver it again`, async (t) => {
    const { open } = scratch(t);
    const first = recordWith({ subject: 'repo-a' });
    await save(open(routerWith({ [NAME]: rule }, { desk: () => {} })), first);

    const { got, consume } = keeper();
    const hub = open(routerWith(TO_DESK, { desk: consume }));
    await save(hub, recordWith({ subject: 'repo-a' }));
    assert.equal(got.length, 0);
    assert.deepEqual((await shop(hub)).map((r) => [r.id, r.count, r.routing]), [[first.id, 2, routing]]);
  });
}

// --- Isolated consumers ---

for (const [how, broken, lines] of [
  ['throws', () => { throw new Error('secret detail'); }, 1],
  ['rejects', async () => { throw new Error('secret detail'); }, 1],
  ['never answers', () => new Promise(() => {}), 0],
]) {
  test(`#1007 a consumer that ${how} stops neither the others nor the next batch`, async (t) => {
    const { open } = scratch(t);
    const said = [];
    const { got, consume } = keeper();
    const router = routerWith({ [NAME]: { consumers: ['broken', 'desk'] } }, { broken, desk: consume }, (text) => said.push(text));
    const hub = open(router);
    connectHub(hub.receive); // where a failure recorded as an event would go
    t.after(() => connectHub(null));
    const first = recordWith();
    await save(hub, first);
    assert.equal(said.length, lines);
    for (const text of said) {
      assert.match(text, /broken/);
      assert.match(text, /project\.clone\.failed/);
      assert.doesNotMatch(text, /secret detail|\n/);
    }
    const second = recordWith();
    await save(hub, second);
    assert.deepEqual(got.map((r) => r.id), [first.id, second.id]);
    const saved = await shop(hub);
    assert.deepEqual(saved.map((r) => [r.id, r.routing.state, [...r.routing.consumers].sort()]), [first, second].map(({ id }) => [id, 'routed', ['broken', 'desk']]));
    assert.equal((await hub.readGlobal()).records.length, 0, 'the failure is not an event');
  });
}
