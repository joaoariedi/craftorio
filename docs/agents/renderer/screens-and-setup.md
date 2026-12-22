# Screens, Setup and the screen folders

The views, the first-run Setup dialog and one folder per screen (the sidebar, adding a screen).

- Views: dashboard, sessions, projects (+ project detail with runs/sessions/artifacts), backlog,
  artifacts, workflows (one menu entry and one tab per `state.workflowsTab`: Definitions / Runs / Builder / Pipelines;
  Definitions shows agents with their session mode and capabilities, Builder is `views/workflows/builder.js`), agents, skills, usage,
  settings, run (+ run chat); terminal dock; supervisor drawer. The code map
  ([code-map.md](../code-map.md)) says which file draws which screen.
- **Setup** (#319, `setup.js` + `setup.css`, top-level: a dialog, not a screen): the first-run Setup,
  registered with `registerView` for its `modals` only (no section, no menu entry) with a stepper (two steps, Agents · First project; #69: it never writes `simulationMode`, the simulation is turned on in Settings › Execution › Simulation mode).
  `init()` opens it when `settings.setupDone === false` (strictly: a workspace or a test double
  without the key never sees it); Settings › Agents & CLIs › Run setup again calls
  `window.Setup.open()`, but the CLIs are managed in that Settings section (#740), not here. Its pure parts (status badges, requirement badges, preselection, hidden
  workflows) are `packages/shared/setup-model.js`, shared with Node (`packages/engine/domains/workflow/workflow-requirements.js`). It sits under
  the other dialogs (z-index 9, so the Skip confirm and New project show above it) and lifts the
  terminal dock above itself while open. Check it with `npm run screenshot -- --view setup --mode
  <agents | first-project>` (`--missing-clis` for CLIs not installed).
- **Settings › Agents & CLIs** (#740, `views/settings/settings-clis.js`, `data-testid="settings-clis"`):
  the CLIs' rows are the Setup's (`window.SetupRows.cliRow`: status, version, account, ▶ Install /
  ▶ Sign in), a close button (`settings-clis-close`) and no stepper. An action runs on the engine's
  machine (`api.cliSetupStart`, the engine's job, after a confirm; `command-hint.js` `canRunCommands` is
  true in the browser when the engine offers it) and its output shows in the console panel
  (`cli-console`, `data-state` running | ended, a sign-in's code in `cli-setup-device-code`); the row is
  checked again when it ends. Deep link: `window.Settings.open('agents', { highlight, onClose })`, used
  by the project wizard's Open Setup (the wizard hides, the CLI's row is highlighted; closing the section
  shows the wizard again on its step and checks the CLI again). Closing goes back to the previous screen.
  #783: in the browser, the ▶ of any other suggested command (gh's billing scope on the Usage screen)
  confirms, then opens a terminal of the dock on the engine (`term:open` kind `command`, its allow list;
  simulated in simulation); a refused command shows "Run this on the computer where the app runs".
  `onSuggestedCommandExit(fn)` tells a screen when that terminal exits (the Actions card re-reads on 0).
- **One folder per screen** (#78, moved in slices, the last in #154): every screen is
  `apps/desktop/renderer/views/<view>/<view>.js` + `<view>.css`, plus the screen's other parts in the same
  folder; `index.html` holds no screen, only the app frame (top bar, sidebar with the Run item and
  runs menu, `main.content`, the drawers, the terminal dock, the shared dialogs) and the generated
  file lists. The sidebar has two parts (#411): the menu (`.sidebar-menu`, `data-testid="sidebar-menu"`,
  where `registerView` places the entries and groups) is the only part that scrolls; the footer
  (`.sidebar-footer`, `data-testid="sidebar-footer"`: Keeping awake, the Run item, the runs) stays
  pinned at the bottom, every run listed, capped at 50vh; past it only `#nav-runs` scrolls. The folders:
  - `views/dashboard/`: Home, the start screen (#255: the flow overview and the Analytics tab; its section has no `hidden`; `renderDashboard` is also called on run events: it paints from the last read and reads again at most every 30 s);
  - `views/sessions/`: `sessions.js` (`window.SessionsView` for notifications and terminal events) and `sessions.css`;
  - `views/projects/`: the Projects screen (#354: Code & Build, before Backlog; `showProjects`), its project cards (#741: creating is the new-project wizard only, the old New / Edit project dialog is gone; a card's Edit opens the project's page with its settings open, `project-settings` of `fronts/analyser/views/project/project-settings.js`; a card whose onboarding was left before Finish shows "Onboarding not finished" with Continue, `project-onboarding-unfinished`; #742: Remove asks in the confirm modal through `project-remove.js`, with "Also delete the folder", a typed name for a folder outside the app's own, and a second confirmation listing uncommitted changes and unpushed commits); `project-workflows.js` (`window.ProjectWorkflows`, #486) is the Overview's **Workflows** block: the manifest's entries (`api.projectManifest({ url | folder })`), a manifest's `errors` a line (`project-workflows-manifest-errors`); #729: the Overview shows only the project's workflows, one card each (`pj-wf-card` `data-workflow-id`: name, category, the wizard's variant and CI pick as `OnboardingModel` labels them, a description clamped to two lines, `pj-wf-default-badge` on the default, `pj-wf-make-default` / `pj-wf-remove`, Remove with Undo in its toast), the manifest's workflows not on it as `project-repository-workflow` chips, `pj-wf-empty` without any, and **+ Add a workflow** (`pj-wf-add`) opening a dialog (`pj-wf-add-dialog`, `pj-wf-add-search`, `pj-wf-add-option`) of the installed workflows not on the project by category (never the manifest's: a retired one has no file); each action saves `{ workflows, defaultWorkflow }` and the head shows the default (`project-default-workflow`); the new-project wizard's Finish saves step 3's feature / fix / release with their `variant` (the CI pick as release's `ci`, both kept by `cleanWorkflows`) and the manifest's `default` (#790; else the first build workflow) as the default, before it opens the project's page (in the save's `finally`, so the page's reads see the set and a failed save still opens it); #791: the block also shows the project's **Feature** and **Fix** workflows as selects (`project-kind-workflow-feature` / `-fix`, saved as `workflowKinds`, resolved by `DefaultWorkflow.kindEntry`); the backlog's pickers (Assign, the Product Owner's plan and splits) list the header project's set first and preselect its default (`DefaultWorkflow.current()`/`projectDefault`, `packages/shared/default-workflow.js`, which also holds `firstBuild`, `KINDS` and `projectWorkflows`, the project's own list for the Product Owner); there is no global default workflow in Settings (#790);
  - `views/project/`: one project's page. #985: it has no tabs: the sidebar's Understand and Projects items (`AREAS`) are its only top-level navigation; `navTab()` and `navSection()` say which one is lit, `paintProjectNav()` draws the counts on them (`nav-count-security`, `nav-count-reports`) and the compact select (`project-nav-select`, the same items read through `ViewRegistry.areaItems`), which `project.css` shows only under `.shell.menu-collapsed`. Its screens: Summary · Runs (Activity) · Code, the City (`project-architecture.js`, the city and its Analyze / refresh) and the Conflict map (`project-conflict-map.js`, also the "Conflict map: in Projects › <project>" link of the Roadmap and Analytics › Performance) behind a switch · Quality (`project-health.js`, the git facts on top, the Oracle's report and its findings below, each finding → Create issue / Create issue and prioritize through `architecture:createIssue`; older refactor proposals listed under their finding) · Security · Reports (`project-seeds.js`) · Settings (`project-settings.js`); no Refactor screen; the open screen is remembered per project (the old tab names still open their new home), and the page follows the header's project;
    The Security screen (#154) is `project-security.js` (state, reads, clicks) with its markup in `project-security-view.js` (pure: what it draws from `security:tools` and `security:findings`); capture it with `--view project --tab security` (`--mode security-first | security-missing | security-filed | security-empty | security-running`).
  - `views/backlog/`: `backlog.js` (the screen, its dialogs, the sidebar's unpushed badge), `backlog-epics.js`,
    `backlog-labels.js`, `backlog-roadmap.js` (no DOM as they load), `backlog-po.js` and `backlog-po-proposals.js`
    (the Product Owner drawer, put inside `.shell` like the other drawers; `backlog-po.js` wires it as it loads, so
    its header says `load: after views/backlog/backlog.js`) and `backlog.css`;
  - `views/artifacts/`: the Artifacts screen, a tab of Workflows › Runs (#254: no menu entry, its `menu` keeps Runs lit; `openArtifactsAt` stays a global deep link);
  - `views/workflows/`: `workflows.js` (Definitions, Runs, Pipelines, the screen's tablist and its menu entries, the Supervisor's round button at the bottom right of every tab (#409), the deep links
    `showRunInList` / `showWorkflowDefinition`), `builder.js` + `builder.css` (Builder and its two dialogs),
    `workflow-import.js` (#488: every card's Download, `workflow-download`, through `api.exportWorkflow` /
    `api.exportRepositoryWorkflow`; Import of a file, a drop on the Definitions tab or an https URL, previewed by
    `api.importWorkflow({ preview: true })` in the `workflow-import-dialog` modal (what the workflow does, the
    #474 warning, the name and Replace, the loader's reasons in `workflow-import-errors`), then written as custom;
    `?import=<url>` in `location.search` starts it once Definitions has loaded, the hook of a future public page.
    The Builder, `shared/workflow-compose.js` and `engine/run/field-rules.js` load in a page without Node
    (UMD globals, `test/checks/browser-load-488.test.js`));
  - `views/run/`: Run Details (no sidebar entry: the Run item and the runs menu are the shell's): the
    failure banner, the gate cards (`renderRunGates`), the summary, the steps, the sessions and the tabs;
    `app.js`'s `render()` calls its `renderRunScreen()` while it shows;
  - `views/runchat/`: `runchat.js` and the pure, unit-tested `run-chat-model.js` (it also wires the Run
    screen's Chat button, so its header says `load: after … views/run/run.js`);
  - `views/duo/` (Write & Review: `duo.js`, `duo-issue.js`, its Save to issue and guide dialogs) and
    `views/arena/` (AI Arena: `arena.js`, `arena-shuffle.js`, its guide); both add their "lab" badge in `mount`;
  - `views/analytics/`: a tab of Home (#255): no menu entry and no section of its own (`section: 'dashboard'`, `menu: 'dashboard'`); Home's markup holds its `panel` (`#view-analytics`), `showView('analytics')` opens Home on that tab;
  - `views/agents/`, `views/skills/`, `views/settings/`, `views/usage/`, `views/supervisor/`.

  **Shared pieces stay outside the folders**, one file each: `gate-panel.js` (what a gate offers on the
  Run screen, the run chat and Write & Review: choices, brief, Artifacts side panel, Run App, Show the
  diff), `run-list.js` (the run list of Project and Workflows › Runs, with its progress strip),
  `artifacts-panel.js` and `artifact-menu.js` (the Run screen's Artifacts panel and the copy menu),
  `artifact-render.js` (artifact kinds, markdown, JSON, tables), `start-drawer.js`, `supervisor-drawer.js`,
  `resume-dialog.js`, `usage-widget.js` (the top bar's usage and the helpers the usage tables share),
  `term-dock.js`, `code-banner.js`, `account.js`, `chat-models.js` (the CLIs and models the chat screens
  and the Builder offer), `robots.js`, and the pure models `packages/shared/run-progress-model.js` / `run-badges.js`
  (also required by the main process and tests). In CSS: `chat.css` (the chat look Write & Review, AI
  Arena and the run chat share, `duo-` classes), and in `style.css` the gate cards and panel
  (`.run-gate*`, `.gate-*`: the run chat builds on them), the agent cards and the skill picker's rules
  (`.agent-card*`, `.ag-skill*`, also the Builder's dialogs) and the run list's (`.pr-*`, `.rp-*`).
  Mind the cascade when moving a rule: the views' stylesheets load after every top-level one, so a
  base rule another top-level file builds on (`.run-gate` under `.run-gate-wide`) stays top level.
  The script calls
  `registerView({ id, nav: { area, label, icon, title, tab, lab }, section, menu, navTab, navSection, markup, modals, mount, show })`
  (`view-registry.js`, loaded before `app.js`): `markup` is the screen's whole
  `<section id="view-<id>" class="view hidden">`, added to `main.content`; `modals` its own dialogs,
  added to the body; `nav` its label, icon and tooltip in its area's menu (its place and order come from
  `AREAS`, below); `navTab()` the tab it shows, which picks the item lit, and `navSection()` the
  section open on it (#985, a project's settings); `mount()` wires its
  controls once (and adds what `nav` can't: a badge); `show()` runs on each `showView(id)`.
  **The menu is a bar of areas and the chosen area's menu** (#622, replacing the folding groups of #254):
  the thin bar (`#nav-rail`, `data-testid="nav-rail"`, its area buttons in `nav-rail-areas`) holds Home,
  Plan, Build, Understand, Projects, Automation and, at its foot, the live runs (first, so what appears
  and goes moves nothing else), the Oracle, Terminals, the notices and Settings; beside it
  the chosen area's menu (`nav.sidebar`, `area-menu`): `.area-menu-head` holds its title and the project
  selector (Plan, Build and Understand), `.sidebar-menu` (`sidebar-menu`) its screens. **`AREAS` in `packages/ui-kit/nav-groups.js` is the only list** of the
  areas, their screens and their order (a project's screens under Understand, its settings under Projects,
  Settings' App / Factory / System sections, Automation's Developer-mode group); a view's `nav.area`
  names its area and nothing else about the menu, `areaOf(view)` finds it, and
  `renderer-nav-areas-622.test.js` fails for a registered view with no place. Sizes are tokens in
  `style.css` (`--rail-width`, `--rail-button`, `--area-menu-width`); names are i18n keys (`nav.area.*`,
  `nav.item.*`). **A probe's launch** (#627) is `RunQueue.launch(runId, rect)` (`run-queue.js`), from any screen: `rect` is
  the pressed button's, measured before its dialog closes; the words, the pull request choice and the start are
  `ProbeStart` (`probe-start.js`). The Probe screen is `fronts/analyser/views/project/project-probe.js`. `showView(id)` lights the area of the screen it opens, so deep links, notifications, the
  command palette and the last screen open land in the new place. `section: '<id>'` draws the screen in
  another screen's section (the Roadmap in the Backlog's) and `menu: '<id>'` names the entry lit on a
  screen that has none (Artifacts lights Runs).
  **The menu is drawn at once** (#657): `view-registry.js` draws every area and item from `AREAS` as it
  loads, before any screen, so an item always says its `icon` there, and `lab: true` when its screen does.
  An item clicked before `ViewRegistry.ready()` (`app.js`, once the workspace is read) shows
  `#view-loading` ("Opening Backlog") and then its screen; `ViewRegistry.settle()` takes out the items
  of the screens a page does not have.
  **A list shows what it had** (#657, `last-state.js`): `LastState.save(name, value)` when the engine
  answers, `LastState.read(name)` before asking, so the screen is drawn at once and updated when the
  answer arrives. Plain data goes to localStorage for the next window, per workspace; pass
  `{ disk: false }` for something big (a backlog) or for a filtered list. It is only for drawing: an
  action asks the engine.
  The project is the app's (#254, `current-project.js`): a screen reads `window.CurrentProject.get()`
  in its `show()` and never adds a project picker of its own; the one selector, in the menu of Plan,
  Build and Understand and in the header (`#header-project`), is remembered and calls `showView` on the
  current screen again.
  Sidebar clicks are delegated, so registered entries need no wiring. View scripts load after `app.js`
  and use its globals (`$`, `esc`, `state`, `api`, `errMsg`, `openModal`…); functions other files call
  (`renderDashboard`, `openArtifactsAt`, `loadProjectRunsThrottled`…) are plain top-level functions, so
  they stay globals. `app.js`'s `init()` runs on `DOMContentLoaded`, once every view is registered: the
  page can run an IPC reply between two scripts, so nothing it fills may be missing. `app.js` is the
  shell only (its header lists what stays and why: helpers, the shared run state, navigation, the top
  bar, toasts); an app-wide piece used by several screens gets its own top-level file, and `style.css`
  keeps theme tokens, layout and shared components (buttons, badges, `.s-group`/`.s-row`, `.switch`,
  tables, scrollbars, checkboxes). **Adding a screen is only adding a folder**: `views/<view>/` with
  its script and stylesheet (plus, for its checks and the README, a screenshot seed module
  `scripts/screenshot/views/<view>.js` and a `docs/screens/<view>.md` fragment), then `npm run docs`; `index.html`,
  `app.js` and `style.css` stay untouched (the nav, `showView`, `init()` and the file lists find it).
