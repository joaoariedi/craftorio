// #697 on the PR: a red CI whose only failures are the project's known flaky tests is re-run once for those jobs
// (packages/engine/engine/pr-watcher.js observe(memory, snapshot, { flakyRerun })). flakyRerun(jobs) decides
// (flaky-tests.js ciFlakyRerun on a temp list here); observe reads each red job's failures from its log.
// - the first red poll of a head whose failed jobs only show known flaky tests: no agent, action 'rerun' of those
//   jobs, a reason that says so;
// - the re-run green: status 'passed', `flaky_passed` lists the jobs and their failures (watchPr records them);
// - the re-run red again: the agent is woken (ci_failed), as for any failure; nothing to record;
// - once per head: a second red on the same head is never re-run again;
// - a red job whose log names no test file (no recognised failure) is never a flaky re-run.
// The memory goes through a JSON round trip between polls, as the engine persists it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const load = () => require('../../engine/pr-watcher');
const flaky = () => require('../../engine/flaky-tests');

const job = (name, status, conclusion = null, log = null) => ({ id: name, name, status, conclusion, log_available: !!log, log });
const snap = (over = {}) => ({ state: 'open', head: 'a1', base: { ref: 'main', head: 'b1' }, behind: false, conflict: false, jobs: [], comments: [], ...over });

// a node:test failure of `test` in `file`, as the CI job's log shows it
const failureLog = (file, name) => `✖ failing tests:\n\ntest at ${file}:3:1\n✖ ${name} (1ms)\n  Error: ${name} broke\n\nℹ pass 41\nℹ fail 1\n`;
const LOAD = { file: 'test/load.test.js', test: 'loads under load' };
const FLAKY_LOG = failureLog(LOAD.file, LOAD.test);
const REAL_LOG = failureLog('test/sum.test.js', 'adds two numbers');

// a list where LOAD is a known flaky test; flakyRerun as the engine wires it
function knownList(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-flaky-697-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const listPath = path.join(dir, 'flaky-tests.json');
  flaky().recordFlaky(listPath, { ...LOAD, platform: 'linux', at: '2026-12-10T12:00:00.000Z', source: 'run' });
  return { listPath, flakyRerun: (jobs) => flaky().ciFlakyRerun(listPath, jobs) };
}

function pollAll(snapshots, opts) {
  const { observe } = load();
  let memory = null;
  return snapshots.map((s) => {
    const r = observe(memory, s, opts);
    memory = JSON.parse(JSON.stringify(r.memory ?? null));
    return r;
  });
}

const red = (log, head = 'a1') => snap({ head, jobs: [job('test', 'completed', 'failure', log), job('lint', 'completed', 'success')] });
const running = (head = 'a1') => snap({ head, jobs: [job('test', 'in_progress'), job('lint', 'completed', 'success')] });
const green = (head = 'a1') => snap({ head, jobs: [job('test', 'completed', 'success'), job('lint', 'completed', 'success')] });

test('#697 a red CI whose only failure is a known flaky test re-runs that job once, without waking the agent, and says so', (t) => {
  const { flakyRerun } = knownList(t);
  const [r] = pollAll([red(FLAKY_LOG)], { flakyRerun });
  assert.equal(r.wake, false);
  assert.equal(r.action, 'rerun');
  assert.deepEqual(r.rerun_jobs, ['test'], 'only the red job re-runs');
  assert.match(String(r.reason), /flaky/i, `the run says why: ${r.reason}`);
});

test('#697 the flaky re-run goes green: passed, and the jobs with their flaky failures come back to be recorded', (t) => {
  const { flakyRerun } = knownList(t);
  const rs = pollAll([red(FLAKY_LOG), running(), green()], { flakyRerun });
  const last = rs[2];
  assert.equal(last.status, 'passed');
  assert.equal(last.wake, false);
  assert.ok(Array.isArray(last.flaky_passed), `flaky_passed lists the re-run jobs: ${JSON.stringify(last)}`);
  const failures = last.flaky_passed.flatMap((j) => j.failures || []).map((f) => `${f.file} | ${f.test}`);
  assert.deepEqual(failures, [`${LOAD.file} | ${LOAD.test}`]);
});

