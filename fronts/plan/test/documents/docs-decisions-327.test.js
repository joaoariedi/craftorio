// #327 the Documents editor shows each open decision of a document as a card with its options (Plan & Design ›
// Documents, fronts/plan/views/docs/): the recommended option marked, "Other" with a free text, the focus on the next
// unanswered decision, one "accept all recommendations", and one "Record N decisions" that sends every answer to the
// writer in ONE pass. Acceptance tests written before the code, for the pure seams of
// fronts/plan/views/docs/docs-decisions.js (NEW) and the i18n catalogs.
//
// The contract (the developer implements exactly this):
// Export: like docs-changes.js / docs-sections.js, an IIFE over `typeof window !== 'undefined' ? window : globalThis`;
//   module.exports = { parse, nextOpen, acceptAll, recordState, batch, subject } under Node (requiring its siblings
//   itself) and window.DocsDecisions = { parse, nextOpen, acceptAll, recordState, batch, subject, cardsHtml, ... } in
//   the page (cardsHtml uses the page's globals t and esc, like docs-changes.js's page part).
//
// parse(markdown) → [{ id, question, section, line, options: [{ text, recommended }] }] the OPEN decisions, in order:
//   - a decision is a `**D<n>. <question>**` row (DocModel.isDecisionRow) under a `##` heading "Open questions" (or
//     its translation, e.g. "Decisões em aberto"), outside fenced code;
//   - id: the label ('D1'); question: the bold text after the label, trimmed; section: the section's id
//     (DocsSections.split's id); line: the row's 1-based line in the whole markdown (front matter counted);
//   - options, as written: the `**Recommended:**` / `**Recomendado:**` answer (inline on the row or a `- ` line under
//     it) is the option with recommended: true; each alternative (`- Alternative: X` or the `  - X` items under
//     `- Alternatives:` / `- Alternativas:`) one option with recommended: false;
//   - option text: plain text (no `**`/`*`/backticks), trimmed, a trailing period dropped;
//   - a decision already answered (a `**Chosen:**` / `**Escolhido:**` line) is not open: left out.
// answers: { [decision id]: { option: <index in options> } | { other: '<free text>' } } (no entry: unanswered).
//   An answer is valid with an option index, or an `other` text that is not blank.
// acceptAll(decisions, answers) → a NEW answers object where every decision WITHOUT a valid answer that has a
//   recommended option is answered { option: <its index> }; valid answers (an option, a typed Other) are kept; the
//   arguments are not modified.
// batch(decisions, answers) → [{ id, question, choice, other }] one entry per validly answered decision, in order:
//   choice the chosen option's text or the free text, other true for a free text. This is what the ONE writer turn
//   receives (api.requestEdit's 5th argument, the engine's requestEdit opts.decisions).
// subject(decisions, answers) → the request's one-line subject for the ONE commit, "Record the chosen option for
//   D1: yes; D2: …" (it starts with "Record the chosen option for ", so DocsChanges.kindOf gives 'option' and the
//   change enters reviewed, #326).
// #567 (one list to answer, no card at a time, no "Record" nor "Next") cardHtml({ decision, other, meta, off }) → HTML
//   (page only), one question of the list:
//   - `data-testid="docs-decision-card"` with data-docs-decision="<id>", its question in it;
//   - one `data-testid="docs-decision-option"` per option with data-docs-decision="<id>" data-docs-option="<index>", its
//     short label in a `data-testid="docs-decision-option-label"` element and the whole text in its title; the
//     recommended one carries data-recommended="true" and the text t('docs.decision_recommended');
//   - one `data-testid="docs-decision-other"` (data-docs-option="other", t('docs.decision_other')); with `other` a text,
//     a `data-testid="docs-decision-other-text"` field holding it (escaped) and its `docs-decision-other-send`, off while
//     it is blank; `off`: the attributes of every control when nothing can be answered.
// label(option) (Node and page) → the option's short label: the writer-given title (parse sets option.title from a
//   bold phrase that opens the option, e.g. `**Recommended:** **Local search** a field above…` → title 'Local search';
//   text stays the whole plain text), else the first clause of its text (cut at the first ", " "; " ": " " — " " ("
//   or ". "), its first letter upper-cased, no trailing period, at most 60 characters (longer: cut at a word boundary,
//   ending with "…").
// DocsDiff.cards (the v-change cards): a chosen-option change ("Record the chosen option for …", the English commit
//   subject) shows its request in the interface language.
// i18n (packages/shared/i18n/en.json and pt-BR.json, flat keys): docs.decision_recommended ("Recommended" /
//   "Recomendado"), docs.decision_other ("Other" / "Outro"), docs.decisions_why_unanswered.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const DIR = path.join(__dirname, '..', '..', 'views', 'docs');
const ROOT = path.join(__dirname, '..', '..', '..', '..');
const I18N = path.join(ROOT, 'packages', 'shared', 'i18n');
const load = () => require(path.join(DIR, 'docs-decisions.js'));
const loadChanges = () => require(path.join(DIR, 'docs-changes.js'));

