// #654 internals of rule_check's `[fix: …]` (check-step.js fixGenerated), beyond the acceptance test
// check-generated-fix-654.test.js: a project in a subfolder of its repository (checkout.js's workDir) has what
// the command wrote committed from the repository's root; a folder outside a repository runs no command; a
// command that does not make the check pass says it ran and which files it left uncommitted.
require('../../domains/run').useRunComposition();
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { WorkflowRun } = require('../../engine/workflow');

function tmp(t, name) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `check-fix-root-654-${name}-`)));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 25, retryDelay: 200 }); } catch { /* left in tmp */ } });
  return dir;
}

const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();

// <dir>: check.js wants gen.txt to hold "v2" and names `node gen.js`; gen.js writes `written`
function project(dir, written = 'v2') {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'check.js'), [
    "const fs = require('fs');",
    "if (fs.readFileSync('gen.txt', 'utf8').trim() !== 'v2') {",
    "  console.log('generated: gen.txt is out of date [fix: node gen.js]');",
    "  console.log('checks: 1 finding(s)');",
    '  process.exitCode = 1;',
    "} else console.log('checks: pass');",
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'gen.js'), `require('fs').writeFileSync('gen.txt', ${JSON.stringify(written)});\n`);
  fs.writeFileSync(path.join(dir, 'gen.txt'), 'v1\n');
}

function repo(t, sub = '', written) {
  const root = tmp(t, 'repo');
  const dir = sub ? path.join(root, sub) : root;
  project(dir, written);
  git(root, 'init', '-q');
  git(root, 'config', 'user.name', 'Test');
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'commit.gpgsign', 'false');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  return { root, dir };
}

function runState(t, worktree) {
  return Object.assign(Object.create(WorkflowRun.prototype), {
    mock: false, machine: { simulated: false }, runDir: tmp(t, 'run'), runId: 'run-654',
    worktree: { dir: worktree }, ctx: { worktree_dir: worktree, inputs: {}, steps: {} },
    abort: new AbortController(), wf: {}, emitEvent: () => {},
  });
}

const ruleCheck = (state) => state.runCheckStep({ id: 'rule_check', type: 'check', command: 'node check.js' }, { visits: 1 });

test('#654 a project in a subfolder of its repository: the fix is committed from the root', { timeout: 120000 }, async (t) => {
  const { root, dir } = repo(t, 'sub');
  const before = git(root, 'rev-parse', 'HEAD');
  const out = await ruleCheck(runState(t, dir));
  assert.equal(out.status, 'pass', out.message);
  assert.notEqual(git(root, 'rev-parse', 'HEAD'), before);
  assert.equal(git(root, 'show', 'HEAD:sub/gen.txt'), 'v2');
  assert.equal(git(root, 'status', '--porcelain'), '');
});

test('#654 a folder outside a git repository: the named command does not run', { timeout: 120000 }, async (t) => {
  const dir = tmp(t, 'plain');
  project(dir);
  const out = await ruleCheck(runState(t, dir));
  assert.equal(out.status, 'fail');
  assert.equal(out.failure_kind, 'rules');
  assert.equal(fs.readFileSync(path.join(dir, 'gen.txt'), 'utf8').trim(), 'v1', 'gen.js never ran');
});

test('#654 a fix that does not make the check pass names the command and the files it left uncommitted', { timeout: 120000 }, async (t) => {
  const { root, dir } = repo(t, '', 'v3');
  const before = git(root, 'rev-parse', 'HEAD');
  const out = await ruleCheck(runState(t, dir));
  assert.equal(out.status, 'fail');
  assert.match(String(out.message), /gen\.txt is out of date/);
  assert.match(String(out.message), /The engine ran `node gen\.js`, named by the findings, leaving gen\.txt uncommitted/);
  assert.equal(git(root, 'rev-parse', 'HEAD'), before, 'nothing committed');
});
