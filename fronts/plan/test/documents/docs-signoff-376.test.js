// #376 Plan sign-off follows design frame C5b (craftorio-docs assets/issues/editor-redesign/C5b.dc.html: planTitle,
// ilangs, planRows, the score verdict). Acceptance tests written before the code, for
// fronts/plan/views/docs/docs-signoff.js (window.DocsSignoff, #331's module: docs-signoff-331.test.js and
// docs-signoff-page-331.test.js keep its earlier contract). The whole page (the editor's area, the gate card, the
// stepper) is renderer-docs-signoff-376.test.js; the roadmap item the engine makes is plan-signoff-376.test.js.
//
// The contract (the developer implements exactly this; new catalog keys go in packages/shared/i18n en.json /
// pt-BR.json under docs.signoff_*):
// The module may now read app.js's window.I18n (packages/shared/i18n.js: getLanguage, formatNumber); this test's vm
// sandbox gives it besides #331's globals (t, esc, DocModel, RoadmapModel).
//
// preview({ issues, language, epic, stage, roadmap, repo? }) keeps #331's fields and gains:
//   - heading: "Ao aceitar, estas issues serão criadas" (en "When you accept, these issues will be created");
//   - repo: the project's repository as "owner/name" from its URL (https://github.com/o/r, …/r.git,
//     git@github.com:o/r.git → "o/r"); '' without one;
//   - each row gains `status`: "será criada" (en "will be created"), a skipped one "não será criada: <skip>" (en "will
//     not be created: <skip>"), <skip> the step's own `skip` text.
// creating({ issues, language, created }) → the state between the accept and the issues created (~50 s):
//   - issues/language as preview's; created: how many of the issues to create are created so far (0..count);
//   → { heading: "Criando as issues…" (en "Creating the issues…"), progress: "<created> de <count>" (en "<created> of
//       <count>"), rows: [{ title, status }] }: one row per step, in order; a skipped step keeps "não será criada:
//       <skip>"; of the issues to create, the first `created` are "criada" (en "created"), the next one "criando…"
//       (en "creating…"), the rest "na vez" (en "queued").
// scoreBand(score) → the reviewer's score band: null without a score (null / undefined / ''); else { score, verdict,
//   label }: score in the UI language (I18n.formatNumber: pt-BR "9,7", en "9.7"); verdict ≥ 9 "Pronto para aceitar",
//   ≥ 7 "Bom · com ressalvas", else "Precisa de ajustes" (the docs.verdict_* texts); label "nota <score> · <verdict>"
//   (en "score <score> · <verdict>").
// defaultLanguage(uiLang, settings?) → the issues' language selected when the sign-off opens: an explicit
//   settings.language.issues ('en' or 'pt-BR', not 'interface') wins; otherwise 'pt-BR' for a Portuguese interface
//   (uiLang starting with "pt"), 'en' for any other.
// executionMode({ source, translation }) → 'together' by default (#331 on main: every filed issue goes in ONE roadmap
//   item, one run, one PR), and when the plan recommends one PR for all its steps. 'each' only when the plan (its
//   source or its pt-BR translation), read sentence by sentence (a sentence ends at ".", ";" or a line break):
//   - explicitly splits the work into separate PRs: a sentence where the PRs follow the parts of the work ("One PR per
//     front", "one PR each", "Each step ships as one PR", "Ship the steps as separate PRs", "Um PR por passo", "Cada
//     passo vira um PR", "PRs separados por passo"); a "per"/"each"/"por"/"cada" that does not split the PRs ("The PR
//     closes each issue", "O PR é revisado por duas pessoas", "Tudo em um PR, revisado por duas pessoas") is not one;
//   - or turns down the one PR for all: a sentence naming one PR for all of it (EN "one PR" / "a single PR" / "one
//     pull request"; PT "um PR" / "um PR só" / "um único PR"; with EN "for all", "everything", "all (the) steps"; PT
//     "todos", "tudo") that rejects it (EN "rejected", "not", "instead of", "alternative", "avoid"; PT "rejeitad…",
//     "não", "em vez de", "alternativa", "evitar").
//   A plan that says nothing about PRs, an empty one, or one PR for a single part ("Deliver the CSV builder as a
//   single PR") stays 'together'. (Review of #376, round 6, after the rebase on main e32ccd72d.)
//
// Page part (create(ctx), as docs-signoff-page-331.test.js drives it), in a pt-BR interface:
//   - Only an approved plan has a preview. Its label, epic and numbered rows identify the proposed issues.
//   - The score belongs to the review, not the issue list.
//   - After createIssues(o) and until the record has its result: html(o) is the creating state (data-testid=
//     "signoff-creating") with "Criando as issues…", the progress ("0 de 2" while the record reports none) and the
//     rows' statuses ("criando…" first, "na vez" after), never '';
//   - choose(o) sends choices { epic, stage, language, execution }: execution = executionMode of the plan's source and
//     translation (o.data.source.markdown, o.data.translation?.markdown).
//   Review of #376, the creating state's edges:
//   - a plan with no issue to create (every step skipped, count 0): after choose(o) the page never shows the creating
//     state ("signoff-creating", "Criando as issues…", "0 de 0");
//   - the run ends without a result (the record read by the poll answers { live: false }): the page calls ctx.render()
//     and leaves the creating state (html(o) no longer holds "signoff-creating");
//   - (a failed accept after choose(o), acceptDoc or resolveApproval rejecting, gives the preview back: the whole page,
//     renderer-docs-signoff-376.test.js).
//   - #369 request(o) of an accepted plan with no run (opened from its card) carries the plan's execution mode as
//     "execution: together" / "execution: each" (executionMode of its source and translation).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FILE = path.join(__dirname, '..', '..', 'views', 'docs', 'docs-signoff.js');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function sandboxOf(lang, extra = {}) {
  const i18n = require('@craftorio/shared/i18n');
  i18n.setLanguage(lang);
  const sandbox = {
    esc,
    t: (...a) => i18n.t(...a),
    I18n: i18n,
    DocModel: require('@craftorio/shared/doc-model'),
    RoadmapModel: require('@craftorio/shared/roadmap-model'),
    console,
    ...extra,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(FILE, 'utf8'), sandbox, { filename: FILE });
  assert.ok(sandbox.DocsSignoff, 'docs-signoff.js sets window.DocsSignoff');
  return sandbox;
}
const load = (lang = 'pt-BR') => sandboxOf(lang).DocsSignoff;
const fn = (S, name) => {
  assert.equal(typeof S[name], 'function', `DocsSignoff.${name} is not exported`);
  return S[name];
};

