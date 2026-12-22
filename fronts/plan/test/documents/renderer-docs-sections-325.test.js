// #325 the Documents editor redesign (Plan & Design › Documents, fronts/plan/views/docs/docs.js): a section list on
// the left (the document's `##` sections and the review state of each, docs-sections.js), the chosen section on the
// right with previous / next links, one next step in a bottom bar, the writer's chat as a drawer closed by default,
// a passage selected in the pt-BR text a writer request like on the English text, a title on every disabled control.
// Acceptance tests written before the code: the real page in the renderer harness
// (packages/ui-kit/test/renderer-app-harness.js) with a fake window.api.
//
// The contract (the developer renders exactly these; id == data-testid for the single elements):
// - `#docs-section-list` (data-testid="docs-section-list"): one `[data-testid="docs-section-item"]` per section of
//   DocsSections.split (in order), each carrying `data-docs-section="<section id>"`, `data-state` = to-read |
//   decisions | changes | reviewed (left out when the state cannot be told), `aria-current="true"` on the chosen
//   one only; its visible text: the section's title and its state in words (translated). Opening a document
//   chooses its first section.
// - `#docs-section-pane` (data-testid="docs-section-pane"): the chosen section only; its text stays drawn in the
//   sandboxed `#docs-reader` iframe (srcdoc) or in the pane's markup; `[data-testid="docs-section-prev"]` /
//   `[data-testid="docs-section-next"]` carry `data-docs-section="<the previous / next section id>"`; on the first
//   (last) section the previous (next) link is absent or disabled.
// - a click on an item or a link is wired on `#docs-section-list`, `#docs-section-pane` or delegated from
//   `#docs-editor` (e.target.closest('[data-docs-section]')).
// - `#docs-next-step-bar` (data-testid="docs-next-step-bar") holds `#docs-next-step` (data-testid="docs-next-step"),
//   the person's next step: the only button of the editor whose class has `primary` (the writer's chat inside
//   the drawer aside); disabled, it has a non-empty title, and `#docs-next-step-status`
//   (data-testid="docs-next-step-status"), on its left, says why in visible text.
// - `#docs-writer-drawer` (data-testid="docs-writer-drawer") holds `#docs-chat`; drawn in the view's markup with the
//   `hidden` attribute, opened / closed by setting the element's `hidden` (property or attribute);
//   `#docs-writer-toggle` (data-testid="docs-writer-toggle", data-docs-writer-toggle) opens and closes it; a
//   passage selected on the page opens it too.
// - the selection is read, as today, from `#docs-reader`'s contentDocument on mouseup; in the pt-BR text it is a
//   writer request too (the chip doc-selection-chip, the request about the English source's lines).
// - every disabled control in the editor (`disabled` or aria-disabled="true") has a non-empty title.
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
  '**R2. The living document.** The document is edited by request, one commit each.', //  7
  '', //                                                                                   8
  '## Design', //                                                                          9
  '', //                                                                                  10
  'The editor draws the document in a sandboxed page.', //                                11
  '', //                                                                                  12
  '## Open questions', //                                                                 13
  '', //                                                                                  14
  '**D1. Offline list?** Should the list work offline? **Recommended:** yes.', //         15
  '', //                                                                                  16
].join('\n');
const SPEC_PT = [
  '# Escrever doc',
  '',
  '## Requisitos',
  '',
  '**R1. Tela de documentos.** A lista dos itens de trabalho e seus documentos.',
  '',
  '**R2. O documento vivo.** O documento é editado por pedido, um commit cada.',
  '',
  '## Design',
  '',
  'O editor desenha o documento numa página isolada.',
  '',
  '## Questões em aberto',
  '',
  '**D1. Lista offline?** A lista deve funcionar offline? **Recomendado:** sim.',
  '',
].join('\n');
const SECTIONS = ['requirements', 'design', 'open-questions'];
// a sentence only each section holds (its body)
const ONLY_IN = { requirements: 'The living document', design: 'sandboxed page', 'open-questions': 'Should the list work offline' };
const STATES = ['to-read', 'decisions', 'changes', 'reviewed'];

