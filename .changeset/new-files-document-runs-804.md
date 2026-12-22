---
"@craftorio/engine": patch
---

A run no longer stops at its start for a file the issue says is new, also when the mark is written `**(new)**` or `(to create)`; and only a Write doc run is told to write a document's text in the project's language, never another workflow whose answer has a field of the same name (#804).
