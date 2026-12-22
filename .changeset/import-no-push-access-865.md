---
"@craftorio/shared": patch
"@craftorio/engine": patch
"@craftorio/front-build": patch
---

Importing a repository you cannot push to and working locally no longer recommends pushing to main or saves "Push after the merge" as yes: the merges stay on your computer. A CI that runs only on push is described as running after the merge, not on each pull request (#865).
