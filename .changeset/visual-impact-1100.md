---
"@craftorio/engine": patch
"@craftorio/shared": patch
---

A feature run no longer sends a UI review when its change only touches internal logic in a script the pages load; the run records why for each file, and visual or uncertain changes are still reviewed (#1100).
