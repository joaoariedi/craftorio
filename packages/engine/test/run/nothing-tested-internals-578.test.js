// #578 (internal details, next to the acceptance tests suite-no-test-ran-578 and no-unchecked-landing-578): the
// outputs where one runner found nothing and another ran tests, the reason a step that does not route `not_run`
// gets, the empty selection after an earlier round, the build file names, the gates and routes the workflows added.
require('../../domains/run').useRunComposition();
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { buildChange, codeChange, e2eDue, isBuildFile, isDocFile } = require('../../engine/e2e-wide');
const { methods } = require('../../engine/run/affected-round');
const { parseCounts, ranNoTest } = require('../../engine/suite-counts');
const { noTestRan, routedStatus } = require('../../engine/suite-no-command');
const { runSuite } = require('../../engine/suite-step');
const { WorkflowRun, evalExpr, loadWorkflow, render } = require('../../engine/workflow');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const tmp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nothing-578-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
};

// ---- the counts ----------------------------------------------------------------------------------------

const RAN = {
  'Jest workspaces, the first one empty': 'Tests:       0 total\n\nTests:       5 passed, 5 total\n',
  'an empty node:test, then mocha': 'ℹ pass 0\nℹ fail 0\n\n  3 passing (4ms)\n',
  'Gradle, one project with no test source': '> Task :app:test NO-SOURCE\n> Task :lib:test\n\nBUILD SUCCESSFUL in 1s\n',
  'Maven, one module with no test': '[INFO] No tests to run.\n[INFO] Tests run: 4, Failures: 0, Errors: 0, Skipped: 0\n',
  'Go, cached packages': '?   \tx/cmd\t[no test files]\nok  \tx/api\t(cached)\n',
  'a build log that only compiles tests': '> Task :compileTestJava NO-SOURCE\nBUILD SUCCESSFUL in 1s\n',
};
for (const [name, text] of Object.entries(RAN)) {
  test(`#578 ${name}: not read as "no test ran"`, () => assert.equal(ranNoTest(text, 0), false));
}

test('#578 a red round is never "no test ran", whatever its counts: only pytest has a code for it', () => {
  assert.equal(ranNoTest('ℹ pass 0\nℹ fail 0\nℹ cancelled 2\n', 1), false);
  assert.equal(ranNoTest('0 examples, 0 failures, 1 error occurred outside of examples\n', 1), false);
  // a wrong path: pytest says the same line and ends with code 4
  assert.equal(ranNoTest('============ no tests ran in 0.00s ============\nERROR: file or directory not found: x\n', 4), false);
  assert.equal(ranNoTest('============ no tests ran in 0.00s ============\n', 5), true);
});

test('#578 Go without -v prints its failed tests only: not counted', () => {
  assert.deepEqual(parseCounts('--- FAIL: TestSub (0.00s)\nFAIL\tx/calc\t0.003s\n'), { passed: null, failed: null });
});

test('#578 Go -v: a subtest is not counted apart from its test', () => {
  assert.deepEqual(parseCounts('=== RUN   TestA\n=== RUN   TestA/one\n--- PASS: TestA (0.00s)\n    --- PASS: TestA/one (0.00s)\n'), { passed: 1, failed: 0 });
});

const RAN_NONE = {
  'dotnet test with no test in the assembly': ['No test is available in /work/Api.Tests.dll. Make sure that test discoverer & executors are registered.\n', 0],
  'unittest before Python 3.12 (code 0)': ['\n----------------------------------------------------------------------\nRan 0 tests in 0.000s\n\nOK\n', 0],
  'unittest (code 5)': ['\n----------------------------------------------------------------------\nRan 0 tests in 0.000s\n\nNO TESTS RAN\n', 5],
  'pytest with every test deselected': ['============ 4 deselected in 0.02s ============\n', 5],
  'pytest with every test skipped': ['============ 3 skipped in 0.02s ============\n', 0],
  'PHPUnit with every test skipped': ['OK, but some tests were skipped!\nTests: 3, Assertions: 0, Skipped: 3.\n', 0],
  'Maven with no test': ['[INFO] No tests to run.\n[INFO] BUILD SUCCESS\n', 0],
  'Go, one package with no file and one with no test': ['?   \tx/cmd\t[no test files]\nok  \tx/api\t0.002s [no tests to run]\n', 0],
  'Jest workspaces, all empty': ['Tests:       0 total\n\nTests:       0 total\n', 0],
};
for (const [name, [text, code]] of Object.entries(RAN_NONE)) {
  test(`#578 ${name}: no test ran`, () => assert.equal(ranNoTest(text, code), true));
}

