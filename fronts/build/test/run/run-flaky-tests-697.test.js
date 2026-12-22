// #697 the Run screen says which known flaky tests the run met (fronts/build/views/run/). Acceptance tests
// written before the code. A suite step's output lists them in `flaky` (packages/engine/engine/suite-step.js
// runSuite, #146 + #697): `{ file, failures: [{ test }], alone: { status: 'pass' }, known, count }`; the Run
// screen shows them in a block with data-testid "run-flaky-tests", naming each test file and that it
// passed alone. The page is the real one (test/renderer-app-harness.js), the run fed through window.api's
// onEvent handler, as in renderer-run-step-log-465.test.js; the markup read is the Run screen's steps
// (#steps) and side column (#run-summary). Only strings and booleans are compared.
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('../roadmap-status-helpers');
const { loadApp } = require('@craftorio/ui-kit/test/renderer-app-harness');

const STEPS = [{ id: 'develop', agent: 'dev' }, { id: 'suite', type: 'suite' }];

async function runScreen(events) {
  const app = loadApp({});
  await app.boot();
  const ts = () => new Date().toISOString();
  let seq = 0;
  const emit = (ev) => app.apiHandlers.onEvent.forEach((fn) => fn({ run_id: 'r1', ts: ts(), seq: ++seq, ...ev }));
  emit({ type: 'workflow.started', workflow: 'wf', run_dir: 'C:/ws/runs/r1', inputs: {}, steps: STEPS });
  for (const ev of events) emit(ev);
  app.run("state.runId = 'r1'; showView('run')");
  await app.settle(30);
  assert.deepEqual(app.errors.map((e) => String(e.message)), [], 'the page drew without errors');
  return app;
}

const markup = (app) => `${app.el('#steps').innerHTML}\n${app.el('#run-summary').innerHTML}`;
const flakyBlocks = (html) => H.elements(html).filter((e) => e.attrs && e.attrs['data-testid'] === 'run-flaky-tests');

const suiteFinished = (output) => [
  { type: 'step.started', step_id: 'suite', visit: 1 },
  { type: 'step.log', step_id: 'suite', path: 'logs/suite-1.log', command: 'npm test' },
  { type: 'step.finished', step_id: 'suite', visit: 1, output: { kind: 'suite', status: 'pass', round: 1, scope: 'full', command: 'npm test', log: 'logs/suite-1.log', failures: [], ...output } },
];

const FLAKY = { file: 'test/load.test.js', failures: [{ test: 'loads under load', file: 'test/load.test.js' }], alone: { status: 'pass', ms: 1200 }, known: true, count: 4 };

test('#697 the Run screen names the known flaky test the suite met and that it passed alone', async () => {
  const app = await runScreen(suiteFinished({ flaky: [FLAKY] }));
  const html = markup(app);
  const blocks = flakyBlocks(html);
  assert.equal(blocks.length > 0, true, `a block data-testid="run-flaky-tests" is drawn: ${html.slice(0, 1500)}`);
  const text = H.visibleText(blocks[0].inner);
  assert.equal(text.includes('test/load.test.js'), true, `the block names the test file: ${text}`);
  assert.equal(/passed alone/i.test(text), true, `the block says it passed alone: ${text}`);
});

test('#697 a flaky test met in an earlier round stays on the Run screen when the next round passes clean', async () => {
  const round = (visit, output) => [
    { type: 'step.started', step_id: 'suite', visit },
    { type: 'step.log', step_id: 'suite', path: `logs/suite-${visit}.log`, command: 'npm test' },
    { type: 'step.finished', step_id: 'suite', visit, output: { kind: 'suite', status: 'pass', round: visit, scope: 'full', command: 'npm test', log: `logs/suite-${visit}.log`, failures: [], ...output } },
  ];
  const app = await runScreen([...round(1, { flaky: [FLAKY] }), ...round(2, { flaky: [] })]);
  const blocks = flakyBlocks(markup(app));
  assert.equal(blocks.length > 0, true, 'the run met a flaky test: the block is still drawn after a clean round');
  assert.equal(H.visibleText(blocks[0].inner).includes('test/load.test.js'), true);
});

test('#697 a run whose suite met no flaky test shows no flaky block', async () => {
  const app = await runScreen(suiteFinished({ flaky: [] }));
  assert.equal(flakyBlocks(markup(app)).length, 0);
});
