// #1005: each event has an identity that never changes and a saved position, and a reader continues from a cursor.
// Acceptance tests written before the code. The seam is createEventHub (see event-hub-1002.test.js), with one new read:
// - readAfter(context, { projects, globalEvents }, cursor): context is a caller context (#1004), projects a list of ids,
//   globalEvents a boolean, cursor the text of an earlier answer or null. It resolves to { records, skipped, cursor, resync };
//   resync is null, 'expired' or 'malformed'
// - position: a new field of each saved record, a safe integer
// The cursor's content is private: these tests only hand it back, cut it, or compare two of the same moment.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createCallerContext, createEventHub, createOwnerContext } = require('../../domains/events');

const SECOND = 1000;
const HOUR = 3600 * SECOND;
const DAY = 24 * HOUR;
const NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const at = (seconds) => iso(NOW - HOUR + seconds * SECOND);

const SHOP = { kind: 'project', projectId: 'shop', itemId: null, runId: null };
const BLOG = { ...SHOP, projectId: 'blog' };
const NO_SCOPE = { kind: 'global', projectId: null, itemId: null, runId: null };
const runScope = (runId) => ({ ...SHOP, kind: 'run', runId });
let made = 0;

// a record of schema 1 as the recorder hands it over: by default a decision that neither repeats nor closes anything
function note({ subject = null, time = at(0), facts = {}, kind = 'decision', ...fields } = {}) {
  made += 1;
  return {
    schema: 1,
    id: `evt_test_${made}`,
    kind,
    name: 'project.note.added',
    module: 'project',
    scope: SHOP,
    correlation: { id: 'attempt-1', subject, parentEventId: null, channel: null },
    time: { occurredAt: time, recordedAt: null, lastSeenAt: time },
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
const failure = (fields = {}) => note({ kind: 'failure', name: 'project.clone.failed', subject: 'repo-a', facts: { code: 'E_CLONE' }, ...fields });
const wait = (fields = {}) => note({ kind: 'wait', name: 'project.clone.waiting', subject: 'repo-a', ...fields });
const success = (fields = {}) => note({ kind: 'success', name: 'project.clone.completed', subject: 'repo-a', ...fields });
const step = (name, fields = {}) => note({ kind: 'progress', name: 'run.step.changed', subject: 'repo-a', facts: { step: name }, ...fields });

// a scratch workspace inside a scratch home; open(options) makes a hub on them
function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'event-cursor-1005-'));
  const home = path.join(dir, 'home');
  const root = path.join(home, 'ws');
  fs.mkdirSync(root, { recursive: true });
  const hubs = [];
  t.after(async () => {
    for (const hub of hubs) await hub.flush();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const open = (options = {}) => {
    const hub = createEventHub({ root, home, log: () => {}, ...options });
    hubs.push(hub);
    return hub;
  };
  return { dir, root, open };
}

async function save(hub, ...records) {
  records.forEach((record) => hub.receive(record));
  await hub.flush();
}

// what the owner reads of the shop, unless said otherwise
const read = (hub, cursor = null, { context = createOwnerContext(), projects = ['shop'], globalEvents = false } = {}) => (
  hub.readAfter(context, { projects, globalEvents }, cursor));
const ids = (items) => items.map(({ id }) => id);
const idsAfter = async (hub, cursor, options) => ids((await read(hub, cursor, options)).records);

const EVENTS = 'events.jsonl';
const WAITS = 'waits.jsonl';
const lineOf = (record) => `${JSON.stringify(record)}\n`;
const shopFile = (root, name) => path.join(root, 'events', 'projects', 'shop', name);
// lines as another process or an earlier hub left them
function addLines(root, name, ...lines) {
  fs.mkdirSync(path.dirname(shopFile(root, name)), { recursive: true });
  fs.appendFileSync(shopFile(root, name), lines.join(''));
}
// the last saved state of each record, from both files, by id
function savedById(root) {
  const lines = [EVENTS, WAITS].flatMap((name) => (fs.existsSync(shopFile(root, name)) ? fs.readFileSync(shopFile(root, name), 'utf8').split('\n') : []));
  return new Map(lines.filter(Boolean).map((line) => JSON.parse(line)).map((record) => [record.id, record]));
}
function positionsOf(root, records) {
  const saved = savedById(root);
  return records.map(({ id }) => saved.get(id).position);
}
function assertGrowing(positions) {
  positions.forEach((position, i) => {
    assert.equal(Number.isSafeInteger(position), true, `position ${i} is ${position}`);
    if (i) assert.equal(position > positions[i - 1], true, `position ${i} grows`);
  });
}

const stopClock = (t) => t.mock.timers.enable({ apis: ['Date'], now: NOW });
const EXPIRED = { records: [], skipped: 0, cursor: null, resync: 'expired' };
const MALFORMED = { ...EXPIRED, resync: 'malformed' };

// --- Identity ---

test('#1005 an event keeps its id and position in every read, after restarts and after its count and state change', async (t) => {
  const { open } = scratch(t);
  const first = failure();
  const hub = open();
  await save(hub, first);
  const answers = [await read(hub), await read(hub)];
  const second = open();
  await save(second, failure({ time: at(5) }));
  answers.push(await read(second));
  const third = open();
  await save(third, success({ time: at(9) }));
  answers.push(await read(third));
  const states = answers.map(({ records }) => records.find(({ id }) => id === first.id));
  assert.deepEqual(states.map((r) => [r.count, r.resolution.state]), [[1, 'open'], [1, 'open'], [2, 'open'], [2, 'resolved']]);
  assert.equal(Number.isSafeInteger(states[0].position), true);
  assert.deepEqual(states.map((r) => r.position), Array(4).fill(states[0].position));
});

// --- Position ---

test('#1005 the saved positions grow in the order of acceptance within a millisecond and when the clock moves back', async (t) => {
  const { root, open } = scratch(t);
  stopClock(t);
  const hub = open();
  const sent = [note(), wait(), note(), failure(), wait({ subject: 'repo-b' }), note()];
  sent.slice(0, 4).forEach((record) => hub.receive(record));
  t.mock.timers.setTime(NOW - HOUR);
  await save(hub, ...sent.slice(4));
  assertGrowing(positionsOf(root, sent));
  assert.deepEqual([...savedById(root).values()].map(({ schema }) => schema), Array(6).fill(1));
});

for (const way of ['flush', 'flushSync']) {
  test(`#1005 a restart with an earlier clock goes on above the saved positions (${way})`, async (t) => {
    const { root, open } = scratch(t);
    stopClock(t);
    const before = [note(), wait()];
    await save(open(), ...before);
    t.mock.timers.setTime(NOW - DAY);
    const hub = open();
    const after = [note(), wait({ subject: 'repo-b' }), note()];
    after.forEach((record) => hub.receive(record));
    await hub[way]();
    const last = note();
    hub.receive(last);
    await hub[way]();
    const all = [...before, ...after, last];
    assertGrowing(positionsOf(root, all));
    assert.deepEqual(await idsAfter(hub, null), ids(all));
  });
}

test('#1005 the record that counts what a full queue dropped has a position too', async (t) => {
  const hub = scratch(t).open();
  const sent = Array.from({ length: 1005 }, (_, i) => note({ name: `project.note${i}.added` }));
  await save(hub, ...sent); // one synchronous burst: no batch can start in between
  const { records } = await read(hub);
  const overflow = records.at(-1);
  assert.deepEqual([overflow.name, overflow.count], ['shared.queue.overflowed', 5]);
  assert.deepEqual(ids(records.slice(0, -1)), ids(sent.slice(0, 1000)));
  assertGrowing(records.map(({ position }) => position));
});

// --- Ordered read ---

test('#1005 the events and waits of interleaved runs are read in the order they happened', async (t) => {
  const { open } = scratch(t);
  stopClock(t);
  const one = { scope: runScope('run-1'), subject: 'run-1' };
  const two = { scope: runScope('run-2'), subject: 'run-2' };
  const sent = [step('plan', one), wait(one), step('plan', two), wait(two), success(one), step('build', one), success(two)];
  const hub = open();
  await save(hub, ...sent.slice(0, 4));
  await save(hub, ...sent.slice(4));
  for (const reader of [hub, open()]) {
    const { records, skipped, resync } = await read(reader);
    assert.deepEqual(ids(records), ids(sent));
    assert.deepEqual(records.filter(({ kind }) => kind === 'wait').map(({ resolution }) => resolution.state), ['ended', 'ended']);
    assert.deepEqual([skipped, resync], [0, null]);
  }
});

test('#1005 lines with no position are ordered by occurredAt, answered as saved and not rewritten', async (t) => {
  const { root, open } = scratch(t);
  const old = [note({ time: at(0) }), wait({ time: at(10) }), note({ time: at(20) }), wait({ subject: 'repo-b', time: at(30) })];
  const eventLines = lineOf(old[2]) + lineOf(old[0]);
  const waitLines = lineOf(old[1]) + lineOf(old[3]);
  addLines(root, EVENTS, eventLines);
  addLines(root, WAITS, waitLines);
  const hub = open();
  assert.deepEqual((await read(hub)).records, old);
  const next = note({ time: iso(NOW) });
  await save(hub, next);
  assert.deepEqual(await idsAfter(hub, null), ids([...old, next]));
  assert.equal(fs.readFileSync(shopFile(root, EVENTS), 'utf8').startsWith(eventLines), true);
  assert.equal(fs.readFileSync(shopFile(root, WAITS), 'utf8'), waitLines);
});

// --- Aggregation ---

test('#1005 one hundred equal failures between two transitions are one record, and both transitions stay', async (t) => {
  const hub = scratch(t).open();
  const before = step('plan');
  const failures = Array.from({ length: 100 }, (_, i) => failure({ time: at(i) }));
  const after = step('build');
  await save(hub, before, ...failures.slice(0, 50));
  await save(hub, ...failures.slice(50), after);
  const { records } = await read(hub);
  assert.deepEqual(records.map(({ id, count }) => [id, count]), [[before.id, 1], [failures[0].id, 100], [after.id, 1]]);
});

// --- Cursor ---

test('#1005 a cursor continues from the next event, also in a new hub', async (t) => {
  const { open } = scratch(t);
  const hub = open();
  await save(hub, note(), wait());
  const first = await read(hub);
  const idle = await read(hub, first.cursor);
  assert.deepEqual([idle.records, idle.skipped, idle.resync], [[], 0, null]);
  const next = [note(), wait({ subject: 'repo-b' }), note()];
  await save(hub, ...next);
  for (const cursor of [first.cursor, idle.cursor]) {
    assert.deepEqual(await idsAfter(hub, cursor), ids(next));
    assert.deepEqual(await idsAfter(open(), cursor), ids(next));
  }
  const last = await read(hub, idle.cursor);
  assert.deepEqual(await idsAfter(hub, last.cursor), []);
});

test('#1005 a read of what was never written creates no file, and its cursor continues with the first event', async (t) => {
  const { dir, open } = scratch(t);
  const hub = open();
  const before = fs.readdirSync(dir, { recursive: true });
  const empty = await read(hub, null, { globalEvents: true });
  assert.deepEqual([empty.records, empty.skipped, empty.resync], [[], 0, null]);
  assert.deepEqual(fs.readdirSync(dir, { recursive: true }), before);
  const first = note();
  await save(hub, first);
  assert.deepEqual(await idsAfter(hub, empty.cursor, { globalEvents: true }), [first.id]);
});

test('#1005 an occurrence that changed after the cursor comes again with the same id and position', async (t) => {
  const hub = scratch(t).open();
  const first = failure();
  await save(hub, first, note());
  const { records: [{ position }], cursor } = await read(hub);
  await save(hub, failure());
  const repeated = await read(hub, cursor);
  assert.deepEqual(repeated.records.map((r) => [r.id, r.position, r.count]), [[first.id, position, 2]]);
  const closing = success();
  await save(hub, closing);
  const closed = await read(hub, repeated.cursor);
  assert.deepEqual(closed.records.map((r) => [r.id, r.resolution.state]), [[first.id, 'resolved'], [closing.id, 'noted']]);
  assert.equal(closed.records[0].position, position);
});

test('#1005 an event whose write failed is answered after a later event was already read', async (t) => {
  const { root, open } = scratch(t);
  const hub = open();
  const first = note();
  await save(hub, first);
  // the disk refuses only new lines in waits.jsonl
  const { open: openFile } = fs.promises;
  const refusing = t.mock.method(fs.promises, 'open', async (file, flags, ...rest) => {
    if (path.resolve(String(file)) === shopFile(root, WAITS) && String(flags).startsWith('a')) throw Object.assign(new Error('refused'), { code: 'EACCES' });
    return openFile(file, flags, ...rest);
  });
  const late = wait();
  const later = note();
  await save(hub, late, later);
  const seen = await read(hub);
  refusing.mock.restore();
  assert.deepEqual(ids(seen.records), ids([first, later]));
  await hub.flush();
  assert.deepEqual(await idsAfter(hub, seen.cursor), [late.id]);
  assert.deepEqual(await idsAfter(hub, null), ids([first, late, later]));
});

test('#1005 an event of another hub on the folder is answered, also one with an earlier clock', async (t) => {
  const { open } = scratch(t);
  stopClock(t);
  const [mine, other] = [open(), open()];
  await save(other, note());
  t.mock.timers.setTime(NOW + HOUR);
  await save(mine, note());
  const { cursor } = await read(mine);
  t.mock.timers.setTime(NOW);
  const late = note();
  await save(other, late);
  assert.deepEqual(await idsAfter(mine, cursor), [late.id]);
});

test('#1005 a last line with no end is left for a later read', async (t) => {
  const { root, open } = scratch(t);
  const hub = open();
  const first = note();
  await save(hub, first);
  const start = await read(hub);
  const next = note();
  const text = JSON.stringify(next);
  let { cursor } = start;
  for (const part of [text.slice(0, 40), text.slice(40)]) {
    addLines(root, EVENTS, part);
    const answer = await read(hub, cursor);
    assert.deepEqual([answer.records, answer.skipped, answer.resync], [[], 0, null]);
    cursor = answer.cursor;
    const whole = await read(hub);
    assert.deepEqual([ids(whole.records), whole.skipped], [[first.id], 0]);
  }
  addLines(root, EVENTS, '\n');
  assert.deepEqual(await idsAfter(hub, cursor), [next.id]);
});

test('#1005 a line saved twice is one record, and the cursor knows which of the two was read', async (t) => {
  const { root, open } = scratch(t);
  const hub = open();
  const [first, second, third] = [note({ time: at(0) }), note({ time: at(1) }), note({ time: at(2) })];
  addLines(root, EVENTS, lineOf(first));
  const once = await read(hub);
  addLines(root, EVENTS, lineOf(second), lineOf(first));
  assert.equal((await idsAfter(hub, once.cursor)).includes(second.id), true, 'what is between the two lines is not lost');
  const twice = await read(hub);
  assert.deepEqual(ids(twice.records), ids([first, second]));
  addLines(root, EVENTS, lineOf(third));
  assert.deepEqual(await idsAfter(hub, twice.cursor), [third.id], 'nor repeated');
});

// --- What the cursor covers ---

test('#1005 a project new to the cursor is read from its start, and one not asked for leaves it', async (t) => {
  const hub = scratch(t).open();
  const [shop, blog, global] = [note(), note({ scope: BLOG }), note({ scope: NO_SCOPE })];
  await save(hub, shop, blog, global);
  const both = { projects: ['shop', 'blog'] };
  const first = await read(hub);
  assert.deepEqual(ids(first.records), [shop.id]);
  const second = await read(hub, first.cursor, both);
  assert.deepEqual(ids(second.records), [blog.id]);
  assert.deepEqual(await idsAfter(hub, second.cursor, { ...both, globalEvents: true }), [global.id]);
  const onlyBlog = await read(hub, second.cursor, { projects: ['blog'] });
  assert.deepEqual(onlyBlog.records, []);
  assert.deepEqual(await idsAfter(hub, onlyBlog.cursor, both), [shop.id]);
});

test('#1005 with no workspace the global events are those of the instance', async (t) => {
  const hub = scratch(t).open({ root: null, instanceId: 'desk-1' });
  const asked = { projects: [], globalEvents: true };
  const [first, next] = [note({ scope: NO_SCOPE }), note({ scope: NO_SCOPE })];
  await save(hub, first);
  const { records, cursor } = await read(hub, null, asked);
  assert.deepEqual(ids(records), [first.id]);
  await save(hub, next);
  assert.deepEqual(await idsAfter(hub, cursor, asked), [next.id]);
});

// --- Resync ---

test('#1005 a cursor older than a removed wait asks for a resync of all it covers', async (t) => {
  const { open } = scratch(t);
  stopClock(t);
  const hub = open();
  const both = { projects: ['blog', 'shop'] };
  const kept = [note(), note({ scope: BLOG })];
  await save(hub, ...kept);
  const { cursor } = await read(hub, null, both);
  t.mock.timers.setTime(NOW + DAY);
  await save(hub, wait({ time: iso(NOW + DAY) })); // the reader never sees it
  t.mock.timers.setTime(NOW + 40 * DAY);
  const last = note({ time: iso(NOW + 40 * DAY) });
  await save(hub, last);
  assert.deepEqual(await read(hub, cursor, both), EXPIRED);
  const again = await read(hub, null, both);
  assert.deepEqual([ids(again.records), again.resync], [ids([...kept, last]), null]);
  assert.deepEqual(await idsAfter(hub, again.cursor, both), []);
});

// waits last seen so many days ago, in this order in the file, then a retention 15 days after the cursor
async function afterRetention(t, ...days) {
  const { root, open } = scratch(t);
  stopClock(t);
  addLines(root, WAITS, ...days.map((ago, i) => {
    const time = iso(NOW - ago * DAY);
    const saved = wait({ subject: `repo-${i}`, time });
    return lineOf({ ...saved, time: { ...saved.time, recordedAt: time } });
  }));
  const hub = open();
  await save(hub, note());
  const { cursor } = await read(hub);
  t.mock.timers.setTime(NOW + 15 * DAY);
  const next = note({ time: iso(NOW + 15 * DAY) });
  await save(hub, next);
  assert.equal(await hub.oldestCursor('shop'), iso(NOW - 20 * DAY), 'the retention removed the old wait');
  return { hub, cursor, next };
}

test('#1005 a cursor whose last read wait was removed asks for a resync', async (t) => {
  const { hub, cursor } = await afterRetention(t, 1, 20);
  assert.deepEqual(await read(hub, cursor), EXPIRED);
});

test('#1005 a cursor whose last read lines are still there continues after the retention', async (t) => {
  const { hub, cursor, next } = await afterRetention(t, 20, 1);
  const { records, resync } = await read(hub, cursor);
  assert.deepEqual([ids(records), resync], [[next.id], null]);
});

test('#1005 a retention that another hub does during the read is noticed', async (t) => {
  const { root, open } = scratch(t);
  stopClock(t);
  const [hub, other] = [open(), open()];
  await save(other, note());
  const { cursor } = await read(hub);
  t.mock.timers.setTime(NOW + DAY);
  await save(other, wait({ time: iso(NOW + DAY) })); // the reader never sees it
  t.mock.timers.setTime(NOW + 40 * DAY);
  // it comes right after the first file that the read takes from the folder, whichever that is
  let removed = false;
  const removeAfter = (file) => {
    if (removed || path.dirname(path.resolve(String(file))) !== path.dirname(shopFile(root, WAITS))) return;
    removed = true;
    other.receive(note({ time: iso(NOW + 40 * DAY) }));
    other.flushSync();
  };
  const { readFileSync } = fs;
  const { readFile } = fs.promises;
  const readers = [
    t.mock.method(fs, 'readFileSync', (file, ...rest) => {
      try {
        return readFileSync(file, ...rest);
      } finally {
        removeAfter(file);
      }
    }),
    t.mock.method(fs.promises, 'readFile', async (file, ...rest) => {
      try {
        return await readFile(file, ...rest);
      } finally {
        removeAfter(file);
      }
    }),
  ];
  const answer = await read(hub, cursor);
  readers.forEach((reader) => reader.mock.restore());
  assert.equal(await hub.oldestCursor('shop'), iso(NOW + DAY), 'the wait was removed');
  assert.deepEqual(answer, EXPIRED);
});

test('#1005 a malformed cursor or one of an unknown version asks for a resync', async (t) => {
  const hub = scratch(t).open();
  const first = note();
  await save(hub, first);
  const { cursor } = await read(hub);
  const encoded = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const malformed = {
    text: 'not a cursor',
    cut: cursor.slice(0, Math.floor(cursor.length / 2)),
    null: encoded(null),
    list: encoded([]),
    'no entries': encoded({}),
    'unknown version': encoded({ v: 999, version: 999 }),
  };
  for (const [label, text] of Object.entries(malformed)) assert.deepEqual(await read(hub, text), MALFORMED, label);
  assert.deepEqual(await idsAfter(hub, null), [first.id]);
});

// --- Access ---

const LIMITED = { projects: ['blog'] };

test('#1005 a denied project answers as one that does not exist, the cursor included', async (t) => {
  const [busy, empty] = [scratch(t), scratch(t)];
  stopClock(t);
  const hub = busy.open();
  await save(hub, note(), wait(), note({ scope: NO_SCOPE }));
  addLines(busy.root, EVENTS, '{"cut":\n');
  const asked = { projects: ['shop', 'blog'], globalEvents: true };
  const owner = await read(hub, null, asked);
  assert.deepEqual([owner.records.length, owner.skipped], [3, 1], 'there is something to hide');
  const context = createCallerContext(LIMITED);
  for (const cursor of [null, owner.cursor]) { // also with a cursor that knows the project
    const denied = await read(hub, cursor, { ...asked, context });
    assert.deepEqual([denied.records, denied.skipped, denied.resync], [[], 0, null]);
    assert.deepEqual(denied, await read(empty.open(), cursor, { ...asked, context }));
  }
});

test('#1005 a denied project whose files cannot be read answers as one that does not exist', async (t) => {
  const [broken, empty] = [scratch(t), scratch(t)];
  stopClock(t);
  fs.mkdirSync(shopFile(broken.root, EVENTS), { recursive: true }); // a folder in the place of the file
  const hub = broken.open();
  await assert.rejects(read(hub), 'the owner gets the error');
  const asked = { context: createCallerContext(LIMITED) };
  assert.deepEqual(await read(hub, null, asked), await read(empty.open(), null, asked));
});

test('#1005 a revoked project shows nothing more, and its expired cursor causes no resync', async (t) => {
  const [busy, empty] = [scratch(t), scratch(t)];
  stopClock(t);
  const hub = busy.open();
  await save(hub, note(), wait());
  const context = createCallerContext({ projects: ['shop', 'blog'] });
  const asked = { projects: ['shop', 'blog'], context };
  const { records, cursor } = await read(hub, null, asked);
  assert.equal(records.length, 2);
  t.mock.timers.setTime(NOW + 40 * DAY);
  const ofBlog = note({ scope: BLOG });
  await save(hub, note(), ofBlog);
  assert.deepEqual(await read(hub, cursor, asked), EXPIRED);
  context.revokeProject('shop');
  const revoked = await read(hub, cursor, asked);
  assert.deepEqual([ids(revoked.records), revoked.skipped, revoked.resync], [[ofBlog.id], 0, null]);
  const other = empty.open();
  const onlyShop = { projects: ['shop'], context };
  assert.deepEqual(await read(hub, cursor, onlyShop), await read(other, cursor, onlyShop));
});

test('#1005 a sealed record leaves no trace in the answer or in the cursor', async (t) => {
  const [withSealed, without] = [scratch(t), scratch(t)];
  stopClock(t);
  const first = note({ time: at(0) });
  addLines(withSealed.root, EVENTS, lineOf(first), lineOf(note({ time: at(1), sealed: true })));
  addLines(withSealed.root, WAITS, lineOf(wait({ time: at(2), sealed: true })));
  addLines(without.root, EVENTS, lineOf(first));
  const hub = withSealed.open();
  const answer = await read(hub);
  assert.deepEqual(answer.records, [first]);
  assert.deepEqual(answer, await read(without.open()));
  const next = note({ time: at(3) });
  addLines(withSealed.root, EVENTS, lineOf(next));
  assert.deepEqual(await idsAfter(hub, answer.cursor), [next.id]);
});
