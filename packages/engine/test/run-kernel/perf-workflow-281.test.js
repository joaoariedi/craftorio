// workflows/perf.yaml (#281): the Perf workflow, checked without a whole run (the definition, its inputs,
// its steps and the transitions of its gate). The measure arithmetic is in measure-step-281.test.js.
// The workflow is loaded inside each test: the file is written after these tests (tests first).
// Contract assumed by these tests:
// - inputs: task, issue, repo_path, language, mode (as refactor), `measure_command` (the measure the issue
//   names: a benchmark script, a command whose time, memory, bundle size or tokens are measured), `runs`
//   (N: how many times each measure runs), `target` (the gain the issue asks for; empty: any significant gain);
// - steps: `pin_behaviour` (the test writer, as refactor's: tests_added + commit) → `green_check` (suite,
//   `expect: green` on those files) → `baseline` (type `measure`, before the change: on the base checkout when
//   the `measure_command` input names the command, on the run's checkout when the test writer gives it, its
//   script only on the run's branch) → `optimize` (the developer,
//   the pinned tests protected) → `measure` (type `measure`, the same command and runs as `baseline`,
//   compared with it) → back to `optimize` while the gate fails, at most N rounds, then `perf_blocked` (a
//   human gate with the before/after table) → the full suite, the review and the merge as feature;
// - the measure step's output: { status: pass | fail | blocked, table, ... } (the transitions read `status`);
// - outputs `before`, `after` and `table` (the evidence in summary.json), the table in the review's prompt.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WorkflowRun, loadWorkflow, evalExpr } = require('../../engine/workflow');
const { MACHINE_STEP_TYPES } = require('../../engine/run/load');
const { simInputs } = require('../helpers/sim-inputs');
const { render } = require('../../engine/run/templates');

const root = path.join(__dirname, '..', '..', '..', '..');
const WORKFLOW = path.join(root, 'workflows', 'perf.yaml');
const load = () => loadWorkflow(WORKFLOW);
const stepOf = (wf, id) => {
  const step = wf.steps.find((s) => s.id === id);
  assert.ok(step, `step "${id}" in workflows/perf.yaml`);
  return step;
};
const scopeOf = (output, extra = {}) => ({ output, steps: {}, inputs: { mode: 'local', ci: 'pr+release' }, vars: {}, ...extra });
const routeOf = (step, output) => step.transitions.find((tr) => evalExpr(tr.when, scopeOf(output)));

function newRun(t, inputs) {
  const runsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-281-'));
  t.after(() => fs.rmSync(runsDir, { recursive: true, force: true }));
  return new WorkflowRun({ file: WORKFLOW, inputs: simInputs({ task: 'Make the parser faster', repo_path: root, measure_command: 'node bench.js', ...inputs }), mock: true, runsDir });
}

test('#281 perf workflow: the bundled workflow loads, is named perf, and pins the behaviour before any measure or change', () => {
  const wf = load();
  assert.equal(wf.metadata.name, 'perf');
  const ids = wf.steps.map((s) => s.id);
  for (const id of ['pin_behaviour', 'green_check', 'baseline', 'optimize', 'measure', 'perf_blocked']) stepOf(wf, id);
  assert.equal(ids[0], 'pin_behaviour');
  assert.ok(ids.indexOf('green_check') < ids.indexOf('optimize'));
  assert.ok(ids.indexOf('baseline') < ids.indexOf('optimize'), 'the baseline is measured before the change');
  assert.ok(ids.indexOf('optimize') < ids.indexOf('measure'));
});

test('#281 perf workflow: the measure, how many runs and the target are inputs, for any supported language', () => {
  const wf = load();
  for (const name of ['task', 'issue', 'repo_path', 'language', 'mode', 'measure_command', 'runs', 'target']) assert.ok(wf.inputs[name], `input "${name}"`);
  assert.equal(wf.inputs.language.default, 'other'); // #577: never js in silence
  for (const lang of ['js', 'python', 'go', 'java', 'csharp']) assert.ok(wf.inputs.language.enum.includes(lang), lang);
  assert.ok(Number(wf.inputs.runs.default) >= 3, 'a median needs several runs by default');
  assert.equal(String(wf.inputs.target.default ?? ''), '', 'no target by default: any significant gain');
});

