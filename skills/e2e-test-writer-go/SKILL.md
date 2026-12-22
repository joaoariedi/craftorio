---
name: e2e-test-writer-go
description: Writes end-to-end BDD scenarios (Given/When/Then) for Go projects with the framework the project already uses (Godog, Ginkgo); a project with no E2E suite gets none (nothing installed). Development runs write them and check that they parse (pending, run at release); the E2E release workflow runs the whole suite and reports each result.
uses: [e2e-scenarios, long-commands]
summary: "E2E/BDD framework detection, feature folder, the parse check of a development run and the release run's commands"
used_by: "test writer, E2E runner"
---

# E2E scenarios: Go

**Test workers (#367)**: a run gets `CRAFTORIO_TEST_WORKERS` (and `CRAFTORIO_E2E_WORKERS`) in its
environment, the workers this machine gives each run so parallel runs do not overload it. Read it
from the variables line of the command guide (`CRAFTORIO_TEST_WORKERS=<n>`) and pass the number to the runner you call: `go test -p <n>`.
Unset: leave the runner's default.

## Framework and commands (never switch frameworks)

| Signal in the repository | Framework | Feature folder | Release run (one file, or by tag) |
|---|---|---|---|
| `github.com/cucumber/godog` in `go.mod` | Godog | `features/` | `go test ./... -run TestFeatures -godog.tags=@issue-<n>` (or the suite's `Options.Tags`) |
| `github.com/onsi/ginkgo` in `go.mod` | Ginkgo (Describe/When/It as Given/When/Then) | `e2e/` | `ginkgo --label-filter=issue-<n> ./e2e` |

- **Development run**: write the scenarios and check that they parse, never run them (no app,
  no browser): `go vet ./...` with the project's E2E build tag (e.g. `-tags e2e`): the steps compile; check that every step phrase of the new scenarios has a definition. Each is reported `pending`; the E2E release workflow runs the suite.
- **No E2E suite in the project** (no Godog nor another framework above, #577): install nothing and
  write no scenarios. Say so in `e2e_note` ("no E2E suite: none written"); each criterion is `skipped`
  with that reason. Adding a framework is the owner's choice (an issue of its own), never a side effect
  of a test.
- A web UI: `chromedp` if the project has it, else `playwright-go`; when no browser can run, the UI
  scenarios are `skipped` (environment).
- Build tags: keep E2E tests behind the project's tag (e.g. `//go:build e2e`) when it has one, and
  run them with `-tags e2e`.

## Idioms

- Tag each scenario with its issue (`@issue-143`).
- The screen's feature file: the one in `features/` that covers the screen the issue changes (its
  suite's `folder` in `e2e-suites.json` when the project has one). Extend the existing scenario
  that walks the path: append a `Then`/`And` step matched by an existing step (`ctx.Step`) and add
  the `@issue-<n>` tag next to its tags; a new scenario only for a new path, never a file per issue.
- Step state in a per-scenario struct registered in `ScenarioInitializer`, never package globals.
- Servers start in `BeforeSuite`/`httptest.NewServer` and stop in `AfterSuite`, on failure too.
- Screenshots: `chromedp.FullScreenshot` / `page.Screenshot` into `evidence_dir` with the
  e2e-scenarios naming.
