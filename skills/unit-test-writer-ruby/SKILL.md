---
name: unit-test-writer-ruby
description: Writes, updates and runs unit tests for Ruby with the framework the project already uses (RSpec, Minitest), through Bundler. Use to add tests for a change or run the suite of a Ruby project.
uses: [testing-principles, long-commands]
summary: "Framework detection, commands, idioms per language"
used_by: "test writer"
---

# Unit tests: Ruby (#577)

**Test workers (#367)**: a run gets `CRAFTORIO_TEST_WORKERS` in its environment. Read it from the
variables line of the command guide (`CRAFTORIO_TEST_WORKERS=<n>`) and pass it to the runner you call:
`parallel_tests -n <n>` or Rails' `PARALLEL_WORKERS=<n>` (only when the project uses them).
Unset: leave the runner's default.

## Framework and commands (never switch frameworks)

| Signal in the repository | Framework | Whole suite | One test |
|---|---|---|---|
| `rspec` in the `Gemfile`, a `spec/` folder | RSpec | `bundle exec rspec` | `bundle exec rspec spec/x_spec.rb:42` |
| `minitest` / a `test/` folder, a `Rakefile` test task | Minitest | `bundle exec rake test` | `bundle exec ruby -Itest test/x_test.rb -n test_name` |
| Rails | Rails' runner | `bundle exec rails test` | `bundle exec rails test test/x_test.rb:42` |

- Dependencies: `bundle install` when the gems are missing (a fresh worktree). Never `bundle add` a test
  framework the project does not have: no runner, say so in `test_notes` and write none (the owner
  decides).
- Run only the tests you write (a file and line); the whole suite is the orchestrator's when the
  workflow has a suite step (testing-principles: time budget). Pass the Bash tool's `timeout` on
  every test command, never the default 120 s (long-commands).

## Idioms

- RSpec: `describe` / `context` / `it`, `let` over instance variables, `expect(...).to`; shared
  examples only where the project has them. Minitest: `assert_equal expected, actual`.
- Doubles with the project's tool (`instance_double`, Mocha); no real network (WebMock / VCR when the
  project has them).
- Factories with the project's tool (FactoryBot, fixtures); time with `travel_to` / Timecop, never
  sleeps.