const DOC = [
  '---', //                                                                   1
  'item: demo', //                                                            2
  'stage: design', //                                                         3
  '---', //                                                                   4
  '', //                                                                      5
  '# Spec: demo', //                                                          6
  '', //                                                                      7
  '## Requirements', //                                                       8
  '', //                                                                      9
  '**R1. List.** The screen lists the items.', //                            10
  '', //                                                                     11
  '## Open questions', //                                                    12
  '', //                                                                     13
  '**D1. Offline?** Should the list work offline? **Recommended:** yes.', // 14
  '', //                                                                     15
  '**D2. Where the export lives**', //                                       16
  '- **Recommended:** a button on the list.', //                             17
  '- Alternatives:', //                                                      18
  '  - A menu entry.', //                                                    19
  '  - A separate screen.', //                                               20
  '', //                                                                     21
  '**D3. Export format**', //                                                22
  '- **Recommended:** CSV.', //                                              23
  '- Alternative: `JSON`.', //                                               24
  '', //                                                                     25
  '**D4. Colour**', //                                                       26
  '- **Chosen:** blue.', //                                                  27
  '', //                                                                     28
].join('\n');

const DOC_PT = [
  '# Spec: demo',
  '',
  '## Decisões em aberto',
  '',
  '**D1. Offline?** A lista deve funcionar offline? **Recomendado:** sim.',
  '',
].join('\n');

const optionText = (o) => String(o?.text ?? '').trim().replace(/\.$/, '');
const plain = (v) => JSON.parse(JSON.stringify(v ?? null));
const ALL = { D1: { option: 0 }, D2: { other: 'A toolbar icon' }, D3: { option: 1 } };

// ---- parse --------------------------------------------------------------------------------------------
test('#327 parse: the open decisions under "Open questions", in order, with their question, section and line; an answered one is left out', () => {
  const { parse } = load();
  const list = parse(DOC);
  assert.deepEqual(list.map((d) => d.id), ['D1', 'D2', 'D3']);
  assert.deepEqual(list.map((d) => d.section), ['open-questions', 'open-questions', 'open-questions']);
  assert.deepEqual(list.map((d) => d.line), [14, 16, 22]);
  assert.deepEqual(list.map((d) => String(d.question).trim()), ['Offline?', 'Where the export lives', 'Export format']);
});

test('#327 parse: each decision\'s options as written, the Recommended one marked, alternatives as plain text', () => {
  const { parse } = load();
  const list = parse(DOC);
  assert.deepEqual(list.map((d) => d.options.map((o) => [optionText(o), o.recommended === true])), [
    [['yes', true]],
    [['a button on the list', true], ['A menu entry', false], ['A separate screen', false]],
    [['CSV', true], ['JSON', false]],
  ]);
});

