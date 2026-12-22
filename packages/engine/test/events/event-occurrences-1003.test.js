// #1003: repeated failures are one occurrence with a count, waits have a start and an end, and only waits expire.
// Acceptance tests written before the code. The seam is createEventHub (#1002, see event-hub-1002.test.js):
// - receive(record), flush(), flushSync() and the read functions, as they are
// - oldestCursor(projectId): new; the newest time.recordedAt among the waits that expired in the project's folder, or
//   null when none did. With no id (null), the folder of the events with no project: the global one, or the
//   instance's while no workspace is open. Here it is awaited, so it may be synchronous or not
// - the retention is notificationRetentionDays of <root>/settings.json
// Assumption: resolution.at is the closing event's time.occurredAt.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { performance } = require('node:perf_hooks');
const { setTimeout: sleep } = require('node:timers/promises'); // the real one, also in a test that mocks the timers
const { createEventHub } = require('../../domains/events');

const SECOND = 1000;
const HOUR = 3600 * SECOND;
const DAY = 24 * HOUR;
const NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const at = (seconds) => iso(NOW - HOUR + seconds * SECOND);
const daysAgo = (days) => iso(NOW - days * DAY);

const SHOP = { kind: 'project', projectId: 'shop', itemId: null, runId: null };
const BLOG = { ...SHOP, projectId: 'blog' };
const NO_SCOPE = { kind: 'global', projectId: null, itemId: null, runId: null };
let made = 0;

// a record of schema 1 as the recorder hands it over: by default, a failed clone of repo-a in its first attempt
function recordWith({ subject = 'repo-a', attempt = 'attempt-1', time = at(0), facts = { code: 'E_CLONE' }, kind = 'failure', ...fields } = {}) {
  made += 1;
  return {
    schema: 1,
    id: `evt_test_${made}`,
    kind,
    name: 'project.clone.failed',
    module: 'project',
    scope: SHOP,
    correlation: { id: attempt, subject, parentEventId: null, channel: null },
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
const waitWith = (fields = {}) => recordWith({ kind: 'wait', name: 'project.clone.waiting', facts: {}, ...fields });
const successWith = (fields = {}) => recordWith({ kind: 'success', name: 'project.clone.completed', facts: {}, ...fields });
const progressWith = (fields = {}) => recordWith({ kind: 'progress', name: 'project.clone.progressed', ...fields });

// each event that closes a failed or waiting project.clone
const CLOSERS = {
  success: { kind: 'success', name: 'project.clone.completed' },
  start: { kind: 'progress', name: 'project.clone.started' },
  skip: { kind: 'decision', name: 'project.clone.skipped' },
  removal: { kind: 'decision', name: 'project.folder.removed' },
};

// a scratch workspace inside a scratch home; open(options) makes a hub on them
function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'event-occurrences-1003-'));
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
  return { home, root, open };
}

async function save(hub, ...records) {
  records.forEach((record) => hub.receive(record));
  await hub.flush();
}

const shopFile = (root, name) => path.join(root, 'events', 'projects', 'shop', name);
const shop = async (hub) => (await hub.readProject('shop')).records;
const byId = async (hub, id) => (await shop(hub)).find((r) => r.id === id);
const failuresOf = async (hub) => (await shop(hub)).filter((r) => r.kind === 'failure');
const linesWith = (file, id) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '').split('\n').filter((line) => line.includes(`"${id}"`));
// the state, the count and the link of each record
const standing = (records) => records.map((r) => [r.id, r.resolution.state, r.count, r.resolution.previousId]);

// a file where the events folder goes: no write works until the folder is back
function blockDisk(root) {
  const events = path.join(root, 'events');
  if (fs.existsSync(events)) fs.renameSync(events, `${events}-away`);
  fs.writeFileSync(events, '');
}
function freeDisk(root) {
  const events = path.join(root, 'events');
  fs.rmSync(events);
  if (fs.existsSync(`${events}-away`)) fs.renameSync(`${events}-away`, events);
}

