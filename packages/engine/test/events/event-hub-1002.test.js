// #1002: the event hub keeps the recorded events on disk, clean and apart by project. The seam is one export of the
// events entry, createEventHub({ root, instanceId, home, platform, log }):
// - root: the workspace folder, or null before one is open; instanceId: names the folder used without a workspace
// - home: the user's home folder (default os.homedir()); platform: default process.platform
// - log(text): one line for the app log (default: the console)
// Creating a hub touches no disk. It answers closures, so `connectHub(hub.receive)` works:
// - receive(record): accepts a record of packages/shared/event-record.js; returns nothing
// - flush(): a promise, resolved when all that was accepted is written or has failed; flushSync(): the same, at once
// - readProject(projectId), readGlobal(), readInstance(): { records, skipped }, skipped: the damaged lines.
//   Here they are awaited, so they may be synchronous or not
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { performance } = require('node:perf_hooks');
const { setTimeout: sleep } = require('node:timers/promises');
const { BASELINE } = require('../../engine/redact-baseline');

const ENTRY = '../../domains/events';
const RECORDER = '@craftorio/shared/event-record';
const QUEUE_LIMIT = 1000;
const EVIDENCE_KEPT = 200;
const MARK = 'q7Zk'.repeat(5); // the secret part of every sample
const NO_SCOPE = { kind: 'global', projectId: null, itemId: null, runId: null };

const CLONE = { kind: 'failure', name: 'project.clone.failed', module: 'project' };
const of = (projectId) => ({ kind: 'project', projectId, itemId: null, runId: null });
const names = (read) => read.records.map((r) => r.name);
const counted = (records) => records.reduce((sum, r) => sum + r.count, 0);

// a recorder with an empty queue and no hub (the module keeps both)
function freshRecorder() {
  delete require.cache[require.resolve(RECORDER)];
  return require(RECORDER);
}

// A scratch home with the workspace inside it, as most owners have it. open(options) makes a hub on them,
// with its own recorder connected
function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'event-hub-1002-'));
  const home = path.join(dir, 'home');
  const root = path.join(home, 'ws');
  fs.mkdirSync(root, { recursive: true });
  const hubs = [];
  t.after(async () => {
    for (const hub of hubs) await hub.flush();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const logged = [];
  function open(options = {}) {
    const hub = require(ENTRY).createEventHub({ root, instanceId: null, home, log: (text) => { logged.push(String(text)); }, ...options });
    hubs.push(hub);
    const recorder = freshRecorder();
    recorder.connectHub(hub.receive);
    return { hub, record: recorder.recordEvent, recorder };
  }
  return { dir, home, root, logged, open };
}

// the record the recorder makes of an event
function recordOf(event) {
  const recorder = freshRecorder();
  let made;
  recorder.connectHub((record) => { made = record; });
  recorder.recordEvent(event);
  return made;
}

// every file under a folder, as paths relative to it with `/`
const filesIn = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile())
  .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
  .sort();

const savedText = (dir) => filesIn(dir).map((file) => fs.readFileSync(path.join(dir, file), 'utf8')).join('\n');

const projectFile = (root, projectId, name = 'events.jsonl') => path.join(root, 'events', 'projects', projectId, name);

// a file where the events folder goes: no write works until it is removed
const blockDisk = (root) => {
  fs.rmSync(path.join(root, 'events'), { recursive: true, force: true });
  fs.writeFileSync(path.join(root, 'events'), '');
};
const freeDisk = (root) => fs.rmSync(path.join(root, 'events'));

// --- Store ---

test('#1002 two projects and the global history stay apart', async (t) => {
  const { root, open } = scratch(t);
  const { hub, record } = open();
  record({ ...CLONE, name: 'project.clone.shop', scope: of('shop') });
  record({ ...CLONE, name: 'project.clone.blog', scope: of('blog') });
  record({ ...CLONE, name: 'project.clone.global' });
  await hub.flush();
  assert.deepEqual(names(await hub.readProject('shop')), ['project.clone.shop']);
  assert.deepEqual(names(await hub.readProject('blog')), ['project.clone.blog']);
  assert.deepEqual(names(await hub.readGlobal()), ['project.clone.global']);
  assert.deepEqual(filesIn(root), [
    'events/global/events.jsonl',
    'events/projects/blog/events.jsonl',
    'events/projects/shop/events.jsonl',
  ]);
});

