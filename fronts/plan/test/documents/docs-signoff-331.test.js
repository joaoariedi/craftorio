// #331 Plan sign-off: preview the issues, link the epic and put them on the roadmap (Plan & Design › Documents,
// design frame C5b). Acceptance tests written before the code, for the pure part of the NEW module
// fronts/plan/views/docs/docs-signoff.js; the engine side (the epic and the roadmap stage) is
// plan-signoff-331.test.js.
//
// The contract (the developer implements exactly this):
// Export: like docs-list.js / docs-changes.js, an IIFE over `typeof window !== 'undefined' ? window : globalThis`
//   setting window.DocsSignoff = { suggestEpic, preview, done, ... } (Node: module.exports may also be set). It reads
//   app.js's globals `t` and `esc`, window.DocModel (packages/shared/doc-model.js: issueRef) and window.RoadmapModel
//   (packages/shared/roadmap-model.js: currentStage, stageNumber, isRelease, ...); this test loads it in a bare vm
//   sandbox giving exactly those globals, the catalog of packages/shared/i18n (en.json / pt-BR.json).
//
// suggestEpic({ item, epics }) → the epic the plan's issues go under:
//   - item: a Documents item ({ item, title, issue? }; `issue` the front matter value, e.g.
//     "#12 (phase 1 of epic #9)" or "#9"); epics: the Backlog's synced epics ([{ id, number, title, url }]);
//   - the intent's existing epic first: DocModel.issueRef(item.issue)'s `epic`, else the ref itself, when its number
//     is one of `epics` → { isNew: false, id, number, title, url } (that epic's);
//   - otherwise → { isNew: true, title: item.title }.
// preview({ issues, language, epic, stage, roadmap }) → the sign-off's view model, before the click:
//   - issues: the plan's steps [{ titles: { en, 'pt-BR' }, labels: string[], skip?: string }] (`skip`: why the step
//     files no issue: already done / already an issue);
//   - language: 'en' | 'pt-BR', the issues' language chosen right there; epic: suggestEpic's answer;
//   - stage: 'new' | 'next' | 'none'; roadmap: the project's roadmap ({ state, stages }, roadmap.js's shape);
//   → { count, rows: [{ title, labels, skipped }], epicLabel, stageOptions: [{ id, label, on }], stageNote,
//       acceptLabel }:
//     count: the issues that will be created (skipped steps left out); rows: one per step, title in `language`;
//     epicLabel: "#<n> · <title>" for an existing epic, "new epic: <title>" (pt-BR "novo épico: <title>");
//     stageOptions: 'new' ("Stage <N> · new", N = the roadmap's stage count + 1), 'next' ("Stage <M> · next open",
//       M the number of the first enabled, non-release stage after the current one whose items are all planned;
//       the option is absent when there is none) and 'none' ("Don't put on the roadmap now"); `on` the chosen one;
//     stageNote: with a stage chosen on a running roadmap, the issues enter after the current stage and nothing
//       starts by itself; with 'none', they are created and linked to the epic but stay out of the roadmap;
//     acceptLabel: names the count and follows the stage (exact strings asserted below).
// done({ created, epic, stage }) → the done state's view model:
//   - created: [{ number, url, title }]; epic: { number, title, url }; stage: { number } or null (left out);
//   → { rows: [{ ref: '#<n>', title, url }], epicLabel: '#<n> · <title>', epicUrl, where, action: { id, label } }:
//     where "In stage <N> of the Roadmap" (pt-BR "Na etapa <N> do Roadmap"), null when left out;
//     action { id: 'open-roadmap', label: 'Open the Roadmap' } or, left out, { id: 'put-on-roadmap', label: 'Put on
//     the roadmap' } (pt-BR "Abrir o Roadmap" / "Colocar no roadmap").
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FILE = path.join(__dirname, '..', '..', 'views', 'docs', 'docs-signoff.js');

function load(lang = 'en') {
  const i18n = require('@craftorio/shared/i18n');
  i18n.setLanguage(lang);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const sandbox = {
    esc,
    t: (...a) => i18n.t(...a),
    DocModel: require('@craftorio/shared/doc-model'),
    RoadmapModel: require('@craftorio/shared/roadmap-model'),
    console,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(FILE, 'utf8'), sandbox, { filename: FILE });
  assert.ok(sandbox.DocsSignoff, 'docs-signoff.js sets window.DocsSignoff');
  return sandbox.DocsSignoff;
}

