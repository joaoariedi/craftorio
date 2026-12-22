// @ts-check
// #402: the deterministic PR watcher (no model). A `wait: probe: pr_checks` poll (run/transitions.js pollStep) reads
// the PR/MR's state as a snapshot (probes.js, through githubSnapshot / gitlabSnapshot) and `observe` compares it with
// what the watcher kept from the earlier polls: the agent is woken only when something changed that needs it.
// - snapshot: { state: open | merged | closed, head, base: { ref, head }, behind, conflict, jobs: [{ id, name, url?,
//   status: queued | in_progress | completed, conclusion: success | failure | cancelled | skipped | null,
//   log_available, log, log_tried? (#639: the ways tried when nothing was read) }],
//   comments: [{ id, ref? (#819: the end of its link, `issuecomment-5001`, `note_42`), author, body, kind: comment |
//   review | changes_requested }] }.
// - observe(memory, snapshot) → { memory (JSON, kept by the run as st.prWatch), wake, status, event, events, reason,
//   reason_key, action?, rerun_jobs?, failure_log?, failure_class? }. Wakes on: a job finished failed with its log
//   and no job running (#397: a failure whose log is not there yet, or with jobs still running, is pending), a
//   conflict that appears, a new review comment / change request, the base moved with the PR behind. The same event
//   never wakes twice (keys in the memory); a new head starts over (the agent's fix: wait for its checks), and so do
//   jobs that run again on the same head (a re-run). A failed job's log still missing once every job finished is
//   waited for a few polls, then the agent is woken saying it could not be read (a commit status, an external CI),
//   with each way the engine tried and why it failed (#639).
//   An infrastructure failure (classifyFailure) is re-run once per head and job (action 'rerun'), no agent.
//   #697: red jobs whose only failures are the project's known flaky tests (flaky-tests.js ciFlakyRerun) are
//   re-run once per head too (reason_key run.watcher_flaky_rerun); green after it, watchPr records them
//   (recordCiRerun); red again, the agent is woken as for any failure. A job with a failure read without a file or
//   a test name is never eligible. The head's first red (the agent woken) that goes green on the same head (a rerun
//   on the platform) records its named failures too (flaky_after 'same_head'): how a test first enters from the CI.
//   #819: a comment the run posted itself (opts.ownComments) never wakes; told by its link, never by its login (the
//   run's CLI and the person share one account). The reason quotes the first line of the comment that woke.
// - postedComments(command, output): the refs of the comments an agent's command posted (`gh pr comment`, `glab mr
//   note`); prWatchMethods.noteOwnComments / seedOwnComments keep them in the run's ownComments, a recovered run too.
// - failedJob(job): whether a snapshot job failed (probes.js reads these jobs' logs).
// - classifyFailure(log) → infra | code | unknown (the ci step's failure_class).
// - githubSnapshot({ pr, logs }) / gitlabSnapshot({ mr, jobs, discussions, logs }): the platforms' JSON → snapshot.
// - prWatchMethods.watchPr: pollStep's decision for a probe result with a snapshot (mixed into the run's methods;
//   run/wait-probe.js probeAction calls it, #397's bare-state reading decides without a snapshot): a PR merged
//   during the wait finishes the step with wait.output, a closed one goes to the agent.
// - prWatchMethods.finishByProbe: pollStep's end when the check gave the wait.* output (decision log, finishStep).

'use strict';

const path = require('path');
const github = require('@craftorio/shared/platforms/github');
const gitlab = require('@craftorio/shared/platforms/gitlab');
// runner / infrastructure errors: the one list, shared with #397's probes.js runner_failed
const { runnerFailure } = require('./check-logs');
const { flakyListPath } = require('./base-health-store'); // #697
const { ciFlakyRerun, recordCiRerun } = require('./flaky-tests'); // #697
const { parseFailures } = require('./suite-failures');

/** @param {string | null | undefined} log @returns {'infra' | 'code' | 'unknown'} */
function classifyFailure(log) {
  const text = String(log || '').trim();
  if (!text) return 'unknown';
  return runnerFailure(text) ? 'infra' : 'code';
}