// --- Occurrences ---

test('#1003 one hundred repeats of a failure are one open record with count 100', async (t) => {
  const hub = scratch(t).open();
  const sent = Array.from({ length: 100 }, (_, i) => recordWith({ time: at(i) }));
  await save(hub, ...sent.slice(0, 50));
  await save(hub, ...sent.slice(50));
  const records = await shop(hub);
  assert.deepEqual(standing(records), [[sent[0].id, 'open', 100, null]]);
  assert.deepEqual([records[0].time.occurredAt, records[0].time.lastSeenAt], [at(0), at(99)]);
});

test('#1003 a repeat adds the count it arrives with', async (t) => {
  const hub = scratch(t).open();
  const first = recordWith({ count: 2 });
  await save(hub, first, recordWith({ count: 5 }));
  assert.deepEqual(standing(await shop(hub)), [[first.id, 'open', 7, null]]);
});

test('#1003 another cause, or facts that are equal once cleaned, are still a repeat', async (t) => {
  const hub = scratch(t).open();
  const first = recordWith({ cause: 'Failed at 10:00.', facts: { code: 'E_CLONE', url: 'https://example.com/a?sig=1' } });
  await save(hub, first, recordWith({ cause: 'Failed at 10:05.', facts: { code: 'E_CLONE', url: 'https://example.com/a?sig=2' } }));
  assert.deepEqual(standing(await shop(hub)), [[first.id, 'open', 2, null]]);
});

for (const [change, fields] of Object.entries({
  'another fact': { facts: { code: 'E_CLONE', tag: 'v2' } },
  'another code': { facts: { code: 'E_AUTH', tag: 'v1' } },
  'a new attempt': { facts: { code: 'E_CLONE', tag: 'v1' }, attempt: 'attempt-2' },
})) {
  test(`#1003 ${change} starts a new occurrence that supersedes the open one`, async (t) => {
    const hub = scratch(t).open();
    const old = { facts: { code: 'E_CLONE', tag: 'v1' } };
    const first = recordWith(old);
    const next = recordWith({ ...fields, time: at(10) });
    await save(hub, first, recordWith({ ...old, time: at(5) }));
    await save(hub, next);
    assert.deepEqual(standing(await shop(hub)), [[first.id, 'superseded', 2, null], [next.id, 'open', 1, first.id]]);
  });
}

test('#1003 a failure after a closed occurrence starts a new one that points to it', async (t) => {
  const hub = scratch(t).open();
  const first = recordWith();
  const next = recordWith({ time: at(20) });
  await save(hub, first);
  await save(hub, successWith({ time: at(10) }));
  await save(hub, next);
  assert.deepEqual(standing(await failuresOf(hub)), [[first.id, 'resolved', 1, null], [next.id, 'open', 1, first.id]]);
});

// --- Closing ---

for (const [way, closer] of Object.entries(CLOSERS)) {
  test(`#1003 a ${way} closes the open failure and ends the wait`, async (t) => {
    const hub = scratch(t).open();
    const failure = recordWith({ time: at(1) });
    const wait = waitWith({ time: at(2) });
    const closing = recordWith({ ...closer, facts: {}, time: at(30) });
    await save(hub, failure, wait);
    await save(hub, closing);
    const closed = { by: closing.id, at: at(30), previousId: null };
    assert.deepEqual((await byId(hub, failure.id)).resolution, { state: 'resolved', ...closed });
    const ended = await byId(hub, wait.id);
    assert.deepEqual(ended.resolution, { state: 'ended', ...closed });
    assert.equal(ended.time.occurredAt, at(2));
    assert.equal((await byId(hub, closing.id)).resolution.state, 'noted');
  });
}

