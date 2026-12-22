// #567 the moment after the review on the Documents screen (fronts/plan/views/docs/; design: craftorio-docs
// assets/issues/documents-simple-flow/mockup.html and proposta.md): each reviewer's note is a question with two
// answers, and the score explains itself. Acceptance tests written before the code: the real page in the renderer
// harness (packages/ui-kit/test/renderer-app-harness.js) with a fake window.api whose document really changes
// (documentOf), read through the editor's markup only (the helpers as renderer-docs-simple-flow-566.test.js).
//
// The contract (id == data-testid; the pt-BR words are the mockup's, the English ones their translation):
// - `docs-review-notes`: the ONE list. It holds each open note as `docs-review-note` (with docs-note-text,
//   docs-note-apply and docs-note-discard, "Leave as it is") and each unanswered question of the writer as
//   `docs-decision-card` (its options docs-decision-option, the recommended one data-recommended). The important
//   ones come first, whatever their section; a question counts as important when it has a recommended option.
// - `docs-answers-left` at the top of the list: "4 of 4 left" / "Faltam 4 de 4" / "Falta 1 de 4"; the total is the
//   review's notes and the questions, answered ones included. `docs-next-step-status` says the number left too.
// - a note says "Important" / "Importante" or "Optional" / "Opcional" in words, its section's title and its quote; an
//   important one says "Recommended" / "Recomendado"; an optional one says "Sem resposta, fica como está".
// - `docs-answer-done`: an answered note, `data-answer` = applied | left, with the note's text and `docs-answer-undo`
//   (a button, its data-* handled on `#docs-editor`). Undo of a left note opens it again and calls nothing; Undo of
//   an applied one calls undoDocChange with the commit applyDocRequest returned, and opens it again.
// - an option clicked on a question at the edit gate is sent at once: one requestEdit whose fifth argument holds the
//   decision. No "Record N decisions" (docs-decisions-record) and no "Next: D2" (docs-decision-next).
// - `docs-review-verdict`, the score's line: "Nota do revisor: 5,5 de 10", "precisa de ajustes", what is missing, and
//   "não impede aprovar" (English: it does not block / stop / prevent).
// - below 7 with an important note left as it is, `docs-next-step-status` starts with "Aviso" / "Warning" and names the
//   score; the approve stays enabled and approves.
// - an optional note with no answer does not hold the approve: "1 nota opcional sem resposta fica como está".
// - `docs-writer-toggle`, the one way to ask for a change by hand: "Ask for a change" / "Pedir uma mudança". A request
//   made while the writer or another request is busy waits and is sent by the screen: no "Apply your requests" button
//   (data-docs-queue-apply).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');

const ITEM = 'export-runs';
const INTENT = [
  '# Export runs', // 1
  '',
  '## Problem', // 3
  '',
  'People copy the runs by hand.', // 5
  '',
  '## Proposed outcome', // 7
  '',
  'A button exports the runs as CSV.', // 9
  '',
  '## Affected users and systems', // 11
  '',
  'Project owners.', // 13
  '',
].join('\n');
const QUESTION = ['## Open questions', '', '**D1. Which separator?** **Recommended:** A comma.', '', '- Alternative: A semicolon.', ''].join('\n');
const INTENT_WITH_QUESTION = `${INTENT}\n${QUESTION}`;

const OPTIONAL = { anchor: 'intent-problem', severity: 'minor', text: 'The text mixes runs and executions.' };
const IMPORTANT = { anchor: 'intent-outcome', severity: 'major', quote: 'A button exports the runs as CSV.', text: 'Say which runs enter the file.' };
const WHOLE = { anchor: '', severity: 'major', text: 'Say how success is measured.' }; // about the whole document: General
// the optional one first: the reviewer's order and the document's are not the list's
const NOTES = [OPTIONAL, IMPORTANT, WHOLE];

