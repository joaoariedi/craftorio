// #595: the eight `exemplos` of the approved regras.json (v2, craftorio-docs assets/issues/project-import), each with
// the recommendations and the settings its rules give (worked out by hand from the file's `regras`, in the module's
// English ids, packages/shared/import-rules-data.js header), plus what the review asked: the release read back as the
// answers that made it, an answer that does not exist for the project never becoming a setting, reasons that do not
// state example data, and every example with one fact unknown.
const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../import-rules');

const optionsOf = (recs) => Object.fromEntries(Object.entries(recs).map(([id, r]) => [id, r.option]));
const hiddenOf = (recs) => Object.keys(recs).filter((id) => recs[id].hidden).sort();

// regras.json `fatos` of every example (pasta nao, remoto plataforma, podeEnviar sim, historico tem, ...), in English
const BASE = {
  folder: 'none', remote: 'platform', canPush: 'yes', history: 'yes', people: 'one', landing: 'direct',
  testBranch: 'no', testBranchPublishes: 'nothing', previews: 'no', releaseBranches: 'no', tests: 'none', ci: 'none',
  mainPublishes: 'nothing', versions: 'none', rc: 'no', tagPublishes: 'no', sensitive: 'none',
};

// The options every example shares (questions whose rules do not depend on what differs between them).
const SHARED = { source: 'repository', tasks: 'platform', delivery: 'registry', production_branch: 'main' };

