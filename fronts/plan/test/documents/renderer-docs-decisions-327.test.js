// #327 the writer's open decisions on the Documents screen (fronts/plan/views/docs/docs.js with docs-decisions.js), #567
// questions of the one list to answer (#docs-notes, docs-answers.js; it replaces #374's one card at a time, "Next: D2" and
// "Record N decisions"). The real page in the renderer harness (packages/ui-kit/test/renderer-app-harness.js) with a fake
// window.api. The contract:
// - the list holds one `docs-decision-card` per unanswered question (data-docs-decision="<D id>"), whatever the section or
//   the tab shown; each option a `docs-decision-option` (data-docs-decision, data-docs-option = its index), the
//   recommended one data-recommended="true"; a `docs-decision-other` opening a free text with its Answer;
// - a click on an option is the answer, sent at once: ONE api.requestEdit(runId, gateId, text, images, decisions) and ONE
//   api.applyDocRequest whose request starts with "Record the chosen option for " (it enters reviewed, #326). The question
//   is on its way (`docs-answer-pending`), then answered (`docs-answer-done`, with its Undo);
// - answers given while the writer works go together once it is free; a failed turn opens the question again; with no run
//   the writer starts first, and an answer whose writer does not come is a question again;
// - the section list has one `docs-decision-row` per question ("D1 · to decide") and the collapsed
//   `docs-decisions-decided` group ("Decided · N");
// - sign-off waits while any product question remains, and "I don’t know" is an explicit answer.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');

const ITEM = 'write-doc';
const SPEC_MD = [
  '# Write doc', //                                                                  1
  '', //                                                                             2
  '## Requirements', //                                                              3
  '', //                                                                             4
  '**R1. Documents screen.** The list of the work items and their documents.', //    5
  '', //                                                                             6
  '## Open questions', //                                                            7
  '', //                                                                             8
  '**D1. Offline list?** Should the list work offline? **Recommended:** yes.', //    9
  '', //                                                                            10
  '**D2. Where the export lives**', //                                              11
  '- **Recommended:** a button on the list.', //                                    12
  '- Alternatives:', //                                                             13
  '  - A menu entry.', //                                                           14
  '  - A separate screen.', //                                                      15
  '', //                                                                            16
].join('\n');
const SPEC_PT = [
  '# Escrever doc', '', '## Requisitos', '',
  '**R1. Tela de documentos.** A lista dos itens de trabalho e seus documentos.', '',
  '## Decisões em aberto', '',
  '**D1. Lista offline?** A lista deve funcionar offline? **Recomendado:** sim.', '',
  '**D2. Onde fica a exportação**', '- **Recomendado:** um botão na lista.', '- Alternativas:', '  - Um item de menu.', '  - Uma tela separada.', '',
].join('\n');
const RECORDED = SPEC_MD.replace('Should the list work offline? **Recommended:** yes.', '**Chosen:** yes.');
const EDIT_GATE = { type: 'approval.requested', approval_id: 'a3', step_id: 'edit', edit: { agent: 'writer' } };
const WRITER_TURN = { output: { source_text: '**D1. Offline list?** **Chosen:** yes.\n\n**D2. Where the export lives**\n- **Chosen:** a button on the list.', translation_text: '**D1. Lista offline?** **Escolhido:** sim.\n\n**D2. Onde fica a exportação**\n- **Escolhido:** um botão na lista.', reply: 'Recorded.' } };

