/* global api */
// The UI shell. Every screen is a folder of views/ that registers itself (view-registry.js) and
// wires its own controls in its mount(); init() runs once they are all in place. What stays here,
// and why (each is used by several screens or by the frame around them):
// - CATEGORIES (the formatting and error helpers, $, esc, fmtDur, errMsg…, are the design kit's: dom.js);
// - the shared run state's updates (`state` itself and its predicates are page-state.js's): each run
//   the window knows as a view rebuilt from its events
//   (`state.runs`, onEvent, hydrateRun, viewOf, openPastRun), the runs in progress and their gates from the engine (`loadActiveRuns`
//   over runs:active, on load, focus, reconnect and after run events, so the sidebar's "waiting
//   for you" survives a reload) and how a run is opened (selectRun, showRun, openGateOf);
// - navigation: init() (showView and paintNav are view-registry.js's), the top bar (renderHeader) and render(), which also draws the
//   Run screen while it shows (the sidebar's Run item and runs menu: run-meta.js, renderNavRuns);
// - what the frame shows over any screen: desktop notifications' context, Simulation mode and
//   Developer mode (#215: the lab screens), where a toast's click leads (toast.js draws it).
// The frame never names a part above it (#245): the run kit and the screens register their boot steps
// (PageBoot, page-boot.js) and the functions the frame calls (Actions, actions.js: noteRunMeta,
// runLabel, renderNavRuns, loadUsage, renderRunListsSoon, renderHome…).
// Shared pieces with a file of their own: start-drawer.js, usage-widget.js, gate-panel.js,
// run-list.js, run-meta.js (run titles, issues and PRs), artifact-render.js, supervisor-drawer.js,
// resume-dialog.js, code-banner.js, term-dock.js, account.js, chat-models.js, kept-work-dialog.js,
// toast.js (the toast, its countdown and its action), dom.js (the page's helpers).

const CATEGORIES = {
  get plan() { return t('app.category_plan'); },
  get build() { return t('app.category_build'); },
  get monitor() { return t('app.category_monitor'); },
};

// Makes a run the selected one and, with `open`, opens it in the remembered run view (showRun).
// Another run opens on its Overview tab (#410; renderRunScreen syncs the tabs to state.tab).
function selectRun(runId, { open = true } = {}) {
  if (!state.runs.has(runId)) return;
  if (runId !== state.runId) state.tab = 'summary';
  state.runId = runId;
  if (open) showRun(runId);
  scheduleRender();
}

// Compatibility with saved preferences. Chat now opens the Activity tab.
function setRunView(view) {
  state.runView = view === 'chat' ? 'chat' : 'details';
  try { localStorage.setItem(RUN_VIEW_KEY, state.runView); } catch { /* storage unavailable */ }
}

// Opens a run the way runs were last looked at: its chat (Write & Review and AI Arena runs their
// own chat screens), or its Run screen; a past run this window does not follow is loaded from disk
// into the Run screen (openPastRun). `running`: a run just started (resumed) whose first event may
// not be here yet.
function showRun(runId, { workflow, running, overview } = {}) {
  const v = state.runs.get(runId);
  if (overview || (v && runId !== state.runId)) state.tab = 'summary';
  if (v) state.runId = runId;
  const live = running ?? isRunLive(runId);
  const name = workflow || v?.run?.workflow;
  // Arena and Write & Review have dedicated readers, independent of the generic Run tab.
  const dedicated = name === 'ai-arena' ? window.openArenaRun : name === 'writer-reviewer' ? window.openDuoRun : null;
  if (!overview && dedicated) {
    dedicated(runId, { running: live });
  } else if (!overview && state.runView === 'chat' && window.openRunChat) {
    window.openRunChat({ runId, workflow: name, running: live });
  } else if (v || live) {
    if (!v && overview) {
      followRunActivity(runId, name);
      state.runId = runId;
    }
    showView('run');
  } else {
    openPastRun(runId);
  }
  scheduleRender();
}
window.showRun = showRun;

// A run this window does not follow (finished, or from before the window opened): its recorded
// events are replayed into the same view as a live run (hydrateRun), read-only: no Stop, no gates.
// A run with nothing recorded opens in Workflows › Runs instead.
async function openPastRun(runId) {
  if (!state.runs.has(runId)) {
    const v = newRunView();
    v.past = true;
    v.run = { id: runId, status: 'loading', startedAt: Date.now(), workflow: null, inputs: {} };
    state.runs.set(runId, v);
  }
  if (runId !== state.runId) state.tab = 'summary';
  state.runId = runId;
  showView('run');
  await hydrateRun(runId);
  const v = state.runs.get(runId);
  if (v?.past && !v.events.length) {
    state.runs.delete(runId);
    if (state.runId === runId) state.runId = liveRuns()[0]?.run.id || null;
    window.showRunInList?.(runId);
  }
  scheduleRender();
}
window.openPastRun = openPastRun;

function followRunActivity(runId, workflow) {
  if (state.runs.has(runId)) return;
  const view = newRunView();
  view.run = { id: runId, status: 'running', workflow, startedAt: Date.now(), inputs: {} };
  state.runs.set(runId, view);
  void hydrateRun(runId);
}

