// #1004: which recorded events a caller may see. The seam is the events entry; none of these functions reads the disk,
// throws or logs:
// - createCallerContext({ projects, globalEvents }): projects is a list of ids or the text 'all', globalEvents is true
//   to grant the events of no project. Both are optional and grant nothing by default. The context answered has
//   revokeProject(id), also for a context of all projects, and revoke(), which takes everything back
// - createOwnerContext(): a context of all projects and the global events
// - canSee(context, record): whether the context may see the record, decided at each call
// - visibleRecords(context, records): a new list of the records it may see
// - visibleHistory(context, projectId, history): what a hub's read of that project ({ records, skipped }) may show;
//   projectId null: the global or the instance history. Not allowed: { records: [], skipped: 0 }
// - visibleCursor(context, projectId, cursor): the same for a hub's oldestCursor. Not allowed: null
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

// read inside each test: the exports do not exist before the change
const events = () => require('../../domains/events');
const caller = (permissions) => events().createCallerContext(permissions);
const owner = () => events().createOwnerContext();

const recordOf = (id, projectId, extra = {}) => ({
  schema: 1,
  id,
  kind: 'failure',
  name: 'project.clone.failed',
  module: 'project',
  scope: { kind: projectId === null ? 'global' : 'project', projectId, itemId: null, runId: null },
  correlation: { id: null, subject: null, parentEventId: null, channel: null },
  time: { startedAt: null, lastSeenAt: '2026-12-17T10:00:00.000Z', recordedAt: '2026-12-17T10:00:00.000Z' },
  count: 1,
  cause: null,
  evidence: { facts: {}, refs: [], truncated: false, redacted: false },
  actions: [],
  context: { screen: null },
  routing: { state: 'unmapped', consumers: [] },
  resolution: { state: 'open', by: null, at: null, previousId: null },
  ...extra,
});
const SHOP = recordOf('evt_shop', 'shop');
const BLOG = recordOf('evt_blog', 'blog');
const GLOBAL = recordOf('evt_global', null);
const ALL = [SHOP, BLOG, GLOBAL];

const seen = (context, records = ALL) => events().visibleRecords(context, records).map(({ id }) => id);

// --- Who sees what ---

test('#1004 the owner sees every project and the global events', () => {
  assert.deepEqual(seen(owner()), ['evt_shop', 'evt_blog', 'evt_global']);
});

test('#1004 a limited caller sees only the events of its projects', () => {
  assert.deepEqual(seen(caller({ projects: ['shop'] })), ['evt_shop']);
});

test('#1004 permission for all projects does not include the global events', () => {
  assert.deepEqual(seen(caller({ projects: 'all' })), ['evt_shop', 'evt_blog']);
});

test('#1004 the global permission alone shows only the global events', () => {
  assert.deepEqual(seen(caller({ globalEvents: true })), ['evt_global']);
});

test('#1004 a project named all does not give every project', () => {
  const named = recordOf('evt_named', 'all');
  assert.deepEqual(seen(caller({ projects: ['all'] }), [...ALL, named]), ['evt_named']);
});

test('#1004 a project id is compared exactly', () => {
  const others = ['Shop', 'shop2', 'sho', ' shop'].map((id) => recordOf(`evt_${id}`, id));
  assert.deepEqual(seen(caller({ projects: ['shop'] }), [...others, SHOP]), ['evt_shop']);
});

test('#1004 a context created with no permission sees nothing', () => {
  for (const permissions of [undefined, {}, { projects: [] }, { projects: [], globalEvents: false }]) {
    assert.deepEqual(seen(caller(permissions)), [], JSON.stringify(permissions));
  }
});

test('#1004 an unknown caller sees nothing and gets no error', () => {
  const { canSee, visibleCursor, visibleHistory } = events();
  const unknown = { null: null, undefined, text: 'owner', number: 1, true: true, object: {}, list: ['shop'], 'null projects': { projects: null } };
  for (const [label, context] of Object.entries(unknown)) {
    assert.equal(canSee(context, SHOP), false, label);
    assert.equal(canSee(context, GLOBAL), false, label);
    assert.deepEqual(seen(context), [], label);
    assert.deepEqual(visibleHistory(context, 'shop', { records: [SHOP], skipped: 2 }), { records: [], skipped: 0 }, label);
    assert.equal(visibleCursor(context, 'shop', '2026-12-01T00:00:00.000Z'), null, label);
  }
});

// --- The record's scope ---

test('#1004 the project id decides when scope.kind contradicts it', () => {
  const { canSee } = events();
  const ofShop = recordOf('evt_1', 'shop', { scope: { ...SHOP.scope, kind: 'global' } });
  const ofNone = recordOf('evt_2', null, { scope: { ...GLOBAL.scope, kind: 'project' } });
  const projects = caller({ projects: 'all' });
  const globals = caller({ globalEvents: true });
  assert.deepEqual([canSee(projects, ofShop), canSee(projects, ofNone)], [true, false]);
  assert.deepEqual([canSee(globals, ofShop), canSee(globals, ofNone)], [false, true]);
});

test('#1004 nobody sees a record with no scope or with a malformed one', () => {
  const { canSee } = events();
  const { scope: _scope, ...noScope } = SHOP;
  const malformed = [
    null, undefined, 'shop', noScope,
    ...[null, 'shop', {}, { projectId: undefined }, { projectId: 7 }, { projectId: true }, { projectId: ['shop'] }, { projectId: {} }]
      .map((scope) => ({ ...SHOP, scope })),
  ];
  for (const [who, context] of [['owner', owner()], ['limited', caller({ projects: ['shop'], globalEvents: true })]]) {
    malformed.forEach((record, i) => assert.equal(canSee(context, record), false, `${who}, case ${i}`));
  }
});

// --- Sealed content ---

