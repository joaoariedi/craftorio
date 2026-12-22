// #444: a suite step's `scope: affected` round could not list the changed files when the run's base
// exists only on origin (Remote mode: origin/<base>, no local <base>): `git diff --name-only <base>`
// named the raw branch, git refused it ("ambiguous argument"), and the round fell back to the whole
// suite ("the changed files could not be listed (... diff --name-only ... ci-explore)"). The base
// resolves as the run's worktree started from it (worktree.js resolveBaseRef, #394/#395).
// Seam: packages/engine/engine/machine-actions.js's real().affectedTests({ root, base }).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const load = () => require('../../engine/machine-actions');

// a repository whose base `ci-explore` is only origin/ci-explore (no local branch), checked out on the
// run's branch started from it, with src/a.js changed in a commit
function repoWithOriginOnlyBase(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'affected-444-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const sh = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  const write = (f, s) => { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), s); };
  write('src/a.js', 'module.exports = 1;\n');
  write('src/b.js', 'module.exports = 2;\n');
  write('test/a.test.js', "require('../src/a');\n");
  write('test/b.test.js', "require('../src/b');\n");
  sh('init', '-q', '-b', 'main');
  sh('add', '-A');
  sh('commit', '-q', '-m', 'base');
  const base = sh('rev-parse', 'HEAD').trim();
  sh('update-ref', 'refs/remotes/origin/ci-explore', base);
  sh('checkout', '-q', '-b', 'run/444', 'origin/ci-explore');
  write('src/a.js', 'module.exports = 3;\n');
  sh('commit', '-q', '-am', 'change a');
  return repo;
}

test('#444 the affected round lists the changed files through origin/<base> when the base exists only on origin', async (t) => {
  const repo = repoWithOriginOnlyBase(t);
  const sel = await load().real().affectedTests({ root: repo, base: 'ci-explore' });
  assert.doesNotMatch(sel.why, /could not be listed/, sel.why);
  assert.equal(sel.mode, 'affected', sel.why);
  assert.deepEqual(sel.changed, ['src/a.js']);
  assert.deepEqual(sel.files, ['test/a.test.js']);
});
