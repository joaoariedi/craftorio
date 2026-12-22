---
"@craftorio/engine": patch
"@craftorio/front-build": patch
"@craftorio/shared": patch
---

An import's analyses cut by an engine restart are resumed (or fail with a reason and Retry), the tray follows them without a reload, their cost counts in the day's spending and shows when they end, a save or Activate that does not reach the engine says so, a folder holding other repositories is refused in the interface language, a deep analysis that found nothing says "Nothing needs you", and the engine no longer leaves its empty hooks folders in the temp folder (#721).
