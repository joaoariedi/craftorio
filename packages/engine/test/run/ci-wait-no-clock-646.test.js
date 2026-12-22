// #646 regression, its first three tests written before the fix: the `ci` step of fragments/pr-pipeline.yaml waits for a pull request's
// checks as long as they work, never until a clock ends it, and the person's answer to a red CI reaches the developer.
// Before the fix: `loop.max_duration: 1h` opened ci_failed ("did not pass") with nothing red, or about a red whose
// correction was already pushed; after `max_visits: 5` the answer's text only read the same red again.
// Also: checks that never start and checks queued with nothing moving are said as that, with the link; a check that cannot
// be read does not call the agent for ever; the gate says what was tried.
// Seams: a whole mock WorkflowRun on the real fragment (ci, ci_failed, pr_monitor), an injected `probe` whose
// snapshots come from the platforms' own JSON (githubSnapshot / gitlabSnapshot), Date mocked: each read of the checks
// moves the clock, the timers stay real.
require('../../domains/run').useRunComposition(); // #499: these tests start runs, so they hand the run its composition
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WorkflowRun } = require('../../engine/workflow');
const { githubSnapshot, gitlabSnapshot } = require('../../engine/pr-watcher');

process.env.CRAFTORIO_MOCK_DELAY_SCALE = process.env.CRAFTORIO_MOCK_DELAY_SCALE || '0.05';

