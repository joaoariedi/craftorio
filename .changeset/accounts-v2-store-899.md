---
"@craftorio/engine": minor
---

Three settings prepare the new accounts, all off: `accountsV2`, `accountsAlternating` and `accountsSmart` (in `settings.json` only, for now). Their data has its own `accounts/` folder in the workspace, which never holds a credential. Nothing changes while they are off (#899).
