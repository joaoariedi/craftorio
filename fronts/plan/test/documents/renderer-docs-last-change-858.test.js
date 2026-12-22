// #858 a request made on a selection shows what it changed and can be undone (Documents, fronts/plan/views/docs/
// docs-requests.js, docs-writer.js lastChangeHtml), in the renderer harness (packages/ui-kit/test/renderer-app-harness.js)
// with a fake window.api:
// - the mock writer answers a one-line selection with the WHOLE document (its title rewritten too): the writer's chat
//   shows a card with the passage before and after (only the selected line, never the title), says the line the writer
//   changed outside the selection was left as it was, and has Undo;
// - Undo reverts that request's commit (docs:undo, api.undoDocChange) and the card goes;
// - in English and in pt-BR;
// - an answer the service refuses (DocModel.selectionAnswer throws) shows why in the chat, gives the request back to
//   the box and draws no card.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');

const ITEM = 'write-doc';
const SPEC_MD = [
  '# Write doc', //                                                                        1
  '', //                                                                                   2
  '## Requirements', //                                                                    3
  '', //                                                                                   4
  '**R1. Documents screen.** The list of the work items and their documents.', //          5
  '', //                                                                                   6
  '## Design', //                                                                          7
  '', //                                                                                   8
  'The editor draws the document in a sandboxed page.', //                                 9
  '', //                                                                                  10
].join('\n');
const NEW_LINE = 'The editor draws one section at a time.';
// the mock writer: the whole document, the selected line changed and the title rewritten (outside the selection)
const WHOLE = SPEC_MD.replace('The editor draws the document in a sandboxed page.', NEW_LINE).replace('# Write doc', '# Write the doc');
const COMMIT = 'c858aaaaaa';
const EDIT_GATE = { type: 'approval.requested', approval_id: 'a3', step_id: 'edit', edit: { agent: 'writer' } };

async function editorApp(lang, more = {}) {
  const state = { undone: [] };
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1' }),
      listDocItems: async () => [{ item: ITEM, stage: 'design', docs: [
        { doc: 'spec', file: `docs/work/${ITEM}/spec.md`, status: 'draft' },
      ] }],
      readDoc: async () => ({ item: ITEM, doc: 'spec', status: 'draft', source: { file: `docs/work/${ITEM}/spec.md`, markdown: SPEC_MD }, translation: null }),
      listDocChanges: async () => ({ changes: [{ commit: COMMIT, messageId: 'req-1', subject: 'One section at a time', files: [`docs/work/${ITEM}/spec.md`], undone: state.undone.includes(COMMIT) }], unreviewed: [], base: 'abc123' }),
      requestEdit: async () => ({ output: { source_text: WHOLE, reply: 'Done.' } }),
      // the service took only the selected line and said the one it left (docs:apply-request, #858)
      applyDocRequest: async () => ({ commit: COMMIT, outside: 1, problems: [] }),
      undoDocChange: async (project, commit) => { state.undone.push(commit); return { commit: 'u858bbbbbb' }; },
      resolveApproval: async () => ({}),
      ...more,
    },
  });
  await app.boot();
  if (lang !== 'en') app.sandbox.I18n.setLanguage(lang);
  app.run("showView('docs')");
  await app.settle(10);
  await app.run(`DocsActions.openDoc('${ITEM}', 'spec')`);
  await app.settle(10);
  await app.run(`DocsActions.follow('r1', ${JSON.stringify([EDIT_GATE])})`);
  await app.settle(10);
  return app;
}

// a selection of `passage` in the page's block of lines `src` (as renderer-docs-sections-325.test.js)
async function select(app, { src, passage, heading }) {
  const head = { nodeType: 1, tagName: 'H2', textContent: heading, previousElementSibling: null };
  const block = { nodeType: 1, tagName: 'P', dataset: { src }, textContent: passage, previousElementSibling: head };
  block.closest = (sel) => (String(sel).includes('data-src') ? block : null);
  const selection = { isCollapsed: false, rangeCount: 1, toString: () => passage, getRangeAt: () => ({ startContainer: block }), removeAllRanges() {} };
  const listeners = {};
  const page = { addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); }, removeEventListener() {}, getSelection: () => selection };
  const reader = app.el('#docs-reader');
  reader.contentDocument = page;
  for (const fn of reader.listeners.load || []) await fn({ type: 'load', target: reader });
  for (const fn of listeners.mouseup || []) await fn({ type: 'mouseup' });
  await app.settle(10);
}
async function sendFromChat(app, message, sent) {
  const input = app.el('[data-testid="agent-chat-input"]');
  for (const fn of [...(app.el('[data-agent-chat-form]').listeners.submit || [])].reverse()) {
    input.value = message;
    fn({ type: 'submit', preventDefault() {} });
    await app.settle(10);
    if (sent()) return;
  }
}

