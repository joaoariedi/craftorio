// #179 (split the run module into a kernel and its steps): pins the entry points the rest of the repository
// requires today, so the split keeps them where callers find them: engine/workflow.js (required by the
// service areas, the fronts, apps/desktop and fronts/build tests through @craftorio/engine/engine/workflow)
// and domains/run's entry. Names only, plus the members of WorkflowRun the service and the hosts call;
// the step methods a run gains from the steps are left out (the split moves them).
require('../../domains/run').useRunComposition(); // #499: these tests start runs, so they hand the run its composition
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');

test('#179 engine/workflow.js exports the same names, every one a function', () => {
  const wf = require('../../engine/workflow');
  assert.deepEqual(Object.keys(wf).sort(), [
    'WorkflowRun',
    'answeredKey',
    'attemptSummary',
    'childRunCost',
    'evalExpr',
    'extractJson',
    'loadWorkflow',
    'parseTestRequest',
    'parseTokens',
    'render',
    'repeatKey',
    'stepOutputSchema',
    'takeHandoff',
    'validateSchema',
  ]);
  assert.deepEqual(Object.keys(wf).filter((k) => typeof wf[k] !== 'function'), []);
});

test('#179 the package path @craftorio/engine/engine/workflow is the same module', () => {
  assert.equal(require('@craftorio/engine/engine/workflow') === require('../../engine/workflow'), true);
});

test('#179 WorkflowRun is an EventEmitter with the run lifecycle members callers use', () => {
  const { WorkflowRun } = require('../../engine/workflow');
  assert.equal(WorkflowRun.prototype instanceof EventEmitter, true);
  const members = [
    'pause',
    'requestEdit',
    'resolveApproval',
    'snapshot',
    'start',
    'startRecovered',
    'startResumed',
    'stop',
    'withdrawApproval',
  ];
  assert.deepEqual(members.filter((m) => typeof WorkflowRun.prototype[m] !== 'function'), []);
});

test('#179 domains/run exports the same names', () => {
  const run = require('../../domains/run');
  assert.deepEqual(Object.keys(run).sort(), [
    'artifactIndex',
    'findRun',
    'hold',
    'listRuns',
    'ownerAlive',
    'prOfOutput',
    'readOwner',
    'readRunRecord',
    'readRunSummary',
    'regressionLine',
    'reviewRefusal',
    'stepRegressions',
    'useRunComposition',
  ]);
  assert.deepEqual(Object.keys(run).filter((k) => typeof run[k] !== 'function'), []);
});
