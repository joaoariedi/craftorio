---
"@craftorio/contract": minor
"@craftorio/engine": minor
---

Accounts service (#907, behind the `accountsV2` flag): new `accounts:*` channels list the accounts and add, pause, resume, rename or remove one, confirm its type, update its balance, set its limits and save the distribution. A change that is not safe (made on outdated data, a removal while a run uses the account, a resume while it is signed out or has no quota) is refused with its reason and changes nothing. No screen uses them yet.
