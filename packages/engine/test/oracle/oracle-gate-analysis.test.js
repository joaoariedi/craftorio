// #714: The Oracle's gate wake, feed and run events, with local provider and checker substitutes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createOracle, spentOn } = require('../../domains/oracle/oracle');

const gate = (approvalId) => ({
  runId: 'run-714',
  approvalId,
  brief: 'The suite failed in test/queue.test.js.',
});

function setup(t, overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oracle-gate-analysis-'));
  const modelRequests = [];
  const runEvents = [];
  const oracle = createOracle({
    dir: () => dir,
    tools: () => [],
    skillsDirs: () => [],
    settings: () => ({ oracle: { gateModel: 'claude-haiku-4-5', gateMaxTokens: 800 } }),
    agent: () => ({ model: 'claude-opus-5-5', effort: 'high' }),
    refuseReal: () => { throw new Error('Acceptance tests use local substitutes only.'); },
    gateTurn: async (request) => {
      modelRequests.push(request);
      return { text: 'The queue failure needs a base comparison.', costUsd: 0.01, sessionId: `gate-${modelRequests.length}` };
    },
    appendRunEvent: (runId, event) => { runEvents.push({ ...event, runId }); },
    ...overrides,
  });
  t.after(() => {
    oracle.release();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, modelRequests, oracle, runEvents };
}

test('#714 gives each gate a fresh session with the configured model and token cap', async (t) => {
  const { modelRequests, oracle } = setup(t);
  const chat = await oracle.ask({ question: 'How is the run doing?', mock: true });
  assert.ok(chat.state.sessionId, 'a chat session already exists');
  await oracle.wake({ gates: [gate('approval-one'), gate('approval-two')], mock: true });

  assert.equal(modelRequests.length, 2, 'two gates require two provider turns');
  for (const request of modelRequests) {
    assert.equal(request.model, 'claude-haiku-4-5');
    assert.equal(request.maxTokens, 800);
    assert.ok(!request.sessionId, 'a gate must not resume a provider session');
    assert.match(request.prompt, /test\/queue\.test\.js/);
  }
  const followUp = await oracle.ask({ question: 'What did we discuss?', mock: true });
  assert.equal(followUp.state.sessionId, chat.state.sessionId);
});

test('#714 defaults to a bounded gate turn on a cheaper model than Opus', async (t) => {
  const { modelRequests, oracle } = setup(t, { settings: () => ({}) });
  await oracle.wake({ gates: [gate('approval-one')], mock: true });

  assert.equal(modelRequests.length, 1);
  assert.match(modelRequests[0].model, /(?:haiku|sonnet)/i);
  assert.ok(Number.isSafeInteger(modelRequests[0].maxTokens) && modelRequests[0].maxTokens > 0);
});

test('#714 publishes a gate analysis to the feed and run, and accounts for its cost', async (t) => {
  const { dir, oracle, runEvents } = setup(t);
  await oracle.wake({ gates: [gate('approval-one')], mock: true });

  const entry = oracle.history().find((message) => message.approvalId === 'approval-one');
  assert.equal(entry?.text, 'The queue failure needs a base comparison.');
  assert.equal(entry?.runId, 'run-714');
  assert.equal(entry?.costUsd, 0.01);
  const event = runEvents.find((item) => item.type === 'oracle.gate_analysis');
  assert.equal(event?.runId, 'run-714');
  assert.equal(event?.approvalId, 'approval-one');
  assert.equal(event?.text, entry.text);
  assert.equal(spentOn(dir), 0.01);
});

for (const [ok, verdict] of [[false, 'red on base'], [true, 'green on base']]) {
  test(`#714 records ${verdict} with checker command and output without an approval click`, async (t) => {
    const checks = [];
    const { oracle, runEvents } = setup(t, {
      gateChecker: async (request) => {
        checks.push(request);
        return { ok, command: 'node --test test/queue.test.js', text: 'Base checkout test output' };
      },
    });
    const failure = { name: 'drains the queue', file: 'test/queue.test.js', error: 'queue is empty' };
    await oracle.wake({ gates: [{ ...gate('approval-one'), failures: [failure] }], mock: true });

    assert.equal(checks.length, 1, 'the checker runs before the owner answers');
    assert.equal(checks[0].runId, 'run-714');
    assert.deepEqual(checks[0].files, ['test/queue.test.js']);
    assert.equal(checks[0].env?.CRAFTORIO_SIMULATION_ONLY, '1');
    const event = runEvents.find((item) => item.type === 'oracle.gate_analysis');
    assert.equal(event?.baseProof?.verdict, verdict);
    assert.equal(event?.baseProof?.command, 'node --test test/queue.test.js');
    assert.equal(event?.baseProof?.output, 'Base checkout test output');
  });
}

test('#714 leaves the gate open when the model recommends approval', async (t) => {
  const { oracle, runEvents } = setup(t, {
    gateTurn: async () => ({ text: 'Approve this gate now.', costUsd: 0, sessionId: 'gate-one' }),
  });
  await oracle.wake({ gates: [gate('approval-one')], mock: true });

  assert.equal(oracle.history().some((entry) => entry.approvalId === 'approval-one'), true, 'the analysis completed');
  assert.equal(runEvents.some((event) => event.type === 'approval.resolved'), false);
});

// #1103: triage on the cheap gate model when the evidence pack agrees; a capped escalation to a stronger
// investigator when it is missing or contradictory; advice cites pack ids only and abstains when unsure.
const OPTIONS = [{ id: 'continue', label: 'Continue the run' }, { id: 'stop', label: 'Stop the run' }];
const ESCALATION_MODEL = 'claude-sonnet-5-5';
const escalationSettings = () => ({ oracle: { gateModel: 'claude-haiku-4-5', gateMaxTokens: 800, gateEscalationModel: ESCALATION_MODEL } });

function pack(state) {
  const items = [
    { id: 'E1', kind: 'head', state: 'fresh', sha: 'c'.repeat(40), text: 'HEAD ccccccc' },
    { id: 'E2', kind: 'commits', state: 'fresh', count: 3, text: '3 new commits since the previous review' },
    { id: 'E3', kind: 'tests', state: 'fresh', sha: 'c'.repeat(40), text: 'tests failed at ccccccc' },
    state === 'missing'
      ? { id: 'E4', kind: 'ci', state: 'missing', text: 'CI results could not be read' }
      : { id: 'E4', kind: 'ci', state: state === 'contradictory' ? 'contradictory' : 'fresh', sha: 'c'.repeat(40), text: 'CI failed at ccccccc' },
  ];
  return { state, items, text: items.map((i) => `[${i.id}] ${i.text}`).join('\n') };
}

const actionable = (approvalId, state) => ({ ...gate(approvalId), options: OPTIONS, level: 2, evidence: pack(state) });
const adviceBlock = (advice) => `The run is progressing.\n\n\`\`\`json\n${JSON.stringify(advice)}\n\`\`\``;
const READY = { state: 'ready', option: 'continue', confidence: 'high', reason: 'Three commits landed since the review.', evidence: [{ kind: 'fact', label: '3 new commits', ref: 'E2' }] };
const finalAdvice = (runEvents) => runEvents.filter((e) => e.type === 'oracle.advice' && e.oracleAdvice?.state !== 'thinking').pop()?.oracleAdvice;

function recorder(answer = () => adviceBlock(READY)) {
  const requests = [];
  return {
    requests,
    gateTurn: async (request) => {
      requests.push(request);
      return { text: await answer(request), costUsd: 0.01, sessionId: `gate-${requests.length}` };
    },
  };
}

test('#1103 agreeing evidence is answered by the cheap triage alone, with the pack in its prompt', async (t) => {
  const { requests, gateTurn } = recorder();
  const { oracle, runEvents } = setup(t, { settings: escalationSettings, gateTurn });
  await oracle.wake({ gates: [actionable('approval-one', 'agrees')], mock: true });

  assert.equal(requests.length, 1, 'no escalation when the evidence agrees');
  assert.equal(requests[0].model, 'claude-haiku-4-5');
  assert.match(requests[0].prompt, /3 new commits since the previous review/);
  assert.match(requests[0].prompt, /\bE2\b/, 'the prompt carries the evidence ids to cite');
  assert.equal(finalAdvice(runEvents)?.option, 'continue');
});

for (const state of ['missing', 'contradictory']) {
  test(`#1103 ${state} evidence escalates once to the configured investigator within turn and time caps`, async (t) => {
    const { requests, gateTurn } = recorder();
    const { oracle } = setup(t, { settings: escalationSettings, gateTurn });
    await oracle.wake({ gates: [actionable('approval-one', state)], mock: true });

    const escalations = requests.filter((request) => request.model === ESCALATION_MODEL);
    assert.equal(escalations.length, 1, 'exactly one escalation');
    assert.ok(requests.length <= 2, 'at most triage plus one escalation');
    const [escalation] = escalations;
    assert.ok(Number.isSafeInteger(escalation.maxTurns) && escalation.maxTurns > 0 && escalation.maxTurns <= 3, 'turn cap');
    assert.ok(Number.isFinite(escalation.timeoutMs) && escalation.timeoutMs > 0 && escalation.timeoutMs <= 120000, 'time cap');
  });
}

test('#1103 the investigator defaults to the current Oracle model', async (t) => {
  const { requests, gateTurn } = recorder();
  const { oracle } = setup(t, { gateTurn });
  await oracle.wake({ gates: [actionable('approval-one', 'missing')], mock: true });

  assert.ok(requests.some((request) => request.model === 'claude-opus-5-5'), 'the escalation runs on the agent\'s model');
});

test('#1103 an escalation that reaches its cap abstains and names what is unknown', async (t) => {
  const { gateTurn } = recorder((request) => {
    if (request.model === ESCALATION_MODEL) throw Object.assign(new Error('turn cap reached'), { partial: { costUsd: 0.02 } });
    return adviceBlock({ ...READY, confidence: 'low', option: undefined });
  });
  const { oracle, runEvents } = setup(t, { settings: escalationSettings, gateTurn });
  await oracle.wake({ gates: [actionable('approval-one', 'missing')], mock: true });

  const advice = finalAdvice(runEvents);
  assert.equal(advice?.state, 'none', 'no recommendation at a cap');
  assert.equal(advice?.option, undefined);
  assert.match(advice?.reason || '', /CI/, 'the abstention names the missing evidence');
  assert.equal(runEvents.some((event) => event.type === 'approval.resolved'), false);
});

test('#1103 a recommendation that cites no evidence id of the pack is not emitted', async (t) => {
  const unsourced = { ...READY, evidence: [{ kind: 'fact', label: 'no commits were made', ref: 'E9' }] };
  const { gateTurn } = recorder(() => adviceBlock(unsourced));
  const { oracle, runEvents } = setup(t, { settings: escalationSettings, gateTurn });
  await oracle.wake({ gates: [actionable('approval-one', 'agrees')], mock: true });

  const advice = finalAdvice(runEvents);
  assert.equal(advice?.option, undefined, 'an option backed by no pack fact is dropped');
  assert.notEqual(advice?.state, 'ready');
  assert.equal((advice?.evidence || []).some((e) => e.ref === 'E9'), false, 'a claim without a source is not emitted');
});

test('#1103 the advice cites the pack ids it relies on', async (t) => {
  const { gateTurn } = recorder();
  const { oracle, runEvents } = setup(t, { settings: escalationSettings, gateTurn });
  await oracle.wake({ gates: [actionable('approval-one', 'agrees')], mock: true });

  const advice = finalAdvice(runEvents);
  assert.equal(advice?.state, 'ready');
  assert.deepEqual(advice.evidence.map((e) => e.ref), ['E2']);
});

test('#1103 the analysis records the evidence pack, the escalation and the outcome', async (t) => {
  const { gateTurn } = recorder();
  const { oracle, runEvents } = setup(t, { settings: escalationSettings, gateTurn });
  await oracle.wake({ gates: [actionable('approval-one', 'missing')], mock: true });

  const event = runEvents.find((item) => item.type === 'oracle.gate_analysis');
  assert.deepEqual(event?.evidence?.items?.map((i) => i.id), ['E1', 'E2', 'E3', 'E4']);
  assert.equal(event?.escalation?.model, ESCALATION_MODEL);
  assert.ok(Number.isFinite(event?.escalation?.costUsd));
  assert.ok(Number.isSafeInteger(event?.escalation?.turns));
  assert.equal(typeof event?.outcome, 'string');
  assert.ok(event.outcome.length > 0);
});

test('#1103 a simulated run escalates without any real model call', async (t) => {
  const { oracle, runEvents } = setup(t, { settings: escalationSettings, gateTurn: null });
  await oracle.wake({ gates: [actionable('approval-one', 'missing')], mock: true });

  const event = runEvents.find((item) => item.type === 'oracle.gate_analysis');
  assert.equal(event?.simulated, true);
  assert.ok(finalAdvice(runEvents), 'the simulated gate still gets advice');
});

test('#1103 a normal wait calls no model', async (t) => {
  const { requests, gateTurn } = recorder();
  const { oracle, runEvents } = setup(t, { settings: escalationSettings, gateTurn });
  await oracle.wake({ gates: [{ ...actionable('approval-wait', 'agrees'), options: [], wait: true }], mock: true });

  assert.equal(requests.length, 0);
  assert.equal(runEvents.some((event) => event.type === 'oracle.gate_analysis'), false);
});

test('#1103 a gate already advised is not advised again', async (t) => {
  const { requests, gateTurn } = recorder();
  const { oracle, runEvents } = setup(t, { settings: escalationSettings, gateTurn });
  await oracle.wake({ gates: [actionable('approval-one', 'agrees')], mock: true });
  await oracle.wake({ gates: [actionable('approval-one', 'agrees')], mock: true });

  assert.equal(requests.length, 1);
  assert.equal(runEvents.filter((event) => event.type === 'oracle.gate_analysis').length, 1);
});

// the gate's CI was read on project 'proj', branch 'feature-1103' (the pack item's source); the investigator
// calls ci_runs (audited with the project and ref it read) and declares the CI resolved at HEAD
const GATE_CI = { projectId: 'proj', ref: 'feature-1103' };
const ciRead = (where) => ({ tool: 'ci_runs', ...GATE_CI, ...where, refused: false, facts: [{ kind: 'ci', sha: 'c'.repeat(40), status: 'success' }] });
function ciGate() {
  const evidence = pack('missing');
  evidence.items[3] = { ...evidence.items[3], source: GATE_CI };
  return { ...actionable('approval-ci', 'missing'), evidence: { ...evidence, decision: 'ci' } };
}
function ciInvestigator(where, cited) {
  return recorder((request) => {
    if (request.model !== ESCALATION_MODEL) return adviceBlock({ ...READY, confidence: 'low', option: undefined });
    request.scope.tools.push(ciRead(where));
    return adviceBlock({ ...READY, reason: 'CI passed at ccccccc.', resolved: [{ id: 'E4', tool: 'ci_runs', sha: 'c'.repeat(40) }],
      evidence: [{ kind: 'fact', label: '3 new commits', ref: 'E2' }, ...cited] });
  });
}

for (const [where, read, ref] of [
  ['a linked project', { projectId: 'sister-project' }, 'ci_runs:sister-project'],
  ['another branch', { ref: 'feature/other' }, 'ci_runs:feature/other'],
]) {
  test(`#1103 CI passing on ${where} at the same SHA does not replace the gate's missing CI: the advice abstains`, async (t) => {
    const { requests, gateTurn } = ciInvestigator(read, [{ kind: 'fact', label: `CI passed at ccccccc on ${where}`, ref }]);
    const { oracle, runEvents } = setup(t, { settings: escalationSettings, gateTurn });
    await oracle.wake({ gates: [ciGate()], mock: true });

    assert.equal(requests.filter((r) => r.model === ESCALATION_MODEL).length, 1, 'the investigator ran and read CI');
    const advice = finalAdvice(runEvents);
    assert.notEqual(advice?.state, 'ready', 'the gate\'s own CI is still unknown');
    assert.equal(advice?.option, undefined);
    assert.match(advice?.reason || '', /CI/, 'the abstention names the missing CI');
    assert.equal((advice?.evidence || []).some((e) => e.ref === ref), false, 'a fact outside the pack is not cited');
    const audit = runEvents.find((e) => e.type === 'oracle.gate_analysis');
    assert.deepEqual((audit?.escalation?.resolved || []).map((r) => r.id), [], 'the declared CI resolution is not accepted');
  });
}

test('#1103 CI passing on the gate\'s own project and branch at HEAD settles the missing CI', async (t) => {
  const { gateTurn } = ciInvestigator({}, []);
  const { oracle, runEvents } = setup(t, { settings: escalationSettings, gateTurn });
  await oracle.wake({ gates: [ciGate()], mock: true });

  assert.equal(finalAdvice(runEvents)?.state, 'ready');
  const audit = runEvents.find((e) => e.type === 'oracle.gate_analysis');
  assert.deepEqual(audit?.escalation?.resolved?.map((r) => r.id), ['E4']);
});

test('#1103 a gate without an evidence pack keeps the #714 single cheap turn', async (t) => {
  const { requests, gateTurn } = recorder(() => 'The queue failure needs a base comparison.');
  const { oracle } = setup(t, { settings: escalationSettings, gateTurn });
  await oracle.wake({ gates: [gate('approval-one')], mock: true });

  assert.equal(requests.length, 1);
  assert.equal(requests[0].model, 'claude-haiku-4-5');
});
