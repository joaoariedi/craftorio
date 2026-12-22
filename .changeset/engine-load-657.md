---
"@craftorio/engine": minor
"@craftorio/contract": minor
"@craftorio/desktop": patch
---

With several runs at work the engine answers sooner: its git calls no longer hold every screen, the workflows are read again only when they change and the run queue is pushed to the window instead of asked for. It also records how long each answer takes and logs the slow ones with what held them (#657).
