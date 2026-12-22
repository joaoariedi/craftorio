// @ts-check
// #1128: an `ask_human` step's delegated answer (mixed into the run by workflow.js; run/gates.js calls it). A step may declare
// `delegation: { test_writer: <step>, then: <step>, blocked: <gate>?, when: <expr>? }`: when its agent asks the
// owner for that hand-off (`needs_human.delegate: test_writer`, or an option of its own that names the test
// writer), the engine offers its own reserved choice (DELEGATE_CHOICE) on the question's gate, only when the
// target step exists, is not skipped and `when` holds in this run, and only once per check round
// (`st.delegated`, cleared when the `then` step passes: noteDelegationRound). The agent's own hand-off options
// are dropped from that gate: only the engine's choice promises a transfer, and an agent-made id or the
// feedback text never routes the run. The owner picking it (never a timeout, an auto-approve or the
// supervisor) starts the target with the question, its paths and the owner's text (`delegation` in its
// prompt's scope, `edits_code: false` for that turn); its commit goes to `then` (the rule checks again) and
// the asking step does not run before. When it cannot happen (target missing or off, a second request in the
// round, the target made no commit), an impediment gate on the asking step says why: open the blocking check's
// gate (`blocked`), answer the agent again, or stop.

'use strict';

const I18n = require('@craftorio/shared/i18n');
const { evalExpr, stepSkip } = require('./templates');

// the reserved choice id: an agent's option ids are free text, so the engine's own carries a prefix none needs
const DELEGATE_CHOICE = 'engine:delegate_test_writer';
const DELEGATION_KINDS = ['test_writer'];
// an agent option that promises the hand-off itself (its id or label names the test writer)
const HANDS_OFF = /test[\s_-]*writer|acceptance[\s_-]*tests?|escritor[\s_-]*de[\s_-]*testes/i;
const handsOff = (/** @type {any} */ o) => HANDS_OFF.test(String(o?.id ?? '')) || HANDS_OFF.test(String(o?.label ?? ''));

// Whether the agent's question asks for the step's declared hand-off: its `delegate` field, or one of its options
function asksDelegation(/** @type {any} */ step, /** @type {any} */ q) {
  if (!step?.delegation || !q) return false;
  if (DELEGATION_KINDS.includes(String(q.delegate || ''))) return true;
  return Array.isArray(q.options) && q.options.some(handsOff);
}

// The files the question names (needs_human.paths): repository-relative paths only (no `..`, nothing a prompt
// or a shell would read as more than a name), at most 20
const questionPaths = (/** @type {any} */ q) => (Array.isArray(q?.paths) ? q.paths
  .map((/** @type {any} */ p) => String(p ?? '').trim().replace(/\\/g, '/'))
  .filter((/** @type {string} */ p) => /^[\w@][\w./@*+-]*$/.test(p) && !p.split('/').includes('..'))
  .slice(0, 20) : []);