const now = () => new Date().toISOString();
const SUMMARY = { en: 'The measure of success is missing.', 'pt-BR': 'Falta a medida de sucesso.' };
const review = (notes, score, lang) => ({ ts: now(), type: 'step.finished', step_id: 'review', visit: 1, output: { score, summary: SUMMARY[lang], checks: [], notes: notes.map((n) => ({ ...n })) } });
const EDIT_GATE = { ts: now(), type: 'approval.requested', approval_id: 'a3', step_id: 'edit', edit: { agent: 'writer' }, choices: [{ id: 'accept' }, { id: 'review_again' }, { id: 'stop' }] };
const APPROVE = 'Approve the intention and write the spec';

// a document that changes as the real one does: each applied request replaces its lines in one commit, unreviewed
// until marked; an undone one brings the text before it back. `turns` counts the writer's turns in flight
function documentOf(markdown) {
  const state = { md: markdown, changes: [], unreviewed: [], reads: {}, inFlight: 0, maxInFlight: 0, hold: [] };
  let holding = false;
  state.holdTurns = () => { holding = true; };
  // the writer answers every turn held, and the next ones at once
  state.releaseTurns = () => { holding = false; for (const go of state.hold.splice(0)) go(); };
  state.api = {
    readDoc: async (_p, item, doc) => ({ item, doc, status: 'draft', source: { file: `docs/work/${ITEM}/intent.md`, markdown: state.md }, translation: null }),
    listDocChanges: async () => ({ changes: state.changes.map((c) => ({ ...c })), unreviewed: [...state.unreviewed], base: 'abc123' }),
    readDocAt: async (_p, item, doc, commit) => ({ item, doc, commit, file: `docs/work/${ITEM}/intent.md`, ...state.reads[commit] }),
    requestEdit: async (_run, _gate, _prompt, _images, decisions) => {
      state.inFlight += 1;
      state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
      if (holding) await new Promise((go) => { state.hold.push(go); });
      else await new Promise((go) => { setTimeout(go, 1); });
      state.inFlight -= 1;
      return { output: { source_text: decisions ? 'Noted.' : `Changed by request ${state.changes.length + 1}.`, reply: 'Done.' } };
    },
    applyDocRequest: async (_p, _item, _doc, messageId, subject, source) => {
      const commit = `c${state.changes.length + 1}aaaaaaaa`;
      const before = state.md;
      const rows = before.split('\n');
      rows.splice(source.lines.start - 1, source.lines.end - source.lines.start + 1, ...String(source.text).split('\n'));
      state.md = rows.join('\n');
      state.reads[commit] = { before, after: state.md };
      state.changes.push({ commit, messageId, subject: String(subject), files: [`docs/work/${ITEM}/intent.md`], undone: false });
      state.unreviewed.push(commit);
      return { commit, problems: [] };
    },
    undoDocChange: async (_p, commit) => {
      const change = state.changes.find((c) => c.commit === commit);
      if (change) { change.undone = true; state.md = state.reads[commit].before; }
      state.unreviewed = state.unreviewed.filter((c) => c !== commit);
      return { commit: 'u1eeeeeeee' };
    },
    markDocReviewed: async (_run, commit) => { state.unreviewed = state.unreviewed.filter((c) => c !== commit); return {}; },
  };
  return state;
}

// the intent open at its edit gate, just reviewed
async function reviewed({ notes = NOTES, score = 5.5, markdown = INTENT, lang = 'en', api = {} } = {}) {
  const doc = documentOf(markdown);
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1' }),
      listDocItems: async () => [{ item: ITEM, stage: 'intent', title: 'Export runs', docs: [{ doc: 'intent', file: `docs/work/${ITEM}/intent.md`, status: 'draft', translation: null }] }],
      listActiveRuns: async () => [],
      getBacklog: async () => ({ epics: [] }),
      getRoadmap: async () => ({ state: 'planned', stages: [] }),
      planSignoff: async () => null,
      resolveApproval: async () => ({}),
      acceptDoc: async () => ({}),
      startRun: async () => ({ runId: 'r2' }),
      ...doc.api,
      ...api,
    },
  });
  app.sandbox.DocsPrimary.MANUAL_REVIEW = true; // Exercise the dormant review controls.
  await app.boot();
  if (lang !== 'en') app.sandbox.I18n.setLanguage(lang);
  app.run("showView('docs')");
  await app.settle(10);
  await app.run(`DocsActions.openDoc('${ITEM}', 'intent')`);
  await app.settle(10);
  await follow(app, [review(notes, score, lang), EDIT_GATE]);
  return { app, doc };
}
async function follow(app, events) {
  await app.run(`DocsActions.follow('r1', ${JSON.stringify(events)})`);
  await app.settle(20);
}
// wait (bounded) for what the screen does by itself after a click: true when `done()` came
async function until(app, done) {
  for (let i = 0; i < 40 && !done(); i += 1) await app.settle(5);
  return done();
}

