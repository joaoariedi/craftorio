// Shared by the engine test files: mock runs of the bundled workflows and of small fixtures, and the
// child-workflow YAMLs. Exports functions and constants only: a test registered here would run
// again in every file requiring it (#305, guarded by test/test-suite-layout-305-306.test.js).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WorkflowRun } = require('../engine/workflow');
const { runUntilStall } = require('./helpers/run-watch');
const { simInputs } = require('./helpers/sim-inputs');

const root = path.join(__dirname, '..', '..', '..');
// #648: writer-reviewer.yaml and ai-arena.yaml left workflows/ (aliases of write-doc); their own tests read these copies
const LEGACY = path.join(__dirname, 'fixtures', 'legacy');
async function runLoopBlocked(t, mockSequences) {
  const runsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-'));
  t.after(() => fs.rmSync(runsDir, { recursive: true, force: true }));
  const run = new WorkflowRun({ file: path.join(__dirname, 'fixtures', 'loop-blocked.yaml'), inputs: {}, mock: true, runsDir, mockSequences });
  const events = [];
  run.on('event', (ev) => {
    events.push(ev);
    if (ev.type === 'approval.requested') setImmediate(() => run.resolveApproval(ev.approval_id, false));
  });
  await run.start();
  return { run, events, finished: events.find((e) => e.type === 'workflow.finished') };
}
async function runConditionalAction(t, cleanup) {
  const runsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-'));
  t.after(() => fs.rmSync(runsDir, { recursive: true, force: true }));
  const run = new WorkflowRun({ file: path.join(__dirname, 'fixtures', 'conditional-action.yaml'), inputs: { cleanup }, mock: true, runsDir, skillsDirs: [] });
  const events = [];
  run.on('event', (ev) => {
    events.push(ev);
    if (ev.type === 'approval.requested') setImmediate(() => run.resolveApproval(ev.approval_id, true));
  });
  await run.start();
  return events.filter((e) => e.type === 'action.executed');
}
// Full development flow in mock mode: feature.yaml in Remote mode by default (#630: the old
// software-development.yaml; the caller's inputs win). Gates get `answers[step]` (default: approve /
// first choice), like --auto-approve. `answers[step]` (and `feedback[step]`) may be a list, one
// per visit to that gate (shifted as it is visited again; the last one repeats past the end).
// The rule check runs a trivial command (helpers/sim-inputs.js, for every workflow): the repository's own `npm run check` would take most of
// the test's time on every visit of rule_check (#705). The secret scan is off (#49): gitleaks, where it is
// installed, would read this checkout's own commits and a finding there would change the route.
// #737: the runs of a test process share the mock's code → tests map of the repository (seconds of
// synchronous CPU per run otherwise; the mock never changes the checkout), and a run that stops
// progressing fails at once, naming its step (helpers/run-watch.js), instead of at the test's timeout.
const sharedTestMaps = new Map();
const RUN_STALL_MS = 30000;
// `onRun(run)`: the run before it starts, e.g. to script an agent's answer mockSequences cannot (#621: an empty URL).
async function runSoftwareDevelopment({ mockSequences, answers = {}, feedback = {}, inputs = {}, issues, file = 'feature.yaml', onRun = null }) {
  const runsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-'));
  const run = new WorkflowRun({
    file: path.join(root, 'workflows', file),
    inputs: simInputs({ task: 'Engine test', repo_path: root, ...(file === 'feature.yaml' ? { mode: 'remote' } : {}), ...inputs }),
    mock: true,
    runsDir,
    mockSequences,
    issues,
  });
  run.mockTestMaps = sharedTestMaps;
  onRun?.(run);
  const events = [];
  run.on('event', (ev) => {
    events.push(ev);
    if (ev.type === 'approval.requested') {
      const a = answers[ev.step_id];
      // like --auto-approve: the first choice that needs no text (#646)
      const first = ev.choices ? (ev.choices.find((c) => !c.feedback_required) || ev.choices[0]).id : true;
      const answer = (Array.isArray(a) ? a.shift() : a) ?? first;
      const f = feedback[ev.step_id];
      const text = Array.isArray(f) ? f.shift() : f;
      setImmediate(() => run.resolveApproval(ev.approval_id, answer, 'user', text));
    }
  });
  await runUntilStall(run, { stallMs: RUN_STALL_MS });
  const finished = events.find((e) => e.type === 'workflow.finished');
  const transitions = events.filter((e) => e.type === 'step.transition').map((e) => `${e.from}>${e.to}`);
  fs.rmSync(runsDir, { recursive: true, force: true });
  return { events, finished, transitions };
}
const GROUP = [53, 65, 77].map((n) => ({ number: n, url: `https://github.com/o/r/issues/${n}`, title: `T${n}` }));
// `type: run` inputs (retrospective): "latest", a real id, or refused before the run starts.
function runsWith(t, runs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-input-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [id, workflow] of runs) {
    fs.mkdirSync(path.join(dir, id));
    fs.writeFileSync(path.join(dir, id, 'events.jsonl'), `${JSON.stringify({ seq: 1, type: 'workflow.started', workflow })}\n`);
  }
  return dir;
}
const retro = (runsDir, runId) => new WorkflowRun({ file: path.join(root, 'workflows', 'retrospective.yaml'), inputs: { run_id: runId }, mock: true, runsDir, skillsDirs: [] });
// ---------------------------------------------------------------------------
// writer-reviewer: the writer and the reviewer are picked at run time (templated agents)
async function runWriterReviewer({ inputs = {}, mockSequences, answers = {}, feedback = {} } = {}) {
  const runsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-'));
  const run = new WorkflowRun({
    file: path.join(LEGACY, 'writer-reviewer.yaml'),
    inputs: { prompt: 'A one-page PRD', goal: 'Every requirement is testable', ...inputs },
    mock: true, runsDir, mockSequences,
  });
  const events = [];
  run.on('event', (ev) => {
    events.push(ev);
    if (ev.type === 'approval.requested') {
      // answers[step]: a choice id, or a list of them (one per visit); feedback[step]: the text typed
      const a = answers[ev.step_id];
      const answer = Array.isArray(a) ? a.shift() ?? ev.choices[0].id : a ?? ev.choices[0].id;
      const f = feedback[ev.step_id];
      setImmediate(() => run.resolveApproval(ev.approval_id, answer, 'user', Array.isArray(f) ? f.shift() : f));
    }
  });
  await run.start();
  const finished = events.find((e) => e.type === 'workflow.finished');
  const transitions = events.filter((e) => e.type === 'step.transition').map((e) => `${e.from}>${e.to}`);
  const files = (rel) => fs.readFileSync(path.join(run.runDir, rel), 'utf8');
  return { run, events, finished, transitions, files, cleanup: () => fs.rmSync(runsDir, { recursive: true, force: true }) };
}
// ---------------------------------------------------------------------------
// ai-arena: up to five contender slots picked at run time; `enabled` leaves the unused ones out
function arenaRun(inputs = {}, mockSequences) {
  const runsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-'));
  const cleanup = () => fs.rmSync(runsDir, { recursive: true, force: true });
  try {
    return { run: new WorkflowRun({ file: path.join(LEGACY, 'ai-arena.yaml'), inputs: { task: 'A PRD', ...inputs }, mock: true, runsDir, mockSequences }), cleanup };
  } catch (e) { cleanup(); throw e; }
}
// ---------------------------------------------------------------------------
// backlog-refresh (#161): review -> apply safe fixes -> scope gate (decision gate) -> apply closes
function backlogRefreshRun(inputs = {}, mockSequences) {
  const runsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-'));
  const cleanup = () => fs.rmSync(runsDir, { recursive: true, force: true });
  try {
    return { run: new WorkflowRun({ file: path.join(root, 'workflows', 'backlog-refresh.yaml'), inputs: { project_path: 'C:/proj', ...inputs }, mock: true, runsDir, mockSequences }), cleanup };
  } catch (e) { cleanup(); throw e; }
}
// A small workflow file in a temp folder; returns its path.
function tempWorkflow(t, yaml) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'wf.yaml');
  fs.writeFileSync(file, yaml);
  return { dir, file };
}
async function runWith(file, { mock, answer, cwd }) {
  const runsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-'));
  const run = new WorkflowRun({ file, inputs: { task: 't', dir: cwd || '' }, mock, runsDir });
  const events = [];
  run.on('event', (ev) => {
    events.push(ev);
    if (ev.type === 'approval.requested') setImmediate(() => run.resolveApproval(ev.approval_id, answer(ev)));
  });
  await run.start();
  fs.rmSync(runsDir, { recursive: true, force: true });
  return { events, finished: events.find((e) => e.type === 'workflow.finished') };
}
// ---- #174: `type: workflow` step - a child run, once or for each item of a list --------------
// Pure scheduling/templating pieces (validateWorkflowStep, resolveValue, itemFiles, schedule,
// file-overlap grouping, nesting depth) are unit-tested directly in test/workflow-step.test.js,
// with fake startChild promises. These tests exercise the real wiring through WorkflowRun: the
// events a `type: workflow` step emits, on_error/transitions reading output.status, a child's
// human gate blocking the parent, and the parent/child summary links.

