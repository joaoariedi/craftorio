// #1006: the desktop app keeps its failures from its first moment. apps/desktop/host/main.js runs in plain Node with a
// stand-in for electron (test/fixtures/electron-1006-preload.js), on a scratch home: a failure while the app opens is in
// ~/.craftorio/events/<instanceId>/ and still ends the process as before. Electron's own dialog, quit and restart are
// not seen here: a simulated start of the app (scripts/smoke.js) shows them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { instanceRecords, run, scratch } = require('../../../../packages/engine/test/helpers/startup-events-1006');

const MAIN = path.join(__dirname, '..', '..', 'host', 'main.js');
const PRELOAD = path.join(__dirname, '..', 'fixtures', 'electron-1006-preload.js');
const LIMIT = { timeout: 120e3 };

function open(t, fail) {
  const s = scratch(t);
  const env = { ...s.env, CRAFTORIO_WORKSPACE: path.join(s.dir, 'workspace'), ELECTRON_1006_FAIL: fail };
  return run(t, ['--require', PRELOAD, MAIN], env).then((ended) => ({ ...s, ...ended }));
}

test('#1006 an error while the app opens is saved as engine.startup.failed, with no project and no run, and still thrown', LIMIT, async (t) => {
  const r = await open(t, 'ready');
  assert.equal(r.code, 1, r.stderr);
  assert.match(r.stderr, /the keyring is locked 1006/);
  const [record, ...others] = instanceRecords(r.home).filter((x) => x.name === 'engine.startup.failed');
  assert.equal(others.length, 0);
  assert.match(String(record?.cause), /the keyring is locked 1006/);
  assert.deepEqual([record.scope.projectId, record.scope.runId], [null, null]);
});

test('#1006 an engine module that fails to load is recorded: the hub starts before the other engine modules', LIMIT, async (t) => {
  const r = await open(t, '@craftorio/engine/engine/providers');
  assert.equal(r.code, 1, r.stderr);
  assert.match(r.stderr, /this module is broken 1006/);
  assert.deepEqual(instanceRecords(r.home).map((x) => x.name), ['engine.process.crashed']);
});

test('#1006 the events start after the broken-pipe guard and the legacy environment, and nothing handles a fatal error', () => {
  const src = fs.readFileSync(MAIN, 'utf8');
  const started = src.search(/\bstartEvents\(/);
  assert.ok(started >= 0, 'main.js calls startEvents()');
  assert.ok(src.search(/\bignoreBrokenPipe\(/) < started);
  assert.ok(src.indexOf('domains/workspace/legacy-env') < started);
  assert.doesNotMatch(src, /\.(?:on|once|addListener)\(\s*['"](?:uncaughtException|unhandledRejection)['"]/);
});
