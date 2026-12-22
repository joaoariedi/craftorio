// #220 (step 5 of 8 of the regrouping): acceptance tests written before the code.
//
// The 19 smaller E2E suites merge their scenarios into journeys per screen:
//   - no two scenarios of one of these suites keep the same walk (the same Given/When steps): the
//     merge rule's minimum, which the stop rule keeps even for a suite that saves little;
//   - none of their scenarios stays @quarantine (rewritten in a journey, moved to a release lane,
//     or dropped);
//   - shell/language keeps about 8 tours; the other Portuguese-text checks move to the i18n unit tests;
//   - every @issue-<n> tag these suites carry today is still carried by a scenario, or named (`#<n>`)
//     by an i18n unit test the check moved to;
//   - docs/agents/testing/e2e-suites.md shows a journey as the example to follow.
// Seams: e2e-suites.json, scripts/e2e-inventory.js inventory({ root }) / parseFeature(text),
// the repository's feature files and i18n test files, the doc.
// Assumptions:
// - "Today" is the checkout of 2026-12-02 (the counts and tags below are literals taken from it; the
//   issue's table counted on 2026-12-01 and differs for a few suites).
// - "About 8 tours" is read as at most 10 scenarios in shell/language.
// - A walk is the scenario's Given/When steps (And/But take the keyword before them), compared by
//   their text as playwright-bdd does (the keyword does not matter to it).
// - A moved Portuguese check names its issue as `#<n>` in an `i18n-*.test.js` of apps/desktop/test
//   or packages/shared/test, as the existing i18n tests do.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const loadInventory = () => require('../scripts/e2e-inventory');
const readSuites = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'e2e-suites.json'), 'utf8')).suites;

// the 19 suites this journey merge touched (#220); their budgets are the `e2e-budget` rule's (scripts/e2e-budget.js, #661)


// the @issue- tags each suite's scenarios carry on 2026-12-02; #37 left with the old New project dialog (#607): its
// scenarios checked the Backlog card of the dialog's review step, which no longer exists
const ISSUES = {
  'ai/agents-and-oracle': [76, 77, 184, 208, 240, 241, 244, 263, 274, 297, 309, 783],
  'ai/night-watch': [87, 214, 239, 278, 279, 335, 337],
  'analyser/reports-and-analyses': [139, 275, 280, 308, 360, 362, 383],
  'analyser/security': [49, 154, 155, 158, 159, 169, 170, 196, 203, 208, 255, 256],
  'build/artifacts': [185, 225, 466, 477, 556],
  'build/backlog': [35, 38, 39, 73, 90, 193, 194, 196, 207, 222, 236, 237, 238, 243, 253, 445, 630, 784],
  'build/product-owner': [26, 95, 160, 161, 162, 234, 242, 481, 609, 670, 785, 806],
  'build/projects': [354, 730, 741, 742],
  'build/releases': [46, 171, 224, 260, 290, 376, 436, 454, 489, 556],
  'build/run-pull-requests': [184, 225, 402, 809, 810, 811, 812],
  'build/runs-list': [199, 310, 378, 631, 634, 650],
  'build/workflows': [27, 40, 474, 485, 488, 554, 568, 729, 790, 791, 794],
  'plan/discovery': [166, 257, 258, 259, 311, 648, 649],
  'plan/documents': [12, 182, 647, 650, 671, 696],
  'plan/inbox': [256, 322],
  'plan/mockups': [189, 191, 192, 194, 195, 625, 835, 836, 837],
  'shell/language': [23, 24, 28, 36, 41, 69, 70, 83, 110, 121, 165, 245, 330, 362, 423, 437, 443, 444],
  'shell/setup-and-clis': [69, 111, 134, 319, 472, 746],
  'shell/shell-and-home': [76, 143, 182, 222, 254, 255, 264, 279, 389, 409, 411, 412, 466, 603],
};

const SUITES = Object.keys(ISSUES);

let cached = null;
const inv = () => (cached ||= loadInventory().inventory({ root: ROOT }));
// a suite #223 split into sub-suites (`parent`) counts its sub-suites' scenarios
const familyOf = (suite) => new Set([suite, ...readSuites()
  .filter((s) => s.parent && `${s.front}/${s.parent}` === suite).map((s) => `${s.front}/${s.suite}`)]);
