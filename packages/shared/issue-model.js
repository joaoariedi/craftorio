// @ts-check
// The model the Product Owner writes issues on (#885): `issueModel: { model, effort }`, saved on a project
// (projects/<id>.json) or on the workspace's Product Owner (agents/product-owner.json).
// DEFAULT (Claude Opus 5.5, high effort); chosen(project, agent): the project's, else the agent's, else
// DEFAULT; checked(choice): the choice to save, or an error saying what is wrong (checkModel, checkEffort:
// the rules of an agent's own model and effort too, packages/engine/domains/agents/agents.js); saved(choice):
// a stored choice, or null when it is missing or malformed (never throws).
// estimateUsd(model): the approximate US$ of one issue. Only Fable is measured (2026-12-14: US$ 2.82 and 3.08);
// another model is scaled by its assumed price (mockup-model.js modelFactor), not measured.
// Browser: window.IssueModel; Node: module.exports.
(function (root) {
  const DEFAULT = Object.freeze({ model: 'claude-opus-5-5', effort: 'high' });
  const EFFORTS = ['default', 'low', 'medium', 'high', 'xhigh'];
  const MODEL = /^[\w.:/@-]{1,80}$/;
  const MEASURED_MODEL = 'claude-fable-5-2';
  const MEASURED_USD = 3;

  function checkModel(model) {
    if (!MODEL.test(model)) throw new Error(`Not a model name: ${model}`);
    return model;
  }
  function checkEffort(effort) {
    if (!EFFORTS.includes(effort)) throw new Error(`Pick the effort (${EFFORTS.join(', ')}).`);
    return effort;
  }

  const checked = (choice) => ({
    model: checkModel(String(choice?.model || '').trim()),
    effort: checkEffort(choice?.effort || DEFAULT.effort),
  });
  function saved(choice) {
    try { return choice ? checked(choice) : null; } catch { return null; }
  }
  const chosen = (project, agent) => saved(project?.issueModel) || saved(agent?.issueModel) || DEFAULT;

  // at call time: this file loads before mockup-model.js in the page
  const mockupModel = () => (typeof module === 'object' && module.exports ? require('./mockup-model') : root.MockupModel);
  function estimateUsd(model) {
    const { modelFactor } = mockupModel();
    return Math.round((MEASURED_USD * modelFactor(model) / modelFactor(MEASURED_MODEL)) * 10) / 10;
  }

  const api = {
    checkEffort,
    checkModel,
    checked,
    chosen,
    DEFAULT,
    EFFORTS,
    estimateUsd,
    MODEL,
    saved,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.IssueModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
