// #217 (step 2 of 8 of the regrouping in 24 screen suites): acceptance tests written before the code.
//
// Every E2E feature file moves into its screen suite's folder and every scenario gets one
// `@screen-<suite>` tag:
//   - e2e-suites.json gives each suite its `folder`: `features/<suite>` for the shell's suites,
//     `fronts/<front>/features/<suite>` for a front's;
//   - every feature file of the repository is under one suite folder, and each of its scenarios
//     carries exactly one @screen- tag (a Feature-level tag counts), the tag of that folder's suite;
//   - the E2E inventory (scripts/e2e-inventory.js) assigns a feature file to a suite by its folder,
//     and reports no unused step definition on the repository;
//   - the @visual scenarios still find their committed baselines;
//   - `npm run check` (scripts/check.js) refuses a feature file outside a suite folder and a scenario
//     without (or with more than one) @screen- tag;
//   - docs/agents/testing/running-and-placement.md says where a new scenario goes.
// Seams: e2e-suites.json, scripts/e2e-inventory.js inventory({ root }) / featureFiles(root),
// scripts/check.js runChecks(root, rules) with the rules added after #695 (the new rule's name is the
// developer's choice), packages/engine/engine/visual-baselines.js missingBaselines.
// Assumptions:
// - The key holding a suite's folder in e2e-suites.json is `folder` (root-relative, '/', no trailing
//   slash). A suite's `features` list may go away: the folder decides.
// - The shell's suites (front `shell`) live under the repository's `features/`, a front's under its
//   `fronts/<front>/features/` (the issue's "<front>/features/<suite>/").
// - Fixtures are written into temp folders (a .feature under test/ would be picked up by repo checks);
//   modules the change rewrites are required inside each test.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const loadInventory = () => require('../scripts/e2e-inventory');
const readSuites = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'e2e-suites.json'), 'utf8')).suites;
// #221: a sub-suite (`parent`, `suite: <parent>-<sub>`) lives in `<parent's folder>/<sub>`
const expectedFolder = (s) => {
  const base = s.front === 'shell' ? 'features' : `fronts/${s.front}/features`;
  return s.parent ? `${base}/${s.parent}/${s.suite.slice(s.parent.length + 1)}` : `${base}/${s.suite}`;
};
const screenTags = (tags) => tags.filter((t) => t.startsWith('@screen-'));

// the rules of `npm run check` before #217
const OLD_RULES = ['lint:lists', 'layers', 'file-size', 'code-health', 'decisions', 'docs', 'oracle-capabilities', 'workflows', 'test-fixtures', 'generated', 'typecheck'];

async function newRuleLines(root) {
  const { runChecks, RULES } = require('../scripts/check');
  const rules = RULES.filter(([name]) => !OLD_RULES.includes(name));
  assert.equal(rules.length > 0, true, 'npm run check has no rule added by #217');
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

const SUITES = { suites: [
  { front: 'shell', suite: 'settings', folder: 'features/settings', sources: ['features/**'] },
  { front: 'build', suite: 'roadmap', folder: 'fronts/build/features/roadmap', sources: ['fronts/build/**'] },
] };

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

// a repository with the shell's features/ and one front (build), each feature file in its suite folder
function fixture(files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-screen-suites-'));
  roots.push(root);
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  const all = {
    'package.json': JSON.stringify({ name: 'fixture', private: true, workspaces: ['fronts/*'] }),
    'fronts/build/package.json': JSON.stringify({ name: '@fixture/build', private: true }),
    'e2e-suites.json': JSON.stringify(SUITES, null, 2),
    'features/steps/fixture.steps.js': STEPS,
    'features/settings/settings.feature': SETTINGS,
    'fronts/build/features/roadmap/roadmap.feature': ROADMAP,
    ...files,
  };
  for (const [rel, text] of Object.entries(all)) if (text !== null) write(rel, text);
  return root;
}

// The repository

// #661: the repository's own suite folders, @screen- tags and unassigned feature files are the `e2e-suite-rule` rule's
// (scripts/e2e-suite-rule.js, run by npm run check); the cases below prove the rule catches each, on a fixture.

test('#217 the @visual scenarios (out of quarantine) find their committed baselines on Linux and Windows', () => {
  const { missingBaselines, parseFeature } = require('@craftorio/engine/engine/visual-baselines');
  const issues = new Set();
  for (const f of loadInventory().featureFiles(ROOT)) {
    for (const sc of parseFeature(fs.readFileSync(path.join(ROOT, f), 'utf8'))) {
      // a quarantined scenario does not run by default (features/navigation.feature's @issue-411 has
      // no Linux baseline at the base commit already)
      if (!sc.tags.includes('@visual') || sc.tags.includes('@quarantine')) continue;
      for (const t of sc.tags) { const m = /^@issue-(\d+)$/.exec(t); if (m) issues.add(m[1]); }
    }
  }
  assert.ok(issues.size > 0, 'the @visual scenarios carry their issues');
  for (const platform of ['linux', 'win32']) {
    const missing = missingBaselines(ROOT, { issues: [...issues], platform }).map((m) => `${m.file} (${m.feature}: ${m.scenario})`);
    assert.deepEqual(missing, [], `${platform}: baselines missing`);
  }
});

test('#217 the testing docs say where a new scenario goes: its suite folder and its @screen- tag', () => {
  const text = fs.readFileSync(path.join(ROOT, 'docs', 'agents', 'testing', 'running-and-placement.md'), 'utf8');
  assert.match(text, /@screen-/);
  assert.match(text, /e2e-suites\.json/);
  const suitesDoc = fs.readFileSync(path.join(ROOT, 'docs', 'agents', 'testing', 'e2e-suites.md'), 'utf8');
  assert.match(suitesDoc, /@screen-/);
});

test('#217 the documented anchored --grep selects one suite\'s scenarios only (run, not run-pull-requests or runs-list)', () => {
  const doc = fs.readFileSync(path.join(ROOT, 'docs', 'agents', 'testing', 'e2e-suites.md'), 'utf8');
  const m = /--grep "@screen-run(\(\?![^"]*\))"/.exec(doc);
  assert.ok(m, 'e2e-suites.md shows the anchored grep for @screen-run');
  const anchor = m[1];
  const inv = loadInventory().inventory({ root: ROOT });
  // Playwright's --grep is a regex over the test's title and tags
  const tagsOf = (sc) => screenTags(sc.tags).join(' ');
  for (const s of readSuites()) {
    const re = new RegExp(`@screen-${s.suite.replace(/[-]/g, '\\-')}${anchor}`);
    const picked = inv.scenarios.filter((sc) => re.test(tagsOf(sc)));
    const foreign = picked.filter((sc) => sc.suite !== `${s.front}/${s.suite}`).map((sc) => `${sc.suite}: ${sc.name}`);
    assert.deepEqual(foreign.slice(0, 5), [], `${s.front}/${s.suite}: the anchored grep picks other suites`);
    assert.equal(picked.length, inv.scenarios.filter((sc) => sc.suite === `${s.front}/${s.suite}`).length, `${s.front}/${s.suite}: the grep picks all its scenarios`);
  }
});

