// #1006: the start of the event hub, shared by the server and the desktop app (the events entry's
// startEvents({ identity }) and openWorkspaceEvents(root)). Each case is a process of its own on a scratch home: the
// hub, its listeners and its last write at the exit belong to the process, and end with it. `identity` is a
// function that answers { id, folder, cause }, as instanceIdentity() of domains/machine/engine-guard.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  instanceRecords,
  instancesFolder,
  recordsIn,
  run,
  scratch,
  workspaceRecords,
} = require('../helpers/startup-events-1006');

const ENTRY = path.join(__dirname, '..', '..', 'domains', 'events', 'index.js');

// what each case's process has at hand. `fail` records one failure; the names differ, so none is a repeat of another
const PRELUDE = `
const { startEvents, openWorkspaceEvents } = require(${JSON.stringify(ENTRY)});
const { recordEvent } = require('@craftorio/shared/event-record');
const [A, B, HOME] = process.argv.slice(1);
const fail = (name, cause) => recordEvent({ kind: 'failure', name, module: 'transport', cause });
const known = () => ({ id: 'inst-1006', folder: null, cause: null });
const nobody = () => ({ id: null, folder: null, cause: 'This engine has no identity: the test gives none' });
`;

async function runCase(t, code, prepare = () => {}) {
  const s = scratch(t);
  const a = path.join(s.dir, 'workspace-a');
  const b = path.join(s.dir, 'workspace-b');
  fs.mkdirSync(a);
  fs.mkdirSync(b);
  prepare({ ...s, a, b });
  const ended = await run(t, ['-e', PRELUDE + code, a, b, s.home], s.env);
  return { ...s, a, b, ...ended };
}
const causes = (records) => records.map((r) => r.cause);
const linesWith = (text, part) => text.split(/\r?\n/).filter((line) => line.includes(part));

test('#1006 records that waited in memory are saved in the instance folder once the events start', async (t) => {
  const r = await runCase(t, `
    fail('engine.startup.failed', 'before the start');
    startEvents({ identity: known });
    fail('project.clone.failed', 'after the start');
    process.exit(0);
  `);
  assert.equal(r.code, 0, r.stderr);
  const saved = recordsIn(path.join(instancesFolder(r.home), 'inst-1006'));
  assert.deepEqual(causes(saved), ['before the start', 'after the start']);
  assert.deepEqual(saved.map((x) => [x.scope.projectId, x.scope.runId]), [[null, null], [null, null]]);
});

test('#1006 each record goes to the folder open when it happened: the instance, workspace A, then workspace B', async (t) => {
  const r = await runCase(t, `
    startEvents({ identity: known });
    fail('engine.startup.failed', 'no workspace yet');
    openWorkspaceEvents(A);
    fail('project.clone.failed', 'in A');
    openWorkspaceEvents(B);
    fail('project.install.failed', 'in B');
    process.exit(0);
  `);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(causes(instanceRecords(r.home)), ['no workspace yet']);
  assert.deepEqual(causes(workspaceRecords(r.a)), ['in A']);
  assert.deepEqual(causes(workspaceRecords(r.b)), ['in B']);
});

test('#1006 a start that opens its workspace with nothing recorded before never asks for the identity', async (t) => {
  const r = await runCase(t, `
    let asked = 0;
    startEvents({ identity: () => { asked += 1; return known(); } });
    openWorkspaceEvents(A);
    fail('project.clone.failed', 'in A');
    console.log('asked ' + asked);
    process.exit(0);
  `);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^asked 0$/m);
  assert.deepEqual(causes(workspaceRecords(r.a)), ['in A']);
});

test('#1006 with no identity and no workspace a record is one clean line on stderr, and no folder is created', async (t) => {
  const r = await runCase(t, `
    startEvents({ identity: nobody });
    const token = 'ghp_' + 'a1B2c3D4e5F6'.repeat(3);
    fail('engine.startup.failed', 'could not read ' + HOME + '/notes with ' + token + '\\nsecond line');
    process.exit(0);
  `);
  assert.equal(r.code, 0, r.stderr);
  const lines = linesWith(r.stderr, 'engine.startup.failed');
  assert.equal(lines.length, 1, r.stderr);
  assert.match(lines[0], /could not read/);
  assert.match(lines[0], /second line/, 'the whole record is one line');
  assert.equal(r.stderr.includes('ghp_a1B2'), false, 'no secret');
  assert.equal(r.stderr.includes(r.home), false, 'no home path');
  assert.equal(fs.existsSync(instancesFolder(r.home)), false);
});

test('#1006 with no identity, records are saved as usual once a workspace opens', async (t) => {
  const r = await runCase(t, `
    startEvents({ identity: nobody });
    openWorkspaceEvents(A);
    fail('project.clone.failed', 'in A');
    process.exit(0);
  `);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(causes(workspaceRecords(r.a)), ['in A']);
  assert.equal(linesWith(r.stderr, 'project.clone.failed').length, 0, r.stderr);
});

test('#1006 an identity that throws is one clean line on stderr and never stops the process', async (t) => {
  const r = await runCase(t, `
    startEvents({ identity: () => { throw new Error('identity refused in ' + HOME + '/data'); } });
    fail('engine.startup.failed', 'a first failure');
    openWorkspaceEvents(A);
    console.log('went on');
    process.exit(0);
  `);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /went on/);
  assert.equal(linesWith(r.stderr, 'identity refused').length, 1, r.stderr);
  assert.equal(r.stderr.includes(r.home), false, 'no home path');
  assert.equal(fs.existsSync(instancesFolder(r.home)), false);
});

test('#1006 opening a workspace when no host started the events does nothing', async (t) => {
  const r = await runCase(t, `
    openWorkspaceEvents(A);
    fail('project.clone.failed', 'nobody listens');
    process.exit(0);
  `);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stderr, '');
  assert.deepEqual(fs.readdirSync(r.a), []);
  assert.equal(fs.existsSync(instancesFolder(r.home)), false);
});

for (const [what, code] of [
  ['an uncaught error', "setImmediate(() => { throw new Error('boom 1006'); });"],
  ['an unhandled rejection', "Promise.reject(new Error('boom 1006'));"],
]) {
  test(`#1006 ${what} is saved as engine.process.crashed before the process ends as it would without the hub`, async (t) => {
    const r = await runCase(t, `startEvents({ identity: known });\nopenWorkspaceEvents(A);\n${code}`);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /Error: boom 1006/);
    const saved = workspaceRecords(r.a);
    assert.deepEqual(saved.map((x) => x.name), ['engine.process.crashed']);
    assert.match(saved[0].cause, /boom 1006/);
    assert.deepEqual([saved[0].scope.projectId, saved[0].scope.runId], [null, null]);
  });
}

test('#1006 a fatal error that cannot be saved changes neither the exit code nor the error shown', async (t) => {
  const r = await runCase(t, `
    startEvents({ identity: known });
    openWorkspaceEvents(A);
    setImmediate(() => { throw new Error('boom 1006'); });
  `, ({ a }) => fs.writeFileSync(path.join(a, 'events'), 'a file where the folder goes'));
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Error: boom 1006/);
});