// the element whose opening tag holds `mark`, up to its matching close ('' when none is drawn)
function fragment(html, mark) {
  const at = html.indexOf(mark);
  if (at < 0) return '';
  const start = html.lastIndexOf('<', at);
  const tag = /^<([a-zA-Z][\w-]*)/.exec(html.slice(start))?.[1];
  const re = new RegExp(`<(/?)${tag}(?=[\\s>/])[^>]*>`, 'g');
  re.lastIndex = start;
  let depth = 0;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return html.slice(start, m.index + m[0].length);
  }
  return html.slice(start);
}
// the newest drawing of the card (the chat draws its markup again on each update)
const card = (app) => {
  const drawn = [...app.elements.values(), ...app.created].map((e) => String(e.innerHTML || '')).filter((h) => h.includes('data-testid="docs-last-change"'));
  return drawn.length ? fragment(drawn[drawn.length - 1], 'data-testid="docs-last-change"') : '';
};
let clicks = 0;
async function clickIn(app, name, value) {
  clicks += 1;
  const key = name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  await app.click(`#t-click-${clicks}`, { dataset: { [key]: value }, attrs: { [name]: value }, within: ['#docs-editor'] });
  await app.settle(10);
}

const WORDS = {
  en: { title: 'What the last request changed', undo: 'Undo', outside: 'The writer also changed 1 line outside the selection' },
  'pt-BR': { title: 'O que o último pedido mudou', undo: 'Desfazer', outside: 'O Escritor também mudou 1 linha fora da seleção' },
};

for (const lang of ['en', 'pt-BR']) {
  test(`#858 (${lang}) a selection request shows the passage before and after, the line left outside, and Undo reverts it`, async () => {
    const app = await editorApp(lang);
    const said = WORDS[lang];
    await select(app, { src: '9-9', passage: 'draws the document', heading: 'Design' });
    await sendFromChat(app, 'One section at a time.', () => app.callsTo('applyDocRequest').length > 0);
    assert.equal(app.callsTo('applyDocRequest').length, 1, 'the request was not applied');
    assert.equal(JSON.stringify(app.callsTo('applyDocRequest')[0][5].lines), '{"start":9,"end":9}', 'the selected lines');

    const html = card(app);
    assert.notEqual(html, '', 'no card of the last request in the writer\'s chat');
    // the changed words are marked: the harness's text puts a space at each tag
    const words = (h) => text(h).replace(/\s+([.,:;!?])/g, '$1').replace(/\s+/g, ' ');
    const before = words(fragment(html, 'data-testid="docs-last-change-before"'));
    const after = words(fragment(html, 'data-testid="docs-last-change-after"'));
    assert.match(text(html), new RegExp(said.title));
    assert.match(before, /The editor draws the document in a sandboxed page\./);
    assert.match(after, /The editor draws one section at a time\./);
    assert.doesNotMatch(`${before} ${after}`, /Write (the )?doc/, 'the title outside the selection is shown as changed');
    assert.match(text(fragment(html, 'data-testid="docs-last-change-outside"')), new RegExp(said.outside));
    const undo = fragment(html, 'data-testid="docs-last-change-undo"');
    assert.match(undo, new RegExp(`data-docs-writer-undo="${COMMIT}"`));
    assert.equal(text(undo).trim(), said.undo);

    await clickIn(app, 'data-docs-writer-undo', COMMIT);
    await app.settle(20);
    assert.deepEqual(app.callsTo('undoDocChange').map((a) => [a[0], a[1], a[2]]), [['p1', COMMIT, 'r1']], 'Undo did not revert the request\'s commit');
    assert.equal(card(app), '', 'the card of an undone request is still shown');
  });
}

test('#858 an answer the service cannot reduce to the selection is refused: the chat shows why, the request goes back to the box, no card', async () => {
  const refusal = 'The writer\'s answer changed the lines around the selection: ask again for the selected lines only.';
  const app = await editorApp('en', { applyDocRequest: async () => { throw new Error(refusal); } });
  await select(app, { src: '9-9', passage: 'draws the document', heading: 'Design' });
  await sendFromChat(app, 'One section at a time.', () => app.callsTo('applyDocRequest').length > 0);
  await app.settle(20);
  assert.equal(app.callsTo('applyDocRequest').length, 1, 'the request was not sent to the service');
  const drawn = [...app.elements.values(), ...app.created].map((e) => text(String(e.innerHTML || ''))).join('\n');
  assert.match(drawn, /ask again for the selected lines only/, 'the chat does not say why the answer was refused');
  assert.equal(card(app), '', 'a refused answer shows a card of the last change');
  assert.equal(app.el('[data-testid="agent-chat-input"]').value, 'One section at a time.', 'the request is not back in the box');
});
