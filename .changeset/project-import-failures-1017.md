---
"@craftorio/engine": minor
---

A project import whose copy or package install fails now leaves one record in the event history, with its cause and the existing retry; a retry that works, or removing the project, closes it, and a password in the repository address never appears (#1017).
