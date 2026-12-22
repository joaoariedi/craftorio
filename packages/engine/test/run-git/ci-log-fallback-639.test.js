// #639: a failed CI job whose CLI log comes back empty (`gh run view --log-failed` answered nothing, a GitLab trace
// with no text) still reaches the run: the engine tries the platform's API for the job before it gives up, so the
// agent receives the error instead of "the log could not be read". The runner here is a fake (cli, args) →
// { exit_code, output }: no real CLI or network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { readCheckLog, readFailedJob } = require('../../engine/check-logs');
const { failuresFirst } = require('../../engine/ci-reports');
const { githubSnapshot, observe } = require('../../engine/pr-watcher');

const FAILURE = 'settings.spec.js:42 settings › saves the language: expected "pt-BR", received "en"';

// GitHub Actions: the job's raw log, as the REST API answers it (time prefixes, no job or step columns)
const RAW_LOG = [
  '2026-12-11T11:40:01.0000000Z ##[group]Run npx playwright test --shard=10/15',
  '2026-12-11T11:40:01.0000000Z npx playwright test --shard=10/15',
  '2026-12-11T11:40:01.0000000Z ##[endgroup]',
  `2026-12-11T11:46:58.0000000Z   1) ${FAILURE}`,
  '2026-12-11T11:46:59.0000000Z ##[error]Process completed with exit code 1.',
].join('\n');

const ghTarget = { platform: 'gh', host: 'github.com', repo: 'acme/app', kind: 'pr', id: 633 };
const ghCheck = { url: 'https://github.com/acme/app/actions/runs/123/job/77' };

test('#639 GitHub: `gh run view --log-failed` empty, the job\'s log through the API still reaches the run', async () => {
  const calls = [];
  const run = async (cli, args) => {
    calls.push([cli, ...args].join(' '));
    if (args[0] === 'run' && args[1] === 'view') return { exit_code: 0, output: '' };
    if (args[0] === 'api' && args.some((a) => /actions\/jobs\/77\/logs$/.test(a))) return { exit_code: 0, output: RAW_LOG };
    return { exit_code: 1, output: 'not found' };
  };
  const log = await readCheckLog(ghTarget, ghCheck, run);
  assert.ok(log, `no log read; calls: ${calls.join(' | ')}`);
  assert.match(log, /settings\.spec\.js:42/);
});

const glTarget = { platform: 'gl', host: 'gitlab.com', repo: 'acme/app', kind: 'mr', id: 633 };
const glCheck = { url: 'https://gitlab.com/acme/app/-/jobs/88' };
const REPORT = JSON.stringify({
  failed_count: 1,
  test_suites: [{ name: 'e2e', failed_count: 1, test_cases: [{ status: 'failed', name: 'settings › saves the language', classname: 'settings.spec.js', file: 'settings.spec.js', system_output: FAILURE }] }],
});

test('#639 GitLab: an empty trace, the pipeline\'s test report still reaches the run', async () => {
  const calls = [];
  const run = async (cli, args) => {
    calls.push([cli, ...args].join(' '));
    const route = args.find((a) => a.startsWith('projects/')) || '';
    if (/\/jobs\/88\/trace$/.test(route)) return { exit_code: 0, output: '' };
    if (/\/jobs\/88$/.test(route)) return { exit_code: 0, output: JSON.stringify({ id: 88, name: 'e2e 10/15', status: 'failed', pipeline: { id: 5 } }) };
    if (/\/pipelines\/5\/test_report/.test(route)) return { exit_code: 0, output: REPORT };
    return { exit_code: 1, output: 'not found' };
  };
  const log = await readCheckLog(glTarget, glCheck, run);
  assert.ok(log, `no log read; calls: ${calls.join(' | ')}`);
  assert.match(log, /settings\.spec\.js:42/);
});

// Playwright's JSON report, as the CI's `e2e-results-<shard>-of-<n>` artifact holds it (playwright.config.js)
const PLAYWRIGHT_REPORT = JSON.stringify({
  suites: [{ title: 'settings.spec.js', file: 'settings.spec.js', specs: [], suites: [{ title: 'Settings', specs: [
    { title: 'keeps the theme', ok: true, file: 'settings.spec.js', line: 12, tests: [] },
    { title: 'saves the language', ok: false, file: 'settings.spec.js', line: 42, tests: [{ results: [{ status: 'failed', errors: [{ message: '\u001b[31mError: expected "pt-BR", received "en"\u001b[0m' }] }] }] },
  ] }] }],
});
const artifacts = (list) => JSON.stringify({ total_count: list.length, artifacts: list });
const ghArtifactCheck = { url: ghCheck.url, name: 'e2e (10/15)' };

