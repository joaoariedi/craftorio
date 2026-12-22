---
"@craftorio/engine": patch
---

The Roadmap reads every path of an issue's Expected files, not only the first of each line (#647): two items that name the same file, a folder and a file inside it, or a pattern and a file it matches never start side by side; commands, calls and bare names beside their folder are left out, and the docs check expects the same docs as before.
