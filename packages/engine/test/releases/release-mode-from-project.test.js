'use strict';

// #687: a release works the way the project's runs do. Its mode comes from where its runs' comes from (this project's
// Feature / Fix parameters, the repository's kinds, then the run defaults), release_ci waits for a CI a version tag
// starts, the Releases screen says the mode before Start, and a one-branch Remote version goes through its pull
// request to the base (never a push to it), tagged once the team merged it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const yaml = require('js-yaml');
const { execFileSync } = require('child_process');
const area = require('../../service/areas/releases');
const { shipRemoteRelease } = require('../../domains/releases/release-production');
const { evalExpr, render } = require('../../engine/run/templates');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const WORKFLOW = path.join(ROOT, 'workflows', 'release.yaml');
const emptyConfig = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gitcfg-')), 'config');
fs.writeFileSync(emptyConfig, '');
Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: emptyConfig, GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t',
});
const git = (cwd, ...args) => execFileSync('git', ['-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();

function tempDir(t) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'release-mode-687-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}
function write(dir, files) {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
}

const TAG_CI = 'name: deploy\non:\n  push:\n    tags: [\'v*\']\njobs:\n  deploy:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo deploy\n';
const BRANCH_CI = 'name: ci\non:\n  push:\n    branches: [main]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test\n';

// a project whose folder holds `files` (its manifest, its CI), `project` merged into its record
function service(t, { files = {}, project = {} } = {}) {
  const root = tempDir(t);
  const ws = { root, ...Object.fromEntries(['releases', 'backlog', 'runs', 'projects', 'discovery'].map((d) => [d, path.join(root, d)])) };
  const folder = path.join(root, 'repo');
  for (const d of [...Object.values(ws), folder]) fs.mkdirSync(d, { recursive: true });
  write(folder, files);
  fs.writeFileSync(path.join(ws.projects, 'p1.json'), JSON.stringify({ name: 'demo', folder, ...project }));
  fs.writeFileSync(path.join(ws.releases, 'p1.json'), JSON.stringify({ releases: [], next: { notes: '' } }));
  const started = [];
  const svc = area({ ws, active: new Map(), notify() {}, refreshLocal: async () => {}, projectWorkflowFile: (_id, file) => path.join(ROOT, 'workflows', file), startWorkflowRun: async (o) => { started.push(o); return { runId: 'run-1' }; } });
  const start = async () => {
    await svc.startRelease({ projectId: 'p1', version: '0.3.0', simulated: true });
    return started.at(-1).inputs;
  };
  return { svc, start };
}

const remoteKinds = '.craftorio/project.yaml';
const kindsYaml = 'workflows:\n  - { name: feature, category: solo }\n  - { name: fix, category: solo }\nkinds:\n  feature: { name: feature, mode: remote }\n  fix: { name: fix, mode: remote }\n';

test('#687 a release takes the mode of the repository\'s kinds: Remote, its version by pull request', async (t) => {
  const { start } = service(t, { files: { [remoteKinds]: kindsYaml } });
  const inputs = await start();
  assert.equal(inputs.mode, 'remote');
  assert.equal(inputs.production_landing, 'pull_request');
});

test('#687 this project\'s saved Feature parameters win over the repository\'s kinds', async (t) => {
  const { start } = service(t, { files: { [remoteKinds]: kindsYaml }, project: { workflowInputs: { feature: { mode: 'fork' } } } });
  assert.equal((await start()).mode, 'fork');
});

test('#687 the Fix parameters count when the Feature ones say nothing, over the run defaults', async (t) => {
  const { svc, start } = service(t, { project: { workflowInputs: { fix: { mode: 'remote' } }, runDefaults: {} } });
  assert.equal((await start()).mode, 'remote');
  assert.deepEqual((await svc.releasesOverview({ projectId: 'p1' })).next.mode, { mode: 'remote', source: 'project' });
});

test('#687 a project that says nothing releases in Local, as before', async (t) => {
  const { start } = service(t);
  const inputs = await start();
  assert.equal(inputs.mode, 'local');
  assert.notEqual(inputs.production_landing, 'pull_request');
});

test('#687 release_ci is wait when a CI file runs on version tags; none for a CI on push only', async (t) => {
  assert.equal((await service(t, { files: { '.github/workflows/deploy.yml': TAG_CI } }).start()).release_ci, 'wait');
  assert.notEqual((await service(t, { files: { '.github/workflows/ci.yml': BRANCH_CI } }).start()).release_ci, 'wait', 'the workflow\'s default (none)');
  assert.equal((await service(t, { files: { '.gitlab-ci.yml': 'deploy:\n  script: [echo]\n  rules:\n    - if: $CI_COMMIT_TAG\n' } }).start()).release_ci, 'wait');
});

test('#687 the project\'s own release_ci choice wins over the detected tag CI', async (t) => {
  const { start } = service(t, { files: { '.github/workflows/deploy.yml': TAG_CI }, project: { workflowInputs: { release: { release_ci: 'none' } } } });
  assert.equal((await start()).release_ci, 'none');
});

test('#687 the Releases screen says which mode the release will use before Start', async (t) => {
  const { svc } = service(t, { files: { [remoteKinds]: kindsYaml } });
  const overview = await svc.releasesOverview({ projectId: 'p1' });
  assert.deepEqual(overview.next.mode, { mode: 'remote', source: 'repository' });
});

// ---------- release.yaml: a one-branch Remote Ship goes to the version's pull request ----------

const shipGate = () => yaml.load(fs.readFileSync(WORKFLOW, 'utf8')).steps.find((s) => s.id === 'ship');
const shipTransition = (inputs) => shipGate().transitions.find((x) => evalExpr(x.when, { choice: 'ship', inputs, steps: {}, worktree_dir: '' }));

test('#687 release.yaml: Remote on one branch ships by the version\'s pull request and waits for the team', () => {
  const inputs = { mode: 'remote', base_branch: 'main', production_branch: '', production_landing: 'merge', release_ci: 'none' };
  const t = shipTransition(inputs);
  assert.equal(t.goto, 'wait_approval');
  assert.equal(render(String(t.ship.landing), { inputs }).trim(), 'pull_request', 'even with production_landing merge');
  assert.equal(shipTransition({ ...inputs, release_ci: 'wait' }).goto, 'wait_approval', 'the release CI is waited for after the merge');
});

test('#687 release.yaml: Local on one branch still merges and pushes', () => {
  const inputs = { mode: 'local', base_branch: 'main', production_branch: '', production_landing: 'merge', release_ci: 'none' };
  const t = shipTransition(inputs);
  assert.equal(t.goto, 'end');
  assert.equal(render(String(t.ship.landing), { inputs }).trim(), 'merge');
});

// ---------- the Ship itself, on a clone of a bare origin ----------

function remoteRepo(t) {
  const dir = tempDir(t);
  const origin = path.join(dir, 'origin.git');
  const clone = path.join(dir, 'clone');
  const team = path.join(dir, 'team');
  git(dir, 'init', '-q', '--bare', origin);
  git(dir, 'clone', '-q', origin, clone);
  write(clone, { 'a.txt': '1\n' });
  git(clone, 'add', '-A');
  git(clone, 'commit', '-q', '-m', 'base');
  git(clone, 'push', '-q', 'origin', 'HEAD:main');
  git(dir, 'clone', '-q', origin, team);
  // the run's version commit, on top of origin/main
  write(clone, { 'package.json': '{"version":"0.3.0"}\n' });
  git(clone, 'add', '-A');
  git(clone, 'commit', '-q', '-m', 'chore(release): 0.3.0 package.json version');
  return { origin, clone, team, version: git(clone, 'rev-parse', 'HEAD'), main: git(origin, 'rev-parse', 'main') };
}

test('#687 a one-branch Remote Ship opens the version\'s pull request to the base, pushes nothing to it and tags nothing', async (t) => {
  const { origin, clone, version, main } = remoteRepo(t);
  const opened = [];
  const r = await shipRemoteRelease({ repo: clone, base: 'main', tag: 'v0.3.0', expect: version, landing: 'pull_request', openPullRequest: async (o) => { opened.push(o); return { url: 'https://github.com/o/r/pull/80' }; } });
  assert.equal(r.waiting, 'pull_request');
  assert.equal(r.url, 'https://github.com/o/r/pull/80');
  assert.deepEqual(opened.map((o) => [o.head, o.base, o.title]), [['release/v0.3.0', 'main', 'Release v0.3.0']]);
  assert.equal(git(origin, 'rev-parse', 'main'), main, 'origin/main is not pushed');
  assert.equal(git(origin, 'rev-parse', 'release/v0.3.0'), version, 'the version waits on its own branch');
  assert.equal(git(origin, 'tag', '--list'), '', 'nothing is tagged before the merge');
});

test('#687 once the team merged the version\'s pull request, Ship tags the team\'s merge', async (t) => {
  const { origin, clone, team, version } = remoteRepo(t);
  await shipRemoteRelease({ repo: clone, base: 'main', tag: 'v0.3.0', expect: version, landing: 'pull_request', openPullRequest: async () => ({ url: 'https://github.com/o/r/pull/80' }) });
  // the team merges the pull request on the platform, after another change landed on main
  write(team, { 'b.txt': 'team\n' });
  git(team, 'add', '-A');
  git(team, 'commit', '-q', '-m', 'feat: a team change');
  git(team, 'fetch', '-q', 'origin');
  git(team, 'merge', '-q', '--no-ff', '-m', 'Merge pull request #80 from o/release/v0.3.0', 'origin/release/v0.3.0');
  git(team, 'push', '-q', 'origin', 'HEAD:main');
  const merge = git(team, 'rev-parse', 'HEAD');

  const r = await shipRemoteRelease({ repo: clone, base: 'main', tag: 'v0.3.0', expect: version, landing: 'pull_request', resumed: true, openPullRequest: async () => { throw new Error('not again'); } });
  assert.equal(r.tagged, true);
  assert.equal(r.commit, merge);
  assert.equal(git(origin, 'rev-parse', 'v0.3.0^{commit}'), merge);
});

test('#687 the version\'s pull request closed without a merge: Try again opens it again, nothing tagged', async (t) => {
  const { origin, clone, version, main } = remoteRepo(t);
  await shipRemoteRelease({ repo: clone, base: 'main', tag: 'v0.3.0', expect: version, landing: 'pull_request', openPullRequest: async () => ({ url: 'https://github.com/o/r/pull/80' }) });
  // the team closes it unmerged and the platform deletes its branch
  git(origin, 'branch', '-D', 'release/v0.3.0');
  const opened = [];
  const r = await shipRemoteRelease({ repo: clone, base: 'main', tag: 'v0.3.0', expect: version, landing: 'pull_request', resumed: true, openPullRequest: async (o) => { opened.push(o); return { url: 'https://github.com/o/r/pull/81' }; } });
  assert.equal(r.waiting, 'pull_request');
  assert.equal(r.url, 'https://github.com/o/r/pull/81');
  assert.deepEqual(opened.map((o) => [o.head, o.base]), [['release/v0.3.0', 'main']]);
  assert.equal(git(origin, 'rev-parse', 'release/v0.3.0'), version);
  assert.equal(git(origin, 'rev-parse', 'main'), main, 'origin/main is not pushed');
  assert.equal(git(origin, 'tag', '--list'), '');
});

test('#687 a one-branch Remote Ship without a pull request landing still pushes the base, as before', async (t) => {
  const { origin, clone, version } = remoteRepo(t);
  const r = await shipRemoteRelease({ repo: clone, base: 'main', tag: 'v0.3.0', expect: version });
  assert.equal(r.waiting, undefined);
  assert.equal(git(origin, 'rev-parse', 'main'), version);
});