test('#1003 a removal closes the failures of every action of the subject, a success only its own', async (t) => {
  const hub = scratch(t).open();
  const clone = recordWith();
  const install = recordWith({ name: 'project.install.failed' });
  const states = async () => [await byId(hub, clone.id), await byId(hub, install.id)].map((r) => r.resolution.state);
  await save(hub, clone, install);
  await save(hub, successWith());
  assert.deepEqual(await states(), ['resolved', 'open']);
  const again = recordWith();
  await save(hub, again);
  await save(hub, recordWith({ ...CLOSERS.removal, facts: {} }));
  assert.deepEqual(await states(), ['resolved', 'resolved']);
  assert.equal((await byId(hub, again.id)).resolution.state, 'resolved');
});

test('#1003 an event closes nothing of another subject or project', async (t) => {
  const hub = scratch(t).open();
  const other = recordWith({ subject: 'repo-b' });
  const blog = recordWith({ scope: BLOG });
  await save(hub, recordWith(), other, blog);
  const read = async () => [await byId(hub, other.id), (await hub.readProject('blog')).records];
  const before = await read();
  for (const closer of Object.values(CLOSERS)) {
    await save(hub, recordWith({ ...closer, facts: {} }), recordWith({ ...closer, facts: {}, subject: null }));
  }
  const after = await read();
  assert.deepEqual(after, before);
  assert.deepEqual([after[0].resolution.state, after[1].map((r) => r.resolution.state)], ['open', ['open']]);
  assert.equal((await failuresOf(hub)).filter((r) => r.resolution.state === 'resolved').length, 1);
});

// --- Waits ---

test('#1003 repeats of a wait keep one entry in waits.jsonl, and a wait after its end is a new one', async (t) => {
  const { root, open } = scratch(t);
  const hub = open();
  const first = waitWith({ time: at(0) });
  const later = waitWith({ time: at(40) });
  await save(hub, first, waitWith({ time: at(10) }));
  await save(hub, waitWith({ time: at(20) }));
  await save(hub, successWith({ time: at(30) }));
  await save(hub, later);
  const waits = (await shop(hub)).filter((r) => r.kind === 'wait');
  assert.deepEqual(
    waits.map((r) => [r.id, r.resolution.state, r.count, r.time.occurredAt, r.resolution.at]),
    [[first.id, 'ended', 3, at(0), at(30)], [later.id, 'open', 1, at(40), null]],
  );
  assert.equal(linesWith(shopFile(root, 'events.jsonl'), 'wait').length, 0);
});

// --- Progress ---

test('#1003 plain progress of an attempt is one record with the latest state', async (t) => {
  const hub = scratch(t).open();
  await save(hub, progressWith({ facts: { percent: 10 }, time: at(0) }), progressWith({ facts: { percent: 40 }, time: at(5) }));
  await save(hub, progressWith({ facts: { percent: 90 }, time: at(9) }));
  await save(hub, progressWith({ facts: { percent: 5 }, time: at(20), attempt: 'attempt-2' }));
  assert.deepEqual((await shop(hub)).map((r) => [r.correlation.id, r.evidence.facts.percent, r.time.lastSeenAt, r.resolution.state]), [
    ['attempt-1', 90, at(9), 'noted'],
    ['attempt-2', 5, at(20), 'noted'],
  ]);
});

test('#1003 each change of step stays an event of its own', async (t) => {
  const hub = scratch(t).open();
  const steps = ['plan', 'build', 'build', 'review'].map((step) => progressWith({ name: 'run.step.changed', facts: { step } }));
  await save(hub, ...steps);
  assert.deepEqual((await shop(hub)).map((r) => [r.id, r.count]), steps.map((r) => [r.id, 1]));
});

// --- Counts on disk ---

// the hub's batches with mocked timers: tick(ms) moves the clock, then the disk gets a moment
function clocked(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: NOW });
  return async (ms) => {
    t.mock.timers.tick(ms);
    await sleep(30);
  };
}
async function until(check) {
  const deadline = performance.now() + 10000;
  while (!check() && performance.now() < deadline) await sleep(20);
  return check();
}

