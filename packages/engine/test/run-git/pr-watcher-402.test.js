// #402 acceptance, written before the code: a deterministic PR watcher (no model) reads the PR/MR's state at each
// poll, keeps the last snapshot and wakes the `ci` agent only when something changed that needs it: a job that
// finished failed with its log available (#397: a failure whose log is not available yet, or with jobs still
// running, is pending), a merge conflict, a new review comment or change request, a base that moved with the PR
// behind. An infrastructure failure (runner lost, container networking, service unavailable) is re-run once
// without any agent turn. The same event never wakes the agent twice.
//
// Spec (the interface these tests assume), module packages/engine/engine/pr-watcher.js:
// - observe(memory, snapshot) → { memory, wake, status, event, reason, action?, rerun_jobs?, failure_log? }
//     memory: what the watcher keeps between polls (null on the first poll), JSON-serialisable (the run persists
//       it); the tests only hand it back, never read it.
//     wake: true when the agent must run for this poll. event: null, or { kind: ci_failed | conflict | review |
//       behind, ... } (the event that wakes it). status: pending | passed | failed | conflict | review | behind
//       | merged | closed. reason: a non-empty sentence (shown on the run screen) saying why it woke or did not;
//       #397's case says "waiting for the failed job's log". action: 'rerun' with rerun_jobs (job names) for an
//       infrastructure failure re-run without the agent. failure_log: with a ci_failed wake, the failed job's
//       name and its log excerpt.
// - snapshot (what the adapters return): { state: open | merged | closed, head, base: { ref, head }, behind,
//     conflict, jobs: [{ id, name, status: queued | in_progress | completed, conclusion: success | failure |
//     cancelled | skipped | null, log_available, log }], comments: [{ id, author, body, kind: comment | review |
//     changes_requested }] }
// - classifyFailure(log) → 'infra' | 'code' | 'unknown' (the output_schema's failure_class).
// - githubSnapshot({ pr, logs }): pr is `gh pr view --json state,mergeable,mergeStateStatus,headRefOid,
//     baseRefName,baseRefOid,statusCheckRollup,comments,reviews`; logs: { <job name>: failed log text } for the
//     logs that could be read (a job missing there has no log available).
// - gitlabSnapshot({ mr, jobs, discussions, logs }): mr is `glab mr view --output json`, jobs the head pipeline's
//     jobs (`projects/:id/pipelines/:id/jobs`), discussions the MR's (`projects/:id/merge_requests/:iid/
//     discussions`), logs as above (job traces).
const test = require('node:test');
const assert = require('node:assert/strict');

// the module the change creates: loaded inside each test
const load = () => require('../../engine/pr-watcher');

const job = (name, status, conclusion = null, log = null) => ({
  id: name, name, status, conclusion, log_available: !!log, log,
});
const snap = (over = {}) => ({
  state: 'open', head: 'a1', base: { ref: 'main', head: 'b1' }, behind: false, conflict: false, jobs: [], comments: [], ...over,
});
const TEST_LOG = 'not ok 3 - adds two numbers\nAssertionError [ERR_ASSERTION]: Expected values to be strictly equal:\n2 !== 3\n    at test/sum.test.js:12:10';
const INFRA_LOG = 'Error response from daemon: failed to create endpoint job-1234 on network bridge: network bridge not found';

// polls the snapshots in order, handing the memory back like the engine does (JSON round trip: it is persisted)
function pollAll(snapshots) {
  const { observe } = load();
  let memory = null;
  return snapshots.map((s) => {
    const r = observe(memory, s);
    memory = JSON.parse(JSON.stringify(r.memory ?? null));
    return r;
  });
}

test('#402 jobs still running: pending, no wake, with a reason', () => {
  const [r] = pollAll([snap({ jobs: [job('test', 'in_progress'), job('lint', 'queued')] })]);
  assert.equal(r.wake, false);
  assert.equal(r.status, 'pending');
  assert.equal(typeof r.reason, 'string');
  assert.ok(r.reason.trim().length > 0, 'says why it did not wake the agent');
});

