const { readSections } = require('./reading-steps.js');
// #671 the Documents screens (fronts/plan/views/docs/docs.js, #647) match the spec's mockups
// (docs/work/write-doc/images/mock-1..5.jpg and living-doc.jpg). The real page in the renderer harness
// (packages/ui-kit/test/renderer-app-harness.js) with a fake window.api; the contract is the testids and
// the English texts of the mockups: the item cards (stage track, state badge) and the New item composer
// (#319), the editor (stepper, title bar, contents, toolbar, reader anchors, writer panel), the changes
// by request, the review with anchored notes and the sign-off gate. The #647 behaviour is unchanged.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');

const ITEMS = [
  { item: 'write-doc', stage: 'design', docs: [
    { doc: 'intent', file: 'docs/work/write-doc/intent.md', status: 'accepted', translation: 'intent.pt-BR.md' },
    { doc: 'spec', file: 'docs/work/write-doc/spec.md', status: 'draft', translation: 'spec.pt-BR.md' },
  ] },
  { item: 'offline-mode', stage: 'intent', docs: [
    { doc: 'intent', file: 'docs/work/offline-mode/intent.md', status: 'draft', translation: 'intent.pt-BR.md' },
  ] },
];

const SPEC_MD = [
  '# Write doc',
  '',
  '## Requirements',
  '',
  '**R1. Documents screen.** The list of the work items and their documents.',
  '',
  '**R2. The living document.** The document is edited by request, one commit each.',
  '',
  '## Design',
  '',
  'The editor draws the document in a sandboxed page.',
  '',
].join('\n');
const SPEC_DOC = { item: 'write-doc', doc: 'spec', status: 'draft', source: { file: 'docs/work/write-doc/spec.md', markdown: SPEC_MD }, translation: null };

const CHANGES = {
  changes: [
    { commit: 'c1aaaaaaaa', messageId: 'req-1', subject: 'Shorten the summary', files: ['docs/work/write-doc/spec.md'], undone: false },
    { commit: 'c2bbbbbbbb', messageId: 'req-2', subject: 'Add the offline case to R1', files: ['docs/work/write-doc/spec.md'], undone: false },
  ],
  unreviewed: ['c2bbbbbbbb'],
  base: 'abc123',
};

const REVIEW = {
  type: 'step.finished', step_id: 'review', output: {
    score: 8.4, summary: 'ok',
    checks: [
      { name: 'Every decision has options and a recommendation', result: 'pass' },
      { name: 'Costs say what is estimated', result: 'note' },
    ],
    notes: [{ anchor: 'costs', severity: 'minor', quote: 'about $1–2', text: 'Say which figures come from the estimate.' }],
  },
};
const EDIT_GATE = { type: 'approval.requested', approval_id: 'a3', step_id: 'edit', edit: { agent: 'writer' } };
const APPROVAL_GATE = { type: 'approval.requested', approval_id: 'a7', step_id: 'approval', choices: ['accept', 'revise'] };

// The Documents screen of a project with a folder; `api` overrides the defaults.
async function editorApp(api = {}) {
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1', developerMode: true }),
      listDocItems: async () => ITEMS,
      readDoc: async () => SPEC_DOC,
      listDocChanges: async () => ({ changes: [], unreviewed: [], base: 'abc123' }),
      startRun: async () => ({ runId: 'r9' }),
      ...api,
    },
  });
  await app.boot();
  app.run("showView('docs')");
  await app.settle(10);
  return app;
}
// the spec of write-doc open, followed from run r1 with `events`
async function openSpec(app, events = []) {
  await app.run("DocsActions.openDoc('write-doc', 'spec')");
  await app.settle(10);
  if (events.length) {
    await app.run(`DocsActions.follow('r1', ${JSON.stringify(events)})`);
    await app.settle(10);
  }
}

const elementsOf = (app) => [...app.elements.values(), ...app.created];
// all the markup the page's elements hold, the view's own markup and modals included
const allMarkup = (app) => elementsOf(app).map((e) => e.innerHTML || '')
  .concat(app.defs.get('docs')?.markup || '', app.defs.get('docs')?.modals || '').join('\n');
// the markup and the attributes the elements carry (a placeholder set on a created textarea)
const everything = (app) => [allMarkup(app), ...elementsOf(app).flatMap((e) => [e.placeholder || '', ...Object.values(e.attrs || {})])].join('\n');
// the reader page(s): every iframe's srcdoc
const srcdocs = (app) => elementsOf(app).map((e) => (typeof e.srcdoc === 'string' ? e.srcdoc : '')).join('\n');