// ---- reading the page (as renderer-docs-simple-flow-566.test.js) -------------------------------------------
function elementAt(html, start) {
  const tag = /^<([a-zA-Z][\w-]*)/.exec(html.slice(start))?.[1];
  if (!tag) return '';
  const re = new RegExp(`<(/?)${tag}(?=[\\s>/])[^>]*>`, 'g');
  re.lastIndex = start;
  let depth = 0;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m[1]) depth -= 1;
    else if (!m[0].endsWith('/>') && !/^<(input|img|br|hr)\b/i.test(m[0])) depth += 1;
    if (depth === 0) return html.slice(start, m.index + m[0].length);
  }
  return html.slice(start);
}
function elementsWith(html, mark) {
  const out = [];
  let from = 0;
  for (;;) {
    const i = html.indexOf(mark, from);
    if (i < 0) return out;
    const el = elementAt(html, html.lastIndexOf('<', i));
    if (el) out.push(el);
    from = i + mark.length;
  }
}
const byId = (html, id) => elementsWith(html, `data-testid="${id}"`);
const words = (html) => text(html || '').replace(/\s+/g, ' ').trim();
function attrsOf(html) {
  const attrs = {};
  const open = html.slice(0, html.indexOf('>') + 1);
  for (const m of open.replace(/^<[\w-]+/, '').replace(/\/?>$/, '').matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) attrs[m[1]] = m[2] ?? '';
  return attrs;
}
const staticMarkup = (app) => String(app.defs.get('docs')?.markup || '');
const NOT_EDITOR = /^#docs-(new|list|intents|filters|views|sort|lead|chat)/;
const editorHtml = (app) => [
  elementsWith(staticMarkup(app), 'id="docs-editor-area"')[0] || '',
  ...[...app.elements].filter(([k]) => /^#docs-/.test(k) && !NOT_EDITOR.test(k)).map(([, e]) => String(e.innerHTML || '')),
].join('\n');
const pageHtml = (app) => [...app.elements.values(), ...app.created].map((e) => String(e.innerHTML || '')).join('\n');

const listHtml = (app) => byId(editorHtml(app), 'docs-review-notes')[0] || '';
const openNotes = (app) => byId(listHtml(app), 'docs-review-note');
const noteOf = (app, n) => openNotes(app).find((html) => words(html).includes(n.text)) || '';
const isOpen = (app, n) => noteOf(app, n) !== '';
const doneOf = (app, n) => byId(editorHtml(app), 'docs-answer-done').find((html) => words(html).includes(n.text)) || '';
const answerOf = (app, n) => { const html = doneOf(app, n); return html ? attrsOf(html)['data-answer'] : 'not listed as answered'; };
const leftText = (app) => words(byId(listHtml(app), 'docs-answers-left')[0]);
const status = (app) => words(byId(editorHtml(app), 'docs-next-step-status')[0]);
const score = (app) => words(byId(editorHtml(app), 'docs-review-verdict')[0]);
function mainButtons(app) {
  const html = editorHtml(app);
  return [...html.matchAll(/<button\b[^>]*>/gi)].map((m) => ({ html: elementAt(html, m.index), attrs: attrsOf(m[0]) }))
    .filter((b) => !('hidden' in b.attrs) && String(b.attrs.class || '').split(/\s+/).includes('primary'))
    .map((b) => ({ text: words(b.html), disabled: 'disabled' in b.attrs, html: b.html }));
}
const prompts = (app) => app.callsTo('requestEdit').map((args) => String(args[2]));
const sent = (app, t) => prompts(app).filter((p) => p.includes(t)).length;
const decisionsSent = (app) => app.callsTo('requestEdit').flatMap((args) => JSON.parse(JSON.stringify(args[4] || [])));

// ---- driving the page: a drawn button's data-* replayed on a fake target, the click bubbling through the editor --
let clicks = 0;
async function clickDrawn(app, html, what) {
  assert.equal(!!html, true, `not drawn: ${what}`);
  const attrs = Object.fromEntries(Object.entries(attrsOf(html)).filter(([k]) => k.startsWith('data-')));
  const dataset = Object.fromEntries(Object.entries(attrs).map(([k, v]) => [k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase()), v]));
  clicks += 1;
  const done = app.click(`#t-answer-${clicks}`, { dataset, attrs, within: ['#docs-editor'] });
  // a turn held by the test does not answer the click: never wait for it forever
  await Promise.race([done, app.settle(20)]);
  await app.settle(10);
}
const clickNote = (app, n, testid) => clickDrawn(app, byId(noteOf(app, n), testid)[0], `${testid} on "${n.text}"`);
const apply = async (app, n) => { await clickNote(app, n, 'docs-note-apply'); await until(app, () => !isOpen(app, n)); };
const leave = (app, n) => clickNote(app, n, 'docs-note-discard');
const undo = (app, n) => clickDrawn(app, byId(doneOf(app, n), 'docs-answer-undo')[0], `Undo on the answered "${n.text}"`);
async function applyRecommended(app) {
  const main = mainButtons(app)[0];
  assert.match(main?.text || '', /^Apply the (\d+ )?recommended$/);
  await clickDrawn(app, main.html, 'Apply the recommended');
}

