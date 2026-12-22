// A run's pull/merge request and display title (#84), for the run lists, the sidebar, the Run
// screen, the run chat and the Backlog cards.
//
// - The PR comes from the latest step output with `pr_url` / `pr_number` (e.g. the `ci` step); a
//   resumed run without one of its own shows the PR of the run it resumes (the chain).
// - Its state is read with `gh pr view` / `glab mr view` (no LLM) and mapped to what the lists
//   show: pending | ready | failing | conflict | draft | merged | closed | open (| unknown when it
//   cannot be read). The service caches it (`prCache`) and refreshes the runs in progress.
// - The title the owner gives a run lives in runs/<id>/meta.json ({ title }), never in
//   events.jsonl. Without one, the default title is the issue ("#12 Title") or the task's first line.

const fs = require('fs');
const path = require('path');
const {
  ghPrState,
  glMrState,
  parseTarget,
} = require('../../engine/probes');
const { resolveCommand } = require('../../engine/providers');
const {
  MAX_FIX_ROUNDS,
  buildFixRequest,
} = require('../../engine/run/pr-fix');
const { projectAutoMerge } = require('../project/project-manifest');
const { execShim } = require('../machine/shell');
const github = require('@craftorio/shared/platforms/github');
const gitlab = require('@craftorio/shared/platforms/gitlab');
const {
  BLOCKER_WORDS,
  autoMergeDecision,
  mergeBlockers,
} = require('@craftorio/shared/pr-auto-merge');
const { issueLabel } = require('@craftorio/shared/roadmap-model');
const {
  knownVisibility,
  parseRepoUrl,
  projectPlatform,
  resolvePlatform,
} = require('@craftorio/shared/platforms');

// ---- the PR of a run ---------------------------------------------------------------------------
// One step output → { number, url } or null.
function prOfOutput(output) {
  if (!output || typeof output !== 'object') return null;
  const url = typeof output.pr_url === 'string' && /^https?:\/\//.test(output.pr_url) ? output.pr_url : null;
  const n = Number(output.pr_number);
  const number = Number.isInteger(n) && n > 0 ? n : url ? parseTarget(url)?.id ?? null : null;
  return url || number ? { number, url } : null;
}

// The latest step output with a PR, in a run's events → { number, url } or null.
function prOfEvents(events) {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.type !== 'step.finished') continue;
    const pr = prOfOutput(e.output);
    if (pr) return pr;
  }
  return null;
}

// ---- the PR state ----------------------------------------------------------------------------
const PR_STATES = ['closed', 'conflict', 'draft', 'failing', 'merged', 'open', 'pending', 'ready', 'unknown'];

// The state is the adapter's pullState (#812: the PRs screen's list reads it by the same rule); the detail, the
// probes' words (ghPrState / glMrState).
// `gh pr view --json state,isDraft,mergeable,mergeStateStatus,statusCheckRollup` → { state, detail }
function ghPrDisplay(pr) {
  const s = ghPrState(pr);
  const state = github.pullState(pr);
  // #797: a merged PR's commit is what its roadmap item keeps
  if (state === 'merged') return { state, detail: s.detail, ...(pr.mergeCommit?.oid ? { mergedCommit: pr.mergeCommit.oid } : {}) };
  // #621: the run's PR stays a draft while its pipeline is tested, then is marked ready (engine/run/pr-draft.js)
  if (state === 'draft') return { state, detail: `draft, testing (${s.detail})` };
  if (state === 'ready') return { state, detail: `ready to merge (${s.detail})` };
  if (state === 'open' && ghComputing(pr)) return { state, detail: `open, GitHub is still computing whether it can merge (${s.detail})` };
  if (state === 'open') return { state, detail: `open, ${s.detail}${pr.mergeStateStatus ? ` (${String(pr.mergeStateStatus).toLowerCase()})` : ''}` };
  return { state, detail: s.detail };
}

// #692 GitHub computes a PR's mergeability lazily (after its base moved): `mergeable: UNKNOWN` (or that merge
// state) says neither a conflict nor a protection yet. A conflict GitHub already names (DIRTY) is still one, and
// a merge state GitHub already names (BLOCKED, CLEAN…) wins over an UNKNOWN `mergeable`.
const ghComputing = (pr) => {
  const unknown = (v) => String(v || '').toUpperCase() === 'UNKNOWN';
  return !github.pullConflict(pr) && (pr.mergeStateStatus ? unknown(pr.mergeStateStatus) : unknown(pr.mergeable));
};

// `glab mr view <iid> --output json` → { state, detail }
function glMrDisplay(mr) {
  const s = glMrState(mr);
  const state = gitlab.pullState(mr);
  // #797: a squashed MR has no merge commit of its own: its squash commit is what landed
  const commit = mr.merge_commit_sha || mr.squash_commit_sha;
  if (state === 'merged') return { state, detail: s.detail, ...(commit ? { mergedCommit: commit } : {}) };
  if (state === 'draft') return { state, detail: `draft, testing (${s.detail})` };
  if (state === 'ready') return { state, detail: `ready to merge (${s.detail})` };
  if (state === 'open') return { state, detail: `open, ${s.detail}` };
  return { state, detail: s.detail };
}

// gh pr view's --json fields (glab mr view returns its whole JSON)
const REQUEST_FIELDS = 'state,isDraft,mergeable,mergeStateStatus,statusCheckRollup,mergeCommit';
// a request's JSON → { state, detail }, per platform
const DISPLAY = { [github.id]: ghPrDisplay, [gitlab.id]: glMrDisplay };

function readJson(cmd, args) {
  const { file } = resolveCommand(cmd) || {};
  if (!file) return Promise.reject(new Error(`${cmd} is not installed`));
  return new Promise((resolve, reject) => {
    execShim(file, args, { timeout: 30000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(`${cmd}: ${String(stderr || err.message).trim().slice(0, 300)}`));
      try { resolve(JSON.parse(String(stdout).replace(/^﻿/, ''))); } catch { reject(new Error(`${cmd}: the output is not JSON`)); }
    });
  });
}

