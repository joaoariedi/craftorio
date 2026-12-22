// #1006: the service's setWorkspace moves the event hub to the workspace it accepts; a change refused because runs are
// in progress leaves it where it was. Each case is a process of its own on a scratch home, with the events started as
// the hosts start them (the hub is one per process).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  instanceRecords,
  run,
  scratch,
  workspaceRecords,
} = require('../helpers/startup-events-1006');

const ENGINE = path.join(__dirname, '..', '..');
const PRELUDE = `
const path = require('path');
const engine = (p) => require(path.join(${JSON.stringify(ENGINE)}, p));
const { startEvents, openWorkspaceEvents } = engine('domains/events');
const { recordEvent } = require('@craftorio/shared/event-record');
const [A, B, HOME] = process.argv.slice(1);
const fail = (name, cause) => recordEvent({ kind: 'failure', name, module: 'transport', cause });
startEvents({ identity: () => ({ id: 'inst-1006', folder: null, cause: null }) });
`;
const OURS = /^recorded /;
const ours = (records) => records.map((r) => r.cause).filter((c) => OURS.test(c));

async function runCase(t, code) {
  const s = scratch(t);
  const a = path.join(s.dir, 'workspace-a');
  const b = path.join(s.dir, 'workspace-b');
  fs.mkdirSync(a);
  fs.mkdirSync(b);
  const ended = await run(t, ['-e', PRELUDE + code, a, b, s.home], s.env);
  return { ...s, a, b, ...ended };
}

test('#1006 setWorkspace sends the new records to the workspace it opens, and leaves the earlier ones where they are', async (t) => {
  const r = await runCase(t, `
    const { createService } = engine('service');
    const { setupWorkspace } = engine('domains/workspace/workspace');
    const service = createService({ host: { trashItem: async () => {}, appVersion: '0', isPackaged: false, cliHome: HOME } });
    fail('engine.startup.failed', 'recorded before');
    service.setWorkspace(setupWorkspace(A, { persist: false }));
    fail('project.clone.failed', 'recorded in A');
    service.setWorkspace(setupWorkspace(B, { persist: false }));
    fail('project.install.failed', 'recorded in B');
    service.shutdown();
    process.exit(0);
  `);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(ours(instanceRecords(r.home)), ['recorded before']);
  assert.deepEqual(ours(workspaceRecords(r.a)), ['recorded in A']);
  assert.deepEqual(ours(workspaceRecords(r.b)), ['recorded in B']);
});

test('#1006 a change refused because runs are in progress keeps the records in the open workspace', async (t) => {
  const r = await runCase(t, `
    const area = engine('service/areas/workspace')({ isRunning: () => true });
    openWorkspaceEvents(A);
    try { area.setWorkspace({ root: B }); } catch (e) { console.log('refused: ' + e.message); }
    fail('project.clone.failed', 'recorded after the refusal');
    process.exit(0);
  `);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /refused: .*while workflows are running/);
  assert.deepEqual(ours(workspaceRecords(r.a)), ['recorded after the refusal']);
  assert.equal(fs.existsSync(path.join(r.b, 'events')), false);
});
