// #1002: the event hub at its edges (packages/engine/domains/events/event-hub.js): links and paths in less usual
// forms, what is joined around a failed write, one file that fails beside one that works, a record saved twice, and the
// lengths the recorder cuts a text at.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { performance } = require('node:perf_hooks');
const { connectHub, recordEvent } = require('@craftorio/shared/event-record');
const { createEventHub } = require('../../domains/events');

const NO_SCOPE = { kind: 'global', projectId: null, itemId: null, runId: null };
const SHOP = { kind: 'project', projectId: 'shop', itemId: null, runId: null };
let made = 0;

// a record of schema 1, as the recorder hands it over
function recordWith(fields) {
  made += 1;
  const now = new Date().toISOString();
  return {
    schema: 1,
    id: `evt_test_${made}`,
    kind: 'failure',
    name: 'project.clone.failed',
    module: 'project',
    scope: NO_SCOPE,
    correlation: { id: null, subject: null, parentEventId: null, channel: null },
    time: { occurredAt: now, recordedAt: null, lastSeenAt: now },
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

function scratch(t, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'event-hub-internals-1002-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const logged = [];
  return { root, logged, hub: createEventHub({ root, home: '/home/ana', platform: 'linux', log: (text) => { logged.push(text); }, ...options }) };
}

// the causes as saved in a project's history, or in the global one
async function savedCauses(hub, causes, scope = SHOP) {
  for (const cause of causes) hub.receive(recordWith({ cause, scope }));
  await hub.flush();
  const { records } = scope.projectId ? await hub.readProject(scope.projectId) : await hub.readGlobal();
  return records.map((r) => r.cause);
}

test('#1002 a link with an unusual password or neighbour keeps only host, port and path', async (t) => {
  const cases = {
    'https://ana:pa/ss@example.com/x': 'https://example.com/x',
    'https://ana:p/a?s#s@example.com/x': 'https://example.com/x',
    'https://ana@corp.com:pass@example.com/x': 'https://example.com/x',
    'https://a.com/x,https://ana:pass@b.com/y': 'https://a.com/x,https://b.com/y',
    'https://a.com/login?next=https://b.com/c?t=1 end': 'https://a.com/login end',
    '{"url":"https://a.com/x?t=1","code":5}': '{"url":"https://a.com/x","code":5}',
  };
  assert.deepEqual(await savedCauses(scratch(t).hub, Object.keys(cases)), Object.values(cases));
});

test('#1002 a link with no credentials stays as it is', async (t) => {
  const links = ['https://medium.com/@ana/post', 'http://localhost:3000/a', 'http://[::1]:80/@x', 'https://example.com/a:b@c'];
  assert.deepEqual(await savedCauses(scratch(t).hub, links), links);
});

test('#1002 a home folder with a space is found encoded in a link, and at the end of a sentence', async (t) => {
  const { hub } = scratch(t, { home: 'C:\\Users\\Ana Lú', platform: 'win32' });
  const causes = ['file:///C:/Users/Ana%20L%C3%BA/a', 'file:///c%3A/Users/Ana%20L%C3%BA/a', 'no C:\\Users\\Ana Lú.', 'no C:\\Users\\Ana Lúcia'];
  assert.deepEqual(await savedCauses(hub, causes), ['file:///~/a', 'file:///~/a', 'no ~.', 'no C:\\Users\\Ana Lúcia']);
});

test('#1002 a Windows home is found as Git Bash, WSL and Cygwin write it', async (t) => {
  const { hub } = scratch(t, { home: 'C:\\Users\\Ana', platform: 'win32' });
  const causes = ['at /c/Users/Ana/a', 'at /mnt/c/Users/ana/a', 'at /cygdrive/c/Users/Ana', 'at /c/Users/Anabela/a', 'at /d/Users/Ana/a'];
  assert.deepEqual(await savedCauses(hub, causes), ['at ~/a', 'at ~/a', 'at ~', 'at /c/Users/Anabela/a', 'at /d/Users/Ana/a']);
});

test('#1002 a folder name with a space inside the workspace leaves nothing behind', async (t) => {
  const { root, hub } = scratch(t);
  const causes = [`open '${root}/repos/my shop' failed`, `open ${root}/repos/my shop/app.js failed`, `open "${root}"/repos/shop failed`, `open ${root}-old/a`];
  assert.deepEqual(await savedCauses(hub,causes, NO_SCOPE), [
    "open '<workspace>' failed",
    'open <workspace> failed',
    'open "<workspace> failed',
    `open ${root}-old/a`,
  ]);
});

test('#1002 long texts with no space are cleaned in little time', async (t) => {
  const { hub } = scratch(t);
  const texts = ['a'.repeat(4000), '://'.repeat(1300), '/'.repeat(4000), `https://${'a:'.repeat(1900)}`, '"'.repeat(4000)];
  const start = performance.now();
  for (const log of texts) hub.receive(recordWith({ evidence: { facts: { log }, refs: [], truncated: true, redacted: false } }));
  assert.equal(performance.now() - start < 1000, true);
  await hub.flush();
  assert.equal((await hub.readGlobal()).records.length, texts.length);
});

test('#1002 a file that fails does not keep the others from being written, nor is it logged again', async (t) => {
  const { root, logged, hub } = scratch(t);
  fs.mkdirSync(path.join(root, 'events', 'projects'), { recursive: true });
  fs.writeFileSync(path.join(root, 'events', 'projects', 'shop'), ''); // a file in the place of its folder
  for (let i = 0; i < 2; i += 1) {
    hub.receive(recordWith({ scope: SHOP }));
    hub.receive(recordWith({}));
    await hub.flush();
  }
  assert.equal((await hub.readGlobal()).records.length, 2);
  assert.equal(logged.length, 1);
  fs.rmSync(path.join(root, 'events', 'projects', 'shop'));
  await hub.flush();
  assert.equal((await hub.readProject('shop')).records.length, 2);
});

test('#1002 events received while a full queue is being written lose no count', async (t) => {
  const { hub } = scratch(t);
  for (let i = 0; i < 1000; i += 1) hub.receive(recordWith({ name: `project.clone.n${i}`, scope: SHOP }));
  const batch = hub.flush();
  await Promise.resolve(); // the batch has started: its records take no repeats
  for (let i = 0; i < 1000; i += 1) hub.receive(recordWith({ name: `project.clone.n${i}`, scope: SHOP }));
  await batch;
  await hub.flush();
  assert.equal((await hub.readProject('shop')).records.reduce((sum, r) => sum + r.count, 0), 2000);
});

test('#1002 batches that keep failing leave one overflow record per folder', async (t) => {
  const { hub } = scratch(t);
  const open = t.mock.method(fs.promises, 'open', async () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); });
  for (let i = 0; i < 1000; i += 1) hub.receive(recordWith({ name: `project.clone.n${i}`, scope: SHOP }));
  for (let i = 0; i < 5; i += 1) {
    const batch = hub.flush();
    await Promise.resolve(); // the batch has started
    hub.receive(recordWith({ name: 'project.clone.more', scope: SHOP }));
    await batch;
  }
  open.mock.restore();
  await hub.flush();
  const { records } = await hub.readProject('shop');
  assert.deepEqual(records.filter((r) => r.name === 'shared.queue.overflowed').map((r) => r.count), [5]);
  assert.equal(records.length, 1001);
});