test('#578 Go: one package that ran its tests is enough, next to one with no file and one with no test', () => {
  assert.equal(ranNoTest('?   \tx/cmd\t[no test files]\nok  \tx/api\t0.002s [no tests to run]\nok  \tx/store\t0.010s\n', 0), false);
});

const SUMS = {
  'PHPUnit, an incomplete test is neither passed nor failed': ['Tests: 6, Assertions: 9, Failures: 1, Incomplete: 2.\n', { passed: 3, failed: 1 }],
  'PHPUnit, errors only': ['ERRORS!\nTests: 4, Assertions: 2, Errors: 2.\n', { passed: 2, failed: 2 }],
  'Vitest, one summary per workspace': ['      Tests  7 passed (7)\n\n      Tests  2 failed | 1 passed | 1 skipped (4)\n', { passed: 8, failed: 2 }],
  'Vitest, every test failed': ['      Tests  3 failed (3)\n', { passed: 0, failed: 3 }],
  'mocha, one summary per workspace': ['\n  4 passing (9ms)\n\n  2 passing (1s)\n  1 failing\n', { passed: 6, failed: 1 }],
  'Gradle, two projects': ['3 tests completed, 1 failed\n\n5 tests completed, 2 failed, 1 skipped\n', { passed: 4, failed: 3 }],
  'RSpec, one example': ['1 example, 0 failures\n', { passed: 1, failed: 0 }],
  'Jest, one summary per workspace': ['Tests:       1 failed, 7 passed, 8 total\n\nTests:       2 passed, 2 total\n', { passed: 9, failed: 1 }],
};
for (const [name, [text, expected]] of Object.entries(SUMS)) {
  test(`#578 counts: ${name}`, () => assert.deepEqual(parseCounts(text), expected));
}

// one round of a project with Go in api/ and Node in web/ (no command given: each one's own, #575)
async function twoFolders(t, { go, node }) {
  const cwd = tmp(t);
  for (const [file, text] of [['api/go.mod', 'module x\n'], ['api/main_test.go', 'package main\n'], ['web/package.json', JSON.stringify({ scripts: { test: 'node --test' } })]]) {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), text);
  }
  const run = async ({ command, logFile }) => { fs.appendFileSync(logFile, /go test/.test(command) ? go : node); return { code: 0, timedOut: false, error: null }; };
  return runSuite({ command: '', cwd, runDir: tmp(t), round: 1, run });
}
const GO_NONE = '?   \tx/api\t[no test files]\n';
const NODE_NONE = 'ℹ pass 0\nℹ fail 0\n';

test('#578 two folders: the one whose tests nobody can count says so, the counted one does not', async (t) => {
  const out = await twoFolders(t, { go: 'ok  \tx/api\t0.01s\n', node: 'ℹ pass 3\nℹ fail 0\n' });
  assert.equal(out.status, 'pass');
  assert.match(out.message, /in api\/ passed \(tests not counted\)/);
  assert.match(out.message, /in web\/ passed(?! \(tests not counted\))/);
});

test('#578 two folders: one that ran no test is named in a round the other one passed', async (t) => {
  const out = await twoFolders(t, { go: GO_NONE, node: 'ℹ pass 3\nℹ fail 0\n' });
  assert.equal(out.status, 'pass');
  assert.match(out.message, /in api\/ ran no test/);
});

test('#578 two folders: no test in either is not_run', async (t) => {
  const out = await twoFolders(t, { go: GO_NONE, node: NODE_NONE });
  assert.equal(out.status, 'not_run');
  assert.doesNotMatch(out.message, /\bpassed\b/);
});

