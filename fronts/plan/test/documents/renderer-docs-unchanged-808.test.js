// #808 a reviewer's note is never marked done when what it asked for did not happen (fronts/plan/views/docs/
// docs-notes.js, docs-requests.js): the writer's answer that leaves the text as it was (docs:apply-request
// { commit: null, unchanged: true }) keeps the note open with the writer's reply as the reason ("O Escritor não mudou o
// texto: <reply>") and its two answers (Enviar de novo / Deixar como está); never "Aplicada", "Revisão concluída" nor
// the "already covered" toast. A note that names another section ("Mover P1 para Riscos") asks for the whole sections
// from its own to the named one, and a change in which the named section did not change leaves it open; the move done is
// "Aplicada" with its commit, as any other. The plan-writing skill gives the plan's open
// decisions one place its required structure accepts (Risks), and the rubric's structure check (DocModel.lintDoc) passes.
// The real page in the renderer harness (packages/ui-kit/test/renderer-app-harness.js) with a fake window.api.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');
const DocModel = require('@craftorio/shared/doc-model');

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const ITEM = 'write-doc';
const SPEC = `docs/work/${ITEM}/spec.md`;
const PLAN = `docs/work/${ITEM}/plan.md`;
const MD = ['# Write doc', '', '## Requirements', '', '**R1. List.** The screen lists the items.', '', '## Design', '', 'A table.', ''].join('\n');
const EDIT_GATE = { type: 'approval.requested', approval_id: 'a3', step_id: 'edit', edit: { agent: 'writer' } };
const NOTE = { anchor: 'spec-r1', severity: 'major', text: 'Name the screens the list is shown on.' };
const review = (notes) => ({ type: 'step.finished', step_id: 'review', output: { score: 7, summary: 'ok', checks: [], notes } });
const REPLY = 'The requirement already names what the screen lists.';

// a plan in Portuguese whose open decision sits in a section of its own (case 2 of the issue)
const PLAN_MD = [
  '---', `item: ${ITEM}`, 'stage: plan', 'status: draft', 'date: 2026-12-13', '---', '',
  '# Plano: Write doc', '',
  '## Arquivos que mudam', '', '- `src/list.js`: a lista.', '',
  '## Ordem do trabalho', '', '1. Mostrar a lista (R1).', '',
  '## Riscos', '', '- Lista longa. Mitigação: paginar.', '',
  '## Prova', '', '- Um teste da lista.', '',
  '## Perguntas em aberto', '', '**P1. Paginar no servidor?**', '**Recomendado:** sim.', '',
  '## Progresso', '', '| Passo | Status | Run | Commit / PR | Issue |', '|---|---|---|---|---|', '| 1. Mostrar a lista | não iniciado |  |  |  |', '',
].join('\n');
const MOVE = { anchor: 'plan-perguntas-em-aberto', severity: 'major', text: "A seção 'Perguntas em aberto' está fora das seções do plano. Mover P1 para Riscos." };
const lineOf = (md, row) => md.split('\n').indexOf(row) + 1;

async function editor(api, { doc = 'spec', file = SPEC, md = MD } = {}) {
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1' }),
      listDocItems: async () => [{ item: ITEM, stage: doc === 'plan' ? 'plan' : 'design', runId: 'r1', runDoc: doc, docs: [
        { doc: 'intent', file: `docs/work/${ITEM}/intent.md`, status: 'accepted', translation: null },
        { doc: 'spec', file: SPEC, status: doc === 'plan' ? 'signed off' : 'draft', translation: null },
        ...(doc === 'plan' ? [{ doc: 'plan', file: PLAN, status: 'draft', translation: null }] : []),
      ] }],
      listActiveRuns: async () => [{ runId: 'r1', gates: [{ approval_id: 'a3', step_id: 'edit', edit: { agent: 'writer' } }] }],
      readDoc: async () => ({ item: ITEM, doc, status: 'draft', source: { file, markdown: md }, translation: null }),
      listDocChanges: async () => ({ changes: [], unreviewed: [], base: 'abc123' }),
      // the writer answers with the same lines
      requestEdit: async () => ({ output: { source_text: '**R1. List.** The screen lists the items.', reply: REPLY } }),
      resolveApproval: async () => ({}),
      markDocReviewed: async () => ({}),
      ...api,
    },
  });
  app.sandbox.DocsPrimary.MANUAL_REVIEW = true; // Exercise the dormant review controls.
  await app.boot();
  app.sandbox.I18n.setLanguage('pt-BR');
  app.run("showView('docs')");
  await app.settle(10);
  await app.click('#docs-list', { dataset: { item: ITEM, docsOpen: doc, run: 'r1' } });
  await app.settle(10);
  return app;
}

