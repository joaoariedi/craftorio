---
"@craftorio/engine": patch
"@craftorio/shared": patch
"@craftorio/front-build": patch
---

A release works the way the project's runs do (#687): it takes their mode (the project's Feature and Fix parameters, the repository's kinds, then the ways of working), the Releases screen says that mode before Run checks, Release CI waits for a CI that version tags start, and in Remote or Fork mode on one branch Ship opens the version's pull request to the base and tags the team's merge instead of pushing the base (a pull request closed unmerged is opened again on Try again).
