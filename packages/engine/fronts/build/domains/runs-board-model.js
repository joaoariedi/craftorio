// @ts-check
// The Runs board's model (LAB screen Workflows › Runs v2, fronts/build/views/workflows/workflows-runs.js): pure, no
// file or process access. The service area (../areas/runs-board.js) reads the runs and hands them
// here; the same code answers runs:board (the whole screen) and runs:board-detail (one run).
//
// board({ runs, now, tz, query, workflowOf, roadmapOf }) → the snapshot workflows-runs-data.js documents:
// - runs: the recorded runs (packages/engine/domains/run/runs.js readRun) with what this process adds:
//   status ('running' while live), progress (the live trail), usd (runCost with Settings › prices),
//   gates (the open human gates: [{ step_id, requested_at }]), creditsSince (it waits for credits since then, or
//   null) and pr ({ number, url, state }).
// - workflowOf(run) → { steps, groups, inputs, metadata } (the workflow as installed, {} when missing);
//   roadmapOf(runId) → { stage (1-based), name } of the roadmap item the run belongs to, or null.
// - query: { status: all|running|waiting|success|failed, workflow (file)|all, origin:
//   all|manual|roadmap|pipeline|child, period: 24h|7d|30d|all, q, showSim, days: [day keys to list in full] }.
//   #741: 'all' leaves out the document runs (write-doc); their entry of `workflows` carries document: true.
// - a run may carry project ({ id, name }, the search matches its name) and retryOf (the roadmap item's run before it):
//   the rows show the run lists' title, badges and project (run-list.js), so the old list's tests and links keep working.
// #821: a run needs you when it waits at a gate, is paused, waits for credits, or failed in the last 24 h and nobody
// resumed it (needOf). The summary's `waiting`, `attention` and the waiting chip all read that one list (c.needs); a
// failed run counts under its own chip too.
// #820: a run's tokens are SessionCost.tokenTotal's, the Run screen's; Spent today reads the real runs only.
// Every station comes from RunProgress.pipeline, the Roadmap's own columns: one per group of the
// workflow, one per step in no group, the human gates the run met.
// detail({ run, workflow, now, roadmapOf }) → the selected run: its stations with who worked there,
// time and cost, the failure on the station that failed.

/** @typedef {{ runs?: any[], now?: number, tz?: string | null, query?: any, workflowOf?: (r: any) => any, roadmapOf?: (id: string) => any }} BoardOpts */

const DocModel = require('@craftorio/shared/doc-model');
const RunProgress = require('@craftorio/shared/run-progress-model');
const { tokenTotal } = require('@craftorio/shared/session-cost');
const TimeZone = require('@craftorio/shared/time-zone');

const DAY_MS = 864e5;
const PERIOD_DAYS = { '24h': 1, '7d': 7, '30d': 30, all: null }; // all: every run (a deep link to an older run)
const FAILED = new Set(['failed', 'cancelled', 'interrupted']);
const LIVE = new Set(['running', 'pending']);
// RunProgress station states → the board's: one that does not apply (na) counts as not run; one never reached
// (todo, a mode's gate, sent back to) is pending; the others keep RunProgress's name
const NOT_REACHED = new Set(['todo', 'gate', 'back']);
const boardState = (s) => (s === 'na' ? 'skipped' : NOT_REACHED.has(s) || !s ? 'pending' : s);
const MIN_SAMPLES = 3; // finished successful runs of a workflow before its median duration is the usual time
const HISTORY = 30;
const PAGE = 30; // the finished runs listed in full before the older days fold into their totals (the run lists' page) // the latest successful runs of a workflow read for its usual times

