// #619 (acceptance tests written before the code): every workflow that changes code runs the project's
// E2E suite, whole by default, before the merge, with the same settings as a feature (the project's
// E2E command and `e2e_selection`: full, changed, smoke). A docs-only change runs none; a project with
// no E2E runs none; a project that leaves its tests to the pull request (#614, tests_where: ci) runs
// none here. A scenario red on the base (or red only outside the change) takes no repair round (#396).
//
// Seams:
// - loadWorkflow on workflows/<name>.yaml: the inputs, the `e2e` step's rendered command, and the
//   transition the engine takes (the first whose `when` holds, evalExpr) after the unit suite and
//   after the E2E suite;
// - runDefaultsWith + resolveProjectInputs: the E2E values a run of each kind gets for a project.
//
// Assumptions: the E2E step keeps feature.yaml's id `e2e` and is a `type: suite` step; it is entered
// from the unit suite's green result (the step id `suite`, else the workflow's first `type: suite`
// step); a docs-only change is read from the branch's diff against the base (a temporary git
// repository here), so a code change and a docs-only change differ only by the files changed. A
// repair round is a transition with a `delegate` or one going to heal, develop, test or fix.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { loadWorkflow, render, evalExpr } = require('../../engine/workflow');
const { runDefaultsWith } = require('../../domains/project/project-run-defaults');
const { resolveProjectInputs } = require('@craftorio/shared/run-inputs');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const workflow = (name) => loadWorkflow(path.join(ROOT, 'workflows', `${name}.yaml`));
// the workflows that change code and did not run the E2E suite before #619
const CODE_WORKFLOWS = ['chore', 'deps', 'fix', 'perf', 'refactor', 'security'];
// the workflows that already had an E2E step
const WITH_E2E = ['feature', 'release', 'sdlc-test'];
const REPAIR = new Set(['heal', 'develop', 'test', 'fix']);
const ISSUE = 'https://github.com/acme/shop/issues/12';

// ---- fixtures ---------------------------------------------------------------------------------------

function git(dir, args) {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, stdio: 'pipe' }).toString();
}

// a repository on branch `work`, its base `main`, the branch changing `files` (rel → content)
function repoWith(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-619-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  git(dir, ['init', '-q', '-b', 'main']);
  const write = (rel, content) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), content); };
  write('package.json', JSON.stringify({ name: 'shop', scripts: { test: 'node --test', 'test:e2e': 'playwright test' } }));
  write('src/app.js', 'module.exports = 1;\n');
  write('README.md', '# Shop\n');
  write('docs/guide.md', '# Guide\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'base']);
  git(dir, ['switch', '-q', '-c', 'work']);
  for (const [rel, content] of Object.entries(files)) write(rel, content);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'change']);
  return dir;
}
const CODE_CHANGE = { 'src/app.js': 'module.exports = 2;\n' };
const DOCS_CHANGE = { 'README.md': '# Shop\n\nMore.\n', 'docs/guide.md': '# Guide\n\nMore.\n' };

const defaultsOf = (wf) => Object.fromEntries(Object.entries(wf.inputs || {}).filter(([, d]) => d && d.default !== undefined).map(([k, d]) => [k, d.default]));

// the run's values: the workflow's defaults, a project with an E2E suite, run on the machine
function inputsFor(wf, over = {}) {
  return {
    ...defaultsOf(wf),
    issue: ISSUE,
    issues: [ISSUE],
    base_branch: 'main',
    test_command: 'npm test',
    unit_tests: 'write_and_run',
    e2e_tests: 'write_and_run',
    e2e_command: 'npm run test:e2e',
    e2e_selection: 'full',
    tests_where: 'local',
    ...over,
  };
}

function ctxFor(wf, { output, inputs, worktree }) {
  return {
    output,
    inputs,
    vars: {},
    approved: true,
    worktree_dir: worktree,
    run_dir: worktree,
    steps: { acceptance_tests: { output: { e2e_scope: 'none' } }, develop: { output: { branch: 'work' } } },
  };
}

