// #425: the end of the run cleans the branch's history before it lands: the engine's
// `WIP: uncommitted work of run <id>` commit and the developer's "wip" commits are squashed into clean,
// conventional commits whose messages the merge agent wrote; the squashing is deterministic git and the
// cleaned tree is byte-identical to the tree before. A branch that still has a WIP commit never lands.
// Acceptance tests, written before the code, in throwaway repositories (test/worktree-helpers.js).
//
// Seams (the interface these tests assume, packages/engine/engine/worktree.js):
//   cleanHistory({ dir, base, commits, log? }) -> Promise<{ status, ... }>
//     rewrites the run's own branch (the one checked out in `dir`, never `base`): every commit of
//     base..HEAD is replaced by `commits`, in order. Each entry is { message, through? }: `through` is
//     the sha of the last original commit that entry covers; the last entry may leave it out (up to HEAD).
//     status 'cleaned'   -> the branch was rewritten, its final tree identical to the one before
//     status 'unchanged' -> nothing to clean (no commit ahead of base)
//     status 'refused'   -> nothing was changed (uncommitted changes, a message that breaks the
//                           project's commit convention or is itself a WIP, a `through` not on the branch,
//                           no commits given)
//   wipCommits({ dir, base }) -> Promise<Array<{ sha, subject }>> the WIP commits of base..HEAD: the
//     engine's `WIP: uncommitted work of run` and any subject with the word "wip" (case-insensitive)
//   mergeLocally(...) rejects a branch with WIP commits (error code 'wip_commits'), the base untouched.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { commit, fixture, git } = require('../worktree-helpers');

const load = () => require('../../engine/worktree');

const ENGINE_WIP = 'WIP: uncommitted work of run 20261207-220000-abcd1234\n\nSaved by the orchestrator when the run ended without success, so a resume can restore it.';

// a Local run's worktree on its own branch feat/x, with no commit yet
async function runBranch(t) {
  const f = fixture(t);
  const dir = path.join(f.worktrees, 'run1');
  await load().prepareWorktree({ repo: f.repo, base: 'main', dir, remote: false });
  git(dir, 'switch', '-q', '-c', 'feat/x');
  return { ...f, dir };
}

// a branch the way long runs leave it: a real commit, the developer's wip steps and the engine's WIP commit
function messyHistory(dir) {
  const shas = [];
  shas.push(commit(dir, 'engine.txt', 'engine\n', 'feat(engine): start the history step (#425)'));
  shas.push(commit(dir, 'screens.txt', 'screens\n', 'wip interview screens'));
  shas.push(commit(dir, 'saved.txt', 'saved\n', ENGINE_WIP));
  shas.push(commit(dir, 'machine.txt', 'machine\n', 'feat(renderer): wip interview state machine'));
  return shas;
}

const subjects = (dir, range = 'main..HEAD') => {
  const out = git(dir, 'log', '--reverse', '--format=%s', range);
  return out ? out.split('\n') : [];
};
const tree = (dir, ref = 'HEAD') => git(dir, 'rev-parse', `${ref}^{tree}`);

