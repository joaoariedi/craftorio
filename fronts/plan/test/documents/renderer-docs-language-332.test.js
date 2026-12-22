// #332 (editor redesign C6, craftorio-docs assets/issues/editor-redesign/C6.dc.html and C6b.dc.html): the
// document language is a preference, the other language follows unseen. Acceptance tests written before the
// code: the real page in the renderer harness (packages/ui-kit/test/renderer-app-harness.js) with a fake
// window.api, as renderer-docs-c1-362.test.js (its page readers copied here).
//
// What C6 asks for:
// - one language shown: the editor draws the document in the person's language, no EN / PT switch
//   (no doc-lang-en / doc-lang-pt, no data-docs-lang);
// - the preference set once: Settings › Language › Documents (settings.language.documents, 'en' | 'pt-BR');
//   unset, the interface language;
// - the other follows: a lag marker (data-testid docs-translation-lag, C6b "Could not translate the last
//   change of this passage…") only when the other language is behind. The fixture's signal: the latest change
//   (docs:changes) touched the source (spec.md) and not its translation (spec.pt-BR.md);
// - the original in a discreet menu: a menu (data-testid docs-more-menu, not a filled button) whose entry
//   (data-testid docs-view-original, "View the original (English) · read-only") shows the original text,
//   read-only (no textarea, no contenteditable in the section pane or the reader), with a way back
//   (data-testid docs-original-back, "Back to Português").
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');

const ITEM = 'write-doc';
const doc = (title, req, r1, design) => [`# ${title}`, '', `## ${req}`, '', r1, '', '## Design', '', design, ''].join('\n');
const EN_R1 = '**R1. Documents screen.** The list of the work items and their documents.';
const PT_R1 = '**R1. Tela de documentos.** A lista dos itens de trabalho e seus documentos.';
const EN_TEXT = doc('Write doc', 'Requirements', EN_R1, 'The editor draws the document in a sandboxed page.');
const PT_TEXT = doc('Escrever doc', 'Requisitos', PT_R1, 'O editor desenha o documento numa página isolada.');
const EN_ONLY = /Documents screen|work items/;
const PT_ONLY = /Tela de documentos|itens de trabalho/;

const SPEC = `docs/work/${ITEM}/spec.md`;
const SPEC_PT = `docs/work/${ITEM}/spec.pt-BR.md`;
const EDIT_GATE = { type: 'approval.requested', approval_id: 'a3', step_id: 'edit', edit: { agent: 'writer' } };

// the spec opened from its card while run r1 waits at the writer's edit gate; one reviewed change, which touched
// both files (in step) or only the source (the translation behind); `documents`: settings.language.documents
// `events`: more run events followed after the edit gate (a review's notes); `unreviewed`: the change still to review
async function openSpec({ ui = 'en', documents, lag = false, events = [], unreviewed = false } = {}) {
  const language = documents ? { documents } : undefined;
  const change = { commit: 'c1aaaaaaaa', messageId: 'req-1', subject: 'Name the offline case', files: lag ? [SPEC] : [SPEC, SPEC_PT], undone: false };
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1', ...(language ? { language } : {}) }),
      listDocItems: async () => [{ item: ITEM, stage: 'design', runId: 'r1', runDoc: 'spec', docs: [
        { doc: 'intent', file: `docs/work/${ITEM}/intent.md`, status: 'accepted', translation: 'intent.pt-BR.md' },
        { doc: 'spec', file: SPEC, status: 'draft', translation: 'spec.pt-BR.md' },
      ] }],
      listActiveRuns: async () => [{ runId: 'r1', gates: [{ approval_id: 'a3', step_id: 'edit', edit: { agent: 'writer' } }] }],
      readDoc: async () => ({ item: ITEM, doc: 'spec', status: 'draft', source: { file: SPEC, markdown: EN_TEXT }, translation: { file: SPEC_PT, markdown: PT_TEXT } }),
      listDocChanges: async () => ({ changes: [change], unreviewed: unreviewed ? [change.commit] : [], base: 'abc123' }),
      readDocAt: async (project, item, d, commit) => ({ item, doc: d, commit, file: SPEC, before: EN_TEXT, after: EN_TEXT, translation: { file: SPEC_PT, before: PT_TEXT, after: PT_TEXT } }),
      markDocReviewed: async (runId, commit) => [commit],
      requestEdit: async () => ({ output: { source_text: 'x', translation_text: 'x', reply: 'Done.' } }),
      applyDocRequest: async () => ({}),
      resolveApproval: async () => ({}),
    },
  });
  await app.boot();
  if (ui !== 'en') app.sandbox.I18n.setLanguage(ui);
  app.run("showView('docs')");
  await app.settle(10);
  await app.click('#docs-list', { dataset: { item: ITEM, docsOpen: 'spec', run: 'r1' } });
  await app.settle(10);
  await app.run(`DocsActions.follow('r1', ${JSON.stringify([EDIT_GATE, ...events])})`);
  await app.settle(10);
  return app;
}
// a review that left one open note on R1 (its Apply / Edit / Discard)
const REVIEW = { type: 'step.finished', step_id: 'review', output: {
  score: 8, summary: 'ok', checks: [],
  notes: [{ anchor: 'r1', severity: 'minor', quote: 'Documents screen', text: 'Name the offline case.' }],
} };

