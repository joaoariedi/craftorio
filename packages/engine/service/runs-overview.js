// @ts-check
// #596: the runs' summary (channel runs:overview, pushed on runs:changed; its type: RunsOverview in
// packages/shared/types.js), built by areas/runs.js from its own state, for every project at once:
// - waiting: the runs in progress at an open human gate (openGates), with the gate's question and since when;
// - live: the other runs in progress, with the step they are in, in plain words (the workflow's display name, else
//   the step id without its underscores) and for how long they have been going;
//   A run in progress in another process (runs.js runningElsewhere) is live too, from the run folders' reading below;
// - ended: the last ENDED_SHOWN ended runs, newest first, interrupted ones included (the app closed in their middle:
//   finishedAt null), read from the run folders (runs.js listRunsAsync, through the index) again only when a run
//   starts, ends or is recovered, a run's meta changes, the workspace changes or after ENDED_TTL_MS, never at each
//   reading; #789: never a paused run another run continued (status resumed): the run line shows once;
// - state, the gravest first: failed (one of `ended` failed or was interrupted and no run resumed it), waiting (a run
//   waits for the person), normal.
// Each run's PR is run-meta.js overviewPr ({ number, url, state }): its own cache, read in the background, so a
// reading never waits for GitHub / GitLab. Pushed on 'runs:changed' when it changes (a run's start, step, gate or end,
// a run's meta, a PR read), at most once per PUSH_MS, never when only the elapsed times moved.
// The run and project modules come from areas/runs.js (deps), which already requires them: no new deep import.

const { timedAs } = require('../engine/blocking');

const ENDED_SHOWN = 10;
const ENDED_TTL_MS = 60 * 1000;
const PUSH_MS = 250;
// the run events that change the summary (the others, a turn's stream above all, never do)
const CHANGES = new Set(['approval.requested', 'approval.resolved', 'run.recovered', 'step.finished', 'step.started', 'workflow.finished', 'workflow.resumed', 'workflow.started']);

/**
 * @typedef {import('../../shared/types').RunsOverview} RunsOverview
 * @param {{ active: Map<string, any>, runLabel: (r: any) => string, ctx: any,
 *   runs: typeof import('../domains/run/runs'), projects: typeof import('../domains/project/projects') }} deps
 */
