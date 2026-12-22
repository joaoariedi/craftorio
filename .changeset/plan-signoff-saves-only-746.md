---
"@craftorio/engine": minor
"@craftorio/front-plan": minor
"@craftorio/shared": minor
---

Signing the Plan only saves it (#746): the write-doc run merges the plan and ends without filing issues. The Documents screen then previews the issues and creates them with "Create issues", through `backlog:create-issue`, which gains `parent` (an epic's number), `stage` (a Roadmap stage id) and `key` (a stable key that never duplicates an issue on a retry).
