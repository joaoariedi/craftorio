// @ts-check
// The composition of the run's steps (#177): the machine steps and the machine adapter's operations the modules
// above the run own (security: `security_rerun`, the dependency check's inputs; releases: `release_version`,
// `release_notes`, ship, push_main and the release writes; refactor: `refactor_proposals`; probe, #598:
// `throwaway_copy`, `break_on_purpose`, `probe_report`), listed here so the run
// (packages/engine/engine/) never requires them. run-composition.js hands this list to the run's step registry
// (engine/run/step-registry.js) at start (#499: the service, the CLI).
// A new module-owned step: its module gives its methods (and its adapter's operations) in a file, and this list names
// it. The files are required one by one, inside the getters: the modules' entries keep their contracts (#178).

'use strict';

// #179: the run's own machine steps (engine/run/steps.js) join the run through this composition too, first, so the
// run kernel (engine/workflow.js and the kernel files of engine/run/) requires no step file.
module.exports = {
  // the WorkflowRun methods of the steps, mixed into the class (workflow.js): the run's own, then the module-owned ones
  get methods() {
    return [
      ...require('../../engine/run/steps').STEP_METHODS,
      require('../security/security-rerun-step').methods,
      require('../releases/release-steps').methods,
      require('../refactor/refactor-proposals-steps').methods,
      require('../probe/probe-steps').methods,
    ];
  },
  // the run's plain machine steps: step type → WorkflowRun method (#179)
  get machineSteps() {
    return require('../../engine/run/steps').PLAIN_MACHINE_STEPS;
  },
  // the machine adapter's operations of those modules: { real(helpers), simulated({ sequences }) } each
  get machine() {
    return [require('../releases/release-machine'), require('../security/security-machine')];
  },
  // the functions of those modules the run's own steps call: security's dependency guard (the dependency check, its
  // gate and the run's dependency install, #166), the check and record of each model call (#909), the night's limits
  // (the run's cost limits, #337) and the accounts of the runs in progress (#908)
  get services() {
    return {
      dependencyGuard: require('../security/dependency-guard'),
      guardedTurn: require('../accounts/guarded-turn'),
      nightLimits: require('../night/night-limits'),
      runAccounts: require('../accounts/run-choice'),
    };
  },
};
