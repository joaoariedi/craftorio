// #237 in the bundled feature workflow (owner, 2026-12-03: Craftorio runs on feature.yaml): a committed
// develop turn that changed files under the UI folders and listed no screen goes back to develop once,
// unless develop says why nothing a person sees changes (`no_screens_reason`), which the UI reviewer
// then reads. The views-folder derivation (derive_views) stays out of feature.yaml: `views/<view>/` is
// this repository's convention, not every project's.
require('../../domains/run').useRunComposition(); // the template filters of the run's domains
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { loadWorkflow, evalExpr, render } = require('../../engine/workflow');
const { afterCapture } = require('../helpers/after-capture');

const wf = loadWorkflow(path.join(__dirname, '..', '..', '..', '..', 'workflows', 'feature.yaml'));
const step = (id) => wf.steps.find((s) => s.id === id);
const screensBack = (st) => st.transitions.find((t) => t.goto === 'develop' && /ui_files\(inputs\.ui_folders\)/.test(t.when || ''));

function scope(extra) {
  const develop = { committed: true, screenshots: [], files_changed: ['src/renderer/card.js'], ...extra };
  return { inputs: { screenshots: 'changed', ui_folders: ['src/renderer/'], issues: [] }, vars: {}, output: develop, steps: { develop: { output: develop } } };
}

test('#237 feature: a UI change with no screen and no reason goes back to develop once', () => {
  assert.equal(evalExpr(screensBack(step('develop')).when, scope({})), true);
  assert.equal(evalExpr(screensBack(step('testid_check')).when, scope({})), true);
});

test('#237 feature: no_screens_reason goes on, in develop and in testid_check', () => {
  const reason = { no_screens_reason: 'Only a data-testid changed: nothing a person sees.' };
  assert.equal(evalExpr(screensBack(step('develop')).when, scope(reason)), false);
  assert.equal(evalExpr(screensBack(step('testid_check')).when, scope(reason)), false);
  assert.equal(evalExpr(screensBack(step('develop')).when, scope({ no_screens_reason: '   ' })), true, 'a blank reason still asks');
  assert.ok(step('develop').output_schema.properties.no_screens_reason);
  assert.equal(step('developer_screenshots').derive_views, undefined, 'no views derivation in the bundled workflow');
});

test('#237 feature: the UI reviewer reads the reason', () => {
  const state = afterCapture(wf, scope({ no_screens_reason: 'Only a data-testid changed.' }));
  assert.equal(evalExpr(step('code_review').agent_when.ui_reviewer, state), true);
  assert.match(render(step('code_review').prompt, { ...state, agent: 'ui_reviewer' }), /nothing a person sees changes: Only a data-testid changed\./);
});
