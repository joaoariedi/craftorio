---
order: 255.5
---

<!-- section:workflows -->
## Test (`workflows/test.yaml`)

Code & Build (#283), the default workflow of a `test` issue (missing coverage, the E2E epic #271). It
writes tests only, in its own worktree of the local base: the test writer reads the gaps the issue
names (files, screens, scenarios; coverage when the project has it) and writes the missing tests on
the branch `test-<run_id>`. It carries `edits_code: false`: a turn that changes a file outside
`tests_paths` or the tests' support files (E2E hooks under `features/support/`, visual baselines,
`e2e-suites.json`) is sent back (at most twice, then the step fails); `package.json` and lockfiles
count as production code. A test that fails because of a real bug is not fixed: `file_fix_issue`
files one `fix` issue per bug and the test writer drops that test. Then the orchestrator runs exactly
the new unit test files on the current code (`green`, `expect: green`) and three more times, alone
(`stable`, `runs: 3`); the new `.feature` files (`e2e_files`, `e2e_tests: write`) run three times
with their own command (`stable_e2e`, input `e2e_command`, default `npm run test:e2e`). A file that
passes in one run and fails in another (or only passes when rerun alone) is flaky and goes back to
the test writer, fixed or dropped (at most `max_rounds`, then a human gate). An answer that lists no
test file goes back once, then fails. Green and stable: the project's whole suite runs once with the new
tests (`suite`, #578), and only its pass merges the branch into the local base. A failure goes back to
the test writer; when no test ran (a project with scenarios only), you decide. It never pushes, tags or
publishes.
