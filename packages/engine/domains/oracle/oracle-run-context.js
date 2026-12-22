// @ts-check
// #782: the facts of one run for a question about it (asked from the run's screen or naming its id), read from its
// own record: events.jsonl, summary.json and its worktree's Git. runIdsIn(text) finds the run ids a screen or a
// question names; namedRun(runFolder, question, screen) → { facts, text } of the first one with a record;
// runFacts(runDir, { runId, now }) gathers the workflow, the status, each step's visits with their
// duration and what ended them (the request budget's cuts, a failure, a gate), the supervisor's decisions, the open
// approvals, the branch and its commits since the base, and whether anything waits for the person; runContextText
// writes them as compact lines (the question's data, never orders); runAnswer is the simulated Oracle's answer from
// them (state and cause first). What the record does not show (the next step of a running step) is said, not guessed.

'use strict';

const fs = require('fs');
const path = require('path');
const { readEvents } = require('../supervisor/supervisor');
const { openGateIndex } = require('./oracle-gate-brief');
const { git } = require('./oracle-read');

const RUN_ID = /\b\d{8}-\d{6}-[0-9a-f]{8}\b/g;
const MAX_COMMITS = 10;
const MAX_DECISIONS = 3;
const MAX_TEXT = 300;

const clip = (/** @type {any} */ s, n = MAX_TEXT) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
const readJson = (/** @type {string} */ file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
/** A text ending in one stop. @param {string} s */
const sentence = (s) => (/[.!?…]$/.test(s) ? s : `${s}.`);
const since = (/** @type {any} */ from, /** @type {any} */ to) => (from && to ? Date.parse(to) - Date.parse(from) : null);

/** "1 h 32 min", "12 min", "40 s"; null for an unknown duration. @param {any} ms */
function duration(ms) {
  const n = ms == null ? NaN : Number(ms);
  if (!Number.isFinite(n) || n < 0) return null;
  if (n < 60e3) return `${Math.round(n / 1e3)} s`;
  const min = Math.round(n / 60e3);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
}

/** The run ids a text names, in order, once each. @param {any} text */
const runIdsIn = (text) => [...new Set(String(text ?? '').match(RUN_ID) || [])];

/** @param {any[]} events */
function visitsOf(events) {
  /** @type {Map<string, any>} step#visit → its visit */
  const visits = new Map();
  /** @type {Map<string, any>} step → its latest visit */
  const latest = new Map();
  for (const e of events) {
    const step = e.step_id;
    if (e.type === 'step.started' && step) {
      const v = { step, visit: Number(e.visit) || 1, startedAt: e.ts || null, finishedAt: null, durationMs: null, cuts: 0, maxRequests: null, error: null, gate: null };
      visits.set(`${step}#${v.visit}`, v);
      latest.set(step, v);
      continue;
    }
    const v = step ? latest.get(step) : null;
    if (!v) continue;
    if (e.type === 'step.finished') Object.assign(v, { finishedAt: e.ts || null, durationMs: e.duration_ms != null ? Number(e.duration_ms) : since(v.startedAt, e.ts) });
    else if (e.type === 'log' && e.kind === 'context_budget') { v.cuts++; v.maxRequests = e.max_requests ?? v.maxRequests; }
    // a failed visit ends at its error (the supervisor is called on it; a stall, an idle agent or an escalation gate
    // has its `kind` and goes on)
    else if (e.type === 'supervisor.started' && e.error && (!e.kind || e.kind === 'action_error')) Object.assign(v, { error: clip(e.error), durationMs: v.durationMs ?? since(v.startedAt, e.ts) });
    else if (e.type === 'approval.requested') v.gate = clip(e.message || e.approval_id, 160);
  }
  return [...visits.values()];
}

/** What ended a visit, in words; null while it runs with nothing to say. @param {any} v */
function endOf(v) {
  if (v.cuts && v.error && /budget/i.test(v.error)) return `ended by the request budget: reached ${v.cuts} times (max_requests ${v.maxRequests ?? '?'})`;
  if (v.error) return `failed: ${v.error}`;
  if (v.finishedAt) return 'finished';
  if (v.gate) return `stopped at a gate: ${v.gate}`;
  return null;
}

/** The branch and its commits since the base, from the worktree (or the repository once the folder is gone). @param {any[]} events */
async function branchOf(events) {
  const ready = events.findLast((e) => e.type === 'worktree.ready');
  if (!ready) return null;
  const after = events.slice(events.lastIndexOf(ready) + 1);
  const gone = after.findLast((e) => e.type === 'worktree.removed' && e.removed !== false);
  const kept = after.findLast((e) => e.type === 'worktree.kept');
  const rebased = after.findLast((e) => e.type === 'worktree.rebased' && e.base_commit);
  const base = rebased?.base_commit || ready.base_commit || ready.commit || null;
  const where = gone ? ready.repo : ready.dir;
  let branch = gone?.branch || kept?.branch || null;
  if (!branch && where) branch = (await git(where, 'symbolic-ref', ['--short', '-q', 'HEAD']).catch(() => '')).trim() || null;
  const tip = gone ? branch : 'HEAD';
  let commits = null;
  if (where && base && tip && fs.existsSync(where)) {
    commits = await git(where, 'log', ['--no-merges', `--max-count=${MAX_COMMITS}`, '--format=%h%x1f%s', `${base}..${tip}`, '--'])
      .then((out) => out.split('\n').filter(Boolean).map((l) => { const [sha, subject = ''] = l.split('\x1f'); return { sha, subject }; }))
      .catch(() => null);
  }
  return { branch, commits, wipCommit: gone?.wip_commit || null };
}

/**
 * The facts of one run, or null when its folder has no record.
 * @param {string} runDir @param {{ runId?: string, now?: () => number }} [opts]
 */
async function runFacts(runDir, { runId, now = Date.now } = {}) {
  const events = readEvents(runDir);
  if (!events.length) return null;
  const visits = visitsOf(events);
  const ended = events.some((e) => e.type === 'workflow.finished');
  const open = ended ? null : visits.findLast((v) => !v.finishedAt);
  const current = open ? { ...open, forMs: open.startedAt ? now() - Date.parse(open.startedAt) : null } : null;
  const approvals = events.filter((e, i) => e.type === 'approval.requested' && openGateIndex(events, e.approval_id) === i)
    .map((e) => ({ id: e.approval_id, step: e.step_id, message: clip(e.message || '', 200) }));
  const decisions = events.filter((e) => e.type === 'supervisor.decision').slice(-MAX_DECISIONS)
    .map((e) => ({ step: e.step_id, action: e.action, goto: e.goto || null, cause: e.cause_class || null, explanation: clip(e.explanation) }));
  return {
    ...runHead(runDir, events, runId),
    current,
    previous: previousVisit(visits, current),
    steps: visits,
    decisions,
    approvals,
    git: await branchOf(events),
  };
}

/** The run's id, workflow, issue and status, from summary.json (an ended run) or its first events. @param {string} runDir @param {any[]} events @param {string} [runId] */
function runHead(runDir, events, runId) {
  const summary = readJson(path.join(runDir, 'summary.json')) || {};
  const started = events.find((e) => e.type === 'workflow.started') || {};
  const ended = events.findLast((e) => e.type === 'workflow.finished') || {};
  const issue = started.issue || started.issues?.[0] || summary.issues?.[0] || null;
  return {
    runId: runId || summary.run_id || started.run_id || path.basename(runDir),
    workflow: summary.workflow || started.workflow || null,
    issue: issue ? { number: issue.number ?? issue.key ?? null, title: clip(issue.title || '', 120) } : null,
    status: summary.status || ended.summary?.status || ended.status || 'in progress',
    finished: !!(ended.type || summary.status),
    error: clip(ended.error || summary.error || ''),
    startedAt: started.ts || summary.started_at || null,
  };
}

/** What ended the visit before the current one of the same step (with nothing running: the last visit). @param {any[]} visits @param {any} current */
function previousVisit(visits, current) {
  const v = current ? visits.findLast((x) => x.step === current.step && x.visit === current.visit - 1) : visits.at(-1);
  return v ? { ...v, end: endOf(v) } : null;
}

/**
 * The record of the run a question names (its text first, then its screen): { facts, text }, empty when it names
 * none or no run of the workspace. @param {((runId: string) => string | null) | null} runFolder @param {any} question @param {any} screen
 */
async function namedRun(runFolder, question, screen) {
  const find = runFolder || (() => null);
  for (const runId of runFolder ? new Set([...runIdsIn(question), ...runIdsIn(screen)]) : []) {
    let folder = null;
    try { folder = find(runId); } catch { folder = null; }
    const facts = folder ? await runFacts(folder, { runId }).catch(() => null) : null;
    if (facts) return { facts, text: runContextText(facts) };
  }
  return { facts: null, text: '' };
}

/** What waits for the person, in words. @param {any} f */
function needs(f) {
  if (f.approvals.length) return `waiting for you: ${f.approvals.map((a) => `approval ${a.id} at ${a.step}${a.message ? ` (${a.message})` : ''}`).join('; ')}`;
  if (!f.finished) return 'nothing needed from you now (no open approval; the run goes on by itself)';
  if (f.status === 'success') return 'nothing needed from you (the run finished)';
  return `your decision: the run ended ${f.status}; resume it from a step or leave it`;
}

/** The facts as compact lines (data for the model). @param {any} f */
function runContextText(f) {
  const steps = new Map();
  for (const v of f.steps) steps.set(v.step, [...(steps.get(v.step) || []), v]);
  const visitLine = (/** @type {any} */ v) => `visit ${v.visit}: ${[duration(v.durationMs), endOf(v) || 'running'].filter(Boolean).join(', ')}`;
  const g = f.git;
  const commits = g?.commits;
  return [
    `Run ${f.runId}: workflow ${f.workflow || '?'}${f.issue ? `, issue ${f.issue.number != null ? `#${f.issue.number}` : ''} ${f.issue.title}`.trimEnd() : ''}; status ${f.status}${f.startedAt ? `; started ${f.startedAt}` : ''}${f.error ? `; error: ${f.error}` : ''}.`,
    f.current
      ? `Now: step ${f.current.step}, visit ${f.current.visit}, since ${f.current.startedAt || '?'}${duration(f.current.forMs) ? ` (${duration(f.current.forMs)})` : ''}.`
      : `Now: no step running${f.finished ? ' (the run ended)' : ''}.`,
    f.previous?.end ? `Last visit before it: ${f.previous.step} visit ${f.previous.visit} ${f.previous.end}.` : '',
    `Steps: ${[...steps.entries()].map(([step, list]) => `${step} (${list.map(visitLine).join('; ')})`).join(', ') || 'none started'}.`,
    sentence(`Supervisor decisions: ${f.decisions.map((d) => `${d.step}: ${d.action}${d.goto ? ` → ${d.goto}` : ''}${d.cause ? ` (${d.cause})` : ''}: ${d.explanation}`).join(' | ') || 'none'}`),
    `Open approvals: ${f.approvals.map((a) => `${a.id} at ${a.step}${a.message ? `: ${a.message}` : ''}`).join(' | ') || 'none'}.`,
    `Branch: ${g?.branch || 'not known from the record'}${commits ? `; commits since the base (${commits.length}${commits.length === MAX_COMMITS ? '+' : ''}): ${commits.map((c) => `${c.sha} ${c.subject}`).join(' | ') || 'none'}` : g ? '; commits: could not be read' : ''}${g?.wipCommit ? `; uncommitted work saved in WIP commit ${String(g.wipCommit).slice(0, 10)}` : ''}.`,
    `Needs the person: ${needs(f)}.`,
    f.current ? `Not in the record: the next step (decided when ${f.current.step} finishes).` : '',
  ].filter(Boolean).join('\n');
}

/** The simulated Oracle's answer about a run: the state and its cause first, then the work and what waits. @param {any} f */
function runAnswer(f) {
  const c = f.current;
  const p = f.previous;
  const decision = f.decisions.findLast((/** @type {any} */ d) => !c || d.step === c.step);
  const g = f.git;
  const work = g?.branch && g.commits
    ? (g.commits.length ? `The work so far is saved on branch ${g.branch} in ${g.commits.length} commit(s) (latest: "${g.commits[0].subject}").` : `No commit on branch ${g.branch} yet.`)
    : '';
  const need = needs(f);
  return [
    c ? `Run ${f.runId}: ${c.step} is on its visit ${c.visit}${duration(c.forMs) ? `, for ${duration(c.forMs)}` : ''}.` : `Run ${f.runId} ${f.finished ? `ended ${f.status}` : 'has no step running'}.`,
    p?.end && c ? `Its visit ${p.visit} ${p.end.replace(/^ended by the request budget: reached (\d+) times/, 'ended because the turn hit its request budget $1 times')}.` : p?.end ? `The last visit, ${p.step} ${p.visit}, ${p.end}.` : '',
    decision ? sentence(`The supervisor decided ${decision.action}${decision.goto ? ` → ${decision.goto}` : ''}${decision.explanation ? `: ${decision.explanation}` : ''}`) : '',
    work,
    `${need.charAt(0).toUpperCase()}${need.slice(1)}.`,
  ].filter(Boolean).join(' ');
}

module.exports = {
  duration,
  namedRun,
  runAnswer,
  runContextText,
  runFacts,
  runIdsIn,
};
