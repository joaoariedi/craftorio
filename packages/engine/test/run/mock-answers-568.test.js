// #568 mockSequences.answers: { <step>: [answer, ...] } scripts a simulated step's answers per visit, so an E2E can
// have the plan's issue filer fail once (the GitHub CLI signed out) and then file the issues on "Try again":
// the step's n-th visit answers the n-th answer given, the usual mock answer past the end; another step is untouched.
// Seam: providers.runTurn with the mock provider (as simulated-cost-31.test.js), its answer read from the ```json
// block of the turn's text.
const test = require('node:test');
const assert = require('node:assert/strict');

// no simulated waits in this file (read by runMock on every call)
process.env.CRAFTORIO_MOCK_DELAY_SCALE = '0';

const SCHEMA = { type: 'object', required: ['filed'], properties: { filed: { type: 'array', items: { type: 'object' } }, error: { type: 'string' } } };
const SIGNED_OUT = { filed: [], error: 'gh: You are not logged into any GitHub hosts. To log in, run: gh auth login' };
const FILED = { filed: [{ number: 11, title: 'Summary calculations' }] };

async function answer(stepId, visit, sequences) {
  const res = await require('../../engine/providers').runTurn({
    provider: { type: 'mock' }, model: 'claude-opus-5-5', prompt: 'File the plan\'s issues',
    hint: { stepId, visit, call: visit, agent: 'issue-filer', schema: SCHEMA, sequences }, onItem: () => {},
  });
  const m = /```json\n([\s\S]*?)\n```/.exec(res.text);
  return m ? JSON.parse(m[1]) : null;
}

test('#568 mockSequences.answers: a step\'s first visit answers the first answer given', async () => {
  assert.deepEqual(await answer('file_issues', 1, { answers: { file_issues: [SIGNED_OUT, FILED] } }), SIGNED_OUT);
});

test('#568 mockSequences.answers: a step\'s second visit answers the second answer given', async () => {
  assert.deepEqual(await answer('file_issues', 2, { answers: { file_issues: [SIGNED_OUT, FILED] } }), FILED);
});

test('#568 mockSequences.answers: past the answers given, the step answers the usual mock answer', async () => {
  const usual = await answer('file_issues', 2, {});
  const past = await answer('file_issues', 2, { answers: { file_issues: [SIGNED_OUT] } });
  assert.deepEqual({ past, isError: past?.error === SIGNED_OUT.error }, { past: usual, isError: false });
});

test('#568 mockSequences.answers: a step with no answers given keeps the usual mock answer', async () => {
  const usual = await answer('review', 1, {});
  assert.deepEqual(await answer('review', 1, { answers: { file_issues: [SIGNED_OUT] } }), usual);
});
