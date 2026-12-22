// #1103 (CI, e2e #714): a simulated gate whose evidence pack has missing facts (a simulated run has no checkout)
// still gets the simulated Oracle's recommendation: its escalation calls no tool, so it cannot abstain for
// unresolved facts, and its advice cites a present fact of the pack.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createOracle } = require('../../domains/oracle/oracle');

const OPTIONS = [{ id: 'continue', label: 'Continue the run' }, { id: 'stop', label: 'Stop the run' }];

/** @param {any} t @param {any[]} items */
async function simulatedAdviceFor(t, items) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oracle-gate-simulated-'));
  const runEvents = [];
  const oracle = createOracle({
    dir: () => dir,
    tools: () => [],
    skillsDirs: () => [],
    settings: () => ({ oracle: { gateModel: 'claude-haiku-4-5', gateMaxTokens: 800 } }),
    agent: () => ({ model: 'claude-opus-5-5' }),
    refuseReal: () => { throw new Error('simulation only'); },
    appendRunEvent: (runId, event) => { runEvents.push({ ...event, runId }); },
  });
  t.after(() => {
    oracle.release();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const evidence = { state: 'missing', decision: 'tests', items, text: items.map((i) => `[${i.id}] ${i.text}`).join('\n') };
  await oracle.wake({ gates: [{ runId: 'run-sim', approvalId: 'a1', brief: 'A simulated gate.', options: OPTIONS, level: 2, evidence }], mock: true });
  return runEvents.filter((e) => e.type === 'oracle.advice' && e.oracleAdvice?.state !== 'thinking').pop()?.oracleAdvice;
}

test('#1103 a simulated gate whose pack has only missing facts (e2e #714) still gets a ready advice', async (t) => {
  const advice = await simulatedAdviceFor(t, [
    { id: 'E1', kind: 'head', state: 'missing', text: 'HEAD: missing (no saved run checkout)' },
    { id: 'E2', kind: 'commits', state: 'missing', text: 'Commits: missing' },
    { id: 'E3', kind: 'tests', state: 'missing', text: 'Tests pass: freshness missing' },
    { id: 'E4', kind: 'ci', state: 'missing', text: 'CI: missing' },
  ]);
  assert.equal(advice?.state, 'ready', JSON.stringify(advice));
  assert.equal(advice.option, 'continue');
});

test('#1103 a simulated gate with missing HEAD and tests still gets a ready advice citing a present fact', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oracle-gate-simulated-'));
  const runEvents = [];
  const oracle = createOracle({
    dir: () => dir,
    tools: () => [],
    skillsDirs: () => [],
    settings: () => ({ oracle: { gateModel: 'claude-haiku-4-5', gateMaxTokens: 800 } }),
    agent: () => ({ model: 'claude-opus-5-5' }),
    refuseReal: () => { throw new Error('simulation only'); },
    appendRunEvent: (runId, event) => { runEvents.push({ ...event, runId }); },
  });
  t.after(() => {
    oracle.release();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const items = [
    { id: 'E1', kind: 'head', state: 'missing', text: 'HEAD: missing (no saved run checkout)' },
    { id: 'E2', kind: 'issues', state: 'fresh', text: 'Issue #1: 2 of 3 tasks done' },
    { id: 'E3', kind: 'tests', state: 'missing', text: 'Tests pass: freshness missing' },
  ];
  const evidence = { state: 'missing', decision: 'tests', items, text: items.map((i) => `[${i.id}] ${i.text}`).join('\n') };
  await oracle.wake({ gates: [{ runId: 'run-sim', approvalId: 'a1', brief: 'A simulated gate.', options: OPTIONS, level: 2, evidence }], mock: true });

  const advice = runEvents.filter((e) => e.type === 'oracle.advice' && e.oracleAdvice?.state !== 'thinking').pop()?.oracleAdvice;
  assert.equal(advice?.state, 'ready', JSON.stringify(advice));
  assert.equal(advice.option, 'continue');
  assert.deepEqual(advice.evidence.map((e) => e.ref), ['E2']);
  const analysis = runEvents.find((e) => e.type === 'oracle.gate_analysis');
  assert.equal(analysis?.simulated, true);
  assert.ok(analysis?.escalation, 'the simulated gate still escalates (no real model call)');
});
