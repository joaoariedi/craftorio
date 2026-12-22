---
"@craftorio/engine": minor
---

With Accounts v2 on, the engine can keep all work on one account for a chosen time: until its 5-hour window renews, the next 5 hours, until midnight or until turned off. New runs, the Oracle and the other assistants use only that account or wait, with no fallback, and a run in progress finishes on its own. When it ends, the saved strategy, order and policy apply again and waiting runs choose again within a minute (#917).
