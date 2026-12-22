// The `type: suite` step (#177): a step without an agent that runs the project's whole test suite
// once per round in the run's worktree, so no agent turn stays open (and no context fills up) while
// it runs. The command is the step's `command` (a template, e.g. "{{ inputs.test_command }}") or,
// when it renders empty, the ones the worktree's files give (test-commands.js: package.json's test
// script → `npm test`, go.mod → `go test ./...`, ...). #575: every one of them, the root's else each subfolder's,
// each run in its folder as one round (suite-commands.js; the joined default test_command too), one red making
// the round red, `commands` saying which ran; a typed command runs as it is. A Python round gets the checkout's
// .venv (python-deps.js) and, when only modules are missing, is `blocked` saying so. The whole output goes to
// <run_dir>/logs/suite-<round>.log; the failing tests are read from it (`parseFailures`, suite-failures.js:
// node:test spec and TAP, Jest, pytest, go test, cargo test, dotnet test, Maven) as { test, file, error }
// (the error's first lines). Failures the run already knows fail on the base too (`preexisting`, the test
// writer's pre-existing failures, #101) are reported apart and never fail the step.
// The step tells pre-existing failures apart by itself (#211): when tests fail, it runs only their
// test files in the base checkout (`base()`, the run's <run_id>-base worktree), same command filtered
// to those files (`filteredCommand`: npm/pnpm/yarn test or run <script>, pytest, node --test), log
// logs/suite-<round>-base.log. A test failing there too is pre-existing (`preexisting_failures` in the
// output: the engine adds them to the run's list and to the project's base-health store, #405); files
// the base does not have are the run's. The base's result per file is cached by base commit + file
// (<workspace>/cache/base-tests/<commit>.json), so the next round and other runs reuse it.
// cargo test (#109) names tests, not files: its failing tests run by name on the base
// (`checkCargoOnBase`, `cargo test --no-fail-fast -- <names>`), cached per commit + `cargo:<bin>::<name>`;
// every cargo round gets `--no-fail-fast` (`cargoNoFailFast`): a red binary never hides the others.
// A step with `base_check: false` (#260, release.yaml: its worktree is the base itself) gets no
// `base`: nothing is checked there, every failing test fails the step.
// The suite runs as from a shell (#210) with the allowlisted environment (#470, child-env.js plus the
// workflow's env.passthrough): `suiteEnv` drops the app's variables (Electron's, npm's, an
// inspector in NODE_OPTIONS that forces node --test to one file at a time, the scratch workspace that
// every test process would share) and gives the suite its own lock folder (CRAFTORIO_LOCKS_DIR,
// <run>/locks), so a test never waits for the machine-wide screenshot slot held by other runs; a
// whole-suite round itself waits for the machine-wide `suite` slot (#455, `slot`). The
// log starts with what the child gets (parallelism, the variables removed). #570 (owner: a suite is
// deterministic, its total time is not a reason to stop it): a round has no limit on its total time
// unless the step writes a `timeout`; it is stopped once nothing moved for STALL_MS (no output and no
// work by its process tree, `runCommand`'s stallMs; always above the largest per-test budget, #402
// test-timeouts.js), output `stalled`, `idle_ms`, and `no_failed_test` when none of its tests failed
// (a workflow routes it to its gate, not to a healer). A cut round names the test files still running.
// A timed-out or stopped round is checked like a failure (#396, `rerunAlone`): each file still running reruns
// alone on the branch, then, when it hangs there too, alone on the base, each run with its own timeout
// (3× the file's recent alone runs, at least 2 min; 5 min without history), logs
// suite-<round>-alone-<n>[-base].log. A file that finishes alone on the branch, or hangs or fails on
// the base too, is a failure outside the change with its reason; one that hangs only on the branch is
// classified like any failure. The failures of the files that had finished are kept. Without the
// still-running files (or a command that cannot take files) it stays one "(the whole suite)" failure.
// Flaky under load (#146, suite-flaky.js): a failed file that passes alone moves from `failures` to `flaky`;
// #697: never one the change touches, and recorded in the project's list (`flakyList`, flaky-tests.js; `now`: the clock).
// In or outside the change (#396): every counted failure gets `class` (in the change | outside the
// change) and `class_reason` (suite-classes.js) from the import graph (affected-tests.js classifyFailures, changedFiles();
// without changedFiles, no class); `in_change` / `outside_change` count them, for a workflow's policy
// on a suite red only outside the change. #619: in an E2E round (stepId e2e, stable_e2e…) a failure the
// base check left is in the change: a scenario imports no production code, the graph cannot place it.
// Output: { kind: 'suite', status: pass | fail | blocked | not_run (#71, suite-no-command.js), round, command, log, exit_code, duration_ms,
// timed_out, timeout_ms, running, alone, failures, flaky, preexisting, preexisting_failures, base_check,
// in_change, outside_change, cannot_tell (#684: of in_change, the failures whose class could not be told), reason, message, slot_waited_ms (#610: the wait for the machine's suite slot, when 1 s or
// more) }; `no_command: true` on a `not_run` with test files but
// no command found (#81), `no_test_ran: true` on one whose command ran no test or whose selection is empty (#578:
// a pass means that tests ran; a runner whose counts are not read says "not counted"). `blocked`: the suite could not run (no worktree, a folder git cannot list,
// the command not found, or #400 the shell refused the command line: the log's last
// line is a refusal of SHELL_REFUSALS and the log holds no test result, reason quoting that line).
// It never throws and never calls the supervisor: the transitions route the result (back to the test
// writer or the developer, or a gate).
// Simulation (`mock`): nothing is run; `mockResult` (mockSequences.suite: { <step>: [per visit] },
// default pass) is pass | fail | preexisting (only the run's pre-existing failures fail: a pass) |
// base (the failures fail on the simulated base too: a pass) | mixed (2 failures, one on the base:
// a fail with 1 failure) | outside (#396: a failure in test/simulated-outside.test.js, outside the
// change, passing on the simulated base: a fail) | flaky (#697: a known flaky test of test/simulated-flaky.test.js
// that passes alone, "4th time this week": a pass) | blocked | not_run, and a simulated log is written. A
// simulated failure is in the change, except those of test/simulated-outside.test.js.
// `isFullSuiteCommand` tells the engine an agent started the whole suite itself (a warn, #177).
// Affected tests (#212): with `files`, only those test files run (`scope: files`, the step's
// `scope: affected` rounds and agents' test requests, see packages/engine/engine/affected-tests.js); the output
// says which files and why (`selection`), and `passed` / `failed` are the runner's counts. A
// `scope: module` round selects by the engine's modules (#175) and the front's (#244, fronts/modules.json).
// The command line has a limit (#400, packages/engine/engine/suite-command-line.js: cmd.exe 8,191 characters,
// Linux 128 KiB, macOS 256 KiB, minus a margin): a filtered command over it (wrappers included) gives
// its files through a list file the runner reads (#553), else runs the whole suite instead
// (`selection.why` and the message say so), and the base check of too many files is skipped with
// that reason. A timed-out file reruns alone, always short enough.
// Agent mode (#219): the suite gets CRAFTORIO_AGENT_MODE=1 and CRAFTORIO_TEST_HUMAN_LOG (<log>.human.log);
// a runner that knows them (this project's scripts/test.js) prints one failures-only JSON line,
// which `parseFailures` / `parseCounts` read before any text format (`human_log`, `file_counts`).
// Red check (#220): `redCheck` sorts the test files of a tests-first run into red / green / broken.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { OUTSIDE_CHANGE } = require('./affected-tests');
const { classesNote, classifyOutput, MOCK_OUTSIDE_FILE } = require('./suite-classes'); // #396, #619, #684: its own module
const { filteredCommand, singleFilesMessage } = require('./filtered-command'); // #218: its own module
const { parseAgentReport } = require('./agent-test-report');
const { childEnv: allowlistedEnv } = require('./child-env');
const { isMissingCode, programMissing } = require('./command-missing'); // #67
const {
  fitsCommandLine,
  listIgnored,
  npmScriptOf,
  overCommandLine,
  takesFileList,
  TEST_FILES_ENV,
  writeFileList,
} = require('./suite-command-line');
const { saveCoverage } = require('../domains/evidence/coverage-summary');
const {
  countsNote,
  parseCounts,
  ranNoTest,
} = require('./suite-counts');
const { clean, fileOf } = require('./output-lines');
const {
  ERROR_LINES,
  failuresIn,
  parseFailures,
  sameTest,
} = require('./suite-failures'); // #109
const { suiteSlotRun } = require('./suite-slot');
// #71, #578
const {
  noTestRan,
  noTests,
  noTestSelected,
  notRunMessage,
  suiteWithoutCommand,
} = require('./suite-no-command');
const { excusedOnBase } = require('./suite-last-green');
const { environmentFailure } = require('./suite-environment'); // #232: blockedScripts → failure_kind 'environment'
const { MOCK_FLAKY_FILE, aloneCommand, flakyLines, flakyNote, mockFlaky, rerunFailedAlone } = require('./suite-flaky'); // #146, #697
const { plural } = require('./suite-text');
const { writeJson } = require('./json-file'); // written whole then renamed (#697: flaky-tests.js too)
const { MAX_TEST_TIMEOUT_MS } = require('./test-timeouts');
const { failMessage, limitLabel, markNoFailedTest, minutes, roundLimits, STALL_MS, stoppedError, takeRound, treeMoved } = require('./suite-stall'); // #570
const { runCommand, runningTestFiles } = require('./suite-run-command'); // #570: its own module
const { generatedLines, generatedNote, splitMissingBaselines } = require('./visual-baselines');
const { workerEnv } = require('../domains/machine/machine-profile');
const { e2eSuiteDelay } = require('./simulation'); // #795
const {
  detectTestCommand,
  detectTestCommands,
  exists,
  GRADLE_BUILD_FILES,
  joinTestCommands,
  PYTHON_PROJECT_FILES,
} = require('./test-commands'); // #575
const { detectedEntries, missingPythonDeps, runEach } = require('./suite-commands'); // #575
const { venvEnv } = require('./python-deps'); // #575

