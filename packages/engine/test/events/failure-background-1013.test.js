// #1013 acceptance: failures away from any request leave one record (R15), the caller gets the same result and
// error object (R17), a failure that also ends a run is one occurrence pointing to it (R18), proved by injected
// failures with no network and no model (R28). The boundaries, through their public seams:
// - a worker thread: workerClient(file)(message) (packages/engine/domains/machine/worker-client.js);
// - the process listing: processTreeCommands(pid) (packages/engine/engine/processes.js, `ps` on POSIX);
// - a provider CLI turn: runTurn(opts) (packages/engine/engine/providers.js) on a stub command (node + a script
//   of this file's), never a model; opts.runId (new) is the run the turn belongs to;
// - periodic work: timedAs(what, fn) / named(what, fn) (packages/engine/engine/blocking.js).
// The seven R28 cases need the very value thrown, so at the system's edge the OS boundary is replaced: the
// Worker class (worker_threads), execFile and spawn (child_process), loaded into a fresh copy of the module.
// The other tests use a real thread, a real `ps` on a PATH of the test's own, and a real child process.
// Records are read only through connectHub (packages/engine/test/helpers/failure-injection.js).
// Assumptions: a value with no readable message (R28 unknown_error) may be recorded under the boundary's name or
// as shared.unclassified.failed; a timer's record has a `.failed` name of the boundary's choosing.
const test = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('child_process');
const workerThreads = require('worker_threads');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { PassThrough, Writable } = require('stream');
const EventRecord = require('@craftorio/shared/event-record');
const {
  INNER, R28_CASES, SECRET, collect, disconnect, drain, runCase, sameValue, until,
} = require('../helpers/failure-injection');

const ENGINE = path.join(__dirname, '..', '..');
const FILES = {
  worker: path.join(ENGINE, 'domains', 'machine', 'worker-client.js'),
  processes: path.join(ENGINE, 'engine', 'processes.js'),
  providers: path.join(ENGINE, 'engine', 'providers.js'),
  shell: path.join(ENGINE, 'domains', 'machine', 'shell.js'),
  blocking: path.join(ENGINE, 'engine', 'blocking.js'),
  turns: path.join(ENGINE, 'engine', 'run', 'turns.js'),
};

const WORKER = { name: 'platform.worker.failed', module: 'platform' };
const SUBPROCESS = { name: 'platform.subprocess.failed', module: 'platform' };
const TURN = { name: 'provider.turn.failed', module: 'providers' };
const UNCLASSIFIED = { name: 'shared.unclassified.failed', module: 'shared' };
const POSIX = process.platform !== 'win32';

const failures = (records) => records.filter((r) => r.kind === 'failure');
const occurrences = (records) => failures(records).reduce((sum, r) => sum + r.count, 0);
const names = (records) => failures(records).map((r) => [r.name, r.module]);

// what a hub received for one R28 case at `boundary` (null: any `.failed` name, the timers)
function assertRecords(kase, records, boundary) {
  if (kase.hub === 'throws') {
    assert.equal(occurrences(records) <= 1, true, 'never recorded twice');
    return;
  }
  assert.equal(occurrences(records), 1, `one occurrence, got ${JSON.stringify(names(records))}`);
  const [[name, module]] = names(records);
  if (kase.inner) assert.deepEqual([name, module], [INNER.name, INNER.module]);
  else if (!boundary) assert.match(name, /\.failed$/);
  else if (kase.named) assert.deepEqual([name, module], [boundary.name, boundary.module]);
  else assert.equal([boundary.name, UNCLASSIFIED.name].includes(name), true, `the boundary's name or unclassified, got ${name}`);
  if (kase.id === 'secret_in_error') assert.equal(JSON.stringify(records).includes(SECRET), false, 'the secret is in no record');
}

// a fresh copy of `file` (and of `fresh`, the modules it reaches the boundary through) loaded while
// target[key] is `value`; the cache is put back afterwards, so the rest of the file gets the real modules
function loadStubbed(target, key, value, fresh) {
  const saved = fresh.map((f) => [f, require.cache[f]]);
  for (const f of fresh) delete require.cache[f];
  const original = target[key];
  target[key] = value;
  try {
    return require(fresh[fresh.length - 1]);
  } finally {
    target[key] = original;
    for (const [f, m] of saved) { if (m) require.cache[f] = m; else delete require.cache[f]; }
  }
}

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
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });

// ---- workers ---------------------------------------------------------------------------------------------

// the Worker class at the edge: each one started is kept in `started`; the test emits its events
function fakeWorkers() {
  const started = [];
  class FakeWorker extends EventEmitter {
    constructor() { super(); started.push(this); }
    postMessage() {}
    ref() {}
    unref() {}
    terminate() { return Promise.resolve(0); }
  }
  return { FakeWorker, started };
}

test('#1013 a worker: each R28 case on its error event leaves one record, every pending call gets the same error', async (t) => {
  t.after(disconnect);
  for (const kase of R28_CASES) {
    await t.test(kase.title, async () => {
      const { FakeWorker, started } = fakeWorkers();
      const { workerClient } = loadStubbed(workerThreads, 'Worker', FakeWorker, [FILES.worker]);
      const call = workerClient('/no/such/worker.js');
      const { error, outcome, records } = await runCase(kase, async (thrown) => {
        const calls = [settled(call({ op: 'a' })), settled(call({ op: 'b' })), settled(call({ op: 'c' }))];
        started[0].emit('error', thrown);
        return Promise.all(calls);
      });
      assert.equal(started.length, 1, 'one worker for the three calls');
      assert.deepEqual(outcome.map((o) => o.ok), [false, false, false]);
      assert.equal(outcome.every((o) => sameValue(o.value, error)), true, 'each pending call rejects with the same value');
      assertRecords(kase, records, WORKER);
    });
  }
});

// a real worker thread: `wait` is never answered, `exit` stops the thread, `fail` answers an error,
// `ok` answers and `quit` answers then stops the thread on its own (an idle stop)
function realWorker(t) {
  const dir = tempDir(t, 'failure-1013-worker-');
  const file = path.join(dir, 'worker.js');
  fs.writeFileSync(file, [
    "const { parentPort } = require('worker_threads');",
    'parentPort.on(\'message\', ({ id, op }) => {',
    "  if (op === 'wait') return;",
    "  if (op === 'exit') process.exit(1);",
    "  if (op === 'fail') { parentPort.postMessage({ id, error: 'the work failed' }); return; }",
    "  parentPort.postMessage({ id, result: 'done' });",
    "  if (op === 'quit') setTimeout(() => process.exit(0), 20);",
    '});',
    '',
  ].join('\n'));
  return require(FILES.worker).workerClient(file);
}

test('#1013 a worker that stops while two calls wait leaves one platform.worker.failed record', async (t) => {
  t.after(disconnect);
  await drain();
  const hub = collect();
  const call = realWorker(t);
  const waiting = settled(call({ op: 'wait' }));
  const stopping = settled(call({ op: 'exit' }));
  const [a, b] = await Promise.all([waiting, stopping]);
  assert.deepEqual([a.ok, b.ok], [false, false]);
  assert.equal(sameValue(a.value, b.value), true, 'both calls reject with the same error object');
  assert.equal(a.value.message, 'The worker thread stopped.');
  assert.equal(a.value.answered, undefined);
  const records = await hub.settle();
  assert.equal(occurrences(records), 1, `one record for the worker, got ${JSON.stringify(names(records))}`);
  assert.deepEqual(names(records), [[WORKER.name, WORKER.module]]);
});

test('#1013 an idle worker that stops and a call the work itself failed leave no record', async (t) => {
  t.after(disconnect);
  await drain();
  const hub = collect();
  const call = realWorker(t);
  const failed = await settled(call({ op: 'fail' }));
  assert.equal(failed.ok, false);
  assert.equal(failed.value.answered, true, 'the work failed, not the worker');
  assert.equal(failed.value.message, 'the work failed');
  assert.deepEqual(await call({ op: 'quit' }), 'done');
  await pause(300); // the thread stops by itself with nothing waiting
  assert.deepEqual(await call({ op: 'ok' }), 'done', 'a new worker answers the next call');
  const records = await hub.settle();
  assert.deepEqual(names(records), []);
});

// ---- the process listing ---------------------------------------------------------------------------------