test('#1003 a change of only the count is written at most once a minute', async (t) => {
  const { root, open } = scratch(t);
  const hub = open();
  const tick = clocked(t);
  const first = recordWith();
  const lines = () => linesWith(shopFile(root, 'events.jsonl'), first.id).length;
  hub.receive(first);
  await tick(100);
  assert.equal(await until(() => lines() === 1), true, 'a new occurrence is written in the next batch');
  for (let i = 1; i <= 5; i += 1) {
    hub.receive(recordWith({ time: at(i) }));
    await tick(10 * SECOND);
  }
  assert.equal(lines(), 1, 'no count is written in the first minute');
  for (let i = 6; i <= 10; i += 1) {
    hub.receive(recordWith({ time: at(i) }));
    await tick(10 * SECOND);
  }
  assert.equal(await until(() => lines() > 1), true, 'the counts are written after the minute');
  assert.equal(lines(), 2);
  await hub.flush();
  assert.deepEqual(standing(await shop(hub)), [[first.id, 'open', 11, null]]);
});

test('#1003 a change of state does not wait for the minute', async (t) => {
  const { root, open } = scratch(t);
  const hub = open();
  const tick = clocked(t);
  const first = recordWith();
  const text = () => linesWith(shopFile(root, 'events.jsonl'), first.id).join('\n');
  hub.receive(first);
  await tick(100);
  assert.equal(await until(() => text() !== ''), true);
  hub.receive(recordWith());
  await tick(100);
  hub.receive(successWith());
  await tick(100);
  assert.equal(await until(() => text().includes('"resolved"')), true);
  assert.deepEqual(standing(await failuresOf(hub)), [[first.id, 'resolved', 2, null]]);
});

for (const way of ['flush', 'flushSync']) {
  test(`#1003 ${way} writes the counts that wait for the minute`, async (t) => {
    const { root, open } = scratch(t);
    const hub = open();
    const tick = clocked(t);
    const first = recordWith();
    hub.receive(first);
    await tick(100);
    assert.equal(await until(() => linesWith(shopFile(root, 'events.jsonl'), first.id).length === 1), true);
    for (let i = 0; i < 4; i += 1) hub.receive(recordWith());
    await tick(100); // the batch that leaves them for later
    await hub[way]();
    assert.deepEqual(standing(await shop(hub)), [[first.id, 'open', 5, null]]);
  });
}

test('#1003 a failed write loses no count', async (t) => {
  const { root, open } = scratch(t);
  const hub = open();
  const first = recordWith();
  blockDisk(root);
  await save(hub, first, recordWith());
  await save(hub, recordWith());
  freeDisk(root);
  await hub.flush();
  assert.deepEqual(standing(await shop(hub)), [[first.id, 'open', 3, null]]);
  blockDisk(root);
  await save(hub, recordWith());
  hub.receive(recordWith());
  hub.flushSync();
  freeDisk(root);
  await hub.flush();
  assert.deepEqual(standing(await shop(hub)), [[first.id, 'open', 5, null]]);
});

test('#1003 an updated occurrence has a new recordedAt', async (t) => {
  const hub = scratch(t).open();
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const first = recordWith();
  await save(hub, first);
  assert.equal((await byId(hub, first.id)).time.recordedAt, iso(NOW));
  t.mock.timers.setTime(NOW + 5 * SECOND);
  await save(hub, recordWith());
  assert.equal((await byId(hub, first.id)).time.recordedAt, iso(NOW + 5 * SECOND));
});

// --- Restart ---

for (const way of ['flush', 'flushSync']) {
  test(`#1003 a new hub continues the open occurrences it finds, and closes them (${way})`, async (t) => {
    const { open } = scratch(t);
    const failure = recordWith();
    const wait = waitWith();
    await save(open(), failure, recordWith(), wait);
    const second = open();
    for (let i = 0; i < 3; i += 1) second.receive(recordWith({ time: at(10 + i) }));
    second.receive(waitWith({ time: at(15) }));
    await second[way]();
    assert.deepEqual(standing(await shop(second)), [[failure.id, 'open', 5, null], [wait.id, 'open', 2, null]]);
    const third = open();
    third.receive(successWith({ time: at(20) }));
    await third[way]();
    const closed = (await shop(third)).filter((r) => r.kind !== 'success');
    assert.deepEqual(standing(closed), [[failure.id, 'resolved', 5, null], [wait.id, 'ended', 2, null]]);
  });
}

