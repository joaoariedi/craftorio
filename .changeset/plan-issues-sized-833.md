---
"@craftorio/engine": patch
"@craftorio/shared": patch
"@craftorio/front-plan": patch
---

Issues created from a Plan are sized (#833): each one gets `complexity:n`, `impact:n` and the project's matching `area:*` labels, shown in the preview with − / + to change them before "Create issues", and a plan written in Portuguese keeps the order of its steps ("depois do passo 1" gives the issue its `## Depends on`). With one run per issue, the plan's small issues share a Roadmap item up to the Product Owner's largest group (its Speed ↔ Quality and Cost settings).
