---
name: unit-test-writer-php
description: Writes, updates and runs unit tests for PHP with the framework the project already uses (PHPUnit, Pest), through Composer. Use to add tests for a change or run the suite of a PHP project.
uses: [testing-principles, long-commands]
summary: "Framework detection, commands, idioms per language"
used_by: "test writer"
---

# Unit tests: PHP (#577)

**Test workers (#367)**: a run gets `CRAFTORIO_TEST_WORKERS` in its environment. Read it from the
variables line of the command guide (`CRAFTORIO_TEST_WORKERS=<n>`) and pass it to the runner you call:
Pest `--parallel --processes=<n>`, ParaTest `--processes=<n>` (only when the project has them).
Unset: leave the runner's default.

## Framework and commands (never switch frameworks)

| Signal in the repository | Framework | Whole suite | One test |
|---|---|---|---|
| `pestphp/pest` in `composer.json` | Pest | `php vendor/bin/pest` | `php vendor/bin/pest --filter "name"` |
| `phpunit/phpunit` in `composer.json`, `phpunit.xml(.dist)` | PHPUnit | `php vendor/bin/phpunit` | `php vendor/bin/phpunit --filter testName tests/XTest.php` |
| a `test` script in `composer.json` | the project's | `composer test` | the script's runner with its filter |

- Dependencies: `composer install` when `vendor/` is missing (a fresh worktree). Never `composer
  require` a test framework the project does not have: no runner, say so in `test_notes` and write
  none (the owner decides).
- Run only the tests you write (`--filter`); the whole suite is the orchestrator's when the workflow
  has a suite step (testing-principles: time budget). Pass the Bash tool's `timeout` on every test
  command, never the default 120 s (long-commands).

## Idioms

- Tests under `tests/` mirroring `src/`, one `XTest` class per class, `test_*` methods or `#[Test]`
  (follow the project); Pest: `it('…', fn () => …)` with `expect()`.
- Data providers (`#[DataProvider]` / Pest datasets) for tables of cases.
- Doubles with the project's tool (PHPUnit mocks, Mockery, Prophecy); never a real network or database
  unless the project's tests already use a test database.
- Run the binaries through `php` or `composer` (`php vendor/bin/phpunit`), the tools agents may call.
- Frameworks: Laravel `php artisan test` and its `RefreshDatabase`; Symfony `KernelTestCase` /
  `WebTestCase`, when the project is one.
