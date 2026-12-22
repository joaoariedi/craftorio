// #797 Documents: the issues "Create issues" files from an approved plan (fronts/plan/views/docs/docs-signoff.js
// createIssues, issueBody) carry what the old write-doc `file_issues` step gave the Build runs and the Roadmap:
// 1. `## Expected files`: the paths of the plan's "Files that change" that the step names (all of them when it names
//    none), one per line in backticks, read back by the Roadmap's reader (CityImpact.expectedSection);
// 2. `## Tasks` (pt-BR `## Tarefas`): the step as a checkable item, the plan's Proof as the last item ("Proof: …");
// 3. a plan with no "Files that change" section gives no `## Expected files` heading;
// 4. the preview shows the body that is filed; a project with no repository (the local backlog) gets the same.
// The real page in the renderer harness (packages/ui-kit/test/renderer-app-harness.js) with a fake window.api, as
// renderer-docs-create-issues-746.test.js does; each backlog:create-issue call's body is read. Primitives compared only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, text } = require('@craftorio/ui-kit/test/renderer-app-harness');
const CityImpact = require('@craftorio/shared/city-impact');

const ITEM = 'cart';
const PLAN = [
  '# Plan: Cart',
  '',
  '## Files that change',
  '',
  '**New**',
  '- `src/cart-store.js`: keeps the cart between visits',
  '',
  '**Changed**',
  '- `src/cart.js`: reads and writes through the store',
  '',
  '## Order of work',
  '',
  '1. Create src/cart-store.js.',
  '2. Make src/cart.js use the store (after step 1).',
  '3. Release notes.',
  '',
  '## Risks',
  '',
  '- A visitor with an old cart: read it once and migrate it.',
  '',
  '## Proof',
  '',
  'Unit tests of the store and of the cart; a screenshot of the cart after a reload.',
  '',
].join('\n');
const PLAN_PT = [
  '# Plano: Cart',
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
  '2. Fazer src/cart.js usar a store (depois do passo 1).',
  '3. Notas da versão.',
  '',
  '## Riscos',
  '',
  '- Um visitante com um carrinho antigo: ler uma vez e migrar.',
  '',
  '## Prova',
  '',
  'Testes unitários da store e do carrinho; uma captura do carrinho depois de recarregar.',
  '',
].join('\n');
// the same plan with no "Files that change"
const PLAN_NO_FILES = PLAN.replace(/## Files that change[\s\S]*?(?=## Order of work)/, '');
const MD = {
  intent: '# Cart\n\n## Problem\n\nThe cart is lost.\n\n## Outcome\n\nThe cart stays.\n',
  spec: '# Spec: Cart\n\n## Requirements\n\n**R1. The cart stays.** After a reload.\n\n## Design\n\nA store.\n',
};
const ACCEPTED = { intent: 'accepted', spec: 'signed off', plan: 'accepted' };

// the accepted plan opened with no run; the fake backlog:create-issue numbers the issues 10, 11, 12, … (`local`: a
// project with no repository, its issues in the local backlog, L-10, L-11, …)
async function createdFrom({ lang = 'en', plan = PLAN, translation = null, local = false } = {}) {
  let next = 10;
  const issues = [];
  const md = { ...MD, plan };
  const app = loadApp({
    storage: { 'craftorio.currentProject': 'p1' },
    api: {
      // This fixture exercises the mechanical sign-off path. The refined path has its own tests.
      refinePlanIssues: undefined,
      planIssueProgress: undefined,
      listProjects: async () => [{ id: 'p1', name: 'Project One', repo: local ? '' : 'https://github.com/o/r', folder: 'C:/repo' }],
      getSettings: async () => ({ lastProject: 'p1' }),
      listDocItems: async () => [{
        item: ITEM, stage: 'build', title: 'Cart',
        docs: Object.keys(ACCEPTED).map((d) => ({ doc: d, file: `docs/work/${ITEM}/${d}.md`, status: ACCEPTED[d], translation: null })),
        ...(issues.length ? { issues: issues.map((i) => ({ ...i })), roadmap: false } : {}),
      }],
      readDoc: async (_p, item, d) => ({
        item, doc: d, status: ACCEPTED[d], source: { file: `docs/work/${item}/${d}.md`, markdown: md[d] },
        translation: d === 'plan' && translation ? { file: `docs/work/${item}/plan.pt-BR.md`, markdown: translation } : null,
      }),
      listDocChanges: async () => ({ changes: [], unreviewed: [], base: 'abc123' }),
      listActiveRuns: async () => [],
      getBacklog: async () => ({ epics: [] }),
      getRoadmap: async () => ({ state: 'planned', stages: [{ id: 's1', name: 'One', items: [] }] }),
      planSignoff: async () => null,
      choosePlanSignoff: async () => ({}),
      resolveApproval: async () => ({}),
      createBacklogIssue: async (_p, title, _body, labels, parent, _stage, key) => {
        const issue = local ? { number: next++, title, labels, parent, key, local: true } : { number: next++, title, labels, parent, key, url: `https://github.com/o/r/issues/${next - 1}` };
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
  const label = lang === 'en' ? 'Create issues' : 'Criar issues';
  const html = String(app.el('#docs-editor')?.innerHTML || '') + String(app.el('#docs-toolbar-box')?.innerHTML || '')
    + String(app.el('#docs-editor-head')?.innerHTML || '') + String(app.el('#docs-read-finish')?.innerHTML || '');
  const tag = [...html.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/gi)].map((m) => m[0])
    .find((b) => /\bclass="[^"]*\bprimary\b/.test(b) && text(b).replace(/\s+/g, ' ').trim() === label);
  assert.ok(tag, `no "${label}" button: ${text(html).replace(/\s+/g, ' ').slice(0, 400)}`);
  const attrs = {};
  for (const m of tag.slice(0, tag.indexOf('>')).matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) attrs[m[1]] = m[2] ?? '';
  const dataset = {};
  for (const [k, v] of Object.entries(attrs)) if (k.startsWith('data-')) dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
  await app.click(attrs.id ? `#${attrs.id}` : '#t-create', { dataset, attrs, within: ['#docs-toolbar-box', '#docs-gate', '#docs-read-finish', '#docs-editor-head', '#docs-editor'] });
  await app.settle(40);
  // the step issues' bodies (the epic, call 0, aside) and the preview's ones, read before the click
  return { bodies: app.callsTo('createBacklogIssue').slice(1).map((a) => String(a[2])), previews: previewBodies(html), rows: previewRows(html) };
}

// each preview row's file count ("1 planned file"; 0 without one), read before the click
function previewRows(html) {
  return [...html.matchAll(/<li class="docs-issue-line"[\s\S]*?<\/li>/g)].map((m) => {
    const detail = /<small class="docs-issue-detail">([\s\S]*?)<\/small>/.exec(m[0].replace(/<details[\s\S]*?<\/details>/g, ''));
    return Number(/(\d+) planned files?/.exec(text(detail?.[1] || ''))?.[1] || 0);
  });
}
async function issuesCreated(o) {
  return (await createdFrom(o)).bodies;
}

// the bodies the preview shows (each row's "What the issue says"), unescaped
function previewBodies(html) {
  const unescape = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#x60;/g, '`').replace(/&amp;/g, '&');
  return [...html.matchAll(/data-testid="signoff-issue-body"[\s\S]*?<pre>([\s\S]*?)<\/pre>/g)].map((m) => unescape(m[1]));
}

// a body's section under `heading` (up to the next `## `), its lines
function section(body, heading) {
  const i = body.split('\n').findIndex((l) => l.trim() === heading);
  if (i < 0) return null;
  const rest = body.split('\n').slice(i + 1);
  const end = rest.findIndex((l) => /^#{1,2} /.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).map((l) => l.trim()).filter(Boolean);
}

test('#797 each step issue has `## Expected files`: the files of "Files that change" the step names, else all of them', async () => {
  const bodies = await issuesCreated();
  assert.equal(bodies.length, 3, `the bodies: ${JSON.stringify(bodies)}`);
  assert.deepEqual(bodies.map((b) => section(b, '## Expected files')), [
    ['- `src/cart-store.js`'],
    ['- `src/cart.js`'],
    ['- `src/cart-store.js`', '- `src/cart.js`'],
  ], JSON.stringify(bodies));
});

test('#797 the Roadmap reads the step issues\' expected files back (CityImpact.expectedSection)', async () => {
  const bodies = await issuesCreated();
  assert.deepEqual(bodies.map((b) => CityImpact.expectedSection(b)), [
    ['src/cart-store.js'],
    ['src/cart.js'],
    ['src/cart-store.js', 'src/cart.js'],
  ], JSON.stringify(bodies));
});

test('#797 each step issue has `## Tasks`: the step as a checkable item, the plan\'s Proof as the last item', async () => {
  const bodies = await issuesCreated();
  const tasks = bodies.map((b) => section(b, '## Tasks'));
  assert.deepEqual(tasks.map((t) => [t?.[0], /^- \[ \] Proof: Unit tests of the store and of the cart/.test(t?.[t.length - 1] || '')]), [
    ['- [ ] Create src/cart-store.js.', true],
    ['- [ ] Make src/cart.js use the store (after step 1).', true],
    ['- [ ] Release notes.', true],
  ], JSON.stringify(bodies));
});

test('#797 in pt-BR the tasks are under `## Tarefas` ("Prova: …") and the paths are unchanged', async () => {
  const bodies = await issuesCreated({ lang: 'pt-BR', translation: PLAN_PT });
  assert.deepEqual(bodies.map((b) => {
    const t = section(b, '## Tarefas');
    return [CityImpact.expectedSection(b), t?.[0], /^- \[ \] Prova: Testes unitários da store/.test(t?.[t.length - 1] || '')];
  }), [
    [['src/cart-store.js'], '- [ ] Criar src/cart-store.js.', true],
    [['src/cart.js'], '- [ ] Fazer src/cart.js usar a store (depois do passo 1).', true],
    [['src/cart-store.js', 'src/cart.js'], '- [ ] Notas da versão.', true],
  ], JSON.stringify(bodies));
});

test('#797 a plan with no "Files that change" gives no `## Expected files` heading, its tasks still there', async () => {
  const bodies = await issuesCreated({ plan: PLAN_NO_FILES });
  assert.deepEqual(bodies.map((b) => [b.includes('Expected files'), section(b, '## Tasks')?.[0] || null]), [
    [false, '- [ ] Create src/cart-store.js.'],
    [false, '- [ ] Make src/cart.js use the store (after step 1).'],
    [false, '- [ ] Release notes.'],
  ], JSON.stringify(bodies));
});

test('#797 the preview shows the body each issue is filed with (its `## Depends on` added once the numbers exist)', async () => {
  const { bodies, previews } = await createdFrom();
  const withoutLinks = (b) => b.replace(/\n\n## Depends on\n(?:- #\d+\n?)+$/, '');
  assert.deepEqual(previews, bodies.map(withoutLinks));
});

// review of #797: the row's count and the body's `## Expected files` follow one rule (DocModel.planFiles, stepFiles):
// a step naming a path without backticks counts it; a step naming none shows no count (its body lists them all)
test('#797 each preview row counts the files its body\'s `## Expected files` names (none when the step names none)', async () => {
  const { rows, previews } = await createdFrom();
  assert.deepEqual({ rows, expected: previews.map((b) => CityImpact.expectedSection(b)?.length || 0) }, { rows: [1, 1, 0], expected: [1, 1, 2] });
});

test('#797 a project with no repository (the local backlog) files the same sections', async () => {
  const bodies = await issuesCreated({ local: true });
  assert.deepEqual(bodies.map((b) => [CityImpact.expectedSection(b), section(b, '## Tasks')?.length]), [
    [['src/cart-store.js'], 2],
    [['src/cart.js'], 2],
    [['src/cart-store.js', 'src/cart.js'], 2],
  ], JSON.stringify(bodies));
});
