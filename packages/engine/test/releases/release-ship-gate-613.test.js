// #613 what the Ship gate tells: the changes and issues between production and the version (also before the first
// version), "N changes are not in this version" when the work branch moved past it, and a remote that moved while the
// suites ran, with what is new and the choice to test again or ship what was tested. Acceptance tests, written first,
// on a real clone with a bare origin (env-branches-helpers.js) and the bundled workflows/release.yaml.
//
// Contract (the seams these tests assume):
// - release-production.js whatGoesUp({ repo, work, production, commit }): with `commit` (the version's tested commit)
//   → { from, to, commits: [{ sha, subject }] (origin/<production>..commit, merges left out, oldest first),
//   issues: number[] (the issues those commits close, sorted), notIncluded: [{ sha, subject }] (origin/<work> commits
//   the version has not) }. Without a release yet it lists everything the work branch has that production lacks.
// - release-production.js remoteMoved({ repo, base, tested }) fetches origin/<base> → { moved: boolean,
//   commits: [{ sha, subject }] (on origin/<base>, not in tested; merges left out) }.
// - release.yaml's ship gate `goes_up:`, rendered, lists the changes and their issues (#n) and, when origin's work
//   branch has commits the version has not, "1 change is not in this version" (i18n engine.release_not_in_version,
//   plural one/other).
// - release.yaml's ship gate has a `test_again` choice whose transition ships nothing and goes back to the checks.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { commit } = require('../worktree-helpers');
const { twoBranchRepo, git } = require('./env-branches-helpers');
const { prepareWorktree } = require('../../engine/worktree');
const { render } = require('../../engine/run/templates');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const shipStep = () => yaml.load(fs.readFileSync(path.join(ROOT, 'workflows', 'release.yaml'), 'utf8')).steps.find((s) => s.id === 'ship');

// a commit with a body (closing an issue) on the work branch, pushed; its sha
function onWorkClosing(f, file, subject, issue) {
  git(f.repo, 'checkout', '-q', f.work);
  fs.writeFileSync(path.join(f.repo, file), `${file}\n`);
  git(f.repo, 'add', file);
  git(f.repo, 'commit', '-q', '-m', subject, '-m', issue ? `Closes #${issue}` : 'No issue.');
  git(f.repo, 'push', '-q', 'origin', f.work);
  return git(f.repo, 'rev-parse', 'HEAD');
}

// someone else pushes a commit to origin/<work> (the workspace clone is not fetched); its sha
function pushedElsewhere(f, file, subject) {
  git(f.other, 'fetch', '-q', 'origin');
  git(f.other, 'checkout', '-q', '-B', f.work, `origin/${f.work}`);
  const sha = commit(f.other, file, `${file}\n`, subject);
  git(f.other, 'push', '-q', 'origin', `${f.work}:${f.work}`);
  return sha;
}

// two changes closing #12 and #13, then the version commit made in the run's own copy (origin/develop): its sha and dir
async function versionOnTwoChanges(f) {
  onWorkClosing(f, 'cart.txt', 'feat: cart', 12);
  onWorkClosing(f, 'totals.txt', 'fix: totals', 13);
  const dir = path.join(f.tmp, 'worktrees', 'ship-613');
  await prepareWorktree({ repo: f.repo, base: f.work, dir, remote: true });
  return { dir, tested: commit(dir, 'VERSION', '1.1.0\n', 'chore: version 1.1.0') };
}

test('#613 whatGoesUp of a version: its changes and issues since production, and the work branch\'s commits it has not', async (t) => {
  const { whatGoesUp } = require('../../domains/releases/release-production');
  const f = twoBranchRepo(t);
  if (!f) return;
  const { tested } = await versionOnTwoChanges(f);
  const later = pushedElsewhere(f, 'later.txt', 'feat: pushed after the version');
  const out = await whatGoesUp({ repo: f.repo, work: 'develop', production: 'main', commit: tested });
  assert.deepEqual(out.commits.map((c) => c.subject), ['feat: cart', 'fix: totals', 'chore: version 1.1.0']);
  assert.deepEqual(out.issues, [12, 13]);
  assert.deepEqual(out.notIncluded.map((c) => [c.sha, c.subject]), [[later, 'feat: pushed after the version']]);
});

test('#613 whatGoesUp before the first version: the 8 commits develop has and main lacks, with their issues', async (t) => {
  const { whatGoesUp } = require('../../domains/releases/release-production');
  const f = twoBranchRepo(t);
  if (!f) return;
  for (let i = 1; i <= 8; i++) onWorkClosing(f, `c${i}.txt`, `feat: change ${i}`, i === 3 ? 21 : i === 6 ? 22 : null);
  const out = await whatGoesUp({ repo: f.repo, work: 'develop', production: 'main' });
  assert.equal(out.commits.length, 8);
  assert.deepEqual(out.issues, [21, 22]);
  assert.deepEqual(out.notIncluded, []);
});

test('#613 the Ship gate lists the changes with their issues, and says "1 change is not in this version"', async (t) => {
  const f = twoBranchRepo(t);
  if (!f) return;
  const { dir } = await versionOnTwoChanges(f);
  pushedElsewhere(f, 'later.txt', 'feat: pushed after the version');
  git(f.repo, 'fetch', '-q', 'origin');
  const scope = { inputs: { base_branch: 'develop', production_branch: 'main', mode: 'remote', history: '' }, worktree_dir: dir, run_id: 'r613', steps: {}, vars: {} };
  const text = render(String(shipStep().goes_up), scope);
  assert.match(text, /feat: cart/);
  assert.match(text, /fix: totals/);
  assert.match(text, /#12\b/);
  assert.match(text, /#13\b/);
  assert.match(text, /1 change is not in this version/);
});

test('#613 remoteMoved: origin/develop got a commit while the suites ran; it is named', async (t) => {
  const { remoteMoved } = require('../../domains/releases/release-production');
  const f = twoBranchRepo(t);
  if (!f) return;
  const { tested } = await versionOnTwoChanges(f);
  const during = pushedElsewhere(f, 'during.txt', 'feat: pushed during the suites');
  const out = await remoteMoved({ repo: f.repo, base: 'develop', tested });
  assert.equal(out.moved, true);
  assert.deepEqual(out.commits.map((c) => [c.sha, c.subject]), [[during, 'feat: pushed during the suites']]);
});

test('#613 the Ship gate offers Test again, which ships nothing and goes back to the checks', () => {
  const ship = shipStep();
  assert.ok(ship.choices.some((c) => c.id === 'test_again'), 'a test_again choice');
  const again = ship.transitions.find((tr) => /'test_again'/.test(String(tr.when)));
  assert.ok(again, 'a transition for test_again');
  assert.equal(again.ship, undefined, 'it ships nothing');
  assert.notEqual(again.goto, 'end');
  assert.notEqual(again.goto, 'ship');
});
