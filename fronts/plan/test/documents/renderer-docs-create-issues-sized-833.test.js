// #833 Documents: the issues "Create issues" files from an approved plan (fronts/plan/views/docs/docs-signoff.js
// createIssues) are sized: each step issue gets `complexity:n` and `impact:n` (1–5), the size following the step's real
// scope (a new client, a fake server and a contract suite is never the size of a one-line change), and a plan written
// in Portuguese keeps the order of its steps (`## Depends on` from "depois do passo 1").
// The real page in the renderer harness (packages/ui-kit/test/renderer-app-harness.js) with a fake window.api, as
// renderer-docs-create-issues-797.test.js does; each backlog:create-issue call's labels and body are read.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');
const IssueLinks = require('@craftorio/shared/issue-links');

const ITEM = 'cart';
// a small step (a deadline constant) and a large one (an API client, a fake API server and a contract suite)
const PLAN = [
  '# Plan: Cart',
  '',
  '## Files that change',
  '',
  '**New**',
  '- `src/api/cart-client.js`: GET and PUT of the saved cart',
  '- `test/fake-api-server.js`: a fake cart API for the tests',
  '- `test/cart-contract.test.js`: the contract suite of the cart API',
  '',
  '**Changed**',
  '- `src/cart.js`: loads and saves through the client',
  '- `src/deadline.js`: the 7-day deadline',
  '',
  '## Order of work',
  '',
  '1. Set the 7-day deadline in src/deadline.js.',
  '2. Cart in the account: create src/api/cart-client.js (GET/PUT), test/fake-api-server.js and the contract suite test/cart-contract.test.js, then make src/cart.js load and save through it (R1, R2, R3).',
  '',
  '## Proof',
  '',
  'Unit tests of the deadline; the contract suite against the fake server.',
  '',
].join('\n');
// the same kind of plan written in Portuguese (#795: a pt-BR plan's source is Portuguese)
const PLAN_PT = [
  '# Plano: Carrinho',
  '',
  '## Arquivos que mudam',
  '',
  '**Novos**',
  '- `src/cart-store.js`: guarda o carrinho entre visitas',
  '',
  '**Alterados**',
  '- `src/cart.js`: lê e grava pela store',
  '',
  '## Ordem do trabalho',
  '',
  '1. Criar src/cart-store.js.',
  '2. Depois do passo 1, carregar o carrinho salvo em src/cart.js.',
  '',
  '## Prova',
  '',
  'Testes unitários da store e do carrinho.',
  '',
].join('\n');
const MD = {
  intent: '# Cart\n\n## Problem\n\nThe cart is lost.\n\n## Outcome\n\nThe cart stays.\n',
  spec: '# Spec: Cart\n\n## Requirements\n\n**R1. The cart stays.** After a reload.\n\n**R2. Saved in the account.** GET/PUT.\n\n**R3. A contract.** Against a fake API.\n\n## Design\n\nA client.\n',
};
const ACCEPTED = { intent: 'accepted', spec: 'signed off', plan: 'accepted' };

const WITHIN = ['#docs-toolbar-box', '#docs-gate', '#docs-read-finish', '#docs-editor-head', '#docs-editor'];
const pageHtml = (app) => String(app.el('#docs-editor')?.innerHTML || '') + String(app.el('#docs-toolbar-box')?.innerHTML || '')
  + String(app.el('#docs-editor-head')?.innerHTML || '') + String(app.el('#docs-read-finish')?.innerHTML || '');
// each preview row's size as shown: [complexity, impact] (data-testid="signoff-issue-size")
const shownSizes = (html) => [...html.matchAll(/data-testid="signoff-issue-size" data-complexity="(\d)" data-impact="(\d)"/g)].map((m) => [Number(m[1]), Number(m[2])]);

