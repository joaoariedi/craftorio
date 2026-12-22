'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const review = require('../../views/docs/docs-review.js');
const diff = require('../../views/docs/docs-diff.js');

global.t = (key, params) => params?.num ? key + ' ' + params.num + '/' + params.total : key;
global.esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

test('Review in context marks a single literal passage and escapes the document', () => {
  const html = review.passageHtml('Intro <script>\n\n**R1.** A+b?\nDone.', 'R1. A+b?', diff);
  assert.match(html, /Intro &lt;script&gt;\n\n<mark>R1\. A\+b\?<\/mark>\nDone\./);
  for (const text of ['one one', 'unrelated']) {
    const stale = review.passageHtml(text, 'one', diff);
    assert.doesNotMatch(stale, /<mark>/);
    assert.match(stale, /<blockquote>/);
  }
});

test('Review tabs show the chosen version or both, and the changed words only are marked', () => {
  const html = (mode) => review.comparisonHtml('Keep old text.', 'Keep new text.', mode, diff);
  assert.match(html('compare'), /Keep <mark>old<\/mark> text\..*Keep <mark>new<\/mark> text\./);
  assert.doesNotMatch(html('before'), /new/);
  assert.doesNotMatch(html('after'), /old/);
  assert.match(html('after'), /version-after" aria-pressed="true"/);
});

test('Review links distinguish optional and required independently of section reading', () => {
  const entry = { index: 2, note: { text: 'Improve this' }, state: 'open' };
  assert.match(review.noteLink(entry, true, true), /docs.review_optional_label/);
  const third = review.noteLink(entry, true, true, 4);
  assert.match(third, /aria-label="docs.review_position 3\/4 · docs.review_optional_label"/);
  assert.equal(review.reviewCounts(1, 3), 'docs.review_pending_count · docs.review_optional_count');
  assert.equal(review.reviewCounts(0, 3), 'docs.review_optional_count');
  assert.equal(review.reviewCounts(0, 0), '');
  entry.note.severity = 'major';
  assert.match(review.noteLink(entry, false, true), /docs.review_required_label/);
  assert.match(review.composeHtml(entry.note, false, false), /review-send" disabled/);
  assert.match(review.composeHtml(entry.note, true, true), /review-send" disabled/);
  for (const [busy, session, reason] of [[true, true, 'docs.review_busy'], [false, false, 'docs.review_unavailable_send']]) {
    const form = review.composeHtml(entry.note, busy, session);
    assert.ok(form.includes('aria-describedby="docs-review-send-hint" title="' + reason + '"'));
    assert.ok(form.includes('id="docs-review-send-hint" role="status">' + reason + '</p>'));
  }
  assert.match(review.composeHtml(entry.note, false, true), /review-send">/);
  entry.state = 'done';
  assert.match(review.noteLink(entry, false, true), /docs.review_resolved_label/);
});

test('Edited review requests survive navigation and only the live answer clears the required note', async () => {
  const store = new Map();
  global.localStorage = { setItem: (k, v) => store.set(k, v), getItem: (k) => store.get(k), removeItem: (k) => store.delete(k) };
  global.DocModel = require('@craftorio/shared/doc-model');
  global.DocsReview = review;
  global.DocsPrimary = { isBusy: () => false };
  require('../../views/docs/docs-notes.js');
  const docs = { projectId: 'project' };
  const create = () => global.DocsNotes.create({
    docs, noteKey: (s) => s, changed() {}, undo: async () => true, wake() {}, questions: { undone() {} }, liveChanges: (o) => o.changes.filter((c) => !c.undone),
  });
  const original = { anchor: 'problem', text: 'Who uses it?', severity: 'major' };
  const change = { commit: 'a12', subject: 'Edited request' };
  const page = () => ({ item: 'item', doc: 'intent', runId: 'run', reviewVisit: 1, notes: [{ ...original }], changes: [change] });
  const notes = create();
  const current = page();
  notes.saveDraft(current, current.notes[0], 'Identify the owners');
  const reopen = (args, controller = notes) => {
    const o = { ...page(), ...args };
    controller.recall(o);
    return o.notes[0];
  };
  assert.equal(reopen().reviewDraft, 'Identify the owners');
  assert.equal(reopen().answer, undefined);
  assert.equal(reopen({ reviewVisit: 2 }).reviewDraft, undefined);
  assert.equal(reopen({ doc: 'spec' }).reviewDraft, undefined);
  current.notes[0].reviewRequest = 'Identify the owners';
  notes.answered(current, current.notes[0], { ok: true, commit: change.commit });
  assert.equal(reopen().reviewRequest, 'Identify the owners');
  assert.equal(reopen().answer, 'applied');
  assert.equal(reopen({}, create()).commit, 'a12');
  assert.deepEqual([...store.values()], ['a12']);
  assert.equal(reopen({ changes: [{ ...change, undone: true }] }).answer, undefined);
  assert.equal(reopen({ reviewedChanges: ['a12'] }).answer, undefined);
  assert.equal(reopen({ runId: 'other' }).answer, undefined);
  docs.open = current;
  await notes.undo('note:0');
  assert.equal(store.size, 0);
  assert.equal(reopen().answer, undefined);
  notes.answered(current, current.notes[0], { ok: true, commit: change.commit });
  assert.equal(store.size, 1);
  const accepted = notes.onAccepted(current);
  docs.projectId = 'other';
  accepted();
  assert.equal(store.size, 0);
  assert.equal(reopen().reviewDraft, undefined);
});