test('#327 parse: a translated document ("Decisões em aberto", **Recomendado:**) gives its decisions too; explicit D labels work outside open questions', () => {
  const { parse } = load();
  const pt = parse(DOC_PT);
  assert.deepEqual(pt.map((d) => [d.id, d.section, d.options.map((o) => [optionText(o), o.recommended === true])]), [
    ['D1', 'decisoes-em-aberto', [['sim', true]]],
  ]);
  for (const md of ['', undefined, '# T\n\n## Design\n\nNo decision here.\n']) assert.deepEqual(plain(parse(md)), [], JSON.stringify(md));
  // #384: the writer's pt-BR "Questões em aberto" heading too
  const q = parse('# Intenção\n\n## Questões em aberto\n\n**D1. Onde fica o resumo?**\n**Recomendado:** no Despesas.\n');
  assert.deepEqual(q.map((d) => [d.id, d.question, d.options.map(optionText)]), [['D1', 'Onde fica o resumo?', ['no Despesas']]]);
  assert.deepEqual(q.map((d) => d.section), ['questoes-em-aberto']);
  // its alternatives, a recorded one left out, and a second "Questões em aberto" section (DocsSections.split's -2 id)
  const two = parse([
    '# Intenção', '', '## Questões em aberto', '',
    '**D1. Onde fica o resumo?** **Recomendado:** no Despesas.', '- Alternativa: numa tela à parte.', '',
    '**D2. Exportar?** **Recomendado:** sim.', '**Escolhido:** sim.', '',
    '## Riscos', '', 'Nenhum.', '',
    '## Questões em aberto', '', '**D3. Quem aprova?** **Recomendado:** o dono.', '',
  ].join('\n'));
  assert.deepEqual(two.map((d) => [d.id, d.section, d.options.map((o) => [optionText(o), o.recommended === true])]), [
    ['D1', 'questoes-em-aberto', [['no Despesas', true], ['numa tela à parte', false]]],
    ['D3', 'questoes-em-aberto-2', [['o dono', true]]],
  ]);
  // A Plan can record a product decision under Risks. Legacy numbered questions are section-scoped.
  assert.deepEqual(plain(parse('# T\n\n## Riscos\n\n**D1. Já?** **Recomendado:** sim.\n').map((d) => [d.id, d.section])), [['D1', 'riscos']]);
  assert.deepEqual(plain(parse('# Plan\n\n## Steps\n\n1. Run tests (now or later).\n')), []);
});

test('#327 parse: the sections with open decisions are the ones the section list marks', () => {
  const { parse } = load();
  const { split } = require(path.join(DIR, 'docs-sections.js'));
  const ids = split(DOC).map((s) => s.id);
  const marked = new Set(parse(DOC).map((d) => d.section));
  assert.deepEqual(ids.filter((id) => marked.has(id)), ['open-questions']);
});

// ---- the answers --------------------------------------------------------------------------------------
test('#327 acceptAll answers every open decision with its recommended option, without modifying the answers given', () => {
  const { parse, acceptAll } = load();
  const list = parse(DOC);
  const given = {};
  const out = acceptAll(list, given);
  assert.deepEqual(plain(given), {});
  assert.deepEqual(list.map((d) => plain(out[d.id])), list.map((d) => ({ option: d.options.findIndex((o) => o.recommended) })));
});

test('#327 acceptAll keeps the answers already given: a typed Other and a chosen option stay', () => {
  const { parse, acceptAll } = load();
  const list = parse(DOC);
  const [a, b] = list;
  const given = { [a.id]: { other: 'my own answer' }, [b.id]: { option: b.options.length - 1 } };
  const out = acceptAll(list, given);
  assert.deepEqual(plain(out[a.id]), { other: 'my own answer' });
  assert.deepEqual(plain(out[b.id]), { option: b.options.length - 1 });
  for (const d of list.slice(2)) assert.deepEqual(plain(out[d.id]), { option: d.options.findIndex((o) => o.recommended) });
});

test('#327 acceptAll: a blank Other is not an answer, so it takes the recommendation', () => {
  const { parse, acceptAll } = load();
  const list = parse(DOC);
  const out = acceptAll(list, { [list[0].id]: { other: '  ' } });
  assert.deepEqual(plain(out[list[0].id]), { option: list[0].options.findIndex((o) => o.recommended) });
});

// ---- the one pass -------------------------------------------------------------------------------------
test('#327 batch: one entry per answered decision, the chosen option\'s text or the free text, for ONE writer turn', () => {
  const { parse, batch } = load();
  const list = parse(DOC);
  const out = plain(batch(list, ALL)).map((b) => ({ id: b.id, question: String(b.question).trim(), choice: optionText({ text: b.choice }), other: b.other === true }));
  assert.deepEqual(out, [
    { id: 'D1', question: 'Offline?', choice: 'yes', other: false },
    { id: 'D2', question: 'Where the export lives', choice: 'A toolbar icon', other: true },
    { id: 'D3', question: 'Export format', choice: 'JSON', other: false },
  ]);
});

