// #697: a known flaky test runs again once, alone and recorded, instead of stopping the run
// (packages/engine/engine/suite-step.js runSuite + suiteMessage; the list is
// packages/engine/engine/flaky-tests.js, see test/checks/flaky-tests-697.test.js for its interface).
// Acceptance tests written before the code. #146 already reruns each failed file alone once
// (suite-flaky-alone-146.test.js); here, the project's list of known flaky tests on top of it:
// - runSuite's new options: `flakyList` (the list's JSON path), `platform` (already an option: 'linux'
//   here) and `now: () => Date` (the run's clock, so "this week" is deterministic: the 7 days up to now).
// - A test that fails in the round and passes alone is recorded in the list (source 'run', at now): an
//   unknown one enters it with count 1, a known one counts once more. Its out.flaky entry says so
//   (`known: true`, `count`), and suiteMessage(out) says "passed alone" and how often this week
//   ("4th time this week").
// - A known flaky test that fails alone is a real failure, as today; the list is unchanged.
// - A failure of a test file the change touches (changedFiles() returns it) is never flaky, even when it
//   passes alone or is already in the list: it stays a failure and is not recorded.
// runSuite runs with a stubbed `run` (the child-process boundary), as in the #146 file: no real process.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { runSuite, suiteMessage } = require('../../engine/suite-step');

const load = () => require('../../engine/flaky-tests');

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();