test('#1002 the project id chooses the history when scope.kind contradicts it', async (t) => {
  const { hub, record } = scratch(t).open();
  record({ ...CLONE, name: 'project.clone.one', scope: { kind: 'global', projectId: 'shop' } });
  record({ ...CLONE, name: 'project.clone.two', scope: { kind: 'project', projectId: null, itemId: 'item-9', runId: 'run-9' } });
  await hub.flush();
  assert.deepEqual(names(await hub.readProject('shop')), ['project.clone.one']);
  const global = await hub.readGlobal();
  assert.deepEqual(names(global), ['project.clone.two']);
  assert.deepEqual(global.records[0].scope, NO_SCOPE);
});

test('#1002 waits have a file of their own and are read with the other events', async (t) => {
  const { root, open } = scratch(t);
  const { hub, record } = open();
  record({ ...CLONE, kind: 'wait', name: 'project.clone.waiting', scope: of('shop') });
  record({ ...CLONE, kind: 'success', name: 'project.clone.completed', scope: of('shop') });
  await hub.flush();
  const inFile = (name) => fs.readFileSync(projectFile(root, 'shop', name), 'utf8').trim().split('\n').map((l) => JSON.parse(l).name);
  assert.deepEqual(inFile('waits.jsonl'), ['project.clone.waiting']);
  assert.deepEqual(inFile('events.jsonl'), ['project.clone.completed']);
  assert.deepEqual(names(await hub.readProject('shop')).sort(), ['project.clone.completed', 'project.clone.waiting']);
});

test('#1002 reading what was never written is empty and creates nothing', async (t) => {
  const { dir, open } = scratch(t);
  const { hub } = open();
  const before = fs.readdirSync(dir, { recursive: true }).length;
  for (const read of [await hub.readProject('shop'), await hub.readGlobal()]) assert.deepEqual(read, { records: [], skipped: 0 });
  assert.equal(fs.readdirSync(dir, { recursive: true }).length, before);
});

test('#1002 an unsafe project id builds no path: its event is kept as global, without the id', async (t) => {
  const unsafe = ['../shop', '../../escape', '..', '.', 'a/b', 'a\\b', '/escape', 'C:\\escape'];
  const { dir, open } = scratch(t);
  const { hub, record } = open();
  for (const projectId of unsafe) record({ ...CLONE, scope: { kind: 'project', projectId, itemId: 'item-9', runId: 'run-9' } });
  await hub.flush();
  assert.deepEqual(filesIn(dir), ['home/ws/events/global/events.jsonl']);
  const { records } = await hub.readGlobal();
  assert.equal(counted(records), unsafe.length);
  for (const r of records) assert.deepEqual(r.scope, NO_SCOPE);
});

test('#1002 reading an unsafe project id never reaches another folder', async (t) => {
  const { hub, record } = scratch(t).open();
  record(CLONE);
  await hub.flush();
  assert.equal((await hub.readGlobal()).records.length, 1);
  for (const id of ['../global', '..', '', null]) assert.deepEqual((await hub.readProject(id)).records, [], String(id));
});

test('#1002 without a workspace the events go to the folder of the instance, with no project data', async (t) => {
  const { dir, open } = scratch(t);
  const { hub, record } = open({ root: null, instanceId: 'desk-1' });
  record({ ...CLONE, scope: { kind: 'run', projectId: 'shop', itemId: 'item-9', runId: 'run-9' } });
  await hub.flush();
  assert.deepEqual(filesIn(dir), ['home/.craftorio/events/desk-1/events.jsonl']);
  const { records } = await hub.readInstance();
  assert.deepEqual(records.map((r) => [r.name, r.scope]), [[CLONE.name, NO_SCOPE]]);
});

test('#1002 an unsafe instance id builds no path', async (t) => {
  const { dir, open } = scratch(t);
  const { hub, record } = open({ root: null, instanceId: '../../escape' });
  record(CLONE);
  await hub.flush();
  assert.deepEqual(filesIn(dir), []);
});

test('#1002 an event with a name no catalog has is kept for a new hub, as unmapped', async (t) => {
  const { open } = scratch(t);
  const first = open();
  first.record({ kind: 'decision', name: 'nowhere.thing.happened', module: 'nowhere', scope: of('shop') });
  await first.hub.flush();
  const { records } = await open().hub.readProject('shop');
  assert.deepEqual(records.map((r) => [r.name, r.routing.state]), [['nowhere.thing.happened', 'unmapped']]);
});

