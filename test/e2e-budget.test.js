// #219 (step 4 of 8 of the regrouping in screen suites): acceptance tests written before the code.
//
// The E2E test writer extends the screen's existing scenarios, and each suite has a budget:
//   - e2e-suites.json gives each suite `budget: { scenarios, stepDefinitions }`, set to today's counts;
//   - `npm run check` (scripts/check.js runChecks) refuses a suite above its budget, naming the suite
//     and the scenario added; a suite at or under its budget (a lowered budget) passes; a repository
//     without e2e-suites.json has no budget;
//   - skills/e2e-scenarios/SKILL.md: extend first (the screen's suite in e2e-suites.json, its
//     @screen-<suite> folder, the scenario that already walks the path, tagged @issue-<n> too), a new
//     scenario only for a new path, never a feature file named after an issue; reuse step definitions
//     and list the ones added; without e2e-suites.json: the screen's feature file, one per screen;
//   - every skills/e2e-test-writer-<suffix>/SKILL.md says where the screen's feature file is and how
//     to add a check to an existing scenario;
//   - the test writer's prompt of workflows/feature.yaml (#306: the repository's own hero copy is gone)
//     no longer asks for "at most 3 per issue" in `features/<area>.feature`;
//   - docs/agents/testing/e2e-suites.md documents the rule and the budget.
// Seams: e2e-suites.json, scripts/check.js runChecks(root, rules) with the rules added after #217
// (the budget rule's name is the developer's choice), the skill, workflow and doc texts.
// Assumptions:
// - The budget key is `budget: { scenarios: <int>, stepDefinitions: <int> }` on each suite of
//   e2e-suites.json.
// - A suite's step definitions are the distinct step definitions its scenarios use (step files are
//   shared per feature folder, not per suite): a new definition used by an extended scenario counts.
// - The check reads the counts of the working tree (no git): the finding names the suite and the
//   suite's scenarios over budget (listing the scenario added among them is enough).
// - Fixtures are written into temp folders (a .feature under test/ would be picked up by repo checks);
//   the modules the change rewrites are required inside each test.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const readSuites = () => JSON.parse(read('e2e-suites.json')).suites;

// the rules of `npm run check` before #219 (e2e-suites, #217, stays in: the fixtures satisfy it, and
// the budget may be part of it)
const OLD_RULES = ['lint:lists', 'layers', 'file-size', 'code-health', 'decisions', 'docs', 'oracle-capabilities', 'workflows', 'test-fixtures', 'generated', 'typecheck'];

async function e2eRuleLines(root) {
  const { runChecks, RULES } = require('../scripts/check');
  const rules = RULES.filter(([name]) => !OLD_RULES.includes(name));
  assert.equal(rules.some(([name]) => name !== 'e2e-suites'), true, 'npm run check has no rule added by #219');
  return runChecks(root, rules);
}

const roots = [];
test.after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 3 }); });

const STEPS = `const { Given, When, Then } = require('./fixtures');

Given('the app is open', async ({ page }) => {});
When('I open the settings', async ({ page }) => {});
When('I open the roadmap', async ({ page }) => {});
Then('I see the list', async ({ page }) => {});
`;

// one more definition, used only by the extended roadmap scenario
const MORE_STEPS = `const { Then } = require('./fixtures');

Then('I see the budget badge', async ({ page }) => {});
`;

// each suite uses 3 distinct definitions in 1 scenario
const suitesJson = (settings = { scenarios: 1, stepDefinitions: 3 }, roadmap = { scenarios: 1, stepDefinitions: 3 }) => JSON.stringify({ suites: [
  { front: 'shell', suite: 'settings', folder: 'features/settings', sources: ['features/**'], budget: settings },
  { front: 'build', suite: 'roadmap', folder: 'fronts/build/features/roadmap', sources: ['fronts/build/**'], budget: roadmap },
] }, null, 2);

const SETTINGS = `@screen-settings
Feature: Settings

  @issue-1
  Scenario: Settings open
    Given the app is open
    When I open the settings
    Then I see the list
`;

