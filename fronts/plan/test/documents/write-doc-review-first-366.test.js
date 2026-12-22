const { readSections } = require('./reading-steps.js');
// #366 Write doc: the draft comes out already reviewed (owner's decision). workflows/write-doc.yaml goes
// draft (one writer, or the Arena mode's compete then draft) → review (the reviewer, at once) → edit (the
// human_edit gate, opened with the verdict and the notes pinned to the sections). At the edit gate the
// person still asks for edits; then "Review again" (secondary: the reviewer once more, back to the edit
// gate) and the sign-off (Accept intent / Sign off spec / Accept plan) as the next step; with no change
// since the review, the sign-off directly. The gate's message and choices read in the interface language.
//
// Assumptions this file pins (the developer may rename them, together with these tests):
// - the edit gate's choice ids: `review_again` (runs the review again) and `accept` (the sign-off);
// - the i18n keys of the Documents screen: `docs.review_again` ("Review again" / "Revisar de novo") and
//   `docs.review_before_changes` (the verdict marked as given before the person's changes);
// - the "Review again" button carries data-docs-gate="review_again" and data-testid="docs-review-again";
// - with #329 (main): the verdict is drawn in #docs-verdict (docs-review-verdict, #567 "8 of 10"), and its "before your
//   changes" mark goes there too; while a review note is open the sign-off waits, off with "1 open note", and "Apply 1
//   note" is a ghost beside it (#384), so the sign-off tests below use a review with no note;
// - #384 the bar names the intent's sign-off by where it goes: "Go to the Spec" (the gate's choice keeps its label).
// The whole simulated runs are in packages/engine/test/slow/run/write-doc-review-first-366.slow.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadWorkflow } = require('@craftorio/engine/engine/workflow');
const { root } = require('@craftorio/engine/test/engine-helpers');
const { render, evalExpr, inputDefaults } = require('@craftorio/engine/engine/run/templates');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');

const load = () => loadWorkflow(path.join(root, 'workflows', 'write-doc.yaml'));
const catalog = (lang) => JSON.parse(fs.readFileSync(path.join(root, 'packages', 'shared', 'i18n', `${lang}.json`), 'utf8'));
const DOCS = ['intent', 'spec', 'plan'];

// the scope a transition / template is evaluated in (the inputs' defaults, the document, the review's visits)
function scope(wf, { document = 'intent', choice, reviewVisits = 1 } = {}) {
  const review = { visits: reviewVisits, output: { score: 8, summary: 'Clear; R2 is vague.', notes: [] } };
  return {
    inputs: { ...inputDefaults(wf), item: '2026-12-06-export-csv', project_path: 'sample-project', document },
    steps: { review, draft: { visits: 1, output: {} }, edit: { visits: 1, output: {} } },
    choice,
  };
}
// where a step goes: its first transition whose `when` holds (`goto`, plus the transition), else the next step
function nextOf(wf, id, ctx) {
  const i = wf.steps.findIndex((s) => s.id === id);
  const step = wf.steps[i];
  assert.ok(step, `no step ${id}`);
  const t = (step.transitions || []).find((x) => x.when === undefined || evalExpr(String(x.when), ctx));
  if (t) return { to: t.goto, t };
  return { to: wf.steps[i + 1]?.id || 'end', t: null };
}
const choiceOf = (wf, stepId, id) => (wf.steps.find((s) => s.id === stepId)?.choices || []).find((c) => c.id === id);

// ---- the workflow's graph -------------------------------------------------------------------------
test('#829 document drafts go to an internal review before the writer gate', () => {
  const wf = load();
  const ctx = scope(wf);
  assert.equal(nextOf(wf, 'draft', ctx).to, 'automatic_review');
  assert.equal(nextOf(wf, 'compete', ctx).to, 'draft');
  assert.equal(nextOf(wf, 'automatic_review', { ...ctx, output: { fixes: [] } }).to, 'edit');
  const fixes = [{ anchor: 'problem', text: 'Clarify the evidence already cited.' }];
  assert.equal(nextOf(wf, 'automatic_review', { ...ctx, output: { fixes } }).to, 'automatic_apply');
  assert.equal(nextOf(wf, 'automatic_apply', ctx).to, 'edit');
  for (const id of ['automatic_review', 'automatic_apply']) {
    const step = wf.steps.find((s) => s.id === id);
    assert.equal(step.on_error, 'edit');
    assert.equal(step.supervise, false);
  }
});