test('#327 subject: one line naming every chosen option; the change it commits is a chosen option and enters reviewed (#326)', () => {
  const { parse, subject } = load();
  const { kindOf, items } = loadChanges();
  const list = parse(DOC);
  const s = subject(list, ALL);
  assert.equal(typeof s, 'string');
  assert.equal(s.includes('\n'), false, s);
  assert.equal(s.startsWith('Record the chosen option for '), true, s);
  assert.deepEqual(['D1', 'yes', 'D2', 'A toolbar icon', 'D3', 'JSON'].filter((w) => !s.includes(w)), [], s);
  assert.equal(kindOf({ subject: s }), 'option');
  const after = DOC.replace('Should the list work offline? **Recommended:** yes.', '**Chosen:** yes.');
  const change = { commit: 'c5eeeeeeee', messageId: 'req-5', subject: s, files: ['docs/work/demo/spec.md'], undone: false };
  const list2 = items({ changes: [change], unreviewed: ['c5eeeeeeee'], reads: { c5eeeeeeee: { before: DOC, after } } });
  assert.deepEqual(Array.from(list2, (i) => [i.kind, i.reviewed]), [['option', true]]);
});

test('#327 lintDoc: a recorded decision (its **Chosen:** / **Escolhido:** answer, no **Recommended:** line left) is no "recommended" problem', () => {
  const { lintDoc } = require('@craftorio/shared/doc-model');
  const recorded = (rows) => ['---', 'item: demo', 'stage: design', 'translation: spec.pt-BR.md', '---', '', '# Spec: demo', '', '## Open questions', '', ...rows, ''].join('\n');
  const flagged = (md) => lintDoc({ kind: 'spec', markdown: md }).problems.filter((p) => p.rule === 'recommended').map((p) => p.line);
  assert.deepEqual(flagged(recorded(['**D1. Offline?** **Chosen:** yes.'])), [], 'inline **Chosen:**');
  assert.deepEqual(flagged(recorded(['**D1. Offline?**', '- **Escolhido:** sim.'])), [], 'a "- **Escolhido:**" line under the row');
  assert.deepEqual(flagged(recorded(['**D1. Offline?** Should the list work offline?'])), [11], 'an open decision with no recommendation is still flagged');
});

// the lines of the reader's blocks marked .dec (an open decision)
function decMarks(md) {
  const sandbox = { console, esc: escHtml, t: (k) => k };
  sandbox.window = sandbox;
  for (const f of [path.join(ROOT, 'packages', 'shared', 'doc-model.js'), path.join(DIR, 'docs-page.js')]) {
    vm.runInNewContext(fs.readFileSync(f, 'utf8'), sandbox, { filename: path.basename(f) });
  }
  const html = String(sandbox.DocsPage.html(md, { doc: 'spec' }));
  return [...html.matchAll(/<[a-zA-Z][^>]*class="([^"]*)"[^>]*data-src="(\d+)-\d+"|<[a-zA-Z][^>]*data-src="(\d+)-\d+"[^>]*class="([^"]*)"/g)]
    .map((m) => ({ cls: m[1] ?? m[4], start: Number(m[2] ?? m[3]) }))
    .filter((b) => b.cls.split(/\s+/).includes('dec'))
    .map((b) => b.start);
}

test('#327 the reader marks only the open decisions\' blocks (.dec), not an answered one', () => {
  assert.deepEqual(decMarks(DOC), [14, 16, 22]);
});

test('#806 the reader does not mark an answered decision whose question, recommendation and alternatives are paragraphs', () => {
  const md = ['# Intenção: Carrinho', '', '## Decisões em aberto', '',
    '**D1. Manter?**', '', '**Recomendado:** sim', '', '- Alternativas: não', '', '**Escolhido:** sim', '', //  5-11
    '**D2. Onde?**', '', '**Recomendado:** no menu', ''].join('\n'); //                                   13
  assert.deepEqual(decMarks(md), [13]);
});

// #806 the reader and recordChoices read the same rows of a decision (DocModel.decisionEnd): an older Intent's
// numbered question ends the D decision above it in both, so the **Escolhido:** line under the question is not D1's
test('#806 the reader and recordChoices end a decision at the same row, a numbered question too', () => {
  const md = ['# Intenção: Carrinho', '', '## Decisões em aberto', '',
    '**D1. Manter?**', '', '**Recomendado:** sim', '', //  5-7
    '1. Onde fica o botão: no menu ou na lista?', '', '**Escolhido:** no menu', ''].join('\n'); //  9-11
  assert.deepEqual(decMarks(md), [5], 'D1 has no chosen line of its own: it is still open');
  const rows = recorded(md, [{ id: 'D1', choice: 'sim' }]).filter((r) => r.trim());
  assert.equal(rows[rows.indexOf('**Escolhido:** sim') + 1], '1. Onde fica o botão: no menu ou na lista?', rows.join(' | '));
});