// the accepted plan opened with no run, "Create issues" clicked; the fake backlog:create-issue numbers the issues 10
// (the epic), 11, 12, …; answers each step issue's call: its labels and its body. `resize`: [[step, delta]] clicked
// on the rows' − / + first; `sizes`: what the preview showed right before "Create issues"
async function createdWith({ lang = 'en', plan = PLAN, resize = [], areas = [] } = {}) {
  let next = 10;
  const issues = [];
  const md = { ...MD, plan };
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      // This fixture exercises the mechanical sign-off path. The refined path has its own tests.
      refinePlanIssues: undefined,
      planIssueProgress: undefined,
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1' }),
      listDocItems: async () => [{
        item: ITEM, stage: 'build', title: 'Cart',
        docs: Object.keys(ACCEPTED).map((d) => ({ doc: d, file: `docs/work/${ITEM}/${d}.md`, status: ACCEPTED[d], translation: null })),
        ...(issues.length ? { issues: issues.map((i) => ({ ...i })), roadmap: false } : {}),
      }],
      readDoc: async (_p, item, d) => ({ item, doc: d, status: ACCEPTED[d], source: { file: `docs/work/${item}/${d}.md`, markdown: md[d] }, translation: null }),
      listDocChanges: async () => ({ changes: [], unreviewed: [], base: 'abc123' }),
      listActiveRuns: async () => [],
      getBacklog: async () => ({ epics: [], issues: areas.length ? [{ number: 1, title: 'Old', labels: areas.map((name) => ({ name })) }] : [] }),
      getRoadmap: async () => ({ state: 'planned', stages: [{ id: 's1', name: 'One', items: [] }] }),
      planSignoff: async () => null,
      choosePlanSignoff: async () => ({}),
      resolveApproval: async () => ({}),
      createBacklogIssue: async (_p, title, _body, labels, parent, _stage, key) => {
        const issue = { number: next++, title, labels, parent, key, url: `https://github.com/o/r/issues/${next - 1}` };
        if (parent) issues.push(issue);
        return { issues: [issue] };
      },
    },
  });
  await app.boot();
  if (lang !== 'en') app.sandbox.I18n.setLanguage(lang);
  app.run("showView('docs')");
  await app.settle(10);
  await app.run(`DocsActions.openDoc('${ITEM}', 'plan')`);
  await app.settle(40);
  for (const [step, delta] of resize) {
    await app.click('#t-size', { dataset: { docsSignoffAction: 'size', docsSignoffStep: String(step), docsSignoffDelta: String(delta) }, within: WITHIN });
    await app.settle(10);
  }
  const label = lang === 'en' ? 'Create issues' : 'Criar issues';
  const html = pageHtml(app);
  const tag = [...html.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/gi)].map((m) => m[0])
    .find((b) => /\bclass="[^"]*\bprimary\b/.test(b) && text(b).replace(/\s+/g, ' ').trim() === label);
  assert.ok(tag, `no "${label}" button: ${text(html).replace(/\s+/g, ' ').slice(0, 400)}`);
  const attrs = {};
  for (const m of tag.slice(0, tag.indexOf('>')).matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) attrs[m[1]] = m[2] ?? '';
  const dataset = {};
  for (const [k, v] of Object.entries(attrs)) if (k.startsWith('data-')) dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
  await app.click(attrs.id ? `#${attrs.id}` : '#t-create', { dataset, attrs, within: WITHIN });
  await app.settle(40);
  const steps = app.callsTo('createBacklogIssue').slice(1).map((a) => ({ labels: [...(a[3] || [])].map(String), body: String(a[2]) }));
  return { steps, sizes: shownSizes(html) };
}
const created = async (o) => (await createdWith(o)).steps;

const sizeOf = (labels, name) => Number(labels.map((l) => new RegExp(`^${name}:([1-5])$`).exec(l)?.[1]).find(Boolean) || 0);

test('#833 each step issue created from a plan carries complexity:n and impact:n (1–5)', async () => {
  const steps = await created();
  assert.equal(steps.length, 2, JSON.stringify(steps));
  assert.deepEqual(steps.map((s) => [sizeOf(s.labels, 'complexity') > 0, sizeOf(s.labels, 'impact') > 0]), [[true, true], [true, true]],
    `the labels filed: ${JSON.stringify(steps.map((s) => s.labels))}`);
});

test('#833 a step with a new client, a fake server and a contract suite is sized above a one-line step', async () => {
  const [small, large] = await created();
  assert.ok(sizeOf(large.labels, 'complexity') > sizeOf(small.labels, 'complexity'),
    `complexity small=${sizeOf(small.labels, 'complexity')} large=${sizeOf(large.labels, 'complexity')}: ${JSON.stringify([small.labels, large.labels])}`);
});

test('#833 a plan written in Portuguese keeps its order: "Depois do passo 1" gives step 2 its `## Depends on` step 1', async () => {
  const steps = await created({ lang: 'pt-BR', plan: PLAN_PT });
  assert.equal(steps.length, 2, JSON.stringify(steps));
  assert.deepEqual(steps.map((s) => IssueLinks.parseIssueLinks(s.body).dependsOn), [[], [11]], JSON.stringify(steps.map((s) => s.body)));
});

test('#833 the preview shows each row with the complexity and impact its issue is filed with', async () => {
  const { steps, sizes } = await createdWith();
  assert.deepEqual(sizes, steps.map((s) => [sizeOf(s.labels, 'complexity'), sizeOf(s.labels, 'impact')]), JSON.stringify({ sizes, labels: steps.map((s) => s.labels) }));
});

test('#833 − / + on a row change the complexity its issue is filed with, the preview showing the new one', async () => {
  const before = await createdWith();
  const after = await createdWith({ resize: [[0, 1], [0, 1], [1, -1]] });
  const c = (r) => r.steps.map((s) => sizeOf(s.labels, 'complexity'));
  assert.deepEqual(c(after), [c(before)[0] + 2, c(before)[1] - 1]);
  assert.deepEqual(after.sizes.map((x) => x[0]), c(after));
});

test('#833 an issue gets the project\'s area labels its files fall in', async () => {
  const steps = await created({ areas: ['area:api', 'area:renderer'] });
  assert.deepEqual(steps.map((s) => s.labels.filter((l) => l.startsWith('area:'))), [[], ['area:api']]);
});
