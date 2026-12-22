---
"@craftorio/engine": minor
"@craftorio/shared": patch
---

Every workflow that changes code runs the project's E2E suite (#619): fix, chore, refactor, perf, deps and security run it after the green unit suite, whole by default (`e2e_selection` full, changed or smoke, as in feature). A docs-only change, a project with no E2E suite or one that leaves its tests to the pull request runs none; a scenario red or hung on the base too takes no repair round, any other failing scenario counts as the change's own.
