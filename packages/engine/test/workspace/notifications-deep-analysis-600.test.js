// #600: the notice that the deep analysis after "Activate" is ready: one notice, kept until seen, with how many
// things deserve attention and where to see them; a failure is told with a way to try again and what was ready.
// Acceptance tests, written before the code.
//
// API assumed (implement these names):
// - packages/engine/domains/workspace/notifications.js deepAnalysisNotice({ project: { id, name }, analyses:
//     { security, quality, map: { status: ready | failed, attention?, error? } } }) → { kind, event, title, body,
//     target }: event `analysis-ready` when every analysis is ready, `analysis-failed` when one failed; the title
//     names the project; the body says how many things deserve attention (the sum of the ready ones' attention);
//     target = { view, projectId, keepUntilSeen: true, ready: [ids of the ready analyses, in the order security,
//     quality, map], retry? (failed: what "try again" needs, truthy) };
// - packages/engine/domains/workspace/store.js pruneNotifications(days) keeps an unread notice whose target has
//     keepUntilSeen, whatever its age; once read (markRead), it is pruned like the others.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const loadNotifications = () => require('../../domains/workspace/notifications');

const PROJECT = { id: 'loja-web', name: 'loja-web' };
const ready = (attention) => ({ status: 'ready', attention });

test('#600 every analysis ready: the notice names the project, counts what deserves attention and opens the project', () => {
  const { deepAnalysisNotice } = loadNotifications();
  const n = deepAnalysisNotice({ project: PROJECT, analyses: { security: ready(2), quality: ready(1), map: ready(0) } });
  assert.deepEqual(
    { event: n.event, name: n.title.includes('loja-web'), three: /\b3\b/.test(n.body), projectId: n.target.projectId, view: typeof n.target.view === 'string' && n.target.view.length > 0, kept: n.target.keepUntilSeen, retry: !!n.target.retry, ready: n.target.ready },
    { event: 'analysis-ready', name: true, three: true, projectId: 'loja-web', view: true, kept: true, retry: false, ready: ['security', 'quality', 'map'] },
  );
});

test('#600 an analysis failed: the notice offers to try again and shows what was ready, counting only those', () => {
  const { deepAnalysisNotice } = loadNotifications();
  const n = deepAnalysisNotice({ project: PROJECT, analyses: { security: ready(4), quality: { status: 'failed', error: 'lizard is not installed' }, map: ready(1) } });
  assert.deepEqual(
    { event: n.event, name: n.title.includes('loja-web'), five: /\b5\b/.test(n.body), kept: n.target.keepUntilSeen, retry: !!n.target.retry, ready: n.target.ready, projectId: n.target.projectId },
    { event: 'analysis-failed', name: true, five: true, kept: true, retry: true, ready: ['security', 'map'], projectId: 'loja-web' },
  );
});

test('#600 every analysis failed: the notice still offers to try again and shows nothing ready', () => {
  const { deepAnalysisNotice } = loadNotifications();
  const failed = { status: 'failed', error: 'too large' };
  const n = deepAnalysisNotice({ project: PROJECT, analyses: { security: failed, quality: failed, map: failed } });
  assert.deepEqual({ event: n.event, retry: !!n.target.retry, ready: n.target.ready }, { event: 'analysis-failed', retry: true, ready: [] });
});

// ---- kept until seen ----------------------------------------------------------------------------------------

function storeOf(t) {
  const { setupWorkspace } = require('../../domains/workspace/workspace');
  const { openStore } = require('../../domains/workspace/store');
  const ws = setupWorkspace(fs.mkdtempSync(path.join(os.tmpdir(), 'notices-600-')), { persist: false });
  const store = openStore(ws);
  t.after(() => {
    try { store.close(); } catch { /* already closed */ }
    fs.rmSync(ws.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  return store;
}

function addNotice(store, n) {
  return store.addNotification({ type: `${n.kind}.${n.event}`, kind: n.kind, projectId: n.target?.projectId, title: n.title, body: n.body, target: n.target });
}

test('#600 the deep analysis notice is kept until seen: pruning old notices leaves it while unread, removes it once read', (t) => {
  const { deepAnalysisNotice } = loadNotifications();
  const store = storeOf(t);
  const deep = addNotice(store, deepAnalysisNotice({ project: PROJECT, analyses: { security: ready(1), quality: ready(0), map: ready(0) } }));
  const other = store.addNotification({ type: 'run.succeeded', kind: 'run', title: 'Run done', body: '', target: { runId: 'r1' } });
  const realNow = Date.now();
  t.mock.method(Date, 'now', () => realNow + 400 * 86400000);
  store.pruneNotifications(30);
  const afterUnread = store.notifications().map((n) => n.id);
  store.markRead([deep.id]);
  store.pruneNotifications(30);
  const afterRead = store.notifications().map((n) => n.id);
  assert.deepEqual({ afterUnread, afterRead, otherGone: !afterUnread.includes(other.id) }, { afterUnread: [deep.id], afterRead: [], otherGone: true });
});
