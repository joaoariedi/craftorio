---
"@craftorio/contract": minor
"@craftorio/engine": minor
"@craftorio/front-build": minor
"@craftorio/ui-kit": minor
"@craftorio/shared": minor
"@craftorio/front-plan": minor
---

Document runs wait on hold with their own limit (#741): a Documents screen run no longer takes a code run's slot (Settings › Execution › Maximum document runs, 20 by default), sits in the sidebar queue's own "Documents · N" group with no attention badge, each row saying what the document waits for, and a click opens the document. Leaving a document with interview questions open sends one notification that opens it.
