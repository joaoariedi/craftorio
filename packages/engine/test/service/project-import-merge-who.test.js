// #772: "Can the AI merge on its own?" for a team with tests and CI. A written rule that a person merges (CONTRIBUTING,
// AGENTS.md, a pull request template) makes the recommendation "No, we look first" (see_first), the sentence quoted as
// its evidence; with no sign of who merges, the safe default is see_first too: tests and CI alone are no proof that
// the AI may merge. The readings run by code on a team repository built here (several people, pull requests merged by
// different people, tests on pull requests), then the import's rules recommend as the import screen does
// (project-import-answers.js: every fact read, the reading's value under its key). No AI, no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const R = require('@craftorio/shared/import-rules');
const { makeRepo } = require('../fixtures/team-repos');
const { codeReadings } = require('../../service/project-onboarding-readings');

const ANA = ['Ana', 'ana@example.com'];
const BRUNO = ['Bruno', 'bruno@example.com'];
const CARLA = ['Carla', 'carla@example.com'];

const lines = (...l) => `${l.join('\n')}\n`;
const TESTS_ON_PRS = lines(
  'name: test', 'on:', '  pull_request:', '  push:', '    branches: [main]', 'jobs:', '  test:', '    runs-on: ubuntu-latest',
  '    steps:', '      - uses: actions/checkout@v4', '      - run: npm ci', '      - run: npm test',
);

const MERGIFY = ['mergify[bot]', '37929162+mergify[bot]@users.noreply.github.com'];

// a shop with tests and CI on pull requests, its pull requests merged by two different people (no single maintainer
// in the history), plus `files` ({ rel: text }) committed last; `mergers` who merges them in turn
function shop(t, files = {}, { mergers = [ANA, BRUNO] } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-who-772-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const dir = path.join(root, 'repo');
  fs.mkdirSync(dir);
  const g = makeRepo(dir, { cfgDir: root });
  g.commit(ANA, 'Initial commit', { rel: 'README.md', text: '# loja\n\nA loja online da Acme.\n' });
  g.commit(ANA, 'Add the package', { rel: 'package.json', text: `${JSON.stringify({ name: 'loja', version: '0.1.0', scripts: { test: 'node --test' } }, null, 2)}\n` });
  g.commit(ANA, 'Add the CI', { rel: '.github/workflows/test.yml', text: TESTS_ON_PRS });
  for (let i = 0; i < 4; i += 1) {
    const who = [BRUNO, CARLA, ANA][i % 3];
    g.pr(10 + i, 'main', mergers[i % mergers.length], [[who, `Change ${i + 1}`, `src/m${i}.js`], [who, `Test change ${i + 1}`, `test/m${i}.test.js`]]);
  }
  for (const [rel, text] of Object.entries(files)) g.commit(ANA, `docs: ${rel}`, { rel, text });
  return dir;
}

// every reading by code, as the onboarding runs them, then the facts as the import screen gives them to the rules
async function readAll(folder) {
  const readings = codeReadings();
  const list = [];
  for (const id of Object.keys(readings)) list.push(...((await readings[id]({ folder })).facts || []));
  const f = {};
  for (const x of list) f[x.key] = x.value;
  f.n = list.find((x) => x.key === 'people')?.count;
  return { list, f };
}

async function aiMerge(folder) {
  const { list, f } = await readAll(folder);
  // a team proposing pull requests on the platform, as the history shows
  const recs = R.recommend(f, { changes: 'remote' }, 'en');
  return { list, f, rec: recs.ai_merge };
}

test('#772 the shop reads as a team with tests and CI on pull requests, with no maintainer in its history', async (t) => {
  const { f } = await readAll(shop(t));
  assert.deepEqual({ people: f.people, tests: f.tests, ci: f.ci, landing: f.landing, mergeHistory: f.mergeHistory }, {
    people: 'many', tests: 'unit', ci: 'pr+release', landing: 'reviewed', mergeHistory: undefined,
  });
});

test('#772 tests and CI with no sign of who merges: the safe default is "No, we look first"', async (t) => {
  const { rec } = await aiMerge(shop(t));
  assert.equal(rec.option, 'see_first', `recommended ${rec.option}: ${rec.reason}`);
});

const RULES = [
  ['CONTRIBUTING.md', 'Quem aprova faz o merge.'],
  ['CONTRIBUTING.md', 'Whoever approves the pull request merges it.'],
  ['AGENTS.md', 'A reviewer merges each pull request after approving it.'],
  ['.github/pull_request_template.md', 'O revisor faz o merge depois de aprovar.'],
];
for (const [file, rule] of RULES) {
  test(`#772 ${file} saying "${rule}" makes the recommendation "No, we look first", quoting it`, async (t) => {
    const { list, rec } = await aiMerge(shop(t, { [file]: `# Regras\n\n${rule}\n` }));
    const policy = list.find((x) => x.key === 'mergePolicy');
    assert.deepEqual(policy && { value: policy.value, where: policy.where, excerpt: policy.excerpt }, { value: 'maintainer', where: `${file}:3`, excerpt: rule });
    assert.equal(rec.option, 'see_first', `recommended ${rec.option}: ${rec.reason}`);
    assert.match(rec.reason, /written rules leave merges to a person/);
  });
}

test('#772 a README saying maintainers merge is a written rule too; "never commit your .env" is not', async (t) => {
  const folder = shop(t, { 'README.md': '# loja\n\nA loja online da Acme.\n\nNever commit your .env file.\n\nMaintainers merge pull requests after review.\n' });
  const { list } = await readAll(folder);
  assert.deepEqual(list.filter((x) => x.key === 'mergePolicy').map((x) => [x.where, x.excerpt]), [['README.md:7', 'Maintainers merge pull requests after review.']]);
});

test('#772 an ordinary CONTRIBUTING gives no merge rule, and the recommendation stays the safe default', async (t) => {
  const { list, rec } = await aiMerge(shop(t, { 'CONTRIBUTING.md': '# Contributing\n\nOpen a pull request against `main`.\nRun `npm test` before pushing.\n' }));
  assert.equal(list.some((x) => x.key === 'mergePolicy'), false);
  assert.deepEqual([rec.option, rec.reason], ['see_first', 'There are tests and CI, but nothing shows who merges here: a person looks first.']);
});

test('#772 a bot merging the pull requests in the history is the evidence that lets the AI merge', async (t) => {
  const { f, rec } = await aiMerge(shop(t, {}, { mergers: [MERGIFY] }));
  assert.equal(f.mergeHistory, 'bot');
  assert.deepEqual([rec.option, rec.reason], ['ask_when_unsure', 'The history shows a bot merging the pull requests once the checks pass.']);
});

test('#772 a written rule wins over a bot merging in the history', async (t) => {
  const { rec } = await aiMerge(shop(t, { 'CONTRIBUTING.md': '# Regras\n\nQuem aprova faz o merge.\n' }, { mergers: [MERGIFY] }));
  assert.equal(rec.option, 'see_first');
});
