// #363 the title the person accepted is the item's from the start: docs:list gives a write-doc run's item the
// run's `title` input while its folder has no document yet (before the run's first step writes the skeleton),
// so the Documents card shows "Resumo do mês", never the folder's slug "resumo-do-mes".
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeRepo } = require('../repo-workflow-fixtures-485');

const ITEM = '2026-12-06-resumo-do-mes';

function projectsDir(t, records) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-363-projects-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const r of records) fs.writeFileSync(path.join(dir, `${r.id}.json`), JSON.stringify(r, null, 2));
  return dir;
}

// a write-doc run just started: its worktree has no folder for the item yet
const startedRun = (repoDir) => ({
  runId: 'r9',
  projectId: 'app',
  status: 'running',
  wf: { metadata: { name: 'write-doc' } },
  inputs: { item: ITEM, document: 'intent', title: 'Resumo do mês', prompt: 'Quero ver para onde foi o meu dinheiro no mês', project_path: repoDir },
  pendingGates: () => [],
});

test('#363 docs:list: the item a write-doc run is starting carries the title the person accepted', (t) => {
  const repo = makeRepo(t, { 'README.md': '# app\n' });
  const dir = projectsDir(t, [{ id: 'app', name: 'App', folder: repo.dir }]);
  const channels = require('../../fronts/plan/channels/docs')({ ws: { projects: dir }, active: new Map([['r9', startedRun(repo.dir)]]) });
  const items = channels.find((c) => c.channel === 'docs:list').fn({ projectId: 'app' });
  const it = items.find((i) => i.item === ITEM);
  assert.ok(it, `no item for the run: ${JSON.stringify(items.map((i) => i.item))}`);
  assert.equal(it.runId, 'r9');
  assert.equal(it.title, 'Resumo do mês', `the card would show the slug: ${JSON.stringify(it)}`);
});

// #806 a pt-BR item's title has no document prefix: "# Intenção: Carrinho salvo" and the plan's
// "# Plano: Intenção: Carrinho salvo" both give "Carrinho salvo" (the plan's epic and "<title>: <step>" issues read it)
test('#806 docs:list: the title of a pt-BR item drops "Intenção: " and "Plano: ", however many', (t) => {
  const item = '2026-12-13-carrinho-salvo';
  const doc = (stage, heading) => `---\nitem: ${item}\nstage: ${stage}\nstatus: draft\n---\n\n# ${heading}\n\n## Problema\n\nA.\n`;
  const cases = [
    [{ [`docs/work/${item}/intent.md`]: doc('intent', 'Intenção: Carrinho salvo') }, 'intent'],
    [{ [`docs/work/${item}/intent.md`]: doc('intent', 'Intenção: Carrinho salvo'), [`docs/work/${item}/plan.md`]: doc('plan', 'Plano: Intenção: Carrinho salvo') }, 'plan'],
    [{ [`docs/work/${item}/intent.md`]: doc('intent', 'Intent: Saved cart'), [`docs/work/${item}/plan.md`]: doc('plan', 'Plan: Intent: Saved cart') }, 'plan (English)'],
  ];
  for (const [files, name] of cases) {
    const repo = makeRepo(t, { 'README.md': '# app\n', ...files });
    const dir = projectsDir(t, [{ id: 'app', name: 'App', folder: repo.dir }]);
    const channels = require('../../fronts/plan/channels/docs')({ ws: { projects: dir }, active: new Map() });
    const it = channels.find((c) => c.channel === 'docs:list').fn({ projectId: 'app' }).find((i) => i.item === item);
    assert.equal(it?.title, name.includes('English') ? 'Saved cart' : 'Carrinho salvo', `${name}: ${JSON.stringify(it)}`);
  }
});

// #806 the skeleton createDoc writes, in either language and for every document, gives back the title it was named
// with (titleOf drops each of the skeleton's own prefixes), and the pt-BR one calls the writer "Escritor"
test('#806 createDoc: each skeleton heading lists under its title, the pt-BR one says "A escrever com o Escritor."', (t) => {
  const docs = require('../../fronts/plan/domains/docs');
  for (const lang of ['en', 'pt-BR']) {
    for (const doc of ['intent', 'spec', 'plan']) {
      const repo = makeRepo(t, { 'README.md': '# app\n' });
      const { item } = docs.createDoc(repo.dir, { item: 'carrinho', doc, title: 'Carrinho salvo', date: '2026-12-13', translated: false, lang });
      const text = fs.readFileSync(path.join(repo.dir, 'docs', 'work', item, `${doc}.md`), 'utf8');
      const listed = docs.listItems(repo.dir).find((i) => i.item === item);
      assert.equal(listed?.title, 'Carrinho salvo', `${lang} ${doc}: ${text.split('\n').find((r) => r.startsWith('# '))}`);
      if (lang === 'pt-BR') {
        assert.match(text, /A escrever com o Escritor\./, text);
        assert.doesNotMatch(text, /writer/i, text);
      }
    }
  }
});
