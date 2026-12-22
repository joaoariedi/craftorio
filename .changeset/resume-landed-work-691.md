---
"@craftorio/engine": patch
"@craftorio/shared": patch
"@craftorio/ui-kit": patch
"@craftorio/contract": minor
---

Resuming a run whose work already landed is safe: after a limit stop, Resume suggests the step after the last finished one; resuming a run another run already resumed, or whose change is already on the base, first asks, naming that run and the commit (automation is refused); a resumed run whose change is already on the base ends as done, saying so; and a gate's "Stop" no longer says the branch keeps the work when the run is on no branch (#691).
