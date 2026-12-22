'use strict';
// #319 Documents screen redesign: the state of a work item, in words, from real data only. Acceptance tests
// written before the code (the frozen mockup documentos-proposta@2026-12-06, index.html, holds the cards
// these fixtures reproduce: their badge, track codes, filter group and actions). The module is required at
// the top (it exists); the new functions are called inside each test, so a missing export fails each test.
//
// The interface these tests prescribe (packages/shared/doc-model.js, window.DocModel / module.exports):
// - DocModel.itemState(item) → { state, stages, waitsForOwner, filter, actions }
//   - state: one of 'intent-writing' | 'spec-writing' | 'draft-ready' | 'in-review' | 'awaiting-accept' |
//     'sent-back' | 'spec-signoff' | 'plan-accepted' | 'building' | 'run-gate' | 'pr-waiting' | 'failed' |
//     'on-main' | 'shipped' | 'stopped'; null/undefined when the data cannot tell (never guessed).
//     ('spec-writing' is the item started at the spec, its intent skipped: mockup "Relatório anual".)
//   - stages: { intent, spec, plan, build, shipped }, each { status, sub? } with status one of 'done' |
//     'running' (agents working) | 'waiting' (waits for the owner) | 'failed' | 'skipped' | 'pending';
//     sub: an optional string carrying the stage's data (these tests only check the data in it: an issue
//     count, a PR number, steps done/total, a version), the renderer words it.
//   - waitsForOwner: true when the item's next step is the owner's (the "Precisa de você" filter).
//   - filter: 'you' | 'running' | 'done' | 'stopped' (null when the state is unknown).
//   - actions: ordered action ids, the primary first, among: edit, send-review, accept, back-to-edit,
//     open-notes, signoff, back, view-mockup, roadmap, view-issues, open-run, answer, merge, view-pr,
//     retry, view-error, create-release, view-docs, open-site, resume, archive, and (mockup's "Ver
//     progresso" / "Ver o rascunho") view-progress, view-draft.
// - DocModel.filterCounts(items) → { all, you, running, done, stopped, paused (#859) } (an item of unknown state counts in
//   `all` only).
//
// The item (docs:list's row). Existing fields: item, title, stage, docs [{ doc, file, status }], runId,
// runDoc (the write-doc run in progress and the document it writes), issue, issueState, epicState.
// Fields these tests ASSUME the engine adds (plain names, to confirm with the service):
// - runStatus: the write-doc run's 'running' | 'waiting' | 'stopped'; runStep: its current step id
//   (write-doc.yaml: scope, evidence, draft, edit, review, approval); gate: its waiting gate { step:
//   'edit' | 'approval' } (an edit gate after a review = sent back for editing);
// - review: the reviewer's { score, notes } (notes: how many); mockups: how many frozen mockups the spec has;
// - issues: [{ number }] the accepted plan's issues; roadmap: true | false (on the Roadmap or not);
// - build: the build run { runId, status: 'running' | 'waiting' | 'failed' | 'finished', steps?: { done,
//   total }, gate?: { question }, error? };
// - pr: { number, state: 'open' | 'merged', ci?: 'success' | 'failure' | 'pending' }; release: { version }
//   (shipped in that release); nextRelease: the version it goes out in.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const DocModel = require('../doc-model');

const doc = (item, d, status) => ({ doc: d, file: `docs/work/${item}/${d}.md`, status });
const intentDraft = (item) => [doc(item, 'intent', 'draft')];
const planAccepted = (item) => [doc(item, 'intent', 'accepted'), doc(item, 'spec', 'signed off'), doc(item, 'plan', 'accepted')];
const ISSUES = [{ number: 14 }, { number: 15 }, { number: 16 }];

