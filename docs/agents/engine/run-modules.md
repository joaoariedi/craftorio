# The engine's modules by area (#250)

Which file owns which part of a run: `packages/engine/engine/workflow.js` keeps the run loop, one module per area in `packages/engine/engine/run/` holds the rest, so an engine change touches one module.

- `WorkflowRun` (packages/engine/engine/workflow.js) keeps only the run loop: the constructor (run state, inputs,
  agents, template context), `start` and `finish`, `runStep` (one visit of a step, by type), `runAgentStep`
  (prompt, turn, schema retries, `save_as`), `runFanOut`, `startChildRun`, `stop`, `emitEvent`, the
  chaining `then`. Everything else lives in `packages/engine/engine/run/<area>.js` and is mixed into the prototype
  at the end of workflow.js (`mixin(...)`): a module exports `methods`, an object of methods written
  like class methods (`this` is the run), plus the helpers other modules or the public API need;
  `templates.js` and `load.js` export helpers only (no methods, not in `mixin(...)`).
- The public API does not change with the split: `new WorkflowRun(...)`, `loadWorkflow`, `evalExpr`,
  `render` and the helpers `module.exports` lists are re-exported from the modules.
- Where to make a change (the module's header comment lists its methods):
  - `templates.js`: `render`, `evalExpr`, the nunjucks filters, `testsPlan`.
  - `load.js`: `loadWorkflow` and the YAML validators; the vocabularies (`END_STATUSES`,
    `SESSION_MODES`, `MACHINE_STEP_TYPES`, `GATE_KINDS`, `isLooping`) and value parsers
    (`parseDuration`, `parseTokens`, `parseRequests`, `toBoolean`, `renderFileList`).
  - `setup.js`: inputs and defaults, input attachments, agent overrides, disabled agents, personas,
    display names.
  - `first-agent.js`: the agent a run that has not started would begin with, for the account forecast (#916; no methods,
    the static `WorkflowRun.firstAgent`, and `namedFirstAgent` with its name, #918).
  - `transitions.js`: `finishStep` (transitions, actions, precheck, merge, ship, the merge queue),
    counters and `on_exhausted`, /loop waits and blocked iterations, `wait:` probe polling, `merge: local`.
  - `gates.js`: `type: human_approval` (`openGate`, `requestApproval`, `resolveApproval`,
    `withdrawApproval`, `pendingGates`).
  - `sessions.js`: session records and their events, `sendToAgent`, `agentTurn` (modes, rotation,
    the test-file and protected-file guards, cuts), handoff notes, skills.
  - `turns.js`: `invokeTurn` (the provider call, retries, quota errors and fallback chains, idle and
    memory watches, tokens and cost), `turnTimeout`, `countStoppedAttempt`, `workingDir`.
  - `costs.js`: `checkLimits`, `modelLimits`, `checkBudget`, `contextGate`, the children's and the
    supervisor's spend, timing and context metrics, `childRunCost`.
  - `outputs.js`: `extractJson`, `validateSchema`, `parseTestRequest`, `takeHandoff`, the repeat keys
    the stall check compares; `computeOutputs`, `saveOutput`, `preexisting_failures`, the decision log.
  - `supervision.js`: `superviseFailure` and the supervisor on call (stalls, escalation gates, failed
    actions, exhausted loops, idle agents).
  - `checkout.js`: the run's worktree, dependencies, base worktree, scratch workspace, leftover processes.
  - `release_version`, `release_notes`, `security_rerun` and `refactor_proposals` live in their modules
    (`domains/releases/release-steps.js`, `domains/security/security-rerun-step.js`,
    `domains/refactor/refactor-proposals-steps.js`) and join the run through `step-registry.js` (#177,
    [step-registry.md](step-registry.md)).
  - `secret-scan-step.js`: `type: secret_scan` (#49).
  - `dependency-check-step.js`: `type: dependency_check` (#166).
  - `machine-steps.js`: `type: screenshots`, `suite`, `test_ids`, `check` (#404), `workflow` (child runs), evidence.
  - `test-requests.js`: ```run-tests requests, the test map, affected tests, leftover test commits, the
    refused test/protected edits prompts.
  - `resume.js`: what a resumed run reuses (`seedResume`, `replayConfirmedGate`, `resumeSession`,
    `previousChildren`, `resumableSteps`).
- Rules for the modules: a module requires engine files and the helpers of other run modules (mostly
  the leaf modules `templates`, `load`, `outputs`; `turns` and `costs` lend `gib`, `DENIAL_WARN` and
  `kTokens`), never `../workflow` and never in a cycle (destructured requires bind at load time);
  modules call each other's methods through `this`, never by importing them. `mixin` throws when two
  modules define the same method. The provider call goes through `providers.runTurn` at call time
  (tests fake it on the module's exports). Each module stays under 800 lines and workflow.js under
  1,000 (test/run/engine-run-split-250.test.js); a new area gets its own file, listed in `mixin(...)`.
- Kernel and steps (#179): the kernel files (load, transitions, gates, sessions, turns, costs, outputs,
  supervision, checkout, resume, setup and their leaf helpers) require no step module. The machine
  steps' modules (`affected-round`, `history-guard`, `commit-check-step`, `dependency-check-step`,
  `format-check-step`, `machine-steps`, `measure-step`, `project-map-steps`, `record-release-step`,
  `secret-scan-step`, `test-requests`, `plain-machine-steps`) join through one entry, `run/steps.js`
  (`STEP_METHODS`, `PLAIN_MACHINE_STEPS`, the `StepParts` type): a new step module is listed there,
  not in workflow.js. workflow.js does not require `run/steps.js`: the run's composition hands the
  steps to the run (`domains/run/run-steps.js` `methods`, the steps first, and `machineSteps`,
  installed by `useRunComposition()` through `run/step-registry.js`, read back with
  `plainMachineSteps()`), like the steps security, releases and refactor own
  ([step-registry.md](step-registry.md)). A `WorkflowRun` built without `useRunComposition()` has no
  machine step. `closing-issues.js` and `rebase-guard.js` stay kernel helpers (sessions, templates
  and transitions use them).
- The suite's modules (#179, `packages/engine/modules.json`, generated from `scripts/layers.js`
  `MODULE_PATHS`): the old `run` module is split by feature so a change to one step selects fewer
  tests. `run-kernel`: workflow.js, the kernel files of `engine/run/` above, `machine-actions.js`,
  `ci-triggers.js` and `refactor-contract.js` (it requires no file of `run-steps`); `run-steps`: the
  rest of `engine/run/` (the step modules, and any new file there), `record-docs-step.js` and
  `visual-baselines.js`; `run-git`: the PR, CI, base-branch and commit-message helpers (`probes`,
  `pr-watcher`, `pr-closing`, `merge-queue`, `base-update`, `base-health-store`, `docs-push`,
  `conventional-commits`, `issue-labels`, `project-document`, `history-clean`); `run-base`: the other
  engine leaves (and any new `engine/` file) and `domains/writing/`; `run`: `domains/run/`, the runs'
  records and reads; `supervisor`: `domains/supervisor/`. A new kernel file is listed in `run-kernel`
  by hand; a module stays at 30 source files or fewer.
