// #1103 (review 2): what a gate decides comes from its step id, "since the previous review" stays the review's,
// the public advice text is written from verified facts, an escalation's resolutions must be backed by a tool it
// called at HEAD, and a failed triage still leaves its audit.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createOracle } = require('../../domains/oracle/oracle');
const { collectGateEvidence, previousReview } = require('../../domains/oracle/oracle-gate-evidence');
const { adviceText, citedAdvice } = require('../../domains/oracle/oracle-advice');
const { isReviewStep } = require('@craftorio/shared/review-step');

const HEAD = 'c'.repeat(40);
const OLD = 'd'.repeat(40);
const INVESTIGATOR = 'investigator-model';

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oracle-gate-review-2-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('#1103 the gate decision comes from the open gate\'s step id, not from its a1 approval id', async (t) => {
  const runDir = tmp(t);
  const ts = new Date().toISOString();
  const decision = async (stepId) => (await collectGateEvidence({ runDir, approvalId: 'a1',
    events: [{ type: 'approval.requested', approval_id: 'a1', step_id: stepId, ts }] })).decision;
  assert.equal(await decision('develop:context_limit'), 'progress');
  assert.equal(await decision('pr_monitor:fix_limit'), 'ci');
  assert.equal(await decision('pr_monitor:fix_failed'), 'ci');
  assert.equal(await decision('ci_failed'), 'ci');
  assert.equal(await decision('test_failed'), 'tests');
});

test('#1103 the previous review wins over a later gate analysis, whose HEAD is kept apart', () => {
  const analysis = { type: 'oracle.gate_analysis', evidence: { items: [{ kind: 'head', sha: HEAD }] } };
  const review = { type: 'step.finished', step_id: 'code_review', reviewed_sha: OLD };
  assert.deepEqual(previousReview([review, analysis]), { sha: OLD, label: 'the previous review', analysis: HEAD });
  assert.deepEqual(previousReview([analysis, review]), { sha: OLD, label: 'the previous review' });
  assert.deepEqual(previousReview([analysis]), { sha: HEAD, label: 'the previous gate analysis' });
  // an older event without reviewed_sha: only a review step's commit_sha counts, never a preview's
  assert.equal(previousReview([{ type: 'step.finished', step_id: 'preview', output: { commit_sha: OLD } }]), null);
  assert.equal(previousReview([{ type: 'step.finished', step_id: 'review', output: { commit_sha: OLD } }])?.sha, OLD);
});

test('#1103 isReviewStep names review steps and not preview steps', () => {
  for (const id of ['review', 'code_review', 'spec-review', 'codeReview', 'review_fanout']) assert.equal(isReviewStep(id), true, id);
  for (const id of ['preview', 'pr_preview', 'develop', '', null]) assert.equal(isReviewStep(id), false, String(id));
});

const PACK = {
  state: 'agrees',
  items: [
    { id: 'E1', kind: 'head', state: 'fresh', sha: HEAD, text: 'HEAD ccccccc' },
    { id: 'E2', kind: 'commits', state: 'fresh', count: 3, text: '3 new commits since the previous review' },
    { id: 'E3', kind: 'ci', state: 'missing', text: 'CI: missing (no CI run found)' },
  ],
};

test('#1103 the public advice text comes from the cited facts, never from the model\'s claim', () => {
  const raw = { state: 'ready', option: 'continue', reason: 'No commits were made.', evidence: [{ kind: 'fact', label: 'nothing happened', ref: 'E2' }] };
  const advice = citedAdvice(raw, PACK);
  assert.equal(advice.state, 'ready');
  assert.doesNotMatch(adviceText(advice), /No commits were made|nothing happened/);
  assert.match(adviceText(advice), /3 new commits/);
  const onMissing = citedAdvice({ ...raw, evidence: [{ ref: 'E3' }] }, PACK);
  assert.equal(onMissing.state, 'none', 'a recommendation resting only on missing evidence is not emitted');
  assert.equal(onMissing.option, undefined);
});

function contradictoryGate() {
  const items = [
    { id: 'E1', kind: 'head', state: 'fresh', sha: HEAD, text: 'HEAD ccccccc' },
    { id: 'E2', kind: 'commits', state: 'fresh', count: 3, text: '3 new commits since the previous review' },
    { id: 'E3', kind: 'tests', state: 'contradictory', sha: HEAD, status: 'passed', text: 'Tests passed at ccccccc (HEAD)' },
    { id: 'E4', kind: 'ci', state: 'contradictory', sha: HEAD, status: 'failure', text: 'CI failure at ccccccc (HEAD)', source: { projectId: 'proj', ref: 'feature-1103' } },
  ];
  return { runId: 'run-1103', approvalId: 'a1', brief: 'A gate.', options: [{ id: 'continue' }, { id: 'stop' }], level: 2,
    evidence: { state: 'contradictory', items, text: items.map((i) => `[${i.id}] ${i.text}`).join('\n') } };
}

