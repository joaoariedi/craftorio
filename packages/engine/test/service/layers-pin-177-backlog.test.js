// #177: characterization tests pinned before the middle and feature modules lose the upward requires that
// layers-pin-177-channels.test.js does not reach yet: project/local/discovery → backlog (the local backlog,
// the base health, the push of local work), project → checks (repo-performance), oracle → night (the Night
// watch). They go through the engine server over HTTP (test/service/contract/harness.js, simulation only,
// a scratch workspace) on a plain folder (no git), a seam above every file the refactor moves, and describe
// what a client sees today.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startEngine, callChannel } = require('./contract/harness');
// The limit of a fresh workspace is the machine profile's (#367, auto: threads and total memory): 3 on a
// 20-thread, 23 GB machine, 1 on a 4-vCPU CI runner (#563). The engine runs on this machine, so it reads the same.
const { readMachine, resolveLimits } = require('../../domains/machine/machine-profile');

const SLOTS_MAX = resolveLimits({ machineProfile: { mode: 'auto' } }, readMachine()).concurrentRuns;

const LIMIT = { timeout: 120000 };
let engine = null;
const folders = [];

async function answer(channel, arg) {
  const res = await callChannel(engine.url, engine.token, channel, arg);
  return { status: res.status, result: res.body.result, error: res.body.error };
}

async function call(channel, arg) {
  const res = await answer(channel, arg);
  assert.equal(res.status, 200, `${channel} answered ${res.status}: ${String(res.error).slice(0, 300)}`);
  return res.result;
}

function folder(prefix, files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  folders.push(dir);
  return dir;
}

// creates each project once (the tests may run in any order)
const created = new Map();
function project(id, name) {
  if (!created.has(id)) created.set(id, call('projects:create', { name, folder: folder(`pin-177b-${id}-`, { 'package.json': '{"name":"x"}' }) }));
  return created.get(id);
}

// what an issue shows, without its timestamps
const shown = (issues) => issues.map((i) => ({
  number: i.number, title: i.title, state: i.state, labels: i.labels, local: i.local, url: i.url, body: i.body, column: i.column,
}));

test.before(async () => {
  engine = await startEngine();
}, LIMIT);

test.after(async () => {
  if (engine) await engine.stop();
  for (const dir of folders) fs.rmSync(dir, { recursive: true, force: true });
});

test('#177 backlog:get of a plain folder: a local, empty backlog with no base failures and no base check', LIMIT, async () => {
  await project('fresh', 'Fresh');
  const b = await call('backlog:get', { projectId: 'fresh' });
  assert.equal(b.projectId, 'fresh');
  assert.equal(b.local, true);
  assert.equal(b.platform, null);
  assert.equal(b.repo, null);
  assert.deepEqual(b.issues, []);
  assert.deepEqual(b.epics, []);
  assert.deepEqual(b.baseFailures, []);
  assert.equal(b.baseCheck, null);
  assert.equal(b.conflictMap, null);
  assert.deepEqual(b.releases, { releases: [] });
  assert.equal(b.roadmap.state, 'planned');
  assert.deepEqual(b.roadmap.stages, []);
  assert.deepEqual(b.slots, { used: 0, max: SLOTS_MAX, waiting: 0, onCi: 0 });
  assert.equal(await call('baseCheck:state', { projectId: 'fresh' }), null);
});

test('#177 the local backlog numbers, renames and closes its issues, newest first, a closed one done', LIMIT, async () => {
  await project('local', 'Local');
  const one = await call('backlog:create-issue', { projectId: 'local', title: 'First ünïcode', body: 'b', labels: ['bug'] });
  assert.deepEqual(shown(one.issues), [
    { number: 1, title: 'First ünïcode', state: 'open', labels: [{ name: 'bug', color: null }], local: true, url: null, body: 'b', column: 'todo' },
  ]);
  assert.deepEqual(one.issues[0].tasks, { done: 0, total: 0 });
  assert.deepEqual(one.issues[0].runs, []);
  await call('backlog:create-issue', { projectId: 'local', title: 'Second' });
  const renamed = await call('backlog:update-issue', { projectId: 'local', number: 2, title: 'Second, renamed' });
  assert.deepEqual(renamed.issues.map((i) => [i.number, i.title]), [[2, 'Second, renamed'], [1, 'First ünïcode']]);
  const closed = await call('backlog:close-issue', { projectId: 'local', number: 1 });
  assert.deepEqual(closed.issues.map((i) => [i.number, i.state, i.column]), [[1, 'closed', 'done'], [2, 'open', 'todo']]);
  assert.equal(typeof closed.issues[0].closedAt, 'string');
  const again = await call('backlog:get', { projectId: 'local' });
  assert.deepEqual(shown(again.issues), shown(closed.issues));
});

