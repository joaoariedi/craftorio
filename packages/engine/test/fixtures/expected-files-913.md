## Expected files

- `packages/engine/domains/accounts/agent-turn.js` (new): keeps or picks the account of a call outside a run, makes the guarded call, handles a limit
- `packages/engine/engine/turn-account.js`: exposes the followed workspace and flag
- `packages/engine/engine/run-settings.js`: `turnAccountOptions` also returns the flag and the accounts' workspace
- `packages/engine/domains/oracle/oracle.js`: `realTurn` and `exchange` use the new module; the saved state has the account's id
- `packages/engine/domains/po/product-owner.js`: `callAgent` uses the new module, with no line added in total
- `packages/engine/domains/refactor/refactor-priority.js`: `readOnlyTurn` uses the new module
- `packages/engine/test/accounts/planning-agents.test.js` (new): the cases listed in Tests
- `scripts/typecheck.js`: lists the new module
- `docs/agents/engine/providers.md`: the accounts outside a run with the flag on
- `docs/agents/storage/files.md`: who writes the ledger and `accounts/runs.json`, and the Oracle's saved account id
- `.changeset/accounts-planning-agents-913.md` (new): the changeset