const EXAMPLES = [
  {
    id: 'sozinho',
    facts: { ...BASE, repo: 'you/my-site', n: 1 },
    options: {
      changes: 'local', test_environment: 'none', work_branch: 'main', when_release: 'decide', promote: 'direct',
      release_candidate: 'off', release: 'milestone', publisher: 'ai', test_order: 'after', ask_first: 'none',
      push: 'no', ai_merge: 'see_first',
    },
    hidden: ['ask_first', 'delivery', 'promote', 'publisher', 'source'],
    settings: { mode: 'local', releaseBranch: 'main', baseBranch: 'main', release: 'milestone', push_after_merge: 'no', auto_merge: { enabled: false } },
  },
  {
    id: 'sozinho-develop',
    facts: {
      ...BASE, testBranch: 'yes', tests: 'unit', ci: 'release', mainPublishes: 'customers', versions: 'manual',
      repo: 'you/calendar-app', n: 1, baseBranch: 'develop', releaseBranch: 'main', file: '.github/workflows/publish.yml',
    },
    options: {
      changes: 'local', test_environment: 'local', work_branch: 'develop', when_release: 'decide', promote: 'direct',
      release_candidate: 'off', release: 'milestone', publisher: 'ai', test_order: 'after', ask_first: 'none',
      push: 'yes', ai_merge: 'ask_when_unsure',
    },
    hidden: ['ask_first', 'delivery', 'promote', 'publisher', 'source'],
    settings: { mode: 'local', releaseBranch: 'main', baseBranch: 'develop', release: 'milestone', push_after_merge: 'yes', auto_merge: { enabled: true } },
  },
  {
    id: 'time-main',
    facts: {
      ...BASE, people: 'many', landing: 'reviewed', tests: 'unit', ci: 'pr+release', versions: 'manual',
      tagPublishes: 'yes', repo: 'acme/orders-api', n: 6,
    },
    options: {
      changes: 'remote', test_environment: 'none', work_branch: 'main', when_release: 'decide', promote: 'direct',
      release_candidate: 'off', release: 'milestone', publisher: 'automation', test_order: 'after', ask_first: 'none',
      push: 'yes', ai_merge: 'see_first',
    },
    hidden: ['ask_first', 'delivery', 'promote', 'push', 'source'],
    settings: { mode: 'remote', releaseBranch: 'main', baseBranch: 'main', release: 'milestone', auto_merge: { enabled: false } },
  },
  {
    id: 'time-previa',
    facts: {
      ...BASE, people: 'many', landing: 'reviewed', previews: 'yes', tests: 'unit', ci: 'pr+release',
      mainPublishes: 'customers', versions: 'per-merge', repo: 'acme/new-site', n: 3,
    },
    options: {
      changes: 'remote', test_environment: 'preview', work_branch: 'main', when_release: 'each', promote: 'direct',
      release_candidate: 'off', release: 'per-merge', publisher: 'ai', test_order: 'after', ask_first: 'none',
      push: 'no', ai_merge: 'see_first',
    },
    hidden: ['ask_first', 'delivery', 'promote', 'publisher', 'push', 'release_candidate', 'source'],
    settings: { mode: 'remote', releaseBranch: 'main', baseBranch: 'main', release: 'per-merge', auto_merge: { enabled: false } },
  },
  {
    id: 'ambiente',
    facts: {
      ...BASE, people: 'many', landing: 'reviewed', testBranch: 'yes', testBranchPublishes: 'environment', tests: 'unit',
      ci: 'pr+release', mainPublishes: 'customers', versions: 'manual', tagPublishes: 'yes', sensitive: 'found',
      repo: 'acme/web-shop', n: 4, baseBranch: 'stage', releaseBranch: 'main', testFile: '.github/workflows/deploy-stage.yml',
    },
    options: {
      changes: 'remote', test_environment: 'branch', work_branch: 'stage', when_release: 'decide', promote: 'direct',
      release_candidate: 'off', release: 'milestone', publisher: 'automation', test_order: 'after', ask_first: 'marked',
      push: 'yes', ai_merge: 'see_first',
    },
    hidden: ['delivery', 'push', 'source'],
    settings: { mode: 'remote', releaseBranch: 'main', baseBranch: 'stage', release: 'milestone', auto_merge: { enabled: false }, ask_first: 'marked' },
  },
  {
    id: 'git-flow',
    facts: {
      ...BASE, people: 'many', landing: 'reviewed', testBranch: 'yes', releaseBranches: 'yes', tests: 'unit',
      ci: 'pr+release', mainPublishes: 'customers', versions: 'manual', rc: 'yes', tagPublishes: 'yes',
      repo: 'acme/erp', n: 9, baseBranch: 'develop', releaseBranch: 'main',
    },
    options: {
      changes: 'remote', test_environment: 'local', work_branch: 'develop', when_release: 'decide', promote: 'release-branch',
      release_candidate: 'on', release: 'rc-stable', publisher: 'automation', test_order: 'after', ask_first: 'none',
      push: 'yes', ai_merge: 'see_first',
    },
    hidden: ['ask_first', 'delivery', 'push', 'source'],
    settings: { mode: 'remote', releaseBranch: 'main', baseBranch: 'develop', release: 'rc-stable', auto_merge: { enabled: false } },
  },
  {
    id: 'fork',
    facts: {
      ...BASE, canPush: 'no', people: 'many', landing: 'reviewed', tests: 'unit+e2e', ci: 'pr+release',
      versions: 'milestone', rc: 'yes', tagPublishes: 'yes', repo: 'vitejs/vite', n: 900,
    },
    options: {
      changes: 'fork', test_environment: 'none', work_branch: 'main', when_release: 'milestone', promote: 'direct',
      release_candidate: 'on', release: 'rc-stable', publisher: 'automation', test_order: 'before', ask_first: 'none',
      // #865: no push access, never a push after the merge (hidden here, its recommended option still reads it)
      push: 'no', ai_merge: 'see_first',
    },
    hidden: ['ask_first', 'delivery', 'promote', 'publisher', 'push', 'release_candidate', 'source', 'test_environment', 'when_release'],
    settings: { mode: 'fork', releaseBranch: 'main', baseBranch: 'main', release: 'rc-stable', auto_merge: { enabled: false } },
  },
  {
    id: 'vazio',
    facts: { ...BASE, history: 'empty', repo: 'you/new-idea', n: 1 },
    options: {
      changes: 'local', test_environment: 'none', work_branch: 'main', when_release: 'decide', promote: 'direct',
      release_candidate: 'off', release: 'milestone', publisher: 'ai', test_order: 'after', ask_first: 'none',
      push: 'no', ai_merge: 'see_first',
    },
    hidden: ['ask_first', 'delivery', 'promote', 'publisher', 'source'],
    settings: { mode: 'local', releaseBranch: 'main', baseBranch: 'main', release: 'milestone', push_after_merge: 'no', auto_merge: { enabled: false } },
  },
];

