// #657: when the import graph's worker thread cannot start, the work is done on the engine's thread, which holds
// every screen again: the answer is the same, and the log says why (packages/engine/engine/import-graph.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const workerThreads = require('worker_threads');
const { makeRepo } = require('../repo-workflow-fixtures-485');

// before import-graph.js loads: worker-client.js takes the class when it is required
workerThreads.Worker = /** @type {any} */ (class { constructor() { throw new Error('no thread left'); } });
const { testMap } = require('../../engine/import-graph');

test('#657 a worker that cannot start: the map is still built, and the reason is logged', async (t) => {
  const { dir } = makeRepo(t, { 'package.json': '{"name":"fx"}\n', 'src/a.js': 'module.exports = 1;\n', 'test/a.test.js': "require('../src/a');\n" });
  const logged = t.mock.method(console, 'error', () => {});
  const map = await testMap({ root: dir });
  assert.deepEqual(Object.keys(map.sources), ['src/a.js']);
  assert.deepEqual(logged.mock.calls.map((c) => c.arguments), [['import graph worker:', 'no thread left']]);
});
