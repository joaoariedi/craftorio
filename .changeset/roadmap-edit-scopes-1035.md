---
"@craftorio/engine": minor
"@craftorio/shared": patch
---

The Roadmap runs two items on one shared file only when their edits are proven apart, and the stored order keeps the verdict and its reason for each shared file (#1035). It reads what the running items changed again right before each start, and an item waits when that evidence is stale: a worktree that is gone, a key changed meanwhile, or an issue text newer than the stored files.