// ---------------------------------------------------------------------------
// Initialization
// ---------------------------------------------------------------------------
async function init() {
  // #412: Stop and Pause sit on the Run screen's tab row (run.js mount)
  window.ViewRegistry.settle(); // #657: every screen of this page is in

  // navigation (delegated: one listener for the static entries and those views/ added with registerView)
  $('nav.sidebar').addEventListener('click', (e) => {
    const b = e.target.closest('.nav-item');
    if (!b) return;
    // #622 an item of the area's menu: its screen, on its tab and section
    if (b._navItem) { window.ViewRegistry.openNavItem(b._navItem); return; }
    // a Workflows entry opens its tab (#254: Definitions, Runs, Builder, Pipelines)
    if (b.dataset.view === 'workflows') state.workflowsTab = b.dataset.tab || 'runs';
    // the Run item opens the run shown in the top bar in the remembered view
    if (b.dataset.view === 'run' && state.runs.has(state.runId)) { selectRun(state.runId); return; }
    viewRegistry.get(b.dataset.view)?.fromMenu?.();
    showView(b.dataset.view, b.dataset.tab ? { tab: b.dataset.tab } : undefined);
  });
  refreshUnpushed();
  refreshWorkflowsAcceptance();

  // #558: the Findings button (design kit, a lower layer) reads the page's state through this getter
  window.Findings?.usePageState(() => state);
  // the run kit's drawers, widgets and timers (#245, PageBoot 'start': the Start drawer, the
  // supervisor drawer, the usage widget, the terminal dock, the run lists' minute tick)
  PageBoot.run('start');
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    // the layer on top takes this Esc: the views' own Esc (the city's mode, #440) leaves it alone
    if (document.querySelector('.modal:not(.hidden), #sup-drawer.open, #usage-pop:not(.hidden)')) e.preventDefault();
    if (!$('#usage-pop').classList.contains('hidden')) return Actions.call('closeUsagePopover');
    if ($('#sup-drawer').classList.contains('open')) return Actions.call('closeSupervisor');
    // #389: a modal opened with openModal (Budget, New skill, New agent…) is closed by dialog.js's Esc
    if (window.Dialog?.isOpen($('#budget-modal'))) return undefined;
    // the Setup (#319): Esc is its Skip, which asks first (once: not while that question shows)
    if (window.Setup?.isOpen()) return $('#confirm-modal').classList.contains('hidden') ? window.Setup.skip() : undefined;
    // the builder's modals (wb-*) answer Esc with their [data-dialog-cancel] button, in dialog.js
    if (!$('#drawer').classList.contains('open')) return;
    Actions.call('closeDrawer');
  });

  // the Run screen wires its own controls (views/run/); the shared drawers and widgets register theirs
  initAccount();

  api.onEvent(onEvent);
  api.onRunMeta?.(onRunMeta);
  // a run's PR link opens the PR in the browser, and its title's pencil edits it, without
  // selecting or expanding the run row (or sidebar entry) around them
  document.addEventListener('click', (e) => {
    const link = e.target.closest?.('[data-pr-url]');
    const edit = link ? null : e.target.closest?.('[data-title-edit]');
    if (!link && !edit) return;
    e.preventDefault();
    e.stopPropagation();
    if (link) window.open(link.dataset.prUrl, '_blank', 'noopener');
    else Actions.call('editRunTitle', edit);
  }, true);
  api.onWatch(onWatch);
  initNotifications();
  // the screens' hooks the shell drives (here, in onEvent, render, renderTicking) are the fronts'
  // globals: a composition may leave their front out (#579), so each is called when it exists
  window.initFullTextPopover?.();
  setInterval(renderTicking, 1000);

  state.ws = await api.getWorkspace();
  state.settings = await api.getSettings();
  window.InterfaceLanguage.apply(state.settings); // #329: the saved interface language (interface-language.js)
  TimeZone.notify(); // #273: what was drawn before the settings arrived redraws in the saved zone
  const appInfo = await api.appInfo();
  state.simulationOnly = !!appInfo.simulationOnly;
  $('#sim-only-badge').classList.toggle('hidden', !state.simulationOnly);
  applySimulationMode();
  applyDeveloperMode();
  // #657: the projects as the last window knew them, until the engine's list arrives
  state.projects = window.LastState.read('projects') || state.projects;
  if (state.projects.length) window.CurrentProject.refresh(state.projects, { recalled: true });
  [state.workflows, state.projects, state.skills] = await Promise.all([api.listWorkflows(), api.listProjects(), api.listSkills()]);
  window.LastState.save('projects', state.projects);
  window.CurrentProject.refresh(); // #794: reads the workflows waiting for acceptance too
  renderWorkspacePaths();
  const asked = window.ViewRegistry.ready(); // #657: an item clicked since the menu was drawn opens now
  await loadActiveRuns();
  PageBoot.run('runs'); // the code banner (code-banner.js), once the runs in progress are known
  initKeepAwake();
  Actions.call('renderHome'); // Home's (shell/shell-and-home), when on the page (#242)
  PageBoot.run('home'); // #389: the usage widget's slow reads, once Home is drawn
  // a Run App copy opens on the screen the change is about (#119)
  // (#215, #388: a lab screen while Developer mode is off shows its lab panel, showView)
  if (!asked && viewRegistry.has(appInfo.startView)) showView(appInfo.startView);
  else paintNav(); // #622: the open screen's area and item, before the first click
  PageBoot.run('opened'); // #319: the first-run Setup (setup.js)
  PageBoot.run('ready'); // the Start drawer's CLI status (start-drawer.js loadCliStatus)
}

// The runs in progress and the gates they wait at, from the engine (runs:active): read when the
// window loads or reloads, when it regains focus, when the browser UI's connection comes back and
// after run events. The engine is the source of truth for gates: a gate is shown until the engine
// no longer lists it, never only because its event was seen live (a reload loses those). Runs not
// seen yet are listed in the Run menu from the start; their details are replayed from their
// recorded events. A run this window thought was running that the engine no longer has (an app or
// server restart) shows as interrupted, with no gate.
async function loadActiveRuns() {
  let list = null;
  try { list = await api.listActiveRuns?.(); } catch { return; }
  if (!Array.isArray(list)) return;
  Actions.call('noteRunMeta', list);
  const live = new Set(list.map((a) => a.runId));
  for (const a of list) {
    let v = state.runs.get(a.runId);
    if (!v) {
      v = newRunView();
      v.run = { ...runInfo(a), status: 'running' };
      state.runs.set(a.runId, v);
      if (!state.runId) state.runId = a.runId;
      hydrateRun(a.runId);
    }
    if (Array.isArray(a.gates)) {
      // #729: a gate keeps the Oracle's advice a push already brought when the engine's list has none yet
      const advised = (g) => g.oracleAdvice || v.approvals?.get(g.approval_id)?.oracleAdvice;
      v.approvals = new Map(a.gates.map((g) => [g.approval_id, { type: 'approval.requested', ...g, run_id: a.runId, ...(advised(g) ? { oracleAdvice: advised(g) } : {}) }]));
      // an answered card goes once the engine no longer lists its gate, its push lost or not (#603)
      for (const id of [...(v.answered?.keys() || [])]) if (!v.approvals.has(id)) v.answered.delete(id);
    }
    // #368: pausing after the current turn, as the engine says (a reloaded window included)
    if (v.run && a.pause !== undefined) v.run.pause = a.pause;
    // #729: the Oracle's advice on the run's wait (runs.js activeRuns), null once the wait ended
    if (v.run && a.oracleAdvice !== undefined) v.run.waitAdvice = a.oracleAdvice;
    // #443: whether it holds a run slot (#423: one that only waits does not), the Start drawer's rule
    if (v.run && typeof a.holdsSlot === 'boolean') v.run.holdsSlot = a.holdsSlot;
  }
  for (const [runId, v] of state.runs) {
    if (live.has(runId) || v.run?.status !== 'running' || hydrating.has(runId)) continue;
    v.run.status = 'interrupted';
    v.approvals.clear();
    v.answered?.clear();
  }
  window.RunQueue?.activeRead?.(); // #657
  scheduleRender();
}
// after run events: one read for a burst of them
let activeSyncTimer = null;
function scheduleActiveSync() {
  if (activeSyncTimer) return;
  activeSyncTimer = setTimeout(() => { activeSyncTimer = null; loadActiveRuns(); }, 1000);
}

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Desktop notifications: the engine skips those about the run or session this window shows while
// it is focused, so it is told what that is; clicking a notification opens its run or terminal.
// ---------------------------------------------------------------------------
function shownRunId() {
  if (state.view === 'run') return state.run?.id || null;
  if (state.view === 'duo') return window.duoShownRunId?.() || null;
  if (state.view === 'arena') return window.arenaShownRunId?.() || null;
  return null;
}

