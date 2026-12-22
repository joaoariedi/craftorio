// @ts-check
// Technical details stay attached to the selected run and its Activity feed.
function runSessionDialog() {
  return `<div class="modal hidden" id="run-session-dialog" role="dialog" aria-modal="true" aria-labelledby="run-session-heading">
    <section class="run-session-sheet">
      <header><h2 id="run-session-heading">${t('run.sessions')}</h2>
        <button id="run-session-close" type="button" class="btn ghost sm" data-dialog-cancel aria-label="${t('common.close')}">${Icons.icon('close')}</button></header>
      <div id="sessions" class="sessions"></div>
      <div id="tab-detail" class="tab-body"></div>
    </section>
  </div>`;
}

function closeRunActivity() {
  window.RunActivity?.close();
  const dialog = $('#run-session-dialog');
  if (dialog && window.Dialog?.isOpen(dialog)) window.Dialog.close(dialog, { restore: false });
}

function renderRunActivity(view) {
  const dialog = $('#run-session-dialog');
  if (window.Dialog.isOpen(dialog)) {
    if (dialog.dataset.run !== state.runId) closeRunActivity();
    else renderDetail();
  }
  const sessions = (id) => {
    if (id && state.sessions.has(id)) state.selected = id;
    dialog.dataset.run = state.runId;
    renderSessions();
    renderDetail();
    window.Dialog.open(dialog);
  };
  window.RunActivity.render(view, { sessions, gate: focusRunGate, status: activityStatus, machine: activityMachine });
}

// A closed run has one end marker. Pending approvals in an interrupted replay
// cannot be answered until the run is resumed.
function activityStatus(box, view) {
  const run = view.run;
  const allowance = view.events.find(e => e.type === 'log' && e.kind === 'context_allowance');
  const start = box.querySelector('.ra-start');
  start.dataset.testid = 'run-chat-context-allowance';
  start.hidden = !allowance;
  start.textContent = allowance?.message || '';
  const target = box.querySelector('.ra-end');
  const interrupted = run.status === 'interrupted';
  const elsewhere = view.past && run.status === 'running';
  const gate = interrupted ? activityPendingGate(view) : null;
  const step = gate?.step_id || view.events.findLast(e => e.type === 'step.started')?.step_id;
  const finished = run.finishedAt != null || interrupted;
  const status = elsewhere ? t('runchat.running_in_another_app_window') : interrupted
    ? t('runchat.interrupted_at') + ' ' + agentLabel(step || run.workflow, run.stepNames)
    : StatusPill.statusLabel(run.status);
  const id = interrupted ? 'runchat-interrupted-note' : elsewhere ? 'runchat-elsewhere-note' : 'run-chat-finished';
  const elapsedText = activityElapsed(view, interrupted);
  const cost = activityTotal(view, interrupted);
  const resume = interrupted || run.status === 'failed';
  const waiting = elsewhere && view.approvals.size ? `<p data-testid="runchat-gate-elsewhere">${esc(t('runchat.this_gate_waits_in_another_app'))}</p>` : gate ? `<p data-testid="runchat-gate-interrupted">${esc(t('runchat.this_gate_was_waiting_when_the'))}</p>${window.GateOracle?.gateOracleButtonHtml(gate) || ''}` : '';
  const html = finished || elsewhere ? `<section data-testid="${id}">
    <strong data-status="${esc(run.status)}">${esc(status)}</strong> ${esc(run.runningElsewhere?.host || "")} ${esc(elapsedText)} <span data-testid="runchat-cost">${cost}</span>
    ${testedPillHtml(run).replace('run-tested-pill', 'runchat-tested')}
    ${waiting}
    ${resume ? `<button type="button" class="btn sm primary" data-testid="runchat-resume">${t(interrupted ? 'runchat.resume' : 'runchat.resume_from_step')}</button>` : ''}
  </section>` : `<span data-testid="runchat-cost">${cost}</span>`;
  if (target._markup === html) return;
  target._markup = html;
  target.innerHTML = html;
  const button = target.querySelector('[data-testid="runchat-resume"]');
  if (button) button.onclick = () => openResumeDialog(run.id, { step });
}

