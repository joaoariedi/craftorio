// #216: the E2E inventory (step 1 of 8 of the regrouping in 24 screen suites): every scenario with its
// feature file, suite, tags, issues, number of steps and the step definition each step resolves to; the
// totals; the times from a Playwright results.json (launch share per suite and in total); the shared
// paths (scenarios sharing their launch step and first three action steps); a feature file without a
// suite fails the inventory. It parses files only: it starts no app.
// Seams (written before the code, so the module is loaded inside each test):
//   scripts/e2e-inventory.js exports inventory({ root, resultsFile? }) → {
//     scenarios: [{ feature, name, suite, tags, issues, steps, definitions: [{ text, file, pattern }], durationMs }],
//     totals: { scenarios, featureFiles, stepDefinitions, usedByOne, unused },
//     unusedDefinitions: [{ file, pattern }], unassigned: [feature file],
//     loadErrors: [{ file, message }] (a step file that throws on load: the CLI fails),
//     unmatchedSources: [{ suite, glob }] (a source glob matching no source file: a warning),
//     times: null | { total: { durationMs, launchMs, launchShare }, suites: { '<front>/<suite>': {...} } },
//     sharedPaths: { '<front>/<suite>': [{ steps, count, scenarios }] } }
//   where root holds features/ (and fronts/<id>/features/) and e2e-suites.json, paths are root-relative
//   with '/', resultsFile defaults to <root>/.test-output/e2e/results.json, launchShare is a fraction.
//   The CLI `node scripts/e2e-inventory.js [--root <dir>] [--results <file>] [--out <file>]` prints it,
//   writes it as JSON to --out, and exits non-zero when a feature file has no suite.
//   e2e-suites.json: { suites: [{ front, suite, features: [file], sources: [glob] }] }.
// The fixture is written into a temp folder (a .feature under test/ would be picked up by repo checks).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'e2e-inventory.js');
const load = () => require('../scripts/e2e-inventory');

const ALPHA = `Feature: Alpha screen

  @issue-11
  Scenario: Alpha opens the list
    Given the app is open
    When I open the alpha screen
    And I pick the item "one"
    And I sort the list
    Then the list has 3 items

  @issue-11 @issue-12 @smoke
  Scenario: Alpha filters the list
    Given the app is open
    When I open the alpha screen
    And I pick the item "one"
    And I sort the list
    Then I see the filter

  @issue-13
  Scenario: Alpha picks another item
    Given the app is open
    When I open the alpha screen
    And I pick the item "two"
    And I sort the list
`;

const BETA = `Feature: Beta screen

  @issue-12
  Scenario: Beta shows the empty state
    Given the app is open with no projects
    When I open the beta screen
    Then the list has 0 items
`;

const STEPS = `const { Given, When, Then } = require('./fixtures');

Given('the app is open', async ({ page }) => {});
Given('the app is open with no projects', async ({ page }) => {});
When('I open the alpha screen', async ({ page }) => {});
When('I open the beta screen', async ({ page }) => {});
When('I pick the item {string}', async ({ page }, item) => {});
When('I sort the list', async ({ page }) => {});
Then('the list has {int} items', async ({ page }, n) => {});
Then('I see the filter', async ({ page }) => {});
Then('I see a button nobody clicks', async ({ page }) => {});
`;

const SUITES = {
  suites: [
    { front: 'build', suite: 'alpha', features: ['features/alpha.feature'], sources: ['fronts/build/**/alpha*'] },
    { front: 'plan', suite: 'beta', features: ['features/beta.feature'], sources: ['fronts/plan/**/beta*'] },
  ],
};

// Playwright's JSON reporter, as playwright-bdd's generated specs give it (files relative to .features-gen)
const spec = (file, title, duration, launchTitle, launchMs) => ({
  title,
  file,
  tests: [{ projectName: 'behaviour', results: [{ status: 'passed', duration, steps: [
    { title: launchTitle, duration: launchMs },
    { title: 'When an action', duration: duration - launchMs },
  ] }] }],
});
const RESULTS = {
  suites: [
    { title: 'features/alpha.feature.spec.js', file: 'features/alpha.feature.spec.js', specs: [], suites: [{
      title: 'Alpha screen', file: 'features/alpha.feature.spec.js', suites: [], specs: [
        spec('features/alpha.feature.spec.js', 'Alpha opens the list', 10000, 'Given the app is open', 4000),
        spec('features/alpha.feature.spec.js', 'Alpha filters the list', 6000, 'Given the app is open', 2000),
        spec('features/alpha.feature.spec.js', 'Alpha picks another item', 4000, 'Given the app is open', 2000),
      ] }] },
    { title: 'features/beta.feature.spec.js', file: 'features/beta.feature.spec.js', specs: [], suites: [{
      title: 'Beta screen', file: 'features/beta.feature.spec.js', suites: [], specs: [
        spec('features/beta.feature.spec.js', 'Beta shows the empty state', 4000, 'Given the app is open with no projects', 3000),
      ] }] },
  ],
};

