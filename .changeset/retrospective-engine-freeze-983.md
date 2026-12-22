---
"@craftorio/engine": patch
"@craftorio/front-ai": patch
"@craftorio/shared": patch
---

Automatic retrospectives no longer freeze the app every minute: a finding that waits for budget, a price or a place in the daily limit is looked at again only when something that could let it start changes, and the month's usage is computed off the engine's thread. Skills › Self-improvement says when the selected mode lets them run, and shows the error when a change there cannot be saved (#983).
