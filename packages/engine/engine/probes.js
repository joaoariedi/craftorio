// Deterministic checks the engine runs between the turns of a `/loop` step (`wait:` in the YAML),
// so an agent is not called (and paid) only to ask GitHub/GitLab whether CI finished.
//
// A probe reads the state of a pull/merge request or a CI run with `gh` / `glab` and returns
// { state, detail, fingerprint? }:
//   pr_checks     pending | none (no check registered) | passed | failed | conflict | merged | closed
//                 | quota_exhausted (GitHub Actions minutes ran out: no check will start this month; #441 only
//                 with no check started on a private repository)
//                 | failing (#397, GitHub: a check failed while others still run; the engine keeps waiting)
//                 | runner_failed (#397, GitHub: every failed job's log shows a runner failure; `reruns`: the
//                 commands that re-run the failed jobs, which the engine runs once before calling an agent);
//                 #402 with `snapshot`, also the PR watcher's snapshot (jobs, logs, conflict, comments, base);
//                 the watcher then classifies the failed logs and re-runs itself (no runner_failed read)
//   pr_changes    open | merged | closed, with a fingerprint of what the agent reacts to (head commit,
//                 mergeability, review decision, comments and reviews, check results)
//   workflow_run  pending | passed | failed
//   pr_mergeable  passed (open, no conflict, checks green or none) | conflict | failed | pending
//                 | blocked (branch protection: a required review or check) | behind | merged | closed:
//                 the check right before a merge (`check:` on a gate, `precheck:` on a transition)
//   pr_monitor    (#809, the `pr_monitor` step, not a `wait.probe`) the PR/MR's card: the service reads it with
//                 run-pr.js fetchPrMonitor; here only pr_changes' open | merged | closed
// The engine decides what each state means (poll again, finish the step, or call the agent).

const {
  homebrewInstalled,
  resolveCommand,
} = require('./providers');
const {
  checkRunOf,
  readFailedJob,
  RUNNER_FAILURES,
  runnerFailure,
} = require('./check-logs');
const { childEnv, PLATFORM_CLIS } = require('./child-env');
const {
  failedJob,
  githubSnapshot,
  gitlabSnapshot,
} = require('./pr-watcher');
const { installHint } = require('../domains/machine/install-commands');
const { execShim } = require('../domains/machine/shell');
const github = require('@craftorio/shared/platforms/github');
const gitlab = require('@craftorio/shared/platforms/gitlab');
const {
  findPlatform,
  knownVisibility,
  PLATFORMS,
  resolvePlatform,
} = require('@craftorio/shared/platforms');
// defined with the field rules (wait.probe), which load without Node (#488)
const { PROBES } = require('./run/field-rules');

// URL (agent output) → { platform (the short id: gh | gl), host, repo, kind: 'pr' | 'run', id }, or null.
// The URL forms are the adapters' parseTargetUrl (packages/shared/platforms/).
function parseTarget(url) {
  for (const p of PLATFORMS) {
    const t = p.parseTargetUrl(url);
    if (t) return { platform: p.short, ...t };
  }
  return null;
}

// ---- GitHub ------------------------------------------------------------------------------------
// the conclusions and the check rule live in the adapter (#812: one copy, the PRs screen's list uses them too)
const { GH_PASSED } = github;
const ghCheckBucket = github.checkBucket;

const checkName = (c) => c.name || c.context || '?';
const countBuckets = (buckets) => buckets.reduce((a, b) => ({ ...a, [b]: (a[b] || 0) + 1 }), {});