test('#639 GitHub: no log and no annotation, the job\'s test report artifact is read by the engine (failed tests first)', async () => {
  const calls = [];
  const run = async (cli, args) => {
    calls.push(args.slice(0, 2).join(' '));
    if (args[0] === 'run' && args[1] === 'view') return { exit_code: 0, output: '' };
    if (args.some((a) => /actions\/jobs\/77\/logs$/.test(a))) return { exit_code: 1, output: 'HTTP 410: the log expired' };
    if (args.some((a) => /check-runs\/77\/annotations/.test(a))) return { exit_code: 0, output: JSON.stringify([{ path: '.github', annotation_level: 'failure', message: 'Process completed with exit code 1.' }]) };
    if (args.some((a) => /actions\/runs\/123\/artifacts/.test(a))) {
      return { exit_code: 0, output: artifacts([{ name: 'e2e-results-1-of-15', size_in_bytes: 10, expired: false }, { name: 'e2e-results-10-of-15', size_in_bytes: 10, expired: false }]) };
    }
    if (args[0] === 'run' && args[1] === 'download') {
      assert.equal(args[args.indexOf('--name') + 1], 'e2e-results-10-of-15', 'the shard\'s own artifact');
      fs.writeFileSync(path.join(args[args.indexOf('--dir') + 1], 'results.json'), PLAYWRIGHT_REPORT);
      return { exit_code: 0, output: '' };
    }
    return { exit_code: 1, output: 'not found' };
  };
  const r = await readFailedJob(ghTarget, ghArtifactCheck, run, { artifacts: true });
  assert.equal(r.source, 'artifact', `calls: ${calls.join(' | ')}`);
  assert.match(r.log, /✖ settings\.spec\.js:42 › Settings › saves the language/);
  assert.match(r.log, /expected "pt-BR", received "en"/);
  assert.doesNotMatch(r.log, /keeps the theme|\u001b/);
  assert.deepEqual(r.tried.map((x) => x.source), ['cli', 'api', 'annotations']);
  assert.match(r.log, /HTTP 410/, 'says why the API failed');
});

test('#639 nothing readable: each way and why it failed reach the agent, with the instruction to run the job\'s tests here', async () => {
  const run = async (cli, args) => {
    if (args[0] === 'run' && args[1] === 'view') return { exit_code: 0, output: '' };
    if (args.some((a) => /actions\/runs\/123\/artifacts/.test(a))) return { exit_code: 0, output: artifacts([]) };
    return { exit_code: 1, output: 'HTTP 403: Resource not accessible by integration' };
  };
  const read = await readFailedJob(ghTarget, ghArtifactCheck, run, { artifacts: true });
  assert.equal(read.log, null);
  assert.deepEqual(read.tried.map((x) => x.source), ['cli', 'api', 'annotations', 'artifact']);
  const pr = { state: 'OPEN', headRefOid: 'a1', statusCheckRollup: [{ __typename: 'CheckRun', name: 'e2e (10/15)', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: ghCheck.url }] };
  const snap = githubSnapshot({ pr, logs: { 'e2e (10/15)': { log: read.log, tried: read.tried } } });
  let memory = null;
  let r;
  for (let i = 0; i < 3; i += 1) {
    r = observe(memory, snap);
    memory = JSON.parse(JSON.stringify(r.memory));
  }
  assert.equal(r.wake, true);
  assert.match(r.failure_log, /Ways tried:\n- cli: came back empty\n- api: gh api failed \(exit 1\): HTTP 403/);
  assert.match(r.failure_log, /- artifact: the run has no artifact/);
  assert.match(r.failure_log, /Run this job's tests on this computer before asking the person/);
});

test('#639 a long log: the failed tests come first, then the log\'s end', () => {
  const lines = [...Array.from({ length: 300 }, (_, i) => `step output ${i}`)];
  lines.splice(50, 0, `  1) ${FAILURE}`);
  const text = failuresFirst(lines);
  assert.ok(text.indexOf('settings.spec.js:42') < text.indexOf('step output 299'), text.slice(0, 300));
  assert.doesNotMatch(text, /step output 100\n/);
});

test('#639 a correction pushed after an unreadable red: the watcher waits for the new commit, the old red wakes nobody', () => {
  const failedNoLog = { id: 'e2e', name: 'e2e (10/15)', status: 'completed', conclusion: 'failure', log_available: false, log: null, log_tried: [{ source: 'cli', why: 'came back empty' }] };
  const snap = (head, job) => ({ state: 'open', head, base: { ref: 'main', head: 'b1' }, behind: false, conflict: false, comments: [], jobs: [job] });
  let memory = null;
  const polls = [
    snap('a1', failedNoLog),
    snap('a2', { id: 'e2e', name: 'e2e (10/15)', status: 'in_progress', conclusion: null, log_available: false, log: null }),
    snap('a2', { id: 'e2e', name: 'e2e (10/15)', status: 'in_progress', conclusion: null, log_available: false, log: null }),
    snap('a2', { id: 'e2e', name: 'e2e (10/15)', status: 'completed', conclusion: 'success', log_available: false, log: null }),
  ].map((s) => {
    const r = observe(memory, s);
    memory = JSON.parse(JSON.stringify(r.memory));
    return r;
  });
  assert.deepEqual(polls.map((r) => r.wake), [false, false, false, false]);
  assert.equal(polls[3].status, 'passed');
});
