// #333 an optional interview before an intent's draft (Plan & Design › Documents, "Novo item · intent"): the start
// asks "Como você quer começar este intent?" with "Começar com entrevista" (recommended, preselected) or "Escrever
// direto"; the interview first restates the idea ("Entendi assim: …", "Está certo" / "Ajustar"; an adjustment makes
// the writer REWRITE the whole understanding and ask again; only "Está certo" opens the questions), then 4-6
// questions, one per card (options with "Recomendado" and "Outro", "← Voltar", "Pular esta", "Pronto, pode escrever"
// at any time), and beside it the forming draft: each answer enters it at once, skipped questions become open
// decisions with the writer's recommendation. Frozen frames C7a / C7b / C7c of
// craftorio-docs/assets/issues/editor-redesign. Acceptance tests written before the code, for the pure seams of
// fronts/plan/views/docs/docs-interview.js (NEW), the i18n catalogs and workflows/write-doc.yaml.
//
// The contract (the developer implements exactly this):
// Export: like docs-writer.js, an IIFE over `typeof window !== 'undefined' ? window : globalThis`;
//   module.exports = { HOW, howDefault, nextStep, create, confirm, adjust, rewritten, answer, proceed, skip, back,
//   finish, ready, resume, draftLines, progress } under Node, and window.DocsInterview = { the same + its html
//   helpers } in the page.
// Review round 1 (frame C7b's logic class, lines 169 and 191-193): picking an option only SELECTS it (its line enters
//   the draft at once); the bar's one filled step "Responder e seguir" (proceed) moves on. "Pular esta" drops an answer
//   given to that question. Answering or skipping the LAST question starts the writing. Frame C7c: the writing ends in
//   the "Rascunho pronto" state (ready), from which "Responder mais perguntas" resumes the interview.
// HOW = ['interview', 'direct']; howDefault = 'interview'. nextStep(how) → 'understanding' for 'interview',
//   'draft' for 'direct'.
// A question: { id, q, why, options: [{ id, label, recommended? }] }.
// create({ idea, understanding, questions }) → { phase: 'understanding', idea, understanding, questions (at most 6
//   kept, the first ones), index: 0, answers: {}, skipped: [] }.
// confirm(state) → phase 'questions', index 0 (the questions are never shown before it: the phase stays
//   'understanding' / 'rewriting' through adjust and rewritten).
// adjust(state, correction) → phase 'rewriting', correction = the trimmed text; a blank correction changes nothing.
// rewritten(state, understanding) → phase 'understanding', understanding REPLACED by the new text (the correction is
//   not appended to it), correction cleared ('' ). rewritten(state, understanding, questions) with a non-empty list
//   (the interview step's next visit may ask other questions) → those questions replace the old ones (at most 6),
//   answers {}, skipped [], index 0; without a list (or an empty one) the questions are kept.
// answer(state, value) selects the answer of the current question (pick: an option id, or { other: 'text' } for
//   "Outro", a later answer replacing an earlier one): answers[q.id] = value, q.id leaves skipped, the index STAYS.
// proceed(state) ("Responder e seguir"): with the current question answered → index + 1, or phase 'writing' (every
//   unanswered question skipped, as finish) on the last question; without an answer it changes nothing.
// skip(state) → the current question's answer dropped, its q.id into skipped (once), index + 1; on the last question
//   phase 'writing' (as finish). back(state) → previous question or the initial understanding, answers kept.
// finish(state) ("Pronto, pode escrever", from phase 'questions', also on the first question) → phase 'writing';
//   every question without an answer counts as skipped. ready(state) (the draft written, frame C7c) → phase 'ready',
//   answers and skipped kept. resume(state) ("Parar e voltar à entrevista" while writing, "Responder mais perguntas"
//   when ready) → phase 'questions', index at the first unanswered question (the last one when all are answered).
// The draft's open decisions (docs-decisions.js parse): write-doc's draft prompt asks for `- Alternatives: <the other
//   options>` on one line; parse reads that one-line form too, its options separated by `;`, as it reads the list form.
// draftLines(state) → one line per answered or skipped question, in question order: answered → { id, tag:
//   'answered', text holding the chosen option's label or the "Outro" text }; skipped → { id, tag: 'open', text
//   holding the recommended option's label }. A question not reached yet gives no line (until finish).
// progress(state) → { num: index + 1 (clamped at questions.length), total: questions.length, answered: the count of
//   answers }.
// None of the functions modifies its arguments.
// i18n (packages/shared/i18n/en.json and pt-BR.json): docs.interview_how_title, docs.interview_how_interview,
//   docs.interview_how_direct, docs.interview_recommended, docs.interview_understood, docs.interview_confirm,
//   docs.interview_adjust, docs.interview_other, docs.interview_back, docs.interview_skip, docs.interview_done.
// data-testids (the screen and the E2E): docs-new-how-interview, docs-new-how-direct (role=radio, aria-checked),
//   docs-interview, docs-interview-understanding, docs-interview-confirm, docs-interview-adjust,
//   docs-interview-correction, docs-interview-correction-send, docs-interview-question, docs-interview-option
//   (data-recommended="true" on the recommended), docs-interview-other, docs-interview-back, docs-interview-skip,
//   docs-interview-done, docs-interview-progress, docs-interview-draft, docs-interview-draft-line
//   (data-tag="answered" | "open"), docs-interview-other-text (the "Outro" text, holding a given "Outro" answer when
//   its question shows again), docs-interview-ready (the "Rascunho pronto" card), docs-interview-more ("Responder
//   mais perguntas"), docs-interview-open-draft ("Abrir o rascunho e revisar"); "Responder e seguir" is the next step
//   bar's docs-next-step. The interview shows only on its own item's editor. Not asserted here (the E2E does).
// workflows/write-doc.yaml: a boolean input `interview` and a step `id: interview` before `draft`; the step before
//   it (`evidence`) routes to `interview` when `inputs.interview` holds (for an intent) and straight on to the draft
//   (compete / draft) when it does not; a spec or a plan with the default inputs gets no interview.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadWorkflow } = require('@craftorio/engine/engine/workflow');
const { root } = require('@craftorio/engine/test/engine-helpers');
const { evalExpr, inputDefaults } = require('@craftorio/engine/engine/run/templates');

