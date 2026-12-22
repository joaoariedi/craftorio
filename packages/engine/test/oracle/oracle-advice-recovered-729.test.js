// #729: a gate kept across a restart keeps the advice it already has: the wake-ups emit no thinking for it
// (the gate turn emits one only when the gate still needs an analysis).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createWake } = require('../../domains/oracle/oracle-wake');
const { gateRun, RUN_ID, APPROVAL_ID } = require('../fixtures/oracle-gate-714');

function wakeOf(t) {
  const run = gateRun(t);
  const events = new EventEmitter();
  const advices = [];
  const batches = [];
  const wake = createWake({
    events,
    settings: () => ({}),
    file: () => path.join(run.root, 'wake.json'),
    runFolder: () => run.runDir,
    onWake: (batch) => { batches.push(batch); return {}; },
    onAdvice: (runId, approvalId, advice) => { advices.push({ runId, approvalId, advice }); },
    batchMs: 60000,
  });
  t.after(() => wake.stop());
  return { run, events, wake, advices, batches };
}

test('#729 a live gate gets a thinking advice from the wake-ups', async (t) => {
  const { run, events, wake, advices, batches } = wakeOf(t);
  events.emit('run:event', run.events.at(-1));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(advices.map((a) => a.advice.state), ['thinking']);
  await wake.flush();
  assert.equal(batches.flatMap((b) => b.gates ?? [])[0]?.thinkingSent, true);
});

test('#729 a gate kept across a restart gets no thinking from the wake-ups (the gate turn sends it when needed)', async (t) => {
  const { run, events, wake, advices, batches } = wakeOf(t);
  const recovery = {
    type: 'run.recovered', ts: '2026-12-12T10:01:01Z', run_id: RUN_ID, step_id: 'test_failed',
    gate: true, kept_gate: APPROVAL_ID, lost_turns: [],
  };
  run.writeEvents([...run.events, recovery]);
  events.emit('run:event', recovery);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(advices, []);
  await wake.flush();
  const gate = batches.flatMap((b) => b.gates ?? [])[0];
  assert.ok(gate, 'a kept gate without an analysis is still analysed');
  assert.notEqual(gate.thinkingSent, true);
});

test('#729 a gate kept across a restart that was already analysed gets no new advice', async (t) => {
  const { run, events, wake, advices, batches } = wakeOf(t);
  const recovery = {
    type: 'run.recovered', ts: '2026-12-12T10:01:01Z', run_id: RUN_ID, step_id: 'test_failed',
    gate: true, kept_gate: APPROVAL_ID, lost_turns: [],
  };
  run.writeEvents([
    ...run.events,
    { type: 'oracle.gate_analysis', ts: '2026-12-12T10:00:30Z', run_id: RUN_ID, approvalId: APPROVAL_ID, text: 'Analysed before the restart.' },
    { type: 'oracle.advice', ts: '2026-12-12T10:00:31Z', run_id: RUN_ID, approval_id: APPROVAL_ID, oracleAdvice: { state: 'ready', option: 'approve', reason: 'Red on main too.', confidence: 'high', level: 2, evidence: [] } },
    recovery,
  ]);
  events.emit('run:event', recovery);
  await new Promise((resolve) => setImmediate(resolve));
  await wake.flush();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(advices.map((a) => a.advice.state), [], 'no thinking, none or failed over the recorded ready advice');
  assert.equal(batches.flatMap((b) => b.gates ?? []).length, 0, 'the analysed gate is not sent to the Oracle again');
});

test('#729 a run:event listener added after the wake-ups gets approval.requested before its thinking advice', async (t) => {
  const run = gateRun(t);
  const events = new EventEmitter();
  const wake = createWake({
    events,
    settings: () => ({}),
    file: () => path.join(run.root, 'wake.json'),
    runFolder: () => run.runDir,
    onWake: () => ({}),
    // as the service does: the advice goes out on the same bus
    onAdvice: (runId, approvalId, advice) => {
      events.emit('run:event', { type: 'oracle.advice', run_id: runId, approval_id: approvalId, oracleAdvice: advice });
    },
    batchMs: 60000,
  });
  t.after(() => wake.stop());
  const seen = [];
  events.on('run:event', (ev) => seen.push(`${ev.type}${ev.oracleAdvice ? `:${ev.oracleAdvice.state}` : ''}`));

  const gate = run.events.at(-1);
  assert.equal(gate.type, 'approval.requested');
  events.emit('run:event', gate);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(seen, ['approval.requested', 'oracle.advice:thinking']);
});