test('#281 perf workflow: measure is a step type of the engine (no agent)', () => {
  assert.ok(MACHINE_STEP_TYPES.includes('measure'));
});

test('#281 perf workflow: the baseline runs on the base checkout with the given command, on the run\'s checkout with the test writer\'s', () => {
  const wf = load();
  const baseline = stepOf(wf, 'baseline');
  const pinned = { pin_behaviour: { output: { measure_command: 'node bench/parse.bench.js' } } };
  const given = { inputs: { measure_command: 'node bench.js' }, steps: pinned };
  const fromWriter = { inputs: { measure_command: '' }, steps: pinned };
  assert.equal(render(String(baseline.checkout), given).trim(), 'base');
  assert.equal(render(String(baseline.command), given).trim(), 'node bench.js');
  assert.equal(render(String(baseline.checkout), fromWriter).trim(), 'run', 'the test writer\'s script exists only on the run\'s branch');
  assert.equal(render(String(baseline.command), fromWriter).trim(), 'node bench/parse.bench.js');
  // the after measure always runs on the change (the run's checkout), never on the base
  const measure = stepOf(wf, 'measure');
  for (const scope of [given, fromWriter]) {
    const where = measure.checkout === undefined ? 'run' : render(String(measure.checkout), scope).trim();
    assert.equal(where, 'run');
  }
});

test('#281 perf workflow: a baseline that cannot be measured stops at perf_blocked before any optimization', () => {
  const baseline = stepOf(load(), 'baseline');
  assert.equal(routeOf(baseline, { status: 'pass' }).goto, 'optimize');
  assert.equal(routeOf(baseline, { status: 'blocked' }).goto, 'perf_blocked');
});

test('#281 perf workflow: perf_blocked\'s choices measure the baseline again while it never passed, else retry or continue', () => {
  const gate = stepOf(load(), 'perf_blocked');
  const route = (choice, baselineStatus) => {
    const scope = { choice, approved: false, rejected: false, output: { choice }, inputs: { mode: 'local', ci: 'pr+release', measure_command: '' }, vars: {}, steps: { baseline: { output: { status: baselineStatus } }, measure: { output: baselineStatus === 'pass' ? { status: 'fail' } : null } } };
    return gate.transitions.find((tr) => evalExpr(tr.when, scope));
  };
  assert.equal(route('retry', 'blocked').goto, 'baseline', 'the test writer\'s command could not run: measure the baseline again');
  assert.equal(route('continue', 'blocked').goto, 'baseline', 'nothing to compare without a baseline');
  assert.equal(route('retry', 'pass').goto, 'optimize');
  assert.equal(route('continue', 'pass').goto, 'suite');
  const stop = route('stop', 'blocked');
  assert.equal(stop.goto, 'end');
  assert.equal(stop.status, 'failed');
});

test('#281 perf workflow: the baseline and the after measure are measure steps with the same method', () => {
  const wf = load();
  const baseline = stepOf(wf, 'baseline');
  const measure = stepOf(wf, 'measure');
  assert.equal(baseline.type, 'measure');
  assert.equal(measure.type, 'measure');
  assert.match(String(baseline.command), /inputs\.measure_command/);
  assert.equal(measure.command, baseline.command, 'same command');
  assert.equal(String(measure.runs), String(baseline.runs), 'same number of runs');
  assert.match(String(baseline.runs), /inputs\.runs/);
  assert.match(JSON.stringify(measure), /baseline/, 'the after measure is compared with the baseline');
  assert.match(JSON.stringify(measure), /inputs\.target/, 'the after measure gates on the issue\'s target');
});

test('#281 perf workflow: the pinned tests must pass before the change (a green check on exactly those files)', () => {
  const wf = load();
  const pin = stepOf(wf, 'pin_behaviour');
  const required = (pin.output_schema || pin.schema || {}).required || [];
  for (const field of ['tests_added', 'commit']) assert.ok(required.includes(field), `pin_behaviour output requires ${field}`);
  const check = stepOf(wf, 'green_check');
  assert.equal(check.type, 'suite');
  assert.equal(check.expect, 'green');
  assert.match(String(check.files), /steps\.pin_behaviour\.output\.tests_added/);
  assert.equal(routeOf(check, { status: 'fail' }).goto, 'pin_behaviour');
  assert.notEqual(routeOf(check, { status: 'pass' }).goto, 'optimize', 'the baseline comes before the change');
});

