const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');

const ITEM = 'write-doc';
const OUTPUT = { score: 7, summary: 'Clear problem; R2 is vague.', notes: [{ anchor: 'intent-problem', severity: 'minor', text: 'Name who exports the file.' }] };
const EDIT_GATE = {
  type: 'approval.requested', approval_id: 'a3', step_id: 'edit', edit: { agent: 'writer' },
  choices: [{ id: 'review_again', label: 'Review again' }, { id: 'accept', label: 'Accept intent' }, { id: 'stop', label: 'Stop without accepting' }],
};

// changes: docs:changes' commits; reviewed: the ones the recorded review read
async function reopened({ changes, reviewed, output = OUTPUT }) {
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1' }),
      listDocItems: async () => [{ item: ITEM, stage: 'intent', docs: [{ doc: 'intent', file: `docs/work/${ITEM}/intent.md`, status: 'draft', translation: null }] }],
      readDoc: async (_p, item, doc) => ({ item, doc, status: 'draft', source: { file: `docs/work/${item}/${doc}.md`, markdown: '# Doc\n\n## Problem\n\nText.\n' }, translation: null }),
      listDocChanges: async () => ({ changes, unreviewed: [], base: 'abc123', review: { visit: 1, output, reviewed } }),
      acceptDoc: async () => ({}),
      resolveApproval: async () => ({}),
    },
  });
  await app.boot();
  app.run("showView('docs')");
  await app.settle(10);
  app.run('confirmDialog = function () { return Promise.resolve(true); };');
  await app.run(`DocsActions.openDoc('${ITEM}', 'intent')`);
  await app.settle(10);
  // the run already waits at the edit gate: no step.finished of the review reaches this editor
  await app.run(`DocsActions.follow('r1', ${JSON.stringify([EDIT_GATE])})`);
  await app.settle(20);
  return app;
}

const html = (app, sel) => String(app.el(sel).innerHTML || '');
const markup = (app) => ['#docs-toolbar-box', '#docs-gate', '#docs-editor-head', '#docs-verdict', '#docs-notes'].map((s) => html(app, s)).join('\n');
// the visible labels of the elements whose open tag carries `mark`
function labelsOf(source, mark) {
  const out = [];
  for (let at = source.indexOf(mark); at >= 0; at = source.indexOf(mark, at + mark.length)) {
    const start = source.lastIndexOf('<', at);
    const tag = /^<([a-zA-Z][\w-]*)/.exec(source.slice(start))?.[1];
    const close = source.indexOf(`</${tag}>`, start);
    out.push(text(source.slice(start, close < 0 ? source.length : close + tag.length + 3)));
  }
  return out;
}

test('#829 older recorded verdicts stay hidden when reopened at the edit gate', async () => {
  const app = await reopened({ changes: [{ commit: 'c1', subject: 'Shorten the problem' }], reviewed: ['c1'] });
  assert.equal(html(app, '#docs-verdict'), '');
  assert.doesNotMatch(text(html(app, '#docs-notes')), /Name who exports the file/);
  assert.deepEqual(labelsOf(markup(app), 'data-docs-primary'), ['Approve the intention and write the spec']);
});

test('#829 reopening after a writer change offers sign-off without another review', async () => {
  const app = await reopened({
    changes: [{ commit: 'c1', subject: 'Shorten the problem' }, { commit: 'c2', subject: 'Name who exports the file' }],
    reviewed: ['c1'],
  });
  assert.deepEqual(labelsOf(markup(app), 'data-docs-primary'), ['Approve the intention and write the spec']);
  assert.deepEqual(labelsOf(markup(app), 'data-docs-gate="review_again"'), []);
  assert.equal(html(app, '#docs-verdict'), '');
});
