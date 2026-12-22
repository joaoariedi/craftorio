// #1013 / #1017 internals (review round 1): the edges the acceptance tests do not reach.
// - a worker replaced after its `error` (a new call started the next one) never fails the next worker's calls
//   with its late `exit`, and records nothing more;
// - a process listing that prints a line and then exits with an error is recorded too;
// - a CLI turn whose command is not in PATH (rejected before any spawn) is recorded with the run's id;
// - an install that works after a restart (the saved state said failed) closes the record by its subject;
// - removing a project forgets its open install failure, and the next import under the same id records again.
// Records are read only through connectHub (packages/engine/test/helpers/failure-injection.js). No network, no model.

const test = require('node:test');
const assert = require('node:assert/strict');
const workerThreads = require('worker_threads');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { collect, disconnect, drain } = require('../helpers/failure-injection');

const ENGINE = path.join(__dirname, '..', '..');
const WORKER_CLIENT = path.join(ENGINE, 'domains', 'machine', 'worker-client.js');
const POSIX = process.platform !== 'win32';

const failures = (records) => records.filter((r) => r.kind === 'failure');
const occurrences = (records) => failures(records).reduce((sum, r) => sum + r.count, 0);

function tempDir(t, prefix) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}

function setEnv(t, values) {
  const before = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(values)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  t.after(() => { for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
}

const settled = (promise) => promise.then((value) => ({ ok: true, value }), (value) => ({ ok: false, value }));

test('#1013 a worker replaced after its error does not fail the next worker\'s calls with its late exit', async (t) => {
  t.after(disconnect);
  const started = [];
  class FakeWorker extends EventEmitter {
    constructor() { super(); started.push(this); }
    postMessage() {}
    ref() {}
    unref() {}
  }
  const original = workerThreads.Worker;
  const saved = require.cache[WORKER_CLIENT];
  delete require.cache[WORKER_CLIENT];
  workerThreads.Worker = FakeWorker;
  let workerClient;
  try { ({ workerClient } = require(WORKER_CLIENT)); } finally {
    workerThreads.Worker = original;
    if (saved) require.cache[WORKER_CLIENT] = saved; else delete require.cache[WORKER_CLIENT];
  }
  await drain();
  const hub = collect();
  const call = workerClient('unused.js');
  const first = settled(call({ n: 1 }));
  started[0].emit('error', new Error('worker A broke'));
  assert.equal((await first).ok, false);
  const second = call({ n: 2 }); // starts worker B
  assert.equal(started.length, 2);
  started[0].emit('exit', 1); // A's late exit
  started[1].emit('message', { id: 2, result: 'from B' });
  assert.equal(await second, 'from B', 'B\'s call is answered by B');
  const records = await hub.settle();
  assert.equal(occurrences(records), 1, 'only A\'s error is recorded');
});

test('#1013 a process listing that prints a line and then exits with an error is recorded', { skip: !POSIX && 'ps is the POSIX listing' }, async (t) => {
  t.after(disconnect);
  const { processTreeCommands } = require(path.join(ENGINE, 'engine', 'processes.js'));
  const dir = tempDir(t, 'failure-1013-partial-ps-');
  const ps = path.join(dir, 'ps');
  fs.writeFileSync(ps, '#!/bin/sh\necho "not a process line"\nexit 3\n');
  fs.chmodSync(ps, 0o755);
  await drain();
  const hub = collect();
  setEnv(t, { PATH: dir });
  await processTreeCommands(process.pid);
  const records = await hub.settle();
  assert.deepEqual(failures(records).map((r) => r.name), ['platform.subprocess.failed']);
});

test('#1013 a CLI turn whose command is not in PATH is recorded with the run\'s id', async (t) => {
  t.after(disconnect);
  setEnv(t, { CRAFTORIO_SIMULATION_ONLY: undefined });
  const providers = require(path.join(ENGINE, 'engine', 'providers.js'));
  const dir = tempDir(t, 'failure-1013-nocmd-');
  await drain();
  const hub = collect();
  const got = await settled(providers.runTurn({
    provider: { type: 'claude-code', command: 'no-such-cli-1013', args: [] },
    model: 'stub', prompt: 'hello', cwd: dir, timeoutMs: 5000, attempt: 1, render: (s) => s, onItem: () => {}, runId: 'run-1013-nocmd', projectId: 'shop',
  }));
  assert.equal(got.ok, false);
  assert.match(String(got.value?.message), /not found in PATH/);
  const records = await hub.settle();
  assert.equal(failures(records)[0].scope.projectId, 'shop');
  assert.deepEqual(failures(records).map((r) => [r.name, r.scope.runId]), [['provider.turn.failed', 'run-1013-nocmd']]);
});

test('#1017 an install that works after a restart closes the record; a removal forgets it for the next import', async (t) => {
  t.after(disconnect);
  const installs = require(path.join(ENGINE, 'service', 'project-onboarding-install-failures.js'));
  const dir = tempDir(t, 'failure-1017-install-');
  const failed = { code: 1, output: 'npm ERR! failed' };
  await drain();
  const hub = collect();
  // a success with the saved state failed (this process never opened the record) still closes it by its subject
  installs.noteInstall(dir, { id: 'shop', createdAt: 'a' }, 'project-import:shop', { code: 0 }, 'npm ci', '', { wasFailed: true });
  // a removal forgets the open failure: the same id imported again records its own failure
  installs.noteInstall(dir, { id: 'cart', createdAt: 'a' }, 'project-import:cart', failed, 'npm ci', 'npm ci exited with code 1');
  installs.forgetInstall(dir, 'cart');
  installs.noteInstall(dir, { id: 'cart', createdAt: 'a' }, 'project-import:cart', failed, 'npm ci', 'npm ci exited with code 1');
  // another import under the same id is another record, even without the removal's forget
  installs.noteInstall(dir, { id: 'cart', createdAt: 'b' }, 'project-import:cart', failed, 'npm ci', 'npm ci exited with code 1');
  // an install that ends after its project was removed (or imported again) records nothing
  installs.noteInstall(dir, { id: 'gone', createdAt: 'a' }, 'project-import:gone', failed, 'npm ci', 'x', { current: null });
  installs.noteInstall(dir, { id: 'gone', createdAt: 'a' }, 'project-import:gone', failed, 'npm ci', 'x', { current: { createdAt: 'b' } });
  const names = (await hub.settle()).map((r) => r.name);
  assert.equal(names.filter((n) => n === 'project.install.completed').length, 1, `the success closed by subject: ${JSON.stringify(names)}`);
  assert.equal(names.filter((n) => n === 'project.install.failed').length, 3, `each import's failure recorded: ${JSON.stringify(names)}`);
});

// review round 4: the run's id must survive the real event hub, which keeps a record's scope only in a project's
// folder (a record with no project is stored with no scope)
test('#1013 a failed CLI turn of a run in a project is stored by the real hub with its run and project', { timeout: 60000 }, async (t) => {
  t.after(disconnect);
  setEnv(t, { CRAFTORIO_SIMULATION_ONLY: undefined });
  const providers = require(path.join(ENGINE, 'engine', 'providers.js'));
  const dir = tempDir(t, 'failure-1013-hub-');
  const cli = path.join(dir, 'stub-cli.js');
  fs.writeFileSync(cli, "process.stdin.resume();\nprocess.stdin.on('end', () => { process.stderr.write('stub refused the turn'); process.exit(3); });\n");
  await drain();
  const seen = collect();
  const got = await settled(providers.runTurn({
    provider: { type: 'claude-code', command: process.execPath, args: [cli] },
    model: 'stub', prompt: 'hello', cwd: dir, timeoutMs: 20000, attempt: 1, render: (s) => s, onItem: () => {}, runId: 'run-1013-hub', projectId: 'shop',
  }));
  assert.equal(got.ok, false);
  const [record] = failures(await seen.settle());
  assert.equal(record?.name, 'provider.turn.failed');
  const { createEventHub } = require(path.join(ENGINE, 'domains', 'events'));
  const home = path.join(dir, 'home');
  fs.mkdirSync(path.join(home, 'ws'), { recursive: true });
  const hub = createEventHub({ root: path.join(home, 'ws'), home, log: () => {} });
  hub.receive(record);
  await hub.flush();
  const stored = (await hub.readProject('shop')).records.find((r) => r.id === record.id);
  assert.equal(stored?.scope.runId, 'run-1013-hub', 'the stored record points to the run');
  assert.equal(stored?.scope.projectId, 'shop');
  assert.equal((await hub.readGlobal()).records.some((r) => r.id === record.id), false, 'not in the global folder');
});

// the run's id and project reach the CLI turn: providers.runTurn (the system boundary) is replaced in a run that is
// not simulated, so no CLI and no model is called
test('#1013 a run hands its id and project to each CLI turn', { timeout: 60000 }, async (t) => {
  require(path.join(ENGINE, 'domains', 'run')).useRunComposition();
  const providers = require(path.join(ENGINE, 'engine', 'providers.js'));
  const { WorkflowRun } = require(path.join(ENGINE, 'engine', 'workflow.js'));
  const dir = tempDir(t, 'failure-1013-run-');
  const file = path.join(dir, 'wf.yaml');
  fs.writeFileSync(file, [
    'apiVersion: craftorio/v1',
    'kind: Workflow',
    'metadata: { name: turn-run-id-1013 }',
    'providers:',
    '  claude: { type: claude-code, command: node, args: [] }',
    'agents:',
    '  a: { provider: claude, model: claude-haiku-5-5, session: ephemeral }',
    'steps:',
    '  - { id: first, agent: a, prompt: "do first" }',
    '',
  ].join('\n'));
  const calls = [];
  t.mock.method(providers, 'runTurn', async (o) => {
    calls.push({ runId: o.runId, projectId: o.projectId });
    return { text: 'done', usage: { input: 1, output: 1, cache_read: 0, cache_write: 0, reasoning: 0 }, costUsd: 0, providerSessionId: 'cli-1', exitCode: 0 };
  });
  const run = new WorkflowRun({ file, inputs: {}, mock: false, runsDir: path.join(dir, 'runs'), skillsDirs: [], projectId: 'shop' });
  const finished = [];
  run.on('event', (ev) => { if (ev.type === 'workflow.finished') finished.push(ev); });
  await run.start();
  assert.equal(finished[0]?.status, 'success', finished[0]?.error);
  assert.deepEqual(calls, [{ runId: run.runId, projectId: 'shop' }]);
  assert.equal(typeof run.runId === 'string' && run.runId.length > 0, true);
});
