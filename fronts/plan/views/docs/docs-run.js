// @ts-check
// Documents screen (#328, closes #320, views/docs/docs.js): the moment a write-doc run is in while it works, read
// from its recorded events only (frames C4a-C4f). Moments: 'first-draft' (the steps of STEP_MOMENTS, consecutive
// ones one stretch), 'applying' (a writer turn of the edit gate: session.message_sent → session.message_received
// with step_id 'edit'), 'reviewing' (the review step), 'merging' (the accept of `edit` (#366) or `approval`, or an approved
// `merge_blocked` → action.executed 'merge: local' / worktree.merged / an approval.requested of merge_blocked) and
// 'filing-issues' (file_issues). A gate waiting for the person or a run that ended is no moment (null).
// Pure part (Node and page): current(events, now) → null | { id, startedAt, elapsedMs }; stretches(events) → the
// finished stretches [{ id, ms }]; usual(runs, id) → the median ms of a moment over past runs' events (null when
// none); duration(ms) → '12 s' / '1 min 12 s' / '2 min'. Page part: momentHtml({ moment, usualMs }) → the moment's
// label, its elapsed time and the usual duration (only when known); bandHtml → that moment and its detail line, the band
// under the editor's header (#docs-run-band); hintText → the next step bar's plain "<moment> · usually takes ~X". Uses
// app.js globals (esc, t).
// RUN_ENDED: the events that end a run (the one list, read by docs.js); a failed writer turn of
// the edit gate (session.attempt_stopped) ends 'applying' without a duration; a real run's usual durations never read
// simulated past runs.
// #566 'reading' (scope, evidence: the writer only reads the code, never said "writing"); the first draft names its
// document; hintText falls back on TYPICAL_MS ("~2 min") with no past run; a failed step ends its moment and
// reviewFailed(events) says the last review failed (step.failed, or step.finished with `error` through on_error).
// endedWell(ev): a run-ending event of a run that succeeded (#566 the next document is written only then).
// #568 issuesFailed(events): why the run ended without filing the plan's issues (null when it did not fail there).
// Browser: window.DocsRun; Node: module.exports (RUN_ENDED, STEP_MOMENTS, TYPICAL_MS, current, duration, endedWell,
// issuesFailed, reviewFailed, stretches, usual).
(function (root) {
  'use strict';

  /** @type {Record<string, any>} */
  const g = /** @type {Record<string, any>} */ (/** @type {unknown} */ (root)); // the page's window or Node's globalThis

  // #566 scope and evidence only read the code (about 80 s before the interview): 'reading', never "writing"
  /** @type {Record<string, string>} */
  const STEP_MOMENTS = {
    scope: 'reading',
    evidence: 'reading',
    compete: 'first-draft',
    draft: 'first-draft',
    automatic_review: 'reviewing',
    automatic_apply: 'reviewing',
    review: 'reviewing',
    file_issues: 'filing-issues',
  };
  // the moments whose consecutive steps make one stretch
  const JOINED = new Set(['first-draft', 'reading']);
  // #566 about how long a moment takes when no past run recorded it (the status line's "~N min"); issue creation has
  // no estimate (it depends on the plan's steps)
  /** @type {Record<string, number>} */
  const TYPICAL_MS = {
    applying: 60000,
    'first-draft': 120000,
    merging: 30000,
    reading: 80000,
    reviewing: 60000,
  };
  // the events that end a run: nothing runs after them (docs.js reads DocsRun.RUN_ENDED too)
  const RUN_ENDED = ['run.cancelled', 'run.failed', 'run.finished', 'run.interrupted', 'workflow.finished'];
  const ENDED = new Set(RUN_ENDED);
  // #566 the run ended well (its work merged): only then the approved document's next one is written (docs.js)
  /** @param {any} ev */
  const endedWell = (ev) => ['run.finished', 'workflow.finished'].includes(ev?.type) && (ev.status ?? 'success') === 'success' && !ev.error;

  /** @param {any} ev */
  const msOf = (ev) => Date.parse(String(ev?.ts || ''));

  /**
   * @typedef {{ id: string, start: number }} Open
   * @typedef {{ done: Array<{ id: string, ms: number }>, open: Open | null, draftEnded: Open | null }} WalkState
   */

  /** @param {WalkState} st @param {any} ev */
  function finish(st, ev) {
    if (st.open) st.done.push({ id: st.open.id, ms: Math.max(0, msOf(ev) - st.open.start) });
    st.open = null;
  }

  // a step of STEP_MOMENTS starts or finishes; consecutive first-draft steps make one stretch
  /** @param {WalkState} st @param {any} ev @param {string} moment */
  function onStep(st, ev, moment) {
    if (ev.type === 'step.started') {
      if (st.draftEnded && st.draftEnded.id === moment) {
        st.done.pop();
        st.open = st.draftEnded;
      } else st.open = { id: moment, start: msOf(ev) };
      st.draftEnded = null;
      return;
    }
    // #566 a step that failed (step.failed, or finished with an error through `on_error`) ends its moment, no duration
    if (ev.type === 'step.failed' || ev.error) {
      if (st.open && st.open.id === moment) st.open = null;
      st.draftEnded = null;
      return;
    }
    if (st.open && st.open.id === moment) {
      const was = st.open;
      finish(st, ev);
      st.draftEnded = JOINED.has(moment) ? was : null;
    }
  }

  // #566 the last review of the run failed (the reviewer could not finish): the draft is whole, "Review again" leads
  /** @param {any[] | undefined} events */
  function reviewFailed(events) {
    let failed = false;
    for (const ev of Array.isArray(events) ? events : []) {
      if (ev?.step_id !== 'review') continue;
      if (ev.type === 'step.started') failed = false;
      else if (ev.type === 'step.failed') failed = true;
      else if (ev.type === 'step.finished') failed = !!ev.error;
    }
    return failed;
  }

  // #568 the run ended without filing the plan's issues: the last file_issues visit failed (step.failed, step.finished
  // with `error`, which the engine emits only when the supervisor redirects the step) or the run ended failed while it
  // ran (the supervisor gave up: only workflow.finished with its error). → null (none, still running, or a later visit
  // filed them) | the reason ('' when no event says it). A new visit forgets the failure of the last one.
  /** @param {any[] | undefined} events */
  function issuesFailed(events) {
    let filing = false;
    let reason = '';
    for (const ev of Array.isArray(events) ? events : []) {
      if (ev?.step_id === 'file_issues' && ev.type === 'step.started') { filing = true; reason = ''; }
      else if (ev?.step_id === 'file_issues' && (ev.type === 'step.failed' || ev.type === 'step.finished')) {
        const err = ev.output?.error || (typeof ev.error === 'string' ? ev.error : '');
        if (ev.type === 'step.finished' && !ev.error) filing = false;
        else if (err) reason = String(err);
      } else if (filing && ENDED.has(ev?.type)) return endedWell(ev) ? null : String(reason || (typeof ev.error === 'string' ? ev.error : '') || '');
    }
    return null;
  }

  // #366 the sign-off is answered at the edit gate now (`edit` accept); `approval` stays for the runs started before
  /** @param {any} ev */
  const isAccept = (ev) => ((ev.step_id === 'approval' || ev.step_id === 'edit') && ev.choice === 'accept') || (ev.step_id === 'merge_blocked' && ev.approved === true);
  /** @param {any} ev */
  const isMerged = (ev) => (ev.type === 'action.executed' && ev.command === 'merge: local') || ev.type === 'worktree.merged';
  const BREAKS_DRAFT = new Set(['step.started', 'session.message_sent', 'approval.requested', 'approval.resolved']);

  // the other events: a writer turn of the edit gate, the gates, the merge and the run's end
  /** @param {WalkState} st @param {any} ev */
  function onOther(st, ev) {
    const type = ev.type;
    if (BREAKS_DRAFT.has(type) || ENDED.has(type)) st.draftEnded = null;
    const openId = st.open?.id;
    if (type === 'session.message_sent' && ev.step_id === 'edit') st.open = { id: 'applying', start: msOf(ev) };
    else if (type === 'session.message_received' && ev.step_id === 'edit') { if (openId === 'applying') finish(st, ev); }
    // a writer turn that failed: the moment ends, its time is no usual duration
    else if (type === 'session.attempt_stopped' && ev.step_id === 'edit') { if (openId === 'applying') st.open = null; }
    else if (type === 'approval.resolved') st.open = isAccept(ev) ? { id: 'merging', start: msOf(ev) } : null;
    else if (type === 'approval.requested') {
      if (openId === 'merging' && ev.step_id === 'merge_blocked') finish(st, ev);
      else st.open = null; // a gate waits for the person
    } else if (isMerged(ev)) { if (openId === 'merging') finish(st, ev); }
    else if (ENDED.has(type)) st.open = null;
  }

  // one pass over the events: the finished stretches and the moment still open after the last event
  /** @param {any[] | undefined} events */
  function walk(events) {
    /** @type {WalkState} */
    const st = { done: [], open: null, draftEnded: null };
    for (const ev of Array.isArray(events) ? events : []) {
      if (!ev) continue;
      const moment = STEP_MOMENTS[ev.step_id];
      if (moment && ['step.started', 'step.finished', 'step.failed'].includes(ev.type)) onStep(st, ev, moment);
      else onOther(st, ev);
    }
    return { done: st.done, open: st.open };
  }

  /** @param {any[] | undefined} events @param {number} now */
  function current(events, now) {
    const { open } = walk(events);
    if (!open || !Number.isFinite(open.start)) return null;
    return { id: open.id, startedAt: open.start, elapsedMs: Math.max(0, now - open.start) };
  }

  /** @param {any[] | undefined} events */
  const stretches = (events) => walk(events).done.filter((s) => Number.isFinite(s.ms));

  /** @param {any[][]} runs @param {string} id */
  function usual(runs, id) {
    const all = (runs || []).flatMap((ev) => stretches(ev)).filter((s) => s.id === id).map((s) => s.ms).sort((a, b) => a - b);
    if (!all.length) return null;
    const mid = Math.floor(all.length / 2);
    return all.length % 2 ? all[mid] : (all[mid - 1] + all[mid]) / 2;
  }

  /** @param {number} ms */
  function duration(ms) {
    const s = Math.max(0, Math.floor(Number(ms) / 1000) || 0);
    if (s < 60) return `${s} s`;
    const rest = s % 60;
    return rest ? `${Math.floor(s / 60)} min ${rest} s` : `${Math.floor(s / 60)} min`;
  }

  // not named api: load() reads the preload's window.api (g.api)
  const pure = { RUN_ENDED, STEP_MOMENTS, TYPICAL_MS, current, duration, endedWell, issuesFailed, reviewFailed, stretches, usual };
  if (typeof module === 'object' && module.exports) { module.exports = pure; return; }

  // the moment's words; #566 the first draft names the document ("The writer is writing the plan")
  /** @param {string} id @param {string} [doc] */
  const labelOf = (id, doc) => t(`docs.run_moment_${id.replace(/-/g, '_')}`, { document: t(`docs.run_document_${Object.hasOwn(g.DocModel.ACCEPTED, String(doc)) ? doc : 'intent'}`) }); // DocModel.ACCEPTED's keys: intent, spec, plan

  // the run's moment, its elapsed time and the usual duration of that moment ('' without a moment)
  /** @param {{ moment: { id: string, elapsedMs: number } | null, usualMs?: number | null, doc?: string }} args */
  function momentHtml({ moment, usualMs, doc }) {
    if (!moment) return '';
    // esc and t: app.js's page globals (lexical, not window properties), as docs-changes.js uses them
    const label = labelOf(moment.id, doc);
    const known = typeof usualMs === 'number' && Number.isFinite(usualMs);
    const dot = '<span class="docs-run-sep" aria-hidden="true">·</span>'; // i18n-ignore
    return `<span class="docs-run-moment" data-testid="docs-run-moment" data-moment="${esc(moment.id)}">` + // i18n-ignore
      `<span class="docs-run-dot" aria-hidden="true"></span><span class="docs-run-label">${esc(label)}</span>${dot}` + // i18n-ignore
      `<span class="docs-run-elapsed mono" data-testid="docs-run-elapsed">${esc(duration(moment.elapsedMs))}</span>` + // i18n-ignore
      (known ? `${dot}<span class="docs-run-usual" data-testid="docs-run-usual">${esc(t('docs.run_usual', { duration: duration(/** @type {number} */ (usualMs)) }))}</span>` : '') + // i18n-ignore
      '</span>';
  }

  // frames C4a-f: the band under the editor's header, the moment (momentHtml) and what it means for the person
  /** @param {{ moment: { id: string, elapsedMs: number } | null, usualMs?: number | null, doc?: string }} args */
  function bandHtml(args) {
    if (!args.moment) return '';
    return `<p class="docs-run-band-title">${momentHtml(args)}</p>` + // i18n-ignore
      `<p class="muted small docs-run-band-detail">${esc(t(`docs.run_detail_${args.moment.id.replace(/-/g, '_')}`))}</p>`; // i18n-ignore
  }

  // the next step bar's hint while a moment runs (C4a: "<moment> · usually takes ~2 min"), plain text; #566 with no past
  // run, the moment's typical time (TYPICAL_MS), so the screen always says about how long
  /** @param {{ moment: { id: string } | null, usualMs?: number | null, doc?: string }} args */
  function hintText({ moment, usualMs, doc }) {
    if (!moment) return '';
    const label = labelOf(moment.id, doc);
    const known = typeof usualMs === 'number' && Number.isFinite(usualMs);
    const ms = known ? /** @type {number} */ (usualMs) : TYPICAL_MS[moment.id];
    return ms ? `${label} · ${t('docs.run_usual', { duration: duration(ms) })}` : label; // i18n-ignore
  }

  // the open document's run (docs.js's docs.open: runId, events, pastRuns): its recorded events read again on open, the
  // past write-doc runs of the project read once (their usual durations), a 1 s clock while a moment runs.
  // ctx: { docs, render() } (render: the next step bar, where the moment is shown) → { html, load, moment, push, stop, sync }
  const PAST_RUNS = 20; // the most recent write-doc runs read for the usual durations
  /** @param {any} ctx */
  function create(ctx) {
    /** @type {any} */
    let timer = null;
    /** @type {string | null} */
    let shownId = null;
    const momentOf = (/** @type {any} */ o) => (o?.runId ? current(o.events, Date.now()) : null);
    // #829 Keep the writer's waiting card through the final preparation steps,
    // including the gaps between events, until the document can be edited.
    /** @param {any} o @param {any} m @param {boolean} preparing */
    function preparationCard(o, m, preparing) {
      if (preparing && o.runId && !g.DocsPrimary?.MANUAL_REVIEW && g.DocsInterview?.writingHtml) {
        const last = o.events?.findLast((/** @type {any} */ e) =>
          ENDED.has(e.type) || e.type === 'approval.resolved' || e.type === 'step.finished' && e.step_id === 'draft'
          || e.type === 'step.started' && STEP_MOMENTS[e.step_id] === 'reviewing');
        if (m?.id === 'reviewing' || (last?.type?.startsWith('step.') && !last.error)) {
          return { band: g.DocsInterview.writingHtml(null, { preparing: true }), clock: '', hint: '' };
        }
      }
      return null;
    }

    // the band's markup and the bar's hint of the moment now ('' / '' without one)
    /** @param {any} o */
    function html(o) {
      const next = o?.handoff || o?.writeNext;
      if (next && !o.gate && g.DocsInterview?.waitingHtml) return { band: g.DocsInterview.waitingHtml('', false, next), clock: '', hint: '' };
      const m = momentOf(o);
      shownId = m ? m.id : null;
      const args = { moment: m, usualMs: m && o.pastRuns ? usual(o.pastRuns, m.id) : null, doc: o?.doc };
      const preparing = ['intent', 'spec', 'plan'].includes(o?.doc) && !o.gate && !o.interview;
      const clock = m ? momentHtml({ ...args, usualMs: args.usualMs ?? TYPICAL_MS[m.id] }) : '';
      const closing = closingPlan(o, m?.id === 'merging' ? clock : '');
      if (closing) return { band: closing, clock, hint: '' };
      const waiting = preparationCard(o, m, preparing);
      if (waiting) return waiting;
      let band = bandHtml(args);
      const interim = preparing && !m && betweenSteps(o);
      if (interim && g.DocsInterview?.waitingHtml) band = g.DocsInterview.waitingHtml('', interim.reading, o.doc);
      if (preparing && m?.id === 'reading' && g.DocsInterview?.waitingHtml) band = g.DocsInterview.waitingHtml(clock, true, o.doc);
      if (preparing && m?.id === 'first-draft' && g.DocsInterview?.writingHtml) band = g.DocsInterview.writingHtml(null, { doc: o.doc }, clock);
      return { band, clock, hint: hintText(args) };
    }
    function closingPlan(o, clock) {
      if (o?.doc !== 'plan' || !o.noIssueStep || o.gate || !g.DocsInterview?.planSavingHtml) return '';
      const end = o.events?.findLast((/** @type {any} */ ev) => ENDED.has(ev.type));
      if (end) return '';
      const decision = o.events?.findLast((/** @type {any} */ ev) => ev.type === 'approval.resolved');
      return o.runId && decision && isAccept(decision) ? g.DocsInterview.planSavingHtml(clock) : '';
    }
    function betweenSteps(o) {
      if (!o.runId && !o.creating) return null;
      const last = o.events?.findLast((/** @type {any} */ ev) => ev.type?.startsWith('step.') || ev.type?.startsWith('approval.') || ENDED.has(ev.type));
      if (o.doc !== 'intent' && (o.creating || o.awaitingDraft) && !o.events?.some((/** @type {any} */ e) =>
        ENDED.has(e.type) || e.type === 'approval.requested' || e.type === 'step.failed' || e.error ||
        e.step_id === 'review' || (e.step_id === 'draft' && e.type === 'step.finished'))) return { reading: true };
      if ((!last && (o.creating || o.awaitingDraft)) || (last?.type === 'step.finished' && !last.error && STEP_MOMENTS[last.step_id] === 'reading')) {
        return { reading: !!last || o.doc === 'intent' };
      }
      return null;
    }
    function stop() { if (timer) clearInterval(timer); timer = null; }
    // after an event or a load: a new moment redraws the bar, the clock runs while there is one
    function sync() {
      const o = ctx.docs.open;
      const m = momentOf(o);
      if ((m ? m.id : null) !== shownId) ctx.render();
      if (!m) return stop();
      if (!timer) {
        timer = setInterval(() => {
          const now = momentOf(ctx.docs.open);
          if (!now || now.id !== shownId) return sync();
          for (const el of document.querySelectorAll('[data-testid="docs-run-elapsed"]')) el.textContent = duration(now.elapsedMs);
        }, 1000);
      }
      return undefined;
    }
    /** @param {any} o @param {any} ev */
    function push(o, ev) { (o.events = o.events || []).push(ev); }
    // the run's events so far (a run reopened) and the past runs of the project (write-doc, newest first)
    /** @param {any} o */
    async function load(o) {
      const api = g.api || {};
      if (o.runId) {
        const recorded = (await api.runEvents?.(o.runId).catch(() => [])) || [];
        const seen = new Set(recorded.map((/** @type {any} */ e) => e.seq).filter((/** @type {any} */ s) => s != null));
        o.events = [...recorded, ...(o.events || []).filter((/** @type {any} */ e) => e.seq == null || !seen.has(e.seq))];
        // Reopening mid-interview can miss its start before there is a gate to restore.
        if (ctx.docs.open === o && o.doc === 'intent' && !o.interview && !o.gate && ctx.onPreparing) {
          const last = [...o.events].reverse().find((e) => RUN_ENDED.includes(e.type) || e.type?.startsWith('step.'));
          if (last?.type === 'step.started' && last.step_id === 'interview') ctx.onPreparing(o, last);
        }
      }
      if (!o.pastRuns) {
        /** @type {any[][]} */
        const reading = []; // replaced when read, unless they were given meanwhile (DocsActions.follow)
        o.pastRuns = reading;
        let got = reading;
        try {
          const rows = (await api.listRuns?.({ showSim: true }))?.runs || [];
          // a simulated run's seconds are no usual duration of a real run; a simulated run reads the real ones too (its
          // E2E and screenshots show the durations recorded by real runs)
          const real = !rows.find((/** @type {any} */ r) => r.runId === o.runId)?.mock;
          const mine = rows.filter((/** @type {any} */ r) => g.DocModel?.isWriteDocRun(r) && r.projectId === ctx.docs.projectId && r.runId !== o.runId && !(real && r.mock));
          got = await Promise.all(mine.slice(0, PAST_RUNS).map((/** @type {any} */ r) => api.runEvents(r.runId).catch(() => [])));
        } catch { got = []; }
        if (o.pastRuns === reading) o.pastRuns = got;
      }
      if (ctx.docs.open === o) { shownId = '?'; sync(); } // drawn again with the usual durations
    }
    // Keep the avatar and progress animation mounted across successive writer events.
    function paint(el, band) {
      el.hidden = !band;
      const current = el.querySelector?.('.docs-interview-writing');
      if (!current || !band.includes('docs-interview-writing') || !el.ownerDocument) {
        el.innerHTML = band;
        return;
      }
      const next = el.ownerDocument.createElement('template');
      next.innerHTML = band;
      for (const selector of ['h2', 'p', '.docs-intent-clock']) {
        const field = current.querySelector(selector);
        const value = next.content.querySelector(selector);
        if (!field || !value || field.innerHTML === value.innerHTML) continue;
        if (selector === '.docs-intent-clock' && !value.innerHTML && !next.content.querySelector('[data-preparing]')) continue;
        field.innerHTML = value.innerHTML;
      }
    }
    return { html, load, moment: momentOf, paint, push, stop, sync };
  }

  g.DocsRun = { ...pure, bandHtml, create, hintText, momentHtml };
})(typeof window !== 'undefined' ? window : globalThis);
