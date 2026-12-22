// #652 who publishes the documents: the team's rule in the repository's manifest and the person's own setting.
// Acceptance tests written before the code (packages/engine/domains/project/project-manifest.js parseDocs,
// docs-location.js docsLocation / docsRunInputs, projects.js cleanDocs).
// The contract:
// - the manifest's `docs` (.craftorio/project.yaml) takes `push: true`: publishing on for everybody;
//   readManifest(dir).docs.push is true then, false when absent;
// - docsLocation(...).push: the person's setting first — the project record's docs.push === false turns it off on this
//   computer whatever the manifest says; docs.push === true turns it on; no push in the record follows the manifest's
//   `docs.push` (true → on), whether the location comes from the manifest or from the person's Settings;
// - every place documents live publishes (task 8): a separate documents repository AND the documents folder of the
//   product's own repository (docs { mode: 'project', push: true } now gives push true; #290 refused it);
// - projects.js cleanDocs (updateProject's `docs`) keeps an explicit `push: false` (the person's off, so the
//   manifest's on does not win) and keeps `push: true` for { mode: 'project' } too.
//   NOTE for the developer: this supersedes two #290 tests in docs-location-push-290.test.js ("push off ... is no push
//   key" for `false`, and "documents in the project's own repository never keep push" / "never for the project's own
//   repository"): update them to this rule.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeRepo } = require('../repo-workflow-fixtures-485');
const projects = require('../../domains/project/projects');
const { readManifest } = require('../../domains/project/project-manifest');
const { docsLocation, docsRunInputs } = require('../../domains/project/docs-location');

const SLUG = 'eduardogalbiati/craftorio-docs';
const HTTPS = `https://github.com/${SLUG}.git`;
const manifest = (docsLine) => `version: 1\nworkflows:\n  - name: feature\n    category: solo\n${docsLine}\n`;

function projectsDir(t, records) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-652-projects-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const r of records) fs.writeFileSync(path.join(dir, `${r.id}.json`), JSON.stringify(r, null, 2));
  return dir;
}
// the product whose manifest says `docsLine`, and the documents repository (origin on GitHub) as a workspace project
function setup(t, docsLine, appDocs = null) {
  const product = makeRepo(t, { '.craftorio/project.yaml': manifest(docsLine) });
  const docsRepo = makeRepo(t, { 'intents/.keep': '' });
  docsRepo.git('remote', 'add', 'origin', HTTPS);
  const dir = projectsDir(t, [
    { id: 'app', name: 'App', folder: product.dir, ...(appDocs ? { docs: appDocs } : {}) },
    { id: 'cdocs', name: 'craftorio-docs', folder: docsRepo.dir, repo: HTTPS },
  ]);
  return { dir, product, docsRepo };
}

test('#652 the manifest\'s docs.push is read: true when set, false when absent', (t) => {
  const on = makeRepo(t, { '.craftorio/project.yaml': manifest(`docs: { repo: ${SLUG}, folder: intents, push: true }`) });
  const off = makeRepo(t, { '.craftorio/project.yaml': manifest(`docs: { repo: ${SLUG}, folder: intents }`) });
  assert.deepEqual([readManifest(on.dir).docs?.push, readManifest(off.dir).docs?.push, readManifest(on.dir).errors], [true, false, []]);
});

test('#652 the team\'s rule: the manifest turns publishing on for everybody (docs_push yes for runs)', async (t) => {
  const { dir, docsRepo } = setup(t, `docs: { repo: ${SLUG}, folder: intents, push: true }`);
  const loc = docsLocation(dir, 'app');
  const inputs = await docsRunInputs(loc);
  assert.deepEqual([loc.source, loc.repo, loc.push, loc.pushSource, inputs.docs_push], ['manifest', docsRepo.dir, true, 'team', 'yes']);
});

test('#652 the manifest\'s rule also holds when the person chose the place in Settings without a push of their own', (t) => {
  const { dir } = setup(t, `docs: { repo: ${SLUG}, folder: intents, push: true }`, { mode: 'repo', project: 'cdocs', folder: 'intents' });
  const loc = docsLocation(dir, 'app');
  assert.deepEqual([loc.source, loc.push], ['settings', true]);
});

test('#652 a person\'s setting still turns it off on their computer', (t) => {
  const { dir } = setup(t, `docs: { repo: ${SLUG}, folder: intents, push: true }`, { mode: 'repo', project: 'cdocs', folder: 'intents', push: false });
  const loc = docsLocation(dir, 'app');
  assert.deepEqual([loc.push, loc.pushSource], [false, 'person']);
});

test('#652 the documents folder of the product\'s own repository publishes too, by the setting or by the manifest', (t) => {
  const bySetting = setup(t, 'docs: { folder: docs/work }', { mode: 'project', folder: 'docs/work', push: true });
  const byManifest = setup(t, 'docs: { folder: docs/work, push: true }');
  const a = docsLocation(bySetting.dir, 'app');
  const b = docsLocation(byManifest.dir, 'app');
  assert.deepEqual([a.mode, a.separate, a.push, b.mode, b.source, b.push], ['project', false, true, 'project', 'manifest', true]);
});

test('#652 Settings keep the person\'s off and the own repository\'s on', (t) => {
  const dir = projectsDir(t, [{ id: 'app', name: 'App', folder: '/x/app' }, { id: 'docs', name: 'Docs', folder: '/x/docs' }]);
  const set = (docs) => projects.updateProject(dir, 'app', { docs }).docs;
  assert.deepEqual(
    [set({ mode: 'repo', project: 'docs', folder: 'intents', push: false }), set({ mode: 'project', folder: 'notes', push: true })],
    [{ mode: 'repo', project: 'docs', folder: 'intents', push: false }, { mode: 'project', folder: 'notes', push: true }],
  );
});