const EDIT_GATE = { type: 'approval.requested', approval_id: 'a3', step_id: 'edit', edit: { agent: 'writer' } };
const WORKING = { type: 'approval.resolved', approval_id: 'none' }; // a run followed, no gate open
const MERGE_GATE = { type: 'approval.requested', approval_id: 'a7', step_id: 'merge', choices: null, message: 'The merge into main failed.' };
const REVIEW = { type: 'step.finished', step_id: 'review', output: {
  score: 8, summary: 'ok', checks: [],
  notes: [{ anchor: 'r1', severity: 'minor', quote: 'Documents screen', text: 'Name the offline case.' }],
} };
// one change by request still to review (the review queue's Mark reviewed / Undo this change)
const CHANGES = {
  changes: [{ commit: 'c2bbbbbbbb', messageId: 'req-2', subject: 'Add the offline case to R1', files: [`docs/work/${ITEM}/spec.md`], undone: false }],
  unreviewed: ['c2bbbbbbbb'],
  base: 'abc123',
};

async function editorApp({ lang = 'en', status = 'draft', translated = true, api = {}, documents } = {}) {
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1', ...(documents ? { language: { documents } } : {}) }), // #332 the document language
      listDocItems: async () => [{ item: ITEM, stage: 'design', docs: [
        { doc: 'intent', file: `docs/work/${ITEM}/intent.md`, status: 'accepted', translation: 'intent.pt-BR.md' },
        { doc: 'spec', file: `docs/work/${ITEM}/spec.md`, status, translation: 'spec.pt-BR.md' },
      ] }],
      readDoc: async () => ({ item: ITEM, doc: 'spec', status, source: { file: `docs/work/${ITEM}/spec.md`, markdown: SPEC_MD }, translation: translated ? { file: `docs/work/${ITEM}/spec.pt-BR.md`, markdown: SPEC_PT } : null }),
      listDocChanges: async () => ({ changes: [], unreviewed: [], base: 'abc123' }),
      requestEdit: async () => ({ output: { source_text: 'The editor draws one section at a time.', translation_text: 'O editor desenha uma seção por vez.', reply: 'Done.' } }),
      applyDocRequest: async () => ({}),
      resolveApproval: async () => ({}),
      ...api,
    },
  });
  await app.boot();
  if (lang !== 'en') app.sandbox.I18n.setLanguage(lang);
  app.run("showView('docs')");
  await app.settle(10);
  mirrorStaticHidden(app);
  return app;
}

async function openSpec(app, events = []) {
  await app.run(`DocsActions.openDoc('${ITEM}', 'spec')`);
  await app.settle(10);
  if (events.length) {
    await app.run(`DocsActions.follow('r1', ${JSON.stringify(events)})`);
    await app.settle(10);
  }
}

