# The Run screen: artifacts, tabs, gates and diffs

Artifact previews and the image viewer, the Run screen's tabs, the gate layout, the diff viewer and the expanded run row.

- Artifacts previews images (`kind: image`, read as a data URL; the CSP allows `img-src data:`).
- **Artifact images open in the shared viewer** (#145, `image-viewer.js`, math in
  `image-viewer-model.js`, browsing in `image-sequence.js`), **with the whole context** (#182):
  `ImageViewer.open({ title, items: [{ title, images: [{ src | file, label, caption, side }] }],
  index, imageIndex })` gets every image of the place the click happened, in the order shown there
  (an original/modified pair is one item), and the clicked one; `open({ title, images, index })`
  still opens one item. Almost full screen, fitted (never upscaled), click / wheel / + − Fit 100%
  zoom up to 400%, drag to pan when zoomed; previous / next arrows on the sides (hover or Tab,
  disabled at the ends, no wrap-around), ← / → and Home / End between items (a new item is fitted,
  the neighbours preloaded), a counter "2 / 3"; one item shows neither. Tabs, Space or O / M switch
  inside a pair at the same zoom; Esc or a click outside closes, right-click keeps the copy menu.
  Every artifact image must use it: give the thumbnail `ImageViewer.THUMB` (hand cursor, "Click to
  enlarge", focusable, Enter opens) and open it on click with its context; no per-screen viewer.
  Users today: the Artifacts panel (its screenshot cards and image files), the Artifacts screen
  (`ArtifactsPanel.openImage({ files })`: the run group's images), the gate's E2E scenario
  screenshots, the diff viewer (the changed images), the run's input images and pasted images.
- **Overview** (#410, PR #770) opens first in Details. The summary tab combines recorded visits,
  the header pipeline, recent activity and usage. Its links open step cards, Activity and Deliveries.
  Run settings, test selection and expandable scenarios follow the execution information.
  Returning to the same run keeps its active tab.
- **Activity** shows recorded turns in live and past runs. Sessions opens a dialog with technical details. Saved Chat links open Activity.
- **The accounts of a run** (#926, Accounts v2): the Overview's accounts block has one line per provider
  (a simulated session counts as the provider it `simulates`): the `account` / `account_id` / `choice_reason`
  of its latest session snapshot, the reason in words (`run.account_reason.*`, `.other` for an unknown code).
  The switch row (`agent.account_switch`) adds `choice_reason` to the two names; its `reason` is the
  provider's raw message and is never shown. A `run.waiting_credits` with a `reason` is `waiting`
  (`run.account_wait.*`, its `next_attempt` in the workspace's time zone) until `RunChatModel.endsWait`:
  the same agent's `session.opened`, `agent.account_switch`, `agent.fallback` or new wait,
  `run.recovered` or `workflow.finished`. Names come from `RunAccounts` (`run-accounts.js`):
  `api.listAccounts()` read once when a run with an `account_id` is shown and after `accounts:changed`,
  never per event; an id missing from the list is the recorded name marked removed, a refused or
  failed list the recorded name with no mark. A run without these fields looks as before.
- **Diagnostics** groups step visits and recorded decisions. Technical events expand in place
  within `#tab-events`, with filtering, search and JSON inspection.
- **Deliveries and comparison** (#109) shows changed files, test evidence and artifacts
  (`switchTab`, `#tab-artifacts`, with a count on the tab). This panel and the approval
  gate's side panel are one component, `artifacts-panel.js` (`ArtifactsPanel.mount(root, { runId,
  flat, extras })`): the run's files from `artifacts:list { runId }`, what the run produced first
  (#225: each file's `category` from `packages/engine/domains/evidence/artifact-categories.js`; "Produced" = Result, Screenshots &
  images, Tests, Reports by default, "Show all" adds Process, Internal is never listed; category and
  kind chips; the Artifacts screen reuses `filtersHtml` / `filterFiles` / `onFilterClick`),
  grouped by category (newest first in one; `flat` for the gate), a preview in place (markdown, images with their original/modified
  pair from the evidence manifest, TSV as a table, JSON, text) and "Open in Artifacts"
  (`openArtifactsAt`). `onEvent` calls `ArtifactsPanel.refreshRun(runId)` on the events that add a
  file (`ARTIFACT_EVENTS`), so a running run's list follows without a reload. Above the files, the
  run's **Screenshots** (#146, `artifacts:evidence`): the final set by issue, each pair side by side
  ("Original (main)" / "Modified (<branch> @<sha>)") with its caption, older rounds in a collapsed
  History, "No screenshots in this run" without any. `npm run screenshot -- --view run --input
  mode=validated --stop-at developer_check` (and `--view artifacts`) add demo screenshots in two rounds.
- **Developer check** in Run details keeps Run App beside confirmation. Preview runs in
  isolation. Inspect files in Artifacts. The separate run chat keeps the full gate tools.
- **The gate layout** (#108): other gates whose step has `local_preview: true` (the engine adds
  `run_app: true` to it, configured or not) have two columns, `.run-gate-wide`: on the left a short
  summary (`gateBriefHtml`: the developer's summary and one line per issue, the full message under
  "Full message"), the tools (`gateToolsHtml`: Run App, Show the diff, the worktree) and the
  choices; on the right its Artifacts panel (`gateSideHtml` / `mountGateSides`: the run's files
  newest first, the changed files from `gate:changes`, each opening the diff viewer, and the developer's
  test notes and evidence plan). Stacked under 1100 px. The Run screen and the run chat use the same
  helpers; the sidebar card only links to the run (no room). **Run App** asks `localPreview:info`:
  with a config it starts the preview (`localPreview:start`), without one it opens a setup
  prefilled from the worktree (`suggestConfig` in `packages/engine/domains/local/local-preview.js`) that saves the project's
  `localPreview`. Its state (running / stopped / failed, Stop, Terminal, Open URL, the port-in-use
  error) is painted by `paintGateApps` from the run view's `preview` (local_preview events).
  `npm run screenshot -- --view run --workflow software-development-local-hero.yaml --input
  mode=validated --stop-at developer_check` captures it.
- **The redesign of 2026-11-28** (the owner's Claude Design proposal; his decisions: messages on the left, the
  request field only on demand, the orchestrator's lines folded, three inputs shown, stations and Steps both kept).
  *Tab row* (`run.js`): the tabs, then `#run-screen-title` (`renderRunTitle`: the editable title, the resumed link,
  the PR, the tests' pill, the workflow, Simulated, read-only), the status pill (`run-screen-status`: a live run
  with an open gate reads "Waiting for you", `data-status="waiting"`), the actions, Pause and Stop. Which actions show
  as buttons is `runActionPlan` (at most two: none on a live run nor a failed one, whose banner has them; Save to
  issue, Review changes or Resume from step… lead an ended run); every other action is an entry of the row's ⋮ menu
  (`runActionsMenuHtml`, `Menu`, `run-actions-more` / `run-actions-menu`) with its old element id, so its handler and
  its tests' ids are the same. *Stations row* (`#run-progress-row`, `renderRunProgressRow`): the run's stations
  (`runStations`: `RunProgress.pipeline` as the Roadmap's lanes, the station it is at as a pill, `run-station` with
  `data-state`), its time and cost (`run-stats`) and its id (`run-screen-id`). *Fail banner*: "Stopped at <step>"
  (`run-fail-where`, the trail's last step), the error, Resume from step… (`run-fail-resume`, the accent button) and
  Ask the supervisor. *Gates* (`gate-panel.js`, both screens): each answer is a card, its label over its help
  (`gateChoiceButtonHtml`, `gateHelpOf`; `gateButtonsHelpHtml` stays for the other screens); the text field
  (`gateFeedbackHtml`) shows from the start when it is optional and, when an answer needs it (`feedback_required`),
  stays closed until that answer is clicked (`gateOpenFeedback`: Cancel, and "Send: <answer>", `gate-feedback-send`,
  which carries the answer's data-* hooks); its label and placeholder read `feedback.label_key` /
  `placeholder_key` (the engine passes them on, `gates.js`). The Run screen's gates scroll at 62% of its height.
  *Workflow panel*: `RUN_KEY_INPUTS` (validation, mode, review) as pills (`run-key-inputs`), the other inputs under
  "Inputs (n)" (`run-inputs-more`). *Sessions*: the numbers on one line (CSS only, same markup and test ids).
  *PR monitor*: `#run-pr-monitor` is a band, its lines side by side. *Run chat* (`runchat.js`): every message on the
  left (`rc-left`), the orchestrator's plain lines folded by `groupSystemLines` into a closed `rc-events` line
  (`run-chat-events`: "Orchestrator · N events" and the last one's text; never a warning, the supervisor, nor the
  orchestrator's messages with their state and log); a run that did not succeed has Resume from step… as the end
  note's accent button. Screenshots: `--view run --workflow feature.yaml --input validation=validated --stop-at
  developer_check` (the gate; `--click ".run-gate [data-choice=changes]"` opens the request field), `--view run-chat
  --click "#rc-details"` (a finished run; `--click "[data-run-more]"` opens the ⋮ menu).
  *One mould* (#201, the owner's Claude Design proposal of 2026-11-29): every run chat message is `mould()` in
  `runchat.js` (`.rc-m`, `data-speaker`): a 48px avatar column and a bubble up to 980px (`.rc-b`), its header
  (`.rc-h`) the author's name in their colour · chips · state pill · time, a left border in the author's colour
  (amber `warn`, red `fail`, green `ok` for the states). The authors: an agent (its robot), the orchestrator
  (`Robots.speaker('orchestrator')`, the 3D view's console: the folded lines, the steps it runs, the warnings, the
  PR card, the end), a question for you (`Robots.speaker('ask')`: the gate, "Waiting for you" framed in amber, then
  "Answered") and you (`Robots.speaker('you')`: the run's request and the answers, on the left). A gate whose
  Artifacts panel is open (`.wide`) takes the room it needs until it is answered.
- **The diff viewer** (#118, `diff-viewer.js`, model `diff-viewer-model.js`, styles
  `diff-viewer.css`) is a near-full-screen overlay: `DiffViewer.open({ runId, approvalId?, file?, title?, commit? })`
  (`commit`: one of the branch's commits, the Commits select set to it, #289).
  Show the diff, the Changed files entries (`onChange` in `mountGateSides`), the Run screen's
  Review changes and the expanded run card's Review changes and commit rows open it.
- **The expanded run row** (#289, `run-list.js`, styles `.pr-*`): under the run's actions, task and
  sessions, two columns (`runColumnsBlock`, `.pr-cols`: side by side from 900px of card width with a
  container query, stacked below, Artifacts first), wherever the shared run list is expanded
  (Workflows › Runs, Project, Analytics › Run). **Artifacts** (`runArtifactsColumn`,
  `run-card-artifacts`) reuses the Details tab's filter from `ArtifactsPanel` (`newFilter`,
  `filtersHtml`, `filterFiles`, `onFilterClick`, `chipKindOf`, `CATEGORIES`): Produced by default,
  grouped by category newest first, "n of m" in its head, the step as a mono label on each row,
  "Nothing produced yet" with a "Show all (n)" button when only process files exist, no column when
  the run has no file; the filter lives in the row's `rl.arts` entry and resets when the card is
  reopened. **Repository** (`runRepositoryColumn`, `run-card-repository`) reads `run:diff` once per
  open card with its `summary` option (`ensureRunRepo`, `rl.repo`: the commits and the files' counts,
  no patch; a running run's commits again when a run event refreshed its row; never `run:diffFile`).
  A run merged locally whose branch the engine deleted still lists its commits (the service reads
  them from the `worktree.merged` commit). It shows the branch (`run-card-repo-branch`) and its base, a state badge
  (`run-card-repo-state`: merged or pushed from the PR, merged locally at the merge commit, not
  merged), the totals (`run-card-repo-totals`), the commits newest first (`run-card-commits`,
  `run-card-commit` buttons named by hash and subject, five then `run-card-commits-more`), and
  **Review changes** (`run-card-review-changes`, disabled with the reason in its title when there is
  nothing to show). States: loading, an error with Retry, "This run made no commits", "Simulated:
  nothing was committed", "The branch is gone" (the service answers `unavailable` instead of an
  error when the run's branch was deleted). Screenshots: `--view workflows --tab runs` with the demo
  runs (every run's `run:diff` is `demoRunDiff`). Its data is `run:diff` (the files with their status, counts and patches,
  and the branch's commits) and `run:diffFile` (one file's patch and both sides, used to expand
  context, load a huge diff and preview images). Both are served by `packages/engine/fronts/analyser/areas/diff.js`,
  which takes the folder and base from the open gate or the run's `worktree.ready`. The model is pure
  and Node-testable: `parsePatch`, `rows` (gaps and expansion), `splitRows` (split and unified
  share the hunks), `wordDiff`, `highlightHtml` and `groupByFolder`. In screenshots, `run:diff` /
  `run:diffFile` answer with a demo branch (`demoRunDiff` in `scripts/screenshot/channels.js`). Use
  `--view run --input mode=validated --stop-at developer_check --click "#btn-run-diff"`, then
  `--click ".dv [data-dv-mode=unified]"`, `--click ".dv [data-dv-expand=all]"` or
  `--click ".dv [data-dv-file='docs/images/backoff.svg']"`.