// `gh pr view --json state,mergeable,mergeStateStatus,headRefOid,statusCheckRollup[,reviewDecision,comments,reviews]`
function ghPrState(pr) {
  const checks = (pr.statusCheckRollup || []).map((c) => ({ name: checkName(c), bucket: ghCheckBucket(c), at: c.completedAt || '' }));
  const n = countBuckets(checks.map((c) => c.bucket));
  // #397: a failed check keeps its end time, so the same job failing again after a re-run is a change
  const fingerprint = JSON.stringify({
    head: pr.headRefOid || null, state: pr.state || null, mergeable: pr.mergeable || null, merge_state: pr.mergeStateStatus || null,
    review: pr.reviewDecision || null, comments: (pr.comments || []).length, reviews: (pr.reviews || []).length,
    checks: checks.map((c) => `${c.name}:${c.bucket}${c.bucket === 'fail' && c.at ? `@${c.at}` : ''}`).sort(),
  });
  const failed = checks.filter((c) => c.bucket === 'fail').map((c) => c.name);
  const s = String(pr.state || '').toUpperCase();
  let state;
  let detail;
  if (s === 'MERGED') [state, detail] = ['merged', 'the PR was merged'];
  else if (s === 'CLOSED') [state, detail] = ['closed', 'the PR was closed without merge'];
  else if (pr.mergeable === 'CONFLICTING' || pr.mergeStateStatus === 'DIRTY') [state, detail] = ['conflict', 'the PR conflicts with its base (CI will not start)'];
  // #397: a failed check while others still run is not handed over yet: GitHub serves its log once the run ends
  else if (failed.length && n.pending) [state, detail] = ['failing', `checks failed: ${failed.join(', ')}; waiting for ${n.pending} of ${checks.length} checks still running (the failed job's log is readable once they end)`];
  else if (failed.length) [state, detail] = ['failed', `checks failed: ${failed.join(', ')}`];
  else if (!checks.length) [state, detail] = ['none', 'no check registered on the head commit yet'];
  else if (n.pending) [state, detail] = ['pending', `${n.pending} of ${checks.length} checks still running`];
  else [state, detail] = ['passed', `all ${checks.length} checks passed`];
  return { state, detail, fingerprint, head: pr.headRefOid || null };
}

// #397: what a failed job's log says when the runner, not the code, failed it: check-logs.js RUNNER_FAILURES (one
// list with the #402 PR watcher's classifyFailure; extend it there)
// the failed Actions jobs of a `gh pr view` rollup → [{ name, url, ids: { run, job } | null }] (a commit status has no job)
function ghFailedJobs(pr) {
  return (pr.statusCheckRollup || []).filter((c) => ghCheckBucket(c) === 'fail').map((c) => ({ name: checkName(c), url: c.detailsUrl, ids: github.checkRunOf(c.detailsUrl) }));
}
// #397/#402: failed GitHub Actions jobs ({ url }) → one `gh run rerun <run> --failed` per workflow run
function ghRerunCommands(t, jobs) {
  return [...new Set(jobs.map((j) => checkRunOf(j.url)?.run).filter(Boolean))].map((id) => github.runRerunCommand(t, id));
}
// #397 pr_checks `failed` (every check done): when the log of EVERY failed job shows a runner failure, the state is
// `runner_failed` with `reruns` (the { cli, args } re-running each run's failed jobs) and the engine re-runs them once.
// readLog({ run, job }) → the job's log text; a log that cannot be read leaves the state `failed` (the agent reads it).
async function withRunnerFailure(result, pr, t, readLog) {
  if (result.state !== 'failed') return result;
  const jobs = ghFailedJobs(pr);
  if (!jobs.length || jobs.some((j) => !j.ids)) return result;
  const seen = [];
  for (const j of jobs) {
    let line = null;
    try { line = runnerFailure(await readLog(j.ids)); } catch { /* unreadable: not a known runner failure */ }
    if (!line) return result;
    seen.push(`${j.name}: ${line}`);
  }
  return { ...result, state: 'runner_failed', detail: `runner failure, not the code (${seen.join('; ')})`, reruns: ghRerunCommands(t, jobs) };
}

