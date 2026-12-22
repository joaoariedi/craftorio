---
"@craftorio/engine": minor
"@craftorio/shared": minor
---

A failure that reaches a channel, a web request, the control channel or a notice now leaves one record in the event history, even when it crosses several of them; what the caller gets does not change (#1010).
