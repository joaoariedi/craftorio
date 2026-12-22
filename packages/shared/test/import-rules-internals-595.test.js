// #595: details of import-rules.js the acceptance tests leave open: the rules of the approved regras.json (its
// examples), the option lists of onboarding-model.js, names in reasons, hidden questions, settings with the facts.
const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../import-rules');
const { PROFILE, CHOICES } = require('../onboarding-model');

const optionsOf = (id) => rules.questions.find((q) => q.id === id).options;
const options = (recs) => Object.fromEntries(Object.entries(recs).map(([id, r]) => [id, r.option]));

// regras.json `exemplos`, its facts in this module's names
const BASE = {
  folder: 'none', remote: 'platform', canPush: 'yes', history: 'yes', people: 'one', landing: 'direct',
  testBranch: 'no', testBranchPublishes: 'nothing', previews: 'no', releaseBranches: 'no', tests: 'none', ci: 'none',
  mainPublishes: 'nothing', versions: 'none', rc: 'no', tagPublishes: 'no', sensitive: 'none', online: true,
};

test('#595 the changes, tests, CI and release options are the onboarding model\'s own lists', () => {
  assert.deepEqual([...new Set(optionsOf('changes').map(rules.modeOfChanges))], PROFILE.mode);
  assert.deepEqual(optionsOf('release'), Object.keys(CHOICES.release));
  for (const t of PROFILE.tests) assert.equal(rules.FACTS.tests.includes(t), true);
  assert.deepEqual(rules.FACTS.ci, PROFILE.ci);
});

test('#595 example "alone, only main, no tests": nothing goes out alone', () => {
  const r = options(rules.recommend({ ...BASE, repo: 'you/my-site' }, {}));
  assert.equal(r.changes, 'local');
  assert.equal(r.test_environment, 'none');
  assert.equal(r.when_release, 'decide');
  assert.equal(r.push, 'no');
  assert.equal(r.ai_merge, 'see_first');
  assert.equal(r.test_order, 'after');
});

test('#595 example "a team with stage to test and main in production"', () => {
  const facts = {
    ...BASE, people: 'many', landing: 'reviewed', testBranch: 'yes', testBranchPublishes: 'environment', tests: 'unit',
    ci: 'pr+release', mainPublishes: 'customers', versions: 'manual', tagPublishes: 'yes', sensitive: 'found',
    baseBranch: 'stage', releaseBranch: 'main', testFile: '.github/workflows/deploy-stage.yml', n: 4,
  };
  const recs = rules.recommend(facts, {});
  const r = options(recs);
  assert.equal(r.changes, 'remote');
  assert.equal(r.test_environment, 'branch');
  assert.match(recs.test_environment.reason, /deploy-stage\.yml.*`stage`/);
  assert.equal(r.work_branch, 'stage');
  assert.equal(r.promote, 'direct');
  assert.equal(r.publisher, 'automation');
  assert.equal(r.ask_first, 'marked');
  // #772: tests and CI alone do not say who merges
  assert.equal(r.ai_merge, 'see_first');
  assert.match(recs.changes.reason, /4 people/);
});

test('#595 example "open source with a fork": the AI never merges, merging alone is unavailable', () => {
  const facts = { ...BASE, canPush: 'no', people: 'many', landing: 'reviewed', tests: 'unit+e2e', ci: 'pr+release', versions: 'milestone', rc: 'yes', tagPublishes: 'yes' };
  const recs = rules.recommend(facts, {});
  assert.equal(recs.changes.option, 'fork');
  assert.deepEqual(new Set(recs.changes.unavailable), new Set(['remote', 'solo-pr', 'team-direct']));
  assert.equal(recs.test_environment.hidden, true);
  assert.equal(recs.ai_merge.option, 'see_first');
  assert.deepEqual(recs.ai_merge.unavailable, ['ask_when_unsure', 'always']);
  assert.deepEqual(recs.ai_merge.options, ['see_first', 'ask_when_unsure', 'always']);
  assert.deepEqual(rules.view(facts, {}).ai_merge.options.map((o) => o.id), ['see_first']);
});

test('#595 a tests fact left null with no test command reads as no tests (onboarding-model noTests)', () => {
  const recs = rules.recommend({ tests: null }, {});
  assert.equal(typeof recs.ai_merge.discouraged.always, 'string');
  assert.equal(rules.recommend({ tests: null, testCommand: 'npm test' }, {}).ai_merge.discouraged, undefined);
});

test('#595 with online unknown, the test environment is asked and delivery is not', () => {
  const recs = rules.recommend({}, {});
  assert.equal(recs.test_environment.hidden, false);
  assert.equal(recs.delivery.hidden, true);
});

test('#595 a hidden question ignores the person\'s answer and keeps its recommended option', () => {
  const recs = rules.recommend({ remote: 'platform', tests: 'unit', mainPublishes: 'nothing' }, { changes: 'remote', push: 'no' });
  assert.equal(recs.push.hidden, true);
  assert.equal(recs.push.option, 'yes');
});

test('#595 what changed says once which earlier answer changed a recommendation, in the screen\'s words', () => {
  const facts = { remote: 'platform', canPush: 'yes', people: 'many', landing: 'reviewed', tests: 'unit', ci: 'pr+release', mergeHistory: 'bot' };
  const changes = rules.whatChanged(facts, {}, { changes: 'local' }, 'pt-BR');
  const merge = changes.find((c) => c.question === 'ai_merge');
  assert.deepEqual({ ...merge }, {
    question: 'ai_merge', before: 'ask_when_unsure', after: 'see_first', cause: 'changes', note: 'Mudou porque agora você trabalha sozinho.',
  });
  assert.equal(rules.whatChanged(facts, {}, { changes: 'local' }, 'en').find((c) => c.question === 'ai_merge').note, 'Changed because now you work alone.');
});