test('#281 perf workflow: the developer optimizes without touching the pinned tests', () => {
  const wf = load();
  const optimize = stepOf(wf, 'optimize');
  const agent = wf.agents[optimize.agent];
  assert.ok(agent, `agent of optimize: ${optimize.agent}`);
  const protect = JSON.stringify(optimize.protect_files || agent.protect_files || []);
  assert.match(protect, /steps\.pin_behaviour\.output\.tests_added/);
});

test('#281 perf workflow: a measure that meets the gate goes on, never back to optimize', () => {
  const measure = stepOf(load(), 'measure');
  const route = routeOf(measure, { status: 'pass' });
  assert.ok(route, 'a transition for a pass');
  assert.notEqual(route.goto, 'optimize');
  assert.notEqual(route.goto, 'perf_blocked');
  assert.notEqual(route.goto, 'end');
});

test('#281 perf workflow: a measure that misses the gate goes back to optimize, at most N rounds, then to the human gate', () => {
  const measure = stepOf(load(), 'measure');
  const route = routeOf(measure, { status: 'fail' });
  assert.ok(route, 'a transition for a fail');
  assert.equal(route.goto, 'optimize');
  const limit = route.max_visits ?? route.loop?.max_iterations;
  assert.ok(Number(limit) >= 1, 'a bounded number of rounds');
  assert.equal(route.on_exhausted ?? route.loop?.on_exhausted, 'perf_blocked');
});

test('#281 perf workflow: the gate that stops the rounds is a human gate showing the before/after table', () => {
  const wf = load();
  const gate = stepOf(wf, 'perf_blocked');
  assert.equal(gate.type, 'human_approval');
  assert.match(String(gate.message), /steps\.measure\.output\.table/);
});

test('#281 perf workflow: the full suite, the review and the merge run as in feature', () => {
  const wf = load();
  assert.ok(wf.steps.some((s) => s.type === 'suite' && s.id !== 'green_check' && s.files === undefined), 'a full-suite step');
  const review = stepOf(wf, 'review');
  assert.ok(review.agent, 'the review is an agent step');
  const merges = wf.steps.flatMap((s) => s.transitions || []).some((tr) => tr.merge === 'local');
  assert.ok(merges, 'a Local merge');
  assert.ok(wf.steps.some((s) => s.id === 'ci'), 'the Remote / Fork + PR pull request (pr-pipeline)');
});

test('#281 perf workflow: the before/after table is the run\'s evidence (outputs and the review)', () => {
  const wf = load();
  const outputs = Object.keys(wf.outputs || {});
  for (const name of ['before', 'after', 'table']) assert.ok(outputs.includes(name), `output "${name}"`);
  assert.match(JSON.stringify(stepOf(wf, 'review').prompt), /steps\.measure\.output\.table/);
});

test('#281 perf workflow: a non-JS language picks its own unit-test skill for the pin step', (t) => {
  const skills = stepOf(load(), 'pin_behaviour').skills;
  const names = newRun(t, { language: 'python' }).skillNames(skills);
  assert.ok(names.includes('unit-test-writer-python'), names.join(', '));
  assert.equal(names.includes('unit-test-writer-js'), false, names.join(', '));
});

test('#281 perf workflow: every skill its agents name is bundled', (t) => {
  const wf = load();
  const run = newRun(t, {});
  for (const [name, agent] of Object.entries(wf.agents)) {
    for (const skill of run.skillNames(agent.skills || [])) {
      assert.ok(fs.existsSync(path.join(root, 'skills', skill, 'SKILL.md')), `${name}: skills/${skill}/SKILL.md`);
    }
  }
});

test('#281 perf workflow: documented in docs/features and in the README workflow table', () => {
  const fragment = path.join(root, 'docs', 'features', 'perf.md');
  assert.ok(fs.existsSync(fragment), 'docs/features/perf.md');
  const text = fs.readFileSync(fragment, 'utf8');
  assert.match(text, /<!-- section:workflows -->/);
  assert.match(text, /workflows\/perf\.yaml/);
  assert.match(fs.readFileSync(path.join(root, 'README.md'), 'utf8'), /perf\.yaml/);
});
