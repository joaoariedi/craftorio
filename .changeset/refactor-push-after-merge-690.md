---
"@craftorio/engine": patch
"@craftorio/shared": patch
---

Refactor and Perf in Local mode now honour the project's "Push after the merge": once merged into the local base they push it (push main) when it is on, and keep it local otherwise, with the issue left open until the base is pushed; `npm run check` flags a workflow whose Local mode merges without push main (#690).