test('#595 the way of working is said by its usual name', () => {
  assert.equal(rules.wayOfWorking({ canPush: 'no', remote: 'platform' }, {}, 'en'), 'Fork');
  assert.equal(rules.wayOfWorking({ releaseBranch: 'main' }, {}, 'pt-BR'), 'direto na `main`');
  assert.equal(rules.wayOfWorking({ people: 'many', testBranch: 'yes', baseBranch: 'stage', releaseBranch: 'main' }, {}, 'en'), '`stage` and `main`');
});

test('#595 with the facts, a hidden question\'s answer is not a setting', () => {
  assert.equal(rules.toSettings({ changes: 'remote', push: 'yes' }, { remote: 'platform' }).push_after_merge, undefined);
  assert.equal(rules.toSettings({ changes: 'local', push: 'yes' }, { remote: 'platform' }).push_after_merge, 'yes');
});

test('#595 a name with $ signs stays as it is in a reason', () => {
  const recs = rules.recommend({ baseBranch: 'a$&b' }, {});
  assert.equal(recs.work_branch.option, 'a$&b');
  assert.match(recs.work_branch.reason, /`a\$&b`/);
});

test('#595 settings missing a field read back without that answer', () => {
  assert.deepEqual(rules.fromSettings({ baseBranch: 'main' }), { work_branch: 'main' });
  assert.deepEqual(rules.fromSettings(undefined), {});
  assert.deepEqual(rules.toSettings(undefined), {});
});

const TESTED_TEAM = { remote: 'platform', canPush: 'yes', people: 'many', landing: 'reviewed', tests: 'unit', ci: 'pr+release' };

test('#717 a fork is recommended even when the user can push, and its merge stays manual', () => {
  const facts = { ...TESTED_TEAM, landing: 'fork' };
  const recs = rules.recommend(facts, {}, 'en');
  assert.equal(recs.changes.option, 'fork');
  assert.match(recs.changes.reason, /original repository/);
  assert.equal(rules.view(facts, {}).changes.options.some((o) => o.id === 'fork'), true);
  assert.deepEqual(rules.view(facts, { changes: 'remote' }).ai_merge.options.map((o) => o.id), ['see_first']);
});

for (const [key, reason] of [['mergePolicy', /written rules/], ['mergeHistory', /history shows one maintainer/]]) {
  test(`#717 ${key} takes priority over the team CI merge recommendation`, () => {
    const rec = rules.recommend({ ...TESTED_TEAM, [key]: 'maintainer' }, {}, 'en').ai_merge;
    assert.equal(rec.option, 'see_first');
    assert.match(rec.reason, reason);
  });
}

test('#717 an explicit auto-merge setting round-trips, while orders cannot become answers', () => {
  const answers = rules.fromSettings({ auto_merge: { enabled: false } });
  assert.equal(answers.ai_merge, 'see_first');
  assert.deepEqual(rules.toSettings(answers, TESTED_TEAM).auto_merge, { enabled: false });
  assert.equal(rules.recommend({ ...TESTED_TEAM, mergeHistory: 'bot', order_found: 'AI: never merge.' }, {}, 'en').ai_merge.option, 'ask_when_unsure');
});

test('#718 unknown publishing plans are asked and the local readings still recommend their pace', () => {
  const facts = { ...TESTED_TEAM, versions: 'none', mainPublishes: 'nothing' };
  assert.equal(rules.recommend(facts, {}).when_release.asked, true);
  assert.equal(rules.recommend({ ...facts, versions: 'manual' }, {}).when_release.asked, true);
  assert.equal(rules.recommend({ ...facts, versions: 'train' }, {}).when_release.option, 'date');
  assert.equal(rules.recommend({ ...facts, releaseBranches: 'yes', rc: 'yes', versions: 'manual' }, {}).release_candidate.option, 'on');
});

test('#718 platform publishing reports previews and recommends releasing as soon as approved', () => {
  const facts = { ...TESTED_TEAM, ci: 'none', mainPublishes: 'customers', platformPublishes: 'yes', platformCadence: 'per-merge', previews: 'yes' };
  const view = rules.view(facts, {}, 'en');
  assert.equal(view.test_environment.recommended.id, 'preview');
  assert.equal(view.when_release.recommended.id, 'each');
  assert.equal(view.when_release.options.find((o) => o.id === 'each').label, 'As soon as approved');
});

test('#718 a confirmed deployment does not replace a proven release train', () => {
  const facts = { ...TESTED_TEAM, versions: 'train', rc: 'yes', mainPublishes: 'customers', platformPublishes: 'yes', platformCadence: 'per-merge', previews: 'yes' };
  const recs = rules.recommend(facts, {}, 'en');
  assert.equal(recs.when_release.option, 'date');
  assert.equal(recs.release.option, 'train');
});

test('#718 a production deploy alone does not give a publishing cadence', () => {
  const facts = { ...TESTED_TEAM, mainPublishes: 'customers', platformPublishes: 'yes' };
  assert.equal(rules.recommend(facts, {}, 'en').when_release.option, 'decide');
});
