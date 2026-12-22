// @ts-check
// Costs, limits and budgets (#250, from packages/engine/engine/workflow.js): the run's `max_total_duration` and
// `max_total_cost_usd` checked before every step (`checkLimits`, children included; the duration
// counts the work, the time waiting for the owner at gates excluded: `gateClockMs`, #416; #644: and for the pull request,
// a `wait:`'s polls and the engine off, overlaps once, an agent turn counting again: `waitClockMs`), the limits per
// model (`modelLimits`, #262), the monthly budget per provider over this run and its peers
// (`checkBudget`), the context pause gate (`contextGate`; the allowance, #147: a fixed
// `max_total_context`, else `context_per_point` × the run's complexity between `context_floor` and
// `context_ceiling`, `contextAllowanceOf`, said at the run's start; #309: without context keys, the
// context guard rail of Settings › Execution, 200M by default; #212: one gate per run, every turn
// that starts while it waits shares its answer, `releaseContextGates` for older duplicates), the supervisor's and the
// children's spend, the price of a turn on a model Claude Code does not know (`priceUnrecognizedTurn`,
// #369), and the step timing and context metrics of the summary (`timingSummary`,
// `contextSummary`). `childRunCost`: what a child run cost from its summary (#175);
// `childRunTotal`: the same with its mark (#72).

'use strict';

const {
  contextTokens,
  unknownUsd,
} = require('@craftorio/shared/session-cost');
const { complexityOfIssues } = require('@craftorio/shared/issue-complexity');
const I18n = require('@craftorio/shared/i18n');
const {
  priceOf,
  providerId,
  sessionCost,
  tokensCost,
  totalTokens,
  WARN_AT,
} = require('../../domains/usage/usage');
const { nightLimits } = require('./step-registry');
const {
  allowanceFor,
  contextLimits,
  guardRailOf,
} = require('./context-allowance');
const sessionCache = require('../../domains/session/session-cache');
const { render } = require('./templates');
const { parseDuration } = require('./load');

