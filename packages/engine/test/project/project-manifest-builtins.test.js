// #775: two reading errors of the onboarding test. Tests run by node's own runner are seen, a folder named
// (`node --test test/`) and names with spaces and accents included (nomes-dificeis, F4, F9); a manifest whose
// `default` and `kinds` name Craftorio's built-in workflows (feature, fix) is valid (ja-configurado), and the problems a
// manifest does have (F5's `mode: nuvem`) are told by the docs reading, field by field, so the import names them in
// the person's language on the reading's screen. Code only, no AI.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const { read } = require('../../domains/project/import-readings');
const { parseManifest } = require('../../domains/project/project-manifest');
const { BUILTIN_WORKFLOWS } = require('@craftorio/shared/default-workflow');

const APP_ROOT = path.resolve(__dirname, '..', '..', '..', '..');

// a committed project folder with `files` ({ rel: text | object as JSON })
function project(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'manifest-builtins-775-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), typeof text === 'string' ? text : `${JSON.stringify(text, null, 2)}\n`);
  }
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Ana', '-c', 'user.email=ana@example.com', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...args], { cwd: dir, stdio: 'ignore' });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'Initial commit');
  return dir;
}

const factOf = async (id, folder, key) => (await read(id, { folder })).facts.find((f) => f.key === key);

// ---- node --test -------------------------------------------------------------------------------------------------

const NODE_TEST_PROJECTS = [
  ['nomes-dificeis (a folder named, spaces and accents)', { 'package.json': { scripts: { test: 'node --test "testes unitários/"' } }, 'testes unitários/cálculo de horas.test.js': "require('node:test');\n" }],
  ['nomes-dificeis (node finds them)', { 'package.json': { scripts: { test: 'node --test' } }, 'testes unitários/cálculo de horas.test.js': "require('node:test');\n" }],
  ['F4 (node --test test/)', { 'package.json': { scripts: { test: 'node --test test/' } }, 'test/a.test.js': "require('node:test');\n" }],
  ['F9 (node --test ./test, a .mjs file)', { 'package.json': { scripts: { test: 'node --test ./test' } }, 'test/a.test.mjs': "import 'node:test';\n" }],
  ['a script npm test runs', { 'package.json': { scripts: { test: 'npm run unit', unit: 'node --test src' } }, 'src/horas.test.js': "require('node:test');\n" }],
];
for (const [name, files] of NODE_TEST_PROJECTS) {
  test(`#775 ${name}: the tests node --test runs read as unit tests`, async (t) => {
    const tests = await factOf('tests', project(t, files), 'tests');
    assert.deepEqual({ value: tests?.value, where: tests?.where }, { value: 'unit', where: 'package.json' });
  });
}

test('#775 a folder named by node --test with no test file in it still reads as no tests', async (t) => {
  const tests = await factOf('tests', project(t, { 'package.json': { scripts: { test: 'node --test test/' } }, 'test/helpers.js': 'module.exports = {};\n' }), 'tests');
  assert.equal(tests?.value, 'none');
});

// ---- the manifest ------------------------------------------------------------------------------------------------

const JA_CONFIGURADO = [
  'version: 1',
  'default: feature',
  'kinds:',
  '  feature: { name: feature, mode: remote }',
  '  fix: { name: fix, mode: remote }',
  'auto_merge: { enabled: false }',
  '',
].join('\n');

test('#775 the built-in workflows are those Craftorio bundles', () => {
  const bundled = fs.readdirSync(path.join(APP_ROOT, 'workflows')).map((f) => f.replace(/\.ya?ml$/, ''));
  assert.deepEqual(BUILTIN_WORKFLOWS.filter((name) => !bundled.includes(name)), []);
  for (const name of ['feature', 'fix', 'write-doc', 'deps', 'release']) assert.ok(BUILTIN_WORKFLOWS.includes(name), name);
});

test('#775 ja-configurado: default and kinds naming feature and fix are valid with no workflows listed', () => {
  const m = parseManifest(JA_CONFIGURADO);
  assert.deepEqual({ errors: m.errors, preferenceErrors: m.preferenceErrors, problems: m.problems }, { errors: [], preferenceErrors: [], problems: [] });
  assert.equal(m.default, 'feature');
  assert.deepEqual(m.kinds, { feature: { name: 'feature', inputs: { mode: 'remote' } }, fix: { name: 'fix', inputs: { mode: 'remote' } } });
});

test('#775 ja-configurado: built-ins beside the manifest\'s own workflows are valid too', () => {
  const m = parseManifest(['workflows:', '  - name: deploy-preview', '    file: workflows/deploy-preview.yaml', 'default: feature', 'kinds:', '  fix: fix', '  docs: write-doc', ''].join('\n'));
  assert.deepEqual([m.errors, m.preferenceErrors], [[], []]);
  assert.deepEqual([m.default, m.kinds.fix.name, m.kinds.docs.name], ['feature', 'fix', 'write-doc']);
});

test('#775 ja-configurado reads with no manifest problem', async (t) => {
  const facts = (await read('docs', { folder: project(t, { '.craftorio/project.yaml': JA_CONFIGURADO, 'README.md': '# Já configurado\n' }) })).facts;
  assert.deepEqual(facts.filter((f) => f.key === 'manifest_problem'), []);
});

test('#775 F5: mode: nuvem is told by the reading, with its field, the value given and what Craftorio takes', async (t) => {
  const folder = project(t, { '.craftorio/project.yaml': 'mode: nuvem\nkinds:\n  feature: { name: feature, mode: nuvem }\n' });
  const problems = (await read('docs', { folder })).facts.filter((f) => f.key === 'manifest_problem')
    .map(({ where, field, given, allowed }) => ({ where, field, given, allowed }));
  assert.deepEqual(problems, [
    { where: '.craftorio/project.yaml', field: 'mode', given: 'nuvem', allowed: ['local', 'remote', 'fork'] },
    { where: '.craftorio/project.yaml', field: 'kinds.feature.mode', given: 'nuvem', allowed: ['local', 'remote', 'fork'] },
  ]);
});

test('#775 a kind naming a workflow that is neither listed nor built in is still a problem, said by its field', () => {
  const m = parseManifest('kinds:\n  feature: { name: my-flow }\ndefault: other\n');
  assert.deepEqual(m.problems.map(({ field, value }) => ({ field, value })), [{ field: 'kinds.feature', value: 'my-flow' }, { field: 'default', value: 'other' }]);
  assert.ok(m.problems[0].allowed.includes('feature'));
  assert.equal(m.default, null);
});