// the transition the engine takes from `step` (the first whose `when` holds)
const taken = (step, ctx) => (step.transitions || []).find((tr) => !tr.when || Boolean(evalExpr(tr.when, ctx)));
const isRepair = (tr) => Boolean(tr && (tr.delegate || REPAIR.has(tr.goto)));

const unitSuiteOf = (wf) => wf.steps.find((s) => s.id === 'suite' && s.type === 'suite') || wf.steps.find((s) => s.type === 'suite' && s.id !== 'e2e');
const e2eOf = (wf) => wf.steps.find((s) => s.id === 'e2e');
function mustE2e(wf, name) {
  const e2e = e2eOf(wf);
  assert.equal(Boolean(e2e), true, `${name}.yaml has an e2e step`);
  return e2e;
}

// where the run goes after a green unit suite
function afterGreenSuite(name, worktree, over = {}) {
  const wf = workflow(name);
  const suite = unitSuiteOf(wf);
  assert.equal(Boolean(suite), true, `${name}.yaml has a unit suite step`);
  return taken(suite, ctxFor(wf, { output: { status: 'pass', passed: 10, failed: 0 }, inputs: inputsFor(wf, over), worktree }))?.goto;
}

// ---- each workflow that changes code has the E2E settings and step --------------------------------

for (const name of CODE_WORKFLOWS) {
  test(`#619 ${name}.yaml: the E2E settings of a feature (e2e_tests, e2e_command, e2e_selection) are project settings`, () => {
    const inputs = workflow(name).inputs || {};
    for (const key of ['e2e_tests', 'e2e_command', 'e2e_selection']) {
      assert.equal(Boolean(inputs[key]), true, `${name}.yaml has a ${key} input`);
      assert.equal(inputs[key].project, true, `${name}.yaml ${key} is a project setting`);
    }
  });

  test(`#619 ${name}.yaml: e2e_selection runs the whole suite by default; changed and smoke stay as options`, () => {
    const input = workflow(name).inputs?.e2e_selection;
    assert.equal(input?.default, 'full');
    for (const v of ['full', 'changed', 'smoke']) assert.equal(Array.isArray(input?.enum) && input.enum.includes(v), true, `${name}.yaml e2e_selection offers ${v}: ${JSON.stringify(input?.enum)}`);
  });

  test(`#619 ${name}.yaml: an e2e suite step runs the project's E2E command, filtered as e2e_selection says`, () => {
    const wf = workflow(name);
    const e2e = e2eOf(wf);
    assert.equal(e2e?.type, 'suite', `${name}.yaml has an e2e step of type suite`);
    const command = (sel, cmd = 'npm run e2e:all') => render(String(e2e.command || ''), { inputs: inputsFor(wf, { e2e_selection: sel, e2e_command: cmd }) });
    const full = command('full');
    assert.match(full, /npm run e2e:all/, full);
    assert.doesNotMatch(full, /--changed|--grep/, full);
    const changed = command('changed');
    assert.match(changed, /npm run e2e:all/, changed);
    assert.match(changed, /--changed\s+["']?main["']?(\s|$)/, changed);
    assert.match(changed, /--grep/, changed);
    const smoke = command('smoke');
    assert.doesNotMatch(smoke, /--changed/, smoke);
    assert.match(smoke, /--grep\s+"[^"]*@smoke/, smoke);
  });

  test(`#619 ${name}.yaml: a code change goes from the green unit suite to the whole E2E suite`, (t) => {
    const dir = repoWith(t, CODE_CHANGE);
    assert.equal(afterGreenSuite(name, dir), 'e2e');
  });

  test(`#619 ${name}.yaml: e2e_selection changed runs the E2E step for a code change that reaches no everyScreen file`, (t) => {
    const suites = { everyScreen: ['src/shell/**'], suites: { cart: { folder: 'features/cart', sources: ['src/cart/**'] } } };
    const dir = repoWith(t, { ...CODE_CHANGE, 'e2e-suites.json': JSON.stringify(suites) });
    assert.equal(afterGreenSuite(name, dir, { e2e_selection: 'changed' }), 'e2e');
  });

  test(`#619 ${name}.yaml: a docs-only change runs no E2E suite`, (t) => {
    const dir = repoWith(t, DOCS_CHANGE);
    const next = afterGreenSuite(name, dir);
    assert.notEqual(next, 'e2e');
    assert.equal(typeof next === 'string' && next.length > 0, true, `a green suite still goes on: ${next}`);
  });

  test(`#619 ${name}.yaml: a project with no E2E runs none, as today`, (t) => {
    const dir = repoWith(t, CODE_CHANGE);
    const next = afterGreenSuite(name, dir, { e2e_tests: 'off', e2e_command: '' });
    assert.notEqual(next, 'e2e');
    assert.equal(typeof next === 'string' && next.length > 0, true, `a green suite still goes on: ${next}`);
  });

  test(`#619 ${name}.yaml: a project that leaves its tests to the pull request (tests_where ci) runs none here`, (t) => {
    const dir = repoWith(t, CODE_CHANGE);
    assert.notEqual(afterGreenSuite(name, dir, { tests_where: 'ci' }), 'e2e');
  });

  test(`#619 ${name}.yaml: e2e_selection smoke with no scenario of the issue runs none`, (t) => {
    const dir = repoWith(t, CODE_CHANGE);
    assert.notEqual(afterGreenSuite(name, dir, { e2e_selection: 'smoke' }), 'e2e');
  });
}

// ---- a red that is not the run's takes no repair round (#396) --------------------------------------

for (const name of [...CODE_WORKFLOWS, 'feature']) {
  test(`#619 ${name}.yaml: the E2E step checks its failures on the base (a scenario red there is pre-existing)`, () => {
    const e2e = e2eOf(workflow(name));
    assert.equal(Boolean(e2e), true, `${name}.yaml has an e2e step`);
    assert.notEqual(e2e.base_check, false);
  });

  test(`#619 ${name}.yaml: an E2E suite green but for scenarios already red on the base goes on, no repair round`, (t) => {
    const dir = repoWith(t, CODE_CHANGE);
    const wf = workflow(name);
    const output = { status: 'pass', passed: 40, failed: 2, in_change: 0, preexisting_failures: [{ test: 'the sessions table drops its columns', file: 'features/run/run-chat-and-sessions.feature', reason: 'fails on the base too' }] };
    const tr = taken(mustE2e(wf, name), ctxFor(wf, { output, inputs: inputsFor(wf), worktree: dir }));
    assert.equal(Boolean(tr), true, 'a transition is taken');
    assert.equal(isRepair(tr), false, `no repair round: ${JSON.stringify(tr && { goto: tr.goto, delegate: Boolean(tr.delegate) })}`);
  });

  for (const policy of ['ask', 'continue']) {
    test(`#619 ${name}.yaml: an E2E suite red only outside the change (suite_red_outside_change ${policy}) takes no repair round`, (t) => {
      const dir = repoWith(t, CODE_CHANGE);
      const wf = workflow(name);
      const output = { status: 'fail', passed: 40, failed: 2, in_change: 0, failures: [{ test: 'the sessions table drops its columns', file: 'features/run/run-chat-and-sessions.feature' }] };
      const tr = taken(mustE2e(wf, name), ctxFor(wf, { output, inputs: inputsFor(wf, { suite_red_outside_change: policy }), worktree: dir }));
      assert.equal(Boolean(tr), true, 'a transition is taken');
      assert.equal(isRepair(tr), false, `no repair round: ${JSON.stringify(tr && { goto: tr.goto, delegate: Boolean(tr.delegate) })}`);
      if (policy === 'continue') assert.notEqual(tr.goto, 'test_failed', 'continue: the run goes on, reported as not tested green');
    });
  }

  test(`#619 ${name}.yaml: an E2E failure in the change still gets a repair round`, (t) => {
    const dir = repoWith(t, CODE_CHANGE);
    const wf = workflow(name);
    const output = { status: 'fail', passed: 40, failed: 1, in_change: 1, failures: [{ test: 'the cart shows the total', file: 'features/cart/cart.feature' }] };
    const tr = taken(mustE2e(wf, name), ctxFor(wf, { output, inputs: inputsFor(wf), worktree: dir }));
    assert.equal(isRepair(tr), true, `a red of the change is repaired: ${JSON.stringify(tr && { goto: tr.goto })}`);
  });
}

// ---- the run's values for a project -----------------------------------------------------------------

const json = (v) => JSON.stringify(v, null, 2);
const WEB_APP = {
  'package.json': json({ name: 'shop', scripts: { test: 'node --test', 'test:e2e': 'playwright test' }, dependencies: { react: '^19.0.0', 'react-dom': '^19.0.0' }, devDependencies: { '@playwright/test': '^1.50.0', vite: '^6.0.0' } }),
  'web/index.html': '<!doctype html><div id="root"></div>\n',
  'web/src/App.jsx': 'export default function App() { return <h1>Shop</h1>; }\n',
  'playwright.config.js': 'module.exports = {};\n',
};
const NO_E2E = {
  'package.json': json({ name: 'shop', scripts: { test: 'node --test' }, dependencies: { react: '^19.0.0', 'react-dom': '^19.0.0' }, devDependencies: { vite: '^6.0.0' } }),
  'web/index.html': '<!doctype html><div id="root"></div>\n',
  'web/src/App.jsx': 'export default function App() { return <h1>Shop</h1>; }\n',
};

function folderWith(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-619-project-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
  return dir;
}

function runValues(kind, folder, project = {}) {
  const p = { id: 'shop', folder, ...project };
  const detected = runDefaultsWith({ project: p, profile: { mode: 'local', tests: 'unit+e2e', languages: ['js'] }, defaultBranch: 'main' });
  return resolveProjectInputs({ workflow: workflow(kind), kind, repository: {}, detected, project: p }).values;
}

for (const kind of CODE_WORKFLOWS) {
  test(`#619 a ${kind} run of a project with an E2E suite runs it whole, with the project's command`, (t) => {
    const v = runValues(kind, folderWith(t, WEB_APP));
    assert.deepEqual([v.e2e_tests, v.e2e_command, v.e2e_selection], ['write_and_run', 'npm run test:e2e', 'full']);
  });

  test(`#619 a ${kind} run keeps the project's saved e2e_selection`, (t) => {
    const folder = folderWith(t, WEB_APP);
    assert.equal(runValues(kind, folder, { runDefaults: { e2e_selection: 'changed' } }).e2e_selection, 'changed');
    assert.equal(runValues(kind, folder, { workflowInputs: { [kind]: { e2e_selection: 'smoke' } } }).e2e_selection, 'smoke');
  });

  test(`#619 a ${kind} run of a project with no E2E runs none`, (t) => {
    const v = runValues(kind, folderWith(t, NO_E2E));
    assert.equal(v.e2e_tests, 'off');
  });
}

// ---- a workflow left out says why in the docs ------------------------------------------------------

function docsText() {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.md')) out.push(fs.readFileSync(p, 'utf8'));
    }
  };
  walk(path.join(ROOT, 'docs', 'agents'));
  return out.join('\n');
}

test('#619 every workflow with a unit suite runs the E2E suite, or the docs say why it does not', () => {
  const names = fs.readdirSync(path.join(ROOT, 'workflows')).filter((f) => f.endsWith('.yaml')).map((f) => f.replace(/\.yaml$/, ''));
  const docs = docsText().split('\n');
  const missing = [];
  for (const name of names) {
    const wf = workflow(name);
    if (!wf.steps?.some((s) => s.type === 'suite')) continue;
    if (e2eOf(wf) || WITH_E2E.includes(name)) continue;
    const said = docs.some((line) => line.includes(`${name}.yaml`) && /\bE2E\b/.test(line));
    if (!said) missing.push(name);
  }
  assert.deepEqual(missing, [], 'a workflow with a suite and no e2e step is named in docs/agents with E2E on the same line (its reason)');
});
