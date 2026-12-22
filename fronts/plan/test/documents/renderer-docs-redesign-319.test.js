// #319 Documents library, state filters, compact track and interview entry point.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');
const { localDay, itemName } = require('../../../../packages/shared/doc-model');

// ---- fixtures ---------------------------------------------------------------------------------------
const doc = (item, d, status) => ({ doc: d, file: `docs/work/${item}/${d}.md`, status });
const accepted = (item) => [doc(item, 'intent', 'accepted'), doc(item, 'spec', 'signed off'), doc(item, 'plan', 'accepted')];
const ISSUES = [{ number: 14 }, { number: 15 }, { number: 16 }];
// [item, expected state, filter group, expected actions, the item]
const CARDS = [
  // #369 the draft's card only opens it: Send for review runs inside the document
  ['2026-12-01-exportar-para-csv', 'draft-ready', 'you', ['edit'], { title: 'Exportar para CSV', summary: 'Baixar as despesas do mês como planilha.', docs: [doc('2026-12-01-exportar-para-csv', 'intent', 'draft')], runId: 'r2', runDoc: 'intent', runStatus: 'waiting', runStep: 'edit', gate: { step: 'edit' } }],
  ['2026-12-01-importar-extrato', 'awaiting-accept', 'you', ['accept', 'back-to-edit'], { title: 'Importar extrato do banco', summary: 'Trazer as despesas de um arquivo OFX do banco.', docs: [doc('2026-12-01-importar-extrato', 'intent', 'draft')], runId: 'r4', runDoc: 'intent', runStatus: 'waiting', runStep: 'approval', gate: { step: 'approval' }, review: { score: 8.5, notes: 2 } }],
  ['2026-12-01-relatorio-anual', 'spec-writing', 'running', ['view-progress'], { title: 'Relatório anual', stage: 'spec', docs: [], runId: 'r7', runDoc: 'spec', runStatus: 'running', runStep: 'draft' }],
  ['2026-12-01-resumo-do-mes', 'building', 'running', ['open-run'], { title: 'Resumo do mês', docs: accepted('2026-12-01-resumo-do-mes'), issues: ISSUES, roadmap: true, build: { runId: 'b1', status: 'running', steps: { done: 2, total: 4 } } }],
  ['2026-12-01-orcamento', 'pr-waiting', 'you', ['merge', 'view-pr'], { title: 'Orçamento compartilhado', docs: accepted('2026-12-01-orcamento'), issues: ISSUES, roadmap: true, build: { runId: 'b3', status: 'finished' }, pr: { number: 12, state: 'open', ci: 'success' } }],
  ['2026-12-01-orcamento-sem-ci', 'pr-waiting', 'you', ['merge', 'view-pr'], { title: 'Orçamento sem CI', docs: accepted('2026-12-01-orcamento-sem-ci'), issues: ISSUES, roadmap: true, build: { runId: 'b7', status: 'finished' }, pr: { number: 13, state: 'open' } }],
  ['2026-12-01-grafico-semana', 'failed', 'you', ['retry', 'view-error'], { title: 'Gráfico por semana', docs: accepted('2026-12-01-grafico-semana'), issues: ISSUES, roadmap: true, build: { runId: 'b4', status: 'failed', error: '2 testes vermelhos' } }],
  ['2026-11-20-metas', 'shipped', 'done', ['view-docs', 'open-site'], { title: 'Metas por categoria', docs: accepted('2026-11-20-metas'), issues: ISSUES, roadmap: true, build: { runId: 'b6', status: 'finished' }, pr: { number: 5, state: 'merged' }, release: { version: 'v0.2.0' } }],
  ['2026-11-20-notificacoes', 'stopped', 'stopped', ['resume', 'archive'], { title: 'Notificações por e-mail', docs: [doc('2026-11-20-notificacoes', 'intent', 'draft')], runId: 'r15', runDoc: 'intent', runStatus: 'stopped' }],
];
const ITEMS = CARDS.map(([item, , , , it]) => ({ item, ...it }));
const expectedOf = (item) => CARDS.find(([i]) => i === item);

const IDEA = 'Quero ver para onde foi o meu dinheiro no mês, por categoria, com um gráfico.';
const RUN = 'r9';

