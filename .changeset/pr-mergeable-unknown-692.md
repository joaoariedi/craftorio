---
"@craftorio/engine": patch
"@craftorio/shared": patch
---

While GitHub is still computing a pull request's mergeability (`UNKNOWN`, after its base moved), the PR monitor's card says so, keeps its last known conflict line and never shows "a branch protection rule" nor offers the merge that ignores the protection (#692).
