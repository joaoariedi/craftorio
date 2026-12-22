// Runs recorded in <workspace>/runs, for the project view: which workflows ran in a project,
// their status and their agent sessions (to reopen them in a terminal).
//
// A finished run has summary.json; a run that is still going, or that died with the app, only
// has events.jsonl, so its data is rebuilt from the events (status "interrupted" unless it is
// the run in progress in this window).
//
// Each run also has a display title and the PR it opened (#84, packages/engine/domains/run/run-pr.js): the owner's title is
// in runs/<id>/meta.json, and a resumed run inherits both from the run it resumes. The other way
// (#384), a run that a later run resumed carries `resumedBy: { runId, status }`, derived as it is listed;
// #789: markResumed also records it on the resumed run (a paused one then lists as `resumed`).
//
// With the service's index open (packages/engine/domains/workspace/store.js) listRuns reads unchanged runs from it (`indexRun`,
// `rebuildIndex`, `runSummaries` for Usage and Analytics); deleting index.db loses nothing.
// The run lists use listRunsAsync (#200: async stats, never blocking the process) and findRun (one run).
// #975: a log is read once (run-log.js): a changed run costs what its log grew; the asynchronous ones read it in slices.

const fs = require('fs');
const path = require('path');
const { trailOf } = require('@craftorio/shared/run-progress-model');
const { defaultTitle, prOfEvents, readMeta } = require('./run-pr');
const { ownerAlive, readOwner } = require('./run-owner');
const { storeFor } = require('../workspace/store');
const { pathKey } = require('../machine/platform-paths');
const {
  artifactEntry,
  kindOf,
  listed,
  walkFiles,
} = require('./run-artifacts');
const { readRunSummary } = require('./run-record');
const {
  eachEvent,
  light,
  lightEvents,
} = require('../../engine/run-log');
const { sessionsOfEvents, upgradeRunRecord } = require('@craftorio/shared/run-record');
const { runCost } = require('@craftorio/shared/session-cost');
const { breakingRun } = require('../../engine/conventional-commits');
const { once } = require('../../engine/read-once');

// #288: a breaking run (summary.json's, else its input or a breaking issue): the run screen's badge
function runIsBreaking(summary, inputs, issues) {
  if (summary && summary.breaking != null) return !!summary.breaking;
  return !!breakingRun({ inputs, issues: issues || [] });
}

// #495: a Refactor run's contract kind, move or change (summary.json's, else workflow.started's): the badge
function runContract(summary, started) {
  return (summary && summary.contract) || (started && started.contract) || null;
}

// The saves of a run's document to its issue (written by backlog.saveRunToIssue), oldest first.
function readIssueSaves(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'issue-saves.json'), 'utf8')); } catch { return []; }
}