const FAILED = ['failure', 'cancelled'];
// a snapshot job that failed (the one copy of the rule: probes.js prSnapshot reads these jobs' logs)
const failedJob = (/** @type {any} */ j) => FAILED.includes(j?.conclusion);
const plural = (/** @type {number} */ n, /** @type {string} */ word) => `${n} ${word}${n === 1 ? '' : 's'}`;
// polls with every job finished and a failed job's log still missing before the agent is woken without it (a commit
// status or an external CI has no log the watcher can read; an expired log never comes)
const LOG_WAIT_POLLS = 3;

/** @param {any} snap */
function ciOf(snap) {
  const jobs = Array.isArray(snap.jobs) ? snap.jobs : [];
  const running = jobs.filter((j) => j.status !== 'completed');
  const failed = jobs.filter((j) => j.status === 'completed' && failedJob(j));
  return { jobs, running, failed, noLog: failed.filter((j) => !j.log_available) };
}

// #729: the waiting states that carry the Oracle's advice ("nothing to decide yet", wait-probe.js noteWaitAdvice)
const WAIT_ADVICE_KEYS = [
  'run.watcher_checks_running',
  'run.watcher_failed_log',
];

// the CI part of a poll with no event of its own → { status, reason, reason_key }
/** @param {ReturnType<typeof ciOf>} ci @param {boolean} newHead */
function ciWaiting(ci, newHead) {
  const { jobs, running, failed, noLog } = ci;
  if (!jobs.length) return { status: 'pending', reason: newHead ? "waiting for the new commit's checks" : 'no check on the head commit yet', reason_key: 'run.watcher_new_checks' };
  if (failed.length && noLog.length) {
    const why = running.length ? `${noLog.map((j) => j.name).join(', ')} failed while ${plural(running.length, 'job')} still run` : `${noLog.map((j) => j.name).join(', ')} failed`;
    return { status: 'pending', reason: `${why}: waiting for the failed job's log`, reason_key: 'run.watcher_failed_log' };
  }
  if (failed.length) return { status: 'pending', reason: `${failed.map((j) => j.name).join(', ')} failed: waiting for the ${plural(running.length, 'running job')} to finish`, reason_key: 'run.watcher_failed_running' };
  if (running.length && running.every((j) => j.status === 'queued')) return { status: 'pending', reason: `${running.length} of ${plural(jobs.length, 'check')} queued`, reason_key: 'run.watcher_checks_queued' };
  if (running.length) return { status: 'pending', reason: `${running.length} of ${plural(jobs.length, 'check')} still running`, reason_key: 'run.watcher_checks_running' };
  return { status: 'passed', reason: `all ${plural(jobs.length, 'check')} passed`, reason_key: null };
}