// a passage selected in the reader (as renderer-docs-sections-325.test.js), then a message in the writer's chat
async function select(app, { src, passage, heading }) {
  const head = { nodeType: 1, tagName: 'H2', textContent: heading, previousElementSibling: null };
  const block = { nodeType: 1, tagName: 'P', dataset: { src }, textContent: passage, previousElementSibling: head };
  block.closest = (sel) => (String(sel).includes('data-src') ? block : null);
  const selection = { isCollapsed: false, rangeCount: 1, toString: () => passage, getRangeAt: () => ({ startContainer: block }), removeAllRanges() {} };
  const listeners = {};
  const reader = app.el('#docs-reader');
  reader.contentDocument = { addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); }, removeEventListener() {}, getSelection: () => selection };
  for (const fn of reader.listeners.load || []) await fn({ type: 'load', target: reader });
  for (const fn of listeners.mouseup || []) await fn({ type: 'mouseup' });
  await app.settle(10);
}
// the harness gives every chat of the page the same fake form: each submit listener is tried, newest first, until
// the Documents chat took the message (it waits on the screen or was sent)
async function ask(app, message) {
  await select(app, { src: '13', passage: 'Project owners.', heading: 'Affected users and systems' });
  const input = app.el('[data-testid="agent-chat-input"]');
  for (const fn of [...(app.el('[data-agent-chat-form]').listeners.submit || [])].reverse()) {
    input.value = message;
    fn({ type: 'submit', preventDefault() {} });
    await app.settle(10);
    if (pageHtml(app).includes(message) || sent(app, message)) return;
  }
}

// ---- two answers, one list ------------------------------------------------------------------------------
test('#567 each note shows what is missing, the passage it is about, its section, and the answers Apply and "Leave as it is"', async () => {
  const { app } = await reviewed();
  const note = noteOf(app, IMPORTANT);
  for (const shown of [IMPORTANT.text, IMPORTANT.quote, 'Proposed outcome']) assert.equal(words(note).includes(shown), true, `"${shown}" is not on the note: "${words(note)}"`);
  assert.equal(words(byId(note, 'docs-note-apply')[0]), 'Apply');
  assert.equal(words(byId(note, 'docs-note-discard')[0]), 'Leave as it is');
});

