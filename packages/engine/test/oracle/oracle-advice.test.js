// #729: the Oracle's advice (`oracleAdvice`) at every decision point: human gates, the failure banner (the
// resume selector) and the PR watcher's waiting states. Acceptance tests written before the code.
//
// Seams:
// - domains/oracle/oracle-advice.js (new): normalizeAdvice(raw, point) → the advice the screen gets, where
//   point = { options: [{ id, label?, consequence?, landsRed? }], level } (landsRed: the option lands the change
//   with a red suite) and `baseProof` ({ verdict }) when the engine checked the failures on the base;
//   waitAdvice({ reason_key, reason, waitedMs?, limitMs?, options? }) → the advice of a waiting state.
// - createOracle(...).wake({ gates }) (#714): each gate carries its options and level; the run events go through
//   the appendRunEvent hook. The model answers the advice as a ```json block in its text.
// - service/areas/resume.js resumeOptions: the failure banner's resume selector carries the latest
//   `oracle.advice` of the banner as `oracleAdvice`.
// The new module is loaded inside each test (it does not exist before the change).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createOracle } = require('../../domains/oracle/oracle');

const loadAdvice = () => require('../../domains/oracle/oracle-advice');

const STATES = ['thinking', 'ready', 'none', 'failed'];
const GATE_OPTIONS = [
  { id: 'continue', label: 'Continue to the build anyway', consequence: 'The change is reported as not tested green.', landsRed: true },
  { id: 'stop', label: 'Stop the run', consequence: 'Ends the run as failed; the branch keeps the work.' },
];
const FAILURE = { name: 'signs in', file: 'test/auth.test.js', error: 'expected 200, got 500' };

const fenced = (advice, prose = 'My view of this gate.') => `${prose}\n\n\`\`\`json\n${JSON.stringify(advice)}\n\`\`\`\n`;
const isIso = (value) => typeof value === 'string' && !Number.isNaN(Date.parse(value));
const hasNoOption = (advice) => advice.option === undefined || advice.option === null || advice.option === '';

// ---- the contract (normalizeAdvice) ----

test('#729 a ready advice naming a real option keeps it, with its reason, evidence, level and time', () => {
  const { normalizeAdvice } = loadAdvice();
  const advice = normalizeAdvice({
    state: 'ready', option: 'stop', confidence: 'high', reason: 'The failure is in the code this run changed.',
    evidence: [{ kind: 'test', label: 'auth.test.js passes on main', ref: 'runs/run-729/logs/base-check.txt' }],
  }, { options: GATE_OPTIONS, level: 3 });

  assert.equal(advice.state, 'ready');
  assert.equal(advice.option, 'stop');
  assert.equal(advice.reason, 'The failure is in the code this run changed.');
  assert.equal(advice.level, 3);
  assert.equal(advice.confidence, 'high');
  assert.deepEqual(advice.evidence, [{ kind: 'test', label: 'auth.test.js passes on main', ref: 'runs/run-729/logs/base-check.txt' }]);
  assert.equal(isIso(advice.at), true, `at is an ISO time: ${advice.at}`);
});

test('#729 an option that is not one of the decision point\'s options becomes state none', () => {
  const { normalizeAdvice } = loadAdvice();
  const advice = normalizeAdvice({ state: 'ready', option: 'merge_now', confidence: 'high', reason: 'Merge it.' }, { options: GATE_OPTIONS, level: 2 });

  assert.equal(advice.state, 'none');
  assert.equal(hasNoOption(advice), true, `no option: ${advice.option}`);
  assert.ok(String(advice.reason || '').trim(), 'says why it does not opine');
});

test('#729 low confidence escalates: no option, and the reason says what is missing', () => {
  const { normalizeAdvice } = loadAdvice();
  const advice = normalizeAdvice({ state: 'ready', option: 'stop', confidence: 'low', reason: 'I could not check the base: its checkout is missing.' }, { options: GATE_OPTIONS, level: 2 });

  assert.equal(hasNoOption(advice), true, `no option: ${advice.option}`);
  assert.equal(advice.confidence, 'low');
  assert.match(advice.reason, /base/);
  assert.notEqual(advice.state, 'failed');
});

test('#729 a level 5 decision point is shown the advice but never an option to act on', () => {
  const { normalizeAdvice } = loadAdvice();
  const advice = normalizeAdvice({ state: 'ready', option: 'stop', confidence: 'high', reason: 'Stop: the release notes are wrong.' }, { options: GATE_OPTIONS, level: 5 });

  assert.equal(advice.level, 5);
  assert.equal(hasNoOption(advice), true, `no option: ${advice.option}`);
  assert.match(advice.reason, /release notes/);
  assert.notEqual(advice.state, 'failed');
});