// --- Cleaning ---

// one sample for each pattern of the baseline
const SECRETS = {
  pem: `-----BEGIN ${'PRIVATE'} KEY-----\n${MARK}\n-----END ${'PRIVATE'} KEY-----`,
  bearer: `Authorization: Bearer ${MARK}`,
  'env-pair': `NPM_TOKEN=${MARK}`,
  'github-pat': `github_pat_${MARK}`,
  'github-token': `ghp_${MARK}`,
  'gitlab-pat': `glpat-${MARK}`,
  'sk-key': `sk-${MARK}`,
  slack: `xoxb-${MARK}`,
  'link-password': `https://linkuser:${MARK}@example.com/x`,
  'password-value': `password: ${MARK}`,
};

// an event with the text in every free text it has
const everywhere = (text) => ({
  ...CLONE,
  cause: `before ${text} after`,
  correlation: { id: text, subject: text, parentEventId: text, channel: text },
  evidence: { facts: { log: text, nested: { list: [text] }, [text]: 1, deep: { [text]: 1 } }, refs: [{ kind: 'log', note: text }] },
  actions: [{ id: 'retry', label: text }],
  context: { screen: text },
});

test('#1002 no secret pattern reaches a file, from any free text of the event', async (t) => {
  assert.deepEqual(Object.keys(SECRETS).sort(), BASELINE.map((p) => p.name).sort(), 'a sample for each pattern');
  for (const [pattern, sample] of Object.entries(SECRETS)) {
    const { dir, open } = scratch(t);
    const { hub, record } = open();
    record({ ...everywhere(sample), scope: of('shop') });
    record(everywhere(sample));
    await hub.flush();
    assert.equal((await hub.readProject('shop')).records.length, 1, pattern);
    assert.equal((await hub.readGlobal()).records.length, 1, pattern);
    assert.equal(savedText(dir).includes(MARK), false, pattern);
  }
});

test('#1002 a fact named like a secret is not saved', async (t) => {
  const { dir, open } = scratch(t);
  const { hub, record } = open();
  record({ ...CLONE, evidence: { facts: { tag: 'v1', apiKey: 'plain-words' } } });
  await hub.flush();
  assert.deepEqual((await hub.readGlobal()).records[0].evidence, { facts: { tag: 'v1' }, refs: [], truncated: false, redacted: true });
  assert.equal(savedText(dir).includes('plain-words'), false);
});

test('#1002 evidence.redacted is true only when cleaning removed something from the evidence', async (t) => {
  const { hub, record } = scratch(t).open();
  record({ ...CLONE, cause: SECRETS.bearer, evidence: { facts: { tag: 'v1' } } });
  record({ ...CLONE, evidence: { facts: { log: SECRETS.bearer } } });
  await hub.flush();
  assert.deepEqual((await hub.readGlobal()).records.map((r) => r.evidence.redacted), [false, true]);
});

test('#1002 the home path becomes ~ in every form', async (t) => {
  const homes = [
    { platform: 'linux', home: '/home/ana', forms: ['/home/ana/repo', 'file:///home/ana/repo', '"/home/ana"/repo'], gone: /home\/ana/ },
    {
      platform: 'win32',
      home: 'C:\\Users\\Ana',
      forms: ['C:\\Users\\Ana\\repo', 'c:\\users\\ANA\\repo', 'C:/Users/Ana/repo', 'C:\\\\Users\\\\Ana\\\\repo', 'file:///C:/Users/Ana/repo'],
      gone: /users/i,
    },
  ];
  for (const { platform, home, forms, gone } of homes) {
    for (const form of forms) {
      const { dir, open } = scratch(t);
      const { hub, record } = open({ home, platform });
      record({ ...everywhere(form), scope: of('shop') });
      await hub.flush();
      const [saved] = (await hub.readProject('shop')).records;
      assert.match(saved.cause, /^before .*~.*repo after$/, form);
      assert.equal(gone.test(savedText(dir)), false, form);
    }
  }
});

test('#1002 only the home path itself is replaced', async (t) => {
  const cases = [
    ['/home/ana', 'cannot read /home/anabela/repo'],
    ['/', 'cannot read /etc/hosts'],
    ['', 'cannot read /etc/hosts'],
  ];
  for (const [home, cause] of cases) {
    const { hub, record } = scratch(t).open({ home, platform: 'linux' });
    record({ ...CLONE, cause, scope: of('shop') });
    await hub.flush();
    assert.equal((await hub.readProject('shop')).records[0].cause, cause, `home "${home}"`);
  }
});