test('#578 the duration of a round that ran no test is not kept for the next timeouts', async (t) => {
  const history = { file: path.join(tmp(t), 'durations.json'), project: 'p' };
  const run = async ({ logFile }) => { fs.appendFileSync(logFile, '\n  0 passing (1ms)\n'); return { code: 0, timedOut: false, error: null }; };
  const out = await runSuite({ command: 'npx mocha', cwd: tmp(t), runDir: tmp(t), round: 1, run, history });
  assert.equal(out.status, 'not_run');
  assert.equal(fs.existsSync(history.file), false);
});

test('#578 a step that does not route not_run is blocked with the round\'s own reason, not "set test_command"', () => {
  const out = routedStatus({ ...noTestRan('npx jest'), message: '' }, { transitions: [{ when: "output.status == 'pass'" }] });
  assert.equal(out.status, 'blocked');
  assert.match(out.message, /no test ran: `npx jest`/);
  assert.doesNotMatch(out.message, /test_command/);
});

// a green check's round on `listed`, with the real runSuite and a command that prints `text` and ends with code 0
async function greenCheck(t, { listed, written = [], text = '', runs = 1 }) {
  const cwd = tmp(t);
  const runDir = tmp(t);
  for (const f of written) fs.writeFileSync(path.join(cwd, f), '');
  const run = Object.assign(Object.create(WorkflowRun.prototype), {
    ctx: { worktree_dir: cwd }, abort: new AbortController(), machine: { existingFiles: (dir, files) => files.filter((f) => fs.existsSync(path.join(dir, f))) },
  });
  const child = async ({ logFile }) => { fs.appendFileSync(logFile, text); return { code: 0, timedOut: false, error: null }; };
  const once = ({ files, selection, logName }) => runSuite({ command: 'npx mocha', cwd, runDir, round: 1, run: child, files, selection, logName });
  const step = { id: 'green', files: listed, expect: 'green', runs, transitions: [{ when: "output.status == 'pass'" }] };
  return routedStatus(await run.listedFilesRound(step, { visits: 1 }, once, 'pass'), step);
}

for (const runs of [1, 3]) {
  test(`#578 a green check (${runs} run(s)) whose only listed file is missing fails, for the test writer to write it`, async (t) => {
    const out = await greenCheck(t, { listed: ['a.test.js'], runs });
    assert.equal(out.status, 'fail');
    assert.match(out.message, /not in the worktree: a\.test\.js\. Write and commit them/);
  });

  test(`#578 a green check (${runs} run(s)) whose file holds no test the command runs fails, naming it`, async (t) => {
    const out = await greenCheck(t, { listed: ['a.test.js'], written: ['a.test.js'], text: '\n  0 passing (1ms)\n', runs });
    assert.equal(out.status, 'fail');
    assert.match(out.message, /no test ran.*a\.test\.js/);
  });
}

test('#578 a green check whose tests ran still passes', async (t) => {
  assert.equal((await greenCheck(t, { listed: ['a.test.js'], written: ['a.test.js'], text: '\n  2 passing (1ms)\n' })).status, 'pass');
});

// ---- an empty selection --------------------------------------------------------------------------------

// selectedRound of a run whose earlier rounds gave `outputs`; the files round it falls back to is `ran`
async function emptyRound(t, { changed = [], outputs = [], whole = null, red = null }) {
  const run = { ctx: { worktree_dir: tmp(t) } };
  fs.writeFileSync(path.join(run.ctx.worktree_dir, 'helper.js'), '');
  const selection = { mode: 'affected', files: [], changed, why: 'no test file reaches them' };
  return methods.selectedRound.call(run, { visits: 2, outputs }, async () => ({ status: 'not_run' }), selection, whole, red);
}

test('#578 an empty selection passes when a whole suite passed and nothing changed since', async (t) => {
  const out = await emptyRound(t, { whole: { round: 1, commit: 'a' }, outputs: [{ round: 1, status: 'pass', failures: [] }] });
  assert.equal(out.status, 'pass');
  assert.match(out.message, /round 1/);
});

test('#578 an empty selection is no pass when a failure of the earlier round is still there', async (t) => {
  const outputs = [{ round: 1, status: 'fail', failures: [{ test: 'x', file: 'helper.js' }] }];
  assert.equal((await emptyRound(t, { red: { round: 1, commit: 'a' }, outputs })).status, 'not_run');
});