// every fixture folder is removed when the file's tests end
const roots = [];
test.after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

function fixture({ suites = SUITES, results = null, files = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-inventory-'));
  roots.push(root);
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  write('package.json', JSON.stringify({ name: 'fixture', private: true, workspaces: [] }));
  write('features/alpha.feature', ALPHA);
  write('features/beta.feature', BETA);
  write('features/steps/fixture.steps.js', STEPS);
  write('e2e-suites.json', JSON.stringify(suites, null, 2));
  if (results) write('.test-output/e2e/results.json', JSON.stringify(results));
  for (const [rel, text] of Object.entries(files)) write(rel, text);
  return root;
}
const scenario = (inv, name) => inv.scenarios.find((s) => s.name === name);
const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 0.001, `${label}: ${actual} ≠ ${expected}`);

test('#216 lists every scenario with its feature file, suite, tags, issues and number of steps', () => {
  const inv = load().inventory({ root: fixture() });
  assert.deepEqual(inv.scenarios.map((s) => s.name).sort(), [
    'Alpha filters the list', 'Alpha opens the list', 'Alpha picks another item', 'Beta shows the empty state',
  ]);
  const filters = scenario(inv, 'Alpha filters the list');
  assert.equal(filters.feature, 'features/alpha.feature');
  assert.equal(filters.suite, 'build/alpha');
  assert.deepEqual([...filters.tags].sort(), ['@issue-11', '@issue-12', '@smoke']);
  assert.deepEqual([...filters.issues].sort(), [11, 12]);
  assert.equal(filters.steps, 5);
  const beta = scenario(inv, 'Beta shows the empty state');
  assert.equal(beta.suite, 'plan/beta');
  assert.equal(beta.steps, 3);
  assert.deepEqual(beta.issues, [12]);
});

test('#216 resolves each step to its step definition (And steps and parameters included)', () => {
  const inv = load().inventory({ root: fixture() });
  const defs = scenario(inv, 'Alpha opens the list').definitions;
  assert.deepEqual(defs.map((d) => [d.text, d.file, d.pattern]), [
    ['the app is open', 'features/steps/fixture.steps.js', 'the app is open'],
    ['I open the alpha screen', 'features/steps/fixture.steps.js', 'I open the alpha screen'],
    ['I pick the item "one"', 'features/steps/fixture.steps.js', 'I pick the item {string}'],
    ['I sort the list', 'features/steps/fixture.steps.js', 'I sort the list'],
    ['the list has 3 items', 'features/steps/fixture.steps.js', 'the list has {int} items'],
  ]);
  // anchored: "the app is open with no projects" is its own definition, not "the app is open"
  assert.equal(scenario(inv, 'Beta shows the empty state').definitions[0].pattern, 'the app is open with no projects');
});

test('#216 totals: scenarios, feature files, step definitions, used by one scenario, used by none', () => {
  const inv = load().inventory({ root: fixture() });
  assert.deepEqual(inv.totals, { scenarios: 4, featureFiles: 2, stepDefinitions: 9, usedByOne: 3, unused: 1 });
  assert.deepEqual(inv.unusedDefinitions.map((d) => [d.file, d.pattern]), [
    ['features/steps/fixture.steps.js', 'I see a button nobody clicks'],
  ]);
});

test('#216 shared paths: scenarios of a suite sharing their launch step and first three action steps', () => {
  const inv = load().inventory({ root: fixture() });
  const alpha = inv.sharedPaths['build/alpha'];
  assert.equal(alpha.length, 1, 'one group: the third scenario picks another item');
  assert.equal(alpha[0].count, 2);
  assert.deepEqual([...alpha[0].scenarios].sort(), ['Alpha filters the list', 'Alpha opens the list']);
  assert.deepEqual(alpha[0].steps.map((s) => s.replace(/^(Given|When|Then|And|But) /, '')), [
    'the app is open', 'I open the alpha screen', 'I pick the item "one"', 'I sort the list',
  ]);
  assert.equal((inv.sharedPaths['plan/beta'] || []).length, 0, 'a scenario alone is no group');
});

test('#216 shared paths: the same step texts under other keywords (When / And) are the same path', () => {
  const gamma = `Feature: Gamma screen

  @issue-14
  Scenario: Gamma reaches the list another way
    Given the app is open
    And I open the alpha screen
    When I pick the item "one"
    When I sort the list
    Then I see the filter
`;
  const suites = { suites: [
    { ...SUITES.suites[0], features: ['features/alpha.feature', 'features/gamma.feature'] },
    SUITES.suites[1],
  ] };
  const inv = load().inventory({ root: fixture({ suites, files: { 'features/gamma.feature': gamma } }) });
  const alpha = inv.sharedPaths['build/alpha'];
  assert.equal(alpha.length, 1, 'one group, whatever the keywords');
  assert.equal(alpha[0].count, 3);
  assert.deepEqual([...alpha[0].scenarios].sort(), [
    'Alpha filters the list', 'Alpha opens the list', 'Gamma reaches the list another way',
  ]);
});