test('#1002 a link of any scheme loses user, password, query and fragment', async (t) => {
  const links = {
    'https://linkuser:linkpass@example.com:8443/a/b?sig=linkquery#linkhash': 'https://example.com:8443/a/b',
    'postgres://linkuser:linkpass@db.example.com:5432/shop?sslmode=linkquery': 'postgres://db.example.com:5432/shop',
    'ssh://linkuser@example.com/a.git': 'ssh://example.com/a.git',
    'https://example.com/a#linkhash': 'https://example.com/a',
  };
  const { dir, open } = scratch(t);
  const { hub, record } = open();
  for (const link of Object.keys(links)) record({ ...everywhere(link), cause: `cloning ${link} failed` });
  await hub.flush();
  assert.deepEqual((await hub.readGlobal()).records.map((r) => r.cause), Object.values(links).map((clean) => `cloning ${clean} failed`));
  assert.equal(/link(?:user|pass|query|hash)/.test(savedText(dir)), false);
});

// a text whose character number `size` falls inside the password of a link
const cutInPassword = (size) => `${'w'.repeat(size - 21)} https://ana:hunterhunterhunter@example.com/x ${'z'.repeat(20000)}`;

test('#1002 a link the recorder cut before its @ leaves no part of the password', async (t) => {
  const { dir, open } = scratch(t);
  const { hub, record } = open();
  record({ ...CLONE, cause: cutInPassword(2000), correlation: { subject: cutInPassword(2000) } });
  // the more texts, the shorter the recorder cuts each one
  for (const [texts, size] of [[1, 4000], [5, 1000], [20, 200]]) {
    const facts = Object.fromEntries(Array.from({ length: texts }, (_, i) => [`log${i}`, cutInPassword(size)]));
    assert.equal(recordOf({ ...CLONE, evidence: { facts } }).evidence.facts.log0.length, size, 'the sample is cut where it should be');
    record({ ...CLONE, evidence: { facts } });
  }
  await hub.flush();
  assert.equal((await hub.readGlobal()).records.length, 4);
  assert.equal(savedText(dir).includes('hunt'), false);
});

test('#1002 a path inside the workspace is replaced whole in a global record', async (t) => {
  const { dir, root, open } = scratch(t);
  const { hub, record } = open();
  const inside = path.join(root, 'repos', 'shop', 'app.js');
  record({ ...everywhere(inside), cause: `cannot read ${inside} now` });
  await hub.flush();
  assert.equal((await hub.readGlobal()).records[0].cause, 'cannot read <workspace> now');
  assert.equal(/repos|shop/.test(savedText(dir)), false);
});

test('#1002 an event whose cleaning throws is saved without its free texts', async (t) => {
  const { dir, logged, open } = scratch(t);
  const { hub } = open();
  const record = recordOf({ ...everywhere('private words'), scope: of('shop') });
  Object.defineProperty(record.evidence.facts, 'broken', { enumerable: true, get() { throw new Error('private words'); } });
  const { id, kind, name, module, scope, count, time: { occurredAt, lastSeenAt } } = record;
  assert.equal(hub.receive(record), undefined);
  await hub.flush();
  const { records } = await hub.readProject('shop');
  assert.equal(records.length, 1);
  const [saved] = records;
  assert.deepEqual(
    [saved.id, saved.kind, saved.name, saved.module, saved.scope, saved.count, saved.time.occurredAt, saved.time.lastSeenAt],
    [id, kind, name, module, scope, count, occurredAt, lastSeenAt],
  );
  assert.deepEqual([saved.evidence.facts, saved.evidence.refs, saved.evidence.truncated], [{}, [], true]);
  assert.equal(savedText(dir).includes('private words'), false);
  assert.equal(logged.join('\n').includes('private words'), false);
});

// --- Background write ---

test('#1002 receiving does no disk work and returns nothing; the record is written later by itself', async (t) => {
  const { root, open } = scratch(t);
  const { hub } = open();
  assert.equal(hub.receive(recordOf({ ...CLONE, scope: of('shop') })), undefined);
  assert.equal(fs.existsSync(path.join(root, 'events')), false);
  const file = projectFile(root, 'shop');
  const deadline = performance.now() + 10000;
  while (!(fs.existsSync(file) && fs.statSync(file).size) && performance.now() < deadline) await sleep(20);
  assert.deepEqual(names(await hub.readProject('shop')), [CLONE.name]);
});