// run: false → a draft no write-doc run is writing (no gate followed); api: overrides of the fake window.api
// documents: the Documents language preference (#332); md: the source the draft starts from (#374)
async function withDecisions({ lang = 'en', run = true, api = {}, documents, md = SPEC_MD, doc = 'spec' } = {}) {
  const state = { changes: [], md };
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1', ...(documents ? { language: { documents } } : {}) }), // #332 the document language
      listDocItems: async () => [{ item: ITEM, stage: 'design', ...(run ? { runId: 'r1', runDoc: doc } : {}), docs: [
        { doc: 'intent', file: `docs/work/${ITEM}/intent.md`, status: 'accepted', translation: 'intent.pt-BR.md' },
        { doc: 'spec', file: `docs/work/${ITEM}/spec.md`, status: 'draft', translation: 'spec.pt-BR.md' },
      ] }],
      listActiveRuns: async () => (run ? [{ runId: 'r1', gates: [{ approval_id: 'a3', step_id: 'edit', edit: { agent: 'writer' } }] }] : []),
      readDoc: async () => ({ item: ITEM, doc, status: 'draft', source: { file: `docs/work/${ITEM}/spec.md`, markdown: state.md }, translation: { file: `docs/work/${ITEM}/spec.pt-BR.md`, markdown: SPEC_PT } }),
      listDocChanges: async () => ({ changes: state.changes, unreviewed: state.changes.map((c) => c.commit), base: 'abc123' }),
      readDocAt: async (project, item, doc, commit) => ({ item, doc, commit, file: `docs/work/${ITEM}/spec.md`, before: SPEC_MD, after: RECORDED }),
      requestEdit: async () => WRITER_TURN,
      applyDocRequest: async (projectId, item, doc, messageId, request) => {
        state.changes = [...state.changes, { commit: 'c9dec00327', messageId, subject: String(request || ''), files: [`docs/work/${ITEM}/spec.md`], undone: false }];
        state.md = RECORDED; // the writer recorded D1 (the partial record of #374 answers only D1)
        return { commit: 'c9dec00327', problems: [] };
      },
      markDocReviewed: async (runId, commit) => [commit],
      resolveApproval: async () => ({}),
      ...api,
    },
  });
  await app.boot();
  if (lang !== 'en') app.sandbox.I18n.setLanguage(lang);
  app.run("showView('docs')");
  await app.settle(10);
  await app.click('#docs-list', { dataset: { item: ITEM, docsOpen: doc, ...(run ? { run: 'r1' } : {}) } });
  await app.settle(10);
  if (run) {
    await app.run(`DocsActions.follow('r1', ${JSON.stringify([EDIT_GATE])})`);
    await app.settle(10);
  }
  await chooseSection(app, lang === 'en' ? 'open-questions' : 'decisoes-em-aberto');
  return app;
}

// ---- reading the page (as renderer-docs-changes-326.test.js) ------------------------------------------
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
const editorElements = (app) => [...app.elements].filter(([k]) => /^#docs-/.test(k) && !NOT_EDITOR.test(k)).map(([, e]) => e);
const editorHtml = (app) => [fragment(staticMarkup(app), 'id="docs-editor-area"'), ...editorElements(app).map((e) => String(e.innerHTML || ''))].join('\n');
const byTestid = (app, id) => elementsWith(editorHtml(app), `data-testid="${id}"`);
const cards = (app) => byTestid(app, 'docs-decision-card').map((html) => ({ id: attrsOf(html)['data-docs-decision'], text: text(html) }));
const nextStep = (app) => {
  const live = app.el('#docs-next-step');
  const drawn = fragment(fragment(editorHtml(app), 'data-testid="docs-next-step-bar"'), 'data-testid="docs-next-step"');
  const a = attrsOf(drawn);
  return {
    text: String(live.textContent || '').trim() || text(drawn),
    disabled: live.disabled === true || 'disabled' in a,
    title: String(live.title || live.getAttribute?.('title') || a.title || '').trim(),
    primary: String(live.className || a.class || '').split(/\s+/).includes('primary'),
    html: drawn,
  };
};
const liveText = (app, id) => String(app.el(`#${id}`).textContent || '').trim() || text(fragment(editorHtml(app), `data-testid="${id}"`));
// ---- driving the page -----------------------------------------------------------------------------------
let clicks = 0;
// a click on the drawn element `html`: a fresh element carrying every data-* attribute it has
async function pressHtml(app, html, within) {
  assert.notEqual(html, '', 'nothing drawn to click');
  const attrs = Object.fromEntries(Object.entries(attrsOf(html)).filter(([k]) => k.startsWith('data-')));
  const dataset = Object.fromEntries(Object.entries(attrs).map(([k, v]) => [k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase()), v]));
  clicks += 1;
  await app.click(`#t-press-${clicks}`, { dataset, attrs, within });
  await app.settle(10);
}
const PANE = ['#docs-section-pane', '#docs-editor'];
const option = (app, id, index) => byTestid(app, 'docs-decision-option').find((h) => attrsOf(h)['data-docs-decision'] === id && attrsOf(h)['data-docs-option'] === String(index)) || '';
async function chooseSection(app, id) {
  clicks += 1;
  await app.click(`#t-section-${clicks}`, { dataset: { docsSection: id, testid: 'docs-section-item' }, attrs: { 'data-docs-section': id, 'data-testid': 'docs-section-item' }, within: ['#docs-section-list', '#docs-editor'] });
  await app.settle(10);
}
// D1 answered with its recommended option (its first)
const acceptD1 = (app) => pressHtml(app, option(app, 'D1', 0), PANE);