test.afterEach(() => require('@craftorio/shared/i18n').setLanguage('en'));

// ---- the plan's issues read from plan.md (steps) ------------------------------------------------------

const PLAN = [
  '# Plan', '', '## Order of work', '', '1. Summary calculations.', '2. Screen and menu entry', '3. Docs and version', '',
  '## Progress', '', '| Step | Status |', '|---|---|', '| 1. Summary calculations | done |', '| 2. Screen and menu entry | planned |', '',
].join('\n');
const PLAN_PT = ['# Plano', '', '## Ordem do trabalho', '', '1. Contas do resumo', '2. Tela e item do menu', '3. Documentação e versão', ''].join('\n');

test('#331 steps: one issue per step of the order of work, titled "<item>: <step>" in both languages', () => {
  const { steps } = load();
  const out = steps({ source: PLAN, translation: PLAN_PT, title: 'Monthly summary' });
  assert.deepEqual(Array.from(out, (s) => s.titles.en), ['Monthly summary: Summary calculations', 'Monthly summary: Screen and menu entry', 'Monthly summary: Docs and version']);
  assert.deepEqual(Array.from(out, (s) => s.titles['pt-BR']), ['Monthly summary: Contas do resumo', 'Monthly summary: Tela e item do menu', 'Monthly summary: Documentação e versão']);
});

test('#331 steps: a step the plan\'s Progress marks done files no issue and leaves the button\'s count', () => {
  const { steps, preview } = load();
  const out = steps({ source: PLAN, translation: PLAN_PT, title: 'Monthly summary' });
  assert.deepEqual(Array.from(out, (s) => !!s.skip),[true, false, false]);
  const v = preview({ issues: out, language: 'en', epic: { isNew: true, title: 'Monthly summary' }, stage: 'new', roadmap: { state: 'planned', stages: [] } });
  assert.equal(v.count, 2);
  assert.equal(v.acceptLabel, 'Create issues'); // #746: the preview comes after the approve, its verb "Create issues"
});

// the rehearsal's plan (craftorio-demo, Exportar para CSV): steps with a bold name, requirements and Markdown
const CSV_PLAN = [
  '# Plan: Exportar para CSV', '', '## Order of work', '',
  '1. **CSV builder** (R2, R3, R4). Create `src/csv.js` with the rows and the header.',
  '2. **Export button**: add it to the list screen, `src/list.js`.',
  '3. Docs and version — README and the [changelog](CHANGELOG.md).', '',
].join('\n');
const CSV_PLAN_PT = [
  '# Plano: Exportar para CSV', '', '## Ordem do trabalho', '',
  '1. **Gerador de CSV** (R2, R3, R4). Criar `src/csv.js` com as linhas e o cabeçalho.',
  '2. **Botão Exportar**: na tela da lista, `src/list.js`.',
  '3. Documentação e versão — README e o [changelog](CHANGELOG.md).', '',
].join('\n');

