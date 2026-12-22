---
"@craftorio/engine": minor
"@craftorio/shared": patch
---

With Accounts v2 on, the engine can open a terminal with a provider's own sign-in already on one account's profile, so signing in to a second account no longer signs the owner out of the first. When the terminal closes, the account's sign-in is checked again. API accounts, and on macOS a Claude account outside the default folder, are refused with the reason. No screen uses it yet (#910).
