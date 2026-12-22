// #402 acceptance, written before the code: the `ci` step's wait (`wait: probe: pr_checks`) goes through the
// deterministic PR watcher. When the probe's result carries a PR snapshot (`{ state, detail, snapshot }`, the
// snapshot shape of test/pr-watcher-402.test.js), the engine decides from the watcher, not from the bare state:
// #397's failed job with another job still running and no log is a poll (no agent turn), the failure with its
// log wakes the agent once, the same failure on the next poll does not wake it again. Each `step.probe` event
// says why the watcher woke the agent or did not (`reason`).
// The simulated adapter returns an object item of mockSequences.probes as the probe's result (the E2E scenario
// of #402 seeds a snapshot that way).
// Seams: WorkflowRun with an injected `probe` (as test/probes.test.js), its events; machine-actions simulated().
require('../../domains/run').useRunComposition(); // #499: these tests start runs, so they hand the run its composition
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WorkflowRun } = require('../../engine/workflow');

process.env.CRAFTORIO_MOCK_DELAY_SCALE = process.env.CRAFTORIO_MOCK_DELAY_SCALE || '0.05';

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'wait.yaml');
const TEST_LOG = 'not ok 3 - adds two numbers\nAssertionError [ERR_ASSERTION]: Expected values to be strictly equal:\n2 !== 3';

const job = (name, status, conclusion = null, log = null) => ({ id: name, name, status, conclusion, log_available: !!log, log });
const snap = (over = {}) => ({ state: 'open', head: 'a1', base: { ref: 'main', head: 'b1' }, behind: false, conflict: false, jobs: [], comments: [], ...over });

async function runWait(t, { probes, mockSequences, machine }) {
  const runsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-402-'));
  t.after(() => fs.rmSync(runsDir, { recursive: true, force: true }));
  let i = 0;
  const run = new WorkflowRun({
    file: FIXTURE, inputs: {}, mock: true, runsDir, mockSequences, ...(machine ? { machine } : {}),
    probe: async (args) => (args.baseline ? {} : (args.probe === 'pr_checks' ? probes[Math.min(i++, probes.length - 1)] : { state: 'pending', detail: 'open' })),
  });
  const events = [];
  run.on('event', (ev) => {
    events.push(ev);
    if (ev.type === 'approval.requested') setImmediate(() => run.resolveApproval(ev.approval_id, false));
  });
  await run.start();
  const turns = (step) => events.filter((e) => e.type === 'session.message_sent' && e.step_id === step);
  // the orchestrator's decision log rows (runDir/decisions.tsv): [ts, agent, step, phase, decision, why, evidence, result]
  const decisions = () => {
    const file = path.join(run.runDir, 'decisions.tsv');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').slice(1).map((l) => l.split('\t')) : [];
  };
  return { events, turns, decisions, finished: events.find((e) => e.type === 'workflow.finished') };
}