// the Documents screen of p1 in pt-BR; `items` docs:list's rows; startRun adds the new item (with its run) last
async function documents({ items = ITEMS, location = null } = {}) {
  const ctx = { started: null };
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1', developerMode: true }),
      listDocItems: async () => (ctx.started ? [...items, ctx.started] : [...items]),
      listDocIntents: async () => [],
      docsLocation: async () => location,
      readDoc: async (_p, item, d) => ({ item, doc: d, status: 'draft', source: { file: `docs/work/${item}/${d}.md`, markdown: '# Resumo do mês\n\n## Problem\n\nText.\n' }, translation: null }),
      listDocChanges: async () => ({ changes: [], unreviewed: [], base: 'abc123' }),
      startRun: async (req) => {
        ctx.started = { item: req.inputs.item, title: req.inputs.title, docs: [], runId: RUN, runDoc: req.inputs.document, runStatus: 'running', runStep: 'scope' };
        return { runId: RUN };
      },
      stopRun: async () => ({}),
    },
  });
  await app.boot();
  app.sandbox.I18n.setLanguage('pt-BR');
  app.run("showView('docs')");
  await app.settle(20);
  app.run('confirmDialog = function () { return Promise.resolve(true); }; window.confirm = function () { return true; };');
  app.ctx = ctx;
  return app;
}

// ---- reading the page -------------------------------------------------------------------------------
// what the page's elements hold, then the view's static markup
const pageHtml = (app) => [...app.elements.values(), ...app.created].map((e) => String(e.innerHTML || ''))
  .concat(String(app.defs.get('docs')?.markup || '')).join('\n');

// each element whose opening tag carries `mark`, from its opening tag to its matching close
function elementsWith(html, mark) {
  const out = [];
  let from = 0;
  for (;;) {
    const at = html.indexOf(mark, from);
    if (at < 0) return out;
    const start = html.lastIndexOf('<', at);
    const tag = /^<([a-zA-Z][\w-]*)/.exec(html.slice(start))?.[1];
    if (!tag) { from = at + mark.length; continue; }
    const re = new RegExp(`<(/?)${tag}(?=[\\s>/])[^>]*>`, 'g');
    re.lastIndex = start;
    let depth = 0;
    let end = html.length;
    for (let m = re.exec(html); m; m = re.exec(html)) {
      if (m[1]) depth -= 1;
      else if (!m[0].endsWith('/>') && !/^<(input|img|br|hr)\b/i.test(m[0])) depth += 1;
      if (depth === 0) { end = m.index + m[0].length; break; }
    }
    out.push(html.slice(start, end));
    from = html.indexOf('>', at) + 1;
  }
}
const fragment = (html, mark) => elementsWith(html, mark)[0] || '';
const openTag = (html) => html.slice(0, html.indexOf('>') + 1);
function attrsOf(html) {
  const attrs = {};
  for (const m of openTag(html).replace(/^<[\w-]+/, '').replace(/\/?>$/, '').matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) attrs[m[1]] = m[2] ?? '';
  return attrs;
}
const classes = (html) => String(attrsOf(html).class || '').split(/\s+/).filter(Boolean);

const composerHtml = (app) => String(app.el('#docs-new-item').innerHTML || '') || fragment(pageHtml(app), 'data-testid="docs-new-item"');
// a live control's text: its element's textContent, else its markup's text

// the cards drawn in #docs-list, in order
function cards(app) {
  return elementsWith(String(app.el('#docs-list').innerHTML || ''), 'data-testid="docs-item-card"').map((html) => {
    const a = attrsOf(html);
    const stages = elementsWith(html, 'data-stage="').map((s) => attrsOf(s)).filter((s) => s['data-stage']);
    return {
      item: a['data-item'] || '',
      state: a['data-state'] || '',
      classes: classes(html),
      badge: text(fragment(html, 'data-testid="docs-item-badge"')),
      detail: text(fragment(html, 'data-testid="docs-item-detail"')),
      stages: stages.map((s) => s['data-stage']).join(' '),
      statuses: Object.fromEntries(stages.map((s) => [s['data-stage'], s['data-status'] || ''])),
      actions: elementsWith(html, 'data-action="').map((x) => attrsOf(x)['data-action']).filter(Boolean),
      opens: elementsWith(html, 'data-docs-open="').map((x) => attrsOf(x)['data-docs-open']).filter(Boolean),
      text: text(html),
    };
  });
}
const cardOf = (app, item) => cards(app).find((c) => c.item === item) || null;

// ---- driving the page -------------------------------------------------------------------------------
const COMPOSER_CHAIN = ['#docs-new-item', '[data-testid="docs-new-item"]', '#docs-list-area', '#view-docs'];

// types `value` into the composer field `id` and fires its input event (the field, then the delegating ancestors)
async function type(app, id, value) {
  for (const sel of [`#${id}`, `[data-testid="${id}"]`]) app.el(sel).value = value;
  const target = app.el(`#${id}`);
  target.dataset.testid = id;
  const ev = { type: 'input', target, currentTarget: target, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; } };
  for (const node of [target, ...COMPOSER_CHAIN.map((s) => app.el(s))]) {
    if (ev.stopped) break;
    ev.currentTarget = node;
    await node.oninput?.(ev);
    for (const fn of node.listeners.input || []) await fn(ev);
  }
  if (!ev.stopped) app.sandbox.document.dispatchEvent(ev);
  await app.settle(10);
}
const press = async (app, sel, dataset = {}) => { await app.click(sel, { dataset, within: COMPOSER_CHAIN }); await app.settle(10); };
const startIt = (app) => press(app, '#docs-new-start', { testid: 'docs-new-start' });
const filterBy = async (app, f) => { await app.click(`[data-docs-filter="${f}"]`, { dataset: { docsFilter: f }, within: ['#docs-filters', '#docs-list-area', '#view-docs'] }); await app.settle(10); };
const startRuns = (app) => app.callsTo('startRun').map(([req]) => JSON.parse(JSON.stringify(req ?? null)));

