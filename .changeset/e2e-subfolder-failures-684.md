---
"@craftorio/engine": patch
---

A test command that runs in a subfolder (`cd frontend && npm run e2e`) now gets its failing tests rerun alone and checked on the base, classed by the import graph from the project's own spec file (`frontend/e2e/x.spec.ts`), and a failure whose class cannot be told says "cannot tell" in the step's message instead of counting as in the change (#684).
