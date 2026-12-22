---
"@craftorio/engine": minor
"@craftorio/shared": patch
---

With Accounts v2 on, a run starts on the account the owner's distribution picked and keeps it for that provider until it ends, also after a restart. Its sessions say which account and why. When no account can take the work, or the account reaches its limit and no fallback is configured, the run waits instead of moving to another account. An account with a run in progress cannot be removed, also after a rename (#908).
