# Providers

Turn timeouts, per-run agent overrides, fallback chains, limits per model, retries and other provider details.

- **The provider registry (#348)**: what differs per CLI lives in one adapter each, in
  `packages/shared/providers/` (`claude.js`, `codex.js`, `grok.js`, and `mock.js` for the simulation), listed
  by `packages/shared/providers/index.js`. The registry is the only place that maps the CLI names / adapter
  ids (`claude`) to the provider types of the workflow YAML (`providers.<name>.type`): `resolve(key)`
  finds an adapter by id, type, CLI name or model name (its `modelPrefixes`), `byId` / `byType` by
  exactly one of them, `clis()` lists the CLIs. An adapter carries its id, type, label, short name,
  robot, models and model prefixes; for a CLI also its workflow provider `definition` (what the
  Builder writes), `resumeArgs`, `imageInput` (`read`, `flag`, `record` for the mock, or none),
  `isolationArgs` (the flags per capability set, called by `capabilities.providerArgs` with its
  helpers), the stream parser `parse(event, emit, acc)` (`parse.flush` when it buffers deltas), the
  usage-limit `quotaPattern` and `usageLimitMessage` (`isQuotaError`, the simulation's
  `usage_limits`), the sign-in error's `signInPattern` (`isSignInError`, #900), feature flags (`requestLimit`: max_requests enforced per turn; `enforcesDenyRules`;
  `costReported`), where its conversations are (`sessionsDir`, `modelsCache`), how a folder is
  trusted (`trust`) and its interactive arguments for the Sessions screen. `runTurn` runs a CLI with
  its adapter's parser, or the simulation. The adapters are dual-load modules: the renderer gets
  `window.Providers` (`window.ChatModels` and `RunChatModel.providerType` read it). The workflow
  YAML's `providers:` and `agents.<name>.provider` formats did not change, and
  `test/providers/provider-args-snapshot-348.test.js` holds every command line built per provider, capability
  set and session mode. Adding a provider: the code map's "A provider".