test('#1013 the process listing: each R28 case from execFile leaves one record and the listing answers as today', { skip: !POSIX && 'ps is the POSIX listing' }, async (t) => {
  t.after(disconnect);
  for (const kase of R28_CASES) {
    await t.test(kase.title, async () => {
      let ran = 0;
      const execFile = (cmd, args, opts, cb) => {
        ran += 1;
        const done = typeof opts === 'function' ? opts : cb;
        setImmediate(() => done(current, '', ''));
        return new EventEmitter();
      };
      let current = null;
      const { processTreeCommands } = loadStubbed(childProcess, 'execFile', execFile, [FILES.processes]);
      const { outcome, records } = await runCase(kase, async (thrown) => {
        current = thrown;
        return processTreeCommands(process.pid);
      });
      assert.equal(ran >= 1, true, 'the listing ran its command');
      assert.deepEqual(outcome, [], 'a failed listing still answers no process');
      assertRecords(kase, records, SUBPROCESS);
    });
  }
});

// a PATH with only a `ps` of the test's own: `exit` exits 3, `missing` has no ps at all (a spawn error)
function pathWithPs(t, kind) {
  const dir = tempDir(t, 'failure-1013-ps-');
  if (kind === 'exit') {
    const ps = path.join(dir, 'ps');
    fs.writeFileSync(ps, '#!/bin/sh\necho "ps: refused" >&2\nexit 3\n');
    fs.chmodSync(ps, 0o755);
  }
  setEnv(t, { PATH: dir });
}

for (const kind of ['exit', 'missing']) {
  test(`#1013 a real process listing whose command ${kind === 'exit' ? 'exits with an error' : 'cannot start'} leaves one platform.subprocess.failed record`, { skip: !POSIX && 'ps is the POSIX listing' }, async (t) => {
    t.after(disconnect);
    const { processTreeCommands } = require(FILES.processes);
    await drain();
    const hub = collect();
    pathWithPs(t, kind);
    const answer = await processTreeCommands(process.pid);
    assert.deepEqual(answer, []);
    const records = await hub.settle();
    assert.equal(occurrences(records), 1, `one record, got ${JSON.stringify(names(records))}`);
    assert.deepEqual(names(records), [[SUBPROCESS.name, SUBPROCESS.module]]);
  });
}

// ---- the provider CLI turn -------------------------------------------------------------------------------

// a stand-in for a CLI: `exit` (stderr, code 3), `error` (an error result, code 0), `hang` (never ends),
// `ok` (a successful result). Never a model, never the network.
function stubCli(t) {
  const dir = tempDir(t, 'failure-1013-cli-');
  const file = path.join(dir, 'stub-cli.js');
  fs.writeFileSync(file, [
    "const mode = process.argv[2];",
    "const out = (ev) => process.stdout.write(JSON.stringify(ev) + '\\n');",
    "const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };",
    "process.stdin.resume();",
    "process.stdin.on('end', () => {",
    "  if (mode === 'exit') { process.stderr.write('stub refused the turn'); process.exit(3); }",
    "  if (mode === 'error') { out({ type: 'result', subtype: 'error', is_error: true, session_id: 's1', usage, result: 'stub error result' }); return; }",
    "  if (mode === 'hang') { setTimeout(() => {}, 60000); return; }",
    "  out({ type: 'system', subtype: 'init', session_id: 's1', model: 'stub' });",
    "  out({ type: 'result', subtype: 'success', session_id: 's1', total_cost_usd: 0, usage, result: 'done' });",
    "});",
    '',
  ].join('\n'));
  return { dir, file };
}

function turnOpts(cwd, provider, extra = {}) {
  return {
    provider: { type: 'claude-code', ...provider },
    model: 'stub',
    prompt: 'hello',
    cwd,
    timeoutMs: 20000,
    attempt: 1,
    render: (s) => s,
    onItem: () => {},
    ...extra,
  };
}

// a child process at the edge whose spawn fails with `value` (its error event)
function failingSpawn(get) {
  return () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new Writable({ write(_c, _e, cb) { cb(); } });
    child.kill = () => true;
    setImmediate(() => child.emit('error', get()));
    return child;
  };
}