const DIR = path.join(__dirname, '..', '..', 'views', 'docs');
const load = () => require(path.join(DIR, 'docs-interview.js'));
const loadWf = () => loadWorkflow(path.join(root, 'workflows', 'write-doc.yaml'));
const catalog = (lang) => JSON.parse(fs.readFileSync(path.join(root, 'packages', 'shared', 'i18n', `${lang}.json`), 'utf8'));

const Q = (id, q, a, b) => ({
  id, q, why: `why ${id}`,
  options: [{ id: `${id}-a`, label: a, recommended: true }, { id: `${id}-b`, label: b }],
});
const QUESTIONS = [
  Q('pain', 'Qual é a dor hoje?', 'Só vejo o total', 'Não sei quanto falta para cada meta'),
  Q('where', 'Onde o resumo deve ficar?', 'Uma tela própria no menu', 'Um bloco dentro de Despesas'),
  Q('period', 'Qual período o resumo mostra?', 'Só o mês atual', 'A pessoa escolhe o mês'),
  Q('show', 'O que cada categoria mostra?', 'O valor e a participação', 'Só o valor'),
];
const IDEA = 'Quero ver para onde foi o meu dinheiro no mês.';
const UND = 'Você quer uma tela com o gasto do mês por categoria, com um gráfico.';
const fresh = () => load().create({ idea: IDEA, understanding: UND, questions: QUESTIONS });
const asking = () => load().confirm(fresh());
// an answer given and "Responder e seguir"
const pick = (s, value) => load().proceed(load().answer(s, value));

