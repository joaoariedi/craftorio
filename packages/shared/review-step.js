// @ts-check
// #1103: whether a step id names a review step (review, code_review, spec-review, codeReview, review_fanout...),
// the one rule for the engine's reviewed_sha on step.finished (packages/engine/engine/run/transitions.js), the
// Oracle's "since the previous review" (packages/engine/domains/oracle/oracle-gate-evidence.js) and the review
// rounds of insights (packages/engine/service/areas/insights.js). "review" must start a word of the id, so
// preview or a pr_preview step is not a review.
// Browser: window.ReviewStep; Node: module.exports.
(function (root) {
  /** @param {unknown} stepId */
  const isReviewStep = (stepId) => /(?:^|[^a-z])review/i.test(String(stepId || '')) || /[a-z]Review/.test(String(stepId || ''));
  const api = {
    isReviewStep,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ReviewStep = api;
})(typeof window !== 'undefined' ? window : globalThis);
