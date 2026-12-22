// #789: cleanupWorktrees (packages/engine/engine/worktree.js runState) keeps the worktree folder of a
// paused run a later run continued (summary `resumed`, resumed_by.run_id) while that run is live or
// ended paused, along the whole chain; once the chain ended otherwise the folder goes. Throwaway
// repositories, no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { prepareWorktree, cleanupWorktrees, runState } = require('../../engine/worktree');
const { endedRun, fixture } = require('../worktree-helpers');

const A = '20261214-100000-runa0001';
const B = '20261214-110000-runb0002';
const C = '20261214-120000-runc0003';
const resumedBy = (runId) => ({ status: 'resumed', resumed_by: { run_id: runId, at: '2026-12-14T11:00:00.000Z' } });
// a run that resumed `from`: it works in the worktree folder named after `from`
const resumer = (from) => ({ events: [{ ts: new Date().toISOString(), type: 'workflow.started', resumed_from: { run_id: from } }] });

async function chain(t) {
  const f = fixture(t);
  const runsDir = path.join(f.tmp, 'runs');
  const dir = path.join(f.worktrees, A);
  await prepareWorktree({ repo: f.repo, base: 'main', dir });
  return { f, runsDir, dir };
}

test('cleanupWorktrees (#789): pause A, resume in B, pause B: A\'s worktree folder stays for B', async (t) => {
  const { f, runsDir, dir } = await chain(t);
  endedRun(runsDir, A, { summary: resumedBy(B) });
  endedRun(runsDir, B, { summary: { status: 'paused', worktree: { dir } }, ...resumer(A) });
  assert.equal(runState(path.join(runsDir, A)).live, true);
  const removed = await cleanupWorktrees({ worktreesDir: f.worktrees, runsDir, active: [] });
  assert.deepEqual(removed, []);
  assert.equal(fs.existsSync(dir), true);
});

test('cleanupWorktrees (#789): a longer chain A → B → C with C paused keeps A\'s folder', async (t) => {
  const { f, runsDir, dir } = await chain(t);
  endedRun(runsDir, A, { summary: resumedBy(B) });
  endedRun(runsDir, B, { summary: { ...resumedBy(C), worktree: { dir } }, ...resumer(A) });
  endedRun(runsDir, C, { summary: { status: 'paused', worktree: { dir } }, ...resumer(A) });
  const removed = await cleanupWorktrees({ worktreesDir: f.worktrees, runsDir, active: [] });
  assert.deepEqual(removed, []);
  assert.equal(fs.existsSync(dir), true);
});

test('cleanupWorktrees (#789): once the run that continued A ended otherwise, A\'s folder goes', async (t) => {
  const { f, runsDir, dir } = await chain(t);
  endedRun(runsDir, A, { summary: resumedBy(B) });
  endedRun(runsDir, B, { summary: { status: 'failed', worktree: { dir } }, ...resumer(A) });
  assert.equal(runState(path.join(runsDir, A)).live, false);
  const removed = await cleanupWorktrees({ worktreesDir: f.worktrees, runsDir, active: [] });
  assert.equal(removed.length, 1);
  assert.equal(fs.existsSync(dir), false);
});

test('runState (#789): two runs naming each other as resumed_by end the walk, not live', (t) => {
  const f = fixture(t);
  const runsDir = path.join(f.tmp, 'runs');
  endedRun(runsDir, A, { summary: resumedBy(B) });
  endedRun(runsDir, B, { summary: resumedBy(A) });
  assert.equal(runState(path.join(runsDir, A)).live, false);
});
