// #178: the run module's contract (packages/engine/domains/run/index.js): every export called with a fixture,
// its result checked against its declared type (helpers/module-contract.js).
require('../../domains/run').useRunComposition(); // #499: these tests start runs, so they hand the run its composition
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { allowanceOf, checkContract } = require('../helpers/module-contract');

const ENTRY = path.join(__dirname, '..', '..', 'domains', 'run', 'index.js');

test('#178 the run entry keeps its contract', async (t) => {
  const runDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'run-contract-178-')));
  t.after(() => fs.rmSync(runDir, { recursive: true, force: true, maxRetries: 3 }));
  fs.writeFileSync(path.join(runDir, 'events.jsonl'), `${JSON.stringify({ ts: '2026-12-01T10:00:00.000Z', type: 'run_started', workflow: 'feature', task: 'x' })}\n`);
  fs.mkdirSync(path.join(runDir, 'runs', 'r1'), { recursive: true });
  fs.copyFileSync(path.join(runDir, 'events.jsonl'), path.join(runDir, 'runs', 'r1', 'events.jsonl'));
  const fixtures = {
    artifactIndex: { args: [runDir] },
    findRun: { args: [path.join(runDir, 'runs'), 'r1'] }, // #785 the one run of a runs folder
    hold: { args: [path.join(runDir, 'held.json')] }, // #1001 a one-process record
    listRuns: { args: [path.join(runDir, 'runs')] }, // #859 a runs folder with one run
    ownerAlive: { args: [{ pid: process.pid, host: os.hostname(), heartbeat_at: new Date().toISOString() }] },
    prOfOutput: { args: [{ pr_url: 'https://github.com/acme/shop/pull/3' }] },
    readOwner: { args: [runDir] },
    readRunRecord: { args: [runDir] },
    readRunSummary: { args: [runDir] },
    regressionLine: { args: [{ step: 'develop', workflow: 'feature', seconds: 600, usual: 300, ratio: 2 }] },
    reviewRefusal: { args: ['{"verdict":"changes_requested"}'] },
    stepRegressions: { args: [[]] },
    useRunComposition: { args: [] },
  };
  const r = await checkContract({ entryFile: ENTRY, fixtures, allowance: allowanceOf('run') });
  assert.deepEqual(r.problems, []);
});
