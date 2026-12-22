// @ts-check
// Diagnostic visits use the same outcomes and timeline as Overview. Decisions and
// public turns come from Activity. Technical events stay available below the log.
window.RunDiagnostics = (() => {
  const icon = name => Icons.icon(name);
  const stamp = value => typeof value === 'number' ? value : Date.parse(value);
  const clock = ts => Number.isFinite(ts) ? timeOf(ts) : '—';
  const kind = step => ({
    machine: ['cog', t('run.diagnostics_machine')], ai: ['bot', t('run.metrics_ai')],
    human: ['user', t('run.diagnostics_human')], skip: ['chevron-right', t('run.diagnostics_skip')],
  })[RunMetrics.stepType(step)] || ['info', t('run.metrics_unknown')];
  const label = (step, run) => {
    const name = agentLabel(step.step, run.stepNames);
    return step.visit > 1 ? t('run.timeline_visit', { name, number: step.visit }) : name;
  };

  function visitRow(step, index, run) {
    const [glyph, type] = kind(step);
    const open = step.status === 'running' || step.status === 'waiting';
    const duration = !open && Number.isFinite(step.durationMs) ? RunMetrics.duration(step.durationMs) : '—';
    const status = window.RunOverview.visitStatus(step);
    return `<li data-result="${esc(status)}"><button type="button" class="rd-step" data-testid="run-diagnostic-step" data-rd-step="${index}" aria-haspopup="dialog">
      <time>${clock(stamp(step.ts ?? step.startedAt))}</time>${icon(glyph)}<b class="text-prose">${esc(label(step, run))}</b>
      <small>${type}</small>${StatusPill.statusPill(status)}<time>${duration}</time>${icon('chevron-right')}</button></li>`;
  }

  function evidence(review) {
    const tasks = Array.isArray(review.tasks) ? review.tasks : [];
    const task = item => {
      const status = item.status === 'done' ? t('run.diagnostics_confirmed') : item.status === 'missing'
        ? t('run.diagnostics_pending') : t('run.diagnostics_unconfirmed');
      return `<li><b>${status}</b> · ${esc(item.task || '')}${item.evidence ? `<p>${esc(item.evidence)}</p>` : ''}</li>`;
    };
    const action = review.recommendation?.action;
    const rec = action === 'accept' ? t('run.diagnostics_accept') : action === 'reopen' ? t('run.diagnostics_reopen') : '';
    return (rec ? `<p><b>${esc(rec)}</b></p>` : '') + (tasks.length
      ? `<details><summary>${t('run.diagnostics_evidence')} (${tasks.length})</summary><ul>${tasks.map(task).join('')}</ul></details>` : '');
  }

  function history(rows, events, reviews) {
    const messages = [];
    const oracle = t('run.diagnostics_oracle');
    for (const item of rows) {
      if (item.id.startsWith('gate:')) {
        messages.push({ ts: item.start, name: t('run.diagnostics_gate'), text: item.text || item.stepName });
        if (item.decision) messages.push({ ts: item.end, name: item.agent ? agentLabel(item.agent) : t('run.diagnostics_owner'), text: item.decision, human: !item.agent });
      } else if (item.agent === 'supervisor' && (item.text || item.decision)) {
        messages.push({ ts: item.end, name: t('run.diagnostics_supervisor'), text: [item.text, item.decision].filter(Boolean).join('\n') });
      }
    }
    for (const event of events) {
      if (event.type === 'oracle.gate_analysis' && event.text) messages.push({ ts: stamp(event.ts), name: oracle, text: event.text });
    }
    for (const review of reviews) messages.push({ ts: stamp(review.ts), name: oracle, text: review.text || '', more: evidence(review) });
    const card = m => {
      const [first, ...rest] = m.text.split('\n');
      const short = first.length > 160 ? first.slice(0, 160) + '…' : first;
      const full = rest.length || short !== first ? `<details><summary><span class="rd-more">${t('run.diagnostics_more')}</span><span class="rd-less">${t('supervisor.collapse')}</span></summary><p>${esc(m.text)}</p></details>` : '';
      return `<article class="${m.human ? 'rd-human' : ''}"><header><b>${m.name}</b><time>${clock(m.ts)}</time></header>
        <span class="rd-preview">${esc(short)}</span>${full}${m.more || ''}</article>`;
    };
    return messages.sort((a, b) => a.ts - b.ts).map(card).join('') || `<p class="muted small">${t('run.diagnostics_no_history')}</p>`;
  }

  function conversation(box, run) {
    if (run.mock || typeof api.askOracleQuestion !== 'function' || !window.Question?.mount) {
      if (run.mock) box.innerHTML = `<p class="small muted">${t('run.diagnostics_oracle_mock')}</p>`;
      return;
    }
    const ask = async question => {
      const view = selectedView();
      const gates = view?.run?.id === run.id && !view.past ? [...(view.approvals?.values() || [])] : [];
      const gate = gates.length === 1 ? gates[0] : null;
      if (gate?.step_id === 'developer_check' && !gate.resolved && !gate.closed) {
        const shape = gateShapeOf(gate);
        const askGate = runQuestionHandler(box, gate, runOracleAdvice(gate.oracleAdvice, shape.options) || {},
          shape, view.run, gate.approval_id, view);
        if (askGate) return askGate(question);
      }
      if (view?.run?.id === run.id && view.run.status === 'failed') {
        const askFailure = runQuestionHandler(box, null, view.run.oracleAdvice || {}, null, view.run, run.id, view);
        if (askFailure) return askFailure(question);
      }
      const answer = await api.askOracleQuestion({
        screen: 'run', subject: { id: run.id, kind: 'run' }, question,
        title: run.workflow || run.id, lang: window.I18n.getLanguage(), options: [],
        facts: { step: current.run.steps.at(-1)?.step },
      });
      return answer?.text || window.OracleReadyAnswers.plainAnswer('failed');
    };
    return window.Question.mount(box, { keepHistory: true, historyNode: box.parentElement.querySelector('.rd-stream'), askLabel: t('run.oracle_ask'), ask });
  }

  let sheet;
  let current;
  function dismiss(restore = true) {
    if (!sheet) return;
    window.Dialog.close(sheet, { restore });
    sheet.remove();
    sheet = null;
  }

  function close() {
    dismiss(false);
    if (!current) return;
    current.chat?.destroy();
    window.RunActivity.close();
    window.RunTimeline.close();
    current = null;
  }

  function result(step, events) {
    const finish = events.find(e => e.type === 'step.finished' && e.step_id === step.step && (e.visit || 1) === (step.visit || 1));
    const start = stamp(step.ts ?? step.startedAt);
    const end = stamp(finish?.ts);
    const times = [Number.isFinite(start) ? clock(start) : t('run.diagnostics_missing_start'),
      Number.isFinite(end) ? clock(end) : t('run.diagnostics_missing_end')];
    const code = finish?.output?.exit_code;
    const exit = Number.isInteger(code) ? `<p>${t('run.diagnostics_code')} · ${code}</p>` : '';
    return `<small class="muted">${kind(step)[1]} · ${times.join(' – ')}</small>
      <p>${StatusPill.statusPill(window.RunOverview.visitStatus(step))}</p>${exit}`;
  }

  function machineSummary(matches) {
    const machine = matches.find(item => item.kind === 'machine');
    if (!machine) return '';
    const summary = [machine.text, machine.error].filter(Boolean).map(line => `<p>${esc(line)}</p>`).join('');
    const command = machine.testCommand ? `<code>${esc(machine.testCommand)}</code>` : '';
    return summary + command;
  }

  function inspect(index) {
    const { run, rows, events, box } = current;
    const step = run.steps[index];
    if (!step) return;
    const opener = box.querySelector('[data-rd-step="' + index + '"]');
    const matches = rows.filter(m => m.step === step.step && (m.visit || 1) === (step.visit || 1));
    const turn = m => window.RunActivity.inspect(m, run, opener, { machine: activityMachine });
    dismiss(false);
    if (matches.length === 1 && RunMetrics.stepType(step) === 'ai') return turn(matches[0]);
    const title = label(step, run);
    const links = matches.map((m, i) => {
      const name = m.kind === 'machine' ? t('run.diagnostics_result') : m.agent ? agentLabel(m.agent, run.agentNames) : t('run.activity_decision');
      return `<button type="button" class="rd-turn" data-testid="run-diagnostic-turn" data-rd-turn="${i}">${esc(name)} · ${clock(m.start)}${icon('chevron-right')}</button>`;
    }).join('');
    const dialog = document.createElement('div');
    dialog.className = 'modal hidden';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', title);
    dialog.innerHTML = `<section class="run-timeline-sheet text-prose"><header><h3>${esc(title)}</h3>
      <button type="button" class="btn ghost sm" data-dialog-cancel aria-label="${t('common.close')}">${icon('close')}</button>
      </header>${result(step, events)}${machineSummary(matches)}
      ${links ? `<h4>${t('run.diagnostics_turns')}</h4>${links}` : `<p>${t('run.activity_no_result')}</p>`}</section>`;
    document.body.appendChild(dialog);
    sheet = dialog;
    dialog.onclick = event => {
      const button = /** @type {Element | null} */ (event.target)?.closest('button');
      if (event.target !== dialog && !button) return;
      dismiss();
      if (button?.dataset.rdTurn != null) turn(matches[button.dataset.rdTurn]);
    };
    window.Dialog.open(dialog, { opener });
  }

  function updateRail(ctx) {
    const rail = ctx.box.querySelector('.rd-stream');
    const next = history(ctx.rows, ctx.events, ctx.reviews);
    if (next === ctx.history) return;
    ctx.history = next;
    const viewport = rail.closest('.question-balloons') || rail;
    const follow = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 24;
    const expanded = Array.from(rail.querySelectorAll('details')).map(node => node.open);
    rail.innerHTML = next;
    rail.querySelectorAll('details').forEach((node, i) => { node.open = !!expanded[i]; });
    if (follow) viewport.scrollTop = viewport.scrollHeight;
  }

  async function loadReviews(ctx) {
    const error = ctx.box.querySelector('.rd-history-error');
    error.hidden = true;
    try {
      const messages = await api.oracleHistory();
      if (ctx !== current) return;
      ctx.reviews = messages.filter(m => m.kind === 'review' && m.role === 'oracle' && m.runId === ctx.run.id);
      updateRail(ctx);
    } catch {
      if (ctx === current) error.hidden = false;
    }
  }

  function mount(box, run) {
    close();
    box.innerHTML = `<div class="rd-grid fit-box"><section>
      <div class="rd-timeline"></div><h3>${t('run.diagnostics_steps')}</h3>
      <ol class="rd-log"></ol></section>
      <aside class="rd-oracle text-prose"><h3>${window.Robots?.svg('oracle', 'idle', { visor: true }) || icon('bot')}${t('run.diagnostics_history')}</h3>
        <div class="rd-gate-links" hidden></div>
        <div class="rd-stream"></div><div class="rd-history-error" hidden>${t('run.diagnostics_missing_history')}
          <button type="button" class="link-btn">${t('run.diagnostics_retry')}</button></div>
        <div class="run-oracle-chat"></div></aside></div>`;
    current = { box, run, lang: window.I18n.getLanguage(), reviews: [], chat: conversation(box.querySelector('.run-oracle-chat'), run) };
    box.querySelector('.rd-history-error button').onclick = () => loadReviews(current);
    box.querySelector('.rd-log').onclick = e => {
      const step = e.target.closest('[data-rd-step]');
      if (step) inspect(Number(step.dataset.rdStep));
    };
  }

  function drawVisits(ctx) {
    const { box, run } = ctx;
    const log = box.querySelector('.rd-log');
    const visits = run.steps.map((s, i) => visitRow(s, i, run)).join('') || `<li class="muted">${t('run.diagnostics_empty')}</li>`;
    if (ctx.visits === visits) return;
    ctx.visits = visits;
    const focused = document.activeElement?.getAttribute('data-rd-step');
    log.innerHTML = visits;
    if (focused != null) log.querySelector('[data-rd-step="' + focused + '"]')?.focus({ preventScroll: true });
    const timeline = box.querySelector('.rd-timeline');
    const expanded = timeline.querySelector('details')?.open;
    timeline.innerHTML = window.RunTimeline.render(run).replaceAll('data-testid="run-', 'data-testid="run-diagnostic-');
    const details = timeline.querySelector('details');
    if (expanded && details) details.open = true;
    window.RunTimeline.bind(timeline, run, { openStep: inspect });
  }

  function render(view) {
    const box = $('#run-diagnostics');
    if (!box) return;
    // The placeholder has no provider or simulation flag. Do not expose the
    // previous run's record or offer a live question before hydration.
    if (!view?.run || view.run.status === 'loading') {
      close();
      box.replaceChildren();
      return;
    }
    const run = window.RunOverview.snapshot(view);
    if (current?.box !== box || current.run.id !== run.id || current.run.mock !== run.mock ||
      current.lang !== window.I18n.getLanguage()) mount(box, run);
    const ctx = current;
    ctx.run = run;
    ctx.events = view.events || [];
    const gates = view.past ? [] : [...(view.approvals?.values() || [])].filter(g =>
      g.step_id === 'developer_check' && !g.resolved && !g.closed);
    const links = box.querySelector('.rd-gate-links');
    const gateKey = JSON.stringify(gates.map(g => g.approval_id));
    if (ctx.gateKey !== gateKey) {
      ctx.gateKey = gateKey;
      links.innerHTML = gates.map(g => window.GateOracle?.gateOracleButtonHtml(g) || '').join('');
      links.hidden = !links.childElementCount;
    }
    drawVisits(ctx);
    if (ctx.last !== ctx.events.at(-1) || ctx.count !== ctx.events.length || !ctx.rows) {
      ctx.count = ctx.events.length;
      ctx.last = ctx.events.at(-1);
      ctx.rows = window.RunActivityModel.build(view);
      updateRail(ctx);
    }
    if (run.finishedAt != null && !ctx.requested && typeof api.oracleHistory === 'function') {
      ctx.requested = true;
      loadReviews(ctx);
    }
  }
  return { render, close };
})();
