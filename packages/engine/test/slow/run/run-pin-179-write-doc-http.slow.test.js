// #179: characterization tests pinned before the `run` module is split into a run kernel (loading, transitions,
// sessions, turns, costs, limits), the steps above it and the supervisor. A simulated run of the bundled write-doc
// workflow (the writer-reviewer.yaml alias) goes through the engine server over HTTP (the craftorio-engine bin on a
// scratch workspace, simulation only: test/service/contract/harness.js), a seam above every file the split moves.
// It pins what a client sees today: the steps a mock run walks, the human_edit gate it waits at with its choices,
// and how each answer (accept, stop at the gate, run:stop) ends the run in runs:active, runs:events and runs:list.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startEngine, callChannel } = require('../../service/contract/harness');

const LIMIT = { timeout: 120000 };
let engine = null;

async function call(channel, arg) {
  const res = await callChannel(engine.url, engine.token, channel, arg);
  assert.equal(res.status, 200, `${channel} answered ${res.status}: ${JSON.stringify(res.body).slice(0, 300)}`);
  return res.body.result;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function startRun() {
  const { runId } = await call('run:start', {
    file: 'writer-reviewer.yaml',
    mock: true,
    inputs: { prompt: 'A one-line release note.', goal: 'One clear line.' },
  });
  return runId;
}

// the run's row in runs:active once it waits at a gate (null when it is no longer active), within 30 s
async function untilGate(runId) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const row = (await call('runs:active', null)).find((r) => r.runId === runId) || null;
    if (!row || row.gates.length) return row;
    await sleep(100);
  }
  throw new Error(`run ${runId} reached no gate within 30 s`);
}

// the run's row in runs:list once it is no longer running, within 30 s
async function untilEnded(runId) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const [row] = (await call('runs:list', { ids: [runId] })).runs;
    if (row && row.status !== 'running') return row;
    await sleep(100);
  }
  throw new Error(`run ${runId} did not end within 30 s`);
}

const stepPath = (events) => events.filter((e) => e.type === 'step.started').map((e) => e.step_id);
const transitions = (events) => events.filter((e) => e.type === 'step.transition').map((e) => `${e.from}>${e.to}`);
const finished = (events) => events.filter((e) => e.type === 'workflow.finished').map((e) => e.status);

test.before(async () => {
  engine = await startEngine();
}, LIMIT);

test.after(async () => {
  if (engine) await engine.stop();
});

test('#179 a mock write-doc run walks scope, evidence, draft and review, then waits at the edit gate', LIMIT, async () => {
  const runId = await startRun();
  try {
    const row = await untilGate(runId);
    assert.equal(row.workflow, 'write-doc');
    assert.equal(row.file, 'write-doc.yaml');
    assert.equal(row.mock, true);
    assert.equal(row.status, 'running');
    assert.equal(row.waiting, 1);
    assert.equal(row.projectId, null);
    assert.equal(row.title, 'A one-line release note.');
    assert.equal(row.inputs.prompt, 'A one-line release note.');
    assert.equal(row.inputs.document, 'intent');
    assert.equal(row.inputs.docs_folder, 'docs/work');
    assert.equal(row.gates.length, 1);
    const [gate] = row.gates;
    assert.equal(gate.approval_id, 'a1');
    assert.equal(gate.step_id, 'edit');
    assert.deepEqual(gate.choices.map((c) => c.id), ['accept', 'stop']);
    assert.deepEqual(gate.edit, { agent: 'writer' });
    assert.deepEqual(row.nextTurns.map((t) => [t.agent, t.turn.kind]), [['writer', 'warm'], ['reviewer', 'warm']]); // #580: a Claude reviewer by default

    const events = await call('runs:events', { runId });
    assert.equal(events[0].type, 'workflow.started');
    assert.equal(events[0].workflow, 'write-doc');
    assert.equal(events[0].mock, true);
    assert.deepEqual(events[0].steps.map((s) => `${s.id}:${s.type}`), [
      'scope:agent', 'evidence:screenshots', 'interview:agent', 'interview_answers:human_approval', 'compete:agent',
      'draft:agent', 'automatic_review:agent', 'automatic_apply:agent', 'review:agent', 'edit:human_edit', 'approval:human_approval', 'merge_blocked:human_approval',
      'plan_to_issues:agent', 'file_issues:agent', 'issues_blocked:human_approval',
    ]);
    assert.deepEqual(stepPath(events), ['scope', 'evidence', 'draft', 'review', 'edit']);
    assert.deepEqual(transitions(events), ['scope>evidence', 'evidence>draft', 'draft>review', 'review>edit']);
    assert.deepEqual(events.filter((e) => e.type === 'approval.requested').map((e) => e.step_id), ['edit']);
    assert.deepEqual(finished(events), []);
  } finally {
    await callChannel(engine.url, engine.token, 'run:stop', { runId });
  }
});