test('#578 an empty selection passes when the only file that failed earlier was deleted: the others passed there', async (t) => {
  const outputs = [{ round: 1, status: 'fail', failures: [{ test: 'x', file: 'test/gone.test.js' }] }];
  assert.equal((await emptyRound(t, { red: { round: 1, commit: 'a' }, outputs, changed: ['test/gone.test.js'] })).status, 'pass');
});

test('#578 an empty selection is no pass after an earlier round that ran nothing, or a failure with no file', async (t) => {
  for (const status of ['not_run', 'blocked']) {
    assert.equal((await emptyRound(t, { whole: { round: 1, commit: 'a' }, outputs: [{ round: 1, status, failures: [] }] })).status, 'not_run', status);
  }
  assert.equal((await emptyRound(t, { red: { round: 1, commit: 'a' }, outputs: [{ round: 1, status: 'fail', failures: [{ test: 'x', file: null }] }] })).status, 'not_run');
});

test('#578 an empty selection with nothing changed and no earlier round is no pass', async (t) => {
  assert.equal((await emptyRound(t, {})).status, 'not_run');
  assert.equal((await emptyRound(t, { changed: ['test/gone.test.js'] })).status, 'not_run');
});

// ---- build files -----------------------------------------------------------------------------------------

test('#578 build files and dependency lists are told from code and documents by name', () => {
  for (const f of ['package.json', 'apps/web/package.json', 'yarn.lock', 'requirements-dev.txt', 'requirements/base.txt', 'api/Api.csproj', 'CMakeLists.txt', 'tsconfig.build.json', 'vite.config.ts', 'build.gradle.kts', 'Cargo.lock', 'Cargo.toml', 'go.mod', 'pom.xml', 'Makefile', 'GNUmakefile']) assert.equal(isBuildFile(f), true, f);
  for (const f of ['src/app.js', 'README.md', 'notes.txt', 'docs/requirements.md', 'src/package.js', 'LICENSE']) assert.equal(isBuildFile(f), false, f);
  assert.equal(isDocFile('requirements.txt'), false);
  assert.equal(isDocFile('notes.txt'), true);
  // in doubt (no folder to read): the full path
  assert.equal(buildChange('', 'main'), true);
  assert.equal(codeChange('', 'main'), true);
});

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });

// a repository whose branch `work` adds `file` to its base `main`
function branchAdding(t, file) {
  const dir = tmp(t);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'base');
  git(dir, 'switch', '-q', '-c', 'work');
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), 'x\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'change');
  return dir;
}

// file: whether the branch changed code (so its E2E suite is due), and whether it changed a build file
for (const [file, code, build] of [
  ['requirements.txt', true, true],
  ['requirements/base.txt', true, true],
  ['CMakeLists.txt', true, true],
  ['src/app.js', true, false],
  ['docs/guide.md', false, false],
  ['notes.txt', false, false],
]) {
  test(`#578 a branch that changes only ${file}: ${code ? 'code' : 'documents only'}, ${build ? 'a' : 'no'} build file`, (t) => {
    const dir = branchAdding(t, file);
    assert.equal(codeChange(dir, 'main'), code);
    assert.equal(e2eDue({ e2e_tests: 'write_and_run', base_branch: 'main' }, dir), code);
    assert.equal(buildChange(dir, 'main'), build);
  });
}

test('#578 a diff git cannot give (no such base) counts as a change of code and of build files', (t) => {
  const dir = branchAdding(t, 'docs/guide.md');
  assert.equal(codeChange(dir, 'no-such-base'), true);
  assert.equal(buildChange(dir, 'no-such-base'), true);
});

test('#578 build_command: the given one, else the one the project\'s files say, else empty', (t) => {
  const dir = tmp(t);
  const of = (given) => render('{{ dir | build_command(given) }}', { dir, given });
  assert.equal(of(''), '');
  assert.equal(of('make all'), 'make all');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { build: 'tsc' } }));
  assert.equal(of(''), 'npm run build');
});

// ---- the workflows ---------------------------------------------------------------------------------------

const workflow = (name) => loadWorkflow(path.join(ROOT, 'workflows', `${name}.yaml`));
const taken = (wf, id, scope) => wf.steps.find((s) => s.id === id).transitions.find((tr) => evalExpr(tr.when, { inputs: {}, vars: {}, steps: {}, ...scope }));