// pr_mergeable: the PR/MR state (ghPrState / glMrState) plus what only blocks the merge itself.
// GitHub: mergeStateStatus BLOCKED (required review or check) / BEHIND (base protection wants it
// up to date) / UNKNOWN (GitHub is still computing it: pending). GitLab: detailed_merge_status.
function mergeableState(r, { mergeState, glStatus } = {}) {
  if (r.state === 'failing') return { state: 'failed', detail: r.detail, head: r.head }; // #397: a failed check blocks the merge at once
  if (['merged', 'closed', 'conflict', 'failed', 'pending'].includes(r.state)) return { state: r.state, detail: r.detail, head: r.head };
  const ms = String(mergeState || '').toUpperCase();
  const gl = String(glStatus || '').toLowerCase();
  if (github.pullBehind({ mergeStateStatus: ms }) || gitlab.pullBehind({ detailed_merge_status: gl })) return { state: 'behind', detail: 'the branch is behind its base and the base requires it up to date', head: r.head };
  if (ms === 'BLOCKED' || ['not_approved', 'discussions_not_resolved', 'blocked_status', 'requested_changes'].includes(gl)) {
    return { state: 'blocked', detail: `the merge is blocked by the base's protection (${ms || gl})`, head: r.head };
  }
  if (ms === 'UNKNOWN' || ['checking', 'unchecked', 'preparing'].includes(gl)) return { state: 'pending', detail: 'the mergeability is still being computed', head: r.head };
  return { state: 'passed', detail: r.state === 'none' ? 'mergeable, no check registered' : `mergeable, ${r.detail}`, head: r.head };
}

// `gh run view --json status,conclusion,url,name`
function ghRunState(run) {
  const name = run.name ? `${run.name}: ` : '';
  if (String(run.status || '').toLowerCase() !== 'completed') return { state: 'pending', detail: `${name}run ${String(run.status || 'queued').toLowerCase()}` };
  const k = String(run.conclusion || '').toUpperCase();
  if (GH_PASSED.includes(k)) return { state: 'passed', detail: `${name}run finished (${run.conclusion})` };
  return { state: 'failed', detail: `${name}run finished with ${run.conclusion || 'no conclusion'}` };
}

// ---- GitLab ------------------------------------------------------------------------------------
// the pipeline states live in the adapter (#812: one copy, the MRs screen's list uses them too)
const { GL_FAILED, GL_PENDING } = gitlab;

// `glab mr view <iid> --output json`
function glMrState(mr) {
  const pipeline = mr.head_pipeline || mr.pipeline || null;
  const ps = String(pipeline?.status || '').toLowerCase();
  const fingerprint = JSON.stringify({
    head: mr.sha || null, state: mr.state || null, conflicts: !!mr.has_conflicts, merge_status: mr.detailed_merge_status || mr.merge_status || null,
    notes: mr.user_notes_count ?? null, discussions_resolved: mr.blocking_discussions_resolved ?? null, pipeline: ps || null,
  });
  const s = String(mr.state || '').toLowerCase();
  let state;
  let detail;
  if (s === 'merged') [state, detail] = ['merged', 'the MR was merged'];
  else if (s === 'closed') [state, detail] = ['closed', 'the MR was closed without merge'];
  else if (mr.has_conflicts || mr.detailed_merge_status === 'conflict') [state, detail] = ['conflict', 'the MR conflicts with its target branch'];
  else if (!ps) [state, detail] = ['none', 'no pipeline registered on the head commit yet'];
  else if (GL_FAILED.includes(ps)) [state, detail] = ['failed', `pipeline ${ps}`];
  else if (GL_PENDING.includes(ps)) [state, detail] = ['pending', `pipeline ${ps}`];
  else if (ps === 'success' || ps === 'skipped') [state, detail] = ['passed', `pipeline ${ps}`];
  else [state, detail] = ['unknown', `pipeline ${ps}`]; // manual: someone has to act
  return { state, detail, fingerprint, head: mr.sha || null };
}

// `glab api projects/:id/pipelines/:id`
function glPipelineState(p) {
  const ps = String(p.status || '').toLowerCase();
  if (GL_PENDING.includes(ps)) return { state: 'pending', detail: `pipeline ${ps}` };
  if (ps === 'success') return { state: 'passed', detail: 'pipeline success' };
  if (GL_FAILED.includes(ps)) return { state: 'failed', detail: `pipeline ${ps}` };
  return { state: 'unknown', detail: `pipeline ${ps || 'without status'}` };
}