// a step `timeout:` that does not parse
const SUITE_TIMEOUT_MS = 30 * 60e3;
const MIN_TIMEOUT_MS = 10 * 60e3;
const MAX_TIMEOUT_MS = 3 * 60 * 60e3;
const TIMEOUT_FACTOR = 3;
// the step's timeout stays this much above the largest per-test budget (#402)
const BACKSTOP_MARGIN_MS = 2 * 60e3;
const HISTORY = 10;
const MOCK_BASE_FILE = 'test/simulated-base.test.js';
const SELECTION_LINES = 20;
// #571: a selected round says what it left out: "1 of the 10 test files" (total: the suite's test files,
// affected-tests.js), or "1 test file" when the total is unknown or the selection is all of it
const selectedCount = (n, total) => (Number.isInteger(total) && total > n ? `${n} of the ${total} test files` : plural(n, 'test file'));
// #571: a selected E2E round (scenarioTotal: the project's scenarios, -1 unknown): "37 of the 686 scenarios"
const selectedScenarios = (out, total) => {
  const ran = (out.passed || 0) + (out.failed || 0);
  out.scenarios = { ran: out.passed == null && out.failed == null ? null : ran, total: total >= 0 ? total : null };
  const count = out.scenarios.ran == null ? '' : total >= 0 ? `${ran} of the ${total} scenarios` : plural(ran, 'scenario');
  return `The selected E2E scenarios (${count || 'count unknown'}${total >= 0 ? '' : '; the project\'s total is unknown'})`;
};
// a test file rerun alone after a timed-out round (#396)
const MIN_FILE_TIMEOUT_MS = 2 * 60e3;
const FILE_TIMEOUT_MS = 5 * 60e3;
// what a shell prints when it refuses a command line (#400): no test ran
const SHELL_REFUSALS = [/argument list too long/i, /command line is too long/i, /linha de comando muito longa/i];

// Is this command an agent ran the whole suite? `npm test`, `npm run test`, `pytest`, `go test ./...`,
// `dotnet test`, `mvn test`, `gradle test`, #575 `composer test`, `bundle exec rspec|rake test`, `make test`
// with no file, filter or pattern, or the suite's own command.
function isFullSuiteCommand(cmd, suiteCommand) {
  const c = String(cmd || '').trim().replace(/\s+2>&1.*$|\s*[|>].*$/, '').replace(/^cd\s+\S+\s*&&\s*/, '').trim();
  if (!c) return false;
  if (suiteCommand && c === String(suiteCommand).trim()) return true;
  if (/^npm (test|t|run test)$/.test(c) || /^(pnpm|yarn) (run )?test$/.test(c)) return true;
  if (/^((uv|poetry) run )?(python3? -m )?pytest(\s+-q)?$/.test(c)) return true;
  if (/^(go test(\s+-\w+)* \.\/\.\.\.(\s+-\w+)*|go test \.\/\.\.\.)$/.test(c)) return true;
  if (/^dotnet test$/.test(c)) return true;
  if (/^(mvn|\.\/mvnw|mvnw\.cmd)(\s+-[qB])* test$/.test(c)) return true;
  if (/^(gradle|\.\/gradlew|gradlew\.bat) test$/.test(c)) return true;
  if (/^(composer test|(bundle exec )?(rspec|rake test)|make test)$/.test(c)) return true;
  return false;
}

// The suite's environment from the engine's (#210): what a shell would give it. Removed: Electron's
// and Chromium's variables, npm's (the app started with `npm start`), the agents' CLI marker, a test
// runner context, the app's own CRAFTORIO_* and their old names MULTIAGENT_* (the scratch workspace and user data every test process
// would share, an inherited screenshot slot); inspector flags are cut from NODE_OPTIONS (node --test
// runs one file at a time under an inspector). Set: CI=true (#575), CRAFTORIO_SIMULATION_ONLY=1, CRAFTORIO_AGENT_MODE=1
// (#219: a runner that knows it prints the failures-only JSON, packages/engine/engine/agent-test-report.js) and,
// with locksDir, CRAFTORIO_LOCKS_DIR (the suite's own screenshot slot); with testWorkers, the run's
// test workers (#367, packages/engine/domains/machine/machine-profile.js workerEnv), never an inherited value; with tmpDir, TMP,
// TEMP and TMPDIR (#414: the run's temp folder over the user's). #470 (SEC-5): only the allowlisted
// variables reach the repository's scripts (packages/engine/engine/child-env.js, no platform tokens), plus the
// workflow's env.passthrough names; `removed` still names only the ones above. → { env, removed: [names] }
const DROP_ENV = /^(ELECTRON_|CHROME_CRASHPAD|NPM_|CLAUDECODE$|NODE_TEST_CONTEXT$|VSCODE_INSPECTOR_OPTIONS$|CRAFTORIO_|MULTIAGENT_)/i;
function suiteEnv(env = {}, { locksDir, testWorkers, tmpDir, passthrough = [] } = {}) {
  const out = {};
  const removed = [];
  const allowed = allowlistedEnv(env, { passthrough });
  for (const [k, v] of Object.entries(env)) {
    if (DROP_ENV.test(k) && v != null) { removed.push(k); continue; }
    if (!Object.hasOwn(allowed, k)) continue;
    if (/^NODE_OPTIONS$/i.test(k)) {
      const opts = String(v).split(/\s+/).filter((o) => o && !/^--(inspect|debug)/.test(o)).join(' ');
      if (opts !== String(v).trim()) removed.push(`${k} (inspector flags)`);
      if (opts) out[k] = opts;
      continue;
    }
    out[k] = v;
  }
  out.CRAFTORIO_SIMULATION_ONLY = '1';
  out.CRAFTORIO_AGENT_MODE = '1';
  if (locksDir) out.CRAFTORIO_LOCKS_DIR = locksDir;
  if (testWorkers) Object.assign(out, workerEnv({ testWorkers }));
  if (tmpDir) Object.assign(out, { TMP: tmpDir, TEMP: tmpDir, TMPDIR: tmpDir });
  out.CI = 'true'; // #575: a runner that would watch for changes (vitest, jest --watch, react-scripts) ends
  const replaced = (k) => /^CRAFTORIO_(SIMULATION_ONLY|AGENT_MODE|LOCKS_DIR)$/i.test(k) || (!!testWorkers && /^CRAFTORIO_(TEST|E2E)_WORKERS$/i.test(k));
  return { env: out, removed: removed.filter((k) => !replaced(k)).sort() };
}

// The suite's command with the run's test workers (#367) when it calls a runner that takes them
// directly and does not set them already: `playwright test` → --workers, `jest` → --maxWorkers.
// Anything else (npm test, pytest, go test…) gets them through the environment only.
// A compound command (`a && b`, `a || b`, `a; b`, `a | b`) is left as it is by the options added below.
const COMPOUND_COMMAND = /\s&&\s|\|\||[;|]/;
function withWorkers(command, testWorkers) {
  const cmd = String(command || '');
  if (!testWorkers || COMPOUND_COMMAND.test(cmd)) return cmd;
  if (/\bplaywright\s+test\b/.test(cmd) && !/\s(--workers|-j)\b/.test(cmd)) return `${cmd} --workers=${testWorkers}`;
  if (/(^|[\s/\\])jest(\.js)?(\s|$)/.test(cmd) && !/\s(--maxWorkers|-w|--runInBand|-i)\b/.test(cmd)) return `${cmd} --maxWorkers=${testWorkers}`;
  return cmd;
}