test.afterEach(() => require('@craftorio/shared/i18n').setLanguage('en'));

// the plan's steps, each skipped one with its reason in the UI language (steps() writes them so)
const stepsIn = (lang) => [
  { titles: { en: 'Prepare the sample data', 'pt-BR': 'Preparar os dados de exemplo' }, labels: ['enhancement'], skip: lang === 'en' ? 'already done' : 'já feito' },
  { titles: { en: 'Summary calculations', 'pt-BR': 'Contas do resumo' }, labels: ['enhancement'] },
  { titles: { en: 'Screen and menu entry', 'pt-BR': 'Tela e item do menu' }, labels: ['enhancement', 'ui'] },
  { titles: { en: 'Acceptance tests', 'pt-BR': 'Testes de aceitação' }, labels: ['test'], skip: lang === 'en' ? 'already #8' : 'já é #8' },
  { titles: { en: 'Docs and version', 'pt-BR': 'Documentação e versão' }, labels: ['documentation'] },
];
const NEW_EPIC = { isNew: true, title: 'Resumo do mês' };
const EMPTY = { state: 'planned', stages: [] };
const base = (lang, over = {}) => ({ issues: stepsIn(lang), language: lang, epic: NEW_EPIC, stage: 'new', roadmap: EMPTY, ...over });

// ---- 1. the preview's heading ----------------------------------------------------------------------

test('#376 preview: the heading reads "Estas issues serão criadas"', () => {
  assert.equal(load('pt-BR').preview(base('pt-BR')).heading, 'Estas issues serão criadas'); // #746: the preview comes after the approve
});

test('#376 preview (en): the heading reads "These issues will be created"', () => {
  assert.equal(load('en').preview(base('en')).heading, 'These issues will be created'); // #746: the preview comes after the approve
});