// ---- reading the page (as renderer-docs-c1-362.test.js) ----------------------------------------------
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
    const at = html.indexOf(mark, from);
    if (at < 0) return out;
    const el = elementAt(html, html.lastIndexOf('<', at));
    if (el) out.push(el);
    from = at + mark.length;
  }
}
const fragment = (html, mark) => elementsWith(html, mark)[0] || '';
const openTag = (html) => html.slice(0, html.indexOf('>') + 1);
function attrsOf(html) {
  const attrs = {};
  for (const m of openTag(html).replace(/^<[\w-]+/, '').replace(/\/?>$/, '').matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) attrs[m[1]] = m[2] ?? '';
  return attrs;
}
const staticMarkup = (app) => String(app.defs.get('docs')?.markup || '');
const NOT_EDITOR = /^#docs-(new|list|intents|filters|views|sort|lead|chat)/;
const editorEntries = (app) => [...app.elements].filter(([k]) => /^#docs-/.test(k) && !NOT_EDITOR.test(k));
const editorHtml = (app) => [fragment(staticMarkup(app), 'id="docs-editor-area"'), ...editorEntries(app).map(([, e]) => String(e.innerHTML || ''))].join('\n');
const byTestid = (app, id) => elementsWith(editorHtml(app), `data-testid="${id}"`);
const buttons = (html) => elementsWith(html, '<button').filter((b) => b.startsWith('<button'));
// the reader's page(s): every iframe's srcdoc
const srcdocs = (app) => [...app.elements.values(), ...app.created].map((e) => (typeof e.srcdoc === 'string' ? e.srcdoc : '')).join('\n');
// what the document shows: the section pane's markup and the reader's page
const paneHtml = (app) => [...byTestid(app, 'docs-section-pane'), String(app.el('#docs-section-pane').innerHTML || ''), srcdocs(app)].join('\n');
const shownText = (app) => text(paneHtml(app));
const pageText = (app) => text(`${editorHtml(app)}\n${srcdocs(app)}`);

// ---- driving the page ----------------------------------------------------------------------------------
let clicks = 0;
// clicks a drawn element (its data-* attributes) through the editor's delegated handlers and the containers
// that hold it (a shared Menu's onPick listens on its own element)
async function press(app, testid) {
  const html = byTestid(app, testid)[0] || '';
  assert.notEqual(html, '', `no ${testid} drawn`);
  const attrs = Object.fromEntries(Object.entries(attrsOf(html)).filter(([k]) => k.startsWith('data-')));
  const dataset = Object.fromEntries(Object.entries(attrs).map(([k, v]) => [k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase()), v]));
  const holders = editorEntries(app).filter(([, e]) => String(e.innerHTML || '').includes(`data-testid="${testid}"`)).map(([k]) => k);
  const within = [...new Set([...holders, '#docs-toolbar-box', '#docs-section-pane', '#docs-editor'])];
  clicks += 1;
  await app.click(`#t-press-${clicks}`, { dataset, attrs, within });
  await app.settle(10);
}
// opens the original through the discreet menu (its entry may be drawn only once the menu is open)
async function openOriginal(app) {
  if (!byTestid(app, 'docs-view-original').length) await press(app, 'docs-more-menu');
  await press(app, 'docs-view-original');
}

