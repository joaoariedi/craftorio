// The Oracle's wake-ups (#123): the run events that change a decision wake the Oracle (packages/engine/domains/oracle/oracle.js
// wake()), batched, instead of it polling. Routine events (streams, tool calls, step starts and ends,
// transitions) never wake it. What wakes it, by kind (settings.oracle.wakeOn):
//   gate         approval.requested (a human gate waits)
// #714: live and recovered gates get a separate wake-up with saved run evidence.
//   finished     workflow.finished (with its status and cost)
//   merge        a run that failed on a merge (a local merge conflict), a log of kind merge_blocked
//   limit        limit.exceeded, budget.exceeded
//   stall        a log of kind stall, agent_idle or loop_blocked; supervisor.decision
//   invalid      the same step's output invalid twice (log kind invalid_output)
//   interrupted  a log of kind agent_interrupted; run.interrupted (the app closed during the run,
//                found at the next start); run.elsewhere (a run seen in progress in another app process)
// settings.oracle.wakeScope: 'all' (every run, except the runs the owner muted), 'watched' (only the
// runs and projects the Oracle watches) or 'off'. "Watch this run" (or a project's roadmap) wakes it
// on that run's events with the same filter, even when muted or out of scope, until the run ends
// (a project's watch: until its roadmap is no longer running) or the owner unwatches it.
// The first waking event starts a batch window (BATCH_MS); every event of the window goes in the same
// wake-up, one short turn. The mutes and watches are kept in <oracle dir>/wake.json.
// #244: routine events (a run finished, cancelled or interrupted, a supervisor retry or resume) are
// code-only notices (routineNotice → onWake's `notices`), with no model call; only the events that
// need a decision are `lines` and start a model turn.
// #416: a finished run's notice names its issue (issueKey "L-1"/"#12", issueTitle) for the feed's sentence.
// #451: a gate asked again the same way (step and message) while it is still open wakes nothing.
// #560: a finished run that delivers code (oracle-run-review.js reviewable: success, a worktree, an issue)
// is a review ({ runId, summary } → onWake's `reviews`), not a routine notice: the Oracle checks it
// against its issue's task list. Turning the `finished` kind off turns the reviews off too. The review
// never replaces the run's notice: the batch carries both, so runs that finish together still group (#416).

const fs = require('fs');
const path = require('path');
const I18n = require('@craftorio/shared/i18n');
const { issueLabel } = require('@craftorio/shared/roadmap-model');
const {
  issueName,
  reviewable,
} = require('./oracle-run-review');
const { timedAs } = require('../../engine/blocking');

const BATCH_MS = 30e3;
const WAKE_KINDS = [
  'finished',
  'gate',
  'interrupted',
  'invalid',
  'limit',
  'merge',
  'stall',
];
const KIND_LABELS = {
  finished: 'Runs that finish (status and cost; a code run is reviewed against its issue)',
  gate: 'Human gates waiting',
  interrupted: 'Runs interrupted or seen in another app process',
  invalid: 'Repeated invalid outputs',
  limit: 'Limits and budgets reached',
  merge: 'Merge conflicts and blocked merges',
  stall: 'Stalls and supervisor decisions',
};
const SCOPES = ['all', 'watched', 'off'];
const STALL_LOGS = new Set(['agent_idle', 'loop_blocked', 'stall']);

/** The wake-up settings with their defaults: { wakeScope, wakeOn: [kind] }. */
function wakeSettings(settings = {}) {
  const o = settings.oracle || {};
  const wakeScope = SCOPES.includes(o.wakeScope) ? o.wakeScope : 'all';
  const wakeOn = Array.isArray(o.wakeOn) ? WAKE_KINDS.filter((k) => o.wakeOn.includes(k)) : [...WAKE_KINDS];
  return { wakeScope, wakeOn };
}