function tmp(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

const FILES = {
  'src/a.js': 'module.exports = 1;\n',
  'test/a.test.js': "require('node:test');\nrequire('../src/a.js');\n",
  'test/load.test.js': "require('node:test');\n",
};

function setup(t) {
  const cwd = tmp(t, 'suite-697-branch-');
  git(cwd, 'init', '-q');
  for (const [f, text] of Object.entries(FILES)) {
    fs.mkdirSync(path.join(cwd, path.dirname(f)), { recursive: true });
    fs.writeFileSync(path.join(cwd, f), text);
  }
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', 'branch');
  const listDir = tmp(t, 'suite-697-list-');
  return { cwd, runDir: tmp(t, 'suite-697-run-'), listPath: path.join(listDir, 'flaky-tests.json') };
}

const failureText = (file, name) => `✖ failing tests:\n\ntest at ${file}:3:1\n✖ ${name} (1ms)\n  Error: ${name} broke\n\n`;
const TEST_FILE = /test\/[\w.-]+\.test\.js/g;

// The round (a command naming no test file) fails `failing`; a command naming test files is a rerun
// alone, each named file passing or failing as `alone[file]` says.
function fakeUnitRun({ failing, alone }) {
  const calls = [];
  const run = async ({ command, logFile }) => {
    const files = String(command).match(TEST_FILE) || [];
    calls.push({ command, files });
    if (!files.length) {
      fs.appendFileSync(logFile, `${failing.map((f) => failureText(f, `${path.basename(f)} test`)).join('')}ℹ pass 3\nℹ fail ${failing.length}\n`);
      return { code: 1, timedOut: false, error: null };
    }
    const red = files.filter((f) => alone[f] === 'fail');
    fs.appendFileSync(logFile, `${red.map((f) => failureText(f, `${path.basename(f)} test`)).join('')}ℹ pass ${files.length - red.length}\nℹ fail ${red.length}\n`);
    return { code: red.length ? 1 : 0, timedOut: false, error: null };
  };
  return { run, calls };
}

// the run's clock: "this week" is the 7 days up to NOW
const NOW = new Date('2026-12-11T12:00:00Z');
const daysAgo = (n) => new Date(NOW.getTime() - n * 86400e3).toISOString();
// the failing test, as the fake runner names it
const LOAD = { file: 'test/load.test.js', test: 'load.test.js test' };

// three earlier flaky failures of LOAD this week (1, 2 and 3 days before NOW)
function seedKnown(listPath) {
  const { recordFlaky } = load();
  for (const n of [3, 2, 1]) recordFlaky(listPath, { ...LOAD, platform: 'linux', at: daysAgo(n), source: 'run' });
}

async function unitSuite(s, { failing, alone, changed = ['src/a.js'] }) {
  const { run, calls } = fakeUnitRun({ failing, alone });
  const out = await runSuite({
    command: 'npm test', cwd: s.cwd, runDir: s.runDir, round: 1, run,
    timeoutMs: 30e3, changedFiles: () => changed,
    flakyList: s.listPath, platform: 'linux', now: () => NOW,
  });
  return { out, calls };
}

const rerunsOf = (calls, file) => calls.filter((c) => c.files.length === 1 && c.files[0] === file);
const flakyFiles = (out) => (Array.isArray(out.flaky) ? out.flaky.map((f) => f.file) : []);
const json = (v) => JSON.stringify(v);

test('#697 a known flaky test that fails in the round and passes alone: the run goes on, the list counts it and the message says "passed alone, 4th time this week"', async (t) => {
  const s = setup(t);
  seedKnown(s.listPath);
  const { out, calls } = await unitSuite(s, { failing: [LOAD.file], alone: { [LOAD.file]: 'pass' } });
  assert.equal(rerunsOf(calls, LOAD.file).length, 1, `it reruns alone once: ${json(calls.map((c) => c.command))}`);
  assert.equal(out.status, 'pass');
  assert.equal(out.failures.some((f) => f.file === LOAD.file), false, `not a failure: ${json(out.failures)}`);
  assert.deepEqual(flakyFiles(out), [LOAD.file]);
  assert.equal(out.flaky[0].known, true, `the entry says it is a known flaky test: ${json(out.flaky[0])}`);
  assert.equal(out.flaky[0].count, 4, `the entry carries the list's count: ${json(out.flaky[0])}`);
  const entry = load().knownFlaky(s.listPath, LOAD);
  assert.equal(entry && entry.count, 4, `the list counts it once more: ${json(entry)}`);
  assert.equal(entry.last_at, NOW.toISOString());
  const message = suiteMessage(out);
  assert.match(message, /passed alone/i, message);
  assert.match(message, /4th time this week/i, message);
  assert.match(message, /test\/load\.test\.js/, message);
});

test('#697 a known flaky test that fails alone too is a real failure, as today, and the list is unchanged', async (t) => {
  const s = setup(t);
  seedKnown(s.listPath);
  const { out, calls } = await unitSuite(s, { failing: [LOAD.file], alone: { [LOAD.file]: 'fail' } });
  assert.equal(rerunsOf(calls, LOAD.file).length, 1, `it reruns alone exactly once: ${json(calls.map((c) => c.command))}`);
  assert.equal(out.status, 'fail');
  assert.ok(out.failures.some((f) => f.file === LOAD.file && f.test === LOAD.test), `the failure is kept: ${json(out.failures)}`);
  assert.deepEqual(flakyFiles(out), []);
  assert.equal(load().knownFlaky(s.listPath, LOAD).count, 3);
});

test('#697 a test file the change touches that fails in the round is never flaky, even when it passes alone: a failure, not recorded', async (t) => {
  const s = setup(t);
  const { out } = await unitSuite(s, { failing: [LOAD.file], alone: { [LOAD.file]: 'pass' }, changed: ['src/a.js', LOAD.file] });
  assert.equal(out.status, 'fail', `a failure in the change is never excused as flaky: ${json(out.flaky)}`);
  assert.ok(out.failures.some((f) => f.file === LOAD.file && f.test === LOAD.test), `the failure is kept: ${json(out.failures)}`);
  assert.deepEqual(flakyFiles(out), []);
  assert.equal(load().knownFlaky(s.listPath, LOAD), null, 'not recorded in the list');
});

test('#697 a known flaky test whose file the change touches is never flaky either: a failure, the list unchanged', async (t) => {
  const s = setup(t);
  seedKnown(s.listPath);
  const { out } = await unitSuite(s, { failing: [LOAD.file], alone: { [LOAD.file]: 'pass' }, changed: ['src/a.js', LOAD.file] });
  assert.equal(out.status, 'fail');
  assert.ok(out.failures.some((f) => f.file === LOAD.file && f.test === LOAD.test), `the failure is kept: ${json(out.failures)}`);
  assert.deepEqual(flakyFiles(out), []);
  assert.equal(load().knownFlaky(s.listPath, LOAD).count, 3);
});

test('#697 an unknown test that fails in the round and passes alone enters the list: count 1, this platform, now', async (t) => {
  const s = setup(t);
  const { out } = await unitSuite(s, { failing: [LOAD.file], alone: { [LOAD.file]: 'pass' } });
  assert.equal(out.status, 'pass');
  assert.deepEqual(flakyFiles(out), [LOAD.file]);
  const entry = load().knownFlaky(s.listPath, LOAD);
  assert.ok(entry, 'the test enters the list');
  assert.equal(entry.count, 1);
  assert.deepEqual(entry.platforms, ['linux']);
  assert.equal(entry.last_at, NOW.toISOString());
});
