// #728: queueRetrospectives(workspaceRoot, { runs, runEvents, limits, enqueue }) observes the
// Night watch run history and its remaining budgets. enqueue is the run-queue boundary.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const workflow = 'feature.yaml';
const time = (day, minute = 0) => new Date(Date.UTC(2026, 11, day, 12, minute)).toISOString();
const start = (runId, day, name = workflow) => ({
  type: 'workflow.started', run_id: runId, workflow: name, ts: time(day), mock: false,
});
const completed = (day, status) => ({ type: 'workflow.finished', status, ts: time(day, 10) });
const failed = (day, visit, step = 'suite') => ({
  type: 'step.finished', step_id: step, visit, error: true, ts: time(day, visit),
  output: { kind: 'suite', status: 'fail', round: visit },
});
const failureRun = (runId, day, { steps = ['suite'], name = workflow } = {}) => ({
  runId,
  events: [
    start(runId, day, name),
    ...steps.map((step, i) => failed(day, i + 1, step)),
    completed(day, 'failed'),
  ],
});
function commandFailures(runId, day, attempts = 3) {
  const events = [
    start(runId, day),
    { type: 'session.message_sent', session_id: 'session', turn: 1, step_id: 'suite', ts: time(day, 1) },
  ];
  for (let i = 1; i <= attempts; i++) {
    const event = { type: 'session.stream', session_id: 'session', turn: 1, ts: time(day, i + 1) };
    events.push({ ...event, item: { kind: 'tool_call', id: `tool-${i}`, name: 'Bash', input: { command: 'npm test' } } });
    events.push({ ...event, item: { kind: 'tool_result', id: `tool-${i}`, is_error: true, output: 'exit 1' } });
  }
  return { runId, events: [...events, completed(day, 'success')] };
}

function history(metric) {
  return Array.from({ length: 9 }, (_, i) => {
    const cost = i >= 6 && metric === 'cost' ? 6 : 3;
    const minutes = i >= 6 && metric === 'minutes' ? 20 : 10;
    return {
      runId: `history-${i + 1}`,
      file: workflow,
      status: 'success',
      mock: false,
      startedAt: time(i + 1),
      finishedAt: time(i + 1, minutes),
      inputs: {},
      issues: [],
      durationMs: minutes * 60000,
      gateWaitMs: 0,
      progress: [{ step: 'suite', type: 'agent', durationMs: minutes * 60000 }],
      sessions: [{ step_id: 'suite', cost_usd: cost, provider: 'claude', model: 'claude-opus-5-5', effort: 'high' }],
      costUsd: cost,
      childrenCostUsd: 0,
    };
  });
}

function setup(t, dispatch) {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'learnings-trigger-'));
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  const queued = [];
  const { queueRetrospectives } = require('../../domains/night/night-watch');
  const evaluate = ({ runs = [], runEvents = [], limits, prepare, scan } = {}) => queueRetrospectives(workspace, {
    runs,
    runEvents,
    limits: { nightlyRemainingUsd: 1, monthlyRemainingUsd: 2, estimatedCostUsd: 0.25, ...limits },
    prepare,
    scan,
    enqueue: (entry) => {
      queued.push(entry);
      return dispatch?.(entry);
    },
  });
  return { workspace, queued, evaluate };
}

function assertQueued(queued, runId, reason) {
  assert.equal(queued.length, 1);
  const [entry] = queued;
  assert.equal(entry.workflow, 'retrospective.yaml');
  assert.equal(entry.inputs.run_id, runId);
  assert.match(entry.inputs.focus, /suite/i);
  assert.match(entry.inputs.focus, reason);
  assert.equal(entry.maxModelCalls, 1);
}

test('#728 overlapping runs use completion order for the recent cost median', async (t) => {
  const { evaluate, queued } = setup(t);
  const runs = history('cost');
  const [slowBaseline, slowRecent, fastRecent, lastStarted] = runs.slice(-4);
  slowBaseline.finishedAt = time(10, 40);
  slowRecent.finishedAt = time(10, 30);
  slowRecent.sessions[0].cost_usd = 3;
  slowRecent.costUsd = 3;
  fastRecent.finishedAt = time(10, 10);
  lastStarted.finishedAt = time(10, 20);
  await evaluate({ runs });
  assert.equal(queued.length, 0, 'the last three completed runs have a median of $3');
});

