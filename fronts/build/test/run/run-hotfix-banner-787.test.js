// #787 review round 2: the hotfix banner's verdict on the Run screen (fronts/build/views/run/run-hotfix-banner.js).
// Red as soon as the workflow went to hotfix_red (its own decision), not "not run"; "not run" when hotfix_verify ended
// without a pass and the run did not go to hotfix_red; green on a pass. The page is the real one
// (test/renderer-app-harness.js), the run fed through window.api's onEvent handler, as run-flaky-tests-697.test.js;
// the verdict is read from the block data-testid "run-hotfix-verdict" (its data-verdict). Only strings are compared.
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('../roadmap-status-helpers');
const { loadApp } = require('@craftorio/ui-kit/test/renderer-app-harness');

const STEPS = [{ id: 'develop', agent: 'dev' }, { id: 'hotfix_verify', type: 'suite' }, { id: 'hotfix_red', type: 'human_approval' }];

async function verdictOf(events) {
  const app = loadApp({});
  await app.boot();
  let seq = 0;
  const emit = (ev) => app.apiHandlers.onEvent.forEach((fn) => fn({ run_id: 'r1', ts: new Date().toISOString(), seq: ++seq, ...ev }));
  emit({ type: 'workflow.started', workflow: 'fix', run_dir: 'C:/ws/runs/r1', inputs: { hotfix: true, mode: 'local' }, steps: STEPS });
  for (const ev of events) emit(ev);
  app.run("state.runId = 'r1'; showView('run')");
  await app.settle(30);
  assert.deepEqual(app.errors.map((e) => String(e.message)), [], 'the page drew without errors');
  const html = app.el('#run-hotfix-banner').innerHTML;
  const block = H.elements(html).find((e) => e.attrs && e.attrs['data-testid'] === 'run-hotfix-verdict');
  return String(block?.attrs?.['data-verdict'] ?? `none: ${html.slice(0, 800)}`);
}

const verify = (status) => [
  { type: 'step.started', step_id: 'hotfix_verify', visit: 1 },
  { type: 'step.finished', step_id: 'hotfix_verify', visit: 1, output: { kind: 'suite', status, scope: 'full', command: 'npm test', failures: [] } },
];

test('#787 the banner is red once the run went to hotfix_red', async () => {
  assert.equal(await verdictOf([...verify('fail'), { type: 'step.started', step_id: 'hotfix_red', visit: 1 }]), 'red');
});

test('#787 the banner says not run when hotfix_verify ended without a pass and hotfix_red did not start', async () => {
  assert.equal(await verdictOf(verify('environment')), 'not_run');
});

test('#787 the banner is green when hotfix_verify passed', async () => {
  assert.equal(await verdictOf(verify('pass')), 'green');
});
