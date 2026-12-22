---
"@craftorio/engine": patch
"@craftorio/shared": patch
---

After a restart, an update or the app closing, the runs in progress come back as after a crash (#651): the agent whose turn was cut gets what it had done, its commits since the step began and its files not committed (and continues its conversation when the provider kept it), a run with no step yet starts from the beginning (a run of Resume from step stays for Resume from step), the accounts out stay out until their reset, and a run stopped with Stop stays stopped.
