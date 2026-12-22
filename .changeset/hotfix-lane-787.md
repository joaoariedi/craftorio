---
"@craftorio/engine": minor
"@craftorio/shared": patch
"@craftorio/ui-kit": minor
"@craftorio/front-build": minor
---

A hotfix takes a fast lane (#787): the tests of the touched files, a smoke test and one quick review, then the merge without waiting for the whole CI; the whole suite runs right after the merge, and a red result files a fix issue, notifies you and offers Revert the hotfix. The Start panel offers a rollback to the last release first, and the run says what it tested and what it postponed.
