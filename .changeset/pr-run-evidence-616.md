---
"@craftorio/engine": minor
"@craftorio/shared": minor
---

The pull request shows the change working (#616): the engine adds an Evidence section to its body, from the run's evidence, in the project's language: the screens before and after side by side with their captions (a few open, the others folded) and each command, request or log as a short folded block through the secret scan. The images live on a `pr-screenshots` branch linked by commit on GitHub (GitHub Enterprise included), and in the project's uploads on GitLab; nothing enters the project's code. A new round replaces the section, a failure (no permission, no network) leaves the text and is said in the run, and the project chooses `pr_evidence: on | text | off` in `.craftorio/project.yaml` (on by default in a private repository, text only in a public one).
