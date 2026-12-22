---
"@craftorio/engine": patch
"@craftorio/shared": patch
"@craftorio/ui-kit": patch
---

A paused run that was resumed shows once: it records which run continued it and when (`workflow.resumed`, status Resumed), and the run queue, the Home and the Runs board list only the run that continued it, the old one folded under it as an earlier attempt; its worktree stays while the run that continued it is running or paused (#789).