test('#177 a plain folder has no local work to push: backlog:local answers no local state, the push is refused', LIMIT, async () => {
  const p = await project('push', 'Push');
  const local = await call('backlog:local', { projectId: 'push' });
  assert.equal(local.local, null);
  assert.equal(local.backlog.projectId, 'push');
  assert.equal(local.backlog.local, true);
  assert.deepEqual(await call('backlog:unpushed'), []);
  const push = await answer('backlog:push', { projectId: 'push' });
  assert.equal(push.status, 500);
  assert.equal(push.error, `The folder of Push is not a git repository: ${p.folder}.`);
});

test('#177 analytics:performance lists a plain folder with its reason and counts nothing', LIMIT, async () => {
  const p = await project('perf', 'Perf');
  const perf = await call('analytics:performance', { projectId: 'perf' });
  assert.equal(perf.empty, true);
  assert.equal(perf.runs, 0);
  assert.equal(perf.runsWithCommits, 0);
  assert.equal(perf.costUsd, 0);
  assert.equal(perf.topFile, null);
  assert.equal(perf.filesOverLimit, 0);
  assert.equal(perf.sharedLimit, 0.2);
  assert.deepEqual(perf.files, []);
  assert.deepEqual(perf.conflicts, []);
  assert.equal(perf.compare, null);
  assert.deepEqual(perf.project, { id: 'perf', name: 'Perf', folder: p.folder, isGit: false });
  assert.deepEqual(perf.projects.find((x) => x.id === 'perf'), {
    id: 'perf', name: 'Perf', folder: p.folder, isGit: false, reason: 'Its folder is not a git repository: no commits to count.',
  });
});

test('#177 projects:manifest: none without .craftorio/project.yaml, an invalid workflows entry reported', LIMIT, async () => {
  assert.equal(await call('projects:manifest', { folder: folder('pin-177b-noman-') }), null);
  const bad = folder('pin-177b-man-', { '.craftorio/project.yaml': 'workflows:\n  - feature.yaml\n' });
  const error = '.craftorio/project.yaml: workflows[0]: an entry is { name, file?, category?, description? }.';
  assert.deepEqual(await call('projects:manifest', { folder: bad }), {
    workflows: [], default: null, kinds: {}, errors: [error], problems: [{ text: error }],
  });
});

test('#177 the Night watch through the oracle: off at first, refused without an end time, on until it, then off', LIMIT, async () => {
  const state = await call('oracle:state');
  assert.deepEqual(state.nightWatch, { on: false, until: null, startedAt: null, by: null, active: false, selfHealing: false });
  assert.deepEqual(state.today.limitUsd, 20);
  const refused = await answer('oracle:nightWatch', { on: true });
  assert.equal(refused.status, 500);
  assert.equal(refused.error, 'The Night watch needs an end time.');
  const until = new Date(Date.now() + 2 * 3600e3).toISOString();
  try {
    const on = await call('oracle:nightWatch', { on: true, until });
    assert.equal(on.nightWatch.on, true);
    assert.equal(on.nightWatch.active, true);
    assert.equal(on.nightWatch.until, until);
    const night = await call('nightwatch:state');
    assert.equal(night.watch.on, true);
    assert.equal(night.watch.active, true);
    assert.equal(night.watch.until, until);
  } finally {
    const off = await call('oracle:nightWatch', { on: false });
    assert.equal(off.nightWatch.on, false);
    assert.equal(off.nightWatch.active, false);
    assert.equal(off.nightWatch.until, null);
  }
  const night = await call('nightwatch:state');
  assert.equal(night.watch.active, false);
  assert.deepEqual(night.permissions.catalog.filter((p) => p.default).map((p) => p.id).includes('retry'), true);
  assert.equal(night.permissions.catalog.find((p) => p.id === 'skip').default, false);
});
