// #578 (acceptance tests written before the code): no conflict and no workflow lands a change that nothing
// checked. feature runs the suite after a merge conflict whatever the number of files, chore too; style and test
// never merge on `not_run`; test runs the whole suite once before its merge; chore reviews and builds a change of
// build files or dependencies.
//
// Seams: the bundled workflows (loadWorkflow) and the transition the engine takes (the first whose `when` holds,
// evalExpr), walked step by step with every step green; runSuite with its child process stubbed, for the output a
// command that ran no test gives; the branch's diff in a temporary git repository (the run's worktree_dir).
//
// Assumptions:
// - a change of build files or dependencies is read from the branch's diff against the base (as `e2e_due` reads
//   it, #619), not from the developer's word alone: `touches_production` stays false in these runs;
// - the build is a step whose id, display name or command says "build" (with a `build_command` input set, when the
//   workflow has one);
// - style and test: what follows a `not_run` is a human gate or the end of the run as failed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { runSuite } = require('../../engine/suite-step');
const { loadWorkflow, evalExpr, render } = require('../../engine/workflow');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const workflow = (name) => loadWorkflow(path.join(ROOT, 'workflows', `${name}.yaml`));
const stepOf = (wf, id) => wf.steps.find((s) => s.id === id);
const defaultsOf = (wf) => Object.fromEntries(Object.entries(wf.inputs || {}).filter(([, d]) => d?.default !== undefined).map(([k, d]) => [k, d.default]));
const inputsOf = (wf, over = {}) => ({ ...defaultsOf(wf), task: 'x', base_branch: 'main', mode: 'local', e2e_tests: 'off', build_command: 'npm run build', ...over });

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'landing-578-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

// what any step answers when all is well: a machine step, a review, a build
const GREEN = { status: 'pass', approved: true, security_findings: [], build_status: 'success', vulnerabilities: { critical: 0, high: 0, moderate: 0, low: 0 } };

const taken = (step, ctx) => (step.transitions || []).find((tr) => tr.when === undefined || evalExpr(tr.when, ctx));

// The steps a run walks from `start` until its work merges or the run ends, every step answering GREEN but the
// ones in `outputs`. → { visited: [step], last: the transition that ended the walk }
function walk(wf, start, { inputs, outputs = {}, vars = {}, choices = {}, worktree = null }) {
  const ctx = { inputs, vars: { ...vars }, worktree_dir: worktree, steps: Object.fromEntries(Object.entries(outputs).map(([id, output]) => [id, { output, visits: 1 }])) };
  const visited = [];
  let step = stepOf(wf, start);
  while (step && visited.length < 30) {
    visited.push(step);
    const output = outputs[step.id] || GREEN;
    ctx.steps[step.id] = { output, visits: 1 };
    const scope = { ...ctx, output, choice: choices[step.id] };
    const tr = taken(step, scope);
    if (!tr || tr.merge || tr.goto === 'end') return { visited, last: tr || null };
    for (const [k, v] of Object.entries(tr.set || {})) ctx.vars[k] = render(String(v), scope);
    step = stepOf(wf, tr.goto);
  }
  return { visited, last: null };
}
const ids = (w) => w.visited.map((s) => s.id).join(' > ');

// ---- a command that ran no test follows the project's answer (#573) ------------------------------------

const GATES = { feature: 'test_failed', fix: 'verify_failed', chore: 'verify_failed', security: 'verify_failed' };

