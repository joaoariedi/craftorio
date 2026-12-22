---
"@craftorio/engine": patch
---

A Style run merges its formatting (#706): the engine creates the run's branch with the worktree when no step of the workflow does, and a merge refused because the worktree is on no branch ends the run saying it is Craftorio's own problem, instead of asking you to try again.
