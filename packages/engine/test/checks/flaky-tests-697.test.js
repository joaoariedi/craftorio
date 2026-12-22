// #697: the project's known flaky tests (packages/engine/engine/flaky-tests.js). Acceptance tests written
// before the code. The module keeps the list in one JSON file whose path the caller gives (`listPath`); a
// missing file is an empty list. A test is identified by `{ file, test }` (test file path + test name).
// - recordFlaky(listPath, { file, test, platform, at, source }) → the entry after the update. source: 'run' |
//   'ci'; at: an ISO string. Entry: { file, test, count, platforms: [unique], last_at, times: [ISO], green_streak }.
//   First record: count 1; again: count + 1, the platform added if new, last_at updated, green_streak back to 0.
// - knownFlaky(listPath, { file, test }) → the entry or null.
// - recordGreen(listPath, { file, test }) → the entry, or null when it left the list: green_streak + 1; at
//   FLAKY_GREEN_TO_LEAVE (exported, 20) green in a row the entry leaves the list.
// - removeFlaky(listPath, { file, test }) → true when removed (fixed), false when absent.
// - flakyRanking(listPath) → the entries by count, highest first (ties: the latest last_at first).
// - ciFlakyRerun(listPath, jobs), jobs [{ id, name, failures: [{ file, test }] }] (the red CI jobs) →
//   { rerun: [job ids], reason }: every red job only when EVERY failure of every red job is a known flaky
//   test; any unknown failure, or a red job with no recognised failure → rerun: [].
// - recordCiRerun(listPath, { jobs, passed, platform, at }) (the jobs re-run once; passed: the re-run went
//   green) → passed: each failure recorded flaky with source 'ci'; not passed: the list unchanged. Returns the
//   updated entries ([] when not passed).
// The module is required inside each test (load()), so this file loads before the module exists.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const load = () => require('../../engine/flaky-tests');

function listPathOf(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flaky-697-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return path.join(dir, 'flaky-tests.json');
}

const LOAD = { file: 'test/load.test.js', test: 'loads under load' };
const OTHER = { file: 'test/other.test.js', test: 'other thing' };
const at = (day, hour = 12) => new Date(Date.UTC(2026, 11, day, hour)).toISOString();
const json = (v) => JSON.stringify(v);

test('#697 a missing list file is an empty list', (t) => {
  const { knownFlaky, flakyRanking } = load();
  const listPath = listPathOf(t);
  assert.equal(knownFlaky(listPath, LOAD), null);
  assert.deepEqual(flakyRanking(listPath), []);
});

test('#697 the first record of a flaky test enters the list with count 1, its platform and the time', (t) => {
  const { recordFlaky, knownFlaky } = load();
  const listPath = listPathOf(t);
  const entry = recordFlaky(listPath, { ...LOAD, platform: 'linux', at: at(10), source: 'run' });
  assert.equal(entry.file, LOAD.file);
  assert.equal(entry.test, LOAD.test);
  assert.equal(entry.count, 1);
  assert.deepEqual(entry.platforms, ['linux']);
  assert.equal(entry.last_at, at(10));
  assert.deepEqual(entry.times, [at(10)]);
  assert.equal(entry.green_streak, 0);
  assert.ok(fs.existsSync(listPath), 'the list is written to the file the caller gave');
  const known = knownFlaky(listPath, LOAD);
  assert.ok(known, 'the recorded test is now known flaky');
  assert.equal(known.count, 1);
});

test('#697 recording the same test again counts it, adds a new platform once and moves last_at', (t) => {
  const { recordFlaky, knownFlaky } = load();
  const listPath = listPathOf(t);
  recordFlaky(listPath, { ...LOAD, platform: 'linux', at: at(8), source: 'run' });
  recordFlaky(listPath, { ...LOAD, platform: 'win32', at: at(9), source: 'ci' });
  const entry = recordFlaky(listPath, { ...LOAD, platform: 'linux', at: at(10), source: 'run' });
  assert.equal(entry.count, 3);
  assert.deepEqual([...entry.platforms].sort(), ['linux', 'win32'], `each platform once: ${json(entry.platforms)}`);
  assert.equal(entry.last_at, at(10));
  assert.deepEqual([...entry.times].sort(), [at(8), at(9), at(10)]);
  assert.equal(knownFlaky(listPath, LOAD).count, 3);
});