test('#179 accepting the edit gate ends the mock run in success with the intent document as its output', LIMIT, async () => {
  const runId = await startRun();
  const gate = (await untilGate(runId)).gates[0];
  assert.equal(await call('approval:resolve', { runId, id: gate.approval_id, answer: 'accept' }), true);
  const row = await untilEnded(runId);
  assert.equal(row.status, 'success');
  assert.equal(row.workflow, 'write-doc');
  assert.equal(row.mock, true);
  // pinned as it is: the empty docs repository leaves a double slash in the document's path
  assert.deepEqual(row.outputs, { document: 'docs/work//intent.md', issue: null, issues: [] });
  assert.equal(row.costUsd, 0);
  assert.equal(row.tokens.total > 0, true); // the mock agents report simulated tokens, at no cost
  assert.equal((await call('runs:active', null)).some((r) => r.runId === runId), false);

  const events = await call('runs:events', { runId });
  assert.deepEqual(stepPath(events), ['scope', 'evidence', 'draft', 'review', 'edit']);
  assert.deepEqual(transitions(events), ['scope>evidence', 'evidence>draft', 'draft>review', 'review>edit', 'edit>end']);
  assert.deepEqual(events.filter((e) => e.type === 'approval.resolved').map((e) => e.step_id), ['edit']);
  assert.deepEqual(events.filter((e) => e.type === 'session.closed').map((e) => e.status), ['success', 'success', 'success']);
  assert.deepEqual(finished(events), ['success']);
});

test('#179 run:stop at the edit gate cancels the run and leaves no active run', LIMIT, async () => {
  const runId = await startRun();
  await untilGate(runId);
  assert.equal(await call('run:stop', { runId }), true);
  const row = await untilEnded(runId);
  assert.equal(row.status, 'cancelled');
  assert.equal(row.outputs === null || typeof row.outputs === 'object', true);
  assert.equal((await call('runs:active', null)).some((r) => r.runId === runId), false);
});

test('#179 answering stop at the edit gate ends the run without accepting', LIMIT, async () => {
  const runId = await startRun();
  const gate = (await untilGate(runId)).gates[0];
  assert.equal(await call('approval:resolve', { runId, id: gate.approval_id, answer: 'stop' }), true);
  const row = await untilEnded(runId);
  assert.equal(row.status, 'cancelled');
  const events = await call('runs:events', { runId });
  assert.deepEqual(stepPath(events), ['scope', 'evidence', 'draft', 'review', 'edit']);
  assert.deepEqual(transitions(events), ['scope>evidence', 'evidence>draft', 'draft>review', 'review>edit', 'edit>end']);
  assert.deepEqual(finished(events), ['cancelled']);
});

test('#179 approval:resolve refuses a call without the gate id (HTTP 400)', LIMIT, async () => {
  const res = await callChannel(engine.url, engine.token, 'approval:resolve', { runId: '20261209-000000-00000000', answer: 'accept' });
  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'Invalid arguments for approval:resolve: id: required.');
});