// ---- the cards (the page part) --------------------------------------------------------------------------
const escHtml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
function page(lang = 'en') {
  const I18n = require('@craftorio/shared/i18n');
  const sandbox = { t: (k, p) => I18n.t(k, p, lang), esc: escHtml, console };
  sandbox.window = sandbox;
  const files = [path.join(ROOT, 'packages', 'shared', 'doc-model.js'), path.join(DIR, 'docs-sections.js'), path.join(DIR, 'docs-diff.js'), path.join(DIR, 'docs-changes.js'), path.join(DIR, 'docs-decisions.js')];
  for (const f of files) {
    try { vm.runInNewContext(fs.readFileSync(f, 'utf8'), sandbox, { filename: path.basename(f) }); } catch (e) {
      if (f.endsWith('docs-decisions.js')) throw e; // a sibling that needs more of the page is not this test's
    }
  }
  return Object.assign(sandbox.DocsDecisions || {}, { DocsDiff: sandbox.DocsDiff });
}
// each element's opening tag carrying `mark`
const tags = (html, mark) => [...String(html).matchAll(/<[a-zA-Z][^>]*>/g)].map((m) => m[0]).filter((t) => t.includes(mark));
const attr = (tag, name) => (new RegExp(`\\s${name}="([^"]*)"`).exec(tag) || [])[1];
const textOf = (html) => String(html).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

test('#567 in the page the module is window.DocsDecisions with the pure functions and cardHtml', () => {
  const api = page();
  assert.deepEqual(['parse', 'acceptAll', 'batch', 'subject', 'cardHtml'].map((k) => typeof api[k]), Array(5).fill('function'));
});

const optionIds = (html) => tags(html, 'data-testid="docs-decision-option"').map((t) => `${attr(t, 'data-docs-decision')}:${attr(t, 'data-docs-option')}`);
const cardOf = (api, id, args = {}, md = DOC) => String(api.cardHtml({ decision: api.parse(md).find((d) => d.id === id), ...args }));

test('#567 cardHtml: one question with only its options, the recommended one marked "Recommended", and "Other"', () => {
  const api = page();
  const html = cardOf(api, 'D2');
  assert.deepEqual(tags(html, 'data-testid="docs-decision-card"').map((t) => attr(t, 'data-docs-decision')), ['D2']);
  assert.equal(textOf(html).includes('Where the export lives'), true, textOf(html));
  assert.deepEqual(optionIds(html), ['D2:0', 'D2:1', 'D2:2']);
  assert.deepEqual(tags(html, 'data-testid="docs-decision-option"').filter((t) => attr(t, 'data-recommended') === 'true').map((t) => attr(t, 'data-docs-option')), ['0']);
  assert.equal(textOf(html).includes('Recommended'), true, 'no "Recommended" label (docs.decision_recommended)');
  assert.deepEqual(tags(html, 'data-testid="docs-decision-other"').map((t) => [attr(t, 'data-docs-decision'), attr(t, 'data-docs-option'), attr(t, 'aria-expanded')]), [['D2', 'other', 'false']]);
  assert.equal(tags(html, 'data-testid="docs-decision-other-text"').length, 0, 'the free text is open before "Other" is chosen');
});

test('#567 cardHtml: "Other" open shows its free text, escaped, its Answer off while it is blank', () => {
  const api = page();
  const html = cardOf(api, 'D2', { other: 'A <b>toolbar</b> icon' });
  assert.equal(tags(html, 'data-testid="docs-decision-other-text"').length, 1, 'no free-text field');
  assert.equal(html.includes('<b>toolbar</b>'), false, 'the free text is not escaped');
  assert.equal(html.includes('A &lt;b&gt;toolbar&lt;/b&gt; icon'), true, 'the free text is not in its field');
  const send = (other) => tags(cardOf(api, 'D2', { other }), 'data-testid="docs-decision-other-send"')[0] || '';
  assert.deepEqual([/\sdisabled\b/.test(send('An icon')), /\sdisabled\b/.test(send('  ')), attr(send('  '), 'title')], [false, true, 'Write your answer']);
});