test('#402 #397: a failed job while another job still runs, its log not available yet, is pending (no wake)', () => {
  const [r] = pollAll([snap({ jobs: [job('test', 'completed', 'failure'), job('e2e', 'in_progress')] })]);
  assert.equal(r.wake, false);
  assert.equal(r.status, 'pending');
  assert.match(r.reason, /waiting for the failed job's log/);
});

test('#402 a failed job with its log not available yet is pending, even with no job running', () => {
  const [r] = pollAll([snap({ jobs: [job('test', 'completed', 'failure'), job('lint', 'completed', 'success')] })]);
  assert.equal(r.wake, false);
  assert.equal(r.status, 'pending');
});

test('#402 a failed job with jobs still running is pending even when its log is available', () => {
  const [r] = pollAll([snap({ jobs: [job('test', 'completed', 'failure', TEST_LOG), job('e2e', 'in_progress')] })]);
  assert.equal(r.wake, false);
  assert.equal(r.status, 'pending');
});

test('#402 a job that finished failed with its log available wakes the agent once, with the log', () => {
  const failing = snap({ jobs: [job('test', 'completed', 'failure', TEST_LOG), job('lint', 'completed', 'success')] });
  const [first, again] = pollAll([failing, failing]);
  assert.equal(first.wake, true);
  assert.equal(first.status, 'failed');
  assert.equal(first.event?.kind, 'ci_failed');
  assert.match(String(first.failure_log), /test/);
  assert.match(String(first.failure_log), /AssertionError/);
  assert.ok(first.reason.trim().length > 0);
  assert.equal(again.wake, false, 'the same failure never wakes the agent twice');
});

test('#402 #397 sequence: failed + running (no log), then the log arrives: one wake only', () => {
  const rs = pollAll([
    snap({ jobs: [job('test', 'completed', 'failure'), job('e2e', 'in_progress')] }),
    snap({ jobs: [job('test', 'completed', 'failure'), job('e2e', 'in_progress')] }),
    snap({ jobs: [job('test', 'completed', 'failure', TEST_LOG), job('e2e', 'completed', 'success')] }),
    snap({ jobs: [job('test', 'completed', 'failure', TEST_LOG), job('e2e', 'completed', 'success')] }),
  ]);
  assert.deepEqual(rs.map((r) => r.wake), [false, false, true, false]);
});

test('#402 after the agent\'s fix is pushed the watcher waits for the new checks, then a new failure wakes it again', () => {
  const rs = pollAll([
    snap({ head: 'a1', jobs: [job('test', 'completed', 'failure', TEST_LOG)] }),
    snap({ head: 'a2', jobs: [] }),
    snap({ head: 'a2', jobs: [job('test', 'queued')] }),
    snap({ head: 'a2', jobs: [job('test', 'completed', 'failure', 'Error: still broken')] }),
  ]);
  assert.deepEqual(rs.map((r) => r.wake), [true, false, false, true]);
  assert.equal(rs[1].status, 'pending');
  assert.equal(rs[2].status, 'pending');
  assert.equal(rs[3].event?.kind, 'ci_failed');
});

test('#402 a failed job whose log never becomes available (a commit status, an external CI) wakes the agent once after a bounded wait, saying the log could not be read', () => {
  const noLog = snap({ jobs: [job('ci/external', 'completed', 'failure'), job('lint', 'completed', 'success')] });
  const rs = pollAll(Array.from({ length: 12 }, () => noLog));
  assert.equal(rs[0].wake, false, 'not on the first poll: the log may still come');
  const woken = rs.filter((r) => r.wake);
  assert.equal(woken.length, 1, `wakes once within 12 polls: ${JSON.stringify(rs.map((r) => r.wake))}`);
  assert.equal(woken[0].event?.kind, 'ci_failed');
  assert.match(String(woken[0].failure_log), /ci\/external/);
  assert.match(String(woken[0].failure_log), /log/i, 'says the log could not be read');
});

test('#402 the failed jobs re-run on the same head (by someone) and fail again: a new event, the agent wakes again', () => {
  const rs = pollAll([
    snap({ jobs: [job('test', 'completed', 'failure', TEST_LOG)] }),
    snap({ jobs: [job('test', 'in_progress')] }),
    snap({ jobs: [job('test', 'completed', 'failure', TEST_LOG)] }),
  ]);
  assert.deepEqual(rs.map((r) => r.wake), [true, false, true]);
  assert.equal(rs[2].event?.kind, 'ci_failed');
});

test('#402 all jobs green: passed, no wake', () => {
  const [r] = pollAll([snap({ jobs: [job('test', 'completed', 'success'), job('docs', 'completed', 'skipped')] })]);
  assert.equal(r.wake, false);
  assert.equal(r.status, 'passed');
});

test('#402 a merge conflict that appears wakes the agent once', () => {
  const rs = pollAll([
    snap({ jobs: [job('test', 'in_progress')] }),
    snap({ conflict: true, jobs: [job('test', 'in_progress')] }),
    snap({ conflict: true, jobs: [job('test', 'in_progress')] }),
  ]);
  assert.deepEqual(rs.map((r) => r.wake), [false, true, false]);
  assert.equal(rs[1].event?.kind, 'conflict');
  assert.equal(rs[1].status, 'conflict');
});

test('#402 a new review comment wakes the agent once; a change request on a later poll wakes it again', () => {
  const comment = { id: 'c1', author: 'alice', body: 'Please rename this variable', kind: 'comment' };
  const changes = { id: 'r1', author: 'bob', body: 'The error is swallowed here', kind: 'changes_requested' };
  const green = [job('test', 'completed', 'success')];
  const rs = pollAll([
    snap({ jobs: green }),
    snap({ jobs: green, comments: [comment] }),
    snap({ jobs: green, comments: [comment] }),
    snap({ jobs: green, comments: [comment, changes] }),
  ]);
  assert.deepEqual(rs.map((r) => r.wake), [false, true, false, true]);
  assert.equal(rs[1].event?.kind, 'review');
  assert.equal(rs[3].event?.kind, 'review');
});

test('#819 postedComments: the link a post printed; none from a command that only reads, or that listed more than it posted', () => {
  const { postedComments } = load();
  const link = (n) => `https://github.com/acme/shop/pull/88#issuecomment-${n}`;
  const note = 'https://gitlab.com/acme/shop/-/merge_requests/7#note_42';
  assert.deepEqual(postedComments('gh pr comment 88 --body-file note.md', `${link(1)}\n`), ['issuecomment-1']);
  assert.deepEqual(postedComments('glab mr note 7 -m "Done."', `${note}\n`), ['note_42']);
  assert.deepEqual(postedComments('gh pr view 88 --json comments -q ".comments[].url"', link(2)), [], 'a read posts nothing');
  assert.deepEqual(postedComments('glab mr note list 7', note), [], 'a list posts nothing');
  assert.deepEqual(postedComments('gh pr comment 88 -b ok && gh pr view 88 --json comments -q ".comments[].url"', `${link(3)}\n${link(2)}\n${link(3)}`), [],
    'whose links they are is not known: the person\'s comment still counts');
  assert.deepEqual(postedComments(undefined, undefined), []);
});

test('#819 GitLab: the run\'s own note does not wake the agent, a person\'s does, quoted', () => {
  const { gitlabSnapshot, observe } = load();
  const note = (id, body) => ({ id: `d${id}`, notes: [{ id, body, author: { username: 'owner' }, system: false }] });
  const read = (...discussions) => observe(null, gitlabSnapshot({ mr: glMr(), jobs: [{ id: 11, name: 'test', status: 'success' }], discussions, logs: {} }), { ownComments: new Set(['note_42']) });
  assert.equal(read(note(42, 'History tidied.')).wake, false);
  const r = read(note(42, 'History tidied.'), note(43, '\nPlease rename the helper\nIt hides what it does.'));
  assert.equal(r.reason, 'woke the agent: 1 new review comment by owner: "Please rename the helper"');
});

test('#819 the reason quotes the change request before a comment, cut when long; no quote without text', () => {
  const comment = { id: 'c1', author: 'alice', body: 'Nice', kind: 'comment' };
  const changes = { id: 'r1', author: 'bob', body: 'x'.repeat(300), kind: 'changes_requested' };
  const [both] = pollAll([snap({ comments: [comment, changes] })]);
  assert.equal(both.reason, `woke the agent: changes requested by alice, bob: "${'x'.repeat(119)}…"`);
  const [empty] = pollAll([snap({ comments: [{ ...comment, body: '', kind: 'review' }] })]);
  assert.equal(empty.reason, 'woke the agent: 1 new review comment by alice');
});

test('#402 the base moved and the PR is behind: wakes the agent once; a base move with the PR not behind does not', () => {
  const green = [job('test', 'completed', 'success')];
  const rs = pollAll([
    snap({ jobs: green }),
    snap({ jobs: green, base: { ref: 'main', head: 'b2' }, behind: true }),
    snap({ jobs: green, base: { ref: 'main', head: 'b2' }, behind: true }),
  ]);
  assert.deepEqual(rs.map((r) => r.wake), [false, true, false]);
  assert.equal(rs[1].event?.kind, 'behind');

  const notBehind = pollAll([snap({ jobs: green }), snap({ jobs: green, base: { ref: 'main', head: 'b9' } })]);
  assert.deepEqual(notBehind.map((r) => r.wake), [false, false]);
});

test('#402 a merged or closed PR never wakes the agent', () => {
  const [merged] = pollAll([snap({ state: 'merged', jobs: [job('test', 'completed', 'failure', TEST_LOG)] })]);
  assert.equal(merged.wake, false);
  assert.equal(merged.status, 'merged');
  const [closed] = pollAll([snap({ state: 'closed' })]);
  assert.equal(closed.wake, false);
  assert.equal(closed.status, 'closed');
});

test('#402 an infrastructure failure is re-run once without waking the agent', () => {
  const infra = snap({ jobs: [job('test', 'completed', 'failure', INFRA_LOG), job('lint', 'completed', 'success')] });
  const rs = pollAll([
    infra,
    snap({ jobs: [job('test', 'in_progress'), job('lint', 'completed', 'success')] }),
    infra,
  ]);
  assert.equal(rs[0].wake, false, 'no delegation for an infra failure');
  assert.equal(rs[0].action, 'rerun');
  assert.deepEqual(rs[0].rerun_jobs, ['test']);
  assert.equal(rs[1].wake, false);
  assert.equal(rs[1].status, 'pending');
  assert.notEqual(rs[2].action, 'rerun', 'the failed jobs are re-run only once');
});

test('#402 classifyFailure: runner and infrastructure errors are infra, a test failure is code, no log is unknown', () => {
  const { classifyFailure } = load();
  for (const log of [
    INFRA_LOG,
    'The self-hosted runner: ci-runner-3 lost communication with the server. Verify the machine is running and has a healthy network connection.',
    'The runner has received a shutdown signal. This can happen when the runner service is stopped, or a manually started runner is canceled.',
    'fatal: unable to access \'https://github.com/acme/app/\': The requested URL returned error: 503 Service Unavailable',
    'ERROR: Job failed (system failure): Error response from daemon: Cannot connect to the Docker daemon at unix:///var/run/docker.sock',
  ]) {
    assert.equal(classifyFailure(log), 'infra', log);
  }
  assert.equal(classifyFailure(TEST_LOG), 'code');
  assert.equal(classifyFailure('src/app.ts(12,5): error TS2322: Type \'string\' is not assignable to type \'number\'.'), 'code');
  assert.equal(classifyFailure(''), 'unknown');
  assert.equal(classifyFailure(null), 'unknown');
});

test('#402 classifyFailure and probes runnerFailure (#397) agree on which logs are a runner failure', () => {
  const { classifyFailure } = load();
  const { runnerFailure } = require('../../engine/probes');
  const infra = [
    INFRA_LOG,
    'db\tInitialize containers\tError response from daemon: failed to set up container networking: driver failed programming external connectivity on endpoint',
    '##[error]The runner has received a shutdown signal.',
    'The self-hosted runner: ci-runner-3 lost communication with the server. Verify the machine is running and has a healthy network connection.',
    'ERROR: Job failed (system failure): Error response from daemon: Cannot connect to the Docker daemon at unix:///var/run/docker.sock',
  ];
  const notInfra = [
    TEST_LOG,
    'FAIL src/app.test.js\n  expected 2, received 3',
    // a wrong image name or missing registry login: the workflow must change, a re-run cannot pass
    'Error response from daemon: pull access denied for acme/app-db, repository does not exist or may require \'docker login\'',
  ];
  for (const log of infra) {
    assert.equal(classifyFailure(log), 'infra', `classifyFailure: ${log}`);
    assert.equal(runnerFailure(log) !== null, true, `runnerFailure: ${log}`);
  }
  for (const log of notInfra) {
    assert.equal(classifyFailure(log), 'code', `classifyFailure: ${log}`);
    assert.equal(runnerFailure(log), null, `runnerFailure: ${log}`);
  }
});

// ---- the GitHub adapter -------------------------------------------------------------------------------

const ghPr = (over = {}) => ({
  state: 'OPEN', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', headRefOid: 'a1', baseRefName: 'main', baseRefOid: 'b1',
  statusCheckRollup: [], comments: [], reviews: [], ...over,
});
const checkRun = (name, status, conclusion = '') => ({ __typename: 'CheckRun', name, status, conclusion, workflowName: 'CI' });

test('#402 githubSnapshot maps the PR, its check runs and the logs that could be read', () => {
  const { githubSnapshot } = load();
  const s = githubSnapshot({
    pr: ghPr({ statusCheckRollup: [checkRun('test', 'COMPLETED', 'FAILURE'), checkRun('e2e', 'IN_PROGRESS'), checkRun('lint', 'COMPLETED', 'SUCCESS'), checkRun('build', 'QUEUED')] }),
    logs: { test: TEST_LOG },
  });
  assert.equal(s.state, 'open');
  assert.equal(s.head, 'a1');
  assert.equal(s.base.ref, 'main');
  assert.equal(s.base.head, 'b1');
  assert.equal(s.conflict, false);
  assert.equal(s.behind, false);
  const byName = Object.fromEntries(s.jobs.map((j) => [j.name, j]));
  assert.deepEqual(Object.keys(byName).sort(), ['build', 'e2e', 'lint', 'test']);
  assert.equal(byName.test.status, 'completed');
  assert.equal(byName.test.conclusion, 'failure');
  assert.equal(byName.test.log_available, true);
  assert.match(String(byName.test.log), /AssertionError/);
  assert.equal(byName.e2e.status, 'in_progress');
  assert.equal(byName.e2e.log_available, false);
  assert.equal(byName.lint.conclusion, 'success');
  assert.equal(byName.build.status, 'queued');
});

test('#402 githubSnapshot: commit statuses, conflict, behind, merged and closed', () => {
  const { githubSnapshot } = load();
  const statuses = githubSnapshot({ pr: ghPr({ statusCheckRollup: [{ __typename: 'StatusContext', context: 'ci/x', state: 'PENDING' }, { __typename: 'StatusContext', context: 'ci/y', state: 'ERROR' }] }), logs: {} });
  const byName = Object.fromEntries(statuses.jobs.map((j) => [j.name, j]));
  assert.notEqual(byName['ci/x'].status, 'completed');
  assert.equal(byName['ci/y'].status, 'completed');
  assert.equal(byName['ci/y'].conclusion, 'failure');
  assert.equal(byName['ci/y'].log_available, false);

  assert.equal(githubSnapshot({ pr: ghPr({ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }), logs: {} }).conflict, true);
  assert.equal(githubSnapshot({ pr: ghPr({ mergeStateStatus: 'BEHIND' }), logs: {} }).behind, true);
  assert.equal(githubSnapshot({ pr: ghPr({ state: 'MERGED' }), logs: {} }).state, 'merged');
  assert.equal(githubSnapshot({ pr: ghPr({ state: 'CLOSED' }), logs: {} }).state, 'closed');
});

test('#402 githubSnapshot: issue comments and reviews become comments; a change request is marked', () => {
  const { githubSnapshot } = load();
  const s = githubSnapshot({
    pr: ghPr({
      comments: [{ id: 'IC_1', author: { login: 'alice' }, body: 'Please rename this variable' }],
      reviews: [{ id: 'PRR_2', author: { login: 'bob' }, state: 'CHANGES_REQUESTED', body: 'The error is swallowed here' }],
    }),
    logs: {},
  });
  const ids = s.comments.map((c) => String(c.id));
  assert.ok(ids.includes('IC_1'), JSON.stringify(ids));
  assert.ok(ids.includes('PRR_2'), JSON.stringify(ids));
  assert.equal(s.comments.find((c) => String(c.id) === 'PRR_2').kind, 'changes_requested');
});

test('#402 githubSnapshot: a COMMENTED review with an empty body (only inline comments) is a review comment', () => {
  const { githubSnapshot } = load();
  const s = githubSnapshot({ pr: ghPr({ reviews: [{ id: 'PRR_3', author: { login: 'carol' }, state: 'COMMENTED', body: '' }] }), logs: {} });
  const ids = s.comments.map((c) => String(c.id));
  assert.ok(ids.includes('PRR_3'), `inline review comments need an answer: ${JSON.stringify(ids)}`);
});

// ---- the GitLab adapter -------------------------------------------------------------------------------

const glMr = (over = {}) => ({
  state: 'opened', iid: 7, sha: 'a1', target_branch: 'main', has_conflicts: false, detailed_merge_status: 'mergeable', ...over,
});

test('#402 gitlabSnapshot maps the MR and its pipeline jobs to the same snapshot', () => {
  const { gitlabSnapshot } = load();
  const s = gitlabSnapshot({
    mr: glMr(),
    jobs: [
      { id: 11, name: 'test', stage: 'test', status: 'failed' },
      { id: 12, name: 'e2e', stage: 'test', status: 'running' },
      { id: 13, name: 'deploy', stage: 'deploy', status: 'pending' },
      { id: 14, name: 'lint', stage: 'test', status: 'success' },
      { id: 15, name: 'docs', stage: 'test', status: 'canceled' },
    ],
    discussions: [],
    logs: { test: TEST_LOG },
  });
  assert.equal(s.state, 'open');
  assert.equal(s.head, 'a1');
  assert.equal(s.base.ref, 'main');
  assert.equal(s.conflict, false);
  assert.equal(s.behind, false);
  const byName = Object.fromEntries(s.jobs.map((j) => [j.name, j]));
  assert.equal(byName.test.status, 'completed');
  assert.equal(byName.test.conclusion, 'failure');
  assert.equal(byName.test.log_available, true);
  assert.equal(byName.e2e.status, 'in_progress');
  assert.equal(byName.deploy.status, 'queued');
  assert.equal(byName.lint.status, 'completed');
  assert.equal(byName.lint.conclusion, 'success');
  assert.equal(byName.docs.conclusion, 'cancelled');
});

test('#402 gitlabSnapshot: conflicts, need_rebase, merged and the MR discussions (system notes left out)', () => {
  const { gitlabSnapshot } = load();
  const base = { jobs: [], discussions: [], logs: {} };
  assert.equal(gitlabSnapshot({ ...base, mr: glMr({ has_conflicts: true, detailed_merge_status: 'conflict' }) }).conflict, true);
  assert.equal(gitlabSnapshot({ ...base, mr: glMr({ detailed_merge_status: 'need_rebase' }) }).behind, true);
  assert.equal(gitlabSnapshot({ ...base, mr: glMr({ state: 'merged' }) }).state, 'merged');
  assert.equal(gitlabSnapshot({ ...base, mr: glMr({ state: 'closed' }) }).state, 'closed');

  const s = gitlabSnapshot({
    ...base,
    mr: glMr(),
    discussions: [
      { id: 'd1', notes: [{ id: 101, body: 'Please rename this variable', author: { username: 'bob' }, system: false }] },
      { id: 'd2', notes: [{ id: 102, body: 'added 1 commit', author: { username: 'ci-bot' }, system: true }] },
    ],
  });
  const ids = s.comments.map((c) => String(c.id));
  assert.ok(ids.includes('101'), JSON.stringify(ids));
  assert.ok(!ids.includes('102'), 'a system note is not a review comment');
});

test('#402 GitLab: a failed job allowed to fail does not block a green pipeline; a manual job waiting is not passed', () => {
  const { gitlabSnapshot } = load();
  const mr = glMr();
  const [allowed] = pollAll([gitlabSnapshot({
    mr, discussions: [], logs: { flaky: TEST_LOG },
    jobs: [{ id: 21, name: 'test', status: 'success' }, { id: 22, name: 'flaky', status: 'failed', allow_failure: true }],
  })]);
  assert.equal(allowed.wake, false, 'allow_failure: true never wakes the agent');
  assert.equal(allowed.status, 'passed');

  const [manual] = pollAll([gitlabSnapshot({
    mr, discussions: [], logs: {},
    jobs: [{ id: 31, name: 'test', status: 'success' }, { id: 32, name: 'deploy', status: 'manual', allow_failure: false }],
  })]);
  assert.notEqual(manual.status, 'passed', 'a blocking manual job is not a green pipeline');
});

test('#402 a GitLab MR goes through the same watcher: failed + running is pending, the trace then wakes the agent', () => {
  const { gitlabSnapshot } = load();
  const mr = glMr();
  const rs = pollAll([
    gitlabSnapshot({ mr, jobs: [{ id: 11, name: 'test', status: 'failed' }, { id: 12, name: 'e2e', status: 'running' }], discussions: [], logs: {} }),
    gitlabSnapshot({ mr, jobs: [{ id: 11, name: 'test', status: 'failed' }, { id: 12, name: 'e2e', status: 'success' }], discussions: [], logs: { test: TEST_LOG } }),
  ]);
  assert.deepEqual(rs.map((r) => r.wake), [false, true]);
  assert.equal(rs[0].status, 'pending');
  assert.equal(rs[1].event?.kind, 'ci_failed');
});
