---
"@craftorio/engine": patch
"@craftorio/shared": patch
---

A run reads the error of a failed CI job even when the CLI's log comes back empty (#639): the engine tries the job's log through the platform's API, its annotations and its test report (GitHub artifact, GitLab pipeline report), gives the failed tests first, and when nothing can be read it says which ways it tried and why each failed.
