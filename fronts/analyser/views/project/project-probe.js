/* global api, errMsg, esc, fmtDur, fmtRelative, openGateOf, selectRun, state, t */
// @ts-check
// #627 The Probe screen of a project (Understand › Probe): the last probe's report told step by step, what it adjusted
// (with Undo), the decisions only shown, and the next probe. window.ProjectProbe = { show(id, project, box), onClick(e),
// onChange(e) }, mounted by project.js in #project-probe-box and drawn again at each of the page's redraws.
// - project-probe's data-state: never (the probe is offered here), loading, running and waiting (a probe of this
//   project is live: a way to its run, no second start), finished, stopped (before the tests), simulated, error (with
//   Try again);
// - the report: probe:report's { report, limits, facts, decisions } (packages/engine/fronts/analyser/areas/probe.js).
//   Each step's outcome has words of its own (outcomeText); what could not run or lacks a tool is never told as the
//   project's fault, and a break nobody could check is never listed as unnoticed. The advice (what_to_do) stays in the language of its run;
// - probe-facts: what was said and what was seen, folded under the number of adjustments made, as in the design;
// - Run now / Run again, the test pull request choice and the limits are packages/ui-kit/probe-start.js's, shared with the
//   offer after Activate; the launch that follows is the live runs' (RunQueue.launch);
// - probe-ask: the design's question to the Oracle about the report, visible and disabled: nothing answers it here yet;
// - probe-schedule: the repository's config_changed trigger of this workflow, as triggers:status tells it.
// - an Undo reaches the project's record the page holds too (keepCommand): Settings opens with the command restored.
// The answer is read when the screen opens and again when a probe of this project ends; a late answer of another
// project draws nothing. Its look: project-probe.css.

