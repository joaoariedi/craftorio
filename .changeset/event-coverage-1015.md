---
"@craftorio/engine": patch
"@craftorio/shared": patch
---

`npm run check:events` points to every place in the engine where a failure is lost (#1012), and `node scripts/event-coverage.js --report` counts, per module, the failure paths that are recorded, passed on, expected, undecided or missing; a module marked audited in its `packages/engine/event-contracts/<module>.json` fails the check on a new gap (#1015).
