---
order: 170.1
---

<!-- section:workflows -->
## Chore (`workflows/chore.yaml`)

Code & Build (#282). Small maintenance with few steps and a cheap model (every agent runs Sonnet, no
verifier): develop → rule checks → secret scan and dependency check → suite → merge. No acceptance
tests, no screenshots, no visual baselines. The code review runs when the developer says the change
touches production code (`touches_production` in its output), or when the branch changes build files or
dependencies (#578, read from the diff): those are then built too, with `build_command` or the command
the project's files give, before the suite. With no build command the run says it was not built. A change
to config, tooling or docs goes straight to the suite. After a merge conflict the suite runs again before
the merge. `mode` works as in Fix: `local` merges into the local base and pushes
it, `remote` and `fork` open a PR/MR and wait for its CI.
