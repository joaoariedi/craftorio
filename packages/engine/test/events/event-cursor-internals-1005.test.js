// #1005: internal details of the position and of readAfter that the acceptance tests (event-cursor-1005.test.js) do not cover.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createCallerContext, createEventHub, createOwnerContext } = require('../../domains/events');
const { decodeCursor, encodeCursor } = require('../../domains/events/event-cursor');

const HOUR = 3600 * 1000;
const NOW = Date.now();
const at = (seconds) => new Date(NOW - HOUR + seconds * 1000).toISOString();

function record(id, { time = at(0), ...fields } = {}) {
  return {
    schema: 1,
    id,
    kind: 'failure',
    name: 'project.clone.failed',
    module: 'project',
    scope: { kind: 'project', projectId: 'shop', itemId: null, runId: null },
    correlation: { id: 'attempt-1', subject: id, parentEventId: null, channel: null },
    time: { occurredAt: time, recordedAt: time, lastSeenAt: time },
    count: 1,
    cause: null,
    evidence: { facts: {}, refs: [], truncated: false, redacted: false },
    actions: [],
    context: { screen: null },
    routing: { state: 'unmapped', consumers: [] },
    resolution: { state: 'open', by: null, at: null, previousId: null },
    ...fields,
  };
}
const lineOf = (saved) => `${JSON.stringify(saved)}\n`;

function scratch(t, ...lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'event-cursor-internals-1005-'));
  const root = path.join(dir, 'ws');
  const folder = path.join(root, 'events', 'projects', 'shop');
  const file = path.join(folder, 'events.jsonl');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(file, lines.join(''));
  const hub = createEventHub({ root, home: dir, log: () => {} });
  t.after(async () => {
    await hub.flush();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const read = (cursor = null, context = createOwnerContext(), projects = ['shop']) => hub.readAfter(context, { projects, globalEvents: false }, cursor);
  return { file, hub, read };
}
const ids = ({ records }) => records.map(({ id }) => id);

test('#1005 an occurrence saved with no position keeps its place when it is continued', async (t) => {
  const { hub, read } = scratch(t, lineOf(record('old', { time: at(0) })), lineOf(record('later', { time: at(10) })));
  hub.receive(record('repeat', { time: at(20), correlation: { id: 'attempt-1', subject: 'old', parentEventId: null, channel: null } }));
  await hub.flush();
  const answer = await read();
  assert.deepEqual(answer.records.map(({ id, count, position }) => [id, count, position]), [['old', 2, undefined], ['later', 1, undefined]]);
});

test('#1005 a damaged line is counted once, also when it is the last one', async (t) => {
  const { read } = scratch(t, lineOf(record('one')), '{"cut":\n');
  const first = await read();
  assert.deepEqual([ids(first), first.skipped], [['one'], 1]);
  assert.equal((await read(first.cursor)).skipped, 0);
});

test('#1005 the cursor marks no line of a record that was sealed later', async (t) => {
  const one = lineOf(record('one'));
  const sealed = scratch(t, one, lineOf(record('two')), lineOf(record('two', { sealed: true })));
  const answer = await sealed.read();
  assert.deepEqual(ids(answer), ['one']);
  const mark = (cursor) => decodeCursor(cursor).get('shop').events;
  assert.deepEqual(mark(answer.cursor), mark((await scratch(t, one).read()).cursor));
});

test('#1005 a project denied while its files are read shows nothing', async (t) => {
  const { read } = scratch(t, lineOf(record('one')));
  const context = createCallerContext({ projects: ['shop'] });
  const reading = read(null, context);
  context.revokeProject('shop');
  const { records, cursor } = await reading;
  assert.deepEqual(records, []);
  assert.equal(decodeCursor(cursor).get('shop').events, null);
});

test('#1005 an id that is no text reads nothing, and a repeated one is read once', async (t) => {
  const { read } = scratch(t, lineOf(record('one')));
  const { records, cursor } = await read(null, createOwnerContext(), ['shop', null, 7, 'shop']);
  assert.equal(records.length, 1);
  assert.deepEqual([...decodeCursor(cursor).keys()], ['shop']);
});

test('#1005 a cursor with a damaged entry is malformed', async (t) => {
  const { read } = scratch(t, lineOf(record('one')));
  const good = { projectId: 'shop', at: NOW, events: null, waits: null };
  assert.deepEqual(ids(await read(encodeCursor([good]))), ['one']);
  const damaged = [null, { ...good, at: 'today' }, { ...good, projectId: 7 }, { ...good, events: { digest: 'x', nth: 0 } }, { ...good, waits: 'x' }];
  for (const entry of damaged) assert.equal((await read(encodeCursor([entry]))).resync, 'malformed', JSON.stringify(entry));
  assert.equal((await read('')).resync, 'malformed');
});