// `cargo test …` → `cargo test --no-fail-fast …` (#109): without it cargo stops after the first test
// binary that fails, and a failure red on the base would hide the binaries that never ran. A command
// that already has it, or that is not a plain `cargo test`, unchanged.
function cargoNoFailFast(command) {
  const cmd = String(command || '');
  if (!isPlainCargoTest(cmd) || /\s--no-fail-fast\b/.test(cmd)) return cmd;
  return cargoTestWith(cmd, '--no-fail-fast');
}

// A plain `cargo test …`, not a compound command: what cargoNoFailFast and the affected crates
// (#200, cargo-affected.js) may rewrite; cargoTestWith puts `args` right after `cargo test`
const CARGO_TEST = /^(\s*cargo\s+test)\b/;
const isPlainCargoTest = (command) => CARGO_TEST.test(String(command || '')) && !COMPOUND_COMMAND.test(String(command || ''));
const cargoTestWith = (command, args) => String(command || '').replace(CARGO_TEST, `$1 ${args}`);

// #200: a command run in another checkout (the base, the last green) gets that checkout's own Cargo
// target (b.env, build-cache.js slots), never the run's: Cargo would take the run's binaries as fresh
function checkoutEnv(env, b) {
  if (!env || !('CARGO_TARGET_DIR' in env)) return env;
  const { CARGO_TARGET_DIR: _run, ...rest } = env;
  return { ...rest, ...(b?.env || {}) };
}

// where a runner in agent mode writes its human-readable report (#219): next to the suite's log
const humanLog = (logFile) => String(logFile || '').replace(/(\.log)?$/, '.human.log');

// The simulated suite of a mock run: the log and its result
function mockSuite(result, preexisting) {
  const pre = preexisting.length ? preexisting : [{ test: 'simulated pre-existing failure', file: 'test/simulated-base.test.js', reason: 'fails on the base too' }];
  if (result === 'fail') {
    return { code: 1, text: '✖ failing tests:\n\ntest at test/simulated.test.js:12:3\n✖ simulated failing test (3.1ms)\n  AssertionError [ERR_ASSERTION]: simulated failure\n    expected: 1\n    actual: 2\n\nℹ pass 41\nℹ fail 1\n' };
  }
  if (result === 'preexisting') {
    return { code: 1, text: `✖ failing tests:\n\n${pre.map((f) => `test at ${f.file}:1:1\n✖ ${f.test} (1ms)\n  Error: ${f.reason || 'fails on the base too'}\n`).join('\n')}\nℹ pass 41\nℹ fail ${pre.length}\n` };
  }
  // the simulated base fails the tests of MOCK_BASE_FILE only (checkOnBase)
  const onBase = `test at ${MOCK_BASE_FILE}:7:3\n✖ simulated failure already on the base (2.4ms)\n  AssertionError [ERR_ASSERTION]: fails on main too\n`;
  if (result === 'base') return { code: 1, text: `✖ failing tests:\n\n${onBase}\nℹ pass 41\nℹ fail 1\n` };
  if (result === 'outside') {
    return { code: 1, text: `✖ failing tests:\n\ntest at ${MOCK_OUTSIDE_FILE}:9:3\n✖ simulated failure outside the change (2.2ms)\n  AssertionError [ERR_ASSERTION]: a flaky test the change does not reach\n\nℹ pass 41\nℹ fail 1\n` };
  }
  if (result === 'flaky') return { code: 1, text: `✖ failing tests:\n\ntest at ${MOCK_FLAKY_FILE}:5:3\n✖ simulated flaky test (4.0ms)\n  Error: timed out under load\n\nℹ pass 41\nℹ fail 1\n` };
  if (result === 'mixed') {
    return { code: 1, text: `✖ failing tests:\n\ntest at test/simulated.test.js:12:3\n✖ simulated failing test (3.1ms)\n  AssertionError [ERR_ASSERTION]: simulated failure\n\n${onBase}\nℹ pass 40\nℹ fail 2\n` };
  }
  return { code: 0, text: 'ℹ tests 42\nℹ pass 42\nℹ fail 0\n' };
}

// The step's timeout from the project's recent suite durations (ms): TIMEOUT_FACTOR × their median,
// between `min` (MIN_TIMEOUT_MS) and MAX_TIMEOUT_MS; `fallback` without history.
// A backstop (#402): never under the largest per-test budget plus BACKSTOP_MARGIN_MS, so a hung test
// fails by name (its own budget) before the step's timeout could kill the whole round. #396's alone
// rerun of one file passes `floor` 0: its own timeouts are unchanged.
function suiteTimeout(durations, fallback = SUITE_TIMEOUT_MS, min = MIN_TIMEOUT_MS, floor = MAX_TEST_TIMEOUT_MS + BACKSTOP_MARGIN_MS) {
  const d = (durations || []).filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  if (!d.length) return Math.max(floor, fallback);
  const mid = d.length >> 1;
  const median = d.length % 2 ? d[mid] : (d[mid - 1] + d[mid]) / 2;
  return Math.round(Math.min(MAX_TIMEOUT_MS, Math.max(floor, min, TIMEOUT_FACTOR * median)));
}

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { return {}; } };
const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };

// history: { file, key } (cache/suite-durations.json, { <key>: [ms, ...] }, the last HISTORY runs)
const suiteDurations = (history) => (history?.file && history.key ? readJson(history.file)[history.key] || [] : []);
function recordDuration(history, ms) {
  if (!history?.file || !history.key) return;
  try {
    const all = readJson(history.file);
    all[history.key] = [...(Array.isArray(all[history.key]) ? all[history.key] : []), ms].slice(-HISTORY);
    writeJson(history.file, all);
  } catch { /* a cache: the next run measures again */ }
}

// The base check's command for the `failures` of `files`: filtered to the files or, when the round greps
// E2E scenarios (#619: `e2e_selection: changed`), to the failed scenarios' tags without `--changed`
// (suite-flaky.js aloneCommand); null when the command takes neither.
function baseCheckCommand(command, failures, files, cwd = null) {
  return aloneCommand(command, failures.filter((f) => files.includes(f.file)), () => filteredCommand(command, files, cwd));
}
// A file's key in the base cache: with the command in a `--grep` round, which runs only some of its scenarios
function baseCacheKey(command, failures, file) {
  const grepped = aloneCommand(command, failures.filter((f) => f.file === file), () => null);
  return grepped ? `${file} | ${grepped}` : file;
}

// Why the base check cannot run the `failures` of `files` on its own command line, or null: the command
// cannot take single files, or (#400) too many of them for the platform's command line.
function baseFilesSkip(command, failures, files, platform, cwd = null) {
  const filtered = baseCheckCommand(command, failures, files, cwd);
  if (!filtered) return singleFilesMessage(command);
  return fitsCommandLine(filtered, platform) ? null : `${overCommandLine(files.length, platform)}: not checked on the base`;
}

// Narrows a suite round to `files` (#212): out.scope and out.command when the filtered command fits
// the command line with its coverage and workers wrappers (#400), else the whole suite runs and
// out.selection.why says why. #553: files that do not fit go through a list file (TEST_FILES_ENV)
// when the runner reads it (takesFileList): the command stays without files and the round stays
// `scope: files`. → { measure, tooLong, list }: whether the round measures the whole suite's
// duration, why its files did not fit (null when they did or went through the list), and whether
// they go through the list.
function narrowToFiles(out, { files, mock, coverage, cwd, testWorkers, platform, log }) {
  const filtered = filteredCommand(out.command, files, cwd);
  if (!filtered) {
    if (out.selection) out.selection = { ...out.selection, why: `${out.selection.why}; ${singleFilesMessage(out.command)}: the whole suite ran` };
    return { measure: true, tooLong: null, list: false };
  }
  // #400: measured as it will run, with the coverage and workers wrappers
  const wrapped = mock ? filtered : cargoNoFailFast(withWorkers(coverage ? coverageCommand(filtered, cwd) : filtered, testWorkers));
  if (fitsCommandLine(wrapped, platform)) {
    out.scope = 'files';
    out.command = filtered;
    return { measure: false, tooLong: null, list: false };
  }
  const tooLong = overCommandLine(files.length, platform);
  if (takesFileList(out.command, cwd, coverage)) {
    out.scope = 'files';
    log('info', `suite: ${tooLong}: they go through the list file named by ${TEST_FILES_ENV}`);
    return { measure: false, tooLong: null, list: true };
  }
  out.selection = { ...(out.selection || { files }), why: `${out.selection?.why ? `${out.selection.why}; ` : ''}${tooLong}, and \`${out.command}\` cannot read the list of ${TEST_FILES_ENV}: the whole suite ran` };
  log('warn', `suite: ${tooLong}: the whole suite runs`);
  return { measure: true, tooLong, list: false };
}

