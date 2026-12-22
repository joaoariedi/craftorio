// #308 the documents' location in the repository's manifest (.craftorio/project.yaml `docs`), read by the one
// resolver (domains/project/docs-location.js docsLocation). Acceptance tests written before the code.
// The contract (what the developer implements):
// - order: the project record's Settings `docs` wins, then the manifest's `docs` (read from the project's folder),
//   then the project's own repository's docs/work; the result gains `source`: 'settings' | 'manifest' | 'default';
// - manifest `docs: { repo: <owner>/<name>, folder }`: the documents project is the workspace project whose
//   repository is github.com/<owner>/<name> (its record's `repo` / its folder's origin, https or ssh form, with or
//   without .git): `repo` its folder, `folder` the manifest's, `separate` true, `push` true (#799: on by default for
//   a separate repository with an origin; the Settings switch turns it off, #290);
// - no workspace project has that repository: no throw and no fallback to the product's docs/work; the location is
//   { missing: true, missingRepo: '<owner>/<name>', source: 'manifest', repo: <not the product's folder>, ... };
// - the Documents channel: docs:list of such a project lists none of the product's docs/work items (an empty list,
//   no throw), and a new channel docs:location { projectId } (method docsLocation) returns the location above, so
//   the Documents screen and Project Settings can show it;
// - the Documents screen's Add button creates the documents project (projects:create); once it exists (here
//   createProject on a folder whose origin is that repository) the product resolves to it, push on (#799).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeRepo } = require('../repo-workflow-fixtures-485');
const projects = require('../../domains/project/projects');

const loadLocation = () => require('../../domains/project/docs-location');
const rm = (d) => fs.rmSync(d, { recursive: true, force: true });

const SLUG = 'eduardogalbiati/craftorio-docs';
const HTTPS = `https://github.com/${SLUG}.git`;
const SSH = `git@github.com:${SLUG}.git`;
const INTENT = ['---', 'item: 2026-12-03-demo', 'stage: intent', 'status: draft', 'date: 2026-12-03', '---', '', '# Intent: Demo', '', '## Problem', '', 'Text.', ''].join('\n');
const OWN = INTENT.replace(/2026-12-03-demo/g, '2026-12-01-own').replace('Demo', 'Own');
const manifest = (docsLine) => `version: 1\nworkflows:\n  - name: feature\n    category: solo\n${docsLine ? `${docsLine}\n` : ''}`;

function projectsDir(t, records) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-308-projects-'));
  t.after(() => rm(dir));
  for (const r of records) fs.writeFileSync(path.join(dir, `${r.id}.json`), JSON.stringify(r, null, 2));
  return dir;
}

// the product: its manifest's docs line and one item of its own under docs/work
const productRepo = (t, docsLine) => makeRepo(t, { '.craftorio/project.yaml': manifest(docsLine), 'docs/work/2026-12-01-own/intent.md': OWN });
// the documents repository, with its origin on GitHub
function docsRepoWithOrigin(t, url) {
  const repo = makeRepo(t, { 'intents/2026-12-03-demo/intent.md': INTENT });
  repo.git('remote', 'add', 'origin', url);
  return repo;
}
const channelsOf = (dir) => require('../../fronts/plan/channels/docs')({ ws: { projects: dir }, active: new Map() });
const channel = (dir, name) => {
  const c = channelsOf(dir).find((x) => x.channel === name);
  assert.ok(c, `no ${name} channel`);
  return c.fn;
};

for (const [form, url] of [['https', HTTPS], ['ssh', SSH]]) {
  test(`#308 the manifest's docs.repo is the workspace project whose remote is that repository (${form})`, (t) => {
    const product = productRepo(t, `docs: { repo: ${SLUG}, folder: intents }`);
    const docsRepo = docsRepoWithOrigin(t, url);
    const dir = projectsDir(t, [{ id: 'app', name: 'App', folder: product.dir }, { id: 'cdocs', name: 'craftorio-docs', folder: docsRepo.dir, repo: url }]);
    const loc = loadLocation().docsLocation(dir, 'app');
    assert.deepEqual([loc.source, loc.repo, loc.folder, loc.docsProjectId, loc.separate, loc.push, loc.pushSource, !!loc.missing], ['manifest', docsRepo.dir, 'intents', 'cdocs', true, true, 'default', false]);
  });
}

test('#308 the project\'s Settings docs wins over the manifest\'s', (t) => {
  const product = productRepo(t, `docs: { repo: ${SLUG}, folder: intents }`);
  const docsRepo = docsRepoWithOrigin(t, HTTPS);
  const other = makeRepo(t, { 'notes/2026-12-03-demo/intent.md': INTENT });
  const dir = projectsDir(t, [
    { id: 'app', name: 'App', folder: product.dir, docs: { mode: 'repo', project: 'other', folder: 'notes' } },
    { id: 'here', name: 'Here', folder: product.dir, docs: { mode: 'project', folder: 'notes' } },
    { id: 'cdocs', name: 'craftorio-docs', folder: docsRepo.dir, repo: HTTPS },
    { id: 'other', name: 'Other', folder: other.dir },
  ]);
  const { docsLocation } = loadLocation();
  const apart = docsLocation(dir, 'app');
  const here = docsLocation(dir, 'here');
  assert.deepEqual([apart.source, apart.repo, apart.folder], ['settings', other.dir, 'notes']);
  assert.deepEqual([here.source, here.repo, here.folder], ['settings', product.dir, 'notes']);
});