test('#1003 changed facts after a restart supersede the saved occurrence', async (t) => {
  const { open } = scratch(t);
  const first = recordWith();
  const next = recordWith({ facts: { code: 'E_AUTH' } });
  await save(open(), first);
  const hub = open();
  await save(hub, next);
  assert.deepEqual(standing(await shop(hub)), [[first.id, 'superseded', 1, null], [next.id, 'open', 1, first.id]]);
});

test('#1003 receiving in a folder with saved occurrences does no disk work', async (t) => {
  const { root, open } = scratch(t);
  await save(open(), recordWith());
  const hub = open();
  const touched = [];
  const spies = [[fs, ['readFileSync', 'openSync', 'statSync', 'existsSync', 'readdirSync', 'createReadStream', 'readFile']], [fs.promises, ['readFile', 'open', 'stat', 'readdir']]]
    .flatMap(([from, methods]) => methods.map((method) => {
      const real = from[method];
      return t.mock.method(from, method, (...args) => {
        if (String(args[0]).startsWith(root)) touched.push(method);
        return real.apply(from, args);
      });
    }));
  hub.receive(recordWith());
  const during = [...touched];
  spies.forEach((spy) => spy.mock.restore());
  assert.deepEqual(during, []);
  await hub.flush();
  assert.deepEqual((await shop(hub)).map((r) => r.count), [2]);
});

// --- Full queue (synchronous bursts: no batch can start in between) ---

test('#1003 a full queue never joins two occurrences', async (t) => {
  const hub = scratch(t).open();
  const a = recordWith({ subject: 'repo-a' });
  const b = recordWith({ subject: 'repo-b' });
  const retried = recordWith({ subject: 'repo-b', attempt: 'attempt-2' });
  [a, b, retried].forEach((record) => hub.receive(record));
  for (let i = 0; i < 1500; i += 1) hub.receive(recordWith({ subject: null }));
  await save(hub, recordWith({ subject: 'repo-a' }), recordWith({ subject: 'repo-b', attempt: 'attempt-2' }));
  const records = await shop(hub);
  assert.deepEqual(standing(records.filter((r) => r.correlation.subject)), [
    [a.id, 'open', 2, null],
    [b.id, 'superseded', 1, null],
    [retried.id, 'open', 2, b.id],
  ]);
  assert.equal(records.filter((r) => !r.correlation.subject).reduce((sum, r) => sum + r.count, 0), 1500);
});

test('#1003 evidence dropped by a full queue does not count as changed facts', async (t) => {
  const { open } = scratch(t);
  const hub = open();
  for (let i = 0; i < 200; i += 1) hub.receive(recordWith({ subject: null, facts: { i } })); // all that keep evidence
  const first = recordWith();
  await save(hub, first, recordWith());
  const saved = await byId(hub, first.id);
  assert.deepEqual([saved.evidence.facts, saved.evidence.truncated], [{}, true], 'the sample lost its evidence');
  await save(hub, recordWith());
  const restarted = open();
  await save(restarted, recordWith());
  const records = (await shop(restarted)).filter((r) => r.correlation.subject);
  assert.deepEqual(standing(records), [[first.id, 'open', 4, null]]);
});

// --- Retention ---

const lineOf = (record) => `${JSON.stringify(record)}\n`;
// a saved wait: seen last at `seen`, ended at `end` when it has one
function savedWait({ start, seen = start, end = null, recorded = end || seen, ...fields }) {
  const wait = waitWith({ subject: `repo-${made}`, ...fields });
  return {
    ...wait,
    time: { occurredAt: start, recordedAt: recorded, lastSeenAt: seen },
    resolution: { ...wait.resolution, state: end ? 'ended' : 'open', by: end && 'evt_closing', at: end },
  };
}
const setRetention = (root, days) => fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({ notificationRetentionDays: days }));
// files as an earlier hub left them
function saveFiles(folder, files) {
  fs.mkdirSync(folder, { recursive: true });
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), content);
}
const shopFolder = (root) => path.dirname(shopFile(root, 'x'));
// an event that closes nothing, for the folder's next write
const note = (fields = {}) => recordWith({ kind: 'decision', name: 'project.note.added', subject: null, facts: {}, ...fields });