// ---- running the CLIs ----------------------------------------------------------------------------
// text: resolve the output as it is (#397: a job's log), else its parsed JSON
function run(cmd, args, { cwd, signal, timeout = 60000, text = false }) {
  const resolved = resolveCommand(cmd);
  if (!resolved) {
    const hint = installHint(cmd, process.platform, { brew: homebrewInstalled() });
    return Promise.reject(new Error(`${cmd} is not installed${hint ? ` (${hint})` : ''}.`));
  }
  const { file } = resolved;
  return new Promise((resolve, reject) => {
    // #470 (SEC-5): the allowlisted environment with the platform tokens gh / glab authenticate with
    execShim(file, args, { cwd, signal, timeout, windowsHide: true, env: childEnv(process.env, { platforms: PLATFORM_CLIS }), maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(`${cmd} ${args.slice(0, 3).join(' ')}: ${String(stderr || err.message).trim().slice(0, 300)}`));
      if (text) return resolve(String(stdout));
      try { resolve(JSON.parse(String(stdout).replace(/^﻿/, ''))); } catch { reject(new Error(`${cmd} ${args.slice(0, 3).join(' ')}: the output is not JSON`)); }
    });
  });
}

const GH_PR_FIELDS = 'state,mergeable,mergeStateStatus,headRefOid,statusCheckRollup';

// pr_checks on github.com with no check started (#441: only `none`; a check that ran or runs proves minutes are left)
// on a private or internal repository (#441: Actions minutes are free on a public one): when the owner's Actions
// quota is exhausted (`quota(owner)` answers the message), none will run before the month resets, so the state
// becomes `quota_exhausted`. `visibility()` → the repository's 'public' | 'private' | 'internal' | null. A quota or a
// visibility that cannot be read changes nothing.
async function withQuota(result, t, quota, visibility) {
  const p = findPlatform(t.platform);
  if (!quota || !visibility || !p?.actionsQuota || t.host !== p.host || result.state !== 'none') return result;
  let message = null;
  try { message = await quota(t.repo.split('/')[0]); } catch { /* unknown quota */ }
  if (!message) return result;
  let seen = null;
  try { seen = knownVisibility(await visibility()); } catch { /* unknown visibility */ }
  return seen === 'private' || seen === 'internal' ? { ...result, state: 'quota_exhausted', detail: message } : result;
}

// a CLI's text output (#402: a job's log or trace; machine-actions.js prCommand: a merge, a close, a re-run) →
// { exit_code, output (its last `keep` characters) }; never throws. The platform tokens pass (#470); a failed check's
// log may be megabytes (#229): a large buffer, not execFile's 1 MB
/**
 * @param {string} cmd
 * @param {string[]} args
 * @param {{ cwd?: string, signal?: AbortSignal, timeout?: number, keep?: number }} [o]
 * @returns {Promise<{ exit_code: number|null, output: string }>}
 */
function runText(cmd, args, { cwd, signal, timeout = 60000, keep = 8000 } = {}) {
  const { file } = resolveCommand(cmd) || {};
  if (!file) return Promise.resolve({ exit_code: 127, output: `${cmd} is not installed` });
  return new Promise((resolve) => {
    execShim(file, args, { cwd, signal, timeout, windowsHide: true, env: childEnv(process.env, { platforms: PLATFORM_CLIS }), maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ exit_code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, output: `${stdout}${stderr}`.trim().slice(-keep) });
    });
  });
}

// #467: a platform CLI's stdout as text (rejects on a failure, as `run`): the run's PR description (pr-closing.js)
const runCli = (cmd, args, opts = {}) => run(cmd, args, { ...opts, text: true });