test('#567 a note says in words whether it is important or optional, and only the important one carries the recommended answer', async () => {
  const { app } = await reviewed();
  const [important, optional] = [words(noteOf(app, IMPORTANT)), words(noteOf(app, OPTIONAL))];
  assert.match(important, /\bImportant\b/);
  assert.match(important, /\bRecommended\b/);
  assert.match(optional, /\bOptional\b/);
  assert.doesNotMatch(optional, /\bRecommended\b/);
});

test('#567 in pt-BR a note says Importante, Recomendado, Aplicar and Deixar como está; an optional one says it stays as it is without an answer', async () => {
  const { app } = await reviewed({ lang: 'pt-BR' });
  const [important, optional] = [words(noteOf(app, IMPORTANT)), words(noteOf(app, OPTIONAL))];
  for (const word of ['Importante', 'Recomendado', 'Aplicar', 'Deixar como está']) assert.equal(important.includes(word), true, `sem "${word}": "${important}"`);
  assert.equal(optional.includes('Opcional'), true, `sem "Opcional": "${optional}"`);
  assert.match(optional, /sem resposta, fica como está/i);
});

test('#567 the writer\'s question is in the same list as the notes', async () => {
  const { app } = await reviewed({ markdown: INTENT_WITH_QUESTION });
  const questions = byId(listHtml(app), 'docs-decision-card');
  assert.equal(questions.length, 1, 'the list of notes does not hold the question');
  assert.equal(words(questions[0]).includes('Which separator?'), true, words(questions[0]));
});

test('#567 the important notes and the question come before the optional note, whatever their sections', async () => {
  const { app } = await reviewed({ markdown: INTENT_WITH_QUESTION });
  const list = words(listHtml(app));
  const at = [IMPORTANT.text, WHOLE.text, 'Which separator?', OPTIONAL.text].map((t) => list.indexOf(t));
  assert.equal(at.includes(-1), false, `not all in the list: "${list}"`);
  assert.equal(Math.max(...at.slice(0, 3)) < at[3], true, `the optional note is not the last: "${list}"`);
});

test('#567 an option chosen on the writer\'s question is sent at once, with no "Record" and no "Next" step', async () => {
  const { app } = await reviewed({ markdown: INTENT_WITH_QUESTION });
  const card = byId(editorHtml(app), 'docs-decision-card')[0] || byId(pageHtml(app), 'docs-decision-card')[0];
  const option = byId(card || '', 'docs-decision-option').find((b) => words(b).includes('semicolon'));
  await clickDrawn(app, option, 'the option "A semicolon" of the question');
  await until(app, () => decisionsSent(app).length > 0);
  const answers = decisionsSent(app);
  assert.equal(answers.length, 1, 'the answer was not sent to the writer');
  assert.equal(answers[0].id, 'D1');
  assert.match(String(answers[0].choice), /semicolon/i);
  const html = editorHtml(app);
  assert.equal(byId(html, 'docs-decisions-record').length + byId(html, 'docs-decision-next').length, 0);
});

// ---- how many are left -----------------------------------------------------------------------------------
test('#567 the top of the list and the main button\'s status say how many are left, the writer\'s question counted', async () => {
  const { app } = await reviewed({ markdown: INTENT_WITH_QUESTION });
  assert.equal(leftText(app), '4 of 4 left');
  assert.match(status(app), /\b4\b.*\bleft\b/);
});

test('#567 an answer takes one from the number left, not from the total', async () => {
  const { app } = await reviewed();
  await leave(app, IMPORTANT);
  assert.equal(leftText(app), '2 of 3 left');
  await apply(app, WHOLE);
  assert.equal(leftText(app), '1 of 3 left');
});

test('#567 in pt-BR the number left reads "Faltam 3 de 3", then "Falta 1 de 3", beside the main button too', async () => {
  const { app } = await reviewed({ lang: 'pt-BR' });
  assert.equal(leftText(app), 'Faltam 3 de 3');
  assert.match(status(app), /Faltam 3\b/);
  await leave(app, IMPORTANT);
  await leave(app, OPTIONAL);
  assert.equal(leftText(app), 'Falta 1 de 3');
});