function createRunsOverview({ active, runLabel, ctx, runs, projects }) {
  /**
   * The gates a run in progress waits at: the index's table when it is open, else the run's own (also activeRuns').
   * @param {any} r
   * @returns {any[]}
   */
  function openGates(r) {
    try { if (ctx.store) return ctx.store.openGates(r.runId); } catch (e) { console.error('index.db gates:', /** @type {Error} */ (e).message); }
    return r.pendingGates();
  }
  /** @type {Map<string, string | null>} run id → the step it is in (its last step.started) */
  const steps = new Map();
  /** @type {{ at: number, folder: string, ended: any[], elsewhere: any[] } | null} the runs last read from the run folders */
  let endedRead = null;
  let endedGeneration = 0; // moved by each invalidation (forgetEnded)
  /** @type {ReturnType<typeof setTimeout> | null} */
  let pushTimer = null;
  let pushed = ''; // the last summary pushed, without its elapsed times

  const titleOf = (/** @type {any} */ r) => {
    try { return String(ctx.liveTitle?.(r)?.title || runLabel(r)); } catch { return runLabel(r); }
  };
  const iso = (/** @type {any} */ ms) => (ms ? new Date(ms).toISOString() : null);
  const prOf = (/** @type {any} */ pr, /** @type {boolean} */ mock) => {
    if (!pr) return null;
    return ctx.overviewPr ? ctx.overviewPr(pr, mock, schedulePush) : { number: pr.number ?? null, url: pr.url ?? null, state: null };
  };

  // the step a run is in: the events seen live, else its events.jsonl (a run this summary had not seen start)
  function stepOf(/** @type {any} */ r) {
    if (!steps.has(r.runId)) {
      let last = null;
      try {
        const dir = r.runDir || ctx.runFolder?.(r.runId);
        for (const e of dir ? runs.runEvents(dir) : []) if (e.type === 'step.started') last = e.step_id;
      } catch { last = null; }
      steps.set(r.runId, last);
    }
    const id = steps.get(r.runId);
    if (!id) return null;
    let names = {};
    try { names = r.displayNames?.()?.steps || {}; } catch { names = {}; }
    return names[id] || String(id).replace(/[_-]+/g, ' ');
  }

  // the run folders' rows this process does not run: { ended (ended or interrupted, newest first), elsewhere (in
  // progress in another process) }. A read started before an invalidation (forgetEnded) is not kept: it may miss the
  // run that just ended.
  async function diskRuns() {
    const folder = ctx.ws.runs;
    if (endedRead && endedRead.folder === folder && Date.now() - endedRead.at < ENDED_TTL_MS) return endedRead;
    const generation = endedGeneration;
    const rows = (await runs.listRunsAsync(folder, { live: new Set(active.keys()) })).filter((r) => !active.has(r.runId));
    const endedAt = (/** @type {any} */ r) => Date.parse(r.finishedAt || r.startedAt) || 0;
    const read = {
      at: Date.now(),
      folder,
      ended: rows.filter((r) => (r.finishedAt || r.status === 'interrupted') && r.status !== 'resumed').sort((a, b) => endedAt(b) - endedAt(a)).slice(0, ENDED_SHOWN),
      elsewhere: rows.filter((r) => !r.finishedAt && r.status === 'running' && r.runningElsewhere),
    };
    if (generation === endedGeneration) endedRead = read;
    return read;
  }
  function forgetEnded() { endedRead = null; endedGeneration++; }

  /** @returns {Promise<RunsOverview>} */
  async function runsOverview() {
    if (!ctx.ws) return { state: 'normal', waiting: [], live: [], ended: [] };
    const names = new Map(projects.listProjects(ctx.ws.projects).map((p) => [p.id, p.name || p.id]));
    const projectOf = (/** @type {any} */ id) => ({ projectId: id || null, projectName: (id && names.get(id)) || null });
    const now = Date.now();
    /** @type {RunsOverview['waiting']} */
    const waiting = [];
    /** @type {RunsOverview['live']} */
    const live = [];
    for (const r of active.values()) {
      const base = { runId: r.runId, title: titleOf(r), ...projectOf(r.projectId) };
      const gates = openGates(r);
      if (gates.length) waiting.push({ ...base, question: String(gates[0].message || ''), since: gates[0].requested_at || null, pr: prOf(r.pr, r.mock) });
      else live.push({ ...base, step: stepOf(r), since: iso(r.startedAt), elapsedMs: r.startedAt ? Math.max(0, now - r.startedAt) : 0, pr: prOf(r.pr, r.mock) });
    }
    const disk = await diskRuns();
    const titleOfRow = (/** @type {any} */ r) => String(r.title || r.workflow || r.runId);
    for (const r of disk.elsewhere) {
      const startedAt = Date.parse(r.startedAt) || 0;
      live.push({ runId: r.runId, title: titleOfRow(r), ...projectOf(r.projectId), step: stepOf(r), since: iso(startedAt), elapsedMs: startedAt ? Math.max(0, now - startedAt) : 0, pr: prOf(r.pr, r.mock) });
    }
    const ended = disk.ended.map((r) => ({
      runId: r.runId, title: titleOfRow(r), ...projectOf(r.projectId), status: r.status, finishedAt: r.finishedAt || null, pr: prOf(r.pr, r.mock),
    }));
    // an interrupted run failed too (the runs board's FAILED, runs-board-model.js), unless a run resumed it
    const failed = disk.ended.some((r) => ['failed', 'interrupted'].includes(r.status) && !r.resumedBy);
    return { state: failed ? 'failed' : waiting.length ? 'waiting' : 'normal', waiting, live, ended };
  }

  // the summary pushed when it changed (the elapsed times always move: not a change)
  function schedulePush() {
    if (pushTimer) return;
    pushTimer = setTimeout(() => {
      pushTimer = null;
      if (!ctx.ws) return;
      runsOverview().then((o) => {
        const key = JSON.stringify({ ...o, live: o.live.map(({ elapsedMs, ...rest }) => rest) });
        if (key === pushed) return;
        pushed = key;
        ctx.events.emit('runs:changed', o);
      }).catch((e) => console.error('runs overview:', e.message));
    }, PUSH_MS);
    pushTimer.unref?.();
  }

  ctx.events.on('run:event', timedAs('runs overview', (/** @type {any} */ ev) => {
    if (!ev || !CHANGES.has(ev.type)) return;
    if (ev.type === 'step.started') steps.set(ev.run_id, ev.step_id);
    if (ev.type === 'workflow.finished') steps.delete(ev.run_id);
    // a run that ends joins `ended`; one that starts or is recovered may resume a failed one (its resumedBy)
    if (['run.recovered', 'workflow.finished', 'workflow.resumed', 'workflow.started'].includes(ev.type)) forgetEnded();
    schedulePush();
  }));
  // a run's PR read again in the lists' cache (run-meta.js refreshLivePr: its state changed): the summary's own
  // reading follows now, not after its cache's 5 minutes
  ctx.events.on('run:meta', (/** @type {any} */ m) => {
    forgetEnded();
    const r = m?.pr && active.get(m.runId);
    if (r && ctx.overviewPr) ctx.overviewPr(m.pr, r.mock, schedulePush, { maxAgeMs: 0 });
    schedulePush();
  });

  const stopOverviewPush = () => { if (pushTimer) clearTimeout(pushTimer); pushTimer = null; };
  return { openGates, runsOverview, stopOverviewPush };
}

module.exports = { createRunsOverview };