// #374 helpers: the section list's decision rows, the decided group, the record button, every text the editor shows
const rows = (app) => byTestid(app, 'docs-decision-row').map((html) => ({ id: attrsOf(html)['data-docs-decision'], text: text(html), html }));
const decided = (app) => fragment(editorHtml(app), 'data-testid="docs-decisions-decided"');
const collapsed = (html) => /aria-expanded="false"/.test(html) || (/^<details\b/.test(html) && !/^<details\b[^>]*\sopen\b/.test(html));
const EDITOR = ['#docs-section-list', '#docs-section-pane', '#docs-next-step-bar', '#docs-editor'];
// the list's lines that are no question to answer any more
const pendingText = (app) => byTestid(app, 'docs-answer-pending').map((h) => text(h));
const answered = (app) => byTestid(app, 'docs-answer-done').map((h) => text(h));
const leftText = (app) => text(byTestid(app, 'docs-answers-left')[0] || '');
// the decisions each writer turn got
const sentIds = (app) => app.callsTo('requestEdit').map((a) => Array.from(a[4] || [], (d) => d.id));
// a writer that answers when told
function heldWriter() {
  const waiting = [];
  return { requestEdit: () => new Promise((resolve) => { waiting.push(() => resolve(WRITER_TURN)); }), release: () => waiting.splice(0).forEach((go) => go()) };
}