// A run's chain (#134): runs/<id>/chain.json, written by the service (packages/engine/service/areas/chain.js):
// { then, state: waiting | started | paused | dropped | done, reason, nextRunId, at }. Its `then` wins
// over the one recorded in the events (the owner edits the chain while the run goes and after it).
function readChain(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'chain.json'), 'utf8')) || null; } catch { return null; }
}
function writeChain(dir, patch) {
  const next = { ...(readChain(dir) || {}), ...patch, at: new Date().toISOString() };
  fs.writeFileSync(path.join(dir, 'chain.json'), `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

// What the run lists show of a run's chain: { then, from, state, reason, nextRunId }, null without one.
function chainOf(dir, summary, started) {
  const file = readChain(dir) || {};
  const then = file.then !== undefined ? file.then : summary?.then || started?.then || null;
  const from = summary?.from || started?.from || null;
  if (!then && !from) return null;
  return { then, from, state: then ? file.state || 'waiting' : undefined, reason: file.reason || null, nextRunId: file.nextRunId || null };
}

// What a run without a (complete) summary.json needs from its events.jsonl: its sessions, its
// step trail (progress by group) and its local merge (runs recorded before summary.local_merge),
// cached by mtime+size so an unchanged file is read once.
const derived = new Map(); // events.jsonl path → { key, sessions, progress, localMerge, recovery, pr }
function fromEvents(file) {
  let st;
  try { st = fs.statSync(file); } catch { return { sessions: [], progress: [], localMerge: null, recovery: null, pr: null, childRuns: [], prMonitor: null }; }
  const key = `${st.mtimeMs}:${st.size}`;
  const hit = derived.get(file);
  if (hit?.key === key) return hit;
  let all = [];
  try { all = light.read(file); } catch { /* gone, or not readable: no events */ }
  const events = all.filter((e) => e.type !== 'session.stream');
  // the sessions' latest snapshots in the current shape (#350: each turn's own cost, #233, #277 from
  // the turns' usage items)
  const upgraded = upgradeRunRecord({ events: all }).events;
  const merged = events.findLast((e) => e.type === 'worktree.merged');
  const localMerge = merged ? { branch: merged.branch, base: merged.base, commit: merged.commit } : null;
  // the supervisor's latest recovery from a failed merge/action ("went back to develop at 00:10 because ...")
  const recovery = events.findLast((e) => e.type === 'supervisor.decision' && e.kind === 'action_error')?.record || null;
  // the child runs its `type: workflow` steps started (#174), for a run without summary.child_runs yet
  const children = new Map();
  for (const ev of events) {
    if (ev.type === 'workflow.child_started') children.set(ev.child_run_id, { run_id: ev.child_run_id, step_id: ev.step_id, ...(ev.index !== undefined ? { index: ev.index } : {}), workflow: ev.workflow, status: 'running' });
    else if (ev.type === 'workflow.child_finished' && children.has(ev.child_run_id)) Object.assign(children.get(ev.child_run_id), { status: ev.status, ...(ev.cost_usd !== undefined ? { cost_usd: ev.cost_usd } : {}), ...(ev.cost_approx ? { cost_approx: true } : {}) });
  }
  // the PR the run opened (#84): the latest step output with pr_url / pr_number
  // the error of its end (#389: a listing reads a failed run's events once while they do not change)
  const error = events.findLast((e) => e.type === 'workflow.finished')?.error || null;
  // #809: the PR monitor's last card (pr.monitor), for a run in its monitor that this app does not run
  const prMonitor = events.findLast((e) => e.type === 'pr.monitor') || null;
  const out = { key, sessions: sessionsOfEvents(upgraded), progress: trailOf(events), localMerge, recovery, pr: prOfEvents(events), childRuns: [...children.values()], error, prMonitor };
  derived.set(file, out);
  return out;
}

// #975: what reading a run takes from its log and from the logs of the runs it resumes, read in slices beforehand
async function warmRun(runsDir, runId, depth = 0) {
  const file = path.join(runsDir, path.basename(String(runId)), 'events.jsonl');
  let key = null;
  try { const st = await fs.promises.stat(file); key = `${st.mtimeMs}:${st.size}`; } catch { return; }
  if (derived.get(file)?.key !== key) { await light.warm(file); fromEvents(file); }
  const from = firstEvent(file)?.resumed_from?.run_id;
  if (from && depth <= 20) await warmRun(runsDir, from, depth + 1);
}

// A resumed run without a PR or a title of its own shows those of the run it resumes (the chain,
// followed through workflow.started's resumed_from).
function fromChain(runsDir, runId, pick, depth = 0) {
  if (!runId || depth > 20) return null;
  const dir = path.join(runsDir, path.basename(String(runId)));
  const own = pick(dir);
  if (own) return own;
  return fromChain(runsDir, firstEvent(path.join(dir, 'events.jsonl'))?.resumed_from?.run_id, pick, depth + 1);
}
const chainPr = (dir) => fromEvents(path.join(dir, 'events.jsonl')).pr;
const chainTitle = (dir) => readMeta(dir).title || null;

/** { title, customTitle } of a run (also one in progress): the owner's title, else the default. */
// inputs: the run's inputs, when the task is not known yet
function runTitle(runsDir, runId, { issues, task, inputs } = {}) {
  const customTitle = fromChain(runsDir, runId, chainTitle);
  return { title: customTitle || defaultTitle({ issues, task: task ?? firstText(inputs) }), customTitle };
}

/** The PR a finished run (or the run it resumes) opened: { number, url } or null. */
const runPr = (runsDir, runId) => fromChain(runsDir, runId, chainPr);

function readEvents(file, strict = false) {
  try {
    return fs.readFileSync(file, 'utf8').split('\n').map((l) => { try { return l ? JSON.parse(l) : null; } catch { return null; } }).filter(Boolean);
  } catch (error) {
    if (strict) throw error;
    return [];
  }
}

// The first line of events.jsonl (workflow.started) without reading a large file.
function firstEvent(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const chunks = [];
    while (true) {
      const buf = Buffer.allocUnsafe(64 * 1024);
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (!n) break;
      const bytes = buf.subarray(0, n);
      const end = bytes.indexOf(10);
      chunks.push(end < 0 ? bytes : bytes.subarray(0, end));
      if (end >= 0) break;
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch { return null; } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

const TOKEN_KEYS = ['input', 'output', 'cache_read', 'cache_write', 'reasoning'];
function sumTokens(sessions) {
  const t = { input: 0, output: 0, cache_read: 0, cache_write: 0, reasoning: 0 };
  for (const s of sessions) for (const k of TOKEN_KEYS) t[k] += s.tokens?.[k] || 0;
  return { ...t, total: t.input + t.output + t.cache_read + t.cache_write };
}

const firstText = (inputs) => {
  const v = inputs?.task ?? Object.values(inputs || {}).find((x) => typeof x === 'string' && x.length > 20 && !/[\\/]/.test(x.slice(0, 3)));
  return typeof v === 'string' ? v : null;
};

// The issues recorded in an upgraded workflow.started / summary.json; null when there are none.
const issuesOf = (rec) => (rec?.issues?.length ? rec.issues : null);

// #396: { tested: 'not green' when the run went on without a green suite ('no tests', #71: the project has none), testedFailures: [{ step,
// test, file, class, class_reason }] of the red suite steps } (null: tested green, or no suite)
const testedOf = (summary) => ({ tested: summary?.tested || null, testedFailures: summary?.tested_failures || null });
// How the run stopped: #368 a paused run's { step, next, at } (where Resume continues; null: not paused),
// #548 a partial run's tasks not done (its roadmap item keeps them; null: none)
const endOf = (summary) => ({
  paused: summary?.status === 'paused' ? summary.paused || null : null,
  missingTasks: summary?.status === 'partial' ? summary.missing_tasks || null : null,
});

// A run without summary.json (#112): "running" while its owner (runs/<id>/owner.json, packages/engine/domains/run/run-owner.js)
// is alive, in this process or another one; "interrupted" only once the owner is gone.
function liveStatus(dir) {
  const owner = readOwner(dir);
  if (!ownerAlive(owner)) return { status: 'interrupted', elsewhere: null };
  return { status: 'running', elsewhere: owner.pid === process.pid ? null : { pid: owner.pid, host: owner.host } };
}

// What only a run without an end has (null both once it finished): prMonitor, the PR monitor's last
// card (#809, null: never read); runningElsewhere, the { pid, host } of another live app process
// that runs it (#112).
function unfinishedOf(dir, summary) {
  if (summary) return { prMonitor: null, runningElsewhere: null };
  return { prMonitor: fromEvents(path.join(dir, 'events.jsonl')).prMonitor, runningElsewhere: liveStatus(dir).elsewhere };
}

/** One run folder → RunInfo base (sessions as engine snapshots), or null if it is not a run. */
function readRun(runsDir, runId) {
  const dir = path.join(runsDir, runId);
  const first = firstEvent(path.join(dir, 'events.jsonl'));
  // in the current shape (#350): an older summary is upgraded with its events; null: not finished
  const started = first && upgradeRunRecord({ events: [first] }).events[0];
  const summary = readRunSummary(dir);
  if (!summary && started?.type !== 'workflow.started') return null;

  let sessions;
  let status;
  let finishedAt = null;
  let error = null;
  let progress;
  if (summary) {
    sessions = summary.sessions;
    status = summary.status;
    finishedAt = summary.finished_at;
    // runs recorded before summary.progress existed
    progress = summary.progress || fromEvents(path.join(dir, 'events.jsonl')).progress;
  } else {
    ({ sessions, progress } = fromEvents(path.join(dir, 'events.jsonl')));
    status = liveStatus(dir).status;
  }
  if (summary && summary.status !== 'success') error = fromEvents(path.join(dir, 'events.jsonl')).error ?? null;
  // what a `merge: local` put on the local base (summaries before local_merge: from the events)
  const localMerge = summary && summary.local_merge !== undefined ? summary.local_merge
    : summary?.status === 'success' && summary.worktree?.repo ? fromEvents(path.join(dir, 'events.jsonl')).localMerge : null;
  const recorded = runCost(sessions, null);
  const inputs = summary?.inputs || started?.inputs || {};
  const startedAt = summary?.started_at || started?.ts || null;
  const issues = issuesOf(summary) || issuesOf(started);
  const task = firstText(inputs);
  const resumedFrom = started?.resumed_from?.run_id || null;
  const childRuns = summary ? summary.child_runs : fromEvents(path.join(dir, 'events.jsonl')).childRuns;
  const { title, customTitle } = runTitle(runsDir, runId, { issues, task });
  return {
    runId,
    workflow: summary?.workflow || started?.workflow || null,
    version: started?.version || null,
    file: started?.file || null,
    status,
    mock: !!(summary?.mock ?? started?.mock),
    breaking: runIsBreaking(summary, inputs, issues),
    contract: runContract(summary, started),
    startedAt,
    finishedAt,
    durationMs: summary?.duration_ms ?? (startedAt ? Date.now() - Date.parse(startedAt) : 0),
    // of durationMs, the time spent waiting for the owner at human gates (not agent time)
    gateWaitMs: summary?.timing?.gate_wait_ms || 0,
    // #72: what was recorded (the index keeps it); the lists add what settings.prices price (run-lists.js)
    costUsd: recorded.usd,
    costApprox: recorded.approx,
    // #117: no session has a cost (a Codex run on a ChatGPT account), or the total misses one
    costUnknown: recorded.unknown,
    costPartial: recorded.partial,
    tokens: sumTokens(sessions),
    projectId: summary?.project_id || started?.project_id || null,
    // the issues the run implements (Backlog); runs recorded before groups have one `issue`
    issues,
    task,
    // what the lists show instead of the workflow name (#84): the owner's title (meta.json, or the
    // resumed run's), else the issue or the task's first line; customTitle: null when none is set
    title,
    customTitle,
    resumedFrom,
    // { number, url } of the PR the run (or the run it resumes) opened; the state is added by the service
    pr: runPr(runsDir, runId),
    localMerge,
    // where the owner saved the run's document to its issue ([{ number, url, mode, at, platform, commentUrl? }], #103)
    issueSaves: readIssueSaves(dir),
    // what happens with its result when it finishes, and the run whose chain started it (#134)
    chain: chainOf(dir, summary, started),
    // the declared outputs it finished with (#134), null before it finished or without a contract
    outputs: summary?.outputs || null,
    // #203: [{ input, label, value, value_label, source: 'workflow default' | 'chosen for this run' }]
    // of the development workflows' unit_tests / e2e_tests (null: a workflow without them)
    testsPlan: summary?.tests_plan || started?.tests_plan || null,
    ...testedOf(summary),
    // `type: workflow` steps (#174): { run_id, workflow, step_id, index?, depth } of the run that started
    // this one, and [{ run_id, step_id, index?, workflow, status, cost_usd }] of the runs this one started (null: none)
    parentRun: summary?.parent_run || started?.parent_run || null,
    childRuns: childRuns?.length ? childRuns : null,
    ...endOf(summary),
    // what those child runs cost (#175, their own children included; not in costUsd), 0 without any
    childrenCostUsd: summary?.children_cost_usd ?? (childRuns || []).reduce((a, c) => a + (+c.cost_usd || 0), 0),
    childrenCostApprox: (childRuns || []).some((c) => c.cost_approx),
    recovery: fromEvents(path.join(dir, 'events.jsonl')).recovery,
    error,
    ...unfinishedOf(dir, summary),
    inputs,
    runDir: dir,
    sessions,
    // null: recorded before groups existed (the workflow file may have them now)
    groups: summary?.groups || started?.groups || null,
    // agent key → name (workflow.started, #245: the YAML's display; the Agents menu's own names win)
    agentNames: (started?.display?.agents || started?.agent_names) ? { ...started?.display?.agents, ...started?.agent_names } : null,
    // step id → name (#245, workflow.started display.steps); runs from before it have none
    stepNames: started?.display?.steps || null,
    progress,
  };
}

// ---- the run index (packages/engine/domains/workspace/store.js, #76) ---------------------------------------------------------
// With the service's index open, a listing reads each run from its row and only stats its files:
// a run whose files changed since it was indexed (signature below), or that has no row, is read
// again and its row replaced; rows of deleted folders go. The files stay the source of truth.
const SIG_FILES = ['events.jsonl', 'summary.json', 'meta.json', 'issue-saves.json', 'chain.json'];
// how a row is read: a new reading (#233: corrected past costs; #350: the upgraded run record, its
// summary indexed upgraded; #72: the cost of unknown models) reads every run again once
const READ_VERSION = 'unknown-cost';
function runSignature(dir) {
  return `${SIG_FILES.map((f) => {
    try { const st = fs.statSync(path.join(dir, f)); return `${st.mtimeMs}:${st.size}`; } catch { return '-'; }
  }).join('|')}|${READ_VERSION}`;
}

// summary.json as the index keeps it (Usage, Analytics): in the current shape (#350)
const indexedSummary = (dir) => { const s = readRunSummary(dir); return s ? JSON.stringify(s) : null; };

// Reads one run folder into the index; returns its RunInfo (null when it is not a run).
const readAt = new Map(); // run id → when indexRunIn last read it
function indexRunIn(store, runsDir, runId) {
  const dir = path.join(runsDir, runId);
  const sig = runSignature(dir);
  const info = readRun(runsDir, runId);
  if (info) store.putRun(info, sig, indexedSummary(dir));
  readAt.set(runId, Date.now());
  return info;
}

// A run without an end keeps aging while its files stay the same, and its owner's heartbeat
// decides between running (elsewhere) and interrupted (#112).
function listedRow(runsDir, id, info) {
  if (info.finishedAt || !info.startedAt || !['interrupted', 'running'].includes(info.status)) return info;
  const live = liveStatus(path.join(runsDir, id));
  return { ...info, status: live.status, runningElsewhere: live.elsewhere, durationMs: Date.now() - Date.parse(info.startedAt) };
}

// A run this process runs (`live`) whose events.jsonl alone changed keeps its row for LIVE_REREAD_MS
// (#200): reading it again parses its whole events.jsonl, and the service lays the engine's live
// state (status, steps, sessions, cost) over the row anyway; workflow.finished indexes it again.
const LIVE_REREAD_MS = 20000;
const onlyEventsChanged = (a, b) => String(a).split('|').slice(1).join('|') === String(b).split('|').slice(1).join('|');

// A row read by an older READ_VERSION from the same files (#389): the listings serve it as it is and
// rebuildIndexAsync reads it again in the background, instead of reading every run at start.
const filesOf = (sig) => String(sig).replace(/\|[^|]*$/, '');
const olderReading = (rowSig, sig) => rowSig !== sig && filesOf(rowSig) === filesOf(sig);

// The row of a run when it is current (or a live run's recent one), else null: the run is read again.
function currentRow(runsDir, id, row, sig, live) {
  if (!row?.info) return null;
  if (row.sig === sig || olderReading(row.sig, sig)) return listedRow(runsDir, id, row.info);
  if (live?.has(id) && onlyEventsChanged(row.sig, sig) && Date.now() - (readAt.get(id) || 0) < LIVE_REREAD_MS) return listedRow(runsDir, id, row.info);
  return null;
}

const statSignature = async (dir) => `${(await Promise.all(SIG_FILES.map((f) => fs.promises.stat(path.join(dir, f))
  .then((st) => `${st.mtimeMs}:${st.size}`, () => '-')))).join('|')}|${READ_VERSION}`;
const LIST_BATCH = 64;
const nextTick = () => new Promise((resolve) => setImmediate(resolve));

/**
 * listRuns without blocking the process (#200), newest first: the folders' signatures are read with
 * async stats and their rows with them, LIST_BATCH at a time (#983: all the rows at once held the thread
 * for 40 ms with 2,000 runs), and a run read again (changed, or not indexed yet) lets other work in after it.
 * `live`: ids of the runs this process runs (see LIVE_REREAD_MS).
 */
async function listRunsAsync(runsDir, { live } = {}) {
  let ids = [];
  try { ids = await fs.promises.readdir(runsDir); } catch { return []; }
  const store = storeFor(runsDir);
  const known = store ? store.runIds() : new Set();
  const list = [];
  for (let i = 0; i < ids.length; i += LIST_BATCH) {
    const batch = ids.slice(i, i + LIST_BATCH);
    const sigs = await Promise.all(batch.map((id) => statSignature(path.join(runsDir, id))));
    for (const [n, id] of batch.entries()) {
      const row = currentRow(runsDir, id, storeFor(runsDir)?.runEntry(id), sigs[n], live);
      if (row) { list.push(row); continue; }
      await warmRun(runsDir, id);
      const s = storeFor(runsDir); // the workspace may have changed meanwhile
      list.push(s ? indexRunIn(s, runsDir, id) : readRun(runsDir, id));
      await nextTick();
    }
  }
  if (store && storeFor(runsDir) === store) {
    const present = new Set(ids);
    const gone = [...known].filter((id) => !present.has(id));
    if (gone.length) store.deleteRuns(gone);
  }
  return withResumedBy(list.filter(Boolean).sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt))));
}

// #384: the run that resumed a run (the latest whose workflow.started resumed_from names it) and its
// status, as `resumedBy: { runId, status }`. Derived at listing time from the resumed runs' own
// resumedFrom, never cached in a row: a run's files do not change when a later run resumes it.
const resumeLink = (r) => ({ runId: r.runId, status: r.status });
function withResumedBy(list) {
  const latest = new Map(); // resumed run id → the latest run that resumed it
  for (const r of list) {
    const prev = r.resumedFrom && latest.get(r.resumedFrom);
    if (r.resumedFrom && (!prev || String(r.startedAt) > String(prev.startedAt))) latest.set(r.resumedFrom, r);
  }
  if (!latest.size) return list;
  return list.map((r) => (latest.has(r.runId) ? { ...r, resumedBy: resumeLink(latest.get(r.runId)) } : r));
}

// #789: a paused run that a later run resumed records it once that run started: the event
// `workflow.resumed` { resumed_by: { run_id, at } } at the end of its events.jsonl and the same
// `resumed_by` in its summary.json, whose status turns from `paused` to `resumed` (continued, no longer
// waiting for the person). Returns the event written, null for any other run: a failed or interrupted
// one keeps its files as they are (#799: the run resumed from is only read), its resumer derived as
// it is listed (#384 resumedBy).
function markResumed(runsDir, runId, byRunId, at = new Date().toISOString()) {
  const dir = path.join(runsDir, path.basename(String(runId)));
  const file = path.join(dir, 'summary.json');
  let summary;
  try { summary = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  if (summary?.status !== 'paused') return null;
  const resumedBy = { run_id: String(byRunId), at };
  const next = { ...summary, status: 'resumed', resumed_by: resumedBy };
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(next, null, 2));
  fs.renameSync(`${file}.tmp`, file);
  const event = { ts: at, run_id: path.basename(dir), type: 'workflow.resumed', resumed_by: resumedBy };
  fs.appendFileSync(path.join(dir, 'events.jsonl'), `${JSON.stringify(event)}\n`);
  return event;
}

function findOne(runsDir, id, live) {
  const store = storeFor(runsDir);
  const row = currentRow(runsDir, id, store?.runEntry(id), runSignature(path.join(runsDir, id)), live);
  if (row) return row;
  return store ? indexRunIn(store, runsDir, id) : readRun(runsDir, id);
}

// The id of the run that resumed `info` (the index's resumed_from column). A run that could have been
// resumed and has no resumer indexed first indexes the folders newer than it that the index does not
// have yet (run ids start with their start time; a resume starts after the run it resumes), at most
// once every 2 s per runs folder while no folder was added to it: a roadmap draw asks it for each
// failed item.
const RESUMED_DONE = new Set(['pending', 'running', 'success']);
const FRESH_SCAN_MS = 2000;
const freshScans = new Map(); // runs folder → { at, mtimeMs } of its last comparison with the index
function resumerOf(store, runsDir, info) {
  const found = store.runResumedBy(info.runId);
  if (found || RESUMED_DONE.has(info.status)) return found;
  let mtimeMs = 0;
  try { mtimeMs = fs.statSync(runsDir).mtimeMs; } catch { return null; }
  const last = freshScans.get(runsDir);
  if (last && last.mtimeMs === mtimeMs && Date.now() - last.at < FRESH_SCAN_MS) return null;
  freshScans.set(runsDir, { at: Date.now(), mtimeMs });
  let names = [];
  try { names = fs.readdirSync(runsDir); } catch { return null; }
  const indexed = store.runIds();
  const fresh = names.filter((n) => n > info.runId && !indexed.has(n));
  for (const n of fresh) indexRunIn(store, runsDir, n);
  return fresh.length ? store.runResumedBy(info.runId) : null;
}

/**
 * One run as the lists show it (its index row when current, else read from its folder), null: not a
 * run. With the index open it also carries `resumedBy` (#384), from the index's resumed_from column.
 */
function findRun(runsDir, runId, { live } = {}) {
  const id = path.basename(String(runId || ''));
  if (!id || id === '.' || id === '..') return null;
  const info = findOne(runsDir, id, live);
  const store = info && storeFor(runsDir);
  const by = store && resumerOf(store, runsDir, info);
  const resumer = by && findOne(runsDir, by, live);
  return resumer ? { ...info, resumedBy: resumeLink(resumer) } : info;
}

/** Re-reads one run into the index (the service calls it as the run's events are written). */
function indexRun(runsDir, runId) {
  const store = storeFor(runsDir);
  return store ? indexRunIn(store, runsDir, path.basename(String(runId))) : readRun(runsDir, runId);
}

/** Empties the runs cache and rebuilds it from runs/ (Settings › Rebuild index); returns the count. */
function rebuildIndex(runsDir) {
  const store = storeFor(runsDir);
  if (!store) return 0;
  store.clearRuns();
  return listRuns(runsDir).length;
}

/**
 * Brings the index up to date without blocking the process (#389): the runs read by an older
 * READ_VERSION, changed or not indexed yet are read again one at a time, letting other work in after
 * each. Resolves to how many runs it read again. The service starts it once the workspace is open,
 * with `pauseMs` between two runs: the reads the screens ask for meanwhile go first.
 */
async function rebuildIndexAsync(runsDir, { pauseMs = 0 } = {}) {
  const pause = () => (pauseMs > 0 ? new Promise((resolve) => setTimeout(resolve, pauseMs)) : nextTick());
  const store = storeFor(runsDir);
  if (!store) return 0;
  let ids = [];
  try { ids = await fs.promises.readdir(runsDir); } catch { return 0; }
  let count = 0;
  for (const id of ids) {
    if (storeFor(runsDir) !== store) return count; // the workspace was closed or changed meanwhile
    const sig = await statSignature(path.join(runsDir, id));
    if (storeFor(runsDir) !== store) return count;
    const row = store.runEntry(id);
    if (row?.info && row.sig === sig) continue;
    await warmRun(runsDir, id);
    if (storeFor(runsDir) !== store) return count;
    if (indexRunIn(store, runsDir, id)) count++;
    await pause();
  }
  if (storeFor(runsDir) !== store) return count;
  const present = new Set(ids);
  const gone = [...store.runIds()].filter((id) => !present.has(id) && !fs.existsSync(path.join(runsDir, id)));
  if (gone.length) store.deleteRuns(gone);
  return count;
}

// #975: one answer that lists the runs more than once reads them once (engine/read-once.js), each asker its own array
/** @type {(runsDir: string) => any} */
const listRuns = (runsDir) => [...once(`runs of ${runsDir}`, () => listRunsNow(runsDir))];
function listRunsNow(runsDir) {
  let ids = [];
  try { ids = fs.readdirSync(runsDir); } catch { return []; }
  const store = storeFor(runsDir);
  let list;
  if (!store) list = ids.map((id) => readRun(runsDir, id));
  else {
    const rows = store.runEntries();
    list = store.transaction(() => ids.map((id) => {
      const row = rows.get(id);
      const sig = runSignature(path.join(runsDir, id));
      if (!row?.info || (row.sig !== sig && !olderReading(row.sig, sig))) return indexRunIn(store, runsDir, id);
      return listedRow(runsDir, id, row.info);
    }));
    const present = new Set(ids);
    const gone = [...rows.keys()].filter((id) => !present.has(id));
    if (gone.length) store.deleteRuns(gone);
  }
  return withResumedBy(list.filter(Boolean).sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt))));
}

/** summary.json of every finished run (`mock: false`: real runs only), from the index when it is open. */
function runSummaries(runsDir, { mock } = {}) {
  const store = storeFor(runsDir);
  if (!store) return null;
  listRuns(runsDir); // brings the index up to date (stats only for unchanged runs)
  return store.runSummaries({ mock });
}

const normPath = (p) => pathKey(String(p));

/**
 * Runs of a project: recorded with its id, or (older runs) whose folder inputs (repo_path,
 * project_path…) point at the project's folder or at a folder it used before.
 */
function runsForProject(runs, project) {
  const folders = new Set([project.folder, ...(project.previousFolders || [])].filter(Boolean).map(normPath));
  return runs.filter((r) => (r.projectId ? r.projectId === project.id
    : Object.values(r.inputs || {}).some((v) => typeof v === 'string' && /[\\/]/.test(v) && folders.has(normPath(v)))));
}

/** The project a run belongs to (same rules as runsForProject), or null. */
function projectOf(run, projectList) {
  return run.projectId ? projectList.find((p) => p.id === run.projectId) || null
    : projectList.find((p) => runsForProject([run], p).length) || null;
}

// ---------------------------------------------------------------------------
// Artifacts: files a run produced. Those written by the engine (`save_as`, `file.saved`
// events, possibly outside the run folder, e.g. docs/arena in the project) plus any other file
// in the run folder, except the run's own logs and its scratch workspace (#201). The lists and the Artifacts screen read them from
// the cached, asynchronous index of packages/engine/domains/run/run-artifacts.js (#200); runArtifacts reads one run at once.
// ---------------------------------------------------------------------------

/**
 * Files produced by a run, read now (sync): [{ path, name, rel, location, kind, category, size, mtime,
 * step, agent, exists }], the run's result.md first, without internal files (#225).
 */
function runArtifacts(runDir) {
  const byPath = new Map();
  const add = (file, step, agent, event) => {
    let st = null;
    try { st = fs.statSync(file); } catch { /* deleted since */ }
    byPath.set(normPath(file), artifactEntry(runDir, file, st, step, agent, event));
  };
  for (const ev of readEvents(path.join(runDir, 'events.jsonl'))) {
    if ((ev.type === 'file.saved' || ev.type === 'handoff.saved') && ev.path) add(ev.path, ev.step_id, ev.agent, ev.type);
  }
  for (const rel of walkFiles(runDir)) {
    const file = path.join(runDir, rel);
    if (!byPath.has(normPath(file))) add(file, null, null, null);
  }
  return listed([...byPath.values()]);
}

/** The run's scratch workspace (#201), for the Run screen: { dir, files, bytes }, or null when there is none. */
function runScratch(runDir) {
  const dir = path.join(runDir, 'scratch');
  if (!fs.existsSync(dir)) return null;
  let files = 0;
  let bytes = 0;
  const walk = (d) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) {
        files++;
        try { bytes += fs.statSync(p).size; } catch { /* deleted since */ }
      }
    }
  };
  walk(dir);
  return { dir, files, bytes };
}

// A run's events without the streamed CLI output (session.stream), which is most of the file:
// enough to replay the run (e.g. the Write & Review chat of a past run).
// `activity: true` (the run chat) keeps what the agents did, compacted: thinking merged into one
// event per turn and truncated, tool calls with a short input, failed tool results as a flag.
// Streamed answer text, stderr, raw CLI events and usage are still dropped (the answer arrives
// whole in session.message_received).
const ACTIVITY_TEXT = 4000;
const ACTIVITY_INPUT = 600;
const cut = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);
function runEvents(runDir, { activity = false, raw = false, strict = false } = {}) {
  if (!raw && !activity) {
    // #975: read once, then what the log grew
    try { return lightEvents(runDir).filter((e) => e.type !== 'session.stream'); } catch (e) {
      if (strict) throw e;
      return [];
    }
  }
  const events = readEvents(path.join(runDir, 'events.jsonl'), strict);
  return raw ? events : activityOf(events);
}

/** runEvents of a log of any size without holding the thread (#975): the run chat's, read in slices. */
async function runEventsAsync(runDir, { activity = false } = {}) {
  const file = path.join(runDir, 'events.jsonl');
  if (!activity) { await light.warm(file); return runEvents(runDir); }
  const events = [];
  await eachEvent(file, (e) => { events.push(e); }).catch(() => {});
  return activityOf(events);
}

function activityOf(events) {
  const out = [];
  let thinking = null; // the thinking event being merged, while the same turn keeps thinking
  for (const e of events) {
    if (e.type !== 'session.stream') { out.push(e); continue; }
    const item = e.item || {};
    const same = thinking && thinking.session_id === e.session_id && thinking.turn === e.turn;
    if (item.kind === 'thinking' && item.text) {
      if (same && thinking === out.at(-1)) { thinking.item.text = cut(thinking.item.text + item.text, ACTIVITY_TEXT); continue; }
      thinking = { ...e, item: { kind: 'thinking', text: cut(String(item.text), ACTIVITY_TEXT) } };
      out.push(thinking);
    } else if (item.kind === 'tool_call' && ['Agent', 'Task'].includes(item.name) && item.input && typeof item.input === 'object') {
      // a sub-agent call keeps its type and description (the run chat shows them), not its long prompt
      const { subagent_type, description } = item.input;
      out.push({ ...e, item: { kind: 'tool_call', name: item.name, input: { subagent_type, description: cut(String(description || ''), ACTIVITY_INPUT) } } });
    } else if (item.kind === 'tool_call') {
      const input = typeof item.input === 'string' ? item.input : JSON.stringify(item.input ?? '');
      out.push({ ...e, item: { kind: 'tool_call', name: item.name, input: cut(input, ACTIVITY_INPUT) } });
    } else if (item.kind === 'tool_result' && item.is_error) {
      out.push({ ...e, item: { kind: 'tool_result', is_error: true } });
    }
  }
  return out;
}

module.exports = {
  findRun,
  firstEvent,
  indexRun,
  kindOf,
  listRuns,
  listRunsAsync,
  markResumed,
  projectOf,
  readChain,
  readRun,
  rebuildIndex,
  rebuildIndexAsync,
  runArtifacts,
  runEvents,
  runEventsAsync,
  runPr,
  runScratch,
  runsForProject,
  runSummaries,
  runTitle,
  warmRun,
  writeChain,
};
