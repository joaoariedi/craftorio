// #657: the commit and the branch checked out in a folder, read from git's files without starting a git
// (packages/engine/engine/git-head.js): the same answers as git's in each kind of checkout.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { heldTotals } = require('../../engine/blocking');
const { headOf } = require('../../engine/git-head');
const { makeRepo, tempDir } = require('../repo-workflow-fixtures-485');

const gitCalls = () => heldTotals().filter((h) => h.what.startsWith('git ')).reduce((n, h) => n + h.count, 0);
const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
// headOf, checked to have started no git
function read(dir) {
  const before = gitCalls();
  const head = headOf(dir);
  assert.equal(gitCalls() - before, 0, 'a git was started');
  return head;
}

test('#657 a branch, a subfolder, a detached HEAD, packed refs and a linked worktree', (t) => {
  const repo = makeRepo(t, { 'app/a.txt': 'a\n' });
  const commit = git(repo.dir, 'rev-parse', 'HEAD');
  git(repo.dir, 'checkout', '-q', '-b', 'run/one');
  assert.deepEqual(read(repo.dir), { commit, branch: 'run/one' });
  assert.deepEqual(read(path.join(repo.dir, 'app')), { commit, branch: 'run/one' });

  git(repo.dir, 'pack-refs', '--all', '--prune');
  assert.deepEqual(read(repo.dir), { commit, branch: 'run/one' });

  const linked = path.join(tempDir(t, 'linked-657-'), 'wt');
  git(repo.dir, 'worktree', 'add', '-q', '-b', 'run/two', linked);
  assert.deepEqual(read(linked), { commit, branch: 'run/two' });
  git(linked, 'checkout', '-q', '--detach');
  assert.deepEqual(read(linked), { commit, branch: null });
});

test('#657 a branch without a commit, and a folder in no repository', (t) => {
  const empty = tempDir(t, 'empty-657-');
  git(empty, 'init', '-q');
  git(empty, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  assert.deepEqual(headOf(empty), { commit: null, branch: 'main' });
  assert.equal(headOf(tempDir(t, 'none-657-')), null);
  assert.equal(headOf(''), null);
});

test('#657 what the files do not say plainly is asked to git', (t) => {
  const repo = makeRepo(t, { 'a.txt': 'a\n' });
  const commit = git(repo.dir, 'rev-parse', 'HEAD');
  const branch = git(repo.dir, 'symbolic-ref', '--short', 'HEAD');
  git(repo.dir, 'symbolic-ref', 'refs/heads/alias', `refs/heads/${branch}`);
  fs.writeFileSync(path.join(repo.dir, '.git', 'HEAD'), 'ref: refs/heads/alias\n');
  assert.equal(headOf(repo.dir).commit, commit);
});