const kTokens = (n) => (n == null ? '?' : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

// What a child run cost from its summary (#175): its own sessions and its own child runs.
const childRunCost = (summary) => +((+summary?.cost_usd || 0) + (+summary?.children_cost_usd || 0)).toFixed(6);

// #72: that cost and, when it includes one the app does not know, its mark (a child run's result)
const childRunTotal = (summary) => ({ cost_usd: childRunCost(summary), ...(summary?.cost_approx || (summary?.child_runs || []).some((c) => c.cost_approx) ? { cost_approx: true } : {}) });

const methods = {
  checkLimits() {
    const lim = this.wf.orchestrator?.limits || {};
    const day = this.dayLimits();
    const maxDur = this.effectiveLimits().duration;
    // #416: the limit measures the work, not the time waiting for the owner at gates (#10: a recovered
    // run's gate clock comes back from its log in seedRecovery, before its first check); #644: nor the time
    // waiting for its pull request or its checks, nor the engine being off (waitClockMs)
    const gateWaitMs = this.gateClockMs();
    const waitMs = this.waitClockMs();
    const worked = Date.now() - this.startedAt - waitMs;
    if (maxDur && worked > maxDur) {
      const hours = (ms) => `${+(ms / 3600e3).toFixed(1)}h`;
      const value = maxDur === day.duration ? lim.max_total_duration : hours(maxDur);
      this.emitEvent('limit.exceeded', { limit: 'max_total_duration', value, worked_ms: worked, gate_wait_ms: gateWaitMs, wait_ms: waitMs });
      const waited = waitMs >= 0.05 * 3600e3 ? ` It also waited ${hours(waitMs)} (gates, pull requests, checks, the engine off), not counted.` : '';
      throw new Error(`Maximum duration exceeded (worked ${hours(worked)} of ${value}).${waited}`);
    }
    const children = this.childrenCostUsd();
    const cost = this.runCostUsd();
    const maxCost = this.maxTotalCost();
    if (maxCost && cost > maxCost) {
      this.emitEvent('limit.exceeded', { limit: 'max_total_cost_usd', value: maxCost, current: cost, ...(children ? { children } : {}) });
      throw new Error(`Maximum cost exceeded (US$ ${maxCost}${children ? `, of which US$ ${children.toFixed(2)} by its child runs` : ''}).`);
    }
  },

  // The run's cost so far (US$): its sessions and its child runs' (#175); #369: the CLI's figure of the turns the app
  // has no price for counts too, so a limit is never skipped. #427: the PR footer's cost (ctx.run_cost).
  runCostUsd() {
    return [...this.sessions.values()].reduce((a, s) => a + s.costUsd + (s.cliOnlyUsd || 0), 0) + this.childrenCostUsd();
  },

  // #262: the limits of a model (the workflow's `models`, else Settings'), {} for none
  modelLimits(model) {
    return (model && this.models && Object.hasOwn(this.models, model) && this.models[model]) || {};
  },

  // The day cost limit: orchestrator.limits.max_total_cost_usd, lifted to the largest
  // max_total_cost_usd of the models its agents run on now (#262: e.g. a developer on Fable 5.2).
  // A workflow without a cost limit stays without one. #421: a template (pr-review's "{{ inputs.budget_usd }}") is
  // rendered first, and is the run's own budget: never lifted by the models' limits.
  dayTotalCost() {
    const raw = this.wf.orchestrator?.limits?.max_total_cost_usd;
    const templated = typeof raw === 'string' && raw.includes('{{');
    const base = Number(typeof raw === 'string' ? render(raw, this.ctx).trim() : raw) || 0;
    if (!base || templated) return base;
    return Math.max(base, ...Object.values(this.wf.agents).map((a) => Number(this.modelLimits(a.model).max_total_cost_usd) || 0));
  },

  // The run's cost limit in force: the day one, expanded tonight (#337)
  maxTotalCost() {
    return this.effectiveLimits().cost;
  },

  // The workflow's own limits (#337): { context (tokens), cost (US$, after the #262 lift), duration (ms) },
  // templates rendered; null / 0 when it sets none
  dayLimits() {
    const lim = this.wf.orchestrator?.limits || {};
    const rendered = (raw) => (raw == null ? null : render(String(raw), this.ctx).trim());
    return {
      context: this.contextAllowanceOf().context,
      cost: this.dayTotalCost(),
      duration: parseDuration(rendered(lim.max_total_duration), null) || null,
    };
  },

  // The run's context allowance (#147): { context (tokens, null for none), complexity, fixed }.
  // A fixed orchestrator.limits.max_total_context wins; else context_per_point × the run's complexity
  // (its issues' complexity:n labels, 3 for an issue without one or a run without issues, as the
  // roadmap's estimates count), never below context_floor nor above context_ceiling.
  // #309: a workflow without context keys (every bundled one) gets the context guard rail (the run's
  // contextGuardRail option, Settings › Execution; 200M by default), `guardRail: true`.
  contextAllowanceOf() {
    const limits = contextLimits(this.wf?.orchestrator?.limits, (raw) => render(String(raw), this.ctx));
    const complexity = complexityOfIssues(this.issues);
    const own = allowanceFor(limits, complexity);
    if (own) return { context: own, complexity, fixed: !!limits.fixed, guardRail: false };
    return { context: guardRailOf(this.contextGuardRail), complexity, fixed: false, guardRail: true };
  },

  // The line the run's start says (#147): its allowance and why ("complexity 8 → 64M"), null without one
  contextAllowanceText() {
    const { context, complexity, fixed, guardRail } = this.contextAllowanceOf();
    if (!context) return null;
    const m = `${+(context / 1e6).toFixed(1)}M`;
    if (guardRail) return `Context allowance: ${m} (the context guard rail, Settings › Execution)`;
    return fixed ? `Context allowance: ${m} (fixed by the workflow)` : `Context allowance: complexity ${complexity} → ${m}`;
  },

  // The limits in force now (#337, packages/engine/domains/night/night-limits.js): the day ones, expanded by tonight's settings
  // (read at each call, so a raise reaches a run in progress at its next check), never below the
  // highest this run was granted (the morning never cuts a run). Each new grant is recorded as a
  // `limits.expanded` event { day, limits } (the morning summary's runs past a day limit).
  effectiveLimits() {
    const day = this.dayLimits();
    const tonight = this.nightLimits?.() || null;
    const e = nightLimits().effectiveLimits(day, tonight, this.grantedLimits);
    if (tonight || this.grantedLimits) {
      const prev = this.grantedLimits;
      this.grantedLimits = e;
      if (!prev || ['context', 'cost', 'duration', 'turns'].some((k) => e[k] !== prev[k])) this.emitEvent('limits.expanded', { day, limits: e });
    }
    return e;
  },

  // The owner raised tonight's limits (#337, the service calls it on every live run): a context_limit
  // gate already open stays open for the owner to answer, with a note. Never resolves, skips or times out a gate.
  noteLimitsRaised() {
    for (const a of this.approvals.values()) {
      if (!a.gate || !String(a.stepId).endsWith(':context_limit')) continue;
      a.gate.note = 'The limits were raised after it opened: it still waits for your answer.';
      this.emitEvent('log', { level: 'info', message: `${a.stepId}: the limits were raised after it opened; it still waits for the owner.` });
    }
  },

  // The run's context allowance (contextAllowanceOf, #147): the context the run's agents have read
  // (input + cache read/write, summed over every turn). Past it, the run pauses before the next
  // agent turn until the user answers: Continue grants one more block of the same size, Stop
  // ends the run as cancelled (its branch keeps the work, so it can be resumed). Never cuts a turn.
  // #337: the limit is the one in force (effectiveLimits), so tonight's raise moves the allowance up.
  // #212: one gate per run. A turn that starts while it waits (the on-call supervisor's, the oracle's,
  // another agent's) waits on the same answer (`contextWait`) instead of opening another: Continue
  // releases every waiter, Stop rejects them all with Cancelled.
  contextGate(stepId) {
    const lim = this.effectiveLimits().context;
    if (!lim) return Promise.resolve();
    const used = [...this.sessions.values()].reduce((a, s) => a + contextTokens(s.tokens), 0);
    this.contextAllowance = Math.max(this.contextAllowance || 0, lim);
    if (used < this.contextAllowance) return Promise.resolve();
    if (!this.contextWait) {
      this.contextWait = this.askContextLimit(stepId, used, lim).finally(() => { this.contextWait = null; });
    }
    return this.contextWait;
  },

  // #212: the context-limit question itself (contextGate shares its promise between callers)
  async askContextLimit(stepId, used, lim) {
    const m = (n) => `${(n / 1e6).toFixed(1)}M`;
    this.emitEvent('limit.exceeded', { limit: 'max_total_context', value: this.contextAllowance, current: used, paused: true });
    // #309: past the guard rail, say why it pauses (an agent may be looping or reading without progress): the card
    // names the guard rail and recommends nothing, asking to check the step is not looping before Continue
    const guardRail = this.contextAllowanceOf().guardRail;
    const why = guardRail
      ? 'the context guard rail, Settings › Execution: a run reading this much may have an agent looping or reading without progress'
      : 'its allowance, orchestrator.limits';
    const sizes = { used: m(used), limit: m(this.contextAllowance) };
    const advice = guardRail
      ? { what: I18n.t('engine.context_guard_rail_what', sizes), recommend: null, no_recommendation: I18n.t('engine.context_guard_rail_no_recommendation') }
      : { what: I18n.t('engine.context_limit_what', sizes), recommend: { option: 'continue', reason: I18n.t('engine.context_limit_recommend') } };
    const { answer } = await this.requestApproval({
      id: `${stepId}:context_limit`, raw: true,
      message: `Paused: this run's agents have read ${m(used)} tokens of context, past its limit of ${m(this.contextAllowance)} (${why}).\n\nContinue to allow another ${m(lim)}, or stop the run (its branch keeps the work, so it can be resumed).`,
      choices: [{ id: 'continue', label: I18n.t('engine.context_limit_continue', { size: m(lim) }) }, { id: 'stop', label: I18n.t('engine.gate_stop_label') }],
      // #438: the gate's fixed shape (run/gate-shape.js)
      shape: {
        ...advice,
        options: [
          { id: 'continue', consequence: I18n.t('engine.context_limit_continue_help', { size: m(lim) }) },
          { id: 'stop', consequence: (await this.stopConsequence?.()) || I18n.t('engine.gate_stop_help') }, // #691
        ],
        details: [I18n.t('engine.context_limit_detail', { step: stepId })],
      },
    });
    if (answer !== 'continue') {
      this.emitEvent('log', { level: 'info', message: `context limit: stopped by ${answer === false || answer === 'stop' ? 'the user' : 'timeout'}` });
      this.stop();
      throw new Error('Cancelled');
    }
    this.contextAllowance = used + lim;
    this.emitEvent('log', { level: 'info', message: `context limit: continued up to ${m(this.contextAllowance)}` });
    this.setStatus(this.orchestrator, 'active');
  },

  // #212: the owner answered Continue on a context-limit gate (`answeredId`). A run opened before the fix may
  // hold another one (the supervisor's copy): it is covered by that answer, resolved as continue with
  // `approval.resolved` { by: 'duplicate', covered_by }. Only `:context_limit` gates of a run with a context
  // limit; never another gate, never on Stop or a timeout (the caller checks the answer).
  releaseContextGates(answeredId) {
    if (!this.effectiveLimits().context) return;
    const copies = [...this.approvals].filter(([id, a]) => id !== answeredId && String(a.stepId).endsWith(':context_limit'));
    for (const [id, a] of copies) {
      this.approvals.delete(id);
      this.emitEvent('approval.resolved', { approval_id: id, step_id: a.stepId, choice: 'continue', by: 'duplicate', covered_by: answeredId });
      this.emitEvent('log', { level: 'info', message: `context limit: ${a.stepId} covered by the owner's Continue on ${answeredId}` });
      a.resolve({ answer: 'continue', feedback: '', by: 'duplicate' });
    }
    if (copies.length) this.syncGateClock();
  },

  // Monthly budget per provider: checked before every real (non-mock) turn, over this run's sessions
  // and those of the other runs in progress.
  checkBudget(providerName) {
    const id = providerId(providerName);
    const b = id && this.budget[id];
    if (!b || (!b.limitUsd && !b.limitTokens)) return;
    let usd = b.usedUsd || 0;
    let tokens = b.usedTokens || 0;
    for (const s of [...this.sessions.values(), ...this.peerSessions()]) {
      if (providerId(s.provider) !== id) continue;
      usd += sessionCost({ cost_usd: s.costUsd + (s.cliOnlyUsd || 0), model: s.model, tokens: s.tokens }, this.prices) || 0;
      tokens += totalTokens(s.tokens);
    }
    const pct = Math.max(b.limitUsd ? usd / b.limitUsd : 0, b.limitTokens ? tokens / b.limitTokens : 0);
    const detail = [b.limitUsd && `$${usd.toFixed(2)} of $${b.limitUsd}`, b.limitTokens && `${tokens} of ${b.limitTokens} tokens`].filter(Boolean).join(', ');
    if (pct >= 1) {
      this.emitEvent('budget.exceeded', { provider: id, usd, tokens, limit_usd: b.limitUsd, limit_tokens: b.limitTokens, blocked: b.blockOnLimit });
      if (b.blockOnLimit) throw new Error(`Monthly budget for ${b.name || id} reached (${detail}). Raise it in Usage or wait for next month.`);
    } else if (pct >= WARN_AT && !this.budgetWarned.has(id)) {
      this.budgetWarned.add(id);
      this.emitEvent('log', { level: 'warn', message: `${b.name || id} is at ${Math.round(pct * 100)}% of its monthly budget (${detail}).` });
    }
  },

  // #369: a Claude turn on a model the installed Claude Code does not know (res.unrecognized, from its
  // stderr): the CLI priced it at another model's rates, so the turn is priced from its tokens at the
  // model's prices (settings.prices, else the adapter's table), cache writes at the session's cache
  // tier. The CLI's figure stays as cli_cost_usd. With no price the turn's cost is unknown (null) and
  // the CLI's figure counts toward the limits (s.cliOnlyUsd) and, marked, in the totals (unknown_cli_usd,
  // #72, packages/shared/session-cost.js). Rewrites res.costUsd; warns once per model. Returns the fields of the turn's event ({} for a model the CLI knows).
  priceUnrecognizedTurn(session, res, { tier, stepId, agentName }) {
    const u = res.unrecognized;
    if (!u) return {};
    const model = u.model || session.model;
    const cliCost = res.costUsd ?? null;
    const price = priceOf(model, this.prices);
    const cost = price ? +tokensCost(res.usage, price, sessionCache.cacheLifetimeMs('claude', { tier: tier || session.cacheTier || null })).toFixed(6) : null;
    const source = cost == null ? 'unknown' : 'tokens';
    res.costUsd = cost;
    if (cost == null) session.cliOnlyUsd = (session.cliOnlyUsd || 0) + (cliCost || 0);
    const before = unknownUsd(session.costEstimate);
    const unknown = cost == null ? (before || 0) + (cliCost || 0) : before;
    session.costEstimate = {
      source, model, cli_version: u.cliVersion || null,
      cli_cost_usd: +((session.costEstimate?.cli_cost_usd || 0) + (cliCost || 0)).toFixed(6),
      ...(unknown != null ? { unknown_cli_usd: +unknown.toFixed(6) } : {}),
    };
    if (!this.unknownModelWarned.has(model)) {
      this.unknownModelWarned.add(model);
      const cli = `Claude Code${u.cliVersion ? ` ${u.cliVersion}` : ''}`;
      this.emitEvent('log', {
        level: 'warn', kind: 'unrecognized_model', step_id: stepId, agent: agentName, model,
        message: `[${agentName}] ${cli} does not know ${model}: it priced the turn at another model's rates (US$ ${(cliCost || 0).toFixed(4)}). `
          + (cost == null
            ? `There is no price for ${model}: its cost is unknown (add one in Usage › Prices); the run's limits count the CLI's figure.`
            : 'Its turns are estimated from tokens at its own prices.')
          + ' Update the CLI with `claude update`.',
      });
    }
    return { cost_source: source, cli_cost_usd: cliCost, ...(cost == null ? { cost_note: `no price for ${model}` } : {}) };
  },

  // What this run's child runs cost (#175), their own children included: it counts toward this run's
  // max_total_cost_usd and shows next to its cost; their context never counts toward its context limit.
  childrenCostUsd() {
    return this.childRuns.reduce((a, c) => a + (+c.cost_usd || 0), 0);
  },

  supervisorCost() {
    return [...this.sessions.values()].filter((s) => s.agent === this.supervisorCfg?.agent).reduce((a, s) => a + (s.costUsd || 0), 0);
  },

  addStepTiming(stepId, t) {
    const s = (this.stepTiming[stepId || 'delegated'] ??= { turns: 0, duration_ms: 0, active_ms: 0, waiting_ms: 0, stalled_ms: 0 });
    s.turns++;
    for (const k of ['duration_ms', 'active_ms', 'waiting_ms', 'stalled_ms']) s[k] += t[k];
  },

  // Agent time per step: active (the model working) vs waiting (a tool call running), and the part
  // of the waits with no output past idleWarnMs (stalled). Explains why a slow step was slow.
  // gate_wait_ms: the time the run waited for the owner at its human gates, apart from agent time.
  timingSummary() {
    const total = { duration_ms: 0, active_ms: 0, waiting_ms: 0, stalled_ms: 0 };
    for (const s of Object.values(this.stepTiming)) for (const k of Object.keys(total)) total[k] += s[k];
    const gateWaitMs = Object.values(this.gateWaits).reduce((a, g) => a + g.wait_ms, 0);
    return { steps: this.stepTiming, ...total, gates: this.gateWaits, gate_wait_ms: gateWaitMs };
  },

  // #416: the time this run waited for the owner with at least one gate open (gates open together
  // count once), the gate open now included: what max_total_duration does not count
  gateClockMs() {
    const c = this.gateClock;
    return c ? c.total + (c.since == null ? 0 : Date.now() - c.since) : 0;
  },

  // Starts or stops the gate clock after a gate opens or closes (#416)
  syncGateClock() {
    const c = (this.gateClock ??= { total: 0, since: null });
    if (this.approvals.size && c.since == null) c.since = Date.now();
    else if (!this.approvals.size && c.since != null) {
      c.total += Date.now() - c.since;
      c.since = null;
    }
    this.syncWaitClock();
  },

  // #644: the time the run waited, gates (#416) and its pull request or checks together (overlaps count once),
  // the engine off before a recovery included (resume.js waitClockFromEvents): what max_total_duration does not count
  waitClockMs() {
    const c = this.waitClock;
    return c ? c.total + (c.since == null ? 0 : Date.now() - c.since) : 0;
  },

  // #644: a wait that is not a gate opens or closes: `key` is a pr_monitor step's id, or `<step>:poll` for the
  // sleep between a `wait:`'s polls (transitions.js), or the wait for an account itself (#912, accounts.js); closeWait() with no key closes them all (the step ended)
  openWait(key) {
    (this.waitsOpen ??= new Set()).add(key);
    this.syncWaitClock();
  },
  closeWait(key = null) {
    if (key == null) this.waitsOpen?.clear();
    else this.waitsOpen?.delete(key);
    this.syncWaitClock();
  },

  // #644: `promise` awaited as the wait `key` (none: a plain await), e.g. the sleep between a `wait:`'s polls
  // (transitions.js loopWait: the CI's checks, a parent's pull request)
  async asWait(key, promise) {
    if (key == null) return promise;
    this.openWait(key);
    try {
      return await promise;
    } finally {
      this.closeWait(key);
    }
  },

  // #644: an agent turn starts (+1) or ends (-1): it is work, whatever the run waits for meanwhile (the
  // watcher's correction, an answer to a comment)
  noteTurnRunning(delta) {
    this.turnsRunning = Math.max(0, (this.turnsRunning || 0) + delta);
    this.syncWaitClock();
  },

  // #644: starts or stops the wait clock: it runs while a gate is open, or a wait is open with no agent turn running
  syncWaitClock() {
    const c = (this.waitClock ??= { total: 0, since: null });
    const idle = this.approvals?.size > 0 || (this.waitsOpen?.size > 0 && !this.turnsRunning);
    if (idle && c.since == null) c.since = Date.now();
    else if (!idle && c.since != null) {
      c.total += Math.max(0, Date.now() - c.since);
      c.since = null;
    }
  },

  // Per run and per agent: context at the start of each turn, its peak, tokens, and the tokens spent
  // on turns that could not progress ("waste": every tool call refused, or a blocked /loop iteration).
  // subagent_calls: sub-agent calls per agent, in total and per step, to compare runs (#160).
  contextSummary() {
    const agents = {};
    let waste = 0;
    for (const r of this.turnLog) {
      const a = (agents[r.agent] ??= { mode: r.mode, turns: 0, fresh_sessions: 0, tokens: 0, peak: null, waste_tokens: 0, subagent_calls: 0, subagent_calls_by_step: {}, per_turn: [] });
      a.turns++;
      if (r.fresh) a.fresh_sessions++;
      a.tokens += r.tokens;
      if (r.context_peak != null) a.peak = Math.max(a.peak || 0, r.context_peak);
      if (r.waste) { a.waste_tokens += r.tokens; waste += r.tokens; }
      if (r.subagent_calls) {
        a.subagent_calls += r.subagent_calls;
        a.subagent_calls_by_step[r.step] = (a.subagent_calls_by_step[r.step] || 0) + r.subagent_calls;
      }
      a.per_turn.push({ step: r.step, visit: r.visit, start: r.context_start, peak: r.context_peak, tokens: r.tokens, ...(r.subagent_calls ? { subagent_calls: r.subagent_calls } : {}), ...(r.waste ? { waste: r.waste } : {}), ...(r.cut ? { cut: true, requests: r.requests } : {}) });
      if (a.per_turn.length > 200) a.per_turn.shift();
    }
    return { agents, waste_tokens: waste };
  },
};

module.exports = {
  childRunCost,
  childRunTotal,
  kTokens,
  methods,
};
