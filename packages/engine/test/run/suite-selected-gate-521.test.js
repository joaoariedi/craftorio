// #521 (acceptance tests written before the code): a run's gate is its selected tests. A run whose
// selected round passes merges without a whole-suite round; the whole suite runs in a run only when the
// selection reaches most of the suite, when it cannot be computed, or when the run asks for it
// (`scope: full`). The release and a nightly job keep the whole suite; a nightly whole-suite failure
// opens an issue, as the nightly E2E job does.
//
// Seams:
// - WorkflowRun.prototype.suiteRound on a small run state whose machine is the real one (machine-actions.js:
//   the real affected-tests selection over a real git repository) and runs the real runSuite with a
//   stubbed child-process boundary (`run`): nothing spawned (as suite-one-whole-per-run-553.test.js);
// - loadWorkflow on workflows/{feature,fix,refactor,chore,release}.yaml;
// - the GitHub Actions workflows of .github/workflows (the nightly whole unit suite).
//
// Assumptions (no threshold exists yet): "most of the suite" is checked with a change that reaches 9 of
// the 10 test files of the project (any threshold up to 90% holds), "a narrow selection" with one of 10.
// A run asks for the whole suite through a workflow input whose values include `full` (as feature.yaml's
// `suite_scope`), in each of the four development workflows.
require('../../domains/run').useRunComposition();
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const yaml = require('js-yaml');
const suiteStep = require('../../engine/suite-step');
const machineActions = require('../../engine/machine-actions');
const { WorkflowRun, loadWorkflow } = require('../../engine/workflow');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');

const emptyConfig = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gitcfg-521-')), 'config');
fs.writeFileSync(emptyConfig, '');
process.env.GIT_CONFIG_GLOBAL = emptyConfig;
process.env.GIT_CONFIG_NOSYSTEM = '1';

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();

const tmp = (t, prefix = 'suite-521-') => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
};