for (const ex of EXAMPLES) {
  test(`#595 example "${ex.id}": the recommendations, what is hidden and the settings`, () => {
    const recs = rules.recommend(ex.facts, {});
    assert.deepEqual(optionsOf(recs), { ...SHARED, ...ex.options });
    assert.deepEqual(hiddenOf(recs), ex.hidden.slice().sort());
    assert.deepEqual(rules.toSettings(optionsOf(recs), ex.facts), ex.settings);
  });
}

test('#595 example reasons name the project: its people and its repository', () => {
  const team = EXAMPLES.find((e) => e.id === 'time-main');
  assert.match(rules.recommend(team.facts, {}).changes.reason, /\b6 people\b/);
  const fork = EXAMPLES.find((e) => e.id === 'fork');
  assert.match(rules.recommend(fork.facts, {}).changes.reason, /vitejs\/vite/);
  const empty = EXAMPLES.find((e) => e.id === 'vazio');
  assert.match(rules.recommend(empty.facts, {}).changes.reason, /no history/);
});

test('#595 every example with one fact unknown still gives one valid recommendation per question', () => {
  const questions = rules.questions;
  for (const ex of EXAMPLES) {
    for (const name of Object.keys(ex.facts)) {
      const facts = { ...ex.facts };
      delete facts[name];
      const recs = rules.recommend(facts, {});
      for (const q of questions) {
        const rec = recs[q.id];
        const where = `${ex.id} without ${name}, ${q.id}`;
        assert.equal(typeof rec.option, 'string', where);
        assert.notEqual(rec.option, '', where);
        if (q.options) assert.equal(q.options.includes(rec.option), true, `${where}: ${rec.option}`);
        assert.equal(typeof rec.reason, 'string', where);
        assert.notEqual(rec.reason.trim(), '', where);
        assert.equal(/\{\w+\}/.test(rec.reason), false, `${where}: a name left unfilled in "${rec.reason}"`);
      }
    }
  }
});

test('#595 the release setting reads back as the answers that made it', () => {
  const perMerge = rules.fromSettings({ release: 'per-merge' });
  assert.equal(perMerge.release, 'per-merge');
  assert.equal(perMerge.when_release, 'each');
  assert.equal(rules.fromSettings({ release: 'train' }).when_release, 'date');
  assert.equal(rules.fromSettings({ release: 'rc-stable' }).release_candidate, 'on');
});

test('#595 an answer that does not exist for the project never becomes a setting', () => {
  // fork only exists for a project you cannot push to
  const canPush = rules.toSettings({ changes: 'fork' }, { remote: 'platform', canPush: 'yes' });
  assert.notEqual(canPush.mode, 'fork');
  // contributing through a fork, the AI never merges by itself
  const fork = rules.toSettings({ changes: 'fork', ai_merge: 'ask_when_unsure' }, { remote: 'platform', canPush: 'no' });
  assert.equal(fork.mode, 'fork');
  assert.notEqual(fork.auto_merge && fork.auto_merge.enabled, true);
});

test('#595 a reason never states example data the facts did not give', () => {
  const train = rules.recommend({ history: 'yes', ci: 'pr+release', versions: 'train' }, {});
  assert.equal(train.when_release.option, 'date');
  assert.doesNotMatch(train.when_release.reason, /Friday/);
  const withDay = rules.recommend({ history: 'yes', ci: 'pr+release', versions: 'train', day: 'Tuesday' }, {});
  assert.match(withDay.when_release.reason, /Tuesday/);

  const customers = rules.recommend({ history: 'yes', ci: 'pr+release', mainPublishes: 'customers' }, {});
  assert.equal(customers.test_environment.option, 'none');
  assert.doesNotMatch(customers.test_environment.reason, /deploy\.yml/);
  const withFile = rules.recommend({ history: 'yes', ci: 'pr+release', mainPublishes: 'customers', file: '.github/workflows/ship.yml' }, {});
  assert.match(withFile.test_environment.reason, /ship\.yml/);
});