// #639: a job with nothing readable says each way the engine tried and why it failed, and what the agent does then
/** @param {any} j */
const unreadable = (j) => `${j.name}: the log could not be read (a commit status, an external CI or an expired log)${j.url ? `: ${j.url}` : ''}${
  Array.isArray(j.log_tried) && j.log_tried.length
    ? `\nWays tried:\n${j.log_tried.map((/** @type {any} */ x) => `- ${x.source}: ${x.why}`).join('\n')}\nRun this job's tests on this computer before asking the person.`
    : ''}`;
/** @param {any[]} jobs */
const failureLog = (jobs) => jobs.map((j) => (j.log_available ? `${j.name}:\n${String(j.log || '').trim()}` : unreadable(j))).join('\n\n');

// what the watcher keeps between polls; a new head (the agent's fix) starts the CI and conflict keys over
/** @param {any} prev @param {any} snap @param {boolean} newHead */
function memoryOf(prev, snap, newHead) {
  return {
    head: snap.head || null,
    ci_woken: newHead ? null : prev?.ci_woken ?? null,
    no_log: newHead ? null : prev?.no_log ?? null,
    rerun: newHead ? [] : prev?.rerun || [],
    flaky_rerun: newHead ? null : prev?.flaky_rerun ?? null,
    flaky_pending: newHead ? null : prev?.flaky_pending ?? null,
    red_seen: newHead ? null : prev?.red_seen ?? null,
    conflict_woken: snap.conflict ? (newHead ? null : prev?.conflict_woken ?? null) : null,
    behind_woken: prev?.behind_woken ?? null,
    comments: prev?.comments || [],
  };
}

// a conflict wakes once per head
/** @param {any} mem @param {any} snap @param {any[]} events */
function conflictEvent(mem, snap, events) {
  if (!snap.conflict || mem.conflict_woken === mem.head) return;
  mem.conflict_woken = mem.head;
  events.push({ kind: 'conflict', head: mem.head, why: 'the PR/MR conflicts with its base' });
}

/** @typedef {(jobs: { id: any, name: string, failures: { file: string, test: string }[] }[]) => { rerun: any[], reason: string }} FlakyRerun */

// #697: the failed jobs with the failures their logs name ([{ id, name, failures: [{ file, test }] }]), or null when
// a job has no log, no failure read, or one read without a file or a test name (go test, cargo, dotnet without a
// location): such a job could hide a real failure, so it is never a flaky one
/** @param {any[]} failed */
function namedFailures(failed) {
  const jobs = failed.map((j) => ({ id: j.name, name: j.name, failures: j.log_available ? parseFailures(String(j.log || '')) : [] }));
  if (jobs.some((j) => !j.failures.length || j.failures.some((f) => !f.file || !f.test))) return null;
  return jobs.map((j) => ({ ...j, failures: j.failures.map((f) => ({ file: f.file, test: f.test })) }));
}

// #697: red jobs whose only failures (read from their logs) are known flaky tests (flakyRerun: flaky-tests.js
// ciFlakyRerun on the project's list) are re-run once per head (out.action 'rerun', out.flaky_reason); the jobs
// wait in mem.flaky_pending until the next poll tells green (observe's flaky_passed: recorded) or red (dropped)
/** @param {any} mem @param {ReturnType<typeof ciOf>} ci @param {any} out @param {FlakyRerun | null} flakyRerun */
function flakyEvent(mem, ci, out, flakyRerun) {
  if (!flakyRerun || mem.flaky_rerun === mem.head || ci.noLog.length) return false;
  const jobs = namedFailures(ci.failed);
  if (!jobs) return false;
  const res = flakyRerun(jobs);
  if (!res.rerun.length || res.rerun.length !== ci.failed.length) return false;
  mem.flaky_rerun = mem.head;
  mem.flaky_pending = { head: mem.head, jobs };
  Object.assign(out, { action: 'rerun', rerun_jobs: ci.failed.map((j) => j.name), rerun: ci.failed, flaky_reason: res.reason });
  return true;
}

// failed jobs with their logs and nothing running: an infrastructure failure is re-run once (out.action 'rerun'),
// otherwise it wakes once per head, run of the jobs and set of failed jobs. A log still missing once every job
// finished is waited for LOG_WAIT_POLLS polls, then the agent is woken without it.
/** @param {any} mem @param {ReturnType<typeof ciOf>} ci @param {any[]} events @param {any} out @param {FlakyRerun | null} flakyRerun */
function ciEvent(mem, ci, events, out, flakyRerun) {
  if (ci.running.length) {
    // the jobs run again on the same head (a re-run on the platform, after the gate): their next failure is new
    if (mem.ci_woken && mem.ci_woken.startsWith(`${mem.head}:`)) mem.ci_woken = null;
    mem.no_log = null;
    return;
  }
  if (!ci.failed.length) return;
  const key = `${mem.head}:${ci.failed.map((j) => j.name).sort().join(',')}`;
  if (ci.noLog.length) {
    const polls = mem.no_log?.key === key ? mem.no_log.polls + 1 : 1;
    mem.no_log = { key, polls };
    if (polls < LOG_WAIT_POLLS) return;
  }
  const classes = ci.failed.map((j) => classifyFailure(j.log));
  const infra = classes.every((c) => c === 'infra');
  const toRerun = infra ? ci.failed.filter((j) => !mem.rerun.includes(j.name)) : [];
  if (toRerun.length && toRerun.length === ci.failed.length) {
    mem.rerun = [...mem.rerun, ...toRerun.map((j) => j.name)];
    Object.assign(out, { action: 'rerun', rerun_jobs: toRerun.map((j) => j.name), rerun: toRerun });
    return;
  }
  if (flakyEvent(mem, ci, out, flakyRerun)) return;
  mem.flaky_pending = null; // #697: red again after the flaky rerun: a real failure, nothing recorded
  if (mem.ci_woken === key) return;
  mem.ci_woken = key;
  // #697: the first red of this head (no flaky rerun on it): its named failures, recorded when the same head goes
  // green later (a rerun on the platform); a second red on the head is never flaky
  const firstRed = mem.flaky_rerun !== mem.head && mem.red_seen?.head !== mem.head;
  mem.red_seen = { head: mem.head, jobs: firstRed ? namedFailures(ci.failed) : null };
  const failureClass = infra ? 'infra' : classes.includes('code') ? 'code' : 'unknown';
  const names = ci.failed.map((j) => j.name);
  const noLog = ci.noLog.length ? ` (no log could be read for ${ci.noLog.map((j) => j.name).join(', ')})` : '';
  events.push({ kind: 'ci_failed', head: mem.head, jobs: names, failure_class: failureClass, why: `${names.join(', ')} failed${infra ? ' again after a re-run (infrastructure)' : ''}${noLog}` });
  Object.assign(out, { failure_log: failureLog(ci.failed), failure_class: failureClass });
}

// #819: the comments a command posted, by the part of their link that names them (`issuecomment-5001`, `note_42`): `gh pr
// comment` and `glab mr note` print the new comment's link alone on a line. More links than posts (the command also
// listed comments) says nothing about whose they are: none is taken, so a person's comment is never lost.
const POSTS = /\b(?:gh\s+pr\s+comment|glab\s+mr\s+note(?!\s+(?:list|resolve|reopen|delete)\b))\b/g;
const COMMENT_LINK = /^\s*https?:\/\/\S+#(issuecomment-\d+|note_\d+)\s*$/gm;
/** @param {unknown} command @param {unknown} output @returns {string[]} */
function postedComments(command, output) {
  const posts = String(command ?? '').match(POSTS) || [];
  if (!posts.length) return [];
  const refs = [...new Set([...String(output ?? '').matchAll(COMMENT_LINK)].map((m) => m[1]))];
  return refs.length <= posts.length ? refs : [];
}

