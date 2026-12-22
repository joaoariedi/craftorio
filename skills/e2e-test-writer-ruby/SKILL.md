---
name: e2e-test-writer-ruby
description: Writes end-to-end BDD scenarios (Given/When/Then) for Ruby projects with the framework the project already uses (Cucumber, RSpec system specs with Capybara, Rails system tests); a project with no E2E suite gets none (nothing installed). Development runs write them and check that they parse (pending, run at release); the E2E release workflow runs the whole suite and reports each result.
uses: [e2e-scenarios, long-commands]
summary: "E2E/BDD framework detection, feature folder, the parse check of a development run and the release run's commands"
used_by: "test writer, E2E runner"
---

# E2E scenarios: Ruby (#577)

**Test workers (#367)**: a run gets `CRAFTORIO_TEST_WORKERS` (and `CRAFTORIO_E2E_WORKERS`) in its
environment. Read it from the variables line of the command guide (`CRAFTORIO_TEST_WORKERS=<n>`) and
pass it to the runner when it takes a worker count. Unset: leave the runner's default.

## Framework and commands (never switch frameworks)

| Signal in the repository | Framework | Feature folder | Release run (by tag) |
|---|---|---|---|
| `cucumber` / `cucumber-rails` in the `Gemfile` | Cucumber | `features/` | `bundle exec cucumber --tags @issue-<n>` |
| `capybara` with `spec/system/` or `spec/features/` | RSpec + Capybara | `spec/system/` | `bundle exec rspec spec/system --tag issue_<n>` |
| Rails `test/system/` | Rails system tests | `test/system/` | `bundle exec rails test:system` |

- **Development run**: write the scenarios and check that they parse, never run them (no app, no
  browser): Cucumber `bundle exec cucumber --dry-run --tags @issue-<n>` · RSpec `bundle exec rspec spec/system --dry-run --tag issue_<n>`.
  Each is reported `pending`; the E2E release workflow runs the suite.
- **No E2E suite in the project** (none of the frameworks above): add no gem and write no scenarios.
  Say so in `e2e_note` ("no E2E suite: none written"); each criterion is `skipped` with that reason.
  Adding a framework is the owner's choice (an issue of its own), never a side effect of a test.
- `bundle install` when the gems are missing; always headless (the project's headless driver).

## Idioms

- Tag each scenario with its issue (`@issue-<n>` / `issue_<n>: true`).
- The screen's feature file (or system spec): the one that covers the screen the issue changes (its
  suite's `folder` in `e2e-suites.json` when the project has one). Extend the existing scenario that
  walks the path with a step matched by an existing step definition and the issue's tag; a new
  scenario only for a new path, never a file per issue.
- Capybara: find by role, label or text (`click_button`, `fill_in`), never by CSS layout.