const ROADMAP = `Feature: Roadmap

  @screen-roadmap @issue-2 @smoke
  Scenario: Roadmap opens
    Given the app is open
    When I open the roadmap
    Then I see the list
`;

// the roadmap scenario extended for issue 3 with one more check (existing step)
const ROADMAP_EXTENDED = `Feature: Roadmap

  @screen-roadmap @issue-2 @issue-3 @smoke
  Scenario: Roadmap opens
    Given the app is open
    When I open the roadmap
    Then I see the list
    And I see the list
`;

// the roadmap scenario extended for issue 3 with a new step definition
const ROADMAP_NEW_STEP = `Feature: Roadmap

  @screen-roadmap @issue-2 @issue-3 @smoke
  Scenario: Roadmap opens
    Given the app is open
    When I open the roadmap
    Then I see the list
    And I see the budget badge
`;

// a second roadmap scenario for issue 3
const ROADMAP_ADDED = `${ROADMAP}
  @screen-roadmap @issue-3
  Scenario: Roadmap opens on the next quarter
    Given the app is open
    When I open the roadmap
    Then I see the list
`;

function fixture(files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-budget-'));
  roots.push(root);
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  const all = {
    'package.json': JSON.stringify({ name: 'fixture', private: true, workspaces: ['fronts/*'] }),
    'fronts/build/package.json': JSON.stringify({ name: '@fixture/build', private: true }),
    'e2e-suites.json': suitesJson(),
    'features/steps/fixture.steps.js': STEPS,
    'features/settings/settings.feature': SETTINGS,
    'fronts/build/features/roadmap/roadmap.feature': ROADMAP,
    ...files,
  };
  for (const [rel, text] of Object.entries(all)) if (text !== null) write(rel, text);
  return root;
}

// The budget on the repository

// #661: the cases of this repository's own state are the rule's, run by npm run check (and the run's check step);
// what stays here proves the rule catches each thing, on a fixture.

test('#219 npm run check passes suites exactly at their budget', async () => {
  assert.deepEqual(await e2eRuleLines(fixture()), []);
});

test('#219 a scenario extended for an issue with existing steps stays within the budget', async () => {
  const lines = await e2eRuleLines(fixture({ 'fronts/build/features/roadmap/roadmap.feature': ROADMAP_EXTENDED }));
  assert.deepEqual(lines, []);
});

test('#219 npm run check refuses a suite one scenario over its budget, naming the suite and the scenario added', async () => {
  const lines = await e2eRuleLines(fixture({ 'fronts/build/features/roadmap/roadmap.feature': ROADMAP_ADDED }));
  const roadmap = lines.filter((l) => l.includes('roadmap') && !l.includes('settings'));
  assert.equal(roadmap.length > 0, true, lines.join('\n'));
  assert.match(roadmap.join('\n'), /Roadmap opens on the next quarter/);
  assert.equal(lines.some((l) => /settings/.test(l)), false, `the settings suite is within its budget:\n${lines.join('\n')}`);
});

test('#219 npm run check refuses a suite one step definition over its budget, naming the suite', async () => {
  const lines = await e2eRuleLines(fixture({
    'features/steps/more.steps.js': MORE_STEPS,
    'fronts/build/features/roadmap/roadmap.feature': ROADMAP_NEW_STEP,
  }));
  const roadmap = lines.filter((l) => l.includes('roadmap'));
  assert.equal(roadmap.length > 0, true, lines.join('\n'));
  assert.match(roadmap.join('\n'), /step definition/i);
  assert.equal(lines.some((l) => /settings/.test(l)), false, lines.join('\n'));
});

test('#219 a lowered budget (still at or above the counts) passes, and a raised one too', async () => {
  const lowered = await e2eRuleLines(fixture({
    'e2e-suites.json': suitesJson({ scenarios: 1, stepDefinitions: 3 }, { scenarios: 2, stepDefinitions: 4 }),
    'fronts/build/features/roadmap/roadmap.feature': ROADMAP_ADDED,
  }));
  assert.deepEqual(lowered, []);
  const raised = await e2eRuleLines(fixture({ 'e2e-suites.json': suitesJson({ scenarios: 5, stepDefinitions: 10 }, { scenarios: 5, stepDefinitions: 10 }) }));
  assert.deepEqual(raised, []);
});

