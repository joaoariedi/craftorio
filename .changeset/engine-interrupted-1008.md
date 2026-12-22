---
"@craftorio/engine": minor
---

The served engine (`npm run serve`) keeps a heartbeat in its workspace, and the next start records once that the previous engine was ended without stopping (a kill, a power loss), at its last heartbeat and with an unknown cause; a stall in progress then keeps its own notice as the only one (#1008).
