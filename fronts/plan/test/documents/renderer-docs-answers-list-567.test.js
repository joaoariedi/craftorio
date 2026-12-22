// #567 details of the one list to answer that the acceptance tests (renderer-docs-note-answers-567.test.js) do not cover:
// a note's passage in the language read, a note reworded with "Edit", what waits when the run ends, the answers of a
// document opened again, an answer whose Undo another change blocks, and a request typed while another is on its way.
// It replaces renderer-docs-notes-float-384.test.js: the notes no longer float over the reader with "Hide notes".
// The real page in the renderer harness (packages/ui-kit/test/renderer-app-harness.js) with a fake window.api.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');

const ITEM = 'write-doc';
const SPEC = ['# Write doc', '', '## Requirements', '', '**R1. List.** The list of the items.', '', 'It shows their stage.', '', '## Design', '', 'A sandboxed page.', ''].join('\n');
const SPEC_PT = ['# Escrever doc', '', '## Requisitos', '', '**R1. Lista.** A lista dos itens.', '', 'Ela mostra a etapa.', '', '## Desenho', '', 'Uma página isolada.', ''].join('\n');
const STAGE = { anchor: 'requirements', severity: 'major', quote: 'It shows their stage.', text: 'Name the stages.' };
const DESIGN = { anchor: 'design', severity: 'major', text: 'Say why.' };
const SMALL = { anchor: 'r1', severity: 'minor', text: 'Name the screen.' };
const EDIT_GATE = { type: 'approval.requested', approval_id: 'a3', step_id: 'edit', edit: { agent: 'writer' } };
const review = (notes) => ({ type: 'step.finished', step_id: 'review', visit: 1, output: { score: 8, summary: 'ok', checks: [], notes: notes.map((n) => ({ ...n })) } });
const TURN = { output: { source_text: 'New text.', reply: 'Done.' } };

async function editor({ notes = [STAGE, DESIGN, SMALL], api = {}, documents, events = null, changes = { changes: [], unreviewed: [], base: 'abc' } } = {}) {
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1', ...(documents ? { language: { documents } } : {}) }),
      listDocItems: async () => [{ item: ITEM, stage: 'design', docs: [{ doc: 'spec', file: `docs/work/${ITEM}/spec.md`, status: 'draft', translation: null }] }],
      listActiveRuns: async () => [{ runId: 'r1', gates: [EDIT_GATE] }],
      readDoc: async () => ({ item: ITEM, doc: 'spec', status: 'draft', source: { file: 'spec.md', markdown: SPEC }, translation: documents ? { file: 'spec.pt-BR.md', markdown: SPEC_PT } : null }),
      listDocChanges: async () => changes,
      requestEdit: async () => TURN,
      applyDocRequest: async () => ({ commit: 'c1', problems: [] }),
      markDocReviewed: async () => ({}),
      resolveApproval: async () => ({}),
      ...api,
    },
  });
  app.sandbox.DocsPrimary.MANUAL_REVIEW = true; // Exercise the dormant review controls.
  await app.boot();
  app.run("showView('docs')");
  await app.settle(10);
  await app.run(`DocsActions.openDoc('${ITEM}', 'spec')`);
  await app.settle(10);
  await app.run(`DocsActions.follow('r1', ${JSON.stringify(events || [review(notes), EDIT_GATE])})`);
  await app.settle(20);
  return app;
}

const list = (app) => String(app.el('#docs-notes').innerHTML || '');
const items = (app, id) => list(app).split('<li ').slice(1).filter((li) => li.includes(`data-testid="${id}"`)).map((li) => text(`<li ${li}`));
const all = (app) => [...app.elements.values(), ...app.created].map((e) => String(e.innerHTML || '')).join('\n');
let clicks = 0;
async function click(app, name, value = '') {
  clicks += 1;
  await app.click(`#t-list-${clicks}`, { dataset: { [name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())]: value }, attrs: { [name]: value }, within: ['#docs-notes', '#docs-editor'] });
  await app.settle(20);
}
// every AgentChat of the harness shares the fake form: each submit is tried, newest first, until the message is taken
async function ask(app, message) {
  const input = app.el('[data-testid="agent-chat-input"]');
  for (const fn of [...(app.el('[data-agent-chat-form]').listeners.submit || [])].reverse()) {
    input.value = message;
    fn({ type: 'submit', preventDefault() {} });
    await app.settle(20);
    if (all(app).includes(message) && input.value !== message) return;
  }
}
test('#760 activating a focused review point moves focus to its current replacement', async () => {
  const app = await editor();
  const doc = app.sandbox.document;
  const point = app.el('#focused-note');
  point.classList.add('docs-review-point');
  doc.activeElement = point;
  const current = app.el('#docs-section-items .docs-review-point[aria-current="true"]');
  current.focus = (options) => { assert.equal(options.preventScroll, true); doc.activeElement = current; };
  await app.click('#focused-note', { dataset: { docsRead: 'point-1' }, attrs: { 'data-docs-read': 'point-1' }, within: ['#docs-section-items', '#docs-editor'] });
  await app.settle(10);
  assert.match(app.el('.docs-review-slot').innerHTML, /data-docs-read="point-1" aria-current="true"/);
  assert.equal(doc.activeElement === current, true);
});