for (const [name, gate] of Object.entries(GATES)) {
  test(`#578 ${name}: a suite that ended with code 0 and ran no test asks by default, and with no_tests continue is recorded as no tests`, async (t) => {
    const run = async ({ logFile }) => {
      fs.appendFileSync(logFile, 'No tests found, exiting with code 0\n');
      return { code: 0, timedOut: false, error: null };
    };
    const output = await runSuite({ command: 'npx jest --passWithNoTests', cwd: tmp(t), runDir: tmp(t), round: 1, run });
    const wf = workflow(name);
    const suite = stepOf(wf, 'suite');
    const ctx = (over) => ({ inputs: inputsOf(wf, over), vars: {}, steps: { suite: { output } }, output });

    assert.equal(taken(suite, ctx()).goto, gate);
    const go = taken(suite, ctx({ no_tests: 'continue' }));
    assert.notEqual(go.goto, gate);
    assert.equal(render(String(go.set?.tested), ctx({ no_tests: 'continue' })), 'no tests');
  });
}

// ---- after a conflict ----------------------------------------------------------------------------------

for (const count of [1, 5, 6]) {
  for (const route of ['full', 'light']) {
    test(`#578 feature (${route} path): after a merge conflict that touched ${count} file(s), the suite runs`, () => {
      const wf = workflow('feature');
      const files = Array.from({ length: count }, (_, i) => `src/file${i}.js`);
      const output = { tests_status: 'pass' };
      const ctx = {
        inputs: inputsOf(wf, { route, unit_tests: 'write_and_run' }),
        vars: { recheck: 'resolution' },
        steps: { resolve_merge: { output: { resolved: true, files_changed: files } }, test: { output } },
        output,
      };
      assert.equal(taken(stepOf(wf, 'test'), ctx).goto, 'suite');
    });
  }
}

test('#578 chore: a resolved merge conflict goes through the suite before the merge', () => {
  const wf = workflow('chore');
  const develop = { branch: 'b', summary: 's', files_changed: ['src/a.js'], touches_production: true };
  const w = walk(wf, 'resolve_merge', { inputs: inputsOf(wf), outputs: { develop, resolve_merge: { resolved: true, blocked: false, summary: 'Resolved.' } } });
  assert.equal(w.last?.merge, 'local', `the run still lands: ${ids(w)}`);
  assert.equal(w.visited.some((s) => s.id === 'suite'), true, `the suite runs on the resolution: ${ids(w)}`);
});

// ---- style: no merge on not_run ------------------------------------------------------------------------

const NOT_RUN = {
  'the project has no tests': { kind: 'suite', status: 'not_run', round: 1, failures: [], reason: 'the project has no tests', message: 'The suite was not run.' },
  'no test command': { kind: 'suite', status: 'not_run', no_command: true, round: 1, failures: [], reason: 'no test command', message: 'The suite was not run.' },
};

// a transition that lands nothing: to a human gate, or the end of the run as failed
function stops(wf, tr) {
  if (!tr || tr.merge) return false;
  if (tr.goto === 'end') return tr.status === 'failed';
  return stepOf(wf, tr.goto)?.type === 'human_approval';
}

for (const [why, output] of Object.entries(NOT_RUN)) {
  test(`#578 style: a suite that did not run (${why}) merges nothing by itself`, () => {
    const wf = workflow('style');
    const tr = taken(stepOf(wf, 'suite'), { inputs: inputsOf(wf), vars: {}, steps: { suite: { output } }, output });
    assert.equal(stops(wf, tr), true, JSON.stringify(tr));
  });
}

// ---- test: the new tests run with the rest once before the merge ---------------------------------------

const WRITTEN = {
  'unit tests': { tests_status: 'pass', tests_added: ['test/a.test.js'], e2e_files: [], committed: true, branch: 'b' },
  'unit tests and scenarios': { tests_status: 'pass', tests_added: ['test/a.test.js'], e2e_files: ['features/home/home.feature'], committed: true, branch: 'b' },
  'scenarios only': { tests_status: 'pass', tests_added: [], e2e_files: ['features/home/home.feature'], committed: true, branch: 'b' },
};
// a suite step that is given no list of files and no narrower scope
const isWhole = (step, inputs) => step.type === 'suite' && step.files === undefined
  && ['', 'full'].includes(render(String(step.scope ?? ''), { inputs, vars: {}, steps: {} }).trim());