// #819: what a comment says, on one line: its first line with text, '' for none (a review with only inline comments)
const QUOTE_MAX = 120;
/** @param {any} c */
function firstLine(c) {
  const line = (String(c?.body || '').split(/\r?\n/).find((l) => l.trim()) || '').replace(/\s+/g, ' ').trim();
  return line.length > QUOTE_MAX ? `${line.slice(0, QUOTE_MAX - 1)}…` : line;
}

// each review comment / change request wakes once (by id); #819 never one the run posted (`own`: postedComments' refs),
// and the reason quotes the first line of the change request, else of the first comment with text
/** @param {any} mem @param {any} snap @param {any[]} events @param {Set<string>} own */
function reviewEvent(mem, snap, events, own) {
  const fresh = (Array.isArray(snap.comments) ? snap.comments : []).filter((c) => !mem.comments.includes(String(c.id)) && !own.has(c.ref));
  if (!fresh.length) return;
  mem.comments = [...mem.comments, ...fresh.map((c) => String(c.id))];
  const changes = fresh.filter((c) => c.kind === 'changes_requested');
  const authors = [...new Set(fresh.map((c) => c.author || '?'))].join(', ');
  const quote = [...changes, ...fresh].map(firstLine).find(Boolean);
  events.push({ kind: 'review', ids: fresh.map((c) => String(c.id)), why: `${changes.length ? 'changes requested' : plural(fresh.length, 'new review comment')} by ${authors}${quote ? `: "${quote}"` : ''}` });
}