test('#1002 the records of a file keep the order they were received in', async (t) => {
  const { hub, record } = scratch(t).open();
  const sent = Array.from({ length: 100 }, (_, i) => `project.clone.n${i}`);
  for (const [i, name] of sent.entries()) {
    record({ ...CLONE, name, scope: of('shop') });
    if (i % 30 === 0) await sleep(1); // several batches
  }
  await hub.flush();
  assert.deepEqual(names(await hub.readProject('shop')), sent);
});

test('#1002 recordedAt is the time the hub accepted the record', async (t) => {
  const { hub, record } = scratch(t).open();
  const before = new Date().toISOString();
  record(CLONE);
  const after = new Date().toISOString();
  await sleep(30);
  await hub.flush();
  const { recordedAt } = (await hub.readGlobal()).records[0].time;
  assert.equal(before <= recordedAt && recordedAt <= after, true, `${before} <= ${recordedAt} <= ${after}`);
});

test('#1002 a synchronous flush during a batch has every record on disk when it returns, read once', async (t) => {
  const { root, open } = scratch(t);
  const { hub, record } = open();
  const sent = Array.from({ length: 300 }, (_, i) => `project.clone.n${i}`);
  for (const name of sent) record({ ...CLONE, name, scope: of('shop') });
  const batch = hub.flush();
  await Promise.resolve();
  hub.flushSync();
  const onDisk = fs.readFileSync(projectFile(root, 'shop'), 'utf8');
  assert.deepEqual(sent.filter((name) => !onDisk.includes(`"${name}"`)), []);
  await batch;
  assert.deepEqual(names(await hub.readProject('shop')).sort(), [...sent].sort());
});

