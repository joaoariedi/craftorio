// @ts-check
// Human gates, `type: human_approval` (#250, from packages/engine/engine/workflow.js): `openGate` runs the gate's
// `check:` then `requestApproval` emits approval.requested (choices, feedback, local preview, diff,
// the gate brief) and waits for `resolveApproval` (the public API the service and the UI answer
// with; a `feedback_required` choice without a text is refused); `withdrawApproval` closes an
// open gate, `pendingGates` lists them for runs:active. The time a gate is open is not run time
// (`syncGateClock`, #416; a gate a recovery asks again keeps its first requested_at, #10; #451: a workflow
// gate a recovered run waited at is kept as it was, `restoreGate`, with no new event), and an
// answer given while the run is over a limit stops the run at the gate before it is taken. Automation never crosses a gate:
// `kind: escalation` only lets the supervisor on call try first (packages/engine/engine/run/supervision.js).
// #165: a gate's message reads in the interface language with `message_key` + `message_params` (gateMessage), a
// choice's label and help with `label_key`/`help_key` and their `label_params`/`help_params` (the run's values).

'use strict';

const path = require('path');
const I18n = require('@craftorio/shared/i18n');
const { gateStatusOf } = require('@craftorio/shared/gate-facts');
const { dependencyGuard } = require('./step-registry');
const { checkAttachments } = require('../providers');
const gateSummary = require('../gate-summary');
const {
  buildShape,
  checkGateShape,
  englishSentence,
  fitsWhat,
  repairShape,
} = require('./gate-shape');
const mergeQueue = require('../merge-queue');
const {
  evalExpr,
  render,
} = require('./templates');
const { GATE } = require('./field-rules');
const { parseDuration } = require('./load');
const { extractJson, validateSchema } = require('./outputs');
const { pausedError } = require('./resume');
const { gateScope } = require('./supervision');
const { asksDelegation, handsOff } = require('./delegation');

// #423: an answer that only ends the run needs no slot: the Stop of the engine's own gates (their `stop`
// choice: context limit, stuck step, restack), or a workflow gate's answer whose transition goes to `end` with no
// action, delegate, merge, ship or precheck (a reject, a timeout). An agent's question goes back to its next turn,
// whatever the answer. Anything else (or an expression that fails) is work.
function answerEnds(ctx, step, v) {
  if (!v || !('answer' in v)) return false;
  if (step.raw) return step.by !== 'agent' && v.answer === 'stop';
  try {
    const t = takenTransition(ctx, step, v.answer, v.feedback || '');
    return !!t && t.goto === 'end' && !t.action && !t.delegate && !t.merge && !t.ship && !t.precheck;
  } catch {
    return false;
  }
}

// The transition a gate's answer takes in the run's current values (the scope the engine evaluates,
// supervision.js gateScope), or undefined. A `when` that fails to evaluate throws, or is skipped with `skipErrors`.
function takenTransition(ctx, step, answer, feedback = '', { skipErrors = false } = {}) {
  if (!step.transitions?.length) return undefined;
  const { scope } = gateScope(ctx || {}, step, answer, feedback);
  return step.transitions.find((x) => {
    if (!skipErrors) return evalExpr(x.when, scope);
    try { return evalExpr(x.when, scope); } catch { return false; }
  });
}

// #10: a gate's requested_at, now; the gate a recovery asks again keeps the time it was first asked
// (its wait_ms counts it all), once, in the recovered step's first visit (runStep forgets it after)
function firstAskedAt(run, stepId) {
  const reasked = run.recovered?.openGate?.step === stepId ? run.recovered.openGate : null;
  if (reasked) run.recovered.openGate = null;
  return new Date(reasked ? reasked.requestedAt : Date.now()).toISOString();
}

// What the supervisor on call found, under a gate's message ('' without a diagnosis): the record's text for the
// timeline and the phone. #438: the card shows the gate's shape instead (the explanation only in its Details).
function diagnosisText(diagnosis) {
  if (!diagnosis) return '';
  return `\n\n---\nSupervisor on call${diagnosis.note ? ` (${diagnosis.note})` : ''}: ${diagnosis.explanation}`
    + `${diagnosis.recommend?.reason ? `\nRecommendation (${diagnosis.recommend.option}): ${diagnosis.recommend.reason}` : diagnosis.recommendation ? `\nRecommendation: ${diagnosis.recommendation}` : ''}`
    + `${diagnosis.user_action ? `\nAction only you can take: ${diagnosis.user_action}` : ''}`;
}

// #438: what an answer leads to when the gate does not say (its help): the transition the answer takes in the run's
// current values (the same scope the engine evaluates, supervision.js gateScope), what it does first (a local
// merge, a release, the gate's command), then where the run goes; '' when no transition matches
function transitionConsequence(step, id, ctx) {
  const t = takenTransition(ctx, step, step.choices ? id : id === 'approve', '', { skipErrors: true });
  if (!t?.goto) return '';
  const ending = t.goto === 'fail' || (t.goto === 'end' && t.status && t.status !== 'success')
    ? (t.status === 'cancelled' ? 'engine.gate_option_ends_cancelled' : 'engine.gate_option_ends_failed')
    : t.goto === 'end' ? 'engine.gate_option_ends' : '';
  const next = ending ? I18n.t(ending) : I18n.t('engine.gate_option_goes_to', { step: t.goto });
  if (t.merge) return I18n.t('engine.gate_option_merge', { base: String(ctx?.inputs?.base_branch || 'base'), next });
  if (t.ship) return I18n.t('engine.gate_option_ship', { next });
  if (t.action) return I18n.t('engine.gate_option_action', { next });
  return next;
}

