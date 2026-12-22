---
name: e2e-test-writer-js
description: Writes end-to-end BDD scenarios (Given/When/Then) for JavaScript/TypeScript projects with the E2E framework the project already uses (Cucumber.js, Playwright, playwright-bdd, Cypress + cucumber preprocessor); a project with no E2E suite gets none (nothing installed). In a development run it checks that they parse and reports them as pending; the E2E release workflow runs the whole suite.
uses: [e2e-scenarios, long-commands]
summary: "E2E/BDD framework detection, feature folder, the parse check of a development run and the release run's commands"
used_by: "test writer, E2E runner"
---

# E2E scenarios: JavaScript / TypeScript

**Test workers (#367)**: a run gets `CRAFTORIO_TEST_WORKERS` (and `CRAFTORIO_E2E_WORKERS`) in its
environment, the workers this machine gives each run so parallel runs do not overload it. Read it
from the variables line of the command guide (`CRAFTORIO_TEST_WORKERS=<n>`) and pass the number to the runner you call: Playwright `--workers=<n>` (unless the project's playwright config already reads CRAFTORIO_E2E_WORKERS).
Unset: leave the runner's default.

## Framework and commands (never switch frameworks)

| Signal in the repository | Framework | Feature folder | Development run: check they parse | Release run: one feature file |
|---|---|---|---|---|
| `playwright-bdd` in devDependencies | playwright-bdd | `features/` (its config's `features`) | `npx bddgen` then `npx playwright test --list --grep "@issue-<n>"` | `npx bddgen && npx playwright test <generated spec of the file>` |
| `@cucumber/cucumber` in devDependencies | Cucumber.js (+ Playwright if present) | `features/` (`cucumber.js` config) | `npx cucumber-js --dry-run --tags "@issue-<n>"` | `npx cucumber-js <file>.feature` |
| `@badeball/cypress-cucumber-preprocessor` | Cypress + Cucumber | `cypress/e2e/` | read the feature against the step definitions (no dry run); say so in `e2e_note` | `npx cypress run --spec <file>.feature` |

- **No E2E suite in the project** (none of the frameworks above, #577): add no devDependency and
  write no scenarios. Say so in `e2e_note` ("no E2E suite: none written"); each criterion is
  `skipped` with that reason. Adding a framework is the owner's choice (an issue of its own), never
  a side effect of a test.
- An Electron app (#222): playwright-bdd with Playwright's `_electron`. Reuse the project's launch
  fixture and its existing steps before writing new ones. With an `e2e-suites.json`, the screen's
  feature files sit in its suite's `folder` (scenarios tagged `@screen-<suite>`): extend the
  scenario that already walks the path, every scenario tagged `@issue-<n>`, a critical journey also
  `@smoke`. Steps assert through `getByRole`, and `getByTestId` where the project uses test ids; a
  control a step needs without a role gets one in the renderer, or a `data-testid` when the project
  uses them (ask for it in `e2e_note` when the renderer is not yours). Visual
  baselines (`toHaveScreenshot`) only on purpose, for a key screen; never rewrite one to make a
  scenario pass.
- **Development run** (the test step of software-development / -local-hero): write the scenarios
  and check that they parse with the command of the table; never start Electron, the app or a
  browser for them, and never install browsers. Each is reported `pending` (run at release).
- **Release run** (e2e-release): the orchestrator runs the whole suite itself (a suite step, no
  agent); you are called only for a red scenario, with its log, the JSON results and its trace.
  When asked to run feature files yourself, run them one at a time, within the time budget the
  prompt gives. Browsers: `npx playwright install chromium` only when the project uses
  Playwright and no browser is installed; when it fails, the UI scenarios are `skipped`
  (environment). A screenshot command may wait for the machine's screenshot slot: one Electron
  screenshot at a time across all runs.
- Always non-interactive and headless (`CI=true`, never `--ui`, `--headed` or `cypress open`).
- Dependencies are ready: the engine links `node_modules` from the shared cache. Never run
  `npm ci` and never delete `node_modules` (it would empty the cache for every run).

## Idioms

- Tag each scenario with its issue (`@issue-143`) so the run's scenarios can be found and run alone.
- Add a check to an existing scenario: append a `Then`/`And` step (reusing a step definition of
  `features/steps/` that says the same thing) and add the issue's tag next to its tags
  (`@screen-roadmap @issue-2 @issue-143`); a new scenario only for a new path, in the screen's
  feature file, never a feature file named after the issue.
- Playwright locators by role and label (`getByRole`, `getByLabel`), web-first assertions
  (`await expect(locator).toBeVisible()`), never fixed sleeps.
- Screenshots (release run): `await page.screenshot({ path })` (or the Electron window's
  `capturePage()`) into `evidence_dir` with the e2e-scenarios naming.
- Close the browser / app in an `After` hook (`AfterAll` for a shared app), on failure too.
- A name a step chooses from a list (a workflow, a screen): one the app offers today, never a
  retired alias (the step times out); the project's instructions list them when it has such a rule.
