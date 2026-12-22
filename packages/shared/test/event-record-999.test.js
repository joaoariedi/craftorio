// #999: the event recorder (packages/shared/event-record.js): the one way every module says what happened.
// The seam is its exports: recordEvent(event), recordFailure(error, event), expectedFailure(error, { code, reason })
// and connectHub(receive), which hands `receive` each record: the ones that waited first, then the new ones.
// A test reads only what a hub receives. Delivery may be synchronous or not, and records the full queue joined
// carry the number of events they stand for in `count`.
const test = require('node:test');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');

const RECORDER = '../event-record';
const EVIDENCE_LIMIT = 16 * 1024;

// a recorder with an empty queue and no hub (the module keeps both)
function freshRecorder() {
  delete require.cache[require.resolve(RECORDER)];
  return require(RECORDER);
}

const tick = () => new Promise((resolve) => { setImmediate(resolve); });

async function until(done) {
  const deadline = performance.now() + 10000;
  while (!done() && performance.now() < deadline) await tick();
}

const total = (records, name) => records.filter((r) => r.name === name).reduce((sum, r) => sum + r.count, 0);

// what a hub receives once the events recorded so far are delivered: a last event marks the end
async function delivered(recorder) {
  const records = [];
  recorder.connectHub((record) => { records.push(record); });
  recorder.recordEvent({ kind: 'success', name: 'test.marker.completed', module: 'shared' });
  await until(() => total(records, 'test.marker.completed') === 1);
  assert.equal(total(records, 'test.marker.completed'), 1, 'the hub receives the last event');
  return records.filter((r) => r.name !== 'test.marker.completed');
}

const DEPLOY = {
  name: 'release.deploy.failed',
  module: 'releases',
  scope: { kind: 'project', projectId: 'shop', itemId: null, runId: null },
  cause: 'The CI run of tag v1.4.0 failed.',
  evidence: { facts: { tag: 'v1.4.0', conclusion: 'failure' }, refs: [{ kind: 'ci_run', url: 'https://example.com/ci/42' }] },
};

for (const kind of ['failure', 'success', 'progress', 'decision', 'wait']) {
  test(`#999 recordEvent records a ${kind}`, async () => {
    const recorder = freshRecorder();
    recorder.recordEvent({ kind, name: 'run.sample.happened', module: 'run-kernel' });
    const records = await delivered(recorder);
    assert.deepEqual(records.map((r) => [r.kind, r.name, r.module]), [[kind, 'run.sample.happened', 'run-kernel']]);
  });
}

test('#999 a record has the shape of the spec, schema 1', async () => {
  const recorder = freshRecorder();
  recorder.recordEvent({ ...DEPLOY, kind: 'failure' });
  const [record] = await delivered(recorder);
  assert.deepEqual(Object.keys(record).sort(), [
    'actions',
    'cause',
    'context',
    'correlation',
    'count',
    'evidence',
    'id',
    'kind',
    'module',
    'name',
    'resolution',
    'routing',
    'schema',
    'scope',
    'time',
  ]);
  assert.equal(record.schema, 1);
  assert.equal(record.count, 1);
  assert.equal(record.cause, DEPLOY.cause);
  assert.deepEqual(record.scope, DEPLOY.scope);
  assert.deepEqual(record.evidence.facts, DEPLOY.evidence.facts);
  assert.deepEqual(record.evidence.refs, DEPLOY.evidence.refs);
  assert.equal(record.evidence.truncated, false);
  assert.equal(record.routing.state, 'unmapped');
  assert.equal(record.resolution.state, 'open');
  assert.equal(new Date(record.time.occurredAt).toISOString(), record.time.occurredAt);
});

test('#999 an event with no project is global', async () => {
  const recorder = freshRecorder();
  recorder.recordEvent({ kind: 'failure', name: 'engine.process.interrupted', module: 'transport' });
  const [record] = await delivered(recorder);
  assert.deepEqual([record.scope.kind, record.scope.projectId], ['global', null]);
});

test('#999 a record keeps the facts of the moment it was recorded', async () => {
  const recorder = freshRecorder();
  const facts = { attempt: 1 };
  recorder.recordEvent({ ...DEPLOY, kind: 'failure', evidence: { facts } });
  facts.attempt = 2;
  const [record] = await delivered(recorder);
  assert.equal(record.evidence.facts.attempt, 1);
});

test('#999 evidence over 16 KB is cut and marked as truncated', async () => {
  const recorder = freshRecorder();
  // two bytes per character: the limit is in bytes
  recorder.recordEvent({ ...DEPLOY, kind: 'failure', evidence: { facts: { log: 'é'.repeat(EVIDENCE_LIMIT) } } });
  const [record] = await delivered(recorder);
  assert.equal(record.evidence.truncated, true);
  assert.equal(Buffer.byteLength(JSON.stringify(record.evidence), 'utf8') <= EVIDENCE_LIMIT, true);
});

