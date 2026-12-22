---
"@craftorio/engine": patch
"@craftorio/ui-kit": patch
---

Opening Settings no longer freezes the app while it looks for a suggestion of fewer concurrent runs: the memory guard's events are kept in the workspace index instead of being searched for in every run's log (#1033).
