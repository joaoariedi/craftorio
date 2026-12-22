// #789: a resumed run shows once in the queue. Resuming a paused run starts a new run whose
// workflow.started carries `resumed_from`; the old run must say it was continued, by which run and
// when (an event `workflow.resumed` { resumed_by: { run_id, at } } and summary.json
// `status: 'resumed'` with the same `resumed_by`), so the lists (runs:list's status) never offer it
// again as a paused run waiting for the person. A paused run nobody resumed still lists as paused.
// Seam: the service's run:pause and runs:resume channels on the mock fixture-resume workflow
// (plan → approve gate → work), paused at its gate and resumed there, so the new run waits at it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { makeResumeService } = require('./helpers');

const DEADLINE_MS = 20000;

// The first pushed event matching `pred` from now on, or a rejection naming `what` at the deadline.
function waitFor(service, pred, what) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { service.events.off('run:event', on); reject(new Error(`timed out waiting for ${what}`)); }, DEADLINE_MS);
    function on(ev) {
      if (!pred(ev)) return;
      clearTimeout(timer);
      service.events.off('run:event', on);
      resolve(ev);
    }
    service.events.on('run:event', on);
  });
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const readEvents = (runDir) => fs.readFileSync(path.join(runDir, 'events.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

// The runs the sidebar's queue lists as needing the person or in progress (run-meta.js navRunsList:
// running, failed, interrupted or paused, or waiting at a gate), from what the engine says of them.
async function queueEntries(api) {
  const waiting = new Set(api['runs:active']().filter((r) => r.waiting > 0).map((r) => r.runId));
  const rows = (await api['runs:list']()).runs;
  return rows.filter((r) => ['running', 'failed', 'interrupted', 'paused'].includes(r.status) || waiting.has(r.runId)).map((r) => r.runId);
}

// A run of fixture-resume paused at its gate: { runId, runDir }
async function pausedAtGate(service, api) {
  const gate = waitFor(service, (e) => e.type === 'approval.requested', 'the gate');
  const started = await api['run:start']({ file: 'fixture-resume.yaml', inputs: {}, mock: true });
  assert.equal((await gate).step_id, 'approve');
  const end = waitFor(service, (e) => e.run_id === started.runId && e.type === 'workflow.finished', 'the pause');
  api['run:pause']({ runId: started.runId });
  assert.equal((await end).status, 'paused');
  return started;
}

test('#789 pause → resume: the old run says it was resumed and by which run; the queue lists one entry', async (t) => {
  const { service, api } = makeResumeService(t);
  const old = await pausedAtGate(service, api);
  assert.deepEqual(await queueEntries(api), [old.runId], 'before the resume the paused run waits for the person');

  const again = waitFor(service, (e) => e.type === 'approval.requested', 'the gate asked again');
  const told = waitFor(service, (e) => e.type === 'workflow.resumed', 'the windows told');
  const resumed = await api['runs:resume']({ runId: old.runId });
  assert.equal((await again).run_id, resumed.runId);
  const pushed = await told;
  assert.deepEqual([pushed.run_id, pushed.resumed_by?.run_id], [old.runId, resumed.runId], 'the windows hear it as the old run\'s event');

  const summary = readJson(path.join(old.runDir, 'summary.json'));
  assert.equal(summary.status, 'resumed', 'the old run is no longer paused');
  assert.equal(summary.resumed_by?.run_id, resumed.runId, 'the old run names the run that continued it');
  assert.ok(Date.parse(summary.resumed_by?.at), 'and when');

  const last = readEvents(old.runDir).at(-1);
  assert.equal(last.type, 'workflow.resumed');
  assert.equal(last.resumed_by?.run_id, resumed.runId);

  const row = (await api['runs:list']({ ids: [old.runId] })).runs[0];
  assert.equal(row.status, 'resumed');
  assert.deepEqual(await queueEntries(api), [resumed.runId], 'one queue entry: the run that continued it');
  const home = await api['runs:overview']();
  assert.deepEqual([...home.waiting, ...home.live, ...home.ended].map((r) => r.runId), [resumed.runId], 'the Home lists the run line once');
});

test('#789 a paused run nobody resumed still lists as paused', async (t) => {
  const { service, api } = makeResumeService(t);
  const old = await pausedAtGate(service, api);
  assert.equal(readJson(path.join(old.runDir, 'summary.json')).status, 'paused');
  assert.equal((await api['runs:list']({ ids: [old.runId] })).runs[0].status, 'paused');
  const options = await api['runs:resumeOptions']({ runId: old.runId });
  assert.equal(options.paused?.step, 'approve', 'Resume still continues at the gate it paused at');
});