test('#1002 a repeat that comes after a failed batch joins its record again', async (t) => {
  const { hub } = scratch(t);
  const open = t.mock.method(fs.promises, 'open', async () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); });
  for (let i = 0; i < 1000; i += 1) hub.receive(recordWith({ name: `project.clone.n${i}`, scope: SHOP }));
  const batch = hub.flush();
  await Promise.resolve(); // the batch has started
  hub.receive(recordWith({ name: 'project.clone.n0', scope: SHOP })); // no record takes it now: counted apart
  await batch;
  hub.receive(recordWith({ name: 'project.clone.n0', scope: SHOP }));
  open.mock.restore();
  await hub.flush();
  const { records } = await hub.readProject('shop');
  assert.equal(records.find((r) => r.name === 'project.clone.n0').count, 2);
});

test('#1002 flushes asked for before a batch starts share that batch', async (t) => {
  const { hub } = scratch(t);
  hub.receive(recordWith({}));
  const first = hub.flush();
  await Promise.resolve(); // the first batch has started
  hub.receive(recordWith({}));
  const second = hub.flush();
  assert.notEqual(second, first);
  assert.equal(hub.flush(), second);
  await second;
  assert.equal((await hub.readGlobal()).records.length, 2);
});

for (const way of ['flush', 'flushSync']) {
  test(`#1002 ${way}: records saved before the disk filled up are not counted twice`, async (t) => {
    const { root, hub } = scratch(t);
    const records = Array.from({ length: 1000 }, () => recordWith({ scope: SHOP }));
    // the disk takes 600 lines and a part of the next one
    const taken = (bytes) => {
      let end = 0;
      for (let i = 0; i < 600; i += 1) end = bytes.indexOf(10, end) + 1;
      return end + 20;
    };
    const { open } = fs.promises;
    const { writeSync } = fs;
    const full = way === 'flush'
      ? t.mock.method(fs.promises, 'open', async (...args) => {
        const handle = await open(...args);
        const write = handle.write.bind(handle);
        handle.write = (bytes) => write(bytes, 0, taken(bytes));
        return handle;
      })
      : t.mock.method(fs, 'writeSync', (fd, bytes) => writeSync(fd, bytes, 0, taken(bytes)));
    records.forEach((record) => hub.receive(record));
    await hub[way]();
    full.mock.restore();
    assert.equal(fs.readFileSync(path.join(root, 'events', 'projects', 'shop', 'events.jsonl'), 'utf8').split('\n').length, 601);
    for (let i = 0; i < 700; i += 1) hub.receive(recordWith({ scope: SHOP })); // full again: the repeats are joined
    await hub.flush();
    const saved = await hub.readProject('shop');
    assert.deepEqual([saved.records.reduce((sum, r) => sum + r.count, 0), saved.skipped], [1700, 1]);
  });
}

