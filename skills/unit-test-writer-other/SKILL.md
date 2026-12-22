---
name: unit-test-writer-other
description: Writes, updates and runs unit tests for a project in a language no other skill covers (a plain HTML site, a shell or Lua project, a language with no marker file) with the test runner the project already has. Never installs a framework. Use when the language input is other.
uses: [testing-principles, long-commands]
summary: "The project's own test command first; no runner installed; what to do when there is none"
used_by: "test writer"
---

# Unit tests: another language (#577)

The project's language has no skill of its own (`language: other`). It is not JavaScript: never
assume npm, Jest or a `package.json`, and never add one.

**Test workers (#367)**: a run gets `CRAFTORIO_TEST_WORKERS` in its environment. Read it from the
variables line of the command guide (`CRAFTORIO_TEST_WORKERS=<n>`) and pass it to the runner when the
runner takes a worker count. Unset: leave the runner's default.

## Find the project's test command

In this order, the first that names one:
1. The command guide of your prompt and the project's instructions (`AGENTS.md`, `CLAUDE.md`,
   `CONTRIBUTING.md`, the README's "Tests" section).
2. A `Makefile` target (`make test`, `make check`), a `justfile`, a `Taskfile.yml`, a script in
   `scripts/` or `bin/` named after tests.
3. The CI configuration (`.github/workflows/*.yml`, `.gitlab-ci.yml`): the step that runs the tests.

Run that command, focused on what you change when the runner takes a filter.

## No test runner in the project

Install nothing and write no test framework. Say so in your output (`test_notes`: "no test runner:
none written"), list what you checked by hand, and leave the choice of a runner to the owner (an issue
of its own). A static site's links, HTML or assets may still be checked with a tool the project
already has.

## Running the tests: timeouts and turns

- Pass the Bash tool's `timeout` on **every** test or build command (e.g. `timeout: 300000` for one
  focused file), never the default 120 s (long-commands). Never start a test command in the
  background and wait for its log in a loop.
- Fewer, bigger turns: write all the tests of a behaviour in one edit, then run them once.

## Idioms

- Follow the existing tests: their folder, file names, assertion style and fixtures.
- One behaviour per test, a readable name, no sleeps to synchronise, temporary files in the runner's
  temporary folder.