test('#1004 a sealed record is in no list, also for the owner', () => {
  const sealed = [true, 'shadow', {}, null, 0].flatMap((mark, i) => [
    recordOf(`evt_sealed_${i}`, 'shop', { sealed: mark }),
    recordOf(`evt_sealed_global_${i}`, null, { sealed: mark }),
  ]);
  const open = recordOf('evt_open', 'shop', { sealed: false });
  assert.deepEqual(seen(owner(), [...sealed, open, SHOP]), ['evt_open', 'evt_shop']);
});

test('#1004 a history shows no sealed record and nothing that counts it', () => {
  const sealed = recordOf('evt_sealed', 'shop', { sealed: true });
  const answer = events().visibleHistory(owner(), 'shop', { records: [SHOP, sealed], skipped: 0 });
  assert.deepEqual(answer, { records: [SHOP], skipped: 0 });
});

// --- Lists ---

test('#1004 filtering changes neither the list nor the records it receives', () => {
  const records = structuredClone(ALL);
  const shown = events().visibleRecords(caller({ projects: ['shop'] }), records);
  assert.deepEqual(records, ALL);
  assert.deepEqual(shown, [SHOP]);
  assert.deepEqual(Object.keys(shown), ['0']); // no number of hidden records next to the list
});

test('#1004 an allowed caller gets the history and the cursor as the hub answers them', () => {
  const { visibleCursor, visibleHistory } = events();
  const cursor = '2026-12-01T00:00:00.000Z';
  const shop = caller({ projects: ['shop'] });
  assert.deepEqual(visibleHistory(shop, 'shop', { records: [SHOP], skipped: 2 }), { records: [SHOP], skipped: 2 });
  assert.equal(visibleCursor(shop, 'shop', cursor), cursor);
  const globals = caller({ globalEvents: true });
  assert.deepEqual(visibleHistory(globals, null, { records: [GLOBAL], skipped: 1 }), { records: [GLOBAL], skipped: 1 });
  assert.equal(visibleCursor(globals, null, cursor), cursor);
});

test('#1004 the damaged lines and the cursor of the global history need the global permission', () => {
  const { visibleCursor, visibleHistory } = events();
  const projects = caller({ projects: 'all' });
  assert.deepEqual(visibleHistory(projects, null, { records: [GLOBAL], skipped: 1 }), { records: [], skipped: 0 });
  assert.equal(visibleCursor(projects, null, '2026-12-01T00:00:00.000Z'), null);
});

// --- No hint ---

test('#1004 a denied project answers as one that does not exist', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'event-access-1004-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const folder = path.join(root, 'events', 'projects', 'shop');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'events.jsonl'), `${JSON.stringify(SHOP)}\n{"cut":\n`);
  fs.writeFileSync(path.join(folder, 'oldest-cursor.json'), JSON.stringify({ recordedAt: '2026-12-01T00:00:00.000Z' }));

  const logged = [];
  for (const method of ['debug', 'error', 'info', 'log', 'warn']) t.mock.method(console, method, (...args) => { logged.push(args.join(' ')); });
  const { createEventHub, visibleCursor, visibleHistory } = events();
  const hub = createEventHub({ root, home: path.join(root, 'home'), log: (text) => { logged.push(text); } });
  const answerTo = async (context, id) => ({
    history: visibleHistory(context, id, await hub.readProject(id)),
    cursor: visibleCursor(context, id, await hub.oldestCursor(id)),
  });

  // the project does have something to hide
  assert.deepEqual(await answerTo(owner(), 'shop'), { history: { records: [SHOP], skipped: 1 }, cursor: '2026-12-01T00:00:00.000Z' });
  const limited = caller({ projects: ['blog'], globalEvents: true });
  const denied = await answerTo(limited, 'shop');
  assert.deepEqual(denied, { history: { records: [], skipped: 0 }, cursor: null });
  assert.deepEqual(denied, await answerTo(limited, 'ghost'));
  assert.deepEqual(logged, []);
});

// --- Revocation ---

test('#1004 a revoked project is denied from the next check on, also in a delivery under way', () => {
  const { canSee, visibleCursor, visibleHistory } = events();
  const context = caller({ projects: ['shop', 'blog'], globalEvents: true });
  const delivered = [];
  for (const record of [SHOP, BLOG, SHOP, BLOG, GLOBAL]) {
    if (canSee(context, record)) delivered.push(record.id);
    if (delivered.length === 2) context.revokeProject('shop');
  }
  assert.deepEqual(delivered, ['evt_shop', 'evt_blog', 'evt_blog', 'evt_global']);
  assert.deepEqual(visibleHistory(context, 'shop', { records: [SHOP], skipped: 1 }), { records: [], skipped: 0 });
  assert.equal(visibleCursor(context, 'shop', '2026-12-01T00:00:00.000Z'), null);
});

test('#1004 a project can be revoked from a context of all projects', () => {
  const context = caller({ projects: 'all' });
  context.revokeProject('shop');
  assert.deepEqual(seen(context), ['evt_blog']);
});

test('#1004 a revoked context sees nothing more', () => {
  for (const context of [owner(), caller({ projects: ['shop'], globalEvents: true })]) {
    assert.equal(seen(context).includes('evt_shop'), true);
    context.revoke();
    assert.deepEqual(seen(context), []);
  }
});

test('#1004 a revocation does not affect other contexts', () => {
  const projects = ['shop', 'blog'];
  const [first, second, other] = [caller({ projects }), caller({ projects }), caller({ projects })];
  first.revokeProject('shop');
  second.revoke();
  owner().revoke();
  assert.deepEqual(seen(other), ['evt_shop', 'evt_blog']);
  assert.deepEqual(seen(owner()), ['evt_shop', 'evt_blog', 'evt_global']);
});