test('#567 cardHtml: with nothing to answer (the read-only original) every control is off, saying why', () => {
  const html = cardOf(page(), 'D2', { other: 'x', off: ' disabled title="Read only"' });
  const controls = [...tags(html, '<button'), ...tags(html, '<textarea')];
  assert.match(html, /data-docs-option="unknown"/);
  assert.ok(controls.length > 0);
  assert.deepEqual(controls.filter((t) => !/\sdisabled\b/.test(t) || attr(t, 'title') !== 'Read only'), []);
});

// ---- short option labels (#374) -------------------------------------------------------------------------
const LONG = [
  '# Spec: search', '', '## Open questions', '',
  '**D1. Where the search lives**',
  '- **Recommended:** a field above the expenses list, next to the filters, because people search what they see.',
  '- Alternatives:',
  '  - keep the search local to the expenses list; the global search comes later.',
  '  - search the description the category the amount and the date of every expense in the list as you type them.',
  '',
  '**D2. Search engine**',
  '- **Recommended:** **Local search** a field above the list that filters as you type.',
  '- Alternative: CSV.',
  '',
].join('\n');

test('#374 label: an option\'s short label is its first clause, capitalised, without a trailing period', () => {
  const { parse, label } = load();
  const [d1, d2] = parse(LONG);
  assert.equal(label(d1.options[0]), 'A field above the expenses list');
  assert.equal(label(d1.options[1]), 'Keep the search local to the expenses list');
  assert.equal(label(d2.options[1]), 'CSV');
  assert.equal(label({ text: 'yes', recommended: true }), 'Yes');
});

test('#374 label: a long first clause is cut at a word boundary, at most 60 characters, ending with "…"', () => {
  const { parse, label } = load();
  const text = 'search the description the category the amount and the date of every expense in the list as you type them';
  const l = String(label(parse(LONG)[0].options[2]));
  assert.equal(l.endsWith('…'), true, l);
  assert.equal(l.length <= 61, true, `${l.length} characters: ${l}`);
  const words = l.slice(0, -1).trim();
  assert.equal(words.length > 10, true, l);
  assert.equal(`S${text.slice(1)}`.startsWith(words), true, l);
  assert.equal(text[words.length], ' ', `cut mid-word: ${l}`);
});

test('#374 label: a bold phrase opening the option is the writer-given title; the option\'s text stays whole', () => {
  const { parse, label } = load();
  const opt = parse(LONG)[1].options[0];
  assert.equal(label(opt), 'Local search');
  assert.equal(String(opt.text).includes('a field above the list that filters as you type'), true, String(opt.text));
});

test('#374 cardHtml: each option shows its short label; the whole text is still in the card', () => {
  const api = page();
  const html = cardOf(api, 'D1', {}, LONG);
  const labels = [...html.matchAll(/data-testid="docs-decision-option-label"[^>]*>([^<]*)</g)].map((m) => m[1].trim());
  assert.deepEqual(labels.slice(0, 2), ['A field above the expenses list', 'Keep the search local to the expenses list']);
  assert.equal(labels.length, 3, html);
  assert.equal(html.includes('because people search what they see'), true, 'the whole recommendation is not in the card');
});

// ---- the v-change card's language (#374) ---------------------------------------------------------------
test('#374 the v-change card of a recorded decision shows its request in the interface language', () => {
  const { DocsDiff } = page('pt-BR');
  assert.equal(typeof DocsDiff?.cards, 'function', 'DocsDiff.cards is not in the page');
  const change = { commit: 'c9dec00374', messageId: 'req-1', subject: 'Record the chosen option for D1: sim; D2: um botão na lista', files: ['docs/work/demo/spec.md'], undone: false };
  const html = String(DocsDiff.cards({ list: [change], open: null, unreviewed: [], problems: [] }));
  const card = textOf(html.slice(html.indexOf('data-testid="doc-change"')));
  assert.equal(card.includes('Record the chosen option'), false, card);
  assert.deepEqual(['D1', 'sim', 'D2', 'um botão na lista'].filter((w) => !card.includes(w)), [], card);
});

