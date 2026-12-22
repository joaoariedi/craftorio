// #178: the workspace module's contract (packages/engine/domains/workspace/index.js): every export called with
// a fixture, its result checked against its declared type (helpers/module-contract.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { allowanceOf, checkContract } = require('../helpers/module-contract');

const ENTRY = path.join(__dirname, '..', '..', 'domains', 'workspace', 'index.js');

test('#178 the workspace entry keeps its contract', async (t) => {
  const ws = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-contract-178-')));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true, maxRetries: 3 }));
  const fixtures = {
    appRoot: { args: [] },
    bundledDir: { args: ['workflows'] },
    // #600: the deep analysis's order and its notice
    DEEP_ANALYSES: {},
    deepAnalysisNotice: { args: [{ project: { id: 'demo', name: 'Demo' }, analyses: { security: { status: 'ready', attention: 2 }, quality: { status: 'failed' }, map: { status: 'ready', attention: 0 } } }] },
    engineStallNotice: { args: [{ at: '2026-12-16 15:34', length: '5 min 40 s', work: 'run index rebuild' }] }, // #975
    importGuardEvents: { args: [ws] }, // #1033
    layout: { args: [ws] },
    readSettings: { args: [ws] },
    storeFor: { args: [ws] },
    validateSchema: { args: [{ a: 1 }, { type: 'object', properties: { a: { type: 'string' } } }] },
    writeJsonSafe: { args: [path.join(ws, 'state.json'), { ok: true }] },
  };
  const r = await checkContract({ entryFile: ENTRY, fixtures, allowance: allowanceOf('workspace') });
  assert.deepEqual(r.problems, []);
});