// Whether the output shows that tests ran: a passed or failed count above 0 (`pass 0` / `passed: 0` ran none), or a failure
const testsRan = (text, cwd) => Object.values(parseCounts(text)).some((n) => n > 0) || parseFailures(text, { cwd }).length > 0;

// #578: a round that ended by itself (not cut, not cancelled) without running a test
const endedWithNoTest = (out, text, signal) => !out.timed_out && !signal?.aborted && ranNoTest(text, out.exit_code);

// #400: why the shell refused the command line (its last log line) when no test ran, or null: not a failure an agent can fix.
function shellRefusal(r, text, report, cwd) {
  if (r.code === 0 || r.timedOut || report) return null;
  const last = clean(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop() || '';
  if (!SHELL_REFUSALS.some((re) => re.test(last))) return null;
  if (testsRan(text, cwd)) return null;
  return `the shell refused the command, no test ran (exit ${r.code ?? '?'}): ${last}`;
}

// Base results cached per base commit + file: <cacheDir>/<commit>.json, { <file>: { failing: [test names], at } }
const baseCacheFile = (cacheDir, commit) => (cacheDir && commit ? path.join(cacheDir, `${String(commit).replace(/[^\w.-]/g, '')}.json`) : null);
const sameFile = (a, b) => String(a || '').split(/[\\/]/).pop() === String(b || '').split(/[\\/]/).pop();

// The run's base checkout ({ dir, commit }; info.commit set), or null with info.reason
async function prepareBase(base, info) {
  if (typeof base !== 'function') { info.reason = 'the run has no base checkout'; return null; }
  let b = null;
  try { b = await base(); } catch (e) { info.reason = `the base checkout could not be prepared: ${e.message}`; return null; }
  if (!b?.dir || !fs.existsSync(b.dir)) { info.reason = 'the run has no base checkout'; return null; }
  info.commit = b.commit || null;
  return b;
}

// Runs `cmd` in the base checkout, its log in logFile (info.log, onLog) → { r, found: the failures it
// printed }; info.reason when it timed out or failed without a recognizable failure.
async function runOnBase(cmd, what, { b, info, env, timeoutMs, stallMs = STALL_MS, signal, run, logFile, runDir, log, onLog }) {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  fs.writeFileSync(logFile, `$ ${cmd}\n# in the base checkout ${b.dir}${info.commit ? ` (${String(info.commit).slice(0, 8)})` : ''}: are these failures already there?\n`);
  if (runDir) {
    info.log = path.relative(runDir, logFile).split(path.sep).join('/');
    onLog?.({ path: info.log, command: cmd, base: true });
  }
  log('info', `suite: checking ${what} on the base (log ${info.log || logFile})`);
  const r = await run({ command: cmd, cwd: b.dir, env: checkoutEnv(env, b), timeoutMs, stallMs, signal, logFile });
  const text = readText(logFile);
  const found = failuresIn(text, b.dir, cmd);
  if (r.stalled) info.reason = `the base run was stopped: nothing moved for ${minutes(r.idleMs || stallMs)}`;
  else if (r.timedOut) info.reason = 'the base run timed out';
  else if (r.code !== 0 && !found.length) info.reason = `the base run failed without a recognizable failure (exit ${r.code ?? '?'})`;
  return { r, found };
}

// Whether a base run ended with its tests' result (worth caching)
const endedOnBase = (r, found) => !r.timedOut && r.code != null && (r.code === 0 || found.length > 0);
// Caches the base's failing tests per key (a file, or `cargo:<test>`): failingOf(key) → [test names]
function cacheOnBase(cacheFile, keys, failingOf) {
  if (!cacheFile) return;
  try {
    const now = new Date().toISOString();
    const all = readJson(cacheFile);
    for (const k of keys) all[k] = { failing: failingOf(k), at: now };
    writeJson(cacheFile, all);
  } catch { /* a cache: the next round runs them again */ }
}

// Which of `failures` also fail on the base (#211): their test files run in the base checkout (cached
// per commit + file). → { onBase: [failure], info: { status: done | skipped, commit, files, cached,
// ran, log, reason } }; never throws. Too many files for the platform's command line (#400): skipped,
// like a command that cannot run single files. cargo test (#109): by test name, checkCargoOnBase.
async function checkOnBase({ command, failures, base, mock, env, timeoutMs = null, stallMs = STALL_MS, signal, run = runCommand, logFile, runDir, cacheDir, log = () => {}, platform = process.platform, onLog, cwd = null }) {
  const info = { status: 'skipped', commit: null, files: [], cached: [], ran: [], log: null, reason: null };
  const files = [...new Set(failures.map((f) => f.file).filter(Boolean))].sort();
  info.files = files;
  const opts = { env, timeoutMs, stallMs, signal, run, logFile, runDir, log, onLog, info };
  if (cargoByName(command, failures, mock)) return checkCargoOnBase({ ...opts, command, failures, base, cacheDir, platform });
  if (!files.length) { info.reason = 'the failures name no test file'; return { onBase: [], info }; }
  if (mock) {
    Object.assign(info, { status: 'done', commit: '(simulated)', ran: files });
    return { onBase: failures.filter((f) => f.file === MOCK_BASE_FILE), info };
  }
  if (typeof base !== 'function') { info.reason = 'the run has no base checkout'; return { onBase: [], info }; }
  info.reason = baseFilesSkip(command, failures, files, platform, cwd);
  if (info.reason) return { onBase: [], info };
  const b = await prepareBase(base, info);
  if (!b) return { onBase: [], info };
  // a test file the base does not have is the run's
  const present = files.filter((f) => exists(b.dir, f));
  const cacheFile = baseCacheFile(cacheDir, info.commit);
  const cache = cacheFile ? readJson(cacheFile) : {};
  const key = (f) => baseCacheKey(command, failures, f);
  info.cached = present.filter((f) => Array.isArray(cache[key(f)]?.failing));
  const baseFailing = info.cached.flatMap((f) => cache[key(f)].failing.map((test) => ({ test, file: f })));
  const toRun = present.filter((f) => !info.cached.includes(f));
  if (toRun.length) {
    const { r, found } = await runOnBase(baseCheckCommand(command, failures, toRun, b.dir), `${toRun.length} failing test file(s)`, { ...opts, b });
    baseFailing.push(...found);
    info.ran = toRun;
    // cached only when the base run ended and every failure it found belongs to one of its files
    if (endedOnBase(r, found) && found.every((f) => f.file && toRun.some((t) => sameFile(t, f.file)))) {
      cacheOnBase(cacheFile, toRun.map(key), (k) => found.filter((x) => sameFile(x.file, toRun.find((f) => key(f) === k))).map((x) => x.test));
    }
  }
  info.status = 'done';
  return { onBase: failures.filter((f) => present.some((p) => sameFile(p, f.file)) && baseFailing.some((x) => sameTest(f, x))), info };
}

// #109: a cargo test round whose failures name tests, not files (checked by name on the base)
const cargoByName = (command, failures, mock) => !mock && /^cargo\s+test\b/.test(String(command || '').trim()) && failures.some((f) => !f.file);
// `cargo test` → `cargo test --no-fail-fast -- <names>` (libtest keeps the tests whose name contains
// one of them), or the whole `cargo test --no-fail-fast` when a name is not a plain module path or the
// line is too long (#400)
function cargoFilteredCommand(command, names, platform) {
  const c = cargoNoFailFast(String(command).trim());
  if (!names.every((n) => /^[\w:]+$/.test(n))) return c;
  const cmd = `${c}${/\s--(\s|$)/.test(c) ? '' : ' --'} ${names.join(' ')}`;
  return fitsCommandLine(cmd, platform) ? cmd : c;
}

// The base check of a cargo test round (#109): the failing tests run by name in the base checkout; the
// ones red there too are on the base. Cached per base commit + `cargo:<test name>`. Never throws.
async function checkCargoOnBase({ command, failures, base, cacheDir, platform, ...opts }) {
  const { info } = opts;
  const named = failures.filter((f) => !f.file);
  // one entry per test binary + name (a workspace may have the same name in two crates)
  const tests = [...new Map(named.map((f) => {
    const t = { test: String(f.test).trim(), bin: f.bin || '' };
    return [`${t.bin}\n${t.test}`, t];
  })).values()].sort((a, b) => (a.test + a.bin).localeCompare(b.test + b.bin));
  const b = await prepareBase(base, info);
  if (!b) return { onBase: [], info };
  const key = (t) => `cargo:${t.bin ? `${t.bin}::` : ''}${t.test}`;
  const cacheFile = baseCacheFile(cacheDir, info.commit);
  const cache = cacheFile ? readJson(cacheFile) : {};
  const cachedTests = tests.filter((t) => Array.isArray(cache[key(t)]?.failing));
  info.cached = cachedTests.map((t) => t.test);
  const baseFailing = cachedTests.flatMap((t) => cache[key(t)].failing.map((test) => ({ test, file: '', bin: t.bin })));
  const toRun = tests.filter((t) => !cachedTests.includes(t));
  if (toRun.length) {
    const toRunNames = [...new Set(toRun.map((t) => t.test))];
    const { r, found } = await runOnBase(cargoFilteredCommand(command, toRunNames, platform), `${toRunNames.length} failing cargo test(s)`, { ...opts, b });
    baseFailing.push(...found);
    info.ran = toRunNames;
    if (endedOnBase(r, found)) cacheOnBase(cacheFile, toRun.map(key), (k) => {
      const t = toRun.find((x) => key(x) === k);
      return found.filter((x) => sameTest({ test: t?.test, file: '', bin: t?.bin }, x)).map((x) => x.test);
    });
  }
  info.status = 'done';
  return { onBase: named.filter((f) => baseFailing.some((x) => sameTest(f, x))), info };
}

// `node --test …` → `node --test --experimental-test-coverage …` (#225). An npm script (`npm test`,
// `npm run <name>`, optionally `-- <files>`; cwd: where its package.json is): its `<name>:coverage`
// script when there is one (this project's `test:coverage`), else a script that is a plain
// `node --test …` runs inlined with the flag. Any other command, or one that already asks for
// coverage, unchanged.
function coverageCommand(command, cwd = null) {
  const c = String(command || '');
  if (/--experimental-test-coverage\b/.test(c)) return c;
  const withFlag = (s) => s.replace(/\bnode(\.exe)?(\s+)--test\b/, (m, exe, sp) => `node${exe || ''}${sp}--test --experimental-test-coverage`);
  const npm = npmScriptOf(c, cwd);
  if (!npm) return withFlag(c);
  if (!npm.scripts) return c;
  if (npm.coverageName) return `npm run ${npm.coverageName}${npm.rest}`;
  if (/^node(\.exe)?\s+--test\b/.test(npm.script) && !/[&|;<>]/.test(npm.script)) return `${withFlag(npm.script)}${npm.args ? ` ${npm.args}` : ''}`;
  return c;
}

// runCommand's optional arguments, only when they differ from its defaults
const optionalRunArgs = ({ onSpawn, sweep }) => ({ ...(onSpawn ? { onSpawn } : {}), ...(sweep ? {} : { sweep: false }) });

// One test file run alone (#396), its log written whole → { status: pass | fail | hang, ms, timeout_ms,
// failures, log }; never throws. why: the log header's reason (#527: the base check's re-run of a timeout).
// cmd (#146): the command already built (an E2E scenario's own --grep), else `command` filtered to the file.
async function runFileAlone({ command, cmd: built = null, file, cwd, where, env, timeoutMs, signal, run, logFile, runDir, cmdArgs = {}, why = 'it was still running when the round timed out' }) {
  const cmd = built || filteredCommand(command, [file], cwd);
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  fs.writeFileSync(logFile, `$ ${cmd}\n# ${file} alone ${where} (${cwd}), timeout ${Math.round(timeoutMs / 60e3)} min: ${why}\n`);
  const t0 = Date.now();
  const r = await run({ command: cmd, cwd, env: env ? { ...env, CRAFTORIO_TEST_HUMAN_LOG: humanLog(logFile) } : env, timeoutMs, signal, logFile, ...cmdArgs });
  const ms = Date.now() - t0;
  const text = readText(logFile);
  const status = r.timedOut ? 'hang' : r.code === 0 ? 'pass' : 'fail';
  const failures = status === 'fail' ? failuresIn(text, cwd, cmd) : [];
  if (status === 'fail' && !failures.length) failures.push({ test: '(unrecognized failure)', file, error: `exit ${r.code ?? '?'}${r.error ? `: ${r.error}` : ''} when run alone` });
  return { status, ms, timeout_ms: timeoutMs, failures, log: runDir ? path.relative(runDir, logFile).split(path.sep).join('/') : logFile };
}

// A file's alone runs (#396, #146): its durations' history entry and its timeout
function aloneTimeout(history, file) {
  const hist = history?.file && history.project ? { file: history.file, key: `${history.project}\n${file} (alone)` } : null;
  return { hist, timeoutMs: suiteTimeout(suiteDurations(hist), FILE_TIMEOUT_MS, MIN_FILE_TIMEOUT_MS, 0) };
}

// A timed-out round (#396): each file still running reruns alone on the branch and, when it hangs
// there too, alone on the base. → { failures (of the files that failed alone on the branch), entries
// (one per file: outside the change with its reason, or a hang to classify), files: [{ file, branch,
// base }] }. history: { file, project } (the files' alone durations, their timeouts).
async function rerunAlone({ files, command, cwd, env, base, signal, run, runDir, stem, history, log, cmdArgs }) {
  const out = { failures: [], entries: [], files: [] };
  const sec = (ms) => `${(ms / 1e3).toFixed(1)} s`;
  const min = (ms) => `${Math.round(ms / 60e3)} min`;
  let b;
  const baseDir = async () => {
    if (b !== undefined) return b;
    b = null;
    if (typeof base !== 'function') return b;
    try { const r = await base(); if (r?.dir && fs.existsSync(r.dir)) b = r; } catch { /* reported as no base */ }
    return b;
  };
  for (const [i, file] of files.entries()) {
    if (signal?.aborted) break;
    const { hist, timeoutMs } = aloneTimeout(history, file);
    const logFile = path.join(runDir, 'logs', `${stem}-alone-${i + 1}.log`);
    log('info', `suite: ${file} was still running when the round was cut: rerunning it alone (log ${path.basename(logFile)})`);
    const onBranch = await runFileAlone({ command, file, cwd, where: 'on the branch', env, timeoutMs, signal, run, logFile, runDir, cmdArgs });
    const record = { file, branch: onBranch, base: null };
    out.files.push(record);
    if (onBranch.status !== 'hang') {
      recordDuration(hist, onBranch.ms);
      out.failures.push(...onBranch.failures.map((f) => ({ ...f, file: f.file || file })));
      const how = onBranch.status === 'pass' ? 'passes' : 'finishes (failing, its failures are listed apart)';
      out.entries.push({ test: '(timed out in the whole suite)', file, error: `${how} alone on the branch in ${sec(onBranch.ms)}: it hung only in the whole suite`, class: OUTSIDE_CHANGE, class_reason: `finishes alone on the branch (${onBranch.status === 'pass' ? 'passes' : 'fails'})` });
      continue;
    }
    const hang = `hangs alone on the branch too (timed out after ${min(timeoutMs)})`;
    const b2 = await baseDir();
    const why = !b2 ? 'the run has no base checkout' : !exists(b2.dir, file) ? 'the base does not have it' : null;
    if (why || signal?.aborted) {
      out.entries.push({ test: '(timed out)', file, error: `${hang}; not checked on the base: ${why || 'cancelled'}` });
      continue;
    }
    const at = b2.commit ? ` (${String(b2.commit).slice(0, 8)})` : '';
    const onBase = await runFileAlone({ command, file, cwd: b2.dir, where: `in the base checkout${at}`, env: checkoutEnv(env, b2), timeoutMs, signal, run, logFile: path.join(runDir, 'logs', `${stem}-alone-${i + 1}-base.log`), runDir });
    record.base = onBase;
    if (onBase.status === 'pass') {
      out.entries.push({ test: '(timed out)', file, error: `${hang} and passes alone on the base${at} in ${sec(onBase.ms)}` });
    } else {
      const reason = onBase.status === 'hang' ? `hangs alone on the base too${at}` : `fails alone on the base too${at}`;
      out.entries.push({ test: '(timed out)', file, error: `${hang}; ${reason}${onBase.failures[0] ? `: ${onBase.failures[0].test}` : ''}`, class: OUTSIDE_CHANGE, class_reason: reason });
    }
  }
  return out;
}

// A timed-out round of runSuite (#396): the files still running rerun alone on the branch (and on the
// base); `out.alone` lists them and their failures join out.failures (out.preexisting when the run
// knows them) → rerunAlone's result, or null when there is nothing to rerun.
async function rerunTimedOut(out, { preexisting, signal, logName, round, ...args }) {
  if (!out.timed_out || !out.running.length || !filteredCommand(out.command, out.running, args.cwd) || signal?.aborted) return null;
  const alone = await rerunAlone({ ...args, files: out.running, command: out.command, signal, stem: logName || `suite-${round}` });
  out.alone = alone.files.map((r) => ({ file: r.file, branch: r.branch.status, base: r.base?.status || null, timeout_ms: r.branch.timeout_ms, log: r.branch.log, base_log: r.base?.log || null }));
  const known = alone.failures.filter((f) => preexisting.some((p) => sameTest(f, p)));
  out.preexisting.push(...known);
  out.failures.push(...alone.failures.filter((f) => !known.includes(f)));
  return alone;
}

// A red round that did not time out (#146, suite-flaky.js): each failed file reruns alone once on the branch.
// #697: flaky ({ listPath, platform, now, step }) records them in the project's list; changedFiles: never flaky
async function rerunFlaky(out, { mock, childEnv, cwd, signal, run, runDir, logName, round, history, log, cmdArgs, changedFiles, flaky }) {
  if (mock) mockFlaky(out);
  if (mock || out.timed_out || signal?.aborted || !out.failures.length) return;
  await rerunFailedAlone(out, {
    signal, log, changed: typeof changedFiles === 'function' ? changedFiles() || [] : [], flaky, commandFor: (file, failures) => aloneCommand(out.command, failures, () => filteredCommand(out.command, [file], cwd), file),
    runAlone: async (file, cmd, n) => {
      const { hist, timeoutMs } = aloneTimeout(history, file);
      const logFile = path.join(runDir, 'logs', `${logName || `suite-${round}`}-flaky-${n}.log`);
      const r = await runFileAlone({ cmd, file, cwd, where: 'on the branch', env: childEnv.env, timeoutMs, signal, run, logFile, runDir, cmdArgs, why: 'it failed in the whole round: rerun alone once (#146)' });
      if (r.status !== 'hang') recordDuration(hist, r.ms);
      return r.status === 'pass' ? { ...r, tests_ran: testsRan(readText(logFile), cwd) } : r;
    },
  });
}

// #272: runSuite's testWorkers as { testWorkers, reason }: a number (the run's share, given at its start)
// or a function (sync or async) asked now, when the suite step starts; nothing set: { testWorkers: null }.
async function suiteWorkersNow(testWorkers) {
  const got = typeof testWorkers === 'function' ? await testWorkers() : testWorkers;
  const value = typeof got === 'object' && got ? got.testWorkers : got;
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1) return { testWorkers: null, reason: null };
  return { testWorkers: n, reason: (typeof got === 'object' && got?.reason) || 'the run\'s share' };
}

