---
"@craftorio/engine": patch
---

A merge conflict resolved in Local mode is tested again before it lands, in every workflow (#671): Fix, Security, Dependencies, Performance, Refactor, Revert and Sync fork run their test suite (and E2E when due) on the resolution instead of merging and pushing it straight away, a resolution that changes behaviour is reviewed again first, a red suite goes back to the developer, and `npm run check` refuses a workflow that would merge a resolution untested.
