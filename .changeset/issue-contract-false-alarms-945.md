---
"@craftorio/engine": patch
"@craftorio/shared": patch
---

A run no longer stops before it starts for a design or contract that is not really missing: a file cited with its line or section, a path the issue itself creates, the name of an input, or a folder named only as a place (#945). A design that is missing still stops it.
