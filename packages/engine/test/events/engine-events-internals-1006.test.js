// #1006: details of domains/events/engine-events.js that the acceptance tests leave out: what stderr says, a hub that
// cannot load, a second start and a workspace whose disk refused the records. Each case is a process of its own.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  instanceRecords,
  instancesFolder,
  run,
  scratch,
  workspaceRecords,
} = require('../helpers/startup-events-1006');

const ENTRY = path.join(__dirname, '..', '..', 'domains', 'events', 'index.js');
const PRELUDE = `
const fs = require('fs');
const path = require('path');
const { startEvents, openWorkspaceEvents } = require(${JSON.stringify(ENTRY)});
const { recordEvent } = require('@craftorio/shared/event-record');
const [A, B, HOME] = process.argv.slice(1);
const fail = (name, cause) => recordEvent({ kind: 'failure', name, module: 'transport', cause });
const known = () => ({ id: 'inst-1006', folder: null, cause: null });
`;

async function runCase(t, code) {
  const s = scratch(t);
  const a = path.join(s.dir, 'workspace-a');
  const b = path.join(s.dir, 'workspace-b');
  fs.mkdirSync(a);
  fs.mkdirSync(b);
  return { ...s, a, b, ...await run(t, ['-e', PRELUDE + code, a, b, s.home], s.env) };
}
const causes = (records) => records.map((r) => r.cause);

test('#1006 a fatal error that cannot be saved adds nothing to stderr', async (t) => {
  const crash = "setImmediate(() => { throw new Error('boom 1006'); });";
  const without = await runCase(t, crash);
  const r = await runCase(t, `fs.writeFileSync(path.join(A, 'events'), '');\nstartEvents({ identity: known });\nopenWorkspaceEvents(A);\n${crash}`);
  assert.equal(r.code, without.code);
  // the printed source line and its position differ: the code before the error does
  const messages = (text) => text.split(/\r?\n/).filter((line) => line.trim() && !/^\s+at |^\[eval\]/.test(line)).length;
  assert.equal(messages(r.stderr), messages(without.stderr), r.stderr);
  assert.doesNotMatch(r.stderr, /Recorded events/);
});

test('#1006 a hub that cannot load is one line with no path, and the process goes on', async (t) => {
  const r = await runCase(t, `
    const Module = require('module');
    const load = Module._load;
    Module._load = function (request, ...rest) {
      if (request === './event-hub') throw Object.assign(new Error('broken in ' + HOME), { code: 'MODULE_NOT_FOUND' });
      return load.call(this, request, ...rest);
    };
    startEvents({ identity: known });
    openWorkspaceEvents(A);
    fail('project.clone.failed', 'nobody listens');
    console.log('went on, ' + process.listenerCount('uncaughtExceptionMonitor') + ' listeners');
  `);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /went on, 0 listeners/);
  assert.deepEqual(r.stderr.trim().split(/\r?\n/), ['The recorded events could not start: MODULE_NOT_FOUND']);
  assert.deepEqual(fs.readdirSync(r.a), []);
});

test('#1006 the error of an identity loses its secrets and link credentials', async (t) => {
  const r = await runCase(t, `
    startEvents({ identity: () => { throw new Error('refused ghp_' + 'a1B2c3D4e5F6'.repeat(3) + ' https://ana:pw1006@example.com/x?key=k1006'); } });
    fail('engine.startup.failed', 'first');
    fail('engine.startup.failed', 'second');
  `);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stderr.match(/refused/g).length, 1, 'asked once');
  assert.match(r.stderr, /first[\s\S]*second/);
  assert.doesNotMatch(r.stderr, /ghp_a1B2|pw1006|k1006/);
  assert.equal(fs.existsSync(instancesFolder(r.home)), false);
});

test('#1006 a second start changes nothing', async (t) => {
  const r = await runCase(t, `
    startEvents({ identity: known });
    openWorkspaceEvents(A);
    startEvents({ identity: known });
    setImmediate(() => { throw new Error('boom 1006'); });
  `);
  assert.equal(r.code, 1);
  assert.deepEqual(causes(workspaceRecords(r.a)), ['boom 1006']);
  assert.deepEqual(instanceRecords(r.home), []);
});

test('#1006 a workspace opened again keeps its earlier records and gets the new ones', async (t) => {
  const r = await runCase(t, `
    startEvents({ identity: known });
    openWorkspaceEvents(A);
    fail('project.clone.failed', 'first time in A');
    openWorkspaceEvents(B);
    fail('project.clone.failed', 'in B');
    openWorkspaceEvents(A);
    fail('project.install.failed', 'back in A');
    openWorkspaceEvents(A);
    fail('engine.startup.failed', 'A opened over itself');
    process.exit(0);
  `);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stderr, '');
  assert.deepEqual(causes(workspaceRecords(r.a)), ['first time in A', 'back in A', 'A opened over itself']);
  assert.deepEqual(causes(workspaceRecords(r.b)), ['in B']);
});

test('#1006 a fatal error with no workspace and no identity is one line on stderr, with the same exit code', async (t) => {
  const r = await runCase(t, `
    startEvents({ identity: () => ({ id: null, folder: null, cause: 'none' }) });
    setImmediate(() => { throw new Error('boom 1006'); });
  `);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /^Error: boom 1006$/m);
  const lines = r.stderr.split(/\r?\n/).filter((line) => line.includes('engine.process.crashed'));
  assert.equal(lines.length, 1, r.stderr);
  assert.match(lines[0], /boom 1006/);
  assert.equal(fs.existsSync(instancesFolder(r.home)), false);
});

test('#1006 what the disk of the previous workspace refused is tried again at the exit', async (t) => {
  const r = await runCase(t, `
    fs.writeFileSync(path.join(A, 'events'), '');
    startEvents({ identity: known });
    openWorkspaceEvents(A);
    fail('project.clone.failed', 'in A');
    openWorkspaceEvents(B);
    fs.rmSync(path.join(A, 'events'));
    process.exit(0);
  `);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(causes(workspaceRecords(r.a)), ['in A']);
  assert.deepEqual(workspaceRecords(r.b), []);
});
