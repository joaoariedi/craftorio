// #1017 acceptance: a project import that fails while the project is copied (cloned) or while its packages are
// installed leaves one record with no run (R14): its cause and the existing retry as its action; a retry that
// works, or removing the project, closes it; a password in the repository's address never appears.
// Seams: the onboarding area, createOnboarding(...).start / status / retry / installDeps
// (packages/engine/service/areas/project-onboarding.js, the channels onboarding:start, onboarding:retry and
// onboarding:install-deps), the removal projectRemove (packages/engine/service/areas/project-remove.js) and the
// listing projects.listProjects (packages/engine/domains/project/projects.js).
// Real failures with no network and no model: the real `git clone` of an https address on loopback port 9
// (nothing listens: refused at once) and a real `npm install` of a package.json whose only dependency is a
// local folder that does not exist. Only the access check (`git ls-remote`) answers "reachable" here; a clone
// that should work clones a local repository made by the test.
// The records are read through connectHub (test/helpers/failure-injection.js); whether one is closed is decided
// by the real event hub (createEventHub, packages/engine/domains/events) the same records are handed to.
// Assumptions: the records are the recorder's own (before the hub cleans them), so the import masks the
// password itself; an action names its channel somewhere in record.actions; the record of a project is in the
// project's events folder or in the global one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { collect, disconnect, drain } = require('../helpers/failure-injection');
const projects = require('../../domains/project/projects');
const { execGit } = require('../../domains/workspace/workspace');

const PASSWORD = 'hunter2-s3cr3t-1017';
const REPO = `https://ana:${PASSWORD}@127.0.0.1:9/acme/shop.git`;
const CLONE = { name: 'project.clone.failed', module: 'project' };
const INSTALL = { name: 'project.install.failed', module: 'service-projects' };

const loadArea = () => require('../../service/areas/project-onboarding');
const failuresNamed = (records, name) => records.filter((r) => r.kind === 'failure' && r.name === name);
const occurrences = (records) => records.reduce((sum, r) => sum + r.count, 0);
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });

function tempDir(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'import-failures-1017-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}

// a local repository with one commit; `files` its content
function localRepo(root, name, files) {
  const dir = path.join(root, 'sources', name);
  fs.mkdirSync(dir, { recursive: true });
  for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), text);
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '-m', 'first');
  return dir;
}

// the real git, except the access check (answered reachable); `source.from` (a local repository) replaces the
// loopback address once set, so the same project then clones for real
function gitFor(source) {
  return async (args, cwd) => {
    if (args[0] === 'ls-remote') return 'abc123\tHEAD\n';
    // the address as the clone uses it (https, or the SSH form the transport probe picks)
    const real = source.from && args[0] === 'clone' ? args.map((a) => (String(a).includes('127.0.0.1') ? source.from : a)) : args;
    return execGit(real, cwd);
  };
}

const freeJobs = () => ({
  facts: async () => ({ commits: 1, authors: 1 }),
  profile: async () => ({ profile: { merge: 'local' } }),
  projectMap: async () => ({ findings: [] }),
  ranking: async () => ({ list: [] }),
});

// an onboarding on a scratch workspace, its records handed to a real event hub too
function setup(t, source = {}) {
  const root = tempDir(t);
  const dirs = { root, projects: path.join(root, 'projects'), repos: path.join(root, 'repos') };
  const make = () => loadArea().createOnboarding({
    projectsDir: dirs.projects,
    reposDir: dirs.repos,
    git: gitFor(source),
    cli: async () => ({ installed: true, signedIn: true }),
    jobs: freeJobs(),
    slotsDir: path.join(root, 'locks'),
    pushCheck: async () => null,
    platformCli: async () => null,
    log: () => {},
  });
  return { dirs, make, ob: make() };
}

// the records made from now on; hub.state(id) the resolution of one as the real event hub decides it
async function watch(t, dirs) {
  t.after(disconnect);
  await drain();
  const seen = collect();
  const { createEventHub } = require('../../domains/events');
  const home = path.join(dirs.root, 'home');
  const wsRoot = path.join(home, 'ws');
  fs.mkdirSync(wsRoot, { recursive: true });
  const hub = createEventHub({ root: wsRoot, home, log: () => {} });
  t.after(() => hub.flush());
  async function state(record) {
    for (const r of await seen.settle()) hub.receive(r);
    await hub.flush();
    const read = [...(await hub.readGlobal()).records];
    if (record.scope.projectId) read.push(...(await hub.readProject(record.scope.projectId)).records);
    return read.find((r) => r.id === record.id)?.resolution.state;
  }
  return { settle: seen.settle, state };
}

