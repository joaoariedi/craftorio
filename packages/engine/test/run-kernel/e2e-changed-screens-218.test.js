// Acceptance tests for #218 (written before the code): a run's E2E step runs the smoke set plus the
// suite of each screen it changed (scripts/e2e.js --changed <base>), still with the issue's own
// scenarios; a workflow input keeps "smoke only" available; the release runs every lane.
//
// Seams: the `e2e` step of the bundled feature workflow (#306: the repository's hero copies are gone)
// and of workflows/release.yaml, loaded with loadWorkflow and their command rendered with the run's inputs.
// Assumed names (the issue names none): the input `e2e_selection` (`changed` by default, `smoke` for
// smoke only) and e2e.js's `--all-lanes` option for the release.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { loadWorkflow, render } = require('../../engine/workflow');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const WORKFLOWS = [
  'workflows/feature.yaml',
];

const INPUTS = {
  issue: 'https://github.com/eduardogalbiati/craftorio/issues/218',
  issues: ['https://github.com/eduardogalbiati/craftorio/issues/218'],
  e2e_tests: 'write_and_run',
  base_branch: 'main',
  // #571: the whole suite is the default; the changed screens are a selection a project turns on
  e2e_selection: 'changed',
};

function grepOf(command) {
  const m = /--grep\s+(?:"([^"]*)"|'([^']*)'|(\S+))/.exec(command);
  assert.ok(m, `the command passes a --grep (got "${command}")`);
  return m[1] ?? m[2] ?? m[3];
}

function e2eCommand(rel, inputs) {
  const wf = loadWorkflow(path.join(ROOT, rel));
  const e2e = wf.steps.find((s) => s.id === 'e2e');
  assert.ok(e2e, 'the workflow has an e2e step');
  return { wf, command: render(String(e2e.command || ''), { inputs }) };
}

for (const rel of WORKFLOWS) {
  test(`#218 ${rel}: the e2e step selects the changed screens since the base branch, plus @issue-218 and @smoke`, () => {
    const { command } = e2eCommand(rel, INPUTS);
    assert.match(command, /--changed\s+["']?main["']?(\s|$)/, command);
    const re = new RegExp(grepOf(command));
    assert.equal(re.test('backlog.feature.spec.js › Backlog › New card @issue-218'), true);
    assert.equal(re.test('start.feature.spec.js › Start › Start a run @smoke'), true);
    assert.equal(re.test('backlog.feature.spec.js › Backlog › Other card @issue-2180'), false);
  });

  test(`#218 ${rel}: the base branch input decides the --changed base`, () => {
    const { command } = e2eCommand(rel, { ...INPUTS, base_branch: 'develop' });
    assert.match(command, /--changed\s+["']?develop["']?(\s|$)/, command);
  });

  test(`#218 ${rel}: the e2e_selection input keeps "smoke only" available (no --changed, still @issue-218|@smoke)`, () => {
    const { wf, command } = e2eCommand(rel, { ...INPUTS, e2e_selection: 'smoke' });
    const input = (wf.inputs || {}).e2e_selection;
    assert.ok(input, 'the workflow declares an e2e_selection input');
    assert.doesNotMatch(command, /--changed/, command);
    const re = new RegExp(grepOf(command));
    assert.equal(re.test('backlog.feature.spec.js › Backlog › New card @issue-218'), true);
    assert.equal(re.test('start.feature.spec.js › Start › Start a run @smoke'), true);
    assert.equal(re.test('inbox.feature.spec.js › Inbox › Answer @screen-inbox'), false);
  });
}

test('#218 workflows/release.yaml: the release\'s E2E step runs every lane (--all-lanes: @slow and @webgl too)', () => {
  // #580: the flag is scripts/e2e.js's, so the lanes and this repository's command are given, as its release run has them
  const { command } = e2eCommand('workflows/release.yaml', { time_budget_minutes: 60, e2e_command: 'npm run test:e2e', e2e_lanes: 'all' });
  assert.match(command, /--all-lanes\b/, command);
  assert.doesNotMatch(command, /--grep/, command);
});
