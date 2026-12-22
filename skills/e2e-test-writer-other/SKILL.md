---
name: e2e-test-writer-other
description: Writes end-to-end BDD scenarios (Given/When/Then) for a project in a language no other skill covers (a plain HTML site, a language with no marker file) with the E2E suite the project already has; a project with no E2E suite gets none (nothing installed). Development runs write them and check that they parse (pending, run at release).
uses: [e2e-scenarios, long-commands]
summary: "The project's own E2E suite first; no framework installed; the parse check of a development run"
used_by: "test writer, E2E runner"
---

# E2E scenarios: another language (#577)

The project's language has no skill of its own (`language: other`). It is not JavaScript: never
assume npm, Playwright or Cucumber.js, and never add them.

**Test workers (#367)**: a run gets `CRAFTORIO_TEST_WORKERS` (and `CRAFTORIO_E2E_WORKERS`) in its
environment. Read it from the variables line of the command guide (`CRAFTORIO_TEST_WORKERS=<n>`) and
pass it to the runner when it takes a worker count. Unset: leave the runner's default.

## The project's E2E suite (never switch frameworks)

- Find it: feature files (`*.feature`), an E2E folder (`e2e/`, `tests/e2e/`, `features/`,
  `cypress/`), its command in the project's instructions, a `Makefile` target (`make e2e`) or the CI
  configuration. Write the scenarios where that suite keeps them, with its tags (`@issue-<n>`).
- The screen's feature file: the one that covers the screen the issue changes (its suite's `folder`
  in `e2e-suites.json` when the project has one). Extend the existing scenario that walks the path
  with a step matched by an existing step definition and the issue's tag; a new scenario only for a
  new path, never a file per issue.
- **Development run**: write the scenarios and check that they parse with the suite's own dry run
  (or read them against the step definitions when it has none, and say so in `e2e_note`); never
  start the app or a browser. Each is reported `pending`; the E2E release workflow runs the suite.
- **No E2E suite in the project**: install nothing and write no scenarios. Say so in `e2e_note`
  ("no E2E suite: none written"); each criterion is `skipped` with that reason. Adding a framework is
  the owner's choice (an issue of its own), never a side effect of a test.
- Always headless and non-interactive; when no browser can run, the UI scenarios are `skipped`
  (environment).
