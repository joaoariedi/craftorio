# The full-screen project import

The one way a project enters Craftorio (#606, #607): choosing it, the reading, what was understood, every question of
the rules (#720), the end and Activate. It took the place of the old New project dialog (`project-wizard*.js`, #629) for everybody,
from every door; there is no switch any more.

## Where it lives

- **Files** (`fronts/build/views/projects/`): `project-import.js` (`window.ProjectImport = { open({ projectId?,
  questions? }), close, isOpen, projectId }`, the `openProjectWizard` action), its markup in `project-import-screens.js`,
  the questions in `project-import-questions.js` (the kit's `Question` component, `packages/ui-kit/question.js`, #591),
  the answers and what they recommend in `project-import-answers.js` (`packages/shared/import-rules.js`, #595), the
  end in `project-import-summary.js`, with `project-import-docs.js`, `-workflows.js`, `-costs.js` and the drawings of
  "How it works" in `project-import-diagrams.js`; the parts kept from the old dialog: `-repos.js`, `-folder.js`,
  `-new-folder.js`, `-terminal.js` and the progress tray `-tray.js`. Layout: `project-import.css` (measures from
  craftorio-docs `assets/issues/project-import/layout.md`). Shared rules (steps, jobs, fork, job failure) live in
  `packages/shared/onboarding-model.js`.
- **Doors**: Home, Projects (New project, a card's Continue, a project of today's `project-questions`), the Start
  drawer's +, the header's project menu and the Setup's last step all open it. An import left half done in the old
  dialog (its saved step `repository`, `analysis` or `review`) goes on here, its project kept.

## Changing the choices later (#608)

- Project settings › How it works (`fronts/analyser/views/project/project-settings-how.js`) shows the same questions as
  rows and opens the same cards. It builds its own `ProjectImportAnswers` / `ProjectImportQuestions` over its own state;
  `ProjectImportQuestions` takes the title's `heading`, the main button's words (`mainButton`) and the element it is
  mounted in (`place`), the import's being the defaults.
- `answers.inForce(record, kept)` gives the answers of the settings in force over the ones kept in
  `onboarding.picks.answers`: the setting wins when they disagree; the kept answer adds what the setting does not say
  (`solo-pr` / `remote`, `local` / `team-direct`, `ask_when_unsure` / `always`).
- Saved with the page's one `updateProject`: each answer in its setting, the others in `onboarding.picks.answers`, the
  rest of `onboarding` as it was. A project with no onboarding gets a finished one whose step is not `summary`, so it
  stays active and the Projects card still offers the questions.
- A new question of `import-rules-data.js` gets a row by itself; it needs a short label (`short`, or
  `project_import.<id>_short`), and a line in `write()` when it has a setting.

## The screens

- The root `#project-import` (`data-testid="project-import"`) takes the whole window: not a dialog, `data-screen` =
  `choose | folder | reading | understood | <question> | summary`, one `h1` that takes the focus, Escape does not close
  it; `import-back` goes one screen back (from a question reached from the end, back to the end), `import-later`
  (from the reading on) closes it while the import goes on in the progress tray.
- choose: provider pills (`import-provider-github` first), `#import-repo-filter` (a pasted address keeps that repository),
  `import-repo` (`data-taken="true"` when already in Craftorio), `#import-url` + `import-url-continue`, `import-use-folder`,
  `import-new-empty` (`#import-name`, `import-continue`); refusals in `import-error`, `import-name-taken`.
- folder: `#import-folder-path`, `import-folder-state` `data-state` git | no-git | missing (missing cannot continue).
- reading: `import-oracle`, one `import-fact` per fact of a #599 reading `done`, `import-reading-progress`,
  `import-clone-progress` with `import-terminal`, `import-fork`, `import-push-warning` + `import-switch-ssh`, `import-no-ai`.
- understood (#720): short sentences in the interface language, in two blocks, "The project" and "The team"; repeated
  facts merged, internal facts (`INTERNAL_FACTS`) left out, no raw key nor English value in pt-BR. Each sentence is an
  `import-understood-line` with `import-correct` → `import-correct-input`; corrections saved as
  `saveOnboardingWizard({ step, picks: { corrections } })`; `import-confirm` opens the first question.
- the questions (#720): every item of `packages/shared/import-rules-data.js` has its own screen, the approved
  question card (icon, "Recommended", "How it works", the Oracle beside it, "Use the recommended").
  - The order: `source` (a folder with an address), `tasks`, `changes`, `test_environment`, `delivery`,
    `production_branch`, `work_branch`, `when_release`, `promote`, `release_candidate`, `release`, `publisher`,
    `test_order`, `ask_first`, `push`, `ai_merge`.
  - Then `tests_where` (this computer, or the pull request), only when the CI runs on pull requests (#614).
  - No fact hides a question (`notAskedWhen` is gone): a wrong reading is corrected by the answer.
  - The recommendation: `ImportRules.recommend`; its proof is the reading (e.g. 37 publications from main), the
    manifest, or the person's correction on "What I understood".
  - A correction counts only when it changed a fact the rule follows; then the reason says so, never "That is what
    I read". With no evidence it is the rules' default and says so.
  - The Oracle: its ready answers and the typed question (`askOracleQuestion`, #602) receive that proof.
  - The branches (`production_branch`, `work_branch`, the test branch): picked in their card from `branchList`
    (engine `projectInputHints`). The card suggests the branch read; a branch picked is said as the person's own.
  - What is saved: only what differs from the recommendation (`picks.answers`), and the questions seen (`picks.seen`).
  - Sensitive paths are marked in `ask_first` (#723); the record keeps them in `sensitivePaths`, and a run asks the
    owner before any work when this list is set.
- the end (`summary`, #720): no review of the answers ("All right?" is gone; commands, kind, documents and workflows are
  edited in Project settings). It says everything was answered, or lists each question left unseen as an
  `import-unanswered` button that opens it, then the warnings, what the paid analyses may cost
  (`import-summary-cost`) and `import-activate`.
- Activate saves the settings (`updateProject`), then `finishOnboarding` makes the project active (#599) and its page
  opens with the Next steps card (#629). Over it, the Oracle offers the probe (#627, `project-probe-offer.js`, the action
  `offerProbe`; not for a new empty project). A failure stays on the end with its reason and Activate again. Once active,
  `analyzeOnboarding` starts what `import-summary-cost` priced (the project map, the Oracle's turn on the ways of working)
  in the background, the progress tray following it; a refusal there is a toast, the project stays active. #600 adds the
  rest of the deep analysis (security, quality) and its notice. A new project has nothing to read: no analysis, no cost.
- #721, a restart: the project's record keeps that the analysis was asked for (`importAnalysis: analyzing`). An
  analysis queued or running when the engine stops is resumed when the workspace opens again: the free part first (a
  profile the Oracle already answered is not paid twice, a saved project map is done), then the paid part. The engine
  log says `onboarding <id>: the analysis cut by a restart goes on`, then that it ended or failed. A job that fails says
  why, with Retry. The tray reads each import it shows as analysing again when the engine is back (`api.onReconnect`).
  The deep analysis's map waits for the project map, and fails when it failed, so its notice never says "Finished
  reading" over a lost analysis. With nothing found, the notice says "Nothing needs you".
- #721, the cost: the analyses are the Oracle's turns, so their cost is in its `usage.jsonl`, which the top bar's
  "today" counts (`docs/features/cost-budget.md`). Once they end, the tray and the "imported" toast say what they cost
  (the jobs' `costUsd`). Before Activate, `import-summary-cost` estimates them from earlier analyses, in the cost unit
  of Settings › Show costs in.
- #721, the engine not reached: a save that fails shows `import-save-lost` (not saved, `import-save-again`), sent again
  at the next change and when the engine is back. Activate without the engine says the project was not activated
  (`data-lost="true"`), never that the answers are kept, and no raw "Failed to fetch" reaches the screen. A folder
  holding other git repositories is refused under a folder's title, naming them in the interface language.
- The import marks valid manifest declarations for `auto_merge.enabled` and the `kinds.feature` or `kinds.fix`
  inputs `mode` and `test_order` with the manifest as the reason. Errors in other fields leave these answers usable.
  An `upstream` remote or the hosting platform's repository metadata identifies an existing fork and its original.
  Fork + PR targets the original and leaves the merge to its maintainers. To use a hosted fork as the push origin,
  the account must have push permission on it. The import can offer to create or reuse the account's own fork of the
  original. Otherwise, a human merge rule in `AGENTS.md`, `CLAUDE.md` or `CONTRIBUTING.md`, or repeated merges by one
  person in a team's first-parent history, recommends waiting for a person. The reading shows and quotes instructions
  aimed at the AI and treats the excerpts as information only. The merge policy excerpt and deployment evidence are
  kept when an import is resumed.
- Publishing evidence combines enabled CI jobs, stable and candidate tags, `release/` branches, and the repository's
  GitHub or GitLab deployments. CI can show publication from a branch or tag, or that a job cuts versions on a
  schedule. Stable tags include short forms such as `v1`; candidates count when repeated and followed by a stable
  tag. A `release/` branch is evidence of a test version. The reading counts successful deployments from the
  production branch and uses successful preview and review deployments as evidence of a test environment per pull
  request. Platform deployments supply a per-change cadence when each of the three most recent commits on the
  production branch was deployed successfully and there is no local version cadence. The deployment lookup has an
  eight-second budget and checks the status of at most 100 GitHub records. A partial count is labeled as a sample.
  A separate, five-second fallback uses successful Vercel or Netlify checks for production and PR checks or
  preview comments for previews. Each fallback runs when its environment lacks confirmed deployment evidence.
  The publishing question is always asked (#720); with no versions and no production deployment its recommendation
  says nothing was seen.

## What left with the old dialog (#607)

The old dialog's unit tests (`fronts/build/test/project-wizard/project-wizard-*.test.js`) and its E2E scenarios
(`fronts/build/features/project-wizard/{analysis,new-project,review,sources,workflows}`) drove `#project-wizard`, which
no longer exists. What they guarded and stays is covered by the import's own tests (`project-import-606`,
`-resume-606`, `-questions-607`, `-doors-607`) and the `@issue-606` / `@issue-607` scenarios. Brought over to the
import: the progress tray and the Projects list (#724, #725, #732: `project-import-tray-724`), the Next steps card after
Activate (#642), no Start drawer nor second paid analysis (#846), the unknown cost (#74), the documents and the default a
manifest declares (#475, #790: `project-import-activated-607`). The scenarios that never opened the dialog (#22, #30, #50,
#75, #79, #197) moved to `project-wizard/next-steps`. Left on purpose:

- the "Analyze with AI / Define manually / later" choice, its step 3, back arrow and "skipped" review cards (#20, #21,
  #100, #101, #102, #127, #725): the import always reads the project; the paid analyses start on Activate;
- the review step (#122, #642, #781, #845, #846, #850, #851, #852) and its city, findings and Create issue (#105, #730,
  #731): replaced by "All right?"; the city and the findings stay on the project's page;
- the start step's cards and creating a new remote repository with questions (#632, #644, #669): the choose screen
  and `import-new-empty` take their place;
- the import steps whose behaviour moved to the reading and the choose screens (#25, #57, #74, #75, #76, #84, #98, #99,
  #103, #107, #108, #126, #140, #142, #198, #291, #304, #315, #316, #475, #630, #633, #641, #643, #724, #726, #738, #739,
  #743, #744, #848): covered by the `@issue-606` / `@issue-607` scenarios and page tests under their new test ids.

Scenarios of other screens that stay, a person still meets their behaviour. Their first steps are now the import's
own: open it, import or create, confirm, every answer already marked, Activate (`all-right.feature` is the model).

- `features/exploratory/paths.feature`, P1 to P8: the exploratory paths start from an imported project.
- `after-onboarding.feature`, F1 and F13: what a project shows right after its import.
- `27-project-start-default-workflow.feature`: the Start panel opens on the project's default workflow.
- `784-backlog-refresh-baseline.feature`, "Right after the onboarding, the Backlog shows no refresh banner".
- `35-local-backlog.feature`, the first issue of a project with no repository: drafted by the Product Owner.
- `35-local-backlog.feature`, New issue as the primary button and no Sync for a project with no repository.
- `38-local-backlog-simulation.feature`: a simulated issue on a roadmap stage, run as a simulation.
- `790-791-project-workflow-kinds.feature`, "imported from a repository with a default": the Product Owner's select.
- `40-repository-default-awaiting-acceptance.feature`, "Until the default is accepted, the project page asks for it".
- `city.feature`, "A project just imported is analysed from its City" (#732): Activate draws the map in the import's
  background job, so the City opens analysed and its "Analyze again" is the first run.
- `ways-of-working.feature`, "A project analysed during the import opens on its profile" (#733).

Left on purpose (owner, 2026-12-11), each suite's budget lowered by these only:

- `fronts/build/features/backlog/board/37-review-backlog-open-issues.feature`, both scenarios: they checked the review
  step's Backlog card, which left with the review ("All right?" shows no backlog).
- `fronts/build/features/projects/projects.feature`, the two "resumes on its third step" scenarios: the third step
  is gone; resuming is `project-import-doors-607` and the `@issue-607` resume scenario of `all-right.feature`.
- `features/settings/agents/740-settings-clis.feature`, "The wizard's CLI warning opens Agents & CLIs": the import
  has no CLI warning; the reading screen says when no AI is ready (`import-no-ai`).
- `40-repository-default-awaiting-acceptance.feature`, "The wizard's analysis and review steps say the repository's
  default must be reviewed": those steps are gone; "What I understood" offers to accept the repository's workflows
  (`what-i-understood.feature`).
- `ways-of-working.feature`, the three #844 readings (no tests, pushes to main next to outside pull requests, pull
  requests with tests): what the history says is the engine's, covered by
  `packages/engine/test/service-projects/workflow-interview-truth-844.test.js` and its siblings.

The Setup's "First project" step (`features/setup-and-clis/setup.feature`, `features/exploratory/setup.feature`) now
waits for the import and leaves it with its back arrow ("Continue later" shows from the reading on).

## Checking it

`fronts/build/test/project-wizard/project-import-*.test.js` (page tests), the engine's
`packages/engine/test/service-projects/project-onboarding-questions-607.test.js` and
`packages/engine/test/project/import-branches-online-607.test.js`, and the scenarios in
`fronts/build/features/project-wizard/import/`. One screen with simulated data:
`npm run screenshot -- --view onboarding --mode <choose | reading | understood | a question's id | summary | …>`
(`scripts/screenshot/views/onboarding.js`; its end, after Activate: `--view onboarding-finish`).
