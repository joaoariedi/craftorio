// Runs board (LAB): the service area behind runs:board and runs:board-detail
// (packages/engine/fronts/build/areas/runs-board.js) on a scratch workspace: a recorded run is read
// with Settings › prices, a live run's own status and open gates win, and the detail reads one run.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { layout } = require('../../domains/workspace/workspace');
const area = require('../../fronts/build/areas/runs-board');

function scratch() {
  const ws = layout(fs.mkdtempSync(path.join(os.tmpdir(), 'runs-board-')));
  for (const dir of [ws.runs, ws.backlog]) fs.mkdirSync(dir, { recursive: true });
  const write = (id, summary) => {
    const dir = path.join(ws.runs, id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'events.jsonl'), `${JSON.stringify({ type: 'workflow.started', ts: summary.started_at, workflow: 'feature', file: 'feature.yaml' })}\n`);
    if (summary.status !== 'running') fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify({ workflow: 'feature', sessions: [], progress: [], ...summary }));
  };
  return { ws, write };
}
const ctxOf = (ws, active = new Map(), gates = []) => ({
  ws, active, activeRuns: () => gates, withPrState: (pr) => pr || null, runWorkflow: () => ({}), liveTitle: () => ({ title: 'Live' }),
});

test('runs board area: the board and the detail of recorded runs', async () => {
  const { ws, write } = scratch();
  const now = Date.now();
  write('20261204-ok', { status: 'success', started_at: new Date(now - 40 * 60000).toISOString(), finished_at: new Date(now - 10 * 60000).toISOString(), duration_ms: 30 * 60000 });
  write('20261204-ko', { status: 'failed', started_at: new Date(now - 90 * 60000).toISOString(), finished_at: new Date(now - 70 * 60000).toISOString(), duration_ms: 20 * 60000 });
  const a = area(ctxOf(ws));
  const b = await a.runsBoard({});
  assert.deepEqual(b.counts, { all: 2, running: 0, waiting: 1, success: 1, failed: 1 }, '#821: the failed run needs you');
  // by day: both runs, whether midnight falls between them or not
  assert.equal(b.done.reduce((n, g) => n + g.totals.runs, 0), 2);
  const d = await a.runsBoardDetail('20261204-ok');
  assert.equal(d.id, '20261204-ok');
  assert.equal(d.minutes, 30);
  assert.equal(await a.runsBoardDetail('nope'), null);
  assert.equal(await a.runsBoardDetail('../etc'), null);
});

test('#821 runs board area: a live run waiting for credits is in Needs you since the oldest wait', async () => {
  const { ws, write } = scratch();
  const now = Date.now();
  write('20261204-live', { status: 'running', started_at: new Date(now - 40 * 60000).toISOString() });
  const live = { status: 'running', sessions: new Map(), trail: { steps: [] }, snapshot: (s) => s, creditWaits: new Set([{ since: now - 10 * 60000 }, { since: now - 2 * 60000 }]) };
  const b = await area(ctxOf(ws, new Map([['20261204-live', live]]))).runsBoard({});
  assert.deepEqual(b.attention.items.map((a) => [a.reason, a.sinceMinutes]), [['credits', 10]]);
  assert.deepEqual([b.summary.waiting.count, b.counts.waiting, b.summary.running], [1, 1, 0]);
});