// The markup of each element carrying data-testid="<id>" (its opening tag through its closing tag).
const fragments = (html, id) => elementsWith(html, `data-testid="${id}"`);
// the markup of each element whose opening tag carries the attribute `mark` (e.g. role="tab")
function elementsWith(html, mark) {
  const out = [];
  let from = 0;
  for (;;) {
    const at = html.indexOf(mark, from);
    if (at < 0) return out;
    const start = html.lastIndexOf('<', at);
    const tag = /^<([a-zA-Z][\w-]*)/.exec(html.slice(start))?.[1];
    const re = new RegExp(`<(/?)${tag}(?=[\\s>/])[^>]*>`, 'g');
    re.lastIndex = start;
    let depth = 0;
    let end = html.length;
    for (let m = re.exec(html); m; m = re.exec(html)) {
      if (m[1]) depth -= 1;
      else if (!m[0].endsWith('/>')) depth += 1;
      if (depth === 0) { end = m.index + m[0].length; break; }
    }
    out.push(html.slice(start, end));
    from = at + mark.length;
  }
}
const fragment = (html, id) => fragments(html, id)[0] || '';
const has = (html, id) => html.includes(`data-testid="${id}"`);
const row = (app, item) => fragments(allMarkup(app), 'docs-item-card').find((f) => f.includes(`data-item="${item}"`)) || '';
// a card's track as `stage=status`, in order (#319)
const track = (card) => [...card.matchAll(/data-stage="(\w+)" data-status="(\w+)"/g)].map((m) => `${m[1]}=${m[2]}`).join(' ');

// ---- mock-1: Documents and New item (#319: the frozen mockup documentos-proposta@2026-12-06) ----------------
test('#671 the Documents library has search, type and creation controls', async () => {
  const html = allMarkup(await editorApp());
  for (const id of ['docs-search', 'docs-type', 'docs-new-trigger']) assert.ok(html.includes(id), id);
});

test('#671 the item card shows its stage track with the done stages done and the next one waiting', async () => {
  const app = await editorApp();
  assert.equal(track(row(app, 'write-doc')), 'intent=done spec=waiting plan=pending roadmap=pending');
  assert.equal(track(row(app, 'offline-mode')), 'intent=waiting spec=pending plan=pending roadmap=pending');
});

test('#671 the item card shows a badge with its state in words', async () => {
  const app = await editorApp();
  assert.match(text(fragment(row(app, 'write-doc'), 'docs-item-badge')), /Draft ready/);
  assert.match(text(fragment(row(app, 'offline-mode'), 'docs-item-badge')), /Draft ready/);
});

test('#671 the item card of a document a writer run is writing says it is being written', async () => {
  const app = await editorApp({ listDocItems: async () => [{ ...ITEMS[0], runId: 'r1', runDoc: 'spec', runStatus: 'running', runStep: 'draft' }] });
  const card = row(app, 'write-doc');
  assert.match(track(card), /spec=running/);
  assert.notEqual(text(fragment(card, 'docs-item-badge')), '');
});

test('#671 the new document form keeps the title, idea and inline attachment together', async () => {
  const html = allMarkup(await editorApp());
  for (const id of ['docs-new-idea', 'docs-new-title', 'docs-new-attach', 'docs-new-start']) assert.ok(html.includes(id), id);
});

// ---- living-doc.jpg + mock-2: the editor ----------------------------------------------------------
// #566: the editor's steps are Intent / Spec / Plan / Roadmap, each with its state in words, the file name only in a step button's title
test('#671 the editor stepper shows the four document steps in order with the open document current, its Draft badge in the head (#261)', async () => {
  const app = await editorApp();
  await openSpec(app);
  const html = allMarkup(app);
  assert.equal(has(html, 'doc-stepper'), true, 'no doc-stepper');
  const steps = fragments(fragment(html, 'doc-stepper'), 'doc-step');
  const expected = ['Intent', 'Spec', 'Plan', 'Roadmap']; // #566: no Build / Shipped / Maintain in the editor
  assert.equal(steps.length, 4, 'not four steps'); // #566: four steps
  expected.forEach((name, i) => {
    const st = text(steps[i]);
    assert.equal(st.includes(i === 0 ? '✓' : String(i + 1)) && st.includes(name), true, `step ${i + 1} is not ${name}: ${st}`);
  });
  assert.equal(text(steps[0]).includes('intent.md'), false, 'the file name is shown'); // #566: the file name only in the title
  assert.equal(steps[0].includes('title="intent.md"'), true, 'the Intent step button has no title with its file'); // #566: the file name in the step button's title
  assert.deepEqual(steps.map((s) => /^<[^>]*aria-current="step"/.test(s)), [false, true, false, false]); // #566: four steps
  // #566: each step says its state in words (doc-step-state): the open Spec "Draft", the accepted Intent "Approved"
  assert.equal(text(fragment(steps[1], 'doc-step-state')), 'Draft');
  assert.equal(text(fragment(steps[0], 'doc-step-state')), 'Approved');
  assert.equal(text(fragment(html, 'doc-status')).includes('Draft'), true, 'the head has no Draft badge');
});