// #438: the gate's status, the card's border colour (shape.status): failed (an escalation, a step the supervisor
// could not unblock, the engine's own gates: a limit, a failed fix, a conflict), attention (a decision only the
// owner takes: an agent's question, new dependencies, `kind: decision`), else from the workflow gate's own name:
// ready (a change to approve) or waiting; one rule with the card's (packages/shared/gate-facts.js gateStatusOf).
// An engine gate may set its own (`shape.status`).
function gateStatus(step, diagnosis) {
  if (step.shape?.status) return String(step.shape.status);
  return gateStatusOf({ id: step.id, kind: step.kind, by: step.by, dependencies: step.dependencies, raw: step.raw, diagnosed: !!diagnosis });
}

// The gate's text field (`feedback: true | { label, placeholder, label_key?, placeholder_key? }` on the step), as
// approval.requested carries it, or null without one. The run screen redesign (2026-11-28): its catalog keys go
// along, as a choice's label_key, so the screens read it in the interface language (the YAML texts stay the fallback).
function gateFeedback(step, ctx) {
  const fb = step.feedback === true ? {} : step.feedback || null;
  if (!fb) return null;
  return {
    label: render(fb.label || 'Anything to add? (optional)', ctx), placeholder: render(fb.placeholder || '', ctx),
    ...(fb.label_key ? { label_key: String(fb.label_key) } : {}), ...(fb.placeholder_key ? { placeholder_key: String(fb.placeholder_key) } : {}),
  };
}

// #166: `dependencies: <step>` on a gate: that dependency_check's packages (each marked `approved` when the owner
// approved it earlier in the run), the developer's reason and the checks that did not run, for the card; or null
function gateDependencies(step, ctx) {
  const checked = step.dependencies ? ctx.steps?.[step.dependencies]?.output : null;
  if (checked?.kind !== 'dependency_check') return null;
  return {
    packages: checked.packages || [], reason: checked.reason || '',
    ...(Number.isInteger(checked.attention) ? { attention: checked.attention } : {}),
    ...(Array.isArray(checked.not_checked) && checked.not_checked.length ? { not_checked: checked.not_checked } : {}),
  };
}

// the gates the supervisor on call tries first: an escalation, or one an exhausted loop leads to;
// never a human_edit gate (#647), which only the person ends
const supervisedGate = (step, exhausted) => step.type === 'human_approval' && (step.kind === 'escalation' || !!exhausted);

const stepAgentLabel = (s) => (s.agents ? s.agents.join(' · ') : s.agent || null);

/** A recovery may reuse a human answer for the same paths in the same run. */
function sensitiveApprovalIn(/** @type {any[]} */ events, /** @type {string[]} */ paths) {
  const expected = JSON.stringify(paths);
  const gate = events.findLast((e) => e.type === 'approval.requested' && e.owner_only && JSON.stringify(e.sensitive_paths) === expected);
  return !!gate && events.some((e) => e.type === 'approval.resolved' && e.approval_id === gate.approval_id && e.by === 'user' && e.choice === 'allow');
}

const ownerGateFields = (step) => step.owner_only ? { owner_only: true, sensitive_paths: step.sensitive_paths } : {};
// lands_red: <answer> (#729): the answer that goes on with a red suite; the Oracle never recommends it
// without the engine's proof that the red is on the base (oracle-gate-brief.js gateOptions)
const landsRedField = (step) => step.lands_red ? { lands_red: String(step.lands_red) } : {};

