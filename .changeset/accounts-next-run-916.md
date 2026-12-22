---
"@craftorio/contract": minor
"@craftorio/engine": minor
---

With Accounts v2 on, the new channel `accounts:nextRun` tells which account the next queued run should use: the run, the model, the expected account and the reason, or the wait when no account can take it. It follows the same rules as the start, which always chooses again. No screen uses it yet (#916).