// ---- the choice at the start ------------------------------------------------------------------------
test('#333 interview: the two ways to start are the interview and writing directly', () => {
  assert.equal(load().HOW.join(','), 'interview,direct');
});

test('#333 interview: the interview is the preselected way to start', () => {
  assert.equal(load().howDefault, 'interview');
});

test('#333 interview: choosing the interview goes to the understanding card', () => {
  assert.equal(load().nextStep('interview'), 'understanding');
});

test('#333 interview: choosing to write directly goes to the draft', () => {
  assert.equal(load().nextStep('direct'), 'draft');
});

// ---- confirming the understanding ---------------------------------------------------------------------
test('#333 interview: a new interview opens on the understanding, not on a question', () => {
  const s = fresh();
  assert.equal(s.phase, 'understanding');
  assert.equal(s.understanding, UND);
  assert.equal(s.index, 0);
});

test('#333 interview: at most 6 questions are kept', () => {
  const many = Array.from({ length: 8 }, (_, i) => Q(`q${i}`, `Pergunta ${i}?`, 'A', 'B'));
  const s = load().create({ idea: IDEA, understanding: UND, questions: many });
  assert.equal(s.questions.length, 6);
  assert.equal(s.questions[5].id, 'q5');
});

test('#333 interview: "Está certo" opens the first question', () => {
  const s = load().confirm(fresh());
  assert.equal(s.phase, 'questions');
  assert.equal(s.index, 0);
});

test('#333 interview: "Ajustar" with a correction asks the writer to rewrite, still without questions', () => {
  const s = load().adjust(fresh(), '  É por semana, não por mês.  ');
  assert.equal(s.phase, 'rewriting');
  assert.equal(s.correction, 'É por semana, não por mês.');
});

test('#333 interview: a blank correction changes nothing', () => {
  const s = load().adjust(fresh(), '   ');
  assert.equal(s.phase, 'understanding');
  assert.equal(s.understanding, UND);
});

test('#333 interview: the rewritten understanding replaces the old one and asks again', () => {
  const m = load();
  const NEW = 'Você quer uma tela com o gasto da semana por categoria, com um gráfico.';
  const s = m.rewritten(m.adjust(fresh(), 'É por semana, não por mês.'), NEW);
  assert.equal(s.phase, 'understanding');
  assert.equal(s.understanding, NEW);
});

test('#333 interview: the rewritten understanding does not append the correction', () => {
  const m = load();
  const s = m.rewritten(m.adjust(fresh(), 'É por semana, não por mês.'), 'Uma tela semanal por categoria.');
  assert.equal(s.understanding.includes('É por semana, não por mês.'), false);
  assert.equal(s.understanding.includes(UND), false);
  assert.equal(s.correction || '', '');
});

test('#333 interview: only "Está certo" opens the questions after an adjustment', () => {
  const m = load();
  const again = m.rewritten(m.adjust(fresh(), 'É por semana.'), 'Uma tela semanal.');
  assert.equal(again.phase, 'understanding');
  assert.equal(m.confirm(again).phase, 'questions');
});

test('#333 interview: other questions on the interview\'s next visit replace the old ones', () => {
  const m = load();
  const OTHER = [Q('week', 'Qual dia começa a semana?', 'Segunda', 'Domingo'), Q('goal', 'Mostra a meta?', 'Sim', 'Não')];
  const s = m.rewritten(m.adjust(fresh(), 'É por semana.'), 'Uma tela semanal.', OTHER);
  assert.equal(s.questions.map((q) => q.id).join(','), 'week,goal');
  assert.equal(Object.keys(s.answers).length, 0);
  assert.equal(s.index, 0);
});

test('#333 interview: a rewritten understanding without questions keeps the questions', () => {
  const m = load();
  const s = m.rewritten(m.adjust(fresh(), 'É por semana.'), 'Uma tela semanal.');
  assert.equal(s.questions.map((q) => q.id).join(','), 'pain,where,period,show');
});

