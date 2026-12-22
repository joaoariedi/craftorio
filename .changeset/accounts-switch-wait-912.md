---
"@craftorio/engine": minor
"@craftorio/shared": patch
---

With Accounts v2 on, a run whose account reaches its limit goes on: it switches to the next eligible account with the agent's handoff note, then takes the configured fallback, then waits and says why and when it tries again. This covers the provider's usage limit, out of credits and an API account's own limits. The wait survives a restart and does not count as work time (#912).
