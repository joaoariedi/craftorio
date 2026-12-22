---
name: build-audit-php
description: Builds a PHP project with Composer (install, validate, the project's own checks) and audits its dependencies with composer audit, require as production and require-dev as development. Use to check whether a PHP project builds and has vulnerable dependencies.
uses: [dependency-audit-policy, long-commands]
summary: "Build and audit commands, production vs development scope per ecosystem"
used_by: "builder"
---

# Build and audit: PHP (#577)

**Test workers (#367)**: a run gets `CRAFTORIO_TEST_WORKERS` in its environment. Read it from the
variables line of the command guide (`CRAFTORIO_TEST_WORKERS=<n>`) and pass it to a check that takes
a worker count (e.g. `parallel-lint -j <n>`). Unset: leave the tool's default.

## Build

No test suite here: the test writer already ran it, and CI runs it.

1. `composer validate --no-check-publish` and `composer install --no-interaction --no-progress`
   (from `composer.lock`; never `composer update`).
2. The project's own static checks when it has them (`composer run-script` names such as `lint`,
   `analyse`, `phpstan`, `psalm`), and `php -l` on the PHP files the change touches. An error is
   `build_status: failed`.
3. A `package.json` next to `composer.json` builds the front assets: run its build script too
   (`npm ci` then `npm run build`) when the project's instructions say so.

## Audit

`composer audit --format=json` (Composer ≥ 2.4).

- **production** = packages of `require` (and their dependencies); **development** = `require-dev`
  only (`composer audit --no-dev` lists the production ones).
- Fix: the advisory id, the package, the current version, the fixed version (`composer update
  vendor/package --with-dependencies` within the constraint, or a new constraint in `composer.json`).