// The suite log's header: the command, and what the suite gets, so a slow round can be compared with
// a shell (#210), and the base commit the round tests on (#403).
// logPrefix (#465): lines the log already holds (a wait written before the round), kept first.
function writeLogHeader(logFile, out, { mock, childEnv, timeoutWhy, baseCommit, logPrefix = '', workers = null }) {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const about = mock ? '' : `# engine: os.availableParallelism()=${os.availableParallelism()}, cpus=${os.cpus().length}; ${timeoutWhy}\n`
    + `# env: removed ${childEnv.removed.join(', ') || 'nothing'}; set CI=true, CRAFTORIO_SIMULATION_ONLY=1, CRAFTORIO_AGENT_MODE=1, CRAFTORIO_LOCKS_DIR=${childEnv.env.CRAFTORIO_LOCKS_DIR}, CRAFTORIO_TEST_HUMAN_LOG=${humanLog(logFile)}\n`
    + (workers?.testWorkers ? `# workers: ${plural(workers.testWorkers, 'worker')} (${workers.reason})\n` : '');
  const onBase = baseCommit ? `# base: tested on top of ${baseCommit}\n` : '';
  fs.writeFileSync(logFile, `${logPrefix}$ ${out.command}${mock ? '   (simulated: nothing was run)' : ''}\n${about}${onBase}`);
}