// the PR behind its base wakes once per base head
/** @param {any} mem @param {any} snap @param {any[]} events */
function behindEvent(mem, snap, events) {
  if (!snap.behind) {
    mem.behind_woken = null;
    return;
  }
  const mark = snap.base?.head || 'behind';
  if (mem.behind_woken === mark) return;
  mem.behind_woken = mark;
  events.push({ kind: 'behind', base: snap.base?.head || null, why: `the base${snap.base?.ref ? ` ${snap.base.ref}` : ''} moved and the PR/MR is behind` });
}

/** @type {Record<string, string>} */
const EVENT_STATUS = { conflict: 'conflict', ci_failed: 'failed', review: 'review', behind: 'behind' };

// a poll without a new event: what the watcher is waiting for
/** @param {any} mem @param {any} snap @param {ReturnType<typeof ciOf>} ci @param {boolean} newHead */
function quietOutcome(mem, snap, ci, newHead) {
  if (snap.conflict) return { status: 'conflict', reason: 'the conflict was handed to the agent: waiting for its push', reason_key: 'run.watcher_handed' };
  const handed = mem.ci_woken && mem.ci_woken.startsWith(`${mem.head}:`) && ci.failed.length && !ci.running.length;
  if (handed) return { status: 'failed', reason: 'the failure was handed to the agent: waiting for its push', reason_key: 'run.watcher_handed' };
  return ciWaiting(ci, newHead);
}

// opts.flakyRerun (#697): see flakyEvent; without it, no flaky rerun. opts.ownComments (#819): see reviewEvent
/** @param {any} memory @param {any} snap @param {{ flakyRerun?: FlakyRerun | null, ownComments?: Set<string> }} [opts] */
function observe(memory, snap, { flakyRerun = null, ownComments = new Set() } = {}) {
  const prev = memory && typeof memory === 'object' ? memory : null;
  const newHead = !!prev && prev.head !== (snap.head || null);
  /** @type {any} */
  const mem = memoryOf(prev, snap, newHead);
  const state = String(snap.state || 'open');
  if (state === 'merged' || state === 'closed') {
    return { memory: mem, wake: false, status: state, event: null, events: [], reason: `the PR/MR was ${state === 'merged' ? 'merged' : 'closed without merge'}`, reason_key: null };
  }
  const ci = ciOf(snap);
  /** @type {any[]} */
  const events = [];
  /** @type {any} */
  const out = {};
  conflictEvent(mem, snap, events);
  ciEvent(mem, ci, events, out, flakyRerun);
  reviewEvent(mem, snap, events, ownComments);
  behindEvent(mem, snap, events);
  if (out.action === 'rerun' && out.flaky_reason) {
    return { memory: mem, wake: false, status: 'pending', event: null, events: [], reason: `known flaky tests in ${out.rerun_jobs.join(', ')}: ${out.flaky_reason} (no agent)`, reason_key: 'run.watcher_flaky_rerun', ...out };
  }
  if (out.action === 'rerun') {
    return { memory: mem, wake: false, status: 'pending', event: null, events: [], reason: `infrastructure failure in ${out.rerun_jobs.join(', ')}: re-running the failed jobs once (no agent)`, reason_key: 'run.watcher_infra_rerun', ...out };
  }
  if (events.length) {
    return { memory: mem, wake: true, status: EVENT_STATUS[events[0].kind], event: events[0], events, reason: `woke the agent: ${events.map((e) => e.why).join('; ')}`, reason_key: null, ...out };
  }
  const quiet = quietOutcome(mem, snap, ci, newHead);
  // #697: the flaky rerun went green, or the head's first red went green on the same head: its jobs, to record in
  // the project's list (flaky_after: 'flaky_rerun' | 'same_head')
  const passed = quiet.status === 'passed';
  const afterRerun = passed && mem.flaky_pending?.head === mem.head ? mem.flaky_pending.jobs : null;
  const sameHead = passed && !afterRerun && mem.red_seen?.head === mem.head ? mem.red_seen.jobs : null;
  const flakyPassed = afterRerun || sameHead;
  if (passed) { mem.flaky_pending = null; mem.red_seen = null; }
  return { memory: mem, wake: false, event: null, events, ...quiet, ...(flakyPassed ? { flaky_passed: flakyPassed, flaky_after: afterRerun ? 'flaky_rerun' : 'same_head' } : {}) };
}