function activityElapsed(view, interrupted) {
  const run = view.run;
  const end = run.finishedAt || Date.parse(view.events.at(-1)?.ts);
  const elapsed = end >= run.startedAt ? fmtDur(end - run.startedAt) : '';
  return interrupted ? t('runchat.the_app_closed_value', { value: elapsed }) : elapsed;
}

function activityPendingGate(view) {
  const pending = new Map();
  for (const event of view.events) {
    if (event.type === 'approval.requested') pending.set(event.approval_id, event);
    if (event.type === 'approval.resolved') pending.delete(event.approval_id);
  }
  return [...pending.values()].at(-1);
}

function activityTotal(view, interrupted) {
  const run = view.run;
  const summary = view.events.findLast(e => e.type === 'workflow.finished')?.summary;
  const prices = state.usage?.prices;
  const sum = summary?.sessions?.length ? SessionCost.runCost(summary.sessions, prices) : activityTurnCost(view, summary, prices);
  return run.mock && !interrupted ? (showsTokens() ? fmtTokCost(0) : fmtUsd(0)) : runCostText(sum, fmtUsd);
}

// Older replays can lack session snapshots. Sum their recorded turns instead.
function activityTurnCost(view, summary, prices) {
  let usd = 0, total = 0, missing = false, approx = false;
  for (const event of view.events) {
    if (event.type !== 'session.message_received') continue;
    const turn = SessionCost.turnCost(event, prices, event.session?.model ?? view.sessions.get(event.session_id)?.model);
    usd += turn.usd;
    total += turn.tokens.total;
    missing ||= 'unknown' in turn && !!turn.unknown;
    approx ||= turn.approx;
  }
  usd = summary?.cost_usd ?? usd;
  return { usd, approx: approx || summary?.cost_approx, tokens: total ? { total } : null, ...SessionCost.totalMarks(usd, missing) };
}

function activityMachine(dialog, item) {
  if (!item.log) return;
  const runId = state.runId;
  const log = item.log;
  const region = document.createElement('div');
  region.innerHTML = `<button type="button" class="btn ghost sm" aria-expanded="false" data-testid="runchat-orchestrator-log-toggle">${t('runchat.orch_show_log')}</button>
    <button type="button" class="link-btn small mono" data-term="log" data-testid="runchat-orchestrator-log-link" title="${esc(t('runchat.orch_whole_log', { log }))}">${esc(log)}</button>
    <pre hidden data-testid="runchat-orchestrator-log-tail"></pre>`;
  dialog.querySelector('.ra-body').append(region);
  const tail = /** @type {HTMLPreElement} */ (region.querySelector('pre'));
  const [toggle, whole] = region.querySelectorAll('button');
  whole.onclick = async () => {
    const result = await termAction(whole, { sessionId: log, runId, label: log });
    if (result?.error) showToast(t('runchat.orch_whole_log_failed'), result.text);
    else window.RunActivity.close();
  };
  let generation = 0;
  async function refresh(key) {
    if (!dialog.isConnected || key !== generation || state.runId !== runId) return;
    try { tail.textContent = (await api.runLogTail(runId, log))?.text || t('runchat.orch_tail_empty'); }
    catch (err) { tail.textContent = t('runchat.orch_tail_error', { error: errMsg(err) }); }
    if (item.status === 'running' && dialog.isConnected && key === generation) setTimeout(() => refresh(key), 2000);
  }
  toggle.onclick = () => {
    tail.hidden = !tail.hidden;
    toggle.setAttribute('aria-expanded', String(!tail.hidden));
    toggle.textContent = t(tail.hidden ? 'runchat.orch_show_log' : 'runchat.orch_hide_log');
    generation++;
    if (!tail.hidden) refresh(generation);
  };
}