const methods = {
  seedSensitivePaths(/** @type {string[] | undefined} */ paths, /** @type {any} */ recover) {
    this.sensitivePaths = Array.isArray(paths) ? [...paths].sort() : [];
    this.sensitiveApproved = sensitiveApprovalIn(recover?.events || [], this.sensitivePaths);
  },

  /** Resolve the project owner's authorization before starting work. */
  async approveSensitivePaths(/** @type {string} */ stepId) {
    if (!this.sensitivePaths?.length || this.sensitiveApproved) return true;
    const paths = this.sensitivePaths;
    const what = I18n.t('engine.sensitive_paths_what', { count: paths.length });
    const choices = ['allow', 'stop'].map((id) => ({ id, label: I18n.t(`engine.sensitive_paths_${id}`), help: I18n.t(`engine.sensitive_paths_${id}_help`) }));
    const { answer } = await this.requestApproval({
      id: stepId, raw: true, owner_only: true, sensitive_paths: paths,
      message: [what, ...paths].join('\n'), choices,
      shape: { what, recommend: null, no_recommendation: I18n.t('engine.sensitive_paths_decision'),
        options: choices.map(({ id, help }) => ({ id, consequence: help })), details: paths },
    });
    if (answer === 'allow') return true;
    this.endStatus = { status: 'cancelled', message: I18n.t('engine.sensitive_paths_stop_help') };
    return false;
  },

  // A step's visit starts (runStep): counted and recorded → the gate a recovery kept open (#451: the visit its log
  // started goes on, no second step.started), else null
  startVisit(step, st) {
    st.visits++;
    st.firstVisitAt ??= Date.now();
    this.noteRecoveredVisit(); // #10
    const restored = GATE.includes(step.type) ? this.takeRestoredGate(step.id) : null;
    if (!restored) this.emitEvent('step.started', { step_id: step.id, visit: st.visits, iteration: st.iteration, step_type: step.type || 'agent', agent: stepAgentLabel(step) });
    return restored;
  },

  // A gate step's visit (runStep, packages/engine/engine/workflow.js): `kind: escalation`, or a gate an exhausted loop
  // leads to: the supervisor on call tries first; else the gate opens with its diagnosis or the answer it may not take
  // alone (#124). A decision gate: it may only send the run back. A human_edit gate (#647) is the person's.
  // #451: a restored gate (takeRestoredGate) was opened after its supervisor on call already tried: never a second try.
  // Resolves to { next: <step> } (the supervisor's goto, a failed check's recovery route) or { output, scope }.
  async runGateStep(step, st, t0, exhausted, restored) {
    const oc = !restored && supervisedGate(step, exhausted) ? await this.superviseEscalation(step, st, t0, { decision: step.kind !== 'escalation' }) : null;
    if (oc?.goto) { exhausted?.refund(); return { next: oc.goto }; }
    const routed = oc?.route !== undefined;
    const gate = routed ? { answer: oc.route, feedback: '' } : await this.openGate(step, t0, oc?.diagnosis, restored);
    if (gate.recover) return { next: gate.recover }; // #423: an answered gate already waited for a free slot (requestApproval)
    // who answered (#260): a `ship:` transition only follows the owner's own answer
    st.answeredBy = routed ? 'supervisor' : gate.by || 'unknown';
    // #124: a gate the supervisor answered alone says who, why and the answer's label
    const { output, scope } = gateScope(this.ctx, step, gate.answer, gate.feedback, routed ? oc.answer : {});
    const picked = (step.choices || []).find((c) => c.id === gate.answer);
    if (picked?.then !== undefined) this.thenFromChoice(step, picked);
    st.output = output;
    return { output, scope };
  },

  // A gate with `check:` (approve_merge): the PR/MR is checked right before the gate opens (its
  // message shows `check`), and again each time another run merges into the same repository while
  // it is open. With `check.on_fail`, a PR/MR that is not mergeable never reaches the person: the
  // gate is not opened (or is withdrawn) and the run takes the recovery route (recoverFromActionError).
  // A check that could not run (`error`) opens the gate anyway; the approved merge checks again.
  // Resolves to the approval ({ answer, feedback }) or { recover: <next step> }.
  // restored: the gate a recovery kept open (#451): its check already ran before it opened, only the watch goes on.
  /** @param {{ id: string, answered: Promise<any> } | null} [restored] */
  async openGate(step, t0, diagnosis = null, restored = null) {
    // #613 `remote_moved`: origin's work branch read again right before the gate, on every path and in every mode,
    // so it says what the team pushed while the suites ran; a failed fetch only leaves the last reading
    if (step.remote_moved && !restored && this.worktree?.repo && this.worktree?.base && this.machine?.fetchBase) {
      await this.machine.fetchBase({ repo: this.worktree.repo, base: this.worktree.base })
        .catch((e) => this.emitEvent('log', { level: 'warn', step_id: step.id, message: `${step.id}: could not fetch origin/${this.worktree.base} (${String(e.message).split('\n')[0]})` }));
    }
    // #613 `ci_run`: the CI run of that ref (the release's tag) read from the platform, its link never an agent's
    // answer: `release.ci_run` ({ url, status, conclusion }, null when none) for the gate's message
    if (step.ci_run && !restored && this.machine?.ciRun) {
      const ref = render(String(step.ci_run), this.ctx).trim();
      const run = ref ? await this.machine.ciRun({ repo: this.worktree?.repo || this.inputs.repo_path, ref }).catch(() => null) : null;
      this.ctx.release = { ...(this.ctx.release || {}), ci_run: run || null };
    }
    const c = step.check;
    if (!c) return this.requestApproval(step, diagnosis, restored);
    const failed = (r) => !!c.on_fail && !['passed', 'error'].includes(r.state);
    const first = restored ? null : await this.runCheck(c, step, 'check', this.ctx);
    if (first && failed(first)) return { recover: await this.gateCheckFailed(step, first, t0) };
    const pending = this.requestApproval(step, diagnosis, restored);
    const id = restored ? restored.id : `a${this.nApproval}`;
    const key = this.mergeKey(c, this.ctx);
    const off = mergeQueue.onMerged(async (m) => {
      if (m.runId === this.runId || m.key !== key || !this.approvals.has(id)) return;
      try {
        const again = await this.runCheck(c, step, 'check', this.ctx);
        if (failed(again)) this.withdrawApproval(id, again);
      } catch (e) {
        this.emitEvent('log', { level: 'warn', message: `${step.id}: could not check the PR/MR again after another merge: ${e.message}` });
      }
    });
    try {
      const res = await pending;
      if (!res.withdrawn) return res;
      // #423: the run held no slot at its open gate; its recovery route (an agent step, the supervisor) is work
      await this.waitForSlot?.();
      return { recover: await this.gateCheckFailed(step, res.withdrawn, t0) };
    } finally {
      off();
    }
  },

  async gateCheckFailed(step, check, t0) {
    const st = this.ctx.steps[step.id];
    st.output = { check, opened: false };
    this.emitEvent('step.finished', { step_id: step.id, visit: st.visits, iteration: st.iteration, output: st.output, duration_ms: Date.now() - t0, error: true });
    const e = Object.assign(new Error(`${check.target} cannot be merged (${check.state}): ${check.detail}. The approval was not asked.`), { check });
    return this.recoverFromActionError(step, { on_error: step.check.on_fail, recover: step.check.recover }, e);
  },

  // An open gate whose PR/MR stopped being mergeable (another run merged): nobody approves it.
  withdrawApproval(id, check) {
    const a = this.approvals.get(id);
    if (!a) return;
    this.approvals.delete(id);
    this.syncGateClock();
    this.emitEvent('approval.resolved', { approval_id: id, withdrawn: true, by: 'check', reason: `${check.state}: ${check.detail}` });
    this.setStatus(this.orchestrator, 'active');
    a.resolve({ withdrawn: check });
  },

  // #588: the Ship gate's target branch and what goes up since the last version (never empty when a target is set)
  // #613 `remote_moved`: what origin's work branch got while the suites ran (omitted when nothing)
  gateShip(step) {
    const target = step.ship_target ? this.gateText(step, step.ship_target) : '';
    if (!target) return null;
    const moved = step.remote_moved ? this.gateText(step, step.remote_moved) : '';
    return { target, goes_up: this.gateText(step, step.goes_up) || I18n.t('engine.release_ship_nothing_new'), ...(moved ? { remote_moved: moved } : {}) };
  },

  // Resolves to { answer, feedback }. `feedback: true | { label, placeholder, label_key?, placeholder_key? }` on the step asks the
  // UI for an optional free text next to the choices; it is the gate's `output.feedback`, and every
  // non-empty one is appended to the run-wide `feedback` list the next prompts can include.
  // A choice with `feedback_required: true` is refused without a text (resolveApproval returns false).
  // `local_preview: true` on the step offers Run locally (the service runs the worktree, see
  // packages/engine/domains/local/local-preview.js); it never answers the gate. `diff_base: <ref>` offers Show the diff (the
  // worktree's changes since that ref, in an embedded terminal).
  // diagnosis: the supervisor on call could not solve the problem of an escalation gate
  // ({ explanation, what, recommend: { option, reason }, options: [{ id, consequence }], details, user_action, note }):
  // it goes in `supervisor` and in the gate's shape (#438), the explanation under the message for the timeline.
  /** @param {{ explanation?: string, what?: string, recommend?: { option: string, reason: string } | null, options?: { id: string, consequence: string }[] | null, details?: string[] | null, user_action?: string | null, note?: string } | null} [diagnosis]
   *  @param {{ id: string, answered: Promise<any> } | null} [restored] */
  // restored: the gate a recovery kept open (#451, takeRestoredGate): its answer, nothing asked again.
  requestApproval(step, diagnosis = null, restored = null) {
    // #368: a run pausing after its current turn asks nothing more (a gate is never answered by a pause)
    if (this.pausing) return Promise.reject(pausedError());
    if (restored) return this.afterAnswer(step, restored.answered);
    const id = `a${++this.nApproval}`;
    const own = this.gateMessage(step);
    let message = own + diagnosisText(diagnosis);
    // `report:` (#290): a Markdown document (e.g. the release summary) that leads the message; the
    // screens render it apart (the event's `report`), '' leaves the message as it is
    const report = this.gateText(step, step.report);
    if (report) message = `${report}\n\n${message}`;
    const choices = step.choices ? step.choices.map((c) => {
      const { label, label_key: labelKey, label_params: labelParams } = this.gateAnswerLabel(step, c.id);
      const help = c.help ? this.gateText(step, c.help) : '';
      // #70: a help_key may be a template too (the help of one choice depends on what happened)
      const helpKey = c.help_key ? render(c.help_key, this.ctx).trim() : '';
      const helpParams = helpKey ? this.gateParams(c.help_params) : null;
      return {
        id: c.id,
        // #30: the catalog key the screens translate the label with (the YAML label stays the English fallback);
        // #70: the record already reads in the interface language, for what does not know the keys (the
        // recommendation's label, the phone)
        label: labelKey ? I18n.translated(labelKey, label, labelParams) : label,
        ...(labelKey ? { label_key: labelKey } : {}),
        ...(labelParams ? { label_params: labelParams } : {}), // #165: the run's values the key's text names
        ...(helpKey ? { help_key: helpKey } : {}), // #36: the help's key, as label_key
        ...(helpParams ? { help_params: helpParams } : {}),
        ...(c.feedback_required ? { feedback_required: true } : {}),
        ...(c.help ? { help: helpKey ? I18n.translated(helpKey, help, helpParams || undefined) : help } : {}),
      };
    }) : null;
    // an Approve / Reject gate: what its buttons say and do (#213)
    const yesNo = step.choices ? null : {
      approve: { label: this.gateText(step, step.approve_label) || I18n.t('common.approve'), help: this.gateText(step, step.approve_help) },
      reject: { label: this.gateText(step, step.reject_label) || I18n.t('gate_panel.reject'), help: this.gateText(step, step.reject_help) },
    };
    const brief = gateSummary.gateBrief({
      message,
      summary: this.gateText(step, step.summary),
      recommend: this.gateText(step, step.recommend),
      diagnosis,
      // a gate with choices has no yes/no buttons
      answers: yesNo ? [{ id: 'approve', label: yesNo.approve.label }, { id: 'reject', label: yesNo.reject.label }] : /** @type {object[]} */ (choices),
    });
    const shape = this.gateShape(step, own, diagnosis, yesNo
      ? [{ id: 'approve', ...yesNo.approve }, { id: 'reject', ...yesNo.reject }]
      : /** @type {any[]} */ (choices));
    const feedback = gateFeedback(step, this.ctx);
    const requestedAt = firstAskedAt(this, step.id);
    const timeout = parseDuration(step.timeout, null);
    // the folder the run's work is in (its worktree; a simulation works in the repository folder)
    const workDir = this.ctx.worktree_dir || this.inputs.repo_path || null;
    // #30: `environment: <step>`: that check step's environment failure ({ reason, dir }), for the
    // screens to say it in the interface language
    const environment = step.environment ? this.ctx.steps?.[step.environment]?.output?.environment : null;
    const dependencies = gateDependencies(step, this.ctx);
    const ship = this.gateShip(step);
    const extra = {
      ...(ship ? { ship } : {}),
      ...(dependencies ? { dependencies } : {}),
      ...(environment ? { environment } : {}),
      brief,
      shape,
      ...yesNo,
      ...(report ? { report } : {}),
      ...(workDir ? { work_dir: workDir } : {}),
      // run_app: the gate offers Run App even without a config (its setup saves the project's, #108)
      ...(step.local_preview && workDir ? { run_app: true } : {}),
      ...(step.local_preview && this.localPreview && workDir ? { local_preview: this.localPreview } : {}),
      ...(step.diff_base && workDir ? { diff_base: render(step.diff_base, this.ctx).trim() } : {}),
      ...(diagnosis ? { supervisor: diagnosis } : {}),
      // #438: an engine gate (raw), for the card to guess an older record's status with the engine's rule
      ...(step.raw ? { raw: true } : {}),
      ...ownerGateFields(step),
      // save_to_issue: <choice> (#125): a run about an issue also offers "<choice> and save to issue #n";
      // the answer is that choice (transitions unchanged) with intent save_to_issue
      ...(step.save_to_issue && this.issues?.[0] ? { save_to_issue: { choice: step.save_to_issue, issue: this.issues[0] } } : {}),
      ...landsRedField(step),
      // #567: an agent's own question (agentQuestion): who asks, and a decision only the owner takes
      // and its default, the choice --auto-approve answers
      // #647: a human_edit gate also takes the person's edit requests (requestEdit), for this agent
      ...(step.type === 'human_edit' ? { edit: { agent: step.agent } } : {}),
      ...(step.by === 'agent' ? { by: 'agent', agent: step.agent, kind: 'decision', ...(step.default ? { default: step.default } : {}) } : {}),
    };

    // registered before its event, so runs:active lists it as soon as anyone hears of it
    const answered = this.holdGate(step, { approval_id: id, step_id: step.id, message, choices, feedback, ...extra, requested_at: requestedAt }, timeout || null);
    this.emitEvent('approval.requested', { approval_id: id, step_id: step.id, message, choices, feedback, ...extra });
    if (this.approvals.has(id)) this.setStatus(this.orchestrator, 'waiting'); // not answered by a listener already
    return this.afterAnswer(step, answered);
  },

  // An open gate waiting for its answer: registered in `approvals` with what pendingGates() hands the UI (so a
  // reloaded window rebuilds the gate without its event), its timeout (ms, null: none) answering the last choice
  // (or rejecting a yes/no gate). Resolves to { answer, feedback, by } or { withdrawn }.
  holdGate(step, gate, timeout) {
    return new Promise((resolve, reject) => {
      const onTimeout = step.choices ? step.choices[step.choices.length - 1].id : false;
      const timer = timeout != null ? setTimeout(() => this.resolveApproval(gate.approval_id, onTimeout, 'timeout'), timeout) : undefined;
      this.approvals.set(gate.approval_id, {
        stepId: step.id,
        gate,
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      this.syncGateClock();
    });
  },

  // #423: the one place every gate's answer comes back through: the run held no slot while a person decided
  // (service onlyWaits), so it waits for a free one before working again. A gate of the PR monitor keeps the run
  // waiting for its merge (no slot: runPrFix takes one for a fix), a withdrawn gate waits in openGate before its
  // recovery route, and an answer that only ends the run (answerEnds) has no work to wait for.
  afterAnswer(step, answered) {
    return answered.then(async (v) => {
      if (!this.prMonitor && !v?.withdrawn && !answerEnds(this.ctx, step, v)) await this.waitForSlot?.();
      return v;
    });
  },

  // #451: a recovered run that waited at a workflow gate opens it again as it was recorded (`ev`, its
  // approval.requested: same id, message, choices and requested_at). The subsequent run.recovered wakes
  // the Oracle's gate analysis (#714). The step that opened it is not entered again (takeRestoredGate).
  // Its timeout counts from when it was first asked. Returns the gate's id.
  restoreGate(step, ev) {
    const { seq, ts, run_id: runId, type, ...fields } = ev;
    const requestedAt = Date.parse(ts);
    const gate = { ...fields, requested_at: new Date(Number.isFinite(requestedAt) ? requestedAt : Date.now()).toISOString() };
    if (this.recovered) this.recovered.openGate = null; // its requested_at is the gate's own (firstAskedAt)
    const timeout = parseDuration(step.timeout, null);
    const left = timeout == null ? null : Math.max(0, timeout - (Date.now() - Date.parse(gate.requested_at)));
    const answered = this.holdGate(step, gate, left);
    answered.catch(() => {}); // a stop or a pause before runStep takes it: the run ends, nobody awaits it yet
    this.restoredGate = { stepId: step.id, id: gate.approval_id, answered };
    this.setStatus(this.orchestrator, 'waiting');
    return gate.approval_id;
  },

  // #451: the gate restoreGate kept for the step's first visit after the recovery ({ id, answered }), once; else null
  takeRestoredGate(stepId) {
    const r = this.restoredGate;
    if (!r || r.stepId !== stepId) return null;
    this.restoredGate = null;
    return r;
  },

  // #567: an agent step with `ask_human: true` whose answer has `needs_human.question` (12-Factor
  // Agents, factor 7). The visit ends (its output kept for the templates, no transition) and the run
  // waits at a gate of the step with the question; the answer goes to the agent's next turn as
  // `human_answer` and the step runs again. Its transitions run only after the answering turn. The
  // gate is the owner's (kind decision): only a second question in a row wakes the supervisor on
  // call (superviseQuestion), which may give the agent its own default. Returns the step to run
  // (the same one) or null: no question, the run goes on as usual. Without the opt-in the field is
  // an ordinary one, with a warning.
  async agentQuestion(step, st, output, t0) {
    const q = !step.agents && output && typeof output === 'object' ? output.needs_human : null;
    if (!q || typeof q !== 'object' || !String(q.question || '').trim()) { st.asks = 0; return null; }
    if (!step.ask_human) {
      st.asks = 0;
      this.emitEvent('log', { level: 'warn', step_id: step.id, message: `${step.id}: the answer has needs_human, but the step does not set ask_human: true; it is an ordinary field, no gate opens.` });
      return null;
    }
    this.emitEvent('step.finished', { step_id: step.id, visit: st.visits, iteration: st.iteration, output, duration_ms: Date.now() - t0, needs_human: true });
    st.asks = (st.asks || 0) + 1;
    const supervised = await this.superviseQuestion(step, st, q);
    // #1128: the step's declared hand-off (its reserved choice, or the impediment gate); the supervisor never picks it
    if (!supervised && asksDelegation(step, q)) return this.askDelegation(step, st, q);
    const answer = supervised || await this.askHuman(step, q);
    st.humanAnswer = answer;
    this.emitEvent('step.transition', { from: step.id, to: step.id, when: answer.by === 'supervisor' ? 'needs_human: supervisor on call' : 'needs_human' });
    return step.id;
  },

  // The gate of an agent's question: its options as choices (an answer box alone without any), free
  // text, the agent's default under the message. Resolves to the human_answer of the next turn.
  // #1128 `reserved` ({ id, label, consequence }): the engine's hand-off choice, first; the agent's own hand-off
  // options are dropped, it is never the default, and the answer says who gave it (answeredBy)
  async askHuman(step, q, /** @type {{ id: string, label: string, consequence: string } | null} */ reserved = null) {
    const options = (Array.isArray(q.options) ? q.options : [])
      .filter((o) => o && String(o.id ?? '').trim() && !(reserved && (handsOff(o) || String(o.id) === reserved.id)))
      .map((o) => ({ id: String(o.id), label: String(o.label || o.id) }));
    const own = options.length ? options : [{ id: 'answer', label: I18n.t('engine.needs_human_send') }];
    const choices = reserved ? [{ id: reserved.id, label: reserved.label }, ...own] : own;
    const def = q.default != null ? String(q.default) : null;
    const defLabel = def && options.find((o) => o.id === def)?.label;
    const agent = this.displayNames().agents[step.agent] || step.agent;
    const offered = own.some((c) => c.id === def) ? def : null;
    // #438: the question is line 1 (lines 1-2 are enough to answer; repairShape clips a long one to 30 words, the
    // whole question goes to Details); a question in English in a pt-BR interface stays in Details only (one
    // language per card); a question line 1 shows whole is not repeated in Details; its default is the recommendation
    const question = String(q.question).trim();
    const foreign = I18n.getLanguage() === 'pt-BR' && englishSentence(question);
    const what = I18n.t(foreign ? 'engine.needs_human_what_in_details' : 'engine.needs_human_what', { agent, question });
    const shape = {
      what,
      ...(offered
        ? { recommend: { option: offered, reason: I18n.t('engine.needs_human_recommend') } }
        : { recommend: null, no_recommendation: I18n.t('engine.needs_human_no_recommendation') }),
      options: choices.map((c) => ({ id: c.id, consequence: reserved && c.id === reserved.id ? reserved.consequence : options.length ? I18n.t('engine.needs_human_option', { label: c.label }) : I18n.t('engine.needs_human_answer') })),
      details: foreign || !fitsWhat(what) ? [question] : [],
    };
    const { answer, feedback, by } = await this.requestApproval({
      id: step.id, raw: true, by: 'agent', agent: step.agent, default: offered, shape,
      message: `${agent} asks: ${String(q.question).trim()}${def ? `\n\nIts default: ${defLabel ? `${defLabel} (${def})` : def}` : ''}`,
      choices, feedback: options.length
        ? { label: I18n.t('engine.needs_human_feedback'), label_key: 'engine.needs_human_feedback' }
        : { label: I18n.t('engine.needs_human_feedback_required'), label_key: 'engine.needs_human_feedback_required' },
    });
    // a yes/no answer (an auto-approve): yes takes the agent's default
    const choice = typeof answer === 'boolean' ? (answer && def !== reserved?.id ? def : null) : answer;
    return {
      question: String(q.question).trim(), choice, label: options.find((o) => o.id === choice)?.label || null,
      feedback: feedback || '', default: def, by: 'owner', ...(reserved ? { answeredBy: by } : {}),
    };
  },

  // What the agent's next turn is told of the answer (consumed by runAgentStep)
  humanAnswerNote(a) {
    const pick = a.choice ? `${a.choice}${a.label ? ` (${a.label})` : ''}` : '(no option chosen)';
    if (a.by === 'supervisor') {
      return `\n\n---\nYou asked "${a.question}" again. The supervisor on call answered for the owner with your own default: ${pick}. Go on with it${a.feedback ? `\n${a.feedback}` : ''}`;
    }
    return `\n\n---\nThe owner answered your question "${a.question}": ${pick}${a.feedback ? `\n${a.feedback}` : ''}`;
  },

  // The run's one-shot notes for the next agent turn (consumed by runAgentStep): the work restored from
  // the previous attempt and, #403, a suite round's rebase onto the moved base. A fan-out (e.g. reviewers)
  // sees them and leaves them for the next single-agent turn.
  runNotes(step) {
    let notes = '';
    for (const key of ['restoredWorkNote', 'baseSyncNote']) {
      if (!this[key]) continue;
      notes += `\n\n---\n${this[key]}`;
      if (!step.agents) this[key] = null;
    }
    return notes;
  },

  // A gate's summary template (#213), rendered and trimmed: '' when the step has none, is engine-made
  // (raw) or the template fails (logged): the gate opens with its message whatever the summary does.
  gateText(step, text) {
    if (!text || step.raw) return '';
    try { return render(text, this.ctx).trim(); } catch (e) {
      this.emitEvent('log', { level: 'warn', message: `Gate ${step.id}: its summary could not be rendered (${e.message}); the gate shows its message.` });
      return '';
    }
  },

  // #438: the gate's fixed shape (run/gate-shape.js), in the interface language: an engine gate's own (`shape:`
  // on its raw step), else from the step's summary / recommend / message templates and the supervisor's
  // diagnosis. answers: the buttons in order ({ id, label, help }). Checked before the gate opens: agent text
  // that fails is rewritten once (repairShape); what still fails is logged (a template that fails breaks a test).
  gateShape(step, message, diagnosis, answers) {
    const ids = answers.map((a) => String(a.id));
    const language = I18n.getLanguage();
    const fallback = {
      what: I18n.t('engine.gate_what_fallback', { step: String(step.id).split(':')[0] }),
      reason: I18n.t('engine.gate_reason_fallback'),
      consequence: I18n.t('engine.gate_option_fallback'),
    };
    let shape = buildShape({
      answers, own: step.shape || null, diagnosis, message,
      summary: this.gateText(step, step.summary),
      recommend: gateSummary.parseRecommend(this.gateText(step, step.recommend), ids),
      consequenceOf: (id) => transitionConsequence(step, id, this.ctx) || fallback.consequence,
      noRecommendation: I18n.t('engine.gate_no_recommendation'),
    });
    const status = gateStatus(step, diagnosis);
    if (checkGateShape(shape, { language }).ok) return { ...shape, status };
    shape = repairShape(shape, { language, fallback });
    const { ok, problems } = checkGateShape(shape, { language });
    if (!ok) this.emitEvent('log', { level: 'warn', step_id: step.id, message: `Gate ${step.id}: its text is not in the gate's fixed shape (#438): ${problems.map((p) => p.message).join(' ')}` });
    return { ...shape, status };
  },

  // #165: a gate's message in the interface language. Its `message`, rendered (raw for the engine's own gates);
  // with `message_key`, the key's catalog text with `message_params` (name → template) rendered with the run's
  // values, through I18n.translated: English keeps the gate's own message, a key no catalog has falls back to it.
  gateMessage(step) {
    const own = step.raw ? String(step.message).trim() : render(step.message, this.ctx).trim();
    if (!step.message_key || step.raw) return own;
    return I18n.translated(String(step.message_key), own, this.gateParams(step.message_params) || {});
  },

  // #165: a gate's `*_params` map (name → template), each value rendered with the run's values; null without one
  /** @returns {Record<string, string> | null} */
  gateParams(params) {
    if (!params || typeof params !== 'object') return null;
    return Object.fromEntries(Object.entries(params).map(([k, v]) => [k, render(String(v ?? ''), this.ctx).trim()]));
  },

  // #124: an answer's label as the gate's button names it: { label } (the workflow's own text, English for
  // the bundled ones) and { label_key } when a catalog key translates it; a choice id, or approve / reject.
  // #165: a label_key may be a template (the label depends on what happened), and `label_params` names the run's
  // values its text shows ({ label_params } rendered, for the screens' t(label_key, label_params)).
  /** @returns {{ label: string, label_key?: string, label_params?: Record<string, string> }} */
  gateAnswerLabel(step, answer) {
    const c = (step.choices || []).find((x) => x.id === answer);
    if (c) {
      const key = c.label_key ? render(String(c.label_key), this.ctx).trim() : '';
      const params = key ? this.gateParams(c.label_params) : null;
      return { label: render(c.label, this.ctx), ...(key ? { label_key: key } : {}), ...(params ? { label_params: params } : {}) };
    }
    const yes = answer === 'approve';
    const own = this.gateText(step, yes ? step.approve_label : step.reject_label);
    const key = yes ? 'common.approve' : 'gate_panel.reject';
    return own ? { label: own } : { label: I18n.t(key, undefined, 'en'), label_key: key };
  },

  // The gates this run waits at, as the approval.requested events described them (plus requested_at).
  // The service lists them in runs:active: the UI never relies only on the events it saw live.
  pendingGates() {
    return [...this.approvals.values()].map((a) => a.gate).filter(Boolean);
  },

  // #647: the person's edit request at an open `type: human_edit` gate: one turn of the step's agent
  // (its session, so a persistent writer keeps the document in mind) with the text in its prompt.
  // The gate stays open: only resolveApproval ends the step. Resolves to the turn's result
  // ({ text, ... }); with the step's `output_schema` (the answer of each request), its parsed `output`
  // too. Refuses an unknown gate or a gate of another step type.
  // #327 opts.decisions: [{ id, question, choice, other }] the chosen options of the document's open
  // decisions, all recorded in this ONE turn: the step's `decisions_prompt` rendered with them follows the
  // request. A decision without an id or a choice is refused before any turn.
  async requestEdit(id, text, opts = {}) {
    const a = this.approvals.get(id);
    const step = a && this.wf.steps.find((s) => s.id === a.stepId);
    if (!step || step.type !== 'human_edit') throw new Error(`No open human_edit gate ${id}.`);
    const request = String(text ?? '').trim();
    if (!request) throw new Error('An edit request needs a text.');
    const decisions = Array.isArray(opts.decisions) ? opts.decisions : [];
    for (const d of decisions) {
      if (!String(d?.id ?? '').trim() || !String(d?.choice ?? '').trim()) throw new Error('Each decision needs an id and a chosen option.');
    }
    const message = String(a.gate?.message || '').trim();
    const schema = step.output_schema || null;
    let prompt = `${message ? `${message}\n\n` : ''}The owner asks for a change:\n\n${request}`;
    if (decisions.length && step.decisions_prompt) prompt += `\n\n${render(step.decisions_prompt, { ...this.ctx, decisions }).trim()}`;
    if (schema) {
      prompt += '\n\n---\nAt the end of your response you MUST include a ```json block with an object that validates against this JSON Schema:\n```json\n'
        + `${JSON.stringify(schema, null, 2)}\n\`\`\``;
    }
    const attachments = this.copyAttachments(checkAttachments(opts.images || []), `${step.id}-request`);
    this.editRequests = (this.editRequests || 0) + 1;
    const hint = { stepId: step.id, visit: this.editRequests, schema, agent: step.agent, sequences: this.mockSequences };
    // #423: the gate stays open, but the agent's turn is work: it waits for a free slot and holds it meanwhile
    // (`editing`, read by the service's onlyWaits; set first so no tick counts the run as only waiting)
    this.editing = (this.editing || 0) + 1;
    let res;
    try {
      await this.waitForSlot?.();
      res = await this.sendToAgent(step.agent, prompt, { stepId: step.id, hint, attachments });
    } finally {
      this.editing--;
    }
    if (!schema) return res;
    const output = extractJson(res.text);
    const errors = validateSchema(output, schema);
    if (errors.length) throw new Error(`${step.agent}'s answer to the edit request does not match the step's output_schema: ${errors.join('; ')}`);
    return { ...res, output };
  },

  // answer: boolean (approve/reject) or the id of one of the step's choices; feedback: optional text;
  // intent: 'save_to_issue' with the gate's save_to_issue choice (#125), recorded on the answer
  // images: pictures attached to the feedback (#129), checked (an error names the file and the limit),
  // copied into <run_dir>/attachments/<gate>-feedback/ and given to the next agent step. They never
  // decide anything: the answer is the owner's choice.
  // answeredBy: who answered and from where, recorded on the event (#226, the phone gates page:
  // { answered_by: 'owner', via: 'mobile', device })
  resolveApproval(id, answer, by = 'user', feedback = '', intent = null, images = [], answeredBy = null) {
    const a = this.approvals.get(id);
    if (!a) return false;
    if (a.gate?.owner_only && (by !== 'user' || !a.gate.choices?.some((c) => c.id === answer))) return false;
    const text = String(feedback ?? '').trim();
    if (!text && a.gate?.choices?.find((c) => c.id === answer)?.feedback_required) return false;
    // copied before the approval is taken: a failed copy throws and leaves the gate open to answer again
    // #416: over a limit when the owner answers (e.g. the cost), the run stops at the gate before
    // taking the answer: no approval.resolved, so Resume asks it again once the limit is raised.
    // Returns true: the answer was received, the run ends with the reason.
    try {
      this.checkLimits();
    } catch (e) {
      this.approvals.delete(id);
      this.syncGateClock();
      this.setStatus(this.orchestrator, 'active');
      a.reject(e);
      return true;
    }
    const stored = this.copyAttachments(checkAttachments(images), `${a.stepId}-feedback`);
    this.approvals.delete(id);
    this.syncGateClock();
    if (stored.length) this.gateImages = stored;
    const waitMs = Math.max(0, Date.now() - Date.parse(a.gate?.requested_at || Date.now()));
    const w = (this.gateWaits[a.stepId] ??= { waits: 0, wait_ms: 0 });
    w.waits++;
    w.wait_ms += waitMs;
    const data = typeof answer === 'boolean' ? { approved: answer } : { choice: answer };
    if (intent === 'save_to_issue' && a.gate?.save_to_issue?.choice === answer) data.intent = intent;
    // the commit the owner decided on (#112): a resume may only pass this gate again while the branch is still there
    const commit = this.worktreeHead();
    this.emitEvent('approval.resolved', { approval_id: id, step_id: a.stepId, ...data, by, ...(answeredBy || {}), wait_ms: waitMs, ...(commit ? { commit } : {}), ...(text ? { feedback: text } : {}), ...(stored.length ? { attachments: stored } : {}) });
    if (text) this.ctx.feedback.push({ step: a.stepId, choice: typeof answer === 'boolean' ? String(answer) : answer, text, ts: new Date().toISOString(), ...(stored.length ? { images: stored } : {}) });
    if (answer === 'approve' || answer === true) this.allowApprovedInstallScripts(a.gate?.dependencies);
    this.setStatus(this.orchestrator, 'active');
    a.resolve({ answer, feedback: text, by });
    // #212: Continue on a context-limit gate covers the run's other context-limit copies (older runs)
    if (answer === 'continue' && String(a.stepId).endsWith(':context_limit')) this.releaseContextGates(id);
    return true;
  },

  // #166: the owner approved a dependency gate: each install script it showed is allowed once, for that package
  // and version (the workspace's security/install-scripts.json, next to runs/; the next check does not ask again)
  allowApprovedInstallScripts(dependencies) {
    // the warning decides (the registry may not have said what the script runs: installScript null)
    const scripts = (dependencies?.packages || []).filter((p) => (p.warnings || []).includes('install_script'));
    if (!scripts.length || this.machine?.simulated) return;
    const root = path.dirname(path.dirname(this.runDir));
    for (const p of scripts) {
      try { dependencyGuard().allowInstallScript(root, p.name, p.version); } catch (e) {
        this.emitEvent('log', { level: 'warn', message: `could not remember the install script of ${p.name}@${p.version}: ${e.message}` });
      }
    }
  },
};

module.exports = {
  answerEnds,
  methods,
  stepAgentLabel,
};
