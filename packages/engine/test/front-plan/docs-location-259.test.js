// #259 a project's SDLC documents in a separate repository: the project record's `docs` (cleanDocs in
// updateProject), the one resolver (domains/project/docs-location.js), the inputs a workflow declaring
// docs_folder gets at its start, the Documents channel working on the documents repository (commits land
// there, the product's HEAD and status unchanged, nothing pushed), and write-doc's worktree and prompts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeRepo } = require('../repo-workflow-fixtures-485');
const projects = require('../../domains/project/projects');
const { docsLocation, docsRunInputs } = require('../../domains/project/docs-location');
const { workItemNames, workItemFolder, DOCS_FOLDER } = require('../../engine/work-item');
const { loadWorkflow, render } = require('../../engine/workflow');
const { nextInputs } = require('@craftorio/shared/chain-model');

const rm = (d) => fs.rmSync(d, { recursive: true, force: true });

function projectsDir(t, records) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-259-projects-'));
  t.after(() => rm(dir));
  for (const r of records) fs.writeFileSync(path.join(dir, `${r.id}.json`), JSON.stringify(r, null, 2));
  return dir;
}

const INTENT = ['---', 'item: 2026-12-03-demo', 'stage: intent', 'status: draft', 'date: 2026-12-03', 'translation: intent.pt-BR.md', '---', '',
  '# Intent: Demo', '', '## Problem', '', 'Text.', ''].join('\n');
const INTENT_PT = INTENT.replace('translation: intent.pt-BR.md', 'source: intent.md').replace('# Intent: Demo', '# Intenção: Demo').replace('## Problem', '## Problema');

test('#259 no docs setting: the project\'s own repository, docs/work, and today\'s run inputs', async (t) => {
  const dir = projectsDir(t, [{ id: 'app', name: 'App', folder: '/x/app' }]);
  const loc = docsLocation(dir, 'app');
  assert.deepEqual(loc, { mode: 'project', repo: '/x/app', folder: 'docs/work', docsProjectId: null, separate: false, push: false, pushSource: 'default', source: 'default' });
  assert.deepEqual(await docsRunInputs(loc), { docs_repo: '', docs_folder: 'docs/work', docs_branch: '', docs_push: 'no' });
});

test('#259 cleanDocs keeps only another existing project and a safe folder', (t) => {
  const dir = projectsDir(t, [{ id: 'app', name: 'App', folder: '/x/app' }, { id: 'docs', name: 'Docs', folder: '/x/docs' }]);
  const set = (docs) => projects.updateProject(dir, 'app', { docs }).docs;
  assert.deepEqual(set({ mode: 'repo', project: 'docs', folder: 'intents/' }), { mode: 'repo', project: 'docs', folder: 'intents' });
  assert.deepEqual(set({ mode: 'repo', project: 'docs' }), { mode: 'repo', project: 'docs', folder: 'docs/work' });
  assert.equal(set({ mode: 'repo', project: 'app', folder: 'intents' }), undefined, 'not itself');
  assert.equal(set({ mode: 'repo', project: 'nope', folder: 'intents' }), undefined, 'an unknown project');
  for (const folder of ['../up', '/abs', 'C:/abs', 'a/.git/b', 'a//b']) {
    assert.deepEqual(set({ mode: 'repo', project: 'docs', folder }), { mode: 'repo', project: 'docs', folder: 'docs/work' }, folder);
  }
  assert.deepEqual(set({ mode: 'project', folder: 'notes' }), { mode: 'project', folder: 'notes' });
  assert.equal(set({ mode: 'project', folder: 'docs/work' }), undefined, 'the default is no setting');
  assert.equal(set(null), undefined);
});

test('#259 a documents project: its folder and the setting\'s folder; an unknown one is a plain error', async (t) => {
  const docsRepo = makeRepo(t, { 'intents/2026-12-03-demo/intent.md': INTENT });
  const dir = projectsDir(t, [
    { id: 'app', name: 'App', folder: '/x/app', docs: { mode: 'repo', project: 'docs', folder: 'intents' } },
    { id: 'docs', name: 'Docs', folder: docsRepo.dir },
    { id: 'lost', name: 'Lost', folder: '/x/lost', docs: { mode: 'repo', project: 'gone', folder: 'intents' } },
  ]);
  const loc = docsLocation(dir, 'app');
  assert.equal(loc.repo, docsRepo.dir);
  assert.equal(loc.folder, 'intents');
  assert.equal(loc.separate, true);
  assert.deepEqual(await docsRunInputs(loc), { docs_repo: docsRepo.dir, docs_folder: 'intents', docs_branch: 'main', docs_push: 'no' });
  assert.throws(() => docsLocation(dir, 'lost'), /documents project gone of Lost does not exist/);
  assert.deepEqual(workItemNames(docsRepo.dir, 'intents'), ['2026-12-03-demo']);
  assert.equal(workItemFolder(docsRepo.dir, 'demo', 'intents'), '2026-12-03-demo', 'an undated id finds its dated folder');
  assert.equal(DOCS_FOLDER, 'docs/work');
});