test('#1002 recordEvent with the hub connected takes under 1 ms at p95 of 10,000 calls', async (t) => {
  const { hub, record } = scratch(t).open();
  // the event of the #999 speed test
  const deploy = {
    kind: 'failure',
    name: 'release.deploy.failed',
    module: 'releases',
    scope: of('shop'),
    cause: 'The CI run of tag v1.4.0 failed.',
    evidence: { facts: { tag: 'v1.4.0', conclusion: 'failure' }, refs: [{ kind: 'ci_run', url: 'https://example.com/ci/42' }] },
  };
  const times = [];
  for (let i = 0; i < 10000; i += 1) {
    const start = performance.now();
    record(deploy);
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  await hub.flush();
  assert.equal(counted((await hub.readProject('shop')).records), 10000);
  assert.equal(times[9499] < 1, true, `p95 is ${times[9499]} ms`);
});

// --- Full write queue (synchronous bursts: no batch can start in between) ---

test('#1002 a full queue drops evidence before it joins any record', async (t) => {
  const { hub, record } = scratch(t).open();
  for (let i = 0; i < QUEUE_LIMIT; i += 1) record({ ...CLONE, scope: of('shop'), evidence: { facts: { i } } });
  await hub.flush();
  const { records } = await hub.readProject('shop');
  assert.equal(records.length, QUEUE_LIMIT);
  const kept = records.filter((r) => 'i' in r.evidence.facts);
  assert.equal(kept.length, EVIDENCE_KEPT);
  assert.equal(records.filter((r) => r.evidence.truncated).length, QUEUE_LIMIT - EVIDENCE_KEPT);
});

test('#1002 a full queue joins the repeats of a project, never two projects, also while the disk refuses writes', async (t) => {
  const { root, open } = scratch(t);
  const { hub, record } = open();
  blockDisk(root);
  for (let burst = 0; burst < 2; burst += 1) {
    for (let i = 0; i < 1500; i += 1) {
      record({ ...CLONE, scope: of('shop') });
      record({ ...CLONE, scope: of('blog') });
    }
    await hub.flush();
  }
  freeDisk(root);
  await hub.flush();
  const shop = (await hub.readProject('shop')).records;
  const blog = (await hub.readProject('blog')).records;
  assert.deepEqual([counted(shop), counted(blog)], [3000, 3000]);
  assert.equal(shop.length + blog.length <= QUEUE_LIMIT, true, `${shop.length + blog.length} records were held`);
});

test('#1002 with no room left one record per destination counts the rest', async (t) => {
  const { hub, record } = scratch(t).open();
  for (let i = 0; i < 2000; i += 1) {
    record({ ...CLONE, name: `project.clone.n${i}`, scope: of('shop') });
    record({ ...CLONE, name: `project.clone.n${i}` });
  }
  await hub.flush();
  const histories = [(await hub.readProject('shop')).records, (await hub.readGlobal()).records];
  for (const records of histories) {
    assert.equal(counted(records), 2000);
    assert.equal(records.filter((r) => r.name === 'shared.queue.overflowed').length, 1);
  }
  const held = histories[0].length + histories[1].length;
  assert.equal(held <= QUEUE_LIMIT + 2, true, `${held} records were held`);
});

// --- Write failure ---

test('#1002 a write failure changes nothing for the caller and its records are written when the disk works', async (t) => {
  const { root, open } = scratch(t);
  const { hub, recorder } = open();
  blockDisk(root);
  const error = new Error('push refused');
  assert.equal(recorder.recordFailure(error, { ...CLONE, scope: of('shop') }) === error, true);
  await hub.flush();
  assert.doesNotThrow(() => hub.flushSync());
  assert.equal(recorder.recordEvent({ ...CLONE, name: 'project.clone.later', scope: of('shop') }), undefined);
  await hub.flush();
  freeDisk(root);
  await hub.flush();
  assert.deepEqual(names(await hub.readProject('shop')), [CLONE.name, 'project.clone.later']);
  // the hub's own failure is no event
  assert.deepEqual(names(await hub.readGlobal()), []);
});

test('#1002 a write failure is logged once until a write works, with no content and no home path', async (t) => {
  const { home, root, logged, open } = scratch(t);
  const { hub, record } = open();
  const event = { ...CLONE, cause: 'private words', scope: of('shop') };
  blockDisk(root);
  record(event);
  await hub.flush();
  record(event);
  await hub.flush();
  assert.equal(logged.length, 1);
  freeDisk(root);
  await hub.flush();
  blockDisk(root);
  record(event);
  await hub.flush();
  assert.equal(logged.length, 2);
  assert.equal(logged.join('\n').includes('private words'), false);
  assert.equal(logged.join('\n').includes(home), false);
  freeDisk(root);
});

// --- Damaged files ---

// a line as schema 1 saves it
const SAVED_LINE = '{"schema":1,"id":"evt_sample_1","kind":"failure","name":"project.clone.failed","module":"project",'
  + '"scope":{"kind":"project","projectId":"shop","itemId":null,"runId":null},'
  + '"correlation":{"id":null,"subject":null,"parentEventId":null,"channel":null},'
  + '"time":{"occurredAt":"2026-12-17T10:00:00.000Z","recordedAt":"2026-12-17T10:00:00.001Z","lastSeenAt":"2026-12-17T10:00:00.000Z"},'
  + '"count":1,"cause":"The clone failed.","evidence":{"facts":{"code":"E_CLONE"},"refs":[],"truncated":false,"redacted":false},'
  + '"actions":[],"context":{"screen":null},"routing":{"state":"unmapped","consumers":[]},'
  + '"resolution":{"state":"open","by":null,"at":null,"previousId":null}}';

function saveShop(root, text) {
  fs.mkdirSync(path.dirname(projectFile(root, 'shop')), { recursive: true });
  fs.writeFileSync(projectFile(root, 'shop'), text);
}

test('#1002 a saved line of schema 1 is read as it is', async (t) => {
  const { root, open } = scratch(t);
  saveShop(root, `${SAVED_LINE}\n`);
  assert.deepEqual(await open().hub.readProject('shop'), { records: [JSON.parse(SAVED_LINE)], skipped: 0 });
});

test('#1002 a last line cut by a crash stays, and the next event starts on a new line', async (t) => {
  const { root, open } = scratch(t);
  const damaged = `${SAVED_LINE}\n${SAVED_LINE.slice(0, 90)}`;
  saveShop(root, damaged);
  const { hub, record } = open();
  record({ ...CLONE, name: 'project.clone.later', scope: of('shop') });
  await hub.flush();
  const read = await hub.readProject('shop');
  assert.deepEqual([names(read), read.skipped], [[CLONE.name, 'project.clone.later'], 1]);
  assert.equal(fs.readFileSync(projectFile(root, 'shop'), 'utf8').startsWith(`${damaged}\n`), true);
});

test('#1002 two hubs on one workspace only add whole lines', async (t) => {
  const { root, open } = scratch(t);
  saveShop(root, `${SAVED_LINE}\n`);
  const writers = [open(), open()];
  for (let i = 0; i < 50; i += 1) {
    writers.forEach(({ record }, w) => record({ ...CLONE, name: `project.clone.w${w}n${i}`, scope: of('shop') }));
    if (i % 10 === 0) await Promise.all(writers.map(({ hub }) => hub.flush()));
  }
  await Promise.all(writers.map(({ hub }) => hub.flush()));
  const read = await writers[0].hub.readProject('shop');
  assert.deepEqual([read.records.length, read.skipped], [101, 0]);
  assert.equal(fs.readFileSync(projectFile(root, 'shop'), 'utf8').startsWith(`${SAVED_LINE}\n`), true);
});

test('#1002 a synchronous flush after a cut last line starts on a new line too', async (t) => {
  const { root, open } = scratch(t);
  const damaged = SAVED_LINE.slice(0, 90);
  saveShop(root, damaged);
  const { hub, record } = open();
  record({ ...CLONE, name: 'project.clone.later', scope: of('shop') });
  hub.flushSync();
  const read = await hub.readProject('shop');
  assert.deepEqual([names(read), read.skipped], [['project.clone.later'], 1]);
  assert.equal(fs.readFileSync(projectFile(root, 'shop'), 'utf8').startsWith(`${damaged}\n`), true);
});

// a process that saves 20 batches of 20 events, each with a text longer than a disk page
const WRITER = `
  const [entry, recorder, root, home, writer] = process.argv.slice(1);
  const hub = require(entry).createEventHub({ root, home });
  const { connectHub, recordEvent } = require(recorder);
  connectHub(hub.receive);
  (async () => {
    for (let i = 0; i < 400; i += 1) {
      recordEvent({ kind: 'failure', name: 'project.clone.' + writer + 'n' + i, module: 'project',
        scope: { kind: 'project', projectId: 'shop' }, evidence: { facts: { log: 'word '.repeat(1000) } } });
      if (i % 20 === 19) await hub.flush();
    }
  })();
`;

test('#1002 two processes writing to one workspace lose no event and damage no line', async (t) => {
  const { home, root, open } = scratch(t);
  const run = (writer) => promisify(execFile)(
    process.execPath,
    ['-e', WRITER, require.resolve(ENTRY), require.resolve(RECORDER), root, home, writer],
    { timeout: 60000 },
  );
  await Promise.all(['a', 'b'].map(run));
  const read = await open().hub.readProject('shop');
  const sent = ['a', 'b'].flatMap((writer) => Array.from({ length: 400 }, (_, i) => `project.clone.${writer}n${i}`));
  assert.deepEqual(names(read).sort(), sent.sort());
  assert.equal(read.skipped, 0);
});

test('#1002 a file that fails to close after its records were written gives each record once', async (t) => {
  const { hub, record } = scratch(t).open();
  const { open: openFile } = fs.promises;
  const failing = t.mock.method(fs.promises, 'open', async (...args) => {
    const handle = await openFile(...args);
    const close = handle.close.bind(handle);
    handle.close = async () => {
      await close();
      throw Object.assign(new Error('io'), { code: 'EIO' });
    };
    return handle;
  });
  for (let i = 0; i < 3; i += 1) record({ ...CLONE, name: `project.clone.n${i}`, scope: of('shop') });
  await hub.flush();
  failing.mock.restore();
  await hub.flush();
  const { records, skipped } = await hub.readProject('shop');
  assert.deepEqual([names({ records }), counted(records), skipped], [['project.clone.n0', 'project.clone.n1', 'project.clone.n2'], 3, 0]);
});

// --- No Oracle ---

test('#1002 the history works with no Oracle folder and loads no Oracle module', async (t) => {
  const { root, open } = scratch(t);
  const { hub, record } = open();
  record({ ...CLONE, scope: of('shop') });
  await hub.flush();
  assert.deepEqual(names(await hub.readProject('shop')), [CLONE.name]);
  assert.deepEqual(Object.keys(require.cache).filter((file) => /[\\/]domains[\\/]oracle[\\/]/.test(file)), []);
  assert.deepEqual(fs.readdirSync(root), ['events']);
});
