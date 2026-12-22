// #611 a Remote urgent fix (fix.yaml) cut between its two pull requests: recovered from a log whose first PR merged
// into production and whose second PR's monitor (to the work branch) had started, the run watches the second PR
// again, never the first, and ends well once it merges. Mock run, recovery seam (WorkflowRun recover).
require('../../domains/run').useRunComposition(); // #499: this test starts a run, so it hands the run its composition
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WorkflowRun, loadWorkflow } = require('../../engine/workflow');
const { runUntilStall } = require('../helpers/run-watch');
const { simInputs } = require('../helpers/sim-inputs');

process.env.CRAFTORIO_MOCK_DELAY_SCALE = '0.02';
const root = path.join(__dirname, '..', '..', '..', '..');
const WORKFLOW = path.join(root, 'workflows', 'fix.yaml');
const FIRST_PR = 'https://github.com/acme/widgets/pull/12';
const SECOND_PR = 'https://github.com/acme/widgets/pull/13';
const ISSUE = 'https://github.com/acme/widgets/issues/7';
const INPUTS = simInputs({
  task: 'Fix the crash', repo_path: root, mode: 'remote', hotfix: true, issue: ISSUE,
  base_branch: 'prod', production_branch: 'prod', work_branch: 'hml', git_platform: 'gh',
});

// the second PR's watcher: the one pr_monitor step of fix.yaml besides `pr_monitor`
function secondMonitor(wf) {
  const ids = wf.steps.filter((s) => s.type === 'pr_monitor' && s.id !== 'pr_monitor').map((s) => s.id);
  assert.equal(ids.length, 1, `fix.yaml has exactly one pr_monitor step besides pr_monitor (the PR to the work branch): [${ids.join(', ')}]`);
  return ids[0];
}

// the log of a run cut while it waited for its second PR: develop, the first PR (ci) merged in pr_monitor, the steps
// routing to the second monitor (their output: the second PR), then the second monitor started
function cutLog(wf, second) {
  // a minute ago, never a fixed date: the run's 8 h limit counts from here, so a fixed one fails 8 h later for everybody
  const ts = new Date(Date.now() - 60000).toISOString();
  const prOut = { pr_url: SECOND_PR, pr_number: 13, url: SECOND_PR, number: 13, conflict: false, ci_status: 'success' };
  const openers = wf.steps.filter((s) => s.id !== second && s.id !== 'pr_monitor' && (s.transitions || []).some((tr) => tr.goto === second)).map((s) => s.id);
  const lines = [
    ['workflow.started', { workflow: 'fix', inputs: INPUTS, mock: true }],
    ['step.started', { step_id: 'develop', visit: 1 }], ['step.finished', { step_id: 'develop', visit: 1, output: { branch: 'fix/7-crash' } }],
    ['step.transition', { from: 'develop', to: 'ci' }],
    ['step.started', { step_id: 'ci', visit: 1 }], ['step.finished', { step_id: 'ci', visit: 1, output: { pr_url: FIRST_PR, pr_number: 12, ci_status: 'success' } }],
    ['step.transition', { from: 'ci', to: 'pr_monitor' }],
    ['step.started', { step_id: 'pr_monitor', visit: 1 }], ['step.finished', { step_id: 'pr_monitor', visit: 1, output: { state: 'merged', detail: 'merged', url: FIRST_PR } }],
  ];
  let from = 'pr_monitor';
  for (const id of openers) {
    lines.push(['step.transition', { from, to: id }], ['step.started', { step_id: id, visit: 1 }], ['step.finished', { step_id: id, visit: 1, output: prOut }]);
    from = id;
  }
  lines.push(['step.transition', { from, to: second }], ['step.started', { step_id: second, visit: 1 }]);
  return lines.map(([type, fields], i) => ({ seq: i + 1, ts, type, ...fields }));
}

test('#611 a run cut between its two PRs resumes watching the second one (never the first again) and ends well', { timeout: 60000 }, async (t) => {
  const wf = loadWorkflow(WORKFLOW);
  const second = secondMonitor(wf);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recovery-hotfix-611-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const run = new WorkflowRun({ file: WORKFLOW, inputs: INPUTS, mock: true, runsDir: dir, recover: { runId: 'r611', events: cutLog(wf, second), worktree: null } });
  const { events, finished } = await runUntilStall(run, { stallMs: 15000 });
  assert.equal(events.find((e) => e.type === 'run.recovered')?.step_id, second, 'the recovery continues at the second PR\'s monitor');
  const started = events.filter((e) => e.type === 'step.started').map((e) => e.step_id);
  assert.equal(started.includes('pr_monitor'), false, `the first PR is not watched again: ${started.join(', ')}`);
  assert.equal(started[0], second, `the second PR's monitor runs first: ${started.join(', ')}`);
  assert.equal(finished?.status, 'success', finished?.error);
});