const MIN = 60e3;
const TEST_LOG = 'not ok 3 - adds two numbers\nAssertionError [ERR_ASSERTION]: Expected values to be strictly equal:\n2 !== 3';
const WORKFLOW = `
apiVersion: craftorio/v1
kind: Workflow
metadata: { name: fixture-ci-wait-646 }
inputs:
  base_branch: { type: string, default: main }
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

// one read of the checks, as each platform answers it. `unit` is the check that runs, fails or passes
const PLATFORMS = {
  GitHub: {
    url: 'https://github.com/acme/app/pull/42',
    snapshot(head, unit) {
      const check = { queued: { status: 'QUEUED' }, running: { status: 'IN_PROGRESS' }, failed: { status: 'COMPLETED', conclusion: 'FAILURE' }, passed: { status: 'COMPLETED', conclusion: 'SUCCESS' } }[unit];
      const pr = {
        state: 'OPEN', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', headRefOid: head, baseRefName: 'main', baseRefOid: 'b1', comments: [], reviews: [],
        statusCheckRollup: unit === 'none' ? [] : [{ __typename: 'CheckRun', name: 'lint', status: 'COMPLETED', conclusion: 'SUCCESS' }, { __typename: 'CheckRun', name: 'unit', ...check }],
      };
      return githubSnapshot({ pr, logs: { unit: TEST_LOG } });
    },
  },
  GitLab: {
    url: 'https://gitlab.com/acme/app/-/merge_requests/42',
    snapshot(head, unit) {
      const mr = { state: 'opened', sha: head, target_branch: 'main', diff_refs: { start_sha: 'b1' }, detailed_merge_status: 'mergeable', has_conflicts: false };
      const jobs = unit === 'none' ? [] : [{ id: 1, name: 'lint', status: 'success' }, { id: 2, name: 'unit', status: { queued: 'pending', running: 'running', failed: 'failed', passed: 'success' }[unit] }];
      return gitlabSnapshot({ mr, jobs, logs: { unit: TEST_LOG } });
    },
  },
};
const STATE = { none: ['none', 'no check registered on the head commit yet'], queued: ['pending', '1 of 2 checks still running'], running: ['pending', '1 of 2 checks still running'], failed: ['failed', 'checks failed: unit'], passed: ['passed', 'all 2 checks passed'] };

// `unitAt({ minutes, fixes })` → the state of the check `unit` at that minute of the run, after that many corrections
// of the developer (each one is a new head). `every`: the minutes between two reads. `answer(gate, run)`: the person's
// answer to the first ci_failed; a second one is rejected, so a run that asks again ends.
async function runCi(t, { platform, unitAt, ciStatus, every = 20, answer = null }) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-11T12:00:00Z') });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-646-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const file = path.join(dir, 'wf.yaml');
  fs.writeFileSync(file, WORKFLOW);
  const { url, snapshot } = PLATFORMS[platform];
  const started = Date.now();
  const events = [];
  const sent = (step) => events.filter((e) => e.type === 'session.message_sent' && e.step_id === step);
  const run = new WorkflowRun({
    file, inputs: {}, mock: true, runsDir: path.join(dir, 'runs'), skillsDirs: [],
    mockSequences: { ci_status: ciStatus, failure_class: ['code'] },
    probe: async (args) => {
      if (args.probe === 'pr_monitor') return { state: 'merged', detail: 'merged' };
      assert.equal(args.target, url);
      t.mock.timers.tick(every * MIN);
      const fixes = sent('ci:delegate').length + sent('ci_failed:delegate').length;
      const unit = unitAt({ minutes: (Date.now() - started) / MIN, fixes });
      if (unit === 'unreadable') throw new Error('gh: HTTP 502');
      const [state, detail] = STATE[unit];
      return { state, detail, head: `a${fixes + 1}`, snapshot: snapshot(`a${fixes + 1}`, unit) };
    },
  });
  const gates = [];
  run.on('event', (ev) => {
    events.push(ev);
    // the mock agent always answers GitHub's URL: the platform under test instead
    if (ev.type === 'step.finished' && ev.step_id === 'ci') run.ctx.steps.ci.output.pr_url = url;
    if (ev.type !== 'approval.requested') return;
    gates.push(ev);
    setImmediate(() => {
      if (gates.length === 1 && answer) answer(ev, run);
      else run.resolveApproval(ev.approval_id, ev.choices ? ev.choices.at(-1).id : false);
    });
  });
  await run.start();
  return { events, gates, sent, minutes: (Date.now() - started) / MIN, finished: events.find((e) => e.type === 'workflow.finished') };
}

const askedAbout = (gates) => gates.map((g) => g.message).join('\n---\n');

for (const platform of Object.keys(PLATFORMS)) {
  test(`#646 ${platform}: checks that take three hours are waited for, with no question and no agent`, { timeout: 60000 }, async (t) => {
    const { events, gates, sent, minutes, finished } = await runCi(t, {
      platform, ciStatus: ['pending'],
      unitAt: (now) => (now.minutes < 180 ? 'running' : 'passed'),
    });
    assert.equal(gates.length, 0, `nothing is red, so nothing is asked; after ${minutes} min the run asked: ${askedAbout(gates)}`);
    assert.equal(finished.status, 'success', finished.error);
    assert.ok(minutes >= 180, `the run waited for the checks (${minutes} min)`);
    assert.equal(sent('ci').length, 1, 'the agent opened the pull request and was not called to wait');
    const polls = events.filter((e) => e.type === 'step.probe' && e.action === 'poll');
    assert.deepEqual([...new Set(polls.map((e) => e.since))], ['2026-12-11T12:20:00.000Z'], 'every read says since when the run waits');
    assert.equal(events.some((e) => e.kind === 'checks_stuck'), false, 'a running check is not a stuck platform');
  });

  test(`#646 ${platform}: a correction pushed at the end of the hour is waited for, never asked about the old red`, { timeout: 60000 }, async (t) => {
    const { gates, sent, finished } = await runCi(t, {
      platform, ciStatus: ['pending', 'failed'], every: 10,
      // red at minute 50, the correction pushed then; its own checks end 40 minutes later
      unitAt: ({ minutes, fixes }) => (fixes ? (minutes < 90 ? 'running' : 'passed') : minutes < 50 ? 'running' : 'failed'),
    });
    assert.equal(sent('ci:delegate').length, 1, 'the red went to the developer once');
    assert.equal(gates.length, 0, `the correction's checks still run; the run asked: ${askedAbout(gates)}`);
    assert.equal(finished.status, 'success', finished.error);
  });

  test(`#646 ${platform}: an instruction given after the fifth correction reaches the developer`, { timeout: 60000 }, async (t) => {
    const INSTRUCTION = 'The rounding is wrong: use Math.trunc in src/add.js';
    const { events, gates, sent, finished } = await runCi(t, {
      platform, every: 1,
      ciStatus: ['pending', ...Array(20).fill('failed')],
      // every correction of the developer's own stays red; the one that follows the instruction passes
      unitAt: ({ fixes }) => (fixes > 5 ? 'passed' : 'failed'),
      // the gate's answer that takes a text ("correct it like this"), else its Approve with the text
      answer: (gate, run) => run.resolveApproval(gate.approval_id, gate.choices?.find((c) => c.feedback_required)?.id ?? true, 'user', INSTRUCTION),
    });
    const fixes = sent('ci:delegate');
    assert.ok(gates.length >= 1, 'the limit of five corrections still asks the person');
    assert.equal(fixes.slice(0, 5).some((e) => e.prompt.includes(INSTRUCTION)), false, 'five corrections came before the question');
    const given = [...fixes.slice(5), ...sent('ci_failed:delegate')];
    assert.equal(given.some((e) => e.prompt.includes(INSTRUCTION)), true, `the developer was called with the person's text; corrections: ${fixes.length}, questions: ${gates.length}`);
    assert.equal(finished.status, 'success', finished.error);
    assert.equal(gates.length, 1, 'the step got its corrections back and did not ask again');
    const asked = events.indexOf(gates[0]);
    assert.equal(events.slice(asked).some((e) => e.type === 'session.message_sent' && e.step_id === 'ci'), false, 'the checks of the person\'s correction are waited for with no agent');
    assert.deepEqual(gates[0].choices.map((c) => [c.id, !!c.feedback_required]), [['correct', true], ['retry', false], ['stop', false]]);
    assert.match(gates[0].shape.what, /after 5 corrections, the limit/);
    assert.equal(gates[0].message.match(/^Correction \d: \S/gm)?.length, 5, gates[0].message);
    assert.match(gates[0].message, /Commit: a6/, 'the question names the commit it is about');
  });

  test(`#646 ${platform}: checks that never start are said as that, with the link, never as "did not pass"`, { timeout: 60000 }, async (t) => {
    const { gates, sent, finished } = await runCi(t, { platform, every: 6, ciStatus: ['pending'], unitAt: () => 'none' });
    assert.equal(gates.length, 1);
    assert.match(gates[0].shape.what, /No check started on https:/);
    assert.ok(gates[0].message.includes(PLATFORMS[platform].url), gates[0].message);
    assert.doesNotMatch(gates[0].message, /did not pass/);
    assert.equal(gates[0].shape.recommend.option, 'retry');
    assert.equal(sent('ci').length, 2, 'the agent opened the pull request and looked once at why nothing started');
    assert.equal(sent('ci:delegate').length, 0, 'the developer has nothing to correct');
    assert.equal(finished.status, 'failed', 'the test stops the run at the gate');
  });

  test(`#646 ${platform}: checks queued with nothing moving are said once, with the link, and the run goes on waiting`, { timeout: 60000 }, async (t) => {
    const { events, gates, sent, finished } = await runCi(t, { platform, ciStatus: ['pending'], unitAt: ({ minutes }) => (minutes < 400 ? 'queued' : 'passed') });
    assert.equal(gates.length, 0, askedAbout(gates));
    assert.equal(finished.status, 'success', finished.error);
    assert.equal(sent('ci').length, 1);
    const said = events.filter((e) => e.kind === 'checks_stuck');
    assert.equal(said.length, 1);
    assert.ok(said[0].message.includes(PLATFORMS[platform].url), said[0].message);
    const keys = events.filter((e) => e.type === 'step.probe' && e.action === 'poll').map((e) => e.reason_key);
    assert.equal(keys[0], 'run.watcher_checks_queued');
    assert.equal(keys.at(-1), 'run.watcher_queue_stuck');
  });
}

