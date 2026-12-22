---
"@craftorio/engine": minor
"@craftorio/front-build": minor
"@craftorio/shared": minor
---

Known flaky tests (#697): a test that fails in the suite and passes alone once is recorded in the project's list and the run goes on, saying "flaky, passed alone, Nth time this week" on the Run screen; a test of a changed file or one that fails alone stays a real failure. A red CI whose only failures are known flaky tests reruns those jobs once. A test leaves the list when fixed or after 20 green rounds in a row.
