// #613 a team's version is made from the remote work branch (Remote and Fork modes). Acceptance tests, written first.
// The story on a real clone with a bare origin (env-branches-helpers.js): the team merges a pull request into
// origin/develop while the person's local develop is behind; the release run's checkout is origin/develop (fetched at
// the run's start), the version commit is made on top of it in the run's own copy, nothing goes to origin before Ship,
// and Ship pushes exactly that tested commit, from the run's copy, to develop and main, tagged. The local develop is
// neither needed nor changed, except a fast-forward when it has nothing of its own.
//
// Contract (the seams these tests assume):
// - release-production.js shipVersion({ repo, base, production, tag, expect, remote: true, landing?, openPullRequest? }):
//   `remote: true` (Remote and Fork modes) ships `expect` (the run's tested commit, on top of origin/<base>) without the
//   local <base>: pushes expect to origin/<base> (a fast-forward, never forced), takes it up to <production>, tags it;
//   the local <base> is fast-forwarded to expect only when it has no commit of its own, else left as it is; a repository
//   without a local <base> ships too. Same result shape as today ({ tag, base, production, commit, ... }).
// - release-machine.js real({ runCommand }).ship({ ..., remote }) forwards `remote` to shipVersion.
// - workflows/release.yaml declares a `mode` input (local | remote | fork, default local) and its
//   orchestrator.worktree.remote is a template true for remote/fork, false for local (run/checkout.js worktreeTarget),
//   as feature.yaml / fix.yaml do: "{{ inputs.mode != 'local' }}".
// - service/areas/releases.js releases:start passes the project's mode (runDefaultsNow) as the release run's `mode`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { commit } = require('../worktree-helpers');
const { twoBranchRepo, remoteHead, remoteTag, onWork, git } = require('./env-branches-helpers');
const { prepareWorktree } = require('../../engine/worktree');

const ROOT = path.join(__dirname, '..', '..', '..', '..');

// the team merges a pull request of two commits into origin/<work> on the platform (from another clone): the
// workspace clone is not fetched, so its local <work> is behind; the merge commit's sha
function teamMergesPullRequest(f) {
  git(f.other, 'fetch', '-q', 'origin');
  git(f.other, 'checkout', '-q', '-B', f.work, `origin/${f.work}`);
  git(f.other, 'checkout', '-q', '-b', 'feature-7');
  commit(f.other, 'team-1.txt', 'team 1\n', 'feat: search box');
  commit(f.other, 'team-2.txt', 'team 2\n', 'fix: search paging');
  git(f.other, 'checkout', '-q', f.work);
  git(f.other, 'merge', '-q', '--no-ff', '-m', 'Merge pull request #7 from team/feature-7', 'feature-7');
  git(f.other, 'push', '-q', 'origin', `${f.work}:${f.work}`);
  return git(f.other, 'rev-parse', 'HEAD');
}

// the release run's own copy: a worktree of the fetched origin/<work> (remote: true), with the version commit on top
async function runCopy(f) {
  const dir = path.join(f.tmp, 'worktrees', 'release-613');
  const info = await prepareWorktree({ repo: f.repo, base: f.work, dir, remote: true });
  const tested = commit(dir, 'VERSION', '1.1.0\n', 'chore: version 1.1.0');
  return { dir, info, tested };
}

