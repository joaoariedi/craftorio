// #328 the Documents editor's writer drawer with its queue in context (Plan & Design › Documents,
// fronts/plan/views/docs/): a selected passage (English or pt-BR) offers "Apply now" / "Queue" ("Aplicar agora" /
// "Fila"); each queued request shows its section and its passage and can be edited or removed before it is sent;
// collapsing the queue returns to the drawer state it was opened from; requests can be queued while the reviewer
// reads and are sent when the run allows it; the drawer's close control is an icon × at the top right of its
// header row (`Pedir ao writer` · the selection · Fila · ×) with the tooltip "Fechar (Esc)", and Esc closes it.
// Frozen frames C3 / C3b / C4c of craftorio-docs/assets/issues/editor-redesign. Acceptance tests written before the
// code, for the pure seams of fronts/plan/views/docs/docs-writer.js (NEW) and the i18n catalogs.
//
// The contract (the developer implements exactly this):
// Export: like docs-changes.js / docs-decisions.js, an IIFE over `typeof window !== 'undefined' ? window : globalThis`;
//   module.exports = { requestFor, add, edit, remove, marked, locate, toggleQueue, close, closesOn } under Node
//   (requiring ./docs-sections.js itself), and window.DocsWriter = { the same, headerHtml, queueHtml } in the page (the markup uses the page's globals t and esc; DocsSections from the page).
//
// A request: { id, text, section, passage, selection, attachments? }.
// requestFor({ text, selection, markdown }) → { text (trimmed), section, passage, selection }: selection is
//   DocModel.selectionPayload's { file, anchor, lines: { start, end }, passage, context, version }; section = the
//   title of the `##` section of `markdown` (DocsSections.split) holding selection.lines.start ('' when none);
//   passage = selection.passage, trimmed.
// add(queue, request) → a NEW queue with the request at the end, given a fresh `id` (a string unique in the queue);
//   a blank text adds nothing. edit(queue, id, text) → a NEW queue where that request's text is the new one
//   (trimmed; section and passage kept); a blank text changes nothing. remove(queue, id) → a NEW queue without it.
//   None of them modifies its arguments.
// #567 no request waits for a click ("Apply now" / "Queue" and the queue's Apply are gone, docs-requests.js sends it):
// marked(selection, markdown) → the selection with its lines' text (`block`); locate(selection, markdown) → it at the
//   lines that text is at now (the nearest when it is there twice), unchanged when the text itself changed.
// Drawer state: { panel, back }, panel a string ('closed', 'request', 'chat', … or 'queue').
// toggleQueue(state) → opening ({ panel: X }) gives { panel: 'queue', back: X }; collapsing ({ panel: 'queue',
//   back: X }) gives { panel: X, back: null } (X 'closed' when back is missing). close(state) → { panel: 'closed',
//   back: null }. closesOn(keyEvent) → true for { key: 'Escape' } only.
// headerHtml({ request, queueCount, queueOpen }) → the drawer's header row, in this order: the title
//   t('docs.writer_open') (#567 "Pedir uma mudança"), the selection (request.section · request.passage, escaped), the queue
//   toggle (data-docs-queue-toggle, aria-expanded="<queueOpen>", its text holding queueCount when > 0), and LAST the
//   close button: data-testid="docs-writer-close", data-docs-writer-close, title and aria-label
//   t('docs.writer_close_tooltip') ("Fechar (Esc)" / "Close (Esc)"), its text the icon ×.
// queueHtml(queue, { why }) → one data-testid="docs-writer-queue" element (also for an empty queue); per request a
//   data-testid="docs-queue-item" (data-docs-queue-id="<id>") holding a data-testid="docs-queue-item-section" (the
//   section), a data-testid="docs-queue-item-passage" (the passage), the request's text, an edit control
//   (data-docs-queue-edit="<id>", t('docs.queue_edit')) and a remove control (data-docs-queue-remove="<id>",
//   aria-label t('docs.remove_from_queue')); everything escaped. #567 no apply control: `why` says what they wait for; a
//   failed one (error) has its Try again (data-docs-queue-retry="<id>").
// i18n (packages/shared/i18n/en.json and pt-BR.json): docs.writer_close_tooltip ("Close (Esc)" / "Fechar (Esc)"),
//   docs.queue_edit ("Edit" / "Editar"), docs.queue_wait_review, docs.queue, docs.writer_open, docs.remove_from_queue,
//   docs.queue_wait.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const DIR = path.join(__dirname, '..', '..', 'views', 'docs');
const ROOT = path.join(__dirname, '..', '..', '..', '..');
const I18N = path.join(ROOT, 'packages', 'shared', 'i18n');
const load = () => require(path.join(DIR, 'docs-writer.js'));
const plain = (v) => JSON.parse(JSON.stringify(v ?? null));

