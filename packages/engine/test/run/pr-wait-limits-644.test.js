// #644 (regression tests, written before the fix): max_total_duration measures the work, and the time a run
// waits for its pull request (a `pr_monitor` step) is not work, as the time at a gate is not (#416). A run
// whose pull request is approved by the team the next morning must not end as "Maximum duration exceeded"
// at its next step, with the engine on all the time or after a restart.
// Seam: a WorkflowRun built and never started (as #416's tests); its monitor reads the pull request through
// pollPrMonitor with `probe` replaced, and its limits are checked through checkLimits(), as the run does
// before every step. A recovered run is built with `recover: { runId, events, worktree }` (as #10's tests).
// The clock is faked (node:test mock timers, Date only), started at a time relative to now: never a fixed date.
require('../../domains/run').useRunComposition(); // #499: these tests start runs, so they hand the run its composition
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WorkflowRun } = require('../../engine/workflow');

const H = 3600e3;
const PR = 'https://github.com/acme/app/pull/42';
const FIXTURE = `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: fixture-pr-wait-limits-644 }
providers:
  claude: { type: claude-code, command: claude, args: ["-p"] }
orchestrator:
  limits:
    max_total_duration: 8h
    max_total_cost_usd: 5
agents:
  dev: { provider: claude, model: claude-opus-5-5, session: ephemeral }
steps:
  - id: develop
    agent: dev
    prompt: "Implement it."
  - id: pr_monitor
    type: pr_monitor
    target: "${PR}"
    transitions:
      - when: "output.state == 'merged'"
        goto: wrap_up
  - id: wrap_up
    agent: dev
    prompt: "Wrap it up."
`;

// the run's clock starts a whole hour before now, whatever today is
const T0 = Math.floor(Date.now() / H) * H - H;

function build(t, options = {}, now = T0, apis = ['Date']) {
  t.mock.timers.enable({ apis, now });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-wait-limits-644-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'wf.yaml');
  fs.writeFileSync(file, FIXTURE);
  const run = new WorkflowRun({ file, inputs: {}, mock: true, runsDir: path.join(dir, 'runs'), skillsDirs: [], ...options });
  run.orchestrator = { id: 'orchestrator' };
  const events = [];
  run.on('event', (ev) => events.push(ev));
  return { run, events };
}

// the pull request reads `states` one after the other (the last one stays)
function readsPr(run, states) {
  const left = [...states];
  run.probe = async () => {
    const state = left.length > 1 ? left.shift() : left[0];
    return { state, detail: state, review: { status: state === 'merged' ? 'approved' : 'required', by: [] } };
  };
}

const work = (t, ms) => t.mock.timers.tick(ms);
const exceeded = (events) => events.find((e) => e.type === 'limit.exceeded' && e.limit === 'max_total_duration');

test('#644 a pull request approved 20h later, engine on all the time: the 20h waiting for it are not work', async (t) => {
  const { run, events } = build(t);
  run.startedAt = Date.now();
  readsPr(run, ['open', 'open', 'merged']);
  const step = run.stepById('pr_monitor');
  const st = { output: null };
  work(t, 2 * H); // develop
  const t0 = Date.now();
  assert.equal(await run.pollPrMonitor(step, st, t0), null, 'the pull request waits for the team');
  work(t, 10 * H);
  assert.equal(await run.pollPrMonitor(step, st, t0), null, 'still waiting overnight');
  work(t, 10 * H);
  assert.notEqual(await run.pollPrMonitor(step, st, t0), null, 'approved and merged the next morning');
  // the run loop's check before wrap_up: worked 2h of 8h, 22h wall clock
  assert.doesNotThrow(() => run.checkLimits(), 'the 20h waiting for the pull request are not work');
  assert.equal(exceeded(events), undefined, 'no limit.exceeded');
});

// a log written by hand: [msFromStart, type, fields], numbered and timestamped from `start`
function log(start, entries) {
  return entries.map(([at, type, fields = {}], i) => ({ seq: i + 1, type, ts: new Date(start + at).toISOString(), ...fields }));
}

test('#644 a run recovered in its monitor 20h after the pull request opened, after 2h of work, is not over the limit', (t) => {
  const start = T0 - 30 * H;
  const card = { step_id: 'pr_monitor', url: PR, state: 'open', detail: 'open', review: { status: 'required', by: [] } };
  const events = log(start, [
    [0, 'workflow.started', { mock: true }],
    [0, 'step.started', { step_id: 'develop', visit: 1 }],
    [2 * H, 'step.finished', { step_id: 'develop', visit: 1, output: { text: 'done' } }],
    [2 * H, 'step.started', { step_id: 'pr_monitor', visit: 1 }],
    [2 * H, 'pr.monitor', { ...card, checked_at: new Date(start + 2 * H).toISOString() }],
    // the engine stopped 8h into the wait (its last event) and came back 12h later
    [10 * H, 'pr.monitor', { ...card, checked_at: new Date(start + 10 * H).toISOString() }],
  ]);
  const { run, events: emitted } = build(t, { recover: { runId: 'r644', events, worktree: null } }, start + 22 * H);
  run.startedAt = run.recovered.startedAt; // what start() does for a recovered run
  assert.doesNotThrow(() => run.checkLimits(), 'worked 2h of 8h: 8h waiting for the pull request and 12h with the engine off');
  assert.equal(exceeded(emitted), undefined, 'no limit.exceeded');
});

