// @ts-check
// The entry of the front module base/run-kit (#246): the page globals it offers to the other modules, each
// with its JSDoc. Types only: no page loads this file (scripts/front-page.js loads a workspace's root files
// and views/<view>/, nothing deeper). The checker (jsconfig.pages.json) types each offered global from the
// script that defines it; another module reading a global this entry does not offer fails the `layers`
// rule of npm run check (scripts/layers.js). How a module offers a global:
// docs/agents/renderer/loading-and-composition.md.
/* eslint no-unused-vars: 0 */

/** The globals base/run-kit offers (run lists, run meta, gates, the Start drawer, terminals, usage). */
const RunKitEntry = {
  /** The page size of the artifacts list. */
  ART_PAGE,
  /** The account a session ran on, for its tooltip (#117, #312). */
  accountTitle,
  /** The tooltip of a total that includes a cost the app does not know (drawn "≈", #72). */
  approxTitle,
  /** An artifact kind's icon, as HTML. */
  artKindIcon,
  /** Asks the service for the state of the runs' pull requests. */
  askPrStates,
  /** The toast of a run that went on from another base (#805). */
  baseStartedToast,
  /** Whether a run can be resumed from a step (finished, failed, cancelled or interrupted). */
  canResume,
  /** The share of a budget a CLI's spending used (the higher of cost and tokens). */
  capShare,
  /** A question with several named answers, in the confirm modal: resolves to the chosen id. */
  choiceDialog,
  /** Why "Open in CLI" is not available for a session right now ('' when it is). */
  cliBlocked,
  /** A session's provider tag: the CLI's short name, else the provider as recorded (#117). */
  cliName,
  /** Closes the Start drawer. */
  closeDrawer,
  /** Answers a gate after asking for the confirmation the answer needs. */
  confirmGateAnswer,
  /** The cost per model of a run or session, as HTML. */
  costByModelHtml,
  /** The note of a session whose cost is estimated from tokens, or has none (#369). */
  costEstimateNote,
  /** Whether costs are shown in tokens (Settings › Show costs in, #143). */
  costInTokens,
  /** The marks of a cost that includes an estimate or misses a stopped attempt (#233). */
  costMarks,
  /** An xterm with the app's theme and a fit addon (not opened yet). */
  createXterm,
  /** A cost in tokens or in dollars, as the setting says (#143). */
  fmtCostOf,
  /** A size in bytes as people read it. */
  fmtSize,
  /** A token count as people read it. */
  fmtTok,
  /** A token count shown as a cost (I18n.formatTokenCost). */
  fmtTokCost,
  /** An amount in dollars (`approx`: it includes a cost the app does not know, #72). */
  fmtUsd,
  /** The top of every human gate's card: its title, the recommendation and the facts (#213, #438). */
  gateCardHtml,
  /** A gate's choices, with "Accept and save to issue" when the gate offers it (#125). */
  gateChoices,
  /** Closes a gate card's feedback field. */
  gateCloseFeedback,
  /** The new dependencies a gate asks about, as HTML. */
  gateDependenciesHtml,
  /** A check_environment gate's cause in the interface language; '' for another gate (#30). */
  gateEnvironmentText,
  /** Maps boolean approvals and choice IDs to their gate keys. */
  gateKeyOf,
  /** The feedback field under a gate's answers. */
  gateFeedbackHtml,
  /** A gate's Confirm and its collapsed Details (#290). */
  gateFooterHtml,
  /** Opens a gate's feedback field for an answer that needs it. */
  gateOpenFeedback,
  /** A gate's options as a choice list, in the gate's order (#438). */
  gateOptionsHtml,
  /** Selects a gate option clicked on its radio; true when it was one. */
  gatePickOption,
  /** The answer button of the selected option; null when none is selected. */
  gatePickedButton,
  /** The recommendation block of a gate's card: the option and who recommends it, the Oracle included (#767). */
  gateRecommendationHtml,
  /** A gate's report and the rest of its message (#290). */
  gateReportParts,
  /** A gate's shape: what its card shows. */
  gateShapeOf,
  /** The right column of a gate: its Artifacts panel. */
  gateSideHtml,
  /** The status class of a gate's card. */
  gateStatusClass,
  /** What a gate offers besides its answers (Run locally…). */
  gateToolsHtml,
  /** Whether a CLI has a budget or spending to show (#206). */
  hasCap,
  /** A usage total's token figure and its cost as the setting says (#143). */
  ioTok,
  /** An issue's reference: "L-<n>" for a local one, "#<n>" for the platform's (#207). */
  issueRefs,
  /** The issues a run implements and their "#53, #65" label. */
  issuesOfRun,
  /** The kept-work question of a start that would redo an ended run's work (#170, #288). */
  keptWorkDialog,
  /** Loads the CLIs' state for the Start drawer. */
  loadCliStatus,
  /** Loads a page of a run list: 'reset', 'more' or 'refresh'. */
  loadRunListPage,
  /** Loads the usage of the CLIs. */
  loadUsage,
  /** Loads the usage at most once every 5 s while a run streams results. */
  loadUsageThrottled,
  /** Sanitized Markdown as HTML (escaped text when the libraries are missing). */
  markdownHtml,
  /** A usage meter, as HTML. */
  meterHtml,
  /** A usage meter from a 0..1+ fraction (null = unknown) and its right-hand text. */
  meterRaw,
  /** A "YYYY-MM" month as people read it. */
  monthLabel,
  /** Mounts the Artifacts panel of every gate side in `root`. */
  mountGateSides,
  /** Records what the service says of runs (lists, runs:active, run:meta). */
  noteRunMeta,
  /** Runs a gate tool a click asked for. */
  onGateTool,
  /** Opens the Start drawer, with an optional category, workflow, project, inputs or pipeline. */
  openDrawer,
  /** Opens Resume from step… for a run (`opts.step`: the step to preselect). */
  openResumeDialog,
  /** Opens the Supervisor on the shown run. */
  openSupervisorForCurrent,
  /** Opens an interactive terminal in the worktree of a pending developer check. */
  openWorktreeTerminal,
  /** Run App's state on every gate shown. */
  paintGateApps,
  /** Parses an amount: "12.5", "12,5", "$50", "1.5M", "200k" (empty → null, invalid → NaN). */
  parseAmount,
  /** Places a popover under (or over) its anchor, inside the window. */
  placePopover,
  /** A run's pull request badge, as HTML. */
  prBadge,
  /** The avatar of a run's progress chip. */
  progressAvatar,
  /** Closes a run reader and clears buffered events, even if the pane closed before its id arrived. */
  releaseRunTerminal,
  /** A CSV or TSV text as a table. */
  renderDelimited,
  /** A JSON text, highlighted. */
  renderJsonText,
  /** A run's Stop and Pause (#368). */
  renderRunControls,
  /** The run list shared by Projects › Project and Workflows › Runs. */
  renderRunList,
  /** The usage's scope toggles. */
  renderScopeToggles,
  /** The terminal dock's tabs. */
  renderTermTabs,
  /** Draws every usage view. */
  renderUsageAll,
  /** Draws the usage widget. */
  renderUsageWidget,
  /** Replays what a terminal received before term:open answered with its id. */
  replayPending,
  /** An agent's robot avatar for its provider, model and status. */
  robotAvatar,
  /** The commands of a Run App config as the confirmation shows them. */
  runAppCommandHtml,
  /** A run's total cost as people read it (#117). */
  runCostText,
  /** A separate price for token totals when the run has a known cost. */
  runPriceHtml,
  /** "title · workflow · project" of a run, for toasts, dialogs and tooltips. */
  runLabel,
  /** The pull request currently associated with a run, including refreshed PR metadata. */
  runPr,
  /** A run's pull request badge, as HTML: prBadge, set as `window.runPrBadge` (run-meta.js). */
  runPrBadge: prBadge,
  /** A run's title. */
  runTitle,
  /** A run's title, as HTML. */
  runTitleHtml,
  /** The recent runs table (Usage › Recent runs, Workflows › Runs). */
  runsTableHtml,
  /** A run card's Send to supervisor button (#409). */
  sendToSupervisorHtml,
  /** The title of Send to supervisor, busy or not. */
  sendToSupervisorTitle,
  /** A session's cost with the rule and the prices of its total (#72). */
  sessionCostText,
  /** Records each CLI's state ('ready', 'signed-out', 'missing') from env:details (#319). */
  setCliStates,
  /** Sets the usage's scope and loads it. */
  setUsageScope,
  /** Whether this page shows costs in tokens (#143). */
  showsTokens,
  /** What a Skip asks when it would resume the roadmap and start work (#804). */
  skipDialog,
  /** A text as a slug for an anchor. */
  slugify,
  /** Starts a run from the Start drawer (`keepOpen`: Start and create another). */
  startRun,
  /** A step as people read it (#245). */
  stepName,
  /** Stops several runs, naming them first; false when not confirmed (#412). */
  stopRuns,
  /** Runs a terminal button: embedded tab or external window; returns the inline message. */
  termAction,
  /** "Live terminal" / "Open in CLI" and the external window's button. */
  termButtons,
  /** True while the usage on screen belongs to the other scope. */
  usageStale,
  /** Wires a terminal tab to its xterm. */
  wireTerminal,
};
