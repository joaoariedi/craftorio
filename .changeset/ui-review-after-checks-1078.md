---
"@craftorio/engine": patch
"@craftorio/shared": patch
---

A Feature run that changes a screen always gets its UI review (#1078): the rule and docs checks, the corrections they ask for and your answers at a gate no longer make the code review skip the UI reviewer without saying so. Each captured UI change is reviewed once, on its own screenshots. A paused run you resume now also keeps what it had recorded, such as that pending review and your approval.
