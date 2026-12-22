## Expected files

- `packages/engine/engine/run/accounts.js`: the switch, the order, the wait with its reason, the accounts out, the restored wait
- `packages/engine/engine/run/sessions.js`: a session that cannot open on any account takes the fallback and starts the turn again
- `packages/engine/engine/run/resume.js`: the open wait and the accounts out read from the log, and the wait clock
- `packages/engine/engine/run/step-registry.js`: the new operation in the `runAccounts` port
- `packages/engine/domains/accounts/run-choice.js`: leave an account and choose again in one operation
- `packages/engine/domains/accounts/choice.js`: leave out the accounts the run knows are out, and count their return in `nextAttempt`
- `packages/engine/domains/accounts/guarded-turn.js`: mark a refusal caused by the account's own limits
- `packages/shared/types.js`: the new event fields, optional
- `packages/engine/test/accounts/run-wait-fallback.test.js` (new): the acceptance cases
- `packages/engine/test/accounts/run-choice.test.js`: the three interim tests
- `packages/engine/test/accounts/run-call-limits.test.js`: the eleven own-limit cases
- `docs/agents/engine/gates-and-run-end.md`: the wait, its reason and out of credits
- `docs/agents/engine/resume.md`: a waiting run over a restart
- `docs/agents/engine/providers.md`: the Accounts v2 items that say a limit never moves the run and a refusal never waits
- `docs/agents/storage/files.md`: who writes `blockedUntil`, and when an entry of `accounts/runs.json` goes
- `.changeset/accounts-switch-wait-912.md` (new): the change for the release notes