// one fixture per card of the mockup (index.html's list), with the values it shows
const ITEMS = {
  'intent-writing': { item: '2026-12-06-busca-nas-despesas', title: 'Busca nas despesas', docs: [], runId: 'r1', runDoc: 'intent', runStatus: 'running', runStep: 'draft' },
  'draft-ready': { item: '2026-12-06-exportar-para-csv', title: 'Exportar para CSV', docs: intentDraft('2026-12-06-exportar-para-csv'), runId: 'r2', runDoc: 'intent', runStatus: 'waiting', runStep: 'edit', gate: { step: 'edit' } },
  'in-review': { item: '2026-12-06-modo-escuro', title: 'Modo escuro', docs: intentDraft('2026-12-06-modo-escuro'), runId: 'r3', runDoc: 'intent', runStatus: 'running', runStep: 'review' },
  'awaiting-accept': { item: '2026-12-06-importar-extrato', title: 'Importar extrato do banco', docs: intentDraft('2026-12-06-importar-extrato'), runId: 'r4', runDoc: 'intent', runStatus: 'waiting', runStep: 'approval', gate: { step: 'approval' }, review: { score: 8.5, notes: 2 } },
  'sent-back': { item: '2026-12-05-limite-diario', title: 'Limite diário de gasto', docs: intentDraft('2026-12-05-limite-diario'), runId: 'r5', runDoc: 'intent', runStatus: 'waiting', runStep: 'edit', gate: { step: 'edit' }, review: { score: 6, notes: 3 } },
  'spec-signoff': { item: '2026-12-05-despesas-recorrentes', title: 'Despesas recorrentes', docs: [doc('2026-12-05-despesas-recorrentes', 'intent', 'accepted'), doc('2026-12-05-despesas-recorrentes', 'spec', 'draft')], runId: 'r6', runDoc: 'spec', runStatus: 'waiting', runStep: 'approval', gate: { step: 'approval' }, review: { score: 8, notes: 2 }, mockups: 1 },
  'spec-writing': { item: '2026-12-05-relatorio-anual', title: 'Relatório anual', stage: 'spec', docs: [], runId: 'r7', runDoc: 'spec', runStatus: 'running', runStep: 'draft' },
  'plan-accepted': { item: '2026-12-05-etiquetas', title: 'Etiquetas nas despesas', docs: planAccepted('2026-12-05-etiquetas'), issues: ISSUES, roadmap: false },
  building: { item: '2026-12-05-resumo-do-mes', title: 'Resumo do mês', docs: planAccepted('2026-12-05-resumo-do-mes'), issues: ISSUES, roadmap: true, build: { runId: 'b1', status: 'running', steps: { done: 2, total: 4 } } },
  'run-gate': { item: '2026-12-05-anexar-recibo', title: 'Anexar recibo', docs: planAccepted('2026-12-05-anexar-recibo'), issues: ISSUES, roadmap: true, build: { runId: 'b2', status: 'waiting', gate: { question: 'guardar as fotos no navegador ou pedir um serviço externo?' } } },
  'pr-waiting': { item: '2026-12-04-orcamento', title: 'Orçamento compartilhado', docs: planAccepted('2026-12-04-orcamento'), issues: ISSUES, roadmap: true, build: { runId: 'b3', status: 'finished' }, pr: { number: 12, state: 'open', ci: 'success' } },
  failed: { item: '2026-12-04-grafico-semana', title: 'Gráfico por semana', docs: planAccepted('2026-12-04-grafico-semana'), issues: ISSUES, roadmap: true, build: { runId: 'b4', status: 'failed', error: '2 testes vermelhos' } },
  'on-main': { item: '2026-12-06-categorias', title: 'Categorias por nome', docs: planAccepted('2026-12-06-categorias'), issues: ISSUES, roadmap: true, build: { runId: 'b5', status: 'finished' }, pr: { number: 7, state: 'merged' }, nextRelease: 'v0.3.0' },
  shipped: { item: '2026-12-01-metas', title: 'Metas por categoria', docs: planAccepted('2026-12-01-metas'), issues: ISSUES, roadmap: true, build: { runId: 'b6', status: 'finished' }, pr: { number: 5, state: 'merged' }, release: { version: 'v0.2.0' } },
  stopped: { item: '2026-12-02-notificacoes', title: 'Notificações por e-mail', docs: intentDraft('2026-12-02-notificacoes'), runId: 'r15', runDoc: 'intent', runStatus: 'stopped' },
};

const plain = (v) => JSON.parse(JSON.stringify(v ?? null));
const stateOf = (key) => plain(DocModel.itemState(plain(ITEMS[key])));
const statuses = (s) => ['intent', 'spec', 'plan', 'build', 'shipped'].map((k) => s?.stages?.[k]?.status ?? null).join(' ');

