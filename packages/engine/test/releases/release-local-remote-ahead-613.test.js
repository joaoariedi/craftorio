// #613 Local mode with a remote that is ahead: the person is asked at a question before anything is tested ("the team
// has 2 changes you do not have here"), "bring them" recommended; never only in the log. A single-branch Local project
// whose local base is the origin's is unchanged. Acceptance tests, written first, on the bundled workflows/release.yaml
// evaluated on a real clone with a bare origin (env-branches-helpers.js): the run is walked from its first step,
// taking each step's first transition whose `when:` holds (run/templates.js evalExpr), until it reaches a gate
// (human_approval) or a suite.
//
// Contract (the seams these tests assume):
// - release.yaml has a human gate `remote_ahead` (type human_approval), reached before any suite in Local mode
//   (inputs.mode 'local') when origin/<base_branch> has commits the run's checkout has not (worktree_dir |
//   git_only_on('origin/' ~ inputs.base_branch)); never in Remote/Fork mode.
// - its `recommend:` starts with "bring:"; its choices hold `bring`; its summary, rendered in English, says
//   "The team has 2 changes you do not have here" (i18n engine.release_remote_ahead_summary, plural one/other,
//   merges not counted).
// - the `bring` transition merges origin/<base_branch> into the run's branch (git merge, never forced, nothing pushed)
//   and goes on to the checks (not `end`).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { commit, fixture } = require('../worktree-helpers');
const { twoBranchRepo, git } = require('./env-branches-helpers');
const { evalExpr, render } = require('../../engine/run/templates');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const workflow = () => yaml.load(fs.readFileSync(path.join(ROOT, 'workflows', 'release.yaml'), 'utf8'));
const stepOf = (wf, id) => wf.steps.find((s) => s.id === id);

// the first gate or suite the run reaches from its first step
function firstStop(scope) {
  const wf = workflow();
  let step = wf.steps[0];
  for (let i = 0; i < 12 && step; i++) {
    if (step.type === 'human_approval') return step.id;
    if (step.type === 'suite') return `suite:${step.id}`;
    const next = (step.transitions || []).find((tr) => {
      try { return evalExpr(String(tr.when ?? 'true'), scope); } catch { return false; }
    });
    if (!next || next.goto === 'end') return 'end';
    step = stepOf(wf, next.goto);
  }
  return 'none';
}

// the team merged a pull request of two commits into origin/<work>; the workspace clone fetched it (as the run's
// start does) but its local <work> is behind
function teamAhead(f) {
  git(f.other, 'fetch', '-q', 'origin');
  git(f.other, 'checkout', '-q', '-B', f.work, `origin/${f.work}`);
  git(f.other, 'checkout', '-q', '-b', 'feature-7');
  commit(f.other, 'team-1.txt', 'team 1\n', 'feat: search box');
  commit(f.other, 'team-2.txt', 'team 2\n', 'fix: search paging');
  git(f.other, 'checkout', '-q', f.work);
  git(f.other, 'merge', '-q', '--no-ff', '-m', 'Merge pull request #7 from team/feature-7', 'feature-7');
  git(f.other, 'push', '-q', 'origin', `${f.work}:${f.work}`);
  git(f.repo, 'fetch', '-q', 'origin');
}

const scopeOf = (dir, inputs) => ({ inputs: { version: 'v1.1.0', e2e_suite: 'run', ...inputs }, worktree_dir: dir, run_id: 'r613', steps: {}, vars: {} });

test('#613 Local mode, origin/develop 2 changes ahead: the run asks at remote_ahead before any suite, Bring them recommended', (t) => {
  const f = twoBranchRepo(t);
  if (!f) return;
  teamAhead(f);
  const scope = scopeOf(f.repo, { mode: 'local', base_branch: 'develop', production_branch: 'main' });
  assert.equal(firstStop(scope), 'remote_ahead');
  const gate = stepOf(workflow(), 'remote_ahead');
  assert.equal(gate.type, 'human_approval');
  assert.match(String(gate.recommend), /^bring:/);
  assert.ok(gate.choices.some((c) => c.id === 'bring'), 'a Bring them choice');
  assert.match(render(String(gate.summary), scope), /The team has 2 changes you do not have here/);
});

test('#613 unchanged: a single-branch Local project whose base is the origin\'s goes straight to its suites', (t) => {
  const f = fixture(t, 'canonical');
  if (!f) return t.skip('no canonical path spelling on this machine');
  git(f.repo, 'fetch', '-q', 'origin');
  assert.equal(firstStop(scopeOf(f.repo, { mode: 'local', base_branch: 'main', production_branch: '' })), 'suite:unit');
});

test('#613 Bring them merges origin\'s work branch into the run\'s branch, never forced nor pushed, then the checks run', () => {
  const gate = stepOf(workflow(), 'remote_ahead');
  assert.ok(gate, 'release.yaml has the remote_ahead gate');
  const bring = gate.transitions.find((tr) => /'bring'/.test(String(tr.when)));
  assert.ok(bring, 'a transition for bring');
  assert.match(String(bring.action), /git merge\b/);
  assert.match(String(bring.action), /origin\/\{\{ inputs\.base_branch/);
  assert.doesNotMatch(String(bring.action), /--force|reset --hard|\bpush\b/);
  assert.notEqual(bring.goto, 'end');
});
