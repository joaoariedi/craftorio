// #800 The simulated writer's first draft of a spec (engine/mock-spec.js, applied by providers.js mockAnswer) passes
// DocModel's lint with its translation: without it every simulated spec draft was refused, which the Documents screen
// now says ("The writer's draft was not written") at every simulated spec. The prompt is rendered from
// workflows/write-doc.yaml itself, so a rewording the mock no longer recognises fails here (as mock-plan-331.test.js).
// Seam: providers.runTurn with the mock provider, its answer read from the ```json block of the turn's text.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { loadWorkflow } = require('../../engine/workflow');
const { render } = require('../../engine/run/templates');
const DocModel = require('@craftorio/shared/doc-model');
const { root } = require('../engine-helpers');

// no simulated waits in this file (read by runMock on every call)
process.env.CRAFTORIO_MOCK_DELAY_SCALE = '0';

const draftStep = () => loadWorkflow(path.join(root, 'workflows', 'write-doc.yaml')).steps.find((s) => s.id === 'draft');
const scopeOf = (document) => ({
  inputs: { item: 'monthly-summary', document, title: 'Monthly summary' },
  steps: { compete: { output: { succeeded: [] } }, scope: { output: { summary: 'a monthly summary' } }, evidence: { output: null } },
  run_id: 'r1',
});

async function draftAnswer(document) {
  const step = draftStep();
  const res = await require('../../engine/providers').runTurn({
    provider: { type: 'mock' }, model: 'claude-opus-5-5', prompt: render(step.prompt, scopeOf(document)),
    hint: { stepId: 'draft', visit: 1, call: 1, agent: 'writer', schema: step.output_schema }, onItem: () => {},
  });
  const m = /```json\n([\s\S]*?)\n```/.exec(res.text);
  return m ? JSON.parse(m[1]) : null;
}

test('#800 the simulated first draft of a spec, from write-doc.yaml\'s draft prompt, passes the lint with its translation', async () => {
  const out = await draftAnswer('spec');
  assert.match(out.source_text, /^item: monthly-summary$/m);
  assert.match(out.source_text, /^stage: spec$/m);
  assert.equal(/^# /m.test(out.source_text), false, 'no H1: the item keeps its title');
  assert.deepEqual(DocModel.lintDoc({ kind: 'spec', markdown: out.source_text, exists: () => true }).problems.map((p) => p.message), []);
  assert.deepEqual(DocModel.lintTranslation(out.source_text, out.translation_text).map((p) => p.message), []);
});

test('#800 the simulated spec draft leaves the plan\'s draft and other prompts alone', async () => {
  const plan = await draftAnswer('plan');
  assert.match(plan.source_text, /^stage: plan$/m);
  const { applyMockSpec } = require('../../engine/mock-spec');
  const other = { source_text: 'generic', reply: 'ok' };
  applyMockSpec(other, 'Write the first draft of the plan of `monthly-summary`');
  assert.deepEqual(other, { source_text: 'generic', reply: 'ok' });
  assert.doesNotThrow(() => applyMockSpec(null, 'x'));
});