const DOC = [
  '---', //                                                                1
  'item: demo', //                                                         2
  'stage: spec', //                                                        3
  '---', //                                                                4
  '', //                                                                   5
  '# Spec: demo', //                                                       6
  '', //                                                                   7
  '## Requirements', //                                                    8
  '', //                                                                   9
  '**R1. List.** The screen lists the items.', //                         10
  '', //                                                                  11
  '## Design', //                                                         12
  '', //                                                                  13
  'The list sits on the left, the detail on the right.', //               14
  '', //                                                                  15
].join('\n');
const sel = (start, passage) => ({ file: 'docs/work/demo/spec.md', anchor: 'x', lines: { start, end: start }, passage, context: { before: '', after: '' }, version: 'abc' });
const REQ_A = { text: 'Say what the list sorts by', section: 'Requirements', passage: 'The screen lists the items.', selection: sel(10, 'The screen lists the items.') };
const REQ_B = { text: 'Swap the sides', section: 'Design', passage: 'the detail on the right', selection: sel(14, 'the detail on the right') };

// ---- the request from a passage -------------------------------------------------------------------------
test('#328 requestFor: the request keeps its section and its passage', () => {
  const { requestFor } = load();
  const r = plain(requestFor({ text: '  Say what the list sorts by ', selection: sel(10, ' The screen lists the items. '), markdown: DOC }));
  assert.deepEqual([r.text, r.section, r.passage], ['Say what the list sorts by', 'Requirements', 'The screen lists the items.']);
  const d = plain(requestFor({ text: 'Swap the sides', selection: sel(14, 'the detail on the right'), markdown: DOC }));
  assert.deepEqual([d.section, d.passage, d.selection.lines.start], ['Design', 'the detail on the right', 14]);
});

test('#328 requestFor: a pt-BR passage keeps its accents; a passage before any section has an empty section', () => {
  const { requestFor } = load();
  const pt = '# Spec: demo\n\n## Requisitos\n\nA tela lista os itens, com ação rápida.\n';
  const r = plain(requestFor({ text: 'Diga a ordem', selection: sel(5, 'com ação rápida'), markdown: pt }));
  assert.deepEqual([r.section, r.passage], ['Requisitos', 'com ação rápida']);
  const intro = plain(requestFor({ text: 'Shorter', selection: sel(1, 'Spec: demo'), markdown: '# Spec: demo\n\nIntro text.\n' }));
  assert.equal(intro.section, '');
});

// ---- the queue ----------------------------------------------------------------------------------------
test('#328 add: each request queued at the end with its own id, section and passage; a blank text adds nothing', () => {
  const { add } = load();
  const empty = [];
  const one = add(empty, REQ_A);
  const two = add(one, REQ_B);
  assert.deepEqual(plain(empty), []);
  assert.equal(one.length, 1);
  assert.deepEqual(two.map((q) => [q.text, q.section, q.passage]), [[REQ_A.text, 'Requirements', REQ_A.passage], [REQ_B.text, 'Design', REQ_B.passage]]);
  assert.equal(typeof two[0].id, 'string');
  assert.notEqual(two[0].id, two[1].id);
  assert.equal(add(two, { ...REQ_A, text: '   ' }).length, 2);
});

test('#328 edit: a queued request\'s text changed before it is sent, its section and passage kept', () => {
  const { add, edit } = load();
  const q = add(add([], REQ_A), REQ_B);
  const before = plain(q);
  const out = edit(q, q[1].id, '  Put the detail on the left ');
  assert.deepEqual(plain(q), before, 'the queue given is not modified');
  assert.deepEqual(out.map((x) => [x.id, x.text, x.section, x.passage]), [
    [q[0].id, REQ_A.text, 'Requirements', REQ_A.passage],
    [q[1].id, 'Put the detail on the left', 'Design', REQ_B.passage],
  ]);
  assert.deepEqual(edit(q, q[0].id, '  ').map((x) => x.text), [REQ_A.text, REQ_B.text], 'a blank text changes nothing');
});