// After the current task: the screens set the run they show right after switching to it.
let notifyContextTimer = null;
function reportNotifyContext() {
  // the Agents window (#263) and the mockup editor window (#625) never speak for the main window's screen
  if (window.AgentsWindow?.isWindowPage?.() || window.MockupEditor?.isWindowPage?.()) return;
  if (notifyContextTimer) return;
  notifyContextTimer = setTimeout(() => {
    notifyContextTimer = null;
    api.setNotifyContext({
      focused: document.hasFocus() && !document.hidden,
      runId: shownRunId(),
      terminalId: state.view === 'sessions' ? window.SessionsView?.shownTerminalId() || null : null,
      // #149: the Product Owner's answers are not notified while its drawer shows them
      poProjectId: ['backlog', 'roadmap'].includes(state.view) ? window.BacklogPO?.openProjectId() || null : null,
      // #741: the write-doc run whose interview the Documents screen shows (leaving it nudges once)
      docRunId: state.view === 'docs' ? window.DocsInterview?.shownRunId?.() || null : null,
    });
  }, 0);
}
window.reportNotifyContext = reportNotifyContext;

// a notification's click leads where openNotificationTarget (notification-center.js) says
function initNotifications() {
  window.addEventListener('focus', reportNotifyContext);
  // gates answered or requested while the window was in the background, or while the browser UI
  // was disconnected (its events are lost)
  window.addEventListener('focus', () => loadActiveRuns());
  // #794: a pull made outside the app may have changed a repository workflow (once per 5 s)
  window.addEventListener('focus', () => refreshWorkflowsAcceptanceOnFocus());
  api.onReconnect?.(() => loadActiveRuns());
  // the browser client's pushed channel down: "Disconnected, reconnecting…" until it is back (#603;
  // nothing before the first connection, so the page's start does not flash it)
  api.onConnectionChange?.((up) => $('#connection-status')?.classList.toggle('hidden', up !== false));
  window.addEventListener('blur', reportNotifyContext);
  document.addEventListener('visibilitychange', reportNotifyContext);
  api.onNotificationClick((target) => openNotificationTarget(target || {}));
  reportNotifyContext();
}

let paintedSimulationMode = null; // the mode Artifacts' simulated-runs default was last set for
function applySimulationMode() {
  const on = simulationMode();
  // #406: Artifacts lists simulated runs by default in Simulation mode; reset only when the mode
  // changes (boot, Settings), so the owner's own choice stays while it doesn't
  const modeChanged = paintedSimulationMode !== on;
  if (modeChanged) state.art.showSim = on;
  paintedSimulationMode = on;
  document.body.classList.toggle('sim-mode', on);
  for (const sel of ['#mock-toggle', '#duo-mock', '#arena-mock', '#resume-mock']) {
    const box = $(sel);
    if (!box) continue;
    box.checked = simulationMode();
    box.dispatchEvent(new Event('change'));
  }
  if (state.view !== 'artifacts') return;
  // simulated runs are listed only in Simulation mode: a changed mode reads the open screen's runs
  // again (loadArtifacts redraws it, the "Show simulated" box included)
  if (modeChanged && window.loadArtifacts) window.loadArtifacts();
  else window.renderArtifactList?.();
}
// Developer mode (#215; developerMode: page-state.js): off, an open lab screen goes back to Home. A link
// to one while it is off shows its lab panel (#388, showView), whose button turns the mode on and opens the screen.
let paintedDeveloperMode = null; // the value the menu and Home were last drawn with
function applyDeveloperMode() {
  const on = developerMode();
  const changed = paintedDeveloperMode !== null && paintedDeveloperMode !== on;
  paintedDeveloperMode = on;
  window.ViewRegistry?.paintLabNav(on);
  window.Findings?.refresh();
  if (!on && window.ViewRegistry?.isLabView(state.view)) showView('dashboard');
  // #388: turned on while a lab screen's panel shows (its button, or another window): the screen opens
  else if (on && changed && window.ViewRegistry?.isLabView(state.view)) showView(state.view);
  // Home's stages and rows that lead to a lab screen follow the switch (ViewRegistry.available):
  // the cards read again, since their reads filter by it (the error row, ai-home.js)
  else if (changed && state.view === 'dashboard') Actions.call('renderHome', { reload: true });
}

// the screens that show each folder may be left out of the page (#579, a page test's modules #242)
function renderWorkspacePaths() {
  const ws = state.ws;
  const put = (sel, text) => { const el = $(sel); if (el) el.textContent = text; };
  put('#projects-dir', ws.projects);
  put('#skills-dir', ws.skills);
  put('#agents-dir', ws.agents || '');
  put('#workflows-dir', ws.workflows);
}

const runSessionStatus = (st) => ({ running: 'active', success: 'success', failed: 'failed', interrupted: 'failed', cancelled: 'cancelled', paused: 'cancelled' })[st] || 'idle';
// a run's status as people read it (#266, StatusPill): "Running (simulation)", "Succeeded", "Idle" without a run
const statusLabel = (r) => `${StatusPill.statusLabel(r?.status || 'idle')}${r?.status === 'running' && r.mock ? t('app.simulation_suffix') : ''}`;

// ---------------------------------------------------------------------------
// Sidebar: commits merged locally (local workflows) and not pushed yet, over every project, from
// the service's last checks (no git call here). The Backlog pushes them.
async function refreshUnpushed() {
  let list = [];
  try { list = await api.listUnpushed(); } catch { /* no workspace yet */ }
  const total = list.reduce((a, x) => a + x.ahead, 0);
  const badge = $('#nav-backlog-unpushed');
  if (!badge) return; // the Backlog (which adds the badge) is not on the page
  badge.textContent = String(total);
  badge.classList.toggle('hidden', !total);
  badge.title = list.map((x) => t('app.commits_not_pushed_on', { name: x.name, count: x.ahead, base: x.base })).join('\n');
}
window.refreshUnpushed = refreshUnpushed;
// #794: the count of repository workflows waiting for acceptance lives in workflows-acceptance.js
const refreshWorkflowsAcceptance = () => window.refreshWorkflowsAcceptance?.();

