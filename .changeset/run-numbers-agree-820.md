---
"@craftorio/engine": patch
"@craftorio/front-build": patch
"@craftorio/shared": patch
"@craftorio/ui-kit": patch
---

A run shows one token total everywhere: the runs list, Spent today and Usage's recent runs count input + output like the Run screen, Spent today leaves simulated runs out, and the Tokens details list cache, reasoning and the total with cache (#820). On Runs, the "Waiting for you" card, the "Needs you" band and the Waiting chip count the same runs: at a gate, paused, out of credits or failed (#821). Recent activity and Diagnostics show a failed CI round as Failed, a pending one as Waiting for CI, one that never ran as Not run and a review that asked for changes as Sent back (#822).