test('#328 remove: a queued request removed before it is sent', () => {
  const { add, remove } = load();
  const q = add(add([], REQ_A), REQ_B);
  const out = remove(q, q[0].id);
  assert.equal(q.length, 2);
  assert.deepEqual(out.map((x) => x.id), [q[1].id]);
  assert.deepEqual(remove(q, 'nope').map((x) => x.id), q.map((x) => x.id));
});

// ---- queue while it works --------------------------------------------------------------------------------
const SOURCE = ['# Export', '', '## Problem', '', 'People copy the runs.', '', '## Users', '', 'Owners.', ''].join('\n');

test('#567 a waiting selection finds its passage again once a request above it added lines', () => {
  const { marked, locate } = load();
  const waiting = marked({ file: 'intent.md', src: '9', text: 'Owners.' }, SOURCE);
  const moved = SOURCE.replace('People copy the runs.', 'People copy the runs.\n\nBy hand.');
  assert.deepEqual([locate(waiting, SOURCE).src, locate(waiting, moved).src], ['9-9', '11-11']);
});

test('#567 a waiting selection whose own passage changed keeps its lines; the nearest of two equal passages is taken', () => {
  const { marked, locate } = load();
  const waiting = marked({ file: 'intent.md', src: '9', text: 'Owners.' }, SOURCE);
  assert.equal(locate(waiting, SOURCE.replace('Owners.', 'Project owners.')).src, '9');
  assert.equal(locate(waiting, `Owners.\n\n${SOURCE}`).src, '11-11');
});

// ---- the drawer's state -----------------------------------------------------------------------------------
test('#328 toggleQueue: collapsing the queue returns to the drawer state it was opened from', () => {
  const { toggleQueue } = load();
  for (const from of ['request', 'chat', 'closed']) {
    const opened = plain(toggleQueue({ panel: from, back: null }));
    assert.deepEqual(opened, { panel: 'queue', back: from });
    assert.deepEqual(plain(toggleQueue(opened)), { panel: from, back: null }, from);
  }
  assert.deepEqual(plain(toggleQueue({ panel: 'queue' })), { panel: 'closed', back: null }, 'no state to go back to');
});

test('#328 close and Esc: the drawer closes, Esc only', () => {
  const { close, closesOn } = load();
  assert.deepEqual(plain(close({ panel: 'queue', back: 'request' })), { panel: 'closed', back: null });
  assert.deepEqual([{ key: 'Escape' }, { key: 'Enter' }, { key: 'x' }, {}].map((e) => closesOn(e) === true), [true, false, false, false]);
});

// ---- the page part --------------------------------------------------------------------------------------
const escHtml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
function page(lang = 'en', extra = {}) {
  const I18n = require('@craftorio/shared/i18n');
  const sandbox = { t: (k, p) => I18n.t(k, p, lang), esc: escHtml, console, Icons: require('@craftorio/ui-kit/icons.js'), ...extra }; // #503: the kit's icons load early
  sandbox.window = sandbox;
  for (const f of [path.join(DIR, 'docs-sections.js'), path.join(DIR, 'docs-writer.js')]) {
    vm.runInNewContext(fs.readFileSync(f, 'utf8'), sandbox, { filename: path.basename(f) });
  }
  return { api: sandbox.DocsWriter || {}, t: sandbox.t };
}
const tags = (html, mark) => [...String(html).matchAll(/<[a-zA-Z][^>]*>/g)].map((m) => m[0]).filter((x) => x.includes(mark));
const attr = (tag, name) => (new RegExp(`\\s${name}="([^"]*)"`).exec(tag) || [])[1];
const textOf = (html) => String(html).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
// the text inside the first element whose opening tag carries `mark`
function inner(html, mark) {
  const s = String(html);
  const i = s.indexOf(mark);
  if (i < 0) return '';
  const open = s.lastIndexOf('<', i);
  const name = /^<([a-zA-Z0-9-]+)/.exec(s.slice(open))[1];
  const start = s.indexOf('>', i) + 1;
  let depth = 1;
  const re = new RegExp(`<(/?)${name}\\b[^>]*>`, 'g');
  re.lastIndex = start;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    depth += m[1] ? -1 : 1;
    if (!depth) return textOf(s.slice(start, m.index));
  }
  return textOf(s.slice(start));
}
const buttons = (html) => tags(html, '<button');

