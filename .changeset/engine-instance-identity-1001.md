---
"@craftorio/engine": minor
---

Each served engine (`npm run serve`) has an identity of its own that survives restarts, kept in its data folder. `CRAFTORIO_INSTANCE_ID` sets another one; an identity another running engine already has is refused, and the start says why (#1001).