// ---- 5. each row says whether it will be created, and the repository -------------------------------

test('#376 preview: each row says "será criada" or "não será criada: <why>"', () => {
  const v = load('pt-BR').preview(base('pt-BR'));
  assert.deepEqual(Array.from(v.rows, (r) => r.status), [
    'não será criada: já feito', 'será criada', 'será criada', 'não será criada: já é #8', 'será criada',
  ]);
});

test('#376 preview (en): each row says "will be created" or "will not be created: <why>"', () => {
  const v = load('en').preview(base('en'));
  assert.deepEqual(Array.from(v.rows, (r) => r.status), [
    'will not be created: already done', 'will be created', 'will be created', 'will not be created: already #8', 'will be created',
  ]);
});

test('#376 preview: the repository the issues go to, as owner/name', () => {
  const S = load('pt-BR');
  assert.equal(S.preview(base('pt-BR', { repo: 'https://github.com/eduardogalbiati/craftorio-demo' })).repo, 'eduardogalbiati/craftorio-demo');
  assert.equal(S.preview(base('pt-BR', { repo: 'https://github.com/eduardogalbiati/craftorio-demo.git' })).repo, 'eduardogalbiati/craftorio-demo');
  assert.equal(S.preview(base('pt-BR', { repo: 'git@github.com:eduardogalbiati/craftorio-demo.git' })).repo, 'eduardogalbiati/craftorio-demo');
  assert.equal(S.preview(base('pt-BR')).repo, '');
});

// ---- 4. Issue titles follow the project language regardless of UI language.
test('#376 preview: the configured language selects the titles in either interface', () => {
  assert.equal(load('pt-BR').preview(base('pt-BR', { language: 'en' })).rows[1].title, 'Summary calculations');
  assert.equal(load('en').preview(base('en', { language: 'pt-BR' })).rows[1].title, 'Contas do resumo');
});

test('#376 defaultLanguage: Português for a pt-BR interface, English otherwise', () => {
  const defaultLanguage = fn(load('pt-BR'), 'defaultLanguage');
  assert.equal(defaultLanguage('pt-BR'), 'pt-BR');
  assert.equal(defaultLanguage('pt-BR', { language: { issues: 'interface' } }), 'pt-BR');
  assert.equal(defaultLanguage('pt-BR', {}), 'pt-BR');
  assert.equal(defaultLanguage('en'), 'en');
  assert.equal(defaultLanguage(undefined), 'en');
});

test('#376 defaultLanguage: an explicit issues language in the settings wins', () => {
  const defaultLanguage = fn(load('pt-BR'), 'defaultLanguage');
  assert.equal(defaultLanguage('pt-BR', { language: { issues: 'en' } }), 'en');
  assert.equal(defaultLanguage('en', { language: { issues: 'pt-BR' } }), 'pt-BR');
});

// ---- 2. the score band ------------------------------------------------------------------------------

test('#376 scoreBand: "nota 9,7 · Pronto para aceitar" (≥ 9), with the decimal comma', () => {
  const scoreBand = fn(load('pt-BR'), 'scoreBand');
  const b = scoreBand(9.7);
  assert.equal(b.score, '9,7');
  assert.equal(b.verdict, 'Pronto para aprovar'); // #566: "aceitar" became "aprovar"
  assert.equal(b.label, 'nota 9,7 · Pronto para aprovar'); // #566: "aceitar" became "aprovar"
  assert.equal(scoreBand(9).label, 'nota 9 · Pronto para aprovar'); // #566: "aceitar" became "aprovar"
});

test('#376 scoreBand: ≥ 7 "Bom · com ressalvas", below "Precisa de ajustes"', () => {
  const scoreBand = fn(load('pt-BR'), 'scoreBand');
  assert.equal(scoreBand(7.8).label, 'nota 7,8 · Bom · com ressalvas');
  assert.equal(scoreBand(7).label, 'nota 7 · Bom · com ressalvas');
  assert.equal(scoreBand(6.2).label, 'nota 6,2 · Precisa de ajustes');
});

