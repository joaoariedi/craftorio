// #569 the Documents screen says what happened, in the interface's language (fronts/plan/views/docs/docs.js,
// docs-notes.js): a note whose change left the text as it was (docs:apply-request { commit: null, unchanged: true })
// says so in plain words (#808: open, never closed as already covered), never "Command failed: git … commit"; an undo a later change is
// in the way of (docs:undo { commit: null, blockedBy }) is said in plain words naming that change, with "Open that
// change" (Compare versions on it), never "A later change touches the same lines as <hash>".
// The real page in the renderer harness (packages/ui-kit/test/renderer-app-harness.js) with a fake window.api.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');

const ITEM = 'write-doc';
const SPEC = `docs/work/${ITEM}/spec.md`;
const MD = ['# Write doc', '', '## Requirements', '', '**R1. List.** The screen lists the items.', '', '## Design', '', 'A table.', ''].join('\n');
const EDIT_GATE = { type: 'approval.requested', approval_id: 'a3', step_id: 'edit', edit: { agent: 'writer' } };
const NOTE = { anchor: 'spec-r1', severity: 'minor', text: 'Say that the screen lists the items.' };
const REVIEW = { type: 'step.finished', step_id: 'review', output: { score: 8, summary: 'ok', checks: [], notes: [NOTE] } };
const CHANGES = [
  { commit: 'c1aaaaaaaa', messageId: 'req-1', subject: 'Say what the list shows', files: [SPEC] },
  { commit: 'c2bbbbbbbb', messageId: 'req-2', subject: 'Say it shorter', files: [SPEC] },
];
const BEFORE = MD.replace('lists the items', 'lists things');

async function editor(api) {
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1' }),
      listDocItems: async () => [{ item: ITEM, stage: 'design', runId: 'r1', runDoc: 'spec', docs: [
        { doc: 'intent', file: `docs/work/${ITEM}/intent.md`, status: 'accepted', translation: null },
        { doc: 'spec', file: SPEC, status: 'draft', translation: null },
      ] }],
      listActiveRuns: async () => [{ runId: 'r1', gates: [{ approval_id: 'a3', step_id: 'edit', edit: { agent: 'writer' } }] }],
      readDoc: async () => ({ item: ITEM, doc: 'spec', status: 'draft', source: { file: SPEC, markdown: MD }, translation: null }),
      listDocChanges: async () => ({ changes: [], unreviewed: [], base: 'abc123' }),
      requestEdit: async () => ({ output: { source_text: '**R1. List.** The screen lists the items.', reply: 'Done.' } }),
      resolveApproval: async () => ({}),
      ...api,
    },
  });
  app.sandbox.DocsPrimary.MANUAL_REVIEW = true; // Exercise the dormant review controls.
  await app.boot();
  app.sandbox.I18n.setLanguage('pt-BR');
  app.run("showView('docs')");
  await app.settle(10);
  await app.click('#docs-list', { dataset: { item: ITEM, docsOpen: 'spec', run: 'r1' } });
  await app.settle(10);
  return app;
}

const html = (app) => [...app.elements].filter(([k]) => /^#docs-/.test(k)).map(([, e]) => String(e.innerHTML || '')).join('\n');
const toast = (app) => text(String(app.el('#toast').innerHTML || ''));
// the drawn button carrying `attr` (its data-* replayed on a fake target, bubbling through the editor)
let clicks = 0;
async function press(app, attr) {
  const m = new RegExp(`<button\\b[^>]*${attr}="([^"]*)"[^>]*>`).exec(html(app));
  assert.ok(m, `no button with ${attr}`);
  const attrs = Object.fromEntries([...m[0].matchAll(/(data-[\w-]+)="([^"]*)"/g)].map((x) => [x[1], x[2]]));
  const dataset = Object.fromEntries(Object.entries(attrs).map(([k, v]) => [k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase()), v]));
  clicks += 1;
  await app.click(`#t-569-${clicks}`, { dataset, attrs, within: ['#docs-notes', '#docs-section-pane', '#docs-editor'] });
  await app.settle(20);
}

// #808 the note stays open, the writer's words as the reason (renderer-docs-unchanged-808.test.js)
test('#569 Apply on a note the writer left as it was: the person is told in plain words, no git error', async () => {
  const app = await editor({ applyDocRequest: async () => ({ commit: null, unchanged: true, problems: [] }) });
  await app.run(`DocsActions.follow('r1', ${JSON.stringify([REVIEW, EDIT_GATE])})`);
  await app.settle(10);
  assert.match(html(app), /data-docs-note-apply=/, 'the note is not listed');
  await press(app, 'data-docs-note-apply');
  assert.match(text(html(app)), /O Escritor não mudou o texto: Done\./, 'the note does not say nothing changed');
  assert.equal(/Command failed|commit -q/.test(text(html(app)) + toast(app)), false, 'a git error is shown');
});

test('#569 an undo a later change is in the way of: plain words in pt-BR naming that change, and Open that change', async () => {
  const app = await editor({
    listDocChanges: async () => ({ changes: CHANGES.map((c) => ({ ...c, undone: false })), unreviewed: ['c1aaaaaaaa'], base: 'abc123' }),
    readDocAt: async (project, item, d, commit) => ({ item, doc: d, commit, file: SPEC, before: BEFORE, after: MD, translation: null }),
    undoDocChange: async () => ({ commit: null, blockedBy: { commit: 'c2bbbbbbbb', subject: 'Say it shorter' } }),
    markDocReviewed: async () => [],
  });
  await app.run(`DocsActions.follow('r1', ${JSON.stringify([EDIT_GATE])})`);
  await app.settle(10);
  await press(app, 'data-docs-undo');
  const said = toast(app);
  assert.match(said, /não pode ser desfeita/, `the toast: "${said}"`);
  assert.match(said, /Say it shorter/, 'the later change is not named');
  assert.equal(/c2bbbbbb|c1aaaaaa|A later change/.test(said + text(html(app))), false, `a hash or English shown: "${said}"`);
  assert.match(said, /Abrir aquela mudança/, 'no action to the later change');
  await app.click('[data-toast-action]', { dataset: { toastAction: '' }, within: ['#toast'] });
  await app.settle(10);
  assert.match(html(app), /aria-selected="true" data-docs-tab="diff"/, 'Compare versions is not opened');
  assert.match(html(app), /data-testid="doc-change" data-docs-change="c2bbbbbbbb"[^]*?docs-change open|class="docs-change[^"]* open" data-testid="doc-change" data-docs-change="c2bbbbbbbb"/, 'the later change is not the one opened');
});