// ---- an answered note, and its undo -----------------------------------------------------------------------
test('#567 a note left as it is stays in view as answered, and Undo opens it again without calling the writer', async () => {
  const { app } = await reviewed();
  await leave(app, IMPORTANT);
  assert.equal(isOpen(app, IMPORTANT), false);
  assert.equal(answerOf(app, IMPORTANT), 'left');
  await undo(app, IMPORTANT);
  assert.equal(isOpen(app, IMPORTANT), true);
  assert.equal(app.callsTo('requestEdit').length + app.callsTo('undoDocChange').length, 0);
});

test('#567 an applied note stays in view as answered, and Undo takes its change back and opens it again', async () => {
  const { app, doc } = await reviewed();
  await apply(app, IMPORTANT);
  assert.equal(answerOf(app, IMPORTANT), 'applied');
  await undo(app, IMPORTANT);
  await until(app, () => isOpen(app, IMPORTANT));
  assert.deepEqual(app.callsTo('undoDocChange').map((a) => String(a[1])), ['c1aaaaaaaa']);
  assert.equal(isOpen(app, IMPORTANT), true);
  assert.equal(doc.md, INTENT);
});

// ---- apply the recommended ones -----------------------------------------------------------------------------
test('#567 "Apply the 3 recommended" applies every important note, the General one too, and the question\'s recommended option, one request at a time', async () => {
  const { app, doc } = await reviewed({ markdown: INTENT_WITH_QUESTION });
  await applyRecommended(app);
  await until(app, () => decisionsSent(app).length > 0 && sent(app, WHOLE.text) > 0 && sent(app, IMPORTANT.text) > 0 && doc.inFlight === 0);
  assert.deepEqual([IMPORTANT, WHOLE, OPTIONAL].map((n) => sent(app, n.text)), [1, 1, 0]);
  assert.deepEqual(decisionsSent(app).map((d) => d.id), ['D1'], 'the question was not answered');
  assert.match(String(decisionsSent(app)[0].choice), /comma/i);
  assert.equal(doc.maxInFlight, 1);
});

test('#567 each note applied by "Apply the recommended" can be undone on its own', async () => {
  const { app } = await reviewed();
  await applyRecommended(app);
  await until(app, () => !isOpen(app, IMPORTANT) && !isOpen(app, WHOLE));
  assert.deepEqual([answerOf(app, IMPORTANT), answerOf(app, WHOLE)], ['applied', 'applied']);
  await undo(app, WHOLE);
  await until(app, () => isOpen(app, WHOLE));
  assert.deepEqual([isOpen(app, WHOLE), isOpen(app, IMPORTANT)], [true, false]);
});

test('#567 a second note applied while the first is on its way is neither lost nor sent at the same time', async () => {
  const { app, doc } = await reviewed();
  doc.holdTurns();
  await clickNote(app, IMPORTANT, 'docs-note-apply');
  assert.equal(doc.inFlight, 1);
  // the second Apply may be off meanwhile (the mockup's); a click is only possible on an enabled one
  const enabled = () => { const b = byId(noteOf(app, WHOLE), 'docs-note-apply')[0]; return !!b && !('disabled' in attrsOf(b)); };
  if (enabled()) await clickNote(app, WHOLE, 'docs-note-apply');
  doc.releaseTurns();
  await until(app, () => doc.inFlight === 0 && !isOpen(app, IMPORTANT) && (sent(app, WHOLE.text) > 0 || enabled()));
  if (!sent(app, WHOLE.text)) await clickNote(app, WHOLE, 'docs-note-apply');
  await until(app, () => doc.inFlight === 0 && !isOpen(app, WHOLE));
  assert.equal(doc.maxInFlight, 1, 'two requests were on their way at the same time');
  assert.deepEqual([IMPORTANT, WHOLE].map((n) => sent(app, n.text)), [1, 1]);
});

