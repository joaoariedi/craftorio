// #308: the documents' location in the repository's manifest (.craftorio/project.yaml), an optional `docs` key:
// `docs: { repo: <owner>/<name>, folder: <folder> }` (the documents live in another repository, e.g.
// eduardogalbiati/craftorio-docs with its items under intents/) or `docs: { folder: <folder> }` (this
// repository, another folder). Acceptance tests written before the code.
// Seam: packages/engine/domains/project/project-manifest.js parseManifest / readManifest. The contract:
// - the result gains `docs`: { repo: '<owner>/<name>' | null, folder: '<relative folder with />' }, or null when the
//   manifest has no `docs` key or its value is refused;
// - `repo` is a GitHub <owner>/<name> or a git URL (https, ssh, file://: the E2E scenarios clone a local
//   file:// repository), kept as written; a refused value (not a mapping, a folder outside the repository such
//   as ../up or /abs, a bare name or a value with spaces or shell characters) is an error naming `docs` in
//   `errors`, like the other keys' problems, and `docs` is null.
//   What happens to `workflows` in that case is left open on purpose.
// - this repository's own manifest declares docs: { repo: eduardogalbiati/craftorio-docs, folder: intents }.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const load = () => require('../../domains/project/project-manifest');
const ROOT = path.join(__dirname, '..', '..', '..', '..');

const BASE = `version: 1
workflows:
  - name: feature
    category: solo
`;

test('#308 a manifest\'s docs naming another repository: its <owner>/<name> and folder', () => {
  const out = load().parseManifest(`${BASE}docs: { repo: eduardogalbiati/craftorio-docs, folder: intents }\n`);
  assert.deepEqual([out.docs?.repo, out.docs?.folder, out.errors.length], ['eduardogalbiati/craftorio-docs', 'intents', 0]);
});

test('#580 a manifest\'s docs.translation pt (or pt-BR) keeps a pt-BR copy of each document', () => {
  for (const tag of ['pt', 'pt-BR']) {
    const out = load().parseManifest(`${BASE}docs: { folder: intents, translation: ${tag} }\n`);
    assert.deepEqual([out.docs?.translation, out.docs?.folder, out.errors.length], ['pt-BR', 'intents', 0], tag);
  }
});

test('#580 a manifest\'s docs.translation in a language the documents keep no copy in is refused with an error', () => {
  const out = load().parseManifest(`${BASE}docs: { folder: intents, translation: es }\n`);
  assert.equal(out.docs?.translation, undefined);
  assert.equal(out.errors.some((e) => /docs\.translation "es"/.test(e)), true, JSON.stringify(out.errors));
});

test('#580 a manifest\'s docs without translation keeps no copy', () => {
  assert.equal(load().parseManifest(`${BASE}docs: { folder: intents }\n`).docs?.translation, undefined);
});

test('#308 a manifest\'s docs with a folder only: this repository (repo null), that folder', () => {
  const out = load().parseManifest(`${BASE}docs: { folder: docs/work }\n`);
  assert.deepEqual([out.docs?.repo, out.docs?.folder, out.errors.length], [null, 'docs/work', 0]);
});

test('#308 a manifest\'s docs repo may be a git URL (https, file://), kept as written', () => {
  for (const repo of ['https://github.com/eduardogalbiati/craftorio-docs.git', 'file:///home/u/scratch/folders/craftorio-docs']) {
    const out = load().parseManifest(`${BASE}docs: { repo: "${repo}", folder: intents }\n`);
    assert.deepEqual([out.docs?.repo, out.docs?.folder, out.errors.length], [repo, 'intents', 0], repo);
  }
});

test('#308 no docs key: docs is null and no error', () => {
  const out = load().parseManifest(BASE);
  assert.deepEqual([out.docs, out.errors.length], [null, 0]);
});

test('#308 a refused docs value is an error naming docs, and docs is null', () => {
  const refused = [
    'docs: intents',
    'docs: [intents]',
    'docs: { folder: ../up }',
    'docs: { folder: /abs }',
    'docs: { folder: .git }',
    'docs: { folder: intents/.git/hooks }',
    'docs: { folder: . }',
    'docs: { repo: craftorio-docs, folder: intents }',
    'docs: { repo: "https://evil.example/x/y; rm -rf", folder: intents }',
  ];
  for (const line of refused) {
    const out = load().parseManifest(`${BASE}${line}\n`);
    assert.equal(out.docs, null, line);
    assert.equal(out.errors.some((e) => /\bdocs\b/.test(e)), true, `${line}: ${JSON.stringify(out.errors)}`);
  }
});

test('#308 this repository\'s .craftorio/project.yaml puts the documents in eduardogalbiati/craftorio-docs, intents/', () => {
  const out = load().readManifest(ROOT);
  assert.deepEqual([out.docs?.repo, out.docs?.folder], ['eduardogalbiati/craftorio-docs', 'intents']);
});