// the machine-wide locks folder in a temp folder (a whole-suite round takes the suite slot there)
function machineFolder(t) {
  const root = tmp(t, 'suite-521-machine-');
  const saved = {};
  for (const k of ['TEMP', 'TMP', 'TMPDIR', 'CRAFTORIO_LOCKS_DIR']) saved[k] = process.env[k];
  process.env.TEMP = root;
  process.env.TMP = root;
  process.env.TMPDIR = root;
  process.env.CRAFTORIO_LOCKS_DIR = path.join(root, 'craftorio', 'locks');
  t.after(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
}

// A project with 10 test files: `reachX` of them require src/x.js, the others src/z.js. The run's
// branch then changes src/x.js (commit()).
// extra: more files of the base commit ({ path: text })
function repo(t, { reachX = 1, extra = {} } = {}) {
  const dir = tmp(t, 'suite-521-repo-');
  const write = (f, text) => { fs.mkdirSync(path.join(dir, path.dirname(f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };
  write('package.json', JSON.stringify({ name: 'p', scripts: { test: 'node --test' } }));
  for (const [f, text] of Object.entries(extra)) write(f, text);
  write('src/x.js', 'module.exports = 1;\n');
  write('src/z.js', 'module.exports = 1;\n');
  for (let i = 0; i < 10; i++) write(`test/t${i}.test.js`, `require('../src/${i < reachX ? 'x' : 'z'}');\n`);
  git(dir, 'init', '-q');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'checkout', '-q', '-b', 'run-branch');
  return {
    dir,
    commit: (f, text) => { write(f, text); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', `change ${f}`); },
    remove: (f) => { git(dir, 'rm', '-q', f); git(dir, 'commit', '-q', '-m', `remove ${f}`); },
  };
}

const TEST_PATH = /test\/[\w./-]+\.test\.js/g;

// The stubbed suite command: a whole run (no file on the command, no list) runs WHOLE_TESTS tests, a
// focused run one test per file it selects; every test passes. Each call is recorded with the files it
// ran (null: the whole suite).
const WHOLE_TESTS = 1000;
function fakeSuite() {
  const calls = [];
  const run = async ({ command, env, logFile }) => {
    const listFile = env?.CRAFTORIO_TEST_FILES;
    const listed = listFile ? fs.readFileSync(path.resolve(listFile), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : [];
    const named = String(command).match(TEST_PATH) || [];
    const files = listed.length || named.length ? [...new Set([...listed, ...named])].sort() : null;
    calls.push({ command, files });
    const total = files ? files.length : WHOLE_TESTS;
    if (logFile) fs.appendFileSync(logFile, `ℹ tests ${total}\nℹ pass ${total}\nℹ fail 0\n`);
    return { code: 0, timedOut: false, error: null };
  };
  return { run, calls, wholeRuns: () => calls.filter((c) => c.files === null).length };
}

// machine: fields that replace the real machine's (e.g. a selection that throws)
function engineRun(t, worktree, step, { machine = {} } = {}) {
  const runDir = path.join(tmp(t, 'suite-521-run-'), 'runs', 'run-521');
  fs.mkdirSync(runDir, { recursive: true });
  const suite = fakeSuite();
  const state = Object.create(WorkflowRun.prototype);
  Object.assign(state, {
    mock: false,
    mockSequences: {},
    machine: {
      ...machineActions.real(),
      simulated: false,
      runSuite: (opts) => suiteStep.runSuite({ ...opts, run: suite.run }),
      noteFailingOnMain: () => {},
      confirmedOnMain: () => [],
      ...machine,
    },
    runDir,
    runId: 'run-521',
    worktree: { repo: worktree, base: 'main' },
    ctx: { worktree_dir: worktree, steps: {} },
    abort: new AbortController(),
    preexisting: [],
    suiteRuns: { engine: 0 },
    suiteFailedFiles: [],
    fullSuitePassed: false,
    watchMemory: () => ({ stop() {} }),
    emitEvent: () => {},
  });
  const outputs = [];
  const round = async () => {
    const visits = outputs.length + 1;
    const out = await state.suiteRound(step, { visits, outputs: [...outputs] }, { execution: visits, reruns: 0, stopped: [] });
    outputs.push(out);
    return out;
  };
  return { suite, runDir, round };
}

const suiteStepOf = (scope) => ({ id: 'suite', type: 'suite', command: 'npm test', scope, base_check: false });
const fullLogs = (runDir) => {
  try { return fs.readdirSync(path.join(runDir, 'logs')).filter((f) => /^suite-.*-full\.log$/.test(f)); } catch { return []; }
};
const shape = (suite) => JSON.stringify(suite.calls.map((c) => (c.files ? c.files : 'whole')));

// ---- the selected round is the gate ------------------------------------------------------------------

for (const scope of ['affected', 'module']) {
  test(`#521 scope ${scope}: a green narrow selection is the run's gate, with no whole-suite round, round after round`, async (t) => {
    machineFolder(t);
    const r = repo(t, { reachX: 1 });
    r.commit('src/x.js', 'module.exports = 2;\n');
    const { suite, runDir, round } = engineRun(t, r.dir, suiteStepOf(scope));

    const one = await round();
    assert.equal(one.status, 'pass', one.message);
    assert.equal(one.scope, 'files', `the round's result is the selected files: ${shape(suite)}`);
    assert.equal(suite.wholeRuns(), 0, `no whole suite after the selected files pass: ${shape(suite)}`);
    assert.deepEqual(suite.calls.map((c) => c.files), [['test/t0.test.js']], 'one command, the selected file');

    // a later round (another change, narrow too) stands on its selection as well
    r.commit('src/x.js', 'module.exports = 3;\n');
    const two = await round();
    assert.equal(two.status, 'pass', two.message);
    assert.equal(two.scope, 'files');
    assert.equal(suite.wholeRuns(), 0, `still no whole suite in the run: ${shape(suite)}`);
    assert.deepEqual(fullLogs(runDir), [], 'no suite-*-full.log in the run');
  });
}

// ---- when the whole suite still runs in a run --------------------------------------------------------

for (const scope of ['affected', 'module']) {
  test(`#521 scope ${scope}: a selection that reaches most of the suite runs the whole suite, and says why`, async (t) => {
    machineFolder(t);
    const r = repo(t, { reachX: 9 });
    r.commit('src/x.js', 'module.exports = 2;\n');
    const { suite, round } = engineRun(t, r.dir, suiteStepOf(scope));

    const one = await round();
    assert.equal(one.status, 'pass', one.message);
    assert.equal(suite.wholeRuns(), 1, `the whole suite runs once: ${shape(suite)}`);
    assert.notEqual(one.scope, 'files', 'the round\'s result is the whole suite');
    const said = `${one.selection?.why || ''}\n${one.message || ''}\n${suiteStep.suiteMessage(one)}`;
    assert.match(said, /whole suite/i, `the output says the whole suite runs: ${said}`);
  });
}

test('#521 a selection that cannot be computed runs the whole suite', async (t) => {
  machineFolder(t);
  const r = repo(t, { reachX: 1 });
  r.commit('src/x.js', 'module.exports = 2;\n');
  const broken = () => { throw new Error('git diff failed'); };
  const { suite, round } = engineRun(t, r.dir, suiteStepOf('affected'), { machine: { affectedTests: broken } });

  const one = await round();
  assert.equal(one.status, 'pass', one.message);
  assert.equal(suite.wholeRuns(), 1, `the whole suite runs: ${shape(suite)}`);
  assert.notEqual(one.scope, 'files');
});

test('#521 a run that asks for the whole suite (scope full) runs every test', async (t) => {
  machineFolder(t);
  const r = repo(t, { reachX: 1 });
  r.commit('src/x.js', 'module.exports = 2;\n');
  const { suite, round } = engineRun(t, r.dir, suiteStepOf('full'));

  const one = await round();
  assert.equal(one.status, 'pass', one.message);
  assert.equal(suite.wholeRuns(), 1, `the whole suite runs: ${shape(suite)}`);
  assert.equal(one.passed, WHOLE_TESTS);
});

// ---- #571: say what was not run; the round that lets the run merge is a whole one --------------------

for (const scope of ['affected', 'module']) {
  test(`#571 scope ${scope}: a selected round says how many of the suite's test files it ran (1 of 10), not just "passed"`, async (t) => {
    machineFolder(t);
    const r = repo(t, { reachX: 1 });
    r.commit('src/x.js', 'module.exports = 2;\n');
    const { round } = engineRun(t, r.dir, suiteStepOf(scope));

    const one = await round();
    assert.equal(one.status, 'pass', one.message);
    assert.equal(one.scope, 'files');
    const said = `${one.message || ''}\n${suiteStep.suiteMessage(one)}\n${suiteStep.suiteScope(one)}`;
    assert.match(said, /\b1 of (the )?10 test files\b/, `the round says what it left out: ${said}`);
  });
}

test('#571 scope full: after a red whole round, the round that passes (and lets the run merge) ran the whole suite', async (t) => {
  machineFolder(t);
  const r = repo(t, { reachX: 1 });
  r.commit('src/x.js', 'module.exports = 2;\n');
  // every command fails one test of test/t0.test.js until the fix, then every one passes
  const calls = [];
  let fixed = false;
  const run = async ({ command, env, logFile }) => {
    const listFile = env?.CRAFTORIO_TEST_FILES;
    const listed = listFile ? fs.readFileSync(path.resolve(listFile), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : [];
    const named = String(command).match(TEST_PATH) || [];
    const files = listed.length || named.length ? [...new Set([...listed, ...named])].sort() : null;
    calls.push({ command, files });
    const total = files ? files.length : WHOLE_TESTS;
    const failing = !fixed && (!files || files.includes('test/t0.test.js'));
    if (logFile) {
      fs.appendFileSync(logFile, failing
        ? `not ok 1 - t0 breaks\n  ---\n  location: 'test/t0.test.js:1:1'\n  error: 'expected 1'\n  ...\nℹ tests ${total}\nℹ pass ${total - 1}\nℹ fail 1\n`
        : `ℹ tests ${total}\nℹ pass ${total}\nℹ fail 0\n`);
    }
    return { code: failing ? 1 : 0, timedOut: false, error: null };
  };
  const { round } = engineRun(t, r.dir, suiteStepOf('full'), { machine: { runSuite: (opts) => suiteStep.runSuite({ ...opts, run }) } });

  const one = await round();
  assert.equal(one.status, 'fail', one.message);
  r.commit('src/x.js', 'module.exports = 3;\n'); // the fix
  fixed = true;
  const before = calls.length;
  const two = await round();
  assert.equal(two.status, 'pass', two.message);
  assert.notEqual(two.scope, 'files', 'the passing round\'s result is the whole suite');
  const roundTwo = calls.slice(before);
  assert.equal(roundTwo.length >= 1, true);
  assert.equal(roundTwo.at(-1).files, null, `the last command of the passing round is the whole suite: ${JSON.stringify(roundTwo.map((c) => c.files || 'whole'))}`);
});

// ---- an empty selection: nothing to run, or a change the selection missed ----------------------------

// src/orphan.js: code no test file reads
const ORPHAN = { 'src/orphan.js': 'module.exports = 1;\n' };

test('#521 changed code that no test file reaches is not a gate: the whole suite runs, and says why', async (t) => {
  machineFolder(t);
  const r = repo(t, { extra: ORPHAN });
  r.commit('src/orphan.js', 'module.exports = 2;\n');
  const { suite, round } = engineRun(t, r.dir, suiteStepOf('module'));

  const one = await round();
  assert.equal(one.status, 'pass', one.message);
  assert.equal(suite.wholeRuns(), 1, `the whole suite runs: ${shape(suite)}`);
  assert.notEqual(one.scope, 'files');
  const said = `${one.selection?.why || ''}\n${suiteStep.suiteMessage(one)}`;
  assert.match(said, /whole suite/i, `the output says the whole suite runs: ${said}`);
  assert.match(said, /src\/orphan\.js/, `the output names the changed file: ${said}`);
});

test('#521 changed code that no test file reaches runs the whole suite even when the project has repository guards', async (t) => {
  machineFolder(t);
  const r = repo(t, { extra: { ...ORPHAN, 'test/guard.test.js': "require('node:test');\n", 'test/guards.json': JSON.stringify(['test/guard.test.js']) } });
  r.commit('src/orphan.js', 'module.exports = 2;\n');
  const { suite, round } = engineRun(t, r.dir, suiteStepOf('module'));

  const one = await round();
  assert.equal(one.status, 'pass', one.message);
  assert.equal(suite.wholeRuns(), 1, `the guards alone do not stand for the change: ${shape(suite)}`);
  assert.notEqual(one.scope, 'files');
});

test('#521 a change of docs and images only runs no whole suite', async (t) => {
  machineFolder(t);
  const r = repo(t, { extra: { 'docs/guide.md': '# Guide\n', 'README.md': '# p\n' } });
  r.commit('docs/guide.md', '# Guide\n\nMore.\n');
  r.commit('docs/shot.png', 'not really a png');
  r.commit('README.md', '# p\n\nMore.\n');
  const { suite, round } = engineRun(t, r.dir, suiteStepOf('module'));

  const one = await round();
  assert.equal(one.status, 'pass', one.message);
  assert.equal(suite.wholeRuns(), 0, `no whole suite for prose and images: ${shape(suite)}`);
  assert.equal(one.scope, 'files');
});

// #578: a suite step that routes `not_run`, as the development workflows' do (else the engine gives it as blocked)
const routingNotRun = (scope) => ({ ...suiteStepOf(scope), transitions: [{ when: "output.status == 'not_run'", goto: 'test_failed' }] });

test('#521 #578 a run that only deletes a test file runs no whole suite, and is not a pass: nothing was tested', async (t) => {
  machineFolder(t);
  const r = repo(t);
  r.remove('test/t9.test.js');
  const { suite, round } = engineRun(t, r.dir, routingNotRun('module'));

  const one = await round();
  assert.equal(one.status, 'not_run', one.message);
  assert.equal(suite.wholeRuns(), 0, `no whole suite for a deleted test file: ${shape(suite)}`);
});

// a .txt that is no prose: the project's dependencies, its build
for (const file of ['requirements.txt', 'CMakeLists.txt']) {
  test(`#578 a change of ${file} alone never passes with nothing tested: the whole suite runs, or the round is not_run`, async (t) => {
    machineFolder(t);
    const r = repo(t, { extra: { [file]: 'before\n' } });
    r.commit(file, 'after\n');
    const { suite, round } = engineRun(t, r.dir, routingNotRun('module'));

    const one = await round();
    assert.equal(one.status, suite.calls.length ? 'pass' : 'not_run', `${shape(suite)}: ${one.message}`);
  });
}

// ---- a move refactor -----------------------------------------------------------------------------------

test('#521 a move refactor\'s suite step (same_test_files set) runs the whole suite even with scope module', async (t) => {
  machineFolder(t);
  const r = repo(t, { reachX: 1 });
  r.commit('src/x.js', 'module.exports = 2;\n');
  const step = { ...suiteStepOf('module'), same_test_files: 'true' };
  const { suite, round } = engineRun(t, r.dir, step);

  const one = await round();
  assert.equal(one.status, 'pass', one.message);
  assert.equal(suite.wholeRuns(), 1, `the moved test files are collected by the runner's own discovery: ${shape(suite)}`);
  assert.notEqual(one.scope, 'files');
});

test('#521 a suite step whose same_test_files renders empty keeps its selected gate', async (t) => {
  machineFolder(t);
  const r = repo(t, { reachX: 1 });
  r.commit('src/x.js', 'module.exports = 2;\n');
  const step = { ...suiteStepOf('module'), same_test_files: '{{ inputs.same_test_files }}' };
  const { suite, round } = engineRun(t, r.dir, step);

  const one = await round();
  assert.equal(one.status, 'pass', one.message);
  assert.equal(suite.wholeRuns(), 0, `not a move refactor: ${shape(suite)}`);
  assert.equal(one.scope, 'files');
});

// ---- the workflows -----------------------------------------------------------------------------------

// the scope a run gets by default: the step's own, or the default of the input it names
function defaultScope(wf, step) {
  // #614: a run whose tests are left to its pull request has a scope of its own; by default the input decides
  const m = /^\{\{\s*(?:'changed' if inputs\.tests_where == 'ci' else )?inputs\.(\w+)\s*\}\}$/.exec(String(step.scope || '').trim());
  if (!m) return { scope: step.scope, input: null };
  const input = wf.inputs?.[m[1]] || null;
  return { scope: input?.default, input };
}

for (const name of ['feature', 'fix', 'refactor', 'chore']) {
  test(`#521 #571 ${name}.yaml: the run's suite step runs the whole suite by default, and a project can select its tests`, () => {
    const wf = loadWorkflow(path.join(REPO_ROOT, 'workflows', `${name}.yaml`));
    const suite = wf.steps.find((s) => s.id === 'suite');
    assert.equal(Boolean(suite), true, `${name}.yaml has a suite step`);
    assert.equal(suite.type, 'suite');
    const { scope, input } = defaultScope(wf, suite);
    // #571: the whole suite by default; selecting (module, affected) is an option a project turns on
    assert.equal(scope, 'full', `${name}.yaml's suite scope by default: ${scope} (raw ${suite.scope})`);
    for (const v of ['module', 'affected']) assert.equal(Array.isArray(input?.enum) && input.enum.includes(v), true, `${name}.yaml keeps ${v} as an option: ${JSON.stringify(input?.enum)}`);
    assert.equal(Boolean(input), true, `${name}.yaml's suite scope comes from an input (raw ${suite.scope})`);
    assert.equal(Array.isArray(input.enum) && input.enum.includes('full'), true, `the input offers the whole suite: ${JSON.stringify(input.enum)}`);
  });
}

test('#521 the release workflow keeps the whole unit suite', () => {
  const wf = loadWorkflow(path.join(REPO_ROOT, 'workflows', 'release.yaml'));
  const unit = wf.steps.find((s) => s.id === 'unit');
  assert.equal(unit.type, 'suite');
  assert.equal(unit.scope === undefined || unit.scope === 'full', true, `release unit scope: ${unit.scope}`);
  assert.equal(unit.files, undefined, 'no file list');
});

// ---- the nightly whole suite (the safety net) --------------------------------------------------------

function githubWorkflows() {
  const dir = path.join(REPO_ROOT, '.github', 'workflows');
  return fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).map((f) => ({ file: f, doc: yaml.load(fs.readFileSync(path.join(dir, f), 'utf8')) || {} }));
}
const scheduled = (doc) => Boolean(doc.on?.schedule || doc[true]?.schedule);
const stepsOf = (doc) => Object.values(doc.jobs || {}).flatMap((j) => j.steps || []);
// `npm test` (or `npm run test`) with no file or filter after it: the whole unit suite
const runsWholeUnitSuite = (step) => /\bnpm (run )?test(?![:\w-])(?!\s+--\s)/.test(String(step.run || ''));

test('#521 a scheduled (nightly) job runs the whole unit suite on main and opens or updates an issue when it fails', () => {
  const nightly = githubWorkflows().filter(({ doc }) => scheduled(doc) && stepsOf(doc).some(runsWholeUnitSuite));
  assert.equal(nightly.length >= 1, true, `a scheduled workflow runs npm test: ${githubWorkflows().filter(({ doc }) => scheduled(doc)).map((w) => w.file).join(', ')}`);
  const { file, doc } = nightly[0];
  const onFailure = stepsOf(doc).filter((s) => /failure\(\)/.test(String(s.if || '')));
  const issueStep = onFailure.find((s) => /gh issue (create|comment)/.test(String(s.run || '')));
  assert.equal(Boolean(issueStep), true, `${file}: a step on failure opens or comments on an issue`);
  assert.match(String(issueStep.run), /gh issue create/, `${file}: it can open a new issue`);
  const perms = JSON.stringify(doc.permissions || {}) + JSON.stringify(Object.values(doc.jobs || {}).map((j) => j.permissions || {}));
  assert.match(perms, /"issues":"write"/, `${file}: the job may write issues`);
});
