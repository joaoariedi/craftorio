# The run's step registry (#177)

How the steps, machine operations and template filters that security, releases and refactor own join the run without the run requiring those modules, and the layers `scripts/layers.js` enforces.

## Why

The run (`packages/engine/engine/`) sits below the feature modules. Before #177 it required
`security`, `releases` and `refactor` files directly (`machine-actions.js`, `run/templates.js`,
`run/security-rerun-step.js`, `run/release-steps.js`), which put those modules and the run in one
require cycle. Now the modules own their steps and the composition (`packages/engine/domains/run/`)
hands them to the run.

## The pieces

- `packages/engine/engine/run/step-registry.js`: the run's side. `stepMethods()` gives the
  WorkflowRun methods of the module-owned steps (`workflow.js` mixes them into the class next to
  the run's own); `machineOperations(kind, helpers)` gives the operations those modules add to the
  real or the simulated machine adapter (`machine-actions.js` merges them). It requires nothing
  above the run (#499): whoever starts runs hands it the composition with `useComposition()`, once
  per process, and the parts that read it at load (`workflow.js` for the step methods,
  `run/templates.js` for the filters) register with `onComposition(fn)`. `dependencyGuard()`, `guardedTurn()`, `nightLimits()` and `runAccounts()` give the functions
  of those modules the run itself calls, typed by ports the run declares (`DependencyGuardPort`,
  `GuardedTurnPort`, `NightLimitsPort`, `RunAccountsPort`): security's dependency guard (in `run/checkout.js`, `run/gates.js` and
  `run/dependency-check-step.js`, #166), the night's limits (in `run/costs.js`, #337), and, only with Accounts v2 on,
  the accounts of the runs in progress (in `run/accounts.js`, #908) and the check and record of each model call (in
  `run/turns.js`, #909; a refused call's error has the code `CALL_REFUSED` of `engine/provider-limits.js`).
- `packages/engine/domains/run/run-steps.js`: the composition's list: each module's step methods
  (`domains/security/security-rerun-step.js`, `domains/releases/release-steps.js`,
  `domains/refactor/refactor-proposals-steps.js`) and machine operations
  (`domains/releases/release-machine.js`, `domains/security/security-machine.js`), and the
  `services` the run's own steps call (`domains/security/dependency-guard.js`,
  `domains/night/night-limits.js`, `domains/accounts/guarded-turn.js`,
  `domains/accounts/run-choice.js`). It requires those files, not the modules' entries, inside its
  getters: the entries keep their contracts (#178), and `scripts/deep-imports.json` counts them.
- `packages/engine/domains/run/run-filters.js`: the template filters the same modules own
  (`version_major`, `dependency_*`, `security_*`, `release_flow_template`), added to the
  environment by `engine/run/templates.js`. The filters come from
  `domains/security/security-filters.js` and `domains/releases/release-filters.js`.
- `packages/engine/domains/run/run-composition.js`: `useRunComposition()` hands both lists to the
  step registry. The service calls it when it builds its runs area (`service/areas/runs.js`), the
  CLI (`scripts/run.js`) at start; code that builds a WorkflowRun or renders a module's filter
  without either calls it first.
- In the modules: `domains/security/security-machine.js` and `domains/releases/release-machine.js`
  hold the operations moved out of `machine-actions.js`; `security-rerun-step.js` and
  `release-steps.js` moved from `engine/run/` to their module.

The step types themselves stay declared by the run (`engine/run/field-rules.js`
`MACHINE_STEP_TYPES`), so the loader validates a workflow the same way whether or not a module is
registered.

## Adding a module-owned step

1. Write the step's WorkflowRun methods in a file of the module, exported as `{ methods }`.
2. Add its machine operations, if any, as `{ real(helpers), simulated({ sequences }) }`.
3. Name both in `domains/run/run-steps.js` (filters in `domains/run/run-filters.js`).
4. Declare the step type in `field-rules.js` like any machine step.

Never require a module above the run from `packages/engine/engine/`: `node scripts/layers.js`
fails on a new upward require. Its `EXCEPTIONS` list is a ceiling of the upward requires left
(#498); the registry replaced twelve requires of `security`, `releases` and `night`, and since #499
it has no exception left: the run is handed its composition instead of requiring it.