test('#729 an advice state is always one of thinking, ready, none or failed', () => {
  const { normalizeAdvice } = loadAdvice();
  const advice = normalizeAdvice({ state: 'approved', option: 'stop', confidence: 'high', reason: 'x' }, { options: GATE_OPTIONS, level: 2 });
  assert.equal(STATES.includes(advice.state), true, `state: ${advice.state}`);
  assert.notEqual(advice.state, 'ready', 'an unknown state is not taken as ready');
});

for (const [label, baseProof] of [['without a base check', null], ['when the base is green', { verdict: 'green on base' }], ['when the base check is inconclusive', { verdict: 'inconclusive on base' }]]) {
  test(`#729 never recommends landing with a red suite ${label}`, () => {
    const { normalizeAdvice } = loadAdvice();
    const advice = normalizeAdvice({ state: 'ready', option: 'continue', confidence: 'high', reason: 'The red is not this change.' }, { options: GATE_OPTIONS, level: 3, baseProof });
    assert.notEqual(advice.option, 'continue');
  });
}

test('#729 may recommend landing with a red suite when the engine proved the red is on the base', () => {
  const { normalizeAdvice } = loadAdvice();
  const advice = normalizeAdvice({
    state: 'ready', option: 'continue', confidence: 'high', reason: 'The failing test also fails on main.',
    evidence: [{ kind: 'test', label: 'auth.test.js fails on main too' }],
  }, { options: GATE_OPTIONS, level: 3, baseProof: { verdict: 'red on base', command: 'node --test test/auth.test.js' } });

  assert.equal(advice.state, 'ready');
  assert.equal(advice.option, 'continue');
  assert.ok(advice.evidence.length >= 1);
});

test('#729 the failure banner\'s advice names one of the resume selector\'s steps, or none', () => {
  const { normalizeAdvice } = loadAdvice();
  const steps = [{ id: 'plan' }, { id: 'develop' }, { id: 'fix' }];
  const good = normalizeAdvice({ state: 'ready', option: 'develop', confidence: 'medium', reason: 'The developer stopped on a quota limit.' }, { options: steps, level: 2 });
  assert.equal(good.option, 'develop');
  const bad = normalizeAdvice({ state: 'ready', option: 'deploy', confidence: 'high', reason: 'Resume at deploy.' }, { options: steps, level: 2 });
  assert.equal(bad.state, 'none');
  assert.equal(hasNoOption(bad), true, `no option: ${bad.option}`);
});

// ---- the waiting states (waitAdvice): no model call while nothing can be decided ----

for (const [key, reason] of [['run.watcher_failed_log', "unit failed: waiting for the failed job's log"], ['run.watcher_checks_running', '2 of 5 checks still running']]) {
  test(`#729 ${key} gets state none: nothing to decide yet`, () => {
    const { waitAdvice } = loadAdvice();
    const advice = waitAdvice({ reason_key: key, reason, waitedMs: 60_000, limitMs: 30 * 60_000, options: [{ id: 'wait' }, { id: 'stop' }] });
    assert.equal(advice.state, 'none');
    assert.equal(hasNoOption(advice), true, `no option: ${advice.option}`);
    assert.match(advice.reason, /^nothing to decide yet/i);
  });
}

test('#729 a wait past its limit names one of the real options', () => {
  const { waitAdvice } = loadAdvice();
  const advice = waitAdvice({
    reason_key: 'run.watcher_checks_running', reason: '2 of 5 checks still running',
    waitedMs: 3 * 60 * 60_000, limitMs: 30 * 60_000, options: [{ id: 'wait' }, { id: 'stop' }],
  });
  assert.equal(advice.state, 'ready');
  assert.equal(['wait', 'stop'].includes(advice.option), true, `option: ${advice.option}`);
  assert.ok(String(advice.reason || '').trim());
});

// ---- the gate path (#714 per-gate turn) ----

