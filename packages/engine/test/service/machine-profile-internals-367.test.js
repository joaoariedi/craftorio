// #367 machine profile, details the acceptance tests leave out: the settings migration and the
// manual rule of settings:set (packages/engine/domains/workspace/workspace.js), the settings:machineProfile channel and its memory
// guard events (packages/engine/service/channels/app.js), and the suite command's workers (suite-step.js withWorkers).
// #1033: those events come from the workspace index, recorded as the engine emits them, and the ones an older version left
// in the runs' logs are imported in the background (packages/engine/domains/workspace/guard-history.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { once } = require('events');
const { DatabaseSync } = require('node:sqlite');
const { setImmediate: turn } = require('node:timers/promises');
const { makeService, recordGuardEvents, until, watchRuns } = require('./helpers');
const { importGuardEvents } = require('../../domains/workspace/guard-history');
const { WorkflowRun } = require('../../engine/workflow');
const { withWorkers } = require('../../engine/suite-step');

test('a maximum raised by hand before the profile existed reads as manual, the default one as auto', (t) => {
  const { service, api } = makeService(t);
  const file = service.workspace().settings;
  fs.writeFileSync(file, JSON.stringify({ concurrentRuns: { enabled: true, max: 10 } }));
  assert.deepEqual(api['settings:get']().machineProfile, { mode: 'manual', concurrentRuns: 10 });
  fs.writeFileSync(file, JSON.stringify({ concurrentRuns: { enabled: true, max: 2 } }));
  assert.deepEqual(api['settings:get']().machineProfile, { mode: 'auto' });
});

test('settings:set: a maximum without the profile is the owner\'s (manual); with it, the profile given is kept', (t) => {
  const { api } = makeService(t);
  assert.deepEqual(api['settings:set']({ concurrentRuns: { enabled: true, max: 3 } }).machineProfile, { mode: 'manual', concurrentRuns: 3 });
  assert.deepEqual(api['settings:set']({ concurrentRuns: { enabled: true, max: 5 }, machineProfile: { mode: 'auto' } }).machineProfile, { mode: 'auto' });
  // another setting leaves the mode alone
  assert.deepEqual(api['settings:set']({ keepAwake: true }).machineProfile, { mode: 'auto' });
});

const GUARD_ON = { concurrentRuns: { enabled: true, max: 4 }, memoryGuard: { enabled: true, limitPercent: 25, floorPercent: 10 } };
const ago = (days) => new Date(Date.now() - days * 864e5).toISOString();
// a run's log as an older version left it: `bytes` of other events, then the given ones, the last line cut
function writeLog(service, id, events, bytes = 0) {
  const dir = path.join(service.workspace().runs, id);
  fs.mkdirSync(dir, { recursive: true });
  const other = `${JSON.stringify({ type: 'log', ts: ago(1), message: `"type":"memory.hold" ${'x'.repeat(900)}` })}\n`;
  fs.writeFileSync(path.join(dir, 'events.jsonl'), `${other.repeat(Math.ceil(bytes / other.length))}${events.map((e) => JSON.stringify(e)).join('\n')}\n{"cut`);
}

test('settings:machineProfile: the values, the line, and the memory guard\'s suggestion from the runs\' events', (t) => {
  const { service, api } = makeService(t);
  const plain = api['settings:machineProfile']();
  assert.match(plain.state, /^(auto|unknown)$/);
  assert.equal(typeof plain.line, 'string');
  assert.equal(plain.suggestion, null);
  // #129: the suggestion reads the memory guard's history, so the guard is turned on
  api['settings:set'](GUARD_ON);
  recordGuardEvents(service, 'run-a', [{ type: 'memory.hold', ts: ago(1) }]);
  recordGuardEvents(service, 'run-b', [{ type: 'process.killed', ts: ago(3) }]);
  recordGuardEvents(service, 'run-old', [{ type: 'process.killed', ts: ago(8) }]); // out of the 7 days
  const out = api['settings:machineProfile']();
  assert.equal(out.state, 'manual');
  assert.equal(out.concurrentRuns, 4);
  assert.equal(out.suggestion?.concurrentRuns, 3);
  assert.deepEqual(out.suggestion?.runs, ['run-a', 'run-b']);
  assert.equal(out.suggestion?.days.length, 2);
  // read-only: nothing was changed by the suggestion
  assert.equal(api['settings:get']().machineProfile.concurrentRuns, 4);
});