const scenariosOf = (suite) => {
  const family = familyOf(suite);
  return inv().scenarios.filter((s) => family.has(s.suite));
};
// the walk of each scenario of a feature file: its Given/When step texts (And/But inherit)
function walks(featureFile) {
  const { parseFeature } = loadInventory();
  const out = [];
  for (const sc of parseFeature(fs.readFileSync(path.join(ROOT, featureFile), 'utf8'))) {
    let kind = 'Given';
    const steps = [];
    for (const st of sc.steps) {
      if (st.keyword !== 'And' && st.keyword !== 'But' && st.keyword !== '*') kind = st.keyword;
      if (kind === 'Given' || kind === 'When') steps.push(st.example || st.text);
    }
    out.push({ name: sc.name, walk: steps.join('\n') });
  }
  return out;
}

function i18nTestText() {
  let text = '';
  for (const dir of ['apps/desktop/test', 'packages/shared/test']) {
    const abs = path.join(ROOT, dir);
    if (!fs.existsSync(abs)) continue;
    for (const f of fs.readdirSync(abs)) {
      if (/^i18n-.*\.test\.js$/.test(f)) text += fs.readFileSync(path.join(abs, f), 'utf8');
    }
  }
  return text;
}

test('#220 no two scenarios of one of the 19 suites walk the same Given/When steps', () => {
  const dupes = [];
  for (const suite of SUITES) {
    const features = [...new Set(scenariosOf(suite).map((s) => s.feature))];
    const seen = new Map();
    for (const f of features) {
      for (const w of walks(f)) {
        if (!w.walk) continue;
        if (seen.has(w.walk)) dupes.push(`${suite}: "${w.name}" walks like "${seen.get(w.walk)}"`);
        else seen.set(w.walk, w.name);
      }
    }
  }
  assert.deepEqual(dupes.slice(0, 30), [], `${dupes.length} scenarios repeat another one's walk: merge them into one journey`);
});

test('#220 no scenario of the 19 suites stays @quarantine', () => {
  const left = [];
  for (const suite of SUITES) {
    for (const s of scenariosOf(suite)) if (s.tags.includes('@quarantine')) left.push(`${suite}: ${s.name}`);
  }
  assert.deepEqual(left, [], 'rewrite each in its journey, move it to a release lane (@slow) or drop it with the reason');
});

test('#220 shell/language keeps about 8 tours (at most 10 scenarios)', () => {
  const n = scenariosOf('shell/language').length;
  assert.equal(n > 0, true, 'shell/language keeps its tours');
  assert.equal(n <= 10, true, `shell/language has ${n} scenarios`);
});

test('#220 every @issue tag of the 19 suites is kept by a scenario or named by the i18n unit test its check moved to', () => {
  const carried = new Set(inv().scenarios.flatMap((s) => s.issues));
  const i18n = i18nTestText();
  const lost = [];
  for (const suite of SUITES) {
    for (const n of ISSUES[suite]) {
      if (carried.has(n)) continue;
      if (new RegExp(`#${n}(?!\\d)`).test(i18n)) continue;
      lost.push(`${suite}: @issue-${n}`);
    }
  }
  assert.deepEqual(lost, [], 'issue tags no scenario carries any more and no i18n unit test names');
});

test('#220 docs/agents/testing/e2e-suites.md shows a journey scenario as the example to follow', () => {
  const doc = fs.readFileSync(path.join(ROOT, 'docs/agents/testing/e2e-suites.md'), 'utf8');
  const blocks = [...doc.matchAll(/```gherkin\n([\s\S]*?)```/g)].map((m) => m[1]);
  const journey = blocks.find((b) => /Scenario:/.test(b) && /@issue-\d+[\s\S]*@issue-\d+/.test(b) && /\bThen\b[\s\S]*\bWhen\b[\s\S]*\bThen\b/.test(b));
  assert.equal(Boolean(journey), true, 'a ```gherkin block with one Scenario that keeps several @issue tags and walks When … Then … When … Then');
  assert.match(doc, /journey/i);
});