// ---- one run -------------------------------------------------------------------------------------
const ms = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? t : null; };
const isLive = (r) => LIVE.has(r.status);
const lastStep = (r) => (r.progress || []).at(-1) || null;
// waiting at a human gate: an open gate this process holds, else the trail's last step (a run another process owns)
const isWaiting = (r) => isLive(r) && ((r.gates || []).length > 0 || lastStep(r)?.status === 'waiting');
const waitsCredits = (r) => isLive(r) && !isWaiting(r) && !!r.creditsSince;
function gatesOf(r) {
  if ((r.gates || []).length) return r.gates;
  const last = lastStep(r);
  return isWaiting(r) && last ? [{ step_id: last.step, requested_at: last.ts || null }] : [];
}
const keyOf = (r) => r.file || r.workflow || '';
// a workflow's name as the run lists show it: its file without .yaml (the hero variants share metadata.name)
const nameOf = (r) => String(r.file || r.workflow || '').replace(/\.ya?ml$/i, '');
// #741: a document run (the Documents screen's write-doc, of an item), listed apart from the code runs; a write-doc
// run without an item (a docs issue from the Backlog) is listed like any run
const isDocRun = (r) => DocModel.isDocItemRun(r);
const usdOf = (r) => r.usd ?? r.costUsd ?? 0;
// #117: no session has a cost (a Codex run on a ChatGPT account): never a $0.00
const unknownCost = (r) => !!r.costUnknown && !usdOf(r);
const startMs = (r) => ms(r.startedAt) ?? 0;
const endMs = (r) => ms(r.finishedAt) ?? startMs(r);
const ended = (r) => r.status === 'success' || FAILED.has(r.status);
function sinceMinutes(iso, now) {
  const at = ms(iso);
  return at ? Math.max(0, Math.round((now - at) / 60000)) : null;
}

/** The status chip a run counts under: running | waiting | success | failed (cancelled and interrupted count as failed, as the run lists'). */
function chipOf(r) {
  if (isWaiting(r) || waitsCredits(r) || r.status === 'paused') return 'waiting'; // #368: a paused run waits for the owner's Resume
  if (isLive(r)) return 'running';
  if (r.status === 'success') return 'success';
  return FAILED.has(r.status) ? 'failed' : r.status;
}
/** Where a run came from: roadmap (an item of a stage), child (a `type: workflow` step), pipeline (another run's chain started it), manual. */
function originOf(r, roadmapOf) {
  const item = roadmapOf?.(r.runId);
  if (item) return { kind: 'roadmap', stage: item.stage, name: item.name || null };
  if (r.parentRun?.run_id) return { kind: 'child', parent: r.parentRun.run_id };
  if (r.chain?.from) return { kind: 'pipeline', from: r.chain.from.run_id || r.chain.from };
  return { kind: 'manual' };
}
// The end of a run's trail: its last step's start plus its duration (an interrupted run has no finishedAt).
function trailEnd(r) {
  return (r.progress || []).reduce((m, e) => Math.max(m, (ms(e.ts) ?? 0) + (+e.durationMs || 0)), 0) || null;
}
/** The time agents worked: the run's duration without the wait at human gates. A live run runs until now;
 * a finished one has its recorded duration; an interrupted one (no finishedAt) ends with its trail. */
