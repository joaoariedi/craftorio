// #250: WorkflowRun split by area. packages/engine/engine/workflow.js keeps the run loop and delegates to one
// module per area in packages/engine/engine/run/ (transitions, gates, sessions, costs with limits and budgets,
// outputs with validation, resume), each documented by its header comment in the code map, with a
// size cap per file; the public API of packages/engine/engine/workflow.js does not change.
// Seams: the files on disk, scripts/docs.js's codeMap (the code map) and the module's exports.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
// #654: the rules live in scripts/run-modules.js, which the check command runs too
const rules = require('../../../../scripts/run-modules.js');

const root = path.join(__dirname, '..', '..', '..', '..');
const runModules = () => rules.runModules(root);
const runRows = () => rules.runRows(root);

// packages/engine/engine/workflow.js's 1,000-line cap is the rule of every source file (#334, file-size-ratchet-334.test.js).

test('#250 packages/engine/engine/run/ holds one module per area', () => {
  const files = runModules();
  assert.ok(files.length >= 6, `packages/engine/engine/run/ holds one module per area (found: ${files.join(', ') || 'none'})`);
  // the size of a module is the `file-size` rule's (scripts/file-size-ratchet.js, #661)
});

test('#250 the code map lists every packages/engine/engine/run/ module with its header comment', () => {
  const rows = runRows();
  assert.deepEqual(rows.map((r) => r.file), runModules());
  assert.ok(rows.length > 0, 'the code map has packages/engine/engine/run/ rows');
  assert.deepEqual(rules.withoutHeader(rows), [], 'modules without a header comment');
});

test('#250 the code map names the module that owns each area: transitions, gates, sessions, costs, outputs, resume', () => {
  assert.deepEqual(rules.areasWithoutModule(runRows()), [], 'areas no packages/engine/engine/run/ module owns in the code map');
  assert.equal(rules.areasWithoutModule([]).length, Object.keys(rules.AREAS).length);
});

test('#250 packages/engine/engine/workflow.js delegates to the packages/engine/engine/run/ modules', () => {
  // every area module is reached from the run loop (directly, through another run/ module or the run's composition, #179)
  const { required, unreached } = rules.reachedModules(root);
  assert.ok(required.size > 0, 'workflow.js requires modules from ./run/');
  assert.deepEqual(unreached, [], 'run/ modules nothing requires');
});

test('#654 the check command\'s run-modules rule finds nothing on this checkout', () => {
  assert.deepEqual(rules.checkRunModules(root).map((p) => p.message), []);
});

test('#250 the public API of packages/engine/engine/workflow.js is unchanged', () => {
  const api = require('../../engine/workflow');
  assert.deepEqual(Object.keys(api).sort(), [
    'WorkflowRun', 'answeredKey', 'attemptSummary', 'childRunCost', 'evalExpr', 'extractJson',
    'loadWorkflow', 'parseTestRequest', 'parseTokens', 'render', 'repeatKey', 'takeHandoff', 'validateSchema',
    'stepOutputSchema', // #387: one fan-out agent's output schema (the ui_reviewer's per-screen lines)
  ].sort());
  assert.equal(typeof api.WorkflowRun, 'function');
  assert.equal(typeof api.WorkflowRun.prototype.on, 'function', 'WorkflowRun still emits events');
  assert.equal(typeof api.WorkflowRun.prototype.start, 'function');
  assert.equal(typeof api.WorkflowRun.prototype.resolveApproval, 'function');
  assert.equal(api.evalExpr('1 + 1 == 2', {}), true);
});
