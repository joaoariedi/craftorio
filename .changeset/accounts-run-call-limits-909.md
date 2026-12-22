---
"@craftorio/engine": minor
---

With Accounts v2 on, every call of a run is checked against the monthly budget and the API account's own limits before it starts, and recorded in the accounts' spending after it ends. A call in progress may finish above the limit; the next one does not start and its step fails with the account's name and the limit it reached (#909).