test('#1003 waits past 30 days leave with all their lines, and every other byte stays', async (t) => {
  const { root, open } = scratch(t);
  const ended = savedWait({ start: daysAgo(41), end: daysAgo(40) });
  const abandoned = savedWait({ start: daysAgo(50), seen: daysAgo(35) });
  const endedLately = savedWait({ start: daysAgo(40), end: daysAgo(2) });
  const seenLately = savedWait({ start: daysAgo(40), seen: daysAgo(1) });
  const kept = [
    lineOf({ ...endedLately, resolution: { ...endedLately.resolution, state: 'open', by: null, at: null } }),
    Buffer.from([0x7b, 0xff, 0xfe, 0x0a]), // damaged, and not even text
    lineOf(endedLately),
    '{"schema":1,"id":"evt_cut\n',
    ` ${lineOf(seenLately)}`,
  ].map((part) => Buffer.from(part));
  const before = Buffer.concat([
    Buffer.from(lineOf({ ...ended, resolution: { ...ended.resolution, state: 'open', by: null, at: null } })),
    kept[0], kept[1],
    Buffer.from(lineOf(abandoned)),
    kept[2], kept[3],
    Buffer.from(lineOf(ended)),
    kept[4],
  ]);
  const oldFailure = lineOf(recordWith({ time: daysAgo(400) }));
  saveFiles(shopFolder(root), { 'waits.jsonl': before, 'events.jsonl': oldFailure });
  const hub = open();
  await save(hub, note());
  assert.equal(fs.readFileSync(shopFile(root, 'waits.jsonl')).toString('latin1'), Buffer.concat(kept).toString('latin1'));
  assert.equal(fs.readFileSync(shopFile(root, 'events.jsonl'), 'utf8').startsWith(oldFailure), true);
});

test('#1003 the retention is the one of the workspace settings', async (t) => {
  const { root, open } = scratch(t);
  setRetention(root, 7);
  const old = savedWait({ start: daysAgo(10) });
  const recent = savedWait({ start: daysAgo(5) });
  saveFiles(shopFolder(root), { 'waits.jsonl': lineOf(old) + lineOf(recent) });
  await save(open(), note());
  assert.equal(fs.readFileSync(shopFile(root, 'waits.jsonl'), 'utf8'), lineOf(recent));
});

test('#1003 a retention of 0 keeps every wait', async (t) => {
  const { root, open } = scratch(t);
  setRetention(root, 0);
  const files = { 'waits.jsonl': lineOf(savedWait({ start: daysAgo(900) })), 'events.jsonl': lineOf(recordWith({ time: daysAgo(900) })) };
  saveFiles(shopFolder(root), files);
  const hub = open();
  await save(hub, note());
  assert.equal(fs.readFileSync(shopFile(root, 'waits.jsonl'), 'utf8'), files['waits.jsonl']);
  assert.equal(fs.readFileSync(shopFile(root, 'events.jsonl'), 'utf8').startsWith(files['events.jsonl']), true);
  assert.equal(await hub.oldestCursor('shop'), null);
});

test('#1003 with no workspace waits expire after 30 days', async (t) => {
  const { home, open } = scratch(t);
  const folder = path.join(home, '.craftorio', 'events', 'desk-1');
  const old = savedWait({ start: daysAgo(31), scope: NO_SCOPE });
  const recent = savedWait({ start: daysAgo(29), scope: NO_SCOPE });
  saveFiles(folder, { 'waits.jsonl': lineOf(old) + lineOf(recent) });
  const hub = open({ root: null, instanceId: 'desk-1' });
  await save(hub, note({ scope: NO_SCOPE }));
  assert.equal(fs.readFileSync(path.join(folder, 'waits.jsonl'), 'utf8'), lineOf(recent));
  assert.equal(await hub.oldestCursor(null), old.time.recordedAt);
});

