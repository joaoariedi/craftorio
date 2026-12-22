// @ts-check
// The passed / failed counts a test runner prints at the end of the suite step's output (suite-step.js):
// the agent reporter's JSON, node:test, TAP, Jest, pytest, cargo test, dotnet test, Maven Surefire,
// Playwright, and (#578) go test -v, PHPUnit, Gradle, mocha, Vitest, RSpec. parseCounts(text) →
// { passed, failed }, both null when no summary is recognized (countsNote: the round says "not counted").
// #578: ranNoTest(text, code) tells a command that ran no test from a green one: the round is `not_run`.
// #78: splitCancelled(text, failures) tells a cancelled test or file (node:test's pending-promise
// message, or a `fail 0` / `cancelled N` summary) apart from a red one (the base check files only these).

'use strict';

const { parseAgentReport } = require('./agent-test-report');
const { clean } = require('./output-lines');

// #82: runners that print one summary line per test binary / project / module, summed.
// Groups: p passed, f failed, e errors (they fail too), s skipped; n run (passed = n - f - e - s).
const SUMMED = [
  // cargo test: a "test result:" line per test binary and the doc-tests
  /^test result: (?:ok|FAILED)\. (?<p>\d+) passed; (?<f>\d+) failed;/gm,
  // dotnet test: a line per test project
  /^\s*(?:Passed|Failed)!\s+-\s+Failed:\s+(?<f>\d+),\s+Passed:\s+(?<p>\d+),/gm,
  // Maven Surefire: each module's total line, maybe with ", Flakes: N" (a class's line goes on
  // with "Time elapsed")
  /^(?:\[\w+\]\s+)?Tests run: (?<n>\d+), Failures: (?<f>\d+), Errors: (?<e>\d+), Skipped: (?<s>\d+)(?:, Flakes: \d+)?\s*$/gm,
  // #578 PHPUnit: "OK (5 tests, 12 assertions)", else "Tests: 8, Assertions: 12, Errors: 1, Failures: 2, Skipped: 1."
  [
    /^OK \((?<p>\d+) tests?, \d+ assertions?\)/gm,
    /^Tests: (?<n>\d+), Assertions: \d+(?=(?:.*, Errors: (?<e>\d+))?)(?=(?:.*, Failures: (?<f>\d+))?)(?=(?:.*, Skipped: (?<s>\d+))?)(?=(?:.*, Incomplete: (?<i>\d+))?)/gm,
  ],
  // #578 Gradle: only when a test fails, the skipped ones among the completed
  /^\s*(?<n>\d+) tests? completed(?:, (?<f>\d+) failed)?(?:, (?<s>\d+) skipped)?\s*$/gm,
  // #578 Vitest: "      Tests  1 failed | 7 passed (8)"
  /^\s*Tests\s+(?=\d+ (?:failed|passed|skipped|todo)\b)(?:(?<f>\d+) failed)?(?: \| )?(?:(?<p>\d+) passed)?.*\(\d+\)\s*$/gm,
  // #578 mocha: "  12 passing (34ms)", then "  2 failing"
  [
    /^\s*(?<p>\d+) passing(?: \([^)]*\))?\s*$/gm,
    /^\s*(?<f>\d+) failing\s*$/gm,
  ],
  // #578 RSpec: "8 examples, 2 failures, 1 pending"
  /^(?<n>\d+) examples?, (?<f>\d+) failures?(?:, (?<s>\d+) pending)?/gm,
];

// the sum of every line the expression (or one of them) matches in `text`, or null when none does
/** @param {string} text @param {RegExp | RegExp[]} res */
function summed(text, res) {
  const lines = [res].flat().flatMap((re) => [...text.matchAll(re)].map((m) => m.groups || {}));
  if (!lines.length) return null;
  let passed = 0;
  let failed = 0;
  for (const g of lines) {
    const f = Number(g.f || 0) + Number(g.e || 0);
    passed += g.n != null ? Number(g.n) - f - Number(g.s || 0) - Number(g.i || 0) : Number(g.p || 0);
    failed += f;
  }
  return { passed, failed };
}

const numbers = (text, re) => [...text.matchAll(re)].map((m) => Number(m[1]));

// the last passed / failed pair printed, or null
function lastPair(passes, fails) {
  return passes.length || fails.length ? { passed: passes.at(-1) ?? 0, failed: fails.at(-1) ?? 0 } : null;
}

