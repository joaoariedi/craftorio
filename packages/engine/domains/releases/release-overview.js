// @ts-check
// Release overview (#270, the Releases screen, fronts/build/views/releases/): what the
// screen draws, built from what the engine already keeps. Pure but for readCodeBetweenTags, which reads git
// through the git(args, cwd) it is given; no files, no clock: the service
// (packages/engine/service/areas/releases.js `releasesOverview`) reads the project, its releases:list,
// its roadmap and the code between the tags, and passes `now`.
//   buildOverview({ list, project, roadmap, code, now, ahead, intent }) → what the screen draws (its shape below)
//     list: releases:list's result; project: projects/<id>.json; roadmap: its roadmap (or null);
//     code: { [tag]: { commits, files, added, removed, folders } } between each tag and the one before
//   flowOf(project)        the project's release flow, from its release workflow's variant (the wizard's
//                          choice, onboarding-model.js CHOICES.release): milestone (default) | per_merge |
//                          train | rc_stable
//   issueFacts(issue)      an issue's kind, area, complexity and impact, from its labels (#686: and its type)
//   bumpVersion(last, bump) the version after `last` for a patch | minor | major ('' when not a version)
//   durationText(ms)       a compact duration: "45min", "4h 16min", "3d 2h" (null when not a number)
//   codeStatsOf({ count, stat, dirs })  git's rev-list --count, diff --shortstat and diff --dirstat outputs as
//                          { commits, files, added, removed, folders: [{ path, share }] }
//   readCodeBetweenTags(folder, shipped, git, pairs = 6)  those stats between each of the newest shipped tags
//                          and the one before it, read with the injected git(args, cwd); a tag git does not know
//                          leaves its release out. Tags go as refs/tags/<tag>, never as an option.
// #274: a release has its `source`: craftorio (a release run shipped it) or imported (the project's tags and platform
// releases, release-import.js): an imported one has no runs, cost or tests (null, the screen's "—", never 0), and
// may carry its platform link (`url`), `prerelease`, a fork's `upstream` and the owner's merged PRs it shipped
// (`contributions`).
// What the engine does not keep yet stays empty (null, []) for the screen to say so: the train's
// departure, a per-merge release going out, the tests of a release candidate.

const {
  isBreaking,
  suggestVersion,
} = require('@craftorio/shared/release-version');
const { issueTypeOf } = require('@craftorio/shared/issue-types');
const { isRelease } = require('@craftorio/shared/roadmap-model');
const { labelValue, names } = require('../../engine/issue-labels');

const FLOW_OF = { milestone: 'milestone', 'per-merge': 'per_merge', train: 'train', 'rc-stable': 'rc_stable' };
const VERSION = /^([vV]?)(\d+)\.(\d+)(?:\.(\d+))?$/;
const BUMPS = ['patch', 'minor', 'major'];
const AREAS_SHOWN = 5;

const flowOf = (project) => FLOW_OF[(project?.workflows || []).find((w) => w?.name === 'release')?.variant] || 'milestone';
const numberOrNull = (v) => (v != null && Number.isFinite(Number(v)) ? Number(v) : null);
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** An issue's kind (breaking | security | enhancement | bug | other), area, complexity and impact, from its labels;
 * #686 its type (a `type:feat` / `type:fix` label, as a commit's type gives it to an unsynced backlog's issue) too. */
function issueFacts(issue) {
  const list = names(issue);
  const type = issueTypeOf(issue);
  const kind = list.some(isBreaking) ? 'breaking'
    : list.includes('security') ? 'security'
      : list.includes('enhancement') || type === 'feat' ? 'enhancement'
        : list.includes('bug') || type === 'fix' ? 'bug' : 'other';
  return { kind, area: labelValue(list, 'area:'), complexity: numberOrNull(labelValue(list, 'complexity:')), impact: numberOrNull(labelValue(list, 'impact:')) };
}

