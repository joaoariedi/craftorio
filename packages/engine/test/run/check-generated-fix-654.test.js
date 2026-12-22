// #654 acceptance: a generated file is never a finding twice. When the check command's finding names
// the command that writes the file (a `[fix: <command>]` suffix, as scripts/check.js's `generated` rule
// prints it), rule_check runs that command in the run's checkout, commits what it wrote and runs the
// check again, with no developer turn: the step passes when the check then passes. A finding without
// a command, or a command that does not make the check pass, still goes back to develop as a rules
// failure (the safety net stays), and the command runs once, never in a loop.
// Seam: WorkflowRun.prototype.runCheckStep on a small run state (as check-step.test.js), with a real
// temp git checkout whose check command is a node script.
require('../../domains/run').useRunComposition();
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { WorkflowRun } = require('../../engine/workflow');

function tmp(t, name) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `check-fix-654-${name}-`)));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 25, retryDelay: 200 }); } catch { /* left in tmp */ } });
  return dir;
}

const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();

// check.js: `gen.txt` must hold "v2"; its finding names `fixCommand` when given
function checkout(t, { fixCommand, generator = "require('fs').writeFileSync('gen.txt', 'v2');\n" }) {
  const dir = tmp(t, 'checkout');
  const suffix = fixCommand ? ` [fix: ${fixCommand}]` : '';
  fs.writeFileSync(path.join(dir, 'check.js'), [
    "const fs = require('fs');",
    "if (fs.readFileSync('gen.txt', 'utf8').trim() !== 'v2') {",
    `  console.log(${JSON.stringify(`generated: gen.txt is out of date${suffix}`)});`,
    "  console.log('checks: 1 finding(s)');",
    '  process.exitCode = 1;',
    "} else console.log('checks: pass');",
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'gen.js'), generator);
  fs.writeFileSync(path.join(dir, 'gen.txt'), 'v1\n');
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  return dir;
}

function runState(t, worktree) {
  return Object.assign(Object.create(WorkflowRun.prototype), {
    mock: false, machine: { simulated: false }, runDir: tmp(t, 'run'), runId: 'run-654',
    worktree: { dir: worktree }, ctx: { worktree_dir: worktree, inputs: {}, steps: {} },
    abort: new AbortController(), wf: {}, emitEvent: () => {},
  });
}

const ruleCheck = (state) => state.runCheckStep({ id: 'rule_check', type: 'check', command: 'node check.js' }, { visits: 1 });

test('#654 rule_check runs the [fix: …] command of a generated-file finding, commits it and passes', { timeout: 120000 }, async (t) => {
  const dir = checkout(t, { fixCommand: 'node gen.js' });
  const before = git(dir, 'rev-parse', 'HEAD');
  const out = await ruleCheck(runState(t, dir));
  assert.equal(out.status, 'pass', out.message);
  assert.notEqual(git(dir, 'rev-parse', 'HEAD'), before, 'the regenerated file is committed');
  assert.equal(git(dir, 'show', 'HEAD:gen.txt'), 'v2', 'the commit holds what the command wrote');
  assert.equal(git(dir, 'status', '--porcelain'), '', 'nothing is left uncommitted');
});

test('#654 a finding with no [fix: …] command still goes back to develop, with no commit', { timeout: 120000 }, async (t) => {
  const dir = checkout(t, {});
  const before = git(dir, 'rev-parse', 'HEAD');
  const out = await ruleCheck(runState(t, dir));
  assert.equal(out.status, 'fail');
  assert.equal(out.failure_kind, 'rules');
  assert.match(String(out.message), /gen\.txt is out of date/);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), before, 'the engine commits nothing it did not fix');
});

test('#654 a [fix: …] command that does not make the check pass is a rules failure, run once, never in a loop', { timeout: 120000 }, async (t) => {
  // the generator appends a line on each run and never writes "v2"
  const dir = checkout(t, { fixCommand: 'node gen.js', generator: "require('fs').appendFileSync('runs.log', 'x\\n');\n" });
  const out = await ruleCheck(runState(t, dir));
  assert.equal(out.status, 'fail');
  assert.equal(out.failure_kind, 'rules', 'the developer gets the finding, not the environment gate');
  assert.match(String(out.message), /gen\.txt is out of date/);
  const runs = fs.existsSync(path.join(dir, 'runs.log')) ? fs.readFileSync(path.join(dir, 'runs.log'), 'utf8').trim().split('\n').length : 0;
  assert.equal(runs, 1, 'the fix command runs exactly once');
});