// ---- one question per card ----------------------------------------------------------------------------
test('#333 interview: picking an option records it and stays on the question', () => {
  const s = load().answer(asking(), 'pain-a');
  assert.equal(s.answers.pain, 'pain-a');
  assert.equal(s.index, 0);
});

test('#333 interview: picking another option replaces the first pick', () => {
  const m = load();
  const s = m.answer(m.answer(asking(), 'pain-a'), 'pain-b');
  assert.equal(s.answers.pain, 'pain-b');
  assert.equal(m.draftLines(s).length, 1);
});

test('#333 interview: "Responder e seguir" moves to the next question once the question is answered', () => {
  const s = pick(asking(), 'pain-a');
  assert.equal(s.index, 1);
  assert.equal(s.phase, 'questions');
});

test('#333 interview: "Responder e seguir" without an answer stays on the question', () => {
  const s = load().proceed(asking());
  assert.equal(s.index, 0);
  assert.equal(s.phase, 'questions');
});

test('#333 interview: "Outro" records the person\'s own text', () => {
  const s = load().answer(asking(), { other: 'Eu esqueço o que gastei' });
  assert.equal(s.answers.pain.other, 'Eu esqueço o que gastei');
});

test('#333 interview: an "Outro" answer edited later keeps one line, with the new text', () => {
  const m = load();
  const first = pick(asking(), { other: 'Eu esqueço o que gastei' });
  const s = m.answer(m.back(first), { other: 'Não sei o que é fixo' });
  const lines = m.draftLines(s);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].text.includes('Não sei o que é fixo'), true);
  assert.equal(lines[0].text.includes('Eu esqueço o que gastei'), false);
});

test('#333 interview: "Responder e seguir" on the last question starts the writing', () => {
  let s = asking();
  for (const q of QUESTIONS) s = pick(s, `${q.id}-a`);
  assert.equal(s.phase, 'writing');
  assert.equal(s.skipped.length, 0);
});

test('#333 interview: "Pular esta" marks the question skipped and moves on', () => {
  const s = load().skip(asking());
  assert.equal(s.skipped.join(','), 'pain');
  assert.equal(s.index, 1);
});

test('#333 interview: "Pular esta" on an answered question drops its answer, an open decision instead', () => {
  const m = load();
  const s = m.skip(m.answer(asking(), 'pain-b'));
  assert.equal('pain' in s.answers, false);
  assert.equal(m.draftLines(s).map((l) => `${l.id}:${l.tag}`).join(','), 'pain:open');
});

test('#333 interview: "Pular esta" on the last question starts the writing', () => {
  let s = asking();
  for (const q of QUESTIONS.slice(0, 3)) s = pick(s, `${q.id}-a`);
  s = load().skip(s);
  assert.equal(s.phase, 'writing');
  assert.equal(s.skipped.join(','), 'show');
});

test('#333 interview: back to the interview after skipping the last question, "← Voltar" goes to the one before it', () => {
  const m = load();
  let s = asking();
  for (const q of QUESTIONS.slice(0, 3)) s = pick(s, `${q.id}-a`);
  s = m.resume(m.skip(s));
  assert.equal(s.phase, 'questions');
  assert.equal(s.index, 3);
  s = m.back(s);
  assert.equal(s.index, 2);
  assert.equal(s.answers.period, 'period-a');
});

test('#333 interview: back to the interview after answering every question, "← Voltar" goes to the one before the last', () => {
  const m = load();
  let s = asking();
  for (const q of QUESTIONS) s = pick(s, `${q.id}-a`);
  s = m.back(m.resume(s));
  assert.equal(s.index, 2);
  assert.equal(m.progress(s).num, 3);
});

test('#333 interview: a question skipped twice is listed once', () => {
  const m = load();
  const s = m.skip(m.back(m.skip(asking())));
  assert.equal(s.skipped.join(','), 'pain');
});