test('#697 a test is known by its file and its name: another test of the same file, or another file, is not known', (t) => {
  const { recordFlaky, knownFlaky } = load();
  const listPath = listPathOf(t);
  recordFlaky(listPath, { ...LOAD, platform: 'linux', at: at(10), source: 'run' });
  assert.equal(knownFlaky(listPath, { file: LOAD.file, test: 'another test' }), null);
  assert.equal(knownFlaky(listPath, { file: 'test/elsewhere.test.js', test: LOAD.test }), null);
});

test('#697 19 green in a row keep the test in the list; the 20th takes it out', (t) => {
  const { recordFlaky, recordGreen, knownFlaky, FLAKY_GREEN_TO_LEAVE } = load();
  assert.equal(FLAKY_GREEN_TO_LEAVE, 20);
  const listPath = listPathOf(t);
  recordFlaky(listPath, { ...LOAD, platform: 'linux', at: at(10), source: 'run' });
  let entry = null;
  for (let i = 0; i < 19; i += 1) entry = recordGreen(listPath, LOAD);
  assert.ok(entry, 'still in the list after 19 green');
  assert.equal(entry.green_streak, 19);
  assert.ok(knownFlaky(listPath, LOAD), 'still known flaky after 19 green');
  assert.equal(recordGreen(listPath, LOAD), null, 'the 20th green in a row takes it out');
  assert.equal(knownFlaky(listPath, LOAD), null);
});

test('#697 a flaky failure between greens starts the streak again', (t) => {
  const { recordFlaky, recordGreen, knownFlaky } = load();
  const listPath = listPathOf(t);
  recordFlaky(listPath, { ...LOAD, platform: 'linux', at: at(9), source: 'run' });
  for (let i = 0; i < 10; i += 1) recordGreen(listPath, LOAD);
  const again = recordFlaky(listPath, { ...LOAD, platform: 'linux', at: at(10), source: 'run' });
  assert.equal(again.green_streak, 0);
  assert.equal(again.count, 2);
  let entry = null;
  for (let i = 0; i < 19; i += 1) entry = recordGreen(listPath, LOAD);
  assert.ok(entry, `19 green after the reset keep it in the list: ${json(entry)}`);
  assert.equal(entry.green_streak, 19);
  assert.ok(knownFlaky(listPath, LOAD));
});

test('#697 a green of a test not in the list adds nothing', (t) => {
  const { recordGreen, flakyRanking } = load();
  const listPath = listPathOf(t);
  assert.equal(recordGreen(listPath, LOAD), null);
  assert.deepEqual(flakyRanking(listPath), []);
});

test('#697 a fixed test is removed from the list; removing it again says it was not there', (t) => {
  const { recordFlaky, removeFlaky, knownFlaky } = load();
  const listPath = listPathOf(t);
  recordFlaky(listPath, { ...LOAD, platform: 'linux', at: at(10), source: 'run' });
  recordFlaky(listPath, { ...OTHER, platform: 'linux', at: at(10), source: 'run' });
  assert.equal(removeFlaky(listPath, LOAD), true);
  assert.equal(knownFlaky(listPath, LOAD), null);
  assert.ok(knownFlaky(listPath, OTHER), 'the other entries stay');
  assert.equal(removeFlaky(listPath, LOAD), false);
});

