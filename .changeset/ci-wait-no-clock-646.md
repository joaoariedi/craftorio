---
"@craftorio/engine": patch
"@craftorio/front-build": patch
"@craftorio/shared": patch
---

A run waits for its pull request's checks for as long as they work, however long the CI takes, and says what it waits for and since when. When the CI stays red after five corrections, "Correct it like this" sends your text to the developer, and checks that never started or cannot be read are no longer reported as a CI that did not pass (#646).
