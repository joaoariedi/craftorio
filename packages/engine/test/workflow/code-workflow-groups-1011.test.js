// #1011 characterization, written before the groups of perf and refactor are renamed: what the rename must keep.
// - perf and refactor: which steps share a group, the order of the groups, and their human gates. Their
//   group names are left out on purpose: they are what #1011 changes.
// - feature, fix, chore, test and test-backfill: their group names, which #1011 keeps.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { loadWorkflow } = require('../../engine/workflow');
const RunProgress = require('@craftorio/shared/run-progress-model');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const load = (file) => loadWorkflow(path.join(ROOT, 'workflows', file));

const CHECKS = ['dependency_check', 'dependency_found', 'dependency_gate', 'suite', 'e2e', 'build', 'check_failed', 'check_environment', 'tests_failed', 'build_failed'];
const STEPS_BY_GROUP = {
  'perf.yaml': [
    ['pin_behaviour', 'green_check', 'pin_failed'],
    ['baseline', 'optimize', 'rule_check', 'measure', 'perf_blocked'],
    CHECKS,
    ['review', 'review_blocked'],
    ['resolve_merge', 'merge_blocked', 'push_main', 'ci', 'ci_failed', 'pr_open', 'stack_follow', 'pr_monitor'],
  ],
  'refactor.yaml': [
    ['pin_behaviour', 'green_check', 'pin_failed'],
    ['refactor', 'rule_check', 'migrate_tests'],
    CHECKS,
    ['task_check', 'task_check_incomplete', 'review', 'review_blocked', 'migration_notes', 'breaking_gate'],
    ['clean_history', 'resolve_merge', 'merge_blocked', 'push_main', 'ci', 'ci_failed', 'whole_suite', 'pr_open', 'stack_follow', 'pr_monitor'],
  ],
};

for (const [file, expected] of Object.entries(STEPS_BY_GROUP)) {
  test(`#1011 ${file}: five groups hold the same steps in the same order`, () => {
    assert.deepEqual(load(file).groups.map((g) => g.steps), expected);
  });

  test(`#1011 ${file}: every step is in a group, so no step is a station of its own`, () => {
    const wf = load(file);
    assert.deepEqual(wf.steps.map((s) => s.id).sort(), expected.flat().sort());
    assert.deepEqual(RunProgress.workflowStations(wf).map((st) => st.grouped), [true, true, true, true, true]);
  });

  test(`#1011 ${file}: the stations follow the groups' order, Review and Merge last`, () => {
    const wf = load(file);
    const names = RunProgress.workflowStations(wf).map((st) => st.name);
    assert.deepEqual(names, wf.groups.map((g) => g.name));
    assert.deepEqual(names.slice(3), ['Review', 'Merge']);
  });

  test(`#1011 ${file}: a trail through the first four groups makes one chip per group`, () => {
    const wf = load(file);
    const work = file === 'perf.yaml' ? 'optimize' : 'refactor';
    const trail = ['pin_behaviour', 'green_check', work, 'rule_check', 'suite', 'build', 'review'].map((step) => ({ step, status: 'done' }));
    const chips = RunProgress.progressGroups(trail, wf.groups, 'success');
    assert.deepEqual(chips.map((c) => c.steps.map((s) => s.step)), [['pin_behaviour', 'green_check'], [work, 'rule_check'], ['suite', 'build'], ['review']]);
    assert.deepEqual(chips.map((c) => c.round), [1, 1, 1, 1]);
  });
}

const KEPT_NAMES = {
  'feature.yaml': ['Tests', 'Develop', 'Review', 'Validate', 'Merge'],
  'fix.yaml': ['Develop', 'Review', 'Validate', 'Merge'],
  'chore.yaml': ['Develop', 'Review', 'Validate', 'Merge'],
  'test.yaml': ['Tests', 'Merge'],
  'test-backfill.yaml': ['Tests', 'Merge'],
};
for (const [file, names] of Object.entries(KEPT_NAMES)) {
  test(`#1011 ${file}: its groups are ${names.join(', ')}`, () => {
    assert.deepEqual(load(file).groups.map((g) => g.name), names);
  });
}

test('#1011 a run that ends in a PR shows Merge as Open PR and keeps every other group of perf and refactor', () => {
  for (const file of Object.keys(STEPS_BY_GROUP)) {
    const groups = load(file).groups;
    const shown = RunProgress.endingGroups(groups, 'pr');
    assert.deepEqual(shown.map((g) => g.name), [...groups.slice(0, 4).map((g) => g.name), 'Open PR']);
    assert.deepEqual(shown.map((g) => g.steps), STEPS_BY_GROUP[file]);
  }
});
