# The commit check step (#279)

How a run guards its commit messages: Conventional Commits, `type(scope)!: subject (#n)`, unless the project keeps its own convention.

- A **commit check step** (`type: commit_check`, no agent, no model call; `runCommitCheckStep` in
  `run/commit-check-step.js` → `checkRunCommits` in `packages/engine/engine/conventional-commits.js`): the
  subjects of the run's own commits (the secret scan's range: a Remote or Fork run leaves the local base out,
  a stacked run its parent's commits; merges left out; `base`, a template, names the branch instead) against
  Conventional Commits. Output `{ kind: 'commit_check', status: pass | fail | skipped, findings, message,
  round }`: `findings` name each offending subject and the expected form; `skipped` without a checkout, in a
  simulated run or when the commits cannot be read.
- A project that keeps its own convention declares `commit_convention: free` in `.craftorio/project.yaml`:
  the step passes. #580: one that declares none keeps its own style too when its last commits (10 or more,
  merges left out) are mostly not Conventional Commits; a commitlint config, `commit_convention:
  conventional`, a new repository or too few commits keep the guard on. A CONTRIBUTING rule alone does not
  turn it off.
- feature runs it right after `secret_scan`: a failure goes back to develop at most twice per round
  (`vars.commit_returns`), then the round goes on to the dependency check.
- The prefix the agents are told to use: `{{ commit_prefix() }}` in a prompt (the template context,
  `commitPrefix`; an argument names the workflow kind for a renamed copy), the type from the issues' `type:*` label else the workflow's, the scope from `area:*`
  (normalized to one word). The `commit-message` skill says the rest (subject, body, footers).
- The engine's own commits follow the same form: `chore(release): …`, `docs(release): … notes`,
  `chore: initial commit from <folder>`, `test: add tests left uncommitted (#n)`, the merge commit of a
  local merge; the Oracle's `workflow.commit` refuses a message that does not parse.
