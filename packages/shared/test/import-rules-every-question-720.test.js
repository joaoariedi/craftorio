// #720: the project import asks every question, each with its recommendation and its proof, and a recommendation that
// follows a fact the person corrected says so. Acceptance tests, written before the code, through import-rules.js's
// public seams (questions, recommend). The contract assumed here:
// - every item of the rules is a question with its own screen: `questions[i].asked` is true for all of them, and
//   recommend(...)[id].asked is true whenever the question exists for the project (not hidden); no fact turns a
//   question into a silent one (import-rules-data.js QUESTIONS carry no `notAskedWhen`);
// - recommend(facts, answers, lang, { corrected: [<fact>] }): the facts the person corrected in "What I understood";
//   a recommendation that follows one of them gives a reason that says it comes from the person's correction, never
//   the reading's own reason ("I found…", "I saw…", "It is how the project already does it.").
// The modules are required inside each test: the file loads whatever the change does to them.
const test = require('node:test');
const assert = require('node:assert/strict');

const rules = () => require('../import-rules');
const rulesData = () => require('../import-rules-data');

// every item of the rules (issue #720): the six that had a screen and the ten filled silently
const EVERY = [
  'source', 'tasks', 'changes', 'test_environment', 'delivery', 'production_branch', 'work_branch', 'when_release',
  'promote', 'release_candidate', 'release', 'publisher', 'test_order', 'ask_first', 'push', 'ai_merge',
];

// one person, nothing published, no version: the facts that used to keep "When to release" off screen
const NOTHING_PUBLISHED = {
  history: 'yes', people: 'one', landing: 'direct', testBranch: 'no', releaseBranches: 'no', baseBranch: 'main', releaseBranch: 'main',
  tests: 'unit', ci: 'none', mainPublishes: 'nothing', versions: 'none', rc: 'no', tagPublishes: 'no', sensitive: 'none',
};
// a team with everything that makes the most questions exist
const TEAM = {
  ...NOTHING_PUBLISHED, people: 'many', n: 4, landing: 'reviewed', ci: 'pr+release', versions: 'manual', tagPublishes: 'yes',
  testBranch: 'yes', baseBranch: 'develop', releaseBranches: 'yes', sensitive: 'found', remote: 'platform', mainPublishes: 'customers',
};

/** the ids of the questions shown (not hidden) that are not asked @param {Record<string, any>} recs */
const silent = (recs) => Object.entries(recs).filter(([, r]) => !r.hidden && !r.asked).map(([id]) => id);

test('#720 every item of the rules is a question with its own screen', () => {
  const qs = rules().questions;
  assert.deepEqual(qs.map((q) => q.id).sort(), [...EVERY].sort(), 'the rules list the 16 items');
  assert.deepEqual(qs.filter((q) => !q.asked).map((q) => q.id), [], 'no item is filled in silently');
});

test('#720 no rule skips a question because of a fact (no notAskedWhen)', () => {
  const withSkip = rulesData().QUESTIONS.filter((q) => Array.isArray(q.notAskedWhen) && q.notAskedWhen.length).map((q) => q.id);
  assert.deepEqual(withSkip, []);
});

for (const [name, facts, answers] of [
  ['an empty reading', {}, {}],
  ['one person, nothing published', NOTHING_PUBLISHED, {}],
  ['one person who tests on the computer, no version, main publishes nothing', NOTHING_PUBLISHED, { test_environment: 'local' }],
  ['a team with a test branch, release branches and sensitive parts', TEAM, { changes: 'remote', test_environment: 'local' }],
]) {
  test(`#720 every question the project has is asked: ${name}`, () => {
    assert.deepEqual(silent(rules().recommend(facts, answers, 'en')), []);
  });
}

test('#720 "When to release" is asked when the reading says no version and main publishes nothing', () => {
  const R = rules();
  for (const environment of ['local', 'none', 'branch']) {
    for (const releaseBranches of ['no', undefined]) {
      for (const versions of ['none', undefined]) {
        const facts = { ...NOTHING_PUBLISHED, releaseBranches, versions };
        const rec = R.recommend(facts, { test_environment: environment }, 'en').when_release;
        assert.deepEqual({ hidden: rec.hidden, asked: rec.asked }, { hidden: false, asked: true },
          `test environment ${environment}, release branches ${releaseBranches}, versions ${versions}`);
      }
    }
  }
});

test('#720 each question shown comes with a recommended option and a reason, for any facts', () => {
  const { checked, problems } = rules().checkAll({ sample: 400 });
  assert.equal(checked > 0, true);
  assert.deepEqual(problems.slice(0, 5), [], 'one valid recommendation with its reason per question');
});

test('#720 a recommendation that follows a corrected team size says it comes from the person\'s correction (en)', () => {
  const R = rules();
  // the reading saw 4 people; the person corrected it to one: changes follows the correction
  const facts = { ...TEAM, people: 'one', n: undefined, landing: 'direct' };
  const read = R.recommend(facts, {}, 'en').changes;
  const corrected = R.recommend(facts, {}, 'en', { corrected: ['people'] }).changes;
  assert.equal(corrected.option, read.option, 'the correction changes the reason, not the option');
  assert.notEqual(corrected.reason, read.reason, 'not the reading\'s own reason');
  assert.doesNotMatch(corrected.reason, /\bI (saw|found|only saw)\b/, corrected.reason);
  assert.match(corrected.reason, /correct/i, corrected.reason);
});

test('#720 a recommendation that follows corrected people says it comes from the correction (pt-BR)', () => {
  const R = rules();
  const facts = { ...TEAM, people: 'many', n: undefined, landing: 'reviewed' };
  const read = R.recommend(facts, {}, 'pt-BR').changes;
  const corrected = R.recommend(facts, {}, 'pt-BR', { corrected: ['people'] }).changes;
  assert.notEqual(corrected.reason, read.reason);
  assert.doesNotMatch(corrected.reason, /\b(Vi|Encontrei|Só vi)\b/, corrected.reason);
  assert.match(corrected.reason, /corrig/i, corrected.reason);
});

test('#720 "When to release" after corrected versions does not say it is how the project already does it', () => {
  const R = rules();
  const facts = { ...NOTHING_PUBLISHED, ci: 'pr+release', versions: 'per-merge' };
  const usual = R.say('project_import.when_release_why_each', {}, false, 'en');
  assert.equal(R.recommend(facts, {}, 'en').when_release.reason, usual, 'read from the project, its usual reason');
  const corrected = R.recommend(facts, {}, 'en', { corrected: ['versions'] }).when_release;
  assert.equal(corrected.option, 'each');
  assert.notEqual(corrected.reason, usual);
  assert.match(corrected.reason, /correct/i, corrected.reason);
});

test('#720 a correction of a fact the recommendation does not follow keeps the reading\'s reason', () => {
  const R = rules();
  const read = R.recommend(TEAM, {}, 'en');
  const corrected = R.recommend(TEAM, {}, 'en', { corrected: ['sensitive'] });
  assert.equal(corrected.changes.reason, read.changes.reason, 'changes does not read sensitive');
});