// ---- reading the page -------------------------------------------------------------------------------
// the element whose opening tag starts at `start`, up to its matching close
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
// each element whose opening tag carries `mark`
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
// the editor's markup: its static part, then what the editor's elements hold now (the list, the composer and the
// writer's chat inside the drawer left out)
const NOT_EDITOR = /^#docs-(new|list|intents|filters|views|sort|lead|chat)/;
const editorElements = (app) => [...app.elements].filter(([k]) => /^#docs-/.test(k) && !NOT_EDITOR.test(k)).map(([, e]) => e);
const editorHtml = (app) => [fragment(staticMarkup(app), 'id="docs-editor-area"'), ...editorElements(app).map((e) => String(e.innerHTML || ''))].join('\n');
const byTestid = (app, id) => elementsWith(editorHtml(app), `data-testid="${id}"`);

// the section items, in order
function items(app) {
  return elementsWith(editorHtml(app), 'data-testid="docs-section-item"').map((html) => {
    const a = attrsOf(html);
    return { id: a['data-docs-section'] || '', state: a['data-state'] ?? '', current: a['aria-current'] === 'true', text: text(html) };
  });
}
const currentIds = (app) => items(app).filter((i) => i.current).map((i) => i.id);

// what the section pane shows: the pane's markup and the reader's page
const paneText = (app) => text([
  ...byTestid(app, 'docs-section-pane'),
  String(app.el('#docs-section-pane').innerHTML || ''),
  ...[...app.elements.values(), ...app.created].map((e) => String(e.srcdoc || '')),
].join('\n'));
const shown = (app) => SECTIONS.filter((s) => paneText(app).includes(ONLY_IN[s]));

// the drawn controls of the editor: tag, attributes, text
function controls(app) {
  const html = editorHtml(app);
  const out = [];
  for (const m of html.matchAll(/<(button|input|select|textarea|a)\b[^>]*>/gi)) {
    out.push({ tag: m[1].toLowerCase(), attrs: attrsOf(m[0]), text: text(elementAt(html, m.index) || m[0]) });
  }
  return out;
}
const isDisabled = (c) => 'disabled' in c.attrs || c.attrs['aria-disabled'] === 'true';
const nextStep = (app) => {
  const live = app.el('#docs-next-step');
  const drawn = attrsOf(fragment(fragment(editorHtml(app), 'data-testid="docs-next-step-bar"'), 'data-testid="docs-next-step"'));
  return {
    inBar: Object.keys(drawn).length > 0,
    disabled: live.disabled === true || 'disabled' in drawn,
    title: String(live.title || live.getAttribute('title') || drawn.title || '').trim(),
  };
};
const liveText = (app, id) => String(app.el(`#${id}`).textContent || '').trim() || text(fragment(editorHtml(app), `data-testid="${id}"`));

// the page's initial DOM: an element drawn with `hidden` in the view's markup starts hidden
function mirrorStaticHidden(app) {
  const tag = openTag(fragment(staticMarkup(app), 'id="docs-writer-drawer"'));
  if (tag && 'hidden' in attrsOf(tag)) {
    const el = app.el('#docs-writer-drawer');
    el.hidden = true;
    el.attrs.hidden = '';
  }
}
const drawerOpen = (app) => {
  const el = app.el('#docs-writer-drawer');
  const drawn = fragment(staticMarkup(app), 'id="docs-writer-drawer"');
  return drawn !== '' && el.hidden === false && !('hidden' in el.attrs) && !el.classList.contains('hidden');
};

// ---- driving the page -------------------------------------------------------------------------------
let clicks = 0;
async function clickSection(app, id, testid, within) {
  clicks += 1;
  await app.click(`#t-section-${clicks}`, { dataset: { docsSection: id, testid }, attrs: { 'data-docs-section': id, 'data-testid': testid }, within });
  await app.settle(10);
}
const chooseSection = (app, id) => clickSection(app, id, 'docs-section-item', ['#docs-section-list', '#docs-editor']);
const linkTarget = (app, which) => {
  const link = byTestid(app, `docs-section-${which}`).map(attrsOf).find((a) => !('disabled' in a) && a['aria-disabled'] !== 'true');
  return link ? link['data-docs-section'] || '' : null;
};
const toggleDrawer = async (app) => {
  await app.click('#docs-writer-toggle', { dataset: { testid: 'docs-writer-toggle', docsWriterToggle: '' }, attrs: { 'data-docs-writer-toggle': '' }, within: ['#docs-editor'] });
  await app.settle(10);
};
async function clickIn(app, name, value = '') {
  clicks += 1;
  const key = name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  await app.click(`#t-click-${clicks}`, { dataset: { [key]: value }, attrs: { [name]: value }, within: ['#docs-editor'] });
  await app.settle(10);
}

// a selection of `passage` in the page's block of lines `src` under the heading `heading`: the reader's load, then a mouseup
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
const chipText = (app) => text(fragment([...app.elements.values(), ...app.created].map((e) => String(e.innerHTML || '')).join('\n'), 'data-testid="doc-selection-chip"'));

// `message` sent from the writer's text box (see renderer-docs-diff-queue-671.test.js: each chat's submit listener
// is tried, newest first, until `sent()` says the Documents chat took it)
async function sendFromChat(app, message, sent) {
  const input = app.el('[data-testid="agent-chat-input"]');
  for (const fn of [...(app.el('[data-agent-chat-form]').listeners.submit || [])].reverse()) {
    input.value = message;
    fn({ type: 'submit', preventDefault() {} });
    await app.settle(10);
    if (sent()) return;
  }
}

// the spec opened from its card while run r1 waits at the edit gate, with one unreviewed change (`api` overrides)
async function withChange(api = {}) {
  const app = await editorApp({ api: {
    listDocItems: async () => [{ item: ITEM, stage: 'design', runId: 'r1', runDoc: 'spec', docs: [
      { doc: 'intent', file: `docs/work/${ITEM}/intent.md`, status: 'accepted', translation: 'intent.pt-BR.md' },
      { doc: 'spec', file: `docs/work/${ITEM}/spec.md`, status: 'draft', translation: 'spec.pt-BR.md' },
    ] }],
    listActiveRuns: async () => [{ runId: 'r1', gates: [{ approval_id: 'a3', step_id: 'edit', edit: { agent: 'writer' } }] }],
    listDocChanges: async () => CHANGES,
    ...api,
  } });
  await app.click('#docs-list', { dataset: { item: ITEM, docsOpen: 'spec', run: 'r1' } });
  await app.settle(10);
  return app;
}
const primaryButtons = (app) => controls(app).filter((c) => c.tag === 'button' && String(c.attrs.class || '').split(/\s+/).includes('primary'))
  .map((c) => c.attrs['data-testid'] || c.text);
// the view tab shown (data-docs-tab of the role="tab" button aria-selected="true")
const currentTab = (app) => controls(app).filter((c) => c.attrs.role === 'tab' && c.attrs['aria-selected'] === 'true').map((c) => c.attrs['data-docs-tab']);
// #322 each disabled control's reason, its title, must also be visible text of the editor
function hiddenReasons(app) {
  const visible = text(editorHtml(app));
  return controls(app).filter(isDisabled).map((c) => ({ id: c.attrs['data-testid'] || c.text || c.tag, why: text(c.attrs.title || '') }))
    .filter((c) => !c.why || !visible.includes(c.why)).map((c) => `${c.id}: "${c.why}"`);
}

// ---- the section list -------------------------------------------------------------------------------
test('#325 the section list has one item per ## section, in order, each with a real state; the decision section says so', async () => {
  const app = await editorApp();
  await openSpec(app);
  const list = items(app);
  assert.deepEqual(list.map((i) => i.id), SECTIONS);
  for (const i of list) assert.equal(i.state === '' || STATES.includes(i.state), true, `${i.id} has the state "${i.state}"`);
  assert.equal(list.find((i) => i.id === 'open-questions')?.state, 'decisions');
  for (const [body, count] of [['Não há decisões em aberto.', 2], ['No open questions.', 2], ['Who owns the task?', 3]]) {
    const markdown = SPEC_MD.split('## Open questions')[0] + '## Open questions\n\n' + body;
    const draft = await editorApp({ api: { readDoc: async () => ({ item: ITEM, doc: 'spec', status: 'draft', source: { file: 'spec.md', markdown } }) } });
    await openSpec(draft);
    assert.equal(items(draft).length, count, body);
  }
  assert.deepEqual(list.map((i) => i.text.includes({ requirements: 'Requirements', design: 'Design', 'open-questions': 'Open questions' }[i.id])), [true, true, true]);
});

test('#325 each item says its state in words, translated: the decision section\'s words differ in en and pt-BR', async () => {
  const words = {};
  for (const lang of ['en', 'pt-BR']) {
    const app = await editorApp({ lang });
    await openSpec(app);
    const item = items(app).find((i) => i.id === 'open-questions');
    words[lang] = String(item?.text || '').replace('Open questions', '').trim();
  }
  assert.notEqual(words.en, '', 'the item shows no state in words');
  assert.notEqual(words.en, 'decisions', 'the raw state id is shown');
  assert.notEqual(words['pt-BR'], words.en, `not translated: "${words.en}"`);
});

test('#325 opening a document chooses its first section and the pane shows that section only', async () => {
  const app = await editorApp();
  await openSpec(app);
  assert.deepEqual(currentIds(app), ['requirements']);
  assert.deepEqual(shown(app), ['requirements']);
});

test('#325 a click on a section item shows that section in the pane and marks it the current one', async () => {
  const app = await editorApp();
  await openSpec(app);
  await chooseSection(app, 'open-questions');
  assert.deepEqual(currentIds(app), ['open-questions']);
  assert.deepEqual(shown(app), ['open-questions']);
});

test('#325 marking a section advances, the section list returns, and sidebar jumps never count as read', async () => {
  const markdown = SPEC_MD.split('## Open questions')[0] + '## Areas of concern\n\nWatch storage.\n\n## Open questions\n\nA entrevista resolveu todas as perguntas em aberto.';
  const app = await editorApp({ api: { readDoc: async () => ({ item: ITEM, doc: 'spec', status: 'draft', source: { file: 'spec.md', markdown } }) } });
  await openSpec(app);
  const { pressReading } = require('./reading-steps.js');
  app.run('window.matchMedia = () => ({ matches: true })');
  assert.equal(app.el('#docs-section-nav').innerHTML.includes('data-docs-read="previous"'), false);
  await pressReading(app, 'mark');
  assert.deepEqual([currentIds(app), shown(app)], [['design'], ['design']]);
  assert.doesNotMatch(app.el('#docs-section-nav').innerHTML, /data-docs-read="previous"/);
  await clickSection(app, 'requirements', 'docs-section-item', ['#docs-section-list', '#docs-editor']);
  assert.deepEqual(currentIds(app), ['requirements']);
  await clickSection(app, 'areas-of-concern', 'docs-section-item', ['#docs-section-list', '#docs-editor']);
  await pressReading(app, 'mark');
  assert.deepEqual(currentIds(app), ['design']);
  assert.equal(app.callsTo('acceptDoc').length, 0);
});

// ---- one next step ----------------------------------------------------------------------------------
// #384 the spec's open decision D1 holds the document's next step: off, saying why, until it is recorded
test('#325 the next-step bar holds the only primary button of the editor (a draft spec, and at the edit gate)', async () => {
  for (const events of [[], [EDIT_GATE]]) {
    const app = await editorApp();
    await openSpec(app, events);
    const primaries = controls(app).filter((c) => c.tag === 'button' && String(c.attrs.class || '').split(/\s+/).includes('primary'));
    assert.deepEqual(primaries.map((c) => c.attrs['data-testid'] || c.text), ['docs-next-step'], `events ${JSON.stringify(events)}`);
    const step = nextStep(app);
    assert.equal(step.inBar, true, 'docs-next-step is not inside docs-next-step-bar');
    assert.deepEqual([step.disabled, step.title], [true, '1 decision has no answer yet'], `events ${JSON.stringify(events)}`);
  }
});

test('#325 with a change still to review and its Diff open, the next step stays the only primary button (Mark reviewed is not filled)', async () => {
  const app = await withChange();
  await clickIn(app, 'data-docs-tab', 'diff');
  assert.equal(controls(app).some((c) => c.attrs['data-testid'] === 'doc-mark-reviewed'), true, 'no Mark reviewed for the unreviewed change');
  assert.deepEqual(primaryButtons(app), ['docs-next-step']);
  assert.equal(nextStep(app).inBar, true, 'docs-next-step is not inside docs-next-step-bar');
});

test('#325 while the writer works no next step is drawn, a status line says why', async () => {
  const app = await editorApp();
  // #566: the status line says the run's moment (DocsRun), so the writer's draft step is under way
  await openSpec(app, [WORKING, { type: 'step.started', step_id: 'draft', ts: new Date().toISOString() }]);
  const step = nextStep(app);
  assert.equal(step.inBar, false, 'a next step is drawn while the writer works'); // #566: no main button while a run writes
  assert.notEqual(liveText(app, 'docs-next-step-status'), '', 'no status line saying why');
});

// a draft, the writer working, a document without its pt-BR translation (the PT language off)
test('#325 every disabled control of the editor has a title saying what it waits for', async () => {
  for (const [events, translated] of [[[], true], [[WORKING], true], [[], false]]) {
    const app = await editorApp({ translated });
    await openSpec(app, events);
    const drawn = controls(app).filter(isDisabled).filter((c) => !String(c.attrs.title || '').trim()).map((c) => c.attrs['data-testid'] || c.text || c.tag);
    const live = editorElements(app).filter((e) => e.disabled === true && !String(e.title || e.getAttribute('title') || '').trim()).map((e) => e.key);
    assert.deepEqual([...drawn, ...live], [], `disabled without a title (events ${JSON.stringify(events)}, translated: ${translated})`);
  }
});

test('#829 any section can stay unread while the Spec is approved', async () => {
  const app = await editorApp({ api: { readDoc: async () => ({ item: ITEM, doc: 'spec', status: 'draft', source: { file: 'spec.md', markdown: '## Design\n\nText.\n\n## Requirements\n\nMore text.\n' } }), acceptDoc: async () => ({}) } });
  await openSpec(app, [EDIT_GATE]);
  app.run('confirmDialog = async () => true');
  assert.equal(nextStep(app).disabled, false);
  const { pressReading } = require('./reading-steps.js');
  assert.match(app.el('.docs-final-slot').innerHTML, /data-docs-read="finish"/);
  await app.click('#read-finish', { dataset: { docsRead: 'finish' }, attrs: { 'data-docs-read': 'finish' }, within: ['.docs-final-slot', '#docs-editor'] });
  await pressReading(app, 'approve');
  assert.equal(app.callsTo('acceptDoc').length, 1);
});

const readCounter = (app) => text(app.el('#docs-section-items .docs-kicker').innerHTML);

// an Intent numbers its pending questions in the list, as one more section before the outcome
test('#834 the reading counter counts the sections the list numbers, the pending questions too', async () => {
  const markdown = '# Write doc\n\n## Problem\n\nNo list.\n\n## Proposed outcome\n\nA list.\n\n## Open questions\n\n**D1. Offline list?** Should the list work offline? **Recommended:** yes.\n';
  const app = await editorApp({ api: { readDoc: async () => ({ item: ITEM, doc: 'intent', status: 'draft', source: { file: 'intent.md', markdown } }) } });
  await app.run(`DocsActions.openDoc('${ITEM}', 'intent')`);
  await app.settle(10);
  assert.deepEqual(items(app).map((i) => i.id), ['problem', 'open-questions', 'proposed-outcome']);
  assert.match(readCounter(app), /\b0 of 3 read$/);
  const { pressReading } = require('./reading-steps.js');
  app.run('window.matchMedia = () => ({ matches: true })');
  await pressReading(app, 'mark');
  assert.match(readCounter(app), /\b1 of 3 read$/);
});

test('#834 with no section read, the reader says once, by the reading button, that reading is optional', async () => {
  const markdown = SPEC_MD.split('## Open questions')[0] + '## Areas of concern\n\nWatch storage.\n\n## Open questions\n\nNo open questions.\n';
  const app = await editorApp({ api: { readDoc: async () => ({ item: ITEM, doc: 'spec', status: 'draft', source: { file: 'spec.md', markdown } }) } });
  await openSpec(app, [EDIT_GATE]);
  assert.equal(items(app).length, 3);
  assert.match(readCounter(app), /\b0 of 3 read$/);
  assert.equal(nextStep(app).disabled, false, 'the Spec cannot be signed with no section read');
  const nav = app.el('#docs-section-nav').innerHTML;
  assert.match(nav, /data-docs-read="mark"/);
  assert.equal((text(nav).match(/optional/gi) || []).length, 1, `by the button: "${text(nav)}"`);
});

test('#325 Retry and Stop of a merge gate, off while the answer is on its way, say why in visible text', async () => {
  let release = () => {};
  const app = await editorApp({ api: { resolveApproval: () => new Promise((resolve) => { release = resolve; }) } });
  await openSpec(app, [MERGE_GATE]);
  const clicked = app.click('#docs-editor', { dataset: { docsGate: 'yes' } }); // the answer stays on its way
  await app.settle(10);
  const off = controls(app).filter((c) => ['doc-gate-retry', 'doc-gate-stop'].includes(c.attrs['data-testid'])).map((c) => isDisabled(c));
  const reasons = hiddenReasons(app);
  release({});
  await clicked;
  assert.deepEqual(off, [true, true], 'Retry and Stop are not off while the answer is on its way');
  assert.deepEqual(reasons, []);
});

// #322 a failed answer gives the gate back: its buttons and the next step on again, no "wait" status left
test('#325 a gate answer that fails turns the gate buttons and the next step back on', async () => {
  const SIGNOFF_GATE = { type: 'approval.requested', approval_id: 'a4', step_id: 'approval', message: 'Sign off the spec?' };
  const GATE_IDS =['doc-gate-accept', 'doc-gate-revise', 'doc-gate-cancel', 'doc-gate-retry', 'doc-gate-stop'];
  const fail = async () => { throw new Error('the answer failed'); };
  const cases = [
    { name: 'acceptDoc rejects at the sign-off gate', events: [SIGNOFF_GATE], choice: 'accept', api: { acceptDoc: fail }, shown: [] }, // #566: "Back to editing" and "Stop" left the gate bar (the accept is only the next step's)
    { name: 'resolveApproval rejects at the merge gate', events: [MERGE_GATE], choice: 'yes', api: { resolveApproval: fail }, shown: ['doc-gate-retry', 'doc-gate-stop'] },
  ];
  for (const c of cases) {
    const app = await editorApp({ api: {
      readDoc: async () => ({ item: ITEM, doc: 'spec', status: 'draft', source: { file: 'spec.md', markdown: '## Design\n\nReady.\n' } }),
      ...c.api,
    } });
    await openSpec(app, c.events);
    app.run('confirmDialog = async () => true');
    await app.click('#docs-editor', { dataset: { docsGate: c.choice } });
    await app.settle(10);
    const gate = controls(app).filter((b) => GATE_IDS.includes(b.attrs['data-testid']));
    assert.deepEqual(gate.map((b) => b.attrs['data-testid']), c.shown, `${c.name}: the gate's buttons`);
    assert.deepEqual(gate.filter(isDisabled).map((b) => b.attrs['data-testid']), [], `${c.name}: gate buttons still off after the error`);
    assert.equal(nextStep(app).disabled, false, `${c.name}: the next step is still off after the error`);
    assert.match(String(app.el('#docs-editor-error').textContent), /the answer failed/);
    assert.equal(liveText(app, 'docs-next-step-status').includes('Wait for the current request to finish.'), false, `${c.name}: the status line still says to wait`);
  }
});

// ---- the writer drawer ------------------------------------------------------------------------------
test('#325 the writer drawer is closed by default; its button opens it and closes it again', async () => {
  const app = await editorApp();
  await openSpec(app, [EDIT_GATE]);
  assert.notEqual(fragment(staticMarkup(app), 'id="docs-writer-drawer"'), '', 'no #docs-writer-drawer in the view');
  assert.equal(fragment(staticMarkup(app), 'id="docs-writer-drawer"').includes('id="docs-chat"'), true, 'the writer chat is not in the drawer');
  assert.equal(drawerOpen(app), false, 'the drawer is open by default');
  await toggleDrawer(app);
  assert.equal(drawerOpen(app), true, 'the button did not open the drawer');
  await toggleDrawer(app);
  assert.equal(drawerOpen(app), false, 'the button did not close the drawer');
});

test('#829 internal review cannot prefill the writer’s chat', async () => {
  const app = await editorApp();
  await openSpec(app, [REVIEW, EDIT_GATE]);
  await toggleDrawer(app);
  assert.equal(drawerOpen(app), true);
  assert.equal(app.el('[data-testid="agent-chat-input"]').value || '', '');
});

// a panel opened over another: Versions (the Diff) over the chosen section, the drawer over the Diff
test('#325 closing a panel opened over another returns to the previous one: the Diff under the drawer, then the same section', async () => {
  const app = await editorApp();
  await openSpec(app, [EDIT_GATE]);
  await chooseSection(app, 'design');
  await clickIn(app, 'data-docs-tab', 'diff');
  assert.deepEqual(currentTab(app), ['diff']);
  await toggleDrawer(app);
  assert.equal(drawerOpen(app), true, 'the drawer did not open over the Diff');
  await toggleDrawer(app);
  assert.deepEqual([drawerOpen(app), currentTab(app)], [false, ['diff']], 'closing the drawer did not return to the Diff');
  await clickIn(app, 'data-docs-tab', 'edit');
  assert.deepEqual([currentIds(app), shown(app)], [['design'], ['design']], 'leaving the Diff did not return to the section shown before');
});

// ---- a selected passage is a writer request ---------------------------------------------------------
test('#325 a passage selected on the English text opens the writer drawer with the passage', async () => {
  const app = await editorApp();
  await openSpec(app, [EDIT_GATE]);
  await select(app, { src: '11-11', passage: 'draws the document', heading: 'Design' });
  assert.equal(chipText(app).includes('draws the document'), true, 'the passage is not the writer\'s selection');
  assert.equal(drawerOpen(app), true, 'the drawer did not open on the selection');
});

test('#325 a passage selected in the pt-BR text is a writer request about the English source\'s lines', async () => {
  const app = await editorApp({ documents: 'pt-BR' }); // #332 the pt-BR text: the Documents language preference
  await openSpec(app, [EDIT_GATE]);
  await select(app, { src: '11-11', passage: 'desenha o documento', heading: 'Design' });
  assert.equal(chipText(app).includes('desenha o documento'), true, 'the pt-BR passage is not the writer\'s selection');
  await sendFromChat(app, 'Uma seção por vez.', () => app.callsTo('requestEdit').length > 0);
  const calls = app.callsTo('requestEdit');
  assert.equal(calls.length, 1, `requestEdit calls: ${calls.length}`);
  assert.match(String(calls[0][2]), new RegExp(`lines 11-11 of docs/work/${ITEM}/spec\\.md`));
});