test('#216 a step file that throws on load is reported and fails the CLI', () => {
  const root = fixture({ files: { 'features/steps/broken.steps.js': "throw new Error('broken on load');\n" } });
  const inv = load().inventory({ root });
  assert.deepEqual(inv.loadErrors.map((e) => e.file), ['features/steps/broken.steps.js']);
  assert.equal(inv.totals.stepDefinitions, 9, 'the other step file still counts');
  const r = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8', timeout: 60000 });
  assert.notEqual(r.status, 0, 'exits non-zero');
  assert.match(r.stdout + r.stderr, /features\/steps\/broken\.steps\.js/);
});

test('#216 times: each scenario\'s duration and the launch steps\' share, per suite and in total', () => {
  const inv = load().inventory({ root: fixture({ results: RESULTS }) });
  assert.equal(scenario(inv, 'Alpha opens the list').durationMs, 10000);
  assert.equal(scenario(inv, 'Beta shows the empty state').durationMs, 4000);
  assert.equal(inv.times.suites['build/alpha'].durationMs, 20000);
  assert.equal(inv.times.suites['build/alpha'].launchMs, 8000);
  near(inv.times.suites['build/alpha'].launchShare, 0.4, 'build/alpha share');
  near(inv.times.suites['plan/beta'].launchShare, 0.75, 'plan/beta share');
  assert.equal(inv.times.total.durationMs, 24000);
  assert.equal(inv.times.total.launchMs, 11000);
  near(inv.times.total.launchShare, 11000 / 24000, 'total share');
});

test('#216 times: without a results.json the times are missing', () => {
  const root = fixture();
  assert.equal(load().inventory({ root }).times, null);
  const r = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout + r.stderr, /times?[^\n]*missing|missing[^\n]*times?/i);
});

test('#216 a feature file without a suite is reported and fails the CLI', () => {
  const suites = { suites: [SUITES.suites[0]] };
  const root = fixture({ suites });
  assert.deepEqual(load().inventory({ root }).unassigned, ['features/beta.feature']);
  const r = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8', timeout: 60000 });
  assert.notEqual(r.status, 0, 'exits non-zero');
  assert.match(r.stdout + r.stderr, /features\/beta\.feature/);
});

test('#216 the CLI prints the totals and writes the inventory as JSON', () => {
  const root = fixture({ results: RESULTS });
  const out = path.join(root, 'out', 'inventory.json');
  const r = spawnSync(process.execPath, [SCRIPT, '--root', root, '--out', out], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /build\/alpha/);
  assert.match(r.stdout, /\b4\b[^\n]*scenario|scenario[^\n]*\b4\b/i);
  const written = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepEqual(written.totals, { scenarios: 4, featureFiles: 2, stepDefinitions: 9, usedByOne: 3, unused: 1 });
});

// The repository's own map is e2e-suites.json: the list of suite ids is derived from it, never kept by hand (#661,
// the `e2e-suite-rule` rule of npm run check keeps each suite's folder and tags)
const readSuites = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'e2e-suites.json'), 'utf8')).suites;
const SUITE_IDS = readSuites().map((s) => `${s.front}/${s.suite}`).sort();

test('#216 every suite of e2e-suites.json has source globs', () => {
  for (const s of readSuites()) {
    assert.ok(Array.isArray(s.sources) && s.sources.length > 0, `${s.front}/${s.suite} has source globs`);
  }
});

test('#216 every feature file of the repository has a suite', () => {
  const inv = load().inventory({ root: ROOT });
  assert.deepEqual(inv.unassigned, []);
  assert.deepEqual(inv.loadErrors.map((e) => `${e.file}: ${e.message}`), [], 'every step file loads');
  assert.deepEqual(inv.unmatchedSources.map((u) => `${u.suite}: ${u.glob}`), [], 'every source glob matches a source file');
  assert.ok(inv.totals.scenarios > 0 && inv.totals.stepDefinitions > 0);
  const known = new Set(SUITE_IDS);
  assert.deepEqual([...new Set(inv.scenarios.map((s) => s.suite))].filter((id) => !known.has(id)), [], 'a scenario in a suite e2e-suites.json does not list');
});

test('#216 npm run e2e:inventory runs the script and the doc explains the suites', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(pkg.scripts['e2e:inventory'] || '', /scripts\/e2e-inventory\.js/);
  const doc = path.join(ROOT, 'docs', 'agents', 'testing', 'e2e-suites.md');
  assert.equal(fs.existsSync(doc), true, 'docs/agents/testing/e2e-suites.md exists');
  const text = fs.readFileSync(doc, 'utf8');
  assert.match(text, /npm run e2e:inventory/);
  for (const id of SUITE_IDS) assert.ok(text.includes(id), `the doc names ${id}`);
});