// What adds a file to a run's artifacts (handoff notes, the decision log, saved documents,
// screenshots of the evidence step): its panels reload.
const ARTIFACT_EVENTS = new Set(['decision.logged', 'file.saved', 'handoff.saved', 'step.finished', 'workflow.finished']);

// ---------------------------------------------------------------------------
// Engine events
// ---------------------------------------------------------------------------
// Opens the oldest gate waiting across runs, on its run (the badge on the Run menu item).
function openNextGate() {
  const ev = pendingGates()[0];
  if (ev) openGateOf(ev.run_id);
}
window.openNextGate = openNextGate;

// A gate always lives above the tabs, including when the previous visit opened Activity.
function openGateOf(runId) {
  if (!state.runs.has(runId)) return;
  selectRun(runId, { open: false });
  showView('run');
  window.focusRunGate?.();
}
window.openGateOf = openGateOf;

function getTurn(sess, n) {
  if (!sess.turnLog.has(n)) sess.turnLog.set(n, { n, items: [], prompt: null, result: null, stepId: null, startedAt: null });
  return sess.turnLog.get(n);
}

// The view of an event's run. A run that started before this window opened (or reconnected) is
// picked up from its next event, and rebuilt from its events.jsonl (hydrateRun).
function viewOf(ev) {
  let v = state.runs.get(ev.run_id);
  if (!v) {
    v = newRunView();
    state.runs.set(ev.run_id, v);
    if (ev.type !== 'workflow.started') {
      v.run = { id: ev.run_id, status: 'running', startedAt: Date.parse(ev.ts), workflow: null, inputs: {} };
      if (!isRunLive(state.runId)) state.runId = ev.run_id;
      api.listActiveRuns?.().then((list) => {
        const a = list.find((x) => x.runId === ev.run_id);
        if (a && v.run) Object.assign(v.run, runInfo(a), { status: v.run.status });
        scheduleRender();
      }).catch(() => {});
      hydrateRun(ev.run_id);
    }
  }
  return v;
}

const hydrating = new Map(); // run id -> live events held back while hydrateRun reads the recorded ones

// One engine event into its run's view (applyRunEvent) and the app's state (the Run screen's run,
// the runs kept). `live` is false for an event replayed from disk (hydrateRun): no Run screen switch
// and no side effects. { v, effects } for runEventEffects; null when held back or applied already.
function reduceEvent(ev, live) {
  if (ev.type === 'workflow.started' || ev.type === 'workflow.finished') reportNotifyContext();
  if (live) scheduleActiveSync();
  // #789: the mark of an ended run this window does not hold: nothing to update (its row reads it from disk)
  if (ev.type === 'workflow.resumed' && !state.runs.has(ev.run_id)) return null;
  const v = viewOf(ev);
  if (live && hydrating.has(ev.run_id)) { hydrating.get(ev.run_id).push(ev); return null; }
  const effects = applyRunEvent(v, ev);
  if (!effects) return null;
  if (ev.type === 'workflow.started') {
    // a new run takes the Run screen only from a run that is over
    if (live && (!isRunLive(state.runId) || state.runId === ev.run_id)) state.runId = ev.run_id;
    pruneRuns();
  }
  // the Run screen moves on to a run still in progress when the one it showed ends elsewhere
  if (ev.type === 'workflow.finished' && state.runId === ev.run_id && state.view !== 'run' && liveRuns().length) state.runId = liveRuns()[0].run.id;
  return { v, effects };
}

// The run view's reducer: updates the view (run, steps, sessions, approvals, orchestrator log,
// trail) and returns the side effects the event calls for, as data (RUN_EVENT_REDUCERS);
// null for an event already applied (its `seq`).
function applyRunEvent(v, ev) {
  if (ev.seq) {
    if (ev.seq <= v.lastSeq) return null; // replayed from disk already
    v.lastSeq = ev.seq;
  }
  v.events.push(ev);
  const effects = [];
  const sess = ev.session_id ? v.sessions.get(ev.session_id) : null;
  if (Object.hasOwn(RUN_EVENT_REDUCERS, ev.type)) RUN_EVENT_REDUCERS[ev.type](v, ev, sess, effects);
  // the run's row in the runs lists follows its steps from here, without a reload
  if (v.trail?.apply(ev)) effects.push({ renderRunLists: true });
  return effects;
}

// #350: a run recorded before per-turn costs (#233) is read through the run record's upgrade
// (packages/shared/run-record.js), as the services read past runs: the events so far, upgraded, end with
// this one (a turn's own cost, its session's corrected snapshot) and what it stands for (an old
// `attempt N/M failed` log line: the stopped attempt after it)
const upgradedTail = (v, ev) => (v.run?.costPerTurn ? [ev]
  : RunRecord.upgradeRunRecord({ events: v.events.filter((e) => e.type !== 'session.stream') }).events.slice(-2));
const takeSnapshot = (v, ev, sess) => { if (sess) Object.assign(sess, upgradedTail(v, ev).at(-1).session); };