// ---- no second round of checks, no loop ------------------------------------------------------------------------
test('#567 an applied note is not a change to confirm: no change box, no "to review" count on its section nor beside the main button', async () => {
  const { app } = await reviewed();
  await apply(app, IMPORTANT);
  // its section, where a change to confirm would be drawn
  const item = byId(editorHtml(app), 'docs-section-item').find((html) => attrsOf(html)['data-docs-section'] === 'proposed-outcome');
  await clickDrawn(app, item, 'the section "Proposed outcome" in the section list');
  const html = editorHtml(app);
  assert.deepEqual(['docs-change-review', 'docs-section-pending', 'docs-changes-remaining'].filter((id) => byId(html, id).length > 0), []);
});

test('#567 applying the notes starts no review: "Review again" stays a quiet link and the one main button approves', async () => {
  const { app } = await reviewed({ notes: [IMPORTANT, OPTIONAL] });
  await apply(app, IMPORTANT);
  assert.equal(app.callsTo('resolveApproval').length + app.callsTo('startRun').length, 0);
  const again = byId(editorHtml(app), 'docs-review-again');
  assert.equal(again.length, 1, 'no "Review again" link');
  assert.equal(String(attrsOf(again[0]).class || '').split(/\s+/).includes('primary'), false);
  assert.deepEqual(mainButtons(app).map((b) => b.text), [APPROVE]);
});

// ---- the score in one line -----------------------------------------------------------------------------------
test('#567 in pt-BR the score\'s line says what it is, what is missing and that it does not block', async () => {
  const { app } = await reviewed({ lang: 'pt-BR' });
  const line = score(app);
  assert.equal(line.includes('Nota do revisor: 5,5 de 10'), true, `a linha: "${line}"`);
  assert.match(line, /precisa de ajustes/i);
  assert.match(line, /falta/i);
  assert.match(line, /não impede aprovar/i);
});

test('#567 in English the score\'s line says what is missing and that it does not block', async () => {
  const { app } = await reviewed();
  const line = score(app);
  assert.match(line, /\b5\.5\b/);
  assert.match(line, /missing/i);
  assert.match(line, /does not (block|stop|prevent)/i);
});

test('#567 below 7 with an important note left as it is, the approve warns in one line and still approves', async () => {
  const { app } = await reviewed({ notes: [IMPORTANT] });
  await leave(app, IMPORTANT);
  assert.match(status(app), /^Warning\b.*\b5\.5\b/);
  const main = mainButtons(app);
  assert.deepEqual(main.map((b) => [b.text, b.disabled]), [[APPROVE, false]]);
  app.run('confirmDialog = async () => true');
  await require('./reading-steps.js').readSections(app);
  await require('./reading-steps.js').pressReading(app, 'approve');
  await until(app, () => app.callsTo('resolveApproval').length > 0);
  assert.equal(app.callsTo('acceptDoc').length, 1);
  assert.deepEqual(app.callsTo('resolveApproval').map((a) => String(a[1])), ['accept']);
});

test('#567 in pt-BR the warning reads "Aviso" with the score "5,5"', async () => {
  const { app } = await reviewed({ notes: [IMPORTANT], lang: 'pt-BR' });
  await leave(app, IMPORTANT);
  assert.match(status(app), /^Aviso\b.*5,5/);
});

test('#567 the warning is only for a score below 7: an important note left at 8 does not warn', async () => {
  const warned = [];
  for (const value of [6.9, 7, 8]) {
    const { app } = await reviewed({ notes: [IMPORTANT], score: value });
    await leave(app, IMPORTANT);
    if (/^Warning\b/.test(status(app))) warned.push(value);
  }
  assert.deepEqual(warned, [6.9]);
});

test('#567 the warning is only for an important note left: none for an optional one, and none once the important one is applied after all', async () => {
  const { app } = await reviewed({ notes: [IMPORTANT, OPTIONAL] });
  const warns = () => /^Warning\b/.test(status(app));
  await leave(app, OPTIONAL);
  const optionalLeft = warns();
  await leave(app, IMPORTANT);
  const importantLeft = warns();
  await undo(app, IMPORTANT);
  await apply(app, IMPORTANT);
  assert.deepEqual([optionalLeft, importantLeft, warns()], [false, true, false]);
});

