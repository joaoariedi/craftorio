// #179: characterization tests pinned before the `run` and `service` modules are split by feature (run kernel vs
// steps vs supervisor; the service's areas and channels grouped by feature, with a partial composition for tests).
// They go through the engine server over HTTP (the craftorio-engine bin on a scratch workspace, simulation only:
// test/service/contract/harness.js), above every file the split moves and above the service's composition, and
// describe what a client sees today from each area group of a fresh workspace:
// - runs: runs:active, runs:slots, runs:queue, runs:list, gates:interrupted, projects:runs;
// - supervisor: supervisor:chatHistory, supervisor:tools;
// - projects, backlog and roadmap: backlog:get, backlog:state, backlog:progress, discovery:list, docs:list;
// - settings and workspace: settings:get, index:status, notifications:list, workflows:list, workflows:pipelines;
// - the fronts: oracle:state, phonegates:state, localPreview:list;
// - the server's answers to an unknown channel and to invalid arguments.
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

async function call(channel, arg) {
  const res = await callChannel(engine.url, engine.token, channel, arg);
  assert.equal(res.status, 200, `${channel} answered ${res.status}: ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body.result;
}

// creates the project once (the tests may run in any order)
let created = null;
function nodeProject() {
  if (!created) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pin-179-'));
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'x', scripts: { test: 'node --test' } }));
    folders.push(dir);
    created = call('projects:create', { name: 'Pin', folder: dir });
  }
  return created;
}

test.before(async () => {
  engine = await startEngine();
}, LIMIT);

test.after(async () => {
  if (engine) await engine.stop();
  for (const dir of folders) fs.rmSync(dir, { recursive: true, force: true });
});

const EMPTY_LIST = { total: 0, nextOffset: 0, hasMore: false, counts: { all: 0, running: 0, success: 0, failed: 0 }, hiddenSim: 0, workflows: [], runs: [] };

// --- runs ---

test('#179 a fresh workspace has no active run, the free slot count of the machine profile and an empty queue', LIMIT, async () => {
  assert.deepEqual(await call('runs:active', null), []);
  assert.deepEqual(await call('runs:slots', {}), { used: 0, max: SLOTS_MAX, waiting: 0, onCi: 0 });
  assert.deepEqual(await call('runs:queue', {}), { queued: [], waiting: [], documents: [] });
  assert.deepEqual(await call('gates:interrupted', null), []);
});

test('#179 runs:list of a fresh workspace: no runs, zero counts', LIMIT, async () => {
  assert.deepEqual(await call('runs:list', {}), EMPTY_LIST);
});

test('#179 runs:list refuses a number instead of its options (HTTP 400)', LIMIT, async () => {
  const res = await callChannel(engine.url, engine.token, 'runs:list', 5);
  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'Invalid argument: expected an object with opts, got number.');
});

test('#179 projects:runs of a fresh project: the project and an empty run list', LIMIT, async () => {
  const p = await nodeProject();
  const res = await call('projects:runs', { id: p.id });
  assert.equal(res.project.id, 'pin');
  assert.equal(res.project.status, 'ready');
  assert.equal(res.local, null);
  assert.deepEqual(Object.keys(res).sort(), ['project', 'local', ...Object.keys(EMPTY_LIST)].sort());
  for (const [key, value] of Object.entries(EMPTY_LIST)) assert.deepEqual(res[key], value, key);
});

// --- supervisor ---

test('#179 supervisor:chatHistory of a fresh workspace is empty', LIMIT, async () => {
  assert.deepEqual(await call('supervisor:chatHistory', null), []);
});

test('#179 supervisor:tools starts with the workflow and run readers, each with a description', LIMIT, async () => {
  const tools = await call('supervisor:tools', null);
  assert.deepEqual(tools.slice(0, 5).map((t) => t.name), ['list_workflows', 'read_workflow', 'list_projects', 'list_runs', 'run_report']);
  for (const t of tools) assert.equal(typeof t.description === 'string' && t.description.length > 0, true, t.name);
});

// --- projects, backlog and roadmap ---

test('#179 backlog:get of a fresh local project: no issues, a planned roadmap, 3 slots', LIMIT, async () => {
  const p = await nodeProject();
  const b = await call('backlog:get', { projectId: p.id });
  assert.equal(b.projectId, 'pin');
  assert.equal(b.platform, null);
  assert.equal(b.repo, null);
  assert.equal(b.local, true);
  assert.equal(b.syncedAt, null);
  assert.deepEqual(b.issues, []);
  assert.deepEqual(b.epics, []);
  assert.equal(b.roadmap.state, 'planned');
  assert.deepEqual(b.roadmap.stages, []);
  assert.equal(b.refresh.interval, 24);
  assert.equal(b.refresh.lastRun, null);
  assert.equal(b.refresh.due, false);
  assert.equal(b.autoEpic, false);
  assert.deepEqual(b.releases, { releases: [] });
  assert.equal(b.conflictMap, null);
  assert.deepEqual(b.baseFailures, []);
  assert.equal(b.baseCheck, null);
  assert.deepEqual(b.slots, { used: 0, max: SLOTS_MAX, waiting: 0, onCi: 0 });
});

test('#179 backlog:state is the light state; backlog:progress is null without a sync', LIMIT, async () => {
  const p = await nodeProject();
  const s = await call('backlog:state', { projectId: p.id });
  assert.deepEqual(Object.keys(s).sort(), ['baseCheck', 'projectId', 'refresh', 'roadmap']);
  assert.equal(s.roadmap.state, 'planned');
  assert.equal(s.baseCheck, null);
  assert.equal(await call('backlog:progress', { projectId: p.id }), null);
});

test('#179 discovery:list and docs:list of a fresh project are empty', LIMIT, async () => {
  const p = await nodeProject();
  assert.deepEqual(await call('discovery:list', { projectId: p.id }), []);
  assert.deepEqual(await call('docs:list', { projectId: p.id }), []);
});

// --- settings and workspace ---

test('#179 settings:get of a fresh workspace gives the defaults', LIMIT, async () => {
  const s = await call('settings:get', null);
  assert.equal(s.simulationMode, false);
  assert.equal(s.developerMode, false);
  assert.equal(s.openRunOnStart, true);
  assert.equal(s.confirmStop, true);
  assert.equal(s.notificationRetentionDays, 30);
  assert.deepEqual(s.phoneGates, { enabled: false, port: 7400, publicUrl: '' });
  assert.equal(s.backlogPlatform, 'github');
  assert.equal(s.backlogRefreshHours, 24);
  assert.deepEqual(s.concurrentRuns, { enabled: true, max: 2, perProject: null, countSimulations: false, documents: 20 });
  assert.deepEqual(s.memoryGuard, { enabled: false, limitPercent: 25, floorPercent: 10 });
});

test('#179 index:status: the index is open in the workspace, with no runs', LIMIT, async () => {
  const [st, ws] = [await call('index:status', null), await call('workspace:get')];
  assert.deepEqual(st, { path: ws.index, open: true, error: null, runs: 0 });
});

test('#179 notifications:list of a fresh workspace is empty', LIMIT, async () => {
  assert.deepEqual(await call('notifications:list', {}), { items: [], unread: 0 });
});

test('#179 workflows:list gives the bundled workflows, write-doc and feature among them, trusted defaults', LIMIT, async () => {
  const list = await call('workflows:list', null);
  const files = list.map((w) => w.file);
  assert.equal(files[0], 'analyze-project.yaml');
  for (const f of ['write-doc.yaml', 'feature.yaml', 'fix.yaml']) assert.equal(files.includes(f), true, f);
  const doc = list.find((w) => w.file === 'write-doc.yaml');
  assert.equal(doc.origin, 'default');
  assert.equal(doc.trusted, true);
  assert.equal(doc.updateAvailable, false);
});

test('#179 workflows:pipelines starts with Enrich → Issue: write-doc, then feature in local mode', LIMIT, async () => {
  const [first] = await call('workflows:pipelines', null);
  assert.equal(first.file, 'enrich-issue.yaml');
  assert.equal(first.name, 'Enrich → Issue');
  assert.deepEqual(first.stages.map((s) => [s.workflow, s.on]), [['write-doc.yaml', 'success'], ['feature.yaml', 'success']]);
  assert.deepEqual(first.stages[1].map, { task: 'document', issues: 'issue' });
});

// --- the fronts ---

test('#179 oracle:state of a fresh workspace: idle, no session, the day\'s 20 USD limit, the watch off', LIMIT, async () => {
  const o = await call('oracle:state', null);
  assert.equal(o.busy, false);
  assert.equal(o.sessionId, null);
  assert.equal(o.paused, false);
  assert.equal(o.contextTokens, 0);
  assert.equal(o.compactAtTokens, 150000);
  assert.equal(o.today.spentUsd, 0);
  assert.equal(o.today.limitUsd, 20);
  assert.deepEqual(o.nightWatch, { on: false, until: null, startedAt: null, by: null, active: false, selfHealing: false });
});

test('#179 phonegates:state is off and localPreview:list is empty on a fresh workspace', LIMIT, async () => {
  assert.deepEqual(await call('phonegates:state', null), { enabled: false, running: false, port: 7400, url: null, publicUrl: null, devices: [] });
  assert.deepEqual(await call('localPreview:list', null), []);
});

// --- the server ---

test('#179 an unknown channel answers HTTP 404', LIMIT, async () => {
  const res = await callChannel(engine.url, engine.token, 'no:such', null);
  assert.equal(res.status, 404);
  assert.equal(res.body.error, 'Unknown channel: no:such');
});