// ---- one language shown ----------------------------------------------------------------------------------
test('#332 the editor draws no EN / PT language switch', async () => {
  const app = await openSpec({ documents: 'pt-BR' });
  assert.deepEqual([byTestid(app, 'doc-lang-en').length, byTestid(app, 'doc-lang-pt').length], [0, 0], 'doc-lang-en / doc-lang-pt drawn');
  assert.equal(/data-docs-lang="/.test(editorHtml(app)), false, 'a data-docs-lang control drawn');
  const labels = buttons(editorHtml(app)).map((b) => text(b));
  assert.equal(labels.some((l) => l === 'EN' || l === 'PT'), false, `an EN / PT button: ${labels.join(' | ')}`);
});

test('#332 Documents language pt-BR (interface in English): the document shows its pt-BR text only', async () => {
  const app = await openSpec({ documents: 'pt-BR' });
  const shown = shownText(app);
  assert.match(shown, PT_ONLY, `the pt-BR text is not shown: "${shown.slice(0, 200)}"`);
  assert.equal(EN_ONLY.test(shown), false, `the English text is shown: "${shown.slice(0, 200)}"`);
});

test('#332 Documents language en (interface in Português): the document shows its English text only', async () => {
  const app = await openSpec({ ui: 'pt-BR', documents: 'en' });
  const shown = shownText(app);
  assert.match(shown, EN_ONLY, `the English text is not shown: "${shown.slice(0, 200)}"`);
  assert.equal(PT_ONLY.test(shown), false, `the pt-BR text is shown: "${shown.slice(0, 200)}"`);
});

// ---- the preference's default: the interface language ------------------------------------------------------
test('#332 no Documents language saved, interface in Português: the document shows its pt-BR text', async () => {
  const app = await openSpec({ ui: 'pt-BR' });
  const shown = shownText(app);
  assert.match(shown, PT_ONLY, `the pt-BR text is not shown: "${shown.slice(0, 200)}"`);
  assert.equal(EN_ONLY.test(shown), false, `the English text is shown: "${shown.slice(0, 200)}"`);
});

test('#332 no Documents language saved, interface in English: the document shows its English text', async () => {
  const app = await openSpec();
  const shown = shownText(app);
  assert.match(shown, EN_ONLY, `the English text is not shown: "${shown.slice(0, 200)}"`);
  assert.equal(PT_ONLY.test(shown), false, `the pt-BR text is shown: "${shown.slice(0, 200)}"`);
});

// ---- the other language follows: a lag only when there is one -------------------------------------------
test('#332 both languages in step: no translation lag is drawn', async () => {
  const app = await openSpec({ documents: 'pt-BR' });
  assert.equal(byTestid(app, 'docs-translation-lag').length, 0, 'docs-translation-lag drawn with both languages in step');
  assert.equal(/could not translate|não foi possível traduzir/i.test(pageText(app)), false, 'a translation failure is said with both languages in step');
});

test('#332 the latest change left the translation behind: the translation lag is drawn, saying so', async () => {
  const app = await openSpec({ documents: 'pt-BR', lag: true });
  const lag = byTestid(app, 'docs-translation-lag');
  assert.notEqual(lag.length, 0, 'no docs-translation-lag with the translation behind the source');
  assert.notEqual(text(lag[0]).trim(), '', 'the translation lag says nothing');
});

// ---- the original in a discreet menu ---------------------------------------------------------------------------
test('#332 the original is behind a discreet menu, not a filled button', async () => {
  const app = await openSpec({ documents: 'pt-BR' });
  const trigger = byTestid(app, 'docs-more-menu')[0] || '';
  assert.notEqual(trigger, '', 'no docs-more-menu drawn');
  assert.equal(/\bprimary\b/.test(attrsOf(trigger).class || ''), false, 'the original menu is a filled (primary) button');
});

test('#332 the menu\'s "View the original" shows the English original, read-only (no editable element)', async () => {
  const app = await openSpec({ documents: 'pt-BR' });
  await openOriginal(app);
  const shown = shownText(app);
  assert.match(shown, EN_ONLY, `the original (English) text is not shown: "${shown.slice(0, 200)}"`);
  assert.equal(PT_ONLY.test(shown), false, `the pt-BR text still shown in the original: "${shown.slice(0, 200)}"`);
  assert.match(pageText(app), /read-only/i, 'the original view does not say it is read-only');
  const pane = paneHtml(app);
  assert.equal(/<textarea\b/i.test(pane), false, 'a textarea in the original view');
  assert.equal(/contenteditable(?!="false")/i.test(pane), false, 'a contenteditable element in the original view');
});

test('#332 Back from the original shows the document in the preferred language again', async () => {
  const app = await openSpec({ documents: 'pt-BR' });
  await openOriginal(app);
  await press(app, 'docs-original-back');
  const shown = shownText(app);
  assert.match(shown, PT_ONLY, `the pt-BR text is not back: "${shown.slice(0, 200)}"`);
  assert.equal(EN_ONLY.test(shown), false, `the original still shown: "${shown.slice(0, 200)}"`);
});

// ---- on the original nothing writes (review findings of #332) ----------------------------------------------------
// the controls that write: a note's Apply / Edit / Discard, a change's Undo / Mark reviewed; drawn on the original, each is off
const WRITERS = ['docs-note-apply', 'docs-note-edit', 'docs-note-discard', 'doc-undo-change', 'doc-mark-reviewed'];
const isOff = (html) => { const a = attrsOf(html); return 'disabled' in a || a['aria-disabled'] === 'true'; };
const enabledWriters = (app) => WRITERS.filter((id) => byTestid(app, id).some((el) => !isOff(el)));

test('#332 on the original, with an open reviewer note and a change to review, no control that writes is on (One at a time and Compare versions)', async () => {
  const app = await openSpec({ documents: 'pt-BR', events: [REVIEW], unreviewed: true });
  await openOriginal(app);
  assert.notEqual(byTestid(app, 'docs-original-banner').length, 0, 'the original is not shown');
  assert.deepEqual(enabledWriters(app), [], 'a control that writes is on while the original is shown');
  await press(app, 'doc-versions');
  if (byTestid(app, 'docs-original-banner').length) {
    assert.deepEqual(enabledWriters(app), [], 'a control that writes is on in Compare versions while the original is shown');
  }
});

// a click on a control by its data-* attribute through the editor's delegated handlers (as renderer-docs-diff-queue-671)
async function clickAttr(app, name, value = '') {
  clicks += 1;
  const key = name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  await app.click(`#t-attr-${clicks}`, { dataset: { [key]: value }, attrs: { [name]: value }, within: ['#docs-editor'] });
  await app.settle(10);
}
// `message` sent from the writer's text box (every AgentChat of the harness shares the fake form: try each, newest first)
async function sendFromChat(app, message, sent) {
  const input = app.el('[data-testid="agent-chat-input"]');
  for (const fn of [...(app.el('[data-agent-chat-form]').listeners.submit || [])].reverse()) {
    input.value = message;
    fn({ type: 'submit', preventDefault() {} });
    await app.settle(10);
    if (sent()) return;
  }
}
const queueHtml = (app) => String(app.el('#docs-queue').innerHTML || '');

// requests queued, the original opened, then the run comes back to the edit gate: the queue is not applied from the
// original; #567 back on the document it goes by itself
test('#332 a queued request is not applied from the original when the run comes back to the edit gate', async () => {
  // #566: no Queue mode toggle; the request waits because the writer is busy (a writer turn of the edit gate running)
  const busy = { ts: new Date().toISOString(), type: 'session.message_sent', session_id: 'w', turn: 2, step_id: 'edit' };
  const app = await openSpec({ documents: 'pt-BR', events: [REVIEW, busy] });
  await clickAttr(app, 'data-docs-note-edit', '0'); // the R1 selection and the note's text in the box
  await sendFromChat(app, 'Name the offline case.', () => text(queueHtml(app)).includes('Name the offline case.'));
  assert.equal(text(queueHtml(app)).includes('Name the offline case.'), true, 'the request was not queued');
  assert.equal(app.callsTo('requestEdit').length, 0, 'the busy writer was sent the request'); // #566: waiting, not the Queue mode

  await openOriginal(app);
  await app.run(`DocsActions.follow('r1', ${JSON.stringify([{ ...EDIT_GATE, approval_id: 'a4' }])})`);
  await app.settle(10);
  assert.equal(app.callsTo('requestEdit').length, 0, 'the queue was applied from the original');
  // the writer answered its turn, then the document again
  await app.run(`DocsActions.follow('r1', ${JSON.stringify([{ ...busy, type: 'session.message_received', ts: new Date().toISOString() }])})`);
  await app.settle(10);
  assert.equal(app.callsTo('requestEdit').length, 0, 'the request went from the original');
  await clickAttr(app, 'data-docs-original', 'back');
  await app.settle(10);
  assert.equal(app.callsTo('requestEdit').length, 1, 'the request still waits back on the document');
});

// the preference changed to English while the original is open: the screen never stays read-only with no way back
test('#332 the Documents language changed to English with the original open, the document reopened: a way back, or the original off', async () => {
  const app = await openSpec({ documents: 'pt-BR' });
  await openOriginal(app);
  await app.run("state.settings = { ...(state.settings || {}), language: { ...((state.settings || {}).language || {}), documents: 'en' } }");
  app.run("showView('docs')");
  await app.settle(10);
  await app.click('#docs-list', { dataset: { item: ITEM, docsOpen: 'spec', run: 'r1' } });
  await app.settle(10);
  await app.run(`DocsActions.follow('r1', ${JSON.stringify([EDIT_GATE])})`);
  await app.settle(10);
  const banner = byTestid(app, 'docs-original-banner').length;
  const back = byTestid(app, 'docs-original-back').length;
  const readOnly = /viewing the original in English, read-only/i.test(pageText(app));
  if (banner) assert.notEqual(back, 0, 'the original\'s banner has no way back');
  else assert.equal(readOnly, false, 'the editor is still read-only on the original, with no banner and no way back');
  const shown = shownText(app);
  assert.match(shown, EN_ONLY, `the English document is not shown: "${shown.slice(0, 200)}"`);
});
