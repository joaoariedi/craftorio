---
"@craftorio/engine": patch
---

A path that an issue only mentions while describing an expected file no longer holds its Roadmap item (#967): only the files a line lists count, as in the refinement, so the item has nothing to review and starts beside work that touches other files. An item already held is checked again when the app starts.
