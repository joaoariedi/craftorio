// #648 (phase 2 of #636, docs/work/write-doc/spec.md R5, R14): "Several writers" (Arena mode) in the
// write-doc draft. The New item panel of the Documents screen (fronts/plan/views/docs, #647/#671) had
// the option drawn but disabled; with phase 2 it can be turned on. Acceptance test, written before the
// code: the real page in the renderer harness with a fake window.api.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('@craftorio/ui-kit/test/renderer-app-harness');
const { localDay } = require('../../../../packages/shared/doc-model');

// startRun answers, in order (the last one repeats): e.g. an ended run's kept work, then a run
async function docsApp({ answers = [{ runId: 'r9' }], documents = null } = {}) {
  let n = 0;
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1', developerMode: true, ...(documents ? { language: { documents } } : {}) }),
      listDocItems: async () => [],
      readDoc: async (projectId, item, doc) => ({ item, doc, status: 'draft', source: { file: `docs/work/${item}/${doc}.md`, markdown: '# Doc\n' }, translation: null }),
      listDocChanges: async () => ({ changes: [], unreviewed: [], base: 'abc123' }),
      startRun: async () => answers[Math.min(n++, answers.length - 1)],
    },
  });
  await app.boot();
  app.run("showView('docs')");
  await app.settle(10);
  return app;
}

// the opening tag of the element carrying data-testid="<id>" in the page's markup, or ''
function openingTag(app, id) {
  const html = [...app.elements.values(), ...app.created].map((e) => e.innerHTML || '')
    .concat(app.defs.get('docs')?.markup || '', app.defs.get('docs')?.modals || '').join('\n');
  const at = html.indexOf(`data-testid="${id}"`);
  if (at < 0) return '';
  const start = html.lastIndexOf('<', at);
  return html.slice(start, html.indexOf('>', at) + 1);
}

test('#648 a new Intent starts with a single writer', async () => {
  assert.equal(openingTag(await docsApp(), 'docs-new-writers'), '');
});
const plain = (v) => JSON.parse(JSON.stringify(v ?? null)); // a page object as a plain one
async function startNewItem(app, idea) {
  const box = app.el('#docs-new-idea');
  box.value = idea;
  box.dataset.testid = 'docs-new-idea';
  for (const fn of app.el('#docs-new-item').listeners.input || []) await fn({ type: 'input', target: box });
  await app.click('#docs-new-start', { dataset: { testid: 'docs-new-start' }, within: ['#docs-new-item'] });
  await app.settle(20);
}

test('#648 a new item with "Several writers" off sends no writers input (the workflow\'s one writer)', async () => {
  const app = await docsApp();
  await startNewItem(app, 'Export runs as CSV');
  const starts = app.callsTo('startRun');
  assert.equal(starts.length, 1);
  assert.equal('writers' in starts[0][0].inputs, false, JSON.stringify(plain(starts[0][0].inputs)));
});

// #580 (lost once in a merge, #567): documents read in Português (Brasil) ask the writer to keep their translation
test('#580 a new item read in pt-BR starts write-doc with docs_translation pt-BR; read in English, without it', async () => {
  const pt = await docsApp({ documents: 'pt-BR' });
  await startNewItem(pt, 'Export runs as CSV');
  assert.equal(pt.callsTo('startRun')[0]?.[0].inputs.docs_translation, 'pt-BR', JSON.stringify(plain(pt.callsTo('startRun')[0]?.[0].inputs)));
  const en = await docsApp({ documents: 'en' });
  await startNewItem(en, 'Export runs as CSV');
  assert.equal('docs_translation' in en.callsTo('startRun')[0][0].inputs, false, JSON.stringify(plain(en.callsTo('startRun')[0][0].inputs)));
});

// ---- an ended run of the item kept work (#112/#170): from scratch, or nothing --------------------------

const KEPT = { kept: { runId: 'old-run', branch: 'write-doc/export-runs-as-csv' } };

test('#648 kept work, the owner starts from scratch: the same run is asked again, confirmed, and its editor opens', async () => {
  const app = await docsApp({ answers: [KEPT, { runId: 'r10' }] });
  app.run("window.keptWorkDialog = async () => 'scratch';");
  const out = await app.run("writeDocForCard({ projectId: 'p1', cardId: 'c1', title: 'Export runs as CSV' })");
  await app.settle(20);
  assert.equal(out, 'r10');
  const starts = app.callsTo('startRun').map(([req]) => plain(req));
  assert.equal(starts.length, 2);
  assert.equal(starts[0].confirmed, undefined);
  assert.equal(starts[1].confirmed, true);
  assert.deepEqual(starts[1].inputs, starts[0].inputs, 'the retry starts the same document');
  assert.equal(app.callsTo('readDoc').length > 0, true, 'the editor opened');
});

test('#648 kept work, the owner keeps it: no new run, no editor, writeDocForCard gives null', async () => {
  const app = await docsApp({ answers: [KEPT] });
  app.run("window.keptWorkDialog = async () => 'keep';");
  const out = await app.run("writeDocForCard({ projectId: 'p1', cardId: 'c1', title: 'Export runs as CSV' })");
  await app.settle(20);
  assert.equal(out, null);
  assert.equal(app.callsTo('startRun').length, 1);
  assert.equal(app.callsTo('readDoc').length, 0, 'no editor opened');
});

test('#648 kept work on a new item: from scratch keeps the interview in the confirmed run', async () => {
  const app = await docsApp({ answers: [KEPT, { runId: 'r11' }] });
  app.run("window.keptWorkDialog = async () => 'scratch';");
  await startNewItem(app, 'Export runs as CSV');
  const starts = app.callsTo('startRun').map(([req]) => plain(req));
  assert.equal(starts.length, 2);
  assert.equal(starts[1].confirmed, true);
  assert.equal(starts[1].inputs.interview, true);
});

// ---- Enrich on a Backlog issue (views/backlog/backlog.js enrichIssue → writeDocForCard) ---------------

test('#648 Enrich writes the issue\'s spec: item issue-<n>-<title>, document spec, the issue linked to the run', async () => {
  const app = await docsApp({ answers: [{ runId: 'r12' }] });
  const issue = { number: 42, url: 'https://github.com/o/r/issues/42', title: 'Export runs as CSV' };
  const out = await app.run(`writeDocForCard(${JSON.stringify({ projectId: 'p1', title: issue.title, issue, prompt: 'Issue #42: Export runs as CSV' })})`);
  await app.settle(20);
  assert.equal(out, 'r12');
  const [req] = app.callsTo('startRun').map(([r]) => plain(r));
  // #182: a new item's folder starts with the day it was created
  const item = `${localDay()}-issue-42-export-runs-as-csv`;
  assert.equal(req.inputs.item, item);
  assert.equal(req.inputs.document, 'spec');
  assert.equal(req.inputs.prompt, 'Issue #42: Export runs as CSV');
  assert.deepEqual(req.issues, [issue]);
  const reads = app.callsTo('readDoc').map(([p, it, doc]) => `${p}/${it}/${doc}`);
  assert.equal(reads.includes(`p1/${item}/spec`), true, JSON.stringify(reads));
});
