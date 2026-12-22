---
"@craftorio/contract": patch
"@craftorio/shared": minor
"@craftorio/ui-kit": minor
---

With Accounts v2 on, each account of Settings › Agents and accounts has Pause or Resume, and a menu with Rename and Remove. A paused account gets no new run and its current ones finish; Resume checks the sign-in, the quota and the balance first and says what still holds the account back. Removing an account keeps its folder and its history, and is refused while a run or an exclusive use is on it (#921).