test('#697 the ranking lists the most frequent first, the latest first on a tie', (t) => {
  const { recordFlaky, flakyRanking } = load();
  const listPath = listPathOf(t);
  const third = { file: 'test/third.test.js', test: 'third' };
  for (const day of [1, 2, 3]) recordFlaky(listPath, { ...LOAD, platform: 'linux', at: at(day), source: 'run' });
  recordFlaky(listPath, { ...OTHER, platform: 'linux', at: at(9), source: 'run' });
  for (const day of [4, 5, 6]) recordFlaky(listPath, { ...third, platform: 'linux', at: at(day), source: 'run' });
  const ranking = flakyRanking(listPath);
  assert.deepEqual(ranking.map((e) => e.file), ['test/third.test.js', LOAD.file, OTHER.file]);
  assert.deepEqual(ranking.map((e) => e.count), [3, 3, 1]);
});

const JOB_A = { id: 101, name: 'unit (ubuntu)', failures: [LOAD] };
const JOB_B = { id: 102, name: 'e2e (shard 2/4)', failures: [OTHER] };

test('#697 a red CI whose only failures are known flaky tests reruns those jobs once', (t) => {
  const { recordFlaky, ciFlakyRerun } = load();
  const listPath = listPathOf(t);
  recordFlaky(listPath, { ...LOAD, platform: 'linux', at: at(9), source: 'run' });
  recordFlaky(listPath, { ...OTHER, platform: 'linux', at: at(9), source: 'ci' });
  const res = ciFlakyRerun(listPath, [JOB_A, JOB_B]);
  assert.deepEqual([...res.rerun].sort(), [101, 102]);
  assert.equal(typeof res.reason, 'string');
  assert.ok(res.reason.length > 0, 'the run can say why it reruns the jobs');
});

test('#697 a red CI with one failure that is not a known flaky test reruns nothing', (t) => {
  const { recordFlaky, ciFlakyRerun } = load();
  const listPath = listPathOf(t);
  recordFlaky(listPath, { ...LOAD, platform: 'linux', at: at(9), source: 'run' });
  const res = ciFlakyRerun(listPath, [JOB_A, JOB_B]);
  assert.deepEqual(res.rerun, []);
  const mixed = ciFlakyRerun(listPath, [{ ...JOB_A, failures: [LOAD, { file: LOAD.file, test: 'a real failure' }] }]);
  assert.deepEqual(mixed.rerun, [], 'a job with a known flaky failure and a real one is not rerun');
});

test('#697 a red CI job with no recognised failure is never rerun as flaky', (t) => {
  const { recordFlaky, ciFlakyRerun } = load();
  const listPath = listPathOf(t);
  recordFlaky(listPath, { ...LOAD, platform: 'linux', at: at(9), source: 'run' });
  assert.deepEqual(ciFlakyRerun(listPath, [JOB_A, { id: 103, name: 'lint', failures: [] }]).rerun, []);
  assert.deepEqual(ciFlakyRerun(listPath, []).rerun, []);
});

test('#697 a CI rerun that went green updates the list: each failure counted once more, with the CI platform and time', (t) => {
  const { recordFlaky, recordCiRerun, knownFlaky } = load();
  const listPath = listPathOf(t);
  for (const day of [7, 8, 9]) recordFlaky(listPath, { ...LOAD, platform: 'linux', at: at(day), source: 'run' });
  recordFlaky(listPath, { ...OTHER, platform: 'linux', at: at(9), source: 'run' });
  const updated = recordCiRerun(listPath, { jobs: [JOB_A, JOB_B], passed: true, platform: 'win32', at: at(11) });
  assert.deepEqual(updated.map((e) => e.file).sort(), [LOAD.file, OTHER.file]);
  const load1 = knownFlaky(listPath, LOAD);
  assert.equal(load1.count, 4);
  assert.equal(load1.last_at, at(11));
  assert.ok(load1.platforms.includes('win32'), `the CI's platform is added: ${json(load1.platforms)}`);
  assert.equal(knownFlaky(listPath, OTHER).count, 2);
});

