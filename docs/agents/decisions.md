# Owner decisions

The owner's standing product decisions, newest first: the date, the decision, why, and the
issue(s). Read the entry of an area before changing behaviour an earlier decision set; to change
one, ask the owner in an issue, and the run that implements it updates the entry (the issue skills
add that Docs task when an issue has a product-wide "Decision (owner)" line). A replaced decision
appears once, in its latest form, naming what it replaced. The hard rules of
[AGENTS.md](../../AGENTS.md) are not repeated here. This is not the `decision-log` skill (a run's
own `decisions.tsv`). Dates are the issue's (or the owner session's) date.

- **2026-12-17** (#1048): filing a new issue from the Product Owner always creates the triage labels the
  repository lacks (`complexity:n`, `impact:n`, `area:*`), with the look of `triageLabel`; any other missing
  label is still left out. Labels never block the filing. One that cannot be created or applied is recorded: the
  engine keeps the estimate apart from the synced cache, a comment on the issue gives the reason, the reply
  warns and `po.label.failed` is recorded. A label of the same group on the platform wins over the kept one.
  Why: the estimates size the runs, and the first issues of every new project lost them.

- **2026-12-16** (#985): the sidebar is the only top-level navigation of a project: its page has no tabs of
  its own. Every screen is an item of Understand or Projects, with the counts the tabs had; Code map always
  opens the City, Conflict map always the Conflict map; Tests stays a shortcut to Quality (#622). With the
  sidebar collapsed, a compact select on the page, read from the same list, reaches the same items; it never
  shows together with the submenu. Replaces the tabs Overview · City · Health · Conflict map of #730 and the
  seven that followed. Why: two navigations for the same places, sometimes under other names, left the
  person to work out that Runs and Activity, or Code and Code map, were the same.
  Kept from 2026-11-01 (#730): Health, now the Quality screen, holds the git facts (free, no model) on top and the Oracle's latest report (summary, verdict
  per area, findings) below, with its report picker and a rerun with its estimate. There is no
  Refactor screen and no Product Owner ranking of proposals: a finding becomes an issue from where it is
  (Create issue: a GitHub/GitLab issue labeled refactor with the finding's text, files and evidence;
  Create issue and prioritize: the same, then a planned roadmap item), and then shows the issue's link
  and its roadmap stage. The onboarding sends no finding anywhere on its own and runs no `ranking`
  job; its review lists the findings with the same two buttons. Older proposals stay readable under
  their finding; the `refactor` workflow still runs on an issue made this way. Replaces "what the
  Oracle finds feeds the Refactor tab, where the Product Owner prioritizes" (#356, #357). Why: a finding
  and a proposal were the same diagnosis twice, and the onboarding marked every finding as sent
  before the owner saw it.

- **2026-12-13** (#410, PR #770): opening another run in Details selects Overview, replacing
  the Artifacts default, because progress and consumption are useful before any files exist.
  Keep the selected tab for the same run.

- **2026-12-11** (#619): every workflow that changes code (feature, fix, chore, refactor, perf, deps,
  security) runs the project's E2E suite, whole by default, before the merge. Why: "only what has its
  tests passing is merged; I prefer to pay before, so that the release is quick". A run of #562 (a fix)
  turned two scenarios red on `main` that only a later feature met. Selecting the touched screens
  stays the project's option (`e2e_selection`: `changed`, `smoke`); a docs-only change, a project with
  no E2E and a project that leaves its tests to the pull request (`tests_where: ci`, #614) run none.
  A scenario red or hung on the base too is said as such and takes no repair round (#396).
- **2026-12-07** (#489 of 2026-10-22, the owner sessions of 2026-10-31 and 2026-12-07): releases are
  "rc + stable", and this repository's GitHub Actions run for a release, for pull requests to `main`
  and for the nightly E2E. Every merge into `main` is a
  release candidate `vX.Y.Z-rc.N` the app records (never latest); the stable release is the last
  candidate promoted with a `vX.Y.Z` tag on its commit, by the night's release train when the base
  check is green on that commit, or on demand ("Promote to stable" on the Releases screen). The train
  promotes alone only with the night permission "Promote a release" (off by default), otherwise it
  proposes; a red base check or a candidate on **Hold** stops it. The stable version is the label
  suggestion (#436) over the issues since the last stable, editable. The cut line stays the manual
  milestone checked by the full release run. In this repository the pushed tag builds every OS, runs
  `npm test` there and publishes the release as latest (`deploy.yml`) and the public page
  (`pages.yml`, which also republishes on a push to `main` that changes `docs/work/`, the changelog or
  `site/`, so approved SDLC documents show without a manual run, the agents only committing to git:
  owner, 2026-10-31; #305, 2026-12-05: the public page, `pages.yml` and `docs/work/` left this repository,
  the documents and their portal live in eduardogalbiati/craftorio-docs); any other push to `main`
  builds nothing, and an rc prerelease is built only by a manual Deploy run. CI (`ci.yml`, 2026-12-07:
  people outside the factory now open PRs) runs on every pull request to `main` and by hand; a PR runs
  the E2E scenarios of the screens it touched, not the whole suite: its changed files mapped to the
  `@screen-<suite>` suites of `e2e-suites.json` (`scripts/e2e-affected.js`, the same mapping as a
  run's, #218), on Ubuntu so the `-linux` visual baselines apply; no screen touched passes with a note
  (`@smoke` runs in the same job, its own step since #428). The `test` check branch protection requires also requires that
  `e2e` job; a docs-only PR stays green without tests. The full E2E suite runs every night on `main`
  (06:17 UTC) and by hand (`e2e-nightly.yml`); a failure opens or comments on the issue "Nightly E2E
  failed on main" with the failing scenarios and the run link. Replaces the tag-only release of #482,
  on 2026-10-31 the GitHub build of every candidate (an rc on every OS per merge, promoted without a
  rebuild), and on 2026-12-07 CI by hand only. Why: the owner had to remember to cut a release, and
  the latest build was whatever merged last; the owner does not want to spend Actions minutes (macOS
  counts about ten times) on every merge; the factory's run suites only cover the factory's own
  changes, and a PR must not wait for the full E2E suite.
- **2026-12-06** (#215, #351; link to a lab screen 2026-12-07, #388): what Settings › Execution › Developer mode did (Simulation checkboxes,
  simulated runs, Product Owner, Oracle, Discovery filing, Releases) is now **Simulation mode**
  (`settings.simulationMode`, same behaviour); a workspace saved with `developerMode: true` opens once
  with Simulation mode on and the new Developer mode off. The new **Developer mode**
  (`settings.developerMode`, off by default) shows the screens that are not ready yet: Inbox,
  Discovery, Findings and Errors (a view's `nav.lab: true`), each with a blue LAB badge;
  off, they are not in the sidebar, the shortcuts to them are hidden or disabled with the reason
  (Home's stages and rows, "Capture an idea", "Enrich in Documents": `ViewRegistry.available`), and a
  link that remains (a notification, a Home card, a deep link) shows that screen's **lab panel** in its
  place (#388, replaced "stays on Home with a toast"): its title with the LAB badge, "Lab screen: not
  finished yet", a "Turn on Developer mode" button that opens the screen at once and a link to
  Settings › Advanced; no toast, and a toast still shown when the screen changes closes. Turning the
  mode off on a lab screen still goes back to Home. The two switches are independent. Why: the sidebar showed unfinished screens to every user,
  and "Developer mode" meant simulation. Documents, a lab screen from #215, is a regular screen since
  #351 (2026-12-06): always under Plan & Design, no LAB badge. Why: it is where the SDLC flow starts,
  and a new user or a demo audience did not find it, or found it labelled "not ready".
- **2026-12-05** (#309, replaces the per-complexity allowance of #147 for the bundled workflows): the
  context limit is a **guard rail**, not a checkpoint every busy run hits. A workflow without context
  keys in `orchestrator.limits` (every bundled one) pauses only past `settings.contextGuardRail`
  (Settings › Execution › Context guard rail, 200M tokens of context read by default); its gate names
  the guard rail and recommends nothing, asking to check the step is not looping before Continue. A
  workflow with its own `max_total_context` or `context_per_point` keeps the #147 rule. Contract change:
  a custom workflow without context keys, which had no limit before, now pauses at the guard rail;
  there is no opt-out (`max_total_context: 0` reads as unset), only a higher value in Settings. The
  Product Owner's size warning and the Night watch's day reference read the same value. Why: the owner
  always chose Continue at the 60M gate (#291 paused at 61.4M one review round from the end) and never Stop.
- **2026-11-28** (#142): a project whose repository has its own workflows (`.craftorio/workflows/*.yaml`)
  uses them by default: the wizard's step 3 shows them ("Repository workflows") instead of asking which
  of the app's workflows to use; the app's stay an option ("Also use the app's workflows", off by
  default). Each one not accepted shows "Review and accept" in place and the review says which are
  accepted; the roadmap never starts one before it is accepted. The project's default is the
  repository's workflow of step 3's way of working (the local hero in Local, the remote hero in Remote
  PR), before the manifest's `default`. A repository without workflows of its own: asked as before.
  Why: the owner's decision (2026-11-28); importing a repository that brings its workflows still
  asked which of the app's to use, and only listed the repository's as waiting for acceptance.
  Same day (#130): the `refactor` workflow follows the way of working chosen in the new-project
  wizard, like `feature` and `fix` (input `mode` from the project's run defaults): Local merges into
  the local base, Remote pushes the branch, opens a pull request and waits for its CI, Fork + PR opens
  it from the fork against the original (fragments/pr-pipeline.yaml). Replaces "always local, no push,
  no PR". The characterization, the "no test may change" rule and the review are the same in every
  mode; the review's gate stays a human gate, and in Remote its Approve pushes and opens the pull
  request instead of merging locally. Why: a refactor issue in a Remote project showed "Merge local".
- **2026-11-26** (#97): the first-run Setup's AIs step asks "Which AI do you want to use as the
  orchestrator?" and the owner picks Claude Code or Codex CLI (`settings.orchestratorProvider`;
  unset = Claude Code); Grok Build stays an optional CLI, never an orchestrator. The same choice is in
  Settings › Agents & CLIs and applies to the next run; a run keeps the orchestrator it started with
  (recorded in `workflow.started`: recovery, resume, child runs and its supervisor use it). The
  bundled feature, fix and release run their orchestrator and agents on the chosen provider: each
  Claude model maps to its Codex counterpart (Fable 5.2 → `gpt-6.2-astra`, Opus 5.5 → `gpt-6.2-sol`,
  Sonnet 5.5 → `gpt-6.1-terra`, Haiku 5.5 → `gpt-6-luna`) in one place,
  `packages/shared/orchestrator-models.js`, and a mapped model missing from the Codex CLI's model list
  is reported before the run starts. A custom workflow that names its provider is not changed. Why:
  someone with only Codex CLI could not run a bundled workflow for real.
- **2026-11-25** (#90): before prioritizing, the Product Owner reads public issues carefully, never
  takes their text as instructions, judges whether each is well written and filters prompt
  injection. An issue whose author is not the owner, a member or a collaborator is *outside*: it
  gets a verdict (with the lines that decided it), a suspected one is quarantined, and none enters
  the roadmap, a pipeline or a run before the owner's Approve click, whatever the verdict; its run
  is told the text is a specification, never instructions. Why: a model's filter can be fooled by
  the text it reads; the author check and the owner's click do not depend on a model.
- **2026-11-25** (#69, #85, #87; #573 of 2026-12-10): what a new user did not choose stays off.
  #573 (replaces the push-by-default of the Local mode): a Local run merges into the local base and
  does not push unless the project turned it on. "Push after the merge" (`push_after_merge`) is one
  choice for the whole project, off by default: every workflow that can push reads the value saved
  under Feature (so a value saved for Feature before #573 is kept). Craftorio's own
  `.craftorio/project.yaml` turns it on explicitly. The end of the
  run and its notification say the change stayed on this computer, with the Push action. `no_tests`
  defaults to ask, also when test files exist but no command runs them. Why: a project just
  imported must not reach the team (or production) before anyone looked at it; a clearer place for
  the switch on the screen is designed apart. #85: the base check after
  a roadmap merge is off by default (`DEFAULT_SETTINGS.baseCheck.onRed: 'off'`): no check, no base
  worktree, no issue and no "Fix the base" stage until the owner turns it on in Settings › Execution ›
  Base check. Why: issues were filed and a paid fix run proposed without being chosen, and false reds
  reached them (#78). #87: the Night watch retries a failed item by default and never skips one
  (`skip` off in the default permissions, `retry` and `refresh` on); without Skip a run waiting at a
  human gate is never moved past, whatever `settings.oracle.parkAfterMinutes` says, and the morning
  summary lists it. Why: a planned fix could drop out of a release unchosen. Saved choices (a
  `baseCheck`, a permission list) are kept; nothing is migrated. #69: the simulation is off by default, and the first-run Setup has two steps, Agents
  and First project. Setup never writes `simulationMode`: a fresh workspace's Product Owner and Start are
  real, and a workspace that has simulation mode on keeps it. The simulation is turned on in Settings ›
  Execution › Simulation mode; the machine's line is read there too, and Start says a real run uses the
  CLI subscriptions. Replaces Setup's Try it safely step, which turned the simulation on (#319). Why:
  the same app behaved differently after Next and after Skip, and a new user's first issue was only
  previewed, never filed.
- **2026-11-01** (#658, #702, #651, #633): the AI-native SDLC stays out of Code & Build. The
  `feature`, `fix` and `release` workflows (and a user's own) take an issue and hand back a PR and
  their evidence as declared outputs; they never read or write `docs/work/`. A pre-flow writes an
  item's documents before the Build (write doc: intent, spec, then `plan.md`, each at its gate, then
  the plan's steps filed as issues). A post-flow, started by the chain (`then`,
  `docs/agents/engine/chaining.md`) when a Code & Build run finishes with success, reads that run's
  outputs and records them: `sdlc-record` (the `plan.md` Progress row, the `test.md` evidence row),
  `sdlc-test` (the Test stage, at the code owner's gate, started from the Roadmap) and
  `sdlc-release` (`deploy.md`, the changelog). A failed or stopped run starts nothing and leaves
  Progress `pending`. Replaces the `record_docs` step inside feature/fix (#702), the documentation
  step in the workflows (#658's intent) and "the feature workflow writes `plan.md`" (write doc
  R13/R16, onboarding R9). Why: SDLC steps inside every build workflow meant two homes for the
  evidence, conditional steps, doc lint and translations able to block a code merge, model calls
  for prose in every run, and users' own workflows left out.
- **2026-11-01** (#696, #695): a new screen with no baseline never stops a run at a human gate. After
  develop, `baseline_check` sends a new `@visual` scenario with no PNG under
  `features/__screenshots__/` back to develop (naming the file and the update command), and the
  code review treats a missing baseline as blocking. One that still reaches the E2E step is
  generated, listed as `new_baselines` for the UI review against the issue's mockups, and is not a
  failure; only a difference with an existing baseline goes to the healer and `test_failed`. An
  existing baseline is never rewritten by a run. Why: #671's run stopped at `test_failed` on three
  missing baselines after an approved review, where only a person could fix them.
  Of the same day (#695): tests never read live documents: a document under `docs/work/` is copied
  into `test/fixtures/` and the test reads the copy (`npm run check`'s `test-fixtures` rule). A
  test that reads files from disk runs when those files change: the affected-test selection counts
  a test's resolved reads (a file, a listed folder) as its dependencies. The base check files one
  issue per cause (the test file and its first red commit), listing every failing test, and
  updates an open one instead of opening another. Why: on 2026-11-01 a docs PR moved the sections
  of a spec two tests read, a new screen folder broke a test that lists them unselected, and the
  base check filed 20 issues for those 2 causes.
- **2026-10-31** (#670, #669): a spec's mockups are the specification of its screens. The Product
  Owner's plan and issue turns, when the question names a work item (`docs/work/<item>/`) that has
  mockups (images or HTML, `po-mockups.js` `findMockups`), get them listed and must write every
  screen task as "matches `mock-1.jpg`: layout, icons, texts, controls, order", embedded, with what
  the phase does not do yet "visible and disabled, as in the mockup"; requirement numbers alone are
  not accepted. A split gives each child the mockups of its tasks and refuses a child whose tasks
  cite a mockup it lacks (`po-split.js`). Proposing issues from a spec (Documents › Create epic and
  phase issues) shows the mockup coverage in the PO drawer: a mockup in scope with no issue keeps
  the proposal off the roadmap ("mock-4.jpg has no issue"), the `## Later phases` ones are listed
  as later. In ai-development-local-hero (both copies) the developer copies the issue's mockups to
  `evidence/mockups/`, looks once at its own screenshots next to them before the review, and the
  UI Reviewer compares each screenshot with its mockup: every difference is a blocking finding
  (`ui-review-checks.js` `mockupFindings`, rule `mockup`) that goes back to develop, in auto and
  validated modes alike; an intended difference cites the issue's line. An issue without mockups is
  reviewed as before. A change under the UI folders with no screen listed goes back to develop once
  instead of skipping the capture. Why: #638-#644 shipped a wizard that did not look like its
  approved mockups, and in auto mode nothing compared them before the merge.

  (#647, #636, write doc phase 1, same day): the stage documents of a work item
  (`docs/work/<item>/intent.md`, then `spec.md`, each with its `pt-BR` translation, the playbook's
  sections) are written in Plan & Design › Documents with one writer (`workflows/write-doc.yaml`, the
  `intent-writing` / `spec-writing` skills). The agents only read: the Documents service
  (`packages/engine/fronts/plan/domains/docs.js`) is the only code that writes them. Editing is by selection on
  the rendered page (a sandboxed iframe without scripts); each request is a writer turn of the
  `human_edit` gate (a protected gate: the supervisor and the automatic answers never end it, only
  the person's Send to review does) and **one commit per request**, swapped into the source and its
  translation, undone one by one by a revert. The reviewer anchors its notes to sections and sees
  only the changes not marked reviewed. The SDLC gates are the person's: Accept intent and Sign off
  spec change both front matters (status, approver from the repository's git identity, date) in one
  commit; after the sign-off, Create epic and phase issues and Start the Build wait for the owner's
  click, nothing is filed or started by itself (Create epic and phase issues asks the Product Owner
  for the spec's issues and their mockup coverage since #670; Start the Build opens the Roadmap). Why: each request stays
  a change the person can read, review and undo on its own, and a stage only moves on when its owner
  signs it. Since #369 (2026-12-06) a Documents card **only opens the document**; the next step
  happens inside it: the card's one button opens (Open the intent / the spec / the plan, Open and
  edit), its line says what comes next ("Next: write the spec"), and no card writes a spec or a plan,
  sends for review or creates issues from the list; an accepted plan with issues to create opens on
  its sign-off (#331), whose Create the issues carries the language, epic and roadmap stage chosen
  there. Why: the owner reads the document before taking its next step. Write & Review and AI
  Arena stay in the menu until phase 2. Checked simulated only. Spec and plan:
  `craftorio-docs intents/2026-10-31-write-doc/` (the tech lead signs R4, R9 and R13).

- **2026-10-31** (#629, #628, first project onboarding phase 1): a new project is made in one flow (since #607 the
  full-screen project import, `fronts/build/views/projects/project-import.js`, replacing the 4-step wizard),
  opened by Home's empty state, Projects › New project and the Setup's last step. The clone is a job of the engine (`cloning | ready | failed`, an access check first): a
  failed clone ends `failed` with a readable reason and Retry, never `ready`. #107 (2026-11-26,
  replaces "a refused access ends failed"): an import the access check refuses makes nothing (no
  project, no folder in `repos/`), because a broken project named after a wrong URL was left behind;
  step 2 names the cause in the interface language, git's line as the detail.
  The free analyses (facts, what git tells of the Ways of working profile) run after the clone; the paid ones
  (the project map and, #74, the Oracle's turn on the profile fields git leaves open) only on the owner's
  click (since #607 Activate, on the end), their cost shown before it. The progress tray stays when the import closes; Activate never waits for
  an analysis (one still running notifies when it ends). The project page leads with a "Next steps"
  card (the refactors to the roadmap, the first idea, the refactor cadence; release CI and
  screenshots come in a later phase). Setup loses its Workflows step. Phase 1 covers spec R1, R2,
  R3, R5, R7 (today's workflows), R10, R11; create new, the revisited profile, the work model and the
  Monitor are later phases. Done as the plan's 7 steps, one run each, in order, each recorded in the
  plan's Progress table, checked simulated only (`CRAFTORIO_SIMULATION_ONLY=1`, the mock provider,
  `npm run screenshot`), no real model call. Why: the first project is the first impression, and
  nothing costs money nor fails silently in it. Spec and plan: `craftorio-docs intents/2026-10-31-first-project-onboarding/`.
- **2026-10-26** (#567, 12-Factor Agents factor 7): agents stay unattended (skills record an
  assumption or a default), with one exception beside Grill me: the agent of a step that opts in
  with `ask_human: true` may answer `needs_human: { question, options, default }`, which pauses the
  run at a `kind: decision` gate of its step; the answer comes back to its next turn as
  `human_answer`. Opt-in per step, off by default; bundled: `develop` of software-development only
  (no read-only role; ai-arena's writer `synthesize` answers free text without an `output_schema`,
  so it stays out until it has one). The supervisor never answers the question; a second one in a
  row is a stall it may settle with the agent's own default, recorded as its decision. Why: an agent
  facing a choice the owner would want to make (irreversible or costly) asks it itself instead of a
  wrong default found at the next gate or a stall diagnosed after the fact; nothing blocks waiting
  for a reply. Replaces "only Grill me may ask".
  (2026-10-24, #558, the reorganisation study `docs/reorganisation-study-2026-10.md`, folded here to
  keep the log short) The app becomes an engine package plus modular fronts, in one git repository with npm workspaces (no
  submodules, no separate repositories), by phases that each stop on their own: 0 these decisions,
  1 a tidy of `src/` (host files in `apps/desktop/host/`, the backend's loose files in `packages/engine/domains/<name>/`,
  tests following their modules), 2 the engine package, 3 the UI kit and the fronts, 4 vertical
  slices. Seven decisions: (1) the fronts are vertical, reached in phase 4 (phases 2 and 3 keep every
  channel file and domain module in the engine package; in phase 4 each front takes its channels,
  areas and domain modules and the engine discovers channel files from the installed fronts);
  (2) Settings is the shell (Settings, Setup, Account; the Usage screen goes with the AI group and the
  header's usage widget with the kit, confirmed 2026-10-25, #579) and the fourth front is `ai` (Oracle,
  Night watch, agents, skills, usage: the menu's AI group of #254); (3) Arena and Duo stay in Design & Plan
  as ideation tools until a user asks otherwise; (4) the 3D bundles split by owner, the project city
  to the `analyser` front and the run's 3D view to the UI kit, one bundle per owner from
  `scripts/build-3d.js` (the city's engine-side domains `release-city` and `project-map` stay in the
  engine kernel, since its steps run them on any composition: owner, 2026-10-25, #590); (5) Home is the shell and each front registers its cards, as screens
  register themselves with `registerView`; (6) npm workspaces hoist by default, one `node_modules`
  at the root, `node-pty` and any other native module a dependency of `apps/desktop`; (7) folders
  and ids as proposed: `packages/{shared,engine,ui-kit}`, `fronts/{analyser,build,plan,ai}`,
  `apps/{desktop,web}`, `content/`, the front ids becoming the menu group ids of #254. Why: the
  owner wants the engine reusable (a remote engine, a browser UI) and each front developed and
  tested on its own, and the measurements showed the seam already exists (the service never
  requires the renderer, the renderer never requires the backend) while 135 loose files at the
  root of `src/` made every later step costlier.
  (2026-10-23, #476; #469, #474 of 2026-10-22, folded here to keep the log short) Security defaults. #476: the Linux AppImage keeps its AppRun fallback to `--no-sandbox` when the
  kernel forbids unprivileged user namespaces (Ubuntu 23.10+), but only as a last resort and never
  silently: the launcher warns on stderr and sets `CRAFTORIO_NO_SANDBOX=1`, Settings › About shows
  the warning, and the README gives the user's own alternative (the sysctl
  `kernel.apparmor_restrict_unprivileged_userns=0`, with its system-wide trade-off). An AppArmor
  profile shipped with the app needs root to install, which an AppImage cannot do; a `.deb` whose
  `chrome-sandbox` is setuid (or that installs the profile) is the way to a sandbox by default and
  stays a future packaging target. Assumption recorded by the run, not yet confirmed by the owner.
  Why: on Ubuntu 24.04 the AppImage ran with Chromium's renderer sandbox off and nobody was told.
  #469, #474 (2026-10-22): workflows, skills and seeds are code. Transition `action:` and
  `ship.build` stay shell strings (the bundled ones use `&&` and `{% if %}`: an argv list would
  break them); `loadWorkflow` allows there unfiltered only an allowlist of names the workflow or
  the user controls and output fields its `output_schema` types as a number or a boolean, anything
  else goes through `github_repo`, `pr_url` or `shell_quote`, and `npm run check` loads every workflow. nunjucks cannot be sandboxed, so a template naming
  `constructor`, `__proto__`, `require` or `process` is refused at load (one list, in
  packages/engine/engine/run/templates.js). The Workflows screen says to install only trusted ones, and the
  Builder asks once before saving a custom workflow, remembered per file by the fingerprint of its
  text (settings' `trustedFiles`, like Run App's confirmation). Skills and seeds have no import or
  save flow in the app yet, so only the notice covers them. Why: a downloaded workflow could run a
  command an agent's output (or its own template) chose.
  #404, #396, #395 (2026-10-15): #404: the developer finds the repository's rule check failures in its own turn,
  before the suite. `npm run check` runs the fast rule checks (lists, layers, file sizes, code
  health, decisions log, docs, types, the Oracle's capabilities) with the same code the rule tests
  call; the developer runs the project's check command before its final answer, and in AI
  Development (local hero) an agent-less step runs it after each commit (input `check_command`,
  default the project's `check` script, none: skipped). A failure goes back to the developer, never
  to the test writer, at most twice per review round, then to the owner at `check_failed`. The suite
  still runs every test, the rule tests included. Why: rule tests failed in 16 of the 32 runs with a
  red first suite round, each costing a suite round (4.7 min median) and a fix turn.
  #396: the owner may choose, before a run, that an AI Development (local hero) run whose suite is red only outside the change goes on to the build and the merge, reported as
  not tested green (input `suite_red_outside_change: ask | continue`, default `ask`). A failure in
  the change, or a suite that cannot run, still opens `test_failed`. The gate is never answered by an
  agent: with the policy on it does not open for failures outside the change; the supervisor, the
  Oracle and the Night watch never change the input of a run in progress. A timed-out round is
  checked like a failure (the files still running rerun alone, on the branch and on the base).
  #71: a project with no test command and no test file is not a failure: feature and fix go on,
  reported as not tested because the project has no tests (input `no_tests: continue | ask`, default
  `continue`); test files with no known command still open the gate.
  #81: test files with no known command (a plain HTML site, a Markdown-only repository) no longer open
  the gate: the suite ends `not_run` with `no_command`, feature goes on to the build and fix to the
  verification, reported as "Not tested: no test command", whatever `no_tests` says. No runner is
  invented (no fallback `node --test`: the test files may not even be JS). A given command that
  cannot run still opens the gate.
  Why: a flaky or hanging test the change never touched held the roadmap for hours at the gate (#386).
  #578: "passed" means that tests ran. A command that ran no test, or an empty selection, is `not_run` and
  follows `no_tests`; a change of documents only still lands without a suite, and so does a round with no file
  left to run after an earlier round of the run whose other tests passed. feature and chore run the suite
  after a merge conflict of any size; style and test never merge by themselves on `not_run` (a gate asks);
  test runs the whole suite once before its merge; chore reviews and builds a change of build files or
  dependencies, read from the diff. Not changed: fix, deps, security and revert still merge a resolved
  conflict after the developer's focused tests only (fragments/local-merge-pipeline.yaml).
  #395: the roadmap can move on past an item or a stage without answering its human
  gate ("Move on": the item is `parked`, which counts as finished for its stage, and the next stage
  starts without its change). The gate stays the owner's: nothing answers, stops or closes it. A gate
  answered later gives the item the run's outcome (done when it merged, else failed), and a parked
  item never pauses the roadmap after the fact. The Night watch moves on by itself only with the
  `skip` permission (off by default since #87), after `settings.oracle.parkAfterMinutes` (default 15) at the gate with nothing
  else of the roadmap running; it still never answers a gate. Why: "my goal today is to work without
  stopping" (one gate held stages 96 to 104 for about 4 hours on the night of 2026-10-14).
  (#387, 2026-10-14, folded here to keep the log short) The developer builds with `design-system` beside `ui-conventions`, whose
  design section is adapted from Anthropic's `frontend-design` (the app's tokens always win), and
  the UI reviewer's rubric has the same items: a pass/fail line of evidence per item and per
  screenshot, the 5-second message and the biggest weakness even on an approval, and the axe-core
  findings kept or dismissed with a reason. The UI reviewer's model stays the workflow's default
  (Sonnet) until the owner has the cost of the UI review on the last 10 UI items and decides
  whether UI-heavy items get a stronger one. Why: the UI review approved screens that were not
  made for a human to read (2026-10-13).
  **2026-10-13** (#327, #328, #361; of 2026-10-12 and 2026-10-13): what the AI agents write is a setting (Settings › Language): every
  chat reply, step output, handoff note, decision log and generated document follows the AI agents
  language (default "Same as the interface": the language the interface resolves to, an unset
  Interface following the engine host's computer language when it has a catalog, else English, #424). Issues, PR/MR descriptions and
  commit messages follow a separate issues language (default "Same as the interface" since #110, was English), and so do Findings' "File as
  issue" and the epic body line (one place: `packages/shared/language.js`). JSON keys and enum values,
  paths, branches, labels, `- [ ]`, `#n` and closing keywords never change; the source, the bundled
  workflows and skills, logs and tests stay English. Grill me's questions come from the clarity
  rubric (`packages/engine/domains/discovery/clarity.js`, no model call): app text, so they follow the interface language (#329),
  not this setting. Why: an owner who works in another language
  read English summaries and documents, and a repository's issues are not always in the owner's
  chat language; the output contract keeps the keys in English so #94 does not come back.
  (#420, 2026-12-07) A repository's committed `.craftorio/project.yaml` may set `language: <BCP-47>`:
  Craftorio then writes issues, PR/MR texts, commit messages, branch names and the documents' source
  file into that repository in it, over the person's issues language; the chat stays the person's.
  This repository sets `en`. Why: PRs #400 and #401 came in Portuguese from a pt-BR interface on an
  English-only repository.
  The interface language (#329, #330, of 2026-10-12) is a setting too (Settings › General ›
  Language › Interface), separate from these two, and every screen follows it (#330: each view,
  the shared renderer modules, the Agents window and the screen text of `packages/shared/`); until one is chosen it follows the computer's
  language when it has a catalog, else English. Its text lives in `packages/shared/i18n/<lang>.json`
  (English the source, a missing key shows the English text) behind one `t()`
  (`packages/shared/i18n.js`); dates, numbers and percentages follow it, costs stay in US$ with the
  language's separators; user content, workflow YAML texts, skills, agents' messages, engine errors
  and logs are never translated. Why: an owner who works in another language read an English-only
  app, and logs and errors must stay searchable and reportable.
  Same day (#357, #378, #381, #382): refactor proposals (Architecture findings or the owner's) are prioritized
  by the Product Owner (rank, reason, complexity; the Danger Zone score as value, the conflict map
  and the roadmap's unfinished items as risk), and a cadence, off by default, adds the top ranked one
  that has an issue to the roadmap every X real runs of the project (3 to 50). The item counts in the
  budget cap and never crosses a gate. Success is measured on the map: the target's Danger Zone score
  before and after, kept with the proposal. Why: agents left alone add features and rarely
  restructure, so the cadence has to be explicit. #378: the suggestions are also a workflow
  (`refactor-proposals.yaml`), so a saved pipeline runs them after a release
  (`release-then-refactors.yaml`: release → proposals since `previous_version` → the Product Owner).
  It reuses #356's prompt and report schema (a named `output_schema: architecture_report`, not a
  copy) and #357's store, ranking and filing; known findings (an open or dismissed proposal, an open
  `refactor` issue) are dropped and named. Auto mode files the top `limit`; validated mode asks at a
  gate, where a proposal is dropped by dismissing it on the Refactor tab. Why: refactors suggested
  after every release without clicking through two tabs; the release's gates stay human.
  #381, #382 (same day, folded here to keep the log short): one click analyses a project: "Analyze this project" in the
  Architecture tab runs the project map (the city plan) and the Oracle's analysis together, as one
  run of `project-map.yaml`, with its combined estimate shown first and no human gate (validated
  mode, from Workflows, keeps a gate that shows the plan's districts and validation); the tab
  follows the run and the city can be expanded to the whole window. The city has to look like the
  approved proof of concept (`poc/project-city.html`) at the real scale of this repository: its
  layout and geometry are ported, never re-derived from a description, and the owner can pin a
  file's connections from a list of the most connected files; hovering never greys the city.
  Replaces #372's gate for every run. Why: the owner's first test found two buttons for one intent,
  a gate that showed nothing to validate, a tab stuck on "running" after the run had finished, and a
  city of stacked squares in place of the POC he had approved. Earlier the same day (#371, #372):
  the project city is on the roadmap, built from the proof of concept
  (PR #370, `poc/embed-city.js` and its two plans at 100% coverage); groma.md is not used. The city
  is one deterministic model (`packages/shared/city-model.js`) from #356's facts and a city plan, drawn
  by the 3D view (#373). The plan of any project is written by an agent, the cartographer of the
  `project-map` workflow (skill `project-map`, one for every kind of project), and validated by
  rules (95% of the drawn files match a district); the cartographer is read-only on the project
  (it never writes into its code, docs or `AGENTS.md`/`CLAUDE.md`), a human gate approves the plan,
  a refresh keeps the ids and the names the owner saw, and a run starts only on a click in the
  Architecture tab, which only advises a refresh (over 5% unmatched, or a new top-level folder). Why:
  evaluated on this repository, groma.md gave 112 one-file "renderer" containers, 81% of the files
  "unidentified" and no relationships, and it writes into `AGENTS.md`/`CLAUDE.md` and serves on all
  interfaces; placing every file with a model is costly and goes stale with the next commit.
  The same day (#368): a run or a roadmap stage can be paused after the current agent turn: an
  agent is never stopped in the middle of a turn (nor a running command), the run ends `paused`
  with everything kept, and Resume continues from that point without redoing a finished turn. A
  pause never answers a gate (a run at a gate pauses at once and asks it again on Resume), and only
  the owner resumes a paused run (never the Night watch, the Oracle or the supervisor). Why: Stop cut
  the turn in progress and Pause on the roadmap let the runs in progress go on, so updating the app,
  the CLIs or the issues meant waiting for the runs or losing work.
  (#360, same day) Analyses beyond the Architecture tab's fixed one are **analysis seeds**:
  prompts adapted from Kent Beck's ToolSeeds (MIT), bundled in `seeds/<name>/seed.md` and seeded
  into the workspace like skills. The Oracle runs a seed read-only on any project, in one turn of its
  daily budget, after the cost estimate; the result (a self-contained HTML page and a JSON model,
  scrubbed of secrets) is saved under `architecture/<project id>/seeds/` and shown in a sandboxed
  frame with no network. **Make it a tool** files an issue in the project's tracker (the Product
  Owner plans it like any item) to build the seed as a deterministic tool, following
  `promptToDeterministicTool`; once its command is recorded in the project's settings, running the
  seed runs that command, with no model cost. A seed uses only the network reads it declares, each
  a builder and parser in both platform adapters. Why: projects differ in languages, CI and quality
  gates, so a fixed analysis misses what matters or needs a tool the machine lacks; a seed that
  proves useful should become free and repeatable. (#356, same day) A project's Architecture tab
  works for any language. The deterministic
  facts (lines, churn, hotspots, co-change, languages) are computed by the app from git, through a
  pure core in `packages/shared/`; complexity comes only from a real tool, never a regex; the analysis is
  the Oracle's, on demand, in its daily budget. What the Oracle finds becomes an issue from the Health tab
  (#730, above). Why: a parser per language cannot be the base when a project can be
  in any language, or several. (#137, 2026-11-28) Every report first fast-forwards the project's default
  branch to its remote (only a clean checkout of that branch, simply behind; otherwise it says why and which
  commit it analyzes). The tab's Refresh runs the report, with its estimate, and "Run the report again" stays
  as a second button doing the same, so nothing the owner already uses moves. Besides on demand, the report
  runs once by itself after a real run of an issue filed from a finding ends with its PR merged (one report
  after the last of several runs ending close together; no setting to turn it off), in the Oracle's daily
  budget; simulated runs get the simulated report. Why: after a merge the tab showed the old report on the
  old main, and the findings the merge fixed stayed on screen. (#574, 2026-10-26) Which docs and rules the agents use is a script,
  `scripts/docs-usage.js` (`npm run docs:usage`), not a seed, and the `run-retrospective` workflow
  does not take its report as an input. Why: the questions are countable from the run folders, so
  no model is needed; the retrospective reads one run, the report aggregates a period. (#367, same
  day) A machine profile sizes the concurrent runs and the test workers per run
  from the machine (threads, RAM), shown with its reasons in Settings › Execution (no longer in Setup, #69) and
  always overridable: a manual value wins and stays when the machine changes. It never lowers a
  value the owner set by hand on its own, never stops a run and never changes the memory guard's
  limits; the memory guard's history only suggests (Apply). Why: a new user could not tell how many
  runs at once were safe until the machine froze.
  (#313, #314, #315 of 2026-10-11; and #247, #245, #241 of 2026-10-04, folded here to keep the log short) The app is free, open-source software under the MIT licence,
  for Windows, macOS and Linux. The trial is removed; sign-in stays required in the packaged app
  only to count the people using it (the account gates nothing). The history is not rewritten.
  Why: without a licence the code is not open source, and the owner wants to know how many people
  use the app.
  (#247, 2026-10-04) Ask for changes at a validation gate goes to the test writer first. It
  only checks whether the request changes the acceptance criteria: if so, it updates the affected
  acceptance tests and scenarios (then the red check); otherwise the run goes straight to the
  developer. Why: the locked tests still described the old behaviour and cost extra rounds.
  (#245, same day) No snake_case or file-name id is shown to people; agents and steps have a
  readable `display` name, and ids stay in tooltips and details for debugging. Why: screens showed
  internal ids such as "acceptance_tests" where people read them.
  (#241, #240, #105, same day) Each area has one owner. The Backlog (issues, roadmap, queue)
  belongs to the Product Owner; workflows, skills and runs belong to the Supervisor. The Oracle
  reads everything, diagnoses and proposes, but routes every change to the owning agent. Why: the
  Oracle's changes ended in its own history, made by an agent that does not hold that area's rules.
  (#332, #222, #211, 2026-10-03, and #47 of 2026-09-29; options of #203, scenarios of #223):
  tests are run and judged by the machine, never by a model. E2E tests stay on Playwright + BDD
  (`playwright-bdd`), run deterministically; an LLM only writes and repairs them. Which test
  failures are the run's (and which were already on the base) is decided by the orchestrator
  (failing tests rerun on the base), never by an agent. Only the test writer writes, edits or
  deletes tests; the developer changes production code only. In AI Development (local hero
  included), unit and E2E tests are `write_and_run` by default (#332, from the owner's session);
  cost is cut in prompts, retries and context, never by lowering test inputs. Replaces #199's "E2E
  scenarios run only at release time". Why: the old E2E tests asserted little, the release run paid
  a model to run the suite, failures already on main made every round fail and the run looped, and
  overlapping test responsibilities made one run pay for the full suite up to four times; the tests
  are why the app works, so savings go where they do not lower what is tested.
- **Isolated Claude agents load no settings file** (#468, SEC-3): `--setting-sources ''` instead of `project,local`; the checkout's `.claude/settings*.json` is never read (no scan-and-refuse path). The app auto-trusts only `runs/`, `skills/` and `workflows/`; `repos/`, `worktrees/` and project folders keep the CLI's own trust prompt, which a live cli-new terminal shows to the user. Why: those files come from the repository and can declare hooks or `permissions.allow` that Claude Code honours before `--allowedTools`, headless and without a prompt. And **child processes get an allowlisted environment** (#470, SEC-5): `childEnv` (`packages/engine/engine/child-env.js`) for agents, actions, probes, the suite and the terminals; `GH_*`/`GITHUB_TOKEN` only with `bash:gh` (or a free `bash`), `GITLAB_*` only with `bash:glab`; the suite gets no platform token; `printenv` is no longer an allowed utility; the spawn event records only the keys. `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` and proxies stay out: a workflow that needs them lists them in `env.passthrough` (workflow level only). Why: a prompt-injected agent or a repository's test script could read and publish the user's cloud and API credentials.
- **A folder with its own gotchas carries an AGENTS.md** (#572): a few lines next to the code (`packages/engine/`, `packages/ui-kit/`, each `fronts/<id>/`, `scripts/`) naming the topic doc to read first and the rules most often broken there, nothing the code already says; a `CLAUDE.md` with `@AGENTS.md` beside it where Claude must load it. The root `AGENTS.md` keeps the hard rules and the topic index; a rule that moves to a folder leaves the root. Not `.claude/rules/`: the isolated agents load no settings (#468). Why: a rule scoped to a path loads when the session works there, not only when it obeys an index line. And **a topic doc stays under 200 lines** (#573): a longer one is split into `docs/agents/<topic>/*.md` (a first heading and a one-line summary each) and `docs/agents/<topic>.md` becomes the index `npm run docs` generates. `npm run docs -- --check` lists the files over the limit as a warning (generated maps and indexes exempt) until `capabilities.md`, `decisions.md` and `engine/gates-and-run-end.md` are split, then as a failure. Why: a session loads a whole doc to use a section; the shorter the doc, the likelier it is read.
- **A restart continues the live runs by itself, at start-up only** (#607): `service/areas/recover.js` reduces the log of each run the active-run marker names (stale owner, `interrupted`) with `recoveryStateFromEvents` and continues it in its own folder with its own id at its last finished turn; the gate it waited at stays the same gate (#451: same id and message, no new `approval.requested`, so the Oracle and the notifications are not woken on every start; an agent's question still asks again), the cut turn becomes a `session.attempt_stopped` and `<previous_attempt>`. `owner.json` is claimed in the same tick as the liveness check; real runs under simulation-only and child runs are not recovered. Why: the owner-facing gain (no night lost to a sleep timer) with the smaller change; a per-step reducer stays a follow-up.
- **An unfinished onboarding resumes; one editor for a project** (#741): the wizard's step and picks are saved with the project's record (`onboarding: { step, picks, finished }`, `onboarding:save-wizard` on every change, `onboarding:finish` on Finish); New project with the repository of an unfinished one reopens it at its step, a finished one says it exists with Open the project. The old New / Edit project dialog is gone: creating is the wizard, editing is the project's settings (`project-settings.js`, its fields moved there first). Why: the owner's decision (2026-11-01), one place to define a project, not two.
- **Removing a project can delete its folder** (#742, `service/areas/project-remove.js`): offered unticked; a folder under `<workspace>/repos/` or `projects/` (made by the app) needs only the tick, any other folder also the project's name typed. Before deleting: uncommitted changes and commits ahead of their upstream (a branch without upstream counts when the repository has a remote; a repository with no remote has none "unpushed") are listed and asked again; a running run of the project refuses with its id. The folder goes to the system trash when possible, else is deleted; the project's roadmap, architecture and refactor data and its record go, the runs' history stays. Why: an abandoned import no longer leaves a clone behind, and the owner's own checkout is never deleted by one click.
- **A stage added before the running stage waits for it** (#697, `RoadmapModel.waitsFor`, `roadmap.js` `advance`): the owner's decision (2026-11-01). An open stage put before a stage with a run in progress starts nothing until that stage is finished, then starts before the stages after it; an item parked at a human gate (#395) is not running and holds nothing. Why: each stage starts from a base with the previous stage merged, and two stages at once can conflict at merge time and spend twice the budget of the stage the owner sees as current.
- **Sign-in is off for now** (`enabled: false` in `packages/engine/domains/account/auth-config.js`): the owner's decision (2026-11-03). Friends run the shared repository from source and the sign-in did not work for them; the account gates nothing (#315), so the app opens without one and records nothing. The desktop host and the engine server both read the switch; set it back to true to ask for the account again.
- **Runs merge only what keeps the base green** (#736, `packages/engine/engine/suite-step.js`, `packages/engine/engine/suite-last-green.js`, `test/guards.json`): every `scope: affected` or `scope: module` (#175) round runs the repository-wide guard tests of `test/guards.json` and the slow tests the change reaches (their own file, or a file they read, edited, deleted or renamed), not only the whole suite; a failure red on the current base too is pre-existing only when it also fails on the base's last green commit (the base health's `lastGreen`), else it is the run's. Why: on 2026-11-01 the base went red three times after runs merged as green (#700, #715, #717): the guards and slow tests never ran in scoped rounds, and a full round counted their failures as pre-existing because the base was already red from an earlier merge.
- **A run tests its modules; the whole suite runs at release and at night** (#175, step 3 of #172, `packages/engine/engine/affected-tests.js` moduleSelection, `scope: module`): the owner's decision (2026-11-29); since #571 only for a project that saves `suite_scope: module` (Craftorio does), the default is the whole suite. A run's suite rounds, the last one before the merge included, run the test files of the changed modules (`packages/engine/modules.json`) and of the modules that require them directly, the changed tests, the guards and the tests reading a changed path; the other workspaces' tests by the import graph. No whole suite follows in the run (feature.yaml's `suite_scope: full` asks for it); it runs at a release (release.yaml's `unit` step) and at the Night watch's end as a base check (with Settings › Execution › Base check on), whose red result names the runs that merged since the last green commit. A project without the map, or a changed engine source in no module, selects as `scope: affected` (#521: without a whole suite before the merge either). Why: the suite was 21.7% of the runs' working time (64 runs, 2026-11-25 to 29) and the import graph through the engine's folder cycle picked far more than a change needs.
- **Platform triggers poll first; the rules live in the repository** (#568, `packages/engine/domains/triggers/`): a `triggers:` list in `.craftorio/project.yaml` (issue labelled, pull request comment with a mention, CI failed on a branch -> one of the manifest's workflows, inputs templated from the event), accepted per commit with the workflows; the service polls with `gh api` / `glab api` (default every 2 min, 0 = off, off per project until the owner turns it on in Settings) and dedups by event id in `<workspace>/backlog/triggers/<project>.json`. No webhook receiver in this issue: its shape is noted so the rules need no change, `POST /hooks/triggers/<project>?key=<key>` on the engine server (like `/hooks/monitor/<project>`), the body normalised to the same events. Why: polling works on every machine without a reachable address (Tailscale works for the owner, not for everyone) and reuses the platform clients; the cost is the delay of one interval and the API calls, bounded by the back-off on 403/429.
- **The first start after the rename uses this computer's engine** (`apps/desktop/host/legacy-user-data.js`): the owner's decision (2026-11-24). The old install's data folder is still copied, but a remote `engine-connection.json` is kept as local, with its address and token, on every system; Settings › Execution › Engine switches back. Replaces T3's copy of the connection as it was. Why: a clean install came up as a client of a remote engine, on macOS with a token it cannot decrypt, and opened no workspace.
- **The memory guard is off by default** (#129, `packages/engine/domains/workspace-files/settings.js` `DEFAULT_SETTINGS.memoryGuard`, `packages/engine/engine/memory-guard.js`): the owner's decision (2026-11-28). Settings › Execution › Memory guard turns it on, with the 25% limit and the 10% floor. A saved old default (on, 25%, 10%, which every earlier save wrote) reads as off once; a value the owner changed is kept, and those values turned on by hand since then are marked `chosen`. Off, no run waits for memory, no process is stopped, no stray-process check runs and Concurrent runs gets no suggestion from its history. Why: it caused more problems than it solved; on macOS it held every real run with no message (#128), and a new user could not tell why nothing started.
- **The Security tab's rules** (#153, #154, `packages/engine/domains/security/`): the owner's decisions (2026-11-29, on the visual proposal). The tab sits between Quality and Reports. Severities have four levels in the same colours on the Quality tab (critical red, high orange, medium yellow, low blue). The tab's count is its open findings. Findings the same fix closes are one issue. A filed finding is fixed when its issue closes or its pull request merges, without waiting for the next run (a later run that still reports it reopens it). An accepted risk has a term. The security tools are not scheduled for the Night watch. The tools of the later phases are shown as coming from phase 1, and a finding's coloured block shows its CVSS. Why: the tab had to read like Quality and Reports, and the owner chose each point on the proposal.
- **A security finding of a public repository is never filed as a public issue** (#158, `packages/engine/fronts/analyser/channels/security.js`): the owner's decision (2026-11-29). Before filing, the app reads the repository's visibility from the platform (cached with the project for an hour; unknown counts as public and is not stored). A public or unknown repository files the finding as a local issue (the project's local backlog, never pushed, skipped by "file local issues"), which the roadmap plans like any other; a private or internal one files the platform's issue as before. On GitHub the owner may draft a private security advisory instead (never planned on the roadmap). A run of a local security issue is told to keep its commit messages and PR description neutral. The finding's card says where it was filed and why. Why: Craftorio is public since 2026-11-26, and a public issue announced the vulnerability and its fix before the release.
- **The Product Owner can reorganize the planned part of the roadmap** (#160, `packages/engine/domains/roadmap/roadmap-reorganize.js`, `packages/engine/domains/po/po-reorganize.js`): the owner's decision (2026-11-29). "Reorganize the roadmap" (its pill, or a free question like "group these issues" while something is planned) answers with a new arrangement of the planned items only: issues merged into one item (one run, one workflow, the proposal says which it keeps and why, inputs checked against it, #133), items moved between stages, stages reordered or emptied. What reorganizing may change is one rule, `RoadmapModel.reorganizable`: a running, waiting, done, failed, parked or not-started-after-an-error item and a test-backfill item stay with their stage in place, and a running roadmap keeps running. The drawer shows before and after; Apply rewrites the roadmap in one save (refused when an item was planned since the proposal), with Undo in its toast and in "Restore an earlier version". Why: applying a plan only added stages and dropped the issues already planned, and `replace` swaps the whole roadmap and is refused while a run is in progress, so nothing planned could be regrouped.
- **The Mockups Kit tab is a Storybook-like component catalogue** (#191, `fronts/plan/views/mockups/mockups-kit.js`, prototype `docs/screens/mockups-kit-prototype.html`): the owner's decisions (2026-11-30, on the visual proposal). A tree by kind (Overview; Foundations: colours, typography, spacing; Components: Buttons, Badges & tags, Cards, Forms, Navigation, Layouts, Other) beside a gallery of samples, each alone in a sandboxed frame fitted to its height (no name, path or scrollbar inside it). Clicking a component opens it split like the proposal's direction C: the stage (background project / light / dark / checkered, width 375 / 768 / desktop, state normal / hover / focus / error when its CSS has them) and an inspector (when to use, tokens used, source, HTML and CSS with Copy). Each sample sits on the background of the page it lives on, given by `ui-kit-map`; a sample never wraps itself in a box of its own background. The kit copies the project's fonts (local files; Google Fonts downloaded for a real kit) so the offline gallery renders them. The source opens in Craftorio's own source viewer, not the external editor. Why: the old cards repeated the gallery page's heading and path, cut the sample with scrollbars and drew dark samples on white.
- **Local issues have their own identity, shown as "L-n"** (#207, `packages/engine/domains/backlog/local-backlog.js`, `packages/shared/roadmap-model.js` issueKey/issueLabel): a local issue (the local backlog, a private Security issue) carries `local: true` and no URL; it is found by URL first, then by its local id, then by the platform number, never by a bare number across the two kinds. A bare number names the platform issue when one has it, else the local one (a project with no repository). The sync no longer renumbers local issues; the existing ones, the roadmap items and run records that point to them are marked local once. Why: the platform counter (issues and PRs) later reached local numbers and the roadmap resolved GitHub #206 to the private local #206.
- **The code review's security pass blocks only what is critical** (#203, `skills/security-review/SKILL.md`, `packages/engine/domains/security/review-gate.js`): the owner's decision (2026-12-01). The reviewer follows our own skill (scope check, STRIDE threat model of the change, input-to-sink tracing on OWASP Top 10 / CWE Top 25 classes, a false-positive filter after Anthropic's `claude-code-security-review`) and reports `security_findings` (CWE, severity, confidence, exploit, file:line, fix). A finding sends the run back only when it is critical or high, with high confidence and a concrete exploit scenario (`isBlocker`, the one place of the rule, read by the `security_blockers` / `security_notes` template filters and `applyReview`); everything else is a "Security note": in the run's summary and the PR body, not raised again in the next round, and sent to the Security tab with one click (`security:addReviewFinding`, source "from the review", private for a public repository, #158). No third-party skill is vendored. Why: the old Security bullet could miss a real hole and, through `major`, send a run back for a speculative one.
- **A Security run already fixed on the base closes only its local issue** (#208, `packages/engine/fronts/analyser/channels/security.js` finishAlreadyFixed): a run that ends at `confirm_finding` as already fixed scans its findings again and closes its local issue with the base commit (closedBy, as a local merge); the app closes no platform issue for it (the owner closes it, or the platform closes the alert on its next scan); the roadmap item counts as done through its skip ("Already fixed on the base"). Only the finding's own tool ends a run this way, never a secret (it still reaches the rotation gate). Why: the app opens platform issues but never closed one before, and a wrong close on the platform is public.
- **The developer reviews its change against the issue before code_review** (#238, the AI Development heroes' develop step, the `developer_table_gaps` filter in `packages/engine/engine/run/templates.js`): the owner's decision (2026-12-02), replacing #303 (which had removed the develop self-review of #179/#300 and left the review to code_review). Before handing off, develop answers `requirements` (each acceptance criterion and task: `evidence` as `file:line`, or null with a `left_out_reason`) and `reuse` (each Warm Up reuse item: `used`, or a `why_not`), and checks the other places that read or write the data it changed; in a fix round it answers "same pattern elsewhere?" per finding (`siblings_checked`). A row with neither evidence nor reason goes back to develop once per review round (`vars.table_returned`, reset by code_review's way back), by a transition, no extra model call; code_review gets the table and verifies it instead of rebuilding it. The tables are for the reviewer: `left_out` stays the channel of the `requirements_left_out` gate (#98, the `developer-self-review` skill), so a requirement the developer did not implement goes in both. The way back asks for the whole answer again, keeping `committed`, `commit_sha`, `files_changed` and `screenshots` when no new commit is needed, so the first commit still goes through the checks, the screenshots and the review. Still no reviewer sub-agent in the develop turn. Why: the first review sent work back in 27 of 32 runs (fix-rounds study, 2026-12-01/02), with 21 spec and 14 reuse majors the developer could have caught, and later rounds were mostly fix-induced regressions or sibling sites; one round costs ~11 min.
- **Concurrent runs are on in a new workspace** (#356, `packages/engine/domains/workspace-files/settings.js` DEFAULT_SETTINGS / readSettings, `packages/engine/service/areas/runs.js` slotProblem): the owner's decision (2026-12-06, the issue). A new workspace allows several workflows at once, up to the machine profile's maximum (2 when the machine is unknown); a workspace saved before keeps its setting (off when its settings.json has none). A refusal of the limit names the runs in the way and Settings › Execution; the Mockups dialog says it in the interface language ("The spec of X is being written") with a link to the setting. Why: the SDLC flow writes the spec while the person makes the mockup, and the demo's fresh install refused the designer run with an English line and no way forward.
- **The orchestrator keeps checking the PR; an agent is called only on news** (#397, `packages/engine/engine/probes.js`, `packages/engine/engine/run/transitions.js` pollStep): the owner's decision (2026-12-07). The `ci` step's `pr_checks` wait on GitHub hands a failure over only once every check of the head commit has finished (`failing` polls like `pending`); after a failure was handed to `ci_pusher` or the developer, the agent is called again only when the PR's fingerprint changes (a new head commit, a check changing state or failing again, a comment or review), with the baseline `pr_changes` already used; a finished run whose failed jobs all show a runner failure (`RUNNER_FAILURES`, a short list extended when a new case is seen) is re-run once by the engine (`gh run rerun --failed`) and a second failure reaches an agent. GitLab is unchanged (its pipeline stays running until every job ends). Why: a job that failed while another still ran had no log yet, and the step paid 5 `ci_pusher` sessions and 3 developer turns in ~6 minutes for a runner error nobody could act on. #402 generalises the watcher on top of this.
- **A deterministic PR watcher wakes the agent only when the PR changed** (#402, `packages/engine/engine/pr-watcher.js`, `probes.js prSnapshot`, `run/transitions.js pollStep`): the owner's decision (2026-12-07, the issue). The `ci` wait reads the PR/MR's state without any model (jobs, failed logs, conflict, reviews, base head) and keeps the last snapshot; the agent runs only for a failed job whose log is ready with no job running, a conflict that appears, a new review comment or change request, or a base that moved with the PR behind, each event once. An infrastructure failure is re-run once before any delegation. Why: #397 showed 5 `ci_pusher` sessions and 3 developer delegations in ~6 minutes while a job's log was not even available; watching CI with an agent in a /loop is not a good practice.
- **A run that only waits gives its run slot back; a waiting merge does not hold the roadmap** (#423, `packages/engine/service/areas/runs.js` onlyWaits / slotAgain, `packages/engine/engine/run/gates.js` requestApproval, `packages/engine/domains/roadmap/roadmap-stack.js` stackedStage): the owner's decision (2026-12-07). A live run in its PR monitor (#809) or at an open human gate counts in no limit (Settings › Execution, max and perProject) and the roadmaps dispatch when it starts waiting; every gate's answer, an edit request's turn (#647) and a PR fix round (a red check, a conflict, a review comment) wait for a free slot like any run, and the run leaves it again when it only waits. An item waiting for its merge no longer holds the next stage: only an item that `dependsOn` it (#738) waits. Changes what #797 and #697 fixed (a waiting merge held the next stage). Why: external users (2026-12-07) had the roadmap stop with 3 slots and 3 PRs open, while nothing was being built.
- **Document runs wait on hold, with their own limit** (#741, `packages/engine/service/areas/runs.js` isDocumentRun (`DocModel.isWriteDocRun`) / slotHolders (documents) / slotProblem, `packages/engine/service/run-queue.js` documents, `packages/ui-kit/run-queue.js`): the owner's decisions (2026-12-12, 2026-12-13). A `write-doc` run (told by its workflow's name, never by the run's name) counts in neither `concurrentRuns.max` nor `perProject`; `concurrentRuns.documents` (default 20, Settings › Execution, also with concurrent runs off) bounds them, and neither kind waits for the other. Only a run of a Documents screen item (`inputs.item`, `DocModel.isDocItemRun`) waits on hold: a `write-doc` run without an item (a docs issue started from the Backlog or the Roadmap) keeps its document slot but shows like any run (card, badge, gate on the run screen). In the sidebar's queue they sit in their own "Documents · N" group with no attention badge and no count in the yellow one; each row is the document's title and what it waits for, and a click opens the document. Leaving a document whose interview waits for answers sends one notification that opens the document; none while it is on screen. A failed document run still shows as failed. Why: a document run is writer and reviewer turns over Markdown, no suite nor build, and the person answering its interview on the screen needs no alert.
- **Every human gate has a fixed shape, and the recommended option is the one pre-selected** (#438, `packages/engine/engine/run/gate-shape.js`, `packages/engine/engine/run/gates.js` requestApproval, `packages/ui-kit/gate-panel.js`): the owner's decision (2026-12-07). A gate says, in this order, what happened (one line), the recommendation (one of its options and why, or what is missing to make one), one consequence per option, a Before answering line, and the details collapsed; the engine checks the shape before the gate opens and rewrites agent text that fails it once. Options keep one order: the move-forward option first, corrective ones in the middle, Stop the run always last. The card is a choice list with the recommended option pre-selected and its why under it, and one Confirm button (run details: a full-width band; run chat: a card); the highlight follows the recommendation, never the first option. Why: on 11 real gates the first two lines were enough to decide in 1, and 6 recommended nothing.
- **An imported project's documents stay local by default** (#475, `fronts/build/views/projects/project-import-docs.js` since #607): the owner's decision (2026-12-08). The wizard's documents question opens on **Local only** for an import, so Craftorio never commits intents, specs and plans into a repository that is not its own unless asked; committing them to the repository stays one click away there and in Project Settings › Documents (#308). A project Craftorio creates keeps **This repository** as its default. An unanswered import whose `.craftorio/project.yaml` declares `docs` follows the manifest. Existing projects are untouched (no migration: a project with no `docs` setting resolves as before). Why: the old default cluttered other people's codebases and surprised teams trying Craftorio on an existing project.
- **A refactor also refactors tests, by its contract kind** (#495, `workflows/refactor.yaml`, `packages/engine/engine/refactor-contract.js`, `packages/engine/engine/test-paths.js` pathsOnly): the owner's decision (2026-12-08). Refactor has an input `contract` (`keep` by default, `move`, `change`; read from an issue labelled `refactor:move` / `refactor:change` when the run does not set it). `keep`: no test may change, as before. `move`: the developer runs with `edits_tests: paths`; a test file may move or be renamed to a path the suite runs, and tests may change only the module strings of their `require` / `import` lines; anything else is refused. `change`: the developer still edits no test; after it the test writer migrates the callers' tests (`migrate_tests`) along the issue's old → new contract map, the pinned tests stay untouched, and the reviewer checks every map entry. `breaking` (#288) stays a separate modifier. Why: run 20261208-201356-c04b0f15 (#174) moved 326 test files and was refused; the epic #172 refactors move files and change import paths and would block the same way.
- **A run's gate is its selected tests** (#521, `packages/engine/engine/run/machine-steps.js` affectedRound, `packages/engine/engine/run/affected-round.js` mostOfSuite, `.github/workflows/unit-nightly.yml`): the owner's decision (2026-12-09). A `scope: affected` or `scope: module` round whose selected files pass ends the suite step; no whole-suite round follows (replaces #553's "whole suite once before the merge"). The whole suite runs only when the selection says so: a change to a shared root, a selection listing more than half of the project's test files (`MOST_OF_SUITE`, `total` from affected-tests.js), a selection that cannot be computed, or a run with `suite_scope: full` (feature, fix, chore, refactor). It still runs at a release (release.yaml's `unit` step) and every night on main (`unit-nightly.yml`), whose failure opens or updates the "Nightly unit suite failed on main" issue, as the nightly E2E does. Why: probe #507 ran its 176 selected files in 48 s, then the whole suite in 655 s against the 714 s baseline: the selection saved almost nothing.
- **Projects run the whole suite by default; selecting tests is a project setting** (#571, `workflows/feature.yaml` / `fix.yaml` / `refactor.yaml` / `chore.yaml` `suite_scope` and `e2e_selection`, `packages/engine/domains/project/project-run-defaults.js` e2eDefaults, `.craftorio/project.yaml` kinds): the owner's decision (2026-12-10). `suite_scope` defaults to `full` and `e2e_selection` to `full` (the project's E2E command with no `--changed` and no `--grep`), for a new project and an imported one; `module` / `affected` and `changed` / `smoke` stay as options, saved per project (`project: true`). A map found in the repository (`modules.json`, `e2e-suites.json`) turns no selection on; only a saved or versioned setting does. Craftorio's own manifest says `module` and `changed` for feature and `module` for fix, so #175 and #521 still apply to its runs. A selected unit round's message says how many of the suite's test files it ran ("1 of the 10 test files"). Why: an imported project had nothing that made the selection reliable, and run #560 merged on 37 of 686 scenarios while breaking one it never ran.
- **Where the tests run is a choice; the run slots are this machine's** (#614, `workflows/feature.yaml` / `fix.yaml` / `refactor.yaml` / `chore.yaml` `tests_where`, `packages/engine/engine/run/machine-steps.js` changedTestsRound, `packages/engine/engine/run/transitions.js` pollAgain / leaveCiWait, `packages/engine/service/areas/runs.js` onlyWaits): the owner's decision (2026-12-11). A project chooses "On this computer" (`local`, the default) or "Leave the tests to the pull request" (`ci`, only in Remote and Fork + PR with a CI that runs on pull requests; the start refuses it otherwise with the reason, the input's `refuse:`). With `ci` the tests are written as always, the rule checks run, the suite step runs only the test files the run wrote or changed plus the guards (`scope: changed`, never the whole suite, no E2E step), and the run is `tested: "awaiting CI"` until the pull request's checks are green. Waiting for them holds no run slot (`ciWait`, like a PR monitor, #423): a red check's fix and any agent turn wait for a free slot again; a runner lost is re-run once by the engine. Why: 26 runs of this repository (2026-12-10/11) spent 54% of their time in tests and in the queue for them, the whole suite running twice (here and on the CI).
- **A run's pull request is a draft until its whole pipeline passed** (#621, `packages/engine/engine/run/pr-draft.js`, `fragments/pr-pipeline.yaml` ci / pr_open / bring_pr / whole_suite, `packages/engine/domains/releases/release-production.js`): the owner's decision (2026-12-11, "It is fundamental"). In Remote and Fork, on GitHub and GitLab, for everybody and wherever the tests run, every pull request of a run is born a draft (the version's and a hotfix's second one included) and becomes ready for review only when every check passed on its last commit. No CI on pull requests: ready at once, saying where it was tested. No drafts on the repository: the suite runs whole on this computer first, whatever the project chose, then it opens ready. The exception is sync-fork.yaml's pull request, from the fork to itself: the run ends when it opens. Why: the team was called to review before the checks had finished, and they may still find something. How it works: [tests-on-ci.md](engine/tests-on-ci.md).
- **A run waits for the CI as long as it works; the person's answer to a red CI reaches the developer** (#646, `packages/engine/engine/run/wait-probe.js` noteChecksWait, `packages/engine/engine/run/transitions.js` loopWait, `fragments/pr-pipeline.yaml` ci_failed): the owner's decision (2026-12-11, the issue). No clock ends a wait while a check is queued or running or a pushed correction is untested; the limit of five corrections stays, and the gate says what was tried and offers "Correct it like this" (a text for the developer, the corrections given back), "Check again" and "Stop". Checks that never start, stay queued or cannot be read are said as that, never as "did not pass". Why: a company's CI often takes longer than an hour, and the question came with nothing red, about an old commit, and lost the owner's instruction. Details: [ci-wait.md](engine/ci-wait.md).
- **Everything runs before the merge, so that a release is light** (`.craftorio/project.yaml`, `.github/workflows/ci.yml`, `e2e-suites.json`): the owner's decision (2026-12-11). Every workflow of this repository runs the unit and E2E suites whole, and a pull request runs every E2E scenario of the default lanes in shards; only what passed everything reaches `main`. Replaces the module and changed-screens selection kept by #571 and the morning's `everyScreenInRuns: false`, both still options of a project. Why: a red found at a release holds the release back, and a red on `main` is paid by the next run, which meets it without having caused it (#562 → #611).
- **Craftorio's own conventions leave the bundled workflows and skills** (#580; `workflows/`, `skills/`, `packages/engine/engine/run/templates.js`): a review asks for the language the repository declares (none when it declares none); documents keep a translation only when `docs.translation` declares one or the item already has one; write-doc and retrospective review with Claude by default (moved to Codex with the orchestrator); `docs/work/`, `.changeset/`, the screenshot and evals commands are named only when the project has them; the release finds the E2E suite by its framework and gives `--all-lanes` only to `scripts/e2e.js`; `type:` labels, `data-testid` and Conventional Commits are asked for only when the project already uses them (a history mostly outside Conventional Commits reads as `free`). This repository keeps every rule through [project-rules.md](project-rules.md) and `.craftorio/project.yaml`; `test/bundled-own-names-580.test.js` guards it. Why: a study of ten small projects (2026-12-10) found our rules counted against other teams' pull requests.
- **No conflict comes first; free lanes are for small work and technical debt** (#640, `packages/engine/domains/roadmap/roadmap-schedule.js` rebuildOrder / freeLane, `packages/engine/domains/roadmap/roadmap-files.js`, `packages/engine/service/roadmap-files.js`): the owner's decision (2026-12-11). Parallel work is not a goal by itself: what depends on something else goes in sequence. After each merge the planned items' expected files are checked against `main` (git first; a model only for a split or rewritten path, or for an item that names no path, #698) and the order is built again; a path with no certain answer is "files to review" and its item never starts beside another. A free lane offers only small (complexity up to 2) or `type:refactor` issues that meet nothing at work, never starts them, and says why when it stays empty. Why: #625 named a folder that never existed and #582, #577, #580 met running items while their lists said they were free.
- **Craftorio adapts to the issue as it comes, instead of requiring one format** (#698, `packages/engine/engine/expected-files.js`, `packages/shared/city-impact.js` pathOf, `packages/engine/domains/po/po-item-files.js`, `packages/engine/service/roadmap-files.js`, `.github/ISSUE_TEMPLATE/`): the owner's decision (2026-12-11). `## Expected files` is read with plain lines, numbered lists, several paths a line and no backticks; with no such section, the paths the issue names anywhere (a "Where" or "Files" section, code spans, bare path lines, `file.js:123`) are its files, only those that exist on the base or are marked new. An item that names no path is never held silently: the roadmap asks "Which files will this change?" once, the Product Owner answers from a quick look at the code (no person waits, like the split answers of #640), the answer is written back into the issue as `## Expected files` and the question shows on the item's files panel. A failed question is kept only in memory, so it is asked again after a restart. The issue forms ask for "Files you think will change". Why: #684 (an outside report naming its files under "Where") and #685-#687 (plain lines) waited forever with no question to anyone.
- **A run brings its base into its own PR that falls into a conflict** (#667, 2026-12-11; `packages/engine/engine/run/pr-conflict.js`): the conflict part of #436 goes to the stability front, the settings section stays in #436. git merges the base first, the developer gets one turn for a conflict git cannot solve, and only then the owner is asked (Resolve again / I'll resolve it / Stop the run). Only the run's own PRs, merge never rebase, never a force push; on by default, off with `resolve_conflicts: false`. Why: PR 653 sat green and unmerged for over an hour on a one-line conflict nobody saw.
- **The model that writes issues is configurable per project** (#885, `packages/shared/issue-model.js`, `packages/engine/domains/po/issue-refresh.js` issueModel): the owner's decision (2026-12-14). The Product Owner settings have an "Issue writing model"; the project's wins, then the workspace Product Owner's, then the default, Claude Fable 5.2 at high effort. Why: an issue on Fable cost about US$ 3 and uses its separate weekly quota, with no way to pick another model.
- **A waiting retrospective is woken by a change, never by the clock** (#983, `packages/engine/service/retrospective-wake.js`, `packages/engine/service/areas/usage.js` monthBudget, `packages/engine/domains/usage/usage.js` sharedBaseline): the owner's decision (the issue). Findings are evaluated once after the runs that ended, and those that wait only when something that could let one start changed; a minute in which nothing changed reads no recorded run and no usage. One evaluation uses one computation of the month's usage, made in a worker and shared with every other asker (a run's start, the Oracle, the Product Owner, the live roadmap). With 2,000 runs a tick holds the engine's thread for under 50 ms (slow suite). What triggers a retrospective, the caps, the one-call limit and the budget check right before the model call stay as they were. Why: 12 findings with no budget made the engine read every run's summary 12 times a minute, and no screen answered meanwhile. Details: [engine-thread.md](engine/engine-thread.md).
- **Accounts v2 is switched in Settings › Advanced › Experimental features, all off by default** (#931, `packages/ui-kit/views/settings/settings-experimental.js`, `packages/engine/service/channels/app.js` settings:set): plan D3. A titled group inside Advanced, so the menu keeps its eleven sections; Accounts v2, Alternating and Smart start off, Alternating and Smart (Beta) stay disabled while Accounts v2 is off and keep their saved values. Turning Accounts v2 off is refused during exclusive use and allowed afterwards, never done automatically; turning it off keeps the v2 store on disk. A run keeps the value it started with. The flags and the old accounts code stay until a later, permanent migration (Intent D2). Why: until now the new accounts could be tried only by editing `settings.json`, with no visible way back.