test('#376 scoreBand (en): "score 9.7 · Ready to accept"; none without a score', () => {
  const scoreBand = fn(load('en'), 'scoreBand');
  assert.equal(scoreBand(9.7).label, 'score 9.7 · Ready to approve'); // #566: "accept" became "approve"
  assert.equal(scoreBand(6.2).label, 'score 6.2 · Needs changes');
  assert.equal(scoreBand(null), null);
  assert.equal(scoreBand(undefined), null);
  assert.equal(scoreBand(''), null);
});

// ---- 6. creating the issues -------------------------------------------------------------------------

test('#376 creating: "Criando as issues…", "1 de 3", rows criada / criando… / na vez, the skipped kept', () => {
  const creating = fn(load('pt-BR'), 'creating');
  const v = creating({ issues: stepsIn('pt-BR'), language: 'pt-BR', created: 1 });
  assert.equal(v.heading, 'Criando as issues…');
  assert.equal(v.progress, '1 de 3');
  assert.deepEqual(Array.from(v.rows, (r) => r.title), stepsIn('pt-BR').map((s) => s.titles['pt-BR']));
  assert.deepEqual(Array.from(v.rows, (r) => r.status), [
    'não será criada: já feito', 'criada', 'criando…', 'não será criada: já é #8', 'esperando', // #566: "na vez" became "esperando"
  ]);
});

test('#376 creating: none created yet, the first is "criando…"; all created, "3 de 3"', () => {
  const creating = fn(load('pt-BR'), 'creating');
  const start = creating({ issues: stepsIn('pt-BR'), language: 'pt-BR', created: 0 });
  assert.equal(start.progress, '0 de 3');
  assert.deepEqual(Array.from(start.rows, (r) => r.status).filter((s) => !s.startsWith('não')), ['criando…', 'esperando', 'esperando']); // #566: "na vez" became "esperando"
  const end = creating({ issues: stepsIn('pt-BR'), language: 'pt-BR', created: 3 });
  assert.equal(end.progress, '3 de 3');
  assert.deepEqual(Array.from(end.rows, (r) => r.status).filter((s) => !s.startsWith('não')), ['criada', 'criada', 'criada']);
});

test('#376 creating (en): "Creating the issues…", "1 of 3", created / creating… / queued', () => {
  const creating = fn(load('en'), 'creating');
  const v = creating({ issues: stepsIn('en'), language: 'en', created: 1 });
  assert.equal(v.heading, 'Creating the issues…');
  assert.equal(v.progress, '1 of 3');
  assert.deepEqual(Array.from(v.rows, (r) => r.status), [
    'will not be created: already done', 'created', 'creating…', 'will not be created: already #8', 'waiting', // #566: "queued" became "waiting"
  ]);
});

// ---- 7. the execution mode the plan recommends ------------------------------------------------------

const planWith = (line) => ['# Plan', '', '## Order of work', '', '1. Summary calculations', '2. Screen and menu entry', '', '## Risks', '', line, ''].join('\n');

test('#376 executionMode: the plan recommends one PR for all → "together"', () => {
  const executionMode = fn(load('pt-BR'), 'executionMode');
  assert.equal(executionMode({ source: planWith('**Recommended:** one PR for all the steps.') }), 'together');
  assert.equal(executionMode({ source: planWith('Deliver all the steps as a single PR.') }), 'together');
  assert.equal(executionMode({ source: planWith('Ship everything in one pull request.') }), 'together');
  assert.equal(executionMode({ source: planWith('Nothing about it.'), translation: planWith('**Recomendado:** um PR só para todos os passos.') }), 'together');
  assert.equal(executionMode({ source: planWith('Nothing about it.'), translation: planWith('Tudo num único PR.') }), 'together');
});

test('#376 executionMode: the one PR for all turned down → "each" (review of #376)', () => {
  const executionMode = fn(load('pt-BR'), 'executionMode');
  assert.equal(executionMode({ source: planWith('Rejected: one PR for everything (too big to review).') }), 'each');
  assert.equal(executionMode({ source: planWith('Alternative considered: a single PR for all the steps, too big.') }), 'each');
  assert.equal(executionMode({ source: planWith('Do not ship it as one PR for all the steps.') }), 'each');
  assert.equal(executionMode({ source: planWith('Nothing about it.'), translation: planWith('Rejeitado: um PR só para tudo.') }), 'each');
  assert.equal(executionMode({ source: planWith('Nothing about it.'), translation: planWith('Não entregar tudo num único PR.') }), 'each');
});

