// #1103 (review 3): a suite round that ran no test is missing evidence (never an earlier round's pass), a CI result
// that came after the gate opened keeps its timing, and the advice's reason is written from the option the
// normalization kept, never from a dropped one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { collectGateEvidence } = require('../../domains/oracle/oracle-gate-evidence');
const { normalizeAdvice, writtenAdvice } = require('../../domains/oracle/oracle-advice');

const SHA = 'a'.repeat(40);

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oracle-gate-review-3-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const gate = { type: 'approval.requested', approval_id: 'a1', step_id: 'test_failed', ts: '2026-12-18T10:00:06Z' };
const passedRound = { type: 'step.finished', step_id: 'tests', ts: '2026-12-18T09:50:00Z', output: { kind: 'suite', status: 'passed', commit_sha: SHA, log: 'logs/suite-1.log' } };

for (const [status, extra] of [['blocked', { log: null, reason: 'the dependency check failed' }], ['not_run', { reason: 'no suite command' }]]) {
  test(`#1103 a ${status} suite round after a passed one is missing tests, with its reason`, async (t) => {
    const runDir = tmp(t);
    const round = { type: 'step.finished', step_id: 'tests', ts: '2026-12-18T09:59:00Z', output: { kind: 'suite', status, ...extra } };
    const pack = await collectGateEvidence({ runDir, approvalId: 'a1', events: [passedRound, round, gate] });
    const tests = pack.items.find((i) => i.kind === 'tests');
    assert.equal(tests.state, 'missing');
    assert.match(tests.text, new RegExp(status));
    assert.match(tests.text, new RegExp(extra.reason));
    assert.doesNotMatch(tests.text, /passed/);
  });
}

test('#1103 a CI run that finished after the gate opened says how long after', async (t) => {
  const runDir = tmp(t);
  const ci = [{ sha: SHA, conclusion: 'success', updatedAt: '2026-12-18T10:02:06Z' }];
  const pack = await collectGateEvidence({ runDir, approvalId: 'a1', events: [gate], ci });
  const item = pack.items.find((i) => i.kind === 'ci');
  assert.match(item.text, /2 min after the gate opened/);
});

test('#1103 a real gate turn the provider did not price is flagged estimated or unknown', () => {
  const { turnCost } = require('../../domains/oracle/oracle-gate-turn');
  assert.deepEqual(turnCost({ costUsd: 0.02 }, 0.02, 'gate'), { costUsd: 0.02 });
  assert.deepEqual(turnCost({}, 0.03, 'gate'), { costUsd: 0.03, costEstimated: true });
  assert.deepEqual(turnCost({}, null, 'gate'), { costUsd: null, costUnknown: true });
  assert.deepEqual(turnCost({}, 0, null), { costUsd: null });
  assert.deepEqual(turnCost({ cliTotalCostUsd: 1 }, 0.5, null), { costUsd: 0.5 });
});

test('#1103 an option dropped by normalization leaves no reason that recommends it', () => {
  const point = { options: [{ id: 'continue' }, { id: 'stop' }], level: 2 };
  const low = normalizeAdvice({ state: 'ready', option: 'continue', confidence: 'low', reason: 'Recommend continue.', evidence: [{ kind: 'fact', label: 'head', ref: 'E1' }] }, point);
  const advice = writtenAdvice(low);
  assert.equal(advice.option, undefined, 'a low-confidence advice asks instead of recommending');
  assert.doesNotMatch(advice.reason, /Recommend continue/);
  assert.match(advice.reason, /^No recommendation/);
  const kept = writtenAdvice(normalizeAdvice({ state: 'ready', option: 'stop', confidence: 'high', reason: 'Recommend continue.', evidence: [{ kind: 'fact', label: 'head', ref: 'E1' }] }, point));
  assert.match(kept.reason, /Recommended: stop/);
});
