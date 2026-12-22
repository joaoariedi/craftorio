---
"@craftorio/engine": patch
---

The Oracle's gate analysis no longer fails with "exceeded the 204 output token maximum": each response gets at least 1024 output tokens (#860).
