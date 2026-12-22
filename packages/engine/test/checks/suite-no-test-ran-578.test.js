// #578 (acceptance tests written before the code): "passed" means that tests ran. A round whose command ends
// without running a test is `not_run`, never a pass; the counts of Go (-v), PHPUnit, Gradle, mocha, vitest and
// RSpec are read; a green round of a runner nobody can count says "not counted". (An empty selection of test
// files: engine-suite-step.test.js and run/suite-selected-gate-521.test.js.)
//
// Seams: runSuite (its child-process boundary `run` stubbed: nothing spawned), parseCounts, suiteMessage and
// suiteScope of engine/suite-step.js. The outputs are what each runner prints.
//
// Assumptions:
// - pytest ends with code 5 when it collected nothing: zero tests too, so `not_run`, not a failure;
// - Gradle prints counts only when a test fails ("12 tests completed, 1 failed, 2 skipped", skipped included
//   in the completed ones), so only that line is checked; `:test NO-SOURCE` is a build with no test;
// - a round where one package or workspace has no test and another ran some did run tests.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseCounts, runSuite, suiteMessage, suiteScope } = require('../../engine/suite-step');

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'suite-578-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

// one round of `command`, which prints `text` and ends with `code`
async function round(t, command, text, code = 0) {
  const run = async ({ logFile }) => {
    fs.appendFileSync(logFile, text);
    return { code, timedOut: false, error: null };
  };
  return runSuite({ command, cwd: tmp(t), runDir: tmp(t), round: 1, run });
}

const said = (out) => `${out.message}\n${suiteMessage(out)}\n${suiteScope(out)}`;

// ---- no test ran ---------------------------------------------------------------------------------------

const NO_TEST_RAN = [
  ['Go, no test file', 'go test ./...', '?   \texample.com/api\t[no test files]\n?   \texample.com/api/store\t[no test files]\n'],
  ['Go, test files with no test', 'go test ./...', 'testing: warning: no tests to run\nPASS\nok  \texample.com/api\t0.002s [no tests to run]\n'],
  ['Jest --passWithNoTests', 'npx jest --passWithNoTests', 'No tests found, exiting with code 0\n'],
  ['Vitest --passWithNoTests', 'npx vitest run --passWithNoTests', ' RUN  v2.1.8 /work/shop\n\nNo test files found, exiting with code 0\n'],
  ['node:test', 'node --test', 'ℹ tests 0\nℹ suites 0\nℹ pass 0\nℹ fail 0\nℹ cancelled 0\nℹ skipped 0\nℹ todo 0\nℹ duration_ms 4.1\n'],
  ['mocha', 'npx mocha', '\n\n  0 passing (1ms)\n\n'],
  ['PHPUnit', 'vendor/bin/phpunit', 'PHPUnit 10.5.2 by Sebastian Bergmann and contributors.\n\nNo tests executed!\n'],
  ['RSpec', 'bundle exec rspec', 'No examples found.\n\nFinished in 0.0003 seconds (files took 0.05 seconds to load)\n0 examples, 0 failures\n'],
  ['Gradle', './gradlew test', '> Task :compileTestJava NO-SOURCE\n> Task :test NO-SOURCE\n\nBUILD SUCCESSFUL in 1s\n1 actionable task: 1 executed\n'],
  ['cargo', 'cargo test', '\nrunning 0 tests\n\ntest result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s\n'],
  ['pytest (exit 5)', 'pytest', 'collected 0 items\n\n============================ no tests ran in 0.01s =============================\n', 5],
];

for (const [name, command, text, code] of NO_TEST_RAN) {
  test(`#578 ${name}: a command that ran no test is not_run, and says so`, async (t) => {
    const out = await round(t, command, text, code);
    assert.equal(out.status, 'not_run', out.message);
    assert.equal(out.failures.length, 0, 'nothing failed either');
    assert.match(out.message, /\bno tests?\b/i);
    assert.doesNotMatch(out.message, /\bpassed\b/i);
  });
}

// ---- some tests ran ------------------------------------------------------------------------------------

test('#578 Go: a package with no test file next to one whose tests pass is a pass', async (t) => {
  const out = await round(t, 'go test ./...', '?   \texample.com/api/cmd\t[no test files]\nok  \texample.com/api\t0.012s\n');
  assert.equal(out.status, 'pass', out.message);
});

test('#578 npm workspaces: a last workspace with no test does not hide the tests that ran before it', async (t) => {
  const out = await round(t, 'npm test --workspaces', 'ℹ tests 3\nℹ pass 3\nℹ fail 0\n\nℹ tests 0\nℹ pass 0\nℹ fail 0\n');
  assert.equal(out.status, 'pass', out.message);
});

// ---- the counts ----------------------------------------------------------------------------------------

const COUNTS = [
  ['Go -v', '=== RUN   TestAdd\n--- PASS: TestAdd (0.00s)\n=== RUN   TestSub\n    calc_test.go:12: got 1, want 2\n--- FAIL: TestSub (0.00s)\n=== RUN   TestMul\n--- PASS: TestMul (0.00s)\nFAIL\nFAIL\texample.com/calc\t0.003s\nFAIL\n', { passed: 2, failed: 1 }],
  ['PHPUnit, green', '.....                                                               5 / 5 (100%)\n\nTime: 00:00.012, Memory: 8.00 MB\n\nOK (5 tests, 12 assertions)\n', { passed: 5, failed: 0 }],
  ['PHPUnit, red', 'FAILURES!\nTests: 8, Assertions: 12, Errors: 1, Failures: 2, Skipped: 1.\n', { passed: 4, failed: 3 }],
  ['Gradle', '> Task :test FAILED\n\nCalcTest > subtracts() FAILED\n    org.opentest4j.AssertionFailedError at CalcTest.java:14\n\n12 tests completed, 1 failed, 2 skipped\n\nBUILD FAILED in 3s\n', { passed: 9, failed: 1 }],
  ['mocha', '\n  calc\n    ✔ adds\n\n  12 passing (34ms)\n  1 pending\n  2 failing\n\n  1) calc\n       subtracts:\n', { passed: 12, failed: 2 }],
  ['vitest', ' Test Files  1 failed | 2 passed (3)\n      Tests  1 failed | 7 passed (8)\n   Start at  10:00:00\n   Duration  412ms\n', { passed: 7, failed: 1 }],
  ['RSpec', 'Finished in 0.02 seconds (files took 0.1 seconds to load)\n8 examples, 2 failures, 1 pending\n', { passed: 5, failed: 2 }],
];

for (const [name, text, expected] of COUNTS) {
  test(`#578 the counts of ${name} are read`, () => {
    const { passed, failed } = parseCounts(text);
    assert.deepEqual({ passed, failed }, expected);
  });
}

test('#578 a green round of a runner whose counts are unknown passes and says they were not counted', async (t) => {
  const out = await round(t, 'make test', './run-tests.sh\nall good\n');
  assert.equal(out.status, 'pass', out.message);
  assert.equal(out.passed, null);
  assert.match(said(out), /not counted/i);
});

test('#578 a green round whose tests were counted never says "not counted"', async (t) => {
  const out = await round(t, 'npx mocha', '\n  12 passing (34ms)\n\n');
  assert.equal(out.status, 'pass', out.message);
  assert.equal(out.passed, 12);
  assert.doesNotMatch(said(out), /not counted/i);
});
