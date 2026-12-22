// @ts-check
// The Activity tab projects only public answers, decisions and tool metadata from
// the same ordered events used by live and replayed runs. Never return the prompt,
// reasoning stream, tool arguments, output, or a session snapshot to the renderer.
window.RunActivityModel = (() => {
  const t = (key, args) => window.I18n.t(key, args);
  const time = value => {
    const ms = typeof value === 'number' ? value : Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  };
  const text = value => typeof value === 'string' ? value : '';
  const number = value => Number.isFinite(value) ? value : null;
  const machineStatuses = {
    passed: 'done',
    skipped: 'skipped',
    not_run: 'skipped',
    failed: 'failed',
  };
  const turnKey = e => e.session_id + ':' + e.turn;

  function row(kind, id, step, visit, start) {
    return {
      kind, id, step: step || '', visit: visit ?? null, start, end: null, status: 'running',
      stepName: '', failed: false, sessionId: '', turn: null, agent: '', provider: '', model: '', text: '', decision: '',
      calls: [], unlinkedFailures: [], handoff: '', receivedHandoff: '', input: null, output: null,
      cacheRead: null, cacheWrite: null, tokens: null, costUsd: null, costApprox: false,
    };
  }

  // Call IDs are scoped to a turn. Parallel tools may return out of order.
  function recordTool(turn, event) {
    const item = event.item;
    if (item?.kind === 'tool_call') {
      const call = { at: time(event.ts), name: text(item.name), status: 'unknown' };
      const subagent = window.RunChatModel.subagentOf(item.name, item.input);
      if (subagent) Object.assign(call, { subagent });
      turn.row.calls.push(call);
      if (item.id != null && item.id !== '') turn.open.set(item.id, call);
    } else if (item?.kind === 'tool_result') {
      const call = turn.open.get(item.id);
      if (call && typeof item.is_error === 'boolean') {
        call.status = item.is_error ? 'failed' : 'done';
        turn.open.delete(item.id);
      } else if (item.is_error === true) {
        // A compact replay omits IDs and successful results. Order cannot identify
        // which tool failed, even for sequential calls. Keep the failure on the turn.
        turn.row.unlinkedFailures.push({ at: time(event.ts), after: turn.row.calls.length });
      }
    }
  }

  function complete(item, event, session) {
    const u = event.usage || {};
    const result = session?.turnLog?.get(event.turn)?.result;
    const cost = result || window.SessionCost.turnResult(event, typeof state === 'undefined' ? {} : state.usage?.prices, item.model);
    item.end = time(event.ts);
    if (item.start == null && item.end != null && Number.isFinite(event.duration_ms)) item.start = item.end - event.duration_ms;
    item.status = 'done';
    item.text = window.RunChatModel.splitAnswer(event.text).prose;
    item.handoff = text(event.handoff);
    item.input = number(u.input);
    item.output = number(u.output);
    item.cacheRead = number(u.cache_read);
    const reportsWrites = window.Providers?.resolve(item.provider)?.cacheWritesReported !== false;
    item.cacheWrite = reportsWrites || u.cache_write ? number(u.cache_write) : null;
    if (item.input != null || item.output != null) item.tokens = window.SessionCost.tokenFigure(u).total;
    if (!cost.unknown && !event.cost_not_recorded && (event.cost_usd != null || result?.cost != null || (event.cost_usd === null && item.tokens != null))) {
      item.costUsd = number(cost.cost);
      item.costApprox = !!event.estimated;
    }
  }

  function agentEvent(data, event) {
    const id = event.session_id;
    if (!id || id === 'orchestrator') return;
    if (event.type === 'session.opened') {
      data.sessions.set(id, event.session);
      return;
    }
    const key = turnKey(event);
    let turn = data.turns.get(key);
    if (event.type === 'session.stream') {
      if (turn) recordTool(turn, event);
      return;
    }
    if (event.type === 'session.attempt_stopped') {
      if (turn) Object.assign(turn.row, { status: 'failed', end: time(event.ts) });
      return;
    }
    const session = data.view.sessions?.get(id);
    const s = event.session || data.sessions.get(id) || session || {};
    const [step, sub] = String(event.step_id || '').split(':');
    if (s.agent === 'orchestrator' || sub === 'supervisor') return;
    const sent = event.type === 'session.message_sent';
    if (!turn) {
      const entry = row('agent', 'turn:' + key, step, data.chat.visits[step], sent ? time(event.ts) : null);
      data.items.push(entry);
      turn = { row: entry, open: new Map() };
      data.turns.set(key, turn);
    }
    const item = turn.row;
    item.sessionId = id;
    item.turn = event.turn ?? null;
    item.agent = s.agent || item.agent;
    item.mode = text(s.mode);
    item.effort = text(s.effort);
    item.simulates = s.simulates || item.simulates;
    item.provider = s.provider || item.provider;
    item.model = s.model || item.model;
    if (sent) {
      // An earlier note for the same agent is not proof that it was delivered.
      const note = data.notes.get(item.agent);
      if (note && text(event.prompt).includes('<handoff_note>\n' + note + '\n</handoff_note>')) item.receivedHandoff = note;
    } else {
      complete(item, event, session);
      data.last.set(id, item);
      data.turns.delete(key);
    }
  }

  function savedNote(data, event) {
    const note = text(event.note);
    if (!note) return;
    data.notes.set(event.agent, note);
    const previous = data.last.get(event.session_id);
    if (previous && previous.step === event.step_id && previous.agent === event.agent) previous.handoff = note;
  }

  function decision(data, event) {
    const id = event.approval_id;
    if (event.type === 'approval.requested') {
      if (data.gates.has(id)) return;
      const item = row('human', 'gate:' + id, event.step_id, data.chat.visits[event.step_id], time(event.ts));
      item.text = text(event.shape?.what || event.brief?.headline || event.message);
      item.status = 'waiting';
      data.gates.set(id, item);
      data.items.push(item);
      return;
    }
    const item = data.gates.get(id);
    if (!item) return;
    item.end = time(event.ts);
    item.status = event.withdrawn
      ? 'skipped'
      : 'done';
    item.decision = [data.chat.gates.get(id)?.resolved?.label, text(event.feedback)].filter(Boolean).join('\n');
    if (event.by && event.by !== 'user') {
      item.agent = event.by;
      item.kind = 'agent';
    }
  }

  function details({ item, machine }) {
    const { log, counts, command } = machine;
    item.log = log?.startsWith('logs/') && !log.split('/').includes('..') ? log : null;
    item.counts = counts && { passed: number(counts.passed), failed: number(counts.failed) };
    item.timeoutMin = number(machine.timeoutMin);
    item.stallMin = number(machine.stallMin);
    item.round = number(machine.round);
    item.testCommand = /^(?:npm|pnpm|yarn|bun) (?:run )?test(?::[\w-]+)?$/.test(command) ? command : '';
  }

  function stepEvent(data, event) {
    const step = event.step_id;
    const machine = data.chat.machine.get(step);
    if (event.type === 'step.started') {
      if (!machine) return;
      const item = row('machine', 'step:' + machine.id, step, machine.visit, time(event.ts));
      data.items.push(item);
      data.machines.set(step, { item, machine });
      return;
    }
    const current = data.machines.get(step);
    if (!current) {
      if (event.error) {
        const item = row('machine', 'fail:' + data.items.length, step, data.chat.visits[step], time(event.ts));
        Object.assign(item, { end: item.start, status: 'failed', error: text(event.output?.error) });
        data.items.push(item);
      }
      return;
    }
    details(current);
    current.item.error = text(current.machine.error);
    current.item.status = machineStatuses[current.machine.state] || 'unknown';
    current.item.text = text(current.machine.summary || current.machine.name);
    current.item.end = time(event.ts);
    data.machines.delete(step);
  }

  function supervisor(data, event) {
    const step = event.step_id;
    let item = data.supervisors.get(step);
    if (!item) {
      item = row('agent', 'supervisor:' + data.items.length, step, data.chat.visits[step], time(event.ts));
      item.agent = 'supervisor';
      data.supervisors.set(step, item);
      data.items.push(item);
    }
    if (event.type === 'supervisor.started') return;
    item.end = time(event.ts);
    item.status = 'done';
    item.text = [text(event.explanation || event.record), text(event.user_action)].filter(Boolean).join('\n');
    const answer = window.RunChatModel.supervisorAnswer(event);
    item.answeredGate = answer !== null;
    item.decision = item.answeredGate
      ? t('runchat.supervisor_answered_gate', { answer })
      : [event.action, event.goto].filter(Boolean).join(' → ');
    data.supervisors.delete(step);
  }

  function resume(data, event) {
    const previous = event.resumed_from;
    if (event.type === 'workflow.started' && !previous?.run_id) return;
    const step = previous?.step || event.step_id;
    const item = row('machine', 'resume:' + data.items.length, step, data.chat.visits[step], time(event.ts));
    item.text = previous ? t('notify.resumed_from', { run: previous.run_id, step: data.chat.stepName(step) }) : t('run.resumed');
    item.status = 'done';
    item.end = item.start;
    data.items.push(item);
    if (event.type !== 'run.recovered') return;
    for (const [id, gate] of data.gates) {
      if (id !== event.kept_gate && gate.status === 'waiting') gate.status = 'unknown';
    }
    for (const lost of event.lost_turns || []) {
      const turn = data.turns.get(turnKey(lost));
      if (turn) turn.row.status = 'unknown';
    }
    for (const entry of data.machines.values()) entry.item.status = 'unknown';
    data.machines.clear();
    data.chat.machine.clear();
  }

  // #926: with Accounts v2 (a choice code) the two accounts' current names (window.RunAccounts, when loaded) and why the
  // new one was chosen; never the provider's own message (`reason`). Without the code: today's sentence.
  function accountSwitch(change, from, to) {
    if (!change.choiceReason) return t('runchat.account_switch', { from, to });
    const accounts = window.RunAccounts;
    return t('runchat.account_switch_why', {
      from: accounts ? accounts.label(change.fromId, from) : from,
      to: accounts ? accounts.label(change.toId, to) : to,
      reason: accounts ? accounts.words('account_reason', change.choiceReason) : '',
    }).replace(/[\s.:]+$/, '');
  }

  // #926: a wait for an account (a `reason`, Accounts v2) is waiting until the event that ends it (RunChatModel.endsWait)
  function accountWait(data, item, wait) {
    const accounts = window.RunAccounts;
    const provider = window.Providers?.resolve(wait.provider)?.short || wait.provider;
    item.text = t('runchat.account_wait', { provider, reason: accounts ? accounts.words('account_wait', wait.waitReason) : '' });
    item.nextAttempt = accounts ? accounts.nextAttempt(wait.nextAttempt) : text(wait.nextAttempt);
    item.status = 'waiting';
    data.waits.set(item, wait.agent);
  }

  function endWaits(data, event) {
    for (const [item, agent] of data.waits) {
      if (!window.RunChatModel.endsWait(event, agent)) continue;
      Object.assign(item, { status: 'done', end: time(event.ts) ?? item.start });
      data.waits.delete(item);
    }
  }

  function fallback(data, event) {
    const change = window.RunChatModel.fallbackOf(event, data.chat.visits);
    const step = change.stepId;
    const item = row('agent', 'fallback:' + data.items.length, step, change.visit, time(change.ts));
    item.agent = change.agent;
    item.accountSwitch = change.variant === 'account';
    item.fallback = !item.accountSwitch;
    const from = change.from.replace(':', ' · ');
    const to = change.to.replace(':', ' · ');
    const reason = change.reason.match(/usage limit|rate limit|out of credits/i)?.[0];
    item.text = item.accountSwitch ? accountSwitch(change, from, to)
      : [t('runchat.fell_back_in_stepid', { stepId: data.chat.stepName(step) }), from, '→', to, reason].filter(Boolean).join(' ');
    item.status = 'done';
    item.end = item.start;
    data.items.push(item);
  }

  function dispatch(data, event) {
    switch (event.type) {
      case 'step.log':
      case 'log':
        data.chat.apply(event);
        break;
      case 'workflow.started':
        data.chat.apply({ type: event.type, display: event.display });
        resume(data, event);
        break;
      case 'run.recovered':
        resume(data, event);
        break;
      case 'supervisor.started':
      case 'supervisor.decision':
        supervisor(data, event);
        break;
      case 'run.waiting_credits': {
        const [id] = data.chat.apply(event);
        const wait = data.chat.byId.get(id);
        if (!wait) break;
        const item = row('agent', 'credits:' + data.items.length, wait.stepId, wait.visit, time(wait.ts));
        item.agent = wait.agent;
        item.waitingCredits = true;
        const until = time(wait.until);
        const provider = wait.provider;
        item.text = until == null ? t('runchat.waiting_credits', { provider })
          : t('runchat.waiting_credits_until', { provider, until: new Date(until).toLocaleString() });
        item.end = item.start;
        item.status = 'done';
        if (wait.waitReason) accountWait(data, item, wait);
        data.items.push(item);
        break;
      }
      case 'agent.account_switch':
      case 'agent.fallback':
        fallback(data, event);
        break;
      case 'session.opened':
      case 'session.message_sent':
      case 'session.message_received':
      case 'session.stream':
      case 'session.attempt_stopped':
        agentEvent(data, event);
        break;
      case 'handoff.saved':
        savedNote(data, event);
        break;
      case 'step.started':
      case 'step.finished':
        data.chat.apply(event);
        stepEvent(data, event);
        break;
      case 'approval.requested':
      case 'approval.resolved':
        data.chat.apply(event);
        decision(data, event);
        break;
    }
  }

  function build(view) {
    /** @type {ReturnType<typeof row>[]} */
    const items = [];
    const data = {
      view, items, chat: new window.RunChatModel.RunChatModel(), sessions: new Map(),
      supervisors: new Map(), turns: new Map(), last: new Map(), notes: new Map(), gates: new Map(), machines: new Map(),
      waits: new Map(), // #926: a wait for an account in progress → its agent
    };
    let lastSeq = 0;
    for (const event of view.events || []) {
      if (event.seq && event.seq <= lastSeq) continue;
      if (event.seq) lastSeq = event.seq;
      if (data.waits.size) endWaits(data, event);
      dispatch(data, event);
    }
    // a past run, or one that ended without workflow.finished: its wait is over, the row stays without the pill
    if (view.past || view.run?.finishedAt != null) for (const item of data.waits.keys()) item.status = 'done';
    for (const entry of data.machines.values()) {
      details(entry);
      if (entry.machine.state === 'waiting') entry.item.status = 'waiting';
    }
    if (view.past || view.run?.finishedAt != null) {
      for (const item of data.items) {
        if (item.status === 'running' || item.status === 'waiting') item.status = 'unknown';
      }
    }
    for (const item of data.items) {
      if (item.step) item.stepName = data.chat.stepName(item.step);
      item.failed = item.status === 'failed';
    }
    return data.items;
  }
  return { build };
})();