test('#578 chore: a failed build goes back to the developer twice, then to the owner; a missing tool goes to the owner at once', () => {
  const wf = workflow('chore');
  const output = { status: 'fail', failure_kind: 'rules' };
  assert.equal(taken(wf, 'build', { output }).goto, 'develop');
  assert.equal(taken(wf, 'build', { output, vars: { build_returns: '1' } }).goto, 'develop');
  const last = taken(wf, 'build', { output, vars: { build_returns: '2' } });
  assert.equal([last.goto, last.set.tested].join(' '), 'verify_failed not green');
  assert.equal(taken(wf, 'build', { output: { status: 'fail', failure_kind: 'environment' } }).goto, 'verify_failed');
});

test('#578 chore: the developer is told why the build failed, and the owner too', () => {
  const wf = workflow('chore');
  const steps = { develop: { visits: 2, output: { branch: 'b' } }, build: { output: { status: 'fail', message: '`npm run build` exited with code 2' } } };
  for (const [id, key] of [['develop', 'prompt'], ['verify_failed', 'message']]) {
    assert.match(render(wf.steps.find((s) => s.id === id)[key], { steps, inputs: {}, vars: {}, previous_step: 'build' }), /exited with code 2/, id);
  }
});

test('#578 chore: with no build command the change goes on to the suite, and the run says it was not built', (t) => {
  const wf = workflow('chore');
  const tr = taken(wf, 'code_review', { output: { approved: true, findings: [] }, worktree_dir: tmp(t), inputs: { base_branch: 'main', build_command: '' } });
  assert.equal(tr.goto, 'suite');
  assert.equal(tr.set.built, 'no: no build command');
  assert.match(tr.message, /no build command/);
});

test('#578 chore: a blocking security finding still sends the change back', () => {
  const finding = { cwe: 'CWE-78', severity: 'critical', confidence: 'high', exploit: 'x', file: 'a.js', fix: 'y' };
  assert.equal(taken(workflow('chore'), 'code_review', { output: { approved: true, security_findings: [finding] } }).goto, 'develop');
});

test('#578 test.yaml: only your Approve lands the new tests when the whole suite ran no test; after a red one it is another round', () => {
  const wf = workflow('test');
  const at = (status) => taken(wf, 'tests_failed', { approved: true, steps: { suite: { output: { status } } } });
  assert.equal(at('not_run').merge, 'local');
  assert.equal([at('fail').goto, at('fail').merge].join(' '), 'write_tests ');
  const gate = wf.steps.find((s) => s.id === 'tests_failed');
  const scope = { inputs: {}, previous_step: 'suite', steps: { write_tests: { output: {} }, suite: { output: { kind: 'suite', status: 'not_run', reason: 'the project has no tests', message: 'The suite was not run: the project has no tests.' } } } };
  assert.match(render(gate.summary, scope), /the whole suite did not run/);
  assert.match(render(gate.message, scope), /Approve: merge the new tests/);
});

test('#578 test.yaml: a whole suite the new tests break goes back to the test writer, with its failures; one that could not run goes to you', () => {
  const wf = workflow('test');
  const output = { kind: 'suite', status: 'fail', round: 1, log: 'logs/suite-1.log', failures: [{ test: 'reads the shared port', file: 'test/port.test.js', error: 'EADDRINUSE' }], message: 'The suite failed.' };
  const tr = taken(wf, 'suite', { output });
  assert.equal([tr.goto, tr.on_exhausted].join(' '), 'write_tests tests_failed');
  assert.equal(taken(wf, 'suite', { output: { ...output, failure_kind: 'environment' } }).goto, 'tests_failed');
  assert.equal(taken(wf, 'suite', { output: { status: 'blocked' } }).goto, 'tests_failed');
  const prompt = render(wf.steps.find((s) => s.id === 'write_tests').prompt, { inputs: { e2e_tests: 'off' }, vars: {}, previous_step: 'suite', run_dir: '/run', steps: { write_tests: { visits: 2, output: {} }, suite: { output } } });
  assert.match(prompt, /whole suite fails with them/);
  assert.match(prompt, /reads the shared port/);
});

