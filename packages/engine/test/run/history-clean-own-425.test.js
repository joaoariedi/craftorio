// #425: the history cleaning reads only the run's own commits. In a Remote run the local base may be behind
// origin/<base> (someone else's merged commits the run's branch already has) and a stacked run's branch holds its
// parent's commits: neither may be folded into the run's clean commits, nor flagged as the run's WIP.
// Seams: isWipSubject (engine/history-clean.js), cleanHistory / wipCommits with `own`, and the run's
// runCommitRange (run/checkout.js, on a plain run state as test/run/push-base-step-861.test.js does), which builds
// `own` from the refs the commit check reads (secretScanRefs: origin/<base>, the parent's branch).
// Throwaway repositories: test/worktree-helpers.js.
require('../../domains/run').useRunComposition(); // #179: the run's own machine steps come with its composition too
const test = require('node:test');
const assert = require('node:assert/strict');
const { commit, fixture, git } = require('../worktree-helpers');
const { WorkflowRun } = require('../../engine/workflow');
const { cleanHistory, isWipSubject, wipCommits } = require('../../engine/history-clean');

const ENGINE_WIP = 'WIP: uncommitted work of run 20261207-220000-abcd1234';

test('#425 isWipSubject: the engine WIP commit and a "wip" marker at the start or at the end are WIP', () => {
  for (const s of [
    `${ENGINE_WIP}\n\nSaved by the orchestrator.`,
    'wip interview screens',
    'WIP: history step',
    'feat(renderer): wip interview state machine',
    'fix(ui)!: Wip state',
    'feat(renderer): add the interview screens (WIP) (#346)',
    'feat(i18n): pt-BR texts, wip (#374)',
    'chore: tidy; wip',
    'feat: x (wip) (#1, #2)',
  ]) assert.equal(isWipSubject(s), true, s);
});

test('#425 isWipSubject: the product\'s WIP limits, a word that starts with wip and wip in the middle are not WIP', () => {
  for (const s of [
    'feat(board): WIP limit per column (#200)',
    'feat(board): wip limits on the kanban',
    'feat(engine): wipe the cache (#425)',
    'feat(engine): refuse a push with wip commits (#425)',
    'feat(engine): clean history (#425)',
    '',
    null,
    undefined,
  ]) assert.equal(isWipSubject(s), false, String(s));
});

// a plain run state whose runCommitRange (and the refs it reads) is the engine's own
function runState({ dir, remote, parent = '' }) {
  const s = Object.create(WorkflowRun.prototype);
  Object.assign(s, {
    mock: false,
    machine: { simulated: false },
    worktree: { dir, base: 'main', remote },
    ctx: { inputs: parent ? { parent_branch: parent } : {} },
    wf: { orchestrator: {}, steps: [] },
    emitEvent() {},
  });
  return s;
}

const subjects = (dir, range) => {
  const out = git(dir, 'log', '--reverse', '--format=%s', range);
  return out ? out.split('\n') : [];
};
const tree = (dir, ref = 'HEAD') => git(dir, 'rev-parse', `${ref}^{tree}`);
const isAncestor = (dir, a, b) => {
  try { git(dir, 'merge-base', '--is-ancestor', a, b); return true; } catch { return false; }
};

// the run's messy commits: the developer's wip steps and the engine's WIP commit around a real one
function runCommits(dir) {
  return [
    commit(dir, 'engine.txt', 'engine\n', 'feat(engine): start the history step (#425)'),
    commit(dir, 'screens.txt', 'screens\n', 'wip interview screens'),
    commit(dir, 'saved.txt', 'saved\n', ENGINE_WIP),
  ];
}