// ---- the questions ---------------------------------------------------------------------------------------
test('#567 every open decision is a question of the list, with its options, the recommended one marked, and "Other"', async () => {
  let md = '## Problem\n\nA\n\n## Proposed outcome\n\nB\n\n## Open questions\n\n**D1.** Keep the alert?\n**Recommended:** Keep\n- Alternatives: Remove';
  const intent = await withDecisions({ doc: 'intent', api: {
    readDoc: async () => ({ item: ITEM, doc: 'intent', status: 'draft', source: { file: 'intent.md', markdown: md } }),
    applyDocRequest: async (_project, _item, _doc, _msg, _subject, change) => {
      md = md.split('\n').slice(0, change.lines.start - 1).join('\n') + '\n' + change.text;
      return { commit: 'abc' };
    },
  } });
  const outline = intent.el('#docs-section-items').innerHTML;
  assert.ok(outline.indexOf('open-questions') > outline.indexOf('problem') && outline.indexOf('open-questions') < outline.indexOf('proposed-outcome'));
  await intent.click('#finish', { dataset: { docsRead: 'finish' }, within: PANE });
  assert.match(intent.el('#docs-answer-required').textContent, /answer all/i);
  assert.equal(intent.el('#docs-answer-required').hidden, false);
  assert.equal(intent.callsTo('acceptDoc').length, 0);
  const pick = (attr) => pressHtml(intent, fragment(intent.el('#docs-intent-decisions').innerHTML, attr), PANE);
  await pick('data-docs-pick="0"');
  await pick('data-docs-pick="unknown"');
  assert.equal(intent.callsTo('requestEdit').length, 0);
  await pick('data-docs-read="writer"');
  const input = intent.el('[data-testid="agent-chat-input"]');
  for (const submit of [...(intent.el('[data-agent-chat-form]').listeners.submit || [])].reverse()) {
    input.value = 'What happens if I keep it?';
    submit({ type: 'submit', preventDefault() {} });
    await intent.settle(20);
    if (intent.callsTo('requestEdit').length) break;
  }
  assert.match(intent.callsTo('requestEdit')[0][2], /Keep the alert/);
  assert.equal(intent.callsTo('applyDocRequest').length, 0);
  assert.equal(intent.callsTo('acceptDoc').length, 0);
  await pick('data-docs-save-pick="D1"');
  await intent.settle(20);
  assert.match(md, /Chosen:\*\* I don't know/);
  await chooseSection(intent, 'proposed-outcome');
  const results = text(intent.el('#docs-intent-decisions').innerHTML);
  assert.match(results, /Keep.*Remove.*Your choice.*know/s);

  const app = await withDecisions();
  assert.deepEqual(cards(app).map((c) => c.id), ['D1', 'D2']);
  const options = byTestid(app, 'docs-decision-option').map(attrsOf);
  assert.deepEqual(options.map((a) => `${a['data-docs-decision']}:${a['data-docs-option']}`), ['D1:0', 'D2:0', 'D2:1', 'D2:2']);
  assert.deepEqual(options.filter((a) => a['data-recommended'] === 'true').map((a) => `${a['data-docs-decision']}:${a['data-docs-option']}`), ['D1:0', 'D2:0']);
  assert.equal(text(option(app, 'D1', 0)).includes('Recommended'), true, text(option(app, 'D1', 0)));
  assert.deepEqual(byTestid(app, 'docs-decision-other').map((h) => [attrsOf(h)['data-docs-decision'], text(h)]), [['D1', 'Other'], ['D2', 'Other']]);
  assert.equal(leftText(app), '2 of 2 left');
});

test('#567 in pt-BR: "Recomendado", "Outro", "Faltam 2 de 2", and sign-off is unavailable until both questions are answered', async () => {
  const app = await withDecisions({ lang: 'pt-BR' });
  assert.equal(text(option(app, 'D1', 0)).includes('Recomendado'), true, text(option(app, 'D1', 0)));
  assert.deepEqual(byTestid(app, 'docs-decision-other').map((h) => text(h)), ['Outro', 'Outro']);
  assert.equal(leftText(app), 'Faltam 2 de 2');
  assert.deepEqual([nextStep(app).text, nextStep(app).disabled], ['Aprovar a spec e escrever o plano', true]);
  assert.match(nextStep(app).title, /2 decisões ainda sem resposta/);
});

test('#567 "Other" opens its text: the Answer is off while it is blank, then sends what was typed', async () => {
  const app = await withDecisions();
  await pressHtml(app, byTestid(app, 'docs-decision-other')[0] || '', PANE);
  const send = () => byTestid(app, 'docs-decision-other-send')[0] || '';
  assert.deepEqual(['disabled' in attrsOf(send()), attrsOf(send()).title], [true, 'Write your answer']);
  const card = { querySelector: () => null };
  app.el('#docs-notes').oninput({ target: { tagName: 'TEXTAREA', value: 'Only the first page', dataset: { docsDecision: 'D1' }, closest: () => card } });
  await pressHtml(app, send(), PANE);
  const turns = app.callsTo('requestEdit');
  assert.equal(turns.length, 1, 'the typed answer was not sent');
  assert.deepEqual(JSON.parse(JSON.stringify(turns[0][4])).map((d) => [d.id, d.choice, d.other]), [['D1', 'Only the first page', true]]);
});

// ---- the section list (#374) --------------------------------------------------------------------------------
test('#374 the section list has one "D1 · to decide" row per open decision; a row sends nothing', async () => {
  const app = await withDecisions();
  assert.deepEqual(rows(app).map((r) => r.id), ['D1', 'D2']);
  assert.deepEqual(rows(app).map((r) => /\bD\d · to decide\b/.test(r.text)), [true, true], JSON.stringify(rows(app).map((r) => r.text)));
  assert.equal(rows(app)[1].text.includes('D2 · to decide'), true, rows(app)[1].text);
  await pressHtml(app, rows(app)[1].html, EDITOR);
  assert.deepEqual(cards(app).map((c) => c.id), ['D1', 'D2']);
  assert.equal(app.callsTo('requestEdit').length, 0);
});

test('#374 in pt-BR the rows read "D1 · a decidir"; a recorded decision is counted in a collapsed "Decididas · 1"', async () => {
  const app = await withDecisions({ lang: 'pt-BR', md: RECORDED });
  assert.deepEqual(rows(app).map((r) => r.id), ['D2']);
  assert.equal(rows(app)[0].text.includes('D2 · a decidir'), true, rows(app)[0].text);
  const group = decided(app);
  assert.equal(text(group).includes('Decididas · 1'), true, text(group) || 'no decided group');
  assert.equal(collapsed(group), true, openTag(group));
});

test('#374 the "Decided · N" group counts the recorded decisions (en)', async () => {
  const app = await withDecisions({ md: RECORDED });
  assert.equal(text(decided(app)).includes('Decided · 1'), true, text(decided(app)) || 'no decided group');
  assert.deepEqual(cards(app).map((c) => c.id), ['D2']);
});

// ---- an answer ----------------------------------------------------------------------------------------------
test('#567 an option\'s click is the answer: one writer turn with that decision only, the rest still asked', async () => {
  const app = await withDecisions();
  assert.deepEqual([nextStep(app).text, nextStep(app).disabled, nextStep(app).primary], ['Approve the spec and write the plan', true, true]);
  await acceptD1(app);
  assert.deepEqual(sentIds(app), [['D1']]);
  const commits = app.callsTo('applyDocRequest');
  assert.equal(commits.length, 1);
  assert.match(commits[0][4], /^Record the chosen option for /);
  assert.equal(commits[0][6]?.lines?.start, 9);
  assert.equal(commits[0][6]?.text, WRITER_TURN.output.translation_text);
  assert.deepEqual(cards(app).map((c) => c.id), ['D2']);
  assert.deepEqual(rows(app).map((r) => r.id), ['D2']);
  assert.equal(text(decided(app)).includes('Decided · 1'), true, text(decided(app)) || 'no decided group');
  assert.equal(answered(app).length, 1);
  assert.equal(answered(app)[0].includes('Answered') && answered(app)[0].includes('D1'), true, answered(app)[0]);
  assert.equal(leftText(app), '1 of 2 left');
  assert.deepEqual([nextStep(app).text, nextStep(app).disabled], ['Approve the spec and write the plan', true]);
});

for (const tab of ['preview', 'diff']) {
  test(`#567 the questions stay in view and are answered on the "${tab}" tab`, async () => {
    const app = await withDecisions();
    clicks += 1;
    await app.click(`#t-tab-${clicks}`, { dataset: { docsTab: tab }, attrs: { 'data-docs-tab': tab }, within: ['#docs-editor'] });
    await app.settle(10);
    assert.deepEqual(cards(app).map((c) => c.id), ['D1', 'D2']);
    await acceptD1(app);
    assert.deepEqual(sentIds(app), [['D1']]);
  });
}

test('#567 while the writer works the question is on its way, still counted as left, and the main button waits', async () => {
  const writer = heldWriter();
  const app = await withDecisions({ api: { requestEdit: writer.requestEdit } });
  await acceptD1(app);
  assert.equal(pendingText(app).length, 1);
  assert.match(pendingText(app)[0], /Offline list\?.*The writer applies it/);
  assert.equal(leftText(app), '2 of 2 left');
  assert.deepEqual([nextStep(app).disabled, nextStep(app).title !== ''], [true, true]);
  writer.release();
  await app.settle(20);
  assert.deepEqual([pendingText(app).length, answered(app).length], [0, 1]);
});

test('#567 answers given while the writer works go together, in one turn, once it is free', async () => {
  const writer = heldWriter();
  const app = await withDecisions({ md: `${SPEC_MD}\n**D3. Format** **Recommended:** CSV.\n`, api: { requestEdit: writer.requestEdit, applyDocRequest: async () => ({ commit: 'c9dec00327', problems: [] }) } });
  await acceptD1(app);
  await pressHtml(app, option(app, 'D2', 1), PANE);
  await pressHtml(app, option(app, 'D3', 0), PANE);
  assert.deepEqual(sentIds(app), [['D1']], 'two turns at the same time');
  writer.release();
  await app.settle(20);
  assert.deepEqual(sentIds(app), [['D1'], ['D2', 'D3']]);
});

test('#567 an answer the writer fails to record is a question again, the error said', async () => {
  const app = await withDecisions({ api: { requestEdit: async () => { throw new Error('The writer stopped'); } } });
  await acceptD1(app);
  assert.deepEqual(cards(app).map((c) => c.id), ['D1', 'D2']);
  assert.equal(app.callsTo('applyDocRequest').length, 0);
  assert.equal(String(app.el('#docs-editor-error').textContent).includes('The writer stopped'), true);
});

test('#567 Undo of an answered question takes its change back', async () => {
  const app = await withDecisions({ api: { undoDocChange: async () => ({ commit: 'u1' }) } });
  await acceptD1(app);
  await pressHtml(app, byTestid(app, 'docs-answer-undo')[0] || '', PANE);
  assert.deepEqual(app.callsTo('undoDocChange').map((a) => a[1]), ['c9dec00327']);
  assert.equal(answered(app).length, 0);
});

test('#829 a Spec decision accepts "I don’t know" explicitly and records it through the writer', async () => {
  const app = await withDecisions();
  const unknown = fragment(editorHtml(app), 'data-docs-decision="D1" data-docs-option="unknown"');
  assert.match(text(unknown), /I don't know/);
  await pressHtml(app, unknown, PANE);
  const turns = app.callsTo('requestEdit');
  assert.equal(turns.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(turns[0][4])).map((d) => [d.id, d.choice, d.other]), [['D1', "I don't know", true]]);
  assert.equal(app.callsTo('applyDocRequest').length, 1);
  assert.deepEqual(cards(app).map((c) => c.id), ['D2']);
  assert.equal(nextStep(app).disabled, true);
});
test('#829 signing cannot apply all the recommended options implicitly', async () => {
  const app = await withDecisions();
  const step = nextStep(app);
  assert.equal(step.disabled, true);
  assert.equal(step.text, 'Approve the spec and write the plan');
  assert.equal(app.callsTo('requestEdit').length, 0);
  assert.equal(app.callsTo('acceptDoc').length, 0);
});

// ---- a document no run is writing --------------------------------------------------------------------------
test('#567 with no run, an answer starts the writer and goes at its edit gate', async () => {
  const app = await withDecisions({ run: false, api: { startRun: async () => ({ runId: 'r9' }) } });
  await acceptD1(app);
  assert.deepEqual([app.callsTo('startRun').length, app.callsTo('requestEdit').length], [1, 0]);
  await app.run(`DocsActions.follow('r9', ${JSON.stringify([EDIT_GATE])})`);
  await app.settle(20);
  assert.deepEqual(sentIds(app), [['D1']]);
});

const NO_WRITER = [
  ['fails to start', { startRun: async () => { throw new Error('the run could not start'); } }, null],
  ['ends before its edit gate', { startRun: async () => ({ runId: 'r9' }) }, { type: 'run.failed', run_id: 'r9' }],
];
for (const [what, api, event] of NO_WRITER) {
  test(`#327 with no run, a writer that ${what} leaves the questions to answer again, not "The writer is working"`, async () => {
    const app = await withDecisions({ run: false, api });
    await acceptD1(app);
    if (event) await app.run(`DocsActions.follow('r9', ${JSON.stringify([event])})`);
    await app.settle(20);
    assert.deepEqual([app.callsTo('startRun').length, app.callsTo('requestEdit').length], [1, 0]);
    assert.deepEqual(cards(app).map((c) => c.id), ['D1', 'D2']);
    assert.deepEqual([nextStep(app).text, nextStep(app).disabled], ['Approve the spec and write the plan', true]);
    assert.equal(liveText(app, 'docs-next-step-status').includes('The writer is working'), false, liveText(app, 'docs-next-step-status'));
  });
}

test('#327 read in PT, the questions show the translation\'s texts; the writer still gets the source\'s', async () => {
  const app = await withDecisions({ documents: 'pt-BR' }); // #332 read in PT: the Documents language preference
  const shown = byTestid(app, 'docs-decision-card').join(' ').toLowerCase(); // labels capitalised: compared without case
  assert.deepEqual(['onde fica a exportação', 'um botão na lista', 'um item de menu', 'uma tela separada'].filter((w) => !shown.includes(w)), [], shown);
  assert.equal(shown.includes('a menu entry'), false, shown);
  await pressHtml(app, option(app, 'D2', 1), PANE);
  const turns = app.callsTo('requestEdit');
  assert.equal(turns.length, 1, `writer turns: ${turns.length}`);
  assert.equal(JSON.stringify(turns[0][4] ?? null).includes('A menu entry'), true, JSON.stringify(turns[0][4] ?? null));
});

// #806 a pt-BR source (no translation) records its choice as **Escolhido:**, after the decision's last non-blank row
// (the draft format of #806: question, recommendation and alternatives as three paragraphs).
test('#806 a choice recorded in a pt-BR intent says **Escolhido:**, after the alternatives line', async () => {
  let md = ['## Problema', '', 'A', '', '## Decisões em aberto', '', '**D1. Manter o alerta?**', '', '**Recomendado:** manter', '', '- Alternativas: remover', ''].join('\n');
  const intent = await withDecisions({ lang: 'pt-BR', doc: 'intent', api: {
    readDoc: async () => ({ item: ITEM, doc: 'intent', status: 'draft', source: { file: 'intent.md', markdown: md } }),
    applyDocRequest: async (_project, _item, _doc, _msg, _subject, change) => {
      md = md.split('\n').slice(0, change.lines.start - 1).concat(change.text.split('\n')).join('\n');
      return { commit: 'abc' };
    },
  } });
  await intent.click('#finish', { dataset: { docsRead: 'finish' }, within: PANE }); // to the open question
  const pick = (attr) => pressHtml(intent, fragment(intent.el('#docs-intent-decisions').innerHTML, attr), PANE);
  await pick('data-docs-pick="0"');
  await pick('data-docs-save-pick="D1"');
  await intent.settle(20);
  assert.equal(intent.callsTo('applyDocRequest').length, 1, 'the choice was not recorded');
  assert.doesNotMatch(md, /Chosen:/, md);
  assert.match(md, /\*\*Escolhido:\*\* manter/, md);
  const rows = md.split('\n').filter((r) => r.trim());
  assert.ok(rows.findIndex((r) => r.includes('Escolhido')) > rows.findIndex((r) => r.startsWith('- Alternativas:')), md);
});