test('#999 recordFailure records a failure and returns the same error object, unchanged', async () => {
  const recorder = freshRecorder();
  const error = Object.assign(new Error('push refused'), { code: 'E_PUSH' });
  const before = JSON.stringify(Object.getOwnPropertyDescriptors(error));
  assert.equal(recorder.recordFailure(error, DEPLOY) === error, true);
  assert.equal(JSON.stringify(Object.getOwnPropertyDescriptors(error)), before);
  const records = await delivered(recorder);
  assert.deepEqual(records.map((r) => [r.kind, r.name]), [['failure', 'release.deploy.failed']]);
});

test('#999 recordFailure returns any thrown value as it is', () => {
  const recorder = freshRecorder();
  const frozen = Object.freeze(new Error('frozen'));
  for (const thrown of [frozen, 'a string', null, undefined, 42]) {
    assert.equal(Object.is(recorder.recordFailure(thrown, DEPLOY), thrown), true, `given ${String(thrown)}`);
  }
});

test('#999 a hub that throws or rejects never reaches the caller', async () => {
  const hubs = {
    throws: () => { throw new Error('hub down'); },
    rejects: () => Promise.reject(new Error('hub down')),
  };
  for (const [how, hub] of Object.entries(hubs)) {
    const recorder = freshRecorder();
    const error = new Error('the original');
    // one event waits for the hub, the others find it connected
    recorder.recordEvent({ ...DEPLOY, kind: 'failure' });
    assert.doesNotThrow(() => recorder.connectHub(hub), how);
    assert.doesNotThrow(() => recorder.recordEvent({ ...DEPLOY, kind: 'failure' }), how);
    assert.equal(recorder.recordFailure(error, DEPLOY) === error, true, how);
    // an unhandled rejection in these ticks fails the test
    for (let i = 0; i < 5; i += 1) await tick();
  }
});

test('#999 an event the recorder cannot read never reaches the caller', () => {
  const recorder = freshRecorder();
  const error = new Error('the original');
  const circular = {};
  circular.self = circular;
  const unreadable = { get secret() { throw new Error('unreadable'); } };
  const events = [
    undefined,
    null,
    { ...DEPLOY, evidence: { facts: circular } },
    { ...DEPLOY, evidence: { facts: unreadable } },
    { ...DEPLOY, evidence: { facts: { size: 1n } } },
    { get name() { throw new Error('unreadable'); } },
  ];
  for (const [i, event] of events.entries()) {
    assert.doesNotThrow(() => recorder.recordEvent(event), `event ${i}`);
    assert.equal(recorder.recordFailure(error, event) === error, true, `event ${i}`);
  }
});

test('#999 an expected failure with its reason is not recorded', async () => {
  const recorder = freshRecorder();
  const missing = Object.assign(new Error('no such file'), { code: 'ENOENT' });
  recorder.expectedFailure(missing, { code: 'ENOENT', reason: 'the settings file is optional' });
  assert.equal((await delivered(recorder)).length, 0);
});

test('#999 expectedFailure records an error with another code as a failure', async () => {
  const recorder = freshRecorder();
  const denied = Object.assign(new Error('permission denied'), { code: 'EACCES' });
  recorder.expectedFailure(denied, { code: 'ENOENT', reason: 'the settings file is optional' });
  const records = await delivered(recorder);
  assert.deepEqual(records.map((r) => r.kind), ['failure']);
});

test('#999 events recorded before the hub connects are delivered in order', async () => {
  const recorder = freshRecorder();
  const names = ['project.clone.progressed', 'project.clone.failed', 'run.review.returned'];
  for (const name of names) recorder.recordEvent({ kind: 'decision', name, module: 'project' });
  assert.deepEqual((await delivered(recorder)).map((r) => r.name), names);
});

test('#999 a full queue stays bounded, drops evidence and keeps the count of each event', async () => {
  const recorder = freshRecorder();
  const calls = 50000;
  const log = 'x'.repeat(2048);
  for (let i = 0; i < calls; i += 1) {
    const clone = i % 5 === 0;
    recorder.recordEvent({
      kind: 'failure',
      name: clone ? 'project.clone.failed' : 'release.deploy.failed',
      module: clone ? 'project' : 'releases',
      evidence: { facts: { i, log } },
    });
  }
  const records = await delivered(recorder);
  assert.equal(total(records, 'project.clone.failed'), 10000);
  assert.equal(total(records, 'release.deploy.failed'), 40000);
  assert.equal(records.length < calls, true, `${records.length} records waited for ${calls} events`);
  assert.equal(records.some((r) => !r.evidence || r.evidence.truncated === true), true, 'a record says its evidence was dropped');
});