// One reducer per event type: (view, event, its session, effects) updates the view and pushes the
// side effects as data: { toast: showToast's arguments }, { gateToast: the approval }, { saveToIssue },
// { openSaveToIssue }, { loadUsage }, { loadUsageThrottled } ({ renderRunLists }: applyRunEvent).
const RUN_EVENT_REDUCERS = {
  'workflow.started': (v, ev) => {
    v.run = { ...runInfo(ev), status: 'running', costPerTurn: ev.cost_accounting === 'per_turn' };
    v.events = [ev];
    v.steps = new Map((ev.steps || []).map((s) => [s.id, { ...s, visits: 0, status: 'pending' }]));
    v.trail = new RunProgress.StepTrail();
    v.groups = ev.groups || [];
    orch(ev, `workflow "${ev.workflow}" started ${ev.mock ? '(simulation)' : ''}`);
  },
  // #368: pausing after the current turn (the Run screen's pause line), or the pause taken back
  'run.pausing': (v, ev) => onPauseEvent(v, ev),
  'run.pause_cancelled': (v, ev) => onPauseEvent(v, ev),
  // the chain edited while the run goes (#134): the Run screen's chain banner
  'run.then': (v, ev) => { if (v.run) v.run.chain = ChainModel.withThen(v.run.chain, ev.then); },
  // a `type: workflow` step's child runs (#174): the Run screen links them
  'workflow.child_started': (v, ev) => {
    if (v.run && ev.child_run_id) {
      v.run.childRuns = [...(v.run.childRuns || []).filter((c) => c.run_id !== ev.child_run_id), { run_id: ev.child_run_id, step_id: ev.step_id, index: ev.index, label: ev.label, workflow: ev.workflow, status: ev.reused ? 'success' : 'running', resumed_from: ev.resumed_from, reused: ev.reused }];
    }
    // a resumed parent reuses the children that succeeded and resumes the others (#175)
    orch(ev, `child run ${ev.child_run_id} ${ev.reused ? 'reused' : ev.resumed_from ? `resumed from ${ev.resumed_from}` : 'started'} (${ev.workflow}${ev.label ? `: ${ev.label}` : ''})`, 'transition');
  },
  'workflow.child_finished': (v, ev) => {
    const c = v.run?.childRuns?.find((x) => x.run_id && x.run_id === ev.child_run_id);
    if (c) Object.assign(c, { status: ev.status, cost_usd: ev.cost_usd || 0, ...(ev.cost_approx ? { cost_approx: true } : {}) });
    orch(ev, `child run ${ev.child_run_id || '(not started)'} ${ev.status}${ev.label ? ` (${ev.label})` : ''}${ev.error ? `: ${ev.error}` : ''}`, ev.status === 'success' ? 'transition' : 'error');
  },
  'workflow.finished': (v, ev, sess, effects) => {
    v.run.status = ev.status;
    v.run.finishedAt = Date.parse(ev.ts);
    v.run.error = ev.error || null;
    v.run.pause = finishedPause(ev);
    // #396: the run went on without a green suite (views/run/run.js "Not tested green")
    v.run.tested = ev.summary?.tested || null;
    v.run.testedFailures = ev.summary?.tested_failures || null;
    // what the chain did is read again once the service acted on it (#134, views/run/run.js)
    v.chainLoaded = false;
    v.steps.forEach((s) => { if (s.status !== 'pending') s.status = 'done'; });
    v.approvals.clear();
    v.answered?.clear(); // no answered card outlives its run, approval.resolved lost or not (#603)
    orch(ev, `workflow finished: ${ev.status}${ev.error ? ' — ' + ev.error : ''}`, ev.status === 'success' ? 'transition' : 'error');
    if (liveRuns().length) effects.push({ toast: [`${Actions.call('runLabel', v.run)}: ${statusLabel(v.run)}`, ev.error, ev.run_id] });
    if (v.saveToIssue) effects.push({ openSaveToIssue: true });
    effects.push({ loadUsage: true });
  },
  // #789: a later run continued this paused one: it no longer waits for the person, so the sidebar's
  // queue drops it; the run that continued it lists it as an earlier attempt
  'workflow.resumed': (v, ev) => {
    if (!v.run || !ev.resumed_by?.run_id) return;
    if (v.run.status === 'paused') Object.assign(v.run, { status: 'resumed', pause: null });
    v.run.resumedBy = { runId: ev.resumed_by.run_id, status: state.runs.get(ev.resumed_by.run_id)?.run?.status || 'running' };
  },
  'session.opened': (v, ev) => {
    v.sessions.set(ev.session_id, { ...ev.session, turnLog: new Map(), localOpenedAt: Date.parse(ev.ts) });
    if (!v.selected) v.selected = ev.session_id;
    if (ev.session_id !== 'orchestrator') orch(ev, `session ${ev.session_id} opened: ${ev.session.agent} (${ev.session.provider} · ${ev.session.model})`);
  },
  'session.status': (v, ev, sess) => { if (sess) sess.status = ev.status; },
  'session.closed': (v, ev, sess) => {
    takeSnapshot(v, ev, sess);
    if (ev.session_id !== 'orchestrator') orch(ev, `session ${ev.session_id} closed (${ev.status})`);
  },
  'session.message_sent': (v, ev, sess) => {
    if (!sess) return;
    const turn = getTurn(sess, ev.turn);
    turn.prompt = ev.prompt; turn.stepId = ev.step_id; turn.startedAt = Date.parse(ev.ts);
    sess.turns_count = ev.turn;
    orch(ev, `→ ${ev.session_id} turn ${ev.turn} (${ev.step_id})`);
  },
  'session.stream': (v, ev, sess) => {
    if (!sess) return;
    if (ev.item.kind === 'session' && ev.item.sessionId) sess.provider_session_id = ev.item.sessionId;
    if (ev.item.kind !== 'usage' && ev.item.kind !== 'session') getTurn(sess, ev.turn).items.push(ev.item);
  },
  'session.message_received': (v, ev, sess, effects) => {
    if (sess) {
      const own = upgradedTail(v, ev).at(-1); // #117: priced with the user's prices, else unknown (Codex on ChatGPT)
      getTurn(sess, ev.turn).result = { usage: ev.usage, ...SessionCost.turnResult(own, state.usage?.prices || {}, own.session?.model ?? sess.model), duration: ev.duration_ms };
      Object.assign(sess, own.session);
      orch(ev, `← ${ev.session_id} replied in ${fmtDur(ev.duration_ms)}`);
    }
    if (v.run?.status === 'running') effects.push({ loadUsageThrottled: true });
  },
  // #233: an attempt stopped before its result: its estimated cost is in the session's snapshot
  'session.attempt_stopped': takeSnapshot,
  // #320: the snapshot after a persistent agent's whole turn: its note saved, its cache state
  'session.updated': takeSnapshot,
  'step.started': (v, ev) => {
    const s = v.steps.get(ev.step_id);
    if (s) Object.assign(s, { status: 'running', visits: ev.visit, supervisor: null }); // #124: a new visit forgets the last answer
    orch(ev, `▶ step ${ev.step_id} (visit ${ev.visit})`, 'transition');
  },
  'step.finished': (v, ev) => {
    const s = v.steps.get(ev.step_id);
    if (s) Object.assign(s, { status: 'done', supervisor: ev.output?.by === 'supervisor' ? ev.output : null }); // #124: who answered, per visit
  },
  'step.waiting': (v, ev) => {
    const s = v.steps.get(ev.step_id);
    if (s) s.status = 'waiting';
    orch(ev, `⏳ ${ev.step_id}: /loop, next check in ${fmtDur(ev.interval_ms)}`);
  },
  'step.goal': (v, ev) => orch(ev, `🎯 /goal ${ev.met ? 'met' : 'pending'}: ${ev.goal} (iteration ${ev.iteration})`, ev.met ? 'transition' : ''),
  'step.transition': (v, ev) => orch(ev, `${ev.from} → ${ev.to}   [${ev.when}]`, 'transition'),
  'approval.requested': (v, ev, sess, effects) => {
    v.approvals.set(ev.approval_id, ev);
    orch(ev, `? approval requested at ${ev.step_id}`, 'warn');
    effects.push({ gateToast: ev });
  },
  'approval.resolved': (v, ev, sess, effects) => {
    v.approvals.delete(ev.approval_id);
    v.answered?.delete(ev.approval_id); // the push confirms the answered card (#603)
    // the owner's time at the gates, shown apart from agent time (Details, the Time KPI)
    if (v.run && ev.wait_ms) v.run.gateWaitMs = (v.run.gateWaitMs || 0) + ev.wait_ms;
    // "Accept and save to issue #n" (#125): the preview opens when the run ends (workflow.finished)
    if (ev.intent === 'save_to_issue') effects.push({ saveToIssue: true });
    if (ev.choice !== undefined) orch(ev, `human decision: ${ev.choice}${ev.intent ? ` (${ev.intent})` : ''} (${ev.by})`, 'transition');
    else orch(ev, `approval ${ev.approved ? 'granted' : 'denied'} (${ev.by})`, ev.approved ? 'transition' : 'warn');
  },
  'action.executed': (v, ev) => orch(ev, `$ ${ev.command} ${ev.skipped ? '(not executed — simulation)' : `→ exit ${ev.exit_code}`}`),
  'oracle.gate_analysis': (v, ev) => {
    (v.gateAnalyses ||= new Map()).set(ev.approvalId, ev);
  },
  // #729: the Oracle's latest advice: on its gate (approval_id), else the run's, one field per key (a wait's
  // advice goes when the wait ends, `cleared`; the failure banner keeps its own)
  'oracle.advice': (v, ev) => {
    const gate = ev.approval_id && v.approvals.get(ev.approval_id);
    if (gate) v.approvals.set(ev.approval_id, { ...gate, oracleAdvice: ev.oracleAdvice });
    else if (!ev.approval_id && v.run && ev.key === 'wait') v.run.waitAdvice = ev.cleared ? null : ev.oracleAdvice;
    else if (!ev.approval_id && v.run) v.run.bannerAdvice = ev.oracleAdvice;
  },
  'pr.monitor': (v, ev) => { v.prMonitor = ev; }, // #809: the PR monitor's last read (pr-monitor-card.js)
  'pr.merge': (v, ev) => { v.prMerge = ev; }, // #810: the last merge tried from the card (pr-monitor-card.js)
  'pr.fix': (v, ev) => { v.prFixes = [...(v.prFixes || []), ev]; }, // #811: the fix rounds' events (pr-monitor-card.js)
  'local_preview.started': (v, ev) => {
    v.preview = { status: 'running', approval: ev.approval_id, url: ev.url || null, command: ev.command };
    orch(ev, `local preview started at ${ev.step_id}: ${ev.command} in ${ev.dir}`);
  },
  'local_preview.stopped': (v, ev) => {
    // exited by itself with an error: failed; stopped by the owner, the gate or the run: stopped
    const failed = !ev.reason && ev.exit_code != null && ev.exit_code !== 0;
    v.preview = { ...(v.preview || {}), status: failed ? 'failed' : 'stopped', approval: ev.approval_id, error: failed ? `The app exited with code ${ev.exit_code}: see its terminal.` : null };
    orch(ev, `local preview stopped${ev.reason ? ` (${ev.reason})` : ev.exit_code != null ? ` (exit ${ev.exit_code})` : ''}`);
  },
  'limit.exceeded': (v, ev) => orch(ev, `limit exceeded: ${ev.limit}`, 'error'),
  // #276: the memory guard stopped a process of this run / held a suite for low memory
  'process.killed': (v, ev) => orch(ev, ev.message || `memory guard stopped ${ev.command_line}`, 'warn'),
  'memory.hold': (v, ev) => orch(ev, `${ev.step_id || 'a step'} waited ${Math.round((ev.waited_ms || 0) / 1000)} s for memory${ev.recovered ? '' : ' (started anyway)'}`, 'warn'),
  'file.saved': (v, ev) => orch(ev, `💾 ${ev.step_id}${ev.agent ? ` (${ev.agent})` : ''} saved to ${ev.path}`),
  'budget.exceeded': (v, ev) => orch(ev, `💸 ${ev.provider} reached its monthly budget${ev.blocked ? ': turn blocked' : ' (not blocking)'}`, ev.blocked ? 'error' : 'warn'),
  'decision.logged': (v, ev) => orch(ev, `📝 ${ev.agent} logged ${ev.count} decision(s) in ${ev.path}`),
  log: (v, ev) => {
    orch(ev, ev.message, ev.level);
    // #233: a run recorded before costs were estimated: its agent's stopped attempt cost was never
    // recorded (the upgrade's stopped attempt after the line)
    const stopped = ev.level === 'error' && upgradedTail(v, ev).find((e) => e.type === 'session.attempt_stopped' && e.ts === ev.ts);
    const owner = stopped && v.sessions.get(stopped.session_id);
    if (owner) owner.costNotRecorded = true;
  },
  'supervisor.started': (v, ev) => orch(ev, `◆ supervisor called on ${ev.step_id}: ${ev.error || 'step failed'}`, 'supervisor'),
  'supervisor.decision': (v, ev, sess, effects) => effects.push(onSupervisorDecision(v, ev)),
};

