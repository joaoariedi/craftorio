---
"@craftorio/engine": patch
---

Passwords inside links (`https://user:…@host/path`) and after `password:` are now hidden wherever tokens already were: run recordings, findings, release notes, PR evidence, the project file view and the onboarding log (#1000). The host and path of the link stay readable. A repository address whose user is an e-mail no longer keeps its password in the project's record or in push errors.