test('#376 executionMode: separate PRs recommended explicitly → "each"', () => {
  const executionMode = fn(load('pt-BR'), 'executionMode');
  assert.equal(executionMode({ source: planWith('One PR per front.') }), 'each');
  assert.equal(executionMode({ source: planWith('The suites move, one PR each.') }), 'each');
  assert.equal(executionMode({ source: planWith('Each step ships as one PR.') }), 'each');
  assert.equal(executionMode({ source: planWith('Nothing about it.'), translation: planWith('Um PR por passo.') }), 'each');
  assert.equal(executionMode({ source: planWith('Nothing about it.'), translation: planWith('Cada passo vira um PR.') }), 'each');
  assert.equal(executionMode({ source: planWith('Ship the steps as separate PRs.') }), 'each');
  assert.equal(executionMode({ source: planWith('Nothing about it.'), translation: planWith('PRs separados por passo.') }), 'each');
});

test('#376 executionMode: "per"/"each"/"por"/"cada" in a PR sentence that does not split the work → "together" (review of #376)', () => {
  const executionMode = fn(load('pt-BR'), 'executionMode');
  assert.equal(executionMode({ source: planWith('Nothing about it.'), translation: planWith('O PR é revisado por duas pessoas.') }), 'together');
  assert.equal(executionMode({ source: planWith('The PR closes each issue.') }), 'together');
  assert.equal(executionMode({ source: planWith('Nothing about it.'), translation: planWith('Tudo em um PR, revisado por duas pessoas.') }), 'together');
});

test('#376 executionMode: nothing said about PRs, an empty plan or one PR for a single part → "together" (#331\'s one item)', () => {
  const executionMode = fn(load('pt-BR'), 'executionMode');
  assert.equal(executionMode({ source: planWith('Nothing about it.') }), 'together');
  assert.equal(executionMode({ source: planWith('Nothing about it.'), translation: planWith('Nada sobre isso.') }), 'together');
  assert.equal(executionMode({ source: '' }), 'together');
  assert.equal(executionMode({ source: planWith('Deliver the CSV builder as a single PR.') }), 'together');
});

// ---- the page part (create(ctx)), as docs-signoff-page-331.test.js drives it, in pt-BR -----------------

const PROJECT = 'proj';
const ITEM = '2026-12-06-resumo-do-mes';
const PLAN = ['# Plan', '', '## Order of work', '', '1. Summary calculations', '2. Docs and version', ''].join('\n');
const PLAN_ONE_PR = ['# Plan', '', '## Order of work', '', '1. Summary calculations', '2. Docs and version', '', '## Risks', '', '**Recommended:** one PR for all the steps.', ''].join('\n');
const PLAN_PER_STEP = ['# Plan', '', '## Order of work', '', '1. Summary calculations', '2. Docs and version', '', '## Risks', '', 'One PR per step.', ''].join('\n');

function page(api, lang = 'pt-BR') {
  const timers = [];
  const S = sandboxOf(lang, {
    errMsg: (e) => String(e?.message || e),
    DocsPrimary: { yesNoGate: () => false, atLastStage: () => false },
    api,
    setTimeout: (f) => { timers.push(f); return timers.length; },
    clearTimeout: () => {},
  });
  const docs = { projectId: PROJECT, items: [{ item: ITEM, title: 'Resumo do mês' }] };
  const renders = { count: 0 };
  const view = S.DocsSignoff.create({ docs, render: () => { renders.count += 1; }, error: () => {}, showView: () => {} });
  return { view, timers, renders };
}
const flush = async () => { for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r)); };
const gate = (over = {}) => ({ doc: 'plan', item: ITEM, runId: 'r1', gate: { id: 'g1' }, data: { source: { markdown: PLAN } }, ...over });
const API = { getBacklog: async () => ({ epics: [] }), getRoadmap: async () => EMPTY, planSignoff: async () => ({ live: true }), choosePlanSignoff: async () => ({}) };
const textOf = (html) => String(html).replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

async function shown(o, api = API) {
  const p = page(api);
  p.view.html(o);
  await flush();
  return { p, html: String(p.view.html(o)) };
}