/** The version after `last` for a patch, minor or major; a leading "v" kept; '' when `last` is not a version. */
function bumpVersion(last, bump) {
  const m = VERSION.exec(String(last || '').trim());
  if (!m) return '';
  const [major, minor, patch] = [+m[2], +m[3], +(m[4] || 0)];
  const parts = bump === 'major' ? [major + 1, 0, 0] : bump === 'minor' ? [major, minor + 1, 0] : [major, minor, patch + 1];
  return `${m[1]}${parts.join('.')}`;
}

/** A compact duration: "45min", "4h 16min", "3d 2h" ("0min" under a minute). */
function durationText(ms) {
  if (!Number.isFinite(Number(ms))) return null;
  const min = Math.max(0, Math.floor(Number(ms) / 60000));
  if (min < 60) return `${min}min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h}h ${min % 60}min`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

// the issues a run worked on: the ones releases:list's next.runs carry, else the first "#N" of its title (an older engine)
function runIssues(run) {
  const listed = (run?.issues || []).map(numberOrNull).filter((n) => n != null);
  if (listed.length) return listed;
  const n = numberOrNull((/#(\d+)/.exec(String(run?.title || '')) || [])[1]);
  return n == null ? [] : [n];
}

// a suite's result as { passed, failed, status } (a release recorded 'pass' / 'fail' has no counts: passed null).
// status: the engine's own (pass | fail | broken | blocked | not_run, engine/run/machine-steps.js), 'fail' when
// tests failed; only 'pass' is green
const SUITE_STATUSES = ['pass', 'fail', 'broken', 'blocked', 'not_run'];
function suite(t) {
  if (t == null) return null;
  const o = typeof t === 'string' ? { status: t } : t;
  const failed = Number(o.failed) || 0;
  const known = SUITE_STATUSES.includes(o.status) ? o.status : null;
  return { passed: numberOrNull(o.passed), failed, status: failed && (!known || known === 'pass') ? 'fail' : known || 'pass' };
}
const suiteFailed = (s) => !!s && s.status !== 'pass';

/** git's outputs between two tags as { commits, files, added, removed, folders: [{ path, share }] (the 8 largest shares) }. */
function codeStatsOf({ count = '', stat = '', dirs = '' } = {}) {
  const n = (re) => Number((re.exec(String(stat)) || [])[1]) || 0;
  return {
    commits: Number(String(count).trim()) || 0, files: n(/(\d+) files? changed/), added: n(/(\d+) insertions?/), removed: n(/(\d+) deletions?/),
    folders: String(dirs).split('\n').flatMap((l) => { const m = /^\s*([\d.]+)%\s+(.+?)\/?$/.exec(l); return m ? [{ path: m[2], share: Number(m[1]) }] : []; })
      .sort((a, b) => b.share - a.share).slice(0, 8),
  };
}

/** The code between each of the newest `pairs` shipped tags (newest first) and the one before it: { [tag]: stats }. */
async function readCodeBetweenTags(folder, shipped, git, pairs = 6) {
  const out = {};
  const list = (shipped || []).slice(0, pairs).map((r, k) => [shipped[k + 1]?.tag, r.tag]).filter(([from, to]) => from && to);
  await Promise.all(list.map(async ([from, to]) => {
    const [a, b] = [`refs/tags/${from}`, `refs/tags/${to}`];
    try {
      const [count, stat, dirs] = await Promise.all([
        git(['rev-list', '--count', `${a}..${b}`], folder),
        git(['diff', '--shortstat', a, b], folder),
        git(['diff', '--dirstat=files,5', a, b], folder),
      ]);
      out[to] = codeStatsOf({ count, stat, dirs });
    } catch { /* a tag git does not know: no code for that release */ }
  }));
  return out;
}
/** The commits on `base` since the newest shipped tag; null when git cannot tell (no folder, an unknown tag). */
async function readCommitsSinceTag(folder, tag, base, git) {
  if (!folder || !tag) return null;
  try {
    return Number(String(await git(['rev-list', '--count', `refs/tags/${tag}..${base || 'HEAD'}`], folder)).trim()) || 0;
  } catch { return null; }
}
const passedTotal = (tests) => (tests ? ['unit', 'e2e'].reduce((a, k) => a + (tests[k]?.passed || 0), 0) : 0);

// intent: the commits ({ sha, subject, body, issues }) and pending changesets ({ file, text }) since the last
// tag (releases.js intentSince, #280): the commits' prefixes count, the changesets win
/** @param {{ commits?: any[], changesets?: any[] } | null} [intent] */
function versionOf(next, last, named = '', intent = null) {
  const s = suggestVersion({ last, issues: next.issues, commits: intent?.commits || [], changesets: intent?.changesets || [] });
  const counts = { breaking: s.counts.breaking, enhancement: s.counts.enhancement, bug: s.counts.bug };
  // #280: the issues whose type (or breaking label) decided the bump, as release-version.js tells
  const decidedBy = BUMPS.includes(s.bump) ? s.reason?.values?.issues || [] : [];
  const alternatives = s.bump && BUMPS.includes(s.bump) ? BUMPS.map((bump) => ({ version: bump === s.bump ? s.version : bumpVersion(last || '', bump), bump })) : [];
  // reason: release-version.js's own, which the page words with ReleaseVersion.reasonText (the button's text too)
  // named: the roadmap cut line's name for this release (the version its Ship tags), which wins over the suggestion
  return { suggested: s.version, bump: s.bump, last: last || null, named: String(named || '').trim() || null, counts, decidedBy, alternatives, reason: s.reason, ...(s.mismatch ? { mismatch: s.mismatch } : {}) };
}

// #270: a release run at its Ship gate (an engine without `gate` meant that one when it waited)
const atShip = (run) => !!run && (run.gate === 'ship' || (run.waiting && !run.gate));
// a suite of the release run: pending (not reached), running, or its result (SUITE_STATUSES) with its counts
function runSuite(s) {
  if (!s || s.state === 'pending') return { state: 'pending' };
  if (s.state === 'running') return { state: 'running' };
  const state = SUITE_STATUSES.includes(s.result) ? s.result : s.state === 'failed' ? 'broken' : 'not_run';
  return { state, passed: s.passed ?? null, failed: s.failed ?? null };
}
// the notes item: the run's own once it wrote them (they ship with it, reviewed at its Ship gate), else the screen's draft
function notesReady(n, live) {
  const notes = live?.steps?.notes;
  // the notes step ran and was not skipped (a skipped step also ends in state done)
  const wroteNotes = notes?.state === 'done'
    && notes.result !== 'skipped';
  if (wroteNotes) return { id: 'notes_run', ok: atShip(live) };
  return { id: n.generated ? 'notes_generated' : 'notes_reviewed', ok: !n.generated };
}
// the suites item: none yet; checking (per suite when the engine says, a link to the run); done at the Ship gate
function suitesReady(live) {
  if (!live) return { id: 'suites_pending', ok: false };
  if (atShip(live)) return { id: 'suites_waiting_ship', ok: true, runId: live.runId || null };
  return { id: 'suites_running', ok: false, runId: live.runId || null, ...(live.steps ? { suites: { unit: runSuite(live.steps.unit), e2e: runSuite(live.steps.e2e) } } : {}) };
}

function nextOf(list) {
  const n = list.next;
  if (!n) return null;
  // a run's cost shared between the issues it worked on
  const costOf = new Map();
  for (const r of n.runs || []) {
    const list = runIssues(r);
    for (const i of list) costOf.set(i, round2((costOf.get(i) || 0) + (Number(r.cost) || 0) / list.length));
  }
  const issues = (n.issues || []).map((i) => ({ number: i.number, title: i.title || '', labels: i.labels || [], ...issueFacts(i), cost: costOf.has(i.number) ? costOf.get(i.number) : null }));
  const live = list.run;
  const done = issues.filter((i) => costOf.has(i.number)).length;
  return {
    since: n.since || null,
    commits: Number(n.commits) || 0,
    // the commits origin has that the local base has not: a release from here would be refused at Ship
    behind: Number(n.behind) || 0,
    // #314: the prefix the release's tag takes (releases:list), null when unknown: the form's tag preview
    tagPrefix: typeof n.tagPrefix === 'string' ? n.tagPrefix : null,
    cost: round2(n.cost),
    runs: (n.runs || []).map((r) => ({ runId: r.runId, issue: runIssues(r)[0] ?? null, issues: runIssues(r), cost: round2(r.cost) })),
    issues,
    notes: { markdown: String(n.notes || ''), generated: !!n.generated },
    readiness: [
      { id: 'runs_done', ok: issues.length > 0 && done === issues.length, params: { done, total: issues.length } },
      notesReady(n, live),
      suitesReady(live),
      ...(Number(n.behind) ? [{ id: 'base_behind', ok: false, params: { count: Number(n.behind) } }] : []),
      Number(n.commits) ? { id: 'commits_unpushed', ok: false, params: { count: Number(n.commits) } } : { id: 'commits_none', ok: true },
    ],
  };
}

// #274: where a release came from, and what of it is known: an imported one has no runs nor cost (null), not zero
function sourceOf(r) {
  const own = r.source !== 'imported';
  return {
    runs: !own ? null : Array.isArray(r.runs) ? r.runs.length : Number(r.runs) || 0, cost: own ? round2(r.cost) : null,
    source: own ? 'craftorio' : 'imported', url: r.url || null, title: r.title || null, prerelease: !!r.prerelease,
    upstream: r.upstream || null, contributions: Array.isArray(r.contributions) ? r.contributions : [],
  };
}

function releaseOf(r, code) {
  const kinds = { bug: 0, enhancement: 0, security: 0 };
  const areas = new Map();
  for (const i of r.issues || []) {
    const f = issueFacts(i);
    if (f.kind in kinds) kinds[f.kind] += 1;
    if (f.area) areas.set(f.area, (areas.get(f.area) || 0) + 1);
  }
  return {
    id: r.tag || r.version, version: String(r.version || '').replace(/^v/i, ''), name: String(r.version || ''), tag: r.tag || null, date: r.date || null, commit: r.commit || null,
    issues: (r.issues || []).length, kinds,
    issueList: (r.issues || []).map((i) => ({ number: i.number, title: i.title || '', kind: issueFacts(i).kind })),
    areas: [...areas].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, AREAS_SHOWN).map(([name, count]) => ({ name, count })),
    ...sourceOf(r),
    tests: { unit: suite(r.tests?.unit), e2e: suite(r.tests?.e2e) },
    code: (r.tag && code?.[r.tag]) || null,
    notes: String(r.notes || ''), summary: !!r.summary,
    // #46: another product's release (never the latest); #489: the release candidate a stable came from
    product: r.product || null, rc: r.rc || null, status: r.status || null,
  };
}

// the indicators, one small builder each: since the last release, the queue, the cost, the tests, the interval
function sinceLastKpi(last, now) {
  return { id: 'since_last', value: last?.date ? durationText(now - Date.parse(last.date)) : null, hint: last ? 'since_last_hint' : 'since_last_none', hintParams: last ? { version: `v${last.version}` } : {} };
}

function queueKpis(next) {
  const issues = next?.issues.length || 0;
  // #613: a two-branch project counts what goes up (the work branch's commits production lacks, the issues they close)
  const up = next?.goesUp;
  const queued = up
    ? { id: 'queued', value: up.issues.length, unit: 'issues', hint: 'queued_hint_goes_up', hintParams: { count: up.commits } }
    : { id: 'queued', value: issues, unit: 'issues', hint: 'queued_hint', hintParams: { count: next?.commits || 0 } };
  return [
    queued,
    { id: 'cost', value: next?.cost || 0, unit: 'usd', hint: 'cost_hint', hintParams: { perIssue: issues ? round2(next.cost / issues) : 0, count: next?.runs.length || 0 } },
  ];
}

function testsKpi(last, prev) {
  const tests = last?.tests;
  const total = passedTotal(tests);
  if (!total) return { id: 'tests', value: null, unit: 'tests', hint: 'tests_none', hintParams: {}, tone: null };
  const failed = (tests.unit?.failed || 0) + (tests.e2e?.failed || 0) + (suiteFailed(tests.unit) || suiteFailed(tests.e2e) ? 1 : 0);
  const hintParams = { unit: tests.unit?.passed || 0, e2e: tests.e2e?.passed || 0, delta: prev ? total - passedTotal(prev.tests) : 0 };
  return { id: 'tests', value: total, unit: 'tests', hint: 'tests_hint', hintParams, tone: failed ? null : 'ok' };
}

function intervalKpi(last, prev) {
  if (!last?.date || !prev?.date) return { id: 'interval', value: null, hint: 'interval_none', hintParams: {} };
  return { id: 'interval', value: durationText(Date.parse(last.date) - Date.parse(prev.date)), hint: 'interval_hint', hintParams: { from: prev.version, to: last.version } };
}

function kpisOf(next, shipped, now) {
  const [last, prev] = shipped;
  return [sinceLastKpi(last, now), ...queueKpis(next), testsKpi(last, prev), intervalKpi(last, prev)];
}

// the roadmap's release waiting (milestones are the Craftorio roadmap's): its stages since the release
// before it, their items done, running and still waiting
function milestoneOf(roadmap) {
  const stages = roadmap?.stages || [];
  const at = stages.findIndex((s) => isRelease(s) && s.status !== 'shipped');
  if (at < 0) return null;
  let from = 0;
  for (let k = at - 1; k >= 0; k--) if (isRelease(stages[k])) { from = k + 1; break; }
  const items = stages.slice(from, at).filter((s) => !s.disabled).flatMap((s) => s.items || []).filter((x) => x.status !== 'skipped');
  const done = items.filter((x) => x.status === 'done' || x.status === 'parked');
  const running = items.filter((x) => ['running', 'waiting_merge'].includes(x.status));
  const rest = items.filter((x) => !done.includes(x) && !running.includes(x));
  return {
    name: stages[at].name || '', status: stages[at].status || 'planned',
    done: done.length, running: running.length, waiting: rest.length,
    remaining: [...running, ...rest].map((x) => ({ number: numberOrNull(x.number), title: x.title || '', state: running.includes(x) ? 'running' : 'backlog' })),
  };
}

const DAY_MS = 24 * 3600 * 1000;

function flowsOf({ list, roadmap, next, shipped, now }) {
  // the releases of the last 24 hours (a calendar day would be the server's, not the owner's)
  const lastDay = shipped.filter((r) => { const at = Date.parse(r.date || ''); return Number.isFinite(at) && now - at >= 0 && now - at < DAY_MS; }).length;
  return {
    milestone: milestoneOf(roadmap),
    // a release per merge: the engine has no such release yet, so nothing is going out
    per_merge: { queue: (next?.issues || []).map((i) => ({ issue: i.number, version: null })),
      stats: { today: lastDay, mergeToTag: null, blocked: null } },
    // no departure time yet: a project setting still to write
    train: { departure: null, closesBeforeHours: null, atRisk: [] },
    rc_stable: { candidates: (list.candidates || []).map((c, k) => ({
      tag: c.tag, commit: c.commit || null, date: c.date || null, runId: c.runId || null, stable: c.stable || null,
      issues: (c.issues || []).map((i) => i.number), unit: null, e2e: null, held: !!c.held, newest: k === 0,
    })) },
  };
}

// The next release's facts beyond its issues: nothing to release, its version, intent, base and what goes up (#613)
/** @param {any} next @param {{ list: any, latest: any, ahead: number | null, intent: any, base: string | null, goesUp: any, mode?: any }} o */
function decorateNext(next, { list, latest, ahead, intent, base, goesUp, mode = null }) {
  // nothing since the last release (no commit since its tag, no issue, no release run): the screen says so and
  // offers no release to start (owner, 2026-12-04)
  if (latest && ahead === 0 && !next.issues.length && !list?.run) next.nothing = { version: latest.version, tag: latest.tag, date: latest.date };
  // the last version as it was recorded (a leading "v" kept for the suggestion)
  next.version = versionOf(next, String(latest?.name || ''), list.next?.version || list.line?.name || '', intent);
  // #280: the same intent for the screen's Suggest version button (release-name.js suggest)
  next.intent = { commits: intent?.commits || [], changesets: intent?.changesets || [] };
  next.base = base;
  // #687: the mode the release will run in (the project's runs' mode), said before Run checks
  if (mode?.mode) next.mode = { mode: mode.mode, source: mode.source || null };
  if (goesUp) next.goesUp = { commits: (goesUp.commits || []).length, issues: (goesUp.issues || []).map((/** @type {any} */ i) => Number(i.number ?? i)) };
}

/**
 * What the redesigned Releases screen draws (fronts/build/views/releases/releases.js).
 * ahead: the commits on the base since the newest shipped tag (readCommitsSinceTag), null when unknown.
 * intent (#280): { commits, changesets } since that tag (releases.js intentSince), read by the version suggestion.
 * base (#500): the branch the release starts from (the project's default branch), shown before Run checks.
 * goesUp (#613): { commits: [{ sha, subject }], issues: [{ number, title }] }, what a two-branch project's next version
 * takes to production (release-production.js whatGoesUp); the queue counts it, also before the first version.
 * mode (#687): { mode: local | remote | fork, source }, the mode the release run takes (the project's runs'), next.mode.
 * @param {{ list?: any, project?: any, roadmap?: any, code?: Record<string, any>, now?: number, ahead?: number | null, intent?: { commits?: any[], changesets?: any[] } | null, base?: string | null, goesUp?: { commits?: any[], issues?: any[] } | null, mode?: { mode: string, source?: string } | null }} [o]
 */
function buildOverview({ list, project = null, roadmap = null, code = {}, now = Date.now(), ahead = null, intent = null, base = null, goesUp = null, mode = null } = {}) {
  // every release, newest first; the main product's ones (#46) make the latest, the indicators and the flows
  const all = (list?.releases || []).map((r) => releaseOf(r, code));
  // #274: a pre-release (v2.0.0-beta.1, v0.3.0-build.69) is never the latest while a stable release exists
  const mains = all.filter((r) => !r.product && (!r.status || r.status === 'shipped'));
  const stables = mains.filter((r) => !r.prerelease);
  const shipped = stables.length ? stables : mains;
  if (shipped[0]) shipped[0].latest = true;
  const next = list ? nextOf(list) : null;
  if (next) decorateNext(next, { list, latest: shipped[0], ahead, intent, base, goesUp, mode });
  return {
    projectId: list?.projectId || null,
    flow: flowOf(project),
    stable: shipped[0] ? { version: shipped[0].version, date: shipped[0].date } : null,
    kpis: kpisOf(next, shipped, now),
    next,
    run: list?.run || null,
    // #489: the stable version releases:list suggests for a promotion (the candidates' own `stable` first)
    promoteVersion: list?.stable?.version || null,
    flows: flowsOf({ list: list || {}, roadmap, next, shipped, now }),
    releases: all,
  };
}

module.exports = {
  buildOverview,
  bumpVersion,
  codeStatsOf,
  durationText,
  FLOW_OF,
  flowOf,
  issueFacts,
  readCodeBetweenTags,
  readCommitsSinceTag,
};
