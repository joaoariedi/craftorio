/* global api */
// A project's page (Projects › a project, #354): its name, Open folder and Start workflow, then one of its
// screens. #985: the page has no tabs of its own; the sidebar's items of Understand and Projects (nav-groups.js) are its
// only top-level navigation and carry the counts (paintProjectNav: data-testid="nav-count-security" the open findings,
// coloured by the worst one, "nav-count-reports" the reports to update). While the sidebar is collapsed a compact
// select (data-testid="project-nav-select") offers the same items with the same counts. The screens:
// - Summary (project-summary.js): the Next steps card below, then a card per screen, each with its "Open";
// - Runs: the project's runs in the shared run list (run-list.js: paged with an infinite scroll, filters and
//   search answered by the service, #200);
// - Code: the City (project-architecture.js, #373: the 3D city and its Analyze) and the Conflict map
//   (project-conflict-map.js), one at a time behind a two-button switch (data-pv-code, remembered per project);
//   #155: a Security code finding's "file:line" (data-pv-goto with data-file / data-line) opens it, the file and
//   line shown over the switch (project-code-file) until another screen is opened or it is closed;
// - Quality (project-health.js, #730's Health tab: the Oracle's findings, each of which becomes an issue, with
//   the git facts folded below);
// - Security (project-security.js, #154: security tools run on the project, their findings become issues);
// - Probe (project-probe.js, #627: the last probe's report, what it adjusted, and the next probe);
// - Reports (project-seeds.js, #360: the analysis seeds, once at the end of the Health tab);
// - Settings: the Project settings (project-settings.js, #741, the one editor of the project's fields, open
//   here), the Ways of working interview (project-ways-of-working.js, #487), the workflow set and default
//   (projects/project-workflows.js, #486) and the platform triggers (#568).
// A screen is still called a tab in the code (pv.tab). One remembered or asked for by its old name opens its new
// home: overview → Summary, city and conflicts → Code on that view, health → Quality (#730's architecture and
// refactor → Summary). The open screen is remembered per project. The page is the header's project: opening
// one makes it the app's project, and choosing another in the header switches the page to it.
// After the new-project wizard's Finish (#642, spec R11) the Summary leads with the Next steps card (project-next-steps, as mock-7 of
// craftorio-docs intents/2026-10-31-first-project-onboarding/images, #669: "<name> is ready · <n> workflows" in its head (the count only
// for a project with its own workflow set), then a grid of entries:
// next-step-po-issue (#744) → the Product Owner's chat in issue mode on the project (Actions openPoIssue),
// done with the filed issue's link once one was filed through it (localStorage craftorio.nextStepsPoIssue),
// next-step-refactors (#744: left out when the project has no proposal), the project's proposals with a checkbox each and "File and add <n>" (the checked ones
// filed and added to the roadmap, then the Roadmap), next-step-idea → the Inbox, next-step-cadence's "Turn on"
// → the Quality tab, where the findings become issues (#730; it does not turn anything on itself), and
// next-step-release-ci / next-step-screenshots shown disabled (later phases), their reason in the button's
// tooltip and a line (#744); #22: the idea step shows next-step-idea-done instead of its button once the
// project's Inbox has a card (api.listDiscoveryCards, read once per page), and the screenshots step is
// left out for a project with no user interface (#75: its picked `kind` is 'backend' or, with none picked, its files
// say so, no code included: api.projectInputHints' detectedKind); #30: next-step-install-deps, shown while the
// clone has a lockfile and no node_modules (api.onboardingStatus's deps), names the command and runs it
// (api.installOnboardingDeps: npm ci, --ignore-scripts per the project's setting);
// #198: above it, project-push-notice when runs cannot push to origin (api.onboardingStatus's pushCheck), with
// project-push-switch-ssh (api.switchToSshOnboarding) when its SSH URL can, and project-clone-transport (SSH or HTTPS, why);
// #35: a project with no repository (created without a remote) has a local backlog, so its first entry is the PO's too;
// #40: next-step-accept-workflows, shown while some repository workflows are refused until accepted (api.listWorkflows
// repositoryOnly, refusedUntilAccepted), leads to Workflows › Definitions at the default when it is one of them;
// next-steps-dismiss), remembered per project in localStorage craftorio.nextSteps.
// openProjectView (the Projects cards, the Conflict map links, scripts/screenshot.js) and
// loadProjectRunsThrottled (app.js run events) stay globals. Registers itself with registerView
// (view-registry.js); uses app.js globals ($, esc, state, api, errMsg, showView, openDrawer,
// noteRunMeta) and showProjects (views/projects/projects.js).

// the page's screens: each one's panel is #project-panel-<id>
const PV_TABS = ['summary', 'runs', 'code', 'quality', 'security', 'probe', 'reports', 'settings'];
const PV_TABS_KEY = 'craftorio.projectTabs';
// the areas of the sidebar whose items lead to the project's screens (#985)
const PV_NAV_AREAS = ['understand', 'projects'];
// the Code screen's two views: [id, i18n key of its label]
const PV_CODE_VIEWS = [['city', 'project.city'], ['conflicts', 'project.conflict_map']];
const PV_CODE_KEY = 'craftorio.projectCodeView';
// a tab's old name → [its tab, the Code view it opens]
const PV_TAB_ALIASES = { overview: ['summary'], city: ['code', 'city'], conflicts: ['code', 'conflicts'], health: ['quality'] };

// a tab asked for or remembered, by its name or an old one → { tab, code } (code: the Code view it names, or null);
// anything else → the Summary
function resolveProjectTab(name) {
  if (PV_TABS.includes(name)) return { tab: name, code: null };
  const [tab, code = null] = PV_TAB_ALIASES[name] || ['summary'];
  return { tab, code };
}