// #746 the preview is the approved plan's (no gate: approving only saved it), "Criar issues" its main button
const approved = (over = {}) => ({ doc: 'plan', item: ITEM, runId: null, gate: null, data: { status: 'accepted', source: { file: `docs/work/${ITEM}/plan.md`, markdown: PLAN } }, ...over });

test('#746 page: the plan\'s gate shows no preview (approving only saves the plan)', async () => {
  const { html } = await shown(gate());
  assert.equal(/data-testid="signoff-preview"/.test(html), false, `preview at the gate: ${textOf(html)}`);
});

test('#376 #746 the approved plan previews both pending issues in order under their epic', async () => {
  const { html } = await shown(approved());
  assert.match(html, /data-testid="signoff-preview"[^>]*aria-label="Issues do plano"/);
  assert.match(html, /data-testid="signoff-epic"[^>]*>Resumo do mês</);
  // #797 each row's closed "What the issue says" (its body) left out: the row's own words
  const rows = Array.from(html.matchAll(/<li[^>]*data-testid="signoff-issue"[^>]*>([\s\S]*?)<\/li>/g), (m) => textOf(m[1].replace(/<details[\s\S]*?<\/details>/g, '')));
  assert.deepEqual(rows, ['01 Summary calculations', '02 Docs and version']);
  assert.doesNotMatch(html, /signoff-done|signoff-issue-label/);
});

test('#376 page: the preview asks no language question and omits the step hint', async () => {
  const { html } = await shown(approved());
  assert.match(html, /data-testid="signoff-issue-title"/);
  assert.doesNotMatch(html, /signoff-language|data-docs-signoff-lang|Uma issue por passo|Escrever as issues em/);
});

test('#376 page: the issue preview keeps the review score in the review only', async () => {
  const { html } = await shown(approved({ score: 9.7 }));
  assert.match(html, /data-testid="signoff-preview"/);
  assert.doesNotMatch(html, /signoff-score|nota 9,7|Pronto para aprovar/);
});

test('#376 page: between "Criar issues" and the issues, "Criando as issues…" with the progress, never empty', async () => {
  const api = { ...API, createBacklogIssue: () => new Promise(() => {}) }; // the epic's call still on its way
  const { p } = await shown(approved(), api);
  p.view.createIssues(approved());
  await flush();
  const html = String(p.view.html(approved()));
  assert.notEqual(html.trim(), '', 'the sign-off area is empty while the issues are created');
  assert.match(html, /data-testid="signoff-creating"/);
  const text = textOf(html);
  assert.ok(text.includes('Criando as issues…'), `creating text: ${text}`);
  assert.ok(text.includes('0 de 2'), `creating text: ${text}`);
  assert.ok(text.includes('criando…'), `creating text: ${text}`);
  assert.ok(text.includes('esperando'), `creating text: ${text}`); // #566: "na vez" became "esperando"
});

test('#376 page: the accept sends the plan\'s execution mode with the choices', async () => {
  const chosen = [];
  const api = { ...API, choosePlanSignoff: async (runId, choices) => { chosen.push(JSON.stringify(choices)); return {}; } };
  const one = await shown(gate({ data: { source: { markdown: PLAN_ONE_PR } } }), api);
  await one.p.view.choose(gate({ data: { source: { markdown: PLAN_ONE_PR } } }));
  const each = await shown(gate({ data: { source: { markdown: PLAN_PER_STEP } } }), api);
  await each.p.view.choose(gate({ data: { source: { markdown: PLAN_PER_STEP } } }));
  const silent = await shown(gate(), api);
  await silent.p.view.choose(gate());
  assert.equal(chosen.length, 3);
  assert.equal(JSON.parse(chosen[0]).execution, 'together');
  assert.equal(JSON.parse(chosen[1]).execution, 'each');
  assert.equal(JSON.parse(chosen[2]).execution, 'together');
});

// ---- review of #376: the creating state's edges, the #369 request ------------------------------------------

const PLAN_ALL_DONE = ['# Plan', '', '## Order of work', '', '1. Summary calculations', '2. Docs and version', '',
  '## Progress', '', '| Step | Status |', '|---|---|', '| 1. Summary calculations | done |', '| 2. Docs and version | done |', ''].join('\n');

