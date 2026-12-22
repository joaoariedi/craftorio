---
"@craftorio/engine": minor
---

Each recorded event now goes where an explicit rule sends it, after it is saved, and the record says so: `routed`, `discarded`, or `unmapped` for an event nobody planned for, which stays in the history. Current notices do not change (#1007).