const prompts = (app) => app.callsTo('requestEdit').map((a) => String(a[2]).split('\n')[0]);

test('#567 read in PT, a note shows its passage from the translation, with a quote or without one', async () => {
  const app = await editor({ documents: 'pt-BR' });
  const notes = items(app, 'docs-review-note');
  assert.equal(notes.length, 3);
  assert.deepEqual([notes[0].includes('Ela mostra a etapa.'), notes[1].includes('Uma página isolada.'), list(app).includes('It shows their stage.')], [true, true, false], notes.join(' | '));
});

test('#567 an applied note sends the block that holds its quote, not the first of its section', async () => {
  const app = await editor();
  await click(app, 'data-docs-note-apply', '0');
  assert.deepEqual(JSON.parse(JSON.stringify(app.callsTo('applyDocRequest')[0][5].lines)), { start: 7, end: 7 });
});

test('#567 a note whose request fails is open again, saying why', async () => {
  const app = await editor({ api: { requestEdit: async () => { throw new Error('The writer stopped'); } } });
  await click(app, 'data-docs-note-apply', '0');
  assert.equal(items(app, 'docs-review-note').find((n) => n.includes('Name the stages.'))?.includes('The writer stopped'), true, text(list(app)));
});

test('#567 "Edit" then asking answers that note with the reworded text; its change is no change to confirm', async () => {
  const app = await editor();
  await click(app, 'data-docs-note-edit', '0');
  assert.equal(app.el('[data-testid="agent-chat-input"]').value, 'Name the stages.');
  assert.equal(items(app, 'docs-review-note').length, 2);
  await ask(app, 'Name the five stages.');
  assert.deepEqual(prompts(app), ['Request: Name the five stages.']);
  assert.equal(items(app, 'docs-answer-done').some((n) => n.includes('Name the stages.')), true, text(list(app)));
  assert.deepEqual(app.callsTo('markDocReviewed').map((a) => a[1]), ['c1']);
});

test('#567 "Edit" then closing the drawer without asking opens the note again', async () => {
  const app = await editor();
  await click(app, 'data-docs-note-edit', '0');
  await click(app, 'data-docs-writer-close');
  assert.equal(items(app, 'docs-review-note').length, 3);
  assert.equal(app.callsTo('requestEdit').length, 0);
});

test('#567 a request typed while another typed one is on its way waits, then goes by itself', async () => {
  let release;
  let held = true;
  const app = await editor({ api: { requestEdit: () => (held ? new Promise((resolve) => { held = false; release = () => resolve(TURN); }) : Promise.resolve(TURN)) } });
  await click(app, 'data-docs-note-edit', '0');
  await ask(app, 'First request.');
  await click(app, 'data-docs-note-edit', '1');
  await ask(app, 'Second request.');
  assert.deepEqual(prompts(app), ['Request: First request.']);
  assert.equal(text(String(app.el('#docs-queue').innerHTML)).includes('Second request.'), true, 'the second request is not shown waiting');
  release();
  await app.settle(30);
  assert.deepEqual(prompts(app), ['Request: First request.', 'Request: Second request.']);
});

// a request typed while the writer is busy waits; "Edit" on it holds it while the writer becomes free
const BUSY = { ts: new Date().toISOString(), type: 'session.message_sent', session_id: 'w', turn: 2, step_id: 'edit' };
const FREE = { ts: new Date().toISOString(), type: 'session.message_received', session_id: 'w', turn: 2, step_id: 'edit' };
const queueIds = (app) => [...String(app.el('#docs-queue').innerHTML).matchAll(/data-docs-queue-id="([^"]+)"/g)].map((m) => m[1]);
async function editedWhileBusy(app, messages) {
  for (const [i, m] of messages.entries()) {
    await click(app, 'data-docs-note-edit', String(i));
    await ask(app, m);
  }
  const ids = queueIds(app);
  assert.equal(ids.length, messages.length, text(String(app.el('#docs-queue').innerHTML)));
  await click(app, 'data-docs-queue-edit', ids[0]);
  assert.equal(String(app.el('#docs-queue').innerHTML).includes('data-docs-queue-input="q1"'), true, 'the request is not being edited');
  await app.run(`DocsActions.follow('r1', ${JSON.stringify([FREE])})`);
  await app.settle(20);
  assert.equal(prompts(app).includes(`Request: ${messages[0]}`), false, 'a request being edited went before the edit ended');
  return ids;
}
// Esc is in docs-writer-328.test.js: in the fake DOM every view's Esc handler sees a layer open and takes it
for (const [how, close] of [
  ['the ×', (app) => click(app, 'data-docs-writer-close')],
  ['"Ask for a change" again', (app) => click(app, 'data-docs-writer-toggle')],
]) {
  test(`#567 a waiting request being edited goes by itself when the drawer is closed by ${how} and the writer is free`, async () => {
    const app = await editor({ events: [review([STAGE, SMALL]), EDIT_GATE, BUSY] });
    await editedWhileBusy(app, ['Name them.']);
    await close(app);
    assert.deepEqual(prompts(app), ['Request: Name them.']);
  });
}