// { url } → { state, detail } read from GitHub/GitLab; `reader(cmd, args)` replaces the CLI call (tests).
async function fetchPrState(pr, { reader = readJson } = {}) {
  const t = parseTarget(pr?.url);
  if (!t || t.kind !== 'pr') return { state: 'unknown', detail: 'not a pull/merge request URL' };
  const p = resolvePlatform(t.platform);
  const c = p.requestViewCommand(t, REQUEST_FIELDS);
  return DISPLAY[p.id](await reader(c.cli, c.args));
}

// #596: the runs' summary names a PR's state by what it waits for: RUN_PR_STATES, from the lists' state (the adapters'
// pullState: merged, closed, conflict, failing → checks_failed, pending → checks_running) and the review a branch rule
// still requires (GitHub reviewDecision REVIEW_REQUIRED, GitLab detailed_merge_status not_approved); any other open
// one (draft, ready) is open.
const RUN_PR_STATES = ['checks_failed', 'checks_running', 'closed', 'conflict', 'merged', 'open', 'waiting_approval'];
const LIST_TO_RUN_STATE = { closed: 'closed', conflict: 'conflict', failing: 'checks_failed', merged: 'merged', pending: 'checks_running' };
// { url } → { state (RUN_PR_STATES), detail } read from GitHub/GitLab (one `pr view` / `mr view`, as fetchPrState)
async function fetchRunPrState(pr, { reader = readJson } = {}) {
  const t = parseTarget(pr?.url);
  if (!t || t.kind !== 'pr') return { state: 'unknown', detail: 'not a pull/merge request URL' };
  const p = resolvePlatform(t.platform);
  const c = p.requestViewCommand(t, `${REQUEST_FIELDS},reviewDecision,latestReviews`);
  const json = await reader(c.cli, c.args);
  const shown = DISPLAY[p.id](json);
  const state = LIST_TO_RUN_STATE[shown.state] || (p.pullReview(json).status === 'required' ? 'waiting_approval' : 'open');
  return { ...shown, state };
}

// ---- the PR monitor's card (#809) -----------------------------------------------------------------
// What the pr_monitor step shows of a PR/MR, read with no LLM: { state (as fetchPrState), detail,
// ci: { status: passed | failed | running | manual (GitLab: waits for a manual job) | none (no CI on PRs), failed: [jobs] },
// review: { status: approved | changes_requested | required (approvals missing) | none, by: [logins] },
// conflicts: { status: none | base }, comments: { unanswered }, result: { ready, blockers: [what blocks the merge] } }.
// A merged or closed PR/MR is only its state (a merged one with its merge commit, `mergedCommit`, #341). A failed
// read rejects: the monitor keeps its last card.
// #811: also `head` (the PR's head commit: a pushed fix moves it) and `requests` (what the PR asks for, each with its
// author's write access: see ghRequests / glRequests).
const MONITOR_FIELDS = `${REQUEST_FIELDS},reviewDecision,latestReviews,comments,reviews,headRefOid`;
const THREADS_QUERY = 'query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){pullRequest(number:$n){reviewThreads(first:100){nodes{id isResolved path line comments(first:20){nodes{id databaseId author{login} body url}}}}}}}';

async function fetchPrMonitor(pr, { reader = readJson } = {}) {
  const t = parseTarget(pr?.url);
  if (!t || t.kind !== 'pr') throw new Error(`${JSON.stringify(String(pr?.url ?? ''))} is not a pull/merge request URL`);
  const p = resolvePlatform(t.platform);
  const c = p.requestViewCommand(t, MONITOR_FIELDS);
  const raw = await reader(c.cli, c.args);
  const shown = DISPLAY[p.id](raw);
  // #341: a merged PR/MR keeps its merge commit (pr_monitor's output.commit → the run's merged_commit)
  if (prEnded(shown.state)) return { state: shown.state, detail: shown.detail, ...(shown.mergedCommit ? { mergedCommit: shown.mergedCommit } : {}) };
  const card = await (p.id === gitlab.id ? glMonitor(raw, t, reader, pr.url) : ghMonitor(raw, t, reader, pr.url));
  return { state: shown.state, detail: shown.detail, ...card, result: monitorResult(shown, card) };
}

// #811: an author's write access on the PR's repository, read once per author and per read (a read that fails:
// not trusted). In Fork + PR the PR's URL names the upstream, where the access counts.
function trustCache(read) {
  const seen = new Map();
  return (key) => {
    if (key === null || key === undefined || key === '') return Promise.resolve(false);
    if (!seen.has(key)) seen.set(key, Promise.resolve().then(() => read(key)).then((ok) => ok === true, () => false));
    return seen.get(key);
  };
}

