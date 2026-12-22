// @ts-check
// The page's shared state (#245, out of app.js): `state`, the runs the window follows (state.runs, each
// a view rebuilt from its events by app.js) and the selected one's getters (state.run, state.sessions…),
// and the predicates every screen reads of it (selectedView, isRunLive, liveRuns, pendingGates,
// simulationMode, wantsSimulation, developerMode). The frame (app.js) fills it and applies its events;
// the screens read and write their own fields; the lower layers that read it get it through a getter it
// registers (#558: DefaultWorkflow and TimeZone.usePageState). Classic script: its top-level names are page globals.
// load: early (state exists before app.js and the views)
const USAGE_SCOPE_KEY = 'craftorio.usageScope';
const RUN_VIEW_KEY = 'craftorio.runView';

/** @type {Record<string, any>} */ // each screen adds its own fields
const state = {
  view: 'dashboard',
  ws: null,
  settings: {},
  workflows: [],
  projects: [],
  skills: [],
  wf: null,           // workflow selected in the start panel
  category: null,     // panel category filter (null = all)
  // Runs followed in this window (several can be in progress: Settings › Execution › Concurrent
  // runs), by run id; runId is the one the Run screen and the Run item show. state.run, sessions,
  // steps, orchLog, events, selected and openDetails read the selected run (defined below).
  runs: new Map(),
  runId: null,
  // run id → { title, customTitle, pr } (#84): what every list shows of a run, so they agree; from
  // runs:list, runs:active, the project's runs and 'run:meta' (PR state changes, a title set)
  runMeta: new Map(),
  tab: 'summary', // the Run screen's details tab: a run opens on its Overview
  workflowsTab: 'runs', // 'definitions' | 'runs' | 'builder' | 'pipelines' (the Workflows screen's tabs, each a menu entry)
  pendingProject: null, // project to preselect in the panel on open
  mainKey: null,      // the Start drawer's main free-text input (usually `task`), never remembered
  starting: false,    // a startRun() request is pending: both start buttons stay disabled
  usage: null,        // last api.getUsage() result
  usageError: null,
  actionsUsage: null, // last api.getActionsUsage() result (GitHub Actions minutes)
  art: { runs: null, error: null, projectId: "", q: "", showSim: false, sel: null, doc: null, mode: "rendered", reveal: null },
  sup: { runId: null, question: '', loading: false, result: null, error: null, recMsgs: {}, watch: null, watchError: null }, // supervisor panel
  pv: null,           // project detail view: { id, project, runs, error, filter, showSim, expanded, msgs }
  wr: { runs: null, error: null, filter: 'all', showSim: false, q: '', workflow: '', expanded: new Set(), msgs: new Map() }, // Workflows > Runs
  usageScope: (() => { try { return localStorage.getItem(USAGE_SCOPE_KEY) === 'machine' ? 'machine' : 'orchestrator'; } catch { return 'orchestrator'; } })(),
  runView: 'details',
};

// The old chat preference must not route every run straight to Activity.
try {
  if (localStorage.getItem(RUN_VIEW_KEY) === 'chat') localStorage.setItem(RUN_VIEW_KEY, state.runView);
} catch { /* storage unavailable: the unified Run screen still opens on Overview */ }

// #558: the shared models (layer 0, loaded before this file) read the page's state through this getter,
// never the `state` global (the Findings button's is registered by app.js: it loads after this file)
if (typeof DefaultWorkflow !== 'undefined') DefaultWorkflow.usePageState?.(() => state);
if (typeof TimeZone !== 'undefined') TimeZone.usePageState?.(() => state);

// What the window knows of one run, rebuilt from its events.
//   run: { id, status, startedAt, finishedAt, mock, workflow, project, issue, inputs }
//   sessions: id -> { ...snapshot, turnLog: Map, localOpenedAt }; steps: id -> { id, type, agent, visits, status }
//   approvals: approval id -> approval.requested event (gates waiting)
//   trail: RunProgress.StepTrail from workflow.started on (null for a run picked up mid-way),
//   groups: the workflow's `groups:`, openGroups: group name -> open, as toggled in the sidebar
//   lastSeq: the highest event `seq` applied (a live event at or below it was already replayed)
//   past: a finished run opened from disk (openPastRun): read-only, no live events expected
const newRunView = () => ({
  run: null, sessions: new Map(), steps: new Map(), orchLog: [], events: [], selected: null, openDetails: new Set(), approvals: new Map(),
  trail: null, groups: [], openGroups: new Map(), allSteps: false, lastSeq: 0, past: false,
});
const NO_RUN = newRunView();
const selectedView = () => state.runs.get(state.runId) || NO_RUN;
for (const key of ['run', 'sessions', 'steps', 'orchLog', 'events', 'openDetails']) {
  Object.defineProperty(state, key, { get: () => selectedView()[key] });
}
Object.defineProperty(state, 'selected', { get: () => selectedView().selected, set: (v) => { selectedView().selected = v; } });
const isRunLive = (runId) => state.runs.get(runId)?.run?.status === 'running';
const liveRuns = () => [...state.runs.values()].filter((v) => v.run?.status === 'running');
const pendingGates = () => [...state.runs.values()].flatMap((v) => [...v.approvals.values()]);

// Simulation mode (Settings › Execution; Developer mode before #215): the Simulation checkboxes
// (.sim-only) are shown and checked by default; without it they are hidden and every run is real.
// Simulation only (automated checks, CRAFTORIO_SIMULATION_ONLY) behaves as Simulation mode: the
// engine refuses real runs anyway.
const simulationMode = () => !!state.settings?.simulationMode || !!state.simulationOnly;
// Whether a start is simulated, from its Simulation checkbox. Checked while it can't apply (Simulation
// mode off) fails instead of silently starting a real run.
function wantsSimulation(box) {
  if (!box?.checked) return false;
  if (!simulationMode()) throw new Error('Simulation is checked but Simulation mode is off (Settings › Execution): turn it on or uncheck Simulation.');
  return true;
}
// Developer mode (#215, Settings › Execution, independent of Simulation mode): the lab screens (a nav
// entry with `lab: true`, view-registry.js, and the Findings button) show in the menu with a LAB
// badge; off, they are hidden and an open one goes back to Home (app.js applyDeveloperMode). A link to
// one while it is off shows its lab panel (#388, view-registry.js showView, lab-panel.js).
function developerMode() { return !!state.settings?.developerMode; }