test('#402 #397: the ci wait wakes its agent once for a failure, only once its log is there and no job runs', { timeout: 60000 }, async (t) => {
  const failedNoLog = { state: 'failed', detail: 'checks failed: test', snapshot: snap({ jobs: [job('test', 'completed', 'failure'), job('e2e', 'in_progress')] }) };
  const failedWithLog = { state: 'failed', detail: 'checks failed: test', snapshot: snap({ jobs: [job('test', 'completed', 'failure', TEST_LOG), job('e2e', 'completed', 'success')] }) };
  const newHeadQueued = { state: 'pending', detail: '1 of 2 checks still running', snapshot: snap({ head: 'a2', jobs: [job('test', 'queued'), job('e2e', 'queued')] }) };
  const green = { state: 'passed', detail: 'all 2 checks passed', snapshot: snap({ head: 'a2', jobs: [job('test', 'completed', 'success'), job('e2e', 'completed', 'success')] }) };
  const { events, turns, finished } = await runWait(t, {
    // the agent's turns: push + open the PR, then the woken turn (it answers pending: it pushed a fix)
    mockSequences: { ci_status: ['pending', 'pending'], state: ['ready'] },
    probes: [failedNoLog, failedWithLog, failedWithLog, newHeadQueued, green],
  });
  assert.equal(finished.status, 'success', finished.error);

  const probes = events.filter((e) => e.type === 'step.probe' && e.step_id === 'ci');
  assert.deepEqual(probes.map((e) => e.action), ['poll', 'agent', 'poll', 'poll', 'output'],
    'failed + running without a log is a poll; the same failure seen again is a poll');
  assert.equal(turns('ci').length, 2, 'one turn to open the PR, one for the failure');
  assert.match(turns('ci')[1].prompt, /AssertionError/, 'the woken agent gets the failed job\'s log');
  for (const e of probes) {
    assert.equal(typeof e.reason, 'string', `step.probe ${e.state}:${e.action} says why`);
    assert.ok(e.reason.trim().length > 0, `step.probe ${e.state}:${e.action} has a reason`);
  }
  assert.match(probes[0].reason, /waiting for the failed job's log/);
  assert.equal(finished.summary.probes.ci.agent_calls, 1);
});

test('#402 a PR merged or closed during the ci wait does not keep the step polling', { timeout: 60000 }, async (t) => {
  for (const state of ['merged', 'closed']) {
    const { events, decisions, finished } = await runWait(t, {
      mockSequences: { ci_status: ['pending', 'success'], state: ['ready'] },
      probes: [
        { state: 'pending', detail: '1 of 1 checks still running', snapshot: snap({ jobs: [job('test', 'in_progress')] }) },
        { state, detail: `the PR was ${state}`, snapshot: snap({ state, jobs: [job('test', 'in_progress')] }) },
        // only read when the engine wrongly keeps polling after the merge/close: it ends the run fast (no 1h loop)
        { state: 'passed', detail: 'all 1 checks passed', snapshot: snap({ jobs: [job('test', 'completed', 'success')] }) },
      ],
    });
    assert.ok(finished, `${state}: the run ends`);
    const probes = events.filter((e) => e.type === 'step.probe' && e.step_id === 'ci');
    assert.ok(probes.length >= 2, `${state}: the watcher saw the PR ${state}`);
    assert.notEqual(probes[1].action, 'poll', `${state}: the step is finished or handed over, not polled until max_duration`);
    assert.equal(probes.filter((e) => e.state === state).length, 1, `${state}: read once`);
    if (state === 'merged') {
      // the step ended with wait.output: the decision log records that output, not wait.infra_output
      const row = decisions().find((c) => c[1] === 'orchestrator' && c[2] === 'ci' && c[3] === 'wait');
      assert.ok(row, 'merged: the orchestrator logs the decision that finished ci');
      assert.equal(row[7], JSON.stringify({ ci_status: 'success' }), 'merged: the logged result is wait.output');
    }
  }
});

test('#402 an infrastructure failure in the ci wait re-runs the failed jobs once (machine.rerunJobs), no agent turn; failing again ends with wait.infra_output', { timeout: 60000 }, async (t) => {
  const { simulated } = require('../../engine/machine-actions');
  const reruns = [];
  const machine = simulated();
  machine.rerunJobs = async (args) => { reruns.push(args); return {}; };
  const infraLog = 'The self-hosted runner: ci-runner-3 lost communication with the server.';
  const infra = { state: 'failed', detail: 'checks failed: test', snapshot: snap({ jobs: [job('test', 'completed', 'failure', infraLog), job('lint', 'completed', 'success')] }) };
  const { events, turns, finished } = await runWait(t, {
    machine,
    mockSequences: { ci_status: ['pending'] },
    probes: [infra, { state: 'pending', detail: '1 of 2 checks still running', snapshot: snap({ jobs: [job('test', 'in_progress'), job('lint', 'completed', 'success')] }) }, infra],
  });
  // the gate (stuck) is rejected by the test: the run ends failed there
  assert.equal(finished.status, 'failed');
  assert.equal(reruns.length, 1, 'the failed jobs are re-run once');
  assert.deepEqual((reruns[0].jobs || []).map((j) => (typeof j === 'string' ? j : j.name)), ['test']);
  assert.equal(turns('ci').length, 1, 'only the turn that opened the PR: no agent turn for the infra failure');
  assert.equal(turns('dev').length, 0, 'no delegation');
  const done = events.find((e) => e.type === 'step.finished' && e.step_id === 'ci' && e.probe);
  assert.equal(done?.output?.ci_status, 'failed');
  assert.equal(done?.output?.failure_class, 'infra');
  assert.ok(events.some((e) => e.type === 'step.transition' && e.from === 'ci' && e.to === 'stuck'));
});

// #444: the infra failure seen again after its re-run ends the step with wait.infra_output (failure_log:
// "{{ probe.detail }}", the ci_failed gate's "Last error") without calling an agent, yet the detail said
// "woke the agent: ...": it says what happened (the jobs were re-run, no agent called)
test('#444 an infrastructure failure seen again after its re-run: the failure_log the ci_failed gate shows says no agent was called', { timeout: 60000 }, async (t) => {
  const { simulated } = require('../../engine/machine-actions');
  const machine = simulated();
  machine.rerunJobs = async () => ({});
  const infraLog = 'The self-hosted runner: ci-runner-3 lost communication with the server.';
  const infra = { state: 'failed', detail: 'checks failed: test', snapshot: snap({ jobs: [job('test', 'completed', 'failure', infraLog), job('lint', 'completed', 'success')] }) };
  const { events, turns } = await runWait(t, {
    machine,
    mockSequences: { ci_status: ['pending'] },
    probes: [infra, { state: 'pending', detail: '1 of 2 checks still running', snapshot: snap({ jobs: [job('test', 'in_progress'), job('lint', 'completed', 'success')] }) }, infra],
  });
  assert.equal(turns('ci').length, 1, 'no agent turn for the infra failure');
  const done = events.find((e) => e.type === 'step.finished' && e.step_id === 'ci' && e.probe);
  const log = String(done?.output?.failure_log || '');
  assert.match(log, /lost communication/, 'the job\'s log stays');
  assert.doesNotMatch(log, /woke the agent/, `no agent was called: ${log}`);
  assert.match(log, /re-run/, `it says the jobs were re-run: ${log}`);
  assert.match(log, /no agent/, `it says no agent was called: ${log}`);
});

test('#402 green jobs the platform does not call passed (a manual job waiting) wake the agent with the platform\'s reason', { timeout: 60000 }, async (t) => {
  const greenJobs = [job('test', 'completed', 'success'), job('e2e', 'completed', 'success')];
  const { events, turns, finished } = await runWait(t, {
    mockSequences: { ci_status: ['pending', 'pending'], state: ['ready'] },
    probes: [
      { state: 'failing', detail: 'the pipeline waits for a manual job', snapshot: snap({ jobs: greenJobs }) },
      { state: 'passed', detail: 'all 2 checks passed', snapshot: snap({ head: 'a2', jobs: greenJobs }) },
    ],
  });
  assert.equal(finished.status, 'success', finished.error);
  const probes = events.filter((e) => e.type === 'step.probe' && e.step_id === 'ci');
  assert.equal(probes[0].action, 'agent');
  assert.equal(probes[0].reason, 'the jobs passed but the platform reports the pipeline waits for a manual job: calling the agent');
  assert.equal(probes[0].reason_key ?? null, null, 'a raw reason, no catalog key');
  assert.equal(turns('ci').length, 2, 'one turn to open the PR, one for the platform\'s state');
});

// #819 the CI pusher commented on its own PR (`gh pr comment`, which prints the comment's URL) and the next read woke
// it again for "1 new review comment". The comment is told by the id its command printed, never by its login: the
// run's `gh` and the person share one account.
const PR_URL = 'https://github.com/acme/shop/pull/88';
const prComment = (n, body) => ({ id: `IC_${n}`, author: { login: 'owner' }, body, url: `${PR_URL}#issuecomment-${n}` });
const OWN = prComment(5001, 'History tidied: reworded the CHANGELOG commit subject. The tree is unchanged.');

// a green PR with these comments, as `gh pr view --json …` gives it
function greenWith(...comments) {
  const { githubSnapshot } = require('../../engine/pr-watcher');
  const pr = {
    state: 'OPEN', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', headRefOid: 'a1', baseRefName: 'main', baseRefOid: 'b1',
    statusCheckRollup: [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }], comments, reviews: [],
  };
  return { state: 'passed', detail: 'all 1 checks passed', snapshot: githubSnapshot({ pr }) };
}