test('#829 the writer gate does not offer manual review and the legacy review still leads back to the edit', () => {
  const wf = load();
  assert.equal(choiceOf(wf, 'edit', 'review_again'), undefined);
  assert.equal(nextOf(wf, 'review', scope(wf)).to, 'edit');
});

test('#366 write-doc: accept at the edit gate goes to the sign-off or the merge, never to a new review', () => {
  const wf = load();
  assert.ok(choiceOf(wf, 'edit', 'accept'), `edit choices: ${(wf.steps.find((s) => s.id === 'edit')?.choices || []).map((c) => c.id).join(', ')}`);
  for (const document of DOCS) {
    const { to, t } = nextOf(wf, 'edit', scope(wf, { document, choice: 'accept' }));
    // #746: a plan's accept no longer goes on to file_issues (its issues are the Documents screen's separate step)
    const signOff = to === 'approval' || (to === 'end' && t?.merge === 'local');
    assert.equal(signOff, true, `${document}: edit accept goes to ${to} (merge: ${t?.merge})`);
  }
});

test('#366 write-doc: the edit gate\'s accept reads Accept intent / Sign off spec / Accept plan', () => {
  const wf = load();
  const accept = choiceOf(wf, 'edit', 'accept');
  assert.ok(accept, 'no accept choice at the edit gate');
  const labels = DOCS.map((document) => render(accept.label, scope(wf, { document })).trim());
  assert.deepEqual(labels, ['Accept intent', 'Sign off spec', 'Accept plan']);
});

// ---- the edit gate in the interface language ---------------------------------------------------------
test('#366 every choice of the edit gate has a label_key and a help_key found in the en and pt-BR catalogs', () => {
  const wf = load();
  const edit = wf.steps.find((s) => s.id === 'edit');
  const [en, pt] = [catalog('en'), catalog('pt-BR')];
  const missing = [];
  for (const c of edit.choices || []) {
    for (const field of ['label_key', 'help_key']) {
      if (!c[field]) { missing.push(`${c.id}: no ${field}`); continue; }
      for (const document of DOCS) {
        const key = render(c[field], scope(wf, { document })).trim();
        if (!(key in en)) missing.push(`${c.id}.${field} ${key} (en)`);
        if (!(key in pt)) missing.push(`${c.id}.${field} ${key} (pt-BR)`);
      }
    }
  }
  assert.deepEqual([...new Set(missing)], []);
  assert.deepEqual((edit.choices || []).map((c) => c.id), ['accept', 'stop']);
});

test('#366 the edit gate\'s message is rendered in pt-BR when the interface is in pt-BR, and no longer asks for Send to review', () => {
  const wf = load();
  const edit = wf.steps.find((s) => s.id === 'edit');
  const I18n = require('@craftorio/shared/i18n');
  const before = I18n.getLanguage();
  let en;
  let pt;
  try {
    I18n.setLanguage('en');
    en = render(edit.message, scope(wf)).trim();
    I18n.setLanguage('pt-BR');
    pt = render(edit.message, scope(wf)).trim();
  } finally {
    I18n.setLanguage(before);
  }
  assert.notEqual(pt, en, `the pt-BR message is the English one: ${pt}`);
  assert.equal(/Send it to review/i.test(en), false, en);
});

test('#366 the Documents screen\'s keys docs.review_again and docs.review_before_changes are in the en and pt-BR catalogs', () => {
  const [en, pt] = [catalog('en'), catalog('pt-BR')];
  assert.deepEqual([en['docs.review_again'], pt['docs.review_again']], ['Review again', 'Revisar de novo']);
  assert.deepEqual(['docs.review_before_changes'].map((k) => [typeof en[k], typeof pt[k], en[k] !== pt[k]]), [['string', 'string', true]]);
});