// #1010: an error recorded once carries a mark the caller cannot see; an outer layer recording it again adds nothing
const fields = (error) => ({
  descriptors: JSON.stringify(Object.getOwnPropertyDescriptors(error)),
  keys: JSON.stringify(Object.keys(error)),
  json: JSON.stringify(error),
  message: error.message,
  status: error.status,
  code: error.code,
  stack: error.stack,
});

test('#1010 the same error recorded twice is one occurrence', async () => {
  const recorder = freshRecorder();
  const error = Object.assign(new Error('push refused'), { code: 'E_PUSH', status: 502 });
  recorder.recordFailure(error, DEPLOY);
  recorder.recordFailure(error, { name: 'server.request.failed', module: 'transport' });
  const records = await delivered(recorder);
  assert.deepEqual(records.map((r) => r.name), ['release.deploy.failed']);
  assert.equal(total(records, 'release.deploy.failed'), 1);
});

test('#1010 the mark leaves message, status, code, stack, enumerable keys and JSON byte-identical', async () => {
  const recorder = freshRecorder();
  const error = Object.assign(new Error('push refused'), { code: 'E_PUSH', status: 502, detail: { tag: 'v1' } });
  const before = fields(error);
  recorder.recordFailure(error, DEPLOY);
  recorder.recordFailure(error, DEPLOY);
  assert.deepEqual(fields(error), before);
  assert.equal(total(await delivered(recorder), 'release.deploy.failed'), 1);
});

test('#1010 a frozen error is marked too: recorded twice, one occurrence, still frozen', async () => {
  const recorder = freshRecorder();
  const error = Object.freeze(Object.assign(new Error('frozen'), { code: 'E_FROZEN' }));
  assert.equal(recorder.recordFailure(error, DEPLOY) === error, true);
  assert.equal(recorder.recordFailure(error, DEPLOY) === error, true);
  assert.equal(Object.isFrozen(error), true);
  assert.equal(total(await delivered(recorder), 'release.deploy.failed'), 1);
});

test('#1010 two different errors with the same message are two occurrences', async () => {
  const recorder = freshRecorder();
  recorder.recordFailure(new Error('push refused'), DEPLOY);
  recorder.recordFailure(new Error('push refused'), DEPLOY);
  assert.equal(total(await delivered(recorder), 'release.deploy.failed'), 2);
});

test('#1010 an error expectedFailure already recorded as unclassified is not recorded again', async () => {
  const recorder = freshRecorder();
  const error = Object.assign(new Error('odd'), { code: 'E_ODD' });
  recorder.expectedFailure(error, { code: 'E_OTHER', reason: 'only E_OTHER is expected' });
  recorder.recordFailure(error, DEPLOY);
  const records = await delivered(recorder);
  assert.deepEqual(records.map((r) => r.name), ['shared.unclassified.failed']);
});

test('#1010 an error whose message getter throws is recorded once as unclassified and never reaches the caller', async () => {
  const recorder = freshRecorder();
  const odd = new Error('hidden');
  Object.defineProperty(odd, 'message', { get() { throw new Error('no message here'); } });
  assert.equal(recorder.expectedFailure(odd, { code: 'E_OTHER', reason: 'only E_OTHER is expected' }) === odd, true);
  assert.equal(recorder.recordFailure(odd, DEPLOY) === odd, true);
  const records = await delivered(recorder);
  assert.deepEqual(records.map((r) => r.name), ['shared.unclassified.failed']);
  assert.equal(total(records, 'shared.unclassified.failed'), 1);
});

test('#1010 a thrown primitive is recorded each time it is handed over (it cannot be marked) and is returned as it is', async () => {
  const recorder = freshRecorder();
  for (const thrown of ['a string', 42, null, undefined, 'a string']) {
    assert.equal(Object.is(recorder.recordFailure(thrown, DEPLOY), thrown), true, `given ${String(thrown)}`);
  }
  assert.equal(total(await delivered(recorder), 'release.deploy.failed'), 5);
});

test('#999 recordEvent takes under 1 ms at p95 of 10,000 calls', () => {
  const recorder = freshRecorder();
  const times = [];
  for (let i = 0; i < 10000; i += 1) {
    const start = performance.now();
    recorder.recordEvent({ ...DEPLOY, kind: 'failure' });
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  assert.equal(times[9499] < 1, true, `p95 is ${times[9499]} ms`);
});