// Read-only session followers. Each pane owns its stream, never the running agent.
Object.assign(window, { RunTerminals: (() => {
  let current;
  const panes = new Map();
  const text = key => window.I18n.t(key);
  function action(label, glyph, id, caption = false) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'btn sm ghost';
    el.dataset.testid = id;
    el.title = label;
    el.setAttribute('aria-label', label);
    el.innerHTML = window.Icons.icon(glyph);
    if (caption) el.append(label);
    return el;
  }
  function release(pane) {
    const tab = pane.tab;
    if (!tab) return;
    pane.tab = null;
    tab.resize?.disconnect();
    tab.unwire?.();
    if (!tab.exited) releaseRunTerminal(tab.id);
    tab.id = null;
    tab.term?.dispose();
    pane.body.replaceChildren();
  }
  function close() {
    if (!current) return;
    window.removeEventListener('pagehide', close);
    current.observer.disconnect();
    for (const pane of panes.values()) release(pane);
    panes.clear();
    current.root.replaceChildren();
    current = null;
  }
  function footerAction(pane) {
    const view = selectedView();
    const session = view.sessions.get(pane.id);
    const shell = pane.id === 'orchestrator';
    const blocked = session && !shell && cliBlocked(session);
    pane.read.title = blocked || text('run.terminal_logs');
    pane.shell.hidden = !shell || !view.run || !runTerminalFolder(view.run);
    pane.cli.hidden = shell || !session || !!blocked;
  }
  function mountFooter(pane) {
    const footer = document.createElement('footer');
    footer.className = 'rt-statusbar';
    pane.read = document.createElement('span');
    pane.read.innerHTML = window.Icons.icon('eye') + esc(text('run.terminal_read'));
    pane.size = document.createElement('span');
    pane.size.className = 'rt-size';
    pane.size.title = text('run.terminal_size');
    pane.shell = action(text('run.terminal_worktree'), 'terminal', 'run-terminal-shell', true);
    pane.shell.onclick = () => document.getElementById('btn-run-worktree-terminal')?.click();
    pane.cli = action(text('term_dock.open_in_cli'), 'terminal', 'run-terminal-cli', true);
    pane.cli.title = text('term_dock.cli_title');
    pane.cli.dataset.term = 'cli';
    pane.cli.onclick = async () => {
      const view = selectedView();
      const id = pane.id;
      const s = view.sessions.get(id);
      if (!s || cliBlocked(s) || view.run?.id !== current?.runId) return;
      const result = await termAction(pane.cli, { sessionId: id, runId: view.run.id, label: s.agent });
      if (result.error && pane.id === id) pane.message.textContent = result.text;
    };
    footer.append(pane.read, pane.size, pane.shell, pane.cli);
    pane.node.append(footer);
  }
  function showSourceState(pane) {
    footerAction(pane);
    const history = current.finished || current.closed.has(pane.id);
    const disconnected = pane.tab?.exited || pane.failed;
    pane.retry.hidden = history || !disconnected;
    pane.retry.disabled = pane.retry.hidden;
    const live = pane.id === 'orchestrator' ? current.engine.detail || current.live.size : current.live.has(pane.id);
    pane.badge.textContent = text(history ? 'run.terminal_history' : disconnected ? 'run.terminal_disconnected' : live ? 'run.terminal_live' : 'run.terminal_read');
    pane.badge.classList.toggle('rt-live', !!live && !history && !disconnected);
  }
  async function connect(pane) {
    release(pane);
    const runId = current.runId;
    let tab;
    try {
      tab = pane.tab = { ...createXterm('live'), kind: 'live', pane: pane.body, id: null, exited: false,
        resize: /** @type {ResizeObserver | null} */ (null),
        unwire: /** @type {(() => void) | null} */ (null),
        lastPaste: 0, sent: 0, onFocus: () => tab.term.focus(),
        flash: msg => { pane.message.textContent = msg; },
        onChange: () => { if (pane.tab === tab) showSourceState(pane); } };
      pane.message.textContent = '';
      pane.size.textContent = '';
      pane.failed = false;
      showSourceState(pane);
      tab.term.options.disableStdin = true;
      const surface = document.createElement('div');
      surface.className = 'rt-surface';
      tab.pane.append(surface);
      tab.term.open(surface);
      tab.pane = surface;
      tab.unwire = wireTerminal(tab);
      const fit = () => {
        if (pane.tab !== tab || !surface.clientWidth || !surface.clientHeight) return;
        tab.fit.fit();
        pane.size.textContent = tab.term.cols + ' × ' + tab.term.rows;
      };
      tab.resize = new ResizeObserver(fit);
      tab.resize.observe(tab.pane);
      fit();
      const result = await api.termOpen({ kind: 'live', runId, sessionId: pane.id, cols: tab.term.cols, rows: tab.term.rows });
      if (pane.tab !== tab) { releaseRunTerminal(result.id); return; }
      tab.id = result.id;
      replayPending(tab);
    } catch (error) {
      if (tab && pane.tab !== tab) return;
      release(pane);
      pane.message.textContent = errMsg(error);
      pane.failed = true;
      showSourceState(pane);
    }
  }
  // The engine and the full run share one log. A poll is live even without an AI session.
  function engineState(view, live) {
    const run = view.run;
    if (view.past || run.finishedAt || run.status !== 'running') return { idle: StatusPill.statusLabel(run.status) };
    if (view.approvals?.size) return { idle: text('run.timeline_waiting') };
    if (live.size) return {};
    const last = view.trail?.steps?.at(-1);
    const events = view.events || [];
    const event = events.findLast(e => e.type === 'step.started' || e.type === 'step.waiting' || e.type === 'step.finished');
    const step = event?.step_id || last?.step;
    const waiting = event?.type === 'step.waiting';
    const type = event?.step_type || last?.type;
    if (!step || (!waiting && (event?.type === 'step.finished' || !type || !window.RunChatModel.isMachineStep(type)))) {
      return { idle: text('run.terminal_between') };
    }
    const info = [step === 'pr_monitor' ? text('pr_card.title') : agentLabel(step, run.stepNames)];
    if (waiting && step === 'ci') {
      const output = events.findLast(e => e.type === 'step.finished' && e.output?.pr_url)?.output;
      const number = output?.pr_url?.match(/\/(?:pull|merge_requests)\/(\d+)/)?.[1] || view.prMonitor?.number;
      info[0] = number ? window.I18n.t('run.terminal_pending', { number }) : text('pr_card.verdict.waiting_ci');
    }
    if (waiting && Number.isFinite(Date.parse(event.until))) {
      const time = new Date(event.until).toLocaleTimeString(window.I18n.getLanguage());
      info.push(window.I18n.t('run.terminal_next', { time }));
    }
    return { detail: info.join(' · ') };
  }
  // Only the first turn explains why a session opened. A later handoff in
  // the same step must not inherit an earlier review's transition.
  function visitReasons(events) {
    const reasons = new Map();
    let edge, origin;
    for (const e of events || []) {
      if (e.type === 'step.transition') edge = e;
      if (e.type === 'step.started') {
        origin = edge?.to === e.step_id ? edge : null;
        edge = null;
      }
      if (e.type !== 'session.message_sent' || !e.session_id || reasons.has(e.session_id)) continue;
      const step = e.step_id;
      let key;
      if (step === 'ci:delegate' || step === 'ci_failed:delegate') key = 'terminal_ci_fix';
      else if (step === 'pr_monitor:delegate') key = 'terminal_pr_fix';
      else if (step === 'code_review:delegate') key = 'terminal_from_review';
      else if (origin && step === origin.to) {
        if (step === 'develop' && ['human_review', 'code_review'].includes(origin.from)) key = 'terminal_from_review';
        else if (origin.from === step && origin.when === 'supervisor: retry') key = 'terminal_retry_step';
        origin = null;
      }
      reasons.set(e.session_id, key ? text('run.' + key) : '');
    }
    return reasons;
  }
  function paintAgents(ctx) {
    const rail = ctx.rail;
    const active = ctx.sessions.filter(s => ctx.live.has(s.id));
    const others = ctx.sessions.filter(s => !ctx.live.has(s.id))
      .sort((a, b) => (ctx.closed.get(b.id) || 0) - (ctx.closed.get(a.id) || 0));
    const full = !ctx.group && panes.size >= 4;
    const key = JSON.stringify([ctx.key, ctx.group?.agent, ctx.group?.main, ctx.engine, [...ctx.closed], [...ctx.live], [...panes.keys()], ctx.big?.id]);
    if (ctx.railKey === key) return;
    ctx.railKey = key;
    const focused = rail.contains(document.activeElement) ? document.activeElement?.getAttribute('data-source') : null;
    const top = rail.scrollTop;
    const clock = new Intl.DateTimeFormat(uiLocale(), { timeZone: TimeZone.current(), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    rail.replaceChildren();
    function entry(host, id, label, subtitle) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rt-agent';
      b.dataset.source = id;
      b.dataset.testid = 'run-terminal-agent';
      const shown = ctx.group ? ctx.group.main === id : panes.has(id);
      b.setAttribute('aria-pressed', String(shown));
      b.title = full && !shown ? text('run.terminal_limit') : ctx.sources.get(id);
      b.disabled = full && !shown;
      const name = document.createElement('span');
      name.textContent = label;
      if (host === rail) b.insertAdjacentHTML('beforeend', window.Icons.icon(id === 'orchestrator' ? 'settings' : 'bot'));
      b.append(name);

      if (subtitle) {
        const small = document.createElement('small');
        small.textContent = subtitle;
        b.append(small);
      }
      const end = ctx.closed.get(id);
      if (end) {
        const at = document.createElement('time');
        at.dateTime = new Date(end).toISOString();
        at.textContent = clock.format(end);
        at.title = window.I18n.t('run.terminal_ended', { time: new Date(end).toLocaleString(uiLocale(), { timeZone: TimeZone.current() }) });
        at.setAttribute('aria-label', at.title);
        b.append(at);
      }
      b.onclick = () => {
        ctx.manual = true;
        if (ctx.group) {
          if (ctx.group.ids.includes(id)) chooseMain(id);
          else leaveGroup(id);
          return;
        }
        if (panes.has(id)) removePane(panes.get(id));
        else {
          add(id);
          panes.get(id)?.node.scrollIntoView({ block: 'nearest' });
        }
      };
      host.append(b);
    }
    if (!ctx.engine.detail) entry(rail, 'orchestrator', text('run.terminal_all'));
    const heading = document.createElement('h4');
    const count = active.length + Number(!!ctx.engine.detail);
    heading.textContent = count ? text('run.terminal_live') + ' · ' + count : ctx.engine.idle || text('run.terminal_none');
    heading.classList.toggle('rt-idle', !count);
    if (count) heading.insertAdjacentHTML('afterbegin', '<span class="occ-dot" data-dot="pulse" aria-hidden="true"></span>');
    rail.append(heading);
    const agent = (host, s) => entry(host, s.id, agentLabel(s.agent, ctx.names), [s.model, s.id].filter(Boolean).join(' · '));
    active.forEach(s => agent(rail, s));
    if (ctx.engine.detail) entry(rail, 'orchestrator', text('run.terminal_engine'), ctx.engine.detail);
    if (others.length) {
      const title = document.createElement('h4');
      title.className = 'rt-others';
      title.textContent = text('run.terminal_others') + ' · ' + others.length;
      rail.append(title);
      const groups = new Map();
      for (const s of others) {
        const key = s.agent || s.id;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(s);
      }
      for (const [key, history] of groups) {
        const members = [...active.filter(s => s.agent === key), ...history];
        if (members.length === 1) { agent(rail, history[0]); continue; }
        const expanded = ctx.group?.agent === key;
        const group = document.createElement('button');
        group.type = 'button';
        group.className = 'rt-agent rt-group';
        group.dataset.source = 'agent:' + key;
        group.dataset.testid = 'run-terminal-group';
        group.setAttribute('aria-expanded', String(expanded));
        const count = window.I18n.t('run.terminal_count', { count: members.length });
        group.innerHTML = `${window.Icons.icon('bot')}<span>${esc(agentLabel(key, ctx.names))}</span><small>${esc(count)}</small>${window.Icons.icon(expanded ? 'chevron-down' : 'chevron-right')}`;
        group.onclick = () => expanded ? leaveGroup() : openGroup(key, members);
        rail.append(group);
        if (expanded) {
          const list = document.createElement('div');
          list.className = 'rt-visits';
          const reasons = visitReasons(selectedView()?.events);
          for (const visit of history) entry(list, visit.id, visit.id, reasons.get(visit.id));
          rail.append(list);
        }
      }
    }
    if (full) {
      const limit = document.createElement('small');
      limit.textContent = text('run.terminal_limit');
      rail.append(limit);
    }
    rail.scrollTop = top;
    if (focused) [...rail.querySelectorAll('button')].find(b => b.dataset.source === focused)?.focus({ preventScroll: true });
  }
  function removePane(pane) {
    current.big = null;
    release(pane);
    panes.delete(pane.id);
    pane.node.remove();
    layout();
  }
  function openGroup(agent, members) {
    const ctx = current;
    ctx.manual = true;
    const ids = members.map(s => s.id);
    const previous = ctx.group?.previous || [...panes.keys()];
    ctx.group = { agent, ids, main: ids[0], previous, page: 0 };
    chooseMain(ids[0]);
  }
  function chooseMain(id) {
    const group = current.group;
    const old = group.main;
    const index = group.ids.indexOf(id);
    if (index < 0) return;
    group.ids[index] = old;
    group.ids[0] = group.main = id;
    if (index) group.page = Math.floor((index - 1) / 3);
    showGroup();
  }
  function showGroup() {
    const group = current.group;
    const start = group.page * 3 + 1;
    syncPanes([group.main, ...group.ids.slice(start, start + 3)]);
  }
  function leaveGroup(id) {
    const ctx = current;
    const ids = ctx.group.previous.filter(key => ctx.sources.has(key));
    ctx.group = null;
    if (id && !ids.includes(id)) ids.unshift(id);
    syncPanes(ids.slice(0, 4));
  }
  function syncPanes(ids) {
    current.big = null;
    for (const [id, p] of panes) {
      if (ids.includes(id)) continue;
      release(p);
      p.node.remove();
      panes.delete(id);
    }
    for (const id of ids) if (!panes.has(id)) add(id, true);
    layout();
  }
  function groupLayout(ctx) {
    const group = ctx.group;
    ctx.grid.classList.toggle('rt-compare', !!group && !ctx.big);
    const multi = group && group.ids.length > 4;
    if (!ctx.pages && multi) {
      const pages = document.createElement('div');
      pages.className = 'rt-pages';
      const prev = action(text('run.terminal_prev'), 'chevron-left', 'rt-prev');
      const next = action(text('run.terminal_next_page'), 'chevron-right', 'rt-next');
      prev.onclick = () => { current.group.page--; showGroup(); };
      next.onclick = () => { current.group.page++; showGroup(); };
      pages.append(prev, document.createElement('span'), next);
      ctx.grid.append(pages);
      ctx.pages = pages;
    }
    if (ctx.pages) {
      ctx.pages.hidden = !multi || !!ctx.big;
      if (multi) {
        const total = Math.ceil((group.ids.length - 1) / 3);
        ctx.pages.firstChild.disabled = !group.page;
        ctx.pages.lastChild.disabled = group.page >= total - 1;
        ctx.pages.children[1].textContent = (group.page + 1) + ' / ' + total;
      }
    }
    ctx.grid.classList.toggle('rt-paged', !!multi && !ctx.big);
  }
  function layout() {
    const ctx = current;
    paintAgents(ctx);
    groupLayout(ctx);
    ctx.grid.dataset.count = String(ctx.big ? 1 : panes.size);
    for (const p of panes.values()) {
      showSourceState(p);
      p.node.hidden = !!ctx.big && ctx.big !== p;
      const group = ctx.group;
      const mini = !!group && group.main !== p.id;
      p.node.classList.toggle('rt-main', !!group && !mini);
      p.node.classList.toggle('rt-mini', mini);
      p.node.style.order = group ? String(group.ids.indexOf(p.id)) : '';
      p.promote.hidden = !mini;
      p.body.inert = mini;
      p.promote.setAttribute('aria-label', window.I18n.t('run.terminal_promote', { name: ctx.sources.get(p.id) }));
      p.promote.title = p.promote.getAttribute('aria-label');
      p.remove.hidden = !!group || panes.size === 1;
      p.back.hidden = !group || mini;
      p.zoom.hidden = panes.size === 1;
      const label = text(ctx.big ? 'run.terminal_restore' : 'run.terminal_expand');
      p.zoom.setAttribute('aria-label', label);
      p.zoom.title = label;
      p.zoom.innerHTML = window.Icons.icon(ctx.big ? 'compare' : 'expand');
      const sources = [...ctx.sources].filter(([id]) => p.id === id || !panes.has(id));
      const key = JSON.stringify([mini, ctx.closed.get(p.id), sources]);
      if (p.key !== key) {
        p.key = key;
        if (mini) {
          const s = ctx.sessions.find(session => session.id === p.id);
          const end = ctx.closed.get(p.id);
          const brief = [p.id, end && timeOf(end), s?.model].filter(Boolean).join(' · ');
          p.select.replaceChildren(new Option(brief, p.id, false, true));
        } else {
          p.select.replaceChildren(...sources.map(([id, name]) => new Option(name, id, false, id === p.id)));
        }
      }
      p.select.disabled = !!group || sources.length === 1;
    }
  }
  function add(id, batch = false) {
    const ctx = current;
    if (!id || panes.has(id) || panes.size >= 4) return;
    ctx.big = null;
    const node = document.createElement('section');
    node.className = 'rt-pane';
    node.tabIndex = -1;
    node.innerHTML = '<header></header><div class="rt-message" role="status"></div><div class="rt-output"></div>';
    const select = document.createElement('select');
    select.dataset.testid = 'run-terminal-source';
    select.setAttribute('aria-label', text('run.terminal_session'));
    const retry = action(text('run.terminal_retry'), 'refresh', 'run-terminal-retry', true);
    const zoom = action(text('run.terminal_expand'), 'expand', 'run-terminal-expand');
    const remove = action(text('common.close'), 'close', 'run-terminal-close');
    const badge = document.createElement('span');
    badge.className = 'rt-source-state';
    const header = node.children[0];
    header.append(select, badge, retry, zoom, remove);
    const pane = { id, node, select, badge, retry, zoom, remove, body: node.lastChild, message: node.children[1] };
    pane.back = action(text('run.terminal_back'), 'arrow-left', 'rt-back');
    pane.back.onclick = () => leaveGroup();
    header.prepend(pane.back);
    pane.promote = action(text('run.terminal_session'), 'expand', 'rt-promote');
    pane.promote.classList.add('rt-promote');
    pane.promote.tabIndex = 0;
    pane.promote.onclick = () => {
      chooseMain(pane.id);
      pane.node.focus({ preventScroll: true });
    };
    node.append(pane.promote);
    mountFooter(pane);
    panes.set(id, pane);
    ctx.grid.append(node);
    select.onchange = () => {
      ctx.manual = true;
      const next = select.value;
      if (!next || panes.has(next)) return;
      panes.delete(pane.id);
      pane.id = next;
      panes.set(next, pane);
      layout();
      connect(pane);
    };
    zoom.onclick = () => { ctx.big = ctx.big ? null : pane; layout(); };
    retry.onclick = () => { if (!retry.hidden) connect(pane); };
    remove.onclick = () => {
      ctx.manual = true;
      removePane(pane);
      ctx.rail.querySelector('button:enabled')?.focus({ preventScroll: true });
    };
    if (!batch) layout();
    connect(pane);
  }
  function render(view) {
    const run = view?.run;
    if (!run?.id || run.status === 'loading') return close();
    const root = document.getElementById('tab-terminals');
    const lang = window.I18n.getLanguage();
    const screen = document.getElementById('view-run');
    if (!root || !screen || screen.classList.contains('hidden') || root.classList.contains('hidden')) return close();
    if (current && (current.runId !== run.id || current.lang !== lang || current.root !== root)) close();
    const data = terminalSources(view, run);
    if (current) return refreshPanes(data);
    mountPanes(root, screen, lang, data);
  }
  function terminalSources(view, run) {
    const sessions = [...(view.sessions?.values() || [])].reverse().filter(s => s.id && s.id !== 'orchestrator');
    const live = new Set(sessions.filter(s => !view.past && !run.finishedAt && run.status === 'running' && s.status === 'active').map(s => s.id));
    const finished = !!(view.past || run.finishedAt);
    const closed = new Map();
    for (const s of sessions) {
      const stamp = s.closed_at || s.closedAt;
      const end = typeof stamp === 'number' ? stamp : Date.parse(stamp);
      if (Number.isFinite(end) && end > 0) closed.set(s.id, end);
    }
    const engine = engineState(view, live);
    const sources = new Map([['orchestrator', text('run.terminal_all')]]);
    for (const s of sessions) {
      const agent = agentLabel(s.agent, run.agentNames);
      sources.set(s.id, [agent, s.model, s.id].filter(Boolean).join(' · '));
    }
    return { runId: run.id, names: run.agentNames, sessions, finished, closed, engine, live, sources };
  }
  function refreshPanes(data) {
    const { sessions, finished, closed, engine, live, sources } = data;
    for (const id of panes.keys()) if (!sources.has(id)) sources.set(id, current.sources.get(id));
    const same = current.key === JSON.stringify([...sources]) && JSON.stringify([...live]) === JSON.stringify([...current.live]);
    if (same && current.finished === finished && JSON.stringify([...current.closed]) === JSON.stringify([...closed]) && engine.idle === current.engine.idle && engine.detail === current.engine.detail) {
      for (const pane of panes.values()) footerAction(pane);
      return;
    }
    Object.assign(current, data);
    current.key = JSON.stringify([...sources]);
    if (current.group) {
      const group = current.group;
      for (const session of sessions) {
        if (session.agent === group.agent && !group.ids.includes(session.id)) group.ids.push(session.id);
      }
      showGroup();
      return;
    }
    if (!current.manual && panes.size === 1 && live.size) add([...live][0]);
    layout();
  }
  function mountPanes(root, screen, lang, data) {
    root.innerHTML = '<div class="rt-work"><aside class="rt-rail" id="run-terminal-agents"></aside><div class="rt-grid"></div></div>';
    const rail = root.querySelector('.rt-rail');
    rail.setAttribute('aria-label', text('run.terminal_agents'));
    window.addEventListener('pagehide', close);
    const observer = new MutationObserver(() => {
      if (current?.root === root && (!root.isConnected || screen.classList.contains('hidden') || root.classList.contains('hidden'))) close();
    });
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    if (screen.parentElement) observer.observe(screen.parentElement, { childList: true });
    observer.observe(screen, { attributes: true, attributeFilter: ['class'] });
    current = { ...data, lang, root, observer, rail, grid: root.querySelector('.rt-grid'), key: JSON.stringify([...data.sources]) };
    current.grid.dataset.empty = text('run.terminal_empty');
    syncPanes(['orchestrator', ...[...data.live].slice(0, 1)]);
  }
  return { render, close, findTab: id => {
    for (const pane of panes.values()) if (id != null && pane.tab?.id === id) return pane.tab;
  } };
})() });
