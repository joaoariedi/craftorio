# Affected tests and session streams

The affected tests, the slow suite and who runs what (#212); the module scope of a run's suite (#175); reading a session stream (#574).

## Affected tests, the slow suite, who runs what (#212)

- **Affected tests**: `packages/engine/engine/affected-tests.js` (no model) builds the import graph from
  `require` / `import` and lists the test files that import, directly or transitively, a file
  changed since the base (merge-base, uncommitted and untracked files included), plus the test
  files changed themselves. A changed file nothing imports (a workflow YAML, a renderer script a
  test reads with `fs`) reaches the test files whose code names its path. A test is also selected
  when a path it reads from disk changes (#695, `packages/engine/engine/test-reads.js`), whatever
  imports the changed file: the first argument of an `fs` read (`readFileSync`, `readdirSync`,
  `existsSync`, …) given as a literal (relative to the repository root), a `path.join` of
  `__dirname` (or a constant built from it) and literals, a template literal or `+` of literal
  constants (`${DIR}/spec.md`), or a constant holding one; a local helper that reads its parameter
  (`const read = (rel) => fs.readFileSync(path.join(ROOT, rel))`) reads what each call passes. A read path
  reaches the file at it and every file under it (a listed folder); a non-literal argument before a
  literal stands for any folders (`path.join(ROOT, dir, 'views')` → `**/views`, so a screen folder
  added under `fronts/plan/views/` selects `apps/desktop/test/view-folders.test.js`). A name the code
  cannot know is a glob: a template with an unknown part names the files it may be
  (`path.join(ROOT, 'workflows', `${name}.yaml`)` → `workflows/*.yaml`, so a changed workflow selects
  `packages/ui-kit/test/run-kit/workflow-inputs-localized-28.test.js`; `i18n/${lang}.json` → the catalogs'
  readers), and an unknown last argument after a literal folder names that folder's files
  (`path.join(ROOT, 'docs', 'agents', f)` → `docs/agents/*`, not its subfolders; a spread, everything
  under it). A read keeps a literal segment: `path.join(ROOT, f)` or a temp folder, an environment
  variable adds nothing. A test that reads a
  folder through a helper makes the read visible in its own code. A test file the change deleted
  is never selected (the runner would fail on the missing file). A shared root
  (`package.json`, a lockfile, `scripts/test.js`) or a project without a JS/TS graph selects the
  whole suite. `node scripts/affected-tests.js --base main` prints the files and why each was
  chosen (`imports packages/engine/domains/roadmap/roadmap.js`); `--files` prints only the paths, for `npm test -- <files>`.
- **Slow tests**: files under `packages/engine/test/slow/` or named `*.slow.test.js` (whole simulated runs) stay
  out of the affected list itself (`slow` lists them), and the slow files the change reaches run in
  every `scope: affected` round with the affected files, before any whole suite (#736): a change to
  the slow test, or to a file it reads (a workflow YAML), runs it; deleting or renaming that file
  counts (the changed files are listed with `--no-renames`, so a rename is its old and its new path).
  The slow files the change does not reach run with the full suite only. Put a test that simulates a
  whole run there, and keep big files split by area so `node --test` runs them in parallel (one
  file's tests run in sequence). See "Whole simulated runs" below.
- **Guards (#736)**: `test/guards.json` lists the repository-wide guard tests (size ratchet, bare
  controls, i18n catalog, layers, test ids, channel schema ratchet, docs checks): tests no changed file
  reaches through the graph but any change can break. Every `scope: affected` selection (and an
  agent's `affected` test request) adds them (reason `repository-wide guard (test/guards.json)`), so a
  scoped round runs them too. Add a guard there (an existing, fast `*.test.js`, one per line, sorted);
  a project without the file has no guards. #235: the AI Development workflows' `rule_check` runs
  the same list before the review (`guards: test/guards.json`, `check-step.js`), so a broken guard goes
  back to develop without a suite round; keep the whole list under a minute (no `slow/` file).
- **Pre-existing against the last green base (#736)**: a failure red on the run and on the current base
  is pre-existing only when it fails on the base's last green commit too (the base health's
  `lastGreen`, checked out as `<worktreesDir>/<run_id>-green`, log `suite-<round>-last-green.log`,
  output `last_green_check`); green there, it is the run's failure and goes back to the developer, so
  one red merge never lets the next ones through. No last green commit (a new project, a simulation),
  the current base's own commit, or a check that cannot run: the current base decides (#211, #527).
- **Who runs what**: the suite step with `scope: affected` (software-development and the local
  hero) runs the affected files every round, and they are the run's gate (#521): green, the round
  passes with no whole suite after it. The files that failed in a round join the next rounds' set.
  The whole suite runs in a run only when the selection is `all`: a shared root changed, the
  selection lists more than half of the project's test files (`total`, the non-slow test files;
  `MOST_OF_SUITE` in run/affected-round.js), it lists none while a changed file is code (not docs or
  images: the graph missed it, e.g. a file read only by a `.vue` or another language), or it cannot be
  computed; `selection.why` says which.
  After a whole suite, the next rounds select the files affected by the changes since its commit
  (slow ones included) plus the files that failed (#553). A whole suite that timed out or failed
  outside a known file does not count. Every test still runs at release (release.yaml's `unit`)
  and every night on main (`.github/workflows/unit-nightly.yml`, which opens or updates the
  "Nightly unit suite failed on main" issue when it fails). A selection too long for the command line
  (#400) reaches `scripts/test.js` as a list file named by `CRAFTORIO_TEST_FILES` (one path per
  line) and still runs filtered (`scope: files`, no suite slot); a runner that cannot read the list
  (its npm script is not `node <file>` naming the variable) runs the whole suite, and the message
  says why; a runner whose own counts show it ignored the list (files outside it, or as many tests
  as the run's whole suite) is reported as a whole run (`list_ignored`). Without `scope` (test-batch, E2E release) a suite step runs the whole suite.
- **Whole by default** (#571, owner 2026-12-10): `suite_scope` defaults to `full` (feature, fix, refactor,
  chore), the merging round included. `module`/`affected` are turned on only by a saved setting (Project
  settings › Workflow parameters for feature and fix, or `kinds.<kind>.suite_scope` in `.craftorio/project.yaml`
  for feature, fix, chore and refactor (`kindOfFile` resolves their files); this repository keeps `module`), never by a `modules.json` found. Safe only with modules that have contracts and a map
  kept in sync by a check. A selected round says "The selected tests (37 of the 686 test files) passed".
- **`scope: module`** (#175, step 3 of #172; this repository's setting through the `suite_scope` input):
  with the engine's module map (`packages/engine/modules.json`, `{ modules: { <name>: { layer, paths } } }`,
  paths relative to `packages/engine`; #520: generated from the layer rule by `node scripts/layers.js
  --write-map`, `npm run check` keeps it in sync; #528: every engine source file is in a module, each
  domain folder its own unless `MODULE_PATHS` of `scripts/layers.js` groups it, and `npm run check`'s
  `module-map` rule names a file left out with the module to add it to),
  each round runs the test files owned by each changed module
  (`packages/engine/test/<module>/`, reason `module backlog`) and by the modules whose source files
  require one of its files directly (`consumer of backlog: po`; never the consumers' consumers; a direct
  consumer in no module adds the tests that import it, `imports <file>, in no module, which requires …`), the
  changed test files (`changed`), the tests that read a changed path (#695) and the guards, plus the
  tests outside `packages/engine` by the import graph, as `scope: affected`. Base modules (`shared`,
  `platform`, `workspace`) follow the same rule. No whole suite follows (nor `whole_command`): the
  whole suite runs at release (release.yaml's `unit` step), in a run whose `suite_scope` is `full`,
  and at the Night watch's end as a base check (trigger `night`, `afterNightEnded` in
  `packages/engine/service/areas/base-health.js`; only with Settings › Execution › Base check on, and
  skipped when nothing a test reads merged since the last green check): a red check names the runs
  whose local merge is a commit since the last green one (`mergedSince`), in its issue and notice.
  Never fewer than asked: a shared root (the map included) selects the whole suite; a project without
  the map, or a changed engine source file in no module, selects as `scope: affected` for the whole
  change (its whole round included). `node scripts/affected-tests.js --scope module` prints it.
  With the module hashes (#178, `packages/contract/module-contracts.json`, read on the merge base
  and on disk): a changed module whose hash did not change runs only the `contract.test.js` of its
  consumers (`contract of backlog: consumer po`); a changed hash, or none on the base, runs the
  consumers' whole tests as above. Either way a changed module adds the `contract.test.js` of the
  modules it consumes (`contract of backlog: consumes workspace`). How to write a contract test: `module-contracts.md`.
  #244 (step 6 of phase 2 of #172): the front's modules (`fronts/modules.json`) join the same rule
  (`frontModuleSelection`): a changed file of a front module (not a test, helper, fixture or i18n
  catalog) runs every test under its module's `tests` folder, page tests included (`module a/two`);
  its direct consumers (a module whose source requires one of its files, or uses one of its `globals`
  as a page global without declaring it) run only `<tests>/contract.test.js` when its public globals
  are the same on the merge base (`entry_hash`, or the `globals` list without an entry;
  `contract of base/run-kit: consumer build/run`), else their whole tests (`consumer of
  base/design-kit: build/run (its public globals changed)`); one level up only. The tests importing
  the file directly or reading it from disk run too; the page tests the harness reaches do not. Such a
  file is no seed of the import graph, also when the engine's map owns it (`packages/shared`: its
  engine consumers by #175, no transitive reach). A changed `fronts/modules.json` whose only changes
  are the generated `entry_hash`/`globals`/`channels` is told by the modules' files; any other change
  of the map, a front file in no module and an untold catalog stay seeds (today's selection). Channel
  schemas (#247) and catalog keys (#243) add their screens' and namespaces' tests in both scopes.
  Inside `scripts/test.js` no test file is on a child's command line (#597): the whole suite, a
  selection in its arguments, a `CRAFTORIO_TEST_FILES` list and `--workspace` alike, each time-budget
  group's files, concurrency, timeout and reporters go to a JSON file in its temp folder, and the
  group's child (`node scripts/test.js --child <file>`) starts them with node:test's `run()`, so the
  32,767-character limit of a Windows command line no longer bounds the number of test files.
  Agents never run suites in their turn: they end a turn with a ```` ```run-tests ```` block (one
  test file per line, or `affected`), the engine runs them like the suite step (log
  `logs/tests-<step>-<n>.log`) and resumes the agent with a summary only (counts, each failure's
  test, file and first 3 lines, the log's path), at most 3 times per turn. One focused test file
  inside a turn stays allowed, with a timeout.
- **One whole suite at a time per machine** (#455): the per-test budgets (#402) were measured
  with one suite on the machine, so a whole-suite round (not a focused list of files, not the
  simulated suite) takes the machine-wide `suite` slot (`packages/engine/engine/machine-slot.js`,
  `<os tmp>/craftorio/locks/suite.slot`) before its command, and frees it when the
  command ends, however it ends. An agent's own whole `npm test` (agent mode, no file list) takes
  the same slot (agents get `CRAFTORIO_LOCKS_DIR` set to that folder); the suite step's child
  inherits it through `CRAFTORIO_SUITE_SLOT`. While another run holds it, the round waits in line
  (#645, [machine-slot.md](../engine/machine-slot.md)) and the run logs its place (`kind: suite_slot`); the wait is
  not counted in the round's timeout or duration. A holder whose process is gone, or a hold older
  than `SUITE_MAX_HOLD_MS` (the largest suite timeout plus a margin), is taken over. The base
  check (#405) takes the same slot for its whole suite (#527) and waits for it the same way.
- **Agent mode** (#219): `npm test` detects an agent (`isAgentMode` in
  `packages/engine/engine/agent-test-report.js`: `CRAFTORIO_AGENT_MODE=1/0` wins, then CI or a terminal stays
  human, then `CRAFTORIO_SIMULATION_ONLY` or an agent CLI's variable) and prints one failures-only
  JSON line (`scripts/test-reporter-agent.js`: counts, per failure the test, file, line, 3 lines of
  error, expected/actual; `kind: file` for a file that could not run; per-file counts on focused
  runs) plus the full flow's result; the spec report goes to `CRAFTORIO_TEST_HUMAN_LOG` (default
  `.test-output/human.log`). The suite step and test requests set both variables and read the JSON
  first (`parseFailures`, `parseCounts`), the human report next to the log (`<log>.human.log`).
- **Code → tests map** (#219): `docs/agents/test-map.md` (derived, gitignored, `npm run docs`)
  lists for every source file its direct tests, then those reaching it through other files (the
  affected-tests graph, `testMap`). A step with `test_map: true` gets the same map of its checkout
  as `{{ test_map }}` (`<run_dir>/test-map.md`).
- **Tests first** (AI Development, local hero, #220): the test writer writes acceptance tests before
  the code; the suite step `red_check` (`files` + `expect: red`) runs them once; the developer has
  `protect_files` on them. There the rule of #47 reads: **the developer never edits the acceptance
  tests written before it, and may add internal tests**. Every other workflow keeps "the developer
  never writes tests" (`edits_tests: false`).
- **Mock runs in tests**: a test that runs the mock provider sets `CRAFTORIO_MOCK_DELAY_SCALE`
  (0.05 or less) and waits on events (`workflow.finished`, `approval.requested`), not on timers.

## Reading a session stream (#574)

A script that counts what agents did reads each run with `readRunRecord(runDir)` (storage/files.md, "Old
runs"), so an older run shape is upgraded first (#350), and walks its `events`: `session.opened`
gives the session's `agent` and `cwd`, and each `session.stream` event whose `item.kind` is
`tool_call` is one tool call, `item.name` (`Read`, `Edit`, `Write`, `Bash`, ...) with its
`item.input` (`file_path`, `command`). Paths are absolute in the session's worktree, with either
slash: make them relative to `cwd`. `sessions/<id>.jsonl` holds the same events per session; read
`events.jsonl` so the upgrade applies. `scripts/docs-usage.js` does this (`npm run docs:usage`);
its tests build fixture run folders (`test/docs-usage.test.js`).

## Measuring the front's selection (#248)

`node scripts/front-module-metrics.js` reads files only (no model call) and measures phase 2 of #172, as
`scripts/module-metrics.js` does for the engine (#180); run it before a step and after, and post both.

- `node scripts/front-module-metrics.js [--json]`: the module graph of `fronts/modules.json`: modules (and
  the screen ones), uses between modules (requires + page globals, one per pair of files), uses against the
  layers and the cycles. Since #558 the page globals come from the layers rule's scanner
  (`scripts/source-scan.js` `globalReads`, through `scripts/front-modules.js` `globalEdges`, the edges of
  `scripts/dep-map.js` `globalUseEdges`): a call, a member read or a `typeof` guard of a global another
  module defines is a use; a parameter, a declared or destructured name, a property, an object key, a
  string or a comment is not. A use against the layers is one the rule refuses (`frontAllowed`: a higher
  layer, or another module of the same layer but 0), so the script, `node scripts/dep-map.js --modules`
  and `npm run check` count the same uses.
- `node scripts/front-module-metrics.js --runs <dir> --since <date> [--until <date>] [--json]`: `<dir>` is the
  workspace (it holds `runs/<id>/events.jsonl`) or the runs folder. A **UI round** is one finished `suite`
  step whose `selection.changed` holds a front file (`fronts/`, `packages/ui-kit/`, `packages/shared/`,
  `packages/contract/`, `apps/*/renderer/`). Per round: the test files selected (`selection.files`) and the
  suite time (the step's `duration_ms`); then their medians, and the share of the selected test files by the
  area of the changed file that pulled them in (`selection.reasons`: engine, shared, catalogs, kit, screens,
  page). A round that selected the whole suite lists no file: it counts as `wholeSuite`, out of the file median.
- The study of #248 (86 UI rounds, 2026-11-25 to 2026-12-02): median 884 test files and 469 s per round; the
  run of the script on that period must stay within 10% of it. A failure the nightly suite finds that a green
  run missed is counted with `node scripts/module-metrics.js --runs <workspace>` (`escapedFailures`).

The E2E side is one map with the modules: a screen module of `fronts/modules.json` is a screen suite of
`e2e-suites.json`, so its `files` and its suites' `sources` must select each other. `npm run check` (rule
`screen-modules`, `scripts/e2e-screens.js`) fails on a module file no `sources` of its suites matches, a suite
with no file of its module in its `sources`, and a suite no module names (`shell/exploratory` apart);
`moduleSuites(root, files)` gives the suites of the module that holds each file.
