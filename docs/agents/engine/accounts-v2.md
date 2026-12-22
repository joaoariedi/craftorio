# Accounts v2: the distributed accounts (#908)

Which registered account a run's turns and the calls outside a run use with `accountsV2` on, how each call is checked against the limits and recorded, the turns of Alternating, the scores of Smart and exclusive use.

- **Accounts v2 in a run (#908)**: with the flag `accountsV2` on when the run starts, Settings' accounts
  ("Accounts per provider", [providers.md](providers.md)) do not apply. The
  owner's distribution picks the account (`chooseAccount`, through the `runAccounts` service: step-registry.md) with the
  model of the first agent that needs the provider, and the run keeps it for that provider until it ends, also when the
  order changes or the account is paused. Only a limit (next item) or a removal makes it choose again. The session records
  `account`, `account_id` and `choice_reason`; `accounts/runs.json` has the runs in progress (../storage/files.md).
  `accounts-out.json` is neither read nor written. `workflow.started` has `accounts_v2: true` (absent: off), so a change in Settings never reaches a run in progress, and a child run follows its parent. A provider that is no CLI of
  the app has no account.
- **At a limit (#912)**: a call stopped by the provider's usage limit, out of credits or the API account's own limits moves
  the run (`recoverOnAccounts`, `packages/engine/engine/run/accounts.js`), in this order: the next eligible account of the
  provider (`moveAccount`), the agent's fallback chain, whose provider gets its own pick, and a wait
  ([gates-and-run-end.md](gates-and-run-end.md)); under exclusive use (below) only its account or a wait. The same turn repeats in a new conversation from the agent's handoff note.
  A session that cannot open because no account is eligible (none registered included) takes the fallback or waits too.
  An agent with an open conversation on an account another agent left at its provider's limit makes no call on it while it
  is out, also after a restart: its next turn opens a new conversation the same way.
  `agent.account_switch` also has `from_id`, `to_id` and `choice_reason`, with `until` null when no return is known; going
  back to the same account records none. Agents stopped on the same account share one new pick. The provider's limit goes
  to `state.json` (`recordLimit`) for the other runs, and the run keeps its own list (`accountOut`), as a simulation
  writes nothing there. An automatic retrospective still makes one turn only.
- **Before each call (#909)**: every attempt of every turn (the handoff follow-up and the supervisor's included) goes through
  `guardTurn` (`packages/engine/domains/accounts/guarded-turn.js`): check, call, record. The general budget is checked
  before each attempt, not once per turn (never in a simulation). An `api` account also needs a ledger that can be written
  and room in its limits (`checkLimits`); a subscription is not stopped by dollar limits. A call in progress may end above
  a limit; the next one is refused with the code `CALL_REFUSED`, never retried on the account. A refusal by the account's own
  limits has `accountLimit` and moves the run (the item above); one by the budget, the ledger or a damaged file fails the
  step. Go by the code and the field, never by the message: the account's name is free text. The call is recorded
  when it ends, also after a timeout, a cancel or a crash. A record that fails never costs the answer: the run logs a
  warning, the next guarded call writes it, and API calls are refused until then. A simulated run is checked against
  the real account and recorded under `simulation:`.
- **Alternating (#911)**: with that strategy saved and the flag `accountsAlternating` on, each new run takes the next
  eligible account of the provider after the last one used (`packages/engine/domains/accounts/alternating.js`): with A, B
  paused and C, runs go to A, C, A, C. The turn only orders the accounts inside each pass of the choice: one above its
  threshold, or an API account under `api-reserve`, still waits for the others. The reason is `next-in-turn`. Only a new
  pick moves the turn, also one made under Priority; later agents of a run, a recovered run and a wait do not, and
  simulated runs have a turn of their own. A child run takes its own turn. With the flag off the choice is Priority's and
  the saved strategy stays.
- **Smart (#915)**: with that strategy saved and the flag `accountsSmart` on, a pick takes the subscription with the most
  quota to use per hour until renewal (`packages/engine/domains/accounts/smart.js`): (threshold - used percent - expected
  use) / hours left, at least one minute, of the weekly window, or of the 5-hour one when the weekly has no limit. With
  none below its threshold the enabled reserve is scored up to 100%. A tie follows the owner's order. Under
  `subscriptions-and-api` that subscription shares the work with the prepaid accounts (a minimum balance set) by fewest
  runs in progress, counted inside the `runs` slot; a tie goes to the subscription, and postpaid accounts come last. Under
  `api-reserve` the API accounts come after every subscription, in the owner's order. When a subscription in the comparison
  has no percentage or no renewal in a window that applies, or no such window, Priority decides, with postpaid still last.
  The pick's `comparison` has the scores, the runs of each competitor and the accounts that lack data; it is not saved,
  and `reason` stays the code of the pass. An account that only lost the comparison is not in `skipped`. No caller gives
  the expected use yet. With the flag off the choice is Priority's and the saved strategy stays.
- **Exclusive use (#917)**: for the time the owner chose, all work runs on one account, or waits
  (`packages/engine/domains/accounts/exclusive.js`; `exclusiveUse` of `config.json`, ../storage/files.md). The durations are
  `window-renewal` (the account's 5-hour window, only with a known renewal), `five-hours` (elapsed, the default),
  `midnight` (the workspace's time zone) and `until-turned-off`. The end is fixed at the start and compared with the
  time of each choice, with no timer. Start and end write only `exclusiveUse`: the saved strategy, order and policy are
  passed over meanwhile and apply again after it, and no account is paused.
  - Every new pick is the chosen account, with the reason `exclusive-use`, or a wait with `exclusiveUse` (its id). Its own
    pause, sign-in, type, model, price, balance, caps and threshold (100% with the reserve on) still hold it back. Every
    other account, of any provider, is in `skipped` with `exclusive-use`; `describeAccount` never gives that reason.
  - Work of another provider waits, and no fallback is taken, neither when a session cannot open nor at a limit.
  - The next attempt is the earlier of the chosen account's known return and the end (null when the return is not known);
    for another provider, the end (null until turned off).
  - A run in progress finishes on its account, also after a restart. At a limit it goes only to the chosen account, or
    waits. A provider it needs for the first time is a new pick. The wait notices the end: [gates-and-run-end.md](gates-and-run-end.md).
  - Outside a run, a conversation on another account starts a new session on the chosen one; a refusal names exclusive
    use. A Supervisor call about a live run stays on that run's account.
  - A run with Accounts v2 off ignores it.
  - **Start and end (#918)**: `accounts:startExclusiveUse` and `accounts:endExclusiveUse`
    (`packages/engine/service/areas/accounts.js`), from any window, each with the revision it was based on.
    `accounts:exclusiveOptions` tells beforehand, writing nothing: the durations with their ends, what blocks the start,
    whether charges need confirming and the agents that will wait (the start answers these too). No screen uses them yet.
    `accounts:list` has the exclusive use in force. A start on another account replaces it.
  - A paused account, one of a type to confirm and one signed out now (checked as Resume does) cannot start. An API account
    needs `confirmCharges: true`, and is refused under `subscriptions-only`. One at its quota, a cap or its minimum balance
    starts, and work waits.
  - Locked while it is in force, with the reason `exclusive-use`: the strategy, order, threshold, reserve and policy, every
    account's limits, the removal of its account and confirming that account as API. `settings:set` refuses to turn
    `accountsV2` off, unless `config.json` is damaged. The balance and every other change stay available. The locks compare
    the end with the time of each change, so they go away by themselves.
  - The agents that will wait are those of another provider: in a run in progress, the ones whose provider has no account
    in the run yet (`agentsToWait`, its supervisor included); the first agent of the next new queued run; and the Oracle,
    the Product Owner, the refactor ranking and the Supervisor chat, which always call Claude.
- **The list (#919)**: `accounts:list` gives each account its `position` (the order of registration, which no pause, use or
  priority changes) and `today` (its use of the day in the workspace's time zone, `complete: false` when some is not
  known), and `waiting`: the turns of the runs in progress in this process that wait for an account, with the reason (null
  in a run started with the flag off) and the next attempt (null when not known), from `creditWaits`
  (`packages/engine/engine/run/accounts.js`). Settings › Agents and accounts shows them
  (`packages/ui-kit/views/settings/settings-accounts-v2.js`), with `accounts:nextRun` for the next queued run.
- **Add and sign in (#920)**: `accounts:add` without `dir` chooses the folder (`<home>/.craftorio/accounts/<id>`) and answers
  `accountId`. The new account is not available until its sign-in is checked: `recordNewAccount`
  (`packages/engine/domains/accounts/readings.js`) writes `sign-in-again` before the account is saved. `accounts:add` and
  `accounts:confirmType` take optional `limits`, saved in the same write; a refusal saves nothing, and during exclusive use
  a type confirmed with limits is refused with `exclusive-use`. `connectionTypes` of `accounts:list` says, per provider and
  type, whether it is offered and why not (`type-not-proved`, `one-account-only`, `one-account-on-macos`), by the rules of
  `packages/engine/domains/accounts/connections.js`: to offer API once its sign-in is proved, change `isProved` there. The
  form and the sign-in are in `packages/ui-kit/views/settings/settings-accounts-add.js`. The terminal gets the account's id
  and its size only, and how the sign-in ended comes from the list, never from the exit code. Confirm type offers both
  types: it says what an existing account is.
- **The row's actions (#921)**: Pause, Resume, Rename and Remove of Settings › Agents and accounts are in
  `packages/ui-kit/views/settings/settings-accounts-actions.js`, over `accounts:pause`, `accounts:resume`, `accounts:rename`
  and `accounts:remove` with the revision of the list on screen. The screen disables nothing beforehand: the service
  decides, and the notice says each refusal in the page's own words (`held.*` for the `reasons` of `cannot-resume`,
  `action_refused.*` for the others; a new reason needs its text there, else the service's message is shown). After an
  action, refused or not, the list is read again before the row's buttons work: a refused resume may have recorded a
  sign-in with no `accounts:changed`.
- **The windows, model by model (#922)**: in `accounts:list` each window also has `models` (`[{ model, tokens, share }]`, most used
  first, adding up to the window's `tokens`; null when its start is not known) and `complete` (false when a call in it reported
  no tokens or the ledger has a damaged line), both from `readModels` (`packages/engine/domains/accounts/ledger.js`), and
  `outdated` (the provider's percentage expired, `readAt` says when it was read; `readings.js`). The list has `recordedSince`,
  the `importedAt` of `config.json`. The expander of a row and its details are in
  `packages/ui-kit/views/settings/settings-accounts-usage.js`, which also keeps the open rows and the window chosen in each,
  since every refresh replaces the list's markup. Nothing records a real turn's readings yet, so a real account shows an
  estimate or unknown.
- **An API account's spending (#923)**: in `accounts:list`, `today` of an API account also has `models` (`[{ model, usd, tokens,
  share, complete, estimated }]`, most tokens first, `share` of the tokens) and `tokensComplete` (false when a call of the day
  reported no tokens or the ledger has a damaged line; `complete` speaks of dollars only). Each period and `balance` have
  `complete` (false when a call they count has no known cost, or with a damaged line), since `source: 'estimate'` also
  means calculated from tokens. `readBalance` keeps its answer: the balance's comes from `isBalanceComplete`
  (`packages/engine/domains/accounts/limits.js`). The screen writes "at least" and "at most" only for `complete: false`, and
  "estimate" beside every known balance, also one the service calls `official`. Update balance
  (`accounts:updateBalance`) is a dialog outside the list, which shares its code with Rename (`DIALOGS` in
  `packages/ui-kit/views/settings/settings-accounts-actions.js`): a refresh replaces the row's markup and would erase the amount.
- **The Distribution tab (#924)**: `packages/ui-kit/views/settings/settings-accounts-distribution.js` saves the strategy, the
  threshold, the reserve, the policy and the order at once with `accounts:saveDistribution` (only the key that changed), and
  an account's threshold or dollars with `accounts:setLimits`, which replaces them as a whole: each save starts from the
  account's current `limits`. Saves of one window go one at a time: a change is worked out when it is sent, on the list read
  after the save before it, so quick changes never make each other stale. Until saved it is drawn over the list (`viewOf`);
  a refusal drops the changes behind it and the page goes back to the saved values. Nothing is sent again by itself. The
  first new order under a saved strategy whose flag is off also sends `strategy: 'priority'`, else the service answers
  `order-not-priority`. The rows are not drawn again during a drag or while the list of a row's select is open.
- **The strategies and the next run's card (#925)**: the same tab offers Alternating and Smart (Beta) only with their own flag
  on (`accountsAlternating`, `accountsSmart`); a saved one whose flag is off is not offered and the radio checked is
  `strategyInForce`. A flag that changes reads the list again. The card shows the answer of `accounts:nextRun`, read with each
  list and with no timer of its own: the run, the model, the expected account and the reason, the wait, or why there is no
  forecast. `next: null` is no card; an error or a refusal is a card that says so (`data.nextFailed` in
  `packages/ui-kit/views/settings/settings-accounts-v2.js`). Every code has a text in the catalogs (`settings.accounts_v2.dist.next.*`) and
  an unknown one a general text: a new code needs one there and in the lists of `settings-accounts-distribution.js`.
- **The next run's account (#916)**: `accounts:nextRun` tells which account the first new run of the queue (a waiting child
  run, else a roadmap item, of any project) should use: the run, the provider, the model, the account and the reason, with the pick's `comparison` under Smart (#925). A run
  going back to work is passed over, since it keeps its account. The agent is the first one from the entry step on
  (`packages/engine/engine/run/first-agent.js`), settled by the constructor's own `settleAgents`; `skip:`, `agent_when` and
  transitions are not evaluated. The choice is `forecastAccount` (`packages/engine/domains/accounts/run-choice.js`): `chooseAccount` on the same
  last turn and runs in progress as a pick, with no slot and nothing written. With no eligible account the agent's fallback
  chain is tried as at the start, then the answer is the wait. Under exclusive use (#917) the first wait is the answer, with
  no fallback tried, and it does not name exclusive use. A run it cannot tell has `unavailable` with a reason (the
  list is in `packages/engine/service/areas/accounts.js`), and the next entry is not tried. It promises nothing: the issues
  are read again at the start, an account can reach its limit and another run can take the turn. The start chooses by itself
  and never receives the forecast. The start data (inputs, overrides) stays in the service, out of `runs:queue` and of the answer.
- **Accounts v2 outside a run (#914)**: with the flag on, read at each call, the Supervisor (run analysis, sessions report,
  chat, watch), Join both, the mockup designer and its review run through `supportTurn`
  (`packages/engine/domains/accounts/support-turn.js`): the general budget, the account, then `guardTurn`, before **every**
  call. The account is the live run's for that provider (analysis and watch; also when paused, never another one, and
  picked under the run's id when it has none yet), else the conversation's while it is available and no other account is in exclusive use, else a new pick that
  leaves no entry in `runs.json`. The chat and the designer save the account's id (`accountId`); an account removed or
  not available starts a fresh session from a note of the last messages (`startReason: 'account-change'`), and a session
  opened with the flag on is not resumed with it off, nor the opposite. Nothing eligible: no CLI starts and the error has
  `code` `CALL_REFUSED`, `reason` and `nextAttempt` (UTC ISO or null). A usage limit reported during the call ends it, with
  no retry on another account. The service gives the workspace, the live runs and the budget (`followSupport`,
  `packages/engine/service/index.js`). Simulated calls do not go through it. A new assistant wraps its `runTurn` in
  `supportTurn` and spreads the `options` it gets.
- **The Oracle, the Product Owner and the refactor ranking (#913)**: each real turn is `runAgentTurn(opts)`
  (`packages/engine/domains/accounts/agent-turn.js`), `supportTurn` plus a repeat. A usage limit reported during the call
  blocks that account (`recordFailure`: until the time stated, else Settings' cooldown) and the call is repeated at once, at
  most once on each other eligible account; with none left it is refused with the next attempt. A cancel, a timeout or
  any other error is not repeated and blocks nothing. A real call refused by simulation-only picks no account. Each
  Product Owner question, ranking, gate analysis and review is a conversation of its own. The Oracle's chat keeps its
  account (`accountId` in `oracle/state.json`) while its session is resumed, also when the owner pauses it; on another
  account, or when the flag changed, a new session starts from the skill, the memory and `state.md`. With the flag on the
  Oracle writes the rotation only after the answer, so a refused question leaves the saved session as it was.

### API cost sources and one-time approval

For API accounts, use the CLI amount first (including zero), then token rates. Listed Claude and Grok models can start without a price. An unrecognized model's reported amount is discarded. If a real call has no reliable amount, its unknown ledger entry stops automatic use of that account and model until a rate is set or a corrected balance supersedes the entry. This does not reprice history.

The Accounts page can approve the next paid call for one listed model on one API account. Any agent can consume it. The grant expires in ten minutes or on a configuration revision change. Selection and forecasts only read it. The final guard checks limits before consuming it, including on resumed sessions. Simulations never consume it. No limit or distribution policy is relaxed.
