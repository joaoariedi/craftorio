# E2E for a change every screen loads

A change to code every screen loads (`everyScreen` of `e2e-suites.json`) runs every E2E suite, never none (#522).

## The list: `everyScreen`

Besides `suites`, `e2e-suites.json` lists the code every screen loads: `packages/shared/**`, the
ui-kit's root files (`packages/ui-kit/*.js`, `*.css`) and the renderer shells (`apps/*/renderer/**`).
A `!glob` leaves files out: tests, Markdown and the i18n strings (one changed string is not a reason
to run 46 suites; the #507 probe stays narrow). The rule lives in `packages/engine/engine/e2e-wide.js`
(`everyScreenFiles`, `wideChange`).

## What selects every suite

A changed file that matches `everyScreen`, is not left out, and that no suite's `sources` names. A
file a suite names stays with that suite: `packages/shared/roadmap-model*` selects the roadmap
sub-suites only. Why: the #508 probe changed `packages/shared/run-inputs.js`, which matched no
suite, and its run had no E2E at all.

## Who reads it

- `scripts/e2e-screens.js` `selectE2e` (the run's `--changed` and CI's `scripts/e2e-affected.js`):
  every suite, logged in one line ("E2E: every suite (46): packages/shared/run-inputs.js reach every
  screen"). An engine-only change (no suite, nothing in `everyScreen`) keeps the smoke set; a file of
  one screen keeps its suite. In CI every suite runs in shards ([ci-e2e.md](ci-e2e.md), #563).
- `workflows/feature.yaml`: the transitions to the `e2e` step also take it when the branch changed such
  a file (`(worktree_dir | e2e_wide(inputs.base_branch)) | length`, `e2e_selection` not `smoke`), even
  when the issue got no scenario of its own; with `e2e_selection: full` (the default, #571) the step
  runs the whole suite with no filter.
- A project without `everyScreen` keeps the selection by `sources` only.

## Every workflow that changes code runs the E2E suite (#619)

Owner, 2026-12-11: "only what has its tests passing is merged". `fix`, `chore`, `deps`, `perf`, `refactor`
and `security` have feature's E2E settings (`e2e_tests`, `e2e_command`, `e2e_selection`, project values) and an
`e2e` step (`fragments/dev-pipeline.yaml`, the same command as feature's), entered from the green unit suite when
`inputs | e2e_due(worktree_dir)` holds (`packages/engine/engine/e2e-wide.js` `e2eDue`): `e2e_tests: write_and_run`,
the tests run here (not `tests_where: ci`, #614), the branch changes code (a change of documents only runs none,
`isDocFile`), and `e2e_selection` full (the default) or `changed` (the command's `--changed <base>` runs the suites
of the screens the branch touched); `smoke` runs none: these workflows write no scenario. `tests_where` is declared
in all six (project value). A scenario red on the base too never counts (the suite step's base check;
a `--grep` round, `changed`, runs the failed scenarios' tags there, without `--changed`). In an E2E
round (a step id `e2e`, not the mock) the import graph cannot reach a `.feature`, so `suite-step.js` `classifyE2e`
counts every failure left after the base check as in the change: only a scenario red or hung on the base too is
outside it (`in_change` 0) and takes no round of fixes: `suite_red_outside_change` ask stops at the workflow's
gate (recommend Approve), continue goes on reported as not tested green (#396). A red in the change goes back to
the developer (fix, chore) or to a delegated developer/code fixer, then the unit suite again (deps, perf, refactor,
security). feature.yaml takes the same in_change 0 routes before its healer.

Workflows with a suite and no E2E step, and why:
- `probe.yaml`: no E2E, it runs in a throwaway copy, merges nothing and only reports what the project's commands do.
- `revert.yaml`: no E2E, it restores code the base already had (tested when it was merged); its gate is the regression check.
- `style.yaml`: no E2E, formatting only (format_proof proves no logic changed), nothing a scenario can see.
- `sync-fork.yaml`: no E2E, it brings the original's commits, tested by the original; the owner approves the sync.
- `test-backfill.yaml`: no E2E, it writes unit tests for code already merged; a production fix there waits at approve_fixes.

## An option: `everyScreenInRuns: false`

With `"everyScreenInRuns": false` in `e2e-suites.json`, a run's `--changed` takes the suites of the screens it touched
plus `@smoke`, and says which files reach every screen; every suite then has to run on the base from time to time.
Without the key everything is as above. This repository used it for one morning. Owner, 2026-12-11: its runs and its
pull requests take every suite, so that only what passed everything reaches `main` and a release has nothing left to find.