function setup(t, overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oracle-advice-'));
  const modelRequests = [];
  const runEvents = [];
  const oracle = createOracle({
    dir: () => dir,
    tools: () => [],
    skillsDirs: () => [],
    settings: () => ({}),
    agent: () => ({ model: 'claude-opus-5-5', effort: 'high' }),
    refuseReal: () => { throw new Error('Acceptance tests use local substitutes only.'); },
    gateTurn: async (request) => {
      modelRequests.push(request);
      return {
        text: fenced({ state: 'ready', option: 'stop', confidence: 'high', reason: 'The failure is in the code this run changed.', evidence: [{ kind: 'test', label: 'auth.test.js passes on main' }] }),
        costUsd: 0.02, sessionId: `gate-${modelRequests.length}`,
      };
    },
    appendRunEvent: (runId, event) => { runEvents.push({ ...event, runId }); },
    ...overrides,
  });
  t.after(() => {
    oracle.release();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { modelRequests, oracle, runEvents };
}

const gate = (approvalId, extra = {}) => ({
  runId: 'run-729', approvalId, brief: 'The suite failed in test/auth.test.js.', options: GATE_OPTIONS, level: 3, ...extra,
});
const advicesOf = (runEvents, approvalId) => runEvents
  .filter((e) => e.type === 'oracle.advice' && (e.approval_id ?? e.approvalId) === approvalId)
  .map((e) => e.oracleAdvice || e.advice || e);

test('#729 a gate gets a thinking advice, then a ready one naming a real option, recorded in the run events', async (t) => {
  const { oracle, runEvents } = setup(t);
  await oracle.wake({ gates: [gate('approval-1')], mock: true });

  const advices = advicesOf(runEvents, 'approval-1');
  assert.deepEqual(advices.map((a) => a.state), ['thinking', 'ready']);
  assert.equal(advices[1].option, 'stop');
  assert.equal(advices[1].reason, 'The failure is in the code this run changed.');
  assert.equal(advices[1].level, 3);
  const final = runEvents.filter((e) => e.type === 'oracle.advice').pop();
  assert.ok(typeof final.model === 'string' && final.model, 'the event names the model');
  assert.equal(final.costUsd, 0.02, 'the event records the advice\'s cost');
  assert.equal(Number.isFinite(final.durationMs), true, 'the event records the advice\'s time');
});

test('#729 a gate advice naming an option the gate does not offer is emitted as none', async (t) => {
  const { oracle, runEvents } = setup(t, {
    gateTurn: async () => ({ text: fenced({ state: 'ready', option: 'approve', confidence: 'high', reason: 'Approve it.' }), costUsd: 0 }),
  });
  await oracle.wake({ gates: [gate('approval-1')], mock: true });

  const final = advicesOf(runEvents, 'approval-1').pop();
  assert.equal(final?.state, 'none');
  assert.equal(hasNoOption(final), true, `no option: ${final?.option}`);
});

test('#729 a gate session that errors ends in state failed with the reason', async (t) => {
  const { oracle, runEvents } = setup(t, {
    gateTurn: async () => { throw new Error('the model timed out'); },
  });
  await oracle.wake({ gates: [gate('approval-1')], mock: true });

  const final = advicesOf(runEvents, 'approval-1').pop();
  assert.equal(final?.state, 'failed');
  assert.match(String(final?.reason || ''), /timed out/);
  assert.equal(hasNoOption(final), true);
});

for (const [ok, verdict, allowed] of [[false, 'red on base', true], [true, 'green on base', false]]) {
  test(`#729 a gate that lands a red suite: the advice names it only when the red is on the base (${verdict})`, async (t) => {
    const { oracle, runEvents } = setup(t, {
      gateChecker: async () => ({ ok, command: 'node --test test/auth.test.js', text: 'Base checkout test output' }),
      gateTurn: async () => ({ text: fenced({ state: 'ready', option: 'continue', confidence: 'high', reason: 'The failing test also fails on main.' }), costUsd: 0 }),
    });
    await oracle.wake({ gates: [gate('approval-1', { failures: [FAILURE] })], mock: true });

    const final = advicesOf(runEvents, 'approval-1').pop();
    assert.ok(final, 'an advice is emitted');
    assert.equal(final.option === 'continue', allowed, `option: ${final.option}`);
  });
}

test('#729 low and high levels use their own models: a cheaper one for 1-2, the current one for 3-5', async (t) => {
  const { modelRequests, oracle } = setup(t);
  await oracle.wake({ gates: [gate('approval-low', { level: 2 }), gate('approval-high', { level: 4 })], mock: true });

  assert.equal(modelRequests.length, 2);
  assert.match(modelRequests[0].model, /(?:haiku|sonnet)/i);
  assert.equal(modelRequests[1].model, 'claude-opus-5-5');
  for (const request of modelRequests) assert.ok(!request.sessionId, 'each advice is its own short session');
});

test('#729 the model per level comes from settings', async (t) => {
  const { modelRequests, oracle } = setup(t, {
    settings: () => ({ oracle: { adviceModels: { 1: 'model-one', 2: 'model-two', 3: 'model-three', 4: 'model-four', 5: 'model-five' } } }),
  });
  await oracle.wake({ gates: [gate('approval-low', { level: 2 }), gate('approval-high', { level: 4 })], mock: true });

  assert.deepEqual(modelRequests.map((r) => r.model), ['model-two', 'model-four']);
});

test('#729 producing an advice never answers the gate nor resumes the run', async (t) => {
  const { oracle, runEvents } = setup(t, {
    gateTurn: async () => ({ text: fenced({ state: 'ready', option: 'stop', confidence: 'high', reason: 'Stop now; I would answer it for you.' }), costUsd: 0 }),
  });
  await oracle.wake({ gates: [gate('approval-1')], mock: true });

  assert.ok(runEvents.some((e) => e.type === 'oracle.advice'), 'the advice was produced');
  assert.deepEqual(runEvents.filter((e) => e.type === 'approval.resolved' || e.type === 'run.resume' || e.type === 'run.resumed').map((e) => e.type), []);
  const { NEVER_ALLOWED } = require('../../domains/night/night-watch');
  assert.equal(NEVER_ALLOWED.some((n) => n.id === 'answer-gate'), true);
});

test('#729 oracle.advice is a known run event type', () => {
  const { RUN_EVENT_TYPES } = require('@craftorio/shared/types');
  assert.equal(RUN_EVENT_TYPES.includes('oracle.advice'), true);
});

// ---- the failure banner: the resume selector carries the latest advice ----

const FLOW = `apiVersion: craftorio/v1
kind: Workflow
metadata:
  name: advice-729
agents:
  developer: { provider: claude, model: m, session: persistent }
steps:
  - id: plan
    agent: developer
    prompt: "plan"
  - id: develop
    agent: developer
    prompt: "develop"
  - id: finish
    agent: developer
    prompt: "finish"
`;

function failedRun(t, extra) {
  const resumeArea = require('../../service/areas/resume');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'advice-banner-729-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'flow.yaml');
  fs.writeFileSync(file, FLOW);
  const runDir = path.join(root, 'run-729');
  fs.mkdirSync(runDir);
  const events = [
    { type: 'workflow.started', file: 'flow.yaml', inputs: {} },
    { type: 'step.started', step_id: 'plan' },
    { type: 'step.finished', step_id: 'plan' },
    { type: 'step.started', step_id: 'develop' },
    { type: 'step.finished', step_id: 'develop', error: 'quota exceeded' },
    { type: 'workflow.finished', status: 'failed', error: 'quota exceeded' },
    ...extra,
  ];
  fs.writeFileSync(path.join(runDir, 'events.jsonl'), `${events.map((e) => JSON.stringify(e)).join('\n')}\n`);
  return resumeArea({
    ws: { runs: root }, runFolder: () => runDir, runIsLive: () => false, runAlive: () => false, projectWorkflowFile: () => file,
    startWorkflowRun: () => ({ runId: 'new' }),
  });
}

const bannerAdvice = (advice) => ({
  type: 'oracle.advice', key: 'banner', oracleAdvice: { level: 2, confidence: 'medium', evidence: [], at: '2026-12-12T15:02:11Z', ...advice },
});

test('#729 a failed run\'s resume selector carries the Oracle\'s latest advice about where to resume', (t) => {
  const area = failedRun(t, [
    bannerAdvice({ state: 'thinking' }),
    bannerAdvice({ state: 'ready', option: 'develop', reason: 'The developer stopped on a quota limit; resume it.' }),
  ]);
  const options = area.resumeOptions({ runId: 'run-729' });

  assert.equal(options.oracleAdvice?.state, 'ready');
  assert.equal(options.oracleAdvice?.option, 'develop');
  assert.equal(options.steps.some((s) => s.id === options.oracleAdvice.option), true);
});

test('#729 a failed run without an advice yet has no oracleAdvice option to pre-select', (t) => {
  const area = failedRun(t, []);
  const options = area.resumeOptions({ runId: 'run-729' });
  assert.equal(options.oracleAdvice == null || hasNoOption(options.oracleAdvice), true);
  assert.equal(options.suggested, 'develop', 'the existing suggestion stays as the fallback');
});
