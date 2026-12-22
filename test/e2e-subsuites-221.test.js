// #221 (step 6 of 8 of the regrouping in screen suites): acceptance tests written before the code.
//
// The five large E2E suites (build/project-wizard, build/roadmap, build/run, shell/settings,
// analyser/city-and-quality) are merged into journeys and split into sub-suites:
//   - e2e-suites.json has no entry for the five flat suites any more; each is split into at least two
//     sub-suites, each with its own `@screen-<suite>-<sub>` tag (the entry's `suite`), its folder
//     `<suite folder>/<sub>`, its own source globs and a budget of at most 25 scenarios;
//   - no sub-suite holds more than 25 scenarios, and each suite holds fewer scenarios than before
//     (the merges), its budgets lowered;
//   - a run executes only the sub-suites its change touches (scripts/e2e-screens.js selectE2e);
//   - every @issue-<n> of the five suites is kept;
//   - none of their scenarios stays @quarantine: the WebGL ones are merged (about 12) and tagged
//     @webgl, the stale gate ones pick "Validated" for "Validation" before starting the run.
// Seams: e2e-suites.json, scripts/e2e-inventory.js inventory({ root }) / featureFiles / parseFeature,
// scripts/e2e-screens.js selectE2e({ root, files }).
// Assumptions:
// - A sub-suite is an entry of e2e-suites.json like any other suite (so the selection, the budget rule
//   and the inventory need nothing new), with `parent: "<suite>"` naming the suite it was split from,
//   `suite: "<parent>-<sub>"` (its tag `@screen-<parent>-<sub>`, as the issue writes it) and
//   `folder: "<parent's folder>/<sub>"` (the issue's `<suite>/<sub-suite>/`).
// - "Fewer than before" compares with the counts at the base commit (2026-12-02): project-wizard 119,
//   roadmap 111, run 78, settings 68, city-and-quality 75 (the issue's table is the older study's).
// - "About 12" WebGL scenarios: at most 16 accepted, at least one in city-and-quality and one in run
//   (the 3D view).
// - A stale gate scenario is one that starts a simulated run (`I start a simulated run with the task …`)
//   and then waits for an approval gate (`a gate card waits for my approval` or the run chat's gate card
//   waiting); failure gates ("CI failed", "New dependency"…) open in Automatic mode too.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const loadInventory = () => require('../scripts/e2e-inventory');
const loadScreens = () => require('../scripts/e2e-screens');
const readSuites = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'e2e-suites.json'), 'utf8')).suites;

// the five suites, their folder and their scenarios at the base commit
const SPLIT = {
  'build/project-wizard': { folder: 'fronts/build/features/project-wizard', before: 119 },
  'build/roadmap': { folder: 'fronts/build/features/roadmap', before: 111 },
  'build/run': { folder: 'fronts/build/features/run', before: 78 },
  'shell/settings': { folder: 'features/settings', before: 68 },
  'analyser/city-and-quality': { folder: 'fronts/analyser/features/city-and-quality', before: 75 },
};

// the issues the scenarios of each suite carry at the base commit
const ISSUES = {
  // #607: the old project dialog left, and with it the scenarios that drove it; the issues they carried and why
  // each left are listed in docs/agents/renderer/project-import.md ("What left with the old dialog")
  'build/project-wizard': [22, 30, 50, 75, 79, 197],
  'build/roadmap': [29, 130, 131, 133, 136, 168, 187, 209, 210, 213, 266, 267, 268, 269, 270, 271, 272, 279, 281, 282, 284, 285, 286, 287, 291, 361, 368, 391, 395, 405, 421, 425, 426, 446, 491, 552, 555, 605, 614, 615, 697, 702, 748, 750, 751, 792, 797, 804, 807],
  'build/run': [31, 56, 71, 72, 81, 117, 124, 147, 166, 183, 201, 203, 206, 216, 222, 233, 286, 288, 289, 301, 304, 320, 340, 369, 384, 388, 396, 409, 410, 465, 759, 795, 799, 805, 833],
  'shell/settings': [32, 85, 97, 106, 129, 200, 215, 226, 262, 273, 276, 312, 315, 327, 328, 329, 336, 339, 342, 367, 383, 405, 424, 476, 479, 480, 740, 819],
  'analyser/city-and-quality': [132, 137, 202, 356, 372, 373, 374, 375, 381, 385, 386, 427, 428, 429, 430, 435, 438, 439, 440, 441, 447, 449, 450, 487, 527, 556, 730, 732, 733, 782, 847, 849],
};