test('#728 a prepared call above the remaining monetary allowance stays deferred', async (t) => {
  const { evaluate, queued } = setup(t);
  const maximumCallUsd = 0.35;
  await evaluate({
    runEvents: [commandFailures('call-source', 2)],
    limits: { estimatedCostUsd: maximumCallUsd, monthlyRemainingUsd: 0.34 },
  });
  assert.equal(queued.length, 0);
  await evaluate({ limits: { estimatedCostUsd: maximumCallUsd, monthlyRemainingUsd: 0.35 } });
  assertQueued(queued, 'call-source', /npm test/i);
});

test('#728 an events log that is temporarily unreadable can be retried', async (t) => {
  const { evaluate, queued } = setup(t);
  let unavailable = true;
  const prepare = async () => {
    if (unavailable) throw Object.assign(new Error('events.jsonl is temporarily busy'), { code: 'EBUSY' });
    return { limits: { nightlyRemainingUsd: 1, monthlyRemainingUsd: 1, estimatedCostUsd: 0.25 } };
  };
  await evaluate({
    runEvents: [commandFailures('busy-source', 2)],
    prepare,
    scan: { next: Date.parse(time(2, 10)) + 1 },
  });
  assert.equal(queued.length, 0);
  unavailable = false;
  await evaluate({ prepare });
  assertQueued(queued, 'busy-source', /npm test/i);
});

test('#728 three failures of a command in one step queue a focused retrospective', async (t) => {
  const { evaluate, queued } = setup(t);
  await evaluate({ runEvents: [commandFailures('repeat-run', 2)] });
  assertQueued(queued, 'repeat-run', /npm test/i);
});

for (const metric of ['cost', 'minutes']) {
  test(`#728 a ${metric} regression queues a focused retrospective of a recent run`, async (t) => {
    const { evaluate, queued } = setup(t);
    await evaluate({ runs: history(metric) });
    assert.equal(queued.length, 1);
    const recentRunIds = ['history-7', 'history-8', 'history-9'];
    const runId = queued[0].inputs.run_id;
    assert.ok(recentRunIds.includes(runId), `expected a recent run, got ${runId}`);
    assertQueued(queued, runId, metric === 'cost' ? /cost/i : /minutes|time|duration/i);
  });
}

test('#728 matching failed steps in two runs of the same workflow queue one retrospective', async (t) => {
  const { evaluate, queued } = setup(t);
  const first = failureRun('first', 1);
  await evaluate({ runEvents: [first] });
  assert.equal(queued.length, 0);
  await evaluate({ runEvents: [first, failureRun('second', 2)] });
  assertQueued(queued, 'second', /fail/i);
});

test('#728 two runs ending while the same step is active queue a retrospective', async (t) => {
  const { evaluate, queued } = setup(t);
  const interruptedStep = (runId, day) => ({
    runId,
    events: [
      start(runId, day),
      { type: 'step.started', step_id: 'suite', visit: 1, ts: time(day, 1) },
      completed(day, 'failed'),
    ],
  });
  const first = interruptedStep('first', 1);
  await evaluate({ runEvents: [first] });
  assert.equal(queued.length, 0);
  await evaluate({ runEvents: [first, interruptedStep('second', 2)] });
  assertQueued(queued, 'second', /fail/i);
});

test('#728 two failed rounds at the same step queue one retrospective for that run', async (t) => {
  const { evaluate, queued } = setup(t);
  await evaluate({ runEvents: [failureRun('two-rounds', 2, { steps: ['suite', 'suite'] })] });
  assertQueued(queued, 'two-rounds', /fail/i);
});

test('#728 failures at different steps or in different workflows do not form a trigger', async (t) => {
  const { evaluate, queued } = setup(t);
  await evaluate({ runEvents: [
    commandFailures('two-failures', 1, 2),
    failureRun('suite-failed', 2),
    failureRun('check-failed', 3, { steps: ['check'] }),
    failureRun('different-workflow', 4, { name: 'fix.yaml' }),
  ] });
  assert.equal(queued.length, 0);
});

test('#728 replaying a trigger or seeing it in another run keeps only one retrospective in the queue', async (t) => {
  const { evaluate, queued } = setup(t);
  const first = commandFailures('first-repeat', 1);
  await evaluate({ runEvents: [first] });
  await evaluate({ runEvents: [first] });
  await evaluate({ runEvents: [first, commandFailures('another-repeat', 2)] });
  assertQueued(queued, 'first-repeat', /npm test/i);
});

