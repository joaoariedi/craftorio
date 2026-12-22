// #1007: the signed policy table and the service area that connects it to the events of the process.
// Acceptance tests written before the code. The seams (the router's are in test/events/event-router-1007.test.js):
// - packages/engine/service/event-policies.js:
//     EVENT_POLICIES   { <event>: { notice, oracle } }, notice: 'existing' | 'unmapped' | 'none',
//                      oracle: 'recommends' | 'shadow' | 'existing' | 'none'
//     ruleFor(name)    the router's rule for the event, null when it is not in the table; `existing` names the notice or
//                      wake-up that stays as it is, `consumers` the Oracle's consumer that a later issue registers
// - packages/engine/service/areas/events.js: (ctx) => helpers, as any area. Creating it connects the router; its helper
//   registerEventConsumer(name, consume) is what another area calls through ctx
// The events of a process are one per process: the cases of the area run in a process of their own.
// Assumption: a record saved by the synchronous flush of a workspace change is delivered afterwards, as the process goes on.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { run, scratch, workspaceRecords } = require('../helpers/startup-events-1006');

const ENGINE = path.join(__dirname, '..', '..');
const loadPolicies = () => require('../../service/event-policies');

// the spec's signed table, with the state after this issue and how many names routing.consumers lists
const TABLE = {
  'ci.check.failed': ['existing', 'shadow', 'routed', 1],
  'engine.process.interrupted': ['unmapped', 'none', 'unmapped', 0],
  'project.clone.failed': ['unmapped', 'recommends', 'unmapped', 0],
  'project.install.failed': ['unmapped', 'recommends', 'unmapped', 0],
  'provider.auth.failed': ['existing', 'none', 'routed', 1],
  'release.deploy.completed': ['unmapped', 'none', 'unmapped', 0],
  'release.deploy.failed': ['unmapped', 'none', 'unmapped', 0],
  'roadmap.memory.waiting': ['existing', 'none', 'routed', 1],
  'roadmap.refine.failed': ['existing', 'recommends', 'routed', 1],
  'roadmap.refine.question': ['existing', 'none', 'routed', 1],
  'roadmap.start.failed': ['existing', 'recommends', 'routed', 1],
  'run.review.returned': ['none', 'shadow', 'unmapped', 0],
  'run.workflow.failed': ['existing', 'existing', 'routed', 2],
};
const OTHER = 'project.surprise.failed';

// --- The table ---

test('#1007 the policies are the signed table, and each name is in the catalog', () => {
  const { EVENT_POLICIES } = loadPolicies();
  const { EVENT_CATALOG } = require('../../domains/events');
  const written = Object.fromEntries(Object.entries(EVENT_POLICIES).map(([name, { notice, oracle }]) => [name, [notice, oracle]]));
  assert.deepEqual(written, Object.fromEntries(Object.entries(TABLE).map(([name, [notice, oracle]]) => [name, [notice, oracle]])));
  assert.deepEqual(Object.keys(EVENT_POLICIES).filter((name) => !Object.hasOwn(EVENT_CATALOG, name)), []);
});

// one event of each name through a hub with these policies → { <name>: the saved routing }
async function routingOf(t, names, register = () => {}) {
  const { createEventHub, createEventRouter } = require('../../domains/events');
  const { ruleFor } = loadPolicies();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'event-policies-1007-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const router = createEventRouter({ ruleFor, log: () => {} });
  register(router, ruleFor);
  const hub = createEventHub({ root, home: root, log: () => {}, router: () => router });
  const time = new Date().toISOString();
  names.forEach((name, i) => hub.receive({
    schema: 1,
    id: `evt_policy_${i}`,
    kind: 'failure',
    name,
    module: 'project',
    scope: { kind: 'global', projectId: null, itemId: null, runId: null },
    correlation: { id: 'attempt-1', subject: null, parentEventId: null, channel: null },
    time: { occurredAt: time, recordedAt: null, lastSeenAt: time },
    count: 1,
    cause: null,
    evidence: { facts: {}, refs: [], truncated: false, redacted: false },
    actions: [],
    context: { screen: null },
    routing: { state: 'unmapped', consumers: [] },
    resolution: { state: 'open', by: null, at: null, previousId: null },
  }));
  for (let round = 0; round < 4; round += 1) {
    await hub.flush();
    await new Promise((resolve) => { setImmediate(resolve); });
  }
  return Object.fromEntries((await hub.readGlobal()).records.map((r) => [r.name, r.routing]));
}

