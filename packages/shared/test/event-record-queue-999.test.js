// #999: what the event recorder (packages/shared/event-record.js) does at its edges: how a full queue gives
// way, a hub that records while it receives, evidence it can read only in part, an expected failure with no reason.
const test = require('node:test');
const assert = require('node:assert/strict');

const RECORDER = '../event-record';

// a recorder with an empty queue and no hub (the module keeps both)
function freshRecorder() {
  delete require.cache[require.resolve(RECORDER)];
  return require(RECORDER);
}

function received(recorder) {
  const records = [];
  recorder.connectHub((record) => { records.push(record); });
  return records;
}

const CLONE = { kind: 'failure', name: 'project.clone.failed', module: 'project' };
const inRun = (runId) => ({ kind: 'run', projectId: 'shop', itemId: null, runId });
const counted = (records) => records.reduce((sum, r) => sum + r.count, 0);

test('#999 waiting records lose evidence before any is joined', () => {
  const recorder = freshRecorder();
  for (let i = 0; i < 1000; i += 1) recorder.recordEvent({ ...CLONE, evidence: { facts: { i } } });
  const records = received(recorder);
  assert.equal(records.length, 1000);
  assert.deepEqual(records[0].evidence, { facts: { i: 0 }, refs: [], truncated: false, redacted: false });
  assert.deepEqual(records[999].evidence, { facts: {}, refs: [], truncated: true, redacted: false });
});

test('#999 a full queue joins repeats of the same scope and keeps the scopes apart', () => {
  const recorder = freshRecorder();
  for (let i = 0; i < 3000; i += 1) recorder.recordEvent({ ...CLONE, scope: inRun(`run-${i % 3}`) });
  const records = received(recorder);
  assert.deepEqual(records.map((r) => [r.scope.runId, r.count]), [['run-0', 1000], ['run-1', 1000], ['run-2', 1000]]);
});

test('#999 a queue full of scopes joins by name, with no scope of its own', () => {
  const recorder = freshRecorder();
  for (let i = 0; i < 3000; i += 1) recorder.recordEvent({ ...CLONE, scope: inRun(`run-${i}`) });
  const records = received(recorder);
  assert.deepEqual(records.map((r) => [r.name, r.count, r.scope.kind, r.scope.runId]), [['project.clone.failed', 3000, 'global', null]]);
});

// an event with data of its project in every field that can hold it
const inProject = (projectId, i) => ({
  ...CLONE,
  scope: { kind: 'run', projectId, itemId: `${projectId}-item`, runId: `${projectId}-run-${i}` },
  cause: `${projectId} was refused`,
  correlation: { id: `${projectId}-c`, subject: projectId, parentEventId: `${projectId}-p`, channel: `${projectId}:clone` },
  evidence: { facts: { repo: projectId }, refs: [{ kind: 'repo', name: projectId }] },
  actions: [{ id: 'retry', label: `Clone ${projectId}` }],
  context: { screen: `projects/${projectId}` },
});

test('#1002 events of two projects joined by a full queue hold no data of either', () => {
  const recorder = freshRecorder();
  for (let i = 0; i < 3000; i += 1) recorder.recordEvent(inProject(i % 2 ? 'blog' : 'shop', i));
  const records = received(recorder);
  assert.equal(records.length, 1);
  const [joined] = records;
  assert.deepEqual([joined.kind, joined.name, joined.module, joined.count], [CLONE.kind, CLONE.name, CLONE.module, 3000]);
  assert.deepEqual(joined.scope, { kind: 'global', projectId: null, itemId: null, runId: null });
  assert.equal(joined.cause, null);
  assert.deepEqual([joined.evidence.facts, joined.evidence.refs, joined.evidence.truncated], [{}, [], true]);
  assert.deepEqual(joined.correlation, { id: null, subject: null, parentEventId: null, channel: null });
  assert.deepEqual([joined.actions, joined.context], [[], { screen: null }]);
  assert.equal(/shop|blog/.test(JSON.stringify(joined)), false);
});

test('#1002 repeats of the same scope joined by a full queue keep the data of the first', () => {
  const recorder = freshRecorder();
  for (let i = 0; i < 1001; i += 1) recorder.recordEvent(inProject('shop', 0));
  const [joined] = received(recorder);
  assert.deepEqual([joined.count, joined.cause, joined.evidence.facts], [1001, 'shop was refused', { repo: 'shop' }]);
  assert.equal(joined.scope.projectId, 'shop');
});

test('#999 a queue full of names stays bounded and one record counts the rest', () => {
  const recorder = freshRecorder();
  for (let i = 0; i < 3000; i += 1) recorder.recordEvent({ ...CLONE, name: `project.clone.n${i}` });
  const records = received(recorder);
  assert.equal(records.length, 1001);
  assert.equal(counted(records), 3000);
  assert.deepEqual([records[1000].name, records[1000].count], ['shared.queue.overflowed', 2000]);
});

test('#999 an event the hub records while it receives waits for the next delivery', () => {
  const recorder = freshRecorder();
  const names = [];
  recorder.connectHub((record) => {
    names.push(record.name);
    recorder.recordEvent({ ...CLONE, name: 'hub.own.failed' });
  });
  recorder.recordEvent(CLONE);
  assert.deepEqual(names, ['project.clone.failed']);
  recorder.recordEvent(CLONE);
  assert.deepEqual(names, ['project.clone.failed', 'hub.own.failed', 'project.clone.failed']);
});

test('#999 a hub that records its own failure after an await does not loop', async () => {
  const recorder = freshRecorder();
  const STOP = 50; // ends the test when the deliveries would not
  let deliveries = 0;
  recorder.connectHub(async () => {
    deliveries += 1;
    if (deliveries >= STOP) return;
    await null;
    recorder.recordEvent({ ...CLONE, name: 'hub.own.failed' });
  });
  recorder.recordEvent(CLONE);
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(deliveries >= 1 && deliveries < STOP, true, `${deliveries} deliveries for one event`);
});

