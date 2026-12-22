---
order: 150.5
---

<!-- section:engine -->
**Gates: Interact with Oracle** (#183). For a developer check, open **Diagnostics** to ask about the run. The compact gate keeps its decisions and Run App together.
Other gates with **Interact with Oracle** open the drawer beside the gate (no backdrop: the gate stays answerable on the left) with a
removable context chip such as "Run 20261002-105416-a6668cf0 · #143 · developer_check · branch
feat/143-…". Each question then carries the gate: the run, project, issues, step, workflow and
version, branch and base, the gate's message and choices and the developer's output (summary,
files changed, test notes, evidence plan, left out). The diff is not pasted: the Oracle reads it
and the files with its tools (from the branch when the worktree was removed). Starters under the
box: "What was implemented, in plain words?", "Does it cover every task of the issue?", "What could
break?", "Should I approve or ask for changes?"; you can also type or use voice. While it answers
about that gate its avatar thinks; while it answers another question the button says "Oracle is
answering…" and your question waits in line. When the talk leads to a change request it proposes
the text as a card: **Use this text** fills the gate's feedback box and you still pick the answer.
The Oracle never answers the gate.

**The Oracle's advice at every decision point** (#729). The Oracle shows what it would do in your
place, as `oracleAdvice`: `state` (`thinking`, `ready`, `none` with the reason it does not opine,
`failed` when it could not analyse), `option` (the id of one of the decision point's real options),
a one-sentence `reason`, `evidence[]` (what it checked: a label and, when there is one, a `ref` to
the proof), the decision point's `level` (1 to 5), `confidence` and `at`. It appears in three places:

- **Human gates**: when a gate opens the engine records `oracle.advice` with the gate's
  `approval_id`, first `thinking`, then `ready`, `none` or `failed`. The gate card shows the advice
  above the choices' confirmation, pre-selects its option, and puts **Interact with Oracle** under
  it. The gate's own recommendation stays as the fallback.
- **The failure banner**: a failed run gets an advice about where to resume (`key:
  banner`), whose option is one of the Resume from step… selector's steps; the resume selector
  (`resumeOptions`) returns it as `oracleAdvice`. Use **Resume from step…** in the failure banner. Questions about a run go to Oracle in **Diagnostics**.
- **Waiting states**: while the PR watcher waits for the failed job's log or for running checks,
  the step's probe carries `state: none` ("nothing to decide yet: …"), with no model call; past the
  wait's limit it names one of the real options.

How an advice is made:

- **Its own short session**: each advice comes from a per-event session, never the Oracle's long
  chat. A session that errors, times out or passes its budget ends in `failed` with the reason.
- **Model per level**: Settings `oracle.adviceModels`, by default a cheaper model for levels 1-2
  and the current one for 3-5. The event records model, cost and time.
- **Only real options**: an option that is not one of the decision point's becomes `none`.
- **Never a red merge without proof**: the answer a gate declares with `lands_red:` is named only
  when the base check proved the same tests fail on the base.
- **Low confidence asks**: `low` confidence and level 5 never carry an option to act on.
- **Read-only**: the Oracle only recommends. An advice never answers a gate, resumes a run or
  writes to the repository.
