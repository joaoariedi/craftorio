---
"@craftorio/engine": minor
"@craftorio/shared": minor
---

A run's pull request that falls into a conflict with its base while it waits for its merge is brought up to date by the run itself (#667): git merges the base in and pushes (never a rebase, never a force push), the developer gets one turn when git cannot, and only then the run asks you (Resolve again / I'll resolve it / Stop the run). The run's timeline says how it went. On by default; `resolve_conflicts: false` in `.craftorio/project.yaml` turns it off.
