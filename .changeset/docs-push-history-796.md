---
"@craftorio/engine": patch
---

The documents push checks every commit it sends, not only the files at the tip (#796): a token or a personal path added in one Documents act and removed in a later one no longer reaches the remote's history. The next publish sends the waiting acts as one commit without it (the old commits kept on this computer), and a run's `push_docs` stays blocked with the commit, file and line named.
