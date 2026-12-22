// @ts-check
// The run module's public entry (#178): what other modules may use of packages/engine/domains/run/.
// Each export is read from its file when it is first used; its types are the implementation's (typeof
// import), the module's contract, hashed by `npm run contract` and checked by test/run/contract.test.js.
// Other modules still require its files directly: those deep imports are counted in scripts/deep-imports.json
// and may only go down (scripts/layers.js).

module.exports = {
  /**
   * The index of a run's artifacts.
   * @returns {typeof import('./run-artifacts').artifactIndex}
   */
  get artifactIndex() { return require('./run-artifacts').artifactIndex; },
  /**
   * One run as the lists show it, or null (#785: an automatic retrospective's state and cost).
   * @returns {typeof import('./runs').findRun}
   */
  get findRun() { return require('./runs').findRun; },
  /**
   * Keeps a one-process record with a heartbeat until it is released (#1001: the claim of an engine's identity).
   * @returns {typeof import('./run-owner').hold}
   */
  get hold() { return require('./run-owner').hold; },
  /**
   * The runs of a runs folder, newest first (#859: the Documents' paused write-doc runs).
   * @returns {typeof import('./runs').listRuns}
   */
  get listRuns() { return require('./runs').listRuns; },
  /**
   * Whether the process that owns a run is alive.
   * @returns {typeof import('./run-owner').ownerAlive}
   */
  get ownerAlive() { return require('./run-owner').ownerAlive; },
  /**
   * The owner file of a run, or null.
   * @returns {typeof import('./run-owner').readOwner}
   */
  get readOwner() { return require('./run-owner').readOwner; },
  /**
   * The pull/merge request a step's output names ({ number, url }), or null.
   * @returns {typeof import('./run-pr').prOfOutput}
   */
  get prOfOutput() { return require('./run-pr').prOfOutput; },
  /**
   * A run's record (run.json).
   * @returns {typeof import('./run-record').readRunRecord}
   */
  get readRunRecord() { return require('./run-record').readRunRecord; },
  /**
   * A run's summary for the lists.
   * @returns {typeof import('./run-record').readRunSummary}
   */
  get readRunSummary() { return require('./run-record').readRunSummary; },
  /**
   * One line about a step that got slower or dearer.
   * @returns {typeof import('./step-regressions').regressionLine}
   */
  get regressionLine() { return require('./step-regressions').regressionLine; },
  /**
   * Why a review refused, from its output.
   * @returns {typeof import('./review-refusal').reviewRefusal}
   */
  get reviewRefusal() { return require('./review-refusal').reviewRefusal; },
  /**
   * The steps that got slower or dearer than their usual.
   * @returns {typeof import('./step-regressions').stepRegressions}
   */
  get stepRegressions() { return require('./step-regressions').stepRegressions; },
  /**
   * Hands the run its composition (the modules' steps, machine operations, services and template filters), once
   * per process, before runs start (#499).
   * @returns {typeof import('./run-composition').useRunComposition}
   */
  get useRunComposition() { return require('./run-composition').useRunComposition; },
};