/** The wake kind of a run event, or null (routine: it never wakes the Oracle). Invalid outputs wake from the second one of a step. */
function wakeKind(ev, invalidCount = 0) {
  switch (ev?.type) {
    case 'approval.requested': return 'gate';
    case 'run.recovered': return ev.kept_gate ? 'gate' : null;
    case 'workflow.finished': return ev.status === 'failed' && /\bmerge|conflict/i.test(String(ev.error || '')) ? 'merge' : 'finished';
    case 'limit.exceeded':
    case 'budget.exceeded': return 'limit';
    case 'supervisor.decision': return 'stall';
    case 'run.interrupted':
    case 'run.elsewhere': return 'interrupted';
    case 'log':
      if (STALL_LOGS.has(ev.kind)) return 'stall';
      if (ev.kind === 'agent_interrupted') return 'interrupted';
      if (ev.kind === 'merge_blocked') return 'merge';
      if (ev.kind === 'invalid_output') return invalidCount >= 2 ? 'invalid' : null;
      return null;
    default: return null;
  }
}

const money = (n) => `$${(Number(n) || 0).toFixed(2)}`;
const clip = (s, n = 300) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/** One line of a wake-up for an event (the Oracle reads it as data). */
function wakeLine(ev, kind) {
  const at = String(ev.ts || new Date().toISOString()).slice(11, 19);
  const run = ev.run_id || '?';
  switch (ev.type) {
    // the gate's "What happened" line (#213) and its recommendation, else the start of its message
    case 'approval.requested': {
      const what = ev.brief?.headline || ev.message;
      const rec = ev.brief?.recommendation;
      const advice = rec?.label || rec?.reason ? `; recommended: ${clip([rec.label, rec.reason].filter(Boolean).join(', '), 120)}` : '';
      return `${at} ${run}: gate ${ev.step_id || ev.id || '?'} waits for the owner${what ? ` (${clip(what, 200)}${advice})` : ''}`;
    }
    case 'workflow.finished': {
      const cost = ev.summary?.cost_usd ?? ev.summary?.costUsd ?? ev.cost_usd;
      return `${at} ${run}: ${kind === 'merge' ? 'failed on a merge' : `finished ${ev.status || '?'}`}${cost != null ? `, cost ${money(cost)}` : ''}${ev.error ? ` (${clip(ev.error, 200)})` : ''}`;
    }
    case 'limit.exceeded': return `${at} ${run}: limit ${ev.limit || '?'} reached (${ev.current ?? '?'} of ${ev.value ?? '?'})${ev.paused ? ', paused for the owner' : ''}`;
    case 'budget.exceeded': return `${at} ${run}: budget exceeded${ev.message ? ` (${clip(ev.message, 160)})` : ''}`;
    case 'supervisor.decision': return `${at} ${run}: supervisor decided ${ev.action || ev.decision || '?'}${ev.step_id ? ` at ${ev.step_id}` : ''}`;
    case 'run.interrupted': return `${at} ${run}: interrupted (the app closed while it ran)`;
    case 'run.elsewhere': return `${at} ${run}: in progress in another app process`;
    default: return `${at} ${run}: ${ev.kind || ev.type}${ev.step_id ? ` at ${ev.step_id}` : ''}${ev.message ? ` (${clip(ev.message, 200)})` : ''}`;
  }
}

// #244: supervisor decisions that need nothing from the owner (the run goes on by itself)
const ROUTINE_DECISIONS = new Set(['resume', 'retry']);

/** #244: a finished run's notice; #416: with its issue (the first one of a group run), issueKey and issueTitle name it in the feed. */
function finishedNotice(ev, of, say) {
  const cost = Number(ev.summary?.cost_usd ?? ev.summary?.costUsd ?? ev.cost_usd) || 0;
  const status = ev.status ? I18n.translated(`status_pill.status_${ev.status}`, ev.status) : '?';
  const params = { status, cost: money(cost), error: ev.error ? ` (${clip(ev.error, 200)})` : '' };
  const issue = (ev.summary?.issues || []).find((i) => i && i.number != null);
  if (!issue) return of(ev.status || 'finished', say('run_finished', params), cost);
  const issueKey = issueLabel(issue);
  const issueTitle = issue.title ? clip(issue.title, 120) : '';
  // an issue with no title: the key alone, no double space (oracle-run-review.js issueName)
  return { ...of(ev.status || 'finished', say('run_finished_issue', { ...params, issue: issueName(issue) }), cost), issueKey, issueTitle };
}

