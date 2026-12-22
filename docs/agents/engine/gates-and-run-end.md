# Gates, loops and how a run ends

Human gates (feedback, choices, summaries), the supervisor, refused tool calls, waits, how a run ends and ships, and the bundled workflows' rules for several issues.

- Human gates can ask for free text (`feedback: true | { label, placeholder }`): `output.feedback` and the
  run-wide `feedback` list in templates (`approval:resolve` takes `feedback`). `previous_step` = the step that
  ran before. Gates are answered inside their run: the run chats inline, or the gate card on the Run screen (no dialog).
  `approval:resolve` also takes `images` (#129): copied into `<run_dir>/attachments/<gate>-feedback/`,
  recorded in `approval.resolved.attachments`, and given to the next agent step only (all agents of
  a fan-out). They never decide anything: the answer stays the owner's choice.
  `runs:resume` takes `images` too (#130, pasted into the instruction): `resume.images`, checked in
  the constructor, copied into `<run_dir>/attachments/<step>-instruction/` at start and given to
  the first agent step like gate feedback images.
- A gate choice with `feedback_required: true` (needs the step's `feedback`) is refused without a
  text: `resolveApproval` returns false and the gate stays open. `local_preview: true` on a gate
  offers Run locally (see worktrees.md); `diff_base: <ref>` (a template) offers Show the diff
  (`git diff <ref>...HEAD` in the worktree, read-only terminal). `approval.resolved` carries `wait_ms`; the summary's
  `timing.gates` / `timing.gate_wait_ms` hold the owner's time at gates, apart from agent time.
- Gate texts in the interface language (#70): a choice names catalog keys (`label_key`, `help_key`, the latter a
  template too), read by the screens at every draw and by the engine when the gate opens (the record's
  `label` / `help`); a `summary:`, `recommend:` or `message:` wraps each sentence in
  `{% filter translated('engine.key', { name: value }) %}English{% endfilter %}`: the YAML's text in English, the
  key's in another language, as of when the gate opened. A `recommend:` keeps its `<answer>: ` outside the filter.
  Reports and a test's output (`suite_failures`, `suite_lines`) stay as the step wrote them.
  #165: a whole message can come from the catalog instead: `message_key` + `message_params` (name → template,
  rendered with the run's values) give the key's text in another language; English, and a key no catalog has, keep
  the rendered `message`. A choice's `label_key` may be a template too, and `label_params` / `help_params` carry the
  run's values its text names (the record keeps them, the screens call `t(key, params)`). The feedback field takes
  `label_key` / `placeholder_key`. `workflow-catalog-keys-165.test.js` fails when a bundled workflow has a step,
  input, choice, help, feedback or message without its key in every catalog.
- Gate summaries (#213): every gate's card shows a short summary first, the message collapsed in
  its Details. A workflow declares it per gate, all templates rendered with the run's context:
  `summary:` (Markdown; its first line is "What happened", the next lines the status per issue,
  at most 6), `recommend:` (`"<answer>: <reason>"`, answer `approve` / `reject` or a choice id; any
  other text is a reason without an answer), `approve_label` / `reject_label` / `approve_help` /
  `reject_help` (an Approve / Reject gate's buttons: what they say and what they do) and `help` on
  each choice. Filters for summaries: `issue_lines` (one ✔ / ✖ line per issue of a developer's
  `done` or a verifier's `verdict` output; `issue_lines('not_done')` keeps the failed ones),
  `suite_lines` (a suite output's failing tests, its pre-existing failures as a count, #211) and
  `one_line(n)`. The engine stores `brief: { headline, body, recommendation: { answer, label,
  reason, source }, options, user_action? }` on the gate record and its `approval.requested` event,
  plus `approve` / `reject: { label, help }` on an Approve / Reject gate and `help` on choices
  (packages/engine/engine/gate-summary.js). Without `summary:` (and on engine-made gates) the headline is the
  first two sentences of the message; a summary that fails to render is logged and left out.
  Every gate also carries `shape: { what, recommend: { option, reason } | null, no_recommendation?,
  options: [{ id, consequence }], before?, details[], status }` (#438, packages/engine/engine/run/
  gate-shape.js): line 1 what happened, line 2 the recommendation, one consequence per option,
  details collapsed. `checkGateShape` runs before the gate opens (line 1 ≤ 30 words, a recommendation
  that names an existing option or says what is missing, one consequence per option, no long
  paragraph outside details, banned patterns, English prose in a pt-BR gate); agent text that fails
  is repaired once, a template that fails breaks a test. The supervisor's diagnosis maps to it:
  `what`, `recommend` (option + reason), `options` (one consequence per button) and `details[]`
  (its reasoning, only in details); it wins over the workflow's `recommend:`. Options keep one
  order (move forward first, Stop the run last); the card pre-selects the recommended option and
  answers with one Confirm button. An answer opposite to the recommendation asks once to confirm. The notification, the
  toast, the roadmap's waiting badge and the Oracle's wake line use the headline.
- Agent-raised gates (#567, 12-Factor Agents factor 7): an agent step with `ask_human: true` (one
  agent, an `output_schema`; load refuses it otherwise) gets the shared `needs_human: { question,
  options: [{ id, label }], default }` fragment in its schema (`NEEDS_HUMAN_SCHEMA`,
  packages/engine/engine/run/outputs.js). An answer with a question (`agentQuestion`,
  packages/engine/engine/run/gates.js) ends the visit (`step.finished` with `needs_human: true`, its
  output kept in `steps.<id>.output`, no transition) and opens an engine-made gate of the step:
  message = the question and the agent's default, choices = the options (a single "Send my answer"
  without any), free text; `approval.requested` carries `by: 'agent'`, `agent` and `kind:
  'decision'`. The answer (`{ question, choice, label, feedback, default, by }`) is `{{ human_answer
  }}` in the step's next prompt and a note appended to it, whatever the session mode; the step runs
  again (`step.transition` to itself, `when: needs_human`) and its transitions run after that
  turn. A yes answer (auto-approve) takes the default. Never automated: the supervisor, the Night
  watch, the Oracle and a pause never answer it; a resume runs the step again and the agent asks
  again. A second question in a row (`STALL_QUESTIONS`, packages/engine/engine/run/supervision.js) is
  a stall (`repeated_question`): the supervisor on call may `continue` with the agent's default
  (`supervisor.decision` and decisions.tsv, never `approval.resolved`) or `user_action`; blocked,
  off or past its limits, the gate opens. Without `ask_human`, `needs_human` is an ordinary field and
  a `warn` log. Bundled opt-in: `develop` of software-development; mock: `mockSequences.needs_human:
  { <step>: n }` asks on the first n visits.
- The delegated answer (#1128, packages/engine/engine/run/delegation.js): an `ask_human` step may declare
  `delegation: { test_writer: <step>, then: <step>, blocked: <gate>, when: <expr> }` (load checks that
  test_writer is another single-agent step of another agent, then exists, blocked is a gate). Its
  `needs_human` then also offers `delegate: test_writer` (an enum) and `paths`. When the question asks for
  the hand-off (that field, or an option of the agent naming the test writer), the gate gets the engine's
  reserved choice `engine:delegate_test_writer` first and loses the agent's own hand-off options; it is
  never the default, so a yes (auto-approve), a timeout or the supervisor never take it, and an agent's
  option id or the feedback text never routes the run. The owner picking it ends the question with
  `step.transition` to the target (`when: needs_human: delegated`): its prompt scope has `delegation: {
  from, agent, question, paths, owner, then }`, its turn runs with `edits_code: false` (its test and
  support files only, `e2e-suites.json` included; the asking step's protections are unchanged), its
  usual output stays in `steps.<id>.output` (the answer is `delegated_output`). A commit goes to `then`
  (`when: delegation: committed`, feature: `rule_check`, whose routes and `check_returns` are unchanged);
  the asking step does not run before. Guard: one hand-off per check round (`st.delegated`, cleared when
  the `then` step's output is not `fail`). Impediment: the target missing, off (`skip:` or `when`), a
  second request in the round, or a target turn with no commit opens an engine gate on the asking step
  with the reason (`log` kind `delegation_blocked`): `check` (to `blocked`, feature: `check_failed`),
  `agent` (the step runs again with the reason and the owner's text as `human_answer`) or `stop`.
  Bundled: feature's `develop` → `acceptance_tests`, when the project has a test command.
- `save_to_issue: <choice id>` on a gate (#125, writer-reviewer's `decide` / `out_of_rounds`): when the
  run has an issue, the gate's event carries `save_to_issue: { choice, issue }` and the UI adds
  "Accept and save to issue #n". It answers that choice (transitions unchanged) with `intent:
  'save_to_issue'` (`approval:resolve` takes `intent`; `approval.resolved` records it). When the run
  ends with success the UI opens the Save to issue preview: nothing is written before it is confirmed.
- Validated mode (`inputs.mode == 'validated'` in both software-development workflows):
  `develop` → `developer_check` while `vars.owner_validated != 'yes'` (set by the gate's
  approve/changes transitions) or `inputs.validate_every_round` (a boolean); the developer's
  prompt shows the change request when `previous_step == 'developer_check'`. Template filter
  `git_commits(base)` lists a folder's commits for a gate message (empty without a folder);
  `git_log_stat(base)`, `git_tags(n)` and `project_version` (package.json / pyproject.toml) give a
  folder's `git log --stat`, its last tags and its own version (#290, release.yaml's `review`; '' on failure).
- `orchestrator.supervisor: { enabled, max_interventions }` — per step 2, per run 6.
- Supervisor on call (#41): `orchestrator.supervisor.on_call` (default true), `max_cost_usd`
  (default 5, the supervisor sessions' cost per run), `effort`, `model` (default Opus 5.5 on
  Claude), `stall: { same_output: 3, slow_factor: 3 }` (0 = off). A gate's `kind` is `decision`
  (default: the person's choice, never answered by the supervisor) or `escalation` (failure gates,
  `on_exhausted` targets; not with `check:`). Before an escalation gate opens, `superviseEscalation`
  asks it (`onCallPrompt`, `onCallSchema`): `retry` the step before the gate / `resume` an agent
  step already visited (instruction → `supervisorNote`), `route` one of the gate's answers
  (output `by: 'supervisor'`), `user_action` / `escalate` → the gate opens with its diagnosis
  under the message and in `approval.requested.supervisor`. Over its limits the gate opens with
  its last diagnosis (#646: marked as old once the commit or the error changed). #124: the supervisor's `route` is applied alone only when it is the gate's
  recommended answer, an answer whose transition merges and pushes nothing (ends the run as not
  successful, or goes back to a step already visited), or the last suite's failures were all
  confirmed pre-existing by the engine on the base (#211, `preexisting_failures`; an agent's report
  is not evidence). Any other answer is held back (`supervisor.decision` action `escalate`, `held:
  unsafe | unconfirmed`) and the gate opens with it as the recommendation (`safeGateAnswer` in
  `run/supervision.js`); an applied one carries `safe` and `step.finished.output.reason`, and the
  morning summary lists it. Stalls (`checkStalls` after an agent step, `watchSlowStep` while it runs):
  same `repeatKey` N visits in a row (not /loop iterations; #121: the decision fields plus the
  findings and, for an author step, `commit_sha` (else the worktree head), `summary`, `notes`,
  `files_changed`; a step's `stall: { same_output_fields: [...] }` replaces that list, as `develop`
  does; the findings of the step it came from are part of the key, so a fix round answering new
  review findings never repeats; a fan-out step, e.g. `code_review` (#151), is keyed per agent
  from `output.results`, `ui_findings` included), 5+ refused calls in a row, a visit
  `slow_factor`× the median of its earlier visits (min 10 min), a blocked /loop. Each is a `log`
  warn `kind: stall` (blocked loops keep their `loop_blocked` warn); `superviseStall` decides
  `continue` / `retry` / `resume` / `user_action` (a raw gate: retry, continue, stop), except when
  the next step is `end`/`fail` or an escalation gate. A slow visit wakes it at the threshold
  (`superviseSlow`, `SLOW_ACTIONS`): `wait` (checked again at twice the run time), `interrupt`
  (stops the step's running turns via `liveTurns`, the step runs again with the instruction;
  not on parallel steps) or `user_action` (a warn `kind: user_action`, the step keeps running).
  Exhausted loops (`noteExhausted` in `applyCounters`/`loopWait`): before an `on_exhausted`
  target that is a step, `end` or `fail`, `superviseExhausted` (stall signal `loop_exhausted`);
  at any gate target, `superviseEscalation`, where a decision gate gets no `route` (only
  retry/resume/user_action/escalate). Sending the run back grants one more round (`refund`).
  Every intervention: `supervisor.decision` (`kind: escalation | stall`) and a `supervisor` row
  in `decisions.tsv`.
- Refused tool calls: `isPermissionDenial` (providers.js) spots allowlist refusals in the stream
  ("requires approval"); 5+ in a row in one turn → `log` warn with `kind: permission_denials`
  (supervisor timeline, run chat). A `/loop` stops after `loop.max_blocked` (default 3, 0 = off)
  blocked iterations in a row → `goal.on_exhausted`, with a `loop_blocked` warn and an
  `orchestrator` row in `decisions.tsv`. Blocked = no tool call ran, or calls were refused and the
  enum/number/boolean fields of the answer (`decisionKey`) repeat. A delegation resets the count.
  Simulate with `mockSequences.permission_denials: { step: n }`.
- How the `ci` step waits for a pull request's checks, and its gate (#646): [ci-wait.md](ci-wait.md).
- `wait: { probe, target, output?, infra_output?, grace? }` on a single-agent `/loop` step (`loadWorkflow`
  validates it): when the step loops back to itself without a delegation or supervisor note,
  `pollStep` runs the probe (`packages/engine/engine/probes.js`, `gh`/`glab`, no tokens) instead of the agent.
  `pending`/`unchanged` (and `none` within `grace`, default 10m after the agent's last turn) →
  `loopWait` again (never counted as blocked); `passed` + `output` → the agent's last output with
  `output` over it, validated, then `finishStep` (goal + transitions, `step.finished` with `probe`,
  an `orchestrator` row in `decisions.tsv`); `quota_exhausted` (pr_checks on github.com with no
  check started on a private or internal repository, when the `actionsQuota` constructor option
  says the owner's Actions minutes ran out; #441: a failed, failing or pending check never does) + `infra_output` → the same, with `infra_output` (its templates see
  `probe.detail`; `software-development` routes it to `ci_failed` as `failure_class: infra`);
  anything else, or a probe error (`probe_error` warn) →
  the agent turn, whose prompt says why (`st.probeNews`). `none` + `no_trigger_output` (#184): before the
  grace, the worktree's CI triggers are read on the run's branch (`engine/ci-triggers.js`, `ciRunsOnPrs`,
  once per visit); with no trigger for the PR/MR, the step finishes at once with `no_trigger_output`
  (no grace, no agent turn). `pr_changes` compares a fingerprint
  taken right after each agent turn (`afterAgentTurn`). `pr_checks` (#397): `failing` (GitHub: a check
  failed while others still run, its log not served yet) polls like `pending`; a failure handed over
  becomes the baseline (`st.probeBaseline`), so the same fingerprint later is `unchanged` (no agent);
  `runner_failed` (every failed job's log matches `RUNNER_FAILURES`) → the engine runs the probe's
  `reruns` (`gh run rerun --failed`, the machine's `prCommand`) once per head commit and visit, action
  `rerun`, and a second one reaches the agent. `runner_failed` is only read without the PR watcher's
  snapshot (#402): a real run's `pr_checks` wait always asks for the snapshot, and the watcher's
  `classifyFailure` then re-runs the jobs itself (`machine.rerunJobs`). Both read the one
  `RUNNER_FAILURES` list (`engine/check-logs.js`): extend it there. Probe polls do not count as visits
  (mock sequences stay per agent visit). Events `step.probe`; `summary.probes`. The `probe`
  constructor option replaces the run's machine adapter's (tests); simulations use `MOCK_PROBES`
  (packages/engine/engine/machine-actions.js) or
  `mockSequences.probes: { step: [states] }` (#402: an object item is the whole result, e.g. `{ state, detail, snapshot }`).
- #402 the PR watcher (`engine/pr-watcher.js`, no model): a `pr_checks` poll also reads the PR/MR's snapshot
  (jobs with status/conclusion and the failed jobs' logs once no job runs, conflict, behind, base head, review
  comments; GitHub and GitLab mapped the same, `probes.js prSnapshot`). With a snapshot, `watchPr` decides instead of
  the bare state: the agent turn only for a failed job with its log and no job running (#397: else a poll), a
  conflict that appears, a new review comment / change request, a base that moved with the PR behind; each event once
  (memory `st.prWatch`, kept across turns); a new head waits for its checks. An infrastructure failure (`classifyFailure`)
  is re-run once (`machine.rerunJobs`: `gh run rerun --failed` / the GitLab job retry), then `infra_output`. Every
  `step.probe` carries `reason` (+ `reason_key`, `wake`); the Merge station shows it while the step polls.
  #819 a comment the run's agents posted (`gh pr comment`, `glab mr note`) never wakes: told by the link its command
  printed (`run.ownComments`), never by its login, which the person shares.
- #639 how a run reads a red CI (`engine/check-logs.js readFailedJob`, `engine/ci-reports.js`): the engine, not the
  agent, reads each failed job of the run's own PR/MR by more than one way and stops at the first that gives text.
  GitHub: `gh run view --log-failed`, then the job's log through the REST API (`actions/jobs/<id>/logs`), then its
  check run's annotations (Actions' bare "Process completed with exit code N" does not count), then the run's artifact
  named after the job (same words, same numbers: `e2e (10/15)` → `e2e-results-10-of-15`, at most 200 MB, downloaded to
  a temporary folder and removed) whose Playwright JSON or JUnit XML lists the failed tests. GitLab: the job's trace,
  then its pipeline's test report (`pipelines/<id>/test_report`, the job's own suites). The text is data (parsed,
  never run), the failed tests first (name, file:line, message), then the log's end, under 12,000 characters; a log
  read another way names the ways that failed before it. When nothing is read, the snapshot job carries `log_tried`
  and the agent's `failure_log` lists each way and why it failed, and tells it to run that job's tests on this
  computer before it asks the person. A pushed correction is a new head: the older red wakes nobody.
  The likely cause of #613's empty log (not confirmed): `gh` matches the job to the files of the run's log archive by
  name, and a `/` in a shard's name is not kept in a file name.
- How a run ends: a transition with `goto: end` may carry `status: success | failed | cancelled | partial`
  (default success; also valid with `on_exhausted: end`; `loadWorkflow` rejects other values).
  Rejecting a failure gate → `failed`; rejecting `human_review`/`approve_merge` → `cancelled`.
  #548 `partial`: the run ended with tasks of its issue not done (refactor.yaml's `task_check`); the
  transition's `missing_tasks:` template (one task per line) goes to `missing_tasks` of `workflow.finished`
  and `summary.json`, and the roadmap item keeps them (`missingTasks`, roadmap-status.js). A partial end
  merges nothing and sets `issue_stays_open`.
  Non-success keeps the worktree. When `max_visits`/`loop.max_iterations` runs out, the transition
  goes to `on_exhausted` WITHOUT its `delegate` (no unchecked "one more fix").
- A step's `skip: { when, goto, message }` (#548): when its template is true the step never starts, the run
  goes to `goto` and `message` is logged (refactor.yaml's `task_check` without a task list in the issue).
- **Paused** (#368, the owner's "Pause after current turn"; never a `goto: end` status): `WorkflowRun#pause()`
  (`run:pause`, a stage's `roadmap:pause-stage`) sets `pausing` and emits `run.pausing { step_id, agents?,
  command? }`. Nothing is aborted: the turns in progress (every agent of a parallel step) and a step
  command (`liveCommand`, `withLiveCommand`: a suite, the screenshots, a transition `action`) finish; the step loop checks `pausing` before each step (next to the
  abort check) and ends the run there; a `type: workflow` step's children pause too (their handles'
  `pause()`, none starts) and the step ends the run paused when they did. A run waiting at a gate
  ends at once: its approval is rejected with a paused error, never answered (no `approval.resolved`),
  and that unfinished visit is not counted (a gate after `step.finished`, a stall check, leaves its
  visit counted: `lastFinished`). The run ends `paused` (`workflow.finished` and summary.json
  `paused: { step, next, at }`: where Resume continues, whose turn is next), its worktree kept as it
  is (`worktree.kept`, cleanupWorktrees never removes it), its sessions and handoff notes recorded.
  `cancelPause()` (`run:cancel-pause`) takes it back while it waits (`run.pause_cancelled`). runs:active
  gives a pausing run `pause: pauseState()`. A step's own extra turns never start once it pauses: a turn
  cut by `max_requests` saves its handoff note and the run ends paused instead of continuing
  (`continueAfterCut`), an invalid output ends it before the schema retry; the visit is not counted and
  Resume starts that agent's fresh session from its note. The guards' turns (test or protected files
  put back, test results served to the agent) still run: they finish the turn in progress.
- **Waiting for credits** (#312): a turn whose provider has no account left (every one of Settings'
  accounts out after a usage limit, engine/providers.md; #584: with no account registered, the one
  the computer is signed in with) and no #262 fallback chain neither switches provider nor fails. Out
  of credits with no reset time (`isCreditsOut`) still fails the run. It emits `run.waiting_credits { agent, step_id, provider, until }` (`until`: the
  earliest reset time, null when unknown), the orchestrator's status turns `waiting` and the step sleeps
  until the first account is back (its reset time or the cooldown), then reruns the turn on it. The
  run chat shows it (`run-waiting-credits`) and a `fallback` notice is sent. The owner can add or
  enable an account for the next run, or Stop (the run ends `cancelled`). It is not a gate: nothing
  is answered, and a human gate still waits for its answer as before.
  **With Accounts v2 on (#912)** the run waits only after every eligible account of the provider and the fallbacks, also
  when out of credits. The event also has `reason` (after a stopped call `usage-limit`, `out-of-credits` or
  `account-limit`, the API account's own limits; `none-eligible` or `no-accounts` when a session could not open) and
  `next_attempt` (the same instant as `until`): the earliest known return, else now plus `accountCooldownMinutes`, the
  owner's interval. Then the run chooses again among the accounts as they are by then, and each new wait is an event of
  its own. The wait is no work for `max_total_duration` (`asWait`). The general budget, the ledger and a damaged accounts
  file still fail the step.
  **Under exclusive use (#917)** the run waits with no fallback tried, and the event also has `exclusive_use`, the chosen
  account's id, and after a provider's limit `limited_until`, the limited account's own return (both absent otherwise). The wait looks every minute whether exclusive use still holds for that account: when it
  expired, was turned off or changed account, the run chooses again with the rules in force then, fallback included.
- **Parked roadmap items** (#395, Move on): a roadmap item whose run waits at a human gate (live, or
  interrupted there by a closed app) can be parked: `roadmap:item` `action: 'park'`, a stage's
  `roadmap:park-stage` (its gate items parked, its planned items skipped; refused while one of its
  items runs a turn or a command), or the Night watch (`skip` permission, `gateDecision`). The run is
  untouched: no approval is resolved or rejected, it keeps waiting at the same gate with the same
  choices. The item's `status: 'parked'` (stored, with `parked: { at, gate }`) counts as finished,
  so the next stage starts without its change. When the owner answers the gate later the item takes
  the run's outcome (`packages/engine/domains/roadmap/roadmap.js` `itemStatus`): done when it merged, else failed, still marked
  `parked`, so it counts as finished and never sets `pausedBy`. Retry clears the mark; Undo of the
  move puts the item back in its stage (`packages/engine/domains/roadmap/roadmap-undo.js`).
- `ship: { tag, build? }` on a transition (#260, release.yaml's `ship` and `ship_failed` gates; both
  templates): after the transition's `action` and `merge: local`, `shipRelease` (packages/engine/domains/releases/releases.js)
  pushes the local base to origin (never forced; a rejected push throws) and tags that commit, then
  runs `build` when it renders non-empty (a shell command: the rule of `action:` applies, #469, see
  [worktrees-and-template-context.md](worktrees-and-template-context.md)). `loadWorkflow` only accepts it on a `human_approval` step
  without `kind: escalation` and without `timeout`, with `orchestrator.worktree`. `shipGuard` runs
  before anything else of the transition (its merge included): the gate must have been answered by
  `'user'` (`st.answeredBy`: not the supervisor, a timeout, or scripts/run.js `--auto-approve`,
  which answers as `'auto'`), else the run fails (`fatal`: no `on_error` retry) with nothing merged
  or pushed; and the local base must still be an ancestor of the worktree's HEAD (it did not move
  since the suites ran), else the transition fails. `shipRelease` gets the worktree's HEAD as
  `expect` and pushes nothing when the base is another commit. A failure goes to the transition's
  `on_error` like a failed merge.
  #613: `ship:` is also accepted on a `pr_monitor` step (release.yaml's `wait_approval`): the team's merge of the
  version's pull request (`ctx.release.pr_url`, opened by the owner's Ship, `ctx.release.waiting`) only puts the
  tag, so that step ships without a gate answer. In Remote and Fork modes (`wt.remote`) the local base is not
  compared: the version was made on origin's work branch and goes up from the run's own copy. In Local mode
  `shipGuard` refuses (code `origin_ahead`, before the merge) while origin/<base> has commits neither the version
  nor the local base has; `ship_failed` then offers Test again. After the merge, a production that holds more than
  the tested commit fails with code `landed_with_more` (nothing pushed or tagged: the owner decides). While the
  version waits, `ctx.release` records `{ waiting, tested, pr_url }` (never `commit`), so a run that ends there is
  not recorded as shipped. A gate's `remote_moved: <ref>` says what origin's work branch got since the run read it
  (`vars.origin_at`); `ci_run: <ref>` reads the CI run of that ref from the platform (`release.ci_run`, its link
  never an agent's answer); `auto_merge: false` on a `pr_monitor` step never uses the project's auto-merge. `base_check: false` on a `type: suite` step (release.yaml's
  suites, whose worktree is the base itself) skips the "fails on the base too" check (#211), so
  every failing test fails the step. Event
  `release.shipped`; `summary.release` = `{ tag, base, commit, pushed, issues }`. A simulation pushes
  nothing (`action.executed` skipped, `summary.release.simulated`); `mockSequences.action_errors`
  counts it like an action.
- Cut lines (#260, service): a release entry of the roadmap (#555, `{ kind: 'release', id, name }`
  between two stages; an older stage's `release: { name }` is read as one right after it) holds every
  stage after it. `advance` returns `release: { id, name }` (`id`: the entry's id) once the
  enabled stages before it are finished; the
  service (`roadmapRelease`, packages/engine/service/areas/releases.js) starts release.yaml with the project's
  folder, base and the history since the last release, and records `runId` / `status` on the line
  (`takeRelease`: `running` → `shipped`, or `held` / `failed` through `holdRelease`, which pauses a
  running roadmap with `releaseHold`; Resume starts a new release run; a resumed release run, or
  one of the line's name started from the Releases screen, takes the line and undoes that pause).
  A shipped real run is recorded in
  `<workspace>/releases/<project id>.json` (`afterRelease`); a simulated roadmap's release run is a
  simulation whose Ship only opens the line.
- Human gates can offer `choices` (each with its own transition); failure gates use them so every
  option does something different (e.g. `preview_failed`: publish again / send to developer / stop).
  software-development (0.12.0): the deployer returns `failure_class: code | infra | unknown`; a
  preview `code` failure goes to the developer → `ci` → `pr_babysitter` → `deploy_test` (2
  automatic rounds, then the gate).
- `WorkflowRun` option `issues: [{ number, url, title }]` (Backlog assignments; several when a group of
  issues goes as one run, one issue is a list of one) is recorded in `workflow.started`/`summary.json`
  like `projectId` and carried over on resume (`resumeSpec`). The old option `issue` is still accepted;
  runs recorded with `issue` load as `issues: [issue]` (`runs.readRun`, `resumeSpec`, the run chat).
  The Backlog fills the `issue` (first URL) and `issues` (every URL) inputs when a workflow declares them.
- Backlog dispatch (service, not the engine): the plain queue is retired (#446);
  `dispatchRoadmaps` (packages/engine/domains/roadmap/roadmap.js `advance`) runs a started roadmap stage by stage,
  after every `workflow.finished` and when a workspace opens. An item is done when
  its run succeeded and merged: `summary.local_merge`, an `action.executed` with `gh pr merge`/`glab mr merge`
  and exit 0 (`mergedPullRequest`), a `pr.merge` event with `merged: true` (a merge from the app, #810; one
  that did not land never counts), or `mock`. A workflow that never merges declares `metadata.merges: false`
  (backlog-refresh, #161): its item is done when its run succeeds (service `roadmapRun` reads the run's
  workflow file). A run whose PR a person merges waits for it in the `pr_monitor` step (#809, no agent, no
  Approve): run/transitions.js `runPrMonitor` reads the PR about once a minute (`prMonitorIntervalMs`,
  every 5 minutes after a day with no change), emits `pr.monitor` (the card: CI, review, conflicts,
  comments, result) and ends the run on `merged` (success) or `closed` (failed, "closed without
  merging"). A failed read keeps the last card and never ends the run; the step keeps no state, so a
  resumed run reads again and picks up a merge made meanwhile. The run holds no slot while it waits
  (`slotProblem` skips `run.prMonitor`); Stop only aborts the wait, the PR stays as it is.
  #667: the run's own PR (Remote mode, not stacked, not simulated) in conflict with its base while its checks
  are green or running is brought up to date by the run (run/pr-conflict.js, before the auto-merge): git merges
  `origin/<base>` into the branch (a merge commit, never a rebase) and pushes it (never forced); a conflict git
  cannot solve gets one turn of the monitor's delegate agent (the developer); still not merged, a question
  "Resolve again / I'll resolve it / Stop the run" with the files. One attempt per PR head; each outcome is a
  `pr.conflict` event and a timeline line ("conflict with main in <files>, resolved by git / by the developer /
  asked you"), seeded back after a restart. The project's `resolve_conflicts: false` (manifest, run setting
  `ctx.resolve_conflicts`) turns it off.
  #810: each `pr.monitor` also carries `merge_options` (run-pr.js `mergeOptions`: `merge`, `bypass`,
  `close`, `blockers` as codes, `ignores`), from which the card shows Merge, Merge ignoring protection
  (only approvals or a protection rule block it and the account may bypass; never on GitLab, never in
  Fork + PR) and Close, and what blocks the merge (the Result line's words come from the same codes:
  unanswered comments alone never block). The channels `runs:mergePr` / `runs:closePr` (service
  areas/runs.js `prActions`) act on a live run in its monitor: `mergePr` reads the PR again and refuses what
  the options no longer allow, merges with a merge commit (`--delete-branch` / `--remove-source-branch` when
  the project's `deleteBranchAfterMerge` is on and no live run is stacked on the PR, #807), and
  `prActedFromApp` emits `pr.merge` { merged, commit | error, by }; a failed merge or close stays on the
  card (`merge_error` / `close_error` on the next `pr.monitor` events) and leaves the run waiting. Either
  wakes the monitor at once (`prMonitorWake`, or `prMonitorWakeAsked` during a read); a close that
  landed ends the run as failed with `closed_by`. Runs
  recorded with the old `pr_review` gate (#797) still wait at it: see `roadmap-pauses.md`. Any other end pauses the roadmap (`pausedBy`); a resumed run
  (`resume.runId` = the item's run) takes the item's place (`adoptResumed`).
  The stage a dispatch runs is `currentStage`: the first **enabled** stage with an item not done or
  skipped. A stage with `disabled: true` (#284, the owner's switch in the stage's ⋮ menu) is skipped
  whatever starts the dispatch: nothing of it starts, its cut line holds nothing (`pendingRelease`),
  the stage after it runs as if it were not there, and a roadmap whose enabled stages are all
  finished is `done` while the disabled ones stay planned. Enabling a stage makes it eligible at the
  next dispatch, in its place; enabling one on a `done` roadmap starts nothing (the owner starts it).
  "Run this stage" on a disabled stage is refused (`setState`). The Night watch (`unfinished`) and
  the Live roadmap's refill (`applyRefill`) do not count a disabled stage's items as work left.
- Inputs with `type: array` take a list; text from a form becomes one item per line or comma.
- software-development (0.15.0) for several issues: the developer answers `issues: [{ issue, done, summary }]`;
  one with `done: false` goes to the `issue_not_done` gate (continue without it / stop), asked once per
  run; the review sets `issue` on its findings, the verifier answers a verdict per issue, and the CI
  Pusher's PR/MR body closes each issue that was done.
- software-development (0.19.0) and local-hero (0.6.0), declared gaps (#98): `develop` answers
  `left_out: [{ requirement, reason }]` (required, `[]` when nothing is missing; single issue or
  group). Not empty → back to `develop` with the list, once (`set: { gaps_returned: yes }`), without
  calling the reviewer; not empty on any later visit (also after the owner continued) → the
  `requirements_left_out` gate (continue without them / stop as failed), so a gap never reaches the
  review. Continue appends to `vars.accepted_gaps` (shown to the developer and the reviewer, not
  blocking) and goes on as `issue_not_done` would. Mock: `mockSequences.left_out: [1, 0]` = gaps declared per develop visit
  (default none). Only the developer's own gaps count (#173): the `developer_gaps` filter drops
  entries led by "Tests" or "Measure" (the test writer's and the owner's tasks), so they trigger
  neither the return nor the gate and stay in the develop output of `summary.json`. Mock:
  `mockSequences.left_out_not_mine: true` adds one Tests and one Measure entry on every visit.
- software-development (0.17.0), merge conflicts (#69): `approve_merge` has `check` (pr_mergeable,
  `on_fail: merge_failed`, `recover: [resolve_conflict]`) and its approved transition `precheck: true`
  with the same routes. `resolve_conflict` (developer, `edits_tests: true`, merges `origin/<base>`,
  pushes; `merge_commit`, `behaviour_changed`) → `code_review` with `set: { recheck: resolution }`
  (review of `git show --remerge-diff <merge_commit>`), `max_visits: 2` → `merge_failed`; `test` then
  runs the full suite and goes straight to `ci` (build and verify already passed), then
  `pr_babysitter` → `deploy_test` (a fresh entry always triggers a new preview: `previous_step`) →
  `approve_merge` again. `deploy_failed` → develop resets `recheck`.
- local-hero (0.4.0), scoped re-check after a conflict (#99): `resolve_merge` answers `previous_head`,
  `head`, `files_changed` (the resolved files only) and `behaviour_changed`; its transition sets
  `vars.recheck` (`resolution`, or empty when behaviour changed). With `resolution`: `code_review` gets
  `git range-diff <base> <approved> <branch>` (approved = `action_error.head`, else `previous_head`),
  findings outside it non-blocking; `test` runs the related tests + a smoke check, then `suite` runs whatever the
  number of files (#578); `build` unchanged; `evidence` is skipped (its earlier evidence is kept); `verify_change`
  re-checks only the claims whose files were touched.
- After a merge conflict, every workflow (#671, owner 2026-12-11): a resolution is never merged as it is, since
  both sides passed alone and only their combination is new. The local merge that fails (or the push rejected
  because origin moved, #370) goes to `resolve_merge`; once resolved, the run goes to the workflow's `suite` (its
  `e2e` after it when due), whatever the number of files, and the merge follows through the workflow's own way to
  it (verify_change, clean_history, perf's and refactor's review, revert's regression check). A red suite goes back
  to the developer like any red suite, in the same rounds. `behaviour_changed: true` goes through the full checks:
  `code_review` first when the workflow has one (fragment's `if_step`). Per workflow: the fragment
  (`fragments/local-merge-pipeline.yaml`: fix, security, deps, perf, refactor, revert) goes to `suite`; feature to
  its scoped re-check above (#99, #578); chore to `suite` (`code_review` when behaviour changed); sync-fork to
  `suite`, then `approve_sync` again (you approve the result with its tests); revert lands after its regression
  check with no second reopen comment (`steps.reopen_issue.output`). Only `merge_blocked` (a human gate) merges
  with no new suite: the owner decides. `npm run check` (scripts/workflow-recheck-rule.js) walks every bundled
  workflow from `resolve_merge` and reports one that reaches the merge without its `suite` step.
