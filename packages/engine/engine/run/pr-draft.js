// @ts-check
// #621 every pull request of a run is a draft until its whole pipeline passed (Remote and Fork modes, GitHub and
// GitLab; the owner's decision of 2026-12-11). The steps that open a PR/MR open it with `--draft`
// (fragments/pr-pipeline.yaml ci, pr_open, bring_pr; the version's, release-production.js); where the platform has no
// draft (a private GitHub repository on the free plan, the adapter's draftsUnavailable) it opens ready, saying so.
// - decideDraftPr(pull, { ciOnPrs, waitedMs, givenUp }) → { action, reason?, note? }: what to do with the run's PR at
//   one read, from the adapter's list entry (parsePulls) or the PR monitor's card (run-pr.js fetchPrMonitor), both
//   with `state` (draft) and `ci.status` (none | running | manual | failed | passed):
//   none (not a draft) · stay_draft (the run gave up, `reason`) · ready (every check passed, or no CI on pull
//   requests: `note`, tested on this computer) · back_to_developer (a red check: the CI fix path, still a draft) ·
//   wait (checks running, or none yet within DRAFT_CHECKS_GRACE_MS) · ci_skips_drafts (no check ever started on the
//   draft: `reason` says what to do; the wait is bounded).
// - prDraftMethods (mixed into run/transitions.js, `this` the run):
//   readyAfterChecks: the `ci` step's wait ended green (or with no CI trigger for the PR): the PR is marked ready
//   there, before any gate that merges it (ci.yaml release_gate); readyAfterAgent: the same when the agent itself
//   answered so, its word checked by one read; draftNoChecks: the wait's "no check" past its grace on a draft ends the
//   step with the reason (wait.infra_output → the ci_failed gate), never an hour of polls;
//   draftStep, at each read of pollPrMonitor before the auto-merge, marks the PR ready (the adapter's
//   requestReadyCommand through machine.prCommand) and keeps the state on the monitor's card (`draft`
//   { state: testing | ready | draft, note? (its suite ran whole here), not_on_ci?, reason? }, PrCard's State line).
//   The auto-merge waits for "ready" by its own rule (shared/pr-auto-merge.js: a draft blocks the merge).
//   watchVersionDraft: the version's PR (release.yaml's ship waits for it at its gate, with no monitor step) is read
//   in the background by the same rule until it is ready, merged or closed, or the run leaves the gate.
//   A PR is marked once per PR and head (`draftReady`), kept only when the platform took it: a failure is tried again.

'use strict';

const { setTimeout: wait } = require('timers/promises');
const { resolvePlatform } = require('@craftorio/shared/platforms');
const { parseTarget } = require('../probes');
const { parseDuration } = require('./load');
const { MAX_FIX_ROUNDS } = require('./pr-fix');
const { DEFAULT_WAIT_GRACE } = require('./wait-probe');

// how long a draft may go with no check at all before the run says its CI skips drafts: the ci wait's own grace
const DRAFT_CHECKS_GRACE_MS = parseDuration(DEFAULT_WAIT_GRACE, null);
// how often the version's draft is read while the release waits at its gate (the PR monitor's pace)
const VERSION_DRAFT_INTERVAL_MS = 60e3;
const TESTED_HERE = 'tested on this computer: the project\'s CI does not run on pull requests, its suite ran whole before the push';
// the same PR when the suite did not run whole here (tests left to a CI that never ran, a selection, no suite)
const NOT_ON_CI = 'not tested on CI: the project\'s CI does not run on pull requests, and the whole suite did not run on this computer';

/** @param {any} pull @returns {boolean} */
const isDraft = (pull) => pull?.draft === true || pull?.state === 'draft';

/**
 * @param {any} pull
 * @param {{ ciOnPrs?: boolean, waitedMs?: number, givenUp?: boolean }} [opts]
 * @returns {{ action: 'none' | 'stay_draft' | 'ready' | 'back_to_developer' | 'wait' | 'ci_skips_drafts', reason?: string, note?: string }}
 */