- **Where a turn's cost comes from (#369)**: the CLI's own figure when it reports one (Claude Code's
  `total_cost_usd`, the difference with the session's previous total, #233; Grok), else the tokens ×
  the model's price (`packages/shared/session-cost.js` `sessionCost`: input, output, cache read, and cache write at the
  model's `cache_write` price, else 1.25× input for a 5-minute cache and 2× for an hour). A model's
  price is `settings.prices[model]`, else the adapter's `prices` table (`priceOf`; Claude:
  `claude-haiku-5-5`). One exception: when Claude Code does not know the model it runs, it writes
  `[claude-code:unrecognized_model] {"model":...}` to stderr (the adapter's `parse.stderr`) and prices
  the turn at another model's rates. Such a turn is priced by the app from its tokens at the session's
  cache tier (`priceUnrecognizedTurn`, `packages/engine/engine/run/costs.js`): its `session.message_received`
  carries `cost_source: 'tokens'` and the CLI's figure as `cli_cost_usd`, the session snapshot a
  `cost_estimate` `{ source, model, cli_version, cli_cost_usd, unknown_cli_usd? }`. With no price for the model its cost
  is unknown (`cost_usd: null`, `cost_source: 'unknown'`, `cost_note: 'no price for <model>'`) and the
  run's `max_total_cost_usd` and the budgets count the CLI's figure, so a limit is never skipped. The
  run log warns once per model (`kind: unrecognized_model`, with `claude update`). Turns of models the
  CLI knows keep its cost exactly; past run records are not rewritten.
  A total never counts such a turn as zero (#72): a session's, a run's (`summary.cost_usd` with
  `cost_approx`), the roadmap's, the header's and Usage's totals add the CLI's figure of the turns with
  no price (`unknown_cli_usd`; older records: `cli_cost_usd` of a `source: 'unknown'` session) and are
  marked "≈", by one rule, `packages/shared/session-cost.js` `runCost`, the renderer's too. A run
  recorded before is totalled again from its sessions; a price added later does not change it.
- `timeout` (agent or `defaults`): the limit of one turn, default `30m`; the process is killed
  when it runs out. It may be a template rendered with the run's context (`turnTimeout`), e.g. the
  software-development workflows give grouped runs more time:
  `timeout: "{{ (30 + 10 * ((inputs.issues | length) - 1)) | clamp(30, 60) }}m"` (30m for one
  issue, +10m per extra issue, at most 60m). `clamp(lo, hi)` is an engine filter. The value used
  is in `session.message_sent.timeout_ms`. It is multiplied by the agent's model's
  `timeout_factor` (`models`, below).
- **Per-run agent overrides (#262)**: WorkflowRun's `agentOverrides: { <agent>: { provider?, model?,
  effort? } }` (run:start's, the Start drawer / Assign dialog / roadmap item Edit "Agents" section,
  `packages/ui-kit/agent-overrides.js`; a roadmap item keeps them, the Assign's included) replace the
  workflow's resolved values for that run only (`applyAgentOverrides`, after the templates; an unknown
  agent or provider throws; `effort: ''` clears it). workflow.started records `agents` (what each agent
  runs on) and `agent_overrides` (what differs); a resume applies them again, plus the fallbacks taken
  (`resumeSpec`). No workflow needs its own `*_model` inputs: ai-development-local-hero's
  `developer_model` stays as one case of it, its 3x timeout now from `models`.
- **Fallback chains (#262)**: `fallbacks: ["<provider>:<model>", ...]` on an agent or in `defaults`
  (the agent's wins; `loadWorkflow` refuses an entry that is not `provider:model` or names an undefined
  provider), else Settings' `providers.<provider>.fallbacks` (WorkflowRun's `fallbacks` option) for the
  provider the agent runs on. A turn that fails with a quota / credit / usage-limit error
  (`isQuotaError(type, message)` in providers.js, per CLI: Claude "usage limit reached", "Credit balance
  is too low"; Codex "You've hit your usage limit", "Quota exceeded"; Grok "used all available credits",
  "spending limit") is not retried on the same provider: `agentTurn` closes the session, moves the agent
  to the next entry (`nextFallback`; an entry with an undefined provider is skipped with a warning) and
  reruns the turn in a fresh session (system prompt + the agent's handoff note), emitting
  `agent.fallback { agent, step_id, from, to, reason }` (a `run` notice, event `fallback`). The agent
  stays there for the rest of the run (`wf.agents` and `ctx.agents` updated); the new session records
  `fallback_from: { from, reason }`. Other errors keep the retry below. No entry left: the step waits
  for the limit's reset (#584, with or without accounts: gates-and-run-end.md); out of credits with no
  reset time (`isCreditsOut`: "Credit balance is too low", "used all available credits", "spending
  limit"…) fails with the provider's message. A fallback reruns the same turn, so no step or gate is
  ever skipped. Simulation: `mockSequences.usage_limits: ['<provider>' | '<provider>:<model>', ...]`
  makes every turn on a listed entry fail with that CLI's usage-limit message (the hint carries the
  agent's own provider; a simulated session records it as `simulates`, shown instead of `mock`);
  `mockSequences.credits_out`, the same keys, with "Credit balance is too low" (a run that fails).
- **Accounts per provider (#312)**: Settings' `providers.<provider>.accounts: [{ name, dir, enabled }]`
  (WorkflowRun's `accounts`, from `settingsAccounts` in `packages/engine/service/areas/runs.js`; an account without
  `enabled` counts as enabled) are config folders of the same CLI, in order (`packages/engine/engine/run/accounts.js`).
  A new session runs on the first enabled account that is not out and records it (`session.account`,
  shown in the run's cost breakdown); the folder reaches the CLI as described in capabilities.md. A
  quota error on an account comes **before** the fallback chain: the account is out until the reset
  time the message gives (the adapter's `quotaReset`, read by `quotaResetAt`; a time already past
  counts as none) or for Settings' `accountCooldownMinutes` (60 by default), the session closes and the
  same turn reruns at once in a fresh session (handoff note) on the next account of the **same**
  provider, emitting `agent.account_switch { agent, step_id, provider, from, to, reason, until }`. The
  agent stays on that account for its later turns. Only after the provider's last account does the
  chain above apply (owner, 2026-10-13); with no chain the step waits for credits (gates-and-run-end.md).
  The app never switches provider by itself (owner, 2026-10-08). A resumed run continues a session
  only on the account that opened it. Simulation: a `usage_limits` entry `'<provider>@<account name>'`
  limits only that account.
- **Accounts v2 (#908, #909, #911, #913, #914)**: with the flag `accountsV2` on, a run's turns and the calls outside a run (the Oracle,
  the Product Owner, the refactor ranking, the Supervisor, Join both, the mockup designer) do not follow the item above: the owner's distribution picks the account
  and each call is checked and recorded ([accounts-v2.md](accounts-v2.md)). At a limit a run switches account, then takes
  the chain above, then waits (#912), also when out of credits or at an API account's own limits.
- **Accounts outside a run (#896)**: with Accounts v2 off, a turn whose caller gives `runTurn` no `accountEnv` (the Product Owner,
  the Oracle, the supervisor's chat, watch and reports, the mockup designer, Join both) follows the same
  accounts (`packages/engine/engine/turn-account.js`), read from the open workspace's Settings at each turn.
  A usage limit marks the account out in the same `accounts-out.json` as the runs and repeats the turn once
  on each enabled account left. All disabled: the turn is refused before the CLI starts, naming Settings (a
  run uses the CLI's default folder). All out: it fails at once with the time the first one is back (a run
  waits). No account registered, or Grok: the CLI's own folder. A caller that resumes a session records its
  account (`turnAccountName`) and gives `sessionAccount` and `freshPrompt`: another account, or a session
  saved with none, starts a fresh one (`startReason: 'account-change'`). A new assistant needs nothing else.
- **Sign-in errors (#900)**: `isSignInError(type, message)` (`packages/engine/engine/provider-limits.js`)
  tells an expired or missing sign-in apart from a usage limit (`isQuotaError`) and from credits that
  ran out (`isCreditsOut`), by the adapter's `signInPattern`. It reads the CLI's own message, not the
  stderr tail after it (`STDERR_TAIL`), where an MCP server's 401 may show up. It only classifies: no turn, retry or
  account switch reads it yet. The patterns come from sample messages; no expired session was
  provoked on a real CLI, and Grok's wording is assumed.
- **What each CLI tells about an account (#900)**: see the table in
  [What each CLI tells about an account](#what-each-cli-tells-about-an-account-900).
- **Limits per model (#262)**: a top-level `models: { <model id>: { timeout_factor?, max_total_cost_usd? } }`
  (and Settings' `models`, the WorkflowRun option; the workflow's entry wins per model). `turnTimeout`
  multiplies by the agent's model's `timeout_factor`; the run's cost limit (`maxTotalCost`) is the
  largest of `orchestrator.limits.max_total_cost_usd` and the `max_total_cost_usd` of the models its
  agents run on now (a workflow without a cost limit keeps none).
- `retry.max_attempts` (+ `backoff`, `initial_delay`): a failed turn (timeout, crash, retryable
  error) runs again. A killed process writes no handoff note, so the next attempt starts with a
  `<previous_attempt>` block: the failed attempt's tool calls with the first line of each result
  (`attemptSummary`, last 60 calls; log kind `attempt_summary`), so it continues instead of
  re-orienting. The mock's `sequences.timeouts: { step: n }` kills the first n attempts.
- A step output's `preexisting_failures` (`[{ test, file, reason }]`, the test step of the
  software-development workflows): tests that also fail on the base. They don't block the step;
  the engine logs them (kind `preexisting_failures`, warn) and lists them in
  `summary.preexisting_failures` for the owner (follow-up issues). Mock: `sequences.preexisting_failures: true`.
- Schema retries: ephemeral and handoff agents answer retries in a fresh session → the engine
  resends the task, the previous answer and the schema (`retryPrompt`).
- Claude local transcripts repeat each message while streaming: dedupe by message id + request id.
- The app still runs one workflow at a time; the CLI (`npm run run`) can run the same project
  concurrently thanks to worktrees.

## What each CLI tells about an account (#900)

Checked on 2026-12-15, on Linux (WSL2). **Paid calls made for this check: 0** (asked on
2026-12-15, the owner chose not to make them now; the rest goes to a follow-up issue). CLI versions: **not recorded** for Claude Code, Codex and Grok (the
unattended run may not start the CLIs, not even `--version`).

- **Proved**: seen in a real CLI's output, named in the cell.
- **In code**: the app already reads it from that place, but this check did not confirm it on a real account.
- **Not verified**: no proof. Screens show "unknown", never zero or unlimited.

| Fact | Claude Code | Codex CLI | Grok Build |
|---|---|---|---|
| API sign-in | Claude Code 2.1.346 on Linux: the CLI offers `claude auth login --console`. An existing Console profile returned a billing error (insufficient credit) on one owner-approved Haiku call at zero reported cost. On Linux, a new isolated profile accepts a masked API key verified with GET /v1/models. The owner confirmed a real key connected. This stores primaryApiKey in the local Claude Code profile (.claude.json, plaintext, mode 0600). Removing an account retains the profile. Browser login on other platforms still needs manual confirmation. In code: `ANTHROPIC_API_KEY` counts as signed in (`claude-auth.js`) | Not verified | Not verified |
| Balance | Not verified; the event below carries none | In code: `rate_limits.credits.balance` of the rollout files (`codexPlan`, `local-usage.js`) | Not verified |
| Percentage | **Proved**: `rate_limit_event`, `rate_limit_info.unifiedWindows.five_hour` and `.seven_day`, `utilization` (0 to 1) | In code: `rate_limits.primary` / `.secondary`, `used_percent` (0 to 100) | Not verified |
| Renewal time | **Proved**: the same windows' `resetsAt` (epoch seconds). In code: the limit message (`quotaReset`) | In code: `resets_at` (epoch seconds) of the same windows, and the limit message (`quotaReset`) | Not verified; the known limit messages name no time (`quotaReset` gives null) |
| Account type | Not verified: the event names no plan or credential type | In code: `rate_limits.plan_type` | Not verified |
| Expired session | Sample messages only (`signInPattern`) | Sample messages only | Assumed messages only |

**Claude's proof**: the `stream-json` output of the ordinary Claude turns of the run that made this
change (no extra call). The parser hands the event on as a `raw` stream item.
`packages/engine/domains/accounts/readings.js` (`recordClaudeEvent`, #904) interprets it; no run hands it the event yet.
It was seen with one account, whose type was not checked: an API account may not send it.

**Evidence of the account type** (spec D12): none is accepted yet. `plan_type` is the candidate for a
Codex subscription. A credentials file, an environment key or the presence of usage windows does not
prove a type. Until a row is proved, the owner confirms the type.

Subscription usage comes from Claude Code get_usage or Codex account/rateLimits/read. Only reported windows are displayed. A normal API key does not provide a credit balance here. Prepaid progress starts at the amount the owner enters and subtracts locally recorded charges. After outside spending or a top-up, enter the current balance again. An explicit insufficient-credit response sets the operational balance to zero. The optional accounts/balance-references.json preserves only the progress reference, never credentials.

**macOS**: the test with two Claude accounts is **missing** (no Mac in this check). The sign-in lives in
the Keychain, not in the account's folder, so the limit of **one Claude account on macOS** stays.

**Connection types that must not be offered** until their row is proved:

- Codex API account
- Grok API account
- a second Claude account on macOS
- a second Grok account, on any system (the CLI has no known variable for its folder)

**To finish the check by hand**: get the owner's consent first; note each CLI's `--version`; per CLI,
make one minimal call with the subscription and one with an API key, and read the facts above from its
output; then read the error of a signed-out folder. Update the table, the count of paid calls and the
date. Never paste a credential, an account name or an e-mail here.