test('#728 a new occurrence can queue again after the owner dismisses the learning', async (t) => {
  const { workspace, queued, evaluate } = setup(t);
  await evaluate({ runEvents: [commandFailures('first-repeat', 1)] });
  assertQueued(queued, 'first-repeat', /npm test/i);
  const { recordProposals, dismissLearning } = require('../../domains/agents/learnings-inbox');
  const file = 'skills/fixture/SKILL.md';
  const target = path.join(workspace, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, 'Run the tests.\n');
  const [item] = await recordProposals(workspace, {
    trigger: { kind: 'repeat', workflow, step: 'suite', runId: 'first-repeat', focus: queued[0].inputs.focus },
    proposals: [{
      file,
      diff: '--- a/skills/fixture/SKILL.md\n+++ b/skills/fixture/SKILL.md\n@@ -1 +1 @@\n-Run the tests.\n+Collect logs before retrying.\n',
      evidence: { runId: 'first-repeat', lines: ['npm test: exit 1'] },
    }],
  });
  await evaluate({ runEvents: [commandFailures('second-repeat', 2)] });
  assert.equal(queued.length, 1);
  await dismissLearning(workspace, item.id);
  await evaluate({ runEvents: [commandFailures('third-repeat', 3)] });
  assert.equal(queued.length, 2);
  assertQueued(queued.slice(1), 'third-repeat', /npm test/i);
});

for (const limit of ['nightlyRemainingUsd', 'monthlyRemainingUsd']) {
  test(`#728 a retrospective that would exceed ${limit} is not queued`, async (t) => {
    const { evaluate, queued } = setup(t);
    await evaluate({ runEvents: [commandFailures('repeat-run', 2)], limits: { [limit]: 0.24 } });
    assert.equal(queued.length, 0);
  });
}

test('#728 simultaneous triggers cannot collectively reserve more than the remaining budget', async (t) => {
  const { evaluate, queued } = setup(t);
  await evaluate({
    runs: history('cost'),
    runEvents: [commandFailures('repeat-run', 10)],
    limits: { monthlyRemainingUsd: 0.40 },
  });
  assert.equal(queued.length, 1);
});

test('#728 overlapping evaluations share the remaining monthly budget', async (t) => {
  const dispatch = Promise.withResolvers();
  const { evaluate, queued } = setup(t, () => dispatch.promise);
  const limits = { monthlyRemainingUsd: 0.40 };
  const repeat = evaluate({ runEvents: [commandFailures('repeat-run', 10)], limits });
  const regression = evaluate({ runs: history('cost'), limits });
  dispatch.resolve();
  await Promise.all([repeat, regression]);
  assertQueued(queued, 'repeat-run', /npm test/i);
});

test('#728 the first retrospective waits while its token allowance cannot be established', async (t) => {
  const { evaluate, queued } = setup(t);
  await evaluate({
    runEvents: [commandFailures('first-retrospective-source', 2)],
    limits: { estimatedTokens: 0, remainingTokens: -1 },
  });
  assert.equal(queued.length, 0);
  // A fresh scan can use a known estimate without losing the deferred occurrence.
  await evaluate({ limits: { estimatedTokens: 500, remainingTokens: 1000 } });
  assertQueued(queued, 'first-retrospective-source', /npm test/i);
});

test('#728 a deferred occurrence with a removed log does not block a later valid occurrence', async (t) => {
  const dispatched = [];
  const { workspace, evaluate } = setup(t, (entry) => {
    const id = entry.inputs.run_id;
    fs.readFileSync(path.join(workspace, 'runs', id, 'events.jsonl'), 'utf8');
    dispatched.push(id);
  });
  const removed = path.join(workspace, 'runs', 'removed-source', 'events.jsonl');
  fs.mkdirSync(path.dirname(removed), { recursive: true });
  fs.writeFileSync(removed, '{}\n');
  await evaluate({
    runEvents: [commandFailures('removed-source', 10)],
    limits: { monthlyRemainingUsd: 0.10 },
  });
  fs.unlinkSync(removed);
  for (const { runId } of history('cost')) {
    const dir = path.join(workspace, 'runs', runId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'events.jsonl'), '{}\n');
  }
  await evaluate({ runs: history('cost') });
  assert.equal(dispatched.length, 1);
  assert.match(dispatched[0], /^history-[789]$/);
});

test('#728 recovery allows requeue after a restart before dispatch', async (t) => {
  const { reconcileRetrospectives } = require('../../domains/agents/learnings-inbox');
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 12) });
  const { workspace, queued, evaluate } = setup(t, () => ({ runId: 'queued-retrospective' }));
  const history = { runEvents: [commandFailures('repeat-run', 10)] };
  await evaluate(history);
  assertQueued(queued, 'repeat-run', /npm test/i);

  t.mock.timers.tick(6 * 60_000);
  reconcileRetrospectives(workspace, (id) => id === 'queued-retrospective' ? 'unstarted' : undefined);
  await evaluate(history);
  assert.equal(queued.length, 2);
  assertQueued(queued.slice(1), 'repeat-run', /npm test/i);
});