// GitHub: the checks, the review decision with its latest reviews, the unresolved review threads
async function ghMonitor(pr, t, reader, url) {
  // the CI, review and conflict lines: the adapter's rule (#812: the PRs screen's list reads them the same way)
  const checks = (pr.statusCheckRollup || []).map((c) => ({ name: c.name || c.context || '?', bucket: github.checkBucket(c), url: c.detailsUrl || c.targetUrl || null }));
  const ci = github.pullCi(pr);
  const review = github.pullReview(pr);
  // #692: while GitHub computes the mergeability, no conflict line (the monitor keeps its last one) and
  // `mergeability: 'computing'` (mergeBlockers: never a protection, so never a bypass)
  const computing = ghComputing(pr);
  const conflicts = computing ? undefined : { status: github.pullConflict(pr) ? 'base' : 'none' };
  const [owner, name] = t.repo.split('/');
  const threads = await reader(github.cli, ['api', 'graphql', ...github.apiHostArgs({ host: t.host }), '-f', `query=${THREADS_QUERY}`, '-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `n=${t.id}`])
    .then((r) => r?.data?.repository?.pullRequest?.reviewThreads?.nodes, () => null);
  // no thread list (a token without the scope, a reader standing in for gh): the PR's comments
  const unanswered = Array.isArray(threads) ? threads.filter((n) => !n.isResolved).length : (pr.comments || []).length;
  const requests = await ghRequests(pr, t, reader, url, { threads, checks });
  return { ci, review, ...(computing ? { mergeability: 'computing' } : { conflicts }), comments: { unanswered }, head: pr.headRefOid || null, requests };
}

// #811: what a GitHub PR asks for → requests (fetchPrMonitor's): the unresolved review threads (their first comment),
// the reviews asking for changes (each author's latest, while it still asks), the failed checks (trusted: CI)
async function ghRequests(pr, t, reader, url, { threads, checks }) {
  const permission = (login) => { const c = github.permissionCommand({ host: t.host, path: t.repo }, login); return reader(c.cli, c.args); };
  const trusted = trustCache((login) => permission(login)
    .then((r) => github.WRITE_PERMISSIONS.includes(String(r?.permission || '').toLowerCase())));
  const list = [...ghThreadRequests(threads, url), ...ghReviewRequests(pr, url), ...failedCheckRequests(checks, url)];
  return withTrust(list, (r) => trusted(r.login));
}

// the unresolved review threads, each by its first comment
function ghThreadRequests(threads, url) {
  const list = [];
  for (const n of Array.isArray(threads) ? threads : []) {
    const first = n?.comments?.nodes?.[0];
    if (n?.isResolved || !first || !n.id) continue;
    list.push({ id: String(n.id), kind: 'comment', author: first.author?.login || null, file: n.path || null, line: n.line ?? null, url: first.url || url, body: String(first.body || ''), thread: String(n.id), login: first.author?.login || null });
  }
  return list;
}

// the reviews asking for changes: each author's last one, while their latest review still asks
function ghReviewRequests(pr, url) {
  const latest = new Map((pr.latestReviews || []).map((r) => [r.author?.login, r.state]));
  const asking = new Map();
  for (const r of pr.reviews || []) {
    const login = r?.author?.login;
    if (r?.state !== 'CHANGES_REQUESTED' || !login || (latest.has(login) && latest.get(login) !== 'CHANGES_REQUESTED')) continue;
    asking.set(login, r);
  }
  return [...asking].map(([login, r]) => ({
    id: `review:${r.id || `${login}:${r.submittedAt || ''}`}`, kind: 'changes_requested', author: login, file: null, line: null,
    url: r.url || (r.databaseId ? `${url}#pullrequestreview-${r.databaseId}` : url), body: String(r.body || ''), login,
  }));
}

// the failed checks (trusted: the CI's own)
function failedCheckRequests(checks, url) {
  return checks.filter((x) => x.bucket === 'fail').map((c) => ({ id: `check:${c.name}`, kind: 'ci_failed', author: null, file: null, line: null, url: c.url || url, body: c.name, trusted: true }));
}

// requests with `trusted` (CI keeps its own), without the key the access was read by
async function withTrust(list, read) {
  return Promise.all(list.map(async ({ login, member, ...r }) => ({ ...r, trusted: r.kind === 'ci_failed' ? true : await read({ login, member }) })));
}

// GitLab: the head pipeline (its failed jobs), approvals and reviewers, the unresolved discussions
async function glMonitor(mr, t, reader, url) {
  const api = (route) => reader('glab', ['api', `projects/${mr.project_id}/${route}`, ...gitlab.apiHostArgs({ host: t.host })]);
  const mrApi = (what) => api(`merge_requests/${mr.iid ?? t.id}/${what}`);
  const pipeline = mr.head_pipeline || mr.pipeline || null;
  const ps = gitlab.pullPipeline(mr);
  const [approvals, reviewers, discussions, jobs] = await Promise.all([
    // 100 discussions a page (GitLab's default is 20: the unanswered count would stop there)
    mrApi('approvals'), mrApi('reviewers'), mrApi('discussions?per_page=100'),
    gitlab.GL_FAILED.includes(ps) && pipeline?.id ? api(`pipelines/${pipeline.id}/jobs`) : [],
  ]);
  const failedJobs = (jobs || []).filter((j) => gitlab.GL_FAILED.includes(String(j.status || '').toLowerCase()));
  // the CI and conflict lines: the adapter's rule (#812: the MRs screen's list reads them the same way)
  const ci = { ...gitlab.pullCi(ps), failed: failedJobs.map((j) => j.name) };
  const changesBy = (reviewers || []).filter(gitlab.asksForChanges).map((r) => r.user?.username).filter(Boolean);
  const approvedBy = (approvals?.approved_by || []).map((a) => a.user?.username).filter(Boolean);
  // #509: an approval is missing only when one is left or GitLab says not_approved; `approved: false` alone is any
  // MR nobody approved (GitLab CE and projects with no approval rule answer it), not a required review
  const approvalMissing = approvals?.approvals_left > 0 || gitlab.pullReview(mr).status === 'required';
  const review = changesBy.length ? { status: 'changes_requested', by: changesBy }
    : approvalMissing ? { status: 'required', by: [] }
      : approvedBy.length ? { status: 'approved', by: approvedBy } : { status: 'none', by: [] };
  const conflicts = { status: gitlab.pullConflict(mr) ? 'base' : 'none' };
  const open = (discussions || []).filter((d) => (d.notes || []).some((n) => n.resolvable && !n.resolved));
  const unanswered = open.length;
  const trusted = trustCache((id) => api(`members/all/${id}`).then((m) => Number(m?.access_level) >= gitlab.WRITE_LEVEL));
  // #811: the unresolved discussions (their first note), the reviewers asking for changes, the failed jobs
  const page = mr.web_url || url;
  const requests = await withTrust([
    ...open.map((d) => {
      const n = d.notes.find((x) => x.resolvable) || d.notes[0];
      const { file, line } = gitlab.notePlace(n);
      return { id: `discussion:${d.id}`, kind: 'comment', author: n.author?.username || null, file, line, url: `${page}#note_${n.id}`, body: String(n.body || ''), thread: String(d.id), member: n.author?.id };
    }),
    ...(reviewers || []).filter((r) => gitlab.asksForChanges(r) && r.user?.username).map((r) => (
      { id: `review:${r.user.username}`, kind: 'changes_requested', author: r.user.username, file: null, line: null, url: page, body: '', member: r.user.id })),
    ...failedJobs.map((j) => ({ id: `job:${j.id ?? j.name}`, kind: 'ci_failed', author: null, file: null, line: null, url: j.web_url || page, body: String(j.name || '?'), trusted: true })),
  ], (r) => trusted(r.member));
  return { ci, review, conflicts, comments: { unanswered }, head: mr.sha || null, requests };
}

// What blocks the merge (English, the engine's words) → { ready, blockers }: mergeBlockers' codes (#810: the
// card's Merge and its Result line follow one rule), each with its details (BLOCKER_WORDS, shared/pr-auto-merge.js)
function monitorResult(shown, { ci, review, conflicts, mergeability }) {
  const card = { state: shown.state, detail: shown.detail, ci, review, conflicts, mergeability };
  const blockers = mergeBlockers(card).map((code) => BLOCKER_WORDS[code](card));
  return { ready: !blockers.length, blockers };
}

// ---- the merge from the app (#810) ----------------------------------------------------------------
// What blocks the merge as codes: mergeBlockers (shared/pr-auto-merge.js, #422: the PR monitor's auto-merge reads it too)
const BYPASSABLE = ['approvals_missing', 'protection'];

// A PR card (fetchPrMonitor's) and the account's permissions → the choices the card offers:
// { merge, bypass ("merge ignoring protection": only approvals / a protection rule block it), close, blockers, ignores }.
// Fork + PR (#738) never merges from here: the upstream's maintainers do.
function mergeOptions(card, { canMerge = true, canBypass = false, fork = false } = {}) {
  const open = !!card && !prEnded(card.state) && card.state !== 'unknown';
  const blockers = open ? mergeBlockers(card) : [];
  const merge = open && card.state === 'ready' && !blockers.length && canMerge && !fork;
  const bypass = open && !merge && blockers.length > 0 && blockers.every((c) => BYPASSABLE.includes(c)) && !!canBypass && canMerge && !fork;
  return { merge, bypass, close: open && canMerge && !fork, blockers, ignores: bypass ? blockers : [] };
}

// Merges a PR from the app: reads it again right before (what the card showed may be old), refuses unless
// mergeOptions allows it (`bypass` when admin), runs the adapter's merge command through `run(cli, args)` →
// { exit_code, output }, then reads the merge commit. → { merged, commit?, error?, blockers? }; never rejects.
async function mergePr(pr, { admin = false, canMerge = true, canBypass = false, fork = false, deleteBranch = false, reader = readJson, run } = {}) {
  const t = parseTarget(pr?.url);
  if (!t || t.kind !== 'pr') return { merged: false, error: 'not a pull/merge request URL' };
  const p = resolvePlatform(t.platform);
  let card;
  try { card = await fetchPrMonitor(pr, { reader }); } catch (e) { return { merged: false, error: `could not read the pull request: ${e.message}` }; }
  if (card.state === 'merged') return { merged: true, ...(await mergedCommitOf(p, t, reader)) };
  const o = mergeOptions(card, { canMerge, canBypass, fork });
  if (!(admin ? o.bypass : o.merge)) return { merged: false, blockers: o.blockers, error: o.blockers.length ? `blocked: ${o.blockers.join(', ')}` : 'the pull request cannot be merged from the app' };
  const c = p.requestMergeCommand(t, { admin, deleteBranch });
  if (!c) return { merged: false, blockers: o.blockers, error: `${p.label} has no merge that ignores the protection` };
  let r;
  try { r = await run(c.cli, c.args); } catch (e) { return { merged: false, error: e.message }; }
  if (Number(r?.exit_code) !== 0) return { merged: false, error: String(r?.output || `${c.cli} exited with ${r?.exit_code}`).trim().slice(0, 1000) };
  return { merged: true, ...(await mergedCommitOf(p, t, reader)) };
}

// the merge commit of a merged PR → { commit } ({} when it cannot be read)
async function mergedCommitOf(p, t, reader) {
  const c = p.requestViewCommand(t, REQUEST_FIELDS);
  const shown = await reader(c.cli, c.args).then((raw) => DISPLAY[p.id](raw), () => ({}));
  return shown.mergedCommit ? { commit: shown.mergedCommit } : {};
}

// The account's rights on a PR's repository (#810, the adapter's repoInfoCommand / parseMergeRights) →
// { canMerge, canBypass }; a read that fails gives { canMerge: true, canBypass: false } (the platform refuses a
// merge the account may not make, and never a bypass without knowing it is allowed)
async function readMergeRights(pr, { reader = readJson } = {}) {
  const t = parseTarget(pr?.url);
  if (!t || t.kind !== 'pr') return { canMerge: false, canBypass: false };
  const p = resolvePlatform(t.platform);
  const c = p.repoInfoCommand(t.repo);
  const info = await reader(c.cli, [...c.args, ...p.apiHostArgs({ host: t.host })]).catch(() => null);
  // #422: the same read says whether the repository has the platform's own auto-merge on (only then the key)
  return { ...p.parseMergeRights(info), ...(p.parseAutoMergeAllowed(info) ? { nativeAutoMerge: true } : {}) };
}

// #158: a project's repository visibility, read through its platform adapter (repoInfoCommand / parseVisibility)
// → 'public' | 'private' | 'internal', null when it cannot be read (no platform, no CLI, no answer)
async function readRepoVisibility(project, { reader = readJson } = {}) {
  const target = parseRepoUrl(project?.repo);
  const p = target && projectPlatform(project);
  if (!p?.parseVisibility) return null;
  const c = p.repoInfoCommand(target.path);
  return knownVisibility(p.parseVisibility(await reader(c.cli, [...c.args, ...p.apiHostArgs({ host: target.host })]).catch(() => null)));
}

// #158: a private security advisory draft on the project's GitHub repository (`draft`: security-issue.js advisoryOf,
// written to `file`) → { url, id }; rejects when the platform has none or the account lacks the permission
async function createAdvisory(project, draft, { file, reader = readJson }) {
  const target = parseRepoUrl(project?.repo);
  const p = target && projectPlatform(project);
  if (!p?.advisoryCreateCommand) throw new Error('Private security advisories are a GitHub feature: this repository is not on GitHub.');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(draft));
  const c = p.advisoryCreateCommand({ path: target.path, file });
  try {
    const out = await reader(c.cli, [...c.args, ...p.apiHostArgs({ host: target.host })]);
    return { url: out?.html_url || null, id: out?.ghsa_id || null };
  } finally { fs.rmSync(file, { force: true }); }
}

// The signed-in account's login on a PR's platform (who merged or closed from the app), null when unread
async function readLogin(pr, { reader = readJson } = {}) {
  const t = parseTarget(pr?.url);
  if (!t || t.kind !== 'pr') return null;
  const p = resolvePlatform(t.platform);
  const c = p.userCommand();
  const login = p.parseUser(await reader(c.cli, [...c.args, ...p.apiHostArgs({ host: t.host })]).catch(() => null));
  return typeof login === 'string' && login ? login : null;
}

// Closes a PR without merging (#810) → { closed, error? }; never rejects.
async function closePr(pr, { run } = {}) {
  const t = parseTarget(pr?.url);
  if (!t || t.kind !== 'pr') return { closed: false, error: 'not a pull/merge request URL' };
  const c = resolvePlatform(t.platform).requestCloseCommand(t);
  let r;
  try { r = await run(c.cli, c.args); } catch (e) { return { closed: false, error: e.message }; }
  return Number(r?.exit_code) === 0 ? { closed: true } : { closed: false, error: String(r?.output || `${c.cli} exited with ${r?.exit_code}`).trim().slice(0, 1000) };
}

// ---- the run's auto-merge (#422) --------------------------------------------------------------------
// What the PR monitor does with a card when the project's auto_merge option is on: autoMergeDecision
// (shared/pr-auto-merge.js, re-exported here; the monitor itself is engine/run/pr-auto-merge.js).

// ---- a fix asked from the PR monitor (#811) ---------------------------------------------------------
// MAX_FIX_ROUNDS and buildFixRequest (the owner's pick on the card → the developer's request, only trusted
// requests, each quoted as data) are the engine's: engine/run/pr-fix.js, re-exported here

// the reply the run leaves on a thread it fixed: the commit, and that an agent made it (the reviewer resolves it)
const replyText = (commit) => `Addressed in ${String(commit || '').slice(0, 7) || 'a new commit'} by an AI agent (craftorio), at the repository owner's request. Resolving this thread is left to the reviewer.`;
// #228: a comment with replyText's text (any commit) → true; the PR detail marks it as the agents' answer
const isAgentReply = (body) => /^Addressed in .{1,40}? by an AI agent \(craftorio\)/.test(String(body || ''));
const GH_REPLY = 'mutation($thread:ID!,$body:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$thread,body:$body}){comment{id}}}';

// One reply per fixed review thread (GitHub) / discussion (GitLab), through `run(cli, args)` → { exit_code, output };
// CI requests get none, and nothing is resolved. → { replied: [ids], errors: [{ id, error }] }; never rejects.
async function replyToFixed(pr, /** @type {{ requests?: any[], commit?: string, run?: any }} */ { requests = [], commit = '', run } = {}) {
  const out = { replied: [], errors: [] };
  const t = parseTarget(pr?.url);
  if (!t || t.kind !== 'pr') return { ...out, errors: [{ id: null, error: 'not a pull/merge request URL' }] };
  const p = resolvePlatform(t.platform);
  const body = replyText(commit);
  for (const r of Array.isArray(requests) ? requests : []) {
    if (!r?.thread || r.kind === 'ci_failed') continue;
    const c = p.id === gitlab.id
      ? gitlab.discussionReplyCommand(t, r.thread, body)
      : { cli: github.cli, args: ['api', 'graphql', ...github.apiHostArgs({ host: t.host }), '-f', `query=${GH_REPLY}`, '-f', `thread=${r.thread}`, '-f', `body=${body}`] };
    try {
      const res = await run(c.cli, c.args);
      if (Number(res?.exit_code) === 0) out.replied.push(r.id);
      else out.errors.push({ id: r.id, error: String(res?.output || `${c.cli} exited with ${res?.exit_code}`).trim().slice(0, 500) });
    } catch (e) {
      out.errors.push({ id: r.id, error: e.message });
    }
  }
  return out;
}

// #797: a PR a run's output names by its number only → with its URL, on the project's upstream when it
// works on a fork (#738: the PR lives there), else on its repository; as it was when neither is known
function prOnProject(pr, project) {
  if (pr?.url || !pr?.number) return pr;
  const at = parseRepoUrl(project?.fork?.upstream || project?.repo);
  const platform = projectPlatform(project);
  return at && platform ? { ...pr, url: platform.requestUrl(`https://${at.host}/${at.path}`, pr.number) } : pr;
}

// A PR with what was read of it (`mergedCommit`, #797: only a merged one has it)
const withRead = (pr, { state, detail, checkedAt, mergedCommit }) => ({ ...pr, state, detail, checkedAt, ...(mergedCommit ? { mergedCommit } : {}) });

// Whether a PR's state is its last: a merged or closed PR does not change any more
const prEnded = (state) => ['closed', 'merged'].includes(state);

// PR states by URL, with the time they were read. An ended PR (prEnded) is not read again;
// the others are read again after `ttlMs` (finished runs: on demand, when shown).
// `fetch`: how a PR is read (#596: fetchRunPrState for the runs' summary), fetchPrState by default.
function prCache({ reader, ttlMs = 5 * 60 * 1000, now = Date.now, fetch = fetchPrState } = {}) {
  const byUrl = new Map(); // url → { state, detail, mergedCommit?, checkedAt, at }
  const pending = new Map(); // url → promise
  const fresh = (hit, maxAgeMs) => hit && (prEnded(hit.state) || now() - hit.at < maxAgeMs);
  return {
    get: (url) => byUrl.get(url) || null,
    // { number, url } → the PR with { state, detail, checkedAt }; maxAgeMs: 0 reads it again
    async refresh(pr, { maxAgeMs = ttlMs } = {}) {
      if (!pr?.url) return pr;
      const hit = byUrl.get(pr.url);
      if (fresh(hit, maxAgeMs)) return withRead(pr, hit);
      if (!pending.has(pr.url)) {
        pending.set(pr.url, fetch(pr, { reader })
          .catch((e) => ({ state: 'unknown', detail: `could not read the PR: ${e.message}` }))
          .then((s) => {
            const at = now();
            byUrl.set(pr.url, { ...s, at, checkedAt: new Date(at).toISOString() });
            return byUrl.get(pr.url);
          })
          .finally(() => pending.delete(pr.url)));
      }
      return withRead(pr, await pending.get(pr.url));
    },
  };
}

// ---- the PRs / MRs screen (#812) ------------------------------------------------------------------
// Every open PR/MR of a project, the ones a run opened and the ones no run did, read with the adapter's
// pullListCommand / parsePulls (no LLM), grouped by what it needs: needYou (ready, conflict, changes requested),
// waiting (CI running, someone else's review) and others (Dependabot, no run). A stack (#807: a PR whose base is
// another listed PR's head) stays together, bottom first, in its bottom PR's group; only the bottom one merges.
// #225: merged and closed PRs too (a state), filters, paging and the counts per state; each PR says its group and
// what it waits for (next); the open state keeps the groups above.
// PULL_LIMIT: a page of open PRs (the groups need them all); PAGE_LIMIT: a page of merged / closed ones;
// COUNT_LIMIT: the most PRs the counts read when the platform has no totals call; READ_ROUNDS: the reads one page
// may take to fill (a filter the platform cannot search leaves gaps), each twice as long as the one before.
// PULL_STATES / PULL_AUTHORS / PULL_CI / PULL_REVIEW: the list's state and filter values (channels/pulls.js's schema)
const PULL_LIMIT = 100;
const PAGE_LIMIT = 30;
const COUNT_LIMIT = 1000;
const READ_ROUNDS = 4;
const PULL_STATES = ['open', 'merged', 'closed'];
const PULL_AUTHORS = ['people', 'bots'];
const PULL_CI = ['passed', 'failed', 'running', 'none'];
const PULL_REVIEW = ['approved', 'changes_requested', 'required', 'none'];
const DEPENDABOT = /dependabot/i;
const emptyGroups = () => ({ needYou: [], waiting: [], others: [] });
const urlKey = (url) => String(url || '').trim().replace(/\/+$/, '').toLowerCase();

// #812 / #226: the run that opened each PR, by urlKey: the first run (runs newest first: the newest) whose PR has
// that URL; the one rule of the PRs list's runId and the detail's run
function runsByPull(runs) {
  const byKey = new Map();
  for (const r of Array.isArray(runs) ? runs : []) {
    const key = urlKey(r?.pr?.url);
    if (key && !byKey.has(key)) byKey.set(key, r);
  }
  return byKey;
}
// the run entry that opened the PR `url`, or null
const runOfPull = (runs, url) => runsByPull(runs).get(urlKey(url)) || null;

// #812: one PR's group by itself
function pullGroup(pull) {
  if (!pull.runId || DEPENDABOT.test(String(pull.author || ''))) return 'others';
  if (['conflict', 'ready'].includes(pull.state) || pull.review?.status === 'changes_requested') return 'needYou';
  return 'waiting';
}

// #225: what a listed PR waits for → { key, ...params } (the Preview's next.* words): mergeBlockers' codes (the one
// rule), the first one in NEXT_ORDER; `below`: the PR under it in its stack (it waits for that one). With none of
// those it is ready, waits for a review (approvals_missing) or is just open (protection, unknown).
const NEXT_ORDER = ['draft', 'conflict', 'changes_requested', 'ci_failed', 'ci_running', 'ci_manual'];
function pullNext(pull, below = null) {
  const { state, ci = {}, review = {} } = pull || {};
  if (prEnded(state)) return { key: state };
  const blockers = mergeBlockers(pull?.draft && state !== 'draft' ? { ...pull, state: 'draft' } : pull);
  const first = NEXT_ORDER.find((code) => blockers.includes(code));
  if (first === 'draft' || first === 'conflict') return { key: first };
  if (first === 'changes_requested') return { key: 'changes', count: review.by?.length || 1 };
  // #447: a failed check while others still run says how many run
  if (first === 'ci_failed') return ci.running?.length ? { key: 'check_failed_running', check: ci.failed?.[0] || '', count: ci.running.length } : { key: 'check_failed', check: ci.failed?.[0] || '' };
  if (first) return { key: 'ci', passed: ci.passed ?? 0, total: ci.total ?? 0 };
  if (below) return { key: 'waits_for', number: below.number };
  if (state === 'ready' && !blockers.length) return { key: 'ready' };
  return { key: blockers.includes('approvals_missing') ? 'review' : 'open' };
}

// #422, #439: a run's open PR → with `autoMerge` { state, reason? }, what the run's merge does, read from the run, not
// the project setting. `live`: the live run waiting in its PR monitor (pulls.js), its card's auto_merge ({ state,
// reason? }: refused with the platform's words, requested, cancelled, …, shown whatever the project says now) or
// { enabled } (its own setting, no state yet); null: no live run waits in its monitor. `projectOn`: the project's
// auto-merge. Without the run's state (project on): `off` when the run started without it, else autoMergeDecision's
// rule on the list's row (a draft waits): waiting_checks | conflict, and a green PR `merging` only when a live run
// with auto-merge on waits in its monitor (its next read merges), `no_run` when no run does.
const AUTO_MERGE_STATES = { wait: 'waiting_checks', resolve: 'conflict', cancel: 'waiting_checks', fix: 'waiting_checks' };
function pullAutoMerge(pull, live = null, projectOn = true) {
  if (!pull?.runId || prEnded(pull.state)) return pull;
  if (live?.state) return { ...pull, autoMerge: { state: live.state, ...(live.reason ? { reason: live.reason } : {}) } };
  if (!projectOn) return pull;
  if (live?.enabled === false) return { ...pull, autoMerge: { state: 'off' } };
  const d = autoMergeDecision(pull.draft ? { ...pull, state: 'draft' } : pull, { enabled: true });
  const state = d.action === 'merge' ? (live?.enabled ? 'merging' : 'no_run') : AUTO_MERGE_STATES[d.action] || 'waiting_checks';
  return { ...pull, autoMerge: { state, ...(d.reason ? { reason: d.reason } : {}) } };
}

// #225: the filters the list keeps → whether a PR passes them (author people | bots, fromRun, ci, review, search:
// words of the title or the number); the platform's search narrows the read first, this is the rule
function pullMatches(pull, filters = {}) {
  const f = filters || {};
  if (f.author === 'bots' && !pull.bot) return false;
  if (f.author === 'people' && pull.bot) return false;
  if (f.fromRun === true && !pull.runId) return false;
  if (f.fromRun === false && pull.runId) return false;
  if (f.ci && pull.ci?.status !== f.ci) return false;
  if (f.review && pull.review?.status !== f.review) return false;
  const words = String(f.search || '').toLowerCase().split(/\s+/).filter(Boolean);
  const title = String(pull.title || '').toLowerCase();
  return words.every((w) => title.includes(w) || String(pull.number) === w.replace(/^#/, ''));
}

// #812: the list's stacks → [[pull, …]], each bottom first (a PR alone is a stack of one), in the list's order
function stacksOf(pulls) {
  const byHead = new Map(pulls.filter((p) => p.head).map((p) => [p.head, p]));
  const parentOf = (p) => (p.base && p.base !== p.head ? byHead.get(p.base) || null : null);
  const bottomOf = (p) => {
    const seen = new Set([p]);
    let at = p;
    for (let up = parentOf(at); up && !seen.has(up); up = parentOf(at)) { seen.add(up); at = up; }
    return at;
  };
  const above = new Map(); // a PR → the PRs stacked right on it, in the list's order
  for (const p of pulls) {
    const parent = parentOf(p);
    if (parent && bottomOf(p) !== p) above.set(parent, [...(above.get(parent) || []), p]);
  }
  const stacks = [];
  const placed = new Set();
  for (const p of pulls) {
    const bottom = bottomOf(p);
    if (placed.has(bottom)) continue;
    const stack = [];
    const walk = (x) => { if (placed.has(x)) return; placed.add(x); stack.push(x); (above.get(x) || []).forEach(walk); };
    walk(bottom);
    stacks.push(stack);
  }
  return stacks;
}

// #812: a listed PR's choices → mergeOptions (#810) with the account's rights; Merge (and the bypass) only on a stack's
// bottom PR; askFix: the run's card offers Ask for a fix, so a PR with no run never does (fork: a project on a fork,
// #738, never merges from here)
function pullOptions(pull, { canMerge = true, canBypass = false, fork = false } = {}) {
  const o = mergeOptions(pull, { canMerge, canBypass, fork });
  const above = Number(pull?.stack?.position) > 1;
  return { ...o, ...(above ? { merge: false, bypass: false, ignores: [] } : {}), askFix: !!pull?.runId };
}

// #812: parsePulls' entries (with runId) → { needYou, waiting, others }, each entry with stack, result and mergeOptions
function groupPullRequests(pulls, rights = {}) {
  const groups = emptyGroups();
  for (const stack of stacksOf((Array.isArray(pulls) ? pulls : []).filter(Boolean))) {
    const into = groups[pullGroup(stack[0])];
    stack.forEach((p, i) => {
      const entry = { ...p, stack: stack.length > 1 ? { position: i + 1, size: stack.length } : null };
      entry.result = p.result || monitorResult(p, p);
      entry.mergeOptions = pullOptions(entry, rights);
      into.push(entry);
    });
  }
  return groups;
}

// #225: the open state's groups → the list's PRs, in the groups' order (a stack stays together), each with its group
// and next; `state` becomes the contract's open and the card's state stays as cardState (PrCard, mergeOptions)
function groupedPulls(groups) {
  return Object.entries(groups).flatMap(([group, list]) => list.map((entry, i) => {
    const below = Number(entry.stack?.position) > 1 ? list[i - 1] : null;
    return { ...entry, state: 'open', cardState: entry.state, group, next: pullNext(entry, below) };
  }));
}

// #225: a merged or closed PR in the list: group others, next merged / closed, no choices (it does not change any more)
const endedPull = (pull) => ({ ...pull, cardState: pull.state, stack: null, group: 'others', next: pullNext(pull) });

// #225: a page cursor (the offset in the platform's list of the next PR to look at, as a string) → its offset
const cursorOffset = (cursor) => {
  const n = Number.parseInt(String(cursor ?? ''), 10);
  return Number.isInteger(n) && n > 0 ? n : 0;
};

// #225: one page of the platform's list → { page, nextCursor }. The cursor is an offset in the list as the platform
// answers it (before `keep`, the filters it could not search), so a page with gaps never skips PRs: the list is read
// again, twice as long, until the page is full or the list ends; after READ_ROUNDS a short page keeps its cursor.
async function readPullPage({ read, keep, offset, size }) {
  let want = offset + size + 1;
  for (let round = 1; ; round += 1) {
    const list = await read(want);
    const page = [];
    let at = offset;
    for (; at < list.length && page.length < size; at += 1) if (keep(list[at])) page.push(list[at]);
    const ended = list.length < want;
    if (page.length >= size) return { page, nextCursor: at < list.length || !ended ? String(at) : null };
    if (ended) return { page, nextCursor: null };
    if (round >= READ_ROUNDS) return { page, nextCursor: String(list.length) };
    want *= 2;
  }
}

// #225: the counts per state → { open, merged, closed }: the platform's totals in one call, else the list counted
async function readPullCounts(p, at, target, reader) {
  const t = p.pullTotalsCommand(at);
  const totals = t ? p.parsePullTotals(await reader(t.cli, t.args)) : null;
  if (totals) return totals;
  const n = p.pullCountCommand(target, COUNT_LIMIT);
  return p.parsePullCounts(await reader(n.cli, n.args));
}

// #225: the page's PRs with their commit count (a separate call: the list's commits are too heavy); a PR the list
// already counted keeps it, and a failed count leaves them as they are (it is a detail, the list was read)
async function withCommits(p, at, page, reader) {
  const c = p.pullCommitsCommand(at, page.filter((x) => x.commits == null).map((x) => x.number));
  if (!c) return page;
  let counted = [];
  try { counted = p.parsePullCommits(await reader(c.cli, c.args)); } catch { return page; }
  const byNumber = new Map(counted.map((x) => [x.number, x.commits]));
  return page.map((x) => (x.commits == null && byNumber.has(x.number) ? { ...x, commits: byNumber.get(x.number) } : x));
}

// #812: the open PRs of each project → [{ projectId, platform, repo, error, reason (no_remote | no_cli), counts,
// pulls, groups, nextCursor }], in the projects' order; never rejects (a project whose read fails has its error, the
// platform's message kept: a rate limit is said, never an empty list without one; the others their lists).
// `runs` ([{ id | runId, pr: { url } }], newest first) name the run of a PR; `reader` and `hasCli` replace the CLI (tests, UI checks).
// #225: `state` open | merged | closed; `filters` { author: people | bots, fromRun, ci, review, search } (pullMatches;
// review, CI and the text go to the platform's search too); `cursor` (a previous answer's nextCursor) and `limit`
// read one page (readPullPage); `counts` { open, merged, closed } are the project's, whatever the state and filters,
// read next to the page (withCounts false: not read, null; the default tab, the Home and Merge / Close need none).
// `groups` only hold the open state's PRs. #422 `liveAutoMerge(runId)`: the live run waiting in that PR's monitor,
// its auto-merge state ({ state, reason? }) or its own setting ({ enabled }, #439), null otherwise (pullAutoMerge). #421 `reviewOf(url)`: Craftorio's
// review of a person's PR (the pr-review area's record: { status, score, threshold, costUsd, budgetUsd }), as the PR's
// `craftorioReview`; null keeps what the platform's read gave.
async function listPulls(projects, { reader = readJson, runs = [], hasCli = (cli) => !!resolveCommand(cli), state = 'open', filters = {}, cursor = null, limit = null, withCounts = true, liveAutoMerge = (/** @type {any} */ _runId) => null, reviewOf = (/** @type {any} */ _url) => null } = {}) {
  const runOf = runsByPull(runs);
  const withReview = (x) => { const r = reviewOf(x.url); return r ? { ...x, craftorioReview: r } : x; };
  const which = PULL_STATES.includes(state) ? state : 'open';
  const f = filters && typeof filters === 'object' ? filters : {};
  const size = Number(limit) > 0 ? Math.floor(Number(limit)) : which === 'open' ? PULL_LIMIT : PAGE_LIMIT;
  const offset = cursorOffset(cursor);
  // runs.js listRuns' entries name their id runId
  const withRun = (x) => { const r = runOf.get(urlKey(x.url)); return { ...x, runId: (r && (r.id ?? r.runId)) || null }; };
  const keep = (x) => (x.state === which || (which === 'open' && !prEnded(x.state))) && pullMatches(x, f);
  return Promise.all((Array.isArray(projects) ? projects : []).map(async (project) => {
    const out = { projectId: project?.id ?? null, platform: null, repo: null, error: null, reason: null, counts: null, pulls: [], groups: emptyGroups(), nextCursor: null };
    try {
      // a project on a fork (#738): its PRs live on the upstream
      const at = parseRepoUrl(project?.fork?.upstream || project?.repo);
      const p = at ? projectPlatform(project) : null;
      if (!p) return { ...out, reason: 'no_remote' };
      out.platform = p.id;
      out.repo = at.path;
      if (!hasCli(p.cli)) return { ...out, reason: 'no_cli' };
      const target = p.cliTarget(at);
      const search = p.pullSearchTerms(f).join(' ');
      const projectOn = projectAutoMerge(project).enabled;
      const withAuto = which === 'open' ? (x) => pullAutoMerge(x, x.runId ? liveAutoMerge(x.runId) : null, projectOn) : (x) => x; // #422, #439
      const read = async (want) => {
        const c = p.pullListCommand(target, want, { state: which, search });
        return p.parsePulls(await reader(c.cli, c.args)).map(withRun).map(withAuto).map(withReview);
      };
      const [counts, listed] = await Promise.all([
        withCounts ? readPullCounts(p, at, target, reader) : null,
        readPullPage({ read, keep, offset, size }),
      ]);
      const page = await withCommits(p, at, listed.page, reader);
      const answer = { ...out, counts, nextCursor: listed.nextCursor };
      if (which !== 'open') return { ...answer, pulls: page.map(endedPull) };
      const rights = page.length ? await readMergeRights({ url: page[0].url }, { reader }) : {};
      const groups = groupPullRequests(page, { ...rights, fork: !!project?.fork?.upstream });
      return { ...answer, groups, pulls: groupedPulls(groups) };
    } catch (e) {
      return { ...out, error: String(e?.message || e) };
    }
  }));
}

// ---- the run's title ---------------------------------------------------------------------------
function readMeta(runDir) {
  try { return JSON.parse(fs.readFileSync(path.join(runDir, 'meta.json'), 'utf8')) || {}; } catch { return {}; }
}

// Sets (or, with an empty title, clears) the owner's title of a run. Returns the meta.
function writeTitle(runDir, title) {
  const meta = readMeta(runDir);
  const clean = String(title ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (clean) meta.title = clean;
  else delete meta.title;
  fs.writeFileSync(path.join(runDir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
  return meta;
}

// #568: the platform event a run was started from ({ kind, id, url }), kept next to its title. Returns the meta.
function writeTrigger(runDir, { kind, id, url } = {}) {
  const meta = readMeta(runDir);
  meta.trigger = { kind: String(kind || ''), id: String(id || ''), url: url ? String(url) : null };
  fs.writeFileSync(path.join(runDir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
  return meta;
}

// The title a run shows when the owner gave it none: its issue(s), or the first line of its task.
// #207: a local issue reads "L-<n>", a platform one "#<n>" (roadmap-model.js issueLabel).
function defaultTitle({ issues, task }) {
  if (Array.isArray(issues) && issues.length) {
    const first = issues[0];
    const head = `${issueLabel(first)}${first.title ? ` ${first.title}` : ''}`;
    return issues.length > 1 ? `${head} (+${issues.length - 1})` : head;
  }
  const line = String(task || '').split('\n').map((l) => l.trim()).find(Boolean);
  return line ? line.slice(0, 120) : null;
}

module.exports = {
  autoMergeDecision,
  buildFixRequest,
  closePr,
  createAdvisory,
  defaultTitle,
  fetchPrMonitor,
  fetchPrState,
  fetchRunPrState,
  GH_REPLY,
  ghPrDisplay,
  glMrDisplay,
  groupPullRequests,
  isAgentReply,
  listPulls,
  MAX_FIX_ROUNDS,
  mergeOptions,
  mergePr,
  PR_STATES,
  prCache,
  prEnded,
  prOfEvents,
  prOfOutput,
  prOnProject,
  PULL_AUTHORS,
  PULL_CI,
  PULL_REVIEW,
  PULL_STATES,
  pullMatches,
  pullNext,
  pullOptions,
  readJson,
  readLogin,
  readMergeRights,
  readMeta,
  readRepoVisibility,
  replyText,
  replyToFixed,
  RUN_PR_STATES,
  runOfPull,
  urlKey,
  withRead,
  writeTitle,
  writeTrigger,
};
