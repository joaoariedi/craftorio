// #582 + #74: the docs reading's AI turn is paid only once the analysis is asked for
// (service/project-onboarding-readings.js askDocs): before, the docs are read by code alone; a docs reading done by
// code reads again with its turn, one still running pays when it ends, and askDocs twice pays once.
const test = require('node:test');
const assert = require('node:assert');
const { createReadings } = require('../../service/project-onboarding-readings');
const { READINGS } = require('../../domains/project/import-readings');

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

function setup({ docsMs = 0 } = {}) {
  const calls = [];
  const states = new Map([['p', { readings: Object.fromEntries(READINGS.map((r) => [r, { status: 'waiting' }])) }]]);
  const change = (id, patch) => states.set(id, { ...states.get(id), ...patch });
  const readings = Object.fromEntries(READINGS.map((r) => [r, async ({ paid }) => {
    if (r !== 'docs') return { facts: [] };
    calls.push(!!paid);
    if (docsMs) await pause(docsMs);
    return paid ? { facts: [], turn: { status: 'done', costUsd: 0.01 } } : { facts: [] };
  }]));
  const projects = { readProject: () => ({}), updateProject: () => {} };
  const r = createReadings({ projectsDir: 'x', projects, readings, states, change, projectOf: () => ({ folder: 'f' }) });
  return { r, calls, docs: () => states.get('p').readings.docs };
}

test('#582 the docs reading pays no turn before the analysis is asked for, then pays it once', async () => {
  const { r, calls, docs } = setup();
  r.startReadings('p');
  await pause(20);
  assert.deepStrictEqual(calls, [false], 'by code alone after the clone');
  r.askDocs('p');
  r.askDocs('p');
  await pause(20);
  assert.deepStrictEqual(calls, [false, true], 'one paid read once asked for');
  assert.deepStrictEqual(docs().turn, { status: 'done', costUsd: 0.01 });
});

test('#582 a docs reading still running when the analysis is asked for pays when it ends', async () => {
  const { r, calls, docs } = setup({ docsMs: 30 });
  r.startReadings('p');
  r.askDocs('p');
  await pause(120);
  assert.deepStrictEqual(calls, [false, true]);
  assert.strictEqual(docs().turn.costUsd, 0.01);
});