// the first turn of `ci` also posts OWN on the PR
function postsOwnComment(t) {
  const providers = require('../../engine/providers');
  const { runTurn } = providers;
  let posted = false;
  t.mock.method(providers, 'runTurn', (opts) => {
    if (!posted && opts.hint?.stepId === 'ci') {
      posted = true;
      opts.onItem({ kind: 'tool_call', id: 'own1', name: 'Bash', input: { command: `gh pr comment 88 --body "${OWN.body}"` } });
      opts.onItem({ kind: 'tool_result', id: 'own1', output: `${OWN.url}\n` });
    }
    return runTurn(opts);
  });
}

test('#819 a comment the run posted on its own PR does not wake the agent', { timeout: 60000 }, async (t) => {
  postsOwnComment(t);
  const { events, turns, finished } = await runWait(t, {
    mockSequences: { ci_status: ['pending', 'pending'], state: ['ready'] },
    probes: [greenWith(OWN)],
  });
  assert.equal(finished.status, 'success', finished.error);
  const probes = events.filter((e) => e.type === 'step.probe' && e.step_id === 'ci');
  assert.deepEqual(probes.map((e) => e.action), ['output'], probes.map((e) => e.reason).join('; '));
  assert.equal(turns('ci').length, 1, 'only the turn that opened the PR');
});

