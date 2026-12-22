// @ts-check
// The gate's progress evidence pack (#1103): built from the saved run and the run's checkout, without a model,
// before any advice turn. Items (ids E1..En, in this order): head (git HEAD of the run checkout), commits (since the
// previous review's SHA: the last review step's reviewed_sha / commit_sha, else the last gate analysis's HEAD, else
// the run's start; a gate analysis after the review adds its own count as a separate line), tests (the latest suite result, the commit it tested and whether that tree was clean), ci (the
// newest CI run of the branch, or why CI could not be read). Each item is fresh / stale / missing
// (classifyEvidence against HEAD); the pack is contradictory when fresh tests and fresh CI disagree, else missing
// when an item could not be read, else agrees. `decision` names what the gate decides from its step id (progress
// for a context limit, ci for a PR fix limit or ci_failed, tests otherwise), so the turn escalates only on the unknowns that decide it.
// Unreadable evidence is said to be missing, never counted as zero progress; retry counters (commit_returns...)
// are left out because they reset after a success. The text is capped at PACK_MAX_BYTES.
'use strict';

const { isReviewStep } = require('@craftorio/shared/review-step');
const { readEvents } = require('../supervisor/supervisor');
const {
  commitsSince,
  headBranch,
  headSha: readHead,
  isSha,
} = require('./oracle-read');
const {
  clipBytes,
  latestSuite,
  openGateIndex,
  runWorktree,
} = require('./oracle-run-saved');

const PACK_MAX_BYTES = 4096;
// the commit list's share of the pack, so the tests and CI lines after it are never clipped away
const COMMITS_MAX_BYTES = 2200;
const SUBJECT_MAX_BYTES = 120;

/** @param {string} sha */
const short = (sha) => sha.slice(0, 7);
/** @param {string} a @param {string} b */
const sameSha = (a, b) => a.toLowerCase().startsWith(b.toLowerCase()) || b.toLowerCase().startsWith(a.toLowerCase());

/** fresh: tied to HEAD; stale: tied to an older SHA; missing: unreadable, or no SHA to compare. @param {{ sha?: unknown, headSha?: unknown, readable?: boolean }} input */
function classifyEvidence({ sha, headSha, readable }) {
  if (!readable || !isSha(sha) || !isSha(headSha)) return 'missing';
  return sameSha(String(sha), String(headSha)) ? 'fresh' : 'stale';
}

// the SHA a review step saw: the engine's record when it finished (reviewed_sha, only on a review step's event),
// else, on an older event of a review step (isReviewStep), its output's commit_sha
/** @param {any} e */
const reviewedSha = (e) => e.type === 'step.finished'
  ? (isSha(e.reviewed_sha) ? e.reviewed_sha : isReviewStep(e.step_id) && isSha(e.output?.commit_sha) ? e.output.commit_sha : undefined)
  : undefined;
/** the HEAD a gate analysis recorded in its pack @param {any} e */
const analysedHead = (e) => (e.type === 'oracle.gate_analysis' ? e.evidence?.items?.find((/** @type {any} */ i) => i?.kind === 'head' && isSha(i.sha))?.sha : undefined);

/**
 * The SHA the previous review saw, from the events before the gate: the last review step's reviewed SHA, else
 * (no review recorded) the last gate analysis's HEAD; null when neither was recorded. `analysis`: the HEAD of a
 * gate analysis after that review, for the pack's separate "since the previous gate analysis" line.
 * @param {any[]} events
 * @returns {{ sha: string, label: string, analysis?: string } | null}
 */
function previousReview(events) {
  const review = events.findLastIndex((e) => reviewedSha(e));
  const analysis = events.findLastIndex((e) => analysedHead(e));
  if (review >= 0) {
    return { sha: reviewedSha(events[review]), label: 'the previous review', ...(analysis > review ? { analysis: analysedHead(events[analysis]) } : {}) };
  }
  return analysis >= 0 ? { sha: analysedHead(events[analysis]), label: 'the previous gate analysis' } : null;
}

/** How long before the gate opened a result is, or how long after (a CI run that finished once the gate was open). @param {unknown} from @param {unknown} to */
function age(from, to) {
  const ms = Date.parse(String(to)) - Date.parse(String(from));
  if (!Number.isFinite(ms)) return '';
  const minutes = Math.round(Math.abs(ms) / 60000);
  const span = minutes < 1 ? 'less than a minute' : minutes < 120 ? `${minutes} min` : `${Math.round(minutes / 60)} h`;
  return ms < 0 ? `${span} after the gate opened` : `${span} before the gate`;
}

