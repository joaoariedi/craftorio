# How a run waits for the CI (#646)

The `ci` step's wait for a pull request's checks: no end by the clock while they work, a platform that stopped answering told apart from a red, and what the person's answer at `ci_failed` does.

- **No end by the clock**: a `wait: probe: pr_checks` step polls with no agent while a check is queued or running, or while
  a pushed correction waits for its own. Its `loop.max_duration` (1h in `fragments/pr-pipeline.yaml`) counts only the time
  in which no read finds the checks working (`st.blindSince`, `run/wait-probe.js` noteChecksWait, read by
  `run/transitions.js` loopWait): checks that cannot be read, or a red handed to an agent that pushes nothing. It starts
  again at every push of the developer (`waitFromNow`). It bounds the agent's turns, never the CI.
- **What the run shows**: each `step.probe` carries the reason and `since` (ISO, when the wait for this head began; kept
  over a restart, `run/resume.js` seedRecovery). The trail keeps them (`wait`, `waitSince`) and the Run screen writes "the
  PR's checks are running, since 13:41" (`run-header.js` runWaitText).
- **A platform that stopped answering**, never said as "did not pass":
  - no check at all after `wait.grace`: the agent looks once per head; still none, the step ends with `wait.infra_output`
    and `checks_not_started`, and the gate says "No check started on <link>" (checksNeverStarted; a draft goes there at once, #621);
  - checks only queued with nothing moving for `QUEUE_STUCK_MS` (1h): one warning with the link (`kind: checks_stuck`) and
    the screen's reason. The run goes on waiting: a runner may come back;
  - checks the run could not read for the hour: the gate says it does not know whether they passed, with the last read.
- **The gate `ci_failed`** names the commit of the last read (`steps.ci.probeHead`). Past `max_visits` (5) line 1 says the
  limit was reached and the message has one line per correction (`steps.ci.corrections`, `run/corrections.js`). Answers:
  - `correct` (a text is required): the developer gets the text, and `reset_visits: ci` on the transition gives the step its
    corrections back. The run then waits for the new commit's checks with no agent turn (`workflow.js` runStep, `corrected`);
  - `retry`: the `ci` step runs again (the corrections stay spent); `stop`: the run ends failed, its branch kept.
- **The second pull request of an urgent fix** (`bring_monitor`) is a `pr_monitor`: it never had a clock. Its limit of fix
  rounds asks with the same `correct` answer, what each round did and the rounds given back (`run/pr-fix.js`
  `prFixRoundsBack`: the rounds keep their numbers). The first pull request's monitor does the same.
- **The supervisor's text belongs to its commit**: over its limits a gate reopens with its last diagnosis only while the
  commit and the error are the same; otherwise the text is marked as old in Details, without its line 1, recommendation and
  consequences (`run/supervision.js` oldDiagnosis).
- `--auto-approve` takes the first choice that needs no text: "Check again" here.