test('#646 checks that cannot be read for an hour stop calling the agent, and the question does not say they failed', { timeout: 60000 }, async (t) => {
  const { gates, sent, minutes } = await runCi(t, { platform: 'GitHub', every: 10, ciStatus: ['pending'], unitAt: () => 'unreadable' });
  assert.equal(gates.length, 1);
  assert.ok(minutes <= 80, `the hour still bounds the agent's turns (${minutes} min, ${sent('ci').length} turns)`);
  assert.match(gates[0].message, /could not follow the checks of https:.*\n.*HTTP 502/);
  assert.doesNotMatch(gates[0].message, /did not pass/);
});

test('#646 the supervisor\'s last text at a gate is marked as old once the commit or the error changed', async () => {
  const { methods } = require('../../engine/run/supervision');
  const ci = { probeHead: 'aaaaaaaaaa', output: { failure_log: 'unit failed' } };
  const run = { ...methods, supervisorCfg: { onCall: true, perStep: 1, total: 6, maxCost: null }, supervisorUsed: 1, ctx: { previous_step: 'ci', steps: { ci } }, worktreeHead: () => null, emitEvent() {} };
  const step = { id: 'ci_failed', message: 'CI failed' };
  const st = { onCall: [{}], lastDiagnosis: { explanation: 'The unit test is wrong.', what: 'unit fails', recommend: { option: 'stop', reason: 'x' }, options: [] } };
  st.diagnosisOf = run.diagnosisSubject(step);
  const ask = async () => (await run.superviseEscalation(step, st, Date.now())).diagnosis;
  assert.equal((await ask()).explanation, 'The unit test is wrong.', 'the same commit and error: its text stands');
  ci.output = { failure_log: 'lint failed' };
  assert.equal((await ask()).explanation, 'Old text of the supervisor, about another error: The unit test is wrong.');
  ci.probeHead = 'bbbbbbbbbb';
  const old = await ask();
  assert.equal(old.explanation, 'Old text of the supervisor, about commit aaaaaaaa: The unit test is wrong.');
  assert.deepEqual([old.what, old.recommend, old.options], [undefined, undefined, undefined], 'its line 1, advice and consequences are about another failure');
});