const html = (app) => [...app.elements].filter(([k]) => /^#docs-/.test(k)).map(([, e]) => String(e.innerHTML || '')).join('\n');
const notesText = (app) => text(String(app.el('#docs-notes').innerHTML || ''));
const toast = (app) => text(String(app.el('#toast').innerHTML || ''));
let clicks = 0;
async function press(app, attr) {
  const m = new RegExp(`<button\\b[^>]*${attr}="([^"]*)"[^>]*>`).exec(html(app));
  assert.ok(m, `no button with ${attr}`);
  const attrs = Object.fromEntries([...m[0].matchAll(/(data-[\w-]+)="([^"]*)"/g)].map((x) => [x[1], x[2]]));
  const dataset = Object.fromEntries(Object.entries(attrs).map(([k, v]) => [k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase()), v]));
  clicks += 1;
  await app.click(`#t-808-${clicks}`, { dataset, attrs, within: ['#docs-notes', '#docs-section-pane', '#docs-editor'] });
  await app.settle(20);
}

test('#808 a writer turn returning the same lines leaves the note open with the writer\'s reply as the reason', async () => {
  const app = await editor({ applyDocRequest: async () => ({ commit: null, unchanged: true, problems: [] }) });
  await app.run(`DocsActions.follow('r1', ${JSON.stringify([review([NOTE]), EDIT_GATE])})`);
  await app.settle(10);
  assert.match(html(app), /data-docs-note-apply=/, 'the note is not listed');
  await press(app, 'data-docs-note-apply');
  const shown = notesText(app);
  assert.ok(/data-testid="docs-note-send-again"/.test(html(app)), `the note was closed although nothing changed (toast: "${toast(app)}")`);
  assert.ok(/data-docs-note-dismiss=/.test(html(app)), 'no "Deixar como está" on the note');
  assert.match(shown, /Enviar de novo/);
  assert.match(shown, /O Escritor não mudou o texto/, `no reason on the note: "${shown}"`);
  assert.ok(shown.includes(REPLY), 'the writer\'s reply is not the reason');
  assert.equal(/Aplicada|Revisão concluída/.test(shown), false, 'the note is marked done');
  assert.equal(/O texto já diz isso/.test(toast(app)), false, `the toast closes the note: "${toast(app)}"`);
  // "Enviar de novo": the note's text in the writer's drawer, to say it otherwise
  await press(app, 'data-testid="docs-note-send-again" data-docs-note-edit');
  assert.equal(app.el('[data-testid="agent-chat-input"]').value, NOTE.text);
});

// the "move" note: the request covers Riscos to Perguntas em aberto; `answer(span)` is the writer's text for those lines
async function moveNote(answer) {
  const prompts = [];
  const app = await editor({
    requestEdit: async (run, approval, prompt) => {
      prompts.push(prompt);
      const span = PLAN_MD.split('\n').slice(lineOf(PLAN_MD, '## Riscos') - 1, lineOf(PLAN_MD, '**Recomendado:** sim.')).join('\n');
      return { output: { source_text: answer(span), reply: 'Feito.' } };
    },
    applyDocRequest: async () => ({ commit: 'c808aaaaaa', problems: [] }),
  }, { doc: 'plan', file: PLAN, md: PLAN_MD });
  await app.run(`DocsActions.follow('r1', ${JSON.stringify([review([MOVE]), EDIT_GATE])})`);
  await app.settle(10);
  assert.match(html(app), /data-docs-note-apply=/, 'the note is not listed');
  await press(app, 'data-docs-note-apply');
  return { app, prompts };
}

test('#808 a "move" note whose named section did not change stays open, saying so', async () => {
  // the writer rewrites P1 inside its own section: Riscos is as it was
  const { app, prompts } = await moveNote((span) => span.replace('**P1. Paginar no servidor?**', '- P1: paginar no servidor?'));
  const from = lineOf(PLAN_MD, '## Riscos');
  const to = lineOf(PLAN_MD, '**Recomendado:** sim.');
  assert.match(prompts[0] || '', new RegExp(`lines ${from}-${to} of ${PLAN}`), `the request does not cover Riscos to Perguntas em aberto: ${prompts[0]}`);
  const shown = notesText(app);
  assert.ok(/data-testid="docs-note-send-again"/.test(html(app)), `the note was marked applied: "${shown}"`);
  assert.match(shown, /"Riscos"/, `the reason does not name the section: "${shown}"`);
  assert.equal(/Aplicada/.test(shown), false, 'the note is marked done');
});

test('#808 a "move" note done is Aplicada with its commit, and can be undone', async () => {
  // P1 moved into Riscos, the section of its own dropped
  const { app } = await moveNote((span) => span
    .replace('- Lista longa. Mitigação: paginar.', '- Lista longa. Mitigação: paginar.\n\n**D1. Paginar no servidor?**\n**Recomendado:** sim.')
    .replace(/\n## Perguntas em aberto[^]*$/, ''));
  assert.match(html(app), /data-testid="docs-answer-done" data-answer="applied"/, `the note is not applied: "${notesText(app)}"`);
  assert.match(html(app), /data-docs-answer-undo="note:0"/, 'no Undo on the applied note');
});

test('#808 one rule for a plan\'s open decisions: the skill\'s structure keeps them in Risks and passes the structure check', () => {
  const skill = fs.readFileSync(path.join(ROOT, 'skills', 'plan-writing', 'SKILL.md'), 'utf8');
  const structure = skill.slice(skill.indexOf('## Required structure'), skill.indexOf('## Scoring rubric'));
  const example = /```\n(# Plan:[^]*?)```/.exec(structure);
  assert.ok(example, 'no example plan in the required structure');
  const plan = ['---', 'item: x', 'stage: plan', 'status: draft', 'date: 2026-12-13', '---', '', example[1]].join('\n');
  const risks = /## Risks\n([^]*?)\n## /.exec(plan)?.[1] || '';
  assert.match(risks, /\*\*D1\.[^\n]*\n\n?\*\*Recommended:\*\*/, 'the structure gives open decisions no place in Risks'); // #806 a blank line between
  assert.equal(/## Open questions/.test(plan), false);
  const lint = DocModel.lintDoc({ kind: 'plan', markdown: plan, translated: false });
  assert.deepEqual(lint.problems, [], 'a plan drafted with an open decision fails the structure check');
  const { parse } = require(path.join(ROOT, 'fronts/plan/views/docs/docs-decisions.js'));
  assert.ok(parse(plan).some((decision) => decision.id === 'D1' && decision.section === 'risks'), 'the reader does not surface the Plan’s open decision');
});

test('#808 DocsSections.span covers whole sections from the first to the last id named, in either order', () => {
  const S = require(path.join(ROOT, 'fronts/plan/views/docs/docs-sections.js'));
  const list = S.split(MD);
  assert.deepEqual(S.span(list, ['design', 'requirements']), { start: list[0].start, end: list[1].end, first: 0, last: 1 });
  assert.equal(S.span(list, ['requirements', 'gone']), null);
  assert.equal(S.span(list, []), null);
});