// ---- the platforms' JSON → the snapshot ----------------------------------------------------------------
const lower = (/** @type {any} */ s) => String(s || '').toLowerCase();
/** @param {any} logs @param {string} name */
// a job's read log: its text, or (#639, probes.js cachedLog) { log, tried: [{ source, why }] } with the ways that failed
const logOf = (logs, name) => {
  const read = logs ? logs[name] : null;
  const text = typeof read === 'string' ? read : read && typeof read === 'object' ? read.log : null;
  const log = typeof text === 'string' && text.trim() ? text : null;
  const tried = read && typeof read === 'object' && Array.isArray(read.tried) ? read.tried : [];
  return { log_available: !!log, log, ...(!log && tried.length ? { log_tried: tried } : {}) };
};

// `gh pr view --json state,mergeable,mergeStateStatus,headRefOid,baseRefName,baseRefOid,statusCheckRollup,comments,reviews`
/** @param {{ pr: any, logs?: any }} input */
function githubSnapshot({ pr, logs = {} }) {
  const jobs = (Array.isArray(pr.statusCheckRollup) ? pr.statusCheckRollup : []).filter((c) => c && typeof c === 'object').map((c) => {
    const name = String(c.name || c.context || '?');
    const bucket = github.checkBucket(c);
    const status = bucket !== 'pending' ? 'completed' : ['QUEUED', 'PENDING', 'WAITING', 'REQUESTED', 'EXPECTED'].includes(String(c.status || c.state || '').toUpperCase()) ? 'queued' : 'in_progress';
    const raw = lower(c.conclusion || c.state);
    const conclusion = bucket === 'pending' ? null : bucket === 'fail' ? (raw === 'cancelled' ? 'cancelled' : 'failure') : raw === 'skipped' ? 'skipped' : 'success';
    return { id: name, name, url: String(c.detailsUrl || c.targetUrl || ''), status, conclusion, ...(bucket === 'fail' ? logOf(logs, name) : { log_available: false, log: null }) };
  });
  const comments = [
    ...(pr.comments || []).map((/** @type {any} */ c) => ({ id: String(c.id), ref: String(c.url || '').split('#')[1] || null, author: c.author?.login || '?', body: String(c.body || ''), kind: 'comment' })),
    // a COMMENTED review with an empty body carries inline comments on the diff; an approval with no text needs no answer
    ...(pr.reviews || []).filter((/** @type {any} */ r) => ['CHANGES_REQUESTED', 'COMMENTED'].includes(r.state) || String(r.body || '').trim())
      .map((/** @type {any} */ r) => ({ id: String(r.id), author: r.author?.login || '?', body: String(r.body || ''), kind: r.state === 'CHANGES_REQUESTED' ? 'changes_requested' : 'review' })),
  ];
  const s = lower(pr.state);
  return {
    state: s === 'merged' ? 'merged' : s === 'closed' ? 'closed' : 'open',
    head: pr.headRefOid || null,
    base: { ref: pr.baseRefName || null, head: pr.baseRefOid || null },
    behind: github.pullBehind(pr),
    conflict: github.pullConflict(pr),
    jobs,
    comments,
  };
}

// a GitLab job → the snapshot's status / conclusion (the adapter's bucket decides failed / passed). A failed job
// allowed to fail does not fail the pipeline (skipped); a manual job that blocks the pipeline (allow_failure false)
// waits for someone (queued), it is not a green pipeline.
/** @param {any} j */
function glJobState(j) {
  const s = lower(j.status);
  const bucket = gitlab.jobBucket(s);
  if (bucket === 'fail') return { status: 'completed', conclusion: j.allow_failure ? 'skipped' : s === 'failed' ? 'failure' : 'cancelled' };
  if (bucket === 'pass') return { status: 'completed', conclusion: 'success' };
  if (s === 'manual' && j.allow_failure === false) return { status: 'queued', conclusion: null };
  if (bucket === 'skipping') return { status: 'completed', conclusion: 'skipped' };
  return { status: s === 'running' ? 'in_progress' : 'queued', conclusion: null };
}

