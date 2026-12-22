// #714: live and restored approvals wake a gate analysis with the saved evidence.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createWake } = require('../../domains/oracle/oracle-wake');
const { gateRun, RUN_ID, APPROVAL_ID, HEADER_FAILURE } = require('../fixtures/oracle-gate-714');

function wakeOf(t, opts = {}) {
  const run = gateRun(t);
  const events = new EventEmitter();
  const batches = [];
  const wake = createWake({
    events,
    settings: () => ({}),
    file: () => path.join(run.root, 'wake.json'),
    runFolder: (runId) => {
      assert.equal(runId, RUN_ID);
      return run.runDir;
    },
    onWake: (batch) => { batches.push(batch); return {}; },
    batchMs: 60000,
    ...opts,
  });
  t.after(() => wake.stop());
  return { run, events, batches, wake };
}

test('#714 a new approval sends the gate brief with evidence from the run', async (t) => {
  const { run, events, wake, batches } = wakeOf(t);
  events.emit('run:event', run.events.at(-1));
  await wake.flush();

  const gate = batches.flatMap((batch) => batch.gates ?? [])[0];
  assert.ok(gate, 'the Oracle receives a gate analysis rather than the old headline batch');
  assert.equal(gate.runId, RUN_ID);
  assert.equal(gate.approvalId, APPROVAL_ID);
  assert.ok(gate.brief.includes(HEADER_FAILURE[0]));
  assert.ok(gate.brief.includes('Keep the original HTTP status'));
});

// The Oracle is not busy yet while the gate's issue is read (gh, slow on a cold start): whoever waits for the
// wake-up (the Oracle drills) must not take that moment for its end.
test('#657 a batch stays pending while its gate\'s evidence is read, until the Oracle took it', async (t) => {
  let issueRead = (/** @type {any[]} */ _issues) => {};
  const { run, events, wake, batches } = wakeOf(t, { issuesOf: () => new Promise((resolve) => { issueRead = resolve; }) });
  events.emit('run:event', { type: 'supervisor.decision', run_id: RUN_ID, action: 'escalate' });
  events.emit('run:event', run.events.at(-1));
  const flushed = wake.flush();

  assert.equal(wake.pending().length, 2);
  assert.equal(batches.length, 0);
  issueRead([]);
  await flushed;
  assert.equal(batches.length, 1);
  assert.deepEqual(wake.pending(), []);
});

test('#714 restoring an unanswered gate wakes one analysis for its original approval ID', async (t) => {
  const { run, events, wake, batches } = wakeOf(t);
  const recovery = {
    type: 'run.recovered', ts: '2026-12-12T10:01:01Z', run_id: RUN_ID, step_id: 'test_failed',
    gate: true, kept_gate: APPROVAL_ID, lost_turns: [],
  };
  run.writeEvents([...run.events, recovery]);

  events.emit('run:event', recovery);
  await wake.flush();
  events.emit('run:event', { ...recovery, ts: '2026-12-12T10:02:00Z' });
  await wake.flush();

  const gates = batches.flatMap((batch) => batch.gates ?? []);
  assert.deepEqual(gates.map((gate) => gate.approvalId), [APPROVAL_ID]);
  assert.ok(gates[0].brief.includes(HEADER_FAILURE[0]));
});