/** @param {unknown} status */
const passed = (status) => /^(?:pass|passed|success|succeeded|green)$/i.test(String(status || ''));
/** @param {unknown} status */
const failed = (status) => /^(?:fail|failed|failure|red|timed_out|cancelled|canceled)$/i.test(String(status || ''));
/** a result's verdict: pass, fail, or null (a run in progress, blocked or not run) @param {unknown} status */
const verdict = (status) => (passed(status) ? 'pass' : failed(status) ? 'fail' : null);
// the suite rounds that ran no test (machine-steps.js blocked, affected-round.js not_run): their result is unknown
const { suiteDidNotRun } = require('@craftorio/shared/suite-result');

/** @param {any} output */
function suiteResult(output) {
  const status = String(output?.status || 'unknown');
  return { status, sha: output?.commit_sha || output?.commit, dirty: output?.clean === false, skipped: suiteDidNotRun(status) };
}

/** @param {any} run */
function ciResult(run) {
  return { kind: 'ci', sha: run.sha, status: String(run.conclusion || run.status || 'unknown'), at: ciTime(run) };
}

/** @param {any} r */
const timestamp = (r) => typeof r.at === 'number' ? r.at : Date.parse(r.at || '') || 0;

/** @param {any[]} results */
function newestResult(results) {
  const sorted = results.slice().sort((a, b) => timestamp(b) - timestamp(a));
  const first = sorted[0];
  if (first && sorted.some((r) => timestamp(r) === timestamp(first) && verdict(r.status) !== verdict(first.status))) {
    return { ...first, status: 'ambiguous' };
  }
  return first;
}

/** @param {string} label @param {string} state @param {string | null} sha @param {string | null} headSha */
function freshness(label, state, sha, headSha) {
  if (state === 'fresh') return `${label} at ${short(String(sha))} (HEAD)`;
  if (state === 'stale') return `${label} at ${short(String(sha))}: stale (older SHA, before the latest commit ${short(String(headSha))})`;
  return isSha(sha) ? `${label} at ${short(String(sha))}: freshness missing (HEAD could not be read)` : `${label}: freshness missing (not tied to a commit SHA)`;
}

/** The head item: git HEAD of the run checkout, or missing. @param {any} wt */
async function headItem(wt) {
  const head = wt?.dir ? await readHead(wt.dir) : '';
  if (head) return { kind: 'head', state: 'fresh', sha: head, text: `HEAD ${short(head)}${wt?.branch ? ` on ${wt.branch}` : ''}` };
  return { kind: 'head', state: 'missing', text: `HEAD: missing (${wt?.dir ? 'the run checkout is not a readable git repository' : 'no saved run checkout'})` };
}

/** @param {number} n */
const commitWord = (n) => `${n} new commit${n === 1 ? '' : 's'}`;

/**
 * The commits item: count and short subjects since `sinceSha`; missing (never zero) when git cannot say.
 * `analysisSha`: a gate analysis after the review, whose progress is a separate line (the count stays the review's).
 * @param {any} wt @param {string | null} head @param {unknown} sinceSha @param {string} since @param {unknown} [analysisSha]
 */
async function commitsItem(wt, head, sinceSha, since, analysisSha) {
  const commits = head && isSha(sinceSha) ? await commitsSince(String(wt?.dir), sinceSha).catch(() => null) : null;
  if (!commits) {
    const why = !head ? 'git could not be read' : !isSha(sinceSha) ? `no SHA recorded for ${since}` : `${short(String(sinceSha))} is not in the run's history`;
    return { kind: 'commits', state: 'missing', text: `Commits since ${since}: missing (${why})` };
  }
  const n = commits.length;
  const first = `${commitWord(n)} since ${since} (${short(String(sinceSha))}..${short(String(head))})`;
  const sinceAnalysis = isSha(analysisSha) && !sameSha(String(analysisSha), String(sinceSha))
    ? await commitsSince(String(wt?.dir), analysisSha).catch(() => null) : null;
  const analysed = sinceAnalysis ? [`(${commitWord(sinceAnalysis.length)} since the previous gate analysis at ${short(String(analysisSha))})`] : [];
  const list = commits.map(({ sha, subject }) => `- ${sha} ${clipBytes(subject, SUBJECT_MAX_BYTES).replace(/\n/g, ' ')}`);
  return { kind: 'commits', state: 'fresh', count: n, sha: head, ...(sinceAnalysis ? { sinceAnalysis: sinceAnalysis.length } : {}),
    text: clipBytes([first, ...analysed, ...list].join('\n'), COMMITS_MAX_BYTES) };
}