// A live event's side effects (a replay has none: hydrateRun reloads and renders once, at its end).
function runEventEffects(v, ev, effects) {
  for (const fx of effects) {
    if (fx.toast) showToast(...fx.toast);
    if (fx.gateToast) showGateToast(v, fx.gateToast);
    if (fx.saveToIssue) v.saveToIssue = true;
    if (fx.openSaveToIssue) openSaveAfterAccept(v);
    if (fx.loadUsage) Actions.call('loadUsage');
    if (fx.loadUsageThrottled) Actions.call('loadUsageThrottled');
    if (fx.renderRunLists) Actions.call('renderRunListsSoon');
  }
  if (PROJECT_REFRESH_EVENTS.has(ev.type)) { window.loadProjectRunsThrottled?.(); window.loadWorkflowRunsThrottled?.(); }
  // Only a live completion on the run in view may invite the person to its result.
  if (ev.type === 'workflow.finished' && state.view === 'run' && state.runId === ev.run_id) Actions.call('showRunResult', v.run);
  if (RUN_ROW_EVENTS.has(ev.type)) Actions.call('refreshRunRow', ev.run_id);
  if (ev.type === 'workflow.finished' || ev.type === 'file.saved') window.loadArtifactsThrottled?.();
  if (ARTIFACT_EVENTS.has(ev.type)) window.ArtifactsPanel?.refreshRun(ev.run_id);
  if (ev.type.startsWith('local_preview.')) Actions.call('paintGateApps');
  // the service re-checks the project's commits not pushed right after a local merge
  if (ev.type === 'worktree.merged' || ev.type === 'workflow.finished') setTimeout(refreshUnpushed, 1500);
  scheduleRender();
}