// ---- the Documents editor at the edit gate, after the review ------------------------------------------
// The real page in the renderer harness with a fake window.api (as renderer-docs-primary-action-263): the
// document opened, then the run's events: the review finished, then the edit gate. `changes` / `unreviewed`
// are docs:changes' (the requests' commits, the ones the reviewer has not read yet).
const ITEM = 'write-doc';
const NOTE = { anchor: 'intent-problem', severity: 'minor', text: 'Name who exports the file.' };
const reviewDone = (notes) => ({ type: 'step.finished', step_id: 'review', output: { score: 8, summary: 'Clear problem; R2 is vague.', notes } });
const EDIT_GATE = {
  type: 'approval.requested', approval_id: 'a3', step_id: 'edit', edit: { agent: 'writer' },
  choices: [{ id: 'review_again', label: 'Review again' }, { id: 'accept', label: 'Accept intent' }, { id: 'stop', label: 'Stop without accepting' }],
};

// #362 `looked`: the person already answered "Looks good" to the change the reviewer did not read (docs:changes: none
// unreviewed, its recorded review having read none of the changes), so none is left to review
async function editorAtEditGate({ changed = false, lang = 'en', notes = [], looked = false, manualReview = false } = {}) {
  const changes = changed ? [{ commit: 'c1', subject: 'Shorten the problem to one sentence' }] : [];
  const recorded = looked ? { review: { visit: 1, output: reviewDone(notes).output, reviewed: [] } } : {};
  const state = { unreviewed: looked ? [] : changes.map((c) => c.commit) };
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1' }),
      listDocItems: async () => [{ item: ITEM, stage: 'intent', docs: [{ doc: 'intent', file: `docs/work/${ITEM}/intent.md`, status: 'draft', translation: null }] }],
      readDoc: async (_p, item, doc) => ({ item, doc, status: 'draft', source: { file: `docs/work/${item}/${doc}.md`, markdown: '# Doc\n\n## Problem\n\nText.\n' }, translation: null }),
      listDocChanges: async () => ({ changes, unreviewed: [...state.unreviewed], base: 'abc123', ...recorded }),
      acceptDoc: async () => ({}),
      resolveApproval: async () => ({}),
    },
  });
  if (manualReview) app.sandbox.DocsPrimary.MANUAL_REVIEW = true;
  await app.boot();
  if (lang !== 'en') app.sandbox.I18n.setLanguage(lang);
  app.run("showView('docs')");
  await app.settle(10);
  app.run('confirmDialog = function () { return Promise.resolve(true); };');
  await app.run(`DocsActions.openDoc('${ITEM}', 'intent')`);
  await app.settle(10);
  await app.run(`DocsActions.follow('r1', ${JSON.stringify([reviewDone(notes), EDIT_GATE])})`);
  await app.settle(20);
  return app;
}


const markup = (app) => ['#docs-toolbar-box', '#docs-gate', '#docs-editor-head', '#docs-verdict', '#docs-notes'].map((s) => String(app.el(s).innerHTML || '')).join('\n');
// each element whose open tag carries `mark`: { label, attrs } (primitives only)
function elementsWith(html, mark) {
  const out = [];
  let from = 0;
  for (let at = html.indexOf(mark, from); at >= 0; at = html.indexOf(mark, from)) {
    const start = html.lastIndexOf('<', at);
    const tag = /^<([a-zA-Z][\w-]*)/.exec(html.slice(start))?.[1];
    const close = html.indexOf(`</${tag}>`, start);
    const whole = html.slice(start, close < 0 ? html.length : close + tag.length + 3);
    const open = whole.slice(0, whole.indexOf('>') + 1);
    const attrs = {};
    for (const m of open.replace(/^<[\w-]+/, '').replace(/\/?>$/, '').matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) attrs[m[1]] = m[2] ?? '';
    out.push({ label: text(whole), attrs });
    from = html.indexOf('>', at) + 1;
  }
  return out;
}
const primaries = (app) => elementsWith(markup(app), 'data-docs-primary');
const reviewAgain = (app) => elementsWith(markup(app), 'data-docs-gate="review_again"');

test('#366 at the edit gate right after the review (no change since), the primary is the sign-off and there is no Review again', async () => {
  const app = await editorAtEditGate({ changed: false });
  const list = primaries(app);
  assert.deepEqual(list.map((p) => p.label), ['Approve the intention and write the spec']); // #566: new label
  assert.equal('disabled' in list[0].attrs, false);
  assert.equal(reviewAgain(app).length, 0);
});

test('#366 the reviewer\'s verdict is shown at the edit gate (its score), with no Send to review click', async () => {
  const app = await editorAtEditGate({ changed: false, manualReview: true });
  const verdict = String(app.el('#docs-verdict').innerHTML || '');
  assert.match(verdict, /data-testid="docs-review-verdict"/);
  assert.match(text(verdict), /(^|[^\d.])8(\.0)? of 10/);
  assert.equal(/Send to review/.test(markup(app)), false, 'the editor still offers Send to review');
});