/**
 * #244: the code-only notice of a routine event (a run finished, cancelled or interrupted, a
 * supervisor retry or resume): { runId, status, costUsd, text } (#416: a finished run with an issue adds
 * issueKey and issueTitle), posted with no model call. null: the
 * event needs a decision (a gate, a merge, a limit, a stall, invalid outputs) and wakes the model.
 * `nightWatch`: the Night watch is on; a failed or interrupted run then wakes the model, which may
 * repair it (a retry of a roadmap item) while nobody watches.
 */
function routineNotice(ev, kind, { nightWatch = false } = {}) {
  const run = ev.run_id || '?';
  const of = (status, text, costUsd = null) => ({ runId: run, status, costUsd, text });
  // #121: the notice is shown in the Oracle's feed, so it is in the interface language (the engine's I18n
  // follows it, service/areas/interface-language.js); a status is the status pill's word, raw in English
  const say = (key, params) => I18n.t(`oracle_wake.${key}`, { run, ...params });
  const at = ev.step_id ? '_at' : '';
  if (nightWatch && kind === 'interrupted' && ev.type !== 'run.elsewhere') return null;
  if (nightWatch && kind === 'finished' && ev.status === 'failed') return null;
  if (kind === 'finished') return finishedNotice(ev, of, say);
  if (kind === 'interrupted') {
    if (ev.type === 'run.elsewhere') return of('elsewhere', say('run_elsewhere'));
    if (ev.type === 'log') return of('interrupted', say(`agent_interrupted${at}`, { step: ev.step_id }));
    return of('interrupted', say('run_interrupted'));
  }
  const action = String(ev.action || ev.decision || '');
  if (ev.type === 'supervisor.decision' && ROUTINE_DECISIONS.has(action)) {
    return of(action, say(`supervisor_decided${at}`, { action, step: ev.step_id }));
  }
  return null;
}

/**
 * The wake-ups of a service. `events`: the service's EventEmitter (run:event, run:interrupted in);
 * `settings()` the workspace settings; `file()` the wake.json path; `projectOf(runId)` a live run's
 * project id; `projectRunning(projectId)` whether its roadmap still runs; `onWake({ lines, runIds,
 * kinds, notices, reviews })` the Oracle's turn (#560: `reviews` [{ runId, summary }], finished code runs) (a rejected or `{ deferred: true }` answer puts the batch back);
 * #729: `bannerOf(runId)` a failed or stopped run's failure banner ({ runId, options, level, … }), sent as onWake's
 * `banners` for the Oracle's advice on where to resume (no hook: no banner advice).
 * #729: `onAdvice(runId, approvalId, oracleAdvice)` records a gate's advice the wake-ups write themselves (thinking
 * when it opens, none for a run the Oracle does not follow, failed when its evidence cannot be read).
 * `onChange()` the watches or mutes changed; `nightWatch()` whether the Night watch is on (#244).
 * #1103: `ciOf(runId, branch)` the CI runs of a gate's branch ([{ sha, status, conclusion, … }], null when unreadable,
 * undefined when not read) for the gate's evidence pack (no hook: the pack has no CI item).
 */
