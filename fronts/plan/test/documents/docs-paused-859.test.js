// #859 a paused document stays in the Documents list, with a Paused filter. A paused write-doc run (#368) ends: it
// leaves the service's live runs (ctx.active) with its worktree, branch and summary.json (status `paused`) kept, so
// docs:list (packages/engine/fronts/plan/channels/docs.js), which only read the live runs, dropped the item whose
// documents are in that worktree only, and DocModel.itemState (packages/shared/doc-item-state.js) had no paused state.
// The contract:
// - docs:list lists the item of a paused write-doc run of the project (its documents read from the kept worktree)
//   with `runId` and `runStatus: 'paused'`; a cancelled run's item is never `paused`.
// - itemState: runStatus `paused` → state `paused`, filter `paused`, Resume offered first; filterCounts counts it.
// - the list (fronts/plan/views/docs/docs-list.js): a `paused` filter button with its count ("Paused" / "Pausados"),
//   the paused card in All and only in Paused (never in Stopped), an empty state when none is paused.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { makeRepo } = require('@craftorio/engine/test/repo-workflow-fixtures-485');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const DOCS_LIST = path.join(__dirname, '..', '..', 'views', 'docs', 'docs-list.js');
const loadChannels = () => require('@craftorio/engine/fronts/plan/channels/docs');
const DocModel = require(path.join(ROOT, 'packages', 'shared', 'doc-model.js'));

const PAUSED_ITEM = '2026-12-14-exportar-csv';
const CANCELLED_ITEM = '2026-12-14-modo-offline';
const intentDoc = (item, title) => `---\nitem: ${item}\nstage: intent\nstatus: draft\ndate: 2026-12-14\n---\n\n# Intent: ${title}\n\n## Problem\n\nP.\n`;

function tmpDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// a write-doc run that ended with `status` (not live any more): its summary.json and events.jsonl in runs/<runId>,
// its document written only in its kept worktree
function endedRun(t, runsDir, { runId, item, title, status, projectPath }) {
  const wt = makeRepo(t, { [`docs/work/${item}/intent.md`]: intentDoc(item, title) });
  const inputs = { item, document: 'intent', title, project_path: projectPath };
  const worktree = { dir: wt.dir, work_dir: wt.dir, repo: projectPath, base: 'main', branch: `write-doc/${item}-intent-${runId}`, removed: false, branch_deleted: false };
  const at = '2026-12-14T10:00:00.000Z';
  const summary = {
    run_id: runId, workflow: 'write-doc', project_id: 'app', status, started_at: at, finished_at: at, inputs, worktree,
    ...(status === 'paused' ? { paused: { step: 'edit', next: 'owner', at } } : {}),
  };
  const dir = path.join(runsDir, runId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify(summary, null, 2));
  const events = [
    { ts: at, type: 'workflow.started', workflow: 'write-doc', file: 'write-doc.yaml', project_id: 'app', inputs, run_dir: dir },
    { ts: at, type: 'workflow.finished', status, ...(summary.paused ? { paused: summary.paused } : {}), summary },
  ];
  fs.writeFileSync(path.join(dir, 'events.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
}

test('#859 docs:list keeps the item of a paused write-doc run, with runStatus paused', (t) => {
  const repo = makeRepo(t, { 'README.md': '# app\n' });
  const projects = tmpDir(t, 'docs-859-projects-');
  fs.writeFileSync(path.join(projects, 'app.json'), JSON.stringify({ id: 'app', name: 'App', folder: repo.dir }, null, 2));
  const runs = tmpDir(t, 'docs-859-runs-');
  endedRun(t, runs, { runId: 'r7', item: PAUSED_ITEM, title: 'Exportar CSV', status: 'paused', projectPath: repo.dir });
  endedRun(t, runs, { runId: 'r8', item: CANCELLED_ITEM, title: 'Modo offline', status: 'cancelled', projectPath: repo.dir });
  const channels = loadChannels()({ ws: { projects, runs }, active: new Map() });
  const items = channels.find((c) => c.channel === 'docs:list').fn({ projectId: 'app' });
  const paused = items.find((i) => i.item === PAUSED_ITEM);
  assert.ok(paused, `the paused document left the list: ${JSON.stringify(items.map((i) => i.item))}`);
  assert.equal(paused.runId, 'r7');
  assert.equal(paused.runStatus, 'paused', JSON.stringify(paused));
  assert.equal(DocModel.itemState(paused).filter, 'paused');
  const cancelled = items.find((i) => i.item === CANCELLED_ITEM);
  assert.notEqual(cancelled?.runStatus, 'paused', `a cancelled run is not paused: ${JSON.stringify(cancelled)}`);
  // opened from its card: read from the kept worktree; signing off waits for the run's Resume (its gate)
  const call = (channel, params) => channels.find((c) => c.channel === channel).fn({ projectId: 'app', item: PAUSED_ITEM, doc: 'intent', runId: 'r7', ...params });
  assert.match(JSON.stringify(call('docs:read')), /Exportar CSV/);
  assert.throws(() => call('docs:accept'), /Resume the paused run/);
});

const base = (item, title) => ({ item, title, docs: [{ doc: 'intent', status: 'draft' }], runDoc: 'intent' });
const ITEMS = [
  { ...base('2026-12-14-paused', 'Paused one'), runId: 'r1', runStatus: 'paused', runStep: 'edit' },
  { ...base('2026-12-14-running', 'Running one'), runId: 'r2', runStatus: 'running', runStep: 'draft' },
  { ...base('2026-12-14-stopped', 'Stopped one'), runId: 'r3', runStatus: 'stopped' },
];

test('#859 itemState: a paused run is its own state and filter, Resume first; a stopped one stays stopped', () => {
  const s = DocModel.itemState(ITEMS[0]);
  assert.equal(s.state, 'paused', JSON.stringify(s));
  assert.equal(s.filter, 'paused');
  assert.equal(s.actions[0], 'resume', JSON.stringify(s.actions));
  assert.equal(DocModel.itemState(ITEMS[2]).filter, 'stopped');
  assert.equal(DocModel.itemState(ITEMS[1]).filter, 'running');
  const counts = DocModel.filterCounts(ITEMS);
  assert.deepEqual({ all: counts.all, paused: counts.paused, running: counts.running, stopped: counts.stopped }, { all: 3, paused: 1, running: 1, stopped: 1 });
});

// docs-list.js in a sandbox with app.js's globals (esc, the real t in `lang`, DocModel)
function loadDocsList(lang) {
  const i18n = require('@craftorio/shared/i18n');
  i18n.setLanguage?.(lang);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const DocsPanels = { openLabel: (doc) => `Open ${doc}` };
  const sandbox = { Icons: require('@craftorio/ui-kit/icons'), esc, t: (...a) => i18n.t(...a), uiLocale: () => (lang === 'en' ? 'en-US' : lang), DocModel, DocsPanels, console };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(DOCS_LIST, 'utf8'), sandbox, { filename: DOCS_LIST });
  return sandbox.DocsList;
}
const cardsOf = (html) => [...String(html).matchAll(/data-testid="docs-item-card" data-item="([^"]*)"/g)].map((m) => m[1]);

for (const [lang, label] of [['en', 'Paused'], ['pt-BR', 'Pausados']]) {
  test(`#859 the Documents list (${lang}): a "${label}" filter, the paused card in All and only in Paused`, (t) => {
    t.after(() => require('@craftorio/shared/i18n').setLanguage?.('en'));
    const list = loadDocsList(lang);
    const filters = String(list.filtersHtml(DocModel.filterCounts(ITEMS), 'paused'));
    const button = /<button[^>]*data-testid="docs-filter-paused"[^>]*>([\s\S]*?)<\/button>/.exec(filters);
    assert.ok(button, `no Paused filter: ${filters}`);
    assert.match(button[0], /aria-pressed="true"/);
    assert.equal(button[1].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(), `${label} 1`);
    const html = (filter) => list.itemsHtml(ITEMS, 'p1', null, 'oldest', { filter });
    assert.deepEqual(cardsOf(html('all')).sort(), ITEMS.map((i) => i.item).sort());
    assert.deepEqual(cardsOf(html('paused')), ['2026-12-14-paused']);
    assert.deepEqual(cardsOf(html('stopped')), ['2026-12-14-stopped']);
    assert.deepEqual(cardsOf(html('running')), ['2026-12-14-running']);
    const card = html('paused');
    assert.match(card, /data-state="paused"/);
    assert.match(card, /data-action="resume"/);
    assert.doesNotMatch(card.replace(/<[^>]*>/g, ' '), /docs\.[a-z_]+/, 'an i18n key shown as text');
    const empty = list.itemsHtml([ITEMS[1], ITEMS[2]], 'p1', null, 'oldest', { filter: 'paused' });
    assert.match(empty, /data-testid="docs-filter-empty"/);
    assert.match(empty, new RegExp(lang === 'en' ? 'No paused document' : 'Nenhum documento pausado'));
  });
}

// docs-primary.js in a sandbox (as docs-primary-reasons-384.test.js)
function loadPrimary() {
  const i18n = require('@craftorio/shared/i18n');
  i18n.setLanguage('en');
  const esc = (s) => String(s ?? '');
  const sandbox = {
    esc, t: (...a) => i18n.t(...a), I18n: i18n, DocModel, console,
    DocsList: { isAcceptedStatus: (doc, status) => !!DocModel.isAcceptedStatus(doc, status), runOf: (it, doc) => (it?.runId && it.runDoc === doc ? it.runId : null), issueOf: () => null, isDone: () => false },
    DocsPanels: { openLabel: (doc) => doc },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  const dir = path.dirname(DOCS_LIST);
  for (const f of ['docs-sections.js', 'docs-review.js', 'docs-decisions.js', 'docs-primary.js']) vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), sandbox, { filename: f });
  return sandbox.DocsPrimary;
}

test('#859 the paused document opened from its card keeps its run and offers Resume, which opens the run', () => {
  const P = loadPrimary();
  const o = { item: ITEMS[0].item, doc: 'intent', runId: 'r1', gate: null, notes: [], answers: {}, data: { status: 'draft', source: { file: 'intent.md', markdown: '# Intent\n' } } };
  assert.equal(P.isPausedRun(o, ITEMS), true);
  assert.equal(P.isPausedRun({ ...o, item: ITEMS[2].item, runId: 'r3' }, ITEMS), false, 'a stopped run is not paused');
  o.paused = P.isPausedRun(o, ITEMS);
  const p = P.primaryAction(o, ITEMS);
  assert.equal(p.action, 'resume');
  assert.equal(p.label, 'Resume');
  assert.equal(p.disabled, false);
  let resumed = 0;
  P.click({ dataset: { docsPrimary: 'resume' } }, { resume: () => { resumed += 1; } });
  assert.equal(resumed, 1);
});