test('#671 the editor title bar names the item and the document version, and the folder line shows docs/work/<item>/', async () => {
  const app = await editorApp();
  await openSpec(app);
  const html = allMarkup(app);
  assert.match(text(fragment(html, 'doc-titlebar')), /Documents\s+write-doc/);
  assert.match(text(fragment(html, 'doc-version')), /spec\.md\s*·\s*v\d+/);
  assert.equal(text(html).includes('docs/work/write-doc/'), true, 'no folder line');
});

// #325 the section list took the contents' place; the Markdown source is the toolbar's
test('#671 the section list shows the stage and the headings; the toolbar keeps the markdown source', async () => {
  const app = await editorApp();
  await openSpec(app);
  const html = allMarkup(app);
  const list = text(String(app.el('#docs-section-items').innerHTML || ''));
  for (const s of ['Spec sections', 'Requirements']) {
    assert.equal(list.includes(s), true, `the section list has no "${s}": ${list}`);
  }
  assert.equal(text(fragment(html, 'doc-source')), 'Markdown source');
});

// #362 the view tabs follow frame C1: One at a time, Whole document, and the git view behind Compare versions
test('#671 the toolbar has the One at a time, Whole document and Compare versions tabs, no EN / PT switch (#332), and the sign-off at the edit gate', async () => {
  const app = await editorApp();
  await openSpec(app, [EDIT_GATE]);
  const html = allMarkup(app);
  const bar = fragment(html, 'doc-toolbar');
  assert.equal(bar !== '', true, 'no doc-toolbar');
  const tabs = elementsWith(bar, 'role="tab"').map(text);
  assert.deepEqual(tabs, ['One at a time', 'Whole document', 'Compare versions']);
  assert.deepEqual([fragment(html, 'doc-lang-en'), fragment(html, 'doc-lang-pt')], ['', ''], 'an EN / PT switch drawn'); // #332 one language shown
  assert.equal(text(fragment(html, 'doc-versions')), 'Compare versions', 'no Compare versions tab');
  assert.equal(text(fragment(html, 'docs-next-step')), 'Approve the spec and write the plan'); // #566: "Go to the Plan" became "Approve the spec and write the plan"; #325 the next step bar's (#366 the sign-off, #384 named by where it goes)
});

test('#671 the reader page anchors each requirement and shows its stage and file kicker', async () => {
  const app = await editorApp();
  await openSpec(app);
  const page = srcdocs(app);
  assert.equal(page.includes('id="spec-r1"'), true, 'R1 has no id="spec-r1"');
  assert.equal(text(page).includes('#spec-r1'), true, 'no visible #spec-r1 label');
  assert.match(text(page), /SPEC · SPEC\.MD/i);
});

test('#671 the writer panel shows the writer, the selection, the placeholder, no Apply now / Queue choice and Attach image', async () => {
  const app = await editorApp();
  await openSpec(app, [EDIT_GATE]);
  const html = allMarkup(app);
  const all = everything(app);
  assert.equal(has(html, 'doc-writer-panel'), true, 'no doc-writer-panel');
  // #328 frame C3: the drawer's header row (drawn into docs-writer-head) reads "Ask for a change" (#567; pt-BR "Pedir uma mudança")
  assert.equal(has(fragment(html, 'doc-writer-panel'), 'docs-writer-head'), true, 'the panel has no header row');
  assert.match(html, /docs-writer-title[\s\S]*?Writer<\/h3>/);
  assert.equal(text(html).includes('Entire section'), true, 'no "Selected:"');
  assert.equal(all.includes('What do you want to change?'), true, 'no placeholder');
  // #566: the Apply now / Queue toggle was removed (a request waits by itself while the writer is busy)
  assert.deepEqual([fragment(html, 'doc-apply-now'), fragment(html, 'doc-queue')], ['', '']);
  assert.equal(html.includes('data-docs-mode'), false, 'a data-docs-mode toggle drawn'); // #566: no mode toggle
  assert.equal(text(fragment(html, 'doc-attach-image')).includes('Attach image'), true, 'no Attach image');
});

// ---- mock-3: changes by request -------------------------------------------------------------------
async function withChanges() {
  const app = await editorApp({
    listDocItems: async () => [{ ...ITEMS[0], runId: 'r1', runDoc: 'spec' }, ITEMS[1]],
    listActiveRuns: async () => [{ runId: 'r1', gates: [{ approval_id: 'a3', step_id: 'edit', edit: { agent: 'writer' } }] }],
    listDocChanges: async () => CHANGES,
  });
  await app.click('#docs-list', { dataset: { item: 'write-doc', docsOpen: 'spec', run: 'r1' } });
  await app.settle(10);
  return app;
}

