// #290: the project setting that lets the app push the documents repository (Project Settings › Documents,
// "Commit and push automatically"): off by default, #799 on by default for a separate documents repository with an
// `origin` remote (`pushSource` says who decided). #652 lets the product's own documents folder publish too.
// Acceptance tests written before the code.
//
// The interface these tests assume:
// - projects.js cleanDocs (updateProject's `docs`): { mode: 'repo', project, folder, push: true } keeps `push: true`;
//   push missing / not a boolean → no `push` key (off is the default, the record unchanged); since #652 an
//   explicit `push: false` is kept and { mode: 'project' } keeps `push: true` (its documents folder only).
// - docs-location.js docsLocation(...) → also `push`: true only for { mode: 'repo', push: true } with a separate
//   repository, else false.
// - docsRunInputs(location) → also `docs_push`: 'yes' when location.push and location.separate, else 'no'.
//   (docs-location-259.test.js's deepEquals gain `push: false` / `docs_push: 'no'`.)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeRepo } = require('../repo-workflow-fixtures-485');
const projects = require('../../domains/project/projects');
const { docsLocation, docsRunInputs } = require('../../domains/project/docs-location');

function projectsDir(t, records) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-290-projects-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const r of records) fs.writeFileSync(path.join(dir, `${r.id}.json`), JSON.stringify(r, null, 2));
  return dir;
}

test('#290 cleanDocs keeps push: true for documents in another project\'s repository', (t) => {
  const dir = projectsDir(t, [{ id: 'app', name: 'App', folder: '/x/app' }, { id: 'docs', name: 'Docs', folder: '/x/docs' }]);
  const set = (docs) => projects.updateProject(dir, 'app', { docs }).docs;
  assert.deepEqual(set({ mode: 'repo', project: 'docs', folder: 'intents', push: true }), { mode: 'repo', project: 'docs', folder: 'intents', push: true });
});

// #652: an explicit `push: false` is now kept (the person's off beats the manifest's on), and the product's own
// repository keeps `push: true` (only its documents folder is published): see docs-location-publish-652.test.js.
test('#290 cleanDocs: push missing or not a boolean is no push key (off by default)', (t) => {
  const dir = projectsDir(t, [{ id: 'app', name: 'App', folder: '/x/app' }, { id: 'docs', name: 'Docs', folder: '/x/docs' }]);
  const set = (docs) => projects.updateProject(dir, 'app', { docs }).docs;
  const plain = { mode: 'repo', project: 'docs', folder: 'intents' };
  assert.deepEqual([set({ ...plain, push: 'yes' }), set(plain)], [plain, plain]);
});

test('#290 docsLocation and docsRunInputs: push on for an external repository gives push true and docs_push yes', async (t) => {
  const docsRepo = makeRepo(t, { 'intents/.keep': '' });
  const dir = projectsDir(t, [
    { id: 'app', name: 'App', folder: '/x/app', docs: { mode: 'repo', project: 'docs', folder: 'intents', push: true } },
    { id: 'docs', name: 'Docs', folder: docsRepo.dir },
  ]);
  const loc = docsLocation(dir, 'app');
  const inputs = await docsRunInputs(loc);
  assert.deepEqual([loc.push, inputs.docs_push, inputs.docs_repo], [true, 'yes', docsRepo.dir]);
});

test('#290 docsLocation and docsRunInputs: a documents repository without a remote: push off by default (#799)', async (t) => {
  const docsRepo = makeRepo(t, { 'intents/.keep': '' });
  const dir = projectsDir(t, [
    { id: 'app', name: 'App', folder: '/x/app', docs: { mode: 'repo', project: 'docs', folder: 'intents' } },
    { id: 'docs', name: 'Docs', folder: docsRepo.dir },
  ]);
  const off = docsLocation(dir, 'app');
  assert.deepEqual([off.push, off.pushSource, (await docsRunInputs(off)).docs_push], [false, 'default', 'no']);
});

// #799 a separate documents repository with an `origin` remote is published by default; the person's own choice wins
function withOrigin(t) {
  const docsRepo = makeRepo(t, { 'intents/.keep': '' });
  docsRepo.git('remote', 'add', 'origin', 'https://github.com/o/docs.git');
  return docsRepo;
}

test('#799 docsLocation: an external documents repository with an origin and no choice pushes by default, docs_push yes', async (t) => {
  const docsRepo = withOrigin(t);
  const dir = projectsDir(t, [
    { id: 'app', name: 'App', folder: '/x/app', docs: { mode: 'repo', project: 'docs', folder: 'intents' } },
    { id: 'docs', name: 'Docs', folder: docsRepo.dir },
  ]);
  const loc = docsLocation(dir, 'app');
  assert.deepEqual([loc.push, loc.pushSource, (await docsRunInputs(loc)).docs_push], [true, 'default', 'yes']);
});

test('#799 docsLocation: the person\'s push: false beats the default; push: true says person', (t) => {
  const docsRepo = withOrigin(t);
  const dir = projectsDir(t, [
    { id: 'off', name: 'Off', folder: '/x/off', docs: { mode: 'repo', project: 'docs', folder: 'intents', push: false } },
    { id: 'on', name: 'On', folder: '/x/on', docs: { mode: 'repo', project: 'docs', folder: 'intents', push: true } },
    { id: 'docs', name: 'Docs', folder: docsRepo.dir },
  ]);
  const off = docsLocation(dir, 'off');
  const on = docsLocation(dir, 'on');
  assert.deepEqual([off.push, off.pushSource, on.push, on.pushSource], [false, 'person', true, 'person']);
});

test('#799 docsLocation: the product\'s own repository (with an origin) and local only stay off', (t) => {
  const own = withOrigin(t);
  const dir = projectsDir(t, [
    { id: 'own', name: 'Own', folder: own.dir, docs: { mode: 'project', folder: 'docs/work' } },
    { id: 'local', name: 'Local', folder: own.dir, docs: { mode: 'local' } },
  ]);
  const a = docsLocation(dir, 'own');
  const b = docsLocation(dir, 'local');
  assert.deepEqual([a.push, a.pushSource, b.push], [false, 'default', false]);
});