// `glab mr view --output json`, the head pipeline's jobs, the MR's discussions, the failed jobs' traces
/** @param {{ mr: any, jobs?: any[], discussions?: any[], logs?: any }} input */
function gitlabSnapshot({ mr, jobs = [], discussions = [], logs = {} }) {
  const s = lower(mr.state);
  return {
    state: s === 'merged' ? 'merged' : s === 'closed' ? 'closed' : 'open',
    head: mr.sha || null,
    base: { ref: mr.target_branch || null, head: mr.diff_refs?.start_sha || null },
    behind: gitlab.pullBehind(mr),
    conflict: gitlab.pullConflict(mr),
    jobs: (jobs || []).filter((j) => j && typeof j === 'object').map((j) => {
      const name = String(j.name || '?');
      const st = glJobState(j);
      return { id: j.id, name, url: String(j.web_url || ''), ...st, ...(failedJob(st) ? logOf(logs, name) : { log_available: false, log: null }) };
    }),
    comments: (discussions || []).flatMap((d) => (Array.isArray(d?.notes) ? d.notes : []))
      .filter((n) => n && !n.system)
      .map((n) => ({ id: String(n.id), ref: `note_${n.id}`, author: n.author?.username || '?', body: String(n.body || ''), kind: 'comment' })),
  };
}

// the bare states that only mean "wait" (the watcher's own reading decides)
const QUIET_STATES = ['none', 'pending', 'unchanged'];