// command: rendered (empty: detected); cwd: the worktree; runDir: the run folder (log under logs/);
// round: the step's visit; env: the engine's environment (suiteEnv cleans it);
// preexisting: the run's known pre-existing failures [{ test, file, reason }]; mockResult: see above;
// timeoutMs: the step's own timeout, else from history ({ file, project }: the recent durations of
// the project's command); base: async () => { dir, commit } | null, the base checkout (#211);
// baseCacheDir: the base results' cache; run: runCommand (replaceable).
// files (#212): only these test files (the affected tests, or the files an agent asked for), with
// the command filtered to them (`filteredCommand`); an empty list runs nothing and is `not_run` (#578),
// and a command that cannot take files runs whole. selection: why these files (affected-tests.js),
// kept in the output; logName: the log's name (default suite-<round>). Only whole-suite runs
// measure the history the timeouts come from. Output adds scope (full | files), selection, passed, failed.
// coverage (#225): the command runs with node's coverage (coverageCommand); whenever the output
// has node's coverage report, <run_dir>/coverage/coverage-summary.md (the totals and the changed files',
// changedFiles(): the files the run changed) is written and `coverage` added to the output.
// onSpawn(pid): the command's process, watched by the memory guard (#276).
// testWorkers (#367): the run's test workers per run, in the env and on the command (withWorkers);
// #272: or a function returning { testWorkers, reason }, asked when the step starts, named in the log.
// sweep (#390): false when cwd is not a folder the run owns (no worktree): runCommand then stops only
// the command's own tree, not every process running from cwd.
// platform (#400): whose command-line limit the filtered command (with its wrappers) must fit; #553:
// else the files go through a list file (TEST_FILES_ENV, output `files_list`) when the runner reads
// it, else the whole suite runs and `selection.why` and the message say why. A list round whose own
// counts show more than the list (ignoredList; wholeTests: the run's whole suite's test count, 0
// unknown) is reported as a whole run: scope `full`, `list_ignored`, and the why.
// baseCommit (#403): the base commit the round tests on, named in the log's header.
// slot (#455, suite-slot.js): { dir, holder, onWait(holder, queue), onEnd, pollMs, askedAt }, the machine-wide `suite` slot of
// a whole-suite round (not focused, not simulated); without `slot`, nothing is taken.
// onLog({ path, command, base? }) (#465): the log the command writes to (relative to runDir), called
// once the log exists and before anything waits or runs, and again for the base check's log (base: true);
// logPrefix: lines already in the log (a wait for memory), kept before the header.
// confirmedOnBase (#527): the failures the base check confirmed red alone since its last green check
// (base-health-store confirmedFailures); as a list, a failure that fails on the base too is pre-existing
// only when it is listed there, else it counts as the run's own. null: every one is pre-existing (#211).
// lastGreenBase (#736): async () => { dir, commit }, the base's last green commit: a failure red there too stays pre-existing.
// scenarioTotal (#571): the command runs a selection of the E2E scenarios: the project's scenario count
// (-1 unknown); the message says "The selected E2E scenarios (37 of the 686 scenarios)", output `scenarios` { ran, total }.
async function runSuite({ command, cwd, runDir, round, env, mock, mockResult = 'pass', preexisting = [], signal, timeoutMs, stallMs = STALL_MS, history, base, lastGreenBase = null, baseCacheDir, run = runCommand, log = () => {}, files = null, selection = null, logName = null, coverage = false, changedFiles = null, onSpawn = null, testWorkers = null, sweep = true, platform = process.platform, baseCommit = null, slot = null, onLog = null, logPrefix = '', passthrough = [], confirmedOnBase = null, wholeTests, stepId = null, testsPaths = undefined, blockedScripts = [], scenarioTotal = null, baseLogStem = null, flakyList = null, now = () => new Date() }) {
  const logFile = runDir ? path.join(runDir, 'logs', `${logName || `suite-${round}`}.log`) : null;
  const out = {
    kind: 'suite', status: 'blocked', round, scope: 'full', command: null, log: logFile ? path.relative(runDir, logFile).split(path.sep).join('/') : null,
    exit_code: null, duration_ms: 0, timed_out: false, timeout_ms: null, stalled: false, stall_ms: null, idle_ms: null, running: [], passed: null, failed: null, failures: [], flaky: [], preexisting: [], preexisting_failures: [], new_baselines: [], base_check: null, selection, reason: null, message: '',
  };
  let tooLong = null;
  const what = () => (out.scope === 'files' ? `The selected tests (${selectedCount(out.selection?.files?.length ?? files.length, out.selection?.total)})` : tooLong ? `The whole suite (${tooLong})` : Number.isInteger(scenarioTotal) ? selectedScenarios(out, scenarioTotal) : 'The suite');
  const finish = () => {
    const pre = `${out.preexisting.length ? ` (${plural(out.preexisting.length, 'pre-existing failure')} not counted: they fail on the base too)` : ''}${flakyNote(out.flaky)}${generatedNote(out.new_baselines)}`;
    const classes = classesNote(out);
    out.message = out.status === 'pass' ? `${what()} passed in round ${round}${out.command ? ` (\`${out.command}\`)` : ''}${countsNote(out)}${pre}.`
      : out.status === 'fail' ? failMessage(out, { what: what(), round, classes, pre, wholeTests })
        : notRunMessage(out);
    return out;
  };
  // #575: every test command of the project, each in its folder (suite-commands.js); a typed command runs as it is
  const entries = mock || !runDir || !cwd ? null : detectedEntries(command, cwd);
  if (entries) return runEach(entries, arguments[0], runSuite);
  out.command = String(command || '').trim() || (mock ? 'npm test' : detectTestCommand(cwd));
  if (!mock) {
    if (!runDir) out.reason = 'the run has no folder';
    else if (!cwd || !fs.existsSync(cwd)) out.reason = 'the run has no worktree to test';
    else if (!out.command) Object.assign(out, await suiteWithoutCommand(cwd, testsPaths));
    if (out.reason) return finish();
  }
  // #272: the workers asked for now, when this suite step starts (a function: the share of the runs active now)
  const workers = await suiteWorkersNow(testWorkers);
  testWorkers = workers.testWorkers;
  const hist = history?.file && history.project ? { file: history.file, key: `${history.project}\n${out.command}` } : null;
  let measure = true;
  let list = false;
  // #233: the step's own command, before a files round narrows it; the base check filters it to the failing files
  const stepCommand = out.command;
  if (Array.isArray(files)) {
    if (!files.length) {
      out.scope = 'files';
      Object.assign(out, noTestSelected(selection?.why)); // #578: nothing was tested
      return finish();
    }
    ({ measure, tooLong, list } = narrowToFiles(out, { files, mock, coverage, cwd, testWorkers, platform, log }));
  }
  const wrap = (cmd) => (mock ? cmd : cargoNoFailFast(withWorkers(coverage ? coverageCommand(cmd, cwd) : cmd, testWorkers)));
  // #601: the command as given or proposed, before the engine's wrapping (the probe reports this one)
  out.step_command = stepCommand;
  out.command = wrap(out.command);
  // #233: a files round's command already names its files (filteredCommand cannot filter it again): the
  // base check filters the step's whole command, wrapped as a whole round's
  const baseCommand = out.scope === 'files' ? wrap(stepCommand) : out.command;
  const timeoutWhy = roundLimits(out, timeoutMs, stallMs);
  // #414: the suite's temp files go to the run's temp folder, removed when the run ends
  const tmpDir = mock ? null : path.join(runDir, 'tmp');
  if (tmpDir) fs.mkdirSync(tmpDir, { recursive: true });
  // #553: the selection over the command-line limit, for this command only
  const listEnv = writeFileList(out, { list, tmpDir, files, logName, round, runDir });
  const childEnv = mock ? null : suiteEnv(env || process.env, { locksDir: path.join(runDir, 'locks'), testWorkers, tmpDir, passthrough });
  if (childEnv) Object.assign(childEnv.env, venvEnv(cwd, childEnv.env)); // #575: the checkout's Python .venv
  if (logFile) {
    writeLogHeader(logFile, out, { mock, childEnv, timeoutWhy, baseCommit, logPrefix, workers });
    onLog?.({ path: out.log, command: out.command, timeout_ms: out.timeout_ms, stall_ms: out.stall_ms });
  }
  // #455: a whole-suite round waits for the machine-wide suite slot; the wait is not the round's time
  const runRound = await suiteSlotRun({ slot, mock, scope: out.scope, signal, logFile, run, out });
  const t0 = Date.now();
  let text = '';
  if (mock) {
    if (mockResult === 'not_run') { Object.assign(out, noTests()); return finish(); }
    if (mockResult === 'blocked') { out.reason = '(simulated) the test command was not found'; return finish(); }
    await e2eSuiteDelay(stepId, signal);
    const r = mockSuite(mockResult, preexisting);
    out.exit_code = r.code;
    text = r.text;
    if (logFile) fs.appendFileSync(logFile, text);
  } else {
    log('info', `suite: ${out.command} (round ${round}, ${limitLabel(out)}, log ${out.log})`);
    const r = await runRound({ command: out.command, cwd, env: { ...childEnv.env, CRAFTORIO_TEST_HUMAN_LOG: humanLog(logFile), ...listEnv }, timeoutMs: out.timeout_ms, stallMs: out.stall_ms, signal, logFile, ...optionalRunArgs({ onSpawn, sweep }) });
    takeRound(out, r);
    try { text = fs.readFileSync(logFile, 'utf8'); } catch { text = ''; }
    // agent mode (#219): the log holds the JSON, the human-readable report is next to it
    const report = parseAgentReport(clean(text));
    if (report?.files) out.file_counts = report.files;
    if (report && fs.existsSync(humanLog(logFile))) out.human_log = path.relative(runDir, humanLog(logFile)).split(path.sep).join('/');
    // #575: Python modules that are not installed: the round says so, it is not the code's failure
    const missing = r.timedOut ? null : missingPythonDeps(out.command, clean(text), r.code, cwd);
    if (missing) { Object.assign(out, missing, { exit_code: r.code, duration_ms: Date.now() - t0 }); return finish(); }
    // the command itself is missing: the shell's exit code, or on Windows (any language, #67) its program exists nowhere
    if (r.code == null && r.error && !r.timedOut) { out.reason = `the command could not start: ${r.error}`; out.duration_ms = Date.now() - t0; return finish(); }
    if (isMissingCode(r.code, platform) ? !parseFailures(text, { cwd }).length : !testsRan(text, cwd) && programMissing(out.command, { ...r, cwd, env: childEnv.env, platform })) {
      out.reason = `the command was not found (\`${out.command}\`, exit ${r.code})`;
      out.duration_ms = Date.now() - t0;
      return finish();
    }
    out.reason = shellRefusal(r, text, report, cwd);
    if (out.reason) { out.duration_ms = Date.now() - t0; return finish(); }
  }
  out.duration_ms = Date.now() - t0;
  // #578: the command ended and ran no test: never a pass, nor a duration the next timeouts learn from
  if (endedWithNoTest(out, text, signal)) { Object.assign(out, noTestRan(out.command)); return finish(); }
  // a run that ended (not cut by the timeout, not cancelled) measures the suite for the next timeouts
  if (!mock && measure && !out.timed_out && !signal?.aborted) recordDuration(hist, out.duration_ms);
  Object.assign(out, parseCounts(text));
  tooLong = listIgnored(out, { list, files, wholeTests, log, tooLong });
  // agent mode (#219): the coverage table is in the human-readable report
  let human = '';
  if (out.human_log) { try { human = fs.readFileSync(path.join(runDir, out.human_log), 'utf8'); } catch { human = ''; } }
  const cov = saveCoverage(`${clean(text)}\n${clean(human)}`, runDir, changedFiles);
  if (cov) out.coverage = cov;
  if (out.exit_code === 0 && !out.timed_out) { out.status = 'pass'; return finish(); }
  const parsed = failuresIn(text, cwd, stepCommand); // #696: a baseline Playwright had to write is not a failure
  const { failures, generated } = splitMissingBaselines(parsed, (p) => fileOf(p, cwd));
  out.new_baselines = generated;
  out.preexisting = failures.filter((f) => preexisting.some((p) => sameTest(f, p)));
  out.failures = failures.filter((f) => !out.preexisting.includes(f));
  // #146: a file that failed only under the whole round's load (it passes alone) is flaky, not counted
  await rerunFlaky(out, { mock, childEnv, cwd, signal, run, runDir, logName, round, history, log, cmdArgs: optionalRunArgs({ onSpawn, sweep }), changedFiles, flaky: { listPath: flakyList, platform, now, step: stepId } });
  // a timed-out round (#396): the files still running, rerun alone on the branch (and on the base)
  const alone = await rerunTimedOut(out, {
    preexisting, cwd, env: childEnv?.env, base, signal, run, runDir, logName, round, history, log, cmdArgs: optionalRunArgs({ onSpawn, sweep }),
  });
  // the failures the run does not know yet: do they fail on the base too? (#211)
  if (out.failures.length && (base || mock) && !signal?.aborted) {
    const where = (name) => ({ command: baseCommand, cwd, mock, signal, run, timeoutMs: out.timeout_ms, stallMs: out.stall_ms, runDir, cacheDir: baseCacheDir, log, platform, onLog, logFile: logFile ? path.join(runDir, 'logs', `${name}.log`) : null,
      env: childEnv ? { ...childEnv.env, CRAFTORIO_TEST_HUMAN_LOG: humanLog(path.join(runDir, 'logs', `${name}.log`)) } : undefined });
    const baseStem = baseLogStem || `suite-${round}`; // #575: each detected command's own base logs
    const { onBase: redOnBase, info } = await checkOnBase({ ...where(`${baseStem}-base`), failures: out.failures, base });
    out.base_check = info;
    // #527: confirmed alone by a base check; #736: and red on the base's last green commit too (suite-last-green.js)
    const onBase = await excusedOnBase({ redOnBase, confirmedOnBase, lastGreenBase, sameTest, out, log, recheck: (failures, green) => checkOnBase({ ...where(`${baseStem}-last-green`), failures, base: green }) });
    if (onBase.length) {
      const where = info.commit && !String(info.commit).startsWith('(') ? ` (${String(info.commit).slice(0, 8)})` : '';
      out.preexisting.push(...onBase);
      out.failures = out.failures.filter((f) => !onBase.includes(f));
      out.preexisting_failures = onBase.map((f) => ({ test: f.test, file: f.file, reason: `fails on the base too${where}: ${String(f.error || '').split('\n')[0]}`.replace(/: $/, '') }));
    }
  }
  if (alone) out.failures.push(...alone.entries);
  else if (out.timed_out) {
    const still = out.running.length ? ` Still running: ${out.running.join(', ')}.` : '';
    out.failures.push({ test: '(the whole suite)', file: '', error: stoppedError(out, still, wholeTests) });
  } else if (!parsed.length) {
    // failed with nothing the parser knows: the end of the log says why
    const tail = clean(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-ERROR_LINES).join('\n');
    out.failures.push({ test: '(unrecognized failure)', file: '', error: `exit ${out.exit_code ?? '?'}${tail ? `: ${tail}` : ''}`.slice(0, 400) });
  }
  await classifyOutput(out, { mock, cwd, changedFiles, stepId });
  // #570: a stopped round none of whose tests failed (nothing for a healer or a developer to fix)
  markNoFailedTest(out);
  Object.assign(out, { status: out.failures.length ? 'fail' : 'pass' }, environmentFailure(out.failures, blockedScripts)); // #232: blockedScripts
  return finish();
}