// The runs' logs `fn` opens, by any way of fs, as `<run>/events.jsonl`.
function logsOpenedBy(t, fn) {
  const opened = [];
  const spies = [[fs, 'readFileSync'], [fs, 'openSync'], [fs, 'readFile'], [fs, 'open'], [fs, 'createReadStream'], [fs.promises, 'readFile'], [fs.promises, 'open']]
    .map(([owner, name]) => {
      const original = owner[name];
      return t.mock.method(owner, name, function spied(file, ...rest) {
        if (path.basename(String(file)) === 'events.jsonl') opened.push(`${path.basename(path.dirname(String(file)))}/events.jsonl`);
        return original.call(this, file, ...rest);
      });
    });
  try { fn(); } finally { for (const spy of spies) spy.mock.restore(); }
  return opened;
}

// #1033: reading the log of every run of the last 7 days held the engine's thread for 260 s
for (const enabled of [false, true]) {
  test(`#1033 settings:machineProfile opens no run's log, with the memory guard ${enabled ? 'on' : 'off'}`, (t) => {
    const { service, api } = makeService(t);
    api['settings:set']({ ...GUARD_ON, memoryGuard: { ...GUARD_ON.memoryGuard, enabled } });
    for (const id of ['run-a', 'run-b', 'run-c']) writeLog(service, id, [{ type: 'memory.hold', ts: ago(1) }]);
    service.setWorkspace(service.workspace()); // the first call after a start
    assert.deepEqual(logsOpenedBy(t, () => api['settings:machineProfile']()), []);
  });
}

test('#1033 an event of the memory guard reaches the suggestion as the engine emits it, with the run still going', async (t) => {
  const { service, api } = makeService(t);
  api['settings:set'](GUARD_ON);
  recordGuardEvents(service, 'run-a', [{ type: 'memory.hold', ts: ago(2) }]);
  const emit = t.mock.method(WorkflowRun.prototype, 'emitEvent');
  const { gates } = watchRuns(service);
  const { runId } = await api['run:start']({ file: 'fixture-service.yaml', inputs: {}, mock: true });
  await until(() => gates.has(runId));
  assert.equal(api['settings:machineProfile']().suggestion, null, 'one day only');
  const run = emit.mock.calls[0].this;
  run.emitEvent('process.killed', { step_id: 'work', pid: 1, command_line: 'x', bytes: 1, limit_bytes: 1, message: 'stopped' });
  assert.deepEqual(api['settings:machineProfile']().suggestion?.runs, [runId, 'run-a'].sort());
});

test('#1033 simultaneous history imports share a scan and keep the last partial batch', async (t) => {
  const { service, api } = makeService(t);
  api['settings:set'](GUARD_ON);
  const runs = service.workspace().runs;
  const store = require('../../domains/workspace/store').storeFor(runs);
  const insert = t.mock.method(store, 'putGuardEvent');
  const events = Array.from({ length: 65 }, (_, i) => ({ type: 'memory.hold', ts: ago(i % 3) }));
  writeLog(service, 'run-a', events.slice(0, 64));
  writeLog(service, 'run-b', events.slice(64));
  assert.deepEqual(await Promise.all([importGuardEvents(runs), importGuardEvents(runs)]), [true, true]);
  assert.equal(insert.mock.callCount(), 65);
  assert.deepEqual(api['settings:machineProfile']().suggestion.runs, ['run-a', 'run-b']);
});

test('#1033 a deleted run no longer counts', (t) => {
  const { service, api } = makeService(t);
  api['settings:set'](GUARD_ON);
  for (const [id, days] of [['run-a', 1], ['run-b', 2], ['run-c', 3]]) recordGuardEvents(service, id, [{ type: 'memory.hold', ts: ago(days) }]);
  fs.rmSync(path.join(service.workspace().runs, 'run-b'), { recursive: true });
  assert.deepEqual(api['settings:machineProfile']().suggestion?.runs, ['run-a', 'run-c']);
});

