// #1078: the state code_review finds after developer_screenshots, for the tests that evaluate who it calls without
// walking the workflow (the routes are workflow/ui-review-routes.test.js's): the `set:` of the capture's own
// transition rendered over the given scope, never written by hand, so a change with no UI makes no review due here
// as in a run. `wf`: the loaded (or only parsed) feature workflow; `scope`: the run's state with develop's output in
// `steps`; the rule and docs checks are out of it (a route past them carries the same variables).
const { evalExpr, render } = require('../../engine/run/templates');

function afterCapture(wf, scope) {
  const step = wf.steps.find((s) => s.id === 'developer_screenshots');
  const at = { ...scope, vars: scope.vars || {}, output: { kind: 'screenshots', taken: 0, screenshots: [], message: 'No screenshots: simulated' } };
  const { set } = step.transitions.find((tr) => evalExpr(tr.when, at));
  const vars = { ...at.vars, ...Object.fromEntries(Object.entries(set).map(([k, v]) => [k, render(String(v), at).trim()])) };
  return { ...scope, vars, previous_step: 'dependency_check' };
}

module.exports = { afterCapture };
