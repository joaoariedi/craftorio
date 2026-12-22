---
"@craftorio/engine": patch
"@craftorio/shared": patch
"@craftorio/front-build": patch
---

Runs waiting to test on the same computer take turns in the order they arrived (#645): a run that ends one suite and asks for the next goes behind those already waiting, and a run keeps its place when the app restarts. The run and the Roadmap say the place in the line and who is ahead.
