---
"@craftorio/engine": patch
"@craftorio/shared": patch
---

A run's maximum duration no longer counts the time it waits for its pull request, for its CI's checks between two reads, or with the engine off before a recovery, so a pull request approved the next morning no longer ends the run as "Maximum duration exceeded"; an agent answering a comment or fixing the CI meanwhile still counts as work (#644).
