// #829 Whole simulated write-doc runs. The automatic review finishes before the writer gate,
// which still accepts the owner's edits and sign-off.
require('../../../domains/run').useRunComposition(); // #499: these tests start runs, so they hand the run its composition
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WorkflowRun } = require('../../../engine/workflow');

process.env.CRAFTORIO_MOCK_DELAY_SCALE = '0.02';
const { root, until } = require('../../engine-helpers');

const FILE = path.join(root, 'workflows', 'write-doc.yaml');

function startRun(t, inputs = {}) {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'proj-366-'));
  const runsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-366-'));
  t.after(() => {
    fs.rmSync(project, { recursive: true, force: true });
    fs.rmSync(runsDir, { recursive: true, force: true });
  });
  const run = new WorkflowRun({
    file: FILE,
    inputs: { project_path: project, item: '2026-12-06-export-csv', document: 'intent', ...inputs },
    mock: true, runsDir,
  });
  const events = [];
  run.on('event', (ev) => events.push(ev));
  let done = false;
  const started = run.start().finally(() => { done = true; });
  t.after(async () => { if (!done) { run.stop(); await started.catch(() => {}); } });
  return { run, events, started, isDone: () => done };
}

const gates = (events, stepId) => events.filter((e) => e.type === 'approval.requested' && (!stepId || e.step_id === stepId));
const visits = (events, stepId) => events.filter((e) => e.type === 'step.started' && e.step_id === stepId).length;
const transitions = (events) => events.filter((e) => e.type === 'step.transition').map((e) => `${e.from}>${e.to}`);
const choiceIds = (gate) => (gate?.choices || []).map((c) => (typeof c === 'string' ? c : c.id));
const reviewOutputs = (events) => events.filter((e) => e.type === 'step.finished' && e.step_id === 'automatic_review' && e.output);

// waits for the n-th gate of the run (any step) and returns it, or fails naming where the run is
async function nthGate(events, n, isDone) {
  await until(() => gates(events).length >= n || isDone(), 30000);
  const g = gates(events)[n - 1];
  assert.ok(g, `no gate #${n}; the run ended: ${transitions(events).join(', ')}`);
  return g;
}

test.describe('#829 write-doc: the draft reaches the editor reviewed', { concurrency: true }, () => {
  test('#829 one writer: the review runs right after the draft, and the first gate is the edit gate', async (t) => {
    const { events, isDone } = startRun(t);
    const first = await nthGate(events, 1, isDone);
    assert.equal(first.step_id, 'edit', `first gate at ${first.step_id}`);
    const walk = transitions(events);
    assert.equal(walk.includes('draft>automatic_review'), true, walk.join(', '));
    assert.equal(walk.includes('draft>edit'), false, walk.join(', '));
    const [review] = reviewOutputs(events);
    assert.ok(review, `no review output before the edit gate: ${walk.join(', ')}`);
    assert.equal(Array.isArray(review.output.fixes), true);
    assert.equal(visits(events, 'automatic_review'), 1);
  });

  test('#829 Arena mode (two writers): compete, then draft, then the review, before the edit gate', async (t) => {
    const { events, isDone } = startRun(t, { writers: '2' });
    const first = await nthGate(events, 1, isDone);
    assert.equal(first.step_id, 'edit', `first gate at ${first.step_id}`);
    const walk = transitions(events);
    assert.deepEqual(['compete>draft', 'draft>automatic_review'].filter((x) => !walk.includes(x)), [], walk.join(', '));
    assert.equal(reviewOutputs(events).length, 1, walk.join(', '));
  });

  test('#829 a writer request leaves the same edit gate open without sending the document back to review', async (t) => {
    const { run, events, isDone } = startRun(t);
    const first = await nthGate(events, 1, isDone);
    assert.equal(first.step_id, 'edit');
    assert.deepEqual(choiceIds(first), ['accept', 'stop']);
    await run.requestEdit(first.approval_id, 'Shorten the problem to one sentence.');
    assert.deepEqual(run.pendingGates().map((g) => [g.step_id, g.approval_id]), [['edit', first.approval_id]]);
    assert.equal(visits(events, 'automatic_review'), 1);
  });

  test('#829 accept at the edit gate after a request signs off without running the reviewer again', async (t) => {
    const { run, events, started, isDone } = startRun(t);
    const first = await nthGate(events, 1, isDone);
    assert.equal(first.step_id, 'edit', `first gate at ${first.step_id}`);
    assert.equal(choiceIds(first).includes('accept'), true, `edit gate choices: ${choiceIds(first).join(', ')}`);

    await run.requestEdit(first.approval_id, 'Clarify the file encoding in the existing requirement.');
    assert.equal(run.resolveApproval(first.approval_id, 'accept', 'user'), true);
    // an approval (sign-off) gate after the edit is allowed: answered accept
    const onGate = (ev) => {
      if (ev.type === 'approval.requested' && ev.step_id === 'approval') setImmediate(() => run.resolveApproval(ev.approval_id, 'accept', 'user'));
    };
    run.on('event', onGate);
    const later = gates(events).slice(1).find((g) => g.step_id === 'approval');
    if (later) run.resolveApproval(later.approval_id, 'accept', 'user');
    await started;

    const finished = events.find((e) => e.type === 'workflow.finished');
    assert.equal(finished?.status, 'success', transitions(events).join(', '));
    assert.equal(visits(events, 'automatic_review'), 1, transitions(events).join(', '));
    assert.equal(transitions(events).includes('edit>review'), false, transitions(events).join(', '));
    assert.deepEqual(gates(events).map((g) => g.step_id).filter((s) => s === 'edit'), ['edit']);
  });
});