test('#219 a project without e2e-suites.json has no budget: nothing to refuse', async () => {
  const lines = await e2eRuleLines(fixture({
    'e2e-suites.json': null,
    'fronts/build/features/roadmap/roadmap.feature': ROADMAP_ADDED,
  }));
  assert.deepEqual(lines, []);
});

// After the review (b35eaf21): counts, load errors, the honest scenario names

test('#219 suiteCounts gives each suite its scenarios and the distinct step definitions they use', () => {
  const { suiteCounts } = require('../scripts/e2e-budget');
  const counts = suiteCounts(fixture({ 'fronts/build/features/roadmap/roadmap.feature': ROADMAP_ADDED }));
  const plain = Object.fromEntries(Object.entries(counts).map(([id, c]) => [id, [c.scenarios, c.stepDefinitions]]));
  assert.deepEqual(plain, { 'shell/settings': [1, 3], 'build/roadmap': [2, 3] });
});

test('#219 a scenario extended with a definition only another suite used counts one more for its suite', async () => {
  const settingsWithRoadmapStep = SETTINGS.replace('    Then I see the list\n', '    Then I see the list\n    When I open the roadmap\n');
  const lines = await e2eRuleLines(fixture({ 'features/settings/settings.feature': settingsWithRoadmapStep }));
  const settings = lines.filter((l) => l.includes('shell/settings'));
  assert.equal(settings.length, 1, lines.join('\n'));
  assert.match(settings[0], /4 step definitions, budget 3/);
  assert.equal(lines.some((l) => l.includes('build/roadmap')), false, lines.join('\n'));
});

test('#219 a step file that does not load is a finding of the budget rule, naming the file', async () => {
  const lines = await e2eRuleLines(fixture({ 'features/steps/broken.steps.js': "throw new Error('boom in the step file');\n" }));
  const broken = lines.filter((l) => l.includes('features/steps/broken.steps.js'));
  assert.equal(broken.length > 0, true, lines.join('\n'));
  assert.match(broken.join('\n'), /does not load/);
});

test('#219 the over-budget names are the suite\'s last ones in file order, saying the one added may be another', async () => {
  // the added scenario sits in a feature file sorted before the suite's original one
  const added = `Feature: Roadmap extra

  @screen-roadmap @issue-3
  Scenario: Roadmap opens on the next quarter
    Given the app is open
    When I open the roadmap
    Then I see the list
`;
  const lines = await e2eRuleLines(fixture({ 'fronts/build/features/roadmap/a-extra.feature': added }));
  const roadmap = lines.filter((l) => l.includes('build/roadmap'));
  assert.equal(roadmap.length, 1, lines.join('\n'));
  assert.match(roadmap[0], /2 scenarios, budget 1/);
  assert.match(roadmap[0], /last 1 in file order: "Roadmap opens"/);
  assert.match(roadmap[0], /may be another/);
});

// The writer's rule: extend first

test('#219 e2e-scenarios: extend the scenario of the screen\'s suite first, tagged with the issue; no "at most 3 per issue" file', () => {
  const text = read('skills/e2e-scenarios/SKILL.md');
  assert.doesNotMatch(text, /At most 3 scenarios per issue/i);
  assert.doesNotMatch(text, /<issue-number>-<short-name>\.feature/);
  assert.match(text, /e2e-suites\.json/);
  assert.match(text, /@screen-/);
  assert.match(text, /@issue-<n>/);
  assert.match(text, /\bextend/i);
  assert.match(text, /new path/i, 'a new scenario only for a new path');
  assert.match(text, /named after (an|the) issue/i, 'never a new feature file named after an issue');
});

