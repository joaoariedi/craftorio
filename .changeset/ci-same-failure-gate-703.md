---
"@craftorio/engine": patch
"@craftorio/shared": patch
---

A PR whose CI keeps the same red with no new commit no longer loops (#703): after two rounds the run asks at its CI gate, saying so; the commits Craftorio squashes keep their subject within the project's limit (commitlint's header-max-length, else 50 characters), and the CI step may reword the run's own commits and push with --force-with-lease when the red is only about their messages.
