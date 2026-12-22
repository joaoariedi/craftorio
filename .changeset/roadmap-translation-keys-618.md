---
"@craftorio/engine": minor
"@craftorio/shared": patch
"@craftorio/front-build": patch
---

The Roadmap runs two items on the same translation catalogs at the same time when both issues list their keys (`: keys` on the catalog's line under Expected files) and none overlap (#618). Any other shared file still waits, and so does a running item that changed keys it did not list. The card now says which issue an item waits for, in which folder and why, in the interface language, and a sync that changes a planned issue updates its wait.
