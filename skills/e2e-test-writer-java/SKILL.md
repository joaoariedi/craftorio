---
name: e2e-test-writer-java
description: Writes end-to-end BDD scenarios (Given/When/Then) for Java/Kotlin projects with the framework the project already uses (Cucumber-JVM, JBehave, Serenity BDD); a project with no E2E suite gets none (nothing installed). Development runs write them and check that they parse (pending, run at release); the E2E release workflow runs the whole suite and reports each result.
uses: [e2e-scenarios, long-commands]
summary: "E2E/BDD framework detection, feature folder, the parse check of a development run and the release run's commands"
used_by: "test writer, E2E runner"
---

# E2E scenarios: Java / Kotlin

**Test workers (#367)**: a run gets `CRAFTORIO_TEST_WORKERS` (and `CRAFTORIO_E2E_WORKERS`) in its
environment, the workers this machine gives each run so parallel runs do not overload it. Read it
from the variables line of the command guide (`CRAFTORIO_TEST_WORKERS=<n>`) and pass the number to the runner you call: Maven `-DforkCount=<n>`, Gradle `--max-workers=<n>`.
Unset: leave the runner's default.

## Framework and commands (never switch frameworks)

| Signal in the repository | Framework | Feature folder | Release run (one file, or by tag) |
|---|---|---|---|
| `io.cucumber` dependencies | Cucumber-JVM | `src/test/resources/features/` | Maven `mvn -q test -Dcucumber.filter.tags="@issue-<n>"` · Gradle `./gradlew test -Dcucumber.filter.tags="@issue-<n>"` |
| `net.serenity-bdd` dependencies | Serenity BDD (Cucumber) | `src/test/resources/features/` | `mvn -q verify -Dcucumber.filter.tags="@issue-<n>"` |
| `org.jbehave` dependencies | JBehave | `src/test/resources/stories/` | the project's story runner with the issue's meta filter |

- **Development run**: write the scenarios and check that they parse, never run them (no app,
  no browser): Cucumber-JVM `mvn -q test -Dcucumber.execution.dry-run=true -Dcucumber.filter.tags="@issue-<n>"` (Gradle: the same system properties). Each is reported `pending`; the E2E release workflow runs the suite.
- **No E2E suite in the project** (none of the frameworks above, #577): add no dependency and
  write no scenarios. Say so in `e2e_note` ("no E2E suite: none written"); each criterion is
  `skipped` with that reason. Adding a framework is the owner's choice (an issue of its own), never a side effect of
  a test.
- Use the wrapper when present (`./mvnw`, `./gradlew`), batch mode (`-B`) for Maven.
- When no browser can run, the UI scenarios are `skipped` (environment).

## Idioms

- Tag each scenario with its issue (`@issue-143`).
- The screen's feature file: the one in `src/test/resources/features/` that covers the screen the
  issue changes (its suite's `folder` in `e2e-suites.json` when the project has one). Extend the
  existing scenario that walks the path: append a `Then`/`And` step bound by an existing step method
  and add the `@issue-<n>` tag next to its tags; a new scenario only for a new path, never a file
  per issue.
- Step state in a per-scenario object (Cucumber's dependency injection, e.g. PicoContainer), never
  static fields.
- The app or server starts in a `@BeforeAll` hook (or Spring's `@CucumberContextConfiguration`)
  and stops in `@AfterAll`, on failure too.
- Screenshots: `page.screenshot(new Page.ScreenshotOptions().setPath(...))` into `evidence_dir`
  with the e2e-scenarios naming.