test('#819 a comment the person typed with the same account wakes the agent, and the reason quotes its first line', { timeout: 60000 }, async (t) => {
  postsOwnComment(t);
  const { events, turns, finished } = await runWait(t, {
    mockSequences: { ci_status: ['pending', 'pending'], state: ['ready'] },
    probes: [greenWith(OWN, prComment(5002, 'Please rename the helper\n\nIt hides what it does.'))],
  });
  assert.equal(finished.status, 'success', finished.error);
  const probes = events.filter((e) => e.type === 'step.probe' && e.step_id === 'ci');
  assert.deepEqual(probes.map((e) => e.action), ['agent', 'output']);
  assert.equal(turns('ci').length, 2, 'one turn to open the PR, one for the person\'s comment');
  assert.match(probes[0].reason, /1 new review comment by owner/);
  assert.match(probes[0].reason, /Please rename the helper/);
  assert.doesNotMatch(probes[0].reason, /History tidied|It hides what it does/);
});

test('#819 a recovered run still knows the comments it posted before the restart', (t) => {
  const runsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-819-'));
  t.after(() => fs.rmSync(runsDir, { recursive: true, force: true }));
  const stream = (seq, item) => ({ seq, type: 'session.stream', session_id: 's2', turn: 1, item });
  const events = [
    { seq: 1, type: 'workflow.started', ts: '2026-12-13T19:00:00.000Z', mock: true },
    { seq: 2, type: 'step.started', step_id: 'ci', visit: 1, ts: '2026-12-13T19:01:00.000Z' },
    stream(3, { kind: 'tool_call', id: 'own1', name: 'Bash', input: { command: `gh pr comment 88 --body "${OWN.body}"` } }),
    stream(4, { kind: 'tool_result', id: 'own1', output: `${OWN.url}\n` }),
  ];
  const run = new WorkflowRun({ file: FIXTURE, inputs: {}, mock: true, runsDir, skillsDirs: [], recover: { runId: 'r819', events, worktree: null } });
  const read = (...comments) => run.observeWithFlaky({ id: 'ci' }, {}, greenWith(...comments).snapshot);
  assert.equal(read(OWN).wake, false);
  assert.equal(read(OWN, prComment(5002, 'Please rename the helper')).wake, true);
});

test('#402 the simulated PR read returns an object item of the probe sequence (a seeded snapshot) as the result', async () => {
  const { simulated } = require('../../engine/machine-actions');
  const item = { state: 'failed', detail: 'checks failed: test', snapshot: snap({ jobs: [job('test', 'completed', 'failure'), job('e2e', 'in_progress')] }) };
  const s = simulated({ sequences: { probes: { ci: [item] } } });
  const r = await s.probe({ probe: 'pr_checks', stepId: 'ci' });
  assert.equal(r.state, 'failed');
  assert.equal(r.detail, 'checks failed: test');
  assert.deepEqual(JSON.parse(JSON.stringify(r.snapshot)), item.snapshot);
});
