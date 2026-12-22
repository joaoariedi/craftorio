const test = require('node:test');
const assert = require('node:assert/strict');
const { textOf } = require('@craftorio/ui-kit/test/mini-dom');
const { loadPage, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');

const RUN = '20261128-100000-chat0001';
const ts = (s) => new Date(Date.parse('2026-11-28T10:00:00.000Z') + s * 1000).toISOString();
function events(status = 'failed') {
  return [
    { seq: 1, run_id: RUN, type: 'workflow.started', ts: ts(0), workflow: 'software-development', file: 'software-development.yaml', inputs: { task: 'Add a /health endpoint' }, mock: true },
    { seq: 2, run_id: RUN, type: 'step.started', ts: ts(1), step_id: 'develop', agent: 'developer' },
    { seq: 3, run_id: RUN, type: 'step.transition', ts: ts(2), from: 'develop', to: 'testid_check', when: "output.committed and inputs.e2e_tests != 'off'" },
    { seq: 4, run_id: RUN, type: 'step.transition', ts: ts(3), from: 'testid_check', to: 'secret_scan', when: 'true' },
    { seq: 5, run_id: RUN, type: 'workflow.finished', ts: ts(60), status, ...(status === 'failed' ? { error: 'secret_scan: gitleaks exited with code 2' } : {}), summary: { cost_usd: 0, duration_ms: 60000 } },
  ];
}
async function chat(status) {
  const page = await loadPage({ api: { runEvents: async () => events(status), listRuns: async () => ({ runs: [] }) } });
  page.sandbox.openRunChat({ runId: RUN, workflow: 'software-development', running: false });
  await settle(20);
  return page;
}

test('Old chat links open Activity and leave raw workflow conditions out of the conversation', async () => {
  const page = await chat('success');
  assert.equal(page.$('#run-tab-activity').getAttribute('aria-selected'), 'true');
  assert.equal(page.callsTo('runEvents').length, 1);
  assert.doesNotMatch(textOf(page.$('#run-activity')), /output.committed/);
});

test('A failed run offers the primary resume action in its single end note', async () => {
  const page = await chat('failed');
  const notes = page.document.querySelectorAll('[data-testid="run-chat-finished"]');
  assert.equal(notes.length, 1);
  assert.match(textOf(notes[0]), /Failed/);
  assert.ok(notes[0].querySelector('[data-testid="runchat-resume"]').classList.contains('primary'));
});

test('A successful run does not promote recovery', async () => {
  const page = await chat('success');
  const note = page.$('[data-testid="run-chat-finished"]');
  assert.match(textOf(note), /Succeeded/);
  assert.equal(note.querySelector('[data-testid="runchat-resume"]'), null);
});