test('#1013 a provider CLI turn: each R28 case on a spawn error leaves one record and rejects with the same value', async (t) => {
  t.after(disconnect);
  setEnv(t, { CRAFTORIO_SIMULATION_ONLY: undefined });
  const cwd = tempDir(t, 'failure-1013-turn-');
  for (const kase of R28_CASES) {
    await t.test(kase.title, async () => {
      let current = null;
      const providers = loadStubbed(childProcess, 'spawn', failingSpawn(() => current), [FILES.shell, FILES.providers]);
      const { error, outcome, records } = await runCase(kase, async (thrown) => {
        current = thrown;
        return settled(providers.runTurn(turnOpts(cwd, { command: process.execPath, args: [] }, { runId: 'run-1013' })));
      });
      assert.equal(outcome.ok, false);
      assert.equal(sameValue(outcome.value, error), true, 'the same error object (or value)');
      assertRecords(kase, records, TURN);
      if (kase.named && !kase.inner && kase.hub === 'connected') assert.equal(failures(records)[0].scope.runId, 'run-1013');
    });
  }
});

for (const [mode, message] of [['exit', /^Process exited with code 3\. stub refused the turn/], ['error', /stub error result/]]) {
  test(`#1013 a real CLI turn that ${mode === 'exit' ? 'exits with a non-zero code' : 'answers an error result'} leaves one provider.turn.failed record with the run's id`, { timeout: 60000 }, async (t) => {
    t.after(disconnect);
    setEnv(t, { CRAFTORIO_SIMULATION_ONLY: undefined });
    const providers = require(FILES.providers);
    const { dir, file } = stubCli(t);
    await drain();
    const hub = collect();
    const got = await settled(providers.runTurn(turnOpts(dir, { command: process.execPath, args: [file, mode] }, { runId: 'run-1013' })));
    assert.equal(got.ok, false);
    assert.match(got.value.message, message, 'the message is as today');
    assert.equal(typeof got.value.partial, 'object', 'err.partial is still attached');
    assert.equal(got.value.partial.modelCalls >= 0, true);
    const records = await hub.settle();
    assert.equal(occurrences(records), 1, `one record, got ${JSON.stringify(names(records))}`);
    assert.deepEqual(names(records), [[TURN.name, TURN.module]]);
    assert.equal(failures(records)[0].scope.runId, 'run-1013');
    // R18: the run's own ending reaches a later door with the same object: one occurrence
    assert.equal(EventRecord.isRecorded(got.value), true, 'the turn marked its error as recorded');
    EventRecord.recordFailure(got.value, { name: 'run.step.failed', module: 'engine', scope: { runId: 'run-1013' } });
    assert.equal(occurrences(await hub.settle()), 1, 'the run ending on the same error adds no second occurrence');
  });
}

test('#1013 a CLI turn outside a run is recorded with no run id', { timeout: 60000 }, async (t) => {
  t.after(disconnect);
  setEnv(t, { CRAFTORIO_SIMULATION_ONLY: undefined });
  const providers = require(FILES.providers);
  const { dir, file } = stubCli(t);
  await drain();
  const hub = collect();
  const got = await settled(providers.runTurn(turnOpts(dir, { command: process.execPath, args: [file, 'exit'] })));
  assert.equal(got.ok, false);
  const records = await hub.settle();
  assert.deepEqual(names(records), [[TURN.name, TURN.module]]);
  assert.equal(failures(records)[0].scope.runId, null);
});

test('#1013 a CLI turn cut by its time limit leaves one record, with the same message and the process tree stopped', { timeout: 60000 }, async (t) => {
  t.after(disconnect);
  setEnv(t, { CRAFTORIO_SIMULATION_ONLY: undefined });
  const providers = require(FILES.providers);
  const { dir, file } = stubCli(t);
  await drain();
  const hub = collect();
  let pid = null;
  const got = await settled(providers.runTurn(turnOpts(dir, { command: process.execPath, args: [file, 'hang'] }, { timeoutMs: 800, runId: 'run-1013', onSpawn: (s) => { pid = s.pid; } })));
  assert.equal(got.ok, false);
  assert.equal(got.value.message, 'Timed out after 1s');
  assert.equal(typeof got.value.partial, 'object');
  const gone = await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } }, 10000);
  assert.equal(gone, true, 'the CLI process was stopped');
  const records = await hub.settle();
  assert.deepEqual(names(records), [[TURN.name, TURN.module]]);
  assert.equal(failures(records)[0].scope.runId, 'run-1013');
});