async function until(fn, timeoutMs = 20000) {
  const start = Date.now();
  while (!fn()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for the condition');
    await new Promise((r) => setTimeout(r, 10));
  }
}
const CHILD_ECHO_YAML = `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: child-echo }
inputs:
  n: { type: number, default: 0 }
agents:
  a: { provider: claude, model: m, session: ephemeral }
steps:
  - id: work
    agent: a
    prompt: "echo {{ inputs.n }}"
outputs:
  n:
    type: number
    value: "{{ inputs.n }}"
`;
// A single step with no on_error: the missing skill fails the step, and nothing catches it, so
// the whole child run ends failed (same mechanism as the fanout/on-error fixtures).
const CHILD_FAIL_YAML = `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: child-fail }
agents:
  a: { provider: claude, model: m, session: ephemeral }
steps:
  - id: work
    agent: a
    skills: [does-not-exist]
    prompt: "do it"
`;
const CHILD_GATE_YAML = `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: child-gate }
agents:
  a: { provider: claude, model: m, session: ephemeral }
steps:
  - id: work
    agent: a
    prompt: "do it"
  - id: review
    type: human_approval
    message: "ok?"
`;
module.exports = { root, retro, runLoopBlocked, runConditionalAction, runSoftwareDevelopment, GROUP, runsWith, runWriterReviewer, arenaRun, backlogRefreshRun, tempWorkflow, runWith, until, CHILD_ECHO_YAML, CHILD_FAIL_YAML, CHILD_GATE_YAML };