test('#333 interview: answering a skipped question takes it out of the skipped list', () => {
  const m = load();
  const s = m.answer(m.back(m.skip(asking())), 'pain-b');
  assert.equal(s.skipped.length, 0);
  assert.equal(s.answers.pain, 'pain-b');
});

test('#333 interview: "← Voltar" goes to the previous question and keeps its answer', () => {
  const m = load();
  const s = m.back(pick(asking(), 'pain-a'));
  assert.equal(s.index, 0);
  assert.equal(s.answers.pain, 'pain-a');
});

test('#333 interview: "← Voltar" on the first question returns to the understanding and keeps the answer', () => {
  const m = load();
  const previous = m.back(m.answer(asking(), 'pain-a'));
  assert.equal(previous.phase, 'understanding');
  assert.equal(m.confirm(previous).answers.pain, 'pain-a');
});

test('#333 interview: the progress counts the question shown, the total and the answers', () => {
  const m = load();
  const p = m.progress(m.skip(pick(asking(), 'pain-a')));
  assert.equal(p.num, 3);
  assert.equal(p.total, 4);
  assert.equal(p.answered, 1);
});

test('#333 interview: the progress never shows a number past the total', () => {
  const m = load();
  let s = asking();
  for (const q of QUESTIONS.slice(0, 3)) s = pick(s, `${q.id}-a`);
  s = m.answer(s, 'show-a');
  assert.equal(m.progress(s).num, 4);
  assert.equal(m.progress(s).answered, 4);
});

// ---- "Pronto, pode escrever" and back -----------------------------------------------------------------
test('#333 interview: "Pronto, pode escrever" on the first question starts the writing', () => {
  assert.equal(load().finish(asking()).phase, 'writing');
});

test('#333 interview: after "Pronto, pode escrever" every unanswered question counts as skipped', () => {
  const m = load();
  const s = m.finish(m.answer(asking(), 'pain-a'));
  assert.equal([...s.skipped].sort().join(','), 'period,show,where');
});

test('#333 interview: going back to the interview reopens the first unanswered question', () => {
  const m = load();
  const s = m.resume(m.finish(pick(m.skip(asking()), 'where-a')));
  assert.equal(s.phase, 'questions');
  assert.equal(s.index, 0);
});

test('#333 interview: going back after the first answers reopens past them', () => {
  const m = load();
  const s = m.resume(m.finish(pick(pick(asking(), 'pain-a'), 'where-b')));
  assert.equal(s.index, 2);
});

test('#333 interview: the written draft is the "Rascunho pronto" state, the answers and open decisions kept', () => {
  const m = load();
  const s = m.ready(m.finish(pick(asking(), 'pain-b')));
  assert.equal(s.phase, 'ready');
  assert.equal(m.draftLines(s).map((l) => `${l.id}:${l.tag}`).join(','), 'pain:answered,where:open,period:open,show:open');
});

test('#333 interview: "Responder mais perguntas" on the ready draft reopens the first unanswered question', () => {
  const m = load();
  const s = m.resume(m.ready(m.finish(pick(asking(), 'pain-b'))));
  assert.equal(s.phase, 'questions');
  assert.equal(s.index, 1);
  assert.equal(s.answers.pain, 'pain-b');
});

// ---- the draft beside it ------------------------------------------------------------------------------
test('#333 interview: an answer enters the forming draft at once with the chosen option', () => {
  const lines = load().draftLines(load().answer(asking(), 'pain-b'));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].id, 'pain');
  assert.equal(lines[0].tag, 'answered');
  assert.equal(lines[0].text.includes('Não sei quanto falta para cada meta'), true);
});

test('#333 interview: an "Outro" answer enters the draft with the person\'s text', () => {
  const lines = load().draftLines(load().answer(asking(), { other: 'Eu esqueço o que gastei' }));
  assert.equal(lines[0].tag, 'answered');
  assert.equal(lines[0].text.includes('Eu esqueço o que gastei'), true);
});

