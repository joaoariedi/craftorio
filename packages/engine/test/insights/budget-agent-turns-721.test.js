// #721 (map N24): the day's spending (areas/budget.js budgetNow, the top bar's "$X / $Y today") counts the agents'
// real turns, which are in no run folder: the import's analyses are the Oracle's turns (its usage.jsonl), so after
// them the header's "today" includes what they cost. A turn of another day does not count; the night counts the
// turns since it started, each at its own time.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const workspace = require('../../domains/workspace/workspace');
const agentsUsage = require('../../domains/agents/agents-usage');
const budget = require('../../domains/usage/budget');
const usageArea = require('../../service/areas/usage');
const budgetArea = require('../../service/areas/budget');

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'budget-turns-721-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

// a workspace with a US$ 15 daily cap and the Oracle's turns `turns` ([{ costUsd, ts? }])
function service(t, turns) {
  const ws = workspace.layout(tmp(t));
  for (const dir of [ws.runs, ws.oracle, ws.backlog]) fs.mkdirSync(dir, { recursive: true });
  workspace.writeSettings(ws, { budget: { dailyUsd: 15 } });
  const file = path.join(ws.oracle, 'usage.jsonl');
  for (const [i, turn] of turns.entries()) {
    const line = agentsUsage.appendTurn(file, { agent: 'oracle', model: 'claude-sonnet', tokens: { input: 1000, output: 200 }, costUsd: turn.costUsd, sessionId: `s${i}`, startReason: 'architecture' });
    if (turn.ts) {
      const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
      lines[lines.length - 1] = JSON.stringify({ ...line, ts: turn.ts });
      fs.writeFileSync(file, `${lines.join('\n')}\n`);
    }
  }
  const ctx = /** @type {any} */ ({ ws, events: { emit() {} }, host: {} });
  Object.defineProperties(ctx, Object.getOwnPropertyDescriptors(usageArea(ctx)));
  return budgetArea(ctx);
}

test('#721 the import\'s analyses (the Oracle\'s turns today) count in the day\'s spending and the top bar', (t) => {
  const b = service(t, [{ costUsd: 0.75 }, { costUsd: 0.5 }]);
  const now = b.budgetNow();
  assert.equal(now.day.spentUsd, 1.25);
  assert.equal(now.day.limitUsd, 15);
  assert.match(now.text, /\$1\.25/);
});

test('#721 an Oracle turn of another day does not count today', (t) => {
  const b = service(t, [{ costUsd: 3, ts: '2020-01-01T12:00:00.000Z' }, { costUsd: 0.4 }]);
  assert.equal(b.budgetNow().day.spentUsd, 0.4);
});

test('#721 agentTurnRuns: one run per turn at its own time, the Oracle\'s own turn cost (turnUsd) first', () => {
  const runs = agentsUsage.agentTurnRuns([
    { ts: '2026-12-12T22:00:00.000Z', model: 'm', tokens: { input: 10 }, costUsd: 2, turnUsd: 0.5 },
    { ts: '2026-12-12T23:00:00.000Z', provider: 'claude', model: 'm', costUsd: 0.25 },
    { model: 'no time' },
  ]);
  assert.deepEqual(runs.map((r) => [r.startedAt, r.sessions[0].cost_usd]), [['2026-12-12T22:00:00.000Z', 0.5], ['2026-12-12T23:00:00.000Z', 0.25]]);
  assert.equal(budget.spentSince(runs, '2026-12-12T22:30:00.000Z').usd, 0.25, 'the night started at 22:30 counts the 23:00 turn only');
});

test('#721 the header\'s "today" and the Agents tab read a turn the same way (one session per usage line)', () => {
  const lines = [
    { ts: '2026-12-12T10:00:00.000Z', model: 'm', tokens: { input: 10, output: 2 }, costUsd: 2, turnUsd: 0.5, sessionId: 's1' },
    { ts: '2026-12-12T11:00:00.000Z', provider: 'codex', model: 'gpt', costUsd: '0.25' },
  ];
  const fromBudget = agentsUsage.agentTurnRuns(lines).map((r) => r.sessions[0]);
  const fromDays = agentsUsage.dayRuns(lines, { id: 'oracle', workflow: 'oracle' }).flatMap((r) => r.sessions);
  assert.deepEqual(fromBudget, fromDays);
  assert.equal(budget.agentTurnRuns, undefined, 'the budget reads the turns through agents-usage.js only');
});