// How one round of a suite step ran (#324), e.g. "focused on 2 files: 12 scenarios (12 passed, 0
// failed), 1.5 min; then whole: 193 scenarios (193 passed, 0 failed), 44.0 min" or "whole: …",
// with the commit the round tested (#364, "; at abc1234") and, for a focused round that completed
// without a whole rerun, the whole run its result rests on; '' when the output is not a suite's.
function suiteScope(output, noun = 'test') {
  if (output?.kind !== 'suite') return '';
  const part = (o, what) => {
    const counts = o.passed == null && o.failed == null ? `${noun}s unknown` : `${plural((o.passed || 0) + (o.failed || 0), noun)} (${o.passed || 0} passed, ${o.failed || 0} failed)`;
    return `${what}: ${counts}, ${(Number(o.duration_ms || 0) / 60e3).toFixed(1)} min`;
  };
  const focused = (files) => `focused on ${plural((files || []).length, 'file')}`;
  const short = (sha) => String(sha).slice(0, 7);
  let text = output.whole_run?.commit
    ? `${part(output.affected || output, focused(output.affected?.files || output.selection?.files))}; no whole rerun, round ${output.whole_run.round}'s whole run (${short(output.whole_run.commit)}) stands for the other files`
    : output.affected
      ? `${part(output.affected, focused(output.affected.files))}; then ${part(output, 'whole')}`
      : part(output, output.scope === 'files' ? focused(output.selection?.files) : 'whole');
  if (output.commit) text += `; at ${short(output.commit)}`;
  return text;
}

