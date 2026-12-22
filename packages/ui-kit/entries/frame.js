// @ts-check
// The entry of the front module shell/frame (#246): the page globals it offers to the other modules, each
// with its JSDoc. Types only: no page loads this file (scripts/front-page.js loads a workspace's root files
// and views/<view>/, nothing deeper). The checker (jsconfig.pages.json) types each offered global from the
// script that defines it; another module reading a global this entry does not offer fails the `layers`
// rule of npm run check (scripts/layers.js). How a module offers a global:
// docs/agents/renderer/loading-and-composition.md.
/* eslint no-unused-vars: 0 */

/** The globals shell/frame offers (app.js, page-state.js, view-registry.js, keep-awake.js, notification-center.js). */
const FrameEntry = {
  /** An agent's readable name (display-name.js), or a step's with the run's step names (#245). */
  agentLabel,
  /** Shows or hides what Developer mode shows (Settings). */
  applyDeveloperMode,
  /** Shows or hides the Simulation checkboxes as Simulation mode says (Settings › Execution). */
  applySimulationMode,
  /** Whether Developer mode is on (Settings › Execution, #215): the lab screens and the switches behind it (#606). */
  developerMode,
  /** Whether a run this window follows is running. */
  isRunLive,
  /** Why a shortcut to the lab screen `view` is disabled: it names the screen and the switch (#215). */
  labHiddenReason,
  /** True when `view` is a lab screen hidden while Developer mode is off (#215); showView then draws its lab panel (#388). */
  labScreenBlocked,
  /** The runs this window follows that are running. */
  liveRuns,
  /** How long ago, for the screens that call it (Inbox, Discovery): fmtRelative's rule. */
  ncAgo,
  /** Opens a run's gate inside the run, in the remembered run view. */
  openGateOf,
  /** Opens the next gate waiting for an answer. */
  openNextGate,
  /** Opens a run this window does not follow: its recorded events are replayed into the run view. */
  openPastRun,
  /** Follow a newly started execution when Activity opens before its first event. */
  followRunActivity,
  /** Lights the open screen's menu entry. */
  paintNav,
  /** The gates waiting for an answer in the runs this window follows. */
  pendingGates,
  /** Asks main again whether the computer is kept awake and shows the answer. */
  refreshKeepAwake,
  /** Registers a screen (its id, menu entry, show and render) in the view registry. */
  registerView,
  /** Draws the page now: the header, the shown screen and the run lists. */
  render,
  /** Draws the top bar. */
  renderHeader,
  /** Shows the workspace's folders on the screens that show them (#579). */
  renderWorkspacePaths,
  /** A run status as a session status ('active', 'success', 'failed'…). */
  runSessionStatus,
  /** Draws the page on the next frame (render, once per frame). */
  scheduleRender,
  /** Makes a run the selected one and, with `open`, opens it in the remembered run view. */
  selectRun,
  /** The selected run's view (NO_RUN without one). */
  selectedView,
  /** The Chat / Details choice of the run view, saved per window. */
  setRunView,
  /** Opens a run the way runs were last looked at: its chat or its Run screen. */
  showRun,
  /** Opens a screen by its view id, passing `opts` (e.g. `{ tab }`) to its show(). */
  showView,
  /** The id of the run the Run screen shows. */
  shownRunId,
  /** Whether Simulation mode is on (Settings › Execution). */
  simulationMode,
  /** The page's state: the runs this window follows, the selected run, the sessions and the settings. */
  state,
  /** A run's status as people read it (#266): "Running (simulation)", "Succeeded", "Idle" without a run. */
  statusLabel,
  /** The tokens and cost of sessions (the selected run's by default). */
  totals,
  /** A screen registered and not hidden as a lab screen (#215). */
  viewAvailable,
  /** The view registry: the screens registered, by view id. */
  viewRegistry,
  /** Whether a start is simulated, from its Simulation checkbox. */
  wantsSimulation,
};