function setup(t, gateTurn) {
  const dir = tmp(t);
  const runEvents = [];
  const oracle = createOracle({
    dir: () => dir, tools: () => [], skillsDirs: () => [],
    settings: () => ({ oracle: { gateModel: 'claude-haiku-4-5', gateMaxTokens: 800, gateEscalationModel: INVESTIGATOR } }),
    agent: () => ({ model: 'claude-opus-5-5' }),
    refuseReal: () => { throw new Error('local substitutes only'); },
    gateTurn, appendRunEvent: (runId, event) => { runEvents.push({ ...event, runId }); },
  });
  t.after(() => oracle.release());
  return { oracle, runEvents };
}

const block = (advice) => `Done.\n\n\`\`\`json\n${JSON.stringify(advice)}\n\`\`\``;
const READY = { state: 'ready', option: 'continue', confidence: 'high', reason: 'Fine.', evidence: [{ kind: 'fact', label: 'head', ref: 'E1' }] };
const finalAdvice = (events) => events.filter((e) => e.type === 'oracle.advice' && e.oracleAdvice?.state !== 'thinking').pop()?.oracleAdvice;

// the audited calls of the escalation: what each read tool returned (oracle-tools.js readFacts)
const testsAt = (sha, status = 'passed') => ({ runId: 'run-1103', tool: 'run_test_output', refused: false, facts: [{ kind: 'tests', sha, status }] });
const ciAt = (sha, status = 'success') => ({ tool: 'ci_runs', projectId: 'proj', ref: 'feature-1103', refused: false, facts: [{ kind: 'ci', sha, status }] });
const CLAIMS = [{ id: 'E3', tool: 'run_test_output', sha: HEAD }, { id: 'E4', tool: 'ci_runs', sha: HEAD }];

for (const [name, calls, claims, expected, partial = []] of [
  ['a resolution with no tool called keeps the abstention', [], CLAIMS, 'none'],
  ['a call without facts (the model repeating the prompt\'s SHA) keeps the abstention', [{ tool: 'run_test_output', refused: false }, { tool: 'ci_runs', refused: false }], CLAIMS, 'none'],
  ['an empty CI list keeps the abstention', [testsAt(HEAD), { tool: 'ci_runs', refused: false, facts: [] }], CLAIMS, 'none'],
  ['a roadmap_item read resolves no test or CI fact', [{ tool: 'roadmap_item', refused: false, facts: [] }], [{ id: 'E3', tool: 'roadmap_item', sha: HEAD }, { id: 'E4', tool: 'roadmap_item', sha: HEAD }], 'none'],
  ['results read at an older SHA keep the abstention', [testsAt(OLD), ciAt(OLD)], CLAIMS, 'none'],
  ['tests and CI read at HEAD that still disagree keep the abstention', [testsAt(HEAD), ciAt(HEAD, 'failure')], CLAIMS, 'none'],
  ['a different run cannot supply the suite', [{ ...testsAt(HEAD), runId: 'another' }, ciAt(HEAD)], CLAIMS, 'none', ['E4']],
  ['newer CI wins even when listed first', [testsAt(HEAD, 'failed'), { ...ciAt(HEAD), facts: [
    { ...ciAt(HEAD).facts[0], at: 2 }, { ...ciAt(HEAD, 'failure').facts[0], at: 1 },
  ] }], CLAIMS, 'none'],
  ['CI with conflicting undated results cannot settle the gate', [testsAt(HEAD), ciAt(HEAD, 'failure'), ciAt(HEAD)], CLAIMS, 'none'],
  ['CI read on a linked project at the same SHA cannot settle the gate\'s CI', [testsAt(HEAD), { ...ciAt(HEAD), projectId: 'sister' }], CLAIMS, 'none'],
  ['CI read on another branch at the same SHA cannot settle the gate\'s CI', [testsAt(HEAD), { ...ciAt(HEAD), ref: 'other' }], CLAIMS, 'none'],
  ['CI read with no ref cannot settle the gate\'s CI', [testsAt(HEAD), { ...ciAt(HEAD), ref: undefined }], CLAIMS, 'none'],
  ['tests and CI read at HEAD that agree are accepted', [testsAt(HEAD), ciAt(HEAD)], CLAIMS, 'ready'],
]) {
  test(`#1103 ${name}`, async (t) => {
    const { oracle, runEvents } = setup(t, async (request) => {
      if (request.model !== INVESTIGATOR) return { text: block(READY), costUsd: 0.01 };
      for (const call of calls) request.scope.tools.push(call);
      return { text: block({ ...READY, resolved: claims }), costUsd: 0.02 };
    });
    await oracle.wake({ gates: [contradictoryGate()], mock: true });
    assert.equal(finalAdvice(runEvents)?.state, expected);
    const audit = runEvents.find((e) => e.type === 'oracle.gate_analysis');
    assert.deepEqual(audit.escalation.resolved.map((r) => r.id), expected === 'ready' ? ['E3', 'E4'] : partial);
    if (expected === 'ready') assert.deepEqual(audit.escalation.resolved[1], { id: 'E4', tool: 'ci_runs', sha: HEAD });
  });
}