test('#425 Remote, local base behind origin/<base>: only the run\'s own commits are cleaned and the teammate\'s merged commit stays as it was', async (t) => {
  const f = fixture(t);
  // a teammate's merged commit (with "wip" in it) reaches origin/main; the local main never got it
  const theirs = commit(f.other, 'theirs.txt', 'theirs\n', 'feat(api): teammate draft, wip (#9)');
  git(f.other, 'push', '-q', 'origin', 'main');
  git(f.repo, 'fetch', '-q', 'origin');
  const staleMain = git(f.repo, 'rev-parse', 'main');
  git(f.repo, 'switch', '-q', '-c', 'feat/x', 'origin/main');
  const mine = runCommits(f.repo);
  const before = tree(f.repo);

  const own = await runState({ dir: f.repo, remote: true }).runCommitRange();
  assert.equal(own.from, theirs, 'the run\'s commits start at origin/main, not at the stale local main');

  const wip = await wipCommits({ dir: f.repo, base: 'main', own });
  assert.deepEqual(wip.map((c) => c.sha).sort(), [mine[1], mine[2]].sort(), 'the teammate\'s commit is not the run\'s WIP');

  const r = await cleanHistory({ dir: f.repo, base: 'main', own, commits: [{ message: 'feat(engine): clean the history (#425)' }] });
  assert.equal(r.status, 'cleaned');
  assert.equal(r.replaced, 3, 'the three commits of the run, not the teammate\'s');
  assert.deepEqual(subjects(f.repo, 'origin/main..HEAD'), ['feat(engine): clean the history (#425)']);
  assert.equal(git(f.repo, 'rev-parse', 'HEAD~1'), theirs, 'the clean commit\'s parent is the fork point');
  assert.equal(isAncestor(f.repo, theirs, 'HEAD'), true, 'the teammate\'s commit is still in the history, untouched');
  assert.equal(tree(f.repo), before, 'same tree');
  assert.equal(git(f.repo, 'rev-parse', 'main'), staleMain, 'the local base is never rewritten');
});

test('#425 a stacked run: the parent\'s branch commits are left out of the cleaning and of the WIP check', async (t) => {
  const f = fixture(t);
  git(f.other, 'switch', '-q', '-c', 'feat/parent');
  commit(f.other, 'parent.txt', 'parent\n', 'feat(engine): parent work (#424)');
  const parentTip = commit(f.other, 'parent2.txt', 'parent2\n', 'wip parent screens');
  git(f.other, 'push', '-q', 'origin', 'feat/parent');
  git(f.repo, 'fetch', '-q', 'origin');
  git(f.repo, 'switch', '-q', '-c', 'feat/child', 'origin/feat/parent');
  const mine = runCommits(f.repo);
  const before = tree(f.repo);

  const own = await runState({ dir: f.repo, remote: true, parent: 'feat/parent' }).runCommitRange();
  assert.equal(own.from, parentTip, 'the run\'s commits start at the parent\'s tip');

  const wip = await wipCommits({ dir: f.repo, base: 'main', own });
  assert.deepEqual(wip.map((c) => c.sha).sort(), [mine[1], mine[2]].sort(), 'the parent\'s wip commit is the parent run\'s to clean');

  const r = await cleanHistory({ dir: f.repo, base: 'main', own, commits: [{ message: 'feat(engine): child work (#425)' }] });
  assert.equal(r.status, 'cleaned');
  assert.equal(r.replaced, 3);
  assert.equal(git(f.repo, 'rev-parse', 'HEAD~1'), parentTip, 'the clean commit sits on the parent\'s tip');
  assert.deepEqual(subjects(f.repo, 'origin/feat/parent..HEAD'), ['feat(engine): child work (#425)']);
  assert.equal(tree(f.repo), before);
});

test('#425 runCommitRange is null in a simulated run or without a worktree (cleanHistory then reads base..HEAD)', async () => {
  const sim = runState({ dir: '/nowhere', remote: true });
  sim.machine = { simulated: true };
  assert.equal(await sim.runCommitRange(), null);
  const none = runState({ dir: '', remote: false });
  none.worktree = null;
  assert.equal(await none.runCommitRange(), null);
});