test('#646 a second pull request (bring_monitor) past its fix rounds: the person\'s text reaches the developer and the rounds come back', async () => {
  const { prFixMethods, MAX_FIX_ROUNDS } = require('../../engine/run/pr-fix');
  const url = PLATFORMS.GitHub.url;
  const asked = [];
  const run = {
    ...prFixMethods, wf: { steps: [{ id: 'bring_monitor', transitions: [{ delegate: {} }] }] }, prFixRounds: MAX_FIX_ROUNDS, prFixTried: ['Correction 5: changed the rounding'],
    prMonitorTarget: () => ({ stepId: 'bring_monitor', url, card: { head: 'a6' } }), emitEvent() {},
    requestApproval: async (gate) => { asked.push(gate); return { answer: 'correct', feedback: 'Use Math.trunc' }; },
  };
  assert.equal(run.prFixFromApp({ prompt: 'unit failed' }).limit, true);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(asked[0].choices.map((c) => [c.id, !!c.feedback_required]), [['correct', true], ['allow', false], ['stop', false]]);
  assert.ok(asked[0].shape.details.includes('Correction 5: changed the rounding'), 'the question says what was tried');
  assert.match(run.prFix.prompt, /unit failed[\s\S]*Use Math\.trunc/);
  run.prFix = null;
  for (let i = 1; i < MAX_FIX_ROUNDS; i++) {
    assert.equal(run.prFixFromApp({ prompt: 'again' }).queued, true, `round ${i + 1} after the text needs no question`);
    run.prFix = null;
  }
  assert.equal(run.prFixFromApp({ prompt: 'again' }).limit, true, 'the limit stays');
});