// #567 the drawer over a page with no dialog open: what it closes and what it wakes (ctx.wake: the requests' sender)
function drawer(editing) {
  const { api } = page('en', { document: { querySelector: () => null } });
  const o = { queue: [{ id: 'q1', text: 'Name them.' }], queueEditing: editing, drawer: { panel: 'chat', back: null }, messages: [] };
  const seen = { open: true, woken: [] };
  const w = api.create({ docs: { open: o }, moment: () => null, setDrawer: (v) => { seen.open = v; }, drawerOpen: () => seen.open,
    retry() {}, wake: (x) => seen.woken.push(x.queueEditing), reopenNote() {}, readOnly: () => null });
  const esc = () => w.keydown({ key: 'Escape', target: null, defaultPrevented: false, preventDefault() {} });
  return { o, seen, esc };
}

test('#567 Esc closes the drawer and lets the waiting request being edited go', () => {
  const { o, seen, esc } = drawer('q1');
  esc();
  assert.deepEqual([seen.open, o.queueEditing, seen.woken], [false, null, [null]]);
});

test('#567 Esc with no request being edited only closes the drawer', () => {
  const { seen, esc } = drawer(null);
  esc();
  assert.deepEqual([seen.open, seen.woken], [false, []]);
});

test('#328 in the page the module is window.DocsWriter with the pure functions and the markup', () => {
  const { api } = page();
  const names = ['requestFor', 'add', 'edit', 'remove', 'marked', 'locate', 'toggleQueue', 'close', 'closesOn', 'headerHtml', 'queueHtml'];
  assert.deepEqual(names.filter((k) => typeof api[k] !== 'function'), []);
});

test('#328 headerHtml: "Escritor" · the selection · Fila · the close × last, with the tooltip "Fechar (Esc)"', () => {
  const { api } = page('pt-BR');
  const html = String(api.headerHtml({ request: { section: 'Requisitos', passage: 'A tela lista os itens' }, queueCount: 2, queueOpen: false }));
  const text = textOf(html);
  const order = ['Escritor', 'Requisitos', 'A tela lista os itens'].map((w) => text.indexOf(w));
  assert.deepEqual(order.map((i) => i >= 0), [true, true, true], text);
  assert.deepEqual([...order].sort((a, b) => a - b), order, `title, then the section, then the passage: ${text}`);
  const list = buttons(html);
  assert.equal(list.length >= 2, true, html);
  const toggle = list.findIndex((b) => b.includes('data-docs-queue-toggle'));
  const close = list.findIndex((b) => b.includes('data-testid="docs-writer-close"'));
  assert.equal(toggle >= 0, true, 'no queue toggle');
  assert.equal(close, list.length - 1, 'the close control is the header row\'s last button');
  assert.equal(attr(list[toggle], 'aria-expanded'), 'false');
  assert.equal(inner(html, 'data-docs-queue-toggle').includes('2'), true, 'the toggle does not say how many requests wait');
  const x = list[close];
  assert.equal(x.includes('data-docs-writer-close'), true);
  assert.equal(attr(x, 'title'), 'Fechar (Esc)');
  assert.equal(attr(x, 'aria-label'), 'Fechar (Esc)');
  assert.match(html, /data-testid="docs-writer-close"[^>]*><svg class="ui-icon"/, 'the kit\'s close icon (#503)');
  assert.equal(inner(html, 'data-testid="docs-writer-close"'), '', 'no text glyph beside the icon');
  assert.equal(text.includes('Fechar o writer'), false, 'the old "Fechar o writer" button is gone');
});

test('#328 headerHtml: in English the tooltip is "Close (Esc)"; the queue toggle says when it is open; the selection escaped', () => {
  const { api } = page('en');
  const html = String(api.headerHtml({ request: { section: 'Design', passage: 'a <b>bold</b> claim' }, queueCount: 0, queueOpen: true }));
  const x = tags(html, 'data-testid="docs-writer-close"')[0] || '';
  assert.equal(attr(x, 'title'), 'Close (Esc)');
  assert.equal(attr(tags(html, 'data-docs-queue-toggle')[0] || '', 'aria-expanded'), 'true');
  assert.equal(html.includes('<b>bold</b>'), false, 'the passage is not escaped');
  assert.equal(html.includes('a &lt;b&gt;bold&lt;/b&gt; claim'), true);
});