test('#1002 projects with no folder of their own are never joined', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'event-hub-internals-1002-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const { hub } = scratch(t, { root: null, instanceId: 'app-1', home });
  for (let i = 0; i < 1002; i += 1) {
    const projectId = i % 2 ? 'blog' : 'shop';
    hub.receive(recordWith({ cause: `from ${i % 2}`, scope: { ...SHOP, projectId } }));
  }
  await hub.flush();
  const { records } = await hub.readInstance();
  assert.deepEqual(records.map((r) => [r.cause, r.count, r.scope]), [['from 0', 501, NO_SCOPE], ['from 1', 501, NO_SCOPE]]);
});

test('#1002 the hub knows each length the recorder cuts a text at', async (t) => {
  const { hub } = scratch(t);
  const received = [];
  t.after(() => connectHub(null));
  connectHub((record) => {
    received.push(record);
    hub.receive(record);
  });
  const long = `cut ${'x'.repeat(20000)}`;
  // the more texts, the shorter the recorder cuts each one
  for (const texts of [1, 10, 50]) {
    const facts = Object.fromEntries(Array.from({ length: texts }, (_, i) => [`text${i}`, long]));
    recordEvent({ name: 'project.clone.failed', module: 'project', cause: long, evidence: { facts } });
  }
  assert.deepEqual(received.map((r) => [r.cause.length, r.evidence.facts.text0.length]), [[2000, 4000], [2000, 1000], [2000, 200]]);
  await hub.flush();
  const { records } = await hub.readGlobal();
  assert.deepEqual(records.map((r) => [r.cause, r.evidence.facts.text0]), Array(3).fill(['cut ', 'cut ']));
});

test('#1002 waits with no room are counted with the other events of their folder', async (t) => {
  const { hub } = scratch(t);
  for (let i = 0; i < 1000; i += 1) hub.receive(recordWith({ name: `project.clone.n${i}`, scope: SHOP }));
  hub.receive(recordWith({ name: 'project.clone.more', scope: SHOP }));
  hub.receive(recordWith({ name: 'project.clone.waiting', kind: 'wait', scope: SHOP }));
  await hub.flush();
  const rest = (await hub.readProject('shop')).records.filter((r) => r.name === 'shared.queue.overflowed');
  assert.deepEqual(rest.map((r) => [r.count, r.scope]), [[2, SHOP]]);
});

test('#1002 a record saved twice is read once, as last written', async (t) => {
  const { root, hub } = scratch(t);
  const record = recordWith({});
  fs.mkdirSync(path.join(root, 'events', 'global'), { recursive: true });
  fs.writeFileSync(path.join(root, 'events', 'global', 'events.jsonl'), `${JSON.stringify(record)}\n${JSON.stringify({ ...record, count: 3 })}\nnull\n`);
  const { records, skipped } = await hub.readGlobal();
  assert.deepEqual([records.map((r) => r.count), skipped], [[3], 1]);
});

test('#1002 the record received is not changed', (t) => {
  const { hub } = scratch(t);
  const record = recordWith({ cause: 'at /home/ana/x', evidence: { facts: { token: 'x' }, refs: [], truncated: false, redacted: false } });
  const before = JSON.stringify(record);
  hub.receive(record);
  hub.flushSync();
  assert.equal(JSON.stringify(record), before);
});
