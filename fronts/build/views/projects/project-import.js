/* global api, errMsg, esc, loadCliStatus, showToast, state, t */
// @ts-check
// #606, #607: the project import (craftorio-docs assets/issues/project-import/: mockup.html, layout.md), the one way a
// project enters Craftorio: choosing it, the reading while the person waits (the Oracle along, #599's facts as they are
// read), "What I understood", every question (#720), the end and the project active. window.ProjectImport = { close(), isOpen(),
// open({ projectId?, questions?, tools? }), projectId() } (#773 tools: at the list of what is missing, the end when the
// saved screen has none; import-install-deps and import-recheck-tools act there); the action openProjectWizard (actions.js) opens it for the kit (the header's project
// menu, Home, the Start panel, the Setup's last step); projects.js for New project, a card's Continue and its questions.
// - #project-import (data-testid="project-import"): a <section> named by its one h1 (#project-import-title) that takes
//   the whole window under the title bar, not a dialog (no role="dialog", no aria-modal); data-screen = choose | folder
//   | reading | understood | a question's id | tests_where | summary, one thing at a time. Escape never discards it;
//   import-back goes one screen back (from the reading: a new choice, the started import stays in the progress tray);
//   import-later closes it while the onboarding goes on (the tray, project-import-tray.js, hidden while the import is open).
// - choose: GitHub first (api.onboardingAccounts, then api.onboardingRepos of each signed-in account), the filter, any
//   git address, a folder, a new empty project (api.createOnboarding, its folder name taken: project-import-new-folder.js);
//   api.startOnboarding({ name, repo }) answers: refused (no projectId) → import-error here, the address kept; a
//   finished project of that repository → "already a project"; else the reading. #777: a folder's path typed as the
//   address opens the folder screen with it; text that is neither says so (import-error, not-an-address); "already a
//   project" goes when the address or the path changes; the folder path is read once the focus left it (Tab moves on).
// - reading → understood: the engine's state (api.onOnboardingChanged); the fork offer and the push warning call FORK_CALLS.
// - That's right (import-confirm) → the questions the rules ask of this project, in order (project-import-answers.js asked(),
//   project-import-questions.js), each waiting only for what it needs; then the end (project-import-summary.js, #720: no
//   review, only the questions left unanswered); one of those opens that question and comes back to it (cur.returnTo). Activate saves the settings and makes
//   the project active, then opens its page with the Next steps card; a refusal stays here with its reason.
// - An event of the engine never redraws a question or the end: what the person marked or typed stays.
// - Leaving and coming back: the screen and the picks (picks(): answers, corrections, commands, docs, kind, types, the
//   questions seen…) are saved with the project at each change (api.saveOnboardingWizard, once the project exists);
//   #721: a save that does not reach the engine shows import-save-lost (not saved, import-save-again; sent again at the
//   next change and when the engine is back, api.onReconnect), and Activate without the engine says so
//   (project_import.activate_lost): never "your answers are saved", never a raw "Failed to fetch";
//   open({ projectId }) reads api.onboardingStatus(projectId).wizard and goes on from there (OnboardingModel.IMPORT_STEPS; a
//   question opened from the end is saved as the end). An import left half done in the dialog before this one (its steps repository
//   with picks | analysis | review) goes on at "What I understood", with the picks it had; 'repository' with no picks is
//   where the engine starts every onboarding: the reading.
// - A project of today (no onboarding on its record, or one finished in the old dialog: open({ projectId, questions: true })) goes through the questions once, filled in with its settings
//   (project-import-answers.js fromProject), and stays active all along (the engine's keepActive).
// - The name shown (shownName()) is the repository's own ("loja-web") while the project has the name read from its
//   address ("Loja Web", the record's, #739), else the name the person typed.
// - No AI CLI ready on this computer (loadCliStatus, SetupModel.noAgentReady) is said as a failed AI job is (import-no-ai).
// - Focus: a new screen moves it to its h1 (tabindex="-1"); a redraw of the same screen puts it back on the control
//   that had it; closing gives it back to what opened the import.
// The markup: project-import-screens.js (the first four screens), project-import-summary.js; the rest of the modules:
// project-import-costs.js, -diagrams.js, -docs.js, -folder.js, -repos.js, -terminal.js, -workflows.js.
// Uses app.js globals (api, errMsg, showToast, state, t), start-drawer.js's loadCliStatus, window.OnboardingModel,
// window.Platforms and window.SetupModel.