const methods = {
  // The declared target of `step`'s delegation and why it cannot take a request now ({ target, reason }; reason
  // null: it can): missing, disabled (its `skip:` or the delegation's `when`), again (already used in this round)
  /** @this {any} */
  delegationTarget(/** @type {any} */ step, /** @type {any} */ st) {
    const id = String(step.delegation?.test_writer || '');
    const target = this.wf.steps.find((/** @type {any} */ s) => s.id === id) || null;
    const why = (/** @type {string} */ key) => I18n.t(`engine.delegation_reason_${key}`, { step: id });
    if (!target) return { target, reason: why('missing') };
    try {
      if (step.delegation.when && !evalExpr(step.delegation.when, this.ctx)) return { target, reason: why('disabled') };
      if (stepSkip(target, this.ctx)) return { target, reason: why('disabled') };
    } catch (e) {
      return { target, reason: `${why('disabled')} (${/** @type {Error} */ (e).message})` };
    }
    if (st.delegated) return { target, reason: why('again') };
    return { target, reason: null };
  },

  // The question's gate when the agent asks for the declared hand-off: the reserved choice first (or the
  // impediment gate when it cannot happen). Returns the step to run next: the target, the asking step (an
  // ordinary answer, as askHuman's), or the impediment's route.
  /** @this {any} */
  async askDelegation(/** @type {any} */ step, /** @type {any} */ st, /** @type {any} */ q) {
    const { target, reason } = this.delegationTarget(step, st);
    if (reason) return this.delegationBlocked(step, q, reason, step.id);
    const names = this.displayNames();
    const agent = names.agents[target.agent] || target.agent;
    const then = names.steps?.[step.delegation.then] || step.delegation.then;
    const reserved = {
      id: DELEGATE_CHOICE,
      label: I18n.t('engine.delegation_option', { agent }),
      consequence: I18n.t('engine.delegation_option_help', { agent, then }),
    };
    const { answeredBy, ...answer } = await this.askHuman(step, q, reserved);
    if (answer.choice !== DELEGATE_CHOICE || answeredBy !== 'user') {
      st.humanAnswer = answer.choice === DELEGATE_CHOICE ? { ...answer, choice: null } : answer;
      this.emitEvent('step.transition', { from: step.id, to: step.id, when: 'needs_human' });
      return step.id;
    }
    st.delegated = true; // one per check round (noteDelegationRound)
    st.asks = 0; // another step works next: a later question is not one "in a row" (superviseQuestion)
    const tst = this.ctx.steps[target.id];
    tst.delegationPrev = tst.output ?? null;
    tst.delegation = {
      from: step.id, agent: names.agents[step.agent] || step.agent, question: answer.question,
      paths: questionPaths(q), owner: answer.feedback || '', then: step.delegation.then,
    };
    this.emitEvent('log', { level: 'info', step_id: step.id, message: `${step.id}: the owner handed the question to ${target.id} (${agent}); ${step.id} runs after the rule checks, not before.` });
    this.emitEvent('step.transition', { from: step.id, to: target.id, when: 'needs_human: delegated' });
    return target.id;
  },

  // After a delegated visit of the target (runStep, before its own transitions): its commit goes to the
  // delegation's `then` (its usual output kept for the templates: tests_added stays the developer's
  // protect_files list); no commit opens the impediment gate on the asking step. null: not a delegated visit.
  /** @this {any} */
  async afterDelegatedTurn(/** @type {any} */ step, /** @type {any} */ st, /** @type {any} */ output, /** @type {number} */ t0) {
    const d = st.delegation;
    if (!d) return null;
    st.delegation = null;
    st.delegated_output = output;
    if (st.delegationPrev) st.output = st.delegationPrev;
    st.delegationPrev = null;
    this.emitEvent('step.finished', { step_id: step.id, visit: st.visits, iteration: st.iteration, output, duration_ms: Date.now() - t0, delegated_by: d.from });
    if (output && output.committed === true) {
      this.emitEvent('step.transition', { from: step.id, to: d.then, when: 'delegation: committed' });
      return d.then;
    }
    const asker = this.wf.steps.find((/** @type {any} */ s) => s.id === d.from);
    const summary = String(output?.summary || output?.criteria_note || '').trim().slice(0, 400);
    const reason = I18n.t('engine.delegation_reason_no_commit', { agent: this.displayNames().agents[step.agent] || step.agent })
      + (summary ? ` ${summary}` : '');
    return this.delegationBlocked(asker, { question: d.question }, reason, step.id);
  },

  // #1128: the impediment gate, on the asking step: why the hand-off cannot happen, and what the owner can do
  // (the blocking check's gate when declared, the agent again with the reason and their text, stop). Never a
  // silent rerun. `from`: the step the run is at (the transition's origin).
  /** @this {any} */
  async delegationBlocked(/** @type {any} */ step, /** @type {any} */ q, /** @type {string} */ reason, /** @type {string} */ from) {
    const names = this.displayNames();
    const asker = names.agents[step.agent] || step.agent;
    const blocked = step.delegation?.blocked && this.wf.steps.some((/** @type {any} */ s) => s.id === step.delegation.blocked) ? step.delegation.blocked : null;
    const question = String(q?.question || '').trim();
    this.emitEvent('log', { level: 'warn', step_id: step.id, kind: 'delegation_blocked', message: `${step.id}: the hand-off to the test writer cannot happen: ${reason}` });
    const choices = [
      ...(blocked ? [{ id: 'check', label: I18n.t('engine.delegation_blocked_check') }] : []),
      { id: 'agent', label: I18n.t('engine.delegation_blocked_agent', { agent: asker }) },
      { id: 'stop', label: I18n.t('engine.gate_stop_label') },
    ];
    const { answer, feedback } = await this.requestApproval({
      id: step.id, raw: true,
      message: `The hand-off ${asker} asked for cannot happen: ${reason}${question ? `\n\nIts question: ${question}` : ''}`,
      choices,
      feedback: { label: I18n.t('engine.needs_human_feedback'), label_key: 'engine.needs_human_feedback' },
      shape: {
        what: I18n.t('engine.delegation_blocked_what', { agent: asker }),
        recommend: { option: blocked ? 'check' : 'stop', reason: I18n.t('engine.delegation_blocked_recommend') },
        options: [
          ...(blocked ? [{ id: 'check', consequence: I18n.t('engine.delegation_blocked_check_help', { step: blocked }) }] : []),
          { id: 'agent', consequence: I18n.t('engine.delegation_blocked_agent_help', { agent: asker }) },
          { id: 'stop', consequence: await this.stopConsequence() },
        ],
        details: [reason, ...(question ? [question] : [])],
      },
    });
    const pick = typeof answer === 'boolean' ? (answer ? choices[0].id : 'stop') : answer;
    if (pick === 'stop') throw new Error(`Stopped at ${step.id} by the user: the hand-off to the test writer could not happen (${reason}).`);
    if (pick === 'check' && blocked) {
      this.emitEvent('step.transition', { from, to: blocked, when: 'delegation blocked: check' });
      return blocked;
    }
    this.ctx.steps[step.id].humanAnswer = {
      question: question || 'the hand-off to the test writer', choice: 'agent', label: null, by: 'owner', default: null,
      feedback: `The hand-off to the test writer cannot happen: ${reason}. You still may not edit its files.${feedback ? `\n${feedback}` : ''}`,
    };
    this.emitEvent('step.transition', { from, to: step.id, when: 'delegation blocked: back to the agent' });
    return step.id;
  },

  // A step's output after its visit (runStep's machine steps): a pass of a delegation's `then` step ends the check
  // round, so the asking step may hand a new request over again
  /** @this {any} */
  noteDelegationRound(/** @type {any} */ step, /** @type {any} */ output) {
    if (output?.status === 'fail') return;
    for (const s of this.wf.steps) {
      if (s.delegation?.then === step.id && this.ctx.steps[s.id]) this.ctx.steps[s.id].delegated = false;
    }
  },
};

module.exports = {
  asksDelegation,
  DELEGATE_CHOICE,
  DELEGATION_KINDS,
  handsOff,
  methods,
};