// a map per project kept in localStorage under `key`: { <projectId>: <value> }
function pvStored(key) {
  try { return JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch { return {}; }
}
function pvRemember(key, id, value) {
  try { localStorage.setItem(key, JSON.stringify({ ...pvStored(key), [id]: value })); } catch { /* storage unavailable */ }
}

// the tab each project was last shown on: { <projectId>: <tab> }
function projectTabs() { return pvStored(PV_TABS_KEY); }
function rememberProjectTab(id, tab) { pvRemember(PV_TABS_KEY, id, tab); }

// #642: the Next steps card of the projects the wizard finished: { <projectId>: 'open' | 'dismissed' }
const PV_NEXT_STEPS_KEY = 'craftorio.nextSteps';
// [id, i18n key of its title, of its line (none: the proposals), of its button, later: the i18n key of the
// reason it is shown disabled, or null]: mock-7, spec R11 (release CI and screenshots come in later phases);
// #744: the PO's issue first
const PV_NEXT_STEPS = [
  ['po-issue', 'onboarding.next_steps_po_issue', 'onboarding.next_steps_po_issue_text', 'onboarding.open_po', null],
  // #40: shown only while some of the repository's own workflows await the owner's acceptance
  ['accept-workflows', 'onboarding.next_steps_accept_workflows', 'onboarding.next_steps_accept_workflows_text', 'onboarding.review_and_accept', null],
  // #30: shown only while the imported clone has a lockfile and no installed dependencies
  ['install-deps', 'onboarding.deps_title', 'onboarding.deps_missing', 'onboarding.deps_install', null],
  ['refactors', 'onboarding.next_steps_refactors', null, 'onboarding.next_steps_file_add', null],
  ['idea', 'onboarding.next_steps_idea', 'onboarding.next_steps_idea_text', 'onboarding.open_inbox', null],
  ['cadence', 'onboarding.next_steps_schedule_refactors', 'onboarding.next_steps_cadence_text', 'onboarding.turn_on', null],
  ['release-ci', 'onboarding.next_steps_release_ci', 'onboarding.next_steps_release_checks', 'onboarding.add_to_roadmap', 'onboarding.next_steps_release_ci_reason_ready'],
  ['screenshots', 'onboarding.next_steps_screenshots', 'onboarding.next_steps_screenshots_text', 'onboarding.add_spike', 'onboarding.next_steps_screenshots_reason'],
];
// #744: the issue the PO filed from the card's "Open the PO", per project: { <projectId>: { issue, url } }
// (written by fronts/build/views/backlog/backlog-po.js)
const PV_NEXT_STEPS_PO_ISSUE_KEY = 'craftorio.nextStepsPoIssue';
// the refactor proposals the card lists (the first ones, ranked)
const PV_NEXT_STEP_PROPOSALS = 5;
function nextSteps() { return pvStored(PV_NEXT_STEPS_KEY); }
function rememberNextSteps(id, value) { pvRemember(PV_NEXT_STEPS_KEY, id, value); }

// the card's proposals, read once per page (null while reading) and drawn when they arrive
function loadNextStepProposals(pv) {
  if (nextSteps()[pv.id] !== 'open' || pv.nextStepProposals !== undefined) return;
  pv.nextStepProposals = null;
  new Promise((resolve) => resolve(api.refactorProposals?.(pv.id))).then((list) => list, () => []).then((list) => {
    pv.nextStepProposals = Array.isArray(list) ? list : [];
    if (state.pv === pv && state.view === 'project') renderProjectView();
  });
  // mock-7's "3 workflows": the project's own workflow set; a project without one (the wizard's import)
  // shows no count, since everything the workspace can run is not the project's
  // (#286: without the release entry the import detected)
  const set = pv.project?.workflows;
  pv.nextStepWorkflows = Array.isArray(set) ? (window.DefaultWorkflow?.chosenWorkflows(pv.project) || set).length : 0;
}

// #22: the project's Inbox, read with a guard of its own (the view's show() clears it, so an idea noted through
// the card's "Open the Inbox" counts on the way back): an idea there (the Review's "Note an idea") marks the idea step done
function loadNextStepIdeas(pv) {
  if (nextSteps()[pv.id] !== 'open' || pv.nextStepIdeas !== undefined) return;
  pv.nextStepIdeas = null;
  new Promise((resolve) => resolve(api.listDiscoveryCards?.(pv.id, 'inbox'))).then((list) => list, () => []).then((list) => {
    pv.nextStepIdeas = Array.isArray(list) ? list : [];
    if (state.pv === pv && state.view === 'project') renderProjectView();
  });
}

// #30: the clone's dependencies as the onboarding saw them ({ status: missing | installing | installed | failed,
// command, reason }), read once per page; the install-deps entry shows while they are not installed
function loadNextStepDeps(pv) {
  if (nextSteps()[pv.id] !== 'open' || pv.nextStepDeps !== undefined) return;
  pv.nextStepDeps = null;
  new Promise((resolve) => resolve(api.onboardingStatus?.(pv.id))).then((s) => s?.deps || null, () => null).then((deps) => {
    pv.nextStepDeps = deps;
    if (state.pv === pv && state.view === 'project') renderProjectView();
  });
}

// #40: the repository's workflows awaiting the owner's acceptance (awaitsAcceptance, workflows-acceptance.js), read
// once per page and again on the way back (show() clears it: an acceptance on Definitions takes the entry away)
function loadNextStepAwaiting(pv) {
  if (nextSteps()[pv.id] !== 'open' || pv.nextStepAwaiting !== undefined) return;
  pv.nextStepAwaiting = null;
  new Promise((resolve) => resolve(api.listWorkflows?.({ projectId: pv.id, repositoryOnly: true }))).then((list) => list, () => []).then((list) => {
    pv.nextStepAwaiting = (Array.isArray(list) ? list : []).filter((w) => window.refusedUntilAccepted?.(w));
    if (state.pv === pv && state.view === 'project') renderProjectView();
  });
}

// #75: the kind the project's files say (api.projectInputHints), read once per page and again on the way back (show()
// clears nextStepKindRead; the kind read before stays until then); '' when it could not be read
function loadNextStepKind(pv) {
  if (nextSteps()[pv.id] !== 'open' || pv.nextStepKindRead) return;
  // #57: null is an empty project (no kind detected yet), kept apart from '' (not readable)
  const read = new Promise((resolve) => resolve(api.projectInputHints?.(pv.id))).then((hints) => (hints && hints.detectedKind === null ? null : hints?.detectedKind || ''), () => '');
  pv.nextStepKindRead = read;
  read.then((kind) => {
    if (pv.nextStepKindRead !== read) return; // a newer read answers
    pv.nextStepKind = kind;
    if (state.pv === pv && state.view === 'project') renderProjectView();
  });
}

// #75: whether the screenshots step is offered: the picked kind decides, else the detected one (not yet read: no;
// not readable: offered, as before)
function hasInterface(pv) {
  const kind = pv.project?.kind || pv.nextStepKind;
  // #84: a docs project (no code) has no interface either; #57: nor an empty one with no kind picked (null)
  return kind !== undefined && kind !== null && kind !== 'backend' && kind !== 'docs';
}

// #30: npm ci in the clone (the service honours the project's "ignore install scripts"), then the entry again
function installNextStepDeps(pv) {
  if (!pv?.nextStepDeps || pv.nextStepDeps.status === 'installing') return;
  pv.nextStepDeps = { ...pv.nextStepDeps, status: 'installing' };
  renderProjectView();
  Promise.resolve(api.installOnboardingDeps(pv.id)).then((s) => s?.deps || null, (e) => ({ ...pv.nextStepDeps, status: 'failed', reason: errMsg(e) })).then((deps) => {
    pv.nextStepDeps = deps;
    if (state.pv === pv && state.view === 'project') renderProjectView();
  });
}

// #198: the clone's push check and transport as the onboarding saw them (api.onboardingStatus: pushCheck, transport),
// read once per page and again while the check runs (checking | fixing); null when the project has no onboarding
const PV_PUSH_RECHECK_MS = 2000;
function loadPushStatus(pv, { force = false } = {}) {
  if (pv.pushStatus !== undefined && !force) return;
  if (pv.pushStatus === undefined) pv.pushStatus = null;
  new Promise((resolve) => resolve(api.onboardingStatus?.(pv.id))).then((s) => (s ? { pushCheck: s.pushCheck || null, transport: s.transport || null } : null), () => null).then((s) => {
    pv.pushStatus = s;
    if (['checking', 'fixing'].includes(s?.pushCheck?.status)) setTimeout(() => { if (state.pv === pv) loadPushStatus(pv, { force: true }); }, PV_PUSH_RECHECK_MS);
    if (state.pv === pv && state.view === 'project') renderProjectView();
  });
}

// #198: project-push-notice, an origin runs cannot push to (the wizard's notice, for a project already finished):
// why, the fix line, and project-push-switch-ssh when its SSH URL can push; project-clone-transport, the transport
// the clone used and why (the reason in the interface language when it has its catalog key)
function pushNoticeMarkup(pv) {
  const s = pv.pushStatus;
  const kind = s?.transport?.kind;
  const tr = s?.transport || {};
  const reason = tr.reasonKey ? I18n.translated(tr.reasonKey, tr.reason || '', tr.reasonParams || {}) : tr.reason || '';
  const transport = ['ssh', 'https'].includes(kind)
    ? `<p class="muted small text-cut" data-testid="project-clone-transport" data-transport="${esc(kind)}" title="${esc(reason)}">${esc(t(`onboarding.clone_transport_${kind}`, { reason }))}</p>`
    : '';
  const check = s?.pushCheck;
  if (!check || check.ok !== false) return transport;
  const off = check.status === 'fixing' ? ' disabled aria-disabled="true"' : '';
  const ssh = check.switchToSsh?.url
    ? `<div class="alert-actions"><button type="button" class="btn primary sm" data-pv-push-switch-ssh data-testid="project-push-switch-ssh" title="${esc(check.switchToSsh.url)}"${off}>${esc(t('onboarding.push_switch_ssh'))}</button></div>`
    : '';
  const fix = check.fixKey ? I18n.translated(check.fixKey, check.fix || '', check.fixParams || {}) : check.fix || '';
  return `<div class="alert alert-warning" role="alert" data-testid="project-push-notice"><div class="alert-body">
      <strong class="alert-title">${esc(t('onboarding.push_notice'))}</strong>
      ${fix ? `<p class="small">${esc(fix)}</p>` : ''}
      ${check.reason ? `<p class="mono muted small text-cut" title="${esc(check.reason)}">${esc(check.reason)}</p>` : ''}
    </div>${ssh}</div>${transport}`;
}

// #198: Switch to SSH: origin set to its SSH URL by the service (git remote set-url), which checks again
function switchToSsh(pv) {
  if (!pv?.pushStatus?.pushCheck || pv.pushStatus.pushCheck.status === 'fixing') return;
  pv.pushStatus = { ...pv.pushStatus, pushCheck: { ...pv.pushStatus.pushCheck, status: 'fixing' } };
  renderProjectView();
  Promise.resolve(api.switchToSshOnboarding(pv.id)).then(() => loadPushStatus(pv, { force: true }), (e) => {
    showToast(t('onboarding.push_switch_ssh'), errMsg(e));
    loadPushStatus(pv, { force: true });
  });
}

const fileAndAddLabel = (pv) => t('onboarding.next_steps_file_add', { count: pv.nextStepPicked.size });

function nextStepsMarkup(pv) {
  if (nextSteps()[pv.id] !== 'open') return '';
  const proposals = () => {
    const list = pv.nextStepProposals;
    if (!list) return `<p class="muted small">${esc(t('onboarding.next_steps_reading'))}</p>`;
    if (!list.length) return `<p class="muted small">${esc(t('onboarding.review_refactors_empty'))}</p>`;
    return `<ul class="pr-next-step-picks">${list.slice(0, PV_NEXT_STEP_PROPOSALS).map((p) => `<li><label class="check small">
        <input type="checkbox" data-next-refactor="${esc(p.id)}"${pv.nextStepPicked.has(p.id) ? ' checked' : ''}>
        <span class="text-cut" title="${esc(p.title)}">${esc(p.title)}</span></label></li>`).join('')}</ul>`;
  };
  // #744: the PO's step is done once an issue was filed through it: its link instead of the button
  const filed = pvStored(PV_NEXT_STEPS_PO_ISSUE_KEY)[pv.id];
  const button = (step, action, later) => {
    if (step === 'po-issue' && filed) {
      return `<a class="small" data-testid="next-step-po-issue-link" href="${esc(filed.url || '#')}" target="_blank" rel="noopener">${esc(t('onboarding.next_steps_po_issue_done', { issue: filed.issue }))}</a>`;
    }
    // #22: the idea step is done once the project's Inbox has an idea: a mark instead of "Open the Inbox"
    if (step === 'idea' && pv.nextStepIdeas?.length) {
      return `<span class="small" data-testid="next-step-idea-done">${esc(t('onboarding.next_steps_idea_done'))}</span>`;
    }
    // #30: the install runs in the service; its button waits, disabled, until it ends
    if (step === 'install-deps' && pv.nextStepDeps?.status === 'installing') {
      return `<button type="button" class="btn sm" disabled aria-disabled="true">${esc(t('onboarding.deps_installing'))}</button>`;
    }
    const testid = { 'po-issue': ' data-testid="next-step-po-issue-open"' }[step] || '';
    // #744: a disabled step says why, in its tooltip and in a line of its entry
    const reason = later ? esc(t(later)) : '';
    return `<button type="button" class="btn sm" data-next-step="${step}"${testid}${later ? ` disabled aria-disabled="true" title="${reason}"` : ''}>${esc(step === 'refactors' ? fileAndAddLabel(pv) : t(action))}</button>
      ${later ? `<span class="muted small" data-testid="next-step-reason">${reason}</span>` : ''}`;
  };
  // Imports include a bundled release workflow even when the project does not publish versions.
  const release = (window.DefaultWorkflow?.chosenWorkflows(pv.project) || pv.project?.workflows || []).find((w) => w?.name === 'release');
  const offerRelease = pv.project?.repo && release && release.origin !== 'bundled' && !['release', 'pr+release'].includes(release.ci);
  // #30: the install entry names the exact command (npm ci, --ignore-scripts per the project) and why a try failed
  const depsLine = () => {
    const deps = pv.nextStepDeps || {};
    const failed = deps.status === 'failed' ? `<span class="warn-text small text-cut" title="${esc(deps.reason || '')}">${esc(t('onboarding.deps_failed', { reason: deps.reason || '' }))}</span>` : '';
    return `<span class="muted small">${esc(t('onboarding.deps_missing'))}</span>
      <code class="small">${esc(deps.command || 'npm ci')}</code>${failed}`;
  };
  const entry = ([step, title, line, action, later]) => `<li class="pr-next-step" data-testid="next-step-${step}">
      <strong>${esc(t(title))}</strong>
      ${step === 'install-deps' ? depsLine() : line ? `<span class="muted small">${esc(t(line, { name: pv.project?.name || '' }))}</span>` : proposals()}
      ${button(step, action, later)}
    </li>`;
  // #744: no refactors step once the proposals are read and there are none (never "File and add 0")
  // #22, #75: no screenshots spike for a project without a user interface (picked or detected)
  // #35: the PO's entry stays first with or without a repository (a project with none has a local backlog)
  const shown = PV_NEXT_STEPS.filter(([step]) => (step !== 'refactors' || !Array.isArray(pv.nextStepProposals) || pv.nextStepProposals.length)
    && (step !== 'cadence' || pv.nextStepProposals?.length)
    && (step !== 'release-ci' || offerRelease)
    && (step !== 'screenshots' || hasInterface(pv))
    && (step !== 'accept-workflows' || pv.nextStepAwaiting?.length)
    && (step !== 'install-deps' || ['missing', 'installing', 'failed'].includes(pv.nextStepDeps?.status)));
  // mock-7's head: "<name> is ready", its workflows' count, then "city and refactor backlog done" once the
  // ranking made proposals
  const ready = [t('onboarding.next_steps_ready', { name: pv.project?.name || '' })];
  if (pv.nextStepWorkflows) ready.push(t('onboarding.next_steps_workflows', { count: pv.nextStepWorkflows }));
  if (pv.nextStepProposals?.length) ready.push(t('onboarding.next_steps_done'));
  return `<section class="card pr-next-steps" data-testid="project-next-steps">
      <header class="pr-next-steps-head"><h3>${esc(t('onboarding.next_steps_title'))}</h3>
        <span class="muted small pr-next-steps-ready">${esc(ready.join(' · '))}</span>
        <button type="button" class="btn ghost sm" data-testid="next-steps-dismiss" data-next-steps-dismiss aria-label="${esc(t('onboarding.next_steps_dismiss'))}">${window.Icons.icon('close')}</button></header>
      <ul class="pr-next-steps-list">${shown.map(entry).join('')}</ul>
    </section>`;
}

// an entry of the card leads to its screen (the card stays until dismissed); File and add first files the
// checked proposals and adds them to the roadmap as planned items (as the wizard's Finish does)
function onNextStepClick(step) {
  if (step === 'refactors') {
    const pv = state.pv;
    const failed = (e) => showToast(t('onboarding.next_steps_add_failed'), errMsg(e));
    for (const id of pv?.nextStepPicked || []) Promise.resolve(api.addRefactorToRoadmap(pv.id, id, { file: true })).catch(failed);
    // the added ones leave the card's list (never added twice)
    if (pv) {
      pv.nextStepProposals = (pv.nextStepProposals || []).filter((p) => !pv.nextStepPicked.has(p.id));
      pv.nextStepPicked = new Set();
    }
    showView('roadmap');
  }
  // #744: the Product Owner's chat in issue mode on this project (the Build front's backlog-po.js)
  else if (step === 'po-issue' && state.pv) window.Actions?.call('openPoIssue', state.pv.id);
  else if (step === 'install-deps') installNextStepDeps(state.pv);
  // #40: Workflows › Definitions at the project's default when it awaits acceptance, else the first one awaiting
  // (the owner accepts it there)
  else if (step === 'accept-workflows' && state.pv?.nextStepAwaiting?.length) {
    const pending = state.pv.nextStepAwaiting;
    const entry = window.defaultAwaitingAcceptance?.(state.pv.project?.defaultWorkflow, pending) || pending[0];
    window.Actions?.call('showWorkflowDefinition', entry.file);
  }
  else if (step === 'idea') showView('inbox');
  else if (step === 'cadence' && state.pv) {
    selectProjectTab(state.pv, 'quality');
    redrawMovedPage();
  }
}

// the page `pv` on tab `name` (its own name or an old one), remembered per project; an old name of a Code
// view opens it
function selectProjectTab(pv, name) {
  const { tab, code } = resolveProjectTab(name);
  pv.tab = tab;
  rememberProjectTab(pv.id, tab);
  if (code) selectCodeView(pv, code);
}

function selectCodeView(pv, view) {
  pv.codeView = PV_CODE_VIEWS.some(([id]) => id === view) ? view : 'city';
  pvRemember(PV_CODE_KEY, pv.id, pv.codeView);
}

function newProjectPage(id) {
  const { tab, code } = resolveProjectTab(projectTabs()[id]);
  const savedCode = pvStored(PV_CODE_KEY)[id];
  return {
    id, project: state.projects.find((p) => p.id === id) || null, runs: null, error: null, filter: 'all', showSim: false, q: '', expanded: new Set(), msgs: new Map(),
    nextStepProposals: undefined, nextStepIdeas: undefined, nextStepDeps: undefined, nextStepAwaiting: undefined, nextStepKind: undefined, nextStepKindRead: null, nextStepPicked: new Set(), pushStatus: undefined,
    tab, codeView: code || (PV_CODE_VIEWS.some(([v]) => v === savedCode) ? savedCode : 'city'), codeFile: null, reloadSummary: false,
  };
}

// tab: open the page on this tab, by its name or an old one (the Conflict map links ask for 'conflicts', the
// city's "Open in Facts" for 'health'); nextSteps: show the Next steps card (the wizard's Finish, #642); while
// the card is open the page opens on the Summary that leads with it; settings: the Settings tab with its
// Project settings open (#741: a Projects card's Edit)
function openProjectView(id, { tab = null, nextSteps: withNextSteps = false, settings = false } = {}) {
  if (withNextSteps) rememberNextSteps(id, 'open');
  if (state.pv?.id !== id) state.pv = newProjectPage(id);
  if (settings) { tab = 'settings'; state.pv.openSettings = true; }
  if (!tab && nextSteps()[id] === 'open') tab = 'summary';
  if (tab) selectProjectTab(state.pv, tab);
  // the header's project follows the page (the page is drawn right after)
  window.CurrentProject?.set(id, { redraw: false });
  showView('project');
}
window.Actions.register('openProject', openProjectView); // the Projects cards and the page's screens ask for it (actions.js)
// #245: the page's screens of another module (analyser/city-and-quality: ways of working) redraw it
window.Actions.register('renderProject', () => renderProjectView());

// mode: 'reset' | 'more' | 'refresh' (run-list.js loadRunListPage)
let pvLoading = null;
let pvLastLoad = 0;
let pvTimer = null;
function loadProjectRuns(mode = 'reset') {
  const pv = state.pv;
  if (!pv) return;
  if (pvLoading && mode !== 'reset') return pvLoading;
  const p = (async () => {
    const res = await loadRunListPage(pv, async (opts) => {
      const out = await api.listProjectRuns(pv.id, opts);
      if (state.pv === pv) { pv.project = out.project || pv.project; pv.local = out.local || null; }
      return out;
    }, mode);
    if (res && state.pv === pv) noteRunMeta(res.runs || []);
    if (pvLoading === p) pvLoading = null;
    pvLastLoad = Date.now();
    if (state.view === 'project') renderProjectView();
  })();
  pvLoading = p;
  return p;
}

// At most one reload of the loaded pages every 10 s from run events while the view is visible (a
// run's own row follows its events: refreshRunRow).
function loadProjectRunsThrottled() {
  if (pvTimer || state.view !== 'project') return;
  const wait = Math.max(0, 10000 - (Date.now() - pvLastLoad));
  pvTimer = setTimeout(() => { pvTimer = null; if (state.view === 'project') loadProjectRuns('refresh'); }, wait);
}

// #197: starts the Sync fork workflow on the project, on the base its facts were measured on (upstreamBase) and in
// the project's mode (Remote: a pull request on the fork; else Local: merged into the local base, the fork's base
// pushed); the line (ForkSync.statusLine, packages/ui-kit/fork-sync.js) shows its estimate and is disabled while
// a run of the project is in progress; a roadmap with planned items is told its next stages start from the
// synced base first
async function startSyncFork(p) {
  if (window.ForkSync.blockReason(p) || !(await window.ForkSync.confirmRoadmap(p))) return;
  try {
    const inputs = { repo_path: p.folder, base_branch: p.upstreamBase || p.runDefaults?.base_branch || 'main', mode: p.runDefaults?.mode === 'remote' ? 'remote' : 'local' };
    const out = await api.startRun({ file: 'sync-fork.yaml', inputs, mock: !!state.simulationOnly, projectId: p.id });
    if (!out?.runId) throw new Error(out?.error || 'the run did not start');
    showToast(t('project.sync_fork_started'));
  } catch (e) {
    showToast(t('project.sync_fork_failed'), errMsg(e));
  }
}

// #420: the language the repository's .craftorio/project.yaml sets for what Craftorio writes into it, and why;
// nothing when it sets none (the person's choice applies)
function repoLanguageLine(p) {
  const code = p?.manifest?.language;
  if (!code) return '';
  const language = window.Language.labelOf(window.Language.issuesLanguage({ language: { repository: code } }));
  return `<p class="small muted" data-testid="project-repo-language">${t('project.repo_language', { language: esc(language), file: '.craftorio/project.yaml' })}</p>`;
}

// #622: a menu item of Understand or Projects opened before any project is chosen (a new workspace)
function paintNoProject() {
  $('#project-head').innerHTML = `<p class="muted" data-testid="project-none">${t('project.no_project_chosen')}</p>`;
  $('#project-nav').innerHTML = '';
  for (const id of PV_TABS) $(`#project-panel-${id}`).classList.add('hidden');
}

function paintProjectHead(pv, p) {
  $('#project-head').innerHTML = `
    <div class="pr-head-info">
      <h1>${esc(p?.name || t('project.project'))}</h1>
      ${p?.description ? `<p class="muted">${esc(p.description)}</p>` : ''}
      ${repoLanguageLine(p)}
      ${window.ForkSync.statusLine(p, { button: 'id="pv-sync-fork"', estimate: true })}
    </div>
    <div class="row">
      <button class="btn ghost" id="pv-open-folder" ${p?.exists ? '' : 'disabled'}>${t('project.open_folder')}</button>
      <button class="btn primary" id="pv-start">${t('project.start_workflow')}</button>
    </div>`;
  $('#pv-open-folder').onclick = () => p && api.openPath(p.folder);
  $('#pv-start').onclick = () => openDrawer({ project: pv.id });
  const sync = $('#pv-sync-fork');
  if (sync) sync.onclick = () => startSyncFork(p);
}

// #985: what waits for the owner on the project's screens, by tab: { <tab>: { n, cls, title } }, nothing at zero.
// None when the page still holds another project (the header's changed while another screen was open)
function projectCounts() {
  const pv = state.pv;
  const counts = {};
  if (!pv || pv.id !== window.CurrentProject?.get()) return counts;
  if (pv.staleReports) counts.reports = { n: pv.staleReports, cls: 'warn', title: t('project_summary.reports_stale', { count: pv.staleReports }) };
  // #154: the open findings, in the colour of the worst one
  if (pv.security?.open) counts.security = { n: pv.security.open, cls: window.ProjectSecurityView?.countTone(pv.security.worst) || 'warn', title: t('project_security.open_findings', { count: pv.security.open }) };
  return counts;
}

// #985: the counts on the sidebar's items (the item keeps its name for assistive tech and role queries: the count says
// it in its tooltip), then the compact select
function paintProjectNav() {
  const areas = window.ViewRegistry?.areaItems?.(PV_NAV_AREAS) || [];
  const counts = projectCounts();
  const countOf = (item) => (item.view === 'project' && counts[item.tab]) || null;
  for (const { item, btn } of areas.flatMap((area) => area.items)) {
    btn.querySelector('[data-testid^="nav-count-"]')?.remove();
    const c = countOf(item);
    if (c) btn.insertAdjacentHTML('beforeend', `<span class="nav-badge ${c.cls}" data-testid="nav-count-${item.tab}" aria-hidden="true" title="${esc(c.title)}">${c.n}</span>`);
  }
  if (state.view === 'project' && state.pv) paintProjectSelect(areas, countOf);
}

// the compact select: the element stays and only its options change, so it keeps the focus after a pick
let pvNavOptions = '';
function paintProjectSelect(areas, countOf) {
  const option = ({ key, label, item }) => {
    const c = countOf(item);
    return `<option value="${esc(key)}">${esc(c ? `${label} (${c.n})` : label)}</option>`;
  };
  const options = areas.map((area) => `<optgroup label="${esc(area.name)}">${area.items.map(option).join('')}</optgroup>`).join('');
  const box = $('#project-nav');
  const name = t('project.nav_select');
  if (!box.querySelector('select')) box.innerHTML = window.Select.markup(`data-testid="project-nav-select" data-pv-nav aria-label="${esc(name)}"`, options);
  const select = box.querySelector('select');
  if (!select) return;
  if (pvNavOptions !== options) select.innerHTML = options;
  pvNavOptions = options;
  select.setAttribute('aria-label', name);
  select.value = areas.flatMap((area) => area.items).find((i) => i.lit)?.key || '';
}

// a pick in the compact select opens the item as a click on it does; true when it was one
function onProjectNavPick(e) {
  const select = e.target.closest?.('[data-pv-nav]');
  if (!select) return false;
  const picked = window.ViewRegistry.areaItems(PV_NAV_AREAS).flatMap((area) => area.items).find((i) => i.key === select.value);
  if (picked) window.ViewRegistry.openNavItem(picked.navItem);
  return true;
}

function renderProjectView() {
  const pv = state.pv;
  if (!pv) { paintNoProject(); return; }
  const p = pv.project;
  paintProjectHead(pv, p);
  for (const id of PV_TABS) $(`#project-panel-${id}`).classList.toggle('hidden', pv.tab !== id);
  PROJECT_TAB_PAINTERS[pv.tab]?.(pv, p);
}

// each screen's painter, called when it is on screen (the page redraws on run events: each one is cheap)
const PROJECT_TAB_PAINTERS = {
  summary(pv) {
    loadNextStepProposals(pv);
    loadNextStepIdeas(pv);
    loadNextStepDeps(pv);
    loadNextStepAwaiting(pv);
    loadNextStepKind(pv);
    loadPushStatus(pv);
    $('#project-next-steps-box').innerHTML = pushNoticeMarkup(pv) + nextStepsMarkup(pv);
    window.ProjectSummary?.onData(noteSummaryData);
    window.ProjectSummary?.show(pv, $('#project-summary-box'), { reload: pv.reloadSummary });
    pv.reloadSummary = false;
  },
  runs(pv) {
    renderRunList(pv, {
      prefix: 'project', box: '#project-runs', empty: t('project.no_workflows_have_run_in_this'),
      start: () => openDrawer({ project: pv.id }), rerender: renderProjectView,
      reload: () => loadProjectRuns(), loadMore: () => loadProjectRuns('more'),
    });
  },
  code(pv) {
    const f = pv.codeFile;
    const place = f ? `${f.file}${f.line ? `:${f.line}` : ''}` : '';
    $('#project-code-file').innerHTML = f
      ? `<div class="pv-code-file small" data-testid="project-code-file" role="status"><span class="text-cut" title="${esc(place)}">${t('project.code_file', { place: `<span class="mono">${esc(place)}</span>` })}</span><button type="button" class="link-btn small" data-pv-code-file-close aria-label="${esc(t('common.close'))}">${window.Icons.icon('close')}</button></div>`
      : '';
    $('#project-code-switch').innerHTML = PV_CODE_VIEWS.map(([id, label]) =>
      `<button type="button" class="${pv.codeView === id ? 'active' : ''}" data-pv-code="${id}" data-testid="project-code-${id}" aria-pressed="${pv.codeView === id}">${t(label)}</button>`).join('');
    for (const [id] of PV_CODE_VIEWS) $(`#project-panel-${id}`).classList.toggle('hidden', pv.codeView !== id);
    if (pv.codeView === 'conflicts') window.ProjectConflictMap?.show(pv.id, $('#project-conflicts'));
    else window.ProjectArchitecture?.show(pv.id, $('#project-city'));
  },
  quality(pv) { window.ProjectHealth?.show(pv.id, $('#project-health')); },
  security(pv) {
    window.ProjectSecurity?.onData(noteSummaryData);
    window.ProjectSecurity?.show(pv.id, $('#project-security'));
  },
  probe(pv, p) { window.ProjectProbe?.show(pv.id, p, $('#project-probe-box')); },
  reports(pv) { window.ProjectSeeds?.show(pv.id, $('#project-seeds')); },
  settings(pv, p) {
    // #741: the one editor of the project's own fields (project-settings.js), open the first time the tab shows
    window.ProjectSettings?.onSection?.(noteSettingsSection);
    // a fresh page paints before its project is read: the asked section waits for it (#622)
    if (p) {
      window.ProjectSettings?.show(p, $('#project-settings-box'), { open: !!pv.openSettings || !pv.settingsShown, section: pv.settingsSection });
      pv.openSettings = false;
      pv.settingsSection = null;
      pv.settingsShown = true;
    }
    // #487: the Ways of working interview (project-ways-of-working.js)
    const wow = $('#pv-ways-of-working');
    wow.disabled = !p?.exists;
    wow.onclick = () => p && window.ProjectWaysOfWorking?.open(p);
    // #486: the project's workflow set and default, edited here (project-workflows.js)
    window.ProjectWorkflows?.showPage(p, $('#project-workflows'));
    // #568: the repository's platform triggers, their switch, last event and runs (project-triggers.js)
    window.ProjectTriggers?.show(p, $('#project-triggers'));
  },
};

// the Summary's reads tell Reports' count ({ id, stale }); the Summary's and the Security screen's own tell
// Security's ({ id, open, worst }, #154), also after the person left the page
function noteSummaryData({ id, stale, open, worst }) {
  const pv = state.pv;
  if (pv?.id !== id) return;
  if (stale !== undefined) pv.staleReports = stale;
  if (open !== undefined) pv.security = { open, worst: worst || null };
  paintProjectNav();
}

// #985: the settings opened another of their sections: the sidebar lights its item, the compact select names it
function noteSettingsSection() {
  if (state.view !== 'project') return;
  paintNav();
  paintProjectNav();
}

// the page after it moved to another screen without showView: drawn, its item lit in the sidebar and the select
function redrawMovedPage() {
  renderProjectView();
  if (typeof paintNav === 'function') paintNav(); // #622: the menu lights the screen's item
  paintProjectNav();
}

// a click that moves the page: a Summary card's Open (data-pv-goto="<tab>[:<code view>]") or the Code screen's
// switch; true when it was one
function onProjectNavClick(e) {
  const pv = state.pv;
  if (!pv) return false;
  const go = e.target.closest('[data-pv-goto]');
  const code = e.target.closest('[data-pv-code]');
  const closeFile = e.target.closest('[data-pv-code-file-close]');
  if (closeFile) pv.codeFile = null;
  else if (go) {
    const [to, view] = go.dataset.pvGoto.split(':');
    selectProjectTab(pv, to);
    if (view) selectCodeView(pv, view);
    // #155: a Security code finding's file and line, shown over the Code screen
    pv.codeFile = go.dataset.file ? { file: go.dataset.file, line: Number(go.dataset.line) || 0 } : null;
  }
  else if (code) selectCodeView(pv, code.dataset.pvCode);
  else return false;
  redrawMovedPage();
  return true;
}

// the page's delegated clicks: the Next steps card and the Summary's doors, then each screen's own
function onProjectPageClick(e) {
  // a proposal's checkbox of the card: its count on File and add (the box keeps its own checked state)
  const pick = e.target.closest('[data-next-refactor]');
  if (pick && state.pv) {
    const picked = state.pv.nextStepPicked;
    const id = pick.dataset.nextRefactor;
    if (picked.has(id)) picked.delete(id); else picked.add(id);
    const button = $('#project-next-steps-box [data-next-step="refactors"]');
    if (button) button.textContent = fileAndAddLabel(state.pv);
    return;
  }
  const step = e.target.closest('[data-next-step]');
  if (step) { onNextStepClick(step.dataset.nextStep); return; }
  if (e.target.closest('[data-pv-push-switch-ssh]')) { switchToSsh(state.pv); return; }
  if (e.target.closest('[data-next-steps-dismiss]') && state.pv) {
    rememberNextSteps(state.pv.id, 'dismissed');
    renderProjectView();
    return;
  }
  if (onProjectNavClick(e)) return;
  if (window.ProjectSummary?.onClick(e)) return;
  if (window.ProjectProbe?.onClick(e)) return;
  if (window.ProjectWorkflows?.onClick(e)) return;
  if (!window.ProjectArchitecture?.onClick(e) && !window.ProjectHealth?.onClick(e) && !window.ProjectSecurity?.onClick(e) && !window.ProjectSeeds?.onClick(e)) window.ProjectConflictMap?.onClick(e);
}

registerView({
  id: 'project',
  // #622 the item lit in the menu: Understand's (a screen, the Code screen's City or Conflict map) or Projects' (the settings)
  navTab: () => (state.pv?.tab === 'code' ? state.pv.codeView : state.pv?.tab || null),
  // #985 the settings' section: the one asked for while the project is still being read, else the open one
  navSection: () => (state.pv?.tab === 'settings' ? state.pv.settingsSection || window.ProjectSettings?.section?.() || 'how' : null),
  markup: () => `
      <section id="view-project" class="view hidden" data-testid="project-page">
        <button id="btn-project-back" class="link-btn back-link" type="button">${t('project.projects')}</button>
        <div id="project-head" class="page-head"></div>
        <div id="project-nav"></div>
        <div id="project-panel-summary" role="region" aria-label="${t('project.tab_summary')}" data-testid="project-overview">
          <div id="project-next-steps-box"></div>
          <div id="project-summary-box"></div>
        </div>
        <div id="project-panel-runs" class="hidden" role="region" aria-label="${t('project.tab_runs')}" data-testid="project-runs-panel">
          <div class="pr-toolbar">
            <div id="project-run-filters" class="chips"></div>
            <span class="spacer"></span>
            <input type="text" id="project-run-search" class="pr-search" placeholder="${t('project.search_runs')}" aria-label="${t('project.search_runs')}" spellcheck="false" />
            <label class="check small"><input type="checkbox" id="project-show-sim" /><span>${t('project.show_simulated')}</span></label>
            <button id="btn-project-refresh" class="btn sm ghost">${t('project.refresh')}</button>
          </div>
          <p id="project-runs-error" class="error small"></p>
          <div id="project-runs" class="pr-list"></div>
        </div>
        <div id="project-panel-code" class="hidden" role="region" aria-label="${t('project.tab_code')}" data-testid="project-code-panel">
          <div id="project-code-file"></div>
          <div id="project-code-switch" class="seg pv-code-switch" role="group" aria-label="${t('project.code_view')}"></div>
          <div id="project-panel-city" data-testid="project-city">
            <div id="project-city"></div>
          </div>
          <div id="project-panel-conflicts" class="hidden" data-testid="project-conflict-map">
            <div id="project-conflicts"></div>
          </div>
        </div>
        <div id="project-panel-quality" class="hidden" role="region" aria-label="${t('project.tab_quality')}">
          <div id="project-panel-health" data-testid="project-health-panel">
            <div id="project-health"></div>
          </div>
        </div>
        <div id="project-panel-security" class="hidden" role="region" aria-label="${t('project.tab_security')}" data-testid="project-security-panel">
          <div id="project-security"></div>
        </div>
        <div id="project-panel-probe" class="hidden" role="region" aria-label="${t('nav.item.probe')}" data-testid="project-probe-panel">
          <div id="project-probe-box"></div>
        </div>
        <div id="project-panel-reports" class="hidden" role="region" aria-label="${t('project.tab_reports')}" data-testid="project-reports-panel">
          <div id="project-seeds"></div>
        </div>
        <div id="project-panel-settings" class="hidden" role="region" aria-label="${t('project.tab_settings')}" data-testid="project-settings-panel">
          <div id="project-settings-box"></div>
          <section class="card pv-wow" data-testid="project-ways-of-working-section">
            <div class="pv-wow-text"><h3>${t('project.ways_of_working')}</h3><p class="small muted">${t('project.ways_of_working_lead')}</p></div>
            <button type="button" class="btn" id="pv-ways-of-working" data-testid="project-ways-of-working">${t('project.ways_of_working_open')}</button>
          </section>
          <div id="project-workflows"></div>
          <div id="project-triggers"></div>
        </div>
      </section>`,
  mount() {
    // Back: the Projects screen when its front is shipped (the showProjects action), else Home
    $('#btn-project-back').onclick = () => (window.Actions.has('showProjects') ? window.Actions.call('showProjects') : showView('dashboard'));
    $('#view-project').addEventListener('click', onProjectPageClick);
    $('#view-project').addEventListener('change', (e) => onProjectNavPick(e) || window.ProjectProbe?.onChange(e) || window.ProjectArchitecture?.onChange(e) || window.ProjectHealth?.onChange(e) || window.ProjectSecurity?.onChange(e) || window.ProjectConflictMap?.onChange(e));
    // #985: the item lit and the project may have changed (counts, compact select); a language change draws both again
    window.addEventListener?.('navigation-view-shown', () => {
      // the page is kept for the way back, the opened file's notice (#155) is not
      if (state.pv && state.view !== 'project') state.pv.codeFile = null;
      paintProjectNav();
    });
    window.I18n?.onChange?.(paintProjectNav);
    // a Conflict map row opens from the keyboard too
    $('#view-project').addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('[data-pcm-row]')) { e.preventDefault(); window.ProjectConflictMap?.onClick(e); }
    });
    $('#btn-project-refresh').onclick = () => loadProjectRuns();
    // #197: a background fetch of `upstream` moved this fork's counts: the open page reads its record again
    api.onProjectsChanged?.((ev) => {
      if (state.pv && (!ev?.projectId || ev.projectId === state.pv.id) && !$('#view-project')?.classList.contains('hidden')) loadProjectRuns('refresh');
    });
    $('#project-show-sim').onchange = (e) => { if (state.pv) { state.pv.showSim = e.target.checked; loadProjectRuns(); } };
    let searchTimer = null;
    $('#project-run-search').oninput = (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { if (state.pv) { state.pv.q = e.target.value.trim(); loadProjectRuns(); } }, 250);
    };
  },
  // opts (#622): a menu item's `tab` (a project screen, or an old name: city, conflicts) and `section` (of its Settings)
  show(opts) {
    // the header's project changed while the page was open: the page switches to it, on the same tab
    // and Code view (#622: the selector beside the menu stays on the same screen)
    const current = window.CurrentProject?.get();
    const fresh = current && state.pv?.id !== current;
    if (fresh) {
      const before = state.pv;
      state.pv = newProjectPage(current);
      if (before && !opts?.tab) {
        selectProjectTab(state.pv, before.tab);
        selectCodeView(state.pv, before.codeView);
      }
    }
    if (state.pv && opts?.tab) {
      selectProjectTab(state.pv, opts.tab);
      state.pv.codeFile = null; // #155: the opened file's notice goes with the move
      if (opts.section) { state.pv.openSettings = true; state.pv.settingsSection = opts.section; }
    }
    if (!fresh && state.pv) {
      state.pv.nextStepIdeas = undefined; // #22: the Inbox read again on the way back
      state.pv.nextStepKindRead = null; // #75: and the kind (a user interface may have been added)
      state.pv.nextStepAwaiting = undefined; // #40: and the acceptance (accepted on Definitions meanwhile)
      state.pv.reloadSummary = true; // the Summary's cards read again (a report or a finding may have moved)
    }
    renderProjectView();
    loadProjectRuns(state.pv?.runs ? 'refresh' : 'reset');
  },
});