test('#259 the Documents channel reads, edits and accepts in the documents repository only', (t) => {
  const product = makeRepo(t, { 'README.md': '# app\n' });
  const docsRepo = makeRepo(t, { 'intents/2026-12-03-demo/intent.md': INTENT, 'intents/2026-12-03-demo/intent.pt-BR.md': INTENT_PT });
  const dir = projectsDir(t, [
    { id: 'app', name: 'App', folder: product.dir, docs: { mode: 'repo', project: 'docs', folder: 'intents' } },
    { id: 'docs', name: 'Docs', folder: docsRepo.dir },
  ]);
  const productHead = product.head();
  const channels = require('../../fronts/plan/channels/docs')({ ws: { projects: dir }, active: new Map() });
  const call = (name, args) => channels.find((c) => c.channel === name).fn(args);
  const items = call('docs:list', { projectId: 'app' });
  assert.deepEqual(items.map((i) => i.item), ['2026-12-03-demo']);
  assert.equal(items[0].docs[0].file, 'intents/2026-12-03-demo/intent.md');
  const doc = call('docs:read', { projectId: 'app', item: '2026-12-03-demo', doc: 'intent' });
  assert.equal(doc.source.file, 'intents/2026-12-03-demo/intent.md');
  const before = docsRepo.head();
  const edit = call('docs:apply-request', { projectId: 'app', item: '2026-12-03-demo', doc: 'intent', messageId: 'm1', request: 'say more', source: { lines: { start: 13, end: 13 }, text: 'More text.' } });
  assert.notEqual(edit.commit, before);
  assert.equal(call('docs:changes', { projectId: 'app' }).changes.length, 1);
  const accepted = call('docs:accept', { projectId: 'app', item: '2026-12-03-demo', doc: 'intent' });
  assert.equal(accepted.status, 'accepted');
  assert.match(fs.readFileSync(path.join(docsRepo.dir, 'intents', '2026-12-03-demo', 'intent.md'), 'utf8'), /status: accepted/);
  assert.equal(product.head(), productHead, 'the product repository has no new commit');
  assert.equal(product.git('status', '--porcelain'), '', 'nor a changed file');
  assert.equal(fs.existsSync(path.join(product.dir, 'docs', 'work')), false);
  assert.equal(docsRepo.git('remote'), '', 'nothing to push to: the test repository has no remote, and nothing pushed');
});

test('#259 write-doc: the worktree and the prompts follow docs_repo / docs_folder, today\'s render without them', () => {
  const wf = loadWorkflow(path.join(__dirname, '..', '..', '..', '..', 'workflows', 'write-doc.yaml'));
  const ctx = (inputs) => ({ inputs: { project_path: '/x/app', base_branch: 'main', item: '2026-12-03-demo', document: 'intent', docs_repo: '', docs_folder: 'docs/work', docs_branch: '', ...inputs }, worktree_dir: '/wt' });
  const today = ctx({});
  assert.equal(render(wf.orchestrator.worktree.repo, today), '/x/app');
  assert.equal(render(wf.orchestrator.worktree.base, today), 'main');
  assert.match(render(wf.agents.writer.system_prompt, today), /\(docs\/work\/2026-12-03-demo\/intent\.md/);
  assert.deepEqual(wf.agents.writer.read_dirs.map((d) => render(d, today).trim()).filter(Boolean), []);
  const apart = ctx({ docs_repo: '/x/docs', docs_folder: 'intents', docs_branch: 'main' });
  assert.equal(render(wf.orchestrator.worktree.repo, apart), '/x/docs');
  assert.match(render(wf.agents.writer.system_prompt, apart), /\(intents\/2026-12-03-demo\/intent\.md/);
  assert.deepEqual(wf.agents.writer.read_dirs.map((d) => render(d, apart).trim()), ['/x/app']);
  assert.equal(render(wf.agents.issue_filer.working_dir, apart), '/x/app', 'the issues go to the product');
  assert.equal(render(wf.agents.issue_filer.working_dir, today), '/wt');
  assert.equal(render(wf.outputs.document.value, apart), '/x/docs/intents/2026-12-03-demo/intent.md');
  assert.equal(render(wf.outputs.document.value, today), 'docs/work/2026-12-03-demo/intent.md');
});

test('#259 a chained run does not get the previous run\'s folder as its docs inputs', () => {
  const defs = { project_path: { type: 'string' }, docs_folder: { type: 'string' }, docs_repo: { type: 'string' }, docs_branch: { type: 'string' } };
  const next = nextInputs({}, { inputs: { project_path: '/x/app' } }, defs);
  assert.equal(next.project_path, '/x/app', 'the folder input is carried');
  assert.notEqual(next.docs_folder, '/x/app');
  assert.notEqual(next.docs_repo, '/x/app');
});