test('#1003 waits are checked at most once a day', async (t) => {
  const { root, open } = scratch(t);
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const recent = savedWait({ start: daysAgo(1) });
  const old = savedWait({ start: daysAgo(60) });
  saveFiles(shopFolder(root), { 'waits.jsonl': lineOf(recent) });
  const hub = open();
  await save(hub, note());
  fs.appendFileSync(shopFile(root, 'waits.jsonl'), lineOf(old));
  t.mock.timers.setTime(NOW + 23 * HOUR);
  await save(hub, note());
  assert.equal(fs.readFileSync(shopFile(root, 'waits.jsonl'), 'utf8'), lineOf(recent) + lineOf(old));
  t.mock.timers.setTime(NOW + 25 * HOUR);
  await save(hub, note());
  assert.equal(fs.readFileSync(shopFile(root, 'waits.jsonl'), 'utf8'), lineOf(recent));
});

test('#1003 a line another process adds during the check is kept, and the waits leave at the next one', async (t) => {
  const { root, open } = scratch(t);
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const file = shopFile(root, 'waits.jsonl');
  const old = lineOf(savedWait({ start: daysAgo(60) }));
  saveFiles(shopFolder(root), { 'waits.jsonl': old });
  // after each read of the file, the other process adds a line
  let added = '';
  const addLine = (read) => {
    if (path.resolve(String(read)) !== file) return;
    const line = lineOf(savedWait({ start: daysAgo(1) }));
    fs.appendFileSync(file, line);
    added += line;
  };
  const { readFileSync } = fs;
  const { readFile } = fs.promises;
  const spies = [
    t.mock.method(fs, 'readFileSync', (...args) => {
      const content = readFileSync(...args);
      addLine(args[0]);
      return content;
    }),
    t.mock.method(fs.promises, 'readFile', async (...args) => {
      const content = await readFile(...args);
      addLine(args[0]);
      return content;
    }),
  ];
  const hub = open();
  await save(hub, note());
  spies.forEach((spy) => spy.mock.restore());
  assert.equal(added !== '', true, 'the file was read');
  assert.equal(fs.readFileSync(file, 'utf8'), old + added);
  t.mock.timers.setTime(NOW + 25 * HOUR);
  await save(hub, note());
  assert.equal(fs.readFileSync(file, 'utf8'), added);
});

// --- Oldest valid cursor ---

test('#1003 the oldest valid cursor is the newest recordedAt of the expired waits, and never moves back', async (t) => {
  const { root, open } = scratch(t);
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const newest = savedWait({ start: daysAgo(60), end: daysAgo(40) });
  const older = savedWait({ start: daysAgo(70), end: daysAgo(50) });
  const oldest = savedWait({ start: daysAgo(90), end: daysAgo(80) });
  const recent = savedWait({ start: daysAgo(1) });
  saveFiles(shopFolder(root), { 'waits.jsonl': [newest, older, recent].map(lineOf).join('') });
  const hub = open();
  assert.equal(await hub.oldestCursor('shop'), null);
  await save(hub, note());
  assert.equal(await hub.oldestCursor('shop'), daysAgo(40));
  assert.equal(await hub.oldestCursor('blog'), null);
  assert.equal(await hub.oldestCursor(null), null);
  fs.appendFileSync(shopFile(root, 'waits.jsonl'), lineOf(oldest));
  t.mock.timers.setTime(NOW + 25 * HOUR);
  await save(hub, note());
  assert.equal(fs.readFileSync(shopFile(root, 'waits.jsonl'), 'utf8'), lineOf(recent));
  assert.equal(await open().oldestCursor('shop'), daysAgo(40), 'saved for the next hub');
});