test('#376 page: a plan with no issue to create never shows "Criando as issues… 0 de 0" after the accept', async () => {
  const o = gate({ data: { source: { markdown: PLAN_ALL_DONE } } });
  const { p } = await shown(o);
  await p.view.choose(o);
  const html = String(p.view.html(o));
  assert.equal(/data-testid="signoff-creating"/.test(html), false, `creating state with nothing to create: ${textOf(html)}`);
  assert.equal(textOf(html).includes('0 de 0'), false, `creating text: ${textOf(html)}`);
});

test('#746 page: approving the plan only keeps the choices (stage none): no creating state, nothing read again', async () => {
  const chosen = [];
  const api = { ...API, choosePlanSignoff: async (runId, choices) => { chosen.push(choices); return {}; } };
  const { p } = await shown(gate(), api);
  await p.view.choose(gate());
  assert.equal(chosen.length, 1);
  assert.equal(chosen[0].stage, 'none');
  assert.equal(/data-testid="signoff-creating"/.test(String(p.view.html(gate()))), false, 'creating state after the approve');
  assert.equal(p.timers.length, 0, 'the record is polled after the approve');
});

test('#746 page: a failed "Criar issues" leaves the creating state and says why', async () => {
  const { p } = await shown(approved(), { ...API, createBacklogIssue: async () => { throw new Error('boom'); } });
  await p.view.createIssues(approved());
  assert.equal(/data-testid="signoff-creating"/.test(String(p.view.html(approved()))), false, 'still "Criando as issues…" after the failure');
  assert.match(String(p.view.html(approved())), /data-testid="signoff-preview"/, 'the preview comes back for another try');
});

test('#746 page: "Criar issues" calls backlog:create-issue for the epic, then each step with its parent and key', async () => {
  const calls = [];
  let n = 0;
  const createBacklogIssue = async (projectId, title, body, labels, parent, stage, key) => {
    calls.push({ projectId, title, labels: [...(labels || [])], parent, stage, key });
    n += 1;
    return { issues: [{ number: n, title, key, local: true }] };
  };
  const { p } = await shown(approved(), { ...API, createBacklogIssue });
  await p.view.createIssues(approved());
  assert.equal(calls[0].title, 'Resumo do mês');
  assert.deepEqual(calls.map((c) => [c.labels.join(','), c.parent, c.stage, c.key]), [
    ['epic', null, null, `${ITEM}/epic`],
    ['enhancement', 1, null, `${ITEM}/1`],
    ['enhancement', 1, null, `${ITEM}/2`],
  ]);
  assert.match(calls[1].title, /^Resumo do mês: /);
  const done = textOf(p.view.html(approved()));
  assert.ok(done.includes('L-2') && done.includes('L-3'), `done state: ${done}`);
});

test('guided plan preview uses the Spec and counts each named file once, then shows saved local numbers', async () => {
  const markdown = '## Files that change\n- `src/a.js`\n- `src/b.js`\n## Order of work\n1. **Summary (R1).** Edit `src/a.js` and test `src/a.js`.';
  const o = approved({ showPlanIssues: true });
  o.data.source.markdown = markdown;
  const api = { ...API, readDoc: async () => ({ source: { markdown: '## Requirements\n- **R1.** Show the summary.' } }),
    getBacklog: async () => ({ projectId: PROJECT, local: true, issues: [] }) };
  const { html } = await shown(o, api);
  assert.match(html, /R1 · Show the summary/);
  assert.match(html, /1 arquivo previsto</);
  assert.match(html, /2 arquivos previstos no plano/);
  assert.doesNotMatch(html, /docs-issue-po/);
  const result = { created: [{ number: 31, local: true, title: 'Summary' }], epic: { number: 30, local: true, title: 'Resumo do mês' }, stage: null };
  const saved = await shown(o, { ...api, planSignoff: async () => ({ live: false, result }) });
  assert.match(saved.html, /data-testid="signoff-done"/);
  assert.match(saved.html, /L-31/);
  assert.match(saved.html, /data-testid="docs-put-in-stage"/);
  assert.match(saved.html, /data-testid="docs-roadmap-later"/);
});
