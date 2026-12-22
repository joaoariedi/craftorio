---
"@craftorio/engine": minor
---

With Accounts v2 and `accountsSmart` on, the Smart strategy uses first the subscription with the most quota to use per hour until renewal, so quota about to renew is not lost, and the pick says how the accounts compared. Under Subscriptions and API that subscription shares the work with the prepaid accounts by fewest runs in progress, and postpaid accounts come last. When a figure is missing, or with the flag off, the accounts follow Priority (#915).