const idOf = (s) => `${s.front}/${s.suite}`;
const parentId = (s) => (s.parent ? `${s.front}/${s.parent}` : null);
const subsOf = (id) => readSuites().filter((s) => parentId(s) === id);

// every scenario under one of the five suites' folders, with its steps (parseFeature)
function splitScenarios() {
  const { featureFiles, parseFeature } = loadInventory();
  const out = [];
  for (const f of featureFiles(ROOT)) {
    const id = Object.keys(SPLIT).find((k) => f.startsWith(`${SPLIT[k].folder}/`));
    if (!id) continue;
    for (const sc of parseFeature(fs.readFileSync(path.join(ROOT, f), 'utf8'))) out.push({ ...sc, feature: f, parent: id });
  }
  return out;
}

test('#221 the five large suites are split into sub-suites: no flat entry left, at least two sub-suites each', () => {
  const suites = readSuites();
  const flat = suites.filter((s) => SPLIT[idOf(s)]).map(idOf);
  assert.deepEqual(flat, [], 'e2e-suites.json still has the flat entry of a split suite');
  for (const id of Object.keys(SPLIT)) {
    assert.equal(subsOf(id).length >= 2, true, `${id}: split into at least two sub-suites (entries with parent "${id.split('/')[1]}")`);
  }
  // the other suites are untouched: no entry names a parent outside the five, except the three #223
  // split later to stay at 25 scenarios (test/e2e-subsuites-223.test.js)
  const LATER = new Set(['ai/agents-and-oracle', 'build/backlog', 'build/workflows']);
  const strays = suites.filter((s) => s.parent && !SPLIT[parentId(s)] && !LATER.has(parentId(s))).map(idOf);
  assert.deepEqual(strays, [], 'sub-suites of a suite this issue does not split');
});

test('#221 each sub-suite has its @screen-<suite>-<sub> name, its <suite>/<sub> folder, its own source globs and a budget of at most 25 scenarios', () => {
  for (const id of Object.keys(SPLIT)) {
    const parent = id.split('/')[1];
    assert.equal(subsOf(id).length >= 2, true, `${id}: split into sub-suites`);
    for (const s of subsOf(id)) {
      const sid = idOf(s);
      assert.equal(s.suite.startsWith(`${parent}-`) && s.suite.length > parent.length + 1, true, `${sid}: named <suite>-<sub>`);
      const sub = s.suite.slice(parent.length + 1);
      assert.equal(s.folder, `${SPLIT[id].folder}/${sub}`, `${sid}: folder`);
      assert.equal(Array.isArray(s.sources) && s.sources.length > 0, true, `${sid}: source globs`);
      assert.equal(Number.isInteger(s.budget?.scenarios) && s.budget.scenarios <= 25, true, `${sid}: budget.scenarios at most 25 (${s.budget?.scenarios})`);
      assert.equal(Number.isInteger(s.budget?.stepDefinitions), true, `${sid}: budget.stepDefinitions`);
    }
  }
});

test('#221 no sub-suite holds more than 25 scenarios, and each split suite holds fewer than before with lower budgets', () => {
  const inv = loadInventory().inventory({ root: ROOT });
  const count = (sid) => inv.scenarios.filter((sc) => sc.suite === sid).length;
  for (const [id, { before }] of Object.entries(SPLIT)) {
    const subs = subsOf(id);
    let total = 0;
    let budget = 0;
    for (const s of subs) {
      const n = count(idOf(s));
      assert.equal(n > 0, true, `${idOf(s)}: holds scenarios`);
      assert.equal(n <= 25, true, `${idOf(s)}: ${n} scenarios, more than 25`);
      total += n;
      budget += s.budget?.scenarios || 0;
    }
    assert.equal(subs.length > 0 && total < before, true, `${id}: ${total} scenarios after the merge, ${before} before`);
    assert.equal(subs.length > 0 && budget < before, true, `${id}: the sub-suites' budgets add up to ${budget}, not lowered from ${before}`);
  }
});