function workMs(r, now) {
  const start = ms(r.startedAt);
  let total = r.durationMs || 0;
  if (isLive(r) && start != null) total = now - start;
  else if (!r.finishedAt && start != null) total = Math.max(0, (trailEnd(r) ?? start) - start);
  return Math.max(0, total - (r.gateWaitMs || 0));
}
function median(list) {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
const avg = (/** @type {number[]} */ list) => list.reduce((a, b) => a + b, 0) / (list.length || 1);

const agentView = (a) => ({ agent: a.agent, human: !!a.human, provider: a.provider || null, model: a.model || null, usd: +a.cost || 0, durationMs: +a.durationMs || 0 });
/** A run's stations, the Roadmap's columns, with what the run did at each. */
function stationsOf(r, wf = {}) {
  const steps = wf.steps?.length ? wf.steps : [...new Map((r.progress || []).map((e) => [e.step, { id: e.step, type: e.type }])).values()];
  if (!steps.length) return [];
  const groups = RunProgress.runGroups(r.groups, wf.groups); // #1011: the names it ran with
  const start = RunProgress.startStep({ steps, inputs: wf.inputs || {}, values: r.inputs || {} });
  const list = RunProgress.pipeline({ steps, groups, start, values: r.inputs || null, progress: r.progress || [], status: isLive(r) ? 'running' : r.status, merged: r.localMerge?.commit || null });
  const waiting = isWaiting(r);
  return list.map((st) => ({
    key: st.key,
    name: st.name,
    grouped: !!st.grouped,
    gate: !!st.gate,
    state: waiting && st.state === 'running' ? 'waiting' : boardState(st.state),
    round: st.round || 0,
    agents: (st.agents || []).map(agentView),
  }));
}
const roundsOf = (stations) => stations.reduce((m, st) => Math.max(m, st.round || 0), 0);

/** What a finished run left: its child runs' deliveries, its PR, a local merge. */
function resultOf(r, children) {
  if (children?.length) return { kind: 'children', delivered: children.filter((c) => c.status === 'success').length, total: children.length };
  if (r.pr?.number) {
    const state = String(r.pr.state || '').toLowerCase();
    return { kind: state === 'merged' ? 'pr_merged' : state === 'closed' ? 'pr_closed' : 'pr_open', pr: r.pr.number, url: r.pr.url || null };
  }
  if (r.localMerge) return { kind: 'merged_locally', commit: r.localMerge.commit || null };
  return { kind: 'none' };
}
const errorText = (e) => (typeof e === 'string' ? e : e?.message || e?.error || null);
/** Why a run failed, in one line: the red suite's tests, else the recorded error. */
function failureOf(r) {
  const tests = (r.testedFailures || []).map((f) => [f.class || f.file, f.test].filter(Boolean).join(' › ')).filter(Boolean);
  const message = errorText(r.error);
  if (!tests.length && !message) return null;
  return { step: r.error?.step || r.testedFailures?.[0]?.step || null, message: message ? String(message).slice(0, 300) : null, tests: tests.slice(0, 8), testCount: tests.length };
}
const issueText = (i) => (i && typeof i === 'object' ? `${i.local ? `L-${i.number}` : `#${i.number}`} ${i.title || ''}` : `#${i}`);
function matchesText(r, q) {
  if (!q) return true;
  const hay = [r.title, r.task, r.workflow, r.file, r.runId, r.project?.name, r.pr?.number ? `#${r.pr.number}` : '', ...(r.issues || []).map(issueText)];
  return hay.filter(Boolean).join('\n').toLowerCase().includes(q);
}

// ---- the board: one context, then a function per part of the screen ------------------------------
// #741: what the summary and Needs you read: under "all" never the document runs (the list leaves them out too)
const shownRuns = (c) => (c.q.workflow === 'all' ? c.visible.filter((r) => !isDocRun(r)) : c.visible);
const oldestFirst = (a, b) => (b.sinceMinutes || 0) - (a.sinceMinutes || 0);
// a failure of the last 24 h (whenever it started) nobody resumed; a child run only shows through its parent
function isOpenFailure(c, r) {
  if (!FAILED.has(r.status) || r.status === 'cancelled' || r.resumedBy?.runId) return false;
  if (r.parentRun?.run_id && c.visibleIds.has(r.parentRun.run_id)) return false;
  return endMs(r) >= c.now - DAY_MS && endMs(r) <= c.now;
}
/** #821: why a run needs you, once per run: { runId, title, reason, step, sinceMinutes }, or null. */
function needOf(c, r) {
  const need = (reason, since, step = null) => ({ runId: r.runId, title: r.title || r.workflow, reason, step, sinceMinutes: sinceMinutes(since, c.now) });
  if (isWaiting(r)) {
    const [gate] = [...gatesOf(r)].sort((a, b) => (ms(a.requested_at) ?? c.now) - (ms(b.requested_at) ?? c.now));
    return need('review', gate.requested_at, gate.step_id || null);
  }
  if (waitsCredits(r)) return need('credits', r.creditsSince);
  if (r.status === 'paused') return need('paused', r.paused?.at || r.finishedAt, r.paused?.step || null);
  if (!isOpenFailure(c, r)) return null;
  return need((r.testedFailures || []).length ? 'tests_failed' : 'failed', r.finishedAt || r.startedAt);
}
function periodStart(q, now, tz) {
  if (q.period === 'all' || String(q.q || '').trim()) return -Infinity; // a search looks at every run, as the run lists' did
  if (q.period === '24h') return now - DAY_MS;
  return TimeZone.startOfDay(now - ((PERIOD_DAYS[q.period] || 1) - 1) * DAY_MS, tz);
}
function historyOf(visible) {
  const history = new Map();
  for (const r of visible) {
    if (r.status === 'success') (history.get(keyOf(r)) || history.set(keyOf(r), []).get(keyOf(r))).push(r);
  }
  return history;
}
/** @param {BoardOpts} opts */
function contextOf({ runs = [], now = Date.now(), tz = null, query = {}, workflowOf = () => ({}), roadmapOf = () => null }) {
  const given = Object.fromEntries(Object.entries(query || {}).filter(([, v]) => v != null));
  const q = { status: 'all', workflow: 'all', origin: 'all', period: 'all', q: '', showSim: false, days: [], open: null, ...given };
  const visible = runs.filter((r) => q.showSim || !r.mock);
  const from = periodStart(q, now, tz);
  const wfCache = new Map();
  const wfOf = (r) => {
    if (!wfCache.has(keyOf(r))) wfCache.set(keyOf(r), workflowOf(r) || {});
    return wfCache.get(keyOf(r));
  };
  const c = { q, now, tz, text: String(q.q || '').trim().toLowerCase(), hidden: runs.length - visible.length, visible, wfOf, roadmapOf, history: historyOf(visible) };
  c.inPeriod = (r) => isLive(r) || startMs(r) >= from;
  c.rows = new Map(visible.filter(c.inPeriod).map((r) => {
    const stations = stationsOf(r, wfOf(r));
    return [r.runId, { r, stations, chip: chipOf(r), origin: originOf(r, roadmapOf) }];
  }));
  c.childrenOf = new Map();
  for (const { r } of c.rows.values()) {
    const p = r.parentRun?.run_id;
    if (p && p !== r.runId && c.rows.has(p)) (c.childrenOf.get(p) || c.childrenOf.set(p, []).get(p)).push(r.runId);
  }
  c.isChild = (r) => !!(r.parentRun?.run_id && c.rows.has(r.parentRun.run_id));
  // #789: a paused run a listed run continued (status resumed) is that run's history, never a row of its own
  c.superseded = (r) => r.status === 'resumed' && !!(r.resumedBy?.runId && c.rows.has(r.resumedBy.runId));
  c.visibleIds = new Set(visible.map((r) => r.runId));
  c.needs = new Map(shownRuns(c).map((r) => [r.runId, needOf(c, r)]).filter(([, need]) => need));
  return c;
}
const pastOf = (c, r) => (c.history.get(keyOf(r)) || []).filter((x) => x.runId !== r.runId).slice(0, HISTORY);
/** The run's work time against its workflow's usual time (the median of its successful runs); within 5%: null. */
function deltaOf(c, r) {
  const past = pastOf(c, r);
  const usual = past.length >= MIN_SAMPLES ? median(past.map((x) => workMs(x, c.now))) : null;
  if (!usual) return null;
  const d = (workMs(r, c.now) - usual) / usual;
  return Math.abs(d) >= 0.05 ? Math.round(d * 100) : null;
}
/** What only a run in progress shows: its estimated progress (the Roadmap ring's), the station it is at, the gate it waits at. */
function liveOf(c, r, stations) {
  const p = RunProgress.estimateProgress({ steps: r.progress || [], path: (c.wfOf(r).steps || []).map((s) => s.id), typical: RunProgress.typicalStepTimes(pastOf(c, r)).times, status: 'running', startedAt: r.startedAt, now: c.now, keep: true });
  const at = stations.find((st) => st.state === 'running' || st.state === 'waiting');
  const gate = gatesOf(r)[0];
  const names = r.agentNames || {};
  return {
    progress: p.percent,
    leftMinutes: p.leftMs == null ? null : Math.round(p.leftMs / 60000),
    at: at ? { name: at.name, grouped: at.grouped, gate: at.gate, agents: at.agents.filter((a) => !a.human).map((a) => names[a.agent] || a.agent) } : null,
    gate: gate ? { step: gate.step_id, since: gate.requested_at || null } : null,
  };
}
// what the run lists draw in a row (run-list.js runListRow: the title, its badges, the project), read by the
// screen's rows so the old list's links and tests find the same title, status and badges
function listFields(r) {
  return {
    runId: r.runId,
    customTitle: r.customTitle || null,
    issues: r.issues || null,
    task: r.task || null,
    file: r.file || null,
    version: r.version || null,
    pr: r.pr?.number ? r.pr : null,
    project: r.project || null,
    current: !!r.current,
    runningElsewhere: r.runningElsewhere || null,
    retryOf: r.retryOf || null,
    chain: r.chain || null,
    durationMs: r.durationMs || 0,
    tokensDetail: r.tokens || null,
  };
}
function runView(c, id) {
  const { r, stations, chip, origin } = c.rows.get(id);
  const kids = (c.childrenOf.get(id) || []).map((k) => c.rows.get(k).r);
  /** @type {any} */
  const view = {
    id: r.runId,
    title: r.title || r.task || r.workflow || r.runId,
    status: isWaiting(r) ? 'waiting' : r.status, // a paused run keeps its own status (its chip is Waiting)
    chip,
    workflow: keyOf(r) || null,
    workflowName: nameOf(r) || null,
    origin,
    mock: !!r.mock,
    startedAt: r.startedAt || null,
    finishedAt: r.finishedAt || null,
    minutes: Math.round(workMs(r, c.now) / 60000),
    estimateDeltaPct: isLive(r) ? null : deltaOf(c, r),
    rounds: roundsOf(stations),
    usd: usdOf(r),
    usdApprox: !!r.costApprox,
    usdPartial: !!r.costPartial,
    usdUnknown: unknownCost(r),
    waitsCredits: waitsCredits(r),
    resumedBy: r.resumedBy?.runId ? { runId: r.resumedBy.runId, status: r.resumedBy.status || null } : null,
    tokens: tokenTotal(r.tokens),
    stations: stations.map(({ agents, ...st }) => st),
    ...listFields(r),
    result: resultOf(r, kids),
    failure: chip === 'failed' ? failureOf(r) : null,
  };
  if (kids.length) view.children = kids.map((k) => runView(c, k.runId));
  return isLive(r) ? Object.assign(view, liveOf(c, r, stations)) : view;
}

// #821: the chips a run is listed under: what it did, and Waiting when it needs you
const chipsOf = (c, row) => [...new Set([row.chip, ...(c.needs.has(row.r.runId) ? ['waiting'] : [])])];
function matches(c, row, { status = true } = {}) {
  const { q } = c;
  // #741: document runs (write-doc) only under their own "Documents" option, never mixed into "all"
  if (q.workflow === 'all' ? isDocRun(row.r) : keyOf(row.r) !== q.workflow) return false;
  if (q.origin !== 'all' && row.origin.kind !== q.origin) return false;
  if (status && q.status !== 'all' && !chipsOf(c, row).includes(q.status)) return false;
  return matchesText(row.r, c.text);
}
// a parent stays when one of its children matches the filters
const keep = (c, row) => matches(c, row) || (c.childrenOf.get(row.r.runId) || []).some((k) => matches(c, c.rows.get(k)));
const tops = (c) => [...c.rows.values()].filter((row) => !c.isChild(row.r) && !c.superseded(row.r) && keep(c, row));

/** The status chips: what the other filters keep, by chip. */
function countsOf(c) {
  const counts = { all: 0, running: 0, waiting: 0, success: 0, failed: 0 };
  for (const row of c.rows.values()) {
    if (c.superseded(row.r) || !matches(c, row, { status: false })) continue;
    counts.all += 1;
    for (const chip of chipsOf(c, row)) if (counts[chip] != null) counts[chip] += 1;
  }
  return counts;
}
/** In progress, one lane per workflow (the Roadmap's): its columns are every station of its runs, in order. A run that
 * recorded other stage names than the workflow's current ones (#1011) has its own lane, as on the Roadmap. */
function lanesOf(c) {
  const lanes = new Map();
  for (const row of tops(c).filter((x) => isLive(x.r))) {
    // the final group under one name whatever the run's ending (Merge or Open PR, #792): only the stage names split a lane
    const names = RunProgress.endingGroups(RunProgress.runGroups(row.r.groups, c.wfOf(row.r).groups), 'pr').map((g) => g.name);
    const key = [keyOf(row.r), ...names].join('|');
    if (!lanes.has(key)) lanes.set(key, { workflow: keyOf(row.r), name: nameOf(row.r), columns: [], runs: [] });
    const lane = lanes.get(key);
    for (const st of row.stations) if (!lane.columns.some((col) => col.key === st.key)) lane.columns.push({ key: st.key, name: st.name, grouped: st.grouped, gate: st.gate });
    lane.runs.push(runView(c, row.r.runId));
  }
  return [...lanes.values()];
}
function dayTotals(c, ids) {
  const all = ids.flatMap((id) => [id, ...(c.childrenOf.get(id) || [])]).map((id) => c.rows.get(id).r);
  return { runs: all.length, success: all.filter((r) => r.status === 'success').length, failed: all.filter((r) => FAILED.has(r.status)).length, usd: all.reduce((a, r) => a + usdOf(r), 0) };
}
// the day of the run a deep link opens (query.open; a child run: its parent's day), listed in full
function openDayOf(c) {
  let row = c.q.open ? c.rows.get(c.q.open) : null;
  if (row && c.isChild(row.r)) row = c.rows.get(row.r.parentRun.run_id);
  return row && !isLive(row.r) ? TimeZone.dayKey(ms(row.r.startedAt) ?? c.now, c.tz) : null;
}
/** Finished, by the owner's day, newest first; the first day and the asked ones listed in full, the others as totals. */
function daysOf(c) {
  const finished = tops(c).filter((x) => !isLive(x.r)).sort((a, b) => String(b.r.startedAt).localeCompare(String(a.r.startedAt)));
  const today = TimeZone.dayKey(c.now, c.tz);
  const yesterday = TimeZone.shiftDay(today, -1);
  /** @type {{ key: string, day: string, ids: string[] }[]} */
  const groups = [];
  for (const row of finished) {
    const key = TimeZone.dayKey(ms(row.r.startedAt) ?? c.now, c.tz);
    let g = groups[groups.length - 1];
    if (!g || g.key !== key) groups.push(g = { key, day: key === today ? 'today' : key === yesterday ? 'yesterday' : key, ids: [] });
    g.ids.push(row.r.runId);
  }
  const openKey = openDayOf(c);
  let listed = 0;
  return groups.map((g, i) => {
    const open = i === 0 || listed < PAGE || g.key === openKey || (c.q.days || []).includes(g.key);
    if (open) listed += g.ids.length;
    return { key: g.key, day: g.day, totals: dayTotals(c, g.ids), collapsed: !open, runs: open ? g.ids.map((id) => runView(c, id)) : [] };
  });
}
const endedBetween = (c, a, b) => shownRuns(c).filter((r) => !isLive(r) && endMs(r) >= a && endMs(r) < b);
function rateOf(list) {
  const n = list.filter(ended).length;
  return n ? Math.round((100 * list.filter((r) => r.status === 'success').length) / n) : null;
}
function waitingOf(c) {
  const [oldest] = [...c.needs.values()].sort(oldestFirst);
  return { count: c.needs.size, sinceMinutes: oldest ? oldest.sinceMinutes || 0 : null, step: oldest?.step || null, runId: oldest?.runId || null };
}
function spentOf(c) {
  const todays = c.visible.filter((r) => !r.mock && startMs(r) >= TimeZone.startOfDay(c.now, c.tz)); // #820: a simulated run spends nothing
  const usd = todays.reduce((a, r) => a + usdOf(r), 0);
  return { usd, tokens: todays.reduce((a, r) => a + tokenTotal(r.tokens), 0), perRunUsd: todays.length ? usd / todays.length : null, approx: todays.some((r) => r.costApprox) };
}
/** The summary strip: what runs now, what waits, the last 24 h against the 24 h before, today's spend, the period's averages. */
function summaryOf(c) {
  const live = shownRuns(c).filter(isLive);
  const last = endedBetween(c, c.now - DAY_MS, c.now + 1);
  const done = shownRuns(c).filter((r) => !isLive(r) && c.inPeriod(r) && ended(r));
  const rounds = done.map((r) => c.rows.get(r.runId)).filter(Boolean).map((x) => roundsOf(x.stations)).filter((n) => n > 0);
  const working = live.filter((r) => chipOf(r) === 'running');
  const agentsAt = (r) => c.rows.get(r.runId)?.stations.find((st) => st.state === 'running')?.agents.filter((a) => !a.human).length || 0;
  return {
    running: working.length,
    activeAgents: working.reduce((n, r) => n + Math.max(1, agentsAt(r)), 0),
    waiting: waitingOf(c),
    last24h: { success: last.filter((r) => r.status === 'success').length, failed: last.filter((r) => FAILED.has(r.status)).length, rate: rateOf(last), prevRate: rateOf(endedBetween(c, c.now - 2 * DAY_MS, c.now - DAY_MS)) },
    spent: spentOf(c),
    avgMinutes: done.length ? Math.round(avg(done.map((r) => workMs(r, c.now))) / 60000) : null,
    avgRounds: rounds.length ? Math.round(avg(rounds) * 10) / 10 : null,
  };
}
const ATTENTION_MAX = 6;
/** Needs you: who waits for an answer, a Resume or credits, oldest first, then the failures, newest first.
 * → { items (ATTENTION_MAX at most), total } */
function attentionOf(c) {
  const isFailure = (need) => need.reason === 'failed' || need.reason === 'tests_failed';
  const needs = [...c.needs.values()];
  const failures = needs.filter(isFailure).sort((x, y) => oldestFirst(y, x));
  const all = [...needs.filter((need) => !isFailure(need)).sort(oldestFirst), ...failures];
  return { items: all.slice(0, ATTENTION_MAX), total: all.length };
}
/** The workflow filter's options: every workflow a listed run ran, by name. */
function workflowsOf(c) {
  const names = new Map();
  for (const r of c.visible.filter((x) => keyOf(x))) {
    const cur = names.get(keyOf(r)) || { id: keyOf(r), name: nameOf(r), count: 0, ...(isDocRun(r) ? { document: true } : {}) };
    cur.count += 1;
    names.set(keyOf(r), cur);
  }
  return [...names.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

/** @param {BoardOpts} [opts] */
function board(opts = {}) {
  const c = contextOf(opts);
  return {
    source: 'engine',
    summary: summaryOf(c),
    attention: attentionOf(c), // { items, total }
    running: lanesOf(c),
    done: daysOf(c),
    counts: countsOf(c),
    workflows: workflowsOf(c),
    origins: ['manual', 'roadmap', 'pipeline', 'child'],
    hiddenSim: c.hidden,
    totalRuns: c.visible.length,
  };
}

// ---- the selected run ----------------------------------------------------------------------------
function timelineEntry(st, failure, names) {
  const worked = st.agents.length > 0;
  return {
    key: st.key,
    name: st.name,
    grouped: st.grouped,
    gate: st.gate,
    state: st.state,
    round: st.round,
    agents: st.agents.map((a) => ({ name: a.human ? null : names[a.agent] || a.agent, human: a.human, provider: a.provider, model: a.model })),
    minutes: worked ? Math.round(st.agents.reduce((n, a) => n + a.durationMs, 0) / 60000) : null,
    usd: worked ? st.agents.reduce((n, a) => n + a.usd, 0) : null,
    failure,
  };
}
/** The selected run: its stations with who worked there, how long and what it cost; the failure on the station that failed. */
/** @param {{ run?: any, workflow?: any, now?: number, roadmapOf?: (id: string) => any }} [opts] */
function detail({ run: r, workflow = {}, now = Date.now(), roadmapOf = () => null } = {}) {
  if (!r) return null;
  const stations = stationsOf(r, workflow).filter((st) => st.state !== 'skipped');
  const failure = FAILED.has(r.status) ? failureOf(r) : null;
  const failedAt = stations.find((st) => st.state === 'failed') || stations.find((st) => st.state === 'stopped');
  return {
    id: r.runId,
    title: r.title || r.task || r.workflow || r.runId,
    status: isWaiting(r) ? 'waiting' : r.status,
    live: isLive(r),
    workflowName: nameOf(r) || null,
    origin: originOf(r, roadmapOf),
    startedAt: r.startedAt || null,
    minutes: Math.round(workMs(r, now) / 60000),
    usd: usdOf(r),
    usdUnknown: unknownCost(r),
    tokens: tokenTotal(r.tokens),
    rounds: roundsOf(stations),
    pr: r.pr?.number ? { number: r.pr.number, url: r.pr.url || null, state: r.pr.state || null } : null,
    resumable: !isLive(r) && r.status !== 'success',
    // the run lists' progress strip (run-list.js runProgressStrip): the trail, the groups, the names
    runId: r.runId,
    runStatus: r.status,
    current: !!r.current,
    progress: r.progress || [],
    groups: RunProgress.runGroups(r.groups, workflow.groups),
    workflow: r.workflow || null,
    agentNames: r.agentNames || null,
    stepNames: r.stepNames || null,
    timeline: stations.map((st) => timelineEntry(st, st === failedAt ? failure : null, r.agentNames || {})),
    failure,
  };
}

module.exports = {
  board,
  chipOf,
  detail,
  originOf,
  PERIOD_DAYS,
  stationsOf,
};