const localHead = (f, branch) => {
  try { return git(f.repo, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`); } catch { return ''; }
};

test('#613 the story: a merge on the remote while the local develop is behind; the version is made on origin/develop and exactly the tested commit goes up', async (t) => {
  const { shipVersion } = require('../../domains/releases/release-production');
  const f = twoBranchRepo(t);
  if (!f) return;
  onWork(f, 'a1.txt', 'feat: cart');
  const merged = teamMergesPullRequest(f);
  const { info, tested } = await runCopy(f);
  assert.equal(info.commit, merged, 'the run starts from origin/develop as the team left it');
  assert.equal(git(f.repo, 'rev-parse', `${tested}~1`), merged, 'the version commit is on top of the remote work branch');
  // nothing goes to origin before Ship
  assert.equal(remoteHead(f, 'develop'), merged);
  assert.equal(remoteTag(f, 'v1.1.0'), '');
  const mainBefore = remoteHead(f, 'main');
  assert.notEqual(mainBefore, tested);

  await shipVersion({ repo: f.repo, base: 'develop', production: 'main', tag: 'v1.1.0', expect: tested, remote: true });
  assert.equal(remoteHead(f, 'develop'), tested, 'origin/develop is the tested commit');
  assert.equal(remoteHead(f, 'main'), tested, 'origin/main is the tested commit');
  assert.equal(remoteTag(f, 'v1.1.0'), tested, 'the tag is on the tested commit');
  assert.equal(localHead(f, 'develop'), tested, 'the local develop had nothing of its own: fast-forwarded');
});

test('#613 a local develop with a commit of its own is left as it is; the tested commit still goes up', async (t) => {
  const { shipVersion } = require('../../domains/releases/release-production');
  const f = twoBranchRepo(t);
  if (!f) return;
  const merged = teamMergesPullRequest(f);
  git(f.repo, 'checkout', '-q', 'develop');
  const own = commit(f.repo, 'mine.txt', 'mine\n', 'wip: only here');
  const { tested } = await runCopy(f);
  await shipVersion({ repo: f.repo, base: 'develop', production: 'main', tag: 'v1.1.0', expect: tested, remote: true });
  assert.equal(localHead(f, 'develop'), own, 'the local develop is not changed');
  assert.equal(remoteHead(f, 'develop'), tested);
  assert.equal(remoteHead(f, 'main'), tested);
  assert.equal(git(f.origin, 'merge-base', '--is-ancestor', merged, 'refs/heads/develop'), '', 'the team\'s merge is kept');
  assert.throws(() => git(f.origin, 'merge-base', '--is-ancestor', own, 'refs/heads/develop'), 'the local-only commit is not pushed');
});

test('#613 the release machine\'s ship forwards remote: a clone with no local develop at all ships the tested commit', async (t) => {
  const { real } = require('../../domains/releases/release-machine');
  const f = twoBranchRepo(t);
  if (!f) return;
  const merged = teamMergesPullRequest(f);
  git(f.repo, 'checkout', '-q', 'main');
  git(f.repo, 'branch', '-q', '-D', 'develop');
  const { tested } = await runCopy(f);
  assert.equal(git(f.repo, 'rev-parse', `${tested}~1`), merged);
  const ship = real({ runCommand: async () => ({ exit_code: 0, output: '' }) }).ship;
  await ship({ repo: f.repo, base: 'develop', tag: 'v1.1.0', expect: tested, production: 'main', landing: 'merge', remote: true });
  assert.equal(remoteHead(f, 'develop'), tested);
  assert.equal(remoteHead(f, 'main'), tested);
  assert.equal(remoteTag(f, 'v1.1.0'), tested);
  assert.equal(localHead(f, 'develop'), '', 'no local develop is created by Ship');
});

test('#613 release.yaml takes the run\'s mode: Remote and Fork check the fetched origin work branch, Local the local one', () => {
  const { worktreeTarget } = require('../../engine/run/checkout');
  const wf = yaml.load(fs.readFileSync(path.join(ROOT, 'workflows', 'release.yaml'), 'utf8'));
  const mode = wf.inputs?.mode;
  assert.ok(mode, 'inputs.mode');
  assert.deepEqual([...(mode.enum || [])].sort(), ['fork', 'local', 'remote']);
  assert.equal(mode.default, 'local');
  const cfg = wf.orchestrator.worktree;
  const target = (m) => worktreeTarget(cfg, { inputs: { repo_path: '/r', base_branch: 'develop', mode: m }, run_id: 'r1' });
  assert.equal(target('remote').remote, true);
  assert.equal(target('fork').remote, true);
  assert.equal(target('local').remote, false, 'a Local project keeps its local base (unchanged)');
});

test('#613 releases:start of a project in Remote mode starts the release run with mode remote', async (t) => {
  const { makeService, until } = require('../service/helpers');
  const f = twoBranchRepo(t);
  if (!f) return;
  const { service, api } = makeService(t);
  const ws = service.workspace();
  fs.writeFileSync(path.join(ws.workflows, 'release.yaml'), `apiVersion: craftorio/v1
kind: Workflow
metadata:
  name: release
inputs:
  task: { type: string, default: "" }
  version: { type: string, default: "" }
  base_branch: { type: string, default: "" }
  production_branch: { type: string, default: "" }
  mode: { type: string, enum: [local, remote, fork], default: local }
agents:
  a: { provider: claude, model: m, session: ephemeral }
steps:
  - id: check
    agent: a
    prompt: "check {{ inputs.version }} on {{ inputs.base_branch }}"
`);
  const p = await api['projects:create']({ name: 'Rel613', folder: f.repo });
  await api['projects:update']({ id: p.id, patch: { runDefaults: { base_branch: 'develop', mode: 'remote' }, productionBranch: 'main' } });
  const events = [];
  const onEv = (ev) => events.push(ev);
  service.events.on('run:event', onEv);
  t.after(() => service.events.off('run:event', onEv));
  const { runId } = await api['releases:start']({ projectId: p.id, version: '1.1.0', simulated: true });
  await until(() => events.some((e) => e.run_id === runId && e.type === 'workflow.finished'));
  const inputs = events.find((e) => e.run_id === runId && e.type === 'workflow.started')?.inputs || {};
  assert.equal(inputs.mode, 'remote');
  assert.equal(inputs.base_branch, 'develop');
  assert.equal(inputs.production_branch, 'main');
});
