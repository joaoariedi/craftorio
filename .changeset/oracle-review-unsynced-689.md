---
"@craftorio/engine": patch
"@craftorio/shared": patch
---

The Oracle's review of a finished run reads the run's issue from the project's own repository when its backlog was never synced, so its tasks are reviewed; an issue that cannot be read at all says "could not read #n: <reason>" instead of "no task list" (#689).
