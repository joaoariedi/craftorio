---
"@craftorio/engine": minor
---

With Accounts v2 and `accountsAlternating` on, the Alternating strategy takes turns between the accounts: each new run starts on the next account that can take the work after the last one used. Thresholds, the reserve and the policy still come first, and with the flag off the accounts follow Priority (#911).