test('#1007 each event of the table gets the state signed for it, and any other event is unmapped', async (t) => {
  const routing = await routingOf(t, [...Object.keys(TABLE), OTHER]);
  const found = Object.fromEntries(Object.entries(routing).map(([name, { state, consumers }]) => [name, [state, new Set(consumers).size]]));
  const signed = Object.fromEntries(Object.entries(TABLE).map(([name, [, , state, consumers]]) => [name, [state, consumers]]));
  assert.deepEqual(found, { ...signed, [OTHER]: ['unmapped', 0] });
});

test('#1007 the Oracle consumers receive the events the table names for them once they are registered', async (t) => {
  const received = [];
  const names = Object.keys(TABLE);
  await routingOf(t, names, (router, ruleFor) => {
    const waited = new Set(names.flatMap((name) => ruleFor(name).consumers || []));
    for (const consumer of waited) router.registerConsumer(consumer, (record) => { received.push(record.name); });
  });
  const expected = names.filter((name) => ['recommends', 'shadow'].includes(TABLE[name][1]));
  assert.deepEqual(received.sort(), expected);
});

// --- The service area ---

const PRELUDE = `
const path = require('path');
const Module = require('module');
const engine = (p) => require(path.join(${JSON.stringify(ENGINE)}, p));
const [A, B, HOME] = process.argv.slice(1);
const { workspaceRecords } = engine('test/helpers/startup-events-1006');
const { recordEvent } = require('@craftorio/shared/event-record');
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const emit = (name, cause) => recordEvent({ kind: 'failure', name, module: 'project', cause });
const stateOf = (root, cause) => workspaceRecords(root).find((r) => r.cause === cause)?.routing.state;
// until the record has this state, 10 s at most
async function settled(root, cause, state) {
  const deadline = Date.now() + 10000;
  while (stateOf(root, cause) !== state && Date.now() < deadline) await sleep(20);
}
const start = () => engine('domains/events').startEvents({ identity: () => ({ id: 'inst-1007', folder: null, cause: null }) });
const open = (root) => engine('domains/events').openWorkspaceEvents(root);
const area = () => engine('service/areas/events')({});
const oracleOf = (name) => engine('service/event-policies').ruleFor(name).consumers[0];
const main = (fn) => fn().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
`;

async function runCase(t, code) {
  const s = scratch(t);
  const a = path.join(s.dir, 'workspace-a');
  const b = path.join(s.dir, 'workspace-b');
  fs.mkdirSync(a);
  fs.mkdirSync(b);
  const ended = await run(t, ['-e', PRELUDE + code, a, b, s.home], s.env);
  return { ...s, a, b, ...ended };
}
// { <cause>: its state } of the records this file made
const statesIn = (root) => Object.fromEntries(workspaceRecords(root).filter((r) => /^case /.test(r.cause)).map((r) => [r.cause, r.routing.state]));

test('#1007 the service routes from its creation until its shutdown', async (t) => {
  const r = await runCase(t, `main(async () => {
    start();
    const { createService } = engine('service');
    const { setupWorkspace } = engine('domains/workspace/workspace');
    // the runs group: the new area is one of its areas
    const service = createService({ host: { trashItem: async () => {}, appVersion: '0', isPackaged: false, cliHome: HOME }, fronts: [], groups: ['runs'] });
    service.setWorkspace(setupWorkspace(A, { persist: false }));
    emit('provider.auth.failed', 'case open');
    await settled(A, 'case open', 'routed');
    service.shutdown();
    emit('provider.auth.failed', 'case closed');
    await settled(A, 'case closed', 'unmapped');
    await sleep(300); // time for a routing that must not come
  });`);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(statesIn(r.a), { 'case open': 'routed', 'case closed': 'unmapped' });
});