test('#697 the flaky re-run red again wakes the agent as a real failure and records nothing', (t) => {
  const { flakyRerun } = knownList(t);
  const rs = pollAll([red(FLAKY_LOG), running(), red(FLAKY_LOG), green()], { flakyRerun });
  assert.equal(rs[2].wake, true, 'red again after its one re-run: a real failure');
  assert.equal(rs[2].event?.kind, 'ci_failed');
  assert.notEqual(rs[2].action, 'rerun', 'never re-run twice on the same head');
  assert.equal(rs[3].flaky_passed === undefined || rs[3].flaky_passed === null, true, 'a later green on the head records nothing');
});

test('#697 the flaky re-run happens once per head: a new head may re-run again', (t) => {
  const { flakyRerun } = knownList(t);
  const rs = pollAll([red(FLAKY_LOG, 'a1'), running('a1'), red(FLAKY_LOG, 'a1'), snap({ head: 'a2', jobs: [] }), red(FLAKY_LOG, 'a2')], { flakyRerun });
  assert.deepEqual(rs.map((r) => r.action === 'rerun'), [true, false, false, false, true]);
});

test('#697 a red job with a failure the known list does not have wakes the agent: no flaky re-run', (t) => {
  const { flakyRerun } = knownList(t);
  const [r] = pollAll([red(REAL_LOG)], { flakyRerun });
  assert.equal(r.wake, true);
  assert.notEqual(r.action, 'rerun');
});

test('#697 a red job whose log names no test file is not eligible for a flaky re-run', (t) => {
  const { flakyRerun } = knownList(t);
  const [r] = pollAll([red('Error: something went wrong in the build\nexit code 1\n')], { flakyRerun });
  assert.notEqual(r.action, 'rerun');
  assert.equal(r.wake, true, 'the agent is woken as for any failure');
});

// How a test first enters from the CI: the head's first red (the agent woken, the failure not known flaky) goes
// green on the same head (a rerun on the platform): its named failures come back with flaky_after 'same_head'.
test('#697 the head\'s first red that goes green on the same head returns its failures to record (flaky_after same_head)', (t) => {
  const { flakyRerun } = knownList(t);
  const rs = pollAll([red(REAL_LOG), running(), green()], { flakyRerun });
  assert.equal(rs[0].wake, true, 'an unknown failure wakes the agent first');
  const last = rs[2];
  assert.equal(last.status, 'passed');
  assert.equal(last.flaky_after, 'same_head');
  const failures = (last.flaky_passed || []).flatMap((j) => j.failures || []).map((f) => `${f.file} | ${f.test}`);
  assert.deepEqual(failures, ['test/sum.test.js | adds two numbers']);
});

test('#697 a second red on the same head is a real failure: its later green records nothing', (t) => {
  const { flakyRerun } = knownList(t);
  const rs = pollAll([red(REAL_LOG), running(), red(REAL_LOG), running(), green()], { flakyRerun });
  assert.equal(rs[2].wake, true);
  assert.equal(rs[4].status, 'passed');
  assert.equal(rs[4].flaky_passed === undefined || rs[4].flaky_passed === null, true, `nothing to record: ${JSON.stringify(rs[4].flaky_passed)}`);
});

test('#697 a red head followed by a green new head (the agent\'s fix) records nothing', (t) => {
  const { flakyRerun } = knownList(t);
  const rs = pollAll([red(REAL_LOG, 'a1'), snap({ head: 'a2', jobs: [] }), green('a2')], { flakyRerun });
  assert.equal(rs[2].status, 'passed');
  assert.equal(rs[2].flaky_passed === undefined || rs[2].flaky_passed === null, true, `another commit: not flaky: ${JSON.stringify(rs[2].flaky_passed)}`);
});

test('#697 without flakyRerun (a simulation, no project) a red CI of a known flaky test wakes the agent as before', () => {
  const [r] = pollAll([red(FLAKY_LOG)]);
  assert.equal(r.wake, true);
  assert.notEqual(r.action, 'rerun');
});