test('#1033 without the index the machine\'s values are still answered, with no suggestion', (t) => {
  const { service, api } = makeService(t);
  api['settings:set'](GUARD_ON);
  for (const [id, days] of [['run-a', 1], ['run-b', 2]]) recordGuardEvents(service, id, [{ type: 'memory.hold', ts: ago(days) }]);
  const db = new DatabaseSync(service.workspace().index);
  db.exec('PRAGMA user_version = 999');
  db.close();
  t.mock.method(console, 'error', () => {});
  service.setWorkspace(service.workspace());
  assert.equal(api['index:status']().open, false);
  const { concurrentRuns, suggestion } = api['settings:machineProfile']();
  assert.deepEqual({ concurrentRuns, suggestion }, { concurrentRuns: 4, suggestion: null });
});

test('#1033 the events an older version left in the logs are imported after the start', async (t) => {
  const { service, api } = makeService(t);
  api['settings:set'](GUARD_ON);
  writeLog(service, 'run-a', [{ type: 'memory.hold', ts: ago(1), run_id: 'run-a' }]);
  writeLog(service, 'run-b', [{ type: 'process.killed', ts: ago(3) }]); // no run_id: the folder's
  assert.equal(api['settings:machineProfile']().suggestion, null, 'what is known so far');
  await until(() => api['settings:machineProfile']().suggestion);
  assert.deepEqual(api['settings:machineProfile']().suggestion.runs, ['run-a', 'run-b']);
});

test('#1033 while the logs are imported, other channels answer and connections are accepted', async (t) => {
  const { service, api } = makeService(t);
  for (let i = 0; i < 8; i++) writeLog(service, `run-${i}`, [{ type: 'memory.hold', ts: ago(i % 3) }], 2 << 20);
  const server = net.createServer((socket) => socket.end()).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');

  let importing = true;
  const imported = importGuardEvents(service.workspace().runs).finally(() => { importing = false; });
  const connected = once(net.connect(server.address().port, '127.0.0.1'), 'connect').then(() => importing);
  let answers = 0;
  for (; importing; await turn()) { api['runs:active'](); answers++; }
  assert.equal(await imported, true);
  assert.ok(answers >= 8, `${answers} answer(s) before the import ended`);
  assert.equal(await connected, true, 'connected before the import ended');
});

test('#1033 an import cut short starts again, counts nothing twice and runs once', async (t) => {
  const { service, api } = makeService(t);
  api['settings:set'](GUARD_ON);
  for (let i = 0; i < 4; i++) writeLog(service, `run-${i}`, [{ type: 'memory.hold', ts: ago(i) }], 1 << 20);
  const runs = service.workspace().runs;
  const cut = importGuardEvents(runs);
  await turn();
  service.setWorkspace(service.workspace());
  assert.equal(await cut, false);
  assert.equal(await importGuardEvents(runs), true);
  assert.deepEqual(api['settings:machineProfile']().suggestion.runs, ['run-0', 'run-1', 'run-2', 'run-3']);
  writeLog(service, 'run-4', [{ type: 'memory.hold', ts: ago(1) }]);
  await importGuardEvents(runs);
  assert.equal(api['settings:machineProfile']().suggestion.runs.includes('run-4'), false, 'the logs are read once');
});

test('withWorkers: playwright and jest commands get the workers unless they set them; others are left as they are', () => {
  assert.equal(withWorkers('npx playwright test', 2), 'npx playwright test --workers=2');
  assert.equal(withWorkers('npx playwright test --workers=4', 2), 'npx playwright test --workers=4');
  assert.equal(withWorkers('npx jest', 3), 'npx jest --maxWorkers=3');
  assert.equal(withWorkers('npx jest --runInBand', 3), 'npx jest --runInBand');
  assert.equal(withWorkers('npm test', 3), 'npm test');
  assert.equal(withWorkers('npx jest && npm run lint', 3), 'npx jest && npm run lint');
  assert.equal(withWorkers('npx jest', null), 'npx jest');
});

test('withWorkers: a command filtered to some test files still gets the workers at the end; -j / -w set by hand are kept', () => {
  assert.equal(withWorkers('npx playwright test a.spec.js b.spec.js', 2), 'npx playwright test a.spec.js b.spec.js --workers=2');
  assert.equal(withWorkers('npx jest test/a.test.js', 4), 'npx jest test/a.test.js --maxWorkers=4');
  assert.equal(withWorkers('npx playwright test -j 4', 2), 'npx playwright test -j 4');
  assert.equal(withWorkers('npx jest -w 2 test/a.test.js', 4), 'npx jest -w 2 test/a.test.js');
});