// ---- optional notes ----------------------------------------------------------------------------------------
test('#567 in pt-BR an optional note with no answer does not hold the approve, and the screen says it stays as it is', async () => {
  const { app } = await reviewed({ notes: [OPTIONAL], lang: 'pt-BR' });
  assert.deepEqual(mainButtons(app).map((b) => [b.text, b.disabled]), [['Aprovar a intenção e escrever a spec', false]]);
  assert.equal(status(app).includes('1 nota opcional sem resposta fica como está'), true, `a barra: "${status(app)}"`);
});

// ---- asking for a change by hand ------------------------------------------------------------------------------
for (const [lang, label] of [['en', 'Ask for a change'], ['pt-BR', 'Pedir uma mudança']]) {
  test(`#567 the one way to ask for a change by hand reads "${label}" (${lang})`, async () => {
    const { app } = await reviewed({ lang });
    const live = words(String(app.el('#docs-writer-toggle').innerHTML || app.el('#docs-writer-toggle').textContent || ''));
    assert.equal(live || words(byId(editorHtml(app), 'docs-writer-toggle')[0]), label);
  });
}

test('#567 a request made while the writer is busy waits with no button to send it, and goes by itself when the writer is free', async () => {
  const { app } = await reviewed();
  const turn = { session_id: 'w', turn: 2, step_id: 'edit' };
  await follow(app, [{ ts: now(), type: 'session.message_sent', ...turn }]);
  await ask(app, 'Name the owners.');
  assert.equal(sent(app, 'Name the owners.'), 0, 'the busy writer was sent the request');
  assert.equal(pageHtml(app).includes('Name the owners.'), true, 'the waiting request is not on the screen');
  assert.equal(pageHtml(app).includes('data-docs-queue-apply'), false, 'a button asks the person to send the waiting request');
  await follow(app, [{ ts: now(), type: 'session.message_received', ...turn }]);
  await until(app, () => sent(app, 'Name the owners.') > 0);
  assert.equal(sent(app, 'Name the owners.'), 1);
});

test('#567 a request made while a note is being applied waits and goes by itself after it, never at the same time', async () => {
  const { app, doc } = await reviewed();
  doc.holdTurns();
  await clickNote(app, IMPORTANT, 'docs-note-apply');
  await ask(app, 'Name the owners.');
  const whileBusy = { inFlight: doc.inFlight, button: pageHtml(app).includes('data-docs-queue-apply') };
  doc.releaseTurns();
  await until(app, () => sent(app, 'Name the owners.') > 0 && doc.inFlight === 0);
  assert.deepEqual(whileBusy, { inFlight: 1, button: false });
  assert.equal(sent(app, 'Name the owners.'), 1, 'the request was lost');
  assert.equal(doc.maxInFlight, 1);
});

// ---- no coloured stripe on one side ------------------------------------------------------------------------------
// docs-words-566.test.js refuses border-left / border-inline-start in the docs style sheets; here the same stripe
// drawn another way: on the right, as a shadow on one side, or in the reader's styles written in the scripts
test('#567 no coloured stripe on one side of a note, a card, a message or a changed passage, in the styles of the screen and of its reader', () => {
  const dir = path.join(__dirname, '..', '..', 'views', 'docs');
  const coloured = (value) => /var\(--(?!border|panel|muted|text)|\$\{v\('--(?!border|panel|muted|text)|#[0-9a-f]{3,8}\b|\brgba?\(/i.test(value) && !/rgba\(0, ?0, ?0/.test(value);
  const found = [];
  for (const file of fs.readdirSync(dir).filter((f) => /\.(css|js)$/.test(f))) {
    const css = fs.readFileSync(path.join(dir, file), 'utf8');
    for (const m of css.matchAll(/(border-(?:left|right|inline-start|inline-end)|box-shadow)\s*:\s*([^;}]*(?:\$\{[^}]*\}[^;}]*)*)/g)) {
      // a shadow is a stripe when it moves sideways only, with no blur
      if (m[1] === 'box-shadow' && !/^(inset\s+)?-?[1-9]\d*px 0(px)? 0(px)?\s/.test(m[2].trim())) continue;
      if (coloured(m[2])) found.push(`${file}: ${m[0].trim()}`);
    }
  }
  assert.deepEqual(found, []);
});