test('#671 each change by request is a card with its version, its quoted request and its review state', async () => {
  const app = await withChanges();
  // #362 the changes by request are the git view's (Compare versions), no longer under the sections
  await app.click('#t-compare-versions', { dataset: { docsTab: 'diff' }, within: ['#docs-editor'] });
  await app.settle(10);
  const html = allMarkup(app);
  assert.equal(text(html).includes('Changes by request'), true);
  const cards = fragments(html, 'doc-change');
  const first = cards.find((c) => c.includes('Shorten the summary')) || '';
  const second = cards.find((c) => c.includes('Add the offline case to R1')) || '';
  const version = (c) => Number((/\bv(\d+)\b/.exec(text(c)) || [])[1]);
  assert.equal(Number.isFinite(version(first)) && Number.isFinite(version(second)), true, 'a card has no v<n> label');
  assert.equal(version(second) > version(first), true, 'the later change has no higher version');
  assert.match(text(second), /[“"]Add the offline case to R1[”"]/);
  assert.equal(text(fragment(first, 'doc-change-state')), 'reviewed');
  assert.equal(text(fragment(second, 'doc-change-state')), 'unreviewed');
  assert.match(text(fragment(html, 'doc-unreviewed-count')), /^1 change to review$/); // #362 in words, singular
});

test('#671 the detail of the first unreviewed change shows its versions, file, Undo this change, Mark reviewed and the footnote', async () => {
  const app = await withChanges();
  const html = allMarkup(app);
  const detail = fragment(html, 'doc-change-detail');
  const t = text(detail);
  assert.match(t, /v\d+\s*→\s*v\d+/);
  assert.equal(t.includes('spec.md'), true, 'the detail names no file');
  assert.equal(t.includes('Add the offline case to R1'), true, 'the detail is not the first unreviewed change');
  assert.equal(text(fragment(detail, 'doc-undo-change')), 'Undo this change');
  assert.equal(text(fragment(detail, 'doc-mark-reviewed')), 'Mark reviewed');
  assert.equal(t.includes('Only the sections this request touched are highlighted; everything else is greyed out.'), true, 'no footnote');
});

// ---- mock-4: review with anchored notes ----------------------------------------------------------
// #329 the score is the verdict (coloured by quality, in words) and the notes are grouped by section, an
// anchor matching no section under General
test('#829 a legacy verdict event leaves the rubric, quotes and review actions invisible', async () => {
  const app = await editorApp();
  await openSpec(app, [REVIEW]);
  const html = allMarkup(app);
  assert.equal(fragment(html, 'docs-review-verdict'), '');
  assert.deepEqual(fragments(html, 'doc-review-check'), []);
  assert.equal(fragment(html, 'docs-review-note'), '');
  assert.doesNotMatch(text(html), /Say which figures come from the estimate/);
});

test('#671 the sign-off gate: the accept is the next step, no Back to editing / Stop in the bar, the front matter in ⋯ › Details', async () => {
  const app = await editorApp({ listDocChanges: async () => ({ ...CHANGES, unreviewed: ['c1aaaaaaaa', 'c2bbbbbbbb'] }) });
  await openSpec(app, [REVIEW, APPROVAL_GATE]);
  const html = allMarkup(app);
  assert.equal(fragment(html, 'doc-signoff'), '', 'the sign-off panel is still drawn over the spec');
  assert.equal(fragments(html, 'doc-gate-accept').length, 0, 'the accept is repeated outside the next step bar');
  assert.equal(fragment(html, 'doc-gate-details'), '', 'Details open by default'); // #566: Details closed by default
  assert.deepEqual([fragment(html, 'doc-gate-revise'), fragment(html, 'doc-gate-cancel')], ['', '']); // #566: Back to editing and Stop left the bar
  await app.click('#docs-editor', { dataset: { docsDetails: '' } }); // #566: ⋯ › Details
  await app.settle(10);
  assert.match(text(fragment(fragment(allMarkup(app), 'doc-gate-details'), 'doc-gate-frontmatter')), /status: draft\s*→\s*signed off/);
});

test('#671 the sign-off (Go to the Plan, #384) still accepts the document before it answers accept', async () => {
  const app = await editorApp();
  await openSpec(app, [REVIEW, APPROVAL_GATE]);
  app.run('confirmDialog = async () => true');
  await readSections(app);
  await app.click('#docs-editor', { dataset: { docsRead: 'approve' } });
  await app.settle(10);
  assert.deepEqual(app.callsTo('acceptDoc').map((a) => [a[1], a[2]]), [['write-doc', 'spec']]);
  assert.deepEqual(app.callsTo('resolveApproval').map((a) => [a[0], a[1]]), [['a7', 'accept']]);
  const order = app.apiCalls.map(([n]) => n).filter((n) => n === 'acceptDoc' || n === 'resolveApproval');
  assert.deepEqual(order, ['acceptDoc', 'resolveApproval']);
});
