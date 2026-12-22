// fronts/build/views/backlog/backlog.js: a backlog:changed that comes while the Backlog syncs is read again
// once the sync ends. The sync's answer may have been computed before the change (the Backlog Refresh
// banner's merge count, an async git call, lands a moment later, #784): reload() used to drop the change,
// and the screen kept the older answer. sync, reload and liveReload are pulled out of the source and run
// for real in a vm sandbox; api.syncBacklog answers when the test says so.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
// a page file by its page-relative name, in whichever layer holds it (the UI kit, a front, the page folder)
const pageFileOf = (rel) => require('../../../../scripts/source-tree').pageFile(path.join(__dirname, '..', '..', '..', '..'), rel);

const src = fs.readFileSync(pageFileOf('views/backlog/backlog.js'), 'utf8');
const settle = () => new Promise((r) => setTimeout(r, 0));
const pick = (re) => {
  const m = re.exec(src);
  assert.ok(m, `${re} not found in backlog.js: the source moved`);
  return m[0];
};

const NO_COUNT = { issues: [], refresh: { due: false, merges: null } };
const COUNTED = { issues: [], refresh: { due: true, merges: 2 } };

// `server.data`: what getBacklog answers now; syncBacklog answers what was there when it was asked,
// once the test calls finishSync()
function load() {
  const server = { data: NO_COUNT, reads: 0 };
  let finishSync = null;
  const sandbox = {
    state: { view: 'backlog' },
    document: { hidden: false, activeElement: null },
    window: {},
    api: {
      getBacklog: async () => { server.reads += 1; return server.data; },
      syncBacklog: () => {
        const answer = server.data;
        return new Promise((resolve) => { finishSync = () => resolve(answer); });
      },
    },
  };
  sandbox.window.BacklogRoadmap = { busy: () => false };
  vm.createContext(sandbox);
  vm.runInContext(
    `let bl = { mode: 'kanban', projectId: 'p1', data: null, syncing: false, seq: 0, error: null };
     let pendingReload = null;
     let shownData = '';
     const $b = () => null;
     const visible = () => state.view === 'backlog';
     const project = () => ({ id: bl.projectId, repo: 'https://github.com/example/p1' });
     const errMsg = (e) => String(e?.message || e);
     const dataKey = (id, data) => \`\${id}:\${JSON.stringify(data ?? null)}\`;
     function render() {}
     function setData(data) { bl.data = data; shownData = dataKey(bl.projectId, data); }
     async function backlogChanged() { return true; }
     function staleNotice() {}
     ${pick(/const ownerBusy = \(\) => \{[\s\S]*?\n  \};/)}
     ${pick(/async function sync\(\) \{[\s\S]*?\n  \}/)}
     ${pick(/async function reload\(\) \{[\s\S]*?\n  \}/)}
     ${pick(/function renderKeepingScroll\(change\) \{[\s\S]*?\n  \}/)}
     ${pick(/async function liveReload\(\) \{[\s\S]*?\n  \}/)}
     this.helpers = { sync, liveReload, setData, bl: () => bl };`,
    sandbox,
  );
  return { h: sandbox.helpers, server, finishSync: () => finishSync() };
}

test('a change that comes while the Backlog syncs is read again when the sync ends (#784)', async () => {
  const { h, server, finishSync } = load();
  h.setData(NO_COUNT);
  const syncing = h.sync();
  assert.equal(h.bl().syncing, true);
  // the merge count lands during the sync: the service pushes backlog:changed, the screen live-reloads
  server.data = COUNTED;
  await h.liveReload();
  assert.equal(h.bl().data, NO_COUNT, 'nothing replaces the data while the sync runs');
  // the sync answers what it read before the count
  finishSync();
  await syncing;
  await settle();
  assert.deepEqual(h.bl().data, COUNTED, 'the change read during the sync is shown once it ends');
});

test('a sync with no change meanwhile reads nothing more', async () => {
  const { h, server, finishSync } = load();
  h.setData(NO_COUNT);
  const syncing = h.sync();
  finishSync();
  await syncing;
  await settle();
  assert.equal(server.reads, 0);
  assert.equal(h.bl().data, NO_COUNT);
});
