// @ts-check
// #560: the Oracle's review turns of finished runs, called by oracle.js wake({ reviews }). reviewRun: the
// facts by code (the service's reviewFacts: gh/glab, git), one short fresh turn that only judges them
// (packages/engine/domains/oracle/oracle-run-review.js reviewPrompt), the outcome posted as a { role:
// 'oracle', kind: 'review', runId, complete, tasks, costUsd, text } message; the recommended step is a card
// through the Oracle's propose() (an issue comment: it waits for the owner's click). An issue with no task
// list, or a simulated batch, costs no model call. reviewEach: one review per run, the daily budget checked
// again after the caller's check for the first review (a refusal joins the wake-refused digest).

'use strict';

const I18n = require('@craftorio/shared/i18n');
const runReview = require('./oracle-run-review');

const EVENT = 'review of the finished run against its issue';

/**
 * One finished run's review.
 * @param {{ runId: string, summary: any }} review
 * @param {{ mock?: boolean, reviewFacts: Function, post: Function, turn: Function, propose: Function }} deps
 *   `turn(prompt)` → { text, costUsd } the short real turn (the Language line and the model are the caller's).
 */
async function reviewRun({ runId, summary }, { mock, reviewFacts, post, turn, propose }) {
  let facts = {};
  try { facts = (await reviewFacts(runId, summary)) || {}; } catch { facts = {}; }
  const input = runReview.collectReviewInput({ summary, issues: facts.issues || [], commits: facts.commits || [], changedFiles: facts.changedFiles || [], rangeRead: facts.rangeRead });
  const issue = runReview.issueName(input.issues[0]);
  const base = { role: 'oracle', kind: 'review', runId: input.runId, workflow: input.workflow };
  // #689: no task because an issue could not be read is not an issue with no task list
  const unread = input.tasks.length ? null : input.issues.find((i) => i.error);
  if (unread) return post({ ...base, complete: null, tasks: [], costUsd: 0, text: I18n.t('oracle_review.unread', { run: input.runId, issue, which: runReview.issueName({ number: unread.number, local: unread.local }), reason: unread.error }) });
  if (!input.tasks.length) return post({ ...base, complete: null, tasks: [], costUsd: 0, text: I18n.t('oracle_review.no_tasks', { run: input.runId, issue }) });
  if (mock) return post({ ...base, complete: null, tasks: [], costUsd: 0, simulated: true, text: I18n.t('oracle_review.simulated', { run: input.runId, issue, total: input.tasks.length }) });
  let res;
  try {
    res = await turn(runReview.reviewPrompt(input));
  } catch (e) {
    return post({ role: 'system', kind: 'review', runId: input.runId, error: true, text: `The Oracle could not review run ${input.runId}: ${e.message || e}` });
  }
  const out = runReview.reviewOutcome(input, res.text);
  const m = post({ ...base, complete: out.complete, tasks: out.tasks, recommendation: out.recommendation, costUsd: res.costUsd, text: out.text });
  if (out.card) {
    try { await propose(out.card, { mock }); } catch (e) { post({ role: 'system', text: `The review's card could not be proposed: ${e.message || e}`, error: true }); }
  }
  return m;
}

/**
 * Every review of a wake-up, in order. The caller checks the first one's budget before calling.
 * @param {Array<{ runId: string, summary: any }>} reviews
 * @param {{ mock?: boolean, reviewFacts: Function, post: Function, turn: Function, propose: Function, refusal: Function }} deps
 */
async function reviewEach(reviews, deps) {
  const reviewed = [];
  for (const r of reviews) {
    const stop = reviewed.length ? await deps.refusal() : null;
    if (stop) {
      deps.post({ role: 'system', kind: 'wake-refused', text: `Review not done (run ${r.runId}). ${stop.text}`, refusal: stop.text, events: [reviewEvent(r)], runIds: [String(r.runId)] });
      continue;
    }
    // a review that fails is one error line: it never stops the other reviews or the wake-up's lines
    try {
      reviewed.push(await reviewRun(r, deps));
    } catch (e) {
      reviewed.push(deps.post({ role: 'system', kind: 'review', runId: String(r.runId), error: true, text: `The Oracle could not review run ${r.runId}: ${e?.message || e}` }));
    }
  }
  return reviewed;
}

/** A review's line in the refused wake-ups' digest. */
const reviewEvent = (/** @type {{ runId: string }} */ r) => `${r.runId}: ${EVENT}`;

module.exports = {
  reviewEach,
  reviewEvent,
  reviewRun,
};
