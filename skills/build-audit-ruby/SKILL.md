---
name: build-audit-ruby
description: Builds a Ruby project with Bundler (install, the project's own checks) and audits its gems with bundler-audit when the project has it, default-group gems as production and development/test groups as development. Use to check whether a Ruby project builds and has vulnerable dependencies.
uses: [dependency-audit-policy, long-commands]
summary: "Build and audit commands, production vs development scope per ecosystem"
used_by: "builder"
---

# Build and audit: Ruby (#577)

**Test workers (#367)**: a run gets `CRAFTORIO_TEST_WORKERS` in its environment. Read it from the
variables line of the command guide (`CRAFTORIO_TEST_WORKERS=<n>`) and pass it where a command takes
a worker count: `bundle install --jobs <n>`. Unset: leave the tool's default.

## Build

No test suite here: the test writer already ran it, and CI runs it.

1. `bundle install` (from `Gemfile.lock`; never `bundle update`).
2. The project's own checks when it has them (`bundle exec rubocop`, `bundle exec rake` tasks named
   in its instructions; Rails: `bundle exec rails zeitwerk:check`). An error is
   `build_status: failed`.

## Audit

`bundle exec bundle-audit check --update` when `bundler-audit` is in the `Gemfile`; else
`osv-scanner --lockfile=Gemfile.lock` when it is installed; else no audit, said in the report (never
add a gem for it).

- **production** = gems of the default group (and their dependencies); **development** = gems only in
  the `development` / `test` groups.
- Fix: the advisory id (CVE / GHSA), the gem, the current version, the patched version
  (`bundle update <gem> --conservative`).
