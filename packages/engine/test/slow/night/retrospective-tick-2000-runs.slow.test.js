// #983 the owner's limit: with 2,000 recorded runs and findings that wait for a price, the minute check of the automatic
// retrospectives holds the engine's thread for under 50 ms at a time, both in a minute in which nothing changed and in
// one that evaluates every finding again. It reads a clock, so it is one of the slow tests; what must hold whatever the
// machine is (how often the recorded runs are read) is in service/engine-answers-during-retrospectives.test.js.
// No run starts: the check is given a startWorkflowRun that fails the test, and CRAFTORIO_SIMULATION_ONLY stays on.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const runs = require('../../../domains/run/runs');
const { writeSettings } = require('../../../domains/workspace/settings');
const simulation = require('../../../engine/simulation');
const createBudget = require('../../../service/areas/budget');
const createUsage = require('../../../service/areas/usage');
const createNightwatch = require('../../../service/channels/nightwatch');
const { makeService } = require('../../service/helpers');

const RUNS = 2000;
const WAITING = 12;
const SUMMARY_BYTES = 20 * 1024;
const HOLD_MS = 50;
const BEAT_MS = 5;
const HOUR = 3600e3;
const sourceId = (i) => `source-${i}`;

function writeRuns(ws) {
  const report = 'x'.repeat(SUMMARY_BYTES);
  for (let i = 0; i < RUNS; i++) {
    const runId = sourceId(i);
    const dir = path.join(ws.runs, runId);
    const at = (ms) => new Date(Date.now() - 2 * HOUR - (i % 25) * 24 * HOUR + ms).toISOString();
    const events = [
      { type: 'workflow.started', run_id: runId, workflow: 'feature', file: 'feature.yaml', mock: false, inputs: {}, ts: at(0) },
      { type: 'workflow.finished', status: 'success', ts: at(4) },
    ];
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'events.jsonl'), `${events.map((e) => JSON.stringify(e)).join('\n')}\n`);
    fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify({
      run_id: runId, workflow: 'feature', status: 'success', mock: false, inputs: {}, progress: [], outputs: { report },
      sessions: [{ provider: 'claude', model: 'claude-opus-5-5', turns: 1, tokens: { input: 1000, output: 500 }, cost_usd: 0.4 }],
      child_runs: [], local_merge: null, started_at: at(0), finished_at: at(4), duration_ms: 4,
    }));
  }
}

// → { ws, minute(): one check of the scheduler, until it ended }
function setup(t) {
  const { service } = makeService(t);
  const ws = service.workspace();
  writeRuns(ws);
  writeSettings(ws, { retrospectives: { mode: 'on' }, prices: {} }); // no price: no budget lets a finding start
  runs.listRuns(ws.runs); // indexed, as in an engine that is already running
  fs.writeFileSync(path.join(ws.root, 'learnings-inbox.json'), JSON.stringify({
    items: [], occurrences: [], retrospectiveSince: Date.now() - HOUR,
    retrospectiveScan: { since: Date.now() - HOUR, failures: [], unreadIds: [] },
    deferred: Array.from({ length: WAITING }, (_, i) => ({ kind: 'repeat', workflow: 'feature', step: `suite-${i}`, runId: sourceId(i), focus: 'The suite step failed.' })),
  }));
  /** @type {any} */
  const ctx = {
    ws, events: new EventEmitter(), activeRuns: () => [], active: new Map(), host: { cliHome: path.join(ws.root, 'cli-home') },
    startWorkflowRun: async () => assert.fail('no finding may start'),
  };
  Object.assign(ctx, createBudget(ctx), createUsage(ctx));
  t.mock.method(simulation, 'simulationOnly', () => false);
  let check;
  const timers = t.mock.method(globalThis, 'setInterval', (fn) => { check = fn; return { unref() {} }; });
  createNightwatch(ctx);
  timers.mock.restore();
  return { ws, minute: async () => { check(); await ctx.checkRetrospectives(); } };
}

// the longest time the thread was held while `work` ran
async function longestHold(work) {
  let held = 0;
  let last = performance.now();
  const beat = () => { const now = performance.now(); held = Math.max(held, now - last - BEAT_MS); last = now; };
  const timer = setInterval(beat, BEAT_MS);
  try {
    await wait(BEAT_MS * 4);
    held = 0; // what held the thread before is not the check's
    await work();
    await wait(BEAT_MS * 4);
    return Math.round(held);
  } finally { clearInterval(timer); }
}

test(`#983 with ${RUNS} runs and ${WAITING} waiting findings a tick of the scheduler holds the thread for under ${HOLD_MS} ms`, async (t) => {
  const { ws, minute } = setup(t);
  const errors = t.mock.method(console, 'error', () => {});
  await minute(); // the engine's first check
  const idle = await longestHold(minute);
  writeSettings(ws, { retrospectives: { perDay: 6 } }); // something changed: every finding is evaluated again
  const evaluating = await longestHold(minute);
  t.diagnostic(`held for ${idle} ms when nothing changed, ${evaluating} ms when the findings were evaluated`);
  assert.deepEqual(errors.mock.calls.map((c) => c.arguments.join(' ')), []);
  assert.ok(idle < HOLD_MS, `a minute in which nothing changed held the thread for ${idle} ms`);
  assert.ok(evaluating < HOLD_MS, `an evaluation held the thread for ${evaluating} ms`);
});