// a gate with no edit closes the drawer by itself; when the edit gate comes back, the request edited before goes
test('#567 a waiting request being edited goes by itself when a gate with no edit closed the drawer and the edit gate came back', async () => {
  const app = await editor({ events: [review([STAGE, SMALL]), EDIT_GATE, BUSY] });
  await editedWhileBusy(app, ['Name them.']);
  const other = { type: 'approval.requested', approval_id: 'a4', step_id: 'signoff' };
  await app.run(`DocsActions.follow('r1', ${JSON.stringify([other, { type: 'approval.resolved', approval_id: 'a4' }, { ...EDIT_GATE, approval_id: 'a5' }])})`);
  await app.settle(30);
  assert.deepEqual(prompts(app), ['Request: Name them.']);
});

// the read-only original closes the drawer by itself: nothing writes on it; back to the document, the request edited before goes
test('#567 a waiting request being edited waits on the read-only original and goes by itself when the person comes back', async () => {
  const app = await editor({ documents: 'pt-BR', events: [review([STAGE, SMALL]), EDIT_GATE, BUSY] });
  await editedWhileBusy(app, ['Name them.']);
  await click(app, 'data-docs-original', 'view');
  assert.equal(all(app).includes('data-docs-original="back"'), true, 'the original is not shown');
  assert.deepEqual(prompts(app), [], 'a request went to the writer while the original was shown');
  await click(app, 'data-docs-original', 'back');
  await app.settle(30);
  assert.deepEqual(prompts(app), ['Request: Name them.']);
});

// the other request failed when the writer became free: "Edit" on it, to fix it, lets the one edited before go
test('#567 "Edit" on another waiting request sends the one that was being edited', async () => {
  const requestEdit = async (...a) => { if (String(a[2]).includes('sandboxed')) throw new Error('The writer stopped'); return TURN; };
  const app = await editor({ events: [review([STAGE, DESIGN]), EDIT_GATE, BUSY], api: { requestEdit } });
  const ids = await editedWhileBusy(app, ['Name them.', 'Say why it is sandboxed.']);
  assert.deepEqual(prompts(app), ['Request: Say why it is sandboxed.']);
  await click(app, 'data-docs-queue-edit', ids[1]);
  assert.deepEqual(prompts(app), ['Request: Say why it is sandboxed.', 'Request: Name them.']);
});

test('#567 the run ended with a request waiting: it says so and offers to try again, nothing waits for a writer that will not come', async () => {
  const busy = { ts: new Date().toISOString(), type: 'session.message_sent', session_id: 'w', turn: 2, step_id: 'edit' };
  const app = await editor({ events: [review([STAGE, SMALL]), EDIT_GATE, busy] });
  await click(app, 'data-docs-note-edit', '0');
  await ask(app, 'Name them.');
  await click(app, 'data-docs-note-apply', '1');
  await app.run(`DocsActions.follow('r1', ${JSON.stringify([{ type: 'run.interrupted' }])})`);
  await app.settle(20);
  const queue = String(app.el('#docs-queue').innerHTML);
  assert.equal(queue.includes('data-docs-queue-retry'), true, text(queue));
  assert.equal(text(queue).includes('The run ended before this request was sent.'), true, text(queue));
  assert.equal(items(app, 'docs-answer-pending').length, 0, 'an answer is still said to be on its way');
});

test('#567 a change another one depends on is not undone: the note stays applied', async () => {
  const app = await editor({ api: { undoDocChange: async () => ({ commit: null, blockedBy: { commit: 'c2', subject: 'Shorten it' } }) } });
  await click(app, 'data-docs-note-apply', '0');
  await click(app, 'data-docs-answer-undo', 'note:0');
  assert.equal(app.callsTo('undoDocChange').length, 1);
  assert.equal(items(app, 'docs-answer-done').length, 1);
});

test('#567 a document opened again keeps its answers: the note applied since the review, and the one left as it was', async () => {
  const recorded = { changes: [], unreviewed: [], base: 'abc', review: { visit: 1, reviewed: [], output: review([STAGE, DESIGN, SMALL]).output } };
  const app = await editor({ changes: recorded });
  await click(app, 'data-docs-note-dismiss', '1');
  recorded.changes = [{ commit: 'c1', subject: 'Apply the review note on #requirements: Name the stages.', files: [], undone: false }];
  await click(app, 'data-docs-back');
  await app.run(`DocsActions.openDoc('${ITEM}', 'spec', { runId: 'r1' })`);
  await app.settle(20);
  assert.deepEqual(items(app, 'docs-answer-done').map((n) => /Name the stages|Say why/.exec(n)?.[0]), ['Name the stages', 'Say why'], text(list(app)));
  assert.equal(items(app, 'docs-review-note').length, 1);
});