// ---- the chosen line in the file's language (#806) -----------------------------------------------------
const OPEN_PT = (blank) => ['# Intenção: Carrinho', '', '## Decisões em aberto', '',
  '**D1. Manter o carrinho?**', ...(blank ? [''] : []), '**Recomendado:** sim', ...(blank ? [''] : []), '- Alternativas: não; talvez', '',
  '**D2. Onde?**', ...(blank ? [''] : []), '- Alternativa: no menu', ''].join('\n');
const recorded = (md, answers) => {
  const { parse, recordChoices } = load();
  const start = parse(md)[0].line;
  return recordChoices(md, { start, end: md.split('\n').length }, answers).split('\n');
};

test('#806 recordChoices: a pt-BR decision gets **Escolhido:**, an English one **Chosen:**, whatever file it is', () => {
  const rows = recorded(OPEN_PT(true), [{ id: 'D1', choice: 'sim' }, { id: 'D2', choice: 'no menu' }]);
  assert.deepEqual(rows.filter((r) => /Chosen|Escolhido/.test(r)), ['**Escolhido:** sim', '**Escolhido:** no menu']);
  const en = recorded(DOC, [{ id: 'D1', choice: 'yes' }]);
  assert.deepEqual(en.filter((r) => /Chosen|Escolhido/.test(r)), ['**Chosen:** yes', '- **Chosen:** blue.']); // D4 was already chosen
});

test('#806 recordChoices: the chosen line follows the alternatives of a decision in three paragraphs, and of one in one block', () => {
  for (const blank of [true, false]) {
    const rows = recorded(OPEN_PT(blank), [{ id: 'D1', choice: 'sim' }]).filter((r) => r.trim());
    const at = rows.indexOf('**Escolhido:** sim');
    assert.equal(rows[at - 1], '- Alternativas: não; talvez', `${blank ? 'blank lines' : 'one block'}: ${rows.join(' | ')}`);
    assert.equal(rows[at + 1], '**D2. Onde?**');
  }
  const { parse } = load();
  assert.deepEqual(parse(OPEN_PT(false)).map((d) => [d.id, d.options.length]), parse(OPEN_PT(true)).map((d) => [d.id, d.options.length]));
  assert.deepEqual(parse(OPEN_PT(true))[0].options.map((o) => o.text), ['sim', 'não', 'talvez']);
});

test('#806 keepDecisions: a decision the writer dropped comes back with **Escolhido:** when it reads "- Alternativas:"', () => {
  const { parse, keepDecisions } = load();
  const md = ['## Decisões em aberto', '', '**D1. Manter?**', '', '- Alternativas: não', ''].join('\n');
  const rows = md.split('\n');
  const text = keepDecisions('Texto.', rows, 1, parse(md), [{ id: 'D1', choice: 'não' }]);
  assert.match(text, /\*\*Escolhido:\*\* não/);
  assert.doesNotMatch(text, /Chosen/);
});

// ---- i18n ---------------------------------------------------------------------------------------------
const catalog = (lang) => JSON.parse(fs.readFileSync(path.join(I18N, `${lang}.json`), 'utf8'));
const KEYS = ['docs.decision_recommended', 'docs.decision_other', 'docs.decision_write_answer', 'docs.decisions_why_unanswered'];
const textFor = (value, count) => (value && typeof value === 'object' ? String(value.other ?? Object.values(value)[0] ?? '') : String(value ?? '')).replace('{count}', String(count));

test('#327 i18n: every language catalog has the decision cards\' texts', () => {
  const langs = fs.readdirSync(I18N).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''));
  assert.deepEqual(['en', 'pt-BR'].filter((l) => !langs.includes(l)), []);
  for (const lang of langs) {
    const cat = catalog(lang);
    assert.deepEqual(KEYS.filter((k) => !textFor(cat[k], 2).trim()), [], `missing in ${lang}.json`);
  }
});

test('#327 i18n: "Recommended" / "Recomendado", "Other" / "Outro"', () => {
  const en = catalog('en');
  const pt = catalog('pt-BR');
  assert.deepEqual([textFor(en['docs.decision_recommended']), textFor(pt['docs.decision_recommended'])], ['Recommended', 'Recomendado']);
  assert.deepEqual([textFor(en['docs.decision_other']), textFor(pt['docs.decision_other'])], ['Other', 'Outro']);
});