/** A result item (tests or ci) tied to its SHA and age. @param {string} kind @param {string} label @param {unknown} sha @param {string | null} head @param {string} when */
function resultItem(kind, label, sha, head, when) {
  const tied = isSha(sha) ? String(sha) : null;
  const state = classifyEvidence({ sha: tied, headSha: head, readable: true });
  return { kind, state, ...(tied ? { sha: tied } : {}), text: `${freshness(label, state, tied, head)}${when ? `, ${when}` : ''}` };
}

/**
 * The tests item: the latest suite result before the gate, tied to the tree it tested (#364's output.commit and
 * output.clean, else a commit_sha), aged from when it finished (also a result carried from an earlier run).
 * A suite that tested uncommitted changes is stale even at HEAD: its result is not HEAD's.
 * @param {string} runDir @param {any[]} earlier @param {string | null} head @param {unknown} gateAt
 */
function testsItem(runDir, earlier, head, gateAt) {
  const suite = latestSuite(runDir, earlier);
  const output = suite?.output;
  if (!output) return { kind: 'tests', state: 'missing', text: 'Tests: missing (no suite result recorded before the gate)' };
  const { status, sha, dirty, skipped } = suiteResult(output);
  // the latest round ran no test: its result is unknown, never an earlier round's
  if (skipped) {
    const why = clipBytes(String(output.reason || output.message || 'no reason recorded').split('\n')[0], 200);
    return { kind: 'tests', state: 'missing', status, text: `Tests: missing (the latest suite round did not run, ${status}: ${why}${suite.at ? `, ${age(suite.at, gateAt)}` : ''})` };
  }
  const item = { ...resultItem('tests', `Tests ${status}`, sha, head, age(suite.at, gateAt)), status, at: suite.at };
  if (dirty && item.state === 'fresh') {
    return { ...item, state: 'stale', text: `${item.text.replace(' (HEAD)', '')}: stale (it tested uncommitted changes on top of HEAD)` };
  }
  return item;
}

/** @param {any} run */
const ciTime = (run) => run.at || run.updatedAt || run.createdAt;

/**
 * The ci item: the newest CI run, or missing with its reason; null when CI does not apply (not read).
 * @param {any[] | { missing: string } | null | undefined} ci @param {string | null} head @param {unknown} gateAt
 */
function ciItem(ci, head, gateAt) {
  if (ci === undefined) return null;
  if (ci && !Array.isArray(ci) && typeof ci.missing === 'string') return { kind: 'ci', state: 'missing', text: `CI: missing (${ci.missing})` };
  const list = Array.isArray(ci) ? ci.filter((r) => r && typeof r === 'object') : null;
  if (!list) return { kind: 'ci', state: 'missing', text: 'CI: missing (the CI runs could not be read)' };
  const newest = newestResult(list.map(ciResult));
  if (!newest) return { kind: 'ci', state: 'missing', text: 'CI: missing (no CI run found for the branch)' };
  const { status, at } = newest;
  return { ...resultItem('ci', `CI ${status}`, newest.sha, head, age(at, gateAt)), status, at, ...(status === 'ambiguous' ? { state: 'missing' } : {}) };
}

/**
 * The CI runs of the run's branch for the pack, read by `readCi(branch)` (the service's platform read, each run
 * with the `sha` it tested). undefined when CI does not apply (a local-mode run whose branch never reaches CI, a
 * run with no platform project: readCi gives undefined); { missing: reason } when it applies but cannot be read
 * (no checkout, a detached HEAD, a failed read).
 * @param {string} runDir @param {(branch: string) => Promise<any[] | null | undefined>} readCi @param {any[]} [events]
 */
