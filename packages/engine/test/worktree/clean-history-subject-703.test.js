// #703: the subject the engine's own clean_history writes must pass the team's commit subject rule. Before, it squashed a
// branch into `fix: accept amounts typed with a decimal comma (#75)` (52 characters) and the project's CI check (subjects
// up to 50) turned the PR red. cleanHistory now refuses a subject longer than the project's limit (commitlint's
// header-max-length, whatever its config's format), else 50: the step writes its messages again.
// Seams: worktree.js cleanHistory in throwaway repositories (test/worktree-helpers.js), conventional-commits.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { commit, fixture, git } = require('../worktree-helpers');
const { checkCommitMessages, commitSubjectMax } = require('../../engine/conventional-commits');

const load = () => require('../../engine/worktree');

const LONG = 'fix: accept amounts typed with a decimal comma (#75)'; // 52 characters
const SHORT = 'fix: accept decimal comma amounts (#75)';

async function runBranch(t) {
  const f = fixture(t);
  const dir = path.join(f.worktrees, 'run1');
  await load().prepareWorktree({ repo: f.repo, base: 'main', dir, remote: false });
  git(dir, 'switch', '-q', '-c', 'fix/x');
  commit(dir, 'amount.txt', 'amount\n', 'fix: amounts');
  commit(dir, 'amount2.txt', 'amount2\n', 'wip: comma');
  return { ...f, dir };
}

test('#703 cleanHistory refuses a subject over 50 characters when the project sets no limit, and keeps the branch as it was', async (t) => {
  const f = await runBranch(t);
  const head = git(f.dir, 'rev-parse', 'HEAD');
  const r = await load().cleanHistory({ dir: f.dir, base: 'main', commits: [{ message: `${LONG}\n\nWhy.` }] });
  assert.equal(r.status, 'refused');
  assert.match(r.reason, /has 52 characters: a subject line has at most 50/);
  assert.equal(git(f.dir, 'rev-parse', 'HEAD'), head, 'nothing rewritten');
  const ok = await load().cleanHistory({ dir: f.dir, base: 'main', commits: [{ message: SHORT }] });
  assert.equal(ok.status, 'cleaned');
});

test('#703 the project\'s commitlint header-max-length is the limit', async (t) => {
  const f = await runBranch(t);
  fs.writeFileSync(path.join(f.dir, '.commitlintrc.json'), JSON.stringify({ extends: ['@commitlint/config-conventional'], rules: { 'header-max-length': [2, 'always', 72] } }));
  assert.equal(commitSubjectMax(f.dir), 72);
  const r = await load().cleanHistory({ dir: f.dir, base: 'main', commits: [{ message: LONG }] });
  assert.equal(r.status, 'cleaned', r.reason);
});

test('#703 commitSubjectMax reads the rule from any commitlint config, else 50', (t) => {
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'subject-703-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.equal(commitSubjectMax(dir), 50);
  assert.equal(commitSubjectMax(''), 50, 'no checkout');
  fs.writeFileSync(path.join(dir, 'commitlint.config.js'), "module.exports = { rules: { 'header-max-length': [2, 'always', 64] } };\n");
  assert.equal(commitSubjectMax(dir), 64);
  fs.rmSync(path.join(dir, 'commitlint.config.js'));
  fs.writeFileSync(path.join(dir, '.commitlintrc.yml'), 'rules:\n  header-max-length: [2, always, 60]\n');
  assert.equal(commitSubjectMax(dir), 60);
});

test('#703 checkCommitMessages checks the length only when asked, whatever the convention', () => {
  assert.equal(checkCommitMessages([LONG]).status, 'pass', 'the commit check of the developer\'s commits is unchanged');
  assert.equal(checkCommitMessages([LONG], { subjectMax: 50 }).status, 'fail');
  assert.equal(checkCommitMessages(['accept amounts typed with a decimal comma, everywhere'], { convention: 'free', subjectMax: 50 }).status, 'fail');
  assert.equal(checkCommitMessages([SHORT], { subjectMax: 50 }).status, 'pass');
});
