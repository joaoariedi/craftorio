// #654 acceptance: the developer has the rules in hand and checks them before it says it finished, in
// every development workflow (feature, fix, refactor, chore), not only feature.yaml: run the project's
// check command last, fix what it reports, run it again, and end the turn only once it passed on the
// last commit; a finding that names its command (`[fix: <command>]`, a generated file) is fixed in the
// same turn by running that command. With the checks off, nothing is asked. rule_check stays after each
// commit as the safety net, and the engine doc says what the developer checks before it finishes.
// Seam: the rendered prompt of each workflow's developer step (as check-prompts-50.test.js), the loaded
// workflow's steps, and docs/agents/engine/agents-and-steps.md.
require('../../domains/run').useRunComposition();
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadWorkflow, render } = require('../../engine/workflow');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
// workflow file → the id of the step where the developer writes the code
const WORKFLOWS = { 'feature.yaml': 'develop', 'fix.yaml': 'develop', 'refactor.yaml': 'refactor', 'chore.yaml': 'develop' };

function checkout(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-prompts-654-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { check: 'node scripts/check.js', test: 'node --test' } }));
  return dir;
}

function developPrompt(file, stepId, worktree_dir, check_command) {
  const step = loadWorkflow(path.join(ROOT, 'workflows', file)).steps.find((s) => s.id === stepId);
  assert.ok(step, `${file} has no ${stepId} step`);
  const text = render(step.prompt, {
    agent: 'developer', run_dir: 'C:/runs/r1', previous_step: 'warm_up', test_map: 'C:/runs/r1/test-map.md', worktree_dir, vars: {},
    inputs: { task: 'x', base_branch: 'main', issues: [], screenshots: 'all', mode: 'auto', repo_path: 'C:/repo', check_command },
    steps: {
      acceptance_tests: { output: { branch: 'feat', tests_added: [], committed: true, commit: 'abc1234', criteria: [], affected_tests: [] } },
      red_check: { output: { status: 'fail', message: 'red', affected_tests: [] } },
    },
  });
  return String(text).replace(/\s+/g, ' ');
}

for (const [file, stepId] of Object.entries(WORKFLOWS)) {
  test(`#654 ${file}: the developer is told to run the check command before its final answer`, (t) => {
    const prompt = developPrompt(file, stepId, checkout(t), '');
    assert.equal(prompt.includes('`npm run check`'), true, 'the prompt names the project\'s check command');
  });

  test(`#654 ${file}: the developer's turn ends only after the check command passed on its last commit`, (t) => {
    const prompt = developPrompt(file, stepId, checkout(t), '');
    assert.match(prompt, /last commit/i, 'the check runs on the last commit');
    assert.match(prompt, /\bagain\b/i, 'after a fix, the check runs again');
  });

  test(`#654 ${file}: a finding that names its command ([fix: …]) is fixed in the same turn by running it`, (t) => {
    const prompt = developPrompt(file, stepId, checkout(t), '');
    assert.equal(prompt.includes('[fix: '), true, 'the prompt explains the [fix: <command>] findings');
  });

  test(`#654 ${file}: with the checks turned off the developer is asked for no check command`, (t) => {
    const prompt = developPrompt(file, stepId, checkout(t), 'off');
    assert.equal(prompt.includes('`npm run check`'), false);
    assert.equal(prompt.includes('[fix: '), false);
  });

  test(`#654 ${file}: rule_check stays after the developer's commit, as a check step`, () => {
    const wf = loadWorkflow(path.join(ROOT, 'workflows', file));
    const step = wf.steps.find((s) => s.id === 'rule_check');
    assert.ok(step, 'no rule_check step');
    assert.equal(step.type, 'check');
  });
}

test('#654 docs/agents/engine/agents-and-steps.md says what the developer checks before it finishes', () => {
  const doc = fs.readFileSync(path.join(ROOT, 'docs', 'agents', 'engine', 'agents-and-steps.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(doc, /check command/i, 'the doc names the check command');
  assert.match(doc, /last commit/i, 'the doc says the check passes on the last commit');
  assert.match(doc, /\[fix: /, 'the doc explains the [fix: <command>] findings');
  assert.match(doc, /rule_check/, 'the doc keeps rule_check as the safety net');
});