// A gate asked: inside its run (the Run screen's gate card, the run chats) it asks there; elsewhere a
// badge, a toast and the pending approvals list say it waits: nothing covers the screen
function showGateToast(v, ev) {
  const shown = state.view === 'run' && state.runId === ev.run_id;
  if (shown || window.duoShowsRun?.(ev.run_id) || window.arenaShowsRun?.(ev.run_id)) return;
  // the gate's "What happened" line (#213)
  showToast(t('app.approval_waiting_run', { run: Actions.call('runLabel', v.run) }), t('app.gate_toast_click_to_open', { what: ev.shape?.what || ev.brief?.headline || t('app.step_id', { step: ev.step_id }) }), ev.run_id, ev);
}

// Runs picked up mid-way (a reload, a window opened while runs are in progress) and past runs
// opened from disk: their steps, sessions, orchestrator log, trail and gates so far are replayed
// from the recorded events through reduceEvent, the reducer of live events, without their side
// effects; the live events that come in while the file is read wait in `hydrating` and follow in
// order. Every event has a `seq`: the view keeps the last one applied (lastSeq), so a live event
// already replayed is ignored. The replay reduces without rendering and renders once at the end;
// the streamed CLI output comes compacted (runs:events `activity`: tool calls and thinking, what
// Details shows of a turn).
async function hydrateRun(runId) {
  if (hydrating.has(runId)) return;
  hydrating.set(runId, []);
  let recorded = [];
  try { recorded = (await api.runEvents?.(runId, { activity: true })) || []; } catch { /* the live events only */ }
  const live = hydrating.get(runId);
  hydrating.delete(runId);
  const v = state.runs.get(runId);
  if (!v) return;
  const replay = RunProgress.hydrationEvents(recorded, live);
  if (replay.length > live.length) {
    const { run, past } = v;
    Object.assign(v, newRunView());
    v.run = run; // runs:active details until workflow.started is replayed
    v.past = past;
  }
  // Older records identify the run only on workflow.started.
  for (const ev of replay) reduceEvent(ev.run_id ? ev : { ...ev, run_id: runId }, false);
  // a past run still "running" after its events: in progress in the engine after all (followed
  // from now on), alive in another app window or a terminal (its row's runningElsewhere, #112, #209:
  // read-only here, still running), or it ended with the app (interrupted, no gate)
  if (v.past && v.run?.status === 'running') {
    let active = [];
    try { active = (await api.listActiveRuns?.()) || []; } catch { /* treated as not active */ }
    if (active.some((a) => a.runId === runId)) { v.past = false; loadActiveRuns(); } else if (!(v.run.runningElsewhere = await runningElsewhere(runId))) { v.run.status = 'interrupted'; v.approvals.clear(); }
  }
  // the gates it still waits at say so, as when they were asked (the badge and gate card read v.approvals)
  const shown = (state.view === 'run' && state.runId === runId) || window.duoShowsRun?.(runId) || window.arenaShowsRun?.(runId);
  if (!v.past && !shown) {
    for (const g of v.approvals.values()) showToast(t('app.approval_waiting_run', { run: Actions.call('runLabel', v.run) }), t('app.step_step_id_click_to_open', { step_id: agentLabel(g.step_id, runStepNames(v.run)) }), runId, g);
  }
  Actions.call('renderRunListsSoon');
  scheduleRender();
}

// The { pid, host } of another live process that runs this run (its run row's runningElsewhere, as the
// run chat reads it), null when none or when the run list cannot be read (the run reads as interrupted).
async function runningElsewhere(runId) {
  try {
    const [row] = (await api.listRuns?.({ ids: [runId] }))?.runs || [];
    return (row?.status === 'running' && row.runningElsewhere) || null;
  } catch { return null; }
}

// Workflow, project and issue of a run, from workflow.started or from runs:active.
function runInfo(x) {
  const inputs = x.inputs || {};
  const project = state.projects.find((p) => p.id === (x.project_id || x.projectId)) || state.projects.find((p) => Object.values(inputs).includes(p.folder));
  return {
    id: x.run_id || x.runId, startedAt: Date.parse(x.ts || x.startedAt) || Date.now(), mock: !!x.mock, workflow: x.workflow,
    document: !!x.document, // #741: a document run (write-doc), on hold without an attention badge
    // #785: started by Night watch (its trigger recorded in workflow.started): a failure is a quiet note
    ...(x.retrospective_trigger || x.automaticRetrospective ? { automaticRetrospective: true } : {}),
    version: x.version, inputs, issues: Actions.call('issuesOfRun', x), project: project?.name || null, projectId: project?.id || null,
    // agent key → name: the YAML's display (#245), the Agents menu's own names winning
    agentNames: x.display?.agents || x.agent_names ? { ...x.display?.agents, ...x.agent_names } : null,
    // step id → name as recorded (#245); runStepNames(run) names them in the interface language (#41)
    stepNames: x.display?.steps || null,
    chain: ChainModel.runChain(x), // its chain (#134)
    // `type: workflow` steps (#174): the run that started this one, the runs this one started
    parentRun: x.parent_run || x.parentRun || null, childRuns: [...(x.childRuns || [])],
    // the run a roadmap Retry replaced (#112), when the source carries it (#199, RunAttempts)
    retryOf: x.retryOf || x.retry_of || null,
    // #789: the run this one resumes (workflow.started resumed_from): RunAttempts folds it under this one
    resumedFrom: x.resumed_from?.run_id || x.resumedFrom || null,
    breaking: !!x.breaking, // a breaking change (#288): the run title's badge
    contract: x.contract || null, // a Refactor run's move or change kind (#495): the run title's badge
  };
}

// "Accept and save to issue #n" was chosen at a gate (#125): when the run ends with success, the Save to
// issue preview opens (views/duo/); the issue changes only once the owner confirms it there. Cancelling
// keeps the document accepted and Save to issue available later (Write & Review chat, Run Details).
function openSaveAfterAccept(v) {
  v.saveToIssue = false;
  const issue = v.run?.issues?.[0];
  if (!issue) return;
  if (v.run.status !== 'success') {
    showToast(t('app.not_saved_to_issue_number', { number: issue.number }), t('app.the_run_ended_status_the_document', { status: v.run.status }), v.run.id);
    return;
  }
  if (typeof window.openDuoSaveToIssue !== 'function') return;
  // the service lets the run go just after its last event: the preview reads it as a finished run
  setTimeout(() => window.openDuoSaveToIssue({ runId: v.run.id, issue, mock: v.run.mock, docSkill: v.run.inputs?.document_skill || '' }), 500);
}