test('#644 a run that really works past the limit is still stopped', (t) => {
  const { run, events } = build(t);
  run.startedAt = Date.now();
  work(t, 9 * H);
  assert.throws(() => run.checkLimits(), /Maximum duration exceeded \(worked 9h of 8h\)/);
  assert.equal(exceeded(events)?.worked_ms, 9 * H);
});

// an agent turn the watcher starts (an answer to a comment) that takes `ms`
function answersComment(t, run, ms) {
  run.invokeTurn = async () => { t.mock.timers.tick(ms); return { text: 'answered' }; };
  return run.workingTurn({ stepId: 'pr_monitor' }, 1, 'Answer the comment.');
}

test('#644 a comment answered the next day: the answer is work, the night before it is not', async (t) => {
  const { run, events } = build(t);
  run.startedAt = Date.now();
  readsPr(run, ['open']);
  const step = run.stepById('pr_monitor');
  const st = { output: null };
  work(t, 5 * H); // develop
  const t0 = Date.now();
  await run.pollPrMonitor(step, st, t0);
  work(t, 14 * H); // overnight, nobody looks at the pull request
  await answersComment(t, run, 2 * H);
  work(t, 3 * H);
  await run.pollPrMonitor(step, st, t0);
  assert.doesNotThrow(() => run.checkLimits(), 'worked 7h of 8h: 5h developing and 2h answering, 17h waiting');
  await run.pollPrMonitor(step, st, t0);
  await answersComment(t, run, 2 * H);
  work(t, 6 * H);
  assert.throws(() => run.checkLimits(), /Maximum duration exceeded \(worked 9h of 8h\)\. It also waited 23h/);
  assert.equal(exceeded(events)?.wait_ms, 23 * H);
});

test('#644 the time between the polls of a wait: (the CI\'s checks) is not work; an agent called meanwhile is', async (t) => {
  const { run, events } = build(t, {}, T0, ['Date', 'setTimeout']);
  run.wf.steps.push({ id: 'ci', wait: { probe: 'pr_checks', target: PR }, loop: { interval: '2h' } });
  run.ctx.steps.ci = { output: { pr_url: PR } };
  run.machine = { ...run.machine, simulated: false }; // the step's own interval, not the simulation's 3s
  run.startedAt = Date.now();
  work(t, 3 * H); // develop
  const ci = run.stepById('ci');
  for (let i = 0; i < 5; i++) {
    const slept = run.loopWait(ci, { pr_url: PR }, { probed: true });
    work(t, 2 * H);
    assert.equal(await slept, 'ci');
  }
  assert.doesNotThrow(() => run.checkLimits(), 'worked 3h of 8h, 10h waiting for the checks');
  await answersComment(t, run, 6 * H); // the CI fix
  assert.throws(() => run.checkLimits(), /worked 9h of 8h/);
  assert.equal(exceeded(events)?.wait_ms, 10 * H);
});

test('#644 a gate open during the wait for the pull request is left out once', async (t) => {
  const { run, events } = build(t);
  run.startedAt = Date.now();
  readsPr(run, ['open']);
  work(t, 4 * H);
  await run.pollPrMonitor(run.stepById('pr_monitor'), { output: null }, Date.now());
  work(t, 2 * H);
  run.requestApproval({ id: 'dev:approve', raw: true, message: 'Continue?' }).catch(() => {});
  work(t, 6 * H);
  run.resolveApproval(events.filter((e) => e.type === 'approval.requested').at(-1).approval_id, 'continue', 'owner');
  work(t, 2 * H);
  assert.doesNotThrow(() => run.checkLimits());
  assert.equal(run.waitClockMs(), 10 * H, 'the 6h at the gate count once in the 10h of waiting');
  assert.equal(run.gateClockMs(), 6 * H, 'gate_wait_ms keeps the gate alone');
});

test('#644 a run recovered twice keeps the time the engine was off the first time (the gap before run.recovered)', (t) => {
  const start = T0 - 20 * H;
  const events = log(start, [
    [0, 'workflow.started', { mock: true }],
    [0, 'step.started', { step_id: 'develop', visit: 1 }],
    [0, 'session.message_sent', { session_id: 's1', turn: 1, step_id: 'develop' }],
    [H, 'log', { level: 'info', message: 'the turn works' }],
    // the engine died here and came back 10h later; the developer worked 2h more
    [11 * H, 'run.recovered', { step_id: 'develop', after_seq: 4, lost_turns: [{ session_id: 's1', step_id: 'develop', turn: 1 }] }],
    [11 * H, 'session.message_sent', { session_id: 's1', turn: 2, step_id: 'develop' }],
    [13 * H, 'session.message_received', { session_id: 's1', turn: 2, step_id: 'develop', text: 'done' }],
    [13 * H, 'step.finished', { step_id: 'develop', visit: 1, output: { text: 'done' } }],
    [13 * H, 'step.started', { step_id: 'wrap_up', visit: 1 }],
  ]);
  const { run, events: emitted } = build(t, { recover: { runId: 'r644b', events, worktree: null } }, start + 20 * H);
  run.startedAt = run.recovered.startedAt;
  run.startRecovered(); // the recovery's run.recovered: the engine is on again, the run works
  assert.doesNotThrow(() => run.checkLimits(), 'worked 3h of 8h: 10h off before the first recovery, 7h off before this one');
  assert.equal(exceeded(emitted), undefined);
  work(t, 6 * H);
  assert.throws(() => run.checkLimits(), /worked 9h of 8h\)\. It also waited 17h/);
});