// A suite output for a prompt or a gate's message: the result, the log and one line per failing
// test (file, error's first line); '' when the output is not a suite's.
function suiteMessage(output) {
  if (output?.kind !== 'suite') return '';
  const lines = [output.message];
  if (output.passed != null) lines.push(`Passed: ${output.passed}, failed: ${output.failed}.`);
  // which files ran and why (#212: "test/a.test.js: imports src/a.js"), at most SELECTION_LINES
  const sel = output.selection;
  if (sel && output.scope === 'files') {
    lines.push(`Chosen: ${sel.why}`);
    for (const f of (sel.files || []).slice(0, SELECTION_LINES)) lines.push(`- ${f}${sel.reasons?.[f] ? `: ${sel.reasons[f]}` : ''}`);
    if ((sel.files || []).length > SELECTION_LINES) lines.push(`- … and ${sel.files.length - SELECTION_LINES} more`);
  } else if (sel?.why) lines.push(`Whole suite: ${sel.why}`);
  if (output.failures?.length) lines.push('Failures:');
  for (const f of output.failures || []) lines.push(`- ${f.test}${f.file ? ` (${f.file}${f.line ? `:${f.line}` : ''})` : ''}${f.error ? `: ${String(f.error).split('\n')[0]}` : ''}${f.trace ? ` [trace: ${f.trace}]` : ''}${f.class ? ` [${f.class}: ${f.class_reason}]` : ''}`);
  if (output.human_log && output.failures?.length) lines.push(`Human-readable report (read only the lines you need): ${output.human_log}`);
  lines.push(...flakyLines(output.flaky)); // #146
  if (output.preexisting?.length) {
    lines.push('Also failing on the base (reported, not chased):');
    for (const f of output.preexisting) lines.push(`- ${f.test}${f.file ? ` (${f.file})` : ''}`);
  }
  lines.push(...generatedLines(output.new_baselines)); // #696: the baselines Playwright wrote, for the UI review
  return lines.join('\n');
}

// The red check of tests written before the code (#220, a suite step's `files` + `expect: red`):
// of the test `files` that ran, which fail as they should (red), which already pass (green: they
// guard existing behaviour or are wrong; partly_green: a red file with some tests passing, from
// the agent reporter's per-file counts) and which could not run (broken: a syntax error, a crash
// before their tests, a run nothing could be read from). Simulation: mockResult pass = all green,
// broken = all broken, anything else = all red. → { red, green, partly_green, broken: [{ file, error }] }
function redCheck(output, files, { mock, mockResult } = {}) {
  const out = { red: [], green: [], partly_green: [], broken: [] };
  if (mock) {
    if (mockResult === 'pass') out.green = [...files];
    else if (mockResult === 'broken') out.broken = files.map((file) => ({ file, error: '(simulated) SyntaxError: Unexpected token' }));
    else out.red = [...files];
    return out;
  }
  const all = [...(output?.failures || []), ...(output?.preexisting || [])];
  const unreadable = all.some((f) => /^\((unrecognized failure|the whole suite|the test runner)\)$/.test(f.test));
  const countsOf = (file) => Object.entries(output?.file_counts || {}).find(([f]) => sameFile(f, file))?.[1];
  for (const file of files) {
    const fails = all.filter((f) => sameFile(f.file, file));
    const crash = fails.find((f) => f.kind === 'file' || sameFile(f.test, file));
    if (crash || (unreadable && !fails.length)) {
      out.broken.push({ file, error: String(crash?.error || all[0]?.error || 'the run failed without a recognizable failure').split('\n')[0] });
    } else if (!fails.length) out.green.push(file);
    else {
      out.red.push(file);
      const c = countsOf(file);
      if (c?.passed) out.partly_green.push({ file, passed: c.passed, failed: c.failed });
    }
  }
  return out;
}

module.exports = {
  cargoNoFailFast,
  cargoTestWith,
  checkOnBase,
  checkoutEnv,
  coverageCommand,
  detectTestCommand,
  detectTestCommands,
  FILE_TIMEOUT_MS,
  filteredCommand,
  GRADLE_BUILD_FILES,
  isFullSuiteCommand,
  isPlainCargoTest,
  joinTestCommands,
  parseCounts,
  parseFailures,
  PYTHON_PROJECT_FILES,
  redCheck,
  runCommand,
  runFileAlone,
  runningTestFiles,
  runSuite,
  saveCoverage,
  STALL_MS,
  SUITE_TIMEOUT_MS,
  suiteDurations,
  suiteEnv,
  suiteMessage,
  suiteScope,
  suiteTimeout,
  treeMoved,
  withWorkers,
};