(function () {
  const BROKEN_SHOWN = 10;
  const RUN_EVENTS = new Set([
    'approval.requested',
    'approval.resolved',
    'workflow.finished',
    'workflow.started',
  ]);
  // the steps that worked, the ones that ask for something, and the rest (nothing to run, skipped, not asked for)
  const ASKS = new Set([
    'could_not_run',
    'fail',
    'missing_tool',
  ]);
  const LAND = {
    fork: 'project_probe.land_fork',
    local: 'project_probe.land_local',
    remote: 'project_probe.land_remote',
  };

  /**
   * The screen on show: { id, project, box, html, answer, error, reading, again, trigger, startedRun, busy, runError, openPr, factsOpen }.
   * @type {any}
   */
  let cur = null;

  const prose = (/** @type {any} */ text) => window.Question.prose(text);
  const icon = (/** @type {string} */ name) => window.Icons.icon(name);
  // the step's name in the workflow's own texts; a step of another time, its id
  const stepName = (/** @type {string} */ id) => {
    const key = `workflow_texts.probe_step_${id}`;
    const name = t(key);
    return name === key ? id : name;
  };

  // ---- what the report says ----------------------------------------------------------------------------------------

  /** @param {any} s a row of the report */
  function outcomeText(s) {
    if (s.status === 'pass') {
      // a report saved before #627 has no tries
      const key = { 2: 'worked_second', 3: 'worked_third' }[Number(s.tries)] || 'worked';
      return t(`project_probe.${key}`);
    }
    if (s.status === 'missing_tool') return t('project_probe.missing_tool', { tool: s.tool || '?' });
    const known = { could_not_run: 'could_not_run', none: 'nothing_to_run', not_asked: 'not_asked', skipped: 'skipped' }[s.status];
    return t(`project_probe.${known || 'did_not_work'}`);
  }

  const askedOf = (/** @type {any} */ report) => report.steps.filter((/** @type {any} */ s) => s.status !== 'not_asked');
  /** How many things ask for something: the steps that did not work and the break nobody noticed. @param {any} report */
  const asksOf = (report) => report.steps.filter((/** @type {any} */ s) => ASKS.has(s.status)).length + report.unnoticed.length;

  /** @param {any} report @param {string} kind */
  function headline(report, kind) {
    if (kind !== 'finished') return t(`project_probe.headline_${kind}`);
    const asks = asksOf(report);
    return asks ? t('project_probe.headline_asks', { count: asks }) : t('project_probe.headline_good');
  }

  /** The report in one sentence. @param {any} report @param {string} kind */
  function sentence(report, kind) {
    if (kind !== 'finished') return t(`project_probe.summary_${kind}`);
    const asked = askedOf(report);
    const worked = asked.filter((/** @type {any} */ s) => s.worked).length;
    const time = fmtDur(report.duration_ms);
    const parts = [worked === asked.length ? t('project_probe.summary_all', { time }) : t('project_probe.summary_some', { worked, asked: asked.length, time })];
    if (report.broken_before.length) parts.push(t('project_probe.summary_broken', { count: report.broken_before.length }));
    if (report.unnoticed.length) parts.push(t('project_probe.summary_unnoticed'));
    return `${parts.join('. ')}.`;
  }

  /** @param {any} s @param {any} report */
  function stepHtml(s, report) {
    const ran = !['not_asked', 'skipped'].includes(s.status);
    // the step that breaks one thing on purpose did its work, but what it found asks for something
    const missed = s.id === 'break' && s.status === 'pass' && report.unnoticed.length > 0;
    const tone = missed || ASKS.has(s.status) ? 'asks' : s.status === 'pass' ? 'ok' : 'quiet';
    const glyph = { ok: 'check', asks: missed || s.status === 'fail' ? 'close' : 'wrench', quiet: 'minus' }[tone];
    const waited = s.waited_ms > 0 ? `<span data-testid="probe-step-waited">${esc(t('project_probe.waited', { time: fmtDur(s.waited_ms) }))}</span>` : '';
    return `<li class="probe-row ${tone}" data-testid="probe-step" data-step="${esc(s.id)}" data-status="${esc(s.status)}">
      ${icon(glyph)}
      <div class="probe-row-main"><b>${esc(stepName(s.id))}</b> <span class="probe-row-said" data-testid="probe-step-outcome">${esc(missed ? t('project_probe.nobody_noticed') : outcomeText(s))}</span>
        ${s.what_to_do ? `<p class="probe-row-todo" data-testid="probe-step-todo">${prose(s.what_to_do)}</p>` : ''}</div>
      <span class="probe-row-time">${ran ? `<span data-testid="probe-step-time">${esc(fmtDur(s.duration_ms))}</span>` : ''}${waited}</span></li>`;
  }

  const block = (/** @type {string} */ title, /** @type {string} */ body, attrs = '') => `<section class="probe-block"${attrs}><h3>${esc(title)}</h3>${body}</section>`;

  /** @param {any} report */
  function findingsHtml(report) {
    const broken = report.broken_before;
    const more = broken.length - BROKEN_SHOWN;
    const before = broken.length ? block(t('project_probe.broken_before'), `<ul class="probe-names">${broken.slice(0, BROKEN_SHOWN).map((/** @type {string} */ name) => `<li class="text-cut" title="${esc(name)}">${esc(name)}</li>`).join('')}</ul>
      ${more > 0 ? `<p class="muted small">${esc(t('project_probe.broken_more', { count: more }))}</p>` : ''}`, ' data-testid="probe-broken-before"') : '';
    const brk = report.break;
    if (report.unnoticed.length) return before;
    const checked = brk ? `<p>${prose(t(brk.noticed ? 'project_probe.break_noticed' : 'project_probe.break_unchecked', { file: brk.file }))}</p>` : '';
    return before + (checked && block(t('project_probe.break'), checked));
  }

  // Some reports store the deliberate break separately from the workflow steps.
  /** @param {any} report */
  function missedHtml(report) {
    if (!report.unnoticed.length) return '';
    const step = report.steps.find((/** @type {any} */ s) => s.id === 'break' && s.status === 'pass');
    const entries = report.unnoticed.map((/** @type {any} */ b) => {
      const raw = String(b.description || '');
      const change = raw.startsWith(b.file + ':') && /^(\d+): "([^"]+)" became "([^"]+)"/.exec(raw.slice(b.file.length + 1));
      const file = change ? b.file + ':' + change[1] : b.file;
      const message = change ? t('project_probe.mutation', { from: change[2], to: change[3] }) : '';
      return `<li>${esc(message)}<code class="probe-location">${esc(file)}</code>
        ${raw ? `<details><summary class="probe-fold">${esc(t('project_probe.evidence'))}${icon('chevron-right')}</summary><code>${esc(raw)}</code></details>` : ''}</li>`;
    }).join('');
    return `<div data-testid="probe-unnoticed">
      <h2>${esc(t('project_probe.missed_title'))}</h2>
      <ul class="probe-names">${entries}</ul>
      ${step ? `<span class="probe-row-time">${esc(fmtDur(step.duration_ms))}</span>` : ''}</div>`;
  }

  /** @param {any} report */
  function stepsHtml(report) {
    const attention = [], passed = [], other = [];
    // Keep the report order within each outcome.
    for (const step of report.steps) {
      if (step.id === 'break' && step.status === 'pass' && report.unnoticed.length) continue;
      if (step.status === 'pass') passed.push(step);
      else if (ASKS.has(step.status)) attention.push(step);
      else if (['not_asked', 'skipped'].includes(step.status)) other.push(step);
      else attention.push(step);
    }
    const rows = (/** @type {any[]} */ steps) => steps.map(s => stepHtml(s, report)).join('');
    const fold = (/** @type {any[]} */ steps, /** @type {string} */ key) => {
      if (!steps.length) return '';
      const time = steps.reduce((sum, s) => sum + (s.duration_ms || 0), 0);
      return `<details class="probe-group" data-group="${key}"><summary class="probe-fold">
        ${icon(key === 'passed' ? 'check' : 'minus')}${esc(t('project_probe.' + key, { count: steps.length }))}${icon('chevron-right')}
        <span class="probe-row-time">${time ? esc(fmtDur(time)) : ''}</span></summary>
        <ul class="probe-rows">${rows(steps)}</ul></details>`;
    };
    return `<ul class="probe-rows">${rows(attention)}</ul>${findingsHtml(report)}
      ${fold(passed, 'passed')}${fold(other, other.every(s => s.status === 'not_asked') ? 'not_requested' : 'other_steps')}`;
  }

  /** @param {any} comparison */
  function comparisonText(comparison) {
    if (!comparison || comparison.first) return t('project_probe.first');
    const list = (/** @type {string[]} */ ids) => ids.map(stepName).join(', ');
    const parts = [];
    if (comparison.newly_failing.length) parts.push(t('project_probe.newly_failing', { steps: list(comparison.newly_failing) }));
    if (comparison.fixed.length) parts.push(t('project_probe.fixed', { steps: list(comparison.fixed) }));
    return parts.join(' ') || t('project_probe.same');
  }

  // ---- what was said and what was seen -----------------------------------------------------------------------------

  const command = (/** @type {string} */ label, /** @type {string} */ value) => `<div class="probe-said"><span>${esc(t(label))}</span><code class="text-cut" title="${esc(value)}">${esc(value)}</code></div>`;

  /** @param {any} f */
  function factText(f) {
    const when = f.at ? fmtRelative(f.at) : '';
    if (f.status === 'seen') return t('project_probe.only_seen');
    if (f.undo) return t('project_probe.adjusted', { when });
    if (f.status === 'checked') return t('project_probe.checked', { when });
    return t(f.status === 'different' ? 'project_probe.kept' : 'project_probe.not_checked');
  }

  /** @param {any} f */
  function factHtml(f) {
    const said = f.said ?? f.value;
    const undo = f.undo ? `<button type="button" class="link-btn probe-quiet" data-probe-act="undo" data-key="${esc(f.key)}" data-testid="probe-fact-undo" aria-label="${esc(`${t('common.undo')}: ${t(`project_probe.${f.key}`)}`)}">${esc(t('common.undo'))}</button>` : '<span></span>';
    return `<li class="probe-row ${f.status === 'checked' ? 'ok' : 'quiet'}" data-testid="probe-fact" data-key="${esc(f.key)}">
      ${icon(f.status === 'checked' ? 'check' : 'minus')}
      <div class="probe-row-main"><b>${esc(t(`project_probe.${f.key}`))}</b> <span class="probe-row-said">${esc(factText(f))}</span>
        ${said ? command('project_probe.you_said', said) : ''}${f.seen ? command('project_probe.i_saw', f.seen) : ''}</div>${undo}</li>`;
  }

  /** A decision's name and saved value, in the import's own words. @param {any} d @param {any} project */
  function decisionTexts(d, project) {
    // the settings do not say whether the person works alone: the team's words
    const say = (/** @type {string} */ key) => window.ImportRules.platformWords(t(key, { count: 2 }), project?.platform, project?.repo);
    if (d.key === 'how_changes_land') return [say('project_import.fact_landing'), LAND[/** @type {keyof typeof LAND} */ (d.value)] ? say(LAND[/** @type {keyof typeof LAND} */ (d.value)]) : ''];
    return [say(`project_import.${d.key}_short`), d.value ? say(`project_import.${d.key}_${d.value}_title`) : ''];
  }

  /** @param {any} d @param {any} project */
  function decisionHtml(d, project) {
    const [name, value] = decisionTexts(d, project);
    return `<li class="probe-row quiet" data-testid="probe-decision" data-key="${esc(d.key)}">${icon('minus')}
      <div class="probe-row-main"><b>${esc(name)}</b> <span class="probe-row-said">${esc(value || t('project_probe.not_set'))}</span>
        <p>${esc(t(d.status === 'cannot_see' ? 'project_probe.cannot_see' : 'project_probe.not_checked'))}</p></div><span></span></li>`;
  }

  /** The facts and the decisions, folded under what the probe adjusted. */
  function saidAndSeenHtml() {
    const { facts, decisions } = cur.answer;
    const adjusted = facts.filter((/** @type {any} */ f) => f.undo).length;
    const label = adjusted ? t('project_probe.adjustments', { count: adjusted }) : t('project_probe.adjustments_none');
    const rows = facts.map(factHtml).join('') + decisions.map((/** @type {any} */ d) => decisionHtml(d, cur.project)).join('');
    return `<details class="probe-adjustments" data-testid="probe-facts"${cur.factsOpen ? ' open' : ''}>
      <summary class="probe-fold" data-probe-act="facts" data-testid="probe-facts-toggle">${esc(label)}${icon('chevron-right')}</summary><h3>${esc(t('project_probe.said_and_seen'))}</h3><ul class="probe-rows">${rows}</ul></details>`;
  }

  // ---- the next probe ----------------------------------------------------------------------------------------------

  /** The schedule: on | off | none, or unknown when it could not be read; '' until it is. */
  function scheduleState() {
    const s = cur.trigger;
    if (s === undefined) return '';
    if (!s) return 'unknown';
    const declared = (s.rules || []).some((/** @type {any} */ r) => r.on === 'config_changed' && window.RunQueue.isProbe({ workflow: r.workflow }));
    return !declared ? 'none' : s.enabled && s.intervalMs > 0 ? 'on' : 'off';
  }

  function scheduleHtml() {
    const is = scheduleState();
    return is ? `<p class="probe-schedule" data-testid="probe-schedule" data-state="${is}">${prose(t(`project_probe.schedule_${is}`))}</p>` : '';
  }

  /** @param {string} label */
  const runButton = (label) => `<button type="button" class="btn primary" data-probe-act="run" data-testid="probe-run"${cur.project ? '' : ' disabled'}${cur.busy ? ' aria-disabled="true"' : ''}>${esc(t(label))}</button>`;
  /** @param {boolean} compact */
  const choice = (compact) => window.ProbeStart.choiceHtml(cur.project, { checked: cur.openPr, compact, testid: 'probe-open-pr' });
  const limits = () => `<p class="probe-limits" data-testid="probe-limits">${esc(window.ProbeStart.limitsText(cur.answer?.limits))}</p>`;
  const refusal = () => (cur.runError ? `<p class="error" role="alert" data-testid="probe-run-error">${esc(cur.runError)}</p>` : '');
  const openRun = (/** @type {string} */ runId) => `<button type="button" class="link-btn probe-quiet" data-probe-act="open-run" data-run="${esc(runId)}" data-testid="probe-open-run">${esc(t('project_probe.view_run'))}</button>`;

  // ---- the states --------------------------------------------------------------------------------------------------

  /** The live probe of the project shown, or null; the one started here counts before its project is known. */
  function liveProbe() {
    for (const v of state.runs.values()) {
      const r = v.run;
      if (r?.status === 'running' && window.RunQueue.isProbe(r) && (r.projectId === cur.id || r.id === cur.startedRun)) return v;
    }
    return null;
  }

  /** @param {any} live */
  function stateOf(live) {
    if (live) return live.approvals.size ? 'waiting' : 'running';
    if (cur.error) return 'error';
    if (!cur.answer) return 'loading';
    const report = cur.answer.report;
    return !report ? 'never' : report.simulated ? 'simulated' : report.complete === false ? 'stopped' : 'finished';
  }

  /** @param {any} report */
  function reportHtml(report) {
    const kind = report.simulated ? 'simulated' : report.complete === false ? 'stopped' : 'finished';
    const asked = askedOf(report);
    const worked = asked.filter((/** @type {any} */ s) => s.worked).length;
    const missed = missedHtml(report);
    const advice = missed && kind === 'finished' && asksOf(report) === report.unnoticed.length && !report.broken_before.length;
    const progress = kind === 'finished' && asked.length ? `<div class="probe-progress">
      <div class="probe-meter" aria-hidden="true">${asked.map((/** @type {any} */ step) => `<i class="${step.worked ? 'done' : ''}"></i>`).join('')}</div>
      <span>${esc(t('project_probe.progress', { worked, total: asked.length }))}</span></div>` : '';
    const attention = asksOf(report) > 0;
    return `<p class="probe-when">${esc(t('project_probe.when', { when: fmtRelative(report.finished_at), time: fmtDur(report.duration_ms) }))}</p>
      <section class="probe-top">
        <div class="probe-score${attention ? ' probe-attention' : ''}">
          <p class="probe-headline">${attention ? icon('alert') : ''}${esc(headline(report, kind))}</p>
          ${missed}${missed && !advice ? `<p>${esc(t('project_probe.next_test'))}</p>` : ''}</div>
        <div class="probe-oracle"><span class="probe-face" aria-hidden="true">${window.Robots.svg('oracle', probeFace(report), { visor: true })}</span>
          <p class="probe-balloon balloon-tail" data-testid="probe-summary">${esc(advice ? t('project_probe.next_test') : sentence(report, kind))}</p>
          <button type="button" class="probe-ask" data-testid="probe-ask" title="${esc(t('project_probe.ask_soon'))}" disabled>${esc(t('project_probe.ask'))}</button></div>
        <div class="probe-details">
          ${block(t('project_probe.what_happened'), progress + stepsHtml(report))}
          ${saidAndSeenHtml()}
          <p class="probe-foot" data-testid="probe-comparison">${esc(comparisonText(report.comparison))}</p></div>
      </section>`;
  }

  // the live probe's strip over the report before it, or alone at the first one
  /** @param {any} live @param {string} is */
  const liveHtml = (live, is) => `<div class="probe-live" role="status"><span class="probe-live-text">${esc(t(`project_probe.live_${is}`))}</span>${openRun(live.run.id)}</div>`;

  const neverHtml = () => `<div class="probe-never">
      ${window.ProbeStart.pitchHtml(`<h3 class="probe-never-title">${esc(t('project_probe.never'))}</h3>`)}
      ${choice(false)}${limits()}${refusal()}${runButton('probe_start.run_now')}</div>`;

  /** @param {string} is @param {any} live */
  function bodyHtml(is, live) {
    const report = cur.answer?.report;
    if (live) return liveHtml(live, is) + (report ? reportHtml(report) : '');
    if (is === 'loading') return `<p class="muted" role="status">${esc(t('project_probe.loading'))}</p>`;
    if (is === 'error') {
      return `<div class="alert alert-warning" role="alert"><div class="alert-body"><strong class="alert-title">${esc(t('project_probe.read_failed'))}</strong><p class="small">${esc(cur.error)}</p></div>
        <div class="alert-actions"><button type="button" class="btn sm" data-probe-act="retry" data-testid="probe-retry">${esc(t('project_probe.try_again'))}</button></div></div>`;
    }
    if (is === 'never') return neverHtml() + scheduleHtml();
    return `<div class="probe-options" id="probe-options"${cur.options ? '' : ' hidden'}>${choice(true)}${runButton('probe_start.run_now')}</div>${refusal()}${reportHtml(report)}${block(t('project_probe.next'), `<div class="probe-next">${limits()}</div>${scheduleHtml()}`)}`;
  }

  function html() {
    const live = liveProbe();
    const is = stateOf(live);
    const buttons = ['finished', 'simulated', 'stopped'].includes(is) ? `${openRun(cur.answer.report.run_id)}<button class="btn sm" type="button" data-probe-act="options" data-testid="probe-options" aria-controls="probe-options" aria-expanded="${!!cur.options}">${esc(t('project_probe.run_again'))}</button>` : '';
    return `<div class="probe-screen" data-testid="project-probe" data-state="${is}">
      <header class="probe-head"><h1 class="probe-title" tabindex="-1">${icon('comet')}${esc(t('nav.item.probe'))}</h1><span class="spacer"></span>${buttons}</header>
      ${bodyHtml(is, live)}</div>`;
  }

  // drawn only when something changed: the focus stays on the same control, or goes to the title when it is gone
  function draw() {
    if (!cur?.box) return;
    const next = html();
    if (next === cur.html && cur.box.firstElementChild) return;
    const focused = cur.box.contains(document.activeElement) ? /** @type {HTMLElement} */ (document.activeElement) : null;
    const { testid, key } = focused?.dataset || {};
    const opened = [...cur.box.querySelectorAll('.probe-group[open]')].map(el => el.dataset.group);
    cur.html = next;
    cur.box.innerHTML = next;
    for (const group of cur.box.querySelectorAll('.probe-group')) group.open = opened.includes(group.dataset.group);
    if (!focused) return;
    const same = testid && [...cur.box.querySelectorAll(`[data-testid="${testid}"]`)].find((el) => el.dataset.key === key);
    (same || cur.box.querySelector('.probe-title')).focus({ preventScroll: true });
  }

  // ---- reading and acting ------------------------------------------------------------------------------------------

  async function load() {
    const mine = cur;
    // asked again while it reads (a probe ended meanwhile): that answer may be the old one, so it is read once more
    if (mine.reading) { mine.again = true; return; }
    mine.reading = true;
    mine.error = null;
    draw();
    const [answer, trigger] = await Promise.allSettled([api.probeReport({ projectId: mine.id }), api.triggersStatus(mine.id)]);
    mine.reading = false;
    if (mine.again) {
      mine.again = false;
      if (cur === mine) await load();
      return;
    }
    if (answer.status === 'fulfilled') mine.answer = answer.value;
    else mine.error = errMsg(answer.reason);
    mine.trigger = trigger.status === 'fulfilled' ? trigger.value : null;
    if (cur === mine) draw();
  }

  /** @param {HTMLElement} button */
  async function run(button) {
    const mine = cur;
    if (mine.busy || !mine.project || liveProbe()) return;
    const from = button.getBoundingClientRect(); // the button goes away once the probe is live
    Object.assign(mine, { busy: true, runError: null });
    draw();
    try {
      mine.startedRun = await window.ProbeStart.start({ project: mine.project, openPr: mine.openPr });
      mine.options = mine.openPr = false;
      window.RunQueue.launch(mine.startedRun, from);
    } catch (e) {
      mine.runError = errMsg(e);
    }
    mine.busy = false;
    if (cur === mine) draw();
  }

  /** The record the page holds follows the command put back. @param {string} id @param {{ key: string, value: string } | undefined} fact */
  function keepCommand(id, fact) {
    if (!fact) return;
    const kept = (/** @type {any} */ p) => (p?.id === id ? { ...p, runDefaults: { ...p.runDefaults, [fact.key]: fact.value || null } } : p);
    state.projects = (state.projects || []).map(kept);
    if (state.pv?.id === id) state.pv.project = kept(state.pv.project);
  }

  /** @param {string} key */
  async function undo(key) {
    const mine = cur;
    if (mine.busy) return;
    mine.busy = true;
    try {
      mine.answer = await api.undoProbeAdjustment({ projectId: mine.id, key });
      keepCommand(mine.id, mine.answer.facts.find((/** @type {any} */ f) => f.key === key));
    } catch (e) { window.showToast(t('project_probe.undo_failed'), errMsg(e)); }
    mine.busy = false;
    if (cur === mine) draw();
  }

  /** @param {string} runId */
  function openProbeRun(runId) {
    const v = state.runs.get(runId);
    if (v?.approvals.size) openGateOf(runId);
    else if (v) selectRun(runId);
    else window.openPastRun(runId);
  }

  /** @type {Record<string, (el: HTMLElement) => any>} */
  const ACTS = {
    // the browser folds it right after the click; kept for the next redraw
    facts: (el) => { cur.factsOpen = !/** @type {HTMLDetailsElement} */ (el.parentElement).open; },
    'open-run': (el) => openProbeRun(el.dataset.run || ''),
    options: () => { cur.options = !cur.options; draw(); },
    retry: () => load(),
    run: (el) => run(el),
    undo: (el) => undo(el.dataset.key || ''),
  };

  /** A click on the page; true when it was one of this screen's. @param {any} e */
  function onClick(e) {
    const el = cur && e.target.closest('[data-probe-act]');
    if (!el) return false;
    ACTS[el.dataset.probeAct](el);
    return true;
  }

  /** @param {any} e */
  function onChange(e) {
    const box = cur && e.target.closest('[data-testid="probe-open-pr"]');
    if (!box) return false;
    cur.openPr = box.checked;
    return true;
  }

  // a probe of this project started, asked, was answered or ended: after the page's own state took the event in
  function onRunEvent(/** @type {any} */ ev) {
    if (!cur || !RUN_EVENTS.has(ev.type)) return;
    setTimeout(() => {
      const r = state.runs.get(ev.run_id)?.run;
      if (!window.RunQueue.isProbe(r) || (r.projectId !== cur.id && ev.run_id !== cur.startedRun)) return;
      if (ev.type === 'workflow.finished') { cur.answer = null; load(); }
      draw();
    }, 0);
  }

  let following = false;
  function follow() {
    if (following) return;
    following = true;
    api.onEvent?.(onRunEvent);
    // back on the screen: a setting or the trigger's switch may have changed elsewhere
    window.addEventListener?.('navigation-view-shown', () => {
      if (cur && state.view === 'project' && state.pv?.tab === 'probe' && state.pv.id === cur.id) load();
    });
  }

  /** @param {string} id @param {any} project @param {HTMLElement} box */
  function show(id, project, box) {
    follow();
    const fresh = cur?.id !== id;
    if (fresh) cur = { again: false, answer: null, busy: false, error: null, factsOpen: false, html: '', id, openPr: false, reading: false, runError: null, startedRun: null, trigger: undefined };
    Object.assign(cur, { box, project });
    if (fresh) load();
    else draw();
  }

  /** @param {any} report */
  function probeFace(report) {
    if (report.simulated) return 'idle';
    if (report.complete === false || report.steps.some((/** @type {any} */ s) => s.status === 'could_not_run')) return 'concerned';
    return asksOf(report) || report.broken_before.length ? 'curious' : 'done';
  }

  // Never invite someone to an older report if this probe stopped before writing one.
  window.Actions.register('runResult:probe', async (/** @type {any} */ run) => {
    if (!window.Actions.has('openProject')) return null;
    const projectId = run.projectId;
    const answer = await api.probeReport({ projectId }).catch(() => null);
    const report = answer?.report;
    if (!report || report.run_id !== run.id) return null;
    const missed = !report.simulated && report.complete !== false && report.unnoticed.length > 0;
    const kind = report.simulated ? 'simulated' : report.complete === false ? 'stopped' : 'finished';
    const face = probeFace(report);
    return {
      face,
      title: t(missed ? 'project_probe.result_interesting' : 'project_probe.result_ready'),
      message: missed ? t('project_probe.result_missed') : sentence(report, kind),
      label: t('project_probe.result_open'),
      open: () => window.Actions.call('openProject', projectId, { tab: 'probe' }),
    };
  });

  window.ProjectProbe = {
    onChange,
    onClick,
    show,
  };
})();