test('#1013 a CLI turn the person cancelled and a successful turn leave no record', { timeout: 60000 }, async (t) => {
  t.after(disconnect);
  setEnv(t, { CRAFTORIO_SIMULATION_ONLY: undefined });
  const providers = require(FILES.providers);
  const { dir, file } = stubCli(t);
  await drain();
  const hub = collect();
  const abort = new AbortController();
  const cancelled = await settled(providers.runTurn(turnOpts(dir, { command: process.execPath, args: [file, 'hang'] }, {
    runId: 'run-1013', signal: abort.signal, onSpawn: () => { setTimeout(() => abort.abort(), 100); },
  })));
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.value.message, 'Cancelled');
  const ok = await providers.runTurn(turnOpts(dir, { command: process.execPath, args: [file, 'ok'] }, { runId: 'run-1013' }));
  assert.equal(ok.text, 'done');
  const records = await hub.settle();
  assert.deepEqual(names(records), []);
});

test('#1013 a CLI whose program cannot start leaves one provider.turn.failed record', { skip: !POSIX && 'a shebang to no interpreter is POSIX', timeout: 60000 }, async (t) => {
  t.after(disconnect);
  setEnv(t, { CRAFTORIO_SIMULATION_ONLY: undefined });
  const providers = require(FILES.providers);
  const dir = tempDir(t, 'failure-1013-nostart-');
  const command = path.join(dir, 'broken-cli');
  fs.writeFileSync(command, '#!/no/such/interpreter\n');
  fs.chmodSync(command, 0o755);
  await drain();
  const hub = collect();
  const got = await settled(providers.runTurn(turnOpts(dir, { command, args: [] }, { runId: 'run-1013' })));
  assert.equal(got.ok, false);
  assert.equal(got.value.code, 'ENOENT');
  const records = await hub.settle();
  assert.deepEqual(names(records), [[TURN.name, TURN.module]]);
  assert.equal(failures(records)[0].scope.runId, 'run-1013');
});

// ---- periodic work ---------------------------------------------------------------------------------------

test('#1013 periodic work: each R28 case thrown inside timedAs leaves one record and is rethrown unchanged', async (t) => {
  t.after(disconnect);
  const { timedAs } = require(FILES.blocking);
  for (const kase of R28_CASES) {
    await t.test(kase.title, async () => {
      const { error, outcome, records } = await runCase(kase, async (thrown) => {
        const check = timedAs('test.check-1013', () => { throw thrown; });
        try { check(); return { threw: false }; } catch (e) { return { threw: true, value: e }; }
      });
      assert.equal(outcome.threw, true, 'the throw is synchronous, as today');
      assert.equal(sameValue(outcome.value, error), true, 'the same value is rethrown');
      assertRecords(kase, records, null);
    });
  }
});

test('#1013 periodic work: each failing tick of a named check is recorded, and work that does not throw records nothing', async (t) => {
  t.after(disconnect);
  const { named, timedAs } = require(FILES.blocking);
  await drain();
  const hub = collect();
  let ticks = 0;
  const check = timedAs('test.tick-1013', () => { ticks += 1; if (ticks % 2) throw new Error(`tick ${ticks} broke`); return ticks; });
  const results = [];
  for (let i = 0; i < 4; i++) { try { results.push(check()); } catch (e) { results.push(e.message); } }
  assert.deepEqual(results, ['tick 1 broke', 2, 'tick 3 broke', 4], 'the check runs again on each tick');
  const value = { kept: true };
  assert.equal(named('test.ok-1013', () => value), value, 'a result is returned as it is');
  const records = await hub.settle();
  assert.equal(occurrences(records), 2, `one record per failing tick, got ${JSON.stringify(names(records))}`);
  assert.deepEqual(failures(records).map((r) => r.cause).sort(), ['tick 1 broke', 'tick 3 broke']);
});

// ---- layering --------------------------------------------------------------------------------------------

test('#1013 the boundary files record through @craftorio/shared/event-record, never the events domain', () => {
  for (const file of [FILES.worker, FILES.processes, FILES.providers, FILES.blocking, FILES.turns]) {
    const source = fs.readFileSync(file, 'utf8');
    assert.equal(/require\(\s*['"][^'"]*domains\/events[^'"]*['"]\s*\)/.test(source), false, `${path.basename(file)} requires no domains/events module`);
  }
  for (const file of [FILES.worker, FILES.processes, FILES.providers, FILES.blocking]) {
    const source = fs.readFileSync(file, 'utf8');
    assert.match(source, /require\(\s*['"]@craftorio\/shared\/event-record['"]\s*\)/, `${path.basename(file)} records with the shared recorder`);
  }
});