// An agent's readable name (display-name.js); the slug stays in tooltips. A step's too (#245), with
// the run's stepNames.
const agentLabel = (slug, names) => (window.displayName ? displayName(slug, names) : String(slug || ''));
// A run's step names in the interface language, read at each draw (#41: workflow-inputs.js runStepNames).
function runStepNames(run) { return window.WorkflowInputs?.runStepNames ? WorkflowInputs.runStepNames(run, state.workflows) : run?.stepNames || null; }

// Finished runs that are not shown are forgotten (their chat and files keep everything).
function pruneRuns() {
  for (const [id, v] of state.runs) {
    if (state.runs.size <= 8) return;
    if (id !== state.runId && v.run?.status !== 'running') state.runs.delete(id);
  }
}

// The supervisor's decision on a step: the orchestrator's line; returns its toast's effect (shown while live).
function onSupervisorDecision(v, ev) {
  const target = ev.action === 'goto' && ev.goto ? ` ${ev.goto}` : '';
  // #71: it answered the gate itself, so nobody was asked
  const what = ev.kind === 'escalation' && ev.action === 'route' ? t('app.supervisor_answered_gate', { step: ev.step_id, answer: ev.route }) : `supervisor → ${ev.action}${target}`;
  orch(ev, `◆ ${what}${ev.cause_class ? ` [${ev.cause_class}]` : ''} — ${ev.explanation || ''}${ev.note ? ` (${ev.note})` : ''}`, 'supervisor');
  const params = { step: ev.step_id, run: Actions.call('runLabel', v.run), action: SUP_ACTIONS[ev.action] || ev.action };
  return { toast: [liveRuns().length > 1 ? t('app.supervisor_on_step_of_run', params) : t('app.supervisor_on_step', params), ev.explanation, ev.run_id] };
}

// #368: run.pausing / run.pause_cancelled → the run's pause (the Run screen's pause line) and the orchestrator's line.
function onPauseEvent(v, ev) {
  const pausing = ev.type === 'run.pausing';
  if (v.run) v.run.pause = pausing ? { state: 'pausing', step: ev.step_id, agents: ev.agents, command: ev.command, at: ev.ts } : null;
  orch(ev, pausing ? `pausing after the current turn${ev.step_id ? ` (${ev.step_id})` : ''}` : 'pause cancelled: the run goes on', 'transition');
}

// #368: where a paused run stopped and whose turn is next (its Resume continues there); null for any other end.
const finishedPause = (ev) => (ev.status === 'paused' && ev.paused ? { state: 'paused', ...ev.paused } : null);

// A live engine event (window.api): its run's view (reduceEvent), then its side effects.
function onEvent(ev) {
  // #794: a live merge may have changed a repository workflow, whether or not its run is known here yet
  // (a run being hydrated holds its events back: no effects for them)
  if (ev.type === 'worktree.merged') setTimeout(refreshWorkflowsAcceptance, 1500);
  const applied = reduceEvent(ev, true);
  if (applied) runEventEffects(applied.v, ev, applied.effects);
}

// a run starting or ending reloads the lists' loaded pages (throttled); the rest updates the run's own row (#200)
const PROJECT_REFRESH_EVENTS = new Set(['workflow.started', 'workflow.finished']);
const RUN_ROW_EVENTS = new Set(['session.closed', 'session.opened', 'session.status', 'step.finished', 'step.started', 'workflow.finished']);

function orch(ev, text, level = '') {
  viewOf(ev).orchLog.push({ ts: ev.ts, text, level });
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------
let rafPending = false;
function scheduleRender() {
  if (rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => { rafPending = false; render(); });
}

function render() {
  renderHeader();
  if (state.view === 'run') window.renderRunScreen?.();
}

function renderTicking() {
  if (liveRuns().length) renderHeader();
  if (state.run?.status === 'running' && state.view === 'run') {
    window.renderSessions?.();
    if (state.tab === 'summary') window.RunOverview?.tick(state.run);
    if (state.tab === 'activity') window.RunActivity?.tick();
  }
}

function totals(sessions = state.sessions) {
  // #72, #117; #143: `figure` (input + output, cache apart) and `byModel` for the cost in tokens
  const { usd: cost, approx, unknown, partial, tokens: figure, byModel } = SessionCost.runCost([...sessions.values()], state.usage?.prices);
  const t = { input: 0, output: 0, cache_read: 0, cache_write: 0, reasoning: 0, cost, approx, unknown, partial, figure, byModel };
  sessions.forEach((s) => {
    for (const k of ['input', 'output', 'cache_read', 'cache_write', 'reasoning']) t[k] += s.tokens?.[k] || 0;
  });
  return t;
}

// #412: the bar no longer shows a run (its status, KPIs, Stop live on the Run screen): the sidebar's
// runs, the Start drawer's button and the dashboard
function renderHeader() {
  Actions.call('renderNavRuns');
  const blocked = Actions.call('oneRunAtATime');
  Actions.call('setStartDisabled', blocked || !state.wf || !!state.wf.error);
  $('#btn-start').textContent = blocked ? t('app.a_workflow_is_already_running') : state.pipeline ? t('app.start_pipeline') : t('app.start_workflow');
  if (state.view === 'dashboard') Actions.call('renderHome');
}

// Where a click on a toast leads (toast.js showToast): runId, the run it is about; gate, an
// approval.requested event still waiting, opened inside its run (its chat, or the Run screen's gate card).
Actions.register('openToastTarget', ({ runId, gate }) => {
  if (gate && state.runs.get(gate.run_id)?.approvals.has(gate.approval_id)) return openGateOf(gate.run_id);
  if (runId && state.runs.has(runId)) selectRun(runId);
  else if (state.run) selectRun(state.run.id);
  return undefined;
});

// #208: the page itself never scrolls (each view scrolls inside); a clipped root still scrolls
// programmatically (scrollIntoView, focus), which shifted the whole app sideways: undo it at once.
window.addEventListener('scroll', () => { if (window.scrollX || window.scrollY) window.scrollTo(0, 0); });
// #466: a file or a link dropped outside a drop zone never navigates the window to it (the zones
// handle their own); text dragged into a text box still drops there
const navigatingDrop = (e) => [...(e.dataTransfer?.types || [])].some((t) => t === 'Files' || t === 'text/uri-list');
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => { if (navigatingDrop(e)) e.preventDefault(); });

// The screens of views/ load after this script and register their markup as they load; the page may
// yield between scripts (an IPC reply can run then), so init starts once every screen is in place.
// #657: a start that failed half way still lets the menu open its screens, as they can.
const start = () => init().catch((err) => console.error('the start failed', err)).finally(() => window.ViewRegistry.ready());
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
else start();