test('#999 a burst reaches an asynchronous hub whole and in order, with no later event', async () => {
  const recorder = freshRecorder();
  const names = [];
  recorder.connectHub(async (record) => {
    await null;
    names.push(record.name);
  });
  const sent = Array.from({ length: 100 }, (_, i) => `project.clone.n${i}`);
  for (const name of sent) recorder.recordEvent({ ...CLONE, name });
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.deepEqual(names, sent);
});

test('#999 a hub that never answers does not hold the events of the one that replaces it', () => {
  const recorder = freshRecorder();
  recorder.connectHub(() => new Promise(() => {}));
  recorder.recordEvent({ ...CLONE, name: 'project.clone.one' });
  recorder.recordEvent({ ...CLONE, name: 'project.clone.two' });
  const records = received(recorder);
  recorder.recordEvent({ ...CLONE, name: 'project.clone.three' });
  assert.deepEqual(records.map((r) => r.name), ['project.clone.two', 'project.clone.three']);
});

test('#999 the record that counts the names with no room says when evidence was dropped', () => {
  const marks = [{}, { evidence: { facts: { tag: 'v1' } } }].map((extra) => {
    const recorder = freshRecorder();
    for (let i = 0; i < 1001; i += 1) recorder.recordEvent({ ...CLONE, ...extra, name: `project.clone.n${i}` });
    const last = received(recorder).at(-1);
    return [last.name, last.count, last.evidence.truncated];
  });
  assert.deepEqual(marks, [['shared.queue.overflowed', 1, false], ['shared.queue.overflowed', 1, true]]);
});

test('#999 joined records are marked as truncated only when evidence was dropped', () => {
  const marks = [{}, { evidence: { facts: { tag: 'v1' } } }].map((extra) => {
    const recorder = freshRecorder();
    for (let i = 0; i < 1001; i += 1) recorder.recordEvent({ ...CLONE, ...extra });
    return received(recorder).map((r) => [r.count, r.evidence.truncated]);
  });
  assert.deepEqual(marks, [[[1001, false]], [[1001, true]]]);
});

test('#999 a new hub takes the place of the one before', () => {
  const recorder = freshRecorder();
  const first = received(recorder);
  recorder.recordEvent({ ...CLONE, name: 'project.clone.one' });
  const second = received(recorder);
  recorder.recordEvent({ ...CLONE, name: 'project.clone.two' });
  assert.deepEqual([first, second].map((records) => records.map((r) => r.name)), [['project.clone.one'], ['project.clone.two']]);
});

test('#999 a failure and a wait start open, the other kinds are only noted', () => {
  const recorder = freshRecorder();
  for (const kind of ['failure', 'wait', 'success', 'progress', 'decision']) recorder.recordEvent({ ...CLONE, kind });
  const states = Object.fromEntries(received(recorder).map((r) => [r.kind, r.resolution.state]));
  assert.deepEqual(states, { failure: 'open', wait: 'open', success: 'noted', progress: 'noted', decision: 'noted' });
});

test('#999 a record keeps its actions as they were when it was recorded', () => {
  const recorder = freshRecorder();
  const actions = [{ id: 'retry', label: 'Try again' }];
  recorder.recordEvent({ ...CLONE, actions });
  actions[0].label = 'changed';
  actions.push({ id: 'late' });
  const [record] = received(recorder);
  assert.deepEqual(record.actions, [{ id: 'retry', label: 'Try again' }]);
});

test('#999 a fact that cannot be read is left out and the others stay', () => {
  const recorder = freshRecorder();
  const circular = {};
  circular.self = circular;
  recorder.recordEvent({ ...CLONE, evidence: { facts: { circular, size: 1n, tag: 'v1' } } });
  const [record] = received(recorder);
  assert.deepEqual(record.evidence, { facts: { size: '1', tag: 'v1' }, refs: [], truncated: true, redacted: false });
});

test('#999 evidence over the limit keeps its short facts', () => {
  const recorder = freshRecorder();
  recorder.recordEvent({ ...CLONE, evidence: { facts: { tag: 'v1', log: 'x'.repeat(100000) } } });
  const [record] = received(recorder);
  assert.equal(record.evidence.facts.tag, 'v1');
  assert.equal(record.evidence.facts.log.length, 4000);
});

test('#999 recordFailure takes the cause and the code from the error', () => {
  const recorder = freshRecorder();
  recorder.recordFailure(Object.assign(new Error('push refused'), { code: 'E_PUSH' }), CLONE);
  const [record] = received(recorder);
  assert.deepEqual([record.cause, record.evidence.facts], ['push refused', { code: 'E_PUSH' }]);
});

test('#999 expectedFailure returns the same error and records it when no reason is given', () => {
  const recorder = freshRecorder();
  // one error per condition: #1010 records an error object once, whatever records it again
  const enoent = () => Object.assign(new Error('no such file'), { code: 'ENOENT' });
  const expected = enoent();
  const noReason = enoent();
  const noExpectation = enoent();
  assert.equal(recorder.expectedFailure(expected, { code: 'ENOENT', reason: 'optional' }), expected);
  assert.equal(recorder.expectedFailure(noReason, { code: 'ENOENT' }), noReason);
  assert.equal(recorder.expectedFailure(noExpectation, undefined), noExpectation);
  assert.equal(recorder.expectedFailure(noReason, undefined), noReason, 'the same error again: already recorded');
  assert.deepEqual(received(recorder).map((r) => r.name), ['shared.unclassified.failed', 'shared.unclassified.failed']);
});