// The inventory and the check on a fixture

test('#217 the inventory assigns a feature file to a suite by its folder (no features list)', () => {
  const root = fixture({ 'fronts/build/features/roadmap/more/second.feature': ROADMAP.replace('Roadmap opens', 'Roadmap opens again') });
  const inv = loadInventory().inventory({ root });
  assert.deepEqual(inv.unassigned, []);
  const suiteOf = Object.fromEntries(inv.scenarios.map((s) => [s.name, s.suite]));
  assert.deepEqual(suiteOf, { 'Settings open': 'shell/settings', 'Roadmap opens': 'build/roadmap', 'Roadmap opens again': 'build/roadmap' });
});

test('#217 npm run check passes feature files in their suite folders, each scenario with its @screen- tag', async () => {
  const lines = await newRuleLines(fixture());
  assert.deepEqual(lines, []);
});

test('#217 npm run check refuses a feature file outside a suite folder, naming it', async () => {
  const stray = SETTINGS.replace('Settings open', 'Settings open from the flat folder');
  const lines = await newRuleLines(fixture({
    'features/stray.feature': stray,
    'fronts/build/features/flat.feature': ROADMAP.replace('Roadmap opens', 'Roadmap from the flat folder'),
  }));
  assert.equal(lines.some((l) => l.includes('features/stray.feature')), true, lines.join('\n'));
  assert.equal(lines.some((l) => l.includes('fronts/build/features/flat.feature')), true, lines.join('\n'));
  assert.equal(lines.some((l) => l.includes('features/settings/settings.feature')), false, lines.join('\n'));
});

test('#217 npm run check refuses a scenario without a @screen- tag or with two, naming the file and scenario', async () => {
  const untagged = `Feature: Settings extra

  @issue-3
  Scenario: Settings without a screen tag
    Given the app is open
    When I open the settings
    Then I see the list
`;
  const doubled = `Feature: Roadmap extra

  @screen-roadmap @screen-settings @issue-4
  Scenario: Roadmap with two screen tags
    Given the app is open
    When I open the roadmap
    Then I see the list
`;
  const lines = await newRuleLines(fixture({
    'features/settings/untagged.feature': untagged,
    'fronts/build/features/roadmap/doubled.feature': doubled,
  }));
  const untaggedLines = lines.filter((l) => l.includes('features/settings/untagged.feature'));
  assert.equal(untaggedLines.length > 0, true, lines.join('\n'));
  assert.match(untaggedLines.join('\n'), /Settings without a screen tag/);
  const doubledLines = lines.filter((l) => l.includes('fronts/build/features/roadmap/doubled.feature'));
  assert.equal(doubledLines.length > 0, true, lines.join('\n'));
  assert.match(doubledLines.join('\n'), /Roadmap with two screen tags/);
  assert.equal(lines.some((l) => l.includes('features/settings/settings.feature')), false, 'the tagged files pass');
});
