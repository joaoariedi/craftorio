---
"@craftorio/engine": minor
---

Claims on a shared issues pool, for when another tool or team picks from the same repository's issues: each marks the issues it works with a `claimed:<who>` label and an assignee. Off by default; turn it on with `backlogClaims: { enabled: true, label: 'claimed:craftorio' }` in the workspace's `settings.json` (the label must start with `claimed:`). When on, the live roadmap never picks an issue another `claimed:*` label holds, and right before a roadmap item starts its issues are read again: one another claim took meanwhile is left out with a warning (an item left with none is skipped), and each issue that starts gets the label and the signed-in account as assignee (GitHub; the label only on GitLab) before the run starts. A claim that cannot be made stops the start and the roadmap pauses on it, so nothing runs on an unclaimed issue.
