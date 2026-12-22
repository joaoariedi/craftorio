// #785: an automatic retrospective (started by Night watch, its trigger in workflow.started) that failed is not a card
// of the sidebar's run queue among the real runs, nor offers Resume; a real run that failed still is.
// Seam: the real page (renderer-app-harness.js, its fake DOM), as renderer-nav-runs-attempts-199.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('../renderer-app-harness');

const T0 = Date.parse('2026-12-13T10:51:17Z');
const view = (run) => ({ run, approvals: new Map(), steps: new Map() });
const cardIds = (html) => Array.from(html.matchAll(/data-rq="([^"]+)"/g), (m) => m[1]);

test('#785 a failed automatic retrospective adds no item to the run queue; a failed real run does', () => {
  const app = loadApp();
  const state = app.state();
  state.runs.set('20261213-105117-ab92ff44', view({
    id: '20261213-105117-ab92ff44', status: 'failed', workflow: 'retrospective', startedAt: T0, automaticRetrospective: true,
    inputs: { run_id: '20261213-082735-667b2a83' }, error: 'Automatic retrospectives allow one model turn.',
  }));
  state.runs.set('20261213-082735-667b2a83', view({ id: '20261213-082735-667b2a83', status: 'failed', workflow: 'feature', startedAt: T0 - 60e3, inputs: {} }));
  app.run('renderNavRuns()');
  assert.deepEqual(cardIds(app.el('#nav-runs').innerHTML), ['20261213-082735-667b2a83']);
});

test('#785 a failed automatic retrospective offers no Resume', () => {
  const app = loadApp();
  assert.equal(app.run('canResume({ id: "r", status: "failed", automaticRetrospective: true })'), false);
  assert.equal(app.run('canResume({ id: "r", status: "failed" })'), true);
});
