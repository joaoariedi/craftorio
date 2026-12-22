// #1033 the owner's limits: with 500 runs of the last 7 days (logs of 1 MB), settings:machineProfile answers in under
// 200 ms and holds the engine's thread for under 50 ms, and so does each slice of the import of those logs. It reads a
// clock, so it is one of the slow tests; what must hold whatever the machine is (the channel opens no log, the others
// answer during the import) is in service/machine-profile-internals-367.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setTimeout: wait } = require('node:timers/promises');
const { importGuardEvents } = require('../../../domains/workspace/guard-history');
const { heldTotals, named } = require('../../../engine/blocking');
const { makeService, recordGuardEvents } = require('../../service/helpers');

const RUNS = 500;
const LOG_BYTES = 1024 * 1024;
const ANSWER_MS = 200;
const HOLD_MS = 50;
const BEAT_MS = 5;

// the service with RUNS runs, each with its log and one event of the memory guard at the end of it
function setup(t) {
  const { service, api } = makeService(t);
  api['settings:set']({ concurrentRuns: { enabled: true, max: 4 }, memoryGuard: { enabled: true, limitPercent: 25, floorPercent: 10 } });
  const line = `${JSON.stringify({ type: 'agent.output', ts: new Date().toISOString(), text: 'x'.repeat(900) })}\n`;
  const log = line.repeat(Math.ceil(LOG_BYTES / line.length));
  const events = Array.from({ length: RUNS }, (_, i) => ({ runId: `run-${i}`, type: 'memory.hold', ts: new Date(Date.now() - (i % 6) * 864e5).toISOString() }));
  for (const { runId, ...event } of events) {
    const dir = path.join(service.workspace().runs, runId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'events.jsonl'), `${log}${JSON.stringify(event)}\n`);
  }
  return { service, api, events };
}

test(`#1033 with ${RUNS} runs of 7 days settings:machineProfile answers in under ${ANSWER_MS} ms and holds the thread for under ${HOLD_MS} ms`, async (t) => {
  const { service, api, events } = setup(t);
  for (const { runId, ...event } of events) recordGuardEvents(service, runId, [event]);

  let held = 0;
  let last = performance.now();
  const beat = () => { const now = performance.now(); held = Math.max(held, now - last - BEAT_MS); last = now; };
  const timer = setInterval(beat, BEAT_MS);
  t.after(() => clearInterval(timer));
  await wait(BEAT_MS * 4);
  held = 0; // what held the thread before the question is not the channel's
  const asked = performance.now();
  const { suggestion } = await api['settings:machineProfile']();
  const answered = performance.now() - asked;
  await wait(BEAT_MS * 4);

  assert.equal(suggestion?.runs.length, RUNS);
  assert.ok(answered < ANSWER_MS && held < HOLD_MS, `answered in ${Math.round(answered)} ms, held the thread for ${Math.round(held)} ms`);
});

test(`#1033 the import of the logs of ${RUNS} runs holds the thread for under ${HOLD_MS} ms at a time`, async (t) => {
  const { service, api } = setup(t);
  assert.equal(await named('guard import', () => importGuardEvents(service.workspace().runs)), true);
  assert.equal(api['settings:machineProfile']().suggestion?.runs.length, RUNS);
  const longest = heldTotals().filter((h) => h.what.startsWith('guard import')).map((h) => h.max);
  assert.equal(longest.length, 2, 'the start of the import and what follows it were timed');
  assert.ok(Math.max(...longest) < HOLD_MS, `held the thread for ${Math.max(...longest)} ms`);
});