// #402: the failed jobs' logs already read, by head and job (a finished job's log does not change; a re-run is a new
// job URL): the watcher polls every minute while a handed failure waits for the agent's push. #639: read by more than
// one way (check-logs.js readFailedJob: the CLI's log, the API, the annotations, the test report artifact) →
// { log, tried }; a job with nothing readable is tried again on the next poll (a log not ready yet)
const LOG_CACHE = new Map();
const LOG_CACHE_MAX = 100;
async function cachedLog(t, head, j, text) {
  const key = `${t.host}/${t.repo}#${t.id}@${head}:${j.url || j.name}`;
  if (LOG_CACHE.has(key)) return LOG_CACHE.get(key);
  const read = await readFailedJob(t, { url: j.url, name: j.name }, text, { artifacts: true });
  const res = { log: read.log, tried: read.tried };
  if (read.log) {
    LOG_CACHE.set(key, res);
    if (LOG_CACHE.size > LOG_CACHE_MAX) LOG_CACHE.delete(LOG_CACHE.keys().next().value);
  }
  return res;
}

// #402: pr_checks' snapshot for the PR watcher (pr-watcher.js): the PR/MR's JSON, the jobs (GitLab: the head
// pipeline's), the MR's discussions and, once no job runs, the failed jobs' logs (read together, kept by head and
// job). null when the jobs cannot be read (the bare state decides, as before).
async function prSnapshot(p, t, raw, { read, cwd, signal }) {
  try {
    let build = (logs) => githubSnapshot({ pr: raw, logs });
    if (p.id === gitlab.id) {
      const pipeline = raw.head_pipeline || raw.pipeline || null;
      const jobs = pipeline?.id ? await read(gitlab.pipelineJobsCommand(t, pipeline.id)) : [];
      const discussions = await read(gitlab.projectApiCommand(t, `merge_requests/${t.id}/discussions?per_page=100`)).catch(() => []);
      build = (logs) => gitlabSnapshot({ mr: raw, jobs: Array.isArray(jobs) ? jobs : [], discussions: Array.isArray(discussions) ? discussions : [], logs });
    }
    const first = build({});
    const failed = first.jobs.filter(failedJob);
    if (!failed.length || first.jobs.some((j) => j.status !== 'completed')) return first;
    const text = (cli, args, o = {}) => runText(cli, args, { cwd, signal, ...o });
    const logs = await Promise.all(failed.map((j) => cachedLog(t, first.head, j, text)));
    return build(Object.fromEntries(failed.map((j, i) => [j.name, logs[i]])));
  } catch {
    return null;
  }
}

// #402: the commands that re-run an infrastructure failure's jobs once (the PR watcher; machine-actions.js
// rerunJobs): GitHub Actions `gh run rerun <run> --failed` per workflow run, GitLab a job's retry. [] when none can.
function rerunCommands(target, jobs) {
  const t = parseTarget(target);
  if (!t || t.kind !== 'pr') return [];
  if (resolvePlatform(t.platform).id === gitlab.id) {
    return [...new Set(jobs.map((j) => gitlab.jobIdOf(j.url) || j.id).filter(Boolean))].map((id) => gitlab.jobRetryCommand(t, id));
  }
  return ghRerunCommands(t, jobs);
}

// the fields an older `gh` may not know (Ubuntu's own package, 2.46, has no baseRefOid): asked until this process's gh
// refuses them, then left out. A probe that failed on one woke the agent at every read and kept its run slot (#614).
const LATE_FIELDS = ['baseRefOid'];
const unknownFields = new Set();

// the PR/MR's JSON with `fields`, without those this gh does not know; the base's commit then comes from the REST API
// (best effort: without it only "the base moved" is not told)
async function readRequest(p, t, fields, read) {
  const known = () => fields.split(',').filter((f) => !unknownFields.has(f)).join(',');
  for (;;) {
    let raw;
    try {
      raw = await read(p.requestViewCommand(t, known()));
    } catch (e) {
      const field = /Unknown JSON field: "(\w+)"/.exec(String(e?.message || ''))?.[1];
      if (!field || !LATE_FIELDS.includes(field) || unknownFields.has(field)) throw e;
      unknownFields.add(field);
      continue;
    }
    if (p.id !== github.id || !fields.includes('baseRefOid') || raw.baseRefOid) return raw;
    const pull = await read(github.pullApiCommand(t)).catch(() => null);
    return pull?.base?.sha ? { ...raw, baseRefOid: pull.base.sha } : raw;
  }
}

