// #1006: the served engine keeps its failures from its first moment. The real craftorio-engine bin on a scratch home
// and data folder, simulation only: a failure before the workspace opens is in ~/.craftorio/events/<instanceId>/, one
// after it in the workspace's global events, and the exit codes and what stderr says stay as they were.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const {
  instanceRecords,
  instancesFolder,
  recordsIn,
  run,
  scratch,
  start,
  workspaceRecords,
} = require('../helpers/startup-events-1006');

const BIN = path.join(__dirname, '..', '..', 'bin', 'craftorio-engine.js');
const PRELOAD = path.join(__dirname, '..', 'fixtures', 'startup-events-1006.js');
const LIMIT = { timeout: 180e3 };
const REFUSED = '192.0.2.10'; // TEST-NET-1: never a real machine's address

// a scratch home whose workspace folder has a name no other text holds
function place(t) {
  const s = scratch(t);
  const workspace = path.join(s.dir, 'private-workspace-1006');
  fs.mkdirSync(workspace);
  return { ...s, workspace, args: (...more) => [BIN, '--port', '0', '--workspace', workspace, ...more] };
}
// another live process (this one) holds the workspace
const holdLock = (workspace) => fs.writeFileSync(path.join(workspace, '.lock'), JSON.stringify({ pid: process.pid, host: os.hostname(), started_at: new Date().toISOString(), heartbeat_at: new Date().toISOString() }));
async function listening(p) {
  for (let i = 0; i < 1200 && p.child.exitCode === null && !/Open: http/.test(p.stdout()); i++) await new Promise((r) => { setTimeout(r, 50); });
  assert.match(p.stdout(), /Open: http/, p.stderr());
}
function onlyRecord(records) {
  assert.deepEqual(records.map((r) => r.kind), ['failure'], 'one record');
  assert.deepEqual([records[0].scope.projectId, records[0].scope.runId], [null, null]);
  return records[0];
}

test('#1006 a bad argument leaves one record in the folder of this instance and still exits 1', LIMIT, async (t) => {
  const s = place(t);
  const r = await run(t, s.args('--nope'), s.env);
  assert.equal(r.code, 1, r.stderr);
  assert.match(r.stderr, /Unknown argument: --nope/);
  const id = fs.readFileSync(path.join(s.userData, 'instance-id'), 'utf8').trim();
  const record = onlyRecord(recordsIn(path.join(instancesFolder(s.home), id)));
  assert.equal(record.name, 'engine.process.crashed');
  assert.match(record.cause, /Unknown argument: --nope/);
});

test('#1006 a module that fails to load is recorded: the hub starts before the other engine modules', LIMIT, async (t) => {
  const s = place(t);
  const r = await run(t, ['--require', PRELOAD, ...s.args()], { ...s.env, EVENTS_1006_BREAK: '../domains/workspace/workspace' });
  assert.equal(r.code, 1, r.stderr);
  assert.match(r.stderr, /this module is broken 1006/);
  const record = onlyRecord(instanceRecords(s.home));
  assert.equal(record.name, 'engine.process.crashed');
  assert.match(record.cause, /this module is broken 1006/);
});

test('#1006 a refused address leaves one engine.startup.failed record, without the address or the workspace', LIMIT, async (t) => {
  const s = place(t);
  const r = await run(t, s.args('--host', REFUSED), s.env);
  assert.equal(r.code, 1, r.stderr);
  assert.match(r.stderr, /--insecure-http/);
  const record = onlyRecord(instanceRecords(s.home));
  assert.equal(record.name, 'engine.startup.failed');
  assert.ok(record.cause, 'it says why');
  assert.doesNotMatch(JSON.stringify(record), /192\.0\.2\.10|private-workspace-1006/);
});

test('#1006 a held workspace leaves one engine.startup.failed record, without the workspace', LIMIT, async (t) => {
  const s = place(t);
  holdLock(s.workspace);
  const r = await run(t, s.args(), s.env);
  assert.equal(r.code, 1, r.stderr);
  assert.match(r.stderr, /This workspace is already open in process/);
  const record = onlyRecord(instanceRecords(s.home));
  assert.equal(record.name, 'engine.startup.failed');
  assert.ok(record.cause, 'it says why');
  assert.doesNotMatch(JSON.stringify(record), /private-workspace-1006/);
  assert.deepEqual(workspaceRecords(s.workspace), [], 'nothing is written in a workspace another engine holds');
});

test('#1006 with no identity a refused address is one line on stderr, and no events folder is created', LIMIT, async (t) => {
  const s = place(t);
  fs.writeFileSync(path.join(s.home, 'file'), '');
  const r = await run(t, s.args('--host', REFUSED), { ...s.env, CRAFTORIO_USER_DATA: path.join(s.home, 'file', 'data') });
  assert.equal(r.code, 1, r.stderr);
  const lines = r.stderr.split(/\r?\n/).filter((line) => line.includes('engine.startup.failed'));
  assert.equal(lines.length, 1, r.stderr);
  assert.doesNotMatch(lines[0], /192\.0\.2\.10|private-workspace-1006/);
  assert.equal(fs.existsSync(instancesFolder(s.home)), false);
});

test('#1006 a port in use ends the engine with its fatal error saved in the workspace', LIMIT, async (t) => {
  const s = place(t);
  const holder = net.createServer();
  await new Promise((resolve) => { holder.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise((resolve) => { holder.close(resolve); }));
  const r = await run(t, [BIN, '--port', String(holder.address().port), '--workspace', s.workspace], s.env);
  assert.equal(r.code, 1, r.stderr);
  assert.match(r.stderr, /EADDRINUSE/);
  const record = onlyRecord(workspaceRecords(s.workspace));
  assert.equal(record.name, 'engine.process.crashed');
  assert.match(record.cause, /EADDRINUSE/);
  assert.deepEqual(instanceRecords(s.home), []);
});

test('#1006 events folders that cannot be written change neither a failed start nor a good one', LIMIT, async (t) => {
  const s = place(t);
  fs.mkdirSync(path.join(s.home, '.craftorio'));
  fs.writeFileSync(instancesFolder(s.home), 'a file where the folder goes');
  fs.writeFileSync(path.join(s.workspace, 'events'), 'a file where the folder goes');
  const refused = await run(t, s.args('--nope'), s.env);
  assert.equal(refused.code, 1, refused.stderr);
  assert.match(refused.stderr, /Unknown argument: --nope/);
  const p = start(t, s.args(), s.env);
  await listening(p);
  const health = await fetch(new URL('/', /Open: (http:\S+)/.exec(p.stdout())[1]));
  assert.equal(health.status < 500, true, 'it answers');
});

test('#1006 what is still in memory is written when the server is told to stop', { ...LIMIT, skip: process.platform === 'win32' && 'a signal ends the process at once on Windows' }, async (t) => {
  const s = place(t);
  const p = start(t, ['--require', PRELOAD, ...s.args()], { ...s.env, EVENTS_1006_ON_STOP: '1' });
  await listening(p);
  p.child.kill('SIGTERM');
  assert.equal(await p.closed, 0, p.stderr());
  assert.deepEqual(workspaceRecords(s.workspace).map((r) => r.cause), ['recorded at the stop']);
});