// moment 2: an idea typed and Start pressed
async function writing() {
  const app = await documents();
  await type(app, 'docs-new-idea', IDEA);
  await startIt(app);
  return app;
}

test('#319 Intent is selected, RFC and PRD are upcoming', async () => {
  const html = composerHtml(await documents());
  assert.match(html, /docs-new-start-intent" checked/);
  for (const id of ['rfc', 'prd']) assert.ok(html.includes('docs-new-start-' + id + '" disabled'));
  assert.doesNotMatch(html, /docs-new-start-(spec|plan)|docs-new-writers|docs-new-how/);
});

test('#319 the old New item side panel and its header button are gone', async () => {
  const app = await documents();
  const html = pageHtml(app);
  assert.deepEqual(['docs-new-panel', 'btn-docs-new', 'docs-new-starts-with', 'docs-new-item-start'].filter((m) => html.includes(m)), []);
  assert.equal(typeof app.run('DocsPanels.newItemPanel'), 'undefined', 'DocsPanels.newItemPanel still exists');
});

test('#319 the interview needs an idea', async () => {
  const app = await documents();
  assert.match(composerHtml(app), /Começar entrevista/);
  assert.equal(app.el('#docs-new-start').disabled, true, 'enabled with no idea');
  await type(app, 'docs-new-idea', IDEA);
  assert.equal(app.el('#docs-new-start').disabled, false, 'still disabled with an idea');
});

test('#319 the suggested title can be edited', async () => {
  const app = await documents();
  await type(app, 'docs-new-idea', IDEA);
  const title = String(app.el('#docs-new-title').value || '');
  assert.notEqual(title.trim(), '', 'no title suggested');
  await type(app, 'docs-new-title', 'Resumo do mês');
  await type(app, 'docs-new-idea', IDEA + '!');
  assert.equal(app.el('#docs-new-title').value, 'Resumo do mês');
});

// ---- starting the writer ----------------------------------------------------------------------------
test('#319 starting writes the intent: startRun with write-doc, the dated folder, the title and the idea', async () => {
  const app = await writing();
  const runs = startRuns(app);
  assert.equal(runs.length, 1, `startRun calls: ${runs.length}`);
  const title = String(app.el('#docs-new-title').value || runs[0].inputs.title);
  assert.equal(runs[0].file, 'write-doc.yaml');
  assert.equal(runs[0].inputs.document, 'intent');
  assert.equal(runs[0].inputs.title, title);
  assert.equal(runs[0].inputs.item, `${localDay()}-${itemName(title)}`);
  assert.equal(String(runs[0].inputs.prompt || '').includes(IDEA), true, 'the idea is not sent');
});

// ---- after starting (#364: the writing and ready moments became the editor, renderer-docs-start-opens-364.test.js) --
test('#319 #364 starting opens the new item\'s intent in the editor', async () => {
  const app = await writing();
  assert.equal(app.el('#docs-list-area').classList.contains('hidden'), true, 'the person stays on the list');
  const reads = app.callsTo('readDoc').map(([, item, d]) => `${item}/${d}`);
  assert.equal(reads.includes(`${app.ctx.started.item}/intent`), true, JSON.stringify(reads));
});


// ---- the cards --------------------------------------------------------------------------------------
test('#319 one card per item, each with its state, a badge in words and the four-stage track', async () => {
  const app = await documents();
  const list = cards(app);
  assert.deepEqual(list.map((c) => c.item).sort(), CARDS.map(([i]) => i).sort());
  for (const c of list) {
    assert.equal(c.state, expectedOf(c.item)[1], `${c.item} state`);
    assert.notEqual(c.badge, '', `${c.item} has no badge`);
    assert.notEqual(c.detail, '', `${c.item} has no detail line`);
    assert.equal(c.stages, 'intent spec plan roadmap', `${c.item} track`);
  }
});

test('#319 the track: the spec-started item\'s intent is skipped, the failed build does not undo Roadmap placement, the shipped item all done', async () => {
  const app = await documents();
  assert.deepEqual([cardOf(app, '2026-12-01-relatorio-anual')?.statuses.intent, cardOf(app, '2026-12-01-relatorio-anual')?.statuses.spec], ['skipped', 'running']);
  assert.equal(cardOf(app, '2026-12-01-grafico-semana')?.statuses.roadmap, 'done');
  assert.deepEqual(Object.values(cardOf(app, '2026-11-20-metas')?.statuses || {}), ['done', 'done', 'done', 'done']);
});

test('#319 each card has the actions of its state, none twice, and the title also opens the current document', async () => {
  const app = await documents();
  for (const c of cards(app)) {
    assert.deepEqual([...c.actions].sort(), [...expectedOf(c.item)[3]].sort(), `${c.item} actions`);
    assert.equal(new Set(c.actions).size, c.actions.length, `${c.item} repeats an action: ${c.actions}`);
    assert.ok(c.opens.length >= 2);
    assert.equal(c.opens[0], c.opens.at(-1), 'Title and Open target the same stage');
    const stages = c.opens.slice(1, -1);
    assert.equal(new Set(stages).size, stages.length, 'Only one link per stage');
  }
  assert.match(cardOf(app, '2026-12-01-importar-extrato')?.text || '', /Aprovar a intenção/); // #566: the card's "Aceitar intenção" became "Aprovar a intenção"
  assert.match(cardOf(app, '2026-12-01-orcamento')?.text || '', /Fazer merge/);
  assert.match(cardOf(app, '2026-12-01-grafico-semana')?.text || '', /Tentar de novo/);
});

test('#319 badges say the real data: readiness for approval, the PR and its CI; no review score or unknown CI', async () => {
  const app = await documents();
  assert.match(cardOf(app, '2026-12-01-importar-extrato')?.badge || '', /Aguarda sua aprovação|Documento pronto/);
  assert.doesNotMatch(cardOf(app, '2026-12-01-importar-extrato')?.badge || '', /8,5/);
  assert.match(cardOf(app, '2026-12-01-orcamento')?.badge || '', /PR #12 aguarda merge[\s\S]*CI verde/);
  assert.doesNotMatch(cardOf(app, '2026-12-01-orcamento-sem-ci')?.badge || '', /CI/);
});

test('#319 a card waiting for the owner has the amber border class, a failed one the red one', async () => {
  const app = await documents();
  const has = (item, cls) => (cardOf(app, item)?.classes || []).includes(cls);
  assert.deepEqual(
    [has('2026-12-01-exportar-para-csv', 'waits'), has('2026-12-01-importar-extrato', 'waits'), has('2026-12-01-grafico-semana', 'failed'), has('2026-12-01-grafico-semana', 'waits'), has('2026-12-01-resumo-do-mes', 'waits'), has('2026-11-20-metas', 'waits')],
    [true, true, true, false, false, false],
  );
});

// ---- filters, legend, nothing lost ------------------------------------------------------------------
test('#319 the filters show their counts: Todos 9, Precisa de você 5, Em andamento 2, Entregues 1, Parados 1', async () => {
  const app = await documents();
  const html = pageHtml(app);
  const label = (f) => text(fragment(html, `data-docs-filter="${f}"`));
  assert.match(label('all'), /Todos\s*9/);
  assert.match(label('you'), /Precisa de você\s*5/);
  assert.match(label('running'), /Em andamento\s*2/);
  assert.match(label('done'), /Entregues\s*1/);
  assert.match(label('stopped'), /Parados\s*1/);
});

test('#319 "Precisa de você" keeps only the cards whose next step is the owner\'s', async () => {
  const app = await documents();
  await filterBy(app, 'you');
  const you = CARDS.filter(([, , group]) => group === 'you').map(([i]) => i).sort();
  assert.deepEqual(cards(app).map((c) => c.item).sort(), you);
});

test('#319 search ignores accents and clearing it restores the full list', async () => {
  const app = await documents();
  const q = app.el('#docs-search');
  q.value = 'RELATORIO';
  q.oninput();
  assert.deepEqual(cards(app).map(c => c.item), ['2026-12-01-relatorio-anual']);
  q.value = '';
  q.oninput();
  assert.equal(cards(app).length, CARDS.length);
});

test('#319 nothing lost: the Intents tab and the sort stay; a missing documents repository hides the composer (#308)', async () => {
  const app = await documents();
  const html = pageHtml(app);
  assert.equal(html.includes('data-docs-view="intents"'), true, 'no Intents tab');
  assert.equal(html.includes('data-testid="docs-sort"'), true, 'no sort');
  const missing = await documents({ items: [], location: { mode: 'repo', missing: true, missingRepo: 'o/docs', source: 'manifest' } });
  assert.equal(String(missing.el('#docs-list').innerHTML || '').includes('data-testid="docs-missing-repo"'), true, 'no missing-repo notice');
  assert.equal(missing.el('#docs-new-item').classList.contains('hidden'), true, 'the composer shows without the documents repository');
});