test('#1007 the shutdown of an older service leaves the router of a newer one connected', async (t) => {
  const r = await runCase(t, `main(async () => {
    start();
    const { createService } = engine('service');
    const { setupWorkspace } = engine('domains/workspace/workspace');
    const make = () => createService({ host: { trashItem: async () => {}, appVersion: '0', isPackaged: false, cliHome: HOME }, fronts: [], groups: ['runs'] });
    const older = make();
    const newer = make();
    newer.setWorkspace(setupWorkspace(A, { persist: false }));
    older.shutdown();
    emit('provider.auth.failed', 'case after older');
    await settled(A, 'case after older', 'routed');
    newer.shutdown();
    emit('provider.auth.failed', 'case after newer');
    await settled(A, 'case after newer', 'unmapped');
    await sleep(300); // time for a routing that must not come
  });`);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(statesIn(r.a), { 'case after older': 'routed', 'case after newer': 'unmapped' });
});

test('#1007 a consumer registered by name receives the events of every workspace the process opens', async (t) => {
  const r = await runCase(t, `main(async () => {
    start();
    const { registerEventConsumer } = area();
    registerEventConsumer(oracleOf('project.clone.failed'), (record) => { console.log('got ' + record.cause); });
    open(A);
    emit('project.clone.failed', 'case in A');
    open(B); // the record of A is still in memory
    emit('project.clone.failed', 'case in B');
    await settled(A, 'case in A', 'routed');
    await settled(B, 'case in B', 'routed');
  });`);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual([statesIn(r.a), statesIn(r.b)], [{ 'case in A': 'routed' }, { 'case in B': 'routed' }]);
  assert.deepEqual(r.stdout.split('\n').filter((line) => line.startsWith('got ')).sort(), ['got case in A', 'got case in B']);
});

test('#1007 with no events started the area connects without a failure', async (t) => {
  const r = await runCase(t, `main(async () => {
    const { registerEventConsumer } = area();
    registerEventConsumer('desk', () => {});
    console.log('connected');
  });`);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /connected/);
});

test('#1007 a fatal error keeps its exit code and output, and no consumer runs while the process ends', async (t) => {
  const r = await runCase(t, `
    start();
    const { registerEventConsumer } = area();
    registerEventConsumer(oracleOf('project.clone.failed'), () => { console.log('the consumer ran'); });
    open(A);
    setImmediate(() => { emit('project.clone.failed', 'case fatal'); throw new Error('boom 1007'); });
  `);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Error: boom 1007/);
  assert.doesNotMatch(r.stdout, /the consumer ran/);
  assert.deepEqual(statesIn(r.a), { 'case fatal': 'unmapped' });
});

test('#1007 the events, the policies and the area load and route with the Oracle files absent', async (t) => {
  const r = await runCase(t, `
    const resolve = Module._resolveFilename;
    const refused = [];
    Module._resolveFilename = function (...args) {
      const file = resolve.apply(this, args);
      if (!/[\\\\/]domains[\\\\/]oracle[\\\\/]/.test(file)) return file;
      refused.push(file);
      throw Object.assign(new Error('absent: ' + file), { code: 'MODULE_NOT_FOUND' });
    };
    main(async () => {
      start();
      area();
      open(A);
      emit('roadmap.start.failed', 'case known');
      emit('${OTHER}', 'case unknown');
      await settled(A, 'case known', 'routed');
      await settled(A, 'case unknown', 'unmapped');
      console.log('asked for ' + refused.length);
      try { engine('domains/oracle/oracle.js'); } catch (e) { console.log('the Oracle is ' + e.message.split(':')[0]); }
    });
  `);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(statesIn(r.a), { 'case known': 'routed', 'case unknown': 'unmapped' });
  assert.match(r.stdout, /asked for 0/);
  assert.match(r.stdout, /the Oracle is absent/, 'the check itself refuses the Oracle files');
});
