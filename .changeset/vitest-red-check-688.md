---
"@craftorio/engine": patch
---

The suite step reads Vitest's failing tests (` FAIL  <file> > Suite > test` and its assertion), coloured or not, so the red check of a feature run whose new Vitest tests fail reads `red` with their names instead of `broken` with "(unrecognized failure)", and the run goes on to develop with no extra test-writer round (#688).
