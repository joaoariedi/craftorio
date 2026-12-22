// @ts-check
// Activity is a read-only projection of a single run, including replayed runs.
// Retain the user's place while live sessions send updates.
window.RunActivity = (() => {
  /** @type {HTMLDivElement | null} */
  let sheet = null;
  const icon = name => Icons.icon(name);
  const clock = at => Number.isFinite(at) ? `<time>${esc(timeOf(at))}</time>` : '';
  const number = n => Number.isFinite(n) ? fmtNum(n) : '—';
  const stepName = (m, run) => m.step ? (run.stepNames?.[m.step] || m.stepName || agentLabel(m.step, run.stepNames)) : '';
  const calls = m => t('run.activity_calls', { count: m.calls.length });
  const turn = m => m.turn != null ? t('run.activity_turn', { number: number(m.turn) }) : '';
  const join = parts => parts.filter(Boolean).map(value => esc(value)).join(' · ');
  const pretty = text => esc(text).replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/\x60([^\x60\n]+)\x60/g, '<code>$1</code>'); // i18n-ignore

  function author(m, run) {
    if (m.kind === 'human') return t('run.activity_decision');
    if (m.kind === 'machine') return t('run.activity_engine');
    return m.agent ? agentLabel(m.agent, run.agentNames) : t('run.metrics_agent_unknown');
  }

  function role(m, run) {
    if (m.kind !== 'agent' || !m.agent || m.agent === 'supervisor' || m.agent === '_supervisor') return null;
    return window.AgentColors?.defIn(typeof state === 'undefined' ? [] : state.workflows, run.workflow, m.agent);
  }

  function avatar(m, run, right) {
    if (m.kind === 'machine' && window.Robots?.speaker) return window.Robots.speaker('orchestrator');
    if (m.kind !== 'agent') return icon(m.kind === 'human' ? 'user' : 'layers');
    const robots = window.Robots;
    if (!robots?.svg || !robots?.variantFor) return icon('bot');
    const supervisor = m.agent === 'supervisor' || m.agent === '_supervisor';
    const look = supervisor ? 'supervisor' : window.AgentLooks?.forWorkflow(run.workflow, m.agent);
    const cli = window.RunChatModel?.providerType?.(m.simulates || m.provider, m.model);
    const variant = look || robots.variantFor(cli || m.provider, m.model);
    const color = !look && m.agent && window.AgentColors ? window.AgentColors.colorFor(m.agent, role(m, run)) : undefined;
    return robots.svg(variant, 'idle', { brand: false, mirror: supervisor || !right, color });
  }

  function roleChip(m, run) {
    const def = role(m, run);
    return def ? window.AgentColors.roleChip(m.agent, def, document.documentElement?.dataset.theme) : '';
  }

  function sessionInfo(m) {
    const mode = { persistent: t('agents.session_persistent'), ephemeral: t('agents.session_ephemeral'), handoff: t('agents.session_handoff') };
    return join([m.effort && t('agents.effort_value', { effort: m.effort }), mode[m.mode], turn(m)]);
  }

  function modelBadge(m) {
    if (!m.model) return '';
    const id = m.simulates || (m.provider === 'mock' ? '' : m.provider);
    const provider = id && (window.RunChatModel?.providerType?.short(id, m.model) || id);
    const title = m.simulates || m.provider === 'mock' ? ` title="${t('runchat.simulated_no_model_was_called')}"` : '';
    return `<small data-testid="run-chat-turn-model" data-step="${esc(m.step)}"${title}>${join([provider, m.model, title && t('runchat.simulated')])}</small>`;
  }

  function rowTag(m) {
    if (m.waitingCredits) return 'run-waiting-credits';
    if (m.fallback) return 'run-chat-fallback';
    if (m.accountSwitch) return 'run-chat-account-switch';
    if (m.sessionId) return 'run-chat-turn';
    if (m.kind === 'machine' && m.step) return 'runchat-orchestrator-message';
    if (m.kind === 'human') return 'run-chat-gate';
    if (m.agent === 'supervisor' && m.answeredGate) return 'runchat-gate-answered';
    return 'run-activity-entry';
  }

  function metadata(m, run) {
    const step = stepName(m, run);
    const visit = m.visit > 1 ? t('runchat.visit_visit', { visit: m.visit }) : '';
    const tag = step ? `<span data-testid="run-chat-step" title="${esc(m.step)}">${esc(step)}${visit}</span>` : '';
    const problem = m.unlinkedFailures?.length ? `<span class="ra-error">${t('run.activity_unlinked_failure')}</span>` : '';
    return [tag, m.calls.length && calls(m), problem, m.handoff && t('runchat.handoff_note')].filter(Boolean).join(' · ') || t('run.metrics_details');
  }

  function machineTimes(m) {
    if (m.kind !== 'machine' || !m.step) return '';
    const start = clock(m.start);
    const end = clock(m.end);
    if (!start && !end) return '';
    const duration = start && end && m.end >= m.start ? RunMetrics.duration(m.end - m.start) : '';
    return `<details data-testid="run-chat-events" class="ra-times"><summary>${t('run.timeline_title')}</summary>
      <span>${start}${end ? ' → ' + end : ''} ${esc(duration)}</span></details>`;
  }

  function elapsed(start) {
    return RunMetrics.duration(Math.max(0, Date.now() - start));
  }

  function tick() {
    for (const node of $('#run-activity')?.querySelectorAll('[data-ra-start]') || []) {
      node.textContent = elapsed(Number(node.dataset.raStart));
    }
  }

  function machineInfo(m) {
    if (m.kind !== 'machine' || !m.step) return '';
    const running = m.status === 'running';
    const since = running && Number.isFinite(m.start) ? `<span data-ra-start="${m.start}">${esc(elapsed(m.start))}</span>` : '';
    const labels = join([m.testCommand, m.round && t('runchat.orch_round', { round: m.round }),
      running && m.stallMin && t('runchat.orch_stall', { min: m.stallMin }),
      running && m.timeoutMin && t('runchat.orch_timeout', { min: m.timeoutMin }),
      m.status === 'done' && t('runchat.orch_passed'),
      m.counts?.failed != null && t('runchat.orch_failed_count', { count: m.counts.failed }),
      m.counts?.passed != null && t('runchat.orch_passed_count', { count: m.counts.passed })]);
    return labels || since ? `<span class="ra-foot">${since}${labels}</span>` : '';
  }

  function status(m) {
    if (m.kind === 'human' && (m.status === 'waiting' || m.status === 'done')) {
      const waiting = m.status === 'waiting';
      return `<span class="ra-state" data-testid="run-chat-gate-state" data-state="${waiting ? 'waiting' : 'answered'}">${waiting ? t('run.timeline_waiting') : t('run.answered')}</span>`;
    }
    // #926: a wait for an account in progress
    if (m.waitingCredits && m.status === 'waiting') return `<span data-testid="run-account-waiting">${StatusPill.statusPill('waiting_account')}</span>`;
    return ['failed', 'running', 'skipped', 'waiting'].includes(m.status) ? StatusPill.statusPill(m.status) : '';
  }

  // #926: when a wait for an account tries again, in the workspace's time zone (or that it is not known)
  const nextAttempt = (m) => (m.nextAttempt ? `<small class="ra-foot" data-testid="run-account-next-attempt">${esc(m.nextAttempt)}</small> ` : '');

  function message(m, run, right) {
    const text = [m.text, m.decision].filter(Boolean).join('\n');
    const fold = text.length > 420 || text.split('\n').length > 6;
    const failure = m.failed ? `<span class="ra-error" data-testid="run-chat-fail">${esc(stepName(m, run))} ${t('runchat.failed_2')} ${esc(m.error || '')}</span>` : '';
    const reply = m.kind === 'human' && m.decision;
    const more = fold ? `<button type="button" class="link-btn ra-more" data-activity-more aria-expanded="false">${t('run.activity_more')}</button>` : '';
    return `<article data-testid="${rowTag(m)}" data-agent="${esc(m.agent || '')}" data-speaker="${m.kind}" data-step="${esc(m.step || '')}" data-state="${m.status === 'done' ? 'passed' : esc(m.status)}" class="ra-line ra-${m.kind}${right ? ' ra-right' : ''}">
      <div class="ra-face" aria-hidden="true">${avatar(m, run, right)}</div>
      <div class="ra-bubble">
        <button type="button" data-testid="run-activity-turn" class="ra-message" aria-haspopup="dialog">
          <span class="ra-by"><strong>${esc(author(m, run))}</strong>${roleChip(m, run)}${modelBadge(m)}${clock(m.end ?? m.start)}</span>
          ${status(m)}${failure} <span class="ra-text${fold ? ' ra-fold' : ''}">${pretty(reply ? m.text : text)}${reply ? `<strong data-testid="run-chat-reply" data-speaker="you">${pretty(reply)}</strong>` : ''}</span>
          ${nextAttempt(m)}${machineInfo(m)}<span class="ra-foot">${metadata(m, run)}${icon('chevron-right')}</span>
        </button>${more}${machineTimes(m)}
      </div></article>`;
  }

  function callLine(c) {
    const label = c.status === 'unknown' ? t('run.activity_no_result') : StatusPill.statusLabel(c.status);
    const task = c.subagent ? `<b>${esc(c.subagent.type)}</b> ${esc(c.subagent.description)}` : esc(c.name);
    return `<li>${clock(c.at)}<span class="text-prose">${task}</span><small class="${c.status === 'failed' ? 'ra-error' : ''}">${esc(label)}</small></li>`;
  }

  function timeline(m) {
    const batches = [];
    const agents = m.calls.filter(c => c.subagent).length;
    const failures = m.unlinkedFailures || [];
    let next = 0;
    for (let i = 0; i <= m.calls.length; i++) {
      while (failures[next]?.after === i) {
        batches.push([{ at: failures[next++].at, name: t('run.activity_unlinked_failure'), status: 'failed' }]);
      }
      const c = m.calls[i];
      if (!c) break;
      const last = batches.at(-1);
      if (last && !c.subagent && !last[0].subagent && last[0].name === c.name && last[0].status === c.status) last.push(c);
      else batches.push([c]);
    }
    const rows = batches.map(group => {
      const first = group[0];
      if (group.length === 1) return callLine(first);
      return `<li><details><summary class="text-prose">${clock(first.at)} ${esc(first.name)} × ${number(group.length)}</summary><ol>${group.map(callLine).join('')}</ol></details></li>`;
    });
    const first = clock(m.start);
    const end = clock(m.end);
    return `<h4>${t('run.timeline_title')}${m.calls.length ? ' · ' + calls(m) : ''}${agents ? ' · ' + t('runchat.sub_agents_count', { count: agents }) : ''}</h4>
      <ol class="ra-log">${first ? `<li>${first}${t('run.activity_started')}</li>` : ''}${rows.join('')}
      ${end ? `<li>${end}${t('run.activity_ended')}</li>` : ''}</ol>`;
  }

  function profile(m) {
    const cost = Number.isFinite(m.costUsd) ? fmtUsd(m.costUsd, m.costApprox) : m.tokens != null && m.end != null ? t('run_list.cost_unknown') : '';
    const usage = [Number.isFinite(m.cacheRead) && t('run.metrics_context', { tokens: number(m.cacheRead) }),
      Number.isFinite(m.cacheWrite) && t('run.metrics_write') + ' · ' + number(m.cacheWrite)];
    return `<div class="ra-pair">
        <button type="button" aria-controls="ra-input" aria-pressed="false">${t('run.metrics_input')}<b>${number(m.input)} ${t('run.metrics_tokens')}</b></button>
        <button type="button" aria-controls="ra-output" aria-pressed="true">${t('run.metrics_output')}<b>${number(m.output)} ${t('run.metrics_tokens')}</b></button>
      </div><small class="muted">${join(usage)}${cost ? `<span data-testid="run-activity-cost">${usage.some(Boolean) ? ' · ' : ''}${esc(cost)}</span>` : ''}</small>
      <div id="ra-input" hidden><h4>${t('run.activity_received')}</h4>
        <div class="ra-text">${pretty(m.receivedHandoff || t('run.activity_no_handoff'))}</div>
      </div>`;
  }

  function detail(m, run, session) {
    const heading = m.kind === 'agent' ? t('run.activity_answer') : author(m, run);
    const label = join([heading, stepName(m, run)]);
    const note = m.handoff ? `<details><summary>${t('runchat.handoff_note')}</summary><div class="ra-text">${pretty(m.handoff)}</div></details>` : '';
    return `<section class="ra-sheet text-prose"><header><div><h3>${esc(author(m, run))}</h3>
        <small>${join([Number.isFinite(m.start) && timeOf(m.start), m.model])}</small><div>${sessionInfo(m)}</div></div>
        <button class="btn ghost sm" type="button" data-dialog-cancel aria-label="${t('common.close')}">${icon('close')}</button></header>
      <div class="ra-body">${m.sessionId ? profile(m) : ''}
        <div id="ra-output"><h4>${label}</h4><div class="ra-text">${pretty([m.text, m.decision].filter(Boolean).join('\n') || t('run.activity_no_text'))}</div>${note}</div>
        ${m.sessionId || m.calls.length ? timeline(m) : ''}
        ${session && m.sessionId ? `<button type="button" class="btn ghost sm" data-activity-session data-testid="run-activity-session">${t('run.activity_open_session')}</button>` : ''}
      </div></section>`;
  }

  function close(restore = false) {
    if (!sheet) return;
    window.Dialog.close(sheet, { restore });
    sheet.remove();
    sheet = null;
  }

  function inspect(m, run, opener, actions) {
    close();
    const dialog = document.createElement('div');
    sheet = dialog;
    dialog.className = 'modal hidden';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', author(m, run));
    dialog.innerHTML = detail(m, run, actions.sessions);
    document.body.appendChild(dialog);
    actions.machine?.(dialog, m);
    dialog.onclick = e => {
      const button = /** @type {Element | null} */ (e.target)?.closest('button');
      if (e.target === dialog || button?.hasAttribute('data-dialog-cancel')) close(true);
      else if (button?.hasAttribute('data-activity-session')) {
        close(true);
        actions.sessions(m.sessionId);
      } else if (button?.hasAttribute('aria-controls')) {
        for (const b of dialog.querySelectorAll('.ra-pair button')) {
          b.setAttribute('aria-pressed', String(button === b));
          const content = /** @type {HTMLElement | null} */ (dialog.querySelector('#' + b.getAttribute('aria-controls')));
          if (content) content.hidden = b !== button;
        }
      }
    };
    window.Dialog.open(dialog, { opener });
  }
  function toolbar(view, rows, actions) {
    const count = new Set(rows.map(m => author(m, view.run))).size;
    const info = [t('run.activity_people', { count }), view.past && t('run.activity_readonly')];
    const gate = !view.past && view.approvals?.size && actions.gate;
    return `<small>${join(info)}</small>
      ${gate ? `<button type="button" class="link-btn" data-activity-gate>${t('run.activity_gate')}${icon('chevron-right')}</button>` : ''}
      ${actions.sessions ? `<button type="button" class="btn ghost sm" data-activity-sessions data-testid="run-activity-sessions">${t('run.sessions')}</button>` : ''}`;
  }

  function toggle(more) {
    const folded = more.getAttribute('aria-expanded') === 'true';
    more.setAttribute('aria-expanded', String(!folded));
    more.textContent = folded ? t('run.activity_more') : t('run.activity_less');
    more.parentElement.querySelector('.ra-text').classList.toggle('ra-fold', folded);
  }

  function bind(box, actions) {
    box.onclick = event => {
      const target = event.target.closest('button');
      if (!target) return;
      if (target.hasAttribute('data-activity-latest')) {
        box._following = true;
        box.focus({ preventScroll: true });
        box.scrollTop = box.scrollHeight;
        target.hidden = true;
        return;
      }
      if (target.hasAttribute('data-activity-sessions')) return actions.sessions();
      if (target.hasAttribute('data-activity-gate')) return actions.gate();
      if (target.hasAttribute('data-activity-more')) return toggle(target);
      const m = target.closest('li')?._turn;
      if (m) inspect(m, box._view.run, target, actions);
    };
  }

  function refreshRow(node, m, run, right) {
    // A changed tool result only affects the detail view. Avoid redrawing the
    // conversation and losing a selection or an expanded passage on each tick.
    const stamp = JSON.stringify([right, I18n.getLanguage(), m.kind, author(m, run), stepName(m, run),
      m.counts, m.round, m.stallMin, m.timeoutMin, m.testCommand, m.start, m.end, m.status, m.text, m.decision, m.model, m.simulates, m.provider, m.failed, m.error, m.calls.length, m.unlinkedFailures?.length, !!m.handoff, m.nextAttempt]);
    node._turn = m;
    if (node._stamp === stamp) return;
    const focused = node.contains(document.activeElement) ? document.activeElement : null;
    const expanded = node.querySelector('[data-activity-more]')?.getAttribute('aria-expanded') === 'true';
    node._stamp = stamp;
    const old = node.firstElementChild;
    const tmp = document.createElement('div');
    tmp.innerHTML = message(m, run, right);
    const fresh = /** @type {HTMLElement} */ (tmp.firstElementChild);
    if (old && old.dataset.agent === fresh.dataset.agent && old.dataset.speaker === fresh.dataset.speaker) {
      old.className = fresh.className;
      old.dataset.state = fresh.dataset.state;
      old.dataset.step = fresh.dataset.step;
      old.setAttribute('data-testid', fresh.getAttribute('data-testid'));
      const bubble = old.querySelector('.ra-bubble');
      const events = bubble.querySelector('.ra-times');
      const update = fresh.querySelector('.ra-bubble');
      if (events && update?.querySelector('.ra-times')) {
        events.innerHTML = update.querySelector('.ra-times')?.innerHTML;
        update.querySelector('.ra-times')?.remove();
      }
      bubble.innerHTML = update?.innerHTML || '';
      if (events) bubble.appendChild(events);
    } else node.replaceChildren(fresh);
    const more = node.querySelector('[data-activity-more]');
    if (expanded && more) toggle(more);
    if (focused) {
      const replacement = focused.hasAttribute('data-activity-more') && more ? more : node.querySelector('button');
      replacement.focus({ preventScroll: true });
    }
  }

  function conversation(list, rows, run) {
    const existing = new Map(Array.from(list.children, node => [node._turn.id, node]));
    let previous = '';
    let right = true;
    let next = list.firstElementChild;
    for (const m of rows) {
      const name = author(m, run);
      if (m.kind === 'human') right = true;
      else if (previous !== name) right = !right;
      previous = name;
      const node = existing.get(m.id) || document.createElement('li');
      existing.delete(m.id);
      if (node !== next) list.insertBefore(node, next);
      refreshRow(node, m, run, right);
      next = node.nextElementSibling;
    }
    for (const node of existing.values()) node.remove();
  }

  function render(view, actions = {}) {
    const box = $('#run-activity');
    const run = view?.run;
    if (!box || !run || run.status === 'loading') {
      close();
      if (box) { box._activitySize?.disconnect(); box.replaceChildren(); box._run = null; }
      return;
    }
    const fresh = box._run !== run.id;
    if (fresh) {
      close();
      box._run = run.id;
      box.innerHTML = '<div class="ra-tools"></div><div class="ra-start"></div><ol class="ra-list"></ol><p class="ra-empty muted"></p><div class="ra-end"></div><button type="button" hidden class="btn sm ra-latest" data-testid="run-activity-latest" data-activity-latest></button>';
      box.tabIndex = 0;
      box.scrollTop = 0;
    }
    const atBottom = () => box.scrollHeight - box.scrollTop - box.clientHeight < 32;
    if (fresh) box._following = true;
    const rows = window.RunActivityModel.build(view);
    box._view = view;
    const tools = box.querySelector('.ra-tools');
    const html = toolbar(view, rows, actions);
    if (tools._html !== html) tools.innerHTML = tools._html = html;
    const empty = box.querySelector('.ra-empty');
    empty.hidden = !!rows.length;
    if (!rows.length) empty.textContent = t('run.activity_empty');
    conversation(box.querySelector('.ra-list'), rows, { ...run, stepNames: window.runStepNames?.(run) ?? run.stepNames });
    bind(box, actions);
    actions.status?.(box, view);
    const jump = box.querySelector('.ra-latest');
    jump.textContent = t('runchat.jump_to_latest');
    box.onscroll = () => {
      box._following = atBottom();
      jump.hidden = box._following;
    };
    // The run gate can resize the scrollport before this tab renders again.
    const follow = () => {
      if (box._following) box.scrollTop = box.scrollHeight;
      jump.hidden = atBottom();
    };
    if (fresh && typeof ResizeObserver !== 'undefined') {
      box._activitySize?.disconnect();
      box._activitySize = new ResizeObserver(follow);
      box._activitySize.observe(box);
    }
    follow();
  }

  return { render, close, tick, inspect };
})();
