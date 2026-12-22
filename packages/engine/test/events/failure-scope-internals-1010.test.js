// #1010 (R15/R18): a channel's failure scope (packages/engine/service/index.js failureScope) ends with the call that
// opened it. Work the call started that outlives it (a server created inside a call, a listener's later request)
// inherits the async context but not the scope: the same value thrown by two later calls is two occurrences.
// After shutdown() the scope's storage is disabled and the channels still answer as before.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { AsyncResource } = require('async_hooks');
const { makeService } = require('../service/helpers');
const { installedFronts } = require('../../service/fronts');
const { disconnect, inject, probeFront, runCase } = require('../helpers/failure-injection');

// the probe front plus a channel that hands its async context to the test (globalThis.__scope1010)
function installed(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'failure-scope-1010-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = probeFront(root);
  fs.writeFileSync(path.join(dir, 'engine', 'channels', 'leak.js'), [
    "module.exports = () => [{ channel: 'probe:leak', method: 'probeLeak', schema: { result: { type: 'object' } }, fn: () => { globalThis.__scope1010(); return { ok: true }; } }];",
    '',
  ].join('\n'));
  return installedFronts(root);
}

const failuresOf = (records) => records.filter((r) => r.kind === 'failure').reduce((sum, r) => sum + r.count, 0);

async function throwTwice(service, value) {
  for (let i = 0; i < 2; i += 1) {
    inject(value);
    try { service.api['probe:fail'](); } catch { /* the caller's error, unchanged */ }
  }
}

test('#1010 calls started from inside an ended call open their own scope: the same thrown value twice is two records', async (t) => {
  t.after(disconnect);
  t.after(() => { delete globalThis.__scope1010; });
  const { service } = makeService(t, { installed: installed(t) });
  let inCall;
  // what the call leaves behind: a function bound to its async context, run after the call has answered
  globalThis.__scope1010 = () => { inCall = AsyncResource.bind((fn) => fn()); };
  service.api['probe:leak']();
  const kase = { make: () => 'scope 1010 exploded', hub: 'connected' };
  const { records } = await runCase(kase, async (thrown) => { inCall(() => throwTwice(service, thrown)); });
  assert.equal(failuresOf(records), 2, JSON.stringify(records.map((r) => [r.name, r.count])));
});

test('#1010 two independent calls throwing the same primitive are two records', async (t) => {
  t.after(disconnect);
  const { service } = makeService(t, { installed: installed(t) });
  const { records } = await runCase({ make: () => 'scope 1010 twice', hub: 'connected' }, (thrown) => throwTwice(service, thrown));
  assert.equal(failuresOf(records), 2);
});

test('#1010 after shutdown the channels answer as before, unscoped', async (t) => {
  const { service } = makeService(t, { installed: installed(t) });
  service.shutdown();
  assert.deepEqual(service.api['probe:ok'](), { ok: true });
  const err = new Error('after shutdown');
  inject(err);
  assert.throws(() => service.api['probe:fail'](), (thrown) => thrown === err);
});
