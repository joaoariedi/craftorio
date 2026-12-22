---
order: 100
---

<!-- section:workflows -->
## Feature (`workflows/feature.yaml`)

Code & Build (#630, #631). The development workflow: one issue (or several in one branch) from the
acceptance tests to the merge. It replaces `software-development`, its two local heroes and
`multi-model-review`: those old names still run, as `feature.yaml` with the inputs of the old
variant (`packages/shared/default-workflow.js`, `ALIASES`).

acceptance tests → red check → Warm Up → develop → code review → suite → build → evidence → verify → merge

| Stage | Agent | What it does | Skills |
|---|---|---|---|
| Acceptance tests | Test Writer (Opus 5.5) | The issue's tests from its criteria, not from the implementation, on the run's branch; with `test_order: e2e_first`, its E2E scenarios too. It gets the project's code → tests map (`test_map: true`). A task with nothing testable goes straight to develop | `unit-test-writer-<language>`, `e2e-test-writer-<language>` |
| Red check | (no agent) | Runs exactly those files once (`expect: red`). A test already green is reported to the developer; a file that cannot run goes back to the test writer once. The existing tests related to them come from the code → tests graph | |
| Warm Up | Mapper (the developer's model) | Before the first develop turn only, maps per issue the files and lines to change, the conventions and the tests to run (#301, #304), and the existing helpers to reuse, shown to develop and to the reviewer (#758); a failed Warm Up goes on without a map | `code-mapping` |
| Develop | Developer (Opus 5.5 or Fable 5.2) | Implements until the acceptance tests pass; the engine refuses a turn that changes one (`protect_files`), while the developer may add its own internal tests. Before handing over it self-reviews its diff: the reuse pass and the issue's tasks one by one, each with its files or in `left_out` (#756) | `long-commands`, `context-economy`, `decision-log`, `developer-self-review` (with `reuse-pass` and `bug-diagnosis`, read on demand, #123) |
| Code review | Code Review (Opus 5.5) | The diff on correctness, spec, standards and reuse; with `review: multi_model`, a second independent reviewer on another model in parallel | `code-review` (with `reuse-pass`, the same text as the developer's) |
| Suite | (no agent) | #614 with "Where the tests run" = Leave the tests to the pull request (`tests_where: ci`, Remote and Fork + PR only): only the test files the run wrote or changed and the guards, no E2E step; the whole suite runs on the pull request's checks, waited for without a run slot. Otherwise the scope from the `suite_scope` project setting (#175, #571): **full** (default) the whole suite every round; **module** runs the tests of the changed modules and of their direct consumers each round, never the whole suite (no coverage); **affected** the test files the change reaches; either way the selection is the run's gate (#521: the whole suite only when it reaches most of the suite or none of the changed code, or cannot be computed), and its message says how many of the suite's test files it ran | |
| Build, evidence, verify | Builder, Evidence, Verifier | Build and dependency audit; what shows the change working (screenshots, requests, CLI output); the claims proven on the base and on the branch | `build-audit-<language>`, `implementation-evidence`, `claim-verification` |

The inputs that choose the run:
- `mode`: `local` (default) merges the run's branch into the local `base_branch` and pushes it (push
  main); `remote` pushes the branch, opens a PR/MR and waits for its CI (`git_platform`: `gh` or `gl`);
  the team merges it on the platform. **Auto-merge** (#422, Project Settings › Advanced › Runs, or
  `.craftorio/project.yaml` `auto_merge: { enabled, method: squash|merge|rebase, require_review_score }`,
  off by default; `merge_method: squash|merge|rebase` sets the PR's merge method, which auto-merge
  follows when it has no `method` of its own, #425): once every required check is green and no review is pending, Craftorio merges the
  PR/MR itself with the project's method (`gh pr merge --squash` / `glab mr merge --squash`); only
  when the GitHub repository already has native auto-merge on does it ask for that instead (`--auto`).
  No repository setting is needed, and it never bypasses branch protection or required reviews: a
  refusal shows on the run's card with the platform's reason and the run keeps waiting. A Fork + PR run,
  or an account without the right to merge, never merges from here. A check that turns red always goes
  back to the CI fix path (cancelling a pending native auto-merge first); a conflict waits for the
  resolve (the PR watcher). `require_review_score` merges only when Craftorio's own review (#421)
  scored at least that: until that review runs, a minimum keeps the run waiting, so leave it empty.
  The run ends on the merge, and the next roadmap item starts from the updated base. The PRs screen and
  the run's card show the state.
- `validation`: `auto` (default) goes from the developer straight to the review; `validated` stops at
  `developer_check` so you try the change first (an old `mode: auto | validated` still means this).
- `test_order`: `e2e_first` (default) writes the issue's E2E scenarios with the acceptance tests,
  before the code; `code_first` (#29) starts at Warm Up: the developer writes the code and its unit
  tests first, then the test writer writes the acceptance tests (unit only, no E2E) from the issue's
  criteria, the red check runs them (a red one goes back to develop) and the run goes on to the
  review: Warm Up → develop → acceptance tests → red check → code review → … The Roadmap card draws
  Develop before Tests, and the Assign dialog shows the code-first description.
- `review`: `single` (default) or `multi_model` (what `multi-model-review.yaml` did).
- `retrospective` (#631, off by default): when the run ends, `retrospective.yaml` analyses it (what the
  old `develop-to-retrospective` pipeline did; one more model call).
- `language`: `js`, `python`, `go`, `java`, `csharp` or `rust`, or several, main one first (#340);
  `developer_model` and `developer_effort` (#286); `unit_tests` and `e2e_tests` (#203).

Local mode:

<!-- generated:local-hero -->

<!-- /generated:local-hero -->

Engine options behind it: `orchestrator.worktree.remote: false`, a transition with `merge: local` and `on_error`, and `orchestrator.limits.max_total_context` (see `docs/agents/worktrees.md` and `docs/agents/engine.md`).

Human gates: `developer_check` in validated mode, a doubtful PR/MR comment in remote mode, and the
gates a run cannot get past alone (`merge_blocked`, `verify_failed`, `check_failed`). Agents never talk
to each other: the orchestrator (engine) hands failures to the developer and returns the result to
the agent that asked.

<!-- section:local-hero -->
- Each run still gets its own git worktree, started from your **local** `base_branch` (`origin/<base>` is fetched only to compare, so a run sees the local merges of earlier runs you haven't pushed).
- **No merge approval**: once `verify_change` passes, the engine merges the run's branch into the local `base_branch` automatically: rebased onto it first if it moved (another run merged meanwhile), fast-forward only (linear history). The run's worktree and branch are then removed.
- **Conflicts are resolved automatically**: a failed merge goes to `resolve_merge`, where the developer rebases onto the local base and resolves the conflicts (skill `merge-conflict-resolver`). Then only what the resolution changed is checked again: the review covers the rebase against the last approved commit (`git range-diff`), the tests are the ones related to the files the resolution touched plus a smoke check, the suite runs whatever the number of files (#578), the build runs, the verifier re-checks only the claims whose files were touched, and the merge is attempted right after. A resolution that changes behaviour (`behaviour_changed: true`) goes through the full review, suite and verification. Merges of concurrent runs go one at a time. At most 3 rounds; what the developer can't fix stops at the `merge_blocked` gate (retry / stop).
- **Merge conflicts in test files** (#380): a protected test file that only combines both sides is accepted; a test conflict that needs new or changed test lines is handed to the test writer, then the developer finishes the rebase.
- **E2E scenarios** (#143): the test writer writes end-to-end BDD scenarios only when the issue has user-visible behaviour, extending the screen's existing scenarios first (#219: a new one only for a new path, within the suite's budget in `e2e-suites.json`), and runs only the run's ones by their issue tag (`@issue-<n>`); the full E2E suite belongs to the release workflow.