async function statusWhen(ob, id, pred, what) {
  let last;
  for (let i = 0; i < 1500; i++) {
    last = await ob.status(id);
    if (pred(last)) return last;
    await pause(20);
  }
  assert.fail(`${what}: still ${JSON.stringify(last)}`);
}

const cloneFailed = (s) => s.status === 'failed';
const ready = (s) => s.status !== 'cloning' && s.jobs?.clone?.status === 'done';

function assertNoPassword(records) {
  assert.equal(JSON.stringify(records).includes(PASSWORD), false, 'the password of the address is in no record');
}

// ---- the copy ---------------------------------------------------------------------------------------------

test('#1017 a real clone that fails leaves one project.clone.failed record with no run, its cause and the retry as its action', { timeout: 120000 }, async (t) => {
  const { dirs, ob } = setup(t);
  const records = await watch(t, dirs);
  const started = await ob.start({ name: 'Shop', repo: REPO });
  const id = started.projectId;
  await statusWhen(ob, id, cloneFailed, 'the clone fails');
  // a later listing and reading of the same failed project adds nothing
  projects.listProjects(dirs.projects);
  await ob.status(id);
  projects.listProjects(dirs.projects);
  const all = await records.settle();
  const clone = failuresNamed(all, CLONE.name);
  assert.equal(occurrences(clone), 1, `one clone failure, got ${JSON.stringify(all.map((r) => r.name))}`);
  const [r] = clone;
  assert.equal(r.module, CLONE.module);
  assert.equal(r.scope.runId, null, 'an import is not a run');
  assert.equal(typeof r.cause, 'string');
  assert.equal(r.cause.length > 0, true, 'the record gives the cause');
  assert.match(JSON.stringify(r.actions), /onboarding:retry/, 'the action is the existing retry');
  assertNoPassword(all);
});

test('#1017 a retry that fails again opens no second record, and a retry that works closes the record', { timeout: 120000 }, async (t) => {
  const root = tempDir(t);
  const source = {};
  const { dirs, ob } = setup(t, source);
  const records = await watch(t, dirs);
  const id = (await ob.start({ name: 'Shop', repo: REPO })).projectId;
  await statusWhen(ob, id, cloneFailed, 'the clone fails');
  await ob.retry(id);
  await statusWhen(ob, id, cloneFailed, 'the clone fails again');
  const again = failuresNamed(await records.settle(), CLONE.name);
  assert.equal(again.length, 1, `a failed retry opens no second record, got ${again.length}`);
  source.from = localRepo(root, 'shop', { 'README.md': '# Shop\n' });
  await ob.retry(id);
  await statusWhen(ob, id, ready, 'the clone works');
  assert.equal(await records.state(again[0]), 'resolved', 'the successful retry closed the clone failure');
  assertNoPassword(await records.settle());
});

test('#1017 removing a project whose clone failed closes its record', { timeout: 120000 }, async (t) => {
  const { dirs, ob } = setup(t);
  const records = await watch(t, dirs);
  const id = (await ob.start({ name: 'Shop', repo: REPO })).projectId;
  await statusWhen(ob, id, cloneFailed, 'the clone fails');
  const [failure] = failuresNamed(await records.settle(), CLONE.name);
  assert.equal(Boolean(failure), true, 'the clone failure was recorded');
  const ws = { root: dirs.root, projects: dirs.projects, repos: dirs.repos };
  const { projectRemove } = require('../../service/areas/project-remove')({ ws, activeRuns: () => [] });
  const removed = await projectRemove({ id, deleteFolder: true, confirmed: true });
  assert.equal(removed.removed, true);
  assert.equal(await records.state(failure), 'resolved', 'the removal closed the clone failure');
});

