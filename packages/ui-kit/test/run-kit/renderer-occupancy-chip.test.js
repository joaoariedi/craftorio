// packages/ui-kit/occupancy-chip.js (#188): the top bar's 24/7 chip, a summary number only. Browser:
// window.OccupancyChip; Node: module.exports (like packages/ui-kit/estimates.js). Seam: chipModel.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const load = () => require(path.join(__dirname, '..', '..', 'occupancy-chip.js'));

test('chipModel: shows the last 24 h occupancy as "24/7 · 87%"', () => {
  const { chipModel } = load();
  assert.equal(chipModel({ occupancy: 0.87, activeHours: 20.9, idleNowMinutes: 12, running: false }).text, '24/7 · 87%');
});

test('chipModel: green from 90 %, amber from 60 % to 89 %, red under 60 %', () => {
  const { chipModel } = load();
  const level = (occupancy) => chipModel({ occupancy, activeHours: 0, idleNowMinutes: 0, running: false }).level;
  assert.equal(level(1), 'green');
  assert.equal(level(0.9), 'green');
  assert.equal(level(0.89), 'amber');
  assert.equal(level(0.6), 'amber');
  assert.equal(level(0.59), 'red');
  assert.equal(level(0), 'red');
});

test('chipModel: the dot pulses while a run is active and is grey when none is', () => {
  const { chipModel } = load();
  assert.equal(chipModel({ occupancy: 0.5, activeHours: 12, idleNowMinutes: 0, running: true }).dot, 'pulse');
  assert.equal(chipModel({ occupancy: 0.5, activeHours: 12, idleNowMinutes: 30, running: false }).dot, 'grey');
});

test('chipModel: a one-line tooltip with the active hours and the current idle time', () => {
  const { chipModel } = load();
  const { tooltip } = chipModel({ occupancy: 0.87, activeHours: 20.9, idleNowMinutes: 12, running: false });
  assert.equal(tooltip, 'last 24 h: 20.9 h active; idle now 12 min');
  assert.doesNotMatch(tooltip, /\n/);
});

test('the chip displays hourly activity and clears stale bars when the result is empty', async () => {
  const { loadPage } = require('../agent-chat-page-harness');
  let result = { empty: false, occupancy: 0.0625, activeHours: 1.5, running: true,
    rollingHours: [0, 0.5, ...Array(21).fill(0), 1] };
  const page = await loadPage({ modules: [], api: { getOccupancy: async () => result } });
  await page.sandbox.OccupancyChip.refresh();
  const chip = page.$('#occupancy-chip');
  const chart = chip.querySelector('.occ-hours');
  assert.equal(chart.getAttribute('aria-hidden'), 'true');
  const bars = [...chart.querySelectorAll('i')];
  assert.equal(bars.length, 24);
  assert.deepEqual([bars[0], bars[1], bars[23]].map((bar) => bar.style.height), ['0%', '50%', '100%']);
  assert.equal(chip.querySelector('.occ-text b').textContent, '6%');

  result = { empty: true, rollingHours: Array(24).fill(0) };
  await page.sandbox.OccupancyChip.refresh();
  assert.equal(chip.querySelector('.occ-hours'), null);
  assert.match(chip.querySelector('.occ-text').textContent, /—/);
});
