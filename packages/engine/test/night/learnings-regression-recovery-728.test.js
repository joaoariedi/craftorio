// A detected regression survives a missing log and a later change in the median.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { deferredRetrospectives, readRetrospectiveScan } = require('../../domains/agents/learnings-inbox');
const { queueRetrospectives, regressionFindings } = require('../../domains/night/night-watch');

test('#728 preserves the detected regression and focus until its log is readable', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'learnings-regression-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const runs = [3, 3, 3, 3, 3, 3, 6, 3, 6, 3].map((cost, i) => ({
    runId: `run-${i}`,
    file: 'feature.yaml',
    status: 'success',
    startedAt: new Date(Date.UTC(2026, 11, i + 1, 12)).toISOString(),
    finishedAt: new Date(Date.UTC(2026, 11, i + 1, 13)).toISOString(),
    progress: [{ step: 'suite', type: 'agent', durationMs: 600000 }],
    sessions: [{ step_id: 'suite', cost_usd: cost, provider: 'claude', model: 'claude-opus-5-5', effort: 'high' }],
  }));
  const initial = runs.slice(0, -1);
  const [finding] = regressionFindings(initial);
  assert.equal(finding.runId, 'run-8');
  assert.deepEqual(regressionFindings(runs), []);
  const queued = [];
  const limits = { nightlyRemainingUsd: 1, monthlyRemainingUsd: 1, estimatedCostUsd: 0.25 };
  const evaluate = (history, unreadIds, prepare) => queueRetrospectives(root, {
    runs: history,
    runEvents: [],
    limits,
    enqueue: (entry) => { queued.push(entry); },
    prepare,
    scan: { previous: readRetrospectiveScan(root), next: Date.parse(history.at(-1).finishedAt) + 1, unreadIds },
  });
  const prepare = t.mock.fn(async () => ({ limits }));
  await evaluate(initial, [finding.runId], prepare);
  assert.equal(prepare.mock.callCount(), 0);
  assert.deepEqual(deferredRetrospectives(root).map(({ runId, focus }) => ({ runId, focus })),
    [{ runId: finding.runId, focus: finding.evidence.line }]);
  await evaluate(runs, [], prepare);
  assert.deepEqual(queued.map(({ inputs }) => inputs), [{ run_id: finding.runId, focus: finding.evidence.line }]);
});