// The run's method (mixed into run/transitions.js methods, `this` the run): pollStep's decision for a probe result
// with a snapshot → { action: poll | agent | output, output }. The memory lives on the step's state (st.prWatch:
// kept across the agent's turns, so the same event never wakes it twice); the reason goes on r (the step.probe event).
const prWatchMethods = {
  // #819: the comments this run's agents posted on a PR/MR (this.ownComments), from each tool result of their turns
  // (run/turns.js); calls: tool call id → the call
  /** @this {any} @param {Map<string, any>} calls @param {any} item */
  noteOwnComments(calls, item) {
    if (item.kind !== 'tool_result') return;
    for (const ref of postedComments(calls.get(item.id)?.input?.command, item.output)) (this.ownComments ??= new Set()).add(ref);
  },

  // #819: the same of a recovered run (run/resume.js seedRecovery), from its log
  /** @this {any} @param {any[]} events */
  seedOwnComments(events) {
    const calls = new Map();
    for (const { type, session_id: session, item } of events) {
      if (type !== 'session.stream' || !item) continue;
      const id = `${session}\n${item.id}`;
      if (item.kind === 'tool_call') calls.set(id, item);
      this.noteOwnComments(calls, { ...item, id });
    }
  },

  // pollStep: the check finished the step with the wait.* output; the decision log names the key it came from
  /** @this {any} @param {any} step @param {any} st @param {number} t0 @param {{ r: any, target: string, state: string, output: any, finishKey: string | null }} d */
  finishByProbe(step, st, t0, { r, target, state, output, finishKey }) {
    const w = step.wait;
    const key = finishKey || { passed: 'output', none: 'no_trigger_output' }[state] || 'infra_output';
    this.logDecisions('orchestrator', step.id, [['wait', `finished ${step.id} without an agent turn`, `${w.probe}: ${r.detail}`, target, JSON.stringify(w[key])]]);
    st.output = output;
    return this.finishStep(step, st, output, { ...this.ctx, output, iteration: st.iteration }, t0, { probe: w.probe });
  },

  // #697: observe with the project's known flaky tests (a real run with a project): a red CI of only those reruns
  // once; the rerun green, its tests are recorded in the list
  /** @this {any} @param {any} step @param {any} st @param {any} snapshot */
  observeWithFlaky(step, st, snapshot) {
    const listPath = this.projectId && !this.machine?.simulated && this.runDir ? flakyListPath(path.dirname(path.dirname(this.runDir)), this.projectId) : null;
    const seen = observe(st.prWatch ?? null, snapshot, { flakyRerun: listPath ? (jobs) => ciFlakyRerun(listPath, jobs) : null, ownComments: this.ownComments });
    if (listPath && seen.flaky_passed) {
      const updated = recordCiRerun(listPath, { jobs: seen.flaky_passed, passed: true, platform: 'ci', at: new Date().toISOString() });
      const how = seen.flaky_after === 'same_head' ? 'red then green on the same commit' : 'the rerun of the known flaky tests passed';
      this.emitEvent('log', { level: 'info', kind: 'pr_watch_flaky', step_id: step.id, message: `${step.id}: ${how}: ${updated.map((e) => `${e.file} (${e.count} times)`).join(', ')} recorded as flaky` });
    }
    return seen;
  },

  /** @this {any} @param {any} step @param {any} st @param {any} r @param {{ target: string, grace: string, finishWith: (key: string) => any }} opts */
  async watchPr(step, st, r, { target, grace, finishWith }) {
    const w = step.wait;
    const seen = this.observeWithFlaky(step, st, r.snapshot);
    st.prWatch = seen.memory;
    Object.assign(r, { reason: seen.reason, reason_key: seen.reason_key, wake: seen.wake, failure_log: seen.failure_log || null });
    if (seen.action === 'rerun') {
      this.emitEvent('log', { level: 'info', kind: 'pr_watch_rerun', step_id: step.id, message: `${step.id}: ${seen.reason}` });
      const res = await Promise.resolve(this.machine.rerunJobs?.({ target, jobs: seen.rerun })).catch((/** @type {any} */ e) => ({ error: e.message }));
      if (res?.error) this.emitEvent('log', { level: 'warn', step_id: step.id, message: `${step.id}: the re-run failed (${res.error})` });
      return { action: 'poll', output: null };
    }
    if (seen.wake) {
      r.detail = seen.reason;
      // an infrastructure failure seen again after its re-run: wait.infra_output, no agent turn helps
      const infra = seen.event?.kind === 'ci_failed' && seen.failure_class === 'infra' && w.infra_output && seen.events.length === 1;
      // #444: no agent is called there: the reason (the step.probe event, the ci_failed gate's "Last error" through
      // wait.infra_output's failure_log) says what happened, not "woke the agent"
      if (infra) {
        Object.assign(r, { reason: `${seen.event.why}: no agent called (a code fix would not help)`, reason_key: 'run.watcher_infra_again', wake: false });
        r.detail = `${r.reason}\n${seen.failure_log}`;
      }
      const output = infra ? finishWith('infra_output') : null;
      return { action: output ? 'output' : 'agent', output };
    }
    // merged while CI ran (auto-merge, a manual merge): the step is done, the PR monitor ends the run; closed without
    // merge: the agent decides, as without the watcher
    if (seen.status === 'merged' || seen.status === 'closed') {
      const output = seen.status === 'merged' && w.output ? finishWith('output') : null;
      return { action: output ? 'output' : 'agent', output };
    }
    if (seen.status === 'passed') {
      // the platform agrees (a GitLab pipeline with a job allowed to fail is green)
      if (r.state === 'passed' && w.output) {
        const output = finishWith('output');
        return { action: output ? 'output' : 'agent', output };
      }
      // the jobs look green but the platform does not say passed (a pipeline waiting on a manual job): the agent
      if (!QUIET_STATES.includes(r.state)) {
        Object.assign(r, { reason: `the jobs passed but the platform reports ${r.detail || r.state}: calling the agent`, reason_key: null });
        return { action: 'agent', output: null };
      }
    }
    // #184: no check on the head commit yet: the grace (or wait.no_trigger_output) still decides
    if (r.state === 'none') return this.noCheckYet(w, st, grace, finishWith);
    // a state the snapshot does not show (unknown: a manual pipeline, someone has to act): the agent, as before
    if (r.state === 'unknown') return { action: 'agent', output: null };
    return { action: 'poll', output: null };
  },
};

module.exports = {
  classifyFailure,
  failedJob,
  githubSnapshot,
  gitlabSnapshot,
  observe,
  postedComments,
  prWatchMethods,
  WAIT_ADVICE_KEYS,
};