test('#333 interview: a skipped question becomes an open decision with the recommendation', () => {
  const lines = load().draftLines(load().skip(asking()));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].tag, 'open');
  assert.equal(lines[0].text.includes('Só vejo o total'), true);
});

test('#333 interview: the questions not reached yet give no draft line', () => {
  const m = load();
  const lines = m.draftLines(m.skip(pick(asking(), 'pain-a')));
  assert.equal(lines.map((l) => `${l.id}:${l.tag}`).join(','), 'pain:answered,where:open');
});

test('#333 interview: after "Pronto, pode escrever" each unanswered question is an open line, in order', () => {
  const m = load();
  const lines = m.draftLines(m.finish(m.answer(m.back(pick(pick(asking(), 'pain-a'), 'where-a')), 'pain-b')));
  assert.equal(lines.map((l) => `${l.id}:${l.tag}`).join(','), 'pain:answered,where:answered,period:open,show:open');
});

// ---- nothing is modified in place ---------------------------------------------------------------------
test('#333 interview: no step modifies the state it is given', () => {
  const m = load();
  const s = asking();
  const before = JSON.stringify(s);
  m.answer(s, 'pain-a');
  m.proceed(m.answer(s, 'pain-a'));
  assert.equal(JSON.stringify(s), before);
  m.proceed(s);
  m.ready(s);
  m.rewritten(s, 'z', [Q('x', 'X?', 'A', 'B')]);
  m.skip(s);
  m.back(s);
  m.finish(s);
  m.resume(s);
  m.draftLines(s);
  m.progress(s);
  m.adjust(s, 'x');
  m.rewritten(s, 'y');
  m.confirm(s);
  assert.equal(JSON.stringify(s), before);
});

test('#333 interview: creating an interview does not modify the questions given', () => {
  const many = Array.from({ length: 8 }, (_, i) => Q(`q${i}`, `Pergunta ${i}?`, 'A', 'B'));
  load().create({ idea: IDEA, understanding: UND, questions: many });
  assert.equal(many.length, 8);
});

// ---- i18n ---------------------------------------------------------------------------------------------
const PT = {
  'docs.interview_how_title': 'Como você quer começar este intent?',
  'docs.interview_how_interview': 'Começar com entrevista',
  'docs.interview_how_direct': 'Escrever direto',
  'docs.interview_recommended': 'Recomendado',
  'docs.interview_understood': 'Entendi assim',
  'docs.interview_confirm': 'Está certo',
  'docs.interview_adjust': 'Ajustar',
  'docs.interview_other': 'Outro',
  'docs.interview_back': 'Voltar',
  'docs.interview_skip': 'Pular esta',
  'docs.interview_done': 'Pronto, pode escrever',
};
for (const [key, words] of Object.entries(PT)) {
  test(`#333 interview i18n: ${key} reads "${words}" in pt-BR`, () => {
    assert.equal(String(catalog('pt-BR')[key] || '').includes(words), true);
  });
  test(`#333 interview i18n: ${key} has its own English text`, () => {
    const en = String(catalog('en')[key] || '');
    assert.notEqual(en, '');
    assert.notEqual(en, catalog('pt-BR')[key]);
  });
}

// ---- workflows/write-doc.yaml -------------------------------------------------------------------------
const stepIndex = (wf, id) => wf.steps.findIndex((s) => s.id === id);
// the scope the transitions after the screenshots are evaluated in
function scope(wf, inputs) {
  return {
    inputs: { ...inputDefaults(wf), item: '2026-12-07-monthly-summary', document: 'intent', ...inputs },
    steps: { scope: { visits: 1, output: { summary: 'A monthly summary.' } }, evidence: { visits: 1, output: {} } },
  };
}
// where the screenshots step goes: its first transition whose `when` holds, else the next step
function afterEvidence(wf, ctx) {
  const i = stepIndex(wf, 'evidence');
  const t = (wf.steps[i].transitions || []).find((x) => x.when === undefined || evalExpr(String(x.when), ctx));
  return t ? t.goto : wf.steps[i + 1]?.id;
}