test('#366 with #329 a minor note open right after the review does not hold the sign-off, no ghost, with no Review again nor Send to review', async () => {
  const app = await editorAtEditGate({ changed: false, notes: [NOTE] });
  const list = primaries(app);
  // #566: a minor note never holds the approve, and the "Apply 1 note" ghost is gone
  assert.deepEqual(list.map((p) => [p.label, p.attrs['data-testid'], 'disabled' in p.attrs, p.attrs.title || '']), [
    ['Approve the intention and write the spec', 'docs-next-step', false, ''],
  ]);
  assert.equal(reviewAgain(app).length, 0);
  assert.equal(/Send to review/.test(markup(app)), false, 'the editor still offers Send to review');
});

test('#366 the sign-off at the edit gate answers the edit gate with accept', async () => {
  const app = await editorAtEditGate({ changed: false });
  const [p] = primaries(app);
  assert.ok(p, 'no primary button (data-docs-primary)');
  const dataset = {};
  for (const [k, v] of Object.entries(p.attrs)) if (k.startsWith('data-')) dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
  await readSections(app);
  await app.click('#t-primary-366', { dataset, attrs: p.attrs, within: ['#docs-toolbar-box', '#docs-gate', '#docs-editor'] });
  await app.settle(30);
  assert.deepEqual(app.callsTo('resolveApproval').map((a) => [a[0], a[1]]), [['a3', 'accept']]);
});

// #362 rebased: while the person has the writer's change left to review, its review is the one filled step and
// "Review again" waits beside it, saying why; once it is answered, the sign-off is primary with Review again beside it
test('#366 after a change since the review: the approve stays primary, "Review again" a quiet enabled link beside the verdict', async () => {
  const app = await editorAtEditGate({ changed: true, manualReview: true });
  assert.deepEqual(primaries(app).map((p) => p.label), ['Approve the intention and write the spec']); // #566: changes no longer hold the approve, no "Review the next change"/"Looks good"
  const again = reviewAgain(app);
  assert.deepEqual(again.map((b) => [b.label, b.attrs['data-testid']]), [['Review again', 'docs-review-again']]);
  assert.equal('disabled' in again[0].attrs, false, 'Review again is off'); // #566: changes no longer hold anything: a quiet, enabled link
  assert.equal(again[0].attrs.title, undefined); // #566: no "Review the change first" reason
});

test('#366 after a change since the review, once it is looked at: the sign-off stays primary and "Review again" is the secondary', async () => {
  const app = await editorAtEditGate({ changed: true, looked: true, manualReview: true });
  assert.deepEqual(primaries(app).map((p) => p.label), ['Approve the intention and write the spec']); // #566: new label
  const again = reviewAgain(app);
  assert.deepEqual(again.map((b) => [b.label, b.attrs['data-testid']]), [['Review again', 'docs-review-again']]);
  assert.equal('data-docs-primary' in again[0].attrs, false, 'Review again is not the primary');
  assert.equal('disabled' in again[0].attrs, false, 'Review again is off with no change left');
});

test('#366 after a change since the review the verdict is marked as given before your changes', async () => {
  const app = await editorAtEditGate({ changed: true, manualReview: true });
  const marker = app.sandbox.I18n.t('docs.review_before_changes');
  assert.notEqual(marker, 'docs.review_before_changes', 'the key docs.review_before_changes is missing');
  assert.equal(markup(app).includes(marker), true, `"${marker}" not shown`);
});

test('#366 with no change since the review the verdict is not marked as before your changes', async () => {
  const app = await editorAtEditGate({ changed: false });
  const marker = app.sandbox.I18n.t('docs.review_before_changes');
  assert.notEqual(marker, 'docs.review_before_changes', 'the key docs.review_before_changes is missing');
  assert.equal(markup(app).includes(marker), false);
});

test('#366 in pt-BR the secondary after a change reads "Revisar de novo"', async () => {
  const app = await editorAtEditGate({ changed: true, lang: 'pt-BR', manualReview: true });
  assert.deepEqual(reviewAgain(app).map((b) => b.label), ['Revisar de novo']);
});