async function branchCi(runDir, readCi, events = readEvents(runDir)) {
  const wt = runWorktree(runDir, events);
  if (wt?.remote === false) return undefined;
  if (!wt?.dir) return { missing: 'no saved run checkout to name the branch' };
  const branch = await headBranch(wt.dir);
  if (!branch) return { missing: 'the run checkout has no branch (a detached HEAD, or git could not be read)' };
  try {
    const runs = await readCi(branch);
    return runs === null ? { missing: 'the CI runs could not be read' } : runs;
  } catch (e) {
    return { missing: `the CI read failed: ${clipBytes(e instanceof Error ? e.message : String(e), 200)}` };
  }
}

/** Fresh tests and fresh CI that disagree. @param {any} tests @param {any} run */
const disagree = (tests, run) => tests?.state === 'fresh' && run?.state === 'fresh' &&
  ((passed(tests.status) && failed(run.status)) || (failed(tests.status) && passed(run.status)));

/**
 * What the gate decides, from its step id (the open approval.requested's step_id; the engine's approval ids are
 * a1, a2...): progress (a `<step>:context_limit` gate), ci (a PR fix limit or failure `<step>:fix_limit` /
 * `<step>:fix_failed`, the pr-pipeline's `ci_failed` gate), else tests.
 * @param {unknown} stepId
 */
function gateDecision(stepId) {
  const id = String(stepId || '');
  if (/(?:^|:)context_limit$/.test(id)) return 'progress';
  return /(?:^|:)(?:fix_limit|fix_failed|ci_failed)$/.test(id) ? 'ci' : 'tests';
}

/**
 * The pack: { state: agrees | missing | contradictory, decision, items: [{ id, kind, state, sha?, count?, text }], text }.
 * `ci`: undefined (does not apply: no item), null or { missing: reason } (could not be read) or [{ sha, status, conclusion, at }].
 * `analysisSha`: the HEAD of a gate analysis after the previous review (previousReview's `analysis`).
 * `ciRef`: the branch whose CI runs `ci` lists (the ci item's `source.ref`; none: no ci_runs read can settle it).
 * @param {{ runDir: string, approvalId?: string, sinceSha?: string | null, since?: string, analysisSha?: string | null, ci?: any[] | { missing: string } | null, ciRef?: string | null, events?: any[] }} input
 */
async function collectGateEvidence({ runDir, approvalId, sinceSha, since = 'the previous review', analysisSha, ci, ciRef, events }) {
  const all = events || readEvents(runDir);
  const at = approvalId ? openGateIndex(all, approvalId) : -1;
  const earlier = at >= 0 ? all.slice(0, at) : all;
  const gateAt = at >= 0 ? all[at]?.ts : new Date().toISOString();
  const wt = runWorktree(runDir, earlier);
  const head = await headItem(wt);
  const headSha = head.sha || null;
  /** @type {any} */
  const tests = testsItem(runDir, earlier, headSha, gateAt);
  /** @type {any} */
  const run = ciItem(ci, headSha, gateAt);
  // where the gate's CI comes from (the run's project, the branch read): only a ci_runs read of that same project
  // and ref may settle it in an escalation (oracle-gate-turn.js verifiedResolutions)
  if (run) run.source = { projectId: all.find((e) => e.type === 'workflow.started')?.project_id || null, ref: ciRef || null };
  /** @type {any[]} */
  const items = [head, await commitsItem(wt, headSha, sinceSha, since, analysisSha), tests, ...(run ? [run] : [])];
  if (isSha(sinceSha)) items[1].since = sinceSha;
  const contradictory = disagree(tests, run);
  if (contradictory) { tests.state = 'contradictory'; run.state = 'contradictory'; }
  items.forEach((item, n) => { item.id = `E${n + 1}`; });
  const state = contradictory ? 'contradictory' : items.some((i) => i.state === 'missing') ? 'missing' : 'agrees';
  const lines = items.map((i) => `[${i.id}] ${i.text}${i.since ? " (since " + i.since + ")" : ""}`);
  if (contradictory) lines.push(`Contradiction: ${tests.id} and ${run?.id} disagree at the same SHA.`);
  return { state, decision: gateDecision(at >= 0 ? all[at]?.step_id : approvalId), items: items.map(({ id, ...rest }) => ({ id, ...rest })), text: clipBytes(lines.join('\n'), PACK_MAX_BYTES) };
}

module.exports = {
  branchCi,
  ciResult,
  classifyEvidence,
  collectGateEvidence,
  newestResult,
  PACK_MAX_BYTES,
  previousReview,
  sameSha,
  suiteResult,
  verdict,
};