test('#578 style: after a suite that ran nothing, Approve merges and records why it was not tested; Reject fails the run', () => {
  const wf = workflow('style');
  const tested = (output) => {
    const scope = { approved: true, steps: { suite: { output } } };
    const tr = taken(wf, 'not_tested', scope);
    return [tr.merge, render(tr.set.tested, { inputs: {}, vars: {}, ...scope })].join(': ');
  };
  assert.equal(tested({ status: 'not_run' }), 'local: no tests');
  assert.equal(tested({ status: 'not_run', no_command: true }), 'local: no test command');
  const no = taken(wf, 'not_tested', { approved: false, rejected: true });
  assert.equal([no.goto, no.status, Boolean(no.merge)].join(' '), 'end failed false');
});

test('#578 chore: a conflict the developer could not resolve goes to you; the resolved ones are limited', () => {
  const wf = workflow('chore');
  for (const output of [{ resolved: false, blocked: true }, { resolved: true, blocked: true }, { resolved: false, blocked: false }]) {
    assert.equal(taken(wf, 'resolve_merge', { output }).goto, 'merge_blocked');
  }
  const tr = taken(wf, 'resolve_merge', { output: { resolved: true, blocked: false } });
  assert.equal([tr.goto, tr.max_visits, tr.on_exhausted].join(' '), 'suite 3 merge_blocked');
});

for (const [name, gate] of [['feature', 'test_failed'], ['chore', 'verify_failed']]) {
  test(`#578 ${name}: the gate says that no test ran, not that the project has none`, () => {
    const step = workflow(name).steps.find((s) => s.id === gate);
    const output = { kind: 'suite', ...noTestRan('npx jest'), message: 'Nothing was tested: no test ran.' };
    const scope = { inputs: {}, vars: {}, previous_step: 'suite', steps: { suite: { output } } };
    assert.match(render(step.message, scope), /Nothing was tested/);
    const texts = [step.summary, step.recommend, step.message, ...(step.choices || []).flatMap((c) => [c.help, c.help_key])];
    for (const text of texts) assert.doesNotMatch(render(String(text || ''), scope), /the project has no tests|_no_tests/i);
    assert.match(render(step.recommend, scope), /No test ran/);
    const keys = (step.choices || []).map((c) => render(String(c.help_key || ''), scope)).filter((k) => k.includes('continue'));
    assert.deepEqual(keys, name === 'feature' ? ['engine.test_failed_continue_help_none_ran'] : []);
  });
}

test('#578 pr_open: the PR says that no test ran, not that the project has none', () => {
  const step = workflow('feature').steps.find((s) => s.id === 'pr_open');
  const prompt = (output) => render(step.prompt, { inputs: {}, vars: { tested: 'no tests' }, steps: { suite: { output }, develop: { output: {} } } });
  assert.match(prompt({ ...noTestRan('npx jest'), message: 'Nothing was tested: x.' }), /Nothing was tested: x\. Say so in the PR\/MR body \("Not tested: no test ran"\)/);
  assert.match(prompt({ status: 'not_run' }), /Not tested: the project has no tests/);
});

// the engine hands a step that does not name `not_run` a `blocked` (routedStatus): a text or route reading it is dead
for (const file of fs.readdirSync(path.join(ROOT, 'workflows')).filter((f) => f.endsWith('.yaml'))) {
  test(`#578 ${file}: a suite step whose not_run the workflow reads keeps that status`, () => {
    const wf = workflow(file.replace(/\.yaml$/, ''));
    const read = new Set([...JSON.stringify(wf.steps).matchAll(/steps\.(\w+)\.output\.status == 'not_run'/g)].map((m) => m[1]));
    for (const step of (wf.steps || []).filter((s) => read.has(s.id))) assert.equal(routedStatus({ status: 'not_run', reason: 'x' }, step).status, 'not_run', step.id);
  });
}

test('#578 style: a formatter that changed nothing ends the run, with no suite, gate or merge', () => {
  const wf = workflow('style');
  const tr = taken(wf, 'format_proof', { output: { status: 'pass', files: [] } });
  assert.equal([tr.goto, tr.merge, tr.status].join(' '), 'end  ');
  assert.equal(taken(wf, 'format_proof', { output: { status: 'pass', files: ['a.js'] } }).goto, 'suite');
  assert.equal(taken(wf, 'format_proof', { output: { status: 'skipped', files: [] } }).goto, 'suite');
});