// { probe, target, cwd, signal, quota?, snapshot? } → { state, detail, fingerprint?, snapshot? }. Throws when the
// target is not a URL this probe can read or the CLI fails; the engine then calls the agent, as without `wait`.
// #402 `snapshot`: pr_checks also reads the PR watcher's snapshot (prSnapshot; not when the Actions quota ran out).
async function runProbe({ probe, target, cwd, signal, quota, snapshot = false }) {
  // #809: the PR monitor's card is the service's (areas/runs.js prMonitorProbe → run-pr.js fetchPrMonitor, a
  // layer above this one); an engine run without the service reads only whether the PR merged or closed
  if (probe === 'pr_monitor') return runProbe({ probe: 'pr_changes', target, cwd, signal, quota });
  if (!PROBES.includes(probe)) throw new Error(`unknown probe "${probe}"`);
  const t = parseTarget(target);
  const wantsPr = probe !== 'workflow_run';
  if (!t || (t.kind === 'pr') !== wantsPr) throw new Error(`${probe}: ${JSON.stringify(String(target ?? ''))} is not a ${wantsPr ? 'pull/merge request' : 'CI run or pipeline'} URL`);
  const p = resolvePlatform(t.platform);
  const read = (c) => run(c.cli, c.args, { cwd, signal });
  if (t.kind === 'run') return RUN_STATES[p.id](await read(p.runViewCommand(t)));
  const watch = snapshot && probe === 'pr_checks';
  const fields = probe === 'pr_changes' ? `${GH_PR_FIELDS},reviewDecision,comments,reviews` : watch ? `${GH_PR_FIELDS},isDraft,baseRefName,baseRefOid,comments,reviews` : GH_PR_FIELDS;
  // #397 runner_failed reads the failed jobs' logs; #402 with the watcher, prSnapshot reads them once instead
  const readLog = watch ? async () => null : (ids) => { const c = p.jobLogCommand(t, ids); return run(c.cli, c.args, { cwd, signal, text: true }); };
  const raw = await readRequest(p, t, fields, read);
  // #441: the repository's visibility (`gh api repos/<path>`), read only once the quota is exhausted
  const info = p.repoInfoCommand(t.repo);
  const visibility = async () => p.parseVisibility?.(await read({ cli: info.cli, args: [...info.args, ...p.apiHostArgs({ host: t.host })] }));
  const res = await REQUEST_PROBES[p.id](raw, { probe, t, quota, visibility, readLog });
  if (!watch || res.state === 'quota_exhausted') return res;
  if (raw.isDraft || raw.draft || raw.work_in_progress) res.draft = true; // #621: the ci wait says "draft, testing"
  const snap = await prSnapshot(p, t, raw, { read, cwd, signal });
  return snap ? { ...res, snapshot: snap } : res;
}

// a CI run's JSON → { state, detail }, per platform
const RUN_STATES = { [github.id]: ghRunState, [gitlab.id]: glPipelineState };
// a request's JSON → the probe's result, per platform
const REQUEST_PROBES = {
  [github.id]: async (pr, { probe, t, quota, visibility, readLog }) => {
    const state = ghPrState(pr);
    if (probe === 'pr_mergeable') return mergeableState(state, { mergeState: pr.mergeStateStatus });
    return probe === 'pr_checks' ? withRunnerFailure(await withQuota(state, t, quota, visibility), pr, t, readLog) : state;
  },
  [gitlab.id]: (mr, { probe }) => (probe === 'pr_mergeable' ? mergeableState(glMrState(mr), { glStatus: mr.detailed_merge_status }) : glMrState(mr)),
};

module.exports = {
  ghCheckBucket,
  ghFailedJobs,
  ghPrState,
  ghRunState,
  GL_FAILED,
  GL_PENDING,
  glMrState,
  glPipelineState,
  mergeableState,
  parseTarget,
  PROBES,
  rerunCommands,
  runCli,
  RUNNER_FAILURES,
  runnerFailure,
  runProbe,
  runText,
  withQuota,
  withRunnerFailure,
};
