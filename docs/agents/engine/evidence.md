# Evidence: screenshots per step and round (#146)

Where a run's screenshots go (`evidence/<step>/round-<n>/`), the evidence index and who reads it.

- Every screenshot of a run goes to `<run_dir>/evidence/<step>/round-<n>/` (the step that captured
  it, its visit: one folder per "Ask for changes" round, per UI fix round), never flat in the run
  folder. Names: `<issue>-<screen>-<state>.original.png` (the app on the base branch) and
  `.modified.png` (the app with the run's change); a new screen has only `modified`, a removed one
  only `original`. The engine gives the folder as `evidence_dir` and in the command guide, and
  `evidence` is one of the `RUN_DIRS` (`--add-dir`).
- `packages/engine/domains/evidence/evidence.js` keeps one index, `<run_dir>/evidence/manifest.json`: every image with `step`,
  `round`, `commit` (captured), `issue`, `screen`, `state`, `side`, `caption` and `pair` (the other
  side, the same round first, else the newest earlier one), the run's `base` and `branch`, and the
  **final set** (`final`, images marked `final: true`): the round that captured last, i.e. the last
  round of the last step that captured. The folders are the source of truth: the engine rebuilds
  the manifest after every step (`recordEvidence`: commits from the worktree, captions from a
  step output's `screenshots: [{ path, caption }]`), and `scripts/screenshot.js --caption` records a
  shot as it saves it. `orphanImages` lists images the manifest misses.
- Readers use the final set: the Artifacts panel (gate and Run tab) and screen through
  `artifacts:evidence`, the verifier's prompt, `pr-screenshots`'s `publish.js --dir <run_dir>/evidence`.
  Exception: the gate right after a screenshots step (developer_check) shows that step's round
  (`evidence/developer/round-<n>`, #144) and puts every other round in History.
- **In the PR/MR body (#616)**: `packages/engine/engine/run/pr-evidence.js`, called from
  `history-guard.js` `ensureRunPrCloses` when the agent answers `pr_url`, writes a section between
  `<!-- craftorio:evidence -->` markers, above the footer: the final screens before | after with
  their caption (3 open, the rest folded), then each `cli`/`http`/`log` entry of the evidence step
  as a folded, cut, secret-scanned block. Written by the engine, never by the agent; no evidence, no
  section. A new round (`pr/evidence.json` keeps the fingerprint) replaces the section in the body it
  reads, never adds a second one. A failure (no permission, no network) is a warning in the run and
  in `pr/failures.json`: the body is set with the text only.
  - The description maps requested acceptance criteria to recorded evidence or remaining manual
    checks. The evidence section includes the collector's notes about requested captures that could
    not be made and indicates when policy keeps captured images out of a text-only PR.
  - Repository templates keep their headings and checklists. Without a template, the description
    uses defaults in memory. It points to the platform's checks when CI runs on the request and states
    when the project has no PR CI. A version PR summarizes the changelog section for its version at
    the tested commit and points to checks only when its CI configuration is confirmed.
  - The project's choice, `.craftorio/project.yaml` `pr_evidence: on | text | off`; by default `on`
    in a private or internal repository, `text` (no image) in a public one or one whose visibility
    could not be read, because an image stays in the repository's history.
  - Where the images live: **GitHub** (and GitHub Enterprise, on its own host) the `pr-screenshots`
    branch, folder `<number>/`, pushed with the skill's `updateBranch` (own index, never forced,
    never the PR's branch nor the base: nothing enters the project's code), linked by commit
    (`/<repo>/blob/<commit>/<file>?raw=true`, viewable by whoever can read a private repository).
    **GitLab** (gitlab.com or a company's host) the project's uploads (`glab api projects/:id/uploads`,
    a multipart body the engine writes to a temporary file and sends with `--input`: `-F file=@x`
    would send the file's text as a field), linked from the description; nothing is pushed.
  - Cleanup: on GitHub the engine removes the folders of PRs that are no longer open (merged or
    closed) from the `pr-screenshots` branch at each publication, in the same commit (the skill's
    `pruneFolders`, from `gh pr list --state open`; a list that cannot be read prunes nothing but the
    PR's own folder). No bundled workflow runs `publish.js --cleanup`; a workflow that adds it as a
    transition action removes a PR's folder as soon as it merges. So the last PR's folder stays until
    the next publication in that repository. The commits stay in the branch's history, so the links
    of a merged PR keep working until someone deletes the `pr-screenshots` branch (the repository's
    owner, by hand; the engine never deletes the branch). On GitLab the
    uploads stay in the project for as long as it exists; a maintainer deletes them from the project's
    uploads (Settings › General › Advanced, or the API). The engine deletes nothing there.
- Runs recorded before: a flat `screenshots/` with `screenshots.json` (`{ path, caption, before }`)
  reads as one legacy set (`legacyManifest`); old folders are not migrated.