test('#308 no Settings docs and no manifest docs: the own repository\'s docs/work, source default; a manifest folder only: source manifest', (t) => {
  const plain = productRepo(t, null);
  const folderOnly = productRepo(t, 'docs: { folder: notes }');
  const dir = projectsDir(t, [{ id: 'plain', name: 'Plain', folder: plain.dir }, { id: 'folder', name: 'Folder', folder: folderOnly.dir }]);
  const { docsLocation } = loadLocation();
  const a = docsLocation(dir, 'plain');
  const b = docsLocation(dir, 'folder');
  assert.deepEqual([a.source, a.repo, a.folder, a.separate], ['default', plain.dir, 'docs/work', false]);
  assert.deepEqual([b.source, b.repo, b.folder, b.separate], ['manifest', folderOnly.dir, 'notes', false]);
});

test('#308 the manifest names a repository no workspace project has: missing, named, never the product\'s docs/work', (t) => {
  const product = productRepo(t, `docs: { repo: ${SLUG}, folder: intents }`);
  const dir = projectsDir(t, [{ id: 'app', name: 'App', folder: product.dir }]);
  const loc = loadLocation().docsLocation(dir, 'app');
  assert.deepEqual([loc.missing, loc.missingRepo, loc.source, loc.repo === product.dir], [true, SLUG, 'manifest', false]);
});

for (const status of ['failed', 'cloning']) {
  test(`#308 a documents project whose clone is ${status} holds no documents yet: the location stays missing`, (t) => {
    const product = productRepo(t, `docs: { repo: ${SLUG}, folder: intents }`);
    const docsRepo = docsRepoWithOrigin(t, HTTPS);
    const dir = projectsDir(t, [{ id: 'app', name: 'App', folder: product.dir }, { id: 'cdocs', name: 'craftorio-docs', folder: docsRepo.dir, repo: HTTPS, status }]);
    const loc = loadLocation().docsLocation(dir, 'app');
    assert.deepEqual([loc.missing, loc.missingRepo, loc.repo, loc.docsProjectId], [true, SLUG, null, null]);
  });
}

test('#308 the owner\'s explicit "this repository, docs/work" in Settings wins over the manifest', (t) => {
  const product = productRepo(t, `docs: { repo: ${SLUG}, folder: intents }`);
  const docsRepo = docsRepoWithOrigin(t, HTTPS);
  const dir = projectsDir(t, [{ id: 'app', name: 'App', folder: product.dir }, { id: 'cdocs', name: 'craftorio-docs', folder: docsRepo.dir, repo: HTTPS }]);
  const saved = projects.updateProject(dir, 'app', { docs: { mode: 'project', folder: 'docs/work', explicit: true } }).docs;
  assert.deepEqual(saved, { mode: 'project', folder: 'docs/work', explicit: true });
  const loc = loadLocation().docsLocation(dir, 'app');
  assert.deepEqual([loc.source, loc.repo, loc.folder, loc.separate, !!loc.missing, loc.manifest], ['settings', product.dir, 'docs/work', false, false, true]);
});

test('#308 the same choice without explicit is no Settings choice: the manifest still decides', (t) => {
  const product = productRepo(t, `docs: { repo: ${SLUG}, folder: intents }`);
  const docsRepo = docsRepoWithOrigin(t, HTTPS);
  const dir = projectsDir(t, [{ id: 'app', name: 'App', folder: product.dir }, { id: 'cdocs', name: 'craftorio-docs', folder: docsRepo.dir, repo: HTTPS }]);
  projects.updateProject(dir, 'app', { docs: { mode: 'project', folder: 'docs/work' } });
  const loc = loadLocation().docsLocation(dir, 'app');
  assert.deepEqual([loc.source, loc.repo, loc.folder], ['manifest', docsRepo.dir, 'intents']);
});

test('#308 docs:list of a project whose documents repository is missing lists none of the product\'s docs/work items', (t) => {
  const product = productRepo(t, `docs: { repo: ${SLUG}, folder: intents }`);
  const dir = projectsDir(t, [{ id: 'app', name: 'App', folder: product.dir }]);
  const items = channel(dir, 'docs:list')({ projectId: 'app' });
  assert.deepEqual((items || []).map((i) => i.item), []);
});

test('#308 docs:location reports the missing documents repository', (t) => {
  const product = productRepo(t, `docs: { repo: ${SLUG}, folder: intents }`);
  const dir = projectsDir(t, [{ id: 'app', name: 'App', folder: product.dir }]);
  const loc = channel(dir, 'docs:location')({ projectId: 'app' });
  assert.deepEqual([loc?.missing, loc?.missingRepo, loc?.source], [true, SLUG, 'manifest']);
});

test('#308 once the documents project is created, the product resolves to it from the manifest, push on by default (#799)', async (t) => {
  const product = productRepo(t, `docs: { repo: ${SLUG}, folder: intents }`);
  const docsRepo = docsRepoWithOrigin(t, HTTPS);
  const dir = projectsDir(t, [{ id: 'app', name: 'App', folder: product.dir }]);
  const { docsLocation } = loadLocation();
  assert.equal(docsLocation(dir, 'app').missing, true, 'missing before');
  const created = await projects.createProject(dir, { name: 'craftorio-docs', folder: docsRepo.dir });
  const loc = docsLocation(dir, 'app');
  assert.deepEqual([!!loc.missing, loc.source, loc.repo, loc.folder, loc.docsProjectId, loc.push], [false, 'manifest', docsRepo.dir, 'intents', created.id, true]);
});