// [state, the mockup's track (intent spec plan build shipped), waitsForOwner, filter, actions]
// track codes from index.html: d done, r running, w waiting, f failed, t pending, s skipped
const CODE = { d: 'done', r: 'running', w: 'waiting', f: 'failed', t: 'pending', s: 'skipped' };
const track = (codes) => [...codes].map((c) => CODE[c]).join(' ');
const CASES = [
  ['intent-writing', 'rtttt', false, 'running', ['view-progress'], 'Escrevendo o intent'],
  ['draft-ready', 'wtttt', true, 'you', ['edit'], 'Rascunho pronto (Abrir e editar; #369 Enviar para revisão no documento)'],
  ['in-review', 'rtttt', false, 'running', ['view-progress'], 'Em revisão'],
  ['awaiting-accept', 'wtttt', true, 'you', ['accept', 'back-to-edit'], 'Aguarda seu aceite (Aceitar intenção, Voltar para a edição)'],
  ['sent-back', 'wtttt', true, 'you', ['edit'], 'Devolvido para edição'],
  ['spec-signoff', 'dwttt', true, 'you', ['signoff', 'back', 'view-mockup'], 'Spec aguarda sign-off (Aprovar a spec, Voltar, Ver mockup)'],
  ['spec-writing', 'srttt', false, 'running', ['view-progress'], 'Escrevendo a spec, começou pela spec'],
  ['plan-accepted', 'dddwt', true, 'you', ['roadmap', 'view-issues'], 'Pronto para o Roadmap (Pôr no Roadmap, Ver issues)'],
  ['building', 'dddrt', false, 'running', ['open-run'], 'Construindo (Abrir a run)'],
  ['run-gate', 'dddwt', true, 'you', ['answer', 'open-run'], 'A run espera você (Responder, Abrir a run)'],
  ['pr-waiting', 'dddwt', true, 'you', ['merge', 'view-pr'], 'PR aguarda merge (Fazer merge, Ver o PR)'],
  ['failed', 'dddft', true, 'you', ['retry', 'view-error'], 'Falhou (Tentar de novo, Ver o erro)'],
  ['on-main', 'ddddw', true, 'you', ['create-release'], 'Aguarda release (Criar release)'],
  ['shipped', 'ddddd', false, 'done', ['view-docs', 'open-site'], 'Entregue (Ver documentos, Abrir no site)'],
  ['stopped', 'wtttt', false, 'stopped', ['resume', 'archive'], 'Parado sem aceite (Retomar, Arquivar)'],
];

for (const [key, codes, waits, filter, actions, card] of CASES) {
  test(`#319 itemState: ${card} → state ${key}, track ${codes}, filter ${filter}`, () => {
    assert.equal(typeof DocModel.itemState, 'function', 'DocModel.itemState is not exported');
    const s = stateOf(key);
    assert.equal(s.state, key);
    assert.equal(statuses(s), track(codes));
    assert.equal(s.waitsForOwner, waits);
    assert.equal(s.filter, filter);
    assert.deepEqual(s.actions, actions);
  });
}

test('#829 automatic review and application show progress before the owner can edit', () => {
  const draft = ITEMS['in-review'];
  for (const runStep of ['automatic_review', 'automatic_apply']) {
    const state = DocModel.itemState({ ...draft, runStep });
    assert.equal(state.filter, 'running');
    assert.deepEqual(state.actions, ['view-progress']);
  }
  const ready = DocModel.itemState({ ...draft, runStatus: 'waiting', runStep: 'edit', gate: { step: 'edit', signoff: true } });
  assert.equal(ready.waitsForOwner, true);
  assert.deepEqual(ready.actions, ['edit']);
});

// #369 the card opens the document, the next step runs inside it: one action, never a step run from the list
test('#369 itemState: a plan accepted with no issues, a signed-off spec and a draft at its edit gate name one action, no step', () => {
  const STEPS = ['create-issues', 'send-review', 'write-plan'];
  const items = {
    'plan-ready': { item: '2026-12-06-offline', title: 'Offline', docs: planAccepted('2026-12-06-offline') },
    'spec-signed-off': { item: '2026-12-06-csv', title: 'CSV', docs: planAccepted('2026-12-06-csv').slice(0, 2) },
    'draft-ready': ITEMS['draft-ready'],
  };
  for (const [key, it] of Object.entries(items)) {
    const s = plain(DocModel.itemState(plain(it)));
    assert.equal(s.state, key);
    assert.deepEqual(s.actions.filter((a) => STEPS.includes(a)), [], `${key} actions: ${s.actions.join(', ')}`);
    assert.equal(s.actions.length, 1, `${key} actions: ${s.actions.join(', ')}`);
  }
});

test('#319 itemState: an item started at the spec has its intent stage skipped (dashed), not pending or done', () => {
  assert.equal(typeof DocModel.itemState, 'function', 'DocModel.itemState is not exported');
  const s = stateOf('spec-writing');
  assert.equal(s.stages.intent.status, 'skipped');
  assert.equal(s.stages.spec.status, 'running');
});

