# Tests on the project's CI (#614)

Where a run's tests run (`tests_where`, a project choice): on this computer (the default) or on the project's CI, and what the CI choice changes in the suite step, the `ci` wait and the run slots.

- **The choice**: the input `tests_where` (`local` | `ci`, `project: true`) of feature.yaml, fix.yaml,
  refactor.yaml and chore.yaml; a project saves it in Settings › Workflow parameters (or `.craftorio/project.yaml`
  `kinds.<kind>.tests_where: ci`, or the project page's run defaults, `project-run-defaults.js` OVERRIDABLE).
  `ci` needs Remote or Fork + PR and `ci: pr+release`: the input's `refuse: [{ when, reason }]` (run/setup.js
  checkRefusals, an expression over the inputs) fails the start with the reason otherwise.
- **The suite step** (`scope: changed`, run/machine-steps.js changedTestsRound, `machine.changedTests`): each round
  runs only the test files the run wrote or changed since the base (deleted ones left out) plus the guards
  (`test/guards.json`), never the whole suite; no such file is a `pass` with no command ("No test file to run
  here"). feature.yaml never goes to its E2E step. The rule checks (check-pipeline) run as before. A pass sets
  `tested: "awaiting CI"`; the pr-pipeline's `ci` clears it on green (`""`), or says `not tested on CI` when the
  repository's CI does not run on pull requests after all (`no_trigger_output`). The PR/MR body says where each
  suite ran (the `ci` prompt). Simulation: one simulated test file.
- **The wait holds no slot**: while the `ci` step polls its checks (`pollAgain`, a `pr_checks` wait of a `ci` run)
  the run has `ciWait` set, and the service's onlyWaits counts it in no limit, like a PR monitor (#423); runs:slots
  gives `onCi` ("· 2 on their pull request" on the Runs list and the Roadmap). Work clears it and waits for a free slot first
  (`leaveCiWait` → waitForSlot): the agent woken by a red check (its delegation to the developer follows in the
  same slot), a loop limit, a non-green end; a green end goes on to the PR monitor with no wait. A runner lost is
  re-run once by the engine (wait-probe.js rerunFailedJobs) with no slot. A run the app died in while it polled
  (its next step's last event a `poll` / `rerun` probe, recover.js inCiWait) continues without a slot.
- **Merged only green**: the PR monitor and the project's auto merge (#422) are unchanged: they merge only when
  every required check passed on the last commit.
- **A draft until green (#621)**: in Remote and Fork every PR/MR of a run opens as a draft, wherever the tests ran,
  and `run/pr-draft.js` (decideDraftPr) says when it stops being one:
  - **Opened**: `--draft` in the pr-pipeline's `ci`, `pr_open` and `bring_pr` prompts; the version's by
    release-production.js openProductionPullRequest (`requestCreateCommand`, a draft by default).
  - **Green → ready** (`requestReadyCommand`: `gh pr ready`, `glab mr update --ready`): at the end of the `ci` wait
    (readyAfterChecks, before any gate that merges it), else at a read of the PR monitor. Once per PR and head; a
    command that failed is tried again.
  - **No CI on pull requests → ready at once** (`ci` none/release, the `ci` step's `untested`, ciRunsOnPrs). The card
    says "tested on this computer" only when the suite ran whole here, else "not tested on CI".
  - **Red**: the CI fix path, still a draft. Past MAX_FIX_ROUNDS it stays a draft and the run says why.
  - **A CI that skips drafts**: no check for 10 minutes (`DRAFT_CHECKS_GRACE_MS`, the wait's grace). The `ci` step
    ends at its gate with the reason and what to do (draftNoChecks, `wait.infra_output`); the monitor says it once.
  - **No draft on the repository** (`draftsUnavailable`: private, GitHub's free plan): the agent opens nothing and
    answers `drafts_unavailable`. A run whose suite did not run whole here goes to `whole_suite` first (the unit
    suite; a `tests_where: ci` run's E2E scenarios stay with the CI); then the PR opens ready, and the log says why.
  - **The version's PR**: followed in the background while the release waits at its gate (watchVersionDraft); after a
    restart of the app, Try again starts it again.
  - **The exception**: sync-fork.yaml's PR, from the fork to itself, opens ready: its suite ran whole here and the
    run ends there, with nothing left to mark it.
  - **Shown**: the monitor's card (`draft`, PrCard's State line), the Merge station while the `ci` step polls
    (`step.probe`'s `draft`), the PRs screen. The auto-merge waits for ready (a draft blocks it).
