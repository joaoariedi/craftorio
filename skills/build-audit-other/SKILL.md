---
name: build-audit-other
description: Builds a project in a language no other skill covers (a plain HTML site, a language with no marker file) with the build the project already has, and audits its dependencies when it has a manifest a scanner reads. Installs no build tool. Use when the language input is other.
uses: [dependency-audit-policy, long-commands]
summary: "The project's own build command first; no tool installed; the audit only where a manifest exists"
used_by: "builder"
---

# Build and audit: another language (#577)

The project's language has no skill of its own (`language: other`). It is not JavaScript: never run
`npm install` nor add a `package.json`.

**Test workers (#367)**: a run gets `CRAFTORIO_TEST_WORKERS` in its environment. Read it from the
variables line of the command guide (`CRAFTORIO_TEST_WORKERS=<n>`) and pass it to the build when it
takes a worker count (`make -j <n>`). Unset: leave the tool's default.

## Build

1. Find the build: the project's instructions (`AGENTS.md`, README, `CONTRIBUTING.md`), a `Makefile`
   target (`make`, `make build`, `make check`), a script in `scripts/` or `bin/`, the CI step that
   builds.
2. Run it in the foreground with a sized `timeout` (long-commands). An error is `build_status: failed`.
3. No build at all (a static site served as is): `build_status: skipped` with that reason; check what
   can be checked without installing anything (the files the change touches exist and are referenced).

## Audit

- A dependency manifest a scanner on this machine reads (`osv-scanner --lockfile=<file>`): audit it
  with the policy's scopes.
- None (vendored files, a CDN link in the HTML): no audit; name the third-party files and their
  versions in the report so the owner can check them.