for (const [what, written] of Object.entries(WRITTEN)) {
  test(`#578 test.yaml (${what}): the whole suite runs before the merge, and only its pass merges`, () => {
    const wf = workflow('test');
    const inputs = inputsOf(wf, { e2e_tests: 'write' });
    const w = walk(wf, 'write_tests', { inputs, outputs: { write_tests: written } });
    assert.equal(w.last?.merge, 'local', `green tests still land: ${ids(w)}`);
    const whole = w.visited.filter((s) => isWhole(s, inputs));
    assert.equal(whole.length, 1, `one step runs the whole suite before the merge: ${ids(w)}`);
    for (const status of ['not_run', 'fail', 'blocked']) {
      const output = { kind: 'suite', status, failures: [], message: status };
      const tr = taken(whole[0], { inputs, vars: {}, steps: { write_tests: { output: written }, [whole[0].id]: { output } }, output });
      assert.equal(Boolean(tr) && !tr.merge && !(tr.goto === 'end' && tr.status !== 'failed'), true, `${status} lands nothing: ${JSON.stringify(tr)}`);
    }
  });
}

// ---- chore: build files and dependencies are reviewed and built ----------------------------------------

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });

// a repository whose branch `work` changes `file` (its base: `main`)
function branchChanging(t, file) {
  const dir = tmp(t);
  const write = (f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };
  git(dir, 'init', '-q', '-b', 'main');
  write('src/app.js', 'module.exports = 1;\n');
  write(file, 'before\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'switch', '-q', '-c', 'work');
  write(file, 'after\n');
  git(dir, 'commit', '-q', '-a', '-m', 'change');
  return dir;
}

function choreWalk(t, file, over = {}) {
  const wf = workflow('chore');
  const develop = { branch: 'work', summary: 's', files_changed: [file], touches_production: false };
  const { outputs, ...rest } = over;
  return walk(wf, 'develop', { inputs: inputsOf(wf), worktree: branchChanging(t, file), outputs: { develop, ...outputs }, ...rest });
}
const builds = (w) => w.visited.some((s) => /\bbuild/i.test(`${s.id} ${s.display || ''} ${s.command || ''}`));

for (const file of ['package.json', 'package-lock.json', 'requirements.txt', 'go.mod', 'pom.xml', 'build.gradle']) {
  test(`#578 chore: a change of ${file} is reviewed, built and tested before the merge`, (t) => {
    const w = choreWalk(t, file);
    assert.equal(w.last?.merge, 'local', `the change still lands: ${ids(w)}`);
    assert.equal(w.visited.some((s) => s.id === 'code_review'), true, `the review runs: ${ids(w)}`);
    assert.equal(builds(w), true, `the build runs: ${ids(w)}`);
    assert.equal(w.visited.some((s) => s.id === 'suite'), true, `the suite runs: ${ids(w)}`);
  });
}

test('#578 chore: a new dependency the owner accepted at the gate is reviewed and built too', (t) => {
  const accept = stepOf(workflow('chore'), 'dependency_gate').choices.find((c) => c.id !== 'refuse').id;
  const w = choreWalk(t, 'package.json', { outputs: { dependency_check: { status: 'gate' } }, choices: { dependency_gate: accept } });
  assert.equal(w.visited.some((s) => s.id === 'dependency_gate'), true, ids(w));
  assert.equal(w.last?.merge, 'local', `the change still lands: ${ids(w)}`);
  assert.equal(w.visited.some((s) => s.id === 'code_review'), true, `the review runs: ${ids(w)}`);
  assert.equal(builds(w), true, `the build runs: ${ids(w)}`);
});

test('#578 chore: a change of documents only still lands with no review and no build', (t) => {
  const w = choreWalk(t, 'docs/guide.md');
  assert.equal(w.last?.merge, 'local', ids(w));
  assert.equal(w.visited.some((s) => s.id === 'code_review'), false, ids(w));
  assert.equal(builds(w), false, ids(w));
});
