// #657 the target: with seven runs at work, the menu's and the lists' channels answer in under half a second 95 times in
// 100 (scripts/engine-load.js: simulated runs on a clone of this repository, each building its code → tests map).
// It reads a clock, so it is one of the slow tests; what must hold whatever the machine is in engine-load-657.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { measure, TARGET_MS } = require('../../../../../scripts/engine-load');

test(`#657 with seven runs at work every list answers in under ${TARGET_MS} ms, 95 times in 100`, async () => {
  const report = await measure({ runs: 7, seconds: 10 });
  assert.equal(report.channels.length > 0, true);
  for (const c of report.channels) assert.ok(c.count >= 20, `${c.channel} was asked ${c.count} time(s)`);
  assert.deepEqual(report.over, [], JSON.stringify({ channels: report.channels, held: report.late.worst }, null, 2));
});