test('#1017 a clone interrupted by a restart, read as failed, leaves one record however often it is read', { timeout: 120000 }, async (t) => {
  const root = tempDir(t);
  const source = { from: localRepo(root, 'shop', { 'README.md': '# Shop\n' }) };
  const { dirs, ob, make } = setup(t, source);
  const id = (await ob.start({ name: 'Shop', repo: REPO })).projectId;
  await statusWhen(ob, id, ready, 'the clone works');
  // as a process stopped mid-clone left it: a cloning record with no clone job (its file written as that process left it)
  const file = path.join(dirs.projects, `${id}.json`);
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), status: 'cloning' }, null, 2));
  const records = await watch(t, dirs);
  const restarted = make();
  for (let i = 0; i < 3; i++) {
    projects.listProjects(dirs.projects);
    projects.readProject(dirs.projects, id);
    await restarted.status(id);
  }
  const all = await records.settle();
  const clone = failuresNamed(all, CLONE.name);
  assert.equal(occurrences(clone), 1, `one record of the interrupted clone, got ${occurrences(clone)}`);
  assert.equal(clone[0].scope.runId, null);
  assert.match(JSON.stringify(clone[0].actions), /onboarding:retry/);
  assertNoPassword(all);
});

// ---- the install ------------------------------------------------------------------------------------------

const BROKEN_PACKAGE = JSON.stringify({
  name: 'shop-1017',
  version: '1.0.0',
  private: true,
  // a local tarball that is not there: npm fails at once, with no registry (a missing folder would be linked)
  dependencies: { 'missing-local-1017': 'file:./does-not-exist.tgz' },
}, null, 2);

async function importedWithDeps(t) {
  const root = tempDir(t);
  const source = { from: localRepo(root, 'shop', { 'package.json': BROKEN_PACKAGE }) };
  const { dirs, ob } = setup(t, source);
  const id = (await ob.start({ name: 'Shop', repo: REPO })).projectId;
  const s = await statusWhen(ob, id, (x) => ready(x) && x.deps, 'the clone works with dependencies to install');
  return { dirs, ob, id, deps: s.deps };
}

test('#1017 a real npm install that fails leaves one project.install.failed record with the command, a short clean excerpt and the retry', { timeout: 180000 }, async (t) => {
  const { dirs, ob, id, deps } = await importedWithDeps(t);
  const records = await watch(t, dirs);
  const after = await ob.installDeps(id);
  assert.equal(after.deps.status, 'failed', 'the install failed, as the state says today');
  await ob.status(id);
  const all = await records.settle();
  const install = failuresNamed(all, INSTALL.name);
  assert.equal(occurrences(install), 1, `one install failure, got ${JSON.stringify(all.map((r) => r.name))}`);
  const [r] = install;
  assert.equal(r.module, INSTALL.module);
  assert.equal(r.scope.runId, null, 'an import is not a run');
  assert.equal(typeof r.cause, 'string');
  assert.equal(r.cause.length > 0, true, 'the record gives the cause');
  const text = JSON.stringify(r);
  assert.equal(text.includes(deps.command), true, `the record names the failed command ${deps.command}`);
  assert.equal(/does-not-exist|missing-local-1017|ENOENT|Could not/i.test(JSON.stringify(r.evidence)), true, 'an excerpt of the install\'s output is kept');
  assert.equal(text.includes('\u001b['), false, 'no terminal colour codes');
  assert.equal(JSON.stringify(r.evidence).length <= 4096, true, 'the excerpt is bounded');
  assert.match(JSON.stringify(r.actions), /onboarding:install-deps/, 'the action is the existing install retry');
  assertNoPassword(all);
});

test('#1017 an install retry that fails again opens no second record, and one that works closes it', { timeout: 240000 }, async (t) => {
  const { dirs, ob, id } = await importedWithDeps(t);
  const records = await watch(t, dirs);
  assert.equal((await ob.installDeps(id)).deps.status, 'failed');
  assert.equal((await ob.installDeps(id)).deps.status, 'failed');
  const failed = failuresNamed(await records.settle(), INSTALL.name);
  assert.equal(failed.length, 1, `a failed retry opens no second record, got ${failed.length}`);
  const p = projects.readProject(dirs.projects, id);
  // the owner fixes the project: the broken dependency is gone
  fs.writeFileSync(path.join(p.folder, 'package.json'), JSON.stringify({ name: 'shop-1017', version: '1.0.0', private: true }));
  assert.equal((await ob.installDeps(id)).deps.status, 'installed');
  assert.equal(await records.state(failed[0]), 'resolved', 'the successful install closed the record');
  assertNoPassword(await records.settle());
});
