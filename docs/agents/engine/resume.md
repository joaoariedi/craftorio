# Resume from a step

Resuming a run from a step: what the new run keeps, the service channels behind the dialog, and why a human gate always asks again.

- A resume is a new run (`resume: { runId, fromStep, steps, sessions, handoffs, instruction, worktree }`
  in `WorkflowRun`): the previous steps' outputs and visits, the agents' provider sessions and handoff
  notes, and the run's worktree/branch (a removed worktree: a new one from the base). `fromStep` must
  exist in the current version of the workflow; the instruction becomes that step's note.
- **A resume of a resumed run** (#446) keeps the outputs the first resume carried: the new run's
  `workflow.started` records them (`carried_steps: { id: { output, visits } }`) and `resumeSpec`
  starts from them, then the steps the run finished itself. A run recorded before `carried_steps`
  gets them from the run it resumed (`resumed_from`), while that folder is there. Prompts that read
  an earlier step's output (`steps.develop.output.files_changed`) still render after any resume.
- Service: `resumeRun({ runId, step, instruction, mock, inputs })` on the `runs:resume` channel
  (`supervisor:resume` is an alias for older clients, without `confirmGate` and `inputs`). No LLM call:
  the owner's **Resume from step…** dialog and the supervisor's recommendations both use it.
  `mock: true` resumes as a simulation; a simulated run always resumes as one; simulation-only refuses
  a real resume. An active run is refused.
- **The workflow** (#799) is found as a new run finds it (`ctx.projectWorkflowFile`): a run of a
  workflow only the repository declares resumes with no workspace copy, on the version at HEAD. One not
  accepted at HEAD is refused when the new run starts, naming it.
- **No step given** (#799): a paused run continues where it paused; any other run that did not end well
  resumes at the step it stopped at (`resumeSpec`'s `stoppedAt`: the failed step, else the last one
  started; an error its `on_error` route took on is past, so the step routed to counts), refused like
  a chosen step when a decided gate is before it. A run that ended well starts at the first step.
  Starting over stays possible by choosing the first step.
- **Inputs** (#799): `inputs` holds the ones that change, over those the run recorded. Only
  `developer_model` and `developer_effort` may change (`RESUME_INPUTS`): an input like `validation`
  decides whether a run meets a human gate. The new run's
  `workflow.started` records them and a notice says what changed; the run resumed from is only read
  (except a paused one, #789: below). A
  value the workflow does not offer is refused as at a start. A recorded agent override (the run's
  choice or a fallback) gives way to the input that decides that field; a fallback's provider goes
  with its model, and the agent's conversation too: it starts from its handoff note.
- `runs:resumeOptions({ runId })` feeds the dialog: the steps in order (visits, `blockedBy`), where the
  run stopped, the failed step, the suggested step, the worktree (and whether it still exists), the
  agents with sessions/handoffs, `limit` (the run's own, or a provider's with `providerLimit: true`, #799:
  read from the message the run failed with), `turns` (what each agent's next turn re-reads, #320), and
  `inputs` / `inputDefs` (`developer_model` and `developer_effort` when the workflow declares them;
  a value is what the developer ran on, so an override of another reader, the mapper, never shows).
- **A paused run** (#368, status `paused`): `runs:resume` without a step continues where it paused
  (summary.json `paused.step`): every step it visited is seeded from its summary (`resume.paused`:
  seedResume seeds the resumed step's finished visits too), so no finished turn runs again and the
  outputs end as an uninterrupted run's; the gates the owner answered before the pause and the run's
  `vars` are kept (it is the same work going on; #1078: `resume.vars`, recorded on the new run's
  `workflow.started` as `carried_vars`), the gate it waited at asks again. A resumed run yields once before its
  first step, so its starter hears that gate. `resumeOptions` gives `paused: { step, next, at, turns }`
  (turns: each agent's next turn, #320, a cold cache with its `cold_resume_usd`) for the confirmation.
  The roadmap's Start/Resume resumes its paused items first (areas/roadmap.js `resumePausedItems`). Only
  the owner resumes one: the Oracle's actions and `supervisor:resume` are refused
  (`refusePausedResume`), and the Night watch's `resume-paused` is never allowed.
- **A paused run once resumed** (#789): the one exception to "the run resumed from is only read". Once
  the new run started, `runs.markResumed` (`service/areas/resume.js` `markContinued`) appends
  `workflow.resumed { resumed_by: { run_id, at } }` to the paused run's `events.jsonl` and rewrites its
  `summary.json` with `status: 'resumed'` and the same `resumed_by`: the queue, the Home and the Runs
  board list the run line once, the old run folded under the new one (`resumedFrom`). It keeps its
  resume point (`resumeOptions` still offers its `paused`). The worktree cleanup keeps its folder while
  the run in `resumed_by` is live, paused or itself resumed by such a run (`worktree.js` `runState`): the
  whole chain works there. A failed or interrupted run stays as it is (#799); its resumer is derived as
  it is listed (#384 `resumedBy`).
- **Gates**: a resume never reuses a human gate's decision. A step after (in the workflow's order) a
  `human_approval` step the previous run decided is refused (`supervisor.skippedGate`): resume from
  the gate, which asks again. Gate outputs are dropped from the kept outputs
  (`supervisor.withoutGateDecisions`), so every gate reached again opens again. An agent's own
  question (#567, `needs_human` on an `ask_human` step) is never taken as answered: the answer is
  not kept (`humanAnswer` lives only in the running run), so a resume at that step runs the agent
  again and it asks again.
- **The state from the log** (#606): `runStateFromEvents(events, summary)` (`engine/run/resume.js`)
  is a pure function of a run's `events.jsonl` (and `summary.json`) giving
  `{ nextStep, visits, vars, sessions, handoffs, openGate }`, the same as the run held in memory:
  visits are the highest `step.started` visit per step, less the visit a cut or a pause left
  unfinished; `nextStep` is null once finished, else `summary.paused.step`, the gate left open, or
  the step started or routed to last; `vars` come from `carried_vars` and `step.transition.set`; sessions are each
  agent's latest persistent one (never the orchestrator's); handoffs each agent's latest note; the
  open gate an `approval.requested` with no `approval.resolved`. It reduces the longest real run
  (4117 events, 5.4 MB) in under 1 ms (parsing the file takes ~30 ms), so the engine keeps its
  in-memory state while running and reads it back only at start-up; a per-step reducer is a follow-up.
- **Recovery vs resume** (#607). *Recovery* is the app continuing a run it died in, by itself, at
  start-up (`setWorkspace`: the app and `npm run serve`; `service/areas/recover.js`): a run the
  active-run marker names, without `summary.json`, `interrupted`, whose `owner.json` heartbeat is
  stale, continues **in its own folder with its own id** (and so its own worktree) at its last
  finished turn, with no dialog. `recoveryStateFromEvents` adds to the state above each step's last
  output, each session's last snapshot (turns, tokens, cost: `summary.json` adds up the same
  figures as a run without a crash), the event/session/gate counters and the turns the crash cut
  (several in an `agents:` step). The run records `run.recovered { step_id, after_seq, gate,
  kept_gate?, lost_turns }`, never a second `workflow.started`; in the reduction it closes the gates
  opened before it except `kept_gate`. #451: a run that waited at a workflow gate keeps that gate as
  it was (`restoreGate`, gates.js: same id, message and `requested_at`, its timeout counted from
  then), open before `run.recovered` so the index reopens it from that event; no `approval.requested`
  and no second `step.started` (nothing wakes the Oracle or notifies again), no supervisor retry and
  no new `check:`. The recovery never answers it. An agent's question or an engine gate is still
  asked again with a new id (`openIndex({ recovering })` does not close it as interrupted). Each cut turn is recorded as a
  `session.attempt_stopped` (#233: its stream's usage priced, else `cost_usd: null`,
  `cost_not_recorded`), its ephemeral session closes, and that agent's next turn of the step gets
  the `<previous_attempt>` block (factor 9) after its prompt. A persistent session continues on the
  account that opened it (#312); an account gone since leaves it behind and the agent starts from its
  handoff note. With Accounts v2 (#908) the flag comes from the run's own `workflow.started` (`accounts_v2`; absent: off),
  never from Settings, and the accounts from its sessions' `account_id`, found by id in `accounts/config.json`: a renamed
  account and the CLI's default folder (`dir: null`) go on, a removed one is picked again. The run is recorded again in
  `accounts/runs.json` under the new process (`renewAccounts`). A run closed while it waited for an account (#912,
  `accountsFromEvents`) goes on waiting with the same `reason` and `next_attempt`, makes no call of that agent before
  then, and chooses at once when the time already passed. A wait that came from exclusive use (`exclusive_use`, #917) keeps
  its account's id, so it ends within a minute after exclusive use does, or at once when that happened with the app closed.
  Its `next_attempt` can be the end of exclusive use, so the return of the limited account is read from `limited_until`. Its log also says which accounts it knew were out and which it
  left: it never goes back to one of those without a new choice, and a run that had switched stays on its new account. *Resume from step* is a new run: it reads the current flag
  and picks again, and continues a conversation only on the account that opened it, compared by id when both sides have
  one (`sessionAccountIds`), else by name. A run that waited for the machine's suite slot keeps its place in the line (#645,
  [machine-slot.md](machine-slot.md)). A run that cannot start again (a busy slot, low
  memory, the budget) gives `owner.json` back, stays `interrupted` and is reported at once. Never a second copy: a run another live
  process owns is left (#112; #7: a terminal run, `scripts/run.js`, owns its folder too; the engine's
  `refuseLiveWorktree`, `packages/engine/engine/run/checkout.js`, never reuses a resumed run's worktree
  while its owner is alive or, with no owner file at all, while live processes run there: listed, never
  stopped; the processes stopped after a step spare other live runs' owners and their trees); the process claims `owner.json` in the same tick as the check, so a
  second service started next sees it alive. Not recovered: real runs under
  `CRAFTORIO_SIMULATION_ONLY=1`, child runs (their parent's step runs them again), finished runs;
  they stay `interrupted` and are reported. Known gaps: `max_visits` counters and the step timing
  start from zero, and a mock run's simulated answers count from the first again.
  *Resume from step* stays the owner's path: a new run with a new id, refused while the run is live
  (a recovered one included), working once it ended.
- **An orderly stop** (#651: `service.shutdown`, i.e. a restart, an update or the app closed) leaves its runs as
  a crash does, and the next start recovers them the same way. `run.stop({ restart: true })` records
  `run.stopping { by: 'restart' }` first, then the run ends with no `workflow.finished` and no `summary.json`
  (`leaveForRestart`: its worktree processes stopped, its files, commits and uncommitted changes untouched, the
  active-run mark kept, `owner.json` given back). What comes back:
  - **the cut turn**: the turns the stop ended (their `session.attempt_stopped` or `session.closed` after
    `run.stopping`) are lost turns with `recorded: true` (the stop counted their cost; the recovery records no
    second attempt). The agent's next turn of the step gets `<previous_attempt>` with what it was doing, the
    commits since the step began (`git log --since` its `step.started`) and the files changed and not committed
    (`git status`), read when that turn starts (`lostTurnNote`). A crash's lost turn gets the same block.
  - **the conversation**, when it can be: the cut turn's stream named its provider conversation (the `session`
    item); a new session of that agent at that step continues it (`continueCutConversation`) when its provider
    resumes one by id (`resume_args`, e.g. `claude --resume <id>`), on the same provider and account, in a real
    run. Never `--continue` (the folder's last conversation: several sessions share a machine). Otherwise the
    agent starts from the block above.
  - **a run with no step yet** (`notStartedYet`: no step started, routed to or recovered at) starts from its
    first step (`startStepId`), by itself. Not a run of Resume from step (`resumedNotStarted`: its
    `workflow.started` has `resumed_from`): its first step would redo the steps it carried in the same worktree,
    and the owner's instruction, images, confirmed gate and conversations are not in its log. It stays
    interrupted, reported, and Resume from step continues it.
  - **the accounts out**: `<workspace>/accounts-out.json` (`{ "<provider>|<account>": "<ISO time it is back>" }`,
    `accountsOutFile`, run/accounts.js) keeps which accounts are out and until when; every run reads it before
    choosing an account, so the recovered run (or any other) begins on the next one. A simulation's entries are
    its own (`simulation:` keys).
  - **a stop asked by the person** (Stop on the run, or the engine's own stop: a limit, the Oracle) records
    `run.stopping { by: 'owner' }`: such a run is never recovered (`stopOf`), even when the app closed before
    that stop ended.