test('#425 cleanHistory squashes the engine WIP commit and the wip commits into one clean commit with the same tree', async (t) => {
  const f = await runBranch(t);
  messyHistory(f.dir);
  const before = tree(f.dir);
  const main = git(f.repo, 'rev-parse', 'main');
  const r = await load().cleanHistory({ dir: f.dir, base: 'main', commits: [
    { message: 'feat(engine): clean the branch history (#425)\n\nSquashes the WIP commits.' },
  ] });
  assert.equal(r.status, 'cleaned');
  assert.deepEqual(subjects(f.dir), ['feat(engine): clean the branch history (#425)']);
  assert.equal(tree(f.dir), before, 'the cleaned tree is byte-identical to the tree before cleaning');
  assert.equal(git(f.dir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'feat/x', 'still on the run\'s own branch');
  assert.equal(git(f.repo, 'rev-parse', 'main'), main, 'the base is never rewritten');
  assert.equal(git(f.dir, 'status', '--porcelain'), '');
});

test('#425 cleanHistory makes one commit per task: each entry covers the commits up to its `through`', async (t) => {
  const f = await runBranch(t);
  const a1 = commit(f.dir, 'a.md', 'a\n', 'feat(engine): add the history step');
  const wip1 = commit(f.dir, 'a2.md', 'a2\n', 'wip: history step');
  commit(f.dir, 'b.md', 'b\n', 'fix(engine): refuse a push');
  commit(f.dir, 'b2.md', 'b2\n', ENGINE_WIP);
  assert.ok(a1);
  const before = tree(f.dir);
  const firstTree = tree(f.dir, wip1);
  const r = await load().cleanHistory({ dir: f.dir, base: 'main', commits: [
    { message: 'feat(engine): add the clean history step (#425)', through: wip1 },
    { message: 'feat(engine): refuse pushing wip commits (#425)' },
  ] });
  assert.equal(r.status, 'cleaned');
  assert.deepEqual(subjects(f.dir), ['feat(engine): add the clean history step (#425)', 'feat(engine): refuse pushing wip commits (#425)']);
  assert.equal(tree(f.dir, 'HEAD~1'), firstTree, 'the first clean commit holds exactly the work up to its `through`');
  assert.equal(tree(f.dir), before);
});

test('#425 cleanHistory refuses a message that breaks the conventional commit format and leaves the branch as it was', async (t) => {
  const f = await runBranch(t);
  messyHistory(f.dir);
  const head = git(f.dir, 'rev-parse', 'HEAD');
  const r = await load().cleanHistory({ dir: f.dir, base: 'main', commits: [{ message: 'Did a lot of things' }] });
  assert.equal(r.status, 'refused');
  assert.equal(git(f.dir, 'rev-parse', 'HEAD'), head);
});

test('#425 cleanHistory with commit_convention free accepts a free message but never a wip one', async (t) => {
  const f = await runBranch(t);
  fs.mkdirSync(path.join(f.dir, '.craftorio'), { recursive: true });
  commit(f.dir, '.craftorio/project.yaml', 'commit_convention: free\n', 'wip project file');
  commit(f.dir, 'x.txt', 'x\n', ENGINE_WIP);
  const head = git(f.dir, 'rev-parse', 'HEAD');
  const wip = await load().cleanHistory({ dir: f.dir, base: 'main', commits: [{ message: 'wip everything' }] });
  assert.equal(wip.status, 'refused', 'a cleaned commit is never a WIP');
  assert.equal(git(f.dir, 'rev-parse', 'HEAD'), head);
  const free = await load().cleanHistory({ dir: f.dir, base: 'main', commits: [{ message: 'Tidy the project file' }] });
  assert.equal(free.status, 'cleaned');
  assert.deepEqual(subjects(f.dir), ['Tidy the project file']);
});

test('#425 cleanHistory refuses a worktree with uncommitted changes (the tree could not stay identical)', async (t) => {
  const f = await runBranch(t);
  messyHistory(f.dir);
  const head = git(f.dir, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(f.dir, 'engine.txt'), 'changed, not committed\n');
  const r = await load().cleanHistory({ dir: f.dir, base: 'main', commits: [{ message: 'feat(engine): clean (#425)' }] });
  assert.equal(r.status, 'refused');
  assert.equal(git(f.dir, 'rev-parse', 'HEAD'), head);
  assert.equal(fs.readFileSync(path.join(f.dir, 'engine.txt'), 'utf8'), 'changed, not committed\n', 'the uncommitted work is kept');
});

test('#425 cleanHistory refuses a `through` that is not a commit of the branch, and an empty list', async (t) => {
  const f = await runBranch(t);
  messyHistory(f.dir);
  const head = git(f.dir, 'rev-parse', 'HEAD');
  const main = git(f.repo, 'rev-parse', 'main');
  const outside = await load().cleanHistory({ dir: f.dir, base: 'main', commits: [
    { message: 'feat(engine): a (#425)', through: main },
    { message: 'feat(engine): b (#425)' },
  ] });
  assert.equal(outside.status, 'refused');
  const empty = await load().cleanHistory({ dir: f.dir, base: 'main', commits: [] });
  assert.equal(empty.status, 'refused');
  assert.equal(git(f.dir, 'rev-parse', 'HEAD'), head);
});

test('#425 cleanHistory leaves a branch with no commit ahead of the base unchanged', async (t) => {
  const f = await runBranch(t);
  const head = git(f.dir, 'rev-parse', 'HEAD');
  const r = await load().cleanHistory({ dir: f.dir, base: 'main', commits: [{ message: 'feat(engine): nothing (#425)' }] });
  assert.equal(r.status, 'unchanged');
  assert.equal(git(f.dir, 'rev-parse', 'HEAD'), head);
});

test('#425 wipCommits lists the engine WIP commit and the wip commits, not a word that only starts with wip', async (t) => {
  const f = await runBranch(t);
  const shas = messyHistory(f.dir);
  commit(f.dir, 'cache.txt', 'cache\n', 'feat(engine): wipe the cache (#425)');
  const found = await load().wipCommits({ dir: f.dir, base: 'main' });
  assert.deepEqual(found.map((c) => c.sha).sort(), [shas[1], shas[2], shas[3]].sort());
});

test('#425 wipCommits finds none on a cleaned branch', async (t) => {
  const f = await runBranch(t);
  messyHistory(f.dir);
  await load().cleanHistory({ dir: f.dir, base: 'main', commits: [{ message: 'feat(engine): clean history (#425)' }] });
  assert.deepEqual(await load().wipCommits({ dir: f.dir, base: 'main' }), []);
});

test('#425 mergeLocally refuses a branch that still has WIP commits, the base untouched; once cleaned it lands', async (t) => {
  const f = await runBranch(t);
  messyHistory(f.dir);
  const main = git(f.repo, 'rev-parse', 'main');
  await assert.rejects(load().mergeLocally({ repo: f.repo, dir: f.dir, base: 'main' }), (e) => e.code === 'wip_commits');
  assert.equal(git(f.repo, 'rev-parse', 'main'), main);

  await load().cleanHistory({ dir: f.dir, base: 'main', commits: [{ message: 'feat(engine): clean history (#425)' }] });
  await load().mergeLocally({ repo: f.repo, dir: f.dir, base: 'main' });
  assert.deepEqual(subjects(f.repo, `${main}..main`), ['feat(engine): clean history (#425)']);
});