test('#328 queueHtml: each queued request shows its section and its passage, with edit and remove', () => {
  const { api, t } = page('pt-BR');
  const q = api.add(api.add([], REQ_A), { ...REQ_B, passage: 'the <i>detail</i> on the right' });
  const ids = q.map((x) => x.id);
  const html = String(api.queueHtml(q));
  assert.equal(tags(html, 'data-testid="docs-writer-queue"').length, 1);
  const items = tags(html, 'data-testid="docs-queue-item"');
  assert.deepEqual(items.map((x) => attr(x, 'data-docs-queue-id')), ids);
  const sections = [...html.matchAll(/data-testid="docs-queue-item-section"/g)].map((m) => inner(html.slice(html.lastIndexOf('<', m.index)), 'data-testid="docs-queue-item-section"'));
  const passages = [...html.matchAll(/data-testid="docs-queue-item-passage"/g)].map((m) => inner(html.slice(html.lastIndexOf('<', m.index)), 'data-testid="docs-queue-item-passage"'));
  assert.deepEqual(sections, ['Requirements', 'Design']);
  assert.deepEqual(passages.map((p) => p.replace(/[“”"]/g, '').trim()), ['The screen lists the items.', 'the &lt;i&gt;detail&lt;/i&gt; on the right'], 'each passage as written, escaped');
  assert.equal(html.includes('<i>detail</i>'), false, 'the passage is not escaped');
  assert.deepEqual([REQ_A.text, REQ_B.text].filter((w) => !textOf(html).includes(w)), [], 'the requests\' texts');
  assert.deepEqual(tags(html, 'data-docs-queue-edit=').map((x) => attr(x, 'data-docs-queue-edit')), ids);
  assert.deepEqual(tags(html, 'data-docs-queue-remove=').map((x) => attr(x, 'data-docs-queue-remove')), ids);
  assert.equal(textOf(html).includes(t('docs.queue_edit')), true, 'no "Editar" control');
  assert.deepEqual([tags(html, 'data-docs-queue-apply').length, tags(html, 'data-docs-queue-retry').length], [0, 0], 'a button asks to send what the screen sends');
});

test('#567 queueHtml: what the requests wait for is said in words; only a failed one has its Try again; an empty queue still has its box', () => {
  const { api, t } = page('pt-BR');
  const q = api.add(api.add([], REQ_A), REQ_B).map((x, i) => (i ? { ...x, error: 'O writer parou' } : x));
  const html = String(api.queueHtml(q, { why: t('docs.queue_wait_review') }));
  assert.equal(textOf(html).includes(textOf(t('docs.queue_wait_review'))), true, textOf(html));
  assert.equal(textOf(html).includes('O writer parou'), true, textOf(html));
  assert.deepEqual(tags(html, 'data-docs-queue-retry').map((x) => attr(x, 'data-docs-queue-retry')), [q[1].id]);
  const empty = String(api.queueHtml([]));
  assert.equal(tags(empty, 'data-testid="docs-writer-queue"').length, 1);
  assert.equal(tags(empty, 'data-testid="docs-queue-item"').length, 0);
});

// ---- i18n ---------------------------------------------------------------------------------------------
const catalog = (lang) => JSON.parse(fs.readFileSync(path.join(I18N, `${lang}.json`), 'utf8'));
const KEYS = ['docs.writer_close_tooltip', 'docs.queue_edit', 'docs.queue_wait_review', 'docs.queue', 'docs.writer_open',
  'docs.remove_from_queue', 'docs.queue_wait', 'docs.queue_run_ended'];

test('#328 i18n: every language catalog has the writer drawer\'s texts', () => {
  const langs = fs.readdirSync(I18N).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''));
  assert.deepEqual(['en', 'pt-BR'].filter((l) => !langs.includes(l)), []);
  for (const lang of langs) {
    const cat = catalog(lang);
    assert.deepEqual(KEYS.filter((k) => typeof cat[k] !== 'string' || !cat[k].trim()), [], `missing in ${lang}.json`);
  }
});

test('#328 i18n: "Fechar (Esc)" / "Close (Esc)", "Editar" / "Edit", the review hold names the review', () => {
  const en = catalog('en');
  const pt = catalog('pt-BR');
  assert.deepEqual([en['docs.writer_close_tooltip'], pt['docs.writer_close_tooltip']], ['Close (Esc)', 'Fechar (Esc)']);
  assert.deepEqual([en['docs.queue_edit'], pt['docs.queue_edit']], ['Edit', 'Editar']);
  assert.match(String(en['docs.queue_wait_review']), /document is ready/i);
  assert.match(String(pt['docs.queue_wait_review']), /documento estiver pronto/i);
  assert.deepEqual([pt['docs.queue'], pt['docs.writer_open']], ['Seus pedidos', 'Pedir uma mudança']); // #566: the queue is "Seus pedidos"
});