function createWake({ events, settings, file, runFolder = /** @type {((runId: string) => string) | null} */ (null), issuesOf = /** @type {((runId: string) => Promise<any[]>) | null} */ (null), ciOf = /** @type {((runId: string, branch: string) => Promise<any[] | null | undefined>) | null} */ (null),bannerOf = /** @type {((runId: string) => any) | null} */ (null), onAdvice = /** @type {((runId: string, approvalId: string, advice: any) => any) | null} */ (null), onGateError = (runId, approvalId, error) => console.warn(`Gate briefing failed for ${runId}/${approvalId}: ${error.message || error}`), projectOf = () => null, projectRunning = () => false, onWake, onChange = () => {}, nightWatch = () => false, batchMs = BATCH_MS }) {
  let batch = [];
  const flushing = new Set(); // the batches taken by flush() whose wake-up has not ended: still pending
  let timer = null;
  const invalid = new Map(); // `${runId} ${step}` → invalid outputs seen
  // #451: the gates each run waits at, by what they ask (gateKey → their approval ids): a gate asked again
  // the same way while one is open (a recovery before #451 re-asked it under a new id) is no news
  const openGates = new Map(); // runId → Map(gateKey → Set(approval id))
  const queuedGates = new Map(); // runId → approval ids already queued during this process
  const gateKey = (ev) => `${ev.step_id ?? ''}\n${ev.message ?? ''}`;
  // whether `ev` (approval.requested / resolved, workflow.finished) repeats a gate already open; keeps the map
  function repeatsOpenGate(ev) {
    if (ev.type === 'workflow.finished') { openGates.delete(ev.run_id); return false; }
    const gates = openGates.get(ev.run_id);
    if (ev.type === 'approval.resolved') {
      for (const [k, ids] of gates || []) if (ids.has(ev.approval_id)) gates.delete(k);
      return false;
    }
    if (ev.type !== 'approval.requested') return false;
    const ids = gates?.get(gateKey(ev));
    if (ids) { ids.add(ev.approval_id); return true; }
    if (!openGates.has(ev.run_id)) openGates.set(ev.run_id, new Map());
    openGates.get(ev.run_id).set(gateKey(ev), new Set([ev.approval_id]));
    return false;
  }
  const read = () => {
    try {
      const j = JSON.parse(fs.readFileSync(file(), 'utf8'));
      return { muted: Array.isArray(j.muted) ? j.muted : [], watching: Array.isArray(j.watching) ? j.watching : [] };
    } catch { return { muted: [], watching: [] }; }
  };
  const write = (s) => {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), JSON.stringify(s, null, 2));
    onChange();
  };
  const watchOf = (s, ev) => s.watching.find((w) => (w.runId && w.runId === ev.run_id) || (w.projectId && w.projectId === projectOf(ev.run_id)));

  function arm() {
    if (timer) return;
    timer = setTimeout(flush, batchMs);
    timer.unref?.();
  }
  async function flush() {
    clearTimeout(timer);
    timer = null;
    if (!batch.length) return null;
    const whole = batch;
    let taken = whole;
    flushing.add(whole);
    batch = [];
    const wakes = taken.filter((b) => !b.notice && !b.review && !b.gate && !b.banner);
    let res;
    try {
      const { gateEvidence } = require('./oracle-gate-brief');
      const failed = new Set();
      const gates = await Promise.all(taken.filter((b) => b.gate).map(async (item) => {
        const { gate } = item;
        try {
          const runDir = runFolder(gate.runId);
          return { ...gate, ...await gateEvidence({ runDir, approvalId: gate.approvalId, restored: gate.restored, issues: await issuesOf?.(gate.runId),
            ...(ciOf ? { readCi: (/** @type {string} */ branch) => ciOf(gate.runId, branch) } : {}) }) };
        } catch (e) {
          failed.add(item);
          onGateError(gate.runId, gate.approvalId, e);
          if (!item.retried && queuedGates.get(gate.runId)?.has(gate.approvalId)) {
            batch.push({ ...item, retried: true });
            arm();
          } else {
            queuedGates.get(gate.runId)?.delete(gate.approvalId);
            adviseGate(gate.runId, gate.approvalId, { state: 'failed', confidence: 'low', reason: `The Oracle could not read this gate's evidence: ${e?.message || e}` });
          }
          return null;
        }
      }));
      taken = taken.filter((item) => !failed.has(item));
      // #729: a failed run's banner → { runId, options, level, … } (the resume selector's steps); a run that can
      // no longer be read is left out
      const banners = taken.filter((b) => b.banner).map((b) => {
        try { return bannerOf(b.runId); } catch { return null; }
      }).filter(Boolean);
      res = await onWake({
        lines: wakes.map((b) => b.line), runIds: [...new Set(wakes.map((b) => b.runId))], kinds: [...new Set(wakes.map((b) => b.kind))],
        notices: taken.filter((b) => b.notice).map((b) => b.notice),
        reviews: taken.filter((b) => b.review).map((b) => b.review),
        gates: gates.filter((gate) => gate?.brief),
        ...(banners.length ? { banners } : {}),
      });
    } catch { res = { deferred: true }; }
    flushing.delete(whole);
    // the notices an answer already posted (`notices`) are not put back: only the lines and reviews wait
    if (res?.deferred && taken.length) { batch = [...(res.notices ? taken.filter((b) => !b.notice) : taken), ...batch]; arm(); }
    return res;
  }

  // #729: a gate's advice the wake-ups write themselves (onAdvice): thinking when it opens, none when the Oracle
  // does not follow the run, failed when its evidence cannot be read; the model's answer comes from the Oracle
  // The advice waits for a microtask: take() runs inside the run:event dispatch of approval.requested, and the
  // listeners after the wake-ups (the screen's broadcast) must get the gate before its advice (seq order)
  /** @param {string} runId @param {string} approvalId @param {any} advice @param {any} [level] */
  function adviseGate(runId, approvalId, advice, level) {
    if (!onAdvice) return;
    const { normalizeAdvice } = require('./oracle-advice');
    queueMicrotask(() => {
      try {
        Promise.resolve(onAdvice(runId, approvalId, normalizeAdvice(advice, { options: [], level: level ?? null }))).catch(() => {});
      } catch { /* the gate keeps its own recommendation */ }
    });
  }

  function queueGate(ev, approvalId) {
    const ids = queuedGates.get(ev.run_id) || new Set();
    if (ids.has(approvalId)) return false;
    ids.add(approvalId);
    queuedGates.set(ev.run_id, ids);
    // a gate kept across a restart may already have its final advice (events.jsonl): no thinking here; the gate
    // turn emits it only when the gate still needs an analysis (gateEvidence gives no brief for an analysed one)
    const restored = ev.type === 'run.recovered';
    if (!restored) adviseGate(ev.run_id, approvalId, { state: 'thinking', confidence: 'medium' }, ev.level);
    batch.push({ gate: { runId: ev.run_id, approvalId, restored, ...(onAdvice && !restored ? { thinkingSent: true } : {}) }, runId: ev.run_id, kind: 'gate' });
    arm();
    return true;
  }

  // #729: a gate of a run the Oracle does not follow (muted, or outside wakeScope) gets none with the reason,
  // without a model call, once per gate
  function skipGate(ev, approvalId) {
    const ids = queuedGates.get(ev.run_id) || new Set();
    if (ids.has(approvalId)) return;
    ids.add(approvalId);
    queuedGates.set(ev.run_id, ids);
    // a gate kept across a restart keeps the advice it already has in events.jsonl
    if (ev.type === 'run.recovered') return;
    adviseGate(ev.run_id, approvalId, { state: 'none', confidence: 'high', reason: 'The Oracle does not follow this run (muted, or outside its wake-up scope); watch the run to get its advice.' }, ev.level);
  }

  function releaseRun(runId, s) {
    queuedGates.delete(runId);
    for (const key of invalid.keys()) if (key.startsWith(`${runId} `)) invalid.delete(key);
    const watching = s.watching.filter((w) => !(w.runId === runId || (w.projectId && w.projectId === projectOf(runId) && !projectRunning(w.projectId))));
    if (watching.length !== s.watching.length) write({ ...s, watching });
  }

  /** How many invalid outputs this event's step has had (0 for another event). */
  function invalidCount(ev) {
    if (ev.type !== 'log' || ev.kind !== 'invalid_output') return 0;
    const key = `${ev.run_id} ${ev.step_id || String(ev.message || '').match(/Invalid output in (\S+)/)?.[1] || ''}`;
    const count = (invalid.get(key) || 0) + 1;
    invalid.set(key, count);
    return count;
  }

  // #729: the failure banner is a decision point: the Oracle advises where to resume, whatever wakeOn says
  // (a run in the wake-ups' scope, or a watched one). Only a failed run has the banner: a cancelled one is the
  // owner's own stop, a paused or partial one waits for its gate or its next part
  function noteBanner(ev, kind, followed) {
    const failed = ev.type === 'workflow.finished' && ev.status === 'failed' && bannerOf;
    if (!failed || !followed) return;
    batch.push({ banner: true, runId: ev.run_id, kind });
    arm();
  }

  /** Takes one run event: it joins the batch when it wakes the Oracle. → whether it did. */
  function take(ev) {
    if (!ev?.run_id) return false;
    const kind = wakeKind(ev, invalidCount(ev));
    const s = read();
    const watch = watchOf(s, ev);
    // a run's watch ends with it; a project's when its roadmap no longer runs
    if (ev.type === 'workflow.finished') releaseRun(ev.run_id, s);
    if (repeatsOpenGate(ev) || !kind) return false;
    const { wakeScope, wakeOn } = wakeSettings(settings());
    const followed = (wakeScope === 'all' && !s.muted.includes(ev.run_id)) || !!watch;
    noteBanner(ev, kind, followed);
    // #729: a gate is a decision point: it gets the Oracle's advice whatever wakeOn says; a run the Oracle does
    // not follow gets none with the reason
    const approvalId = ev.approval_id || ev.kept_gate;
    if (kind === 'gate' && runFolder && approvalId) {
      if (followed) return queueGate(ev, approvalId);
      skipGate(ev, approvalId);
      return false;
    }
    if (!wakeOn.includes(kind) || !followed) return false;
    if (ev.type === 'run.recovered') return false;
    const notice = routineNotice(ev, kind, { nightWatch: !!nightWatch() });
    // #560: a finished code run also asks for a review; its notice (#416) still goes to the feed as before
    if (kind === 'finished' && notice && reviewable(ev.summary && { ...ev.summary, status: ev.status || ev.summary.status })) {
      batch.push({ notice, runId: ev.run_id, kind });
      batch.push({ review: { runId: ev.run_id, summary: ev.summary }, runId: ev.run_id, kind });
      arm();
      return true;
    }
    batch.push({ line: wakeLine(ev, kind), runId: ev.run_id, kind, notice });
    arm();
    return true;
  }

  const interrupted = (info) => take({ type: 'run.interrupted', run_id: info?.runId, ts: new Date().toISOString() });
  const onRunEvent = timedAs('Oracle wake-ups', take);
  events.on('run:event', onRunEvent);
  events.on('run:interrupted', interrupted);

  return {
    take,
    flush,
    pending: () => [...flushing, batch].flat().filter((b) => !b.banner).map((b) => b.line),
    state: () => ({ ...read(), ...wakeSettings(settings()) }),

    /** Watches a run ({ runId }) or a project's roadmap ({ projectId }) until it ends; `on: false` stops. */
    watch({ runId, projectId, on = true } = {}) {
      const target = runId ? { runId: String(runId) } : projectId ? { projectId: path.basename(String(projectId)) } : null;
      if (!target) throw new Error('Say which run (runId) or project (projectId) to watch.');
      const s = read();
      const same = (w) => (target.runId ? w.runId === target.runId : w.projectId === target.projectId);
      const watching = s.watching.filter((w) => !same(w));
      if (on) watching.push({ ...target, since: new Date().toISOString() });
      // watching a run the owner muted unmutes it
      write({ muted: on && target.runId ? s.muted.filter((m) => m !== target.runId) : s.muted, watching });
      return this.state();
    },

    /** Mutes (or unmutes) one run: its events no longer wake the Oracle, unless it is watched. */
    mute(runId, on = true) {
      const id = String(runId || '');
      if (!id) throw new Error('Say which run to mute.');
      const s = read();
      write({ ...s, muted: on ? [...new Set([...s.muted, id])] : s.muted.filter((m) => m !== id) });
      return this.state();
    },

    stop() { clearTimeout(timer); timer = null; events.off('run:event', onRunEvent); events.off('run:interrupted', interrupted); },
  };
}

module.exports = {
  BATCH_MS,
  createWake,
  KIND_LABELS,
  routineNotice,
  SCOPES,
  WAKE_KINDS,
  wakeKind,
  wakeLine,
  wakeSettings,
};