function decideDraftPr(pull, { ciOnPrs = true, waitedMs = 0, givenUp = false } = {}) {
  if (!isDraft(pull)) return { action: 'none' };
  if (givenUp) return { action: 'stay_draft', reason: 'the run gave up on its checks: the pull request stays a draft until someone fixes them' };
  if (!ciOnPrs) return { action: 'ready', note: TESTED_HERE };
  const status = pull?.ci?.status || 'none';
  if (status === 'passed') return { action: 'ready' };
  if (status === 'failed') return { action: 'back_to_developer', reason: 'a check failed: the developer fixes it, the pull request stays a draft' };
  if (status === 'running' || status === 'manual') return { action: 'wait' };
  if ((Number(waitedMs) || 0) < DRAFT_CHECKS_GRACE_MS) return { action: 'wait' };
  return {
    action: 'ci_skips_drafts',
    reason: `no check started on the draft pull request in ${Math.round(DRAFT_CHECKS_GRACE_MS / 60000)} minutes: the project's CI seems to skip drafts (a condition on draft in its workflow, a branch rule). Let it run on draft pull requests, or mark the pull request ready by hand.`,
  };
}

const prDraftMethods = {
  // #621: one read of the monitor's PR/MR → its draft state on the card; a draft whose pipeline passed is marked
  // ready (once per head). Never throws, never ends the step: the monitor goes on as before.
  /** @this {any} */
  async draftStep(step, st, r, card, base, target) {
    if (r.state === 'merged' || r.state === 'closed') return;
    const ciOnPrs = this.draftCiOnPrs(st);
    if (!isDraft(r)) return this.noteNotDraft(card, base, ciOnPrs);
    const d = this.draftDecision(r, ciOnPrs);
    if (d.action === 'stay_draft' || d.action === 'ci_skips_drafts') {
      this.sayDraftOnce(step, d.action, d.reason);
      return this.noteDraft(card, base, { state: 'draft', reason: d.reason });
    }
    if (d.action !== 'ready') return this.noteDraft(card, base, { state: 'testing' });
    return this.markDraftReady(step, r, card, base, target, d);
  },

  // the `ci` wait ended by the engine's own check (pollStep): green, or no CI trigger for the PR (`untested`) → a PR
  // the read says is a draft is marked ready now (a merged or closed one, or one opened ready, has nothing to mark)
  /** @this {any} */
  async readyAfterChecks(step, r, target, finishKey) {
    const untested = finishKey === 'no_trigger_output';
    if (r.draft !== true || !(untested || (finishKey === 'output' && r.state === 'passed'))) return;
    await this.markReady(step, target, r.snapshot?.head || r.head || '', untested ? this.untestedWhy() : '');
  },

  // the `ci` step's agent answered success or untested itself: one read checks its word before the PR is marked
  // (the PR monitor marks it later when this one cannot); `probed`: the check itself ended the step, nothing to do. A simulated run's probes are scripted: none is spent here.
  /** @this {any} */
  async readyAfterAgent(step, st, output, probed = null) {
    const target = String(output?.pr_url || '').trim();
    if (probed || step.wait?.probe !== 'pr_checks' || !target || this.machine.simulated || !['success', 'untested'].includes(output.ci_status)) return;
    let r;
    try { r = await this.probe({ probe: 'pr_checks', target, cwd: this.ctx.worktree_dir || undefined, signal: this.abort.signal, stepId: step.id, snapshot: true }); } catch { return; }
    const untested = output.ci_status === 'untested' && !this.ciRunsOnPrs(st);
    await this.readyAfterChecks(step, r || {}, target, untested ? 'no_trigger_output' : 'output');
  },

  // the `ci` wait's "no check" past its grace (wait-probe.js probeAction): on a draft, the CI seems to skip drafts.
  // The reason goes on the probe's detail (the agent's news, the gate's "Last error") and once in the log →
  // wait.infra_output's answer (no agent turn can start a check), or null: the agent, with the reason
  /** @this {any} */
  draftNoChecks(step, r, finishWith) {
    const d = decideDraftPr({ draft: r.draft === true }, { waitedMs: DRAFT_CHECKS_GRACE_MS });
    if (d.action !== 'ci_skips_drafts') return null;
    r.detail = String(d.reason);
    Object.assign(r, { reason: r.detail, reason_key: null });
    this.sayDraftOnce(step, d.action, d.reason);
    return step.wait.infra_output ? finishWith('infra_output') : null;
  },

  // opened ready (no draft on this repository) or already marked: ready, and where it was tested
  /** @this {any} */
  noteNotDraft(card, base, ciOnPrs) {
    return this.noteDraft(card, base, { state: 'ready', ...(ciOnPrs ? {} : this.testedWhere()) });
  },

  // whether the project's suite ran whole here, for a PR no CI tests: not when the run says otherwise (vars.tested:
  // awaiting CI, not tested on CI, no tests, not green…), nor after a round of selected files, nor without a suite step
  /** @this {any} */
  suiteRanWhole() {
    if (this.ctx?.vars?.tested) return false;
    if (!this.wf?.steps) return true; // nothing known of the run's steps: the CI's answer alone
    const outputs = this.wf.steps.filter((s) => s.type === 'suite').map((s) => this.ctx?.steps?.[s.id]?.output);
    return outputs.some((o) => o?.status === 'pass' && o.scope !== 'files');
  },

  /** @this {any} @returns {{ note: string } | { not_on_ci: true }} the card's fields */
  testedWhere() { return this.suiteRanWhole() ? { note: TESTED_HERE } : { not_on_ci: true }; },
  /** @this {any} @returns {string} the log's words */
  untestedWhy() { return this.suiteRanWhole() ? TESTED_HERE : NOT_ON_CI; },

  // decideDraftPr with the run's clock of "no check yet" and its fix rounds (given up past MAX_FIX_ROUNDS)
  /** @this {any} */
  draftDecision(r, ciOnPrs) {
    const none = !r.ci?.status || r.ci.status === 'none';
    if (none) this.draftNoCheckSince = this.draftNoCheckSince || Date.now();
    else this.draftNoCheckSince = null;
    const givenUp = r.ci?.status === 'failed' && (this.prFixRounds || 0) - (this.prFixRoundsBack || 0) >= MAX_FIX_ROUNDS;
    return decideDraftPr(r, { ciOnPrs, waitedMs: none ? Date.now() - this.draftNoCheckSince : 0, givenUp });
  },

  // the PR monitor's read of a draft to mark ready (markReady), with the card's state
  /** @this {any} */
  async markDraftReady(step, r, card, base, target, d) {
    const res = await this.markReady(step, target, card.head || r.head || '', d.note ? this.untestedWhy() : '');
    if (!res) return; // marked already on this head: the platform's next read says so
    if (!res.ok) return this.noteDraft(card, base, { state: 'draft', reason: `marking it ready failed: ${res.error}` });
    card.state = card.state === 'draft' ? 'open' : card.state; // the next read gives the platform's own state
    return this.noteDraft(card, base, { state: 'ready', ...(d.note ? this.testedWhere() : {}) });
  },

  // marks a PR/MR ready for review (the adapter's requestReadyCommand), once per PR and head: the second PR of a
  // hotfix has the first one's head. Kept only when the platform took it: a failure (said once) is tried again at the
  // next read. → { ok, error? }, or null: nothing to do
  /** @this {any} */
  async markReady(step, target, head, note) {
    const key = `${target}@${head}`;
    if (this.draftReady === key) return null;
    const t = parseTarget(target);
    const p = t ? resolvePlatform(t.platform) : null;
    if (!t || !p?.requestReadyCommand) return null;
    const res = await this.autoMergeCommand(p.requestReadyCommand(t)); // the run's platform command (pr-auto-merge.js)
    if (!res.ok) {
      if (this.draftReadyError !== res.error) this.emitEvent('log', { level: 'warn', step_id: step.id, message: `The pull/merge request could not be marked ready for review: ${res.error}. It stays a draft; the run tries again.` });
      this.draftReadyError = res.error;
      return res;
    }
    this.draftReady = key;
    this.draftReadyError = null;
    this.emitEvent('log', { level: 'info', step_id: step.id, message: `The pull/merge request ${target} is ready for review: ${note || 'every check passed on its last commit'}.` });
    return res;
  },

  // the version's PR (shipVersion's error, code pull_request, with its url), opened as a draft: read now and then
  // every minute while the run waits at its gate, and marked ready by decideDraftPr's rule. Not awaited
  // (transitions.js recoverFromActionError), ended with the run (its timer holds no process open); a Try again starts
  // it anew, also after a restart. `branch`: the PR's head (the work branch), what the repository's CI triggers are read for.
  /** @this {any} */
  async watchVersionDraft(step, url, { branch = '', interval = VERSION_DRAFT_INTERVAL_MS } = {}) {
    this.versionDraftWatch?.abort();
    const watch = (this.versionDraftWatch = new AbortController());
    const signal = AbortSignal.any([this.abort.signal, watch.signal]);
    const ciOnPrs = this.ciRunsOnBranchPr(branch);
    const since = Date.now();
    while (!signal.aborted && ['pending', 'running'].includes(this.status)) {
      let r = null;
      try { r = await this.probe({ probe: 'pr_monitor', target: url, signal, stepId: step.id }); } catch { /* read again at the next turn */ }
      if (signal.aborted || (r && (r.state === 'merged' || r.state === 'closed'))) return;
      const none = !r?.ci?.status || r.ci.status === 'none';
      const d = r ? decideDraftPr(r, { ciOnPrs, waitedMs: none ? Date.now() - since : 0 }) : null; // null: not read
      if (d?.action === 'none') return;
      if (d?.action === 'ci_skips_drafts') this.sayDraftOnce(step, d.action, d.reason); // read on: the owner is at the gate
      if (d?.action === 'ready' && (await this.markReady(step, url, r.head || '', d.note || ''))?.ok !== false) return;
      await wait(interval, undefined, { signal, ref: false }).catch(() => {});
    }
  },

  // whether the project's CI runs on the run's PR: the start's `ci` input when it says (none / release: no), the ci
  // step's `untested` (its wait.no_trigger_output), else the worktree's CI files (ci-triggers.js ciRunsOnPrs)
  /** @this {any} */
  draftCiOnPrs(st) {
    const ci = this.ctx?.inputs?.ci;
    if (ci === 'none' || ci === 'release') return false;
    if (this.ctx?.steps?.ci?.output?.ci_status === 'untested') return false;
    return typeof this.ciRunsOnPrs === 'function' ? this.ciRunsOnPrs(st) : true;
  },

  // the reason a draft stays one, once per kind in the run's log
  /** @this {any} */
  sayDraftOnce(step, kind, reason) {
    this.draftSaid = this.draftSaid || {};
    if (this.draftSaid[kind]) return;
    this.draftSaid[kind] = true;
    this.emitEvent('log', { level: 'warn', step_id: step.id, message: `The pull/merge request stays a draft: ${reason}` });
  },

  // the draft state on the monitor's card; a change emits `pr.monitor` with it (as noteAutoMerge)
  /** @this {any} */
  noteDraft(card, base, next) {
    const was = card.draft || {};
    card.draft = next;
    if (was.state !== next.state || was.reason !== next.reason || was.note !== next.note) this.emitEvent('pr.monitor', { ...base, ...card });
  },
};

module.exports = {
  decideDraftPr,
  DRAFT_CHECKS_GRACE_MS,
  prDraftMethods,
};
