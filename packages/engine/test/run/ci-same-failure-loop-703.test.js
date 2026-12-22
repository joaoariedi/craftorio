// #703 regression, written before the fix: a PR whose only red check is the same failure after each correction
// (the team's commit subject rule against the engine's own clean_history subject, which neither ci_pusher nor the
// developer would rewrite) looped in `ci`: the agent answered failed, the developer pushed nothing, the PR watcher
// read the same head and the same red and handed it back again, round after round with no question (craftorio-demo#81,
// 5 rounds in 12 minutes). The same failure handed back twice with no new commit must open a gate instead of a third
// round to the developer.
// Seams: WorkflowRun with an injected `probe` (as ci-fix-wait-447.test.js), fixtures/wait.yaml (its ci step has no
// max_visits: only the engine's own guard can stop the loop), its events; the test stops the run at a third delegation.
require('../../domains/run').useRunComposition(); // #499: these tests start runs, so they hand the run its composition
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WorkflowRun } = require('../../engine/workflow');

process.env.CRAFTORIO_MOCK_DELAY_SCALE = process.env.CRAFTORIO_MOCK_DELAY_SCALE || '0.05';

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'wait.yaml');
const SUBJECT_LOG = 'commits: subject too long (52 > 50): fix: accept amounts typed with a decimal comma (#75)';

const job = (name, status, conclusion = null, log = null) => ({ id: name, name, status, conclusion, log_available: !!log, log });
// the head never moves: neither agent pushes anything
const SAME_RED = {
  state: 'failed',
  detail: 'checks failed: commits',
  snapshot: { state: 'open', head: 'f591f6c', base: { ref: 'main', head: 'b1' }, behind: false, conflict: false, jobs: [job('commits', 'completed', 'failure', SUBJECT_LOG), job('test', 'completed', 'success')], comments: [] },
};

test('#703 the same CI failure handed back twice with no new commit opens a gate instead of a third round', { timeout: 60000 }, async (t) => {
  const runsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-703-'));
  t.after(() => fs.rmSync(runsDir, { recursive: true, force: true }));
  const run = new WorkflowRun({
    file: FIXTURE, inputs: {}, mock: true, runsDir,
    // ci turns: open the PR (pending), then the same red each time it is woken
    mockSequences: { ci_status: ['pending', 'failed', 'failed', 'failed', 'failed', 'failed'], state: ['ready'] },
    probe: async (args) => (args.baseline ? {} : (args.probe === 'pr_checks' ? SAME_RED : { state: 'pending', detail: 'open' })),
  });
  const events = [];
  let delegations = 0;
  let stoppedAtThird = false;
  run.on('event', (ev) => {
    events.push(ev);
    if (ev.type === 'approval.requested') setImmediate(() => run.resolveApproval(ev.approval_id, false));
    // the bug: a third round to the developer for the same red on the same head; the loop has no end here
    if (ev.type === 'session.message_sent' && ev.step_id === 'ci:delegate' && ++delegations === 3) {
      stoppedAtThird = true;
      setImmediate(() => run.stop());
    }
  });
  await run.start();
  const trace = events.filter((e) => (e.type === 'session.message_sent' && e.step_id?.startsWith('ci')) || (e.type === 'step.probe' && e.step_id === 'ci') || e.type === 'approval.requested')
    .map((e) => (e.type === 'step.probe' ? `probe:${e.action}` : e.type === 'approval.requested' ? 'gate' : e.step_id === 'ci' ? 'turn' : 'developer')).join(', ');
  assert.equal(stoppedAtThird, false, `no third round to the developer for the same failure on the same commit, got ${trace}`);
  assert.equal(delegations, 2, 'two rounds for the same failure, then the question');
  const gate = events.find((e) => e.type === 'approval.requested');
  assert.ok(gate, 'a gate asks the owner instead of looping');
  assert.equal(trace.endsWith('turn, developer, probe:poll, probe:poll, probe:agent, turn, gate'), true, trace);
  const said = events.find((e) => e.type === 'log' && e.kind === 'same_failure');
  assert.match(said?.message || '', /the same failure on f591f6c was handed over 2 times and no new commit reached the PR\/MR → stuck/);
  const finished = events.find((e) => e.type === 'workflow.finished');
  assert.equal(finished?.status, 'failed', 'the test rejects the gate: the run ends');
});

// the pipeline's own ci / ci_failed (fragments/pr-pipeline.yaml): the gate says the red came back with no new commit
const PIPELINE = `
apiVersion: craftorio/v1
kind: Workflow
metadata: { name: fixture-same-failure-703 }
inputs:
  base_branch: { type: string, default: develop }
  mode: { type: string, default: remote }
  ci: { type: string, default: pr+release }
  issue: { type: string, default: "" }
  task: { type: string, default: "the task" }
  parent_pr: { type: string, default: "" }
  parent_branch: { type: string, default: "" }
orchestrator:
  supervisor: { enabled: false, on_call: false }
agents:
  ci_pusher: { provider: claude, model: mock-model, session: handoff }
  developer: { provider: claude, model: mock-model, session: handoff }
steps:
  - { id: ci, fragment: pr-pipeline, agent: ci_pusher }
  - { id: ci_failed, fragment: pr-pipeline }
  - { id: pr_monitor, fragment: pr-pipeline }
`;

test('#703 the pipeline\'s ci_failed gate says the same failure came back with no new commit, and how to allow the rewrite', { timeout: 60000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-703-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const file = path.join(dir, 'wf.yaml');
  fs.writeFileSync(file, PIPELINE);
  const run = new WorkflowRun({
    file, inputs: {}, mock: true, runsDir: path.join(dir, 'runs'), skillsDirs: [],
    mockSequences: { ci_status: ['pending', 'failed', 'failed', 'failed', 'failed'], failure_class: ['code'] },
    probe: async (args) => (args.probe === 'pr_monitor' ? { state: 'merged', detail: 'merged' } : SAME_RED),
  });
  const events = [];
  run.on('event', (ev) => {
    events.push(ev);
    if (ev.type === 'approval.requested') setImmediate(() => run.resolveApproval(ev.approval_id, 'stop'));
  });
  await run.start();
  const delegations = events.filter((e) => e.type === 'session.message_sent' && e.step_id === 'ci:delegate');
  assert.equal(delegations.length, 2, 'two rounds, not the five of max_visits');
  assert.match(delegations[0].prompt, /you are\s+allowed to reword those commits \(never one already on `develop`\)/);
  const gates = events.filter((e) => e.type === 'approval.requested');
  assert.equal(gates.length, 1);
  assert.equal(gates[0].step_id, 'ci_failed');
  assert.match(gates[0].message, /^The same failure came back after 2 corrections with no new commit on the PR\/MR \(f591f6c\): the agents changed nothing\./);
  assert.match(gates[0].message, /answer "Correct it like this" allowing the developer to reword them and push with --force-with-lease; else stop the run/);
  assert.equal(events.find((e) => e.type === 'workflow.finished')?.status, 'failed');
});