// a draft written from the interview, its skipped questions as open decisions in the draft prompt's one-line form
test('#333 interview: an open decision with its alternatives on one line becomes a card with every option', () => {
  const { parse } = require(path.join(DIR, 'docs-decisions.js'));
  const DOC = [
    '---', 'item: 2026-12-07-export-csv', 'stage: intent', 'status: draft', '---', '', '# Intent: Export CSV', '',
    '## Problem', '', 'The runs can only be read on the screen.', '',
    '## Open questions', '',
    '**D1. How is the cost written?**', '**Recommended:** Dollars with two decimals.', '- Alternatives: The raw value; Ask every time', '',
  ].join('\n');
  const d = parse(DOC);
  assert.equal(d.length, 1);
  assert.equal(d[0].options.map((o) => `${o.text}${o.recommended ? '*' : ''}`).join(' | '), 'Dollars with two decimals* | The raw value | Ask every time');
});

// #374 a bold phrase opening an option is its title (the card's short label): the one-line form keeps it as the
// list form does
test('#333 interview: an alternative on the one-line form opening with a bold phrase keeps it as the option\'s title', () => {
  const { parse, label } = require(path.join(DIR, 'docs-decisions.js'));
  const DOC = [
    '---', 'item: 2026-12-07-export-csv', 'stage: intent', 'status: draft', '---', '', '# Intent: Export CSV', '',
    '## Problem', '', 'The runs can only be read on the screen.', '',
    '## Open questions', '',
    '**D1. How is the cost written?**', '**Recommended:** **Dollars** with two decimals, as the usage screen does.',
    '- Alternatives: **Raw value** as the provider reports it; **Ask** every time the file is exported', '',
  ].join('\n');
  const d = parse(DOC);
  assert.equal(d.length, 1);
  assert.deepEqual(d[0].options.map((o) => o.title ?? null), ['Dollars', 'Raw value', 'Ask']);
  assert.deepEqual(d[0].options.map((o) => o.text), ['Dollars with two decimals, as the usage screen does', 'Raw value as the provider reports it', 'Ask every time the file is exported']);
  assert.deepEqual(d[0].options.map(label), ['Dollars', 'Raw value', 'Ask']);
});

// the question card's count of answers, through the real catalogs: one answer reads singular
test('#333 interview: the answered count reads "1 respondida" / "1 answered" for one answer and plural for more', () => {
  const I18n = require('@craftorio/shared/i18n');
  assert.equal(I18n.t('docs.interview_answered', { count: 1 }, 'pt-BR'), '1 respondida');
  assert.equal(I18n.t('docs.interview_answered', { count: 2 }, 'pt-BR'), '2 respondidas');
  assert.equal(I18n.t('docs.interview_answered', { count: 0 }, 'pt-BR'), '0 respondidas');
  assert.equal(I18n.t('docs.interview_answered', { count: 1 }, 'en'), '1 answered');
});

test('#333 write-doc: there is an interview step before the draft', () => {
  const wf = loadWf();
  const at = stepIndex(wf, 'interview');
  assert.notEqual(at, -1);
  assert.equal(at < stepIndex(wf, 'draft'), true);
});

test('#333 write-doc: the interview is a boolean input of the workflow', () => {
  assert.equal(loadWf().inputs?.interview?.type, 'boolean');
});

test('#333 write-doc: with the interview on, an intent goes to the interview before the draft', () => {
  const wf = loadWf();
  assert.equal(afterEvidence(wf, scope(wf, { interview: true })), 'interview');
});

test('#333 write-doc: with the interview off, an intent goes straight to the draft', () => {
  const wf = loadWf();
  assert.equal(afterEvidence(wf, scope(wf, { interview: false })), 'draft');
});

test('#333 write-doc: a spec with the default inputs gets no interview', () => {
  const wf = loadWf();
  assert.equal(afterEvidence(wf, scope(wf, { document: 'spec' })), 'draft');
});