(function () {
  // #738 the fork offer's two choices; #79 #198 the push warning's
  /** @type {Record<string, string>} */
  const FORK_CALLS = { 'fork-create': 'forkOnboarding', 'push-fix': 'setupGitOnboarding', 'push-switch-ssh': 'switchToSshOnboarding', 'work-locally': 'workLocallyOnboarding' };
  // the picks saved with the project as they are, and what each is while nothing was picked
  // (#778 spentUsd: what the Oracle's answers cost so far)
  const PICKS = ['answers', 'commands', 'corrections', 'defaultWorkflow', 'docs', 'idea', 'kind', 'spentUsd', 'today', 'types', 'viaFolder', 'workModel'];

  let root = null;
  /** @type {any} */
  let opener = null; // what had the focus when the import opened
  let shown = null; // the screen drawn last: a new one moves the focus to its title
  /** @type {any} the open import's state; null when closed */
  let cur = null;
  /** @type {any} */
  let parts = null;
  const sent = new Map(); // projectId → the last step and picks saved (JSON)
  const M = () => window.OnboardingModel;
  const saved = () => M().IMPORT_STEPS; // the import's own steps, saved with the project
  // the engine starts every onboarding at 'repository' with no picks, which is a new import's start, not that dialog's step
  const classic = (/** @type {any} */ w) => M().CLASSIC_STEPS.includes(w?.step) && !(w.step === 'repository' && !Object.keys(w.picks || {}).length);
  const platformById = (/** @type {string} */ id) => window.Platforms?.findPlatform?.(id) || null;
  const repoUrl = (/** @type {string} */ name) => `https://${platformById(cur.provider)?.host || ''}/${name}`;

  // the import's modules load after this file (the page's order): made at the first opening
  function setup() {
    if (parts) return parts;
    const repos = window.ProjectImportRepos({ pickedProvider: () => cur.provider, platformById, repoUrl });
    const folder = window.ProjectImportFolder({ cur: () => cur, render: () => render() });
    const newFolder = window.ProjectImportNewFolder({ cur: () => cur });
    const terminal = window.ProjectImportTerminal({ cur: () => cur, jobOf: (/** @type {string} */ id) => cur?.onboarding?.jobs?.[id] || {}, jobs: M().ONBOARDING_JOBS, renderSoon: () => render() });
    /** @type {any} made below: the screens ask it the platform's name only once drawing */
    let answers = null;
    const screens = window.ProjectImportScreens({ canNext: () => canNext(), cur: () => cur, folder, nameTaken: () => nameTaken(), newFolder, platformName: () => answers.platformName(), repos, shownName: () => shownName(), stepsLeft: () => stepsLeft(), terminal });
    answers = window.ProjectImportAnswers({ cur: () => cur, factsOf: screens.factsOf, project });
    const questions = window.ProjectImportQuestions({ answers, cur: () => cur, goOn: (/** @type {string} */ id) => goOn(id), internalFacts: screens.internalFacts, redraw: () => render(), repos, said: screens.said });
    const costs = window.ProjectImportCosts({ cur: () => cur, renderSoon: () => paintCost() });
    const docs = window.ProjectImportDocs({ cur: () => cur, project });
    const workflows = window.ProjectImportWorkflows({ cur: () => cur, project });
    const summary = window.ProjectImportSummary({ answers, costs, cur: () => cur, docs, screens, icon: (/** @type {string} */ name) => window.Icons.icon(name), picks, project, title: screens.title, workflows });
    parts = { answers, costs, folder, newFolder, questions, repos, screens, summary, terminal };
    return parts;
  }

  // the project's record, as the list last said it
  const project = () => cur?.project || (state?.projects || []).find((/** @type {any} */ p) => p.id === cur?.projectId) || null;
  const isOpen = () => !!cur && !!root && !root.hidden;

  function fresh() {
    return {
      screen: 'choose', mode: null, provider: window.Platforms.DEFAULT_PLATFORM, accounts: undefined, repos: {},
      filter: '', url: '', submitted: '', model: { name: '', source: 'import', repository: '' }, nameTyped: false,
      projectId: null, onboarding: null, error: null, exists: null, busy: false, loading: false, folderPath: '', folderState: null,
      corrections: {}, correcting: null, repoWorkflows: undefined, takenRepos: new Set(), taken: [], terminalOpen: false, noAgent: false,
      // #721: saveLost, the picks a save could not send (the engine was not reached): import-save-lost says so
      saveLost: null,
      // the questions and the end (#607, #720); #721: activateLost, Activate did not reach the engine
      activateError: null, activateLost: false, answers: {}, commands: {}, docs: null, docsOther: false, draft: null, estimate: undefined, filling: false,
      hints: null, idea: '', kind: null, manifest: null, notes: {}, profileEstimate: undefined, project: null,
      reads: null, readsDone: false, returnTo: null, seen: new Set(), spentUsd: 0, today: false, types: {}, viaFolder: false, workModel: null, workspaceProjects: [],
    };
  }

  // ---- what can go on -------------------------------------------------------------------------------------------

  // a new project's name: its folder holds a clone (or the engine refused it), or a project already has it
  const nameTaken = () => parts.newFolder.taken() || (!!cur.model.name.trim() && (cur.taken || []).includes(M().slugify(cur.model.name)));

  function shownName() {
    const { name, repository } = cur.model;
    return repository && name === M().displayNameFromUrl(repository) ? M().repoShortName(repository) : name;
  }

  function canContinue() {
    if (!cur || cur.busy || !cur.model.name.trim()) return false;
    if (cur.mode === 'new') return !nameTaken();
    return !!cur.folderPath.trim() && !['unknown', 'reading'].includes(parts.folder.state()) && !parts.folder.blocks();
  }
  // the reading goes on once the clone is there (a fork offer waits for the person's choice)
  const canNext = () => !!cur?.projectId && M().CLONED.includes(cur.onboarding?.status) && !M().forkPending(cur.onboarding);

  // ---- drawing ----------------------------------------------------------------------------------------------------

  // the focused control, to find it again once the screen is drawn anew: its id, else its test id and the key or
  // repository that tells it from its siblings
  function focusedMark() {
    const el = /** @type {HTMLElement | null} */ (document.activeElement);
    if (!el || el === root || !root.contains?.(el)) return null;
    return { id: el.id || '', testid: el.dataset?.testid || '', key: el.dataset?.key || el.dataset?.repo || '' };
  }

  /** @param {{ id: string, testid: string, key: string } | null} mark */
  function refocus(mark) {
    if (!mark) return;
    try {
      const same = (/** @type {any} */ el) => (el.dataset?.key || el.dataset?.repo || '') === mark.key;
      const el = mark.id ? document.getElementById(mark.id)
        : mark.testid ? [...root.querySelectorAll(`[data-testid="${mark.testid}"]`)].find(same) : null;
      el?.focus?.();
    } catch { /* a control gone with the new screen */ }
  }

  // the end and a question's screen: the Oracle of a screen drawn again keeps its conversation
  function render() {
    if (!cur || !root) return;
    const { questions, screens, summary, terminal } = parts;
    const asking = questions.has(cur.screen);
    const last = cur.screen === 'summary';
    const ready = !asking || questions.ready(cur.screen);
    const name = ready ? cur.screen : `${cur.screen}:waiting`;
    const moved = shown !== name;
    const mark = moved ? null : focusedMark();
    const oracle = last && questions.mounted() === 'oracle:summary' ? document.getElementById('import-question') : null;
    shown = name;
    if (!asking && !oracle) questions.unmount();
    root.setAttribute('data-screen', cur.screen);
    const body = asking ? screens.question(ready) : last ? summary.html() : screens[cur.screen]();
    root.innerHTML = `${screens.header()}${lostBlock()}<div class="pi-body${asking || last ? ' pi-asking' : ''}">${body}</div>`;
    paintSlots();
    if (asking && ready) questions.mount(document.getElementById('import-question'), cur.screen, { keep: !moved });
    if (last) {
      const slot = document.getElementById('import-question');
      if (oracle && slot) slot.replaceWith(oracle);
      else questions.oracle(slot, 'summary', { pending: summary.pending() });
    }
    // a new screen: the focus on its title (a screen reader says where the person is); else back where it was
    if (moved) focus('project-import-title');
    else refocus(mark);
    save();
    terminal.scroll();
  }

  // the estimates arrive after the end is drawn: only their own part changes
  function paintCost() {
    const slot = cur?.screen === 'summary' ? document.getElementById('import-cost') : null;
    if (slot) slot.innerHTML = parts.costs.html();
  }

  // the steps the person counts: from "What I understood" (a project of today: the first question) to the end
  function stepsLeft() {
    if (!cur.readsDone || ['choose', 'folder', 'reading'].includes(cur.screen)) return null;
    const path = [...(cur.today ? [] : ['understood']), ...order(), 'summary'];
    const at = cur.returnTo ? -1 : path.indexOf(cur.screen);
    return { at: at < 0 ? path.length - 1 : at, total: path.length };
  }

  // the parts typing changes, written in place (the caret stays): the repository list, the name's note, the actions
  function paintSlots() {
    if (!cur || !root) return;
    const html = String(root.innerHTML || '');
    const slot = (/** @type {string} */ id, /** @type {() => string} */ fill) => {
      if (!html.includes(`id="${id}"`)) return;
      const el = document.getElementById(id);
      if (el) el.innerHTML = fill();
    };
    slot('import-repo-slot', parts.screens.repoList);
    slot('import-name-note', parts.screens.nameNote);
    slot('import-actions', () => parts.screens.actions(canContinue()));
  }

  const focus = (/** @type {string} */ id) => document.getElementById(id)?.focus?.();

  // ---- saving and coming back ---------------------------------------------------------------------------------------

  // only what was picked: an empty one is left out
  function picks() {
    /** @type {Record<string, any>} */
    const out = { corrections: {}, name: cur.model.name, repository: cur.model.repository, source: cur.model.source };
    for (const key of PICKS) {
      const v = cur[key];
      if (v && (typeof v !== 'object' || Object.keys(v).length)) out[key] = typeof v === 'object' ? { ...v } : v;
    }
    // #720: the questions seen, so the end lists only what was left unanswered after coming back
    if (cur.seen.size) out.seen = [...cur.seen];
    return out;
  }

  // a question opened from the end is that screen's
  const snapshot = () => ({ step: cur.returnTo || cur.screen, picks: picks() });
  const markSaved = () => sent.set(cur.projectId, JSON.stringify(snapshot()));

  // #721: whether an error is the engine not reached (the connection lost, a fetch that never got an answer), not a refusal
  let engineUp = true;
  window.api?.onConnectionChange?.((/** @type {any} */ up) => { engineUp = up !== false; });
  const engineLost = (/** @type {any} */ e) => !engineUp || /failed to fetch|networkerror|load failed|network request failed/i.test(String(e?.message || e));
  // an error as the import says it: the engine not reached in the interface language, never a raw "Failed to fetch"
  const reasonOf = (/** @type {any} */ e) => (engineLost(e) ? t('project_import.engine_lost_reason') : errMsg(e));

  // #721: true while the import draws that a save was lost: that redraw does not send it again (it would loop while
  // the engine is down); the next change, an engine event, Save again or the engine back do
  let sayingLost = false;
  function save() {
    if (sayingLost || !cur?.projectId || cur.loading || !saved().includes(cur.returnTo || cur.screen)) return;
    const snap = snapshot();
    const key = JSON.stringify(snap);
    if (sent.get(cur.projectId) === key) return;
    sent.set(cur.projectId, key);
    const projectId = cur.projectId;
    const mine = cur;
    // a failed save never stops the import: the next change sends it again; #721: and the import says it was not saved
    Promise.resolve().then(() => api.saveOnboardingWizard({ projectId, ...snap })).then(() => {
      if (cur !== mine || !mine.saveLost) return;
      mine.saveLost = null;
      render();
    }, () => {
      if (sent.get(projectId) === key) sent.delete(projectId);
      if (cur !== mine) return;
      const shown = !!mine.saveLost;
      mine.saveLost = key;
      if (shown) return; // already said
      sayingLost = true;
      try { render(); } finally { sayingLost = false; }
    });
  }

  // #721: import-save-lost: the last change did not reach the engine, so it is not saved (never "your answers are saved")
  function lostBlock() {
    if (!cur?.saveLost) return '';
    return `<div class="pi-note error pi-save-lost" data-testid="import-save-lost" role="alert">
        <strong>${esc(t('project_import.save_lost'))}</strong>
        <p>${esc(t('project_import.save_lost_line'))}</p>
        <div class="pi-actions-row"><button type="button" class="btn" data-act="save-again" data-testid="import-save-again">${esc(t('project_import.save_again'))}</button></div>
      </div>`;
  }

  /** the saved screen and picks onto the import @param {any} wizard */
  function apply(wizard) {
    const p = wizard?.picks && typeof wizard.picks === 'object' ? wizard.picks : {};
    for (const key of PICKS) if (p[key]) cur[key] = typeof p[key] === 'object' ? { ...p[key] } : p[key];
    if (Array.isArray(p.seen)) cur.seen = new Set(p.seen.filter((/** @type {any} */ id) => typeof id === 'string'));
    const before = classic(wizard);
    if (before) cur.answers = parts.answers.fromClassic(p);
    if (typeof p.name === 'string' && p.name) { cur.model.name = p.name; cur.nameTyped = true; }
    if (typeof p.repository === 'string' && p.repository) cur.model.repository = p.repository;
    if (p.source === 'new' || p.source === 'import') cur.model.source = p.source;
    // no step of its own saved: a new project has nothing to read (what it is goes on at once), an import reads
    const own = saved().includes(wizard?.step);
    const read = cur.model.source === 'new' || (before && canNext());
    cur.screen = own ? wizard.step : read ? 'understood' : 'reading';
    // only what the engine gave back counts as saved: a first screen is still to send (with the source it came from)
    if (own) markSaved();
    else sent.delete(cur.projectId);
  }

  // #773: the screens that show what is missing (screens.notReady)
  const LISTS_TOOLS = ['reading', 'understood', 'summary'];
  // #773: opened from the tray's "Tools missing": a screen with the list of what is missing, scrolled to it
  function showTools() {
    if (cur.onboarding?.status !== 'blocked') return;
    if (!LISTS_TOOLS.includes(cur.screen)) go('summary');
    root.querySelector('[data-testid="import-missing-tools"]')?.scrollIntoView?.({ block: 'center' });
  }

  /**
   * @param {string} projectId
   * @param {boolean} today a project from before the import's questions
   * @param {boolean} [tools] opened from the tray's "Tools missing" (issue 773): shows the list of what is missing
   */
  async function resume(projectId, today, tools = false) {
    const mine = cur;
    cur.projectId = projectId;
    cur.loading = true;
    cur.screen = 'reading';
    render();
    const record = (state?.projects || []).find((/** @type {any} */ p) => p.id === projectId) || null;
    let status = null;
    try {
      status = today ? await api.saveOnboardingWizard({ projectId, step: 'changes', picks: { today: true } }) : await api.onboardingStatus(projectId);
    } catch (e) { showToast(t('onboarding.action_failed'), reasonOf(e)); }
    if (cur !== mine) return;
    if (today && !status) { close(); return; } // nothing was started: the project stays as it is
    cur.loading = false;
    if (status && typeof status === 'object') cur.onboarding = { ...status, projectId };
    if (!cur.model.repository) cur.model.repository = record?.repo || '';
    apply(today ? { step: 'changes', picks: { today: true } } : status?.wizard);
    if (!cur.model.name) cur.model.name = record?.name || '';
    if (!status) markSaved(); // not read: the default screen never overwrites what the engine keeps
    window.ProjectImportTray.name(projectId, shownName() || projectId);
    const fill = cur.today && !Object.keys(cur.answers).length;
    cur.filling = fill;
    afterScreen();
    if (tools) showTools();
    if (!fill) return;
    // a project of today: the questions filled in with what it has
    await loadReads();
    if (cur !== mine) return;
    cur.answers = parts.answers.fromProject(project(), cur.hints);
    cur.filling = false;
    cur.screen = parts.answers.asked()[0];
    afterScreen();
  }

  // ---- the engine -------------------------------------------------------------------------------------------------

  /** the engine's state: the open import's project only @param {any} s */
  function remember(s) {
    if (!cur || !s?.projectId || s.projectId !== cur.projectId || cur.loading) return;
    cur.onboarding = s;
    if (cur.correcting) return; // the line being corrected keeps its caret: Done or Cancel draws what came
    // nor what the person marked, typed or asked on a question or on the end
    if (cur.screen === 'summary' || parts.questions.mounted() === cur.screen) return;
    if (cur.screen === 'understood') loadRepoWorkflows();
    render();
    parts.terminal.follow();
  }

  // a channel's answer is the engine's new state; a refusal says why in a toast
  async function call(/** @type {() => any} */ fn) {
    cur.busy = true;
    render();
    try { remember(await fn()); } catch (e) { showToast(t('onboarding.action_failed'), reasonOf(e)); } finally { if (cur) { cur.busy = false; render(); } }
  }

  // gh / glab's sign-in, then each signed-in account's repositories 
  async function loadAccounts() {
    const mine = cur;
    const accounts = await Promise.resolve().then(() => api.onboardingAccounts()).catch(() => null);
    if (cur !== mine || !Array.isArray(accounts)) return;
    cur.accounts = accounts;
    paintSlots();
    await Promise.all(accounts.filter((a) => a.signedIn).map(async (a) => {
      const list = await Promise.resolve().then(() => api.onboardingRepos(a.provider)).catch(() => null);
      if (cur !== mine) return;
      cur.repos[a.provider] = Array.isArray(list) ? list : [];
      paintSlots();
    }));
  }

  // the AI CLIs of this computer: none ready is said on the screens (not read: nothing is said)
  async function loadAgents() {
    const mine = cur;
    const tools = await loadCliStatus();
    if (cur !== mine || !window.SetupModel?.noAgentReady(tools)) return;
    cur.noAgent = true;
    if (['reading', 'understood'].includes(cur.screen) && !cur.correcting) render();
  }

  // the projects already in Craftorio: their repositories (listed as taken) and folders (a new project's name taken)
  async function loadProjects() {
    const mine = cur;
    const list = await Promise.resolve().then(() => api.listProjects()).catch(() => null);
    if (cur !== mine || !Array.isArray(list)) return;
    parts.newFolder.remember(list);
    cur.takenRepos = new Set(list.map((p) => window.Platforms?.parseRepoUrl?.(p.repo)).filter(Boolean).map((/** @type {any} */ r) => `${r.host}/${r.path}`.toLowerCase()));
    paintSlots();
  }

  // #142: the repository's own workflows (the understood screen's workflows line)
  function loadRepoWorkflows() {
    const mine = cur;
    const projectId = cur.projectId;
    if (!projectId || cur.repoWorkflows !== undefined || typeof api.listWorkflows !== 'function') return;
    cur.repoWorkflows = null;
    Promise.resolve().then(() => api.listWorkflows({ projectId, repositoryOnly: true })).catch(() => [])
      .then((list) => { if (cur !== mine) return; cur.repoWorkflows = Array.isArray(list) ? list : []; if (!cur.correcting) render(); });
  }

  // what the questions need besides the readings, read once the clone is there: the record, the input hints (the branches,
  // the commands, the languages, the kind) and the repository's manifest
  function loadReads() {
    const mine = cur;
    const projectId = cur.projectId;
    if (!projectId) return Promise.resolve();
    const get = (/** @type {() => any} */ fn) => Promise.resolve().then(fn).catch(() => null);
    cur.reads ||= (async () => {
      const list = await get(() => api.listProjects());
      const all = Array.isArray(list) ? list : state?.projects || [];
      const record = all.find((/** @type {any} */ p) => p.id === projectId) || null;
      const target = record?.folder ? { folder: record.folder } : mine.model.repository ? { url: mine.model.repository } : null;
      const [hints, manifest] = await Promise.all([get(() => api.projectInputHints(projectId)), target ? get(() => api.projectManifest(target)) : null]);
      Object.assign(mine, { hints, manifest, project: record, readsDone: true, workspaceProjects: all });
      if (cur === mine && !cur.correcting && !cur.loading) render();
    })();
    return cur.reads;
  }

  function afterScreen() {
    const { costs, questions, terminal } = parts;
    if (cur.screen === 'understood' || cur.screen === 'summary' || questions.has(cur.screen)) { loadRepoWorkflows(); loadReads(); }
    if (cur.screen === 'summary') costs.readEstimates();
    render();
    terminal.follow();
  }

  function go(/** @type {string} */ screen) {
    Object.assign(cur, { activateError: null, correcting: null, docsOther: false, draft: null, screen });
    afterScreen();
  }

  // every question's screen in order (tests_where included)
  const order = () => /** @type {string[]} */ (parts.answers.order());

  // the answer of the question `id` was given: the next one, else the end
  function goOn(/** @type {string} */ id) {
    if (cur.returnTo) { const to = cur.returnTo; cur.returnTo = null; go(to); return; }
    const all = order();
    const at = all.indexOf(id);
    go((at >= 0 && all[at + 1]) || 'summary');
  }

  // ---- starting the import ----------------------------------------------------------------------------------------

  /** the engine's answer to a start or a create: refused, a project that exists, or the reading @param {any} answer @param {string} name */
  function started(answer, name) {
    if (answer?.status === 'failed' && !answer.projectId) { cur.error = answer; render(); return; }
    if (answer?.exists) { cur.exists = answer.projectId; render(); return; }
    if (!answer?.projectId) { cur.error = { code: 'failed' }; render(); return; }
    cur.projectId = answer.projectId;
    cur.onboarding = answer;
    cur.model.name = name;
    window.ProjectImportTray.name(answer.projectId, shownName());
    apply(answer.wizard);
    afterScreen();
  }

  /** @param {string} repo @param {string} name */
  async function begin(repo, name) {
    if (!repo || !name || cur.busy) return;
    const mine = cur;
    Object.assign(cur, { busy: true, error: null, exists: null, submitted: cur.url });
    cur.model = { ...cur.model, name, repository: repo };
    render();
    let answer;
    try { answer = await api.startOnboarding({ name, repo }); } catch (e) { answer = { status: 'failed', code: 'failed', reason: reasonOf(e) }; }
    if (cur !== mine) return;
    cur.busy = false;
    started(answer, name);
  }

  async function create() {
    if (!canContinue()) return;
    const mine = cur;
    const name = cur.model.name.trim();
    Object.assign(cur, { busy: true, error: null });
    render();
    try {
      const answer = await api.createOnboarding({ name, starts: 'readme', remote: null, answers: { ...M().CREATE_DEFAULTS } });
      if (cur !== mine) return;
      cur.busy = false;
      started(answer, name);
    } catch (e) {
      if (cur !== mine) return;
      cur.busy = false;
      if (!parts.newFolder.refused(errMsg(e))) cur.error = { code: 'failed', reason: reasonOf(e) };
      render();
      focus('import-name');
    }
  }

  // a folder typed (and left) or chosen: what it is, read by the engine (its file:// URL, project-import-folder.js fileUrl);
  // its name follows unless one was typed. #777: a warning of the path before ("already a project") goes with it
  function inspectFolder() {
    const path = cur.folderPath.trim();
    if (!path) return;
    const url = parts.folder.fileUrl(path);
    if (cur.folderState?.url === url || cur.folderState?.typed === url) return;
    cur.model = { ...cur.model, repository: url, source: 'import', name: cur.nameTyped ? cur.model.name : path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '' };
    cur.error = null;
    cur.exists = null;
    parts.folder.inspect(url);
    render();
  }

  // #777: a path typed where an address goes (`~/x`, `/home/x`, `C:\x`, `./x`) is a folder's
  const FOLDER_PATH = /^(~(?=$|[\\/])|\/|\.{1,2}[\\/]|[A-Za-z]:[\\/]|\\\\)/;
  const FILE_URL = /^file:\/\//i;

  // Continue on the typed address: a repository's address is imported; #777: a folder's path goes to the folder screen
  // with it, and anything else says it is neither (never nothing at all)
  async function urlContinue() {
    const text = String(cur.url || '').trim();
    if (!text || cur.busy) return;
    if (FOLDER_PATH.test(text)) {
      Object.assign(cur, { screen: 'folder', error: null, exists: null, viaFolder: true, folderPath: text });
      inspectFolder();
      focus('import-folder-path');
      return;
    }
    const repo = parts.repos.typedRepo(text);
    // a local repository's file:// address is an address too (isGitUrl names only the remote ones)
    if (!FILE_URL.test(repo) && !M().isGitUrl(repo)) {
      Object.assign(cur, { error: { code: 'not-an-address' }, exists: null, submitted: cur.url });
      render();
      return;
    }
    await begin(repo, M().displayNameFromUrl(repo));
  }

  // ---- the person's clicks -------------------------------------------------------------------------------------------

  // the screen before a question or the end: the question before it (tests_where included), else "What I understood"; a
  // project of today has none before its first question
  function backFrom(/** @type {string} */ screen) {
    if (cur.returnTo) { const to = cur.returnTo; cur.returnTo = null; go(to); return; }
    const all = order();
    const at = screen === 'summary' ? all.length : all.indexOf(screen);
    if (at > 0) go(all[at - 1]);
    else if (cur.today) close();
    else go('understood');
  }

  function back() {
    if (cur.screen === 'summary' || parts.questions.has(cur.screen)) { backFrom(cur.screen); return; }
    if (cur.screen === 'understood') { go('reading'); return; }
    if (cur.screen === 'reading') { // a new choice: the started import goes on in the progress tray
      const { accounts, noAgent, repos, takenRepos, taken, takenFolders, recordFolders, provider } = cur;
      cur = { ...fresh(), accounts, noAgent, repos, takenRepos, taken, takenFolders, recordFolders, provider };
      parts.terminal.stop();
      render();
      return;
    }
    if (cur.screen === 'folder' || cur.mode === 'new') {
      Object.assign(cur, { screen: 'choose', mode: null, error: null, exists: null, nameTyped: false, folderPath: '', folderState: null });
      cur.model = { name: '', source: 'import', repository: '' };
      render();
      return;
    }
    close();
  }

  function finishCorrection() {
    const key = cur.correcting?.key;
    if (!key) return;
    const text = String(cur.correcting.text || '').trim();
    if (text) cur.corrections = { ...cur.corrections, [key]: text };
    cur.correcting = null;
    render();
  }

  // That's right: the first question, once what the questions need of the project was read
  async function confirm() {
    if (!cur.projectId || cur.busy) return;
    const mine = cur;
    cur.busy = true;
    render();
    await loadReads();
    if (cur !== mine) return;
    cur.busy = false;
    if (cur.screen === 'understood') go(parts.answers.asked()[0] || 'summary');
  }

  async function activate() {
    if (!cur.projectId || cur.busy) return;
    const mine = cur;
    Object.assign(cur, { activateError: null, activateLost: false, busy: true });
    render();
    try {
      await parts.summary.activate();
    } catch (e) {
      // #721: the engine not reached: nothing was activated and the answers may not be saved, said so (no raw error)
      const lost = engineLost(e) || !!mine.saveLost;
      if (cur !== mine) { showToast(t(lost ? 'project_import.activate_lost' : 'project_import.activate_failed'), reasonOf(e)); return; }
      Object.assign(cur, { activateError: reasonOf(e), activateLost: lost, busy: false });
      render();
      /** @type {HTMLElement | null} */ (root.querySelector('[data-testid="import-activate"]'))?.focus?.();
      return;
    }
    sent.delete(mine.projectId);
    if (cur === mine) close();
    window.Actions.call('openProject', mine.projectId, { nextSteps: true });
    // #627: the Oracle offers the probe over the project's page; a new empty project has nothing to build or test
    if (mine.model.source !== 'new') window.Actions.call('offerProbe', mine.projectId);
  }

  // each data-act of the screens and what it does (btn is the clicked control)
  /** @type {Record<string, (btn: HTMLElement) => any>} */
  const ACTIONS = {
    back: () => back(),
    later: () => close(),
    provider: (btn) => { cur.provider = btn.dataset.provider; render(); },
    'pick-repo': async (btn) => { const repo = repoUrl(btn.dataset.repo || ''); if (btn.dataset.taken !== 'true') await begin(repo, M().displayNameFromUrl(repo)); },
    'url-continue': () => urlContinue(),
    'use-folder': () => { Object.assign(cur, { screen: 'folder', error: null, exists: null, viaFolder: true }); render(); focus('import-folder-path'); },
    'new-empty': () => { cur.mode = 'new'; cur.error = null; cur.model = { ...cur.model, source: 'new', name: '' }; render(); focus('import-name'); },
    'pick-folder': async () => { const path = await api.pickFolder(); if (path && cur) { cur.folderPath = String(path); inspectFolder(); } },
    continue: async () => { if (cur.mode === 'new') await create(); else if (canContinue()) await begin(cur.model.repository, cur.model.name.trim()); },
    'open-existing': (btn) => { const id = btn.dataset.project; close(); window.Actions?.call('openProject', id); },
    retry: async () => { if (cur.projectId) await call(() => api.retryOnboarding(cur.projectId)); },
    next: () => { if (canNext()) go('understood'); },
    correct: (btn) => { const key = btn.dataset.key || ''; cur.correcting = { key, text: cur.corrections[key] ?? '' }; render(); focus('import-correct-input'); },
    'correct-done': () => finishCorrection(),
    'correct-cancel': () => { cur.correcting = null; render(); },
    'review-accept': (btn) => { const file = btn.dataset.file; close(); window.Actions?.call('showWorkflowDefinition', file); },
    confirm: () => confirm(),
    activate: () => activate(),
    'sum-change': (btn) => { cur.returnTo = 'summary'; go(btn.dataset.key || ''); },
    'save-again': () => save(), // #721
    // #773: the dependencies installed in the project's copy; the machine read again (a tool installed outside the app)
    'install-deps': async () => { if (cur.projectId) await call(() => api.installOnboardingDeps(cur.projectId)); },
    'recheck-tools': async () => { if (cur.projectId) await call(() => api.onboardingStatus(cur.projectId)); },
  };

  async function onClick(e) {
    if (!cur) return;
    const btn = e.target?.closest?.('[data-act]');
    const act = btn?.dataset?.act;
    if (!act || parts.terminal.onClick(e)) return;
    const fork = FORK_CALLS[act];
    const line = cur.screen === 'summary' && parts.summary.onClick(act, btn);
    if (line) { if (line === 'draw') render(); return; }
    if (Object.prototype.hasOwnProperty.call(ACTIONS, act)) await ACTIONS[act](btn);
    else if (fork && cur.projectId) await call(() => api[fork](cur.projectId));
  }

  // typing changes the state and only the parts that follow it (the caret stays). A field left unchanged draws nothing:
  // its change event comes between the press and the release on a button, and a button drawn anew loses that click
  function onInput(e) {
    if (!cur) return;
    if (cur.screen === 'summary') {
      const done = parts.summary.onInput(e);
      if (done === 'draw') render();
      else if (done) save();
      return;
    }
    const id = e.target?.id || '';
    const value = String(e.target?.value ?? '');
    if (id === 'import-repo-filter') { if (value !== cur.filter) { cur.filter = value; paintSlots(); } }
    else if (id === 'import-url') {
      cur.url = value;
      if (cur.error && value !== cur.submitted) { cur.error = null; root.querySelector?.('[data-testid="import-error"]')?.remove?.(); }
      // #777: "already a project" is said of the address typed then, never of this one
      if (cur.exists && value !== cur.submitted) { cur.exists = null; root.querySelector?.('[data-testid="import-exists"]')?.remove?.(); }
    }
    else if (id === 'import-folder-path') {
      if (value !== cur.folderPath) cur.folderPath = value;
      // #777: read once the focus left (Tab): the screen drawn then gives it back to the control it went to
      if (e.type !== 'input') setTimeout(() => { if (cur) inspectFolder(); }, 0);
    }
    else if (id === 'import-name') { if (value !== cur.model.name) { cur.model = { ...cur.model, name: value }; cur.nameTyped = value.trim() !== ''; paintSlots(); } }
    else if (id === 'import-correct-input' && cur.correcting) cur.correcting.text = value;
  }

  // Enter goes on from a field; the arrows walk the repository list; Escape leaves a correction, never the import
  function onKey(e) {
    if (!cur) return;
    if (cur.screen === 'summary') {
      if (parts.summary.onKey(e) === 'draw') { e.preventDefault?.(); e.stopPropagation?.(); render(); }
      return;
    }
    const id = e.target?.id || '';
    if (e.key === 'Enter' && id === 'import-url') { e.preventDefault?.(); onClick({ target: root.querySelector('[data-act="url-continue"]') }); }
    else if (e.key === 'Enter' && id === 'import-name') { e.preventDefault?.(); onClick({ target: root.querySelector('[data-act="continue"]') }); }
    else if (e.key === 'Enter' && id === 'import-correct-input') { e.preventDefault?.(); finishCorrection(); }
    else if (e.key === 'Escape' && id === 'import-correct-input') { cur.correcting = null; render(); }
    else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.target?.closest?.('[data-testid="import-repo"]')) {
      e.preventDefault?.();
      const items = [...root.querySelectorAll('[data-testid="import-repo"]:not([disabled])')];
      const at = items.indexOf(e.target.closest('[data-testid="import-repo"]'));
      items[Math.max(0, Math.min(items.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus?.();
    }
  }

  // ---- opening and closing --------------------------------------------------------------------------------------------

  /**
   * @param {{ projectId?: string | null, questions?: boolean, tools?: boolean }} [opts] questions: a project of today's, its
   * first question; tools (#773, the tray's "Tools missing"): at the list of what is missing
   */
  function open({ projectId = null, questions = false, tools = false } = {}) {
    setup();
    opener = document.activeElement || null;
    if (!root) {
      root = document.createElement('section');
      root.setAttribute('id', 'project-import');
      root.setAttribute('data-testid', 'project-import');
      root.setAttribute('aria-labelledby', 'project-import-title');
      root.className = 'project-import';
      root.addEventListener('click', onClick);
      root.addEventListener('input', onInput);
      root.addEventListener('change', onInput);
      root.addEventListener('focusout', (e) => { if (/** @type {HTMLElement | null} */ (e.target)?.id === 'import-folder-path') onInput(e); });
      root.addEventListener('keydown', onKey);
      document.body.appendChild(root);
    }
    window.Dialog?.closeOthers?.(null, { keep: '#setup-modal' });
    // an opener inside a drawer that just closed: the focus the drawer gave back
    if (opener?.closest?.('#drawer, #sup-drawer, #notification-center')) opener = document.activeElement || null;
    cur = fresh();
    shown = null;
    root.hidden = false;
    render();
    window.ProjectImportTray.refresh(); // hidden while the import is open
    loadAccounts();
    loadAgents();
    loadProjects();
    if (projectId) resume(projectId, questions, tools);
    else focus('import-repo-filter');
  }

  function close() {
    cur = null;
    parts?.terminal.stop();
    parts?.questions.unmount();
    if (root) { root.hidden = true; root.innerHTML = ''; }
    window.ProjectImportTray.refresh(); // back with the import that goes on
    if (state?.view === 'projects') window.ProjectsView?.refresh?.()?.catch?.(() => {});
    const back = opener;
    opener = null;
    if (back?.isConnected !== false) back?.focus?.();
  }

  if (typeof window.api?.onOnboardingChanged === 'function') window.api.onOnboardingChanged(remember);
  // #721: the engine back: what a save lost is sent again
  window.api?.onReconnect?.(() => { if (cur?.saveLost) save(); });
  window.I18n?.onChange?.(() => render()); // a live language switch draws the open screen again

  window.ProjectImport = {
    close,
    isOpen,
    open,
    projectId: () => cur?.projectId || null,
  };
  window.Actions.register('openProjectWizard', (/** @type {any} */ opts) => open(opts || {}));
})();