test('#1103 an escalation stopped by a timeout after spending tokens keeps an unknown cost, never a silent 0', async (t) => {
  const { oracle, runEvents } = setup(t, async (request) => {
    if (request.model !== INVESTIGATOR) return { text: block(READY), costUsd: 0.01 };
    throw Object.assign(new Error('timed out'), { partial: { usage: { input: 1000, output: 200 }, costUsd: null, modelCalls: 2 } });
  });
  await oracle.wake({ gates: [contradictoryGate()], mock: true });
  const audit = runEvents.find((e) => e.type === 'oracle.gate_analysis');
  assert.equal(audit.outcome, 'abstained');
  assert.equal(audit.escalation.costUsd, null);
  assert.equal(audit.escalation.costUnknown, true);
  assert.equal(audit.escalation.turns, 2);
  assert.equal(audit.costUnknown, true, 'the advice total says a part of it is unknown');
  assert.equal(audit.costUsd, 0.01);
  const advised = runEvents.filter((e) => e.type === 'oracle.advice').pop();
  assert.equal(advised.costUnknown, true);
});

test('#1103 a triage that fails after its tool calls still records the pack, the calls and the failed outcome', async (t) => {
  const { oracle, runEvents } = setup(t, async (request) => {
    request.scope.tools.push({ tool: 'run_file', refused: true, reason: 'Refused: another project.' });
    throw Object.assign(new Error('provider down'), { partial: { costUsd: 0.005 } });
  });
  await oracle.wake({ gates: [contradictoryGate()], mock: true });
  const audit = runEvents.find((e) => e.type === 'oracle.gate_analysis');
  assert.equal(audit?.outcome, 'failed');
  assert.deepEqual(audit.evidence.items.map((i) => i.id), ['E1', 'E2', 'E3', 'E4']);
  assert.equal(audit.tools[0].refused, true);
  assert.equal(audit.costUsd, 0.005);
  assert.equal(finalAdvice(runEvents)?.state, 'failed');
});

for (const [runId, since, expected] of [
  ['another', OLD, 'none'], ['run-1103', HEAD, 'none'], ['run-1103', OLD, 'ready'],
]) {
  test(`#1103 progress requires the gate run and review base (${runId}, ${since.slice(0, 7)})`, async (t) => {
    const gate = contradictoryGate();
    gate.evidence = { decision: 'progress', state: 'missing', text: 'Missing progress', items: [
      { id: 'E1', kind: 'head', state: 'fresh', sha: HEAD, text: 'HEAD' },
      { id: 'E2', kind: 'commits', state: 'missing', since: OLD, text: 'Unknown progress' },
    ] };
    const { oracle, runEvents } = setup(t, async (request) => {
      if (request.model !== INVESTIGATOR) return { text: block(READY) };
      request.scope.tools.push({ runId, tool: 'run_commits', facts: [
        { kind: 'head', sha: HEAD }, { kind: 'commits', sha: HEAD, since, count: 1 },
      ] });
      return { text: block({ ...READY, resolved: [{ id: 'E2', tool: 'run_commits', sha: HEAD }] }) };
    });
    await oracle.wake({ gates: [gate], mock: true });
    assert.equal(finalAdvice(runEvents)?.state, expected);
  });
}

test('#1103 recovering missing CI that disagrees with the suite keeps the abstention', async (t) => {
  const gate = contradictoryGate();
  gate.evidence.state = 'missing';
  gate.evidence.items[2].state = 'fresh';
  gate.evidence.items[3] = { id: 'E4', kind: 'ci', state: 'missing', text: 'Missing CI' };
  const { oracle, runEvents } = setup(t, async (request) => {
    if (request.model !== INVESTIGATOR) return { text: block(READY) };
    request.scope.tools.push(ciAt(HEAD, 'failure'));
    return { text: block({ ...READY, resolved: [CLAIMS[1]] }) };
  });
  await oracle.wake({ gates: [gate], mock: true });
  assert.equal(finalAdvice(runEvents)?.state, 'none');
});
