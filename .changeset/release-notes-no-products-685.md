---
"@craftorio/engine": patch
"@craftorio/shared": patch
---

A release of a project without products writes its root `CHANGELOG.md` again (#685): its `## [Unreleased]` section becomes the version's section with the merged issues added once, the notes saved on the Releases screen are the ones written, a project with no `CHANGELOG.md` is told at the Ship gate, and every shipped release has a summary on the Releases screen.