test('#331 steps: the preview titles are exactly the created ones, "<title>: <step name>", Markdown stripped', () => {
  const { steps, preview } = load();
  const out = steps({ source: CSV_PLAN, translation: CSV_PLAN_PT, title: 'Exportar para CSV' });
  assert.deepEqual(Array.from(out, (s) => s.titles.en), ['Exportar para CSV: CSV builder', 'Exportar para CSV: Export button', 'Exportar para CSV: Docs and version']);
  assert.deepEqual(Array.from(out, (s) => s.titles['pt-BR']), ['Exportar para CSV: Gerador de CSV', 'Exportar para CSV: Botão Exportar', 'Exportar para CSV: Documentação e versão']);
  const v = preview({ issues: out, language: 'pt-BR', epic: { isNew: true, title: 'Exportar para CSV' }, stage: 'new', roadmap: { state: 'planned', stages: [] } });
  assert.deepEqual(Array.from(v.rows, (r) => r.title), ['Exportar para CSV: Gerador de CSV', 'Exportar para CSV: Botão Exportar', 'Exportar para CSV: Documentação e versão']);
  for (const r of v.rows) assert.doesNotMatch(r.title, /[*`[\]]/, `raw Markdown in "${r.title}"`);
});

test('#331 stepName: the bold lead, else the text up to a colon, dash, parenthesis or sentence end', () => {
  const { stepName } = load();
  assert.equal(stepName('**CSV builder** (R2, R3, R4). Create `src/csv.js` …'), 'CSV builder');
  assert.equal(stepName('Show the goals: a screen'), 'Show the goals');
  assert.equal(stepName('Summary calculations'), 'Summary calculations');
  assert.equal(stepName('Wire `export_csv` (R1)'), 'Wire export_csv');
  assert.equal(stepName('Write the docs. Then bump the version'), 'Write the docs');
});

test('#331 the filer titles the issues as the preview does, from the chosen language\'s plan (write-doc.yaml)', () => {
  const yaml = fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'workflows', 'write-doc.yaml'), 'utf8');
  const prompt = yaml.slice(yaml.indexOf('- id: file_issues'), yaml.indexOf('output_schema:', yaml.indexOf('- id: file_issues')));
  assert.doesNotMatch(prompt, /not its translation/, 'the filer is no longer told to keep plan.md\'s English name');
  assert.match(prompt, /plan\.pt-BR\.md/, 'the Portuguese titles come from the translation');
  assert.match(prompt, /bold lead/, 'the short name follows the preview\'s rule');
  assert.match(prompt, /stepName/, 'it names the preview\'s rule');
});

const STEPS = [
  { titles: { en: 'Prepare the sample data', 'pt-BR': 'Preparar os dados de exemplo' }, labels: ['enhancement'], skip: 'already done' },
  { titles: { en: 'Summary calculations', 'pt-BR': 'Contas do resumo' }, labels: ['enhancement'] },
  { titles: { en: 'Screen and menu entry', 'pt-BR': 'Tela e item do menu' }, labels: ['enhancement', 'ui'] },
  { titles: { en: 'Acceptance tests', 'pt-BR': 'Testes de aceitação' }, labels: ['test'], skip: 'already #8' },
  { titles: { en: 'Docs and version', 'pt-BR': 'Documentação e versão' }, labels: ['documentation'] },
];
const EXISTING = { isNew: false, id: '#9', number: 9, title: 'Monthly summary', url: 'https://github.com/o/r/issues/9' };
const NEW_EPIC = { isNew: true, title: 'Monthly summary' };

const item = (status, over = {}) => ({ id: `i-${Math.random()}`, workflow: 'software-development.yaml', number: 1, issues: [{ number: 1 }], status, runId: status === 'planned' ? null : 'run-1', ...over });
// a running roadmap: stage 1 runs (one item running, one still planned), stage 2 is all planned
const RUNNING = { state: 'running', stages: [
  { id: 's1', name: '', items: [item('running', { number: 1 }), item('planned', { number: 2 })] },
  { id: 's2', name: '', items: [item('planned', { number: 3 })] },
] };
// a planned roadmap whose only stage is all done: no open stage left
const ALL_DONE = { state: 'done', stages: [{ id: 's1', name: '', items: [item('done', { number: 1 })] }] };
const EMPTY = { state: 'planned', stages: [] };

const base = (over = {}) => ({ issues: STEPS, language: 'en', epic: EXISTING, stage: 'new', roadmap: RUNNING, ...over });

// ---- Preview before the click -------------------------------------------------------------------

test('#331 preview: lists every step of the plan with its title and labels, the count leaves out the skipped ones', () => {
  const S = load();
  const v = S.preview(base());
  assert.equal(v.count, 3);
  assert.equal(v.rows.length, 5);
  assert.deepEqual(v.rows.map((r) => r.title), STEPS.map((s) => s.titles.en));
  assert.deepEqual(v.rows.map((r) => !!r.skipped), [true, false, false, true, false]);
  assert.deepEqual([...v.rows[2].labels], ['enhancement', 'ui']);
});

test('#331 preview: the issues\' language chosen right there gives the rows\' titles', () => {
  const S = load();
  const v = S.preview(base({ language: 'pt-BR' }));
  assert.deepEqual(v.rows.map((r) => r.title), STEPS.map((s) => s.titles['pt-BR']));
});

test('#331 preview: the accept button is "Create issues" whatever the count (#746: the plan is approved before)', () => {
  const S = load();
  assert.equal(S.preview(base({ stage: 'none' })).acceptLabel, 'Create issues');
  const one = [STEPS[1]];
  assert.equal(S.preview(base({ stage: 'none', issues: one })).acceptLabel, 'Create issues');
});

test('#331 preview: the accept button no longer follows the stage choice (the Roadmap is its own step)', () => {
  const S = load();
  assert.equal(S.preview(base({ stage: 'new' })).acceptLabel, 'Create issues'); // #746
  assert.equal(S.preview(base({ stage: 'next' })).acceptLabel, 'Create issues'); // #746
});

test('#331 preview: with every step skipped the button is the plain accept', () => {
  const S = load();
  assert.equal(S.preview(base({ issues: [STEPS[0], STEPS[3]], stage: 'none' })).acceptLabel, 'Approve the plan'); // #566: "accept" became "approve"
});

test('#331 preview (pt-BR): the owner\'s button texts', () => {
  const S = load('pt-BR');
  assert.equal(S.preview(base({ stage: 'none' })).acceptLabel, 'Criar issues'); // #746
  assert.equal(S.preview(base({ stage: 'new' })).acceptLabel, 'Criar issues'); // #746
});

// ---- Epic -----------------------------------------------------------------------------------------

test('#331 suggestEpic: the intent\'s existing epic is suggested first', () => {
  const S = load();
  const epics = [{ id: '#4', number: 4, title: 'Other', url: 'https://github.com/o/r/issues/4' }, { id: '#9', number: 9, title: 'Monthly summary', url: 'https://github.com/o/r/issues/9' }];
  const phase = S.suggestEpic({ item: { item: '2026-12-06-monthly-summary', title: 'Monthly summary', issue: '#12 (phase 1 of epic #9)' }, epics });
  assert.equal(phase.isNew, false);
  assert.equal(phase.number, 9);
  assert.equal(phase.title, 'Monthly summary');
  const own = S.suggestEpic({ item: { item: 'x', title: 'Anything', issue: '#9' }, epics });
  assert.equal(own.isNew, false);
  assert.equal(own.number, 9);
});

test('#331 suggestEpic: without an epic of the intent, a new epic named after the item', () => {
  const S = load();
  const none = S.suggestEpic({ item: { item: 'x', title: 'Monthly summary' }, epics: [{ id: '#4', number: 4, title: 'Other' }] });
  assert.equal(none.isNew, true);
  assert.equal(none.title, 'Monthly summary');
  // an issue that is not one of the synced epics is not an epic
  const plain = S.suggestEpic({ item: { item: 'x', title: 'Monthly summary', issue: '#12' }, epics: [{ id: '#4', number: 4, title: 'Other' }] });
  assert.equal(plain.isNew, true);
});

test('#331 preview: the epic the issues go under, existing ("#9 · title") or "new epic: <title>"', () => {
  assert.equal(load().preview(base({ epic: EXISTING })).epicLabel, '#9 · Monthly summary');
  assert.equal(load().preview(base({ epic: NEW_EPIC })).epicLabel, 'new epic: Monthly summary');
  assert.equal(load('pt-BR').preview(base({ epic: NEW_EPIC })).epicLabel, 'novo épico: Monthly summary');
});

// ---- Roadmap stage --------------------------------------------------------------------------------

test('#331 preview: the stage control offers a new stage, the next open stage and "not on the roadmap now"', () => {
  const S = load();
  const v = S.preview(base({ stage: 'next' }));
  const ids = v.stageOptions.map((o) => o.id);
  assert.deepEqual(ids, ['new', 'next', 'none']);
  const [fresh, next, none] = v.stageOptions;
  assert.match(fresh.label, /Stage 3\b/); // two stages: the new one is the third
  assert.match(fresh.label, /new/i);
  assert.match(next.label, /Stage 2\b/); // stage 1 runs, stage 2 is all planned
  assert.match(next.label, /next open/i);
  assert.equal(none.label, 'Don\'t put on the roadmap now');
  assert.deepEqual(v.stageOptions.map((o) => !!o.on), [false, true, false]);
});

test('#331 preview: the next open stage is never the running one, and absent when no stage is open', () => {
  const S = load();
  const running = { state: 'running', stages: [{ id: 's1', name: '', items: [item('running'), item('planned', { number: 2 })] }] };
  assert.deepEqual(S.preview(base({ roadmap: running })).stageOptions.map((o) => o.id), ['new', 'none']);
  assert.deepEqual(S.preview(base({ roadmap: ALL_DONE })).stageOptions.map((o) => o.id), ['new', 'none']);
  const empty = S.preview(base({ roadmap: EMPTY }));
  assert.deepEqual(empty.stageOptions.map((o) => o.id), ['new', 'none']);
  assert.match(empty.stageOptions[0].label, /Stage 1\b/);
});

test('#331 preview (pt-BR): the stage options', () => {
  const v = load('pt-BR').preview(base({ stage: 'new' }));
  assert.match(v.stageOptions[0].label, /Etapa 3\b/);
  assert.match(v.stageOptions[1].label, /Etapa 2\b/);
  assert.equal(v.stageOptions[2].label, 'Não colocar no roadmap agora');
});

// ---- Running roadmap ------------------------------------------------------------------------------

test('#331 preview: on a running roadmap the note says the issues enter after the current stage, nothing starts by itself', () => {
  const S = load();
  for (const stage of ['new', 'next']) {
    const note = S.preview(base({ stage })).stageNote;
    assert.match(note, /after the current stage/i);
    assert.match(note, /nothing starts by itself/i);
  }
  const pt = load('pt-BR').preview(base({ stage: 'new' })).stageNote;
  assert.match(pt, /depois da etapa atual/i);
  assert.match(pt, /nada começa sozinho/i);
});

test('#331 preview: a roadmap that does not run says nothing about a current stage', () => {
  const note = load().preview(base({ stage: 'new', roadmap: EMPTY })).stageNote || '';
  assert.doesNotMatch(note, /current stage/i);
});

test('#331 preview: left out of the roadmap, the issues are still created under the epic', () => {
  const note = load().preview(base({ stage: 'none' })).stageNote;
  assert.match(note, /out of the roadmap/i);
  assert.match(note, /epic/i);
  assert.match(load('pt-BR').preview(base({ stage: 'none' })).stageNote, /fora do roadmap/i);
});

// ---- Done state -----------------------------------------------------------------------------------

const CREATED = [
  { number: 10, url: 'https://github.com/o/r/issues/10', title: 'Monthly summary: Summary calculations' },
  { number: 11, url: 'https://github.com/o/r/issues/11', title: 'Monthly summary: Screen and menu entry' },
  { number: 12, url: 'https://github.com/o/r/issues/12', title: 'Monthly summary: Docs and version' },
];
const EPIC_MADE = { number: 9, title: 'Monthly summary', url: 'https://github.com/o/r/issues/9' };

test('#331 done: the created issues with their numbers, the epic link, the stage and "Open the Roadmap"', () => {
  const v = load().done({ created: CREATED, epic: EPIC_MADE, stage: { number: 3 } });
  assert.deepEqual(v.rows.map((r) => r.ref), ['#10', '#11', '#12']);
  assert.deepEqual(v.rows.map((r) => r.url), CREATED.map((c) => c.url));
  assert.equal(v.epicLabel, '#9 · Monthly summary');
  assert.equal(v.epicUrl, 'https://github.com/o/r/issues/9');
  assert.equal(v.where, 'In stage 3 of the Roadmap');
  assert.equal(v.action.id, 'open-roadmap');
  assert.equal(v.action.label, 'Open the Roadmap');
});

test('#331 done: left out of the roadmap, it offers "Put on the roadmap"', () => {
  const v = load().done({ created: CREATED, epic: EPIC_MADE, stage: null });
  assert.equal(v.where, null);
  assert.equal(v.action.id, 'put-on-roadmap');
  assert.equal(v.action.label, 'Put on the roadmap');
});

test('#331 done (pt-BR): "Na etapa K do Roadmap", "Abrir o Roadmap", "Colocar no roadmap"', () => {
  const S = load('pt-BR');
  const on = S.done({ created: CREATED, epic: EPIC_MADE, stage: { number: 3 } });
  assert.equal(on.where, 'Na etapa 3 do Roadmap');
  assert.equal(on.action.label, 'Abrir o Roadmap');
  assert.equal(S.done({ created: CREATED, epic: EPIC_MADE, stage: null }).action.label, 'Colocar no roadmap');
});
