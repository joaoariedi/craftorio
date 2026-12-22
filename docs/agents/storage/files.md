# Files are the source of truth

What each run, roadmap, gate and notification file holds, and how old runs upgrade on read (#350).

## Files are the source of truth

- `runs/<id>/` (`events.jsonl`, `summary.json`, `meta.json`, `sessions/`, `handoffs/`, `decisions.tsv`,
  `evidence/<step>/round-<n>/` screenshots with `evidence/manifest.json`, see engine/evidence.md,
  `attachments/<input>/` and `attachments/<gate>-feedback/` images given to agents (#129),
  `supervisor/attachments/` the images of questions about the run, `tmp/` the temp folder of its
  agents' and suites' tests, #414, removed when the run ends),
  `backlog/<project>.json`, `projects/`, `agents/`, `skills/`, `workflows/`, `pipelines/` (#135), `settings.json`,
  `active-run.json`, `events/` (#1002, the only copy, not in the index: storage/events.md): plain files, readable by the owner, agents and the supervisor, and portable.
- `runs/po-<project>-<stamp>/`: a Product Owner issue thread (#117: `conversation.jsonl`,
  `analysis/`, `attachments/`, `filed/`), not a run; it has no `events.jsonl` or `summary.json`,
  so run listings skip it.
- `oracle/` (#122, `packages/engine/domains/oracle/oracle.js`): the Oracle's conversation `messages.jsonl` (kept across
  resets), `state.json` (provider session, context size, compaction due; `accountId`, the account of the session, only with
  `accountsV2` on, #913), `memory.md` (saved only
  by the owner), `session.md` (the current session's opening prompt), `handoffs/<stamp>-<reason>.md`,
  `usage.jsonl` (one line per real answer; added to Usage and the monthly budgets as one
  summary-like run per day, `usageRuns`) and `owner.json` (the one app process that answers, a
  run-owner heartbeat). Written by the service, never by the model.
- The three conversational agents' usage (#280, `packages/engine/domains/agents/agents-usage.js`): every real turn appends one line
  (a simulated turn records nothing; nothing is ever rewritten) to `oracle/usage.jsonl` (the Oracle),
  `backlog/product-owner.usage.jsonl` (the Product Owner, every project; Clear keeps it) or
  `supervisor/usage.jsonl` (the Supervisor chat; Clear keeps it). Fields: `ts`, `agent` (`oracle`,
  `product-owner`, `supervisor`), `projectId` (Product Owner), `provider`, `model`,
  `tokens { input, output, cache_read, cache_write }` (#308: every model call of the turn, sub-agents
  included), `costUsd` (the turn's own cost), `sessionId` (the
  CLI session), `session` (`fresh` or `resumed`), `startReason` on a fresh session (`first`, `compaction`,
  `model-change`, `account-change` (#896), `idle`, `reset`, `cleared`, `one-shot`) and `contextTokens` (the context after the turn,
  when known); the Oracle's and the Supervisor chat's lines also hold `cumulativeUsd` (the CLI session's total,
  #244) and the Oracle's `wake` (a wake-up's turn). Lines from
  before #280 lack `agent`, `session` and `startReason` (the Product Owner's, `sessionId` too) and are
  read as they are; the Supervisor chat's turns from before its file are read from the answers' `costUsd`
  in `supervisor/chat.jsonl` (cost only, until Clear removes them). Readers: Analytics' Agents tab
  (`analytics:agents`), Usage and the monthly budgets (the Oracle's and the Supervisor chat's days as
  summary-like runs, the Product Owner's month through `usage.withPeerUsage`).
- `phone-gates/devices.json` (#226, `packages/engine/domains/workspace/mobile-gates.js`): the phones paired with the gates page
  (`id`, `name`, `tokenHash` (SHA-256; the token itself is only on the phone), `pairedAt`,
  `lastSeen`); Revoke removes the entry. `phone-gates/secret`: the key that signs the gate links,
  created once, so a link keeps working across restarts until it expires. Pairing codes live in
  memory only: a restart voids them.
- `accounts/` (#899, `packages/engine/domains/accounts/store.js`): the new accounts' data, apart from the `providers`
  accounts of `settings.json`. Nothing uses it while the flag `accountsV2` is off (`accountsAlternating` and
  `accountsSmart` are the strategies' flags; all three are set in `settings.json` only), and the first write
  creates the folder. `config.json`: `accounts` (`id`, `name`, `provider`, `type` `subscription | api`, or
  null: to confirm, not available for distribution; `dir`, null for the CLI's own default folder;
  `paused` (#906), optional: absent means not paused; Pause and Resume set it),
  `order`, `strategy` (the saved one; with its flag off `readConfig` gives `strategyInForce: 'priority'`),
  `threshold`, `reserve`, `policy`, `limits` per account id, `exclusiveUse` (#917: `accountId`, `since` and `until`, UTC ISO,
  `until` null until turned off; null: none. From `until` on, or with its account not in the list, it does not apply,
  although it stays in the file: no timer clears it), `importedAt` and `revision`. `state.json`: per
  account id, `blockedUntil` (when a blocked account returns; a run writes it at a real provider's limit, #912, never at the account's own limits or in a simulation), `windows`, `signIn` (the next item) and `balance` (#905:
  `usd` and `updatedAt`, UTC ISO, what the owner gave with `accounts:updateBalance`; absent: unknown), all optional, and its own
  `revision`. The balance is not in `config.json` so that it can change during exclusive use, when the minimum is
  locked. A write of these two names the
  revision it was based on and an outdated one is refused (`STALE_REVISION`); `write.slot` and `*.wait` are the
  lock between processes, gone after the write. A field the store's schemas do not list is refused, so no
  credential is ever saved: a new field is added to the schema. A damaged file is reported and never replaced;
  `<file>.bak` holds the version before the last write. The owner's changes (#907, the `accounts:*` channels,
  `packages/engine/service/areas/accounts.js`) write `accounts`, `order`, `limits`, the distribution and the balance, each
  on its own. While `exclusiveUse` is in force (#918) the distribution, `limits`, the removal of its account and turning
  `accountsV2` off are refused; the balance is not. A removal clears an expired `exclusiveUse` of the account and keeps its
  folder, its `state.json` entry and its ledger lines. An account added without a folder (#920) gets
  `~/.craftorio/accounts/<id>`, where the provider's CLI keeps its sign-in (`dir: null` for a CLI with one account); its `signIn` starts as `sign-in-again`.
- The import of the accounts the owner already has (#902, `packages/engine/domains/accounts/import.js`): runs once, in
  the background, when `settings:set` turns `accountsV2` on or a workspace opens with it on and no `importedAt` (ISO
  time) in `accounts/config.json`. It adds the `providers` accounts of `settings.json`, then each CLI signed in on its
  default folder as `System default` with `dir: null`, all with `type: null`. An import that found nothing is recorded
  too: later accounts are added by the owner. The settings' own list and the CLIs' folders are never changed, and runs
  started with the flag off keep using that list. An error (a damaged `config.json`) is logged and the next opening tries again.
- An account's readings in `accounts/state.json` (#904, `packages/engine/domains/accounts/readings.js`;
  `accounts:resume` writes the `signIn` it found, and a usage limit in a run (#912) or in a call of the Oracle, the
  Product Owner or the refactor ranking (#913) its `blockedUntil`): `windows["five-hour"]` and `windows.weekly`, each with `reading` (`usedPercent`, 0 to 100 or
  null; `readAt`; `end`, the renewal or null; `noLimit`, true when the provider confirmed there is no such limit) and
  `reference` (`end`, `tokens`, `unreported`: the last window that reached its limit, which the estimate compares
  with). `signIn`: `state` (`signed-in | sign-in-again | unavailable`) and `at`. Only what was read is saved:
  `readAccount` works out `source` (`official | estimate | unknown`), the window's start, its tokens and whether the
  reading is outdated from `now` and the ledger. No message text or e-mail is saved.
- `accounts/ledger.jsonl` (#903, `packages/engine/domains/accounts/ledger.js`): what each call used, one JSON line
  per call. Runs with `accountsV2` on write it, one line per attempt (#909, `guarded-turn.js`), and so do
  the calls outside a run of the Supervisor and the document helpers (#914, `support-turn.js`) and of the Oracle, the
  Product Owner and the refactor ranking (#913, `agent-turn.js`; `oracle/usage.jsonl` and `product-owner.usage.jsonl` still
  feed the monthly budgets), with `runId` null also when they are about a run. A line that could not be written waits in memory for
  the next guarded call. Fields: `id`, `time` (UTC ISO), `accountId` (`simulation:<id>` for a
  simulated call, apart from the real totals), `model`, `tokens` (`input`, `output`, `cache_read`, `cache_write`;
  null when none were reported), `usd`, `source` and `runId` (null outside a run). `source`: `official` (the
  reported cost, zero included), `estimate` (from the tokens, at the price of `settings.prices` or the CLI's table)
  or `unknown` (`usd` null: the account's spending is incomplete). It is append-only, with no revision and no
  `.bak`: the first record of an `id` stays, and the lock is a slot of its own (`ledger.slot`). Another field is
  refused, as in the store. A damaged line is left as it is and counted in the totals' `unreadable`. `readTotals`
  cuts the day, the week (from Monday) and the month in the workspace time zone and gives the period's `end`; `readSince`
  adds up from an instant on, across months; `readWindow` (#904) adds up the tokens between two instants. None of them
  creates the folder.
- The limits of an API account (#905, `packages/engine/domains/accounts/limits.js`) have no file of their own: `checkLimits`
  reads `limits` of `config.json` (set by `accounts:setLimits`), `balance` of `state.json` and the ledger on every
  check, and writes nothing. With `accountsV2` on, a run (#909) and a call outside one (#913, #914) check them before each call.
- The choice of an account (#906, `packages/engine/domains/accounts/choice.js`; runs and, since #914, calls outside one use it with `accountsV2` on) has no
  file either: `chooseAccount` and `describeAccount` read `config.json`, `state.json`, the ledger and `prices` of
  `settings.json` each time, and write nothing. A damaged file throws, never a pick or a wait. The states and the
  reason codes are in the module's header.
- `accounts/runs.json` (#908, `packages/engine/domains/accounts/run-choice.js`): the account of each run in progress that
  started with `accountsV2` on, `{ runs: [...], turns: [...] }`, one entry per run and provider: `runId`, `provider`, `accountId`, `name`,
  `reason` (the choice's), `time` (UTC ISO), `pid`, `host` and `simulated`. Never the account's folder. Choosing and
  recording are one operation under a slot of its own (`runs.slot`). The entry changes when the run switches account and goes while it waits for one (#912), and when the run ends, whatever its
  status; a failure to remove it is logged and changes nothing else in the run. An entry whose process is dead on this
  host does not count and goes with the next write, and a simulated one never counts for a real run. It has no
  revision; a damaged file fails the turn that needs an account and is left as it is. `turns` (#911, optional) has the
  last account used, one per provider and `simulated` value: `provider`, `simulated`, `accountId` and `place` (its index
  among all the accounts of the provider in the owner's order, paused ones included, when it was picked). Each new pick
  writes it together with the run's entry, under every strategy, and it stays when the run ends. A call outside a run
  (#913, #914) picks under an id of its own (`support-<uuid>`), released before the call starts: it moves the turn and leaves no
  entry. One about a live run that has no account yet records the run's own entry.
- `discovery/<project id>/` (#256, `packages/engine/domains/discovery/discovery.js`): the discovery cards, private to the
  workspace (`discovery/.gitignore` ignores everything; never committed, never sent to the git
  platform). `board.json` (columns `{ id, title, wip }`, the card order per column),
  `cards/<card id>/` (`<yyyymmdd>-<4 hex>`) with `card.json` (id, title, type `idea | prd | rfc | bug |
  hotfix`, column, author, created, updated, tags, clarity, estimate, links, history `[{ ts, from,
  to, by }]`), `document.md`, `acceptance.md`, `versions/<iso ts>-<reason>.md` (a snapshot of the
  document on each column move and before a merge; `snapshotVersion` is there for agent outputs),
  the Discovery board's (#257) columns `inbox, triage, shape, define, ready` with `wip` 5 on Shape
  and Define (`setWip`; the store never refuses a move past a limit, the screen asks), a card's
  place in `order[column]` (`moveCard`'s `index`; a move within its column adds no history entry
  and no version), the versions `before-restore` / `before-result` (the document a restored version
  or a run's result replaced, unless the newest version already holds it) and `result-<source>`
  (`recordResult`, source `write-review` | `ai-arena`, with a thread entry `{ kind: 'result',
  source, runId, version }`), read with `listVersions` / `readVersion` (a name that is not a
  version file is refused),
  `attachments/` (any file up to 50 MB, original names, a taken name gets a `-2` suffix, the same
  content is stored once) and `conversation.jsonl` (the thread, appended). `archive/<card id>/`: a
  discarded or merged card, same layout, `card.archived = { ts, reason, by, mergedInto? }`.
  A committed card (#258, `packages/engine/domains/discovery/discovery-commit.js`): `card.column = 'committed'` (no board column,
  in no `order`; `moveCard` and `mergeCard` refuse it, `restoreCard` keeps it committed, and it is
  kept as it was committed: `updateCard` only takes `links.release`, a new document, attachment,
  restored version, run result or Grill me interview is refused; its thread still takes notes),
  `links.issues` the numbers of the issues filed from it (`markCommitted`; `issueCards` gives the
  Backlog each issue's card from the `card.json` files alone), `filed/<iso ts>-issue-<n>.md` the
  text of each issue, a thread entry `{ kind: 'commit', issues }`; `links.from` on a card created
  from another (`createCard`'s `from`), or `{ workflow, runId, finding }` on an `intent` filed from
  a run's finding (#633, `intents.js` `createIntent`: the Night watch, analyze-project). Its delivery is never stored: the `discovery:board`
  channel computes it on each read from the synced backlog and the release history. Every
  file is written whole (temp file + rename, `writeFileAtomic` in `packages/engine/domains/workspace/state-file.js`); project
  ids, card ids and attachment names are checked before a path is built, so nothing outside a
  card's folder is read or written. No index row: the folders are read directly. Screens, the
  Oracle and agents reach a card only through the `discovery:` channels
  (`packages/engine/fronts/plan/channels/discovery.js`), never by reading the folder.
- **The gate answer record**: a gate's `approval.resolved` event in `events.jsonl` carries
  `approval_id`, `step_id`, `choice` (or `approved`), `by`, `wait_ms`, `feedback?`, `commit?`;
  answered from a paired phone it adds `answered_by: "owner"`, `via: "mobile"`, `device` (the
  device id of `phone-gates/devices.json`) next to the event's `ts`. Only the phone page writes
  them (`answerPhoneGate`, never a channel); the `gates` index row is closed by the same event.
- **Costs and memory events** (#277, #276): a Claude turn with several `result` events keeps them
  as `raw` items of `session.stream` and records its highest total once; `summary.json` carries
  `turn_cost: 'max_result'`. A per-turn run without it is read through its `usage` stream items
  (the run record's `#277 multi-result turn` upgrade, below); the files are never rewritten. The
  memory guard writes `process.killed` and `memory.hold` events (engine/agents-and-steps.md,
  "Memory guard").
- **Run vars** (#606): a `step.transition` whose transition has `set:` carries `set`, the values
  it gave `vars` (rendered), so `runStateFromEvents` (engine/resume.md) rebuilds `vars` from the log.
  A new optional field: older runs simply have none (no `UPGRADES` entry).
- **What the log must carry for a recovery** (#607, engine/resume.md): a run the app died in is
  continued from `events.jsonl` alone, so every fact the engine holds between two turns is an event:
  each `step.finished` output and visit, `step.transition.set`, each session's snapshot on its
  `session.*` events (turns, tokens, cost, provider session id), `approval.requested`/`resolved`, the
  handoff notes, and each turn's `session.message_sent` and `session.stream` items (the cut turn's
  tool calls and usage). A recovered run appends to the same log: `run.recovered` (a new event type,
  no `UPGRADES` entry) and, for the cut turn, `session.attempt_stopped`. `owner.json` passes to the
  process that recovered it. A new piece of run state that is not in an event cannot be recovered.
- Never make the database the only copy of something a run produced.

### Old runs: the run record upgrades them on read (#350)

A run's files keep the shape they were recorded in, forever: no migration rewrites a run folder.
`readRunRecord(runDir)` (`packages/engine/domains/run/run-record.js`) reads `summary.json` and `events.jsonl` and returns
`{ summary, events }` in the **current shape** (summary null while the run has none);
`readRunSummary(runDir)` returns the summary alone and reads the events only when it needs them.
The upgrade itself, `upgradeRunRecord({ summary, events })` in `packages/shared/run-record.js`, is pure
(the record given is never changed), idempotent, and works on in-memory events too: the renderer
(`app.js`) upgrades a past run's live events with it. Its `UPGRADES` list has one entry per change
of a run's shape, in order: `single issue: issues`, `#233 stopped attempt`, `#233 per-turn cost`,
`#277 multi-result turn`, `sessions in the summary`. The readers (`runFigures`, `analyzeRun`,
`runs.readRun` and the run index, `usage.readRuns` and Analytics, the cost estimates through the
run list, the Oracle's focus) read the current shape only: they never test for an older one. The
run index stores the upgraded summary; bump `READ_VERSION` in `packages/engine/domains/run/runs.js` (and the figures' sig
in `packages/engine/service/areas/insights.js`) when an upgrade changes what was indexed.
Scripts over many runs read them the same way: `scripts/docs-usage.js` (#574) takes each run's
tool calls from the upgraded events (testing/affected-tests.md, "Reading a session stream").

When a change alters what a run records (a field renamed, a cost counted another way, a list moved):
1. Change the engine to write the new shape, with a marker an older record lacks when the shape
   cannot tell by itself (as `cost_accounting: 'per_turn'`, `turn_cost: 'max_result'`).
2. Add one entry to `UPGRADES`, after the ones it builds on, named after its issue
   (`#<n> <what changed>`): `applies(record)` says whether the record has the older shape,
   `upgrade(record)` returns a new record in the newer one (copy what it changes, never mutate) and
   sets the marker, so a second pass does not apply it again.
3. Add a fixture of the older shape to `test/run-record-fixtures-350.js`, its own test, and check
   that the readers give the same figures on it as before.
4. Don't add a branch for the older shape to any reader.