// node:test: the last summary that ran a test (#578: npm workspaces print one each, the last one maybe empty)
function nodeCounts(t) {
  const passes = numbers(t, /^\s*(?:ℹ|#) pass (\d+)/gm);
  const fails = numbers(t, /^\s*(?:ℹ|#) fail (\d+)/gm);
  for (let i = 1; i <= Math.max(passes.length, fails.length); i++) {
    if (passes.at(-i) || fails.at(-i)) return { passed: passes.at(-i) ?? 0, failed: fails.at(-i) ?? 0 };
  }
  return lastPair(passes, fails);
}

// Jest's "Tests:       1 failed, 7 passed, 8 total", one per workspace, summed; never PHPUnit's "Tests: 8, Assertions: 12"
function jestCounts(t) {
  const lines = [...t.matchAll(/^Tests:\s+(?!\d+, Assertions:)(.*)$/gm)].map((m) => m[1]);
  const of = (word) => lines.reduce((n, l) => n + Number(l.match(new RegExp(`(\\d+) ${word}`))?.[1] || 0), 0);
  return lines.length ? { passed: of('passed'), failed: of('failed') } : null;
}

function pytestCounts(t) {
  const py = [...t.matchAll(/=+ (.*\b(?:passed|failed)\b.*) in [\d.]+s/g)].pop()?.[1];
  return py ? { passed: Number(py.match(/(\d+) passed/)?.[1] || 0), failed: Number(py.match(/(\d+) failed/)?.[1] || 0) } : null;
}

// #578 `go test -v`: its top-level results (a subtest's line is indented). Without -v Go prints the failed tests
// only, so nothing is counted
function goCounts(t) {
  if (!/^=== RUN\s/m.test(t)) return null;
  const results = [...t.matchAll(/^--- (PASS|FAIL): /gm)].map((m) => m[1]);
  return { passed: results.filter((r) => r === 'PASS').length, failed: results.filter((r) => r === 'FAIL').length };
}

// Playwright: "  1 failed" (then the failed tests' lines), "  2 passed (15.4s)"
const playwrightCounts = (t) => lastPair(numbers(t, /^\s*(\d+) passed(?: \([^)]*\))?\s*$/gm), numbers(t, /^\s*(\d+) failed\s*$/gm));

const READERS = [
  nodeCounts,
  jestCounts,
  pytestCounts,
  goCounts,
  ...SUMMED.map((res) => (t) => summed(t, res)),
  playwrightCounts,
];

const ranSome = (counts) => counts.passed > 0 || counts.failed > 0;

// The first runner's counts that show a test ran, else the first summary found (one command may run several
// runners, an empty one first)
function parseCounts(text) {
  const t = clean(text);
  const report = parseAgentReport(t);
  if (report) return { passed: report.passed ?? 0, failed: report.failed ?? 0 };
  let empty = null;
  for (const read of READERS) {
    const counts = read(t);
    if (counts && ranSome(counts)) return counts;
    empty ??= counts;
  }
  return empty || { passed: null, failed: null };
}

// #578: what a runner that found no test prints, when it prints no count
const NO_TEST_TEXTS = [
  // Jest and Vitest with --passWithNoTests
  /No tests? (?:files? )?found, exiting with code 0/,
  // PHPUnit
  /^No tests executed!/m,
  // Go: no test file in the package, or none of its tests selected
  /^\?\s+\S+\s+\[no test files\]/m,
  /^ok\s+\S+\s.*\[no tests to run\]/m,
  // Gradle: a test task with no test source
  /^> Task \S*:(?:test|\w*Test) NO-SOURCE\s*$/m,
  // Maven Surefire
  /^(?:\[\w+\]\s+)?No tests to run\.\s*$/m,
  // dotnet test
  /^\s*No test is available in /m,
  // pytest with every test skipped
  /^=+ \d+ skipped(?:, \d+ (?:deselected|warnings?))* in [\d.]+s/m,
];
// the same runners' sign, without a count, that another package or project did run its tests
const UNCOUNTED_RUN = [
  /^ok\s+\S+\s(?!.*\[no tests to run\])/m,
  /^> Task \S*:(?:test|\w*Test)(?: UP-TO-DATE| FROM-CACHE)?\s*$/m,
];
// pytest and unittest end with their own code when they collected nothing
const PYTHON_NO_TEST_CODE = 5;
const PYTHON_NO_TEST = /^(?:=+ )?no tests ran in [\d.]+s|^(?:=+ )?\d+ deselected(?:, \d+ warnings?)? in [\d.]+s|^Ran 0 tests in /m;

/**
 * #578: whether a command that ended with `code` ran no test at all: every count it printed is 0, or it says so.
 * An output nobody can read is not one (its tests are "not counted", countsNote).
 * @param {string} text @param {number | null} code
 */
function ranNoTest(text, code) {
  const t = clean(text);
  const counts = parseCounts(t);
  if (ranSome(counts)) return false;
  if (code === PYTHON_NO_TEST_CODE) return PYTHON_NO_TEST.test(t);
  if (code !== 0 || UNCOUNTED_RUN.some((re) => re.test(t))) return false;
  return counts.passed != null || NO_TEST_TEXTS.some((re) => re.test(t)) || PYTHON_NO_TEST.test(t);
}

/** #578: what a green round says when its runner's counts could not be read; '' when they were @param {any} output */
const countsNote = (output) => (output.status === 'pass' && output.passed == null && output.failed == null ? ' (tests not counted)' : '');

// #78: what a runner prints for a test or file it cancelled or never finished (not a red test)
const CANCELLED_ERRORS = [
  // node:test: the file's event loop ended (or the file was killed) with tests still pending
  /Promise resolution is still pending but the event loop has already resolved/,
  /test did not finish before its parent and was cancelled/,
];
const isCancelled = (failure) => CANCELLED_ERRORS.some((re) => re.test(String(failure?.error || '')));

// #78: the parsed failures (suite-step.js parseFailures) split into the red ones and the cancelled ones:
// a cancellation message, or every one of them when every node:test summary of the log says `fail 0`
// and one says `cancelled N` (a log with two summaries, one with real failures, keeps those red)
// → { failed, cancelled }
function splitCancelled(text, failures) {
  const t = clean(text);
  const all = (re) => [...t.matchAll(re)].map((m) => Number(m[1]));
  const nodeFails = all(/^\s*(?:ℹ|#) fail (\d+)/gm);
  const nodeCancelled = all(/^\s*(?:ℹ|#) cancelled (\d+)/gm);
  const allCancelled = nodeFails.length > 0 && nodeFails.every((n) => n === 0) && nodeCancelled.some((n) => n > 0);
  const failed = [];
  const cancelled = [];
  for (const f of failures || []) (allCancelled || isCancelled(f) ? cancelled : failed).push(f);
  return { failed, cancelled };
}

module.exports = {
  countsNote,
  isCancelled,
  parseCounts,
  ranNoTest,
  splitCancelled,
};