test('#697 a CI rerun that stayed red leaves the list unchanged', (t) => {
  const { recordFlaky, recordCiRerun } = load();
  const listPath = listPathOf(t);
  recordFlaky(listPath, { ...LOAD, platform: 'linux', at: at(9), source: 'run' });
  recordFlaky(listPath, { ...OTHER, platform: 'linux', at: at(9), source: 'run' });
  const before = fs.readFileSync(listPath, 'utf8');
  assert.deepEqual(recordCiRerun(listPath, { jobs: [JOB_A, JOB_B], passed: false, platform: 'linux', at: at(11) }), []);
  assert.equal(fs.readFileSync(listPath, 'utf8'), before);
});

// recordRoundGreen(listPath, output, { stepId }) (review of #697): a whole round that passed is a green only for
// the listed tests that round runs. An entry remembers the step that recorded it (recordFlaky's `step`: 'suite',
// 'e2e'…): a round of another step never counts for it. A round that ran only part of the E2E scenarios
// (runSuite's `scenarios: { ran, total }` with ran < total) is no green either.
const SCENARIO = { file: 'features/backlog.feature', test: 'Backlog › Kanban board @issue-223' };
const fullRound = (over = {}) => ({ status: 'pass', scope: 'full', command: 'npm test', failures: [], flaky: [], ...over });

test('#697 a passing round of the unit suite counts a green for its own flaky tests, never for one the e2e step recorded', (t) => {
  const { recordFlaky, recordRoundGreen, knownFlaky } = load();
  const listPath = listPathOf(t);
  recordFlaky(listPath, { ...LOAD, platform: 'linux', at: at(10), source: 'run', step: 'suite' });
  recordFlaky(listPath, { ...SCENARIO, platform: 'linux', at: at(10), source: 'run', step: 'e2e' });
  recordRoundGreen(listPath, fullRound(), { stepId: 'suite' });
  assert.equal(knownFlaky(listPath, LOAD).green_streak, 1, 'the unit test ran green in the round');
  assert.equal(knownFlaky(listPath, SCENARIO).green_streak, 0, 'the unit suite does not run the scenario');
});

test('#697 a passing E2E round counts a green for the scenarios the e2e step recorded, not for the unit suite\'s tests', (t) => {
  const { recordFlaky, recordRoundGreen, knownFlaky } = load();
  const listPath = listPathOf(t);
  recordFlaky(listPath, { ...LOAD, platform: 'linux', at: at(10), source: 'run', step: 'suite' });
  recordFlaky(listPath, { ...SCENARIO, platform: 'linux', at: at(10), source: 'run', step: 'e2e' });
  recordRoundGreen(listPath, fullRound({ command: 'npm run test:e2e' }), { stepId: 'e2e' });
  assert.equal(knownFlaky(listPath, SCENARIO).green_streak, 1);
  assert.equal(knownFlaky(listPath, LOAD).green_streak, 0);
});

test('#697 an E2E round that ran only some of the scenarios is no green for a listed scenario', (t) => {
  const { recordFlaky, recordRoundGreen, knownFlaky } = load();
  const listPath = listPathOf(t);
  recordFlaky(listPath, { ...SCENARIO, platform: 'linux', at: at(10), source: 'run', step: 'e2e' });
  recordRoundGreen(listPath, fullRound({ command: 'npm run test:e2e -- --grep "@issue-12(?![0-9])"', scenarios: { ran: 3, total: 40 } }), { stepId: 'e2e' });
  assert.equal(knownFlaky(listPath, SCENARIO).green_streak, 0);
});

test('#697 a red round, or one that met the test as flaky again, is no green for it', (t) => {
  const { recordFlaky, recordRoundGreen, knownFlaky } = load();
  const listPath = listPathOf(t);
  recordFlaky(listPath, { ...LOAD, platform: 'linux', at: at(10), source: 'run', step: 'suite' });
  recordRoundGreen(listPath, fullRound({ status: 'fail', failures: [{ file: 'test/x.test.js', test: 'x' }] }), { stepId: 'suite' });
  recordRoundGreen(listPath, fullRound({ flaky: [{ file: LOAD.file, failures: [{ ...LOAD }], alone: { status: 'pass' } }] }), { stepId: 'suite' });
  assert.equal(knownFlaky(listPath, LOAD).green_streak, 0);
});
