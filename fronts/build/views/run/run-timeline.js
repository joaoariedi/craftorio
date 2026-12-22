// @ts-check
// The Overview timeline uses the same visit trail for live and replayed runs.
// Never infer a pause or a CI wait from a gap between recorded visits.
(() => {
  const palette = ['info', 'accent', 'purple', 'green', 'amber', 'orange', 'muted'];
  const stamp = (value) => typeof value === 'number' ? value : Date.parse(value);
  const icon = (name) => window.Icons.icon(name);
  const duration = (ms) => RunMetrics.duration(ms);
  const interval = (s) => `${timeOf(s.start)} – ${timeOf(s.end)} · ${duration(s.end - s.start)}`;

  // Match the header's station keys and its loose-step and gate round rules (#209).
  // Older recordings without a pipeline still have their workflow groups or individual visits.
  function phasesOf(run) {
    const stations = new Map((run.pipeline || []).map(st => [st.key, st]));
    const groups = stations.size ? RunProgress.stationGroups(run.pipeline) : run.groups;
    const phases = [], index = new Map(), visits = new Map();
    for (const chip of RunProgress.progressGroups(run.steps, groups, run.status)) {
      if (!index.has(chip.key)) {
        const st = chip.grouped && stations.get(chip.name) || chip;
        const title = RunProgress.stationLabel(st, t, agentLabel, run.stepNames);
        const color = st.gate || st.human ? 'yellow' : palette[phases.length % palette.length];
        index.set(chip.key, phases.length);
        phases.push({ color, title });
      }
      for (const visit of chip.steps) visits.set(visit, { phase: index.get(chip.key), round: chip.round });
    }
    return { phases, visits };
  }

  function spansWithCiWaits(run, steps, now) {
    // Keep the original visit index for the drawer. Additional poll intervals
    // contribute time, never another visit, retry, failure or human decision.
    const spans = [...steps];
    for (const item of steps) {
      if (item.s.step !== 'ci') continue;
      const sleeps = run.ciWaits?.get(item.s.visit || 1) || [];
      let wait;
      for (const sleep of sleeps) {
        const until = Math.min(sleep.end, Number.isFinite(now) ? now : sleep.end);
        if (until <= sleep.start) continue;
        const name = t('run.timeline_ci_wait');
        if (sleep.start < item.end && until > item.start) { item.name = name; item.hasWait = true; }
        const from = Math.max(item.end, sleep.start);
        if (until <= from) continue;
        if (wait && from <= wait.end + 2000) wait.end = Math.max(wait.end, until);
        else {
          wait = { ...item, start: from, end: until, name, polling: true };
          spans.push(wait);
        }
      }
    }
    spans.sort((a, b) => a.start - b.start);
    return spans;
  }

  function timeline(run) {
    const { phases, visits } = phasesOf(run);
    const live = run.status === 'running' && !run.finishedAt;
    const now = live ? Date.now() : stamp(run.finishedAt);
    const steps = [];
    (run.steps || []).forEach((s, i) => {
      const start = stamp(s.ts ?? s.startedAt);
      const open = s.status === 'running' || s.status === 'waiting';
      const finish = open ? now : s.finishedAt ? stamp(s.finishedAt) : start + s.durationMs;
      if (!Number.isFinite(start) || !Number.isFinite(finish) || finish < start) return;
      const { phase, round } = visits.get(s);
      steps.push({ i, start, end: finish, phase, round, s, name: agentLabel(s.step, run.stepNames) });
    });
    if (!steps.length) return null;
    steps.sort((a, b) => a.start - b.start);
    const spans = spansWithCiWaits(run, steps, now);
    const origin = stamp(run.startedAt);
    const start = Number.isFinite(origin) ? Math.min(origin, steps[0].start) : steps[0].start;
    let end = Number.isFinite(now) ? now : start;
    let cursor = start, covered = 0;
    const passes = [], points = [], failed = new Set(), counts = Array(phases.length).fill(0);
    for (const item of spans) {
      const { phase, round, s, name } = item;
      const prev = passes.at(-1);
      const mark = (at, label, color, symbol) => points.push({ at, label, color, symbol, item });
      end = Math.max(end, item.end);
      covered += Math.max(0, item.end - Math.max(cursor, item.start));
      cursor = Math.max(cursor, item.end);
      const polling = !!(item.polling || item.hasWait);
      if (prev && prev.polling === polling && prev.phase === phase && prev.round === round && item.start <= prev.end + 2000) {
        prev.end = Math.max(prev.end, item.end);
        prev.items.push(item);
      } else {
        const { color, title } = phases[phase];
        const label = polling ? name : t('run.timeline_pass', { name: title, number: round });
        passes.push({ phase, round, color, label, polling, start: item.start, end: item.end, items: [item] });
      }
      if (item.polling) continue;
      // Returning via a loose step does not count as a new visit to the group.
      if (s.status !== 'skipped') {
        if (failed.delete(s.step)) mark(item.start, t('run.timeline_retry', { name }), 'accent', 'refresh');
        else if (RunMetrics.stepType(s) === 'human') mark(item.start, s.status === 'waiting' ? t('run.timeline_waiting') : name, 'yellow', 'user');
        else if (round > 1 && round > counts[phase]) mark(item.start, t('run.timeline_return', { name: phases[phase].title }), 'accent', 'refresh');
        if (s.status === 'failed') {
          mark(item.end, t('run.timeline_failure', { name }), 'red', 'circle-alert');
          failed.add(s.step);
        }
      }
      counts[phase] = round;
    }
    points.sort((a, b) => a.at - b.at);
    if (run.status === 'success') points.push({ at: end, label: t('run.timeline_complete'), color: 'green', symbol: 'circle-check', item: steps.at(-1) });
    return { steps, start, elapsed: end - start, covered, passes, points, counts, phases };
  }

  function content(run, data) {
    if (!data) return `<p class="small muted">${run.steps?.length ? t('run.timeline_missing') : t('run.timeline_empty')}</p>`;
    const { elapsed, start, passes, points, counts, covered, steps, phases } = data;
    const pct = (ms) => (100 * ms / Math.max(1, elapsed)).toFixed(4) + '%';
    const bars = passes.map((p, i) => {
      const label = esc(p.label + ' · ' + interval(p));
      return `<span style="left:${pct(p.start - start)};width:${pct(p.end - p.start)};--phase:var(--${p.color})" title="${label}">
        <button type="button" data-testid="run-timeline-pass" data-pass="${i}" aria-label="${label}"></button></span>`;
    }).join('');
    const legend = phases.map(({ color, title }, i) => counts[i] ? `<button type="button" data-testid="run-timeline-phase" data-phase="${i}"><i style="background:var(--${color})"></i>${esc(title)}</button>` : '').join('');
    const ticks = elapsed ? [0, 1, 2, 3, 4].map(i => `<span>${duration(elapsed * i / 4)}</span>`).join('') : '';
    const markers = points.map((p, i) => {
      const label = esc(timeOf(p.at) + ' · ' + p.label);
      return `<button type="button" class="run-timeline-mark" data-testid="run-timeline-marker" data-point="${i}" title="${label}" aria-label="${label}"
        style="color:var(--${p.color});--at:${pct(p.at - start)}">${icon(p.symbol)}</button>`;
    }).join('');
    const line = (p, i) => `<button type="button" data-testid="run-timeline-event" data-point="${i}"><time>${timeOf(p.at)}</time><i style="color:var(--${p.color})">${icon(p.symbol)}</i><span class="text-prose">${esc(p.label)}</span>${icon('chevron-right')}</button>`;
    const events = points.length > 3
      ? points.slice(0, 3).map(line).join('') + `<details><summary data-testid="run-timeline-all">${t('run.timeline_all', { count: points.length })}</summary>${points.slice(3).map((p, i) => line(p, i + 3)).join('')}</details>`
      : points.map(line).join('');
    const location = run.inputs?.tests_where;
    const metric = (name, value) => `<div><dt>${name}</dt><dd>${value}</dd></div>`;
    const longest = steps.reduce((a, b) => a.end - a.start >= b.end - b.start ? a : b);
    return `<div class="run-timeline-strip">${markers}<div class="run-timeline-bars">${bars}</div></div>
      <div class="run-timeline-ticks">${ticks}</div><div class="run-timeline-legend">${legend}</div>
      <div class="run-timeline-info">
        <div class="run-timeline-events">${events ? `<h4>${t('run.timeline_occurrences')}</h4>${events}` : ''}
          ${steps.length !== run.steps.length ? `<p class="muted small">${t('run.timeline_missing')}</p>` : ''}</div>
        <dl>${metric(t('run.timeline_steps'), duration(covered))}
          ${metric(t('run.timeline_between'), duration(elapsed - covered))}
          ${metric(t('run.timeline_humans'), steps.filter(({ s }) => RunMetrics.stepType(s) === 'human').length)}
          ${location === 'ci' || location === 'local' ? metric(t('run.timeline_suites'), location === 'ci' ? t('run.timeline_ci') : t('run.timeline_local'))
            : metric(t('run.timeline_longest'), duration(longest.end - longest.start))}</dl>
      </div>`;
  }

  /** @type {{ el: HTMLDivElement, runId: string } | null} */
  let sheet = null;

  function close(restore = false) {
    if (!sheet) return;
    window.Dialog.close(sheet.el, { restore });
    sheet.el.remove();
    sheet = null;
  }

  function render(run) {
    if (sheet && sheet.runId !== run.id) close();
    const data = timeline(run);
    const more = data && data.points.length > 3 ? `<button type="button" class="run-timeline-more" hidden>${t('run.timeline_all', { count: data.points.length })}</button>` : '';
    return `<section class="run-timeline" data-testid="run-overview-timeline"><h3>${t('run.timeline_title')}${more}</h3>${content(run, data)}</section>`;
  }

  // Keep each event at its recorded time. Stack nearby buttons by actual strip
  // width, including clamped endpoints. Dense bursts keep the latest three
  // levels and offer the complete list, rather than growing the chart forever.
  function arrangeMarkers(strip) {
    if (!strip.parentElement) return;
    const marks = Array.from(strip.querySelectorAll('.run-timeline-mark')).reverse();
    const more = strip.parentElement.querySelector('.run-timeline-more');
    const width = strip.clientWidth;
    if (!width || !marks.length) return;
    const ends = [];
    let overflow = false;
    for (const mark of marks) {
      const x = Math.max(13, Math.min(width - 13, parseFloat(mark.style.getPropertyValue('--at')) * width / 100));
      let row = ends.findIndex(right => right - x >= 32);
      if (row < 0) row = ends.length;
      mark.hidden = row >= 3;
      if (mark.hidden) { overflow = true; continue; }
      ends[row] = x;
      mark.style.setProperty('--lift', row * 32 + 'px');
    }
    strip.style.setProperty('--extra', (ends.length - 1) * 32 + 'px');
    if (more) more.hidden = !overflow;
  }

  function bind(container, run, { openStep }) {
    const box = container.querySelector('.run-timeline');
    if (!box) return;
    const strip = box.querySelector?.('.run-timeline-strip');
    container._timelineSize?.disconnect();
    if (strip && typeof ResizeObserver !== 'undefined') {
      container._timelineSize = new ResizeObserver(() => arrangeMarkers(strip));
      container._timelineSize.observe(strip.querySelector('.run-timeline-bars'));
    }
    if (strip) arrangeMarkers(strip);
    box.onclick = (event) => {
      const button = event.target.closest('button');
      if (!button) return;
      if (button.classList?.contains('run-timeline-more')) {
        const details = box.querySelector('.run-timeline-events details');
        details.open = true;
        const summary = details.querySelector('summary');
        summary.focus({ preventScroll: true });
        summary.scrollIntoView?.({ block: 'nearest' });
        return;
      }
      const { phase, pass, point } = button.dataset;
      const data = timeline(run);
      if (!data) return;
      const { passes, points, phases } = data;
      const selected = points[point];
      const spans = selected ? [] : pass != null ? [passes[pass]] : passes.filter(p => p.phase === Number(phase));
      if (!selected && !spans[0]) return;
      const title = selected ? selected.label : pass != null ? spans[0].label : phases[phase].title;
      const visit = ({ s, i, name, start, end }) => {
        const label = t('run.timeline_visit', { name, number: s.visit || 1 });
        const agents = (s.agents || []).map(a => agentLabel(a.agent, run.agentNames)).join(' · ');
        return `<button type="button" data-testid="run-timeline-visit" data-visit="${i}"><span class="text-prose">${esc(label)}
          <small>${esc(interval({ start, end }))}</small>${agents ? `<small>${esc(agents)}</small>` : ''}</span>${icon('chevron-right')}</button>`;
      };
      if (!sheet) {
        const el = document.createElement('div');
        el.className = 'modal hidden';
        el.setAttribute('role', 'dialog');
        el.setAttribute('aria-modal', 'true');
        document.body.appendChild(el);
        sheet = { el, runId: run.id };
      }
      const dialog = sheet.el;
      dialog.setAttribute('aria-label', title);
      dialog.innerHTML = `<section class="run-timeline-sheet"><header><h3 class="text-prose">${esc(title)}</h3>
        <button class="btn ghost sm" type="button" data-testid="run-timeline-close" data-dialog-cancel aria-label="${t('common.close')}">${icon('close')}</button></header>
        ${selected ? visit(selected.item) : spans.map(p => `<h4>${esc(interval(p))}</h4>${p.items.map(visit).join('')}`).join('')}</section>`;
      dialog.onclick = (e) => {
        const target = /** @type {Element | null} */ (e.target)?.closest('button');
        if ((!target && e.target !== dialog) || sheet?.el !== dialog) return;
        close(true);
        if (target?.dataset.visit != null) openStep(Number(target.dataset.visit));
      };
      window.Dialog.open(dialog, { opener: button });
    };
  }

  window.RunTimeline = { render, bind, close };
})();
