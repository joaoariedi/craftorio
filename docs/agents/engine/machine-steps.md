# Machine steps: screenshots, release version, test ids, check, record docs

The steps without an agent besides the suite (the SDLC post-flow's `record_docs` of sdlc-record and sdlc-test included), and the test requests, coverage and file guards around the test steps.

- A **screenshots step** (`type: screenshots`, no agent, #144; `runScreenshots` → `packages/engine/engine/screenshot-step.js`): `from: <step>` (whose output lists `screenshots: [{ name, caption, args }]`, `args` = the options of the project's screenshot command), `folder` (default the step id), `base` (template, the ref of the "original" side; default the worktree's base ref), `timeout` per shot (default 3m). It runs `npm run screenshot -- <args> --out <run_dir>/evidence/<folder>/round-<visit> --name <name> --side modified`, then the same with `--side original --ref <base>`, with the agents' environment (simulation only, scratch workspace); at most 8 entries, `--out/--name/--side/--ref/--caption` in `args` are refused. It never fails and never calls the supervisor: an empty list, a simulated run (`mock`: nothing is launched), no worktree, no `screenshot` script in the worktree's package.json, an invalid entry, a timeout or a crash end up in its output `{ kind: 'screenshots', folder, round, dir, taken, screens, screenshots: [{ path, caption, side }], errors: [{ name, side?, error }], reason, message }` (`message`: "N screenshots of M screens taken in round n" or "No screenshots: <reason>"). software-development and local-hero run `developer_screenshots` (from `develop`, folder `developer`) on every way into `developer_check`, whose message shows `message`; the gate's Artifacts panel shows that round only (`lastCapture` in gate-panel.js).
  - **No screen listed (#576)**: in a project captured by Run App, with no E2E suite (`e2e_command`) and no
    `no_screens_reason`, `screenEntries` derives the entries (`--path <page>`): the pages that load what
    changed, else every known page, at most 8; the log names the ones left out. A page that a controller
    renders (`views/`, `templates/`, `WEB-INF/`) has no address in its file: the log says it was not captured.
  - **The screenshot slot (#199)**: at most one Electron screenshot process at a time on the machine, across all runs and apps. Each capture of the step takes the machine-wide slot (`packages/engine/engine/machine-slot.js`, `acquireSlot('screenshot')`: a file `<os tmp>/craftorio/locks/screenshot.slot` with pid, host and token, or under `CRAFTORIO_LOCKS_DIR`) and passes its token to `npm run screenshot` (`CRAFTORIO_SCREENSHOT_SLOT`), which then does not wait for it. While another run holds it the step emits `screenshots.waiting` (`holder_pid`) and a log line "waiting for the screenshot slot" with its place in the line (#645, [machine-slot.md](machine-slot.md)). `scripts/screenshot.js` takes the same slot itself (`acquireSlotSync`), so an agent's `npm run screenshot` (evidence, test writer, E2E runner) waits too and prints the same line. A slot whose process is gone, or held over 15 minutes, is freed; a wait over 20 minutes fails that capture.

- **`type: push_base`** (#861, `push_main` of a Local feature/fix run, `fragments/local-merge-pipeline.yaml`):
  no agent, no model call. After `merge: local` the engine pushes the local base
  (`packages/engine/engine/run/machine-steps.js` `runPushBaseStep` → the machine adapter's `pushBase`,
  `packages/engine/engine/machine-actions.js` → `packages/engine/domains/local/local-push.js` `pushBase`; an origin that is the person's own folder is synced as in [worktrees.md](../worktrees.md), Local
  workflows). The step itself never fails. Output `{ kind: 'push_base', pushed, summary, target, how: push | fast-forward,
  reason, commands }` (`steps.push_main.output.pushed` / `summary` as the agent's output had), `ctx.local_push`,
  and a log line (warn when nothing moved, with the commands, shown in the run's chat). A simulated run merges
  nothing locally, so it pushes nothing (`pushed: false`).
  #370: `pushBase` returns `rejected` / `moved` only when origin/<base> moved (a non-fast-forward); a refusal by
  origin itself (a hook, a protected branch) throws `push_refused`, like an auth or network error. On `moved` the
  step puts the local base back on the fetched origin/<base> (`rewindToOrigin`, only when the run's branch holds
  every local commit and the base's checkout is clean) and answers `moved` + `onto`: push_main goes to
  resolve_merge (`vars.push_rejected`, the developer rebases onto it), whose merge comes back to push_main
  (`max_visits: 2`, then merge_blocked). `vars.push_rejected_after` keeps the `action_error.at` of that moment: a
  transition's `set:` only runs when its merge succeeds, so resolve_merge's prompt tells the rejected push only
  while no merge failed since (else it shows the newer merge error). Not pushed and no retry possible (`cause: error`,
  or a base that cannot go back): `failed`, and push_main ends the run as failed with the summary. Pushed after such
  a rebase: `rebased_onto` and "<base> had moved: rebased onto <sha> and pushed", also on result.md's Push line.
  The exception, by #861's decision: an origin that is the person's own folder with `<base>` checked out, dirty or
  diverged there, is neither `moved` nor `failed` (`pushed: false` with the commands to run, [worktrees.md](../worktrees.md)):
  the run ends merged locally, as before. The classification of git's refusal is
  `packages/engine/engine/push-refusal.js` `classifyPushRefusal`, shared with `push_docs`.
- **`type: push_docs`** (#290, `push_docs` of `sdlc-record`, after its `merge: local`): no agent, no model call. Only for documents in another project's repository (`inputs.docs_repo`; the product repository is never pushed). `runPushDocsStep` → the machine adapter's `pushDocs` → `packages/engine/engine/docs-push.js`: with `push: "{{ inputs.docs_push }}"` = `yes` (Project Settings › Documents › "Commit and push automatically", `docs.push`, off by default) it first checks every file the push would publish (the `record` step's files and those changed by every commit of the base origin lacks, read from the base's commit: no home-folder path, no Windows user path, nothing shaped like a token from `redact-baseline.js`), then `git push origin <base>` (never forced). Output `{ kind: 'push_docs', status: waiting | blocked | rejected | failed | pushed | skipped, pushed, findings, reason, message }` and a log line (`waiting`: the commit waits for the owner's push). Never fails the run: the commit stays in the local base whatever happens. A simulated run pushes nothing.
- **`type: release_notes`** (#224, after `release_version`): the product's changelog section, from the version step's output ([release.md](../../features/release.md) › Release notes).
- **`type: release_version`** (#325, release.yaml's first step): no agent; the rendered `version`
  (a semver, a leading `v` dropped) into the package.json of `dir` (default `{{ worktree_dir }}`)
  and the root `version` / `packages[""].version` of its package-lock.json or npm-shrinkwrap.json,
  formatting and line endings kept, one commit on `branch` (created when the worktree is detached)
  (`packages/engine/domains/releases/releases.js` `writeReleaseVersion`). Nothing written, with the reason in the output and the
  run log, for a name that is not a semver, no package.json, the same or a lower version, a run
  without its own worktree, or a git error: it never fails the run. Output: { status: written |
  unchanged, from, to, files, commit, change: "package.json 0.3.0 → 1.2.0", message }. Simulation:
  nothing written, `change` says what a real run would set. **Products** (#46): when the manifest of
  `dir` declares `products` ([repository-workflows.md](repository-workflows.md)), the step releases the
  one its `product` template names (empty: the only one; `productOf`): `runProductVersion` (domains/releases/release-steps.js) → the machine
  adapter's `writeProductVersion` (releases.js) runs its `version_command` through the adapter's
  `runAction` environment and commits every file it changed, or releases it as it is when it has the
  version. What cannot be released **throws** (the run fails before the suites, the worktree as it was).
  Output adds `product`, `tag`, `tag_prefix`, `folder`, `issues`, `missing_changesets` (a warn log
  too), `history` and the product's own `previous_version`. The service records another product's
  release with `product` (`packages/engine/service/areas/releases.js` `otherRelease`).
  - **Test requests** (#212, `serveTestRequests`): an agent turn that ends with a ```` ```run-tests ````
    block (`parseTestRequest`: test files, or `affected`) has them run by the engine in the agent's
    working folder (log `logs/tests-<step>-<n>.log`), then the agent resumes in the same step with a
    summary only (`testResultsPrompt`: counts, failures with their first 3 lines, the log's path), at
    most 3 per turn; `summary.suite_runs.requests` counts them.
  - **`full_suite: warn`** on an agent step: a tool call of its agent that starts the whole suite
    (`isFullSuiteCommand`: `npm test`, `pytest`, `go test ./...`, `dotnet test`, `mvn test`, the
    suite step's own command…) is noted, not refused: a `log` warn `kind: full_suite_by_agent`.
  - `summary.suite_runs: { engine, agents }`: whole-suite runs by suite steps and by agents (the
    measure of #177).
  - **`files` / `expect: red`** on a suite step (#220): only the listed test files (a template such
    as `"{{ steps.acceptance_tests.output.tests_added }}"`; missing files are left out, log
    `logs/<step>-<visit>.log`), never the whole suite after them. `expect: red` makes it a red check
    (`redCheckOutput`, `suiteStep.redCheck`): `red_check { red, green, partly_green, broken }`,
    status `broken` when a file cannot run (else `pass`), no base check, `affected_tests` /
    `affected_reasons` from `relatedTests` (the existing tests reaching the sources the new tests
    import) and a `message` for the next prompt. Simulation: default red; `mockSequences.suite`
    `pass` = all green, `broken` = all broken.
  - **`expect: green`** (#355, `workflows/refactor.yaml`'s `green_check`): the listed tests pin the
    current behaviour and must pass on the unchanged code: a plain `pass | fail | blocked` status,
    no base check (a pinned test that fails is never waved through as failing on the base). A listed file
    missing from the worktree, or a command that ran no test in them (#578), is a `fail` for the test writer.
    Simulation: default `pass`.
  - **`coverage: true`** on a suite step (#225; set on the bundled development workflows' `suite`):
    a `node --test` command runs with `--experimental-test-coverage` (`suiteStep.coverageCommand`);
    an npm script (`npm test`, `npm run <name>`, with `-- <files>`) runs its `<name>:coverage`
    script when package.json has one (this project: `npm run test:coverage`), else a script that is
    a plain `node --test …` runs inlined with the flag; any other command runs without coverage. Whenever the output (or the #219
    human log) has node's coverage table, `coverage/coverage-summary.md` (totals and the changed
    files' coverage, `packages/engine/domains/evidence/coverage-summary.js`) is saved as a Tests artifact and the output gets
    `coverage { lines, branches, functions, files, path }`. No model call. Only an execution of the
    whole suite measures it: a round of selected files (`scope: affected`, narrowed after a red round to its failed files plus what the commits since it reach, #234 in [suite-step.md](suite-step.md); the focused run of
    `scope: failed`, a step's `files:`) runs bare, so the report is the last whole run's (on this
    repository coverage made the suite about a quarter slower: 270 s bare, 341 s with it, 2026-11-25).
  - **`result.md`** (#225): `finish` writes the run's result summary (`packages/engine/domains/evidence/result-summary.js`: status,
    issues, commits, suite results, coverage, screenshots, key artifacts) before `workflow.finished`;
    it is the run's first artifact (category `result`, `packages/engine/domains/evidence/artifact-categories.js`).
  - **New elements** (#185): a screenshots step's original side that failed only with
    `screenshot: nothing matches <selector>` while its modified side was taken goes to
    `new_elements`, not `errors`; the message counts them (`2 new elements (no original)`) and
    `recordEvidence` keeps the step's outcome in the evidence manifest (`captures`).
  - **`protect_files`** on an agent or an agent step (#220, the step's wins): a file list template
    rendered before each turn; `sendToAgent` snapshots exactly those files (`testPaths.snapshot`
    with the paths as patterns) and refuses a turn that changes one, like `edits_tests: false`
    (`protectedRefusedPrompt`, event `tests.refused` with `protected: true`, log `kind:
    protected_refused`, the turn fails after 2 retries), whatever `edits_tests` says.
  - **`test_map: true`** on an agent step (#219): `writeTestMap` writes the code → tests map of the
    agent's checkout to `<run_dir>/test-map.md` before each turn and passes its path as
    `{{ test_map }}`.
  - Agent mode (#219): `suiteEnv` sets `CRAFTORIO_AGENT_MODE=1`, and each run gets
    `CRAFTORIO_TEST_HUMAN_LOG=<log>.human.log`; a runner that knows them (this project's
    `scripts/test.js`) prints one failures-only JSON line, read first by `parseFailures` /
    `parseCounts` (output `human_log`, `file_counts`, failures with `line` and `kind`).
  - software-development and local-hero: `test` (test writer, focused tests) → `suite` → build; a
    failing suite goes back to the test writer (its prompt gets the failures and the log path when
    `previous_step == 'suite'`), 2 rounds, then `test_failed`.
  - **`commit_tests: true`** on a single-agent step (the test writer's `test` step in both
    development workflows and test-batch, #209): after the turn (before the suite, the build and the
    local merge) `commitLeftoverTests` lists the run worktree's local changes (`localChanges` in
    test-paths.js; no worktree = nothing to do). `committed: false` in the answer → a `log` warn
    `kind: tests_uncommitted`. All of them test files (`tests_paths`) → the engine stages and
    commits them (`test: add tests left uncommitted (#<issues>)`, a Conventional Commit, #279), event
    `tests.autocommitted { files, commit }`, a `log` warn `kind: tests_autocommitted`, the output
    gets `committed: true, autocommitted`, `summary.tests_autocommitted`. Other files changed too →
    never committed: the step goes back to its agent once with both lists (`retry`, no new note),
    then, if non-test files are still changed, a gate (Continue / Stop the run); test files left
    after it are committed as above.

- A **test id step** (`type: test_ids`, no agent, no model call, #246; `runTestIdsStep` →
  `packages/engine/engine/test-ids.js`): the static `getByTestId('…')` ids of the E2E step definitions (`steps`,
  default `features/steps`) that the renderer's source (`renderer`, default `src/renderer`) does not
  contain; both are repository-relative templates that render to one folder or several (one per line
  or comma-separated, #588), and the output lists them. Output `{ kind: 'test_ids', status: pass |
  missing | skipped, missing: [{ id, files }], steps, renderer, round, message }`; `skipped` when the
  project has no step definitions. The same rule backs the `missing_test_ids` filter
  (`{{ worktree_dir | missing_test_ids(steps, renderer) }}`, one line per id) and test/e2e-playwright.test.js.
  feature passes its `steps_folders` / `ui_folders` inputs (#588; #80: no default, the
  project's run defaults read them from its files, empty when it has none); the `ui_files(folders)`
  filter keeps the files of a list under the UI folders, so a change there routes to
  `developer_screenshots` and the UI reviewer. #576: in a run with a worktree the filter reads the files
  (`project-pages.js`): a `.php` file counts only when it outputs markup, and a script or stylesheet
  that a page loads counts wherever it is. #80: `./` is the root (the pages, stylesheets and scripts
  anywhere count, the scripts of tests and builds aside); with no folders a page or component counts by its extension; a `renderer` that
  renders empty is the whole repository (step files aside), never `src/renderer`.
  feature runs it as `testid_check` after each develop commit when the scenarios
  were written first (`e2e_scope: scenarios`): missing ids go back to develop at most twice
  (`vars.testid_returns`), then develop's own routes follow.
- A **visual baseline step** (`type: visual_baselines`, no agent, #696; `runVisualBaselinesStep` →
  `packages/engine/engine/visual-baselines.js`): the `toHaveScreenshot` names of the `@issue-<n>`
  scenarios (`issues`, comma- or space-separated; a quoted `…png` in the step text, `<placeholder>`s
  expanded from `Examples`, or the static name of the step definition it matches under `steps`)
  with no `features/__screenshots__/<name>-<platform>.png`. Output `{ kind: 'visual_baselines',
  status: pass | missing | skipped, missing: [{ name, file, feature, scenario, command }], round,
  message }`; the message names each file and its `npm run test:e2e:update -- --grep "@issue-<n>(?![0-9])"`.
  sdlc-test.yaml runs it as `baselines`; no development workflow runs it after develop since #306
  removed this repository's ai-development-local-hero (its `baseline_check` sent a missing baseline
  back to develop at most twice, `vars.baseline_returns`).
- A **check step** (`type: check`, no agent, no model call, #404; `runCheckStep` → `packages/engine/engine/check-step.js`):
  the project's rule checks in the run's checkout, `command` (a template; empty: `npm run check` when the project's
  package.json has a `check` script, else every linter and type checker the project configures and has installed,
  #50, `check-tools.js`; `off`: none) through the suite's `runCommand`, `timeout` optional (default 10m), the log in
  `logs/check-<visit>.log` (a found tool's: `check-<visit>-<tool>.log`, `-base.log` on the base). A found tool that
  fails is compared with the run's base (`suiteBase`, `check-findings.js`): only new findings fail the step, `notes`
  says the rest, what cannot be compared is reported without blocking. `dir` (a template, #63) runs it in another folder,
  for a workflow without a worktree (backlog-refresh's `repository` step); that folder is never swept. `guards`
  (#235; no bundled workflow sets it since #306 removed the AI Development heroes): after the command, each test file of that list
  runs with `node --test`, the run's test workers at a time, log `check-<visit>-guard-<n>.log`; a failing guard
  is a rule finding naming it (`guards_failed`); checks off, no checkout, an environment failure or a simulated
  run run none. The command runs in a mock run too (local and free, like the test id step). Output `{ kind:
  'check', status: pass | fail | skipped, command, findings, message, round }`: `findings` are the command's
  last 40 lines, `skipped` when there is no checkout or no command. A missing command is an environment
  failure (#30): exit code 127 or the shell's own line, and on Windows (exit code 1, a translated text) the
  command's program, or the one its npm script starts, found nowhere (#67, `packages/engine/engine/command-missing.js`).
  feature, fix and refactor (#50) run it as `rule_check` after each develop
  commit (input `check_command`); in feature it is the last agent-less step before the owner's gate or the
  review; the routes into it test `worktree_dir | check_command(...)` (the template filter), so a project
  without a check command never visits it. A failure goes back to develop with the findings at most twice per
  review round (`vars.check_returns`), then to the `check_failed` gate; a pass goes to `docs_check` (#757).
- A **docs check step** (`type: docs_check`, no agent, no model call, #757; `runDocsCheckStep` →
  `packages/engine/engine/expected-files.js`): the paths the run's issues list under `## Expected
  files` (in `inputs.task`: the first backticked path of each item, `(new)` dropped, directories
  with their slash), only the docs among them (under `docs/`, `README.md`, any `*.md`), against the
  run's diff since `base` (a template; the `changedFiles` of affected-tests.js). Output `{ kind:
  'docs_check', status: pass | missing | skipped, expected, touched, declared, missing, message,
  round }`; the message starts with the counts the timeline shows (`docs expected: 2, touched: 0`).
  `pass` when one expected doc is touched (a directory entry: any file under it) or every untouched
  one is in the `left_out` of the step named by `from` (default develop) with a reason (the
  reviewer still judges it); `skipped` without docs to expect or without a checkout. feature and
  the AI Development heroes run it as `docs_check` right after `rule_check` (or in its place
  without a check command): `missing` goes back to develop with the list at most once per review
  round (`vars.docs_returns`, reset when it goes on), then `developer_check` (validated mode) or
  the review.
- A **secret scan step** (`type: secret_scan`, no agent, #49): gitleaks on the run's own commits, which says
  whether it was clean, found something or was not checked, and asks before sending when it was not checked:
  [secret-scan.md](secret-scan.md).
- A **dependency check step** (`type: dependency_check`, no agent, #166): the npm packages the diff adds or
  changes, checked for malicious packages, signatures and heuristics: [dependency-check.md](dependency-check.md).
- A **record docs step** (`type: record_docs`, #702) and a **record release step** (`type: record_release`,
  #304), no agent: the SDLC post-flow's records in the work item's documents: [record-docs.md](record-docs.md).
  #312: a shipped release chains `sdlc-release` once per initiative whose issues it holds, with its `version`
  input (`service/areas/releases.js` chainSdlcRelease, `domains/releases/release-items.js` releaseItems,
  `ChainModel.releaseThens`); `record_release` takes that version first (`version:` of the step), its rule
  unchanged (released only when the release holds the initiative's last issue).