test('#319 itemState: the stages carry their data in the sub-line (issues, steps, PR, version)', () => {
  assert.equal(typeof DocModel.itemState, 'function', 'DocModel.itemState is not exported');
  assert.match(String(stateOf('plan-accepted').stages.plan.sub ?? ''), /\b3\b/, 'the plan stage names its 3 issues');
  assert.match(String(stateOf('building').stages.build.sub ?? ''), /\b2\b[^\d]+\b4\b/, 'the build stage says 2 of 4 steps');
  assert.match(String(stateOf('pr-waiting').stages.build.sub ?? ''), /#?12\b/, 'the build stage names PR #12');
  assert.match(String(stateOf('shipped').stages.shipped.sub ?? ''), /v0\.2\.0/, 'the shipped stage names its release');
});

test('#319 itemState: an item whose data cannot tell (no document, no run) gets no invented state', () => {
  assert.equal(typeof DocModel.itemState, 'function', 'DocModel.itemState is not exported');
  const s = plain(DocModel.itemState({ item: '2026-12-06-vazio', docs: [] }));
  assert.equal(s.state == null, true, `state invented: ${s.state}`);
  assert.equal(s.waitsForOwner, false);
  assert.deepEqual(s.actions, []);
});

test('#319 itemState: a build run whose status the engine does not give is not called building, failed or waiting', () => {
  assert.equal(typeof DocModel.itemState, 'function', 'DocModel.itemState is not exported');
  const it = { ...plain(ITEMS.building), build: { runId: 'b9' } };
  const s = plain(DocModel.itemState(it));
  assert.equal(['building', 'failed', 'run-gate'].includes(s.state), false, `guessed: ${s.state}`);
});

test('#319 filterCounts: the mockup\'s list counts Todos 16, Precisa de você 9, Em andamento 4, Entregues 1, Parados 1', () => {
  assert.equal(typeof DocModel.filterCounts, 'function', 'DocModel.filterCounts is not exported');
  const items = [...Object.values(ITEMS), { item: '2026-12-06-vazio', docs: [] }].map(plain);
  assert.deepEqual(plain(DocModel.filterCounts(items)), { all: 16, you: 9, running: 4, done: 1, stopped: 1, paused: 0 });
});

// #331 the plan sign-off filed the issues and put them on the Roadmap (docs:list gives them from its record): the
// card says so and never offers to create the issues again (the rehearsal's duplicate trap)
test('#331 itemState: an accepted plan whose issues are on the Roadmap is plan-on-roadmap, no create-issues', () => {
  const it = { item: '2026-12-06-exportar-para-csv', title: 'Exportar para CSV', docs: planAccepted('2026-12-06-exportar-para-csv'), issues: [{ number: 19 }, { number: 20 }, { number: 21 }], roadmap: true };
  const s = plain(DocModel.itemState(it));
  assert.equal(s.state, 'plan-on-roadmap');
  assert.equal(statuses(s), track('dddwt'));
  assert.equal(s.stages.plan.key, 'issues');
  assert.equal(s.stages.plan.sub, '3');
  assert.equal(s.stages.build.key, 'on_roadmap');
  assert.deepEqual(s.actions, ['open-roadmap', 'view-issues']);
  assert.equal(s.waitsForOwner, false);
});

// #369 the card opens the plan (create-issues runs inside it, at the sign-off), never the step from the list
test('#331 itemState: an accepted plan never offers create-issues from the card, with or without issues', () => {
  const docs = planAccepted('2026-12-06-exportar-para-csv');
  const none = plain(DocModel.itemState({ item: '2026-12-06-exportar-para-csv', docs }));
  assert.equal(none.state, 'plan-ready');
  assert.deepEqual(none.actions, ['open-plan']);
  const origin = plain(DocModel.itemState({ docs, issue: '#1', issueState: 'open' }));
  assert.equal(origin.state, 'plan-ready', '#755 an origin is not a delivery');
  assert.deepEqual(origin.actions, ['open-plan']);
  for (const roadmap of [true, false, undefined]) {
    const s = plain(DocModel.itemState({ item: '2026-12-06-exportar-para-csv', docs, issues: [{ number: 19 }], ...(roadmap === undefined ? {} : { roadmap }) }));
    assert.equal(s.actions.includes('create-issues'), false, `roadmap ${roadmap}: ${s.state} offers create-issues`);
  }
});

test('#331 the new state has its words in both catalogs (badge, detail, sub-line, action)', () => {
  for (const lang of ['en', 'pt-BR']) {
    const catalog = require(`../i18n/${lang}.json`);
    for (const key of ['docs.badge_plan_on_roadmap', 'docs.detail_plan_on_roadmap', 'docs.sub_on_roadmap', 'docs.action_open_roadmap']) assert.ok(catalog[key], `${lang}: ${key}`);
  }
});

test('#319 filterCounts: no items, every count 0', () => {
  assert.equal(typeof DocModel.filterCounts, 'function', 'DocModel.filterCounts is not exported');
  assert.deepEqual(plain(DocModel.filterCounts([])), { all: 0, you: 0, running: 0, done: 0, stopped: 0, paused: 0 });
});