test('#219 e2e-scenarios: reuse step definitions and list the ones added in the report', () => {
  const text = read('skills/e2e-scenarios/SKILL.md');
  assert.match(text, /(step definitions? (you|it) added|added step definitions|list(s)? the step definitions)/i);
});

test('#219 e2e-scenarios: without e2e-suites.json, the screen\'s feature file, one per screen and not per issue, no budget', () => {
  const text = read('skills/e2e-scenarios/SKILL.md');
  assert.match(text, /(without|no) `?e2e-suites\.json`?/i);
  assert.match(text, /per screen/i);
  assert.match(text, /not per issue/i);
  assert.match(text, /budget/i);
});

test('#219 every e2e-test-writer-<suffix> says where the screen\'s feature file is and how to add a check to a scenario', () => {
  const dirs = fs.readdirSync(path.join(ROOT, 'skills')).filter((n) => /^e2e-test-writer-[a-z]+$/.test(n)).sort();
  assert.equal(dirs.length >= 6, true, dirs.join(', '));
  const missing = [];
  for (const d of dirs) {
    const text = read(`skills/${d}/SKILL.md`);
    if (!/screen/i.test(text)) missing.push(`${d}: the screen's feature file`);
    if (!/(existing scenario|scenario that already|extend)/i.test(text)) missing.push(`${d}: adding a check to an existing scenario`);
  }
  assert.deepEqual(missing, []);
});

test('#219 the test writer\'s prompt (feature) extends the screen\'s scenarios instead of "at most 3 per issue"', () => {
  for (const rel of ['workflows/feature.yaml']) {
    const text = read(rel);
    const at = text.indexOf('End-to-end scenarios (E2E tests are on in this run)');
    assert.equal(at >= 0, true, `${rel}: the test writer's E2E block`);
    const block = text.slice(at, text.indexOf('{% endif %}', at));
    assert.doesNotMatch(block, /at most 3 per issue/i, rel);
    assert.doesNotMatch(block, /`features\/<area>\.feature`/, rel);
    assert.match(block, /\bextend/i, rel);
    assert.match(block, /@screen-|e2e-suites\.json|screen's/i, rel);
  }
});

test('#219 e2e-scenarios: the order for a step definition (one the suite uses, merge two, add and raise) and the raise recorded in e2e_note', () => {
  const text = read('skills/e2e-scenarios/SKILL.md');
  const uses = text.search(/definition the suite\s+already uses/);
  const merge = text.search(/merge two of the suite's definitions/);
  const raise = text.search(/raise the suite's `stepDefinitions`/);
  assert.equal(uses >= 0 && merge > uses && raise > merge, true, `order: uses ${uses}, merge ${merge}, raise ${raise}`);
  assert.match(text, /raise is recorded in `e2e_note`/);
});

test('#219 code-review: a raised budget in e2e-suites.json is always reported, old to new with the reason', () => {
  const text = read('skills/code-review/SKILL.md');
  const at = text.indexOf('A raised `budget` in `e2e-suites.json`');
  assert.equal(at >= 0, true, 'code-review names the raised budget');
  const rule = text.slice(at, at + 400);
  assert.match(rule, /`minor`/);
  assert.match(rule, /old → new/);
  assert.match(rule, /e2e_note/);
});

test('#219 fragments/test-pipeline.yaml asks to extend the screen\'s scenarios instead of "at most 3 per issue"', () => {
  const text = read('fragments/test-pipeline.yaml');
  assert.doesNotMatch(text, /at most 3 (scenarios )?per issue/i);
  assert.match(text, /extend the screen's existing scenarios first/);
  assert.match(text, /never a feature file named after an issue/);
});

test('#219 docs/agents/testing/e2e-suites.md documents extend-first and the budget enforced by npm run check', () => {
  const text = read('docs/agents/testing/e2e-suites.md');
  assert.match(text, /budget/i);
  assert.match(text, /npm run check/);
  assert.match(text, /stepDefinitions/);
  assert.match(text, /lower/i);
  assert.match(text, /\bextend/i);
});