test('#221 a run executes only the sub-suites its change touches: each sub-suite has a source file that selects it without its siblings', () => {
  const files = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\n').filter((f) => f && !f.endsWith('.feature') && !/(^|\/)(features|test)\//.test(f));
  const { globToRegExp } = require('@craftorio/shared/globs');
  const { selectE2e } = loadScreens();
  for (const id of Object.keys(SPLIT)) {
    const subs = subsOf(id);
    assert.equal(subs.length >= 2, true, `${id}: split into sub-suites`);
    const names = subs.map((s) => s.suite);
    for (const s of subs) {
      const res = s.sources.map((g) => globToRegExp(g));
      const own = files.filter((f) => res.some((re) => re.test(f)));
      assert.equal(own.length > 0, true, `${idOf(s)}: its source globs match a file`);
      const alone = own.find((f) => {
        const picked = selectE2e({ root: ROOT, files: [f] }).suites.map((x) => x.suite).filter((n) => names.includes(n));
        return picked.length === 1 && picked[0] === s.suite;
      });
      assert.equal(Boolean(alone), true, `${idOf(s)}: every one of its source files also selects a sibling sub-suite`);
      const { grep } = selectE2e({ root: ROOT, files: [alone] });
      assert.equal(grep.includes(`@screen-${s.suite}(?![-a-z])`), true, `${idOf(s)}: the grep selects its anchored tag (${grep})`);
    }
  }
});

test('#221 every @issue-<n> of the five suites is kept in their sub-suites', () => {
  const scenarios = splitScenarios();
  for (const [id, issues] of Object.entries(ISSUES)) {
    const tags = new Set(scenarios.filter((sc) => sc.parent === id).flatMap((sc) => sc.tags));
    const lost = issues.filter((n) => !tags.has(`@issue-${n}`));
    assert.deepEqual(lost, [], `${id}: issues no scenario carries any more`);
  }
});

test('#221 no scenario of the five suites stays @quarantine', () => {
  const left = splitScenarios().filter((sc) => sc.tags.includes('@quarantine')).map((sc) => `${sc.feature}: ${sc.name}`);
  assert.deepEqual(left.slice(0, 15), [], `${left.length} quarantined scenarios left`);
});

test('#221 the WebGL scenarios are merged (about 12) and tagged @webgl, in the city and the run\'s 3D view', () => {
  const webgl = splitScenarios().filter((sc) => sc.tags.includes('@webgl'));
  assert.equal(webgl.length >= 1 && webgl.length <= 16, true, `${webgl.length} @webgl scenarios (about 12 expected)`);
  assert.equal(webgl.some((sc) => sc.parent === 'analyser/city-and-quality'), true, 'a @webgl scenario draws the city');
  assert.equal(webgl.some((sc) => sc.parent === 'build/run'), true, 'a @webgl scenario draws the run\'s 3D view');
});

test('#221 a scenario that starts a simulated run and waits for an approval gate picks "Validated" for "Validation" first', () => {
  const START = /^I start a simulated run with the task /;
  const GATE = /^(a gate card waits for my approval|the run chat shows a gate card waiting)/;
  const PICK = 'I pick "Validated" for "Validation"';
  const stale = [];
  for (const sc of splitScenarios()) {
    const texts = sc.steps.map((st) => st.text);
    const start = texts.findIndex((t) => START.test(t));
    if (start < 0 || !texts.slice(start + 1).some((t) => GATE.test(t))) continue;
    if (!texts.slice(0, start).includes(PICK)) stale.push(`${sc.feature}: ${sc.name}`);
  }
  assert.deepEqual(stale, [], 'scenarios waiting for a gate that Automatic validation never opens');
});
