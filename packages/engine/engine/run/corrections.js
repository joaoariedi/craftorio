// @ts-check
// #646 the corrections a `wait:` step (the pr-pipeline's `ci`) sent to the developer, for the gate it stops at
// (fragments/pr-pipeline.yaml ci_failed, which reads them on the step's state): `corrections`, one line per report of
// the developer ("what was tried"), and `limitReached`, the max_visits they ran into (transitions.js applyCounters).
// - sameFailureGate (#703): the same red handed over twice on one commit, nothing pushed since: the step's gate, not a third round.
// - noteCorrection: after a delegation of a step; a `wait:` step's clocks start at that push (wait-probe.js waitFromNow).
// - correctionPushed: runStep's entry into a wait whose gate sent a correction: the checks first, no agent turn.
// - resetVisits: a transition's `reset_visits: <step>` (the person's "Correct it like this"): that step's counted visits
//   start over, and so does what its gate says was tried.
// - answerImages: the images attached to a gate's answer go to the agent its transition delegates to.
// transitions.js spreads `correctionMethods` into its methods.

'use strict';

const { oneLine } = require('../gate-summary');
const { GATE } = require('./field-rules');
const { loopConfig } = require('./load');
const { render } = require('./templates');
const { waitFromNow } = require('./wait-probe');

const REPORT_MAX = 200;
// #703: rounds of the same red handed over on one commit (no push in between) before the gate asks
const SAME_FAILURE_ROUNDS = 2;
/** @param {any} text @returns {string} the report's first line with text, cut to REPORT_MAX */
const reportLine = (text) => oneLine(String(text || '').split(/\r?\n/).find((l) => l.trim()) || '', REPORT_MAX);

// whether the step is entered with a correction pushed for it (the gate's "Correct it like this"): a `pr_checks` wait
// with a pull request then starts by waiting for the new commit's checks, its clocks from now, not by an agent turn
/** @param {{ ctx: any }} run @param {any} step @param {any} st @returns {boolean} */
function correctionPushed(run, step, st) {
  if (step.wait?.probe !== 'pr_checks' || !st.delegate_result || !st.output || !render(step.wait.target, run.ctx).trim()) return false;
  Object.assign(st, waitFromNow());
  return true;
}

const correctionMethods = {
  // a transition's target once its limits are applied (finishStep): the same failure's gate first, else max_visits / loop
  /** @this {any} @param {any} step @param {any} st @param {any} t @param {any} scope @returns {string} */
  limitedTarget(step, st, t, scope) {
    return this.sameFailureGate(step, st, t) ?? this.applyCounters(step, t, scope);
  },

  // #703: before a `pr_checks` wait's transition hands its red to an agent (`delegate:`), the commit it is about
  // (st.probeHead, the last read): a red already handed over SAME_FAILURE_ROUNDS times on that same commit (nobody
  // pushed anything since) goes to the step's gate instead (the /goal's on_exhausted, e.g. pr-pipeline's ci_failed)
  // with `sameFailure` { head, rounds } on the step for its message, never a third round of the same loop. null: delegate.
  // The supervisor on call is asked first, as for a limit (noteExhausted); its "one more round" starts the count over.
  /** @this {any} @param {any} step @param {any} st @param {any} t @returns {string|null} */
  sameFailureGate(step, st, t) {
    if (!t.delegate || step.wait?.probe !== 'pr_checks') return null;
    const head = st.probeHead ?? null;
    const last = st.handedOver;
    if (!head) { st.handedOver = null; return null; }
    if (last?.head !== head || last.rounds < SAME_FAILURE_ROUNDS) {
      st.handedOver = { head, rounds: last?.head === head ? last.rounds + 1 : 1 };
      st.sameFailure = null;
      return null;
    }
    const target = step.goal?.on_exhausted || loopConfig(step).on_exhausted || 'fail';
    const detail = `the same failure on ${String(head).slice(0, 12)} was handed over ${last.rounds} times and no new commit reached the PR/MR`;
    st.sameFailure = { head, rounds: last.rounds };
    this.emitEvent('log', { level: 'warn', kind: 'same_failure', step_id: step.id, message: `${step.id}: ${detail} → ${target}` });
    this.noteExhausted(step, target, detail, () => { st.handedOver = null; st.sameFailure = null; });
    return target;
  },

  /** @this {any} @param {any} step @param {any} st @param {{ text?: string }} delegated */
  noteCorrection(step, st, delegated) {
    st.blocked = null;
    if (step.wait) Object.assign(st, waitFromNow(), { corrections: [...(st.corrections || []), reportLine(delegated.text)] });
  },

  // the images the person attached to a gate's answer, for the agent that answer is sent to (once)
  /** @this {any} @param {any} step @returns {any[]} */
  answerImages(step) {
    const images = GATE.includes(step.type) ? this.gateImages || [] : [];
    if (images.length) this.gateImages = [];
    return images;
  },

  /** @this {any} @param {string} id */
  resetVisits(id) {
    for (const key of Object.keys(this.counters)) if (key.startsWith(`${id}->`)) delete this.counters[key];
    if (this.ctx.steps[id]) Object.assign(this.ctx.steps[id], { corrections: [], limitReached: null, handedOver: null, sameFailure: null });
  },
};

module.exports = {
  correctionMethods,
  correctionPushed,
  reportLine,
};
