---
name: e2e-test-writer-csharp
description: Writes end-to-end BDD scenarios (Given/When/Then) for C#/.NET projects with the framework the project already uses (Reqnroll, SpecFlow, LightBDD); a project with no E2E suite gets none (nothing installed). Development runs write them and check that they parse (pending, run at release); the E2E release workflow runs the whole suite and reports each result.
uses: [e2e-scenarios, long-commands]
summary: "E2E/BDD framework detection, feature folder, the parse check of a development run and the release run's commands"
used_by: "test writer, E2E runner"
---

# E2E scenarios: C# / .NET

**Test workers (#367)**: a run gets `CRAFTORIO_TEST_WORKERS` (and `CRAFTORIO_E2E_WORKERS`) in its
environment, the workers this machine gives each run so parallel runs do not overload it. Read it
from the variables line of the command guide (`CRAFTORIO_TEST_WORKERS=<n>`) and pass the number to the runner you call: `dotnet test -- RunConfiguration.MaxCpuCount=<n>`.
Unset: leave the runner's default.

## Framework and commands (never switch frameworks)

| Signal in the repository | Framework | Feature folder | Release run (one file, or by tag) |
|---|---|---|---|
| `Reqnroll` package reference | Reqnroll | `Features/` of the test project | `dotnet test <project> --filter "Category=issue-<n>"` |
| `SpecFlow` package reference | SpecFlow (keep it, do not migrate) | `Features/` | `dotnet test <project> --filter "Category=issue-<n>"` |
| `LightBDD` package reference | LightBDD | the test project's feature classes | `dotnet test <project> --filter "<FeatureClass>"` |

- **Development run**: write the scenarios and check that they parse, never run them (no app,
  no browser): `dotnet build <E2E project>` (the feature files generate code); check that every step phrase of the new scenarios has a binding. Each is reported `pending`; the E2E release workflow runs the suite.
- **No E2E suite in the project** (none of the frameworks above, #577): add no package nor test
  project and write no scenarios. Say so in `e2e_note` ("no E2E suite: none written"); each
  criterion is `skipped` with that reason. Adding a framework is the owner's choice (an issue of its
  own), never a side effect of a test.
- Browsers: `pwsh bin/<config>/<tfm>/playwright.ps1 install chromium` only when the project uses
  Playwright; when it fails, the UI scenarios are `skipped` (environment).
- `dotnet test` with `--nologo` and a logger the output can be read from (`--logger "console;verbosity=normal"`).

## Idioms

- Tag each scenario with its issue (`@issue-143`, a Category for `--filter`).
- The screen's feature file: the one in the E2E project's `Features/` folder that covers the screen
  the issue changes (its suite's `folder` in `e2e-suites.json` when the project has one). Extend the
  existing scenario that walks the path: append a `Then`/`And` step with an existing binding and add
  the `@issue-<n>` tag next to its tags; a new scenario only for a new path, never a file per issue.
- Step state through context injection (a class in the step constructor), never static fields.
- The app or server starts in a `[BeforeTestRun]` hook (or `WebApplicationFactory`) and stops in
  `[AfterTestRun]`, on failure too.
- Screenshots: `await page.ScreenshotAsync(new() { Path = ... })` into `evidence_dir` with the
  e2e-scenarios naming.
