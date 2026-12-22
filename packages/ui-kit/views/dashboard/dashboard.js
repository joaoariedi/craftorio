// Home (the start screen; view id `dashboard`, the menu's Home, #254), #255: one overview of the flow
// from Inbox to Release for the header's project, with Analytics as its second tab.
// Tabs: Overview (this file) and Analytics (the analyser front's views/analytics/, a view without a
// menu entry drawn in this section: its `panel` sits next to the overview, showView('analytics')
// opens the tab and paintHomeTabs lights it; without that front the tab is hidden). The Oracle's dock
// (the AI front's views/oracle/) stays on the Overview.
// Home is the shell's, its content the fronts' (phase 3 of docs/reorganisation-study-2026-10.md,
// decision 5): each front registers a card with HomeCards (home-cards.js) as it loads, and Home draws
// what the registered cards give it, so a composition without a front shows none of its parts:
// Overview shows pending decisions, stage previews, today's project metrics and live runs.
// Individual stages keep the registered front's navigation action in the expanded preview.
// renderDashboard is also called by app.js (init, and renderHeader on run events): it paints from
// what was read last (nothing is redrawn while it reads the same) and reads again at most every
// HOME_REFRESH_MS (at once when Home opens or the header's project changes; every HOME_REFRESH_MS
// while Home stays open).

const HOME_REFRESH_MS = 30e3;
// the newest runs read for "Today" (the day's and the last night's are among them)
const HOME_RUNS = 60;
// the attributes of the overview's own buttons (onHomeClick); the cards' are their `actions` keys
const HOME_ACTIONS = ['data-home-phase', 'data-home-run', 'data-home-act', 'data-stage'];
// asked: the project of the last read started (undefined: none yet); data: what the last read answered
// html: what the overview shows now
const homeView = { seq: 0, at: 0, asked: undefined, data: null, html: null, phase: null };

const homeProject = () => window.CurrentProject?.get() || null;
const homeList = (v) => (Array.isArray(v) ? v : []);
const homeCards = () => (window.HomeCards ? window.HomeCards.list() : []);
// "40 min", "1 h 30 min", "2 d 3 h": by the minute, so a waiting gate does not redraw the list every second
function homeAge(iso) {
  const min = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60000));
  if (min < 60) return min ? `${min} min` : '<1 min';
  const h = Math.floor(min / 60);
  return h < 24 ? `${h} h ${String(min % 60).padStart(2, '0')} min` : `${Math.floor(h / 24)} d ${h % 24} h`;
}

// Reads what the overview shows of the header's project: the shell's runs, then each card's own
// data. Every source may be missing (no project, a backlog never synced, an app before the channel):
// its stage then counts 0.
async function loadHome() {
  const projectId = homeProject();
  const seq = ++homeView.seq;
  homeView.at = Date.now();
  homeView.asked = projectId;
  const read = async (fn) => { try { return await fn(); } catch { return null; } };
  if (homeView.data?.projectId !== projectId) {
    homeView.phase = null;
    // #657: what Home showed of this project last, until the reads below answer
    const last = window.LastState?.read('home');
    if (last?.projectId === projectId) { homeView.data = last; paintHome(); }
  }
  const today = window.TimeZone.dayKey(Date.now(), window.TimeZone.current());
  const ctx = { projectId, api, state, list: homeList, read };
  const cards = homeCards();
  const [active, runs, ...own] = await Promise.all([
    read(() => api.listActiveRuns()),
    // simulated runs count only where nothing else can run (simulation-only mode)
    read(() => api.listRuns({ limit: HOME_RUNS, homeDay: { projectId, today, zone: window.TimeZone.current() }, showSim: !!state.simulationOnly })),
    ...cards.map((card) => (card.read ? read(() => card.read(ctx)) : Promise.resolve(null))),
  ]);
  if (seq !== homeView.seq) return; // a newer read (the project changed) answers instead
  homeView.data = {
    projectId, active: homeList(active), runs: homeList(runs?.runs || runs),
    today, daily: runs?.homeDay, updatedAt: Date.now(),
    cards: Object.fromEntries(cards.map((card, i) => [card.id, own[i] || {}])),
  };
  window.LastState?.save('home', homeView.data);
  paintHome();
}

// A card's own data (an empty object until its first read, so a card's functions never see undefined).
const ownOf = (d, card) => d.cards?.[card.id] || {};

// The flow strip's stages: every card's, those whose screen is registered.
const homeStages = () => (window.HomeCards ? window.HomeCards.stages() : []).filter((s) => viewAvailable(s.view)); // #215: not a lab screen hidden by Developer mode

// What waits for the owner: the shell's rows (the gates of this app's runs, whatever their project;
// the runs paused after their turn) and the cards', by order.
function homeNeeds(d) {
  const name = (id, names) => (typeof displayName === 'function' ? displayName(id, names) : id);
  const gates = pendingGates().map((g) => {
    const r = state.runs.get(g.run_id)?.run;
    return {
      kind: 'gate', order: 10, since: g.requested_at || g.ts || null, phoneUrl: g.phoneUrl || null,
      title: [r?.workflow ? name(r.workflow) : 'workflow', r?.project, issueRefs(r)].filter(Boolean).join(' · '),
      detail: g.message || `step ${name(g.step_id, r?.stepNames)}`,
      button: { label: t('dashboard.open_run'), attr: 'data-home-run', value: g.run_id, primary: true },
    };
  });
  // #368: the runs paused after their current turn wait for the owner's Resume (nothing else resumes them)
  const paused = d.runs.filter((r) => r.status === 'paused').map((r) => ({
    kind: 'paused-run', order: 40, since: r.finishedAt || null,
    title: r.title || (r.workflow ? name(r.workflow) : r.runId), detail: t('dashboard.paused_after_its_current_turn_resume'),
    button: { label: t('dashboard.open_run'), attr: 'data-home-run', value: r.runId, primary: true },
  }));
  // the cards' rows know the gates this app shows (a roadmap run waiting here is not listed twice)
  const shell = { gates: gates.map((g) => g.button.value) };
  const fromCards = homeCards().flatMap((card) => (card.needs ? homeList(card.needs(ownOf(d, card), d, shell)) : []));
  // a card's row that stands for a gate (replacesGate: its run id, e.g. a document waiting, #566) takes the gate's place
  const replaced = new Set(fromCards.map((n) => n.replacesGate).filter(Boolean));
  const byRun = new Map(gates.map((g) => [g.button.value, g]));
  for (const n of fromCards) if (n.replacesGate && byRun.has(n.replacesGate)) Object.assign(n, { since: n.since || byRun.get(n.replacesGate).since, phoneUrl: n.phoneUrl || byRun.get(n.replacesGate).phoneUrl });
  return [...gates.filter((g) => !replaced.has(g.button.value)), ...paused, ...fromCards].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

const homeGlyph = (kind) => window.Icons.icon(({ pr: 'pull-request', error: 'circle-alert', 'failed-item': 'circle-alert', card: 'inbox', 'paused-run': 'circle-play' })[kind] || 'user');
// the one button of a "What needs you" row
const homeNeedButton = (b) => `<button type="button" class="btn sm${b.primary ? ' primary' : ''}" ${esc(b.attr)}="${esc(b.value)}">${esc(b.label)}</button>`;

const HOME_ICONS = { inbox: 'inbox', discovery: 'search', ready: 'circle-check', todo: 'list', running: 'circle-play', merged: 'git-merge', released: 'package' };
function homePreview(s, d) {
  if (!s) return '';
  const entries = homeList(s.entries?.(ownOf(d, s.card), d)).slice(0, 3);
  const rows = entries.map((i) => {
    const title = [i.number && '#' + i.number, i.title || i.name || i.tag || i.workflow || i.text].filter(Boolean).join(' · ');
    return title ? `<div class="home-preview-item">${esc(title)}</div>` : '';
  }).join('');
  return `<div class="home-preview-head"><b>${esc(s.label)}</b>
    <span class="muted small">${s.count > entries.length && entries.length ? t('dashboard.stage_shown', { n: entries.length, total: s.count }) : ''}</span>
    <button type="button" class="link-btn" data-stage="${s.id}">${t(`dashboard.stage_${s.id}_open`)} →</button></div>
    ${rows || `<p class="muted small">${esc(s.count ? s.hint : t('dashboard.stage_empty'))}</p>`}`;
}

function homeStripHtml(d) {
  const stages = homeStages().map((s) => ({ ...s, label: t(`dashboard.stage_${s.id}`), hint: t(`dashboard.stage_${s.id}_hint`), count: Number(s.count?.(ownOf(d, s.card), d)) || 0 }));
  if (!stages.length) return '';
  const current = stages.find((s) => s.id === homeView.phase);
  const buttons = stages.map((s) => `<button type="button" class="home-stage" data-testid="home-stage-card" data-home-phase="${s.id}"
      aria-expanded="${current === s}" aria-controls="home-preview" data-state="${s.count ? s.id : 'empty'}" title="${esc(s.hint)}">
      <span class="home-mark">${window.Icons.icon(HOME_ICONS[s.id] || 'list')}</span>
      <b data-testid="home-flow-count">${s.count}</b><span>${esc(s.label)}</span>
    </button>`);
  return `<section class="home-block"><h2 class="home-title">${t('dashboard.project_flow')}<span class="muted small">${t('dashboard.idea_release')}</span></h2>
    <div class="home-box"><div class="home-strip" data-testid="home-flow-strip" role="group" aria-label="${t('dashboard.flow_from_inbox_to_release')}">${buttons.join('')}</div>
    <div id="home-preview" ${current ? '' : 'hidden'}>${homePreview(current, d)}</div></div></section>`;
}

function homeDestination(button, d) {
  if (button?.attr !== 'data-home-run') return button;
  for (const card of homeCards()) {
    const target = card.runDestination?.(ownOf(d, card), button.value);
    if (target) return { ...button, ...target };
  }
  return homeDocument(button.value) ? { ...button, label: t('dashboard.open_document') } : button;
}

function homeNeedsHtml(d) {
  const needs = homeNeeds(d);
  const rows = needs.map((n) => {
    const age = n.since && Date.parse(n.since) ? `<span class="muted small home-need-age" title="${t('dashboard.asked_since', { since: esc(dateOf(n.since)) })}">${t('dashboard.waiting')} ${esc(homeAge(n.since))}</span>` : '';
    const phone = n.phoneUrl ? `<a class="small home-need-phone" href="${esc(n.phoneUrl)}" target="_blank" rel="noopener" title="${t('dashboard.this_gate_s_page_for_a')}">${t('dashboard.phone_link')}</a>` : '';
    return `<div class="home-need" data-testid="home-needs-item" data-kind="${esc(n.kind)}">
      ${homeGlyph(n.kind)}
      <span class="home-need-text"><span class="home-need-line"><b title="${esc(n.title)}">${esc(n.title)}</b></span><span class="muted small" title="${esc(n.detail)}">${esc(n.detail)}</span></span>
      <span class="home-need-end">${age}${phone}${n.button ? homeNeedButton(homeDestination(n.button, d)) : ''}</span>
    </div>`;
  });
  const chips = needs.length ? `<span class="home-chip">${needs.length}</span>` : '';
  return `<section class="home-block" data-testid="home-needs-you" aria-label="${t('dashboard.what_needs_you')}">
    <h2 class="home-title home-title-lead">${t('dashboard.what_needs_you')}${chips}</h2>
    <div class="card home-needs">${rows.join('') || `<p class="muted small home-none">${t('dashboard.nothing_waits_for_you')}</p>`}</div>
  </section>`;
}

function homeBlocksHtml(d) {
  const blocks = homeCards().flatMap((card) => homeList(card.blocks?.(ownOf(d, card), d)));
  const active = blocks.find((b) => b.id === 'now');
  const runs = (d.daily || d.runs).filter((r) => (r.projectId || r.project_id || r.project?.id) === d.projectId && r.startedAt && window.TimeZone.dayKey(Date.parse(r.startedAt), window.TimeZone.current()) === d.today);
  const live = d.active.filter((r) => (r.projectId || r.project_id) === d.projectId && r.status === 'running');
  const prs = new Set(runs.filter((r) => r.pr?.state === 'merged').map((r) => r.pr.url || r.pr.number));
  const tokens = runs.reduce((sum, r) => sum + SessionCost.tokenFigure(r.tokens).total, 0);
  const cost = runs.reduce((sum, r) => sum + (Number(r.costUsd) || 0), 0);
  const time = new Date(d.updatedAt).toLocaleTimeString(window.I18n.getLanguage(), { timeZone: window.TimeZone.current(), hour: '2-digit', minute: '2-digit' });
  const stat = (key, value, hint) => `<div><span>${t(key)}</span><strong>${esc(String(value))}</strong><span>${esc(hint)}</span></div>`;
  return `<section class="home-block" data-testid="home-today"><h2 class="home-title">${t('dashboard.project_today')}<span class="small muted">${t('dashboard.project_updated', { time })}</span></h2>
    <div class="home-box home-stats">
    ${stat('dashboard.runs_today', runs.length, t('dashboard.n_runs_running', { count: live.length }))}
    ${stat('dashboard.pr_merged', prs.size, t('dashboard.today_scope'))}
    ${stat('dashboard.ai_usage', runs.length && runs.every((r) => r.costUnknown) ? '—' : fmtUsd(cost, runs.some((r) => r.costApprox || r.costUnknown || r.costPartial)), fmtTokCost(tokens))}
    </div></section>${active ? `<section class="home-block home-live-list">${active.html}</section>` : ''}`;
}

const homeEmptyHtml = (inbox = viewAvailable('inbox')) => `<div class="empty-state home-empty" data-testid="home-empty">
    <b>${t(inbox ? 'dashboard.welcome_three_steps_to_your_first' : 'dashboard.welcome_two_steps')}</b>
    <p class="muted">${t('dashboard.home_shows_the_flow_from_an')}</p>
    <div class="home-steps">
      <div class="home-step"><b>${t('dashboard.n1_create_a_project')}</b><span class="muted small">${t('dashboard.the_repository_or_folder_the_agents')}</span>
        <button type="button" class="btn primary" data-testid="home-empty-create-project" data-home-act="project">${t('dashboard.create_a_project')}</button></div>
      ${inbox ? `<div class="home-step"><b>${t('dashboard.n2_capture_a_first_idea')}</b><span class="muted small">${t('dashboard.a_line_in_the_inbox_is')}</span>
        <button type="button" class="btn" data-testid="home-empty-capture-idea" data-home-act="idea">${t('dashboard.capture_an_idea')}</button></div>` : ''}
      <div class="home-step"><b>${t(inbox ? 'dashboard.n3_run_a_workflow' : 'dashboard.n2_run_a_workflow')}</b><span class="muted small">${t('dashboard.pick_a_workflow_and_a_task')}</span>
        <button type="button" class="btn" data-testid="home-empty-run-workflow" data-home-act="run">${t('dashboard.run_a_workflow')}</button></div>
    </div>
  </div>`;

// the attributes a button of the overview may carry: the shell's and every card's actions
const homeActionAttrs = () => [...HOME_ACTIONS, ...homeCards().flatMap((card) => Object.keys(card.actions || {}))];

// The overview from what was read last (the gates are the window's own: always current).
function paintHome() {
  const d = homeView.data;
  const body = $('#home-body');
  const fresh = d && !state.projects.length && !state.runs.size && !d.runs.length;
  const html = !d ? `<p class="muted small home-none">${t('dashboard.loading')}</p>` : fresh ? homeEmptyHtml() : homeNeedsHtml(d) + homeStripHtml(d) + homeBlocksHtml(d);
  if (html === homeView.html) return;
  homeView.html = html;
  // the button in focus keeps it across the redraw
  const at = document.activeElement?.closest?.('#home-body') ? document.activeElement : null;
  const mark = at && homeActionAttrs().map((a) => [a, at.getAttribute(a)]).find(([, v]) => v != null);
  body.innerHTML = html;
  if (mark) [...body.querySelectorAll(`button[${mark[0]}]`)].find((b) => b.getAttribute(mark[0]) === mark[1])?.focus({ preventScroll: true });
}

// reload: read again even when the last read is recent (a setting changed what the cards read, #215)
function renderDashboard({ reload = false } = {}) {
  paintHome();
  if (reload || homeView.asked !== homeProject() || Date.now() - homeView.at > HOME_REFRESH_MS) loadHome().catch((e) => console.error('home:', e));
}

// The tab of the open view: Analytics on showView('analytics'), the Overview otherwise; without the
// Analytics screen (the analyser front not shipped) the tab is hidden.
function paintHomeTabs() {
  const analytics = state.view === 'analytics';
  $('#view-dashboard').classList.toggle('home-on-analytics', analytics);
  $('#home-overview').classList.toggle('hidden', analytics);
  $('#view-analytics').classList.toggle('hidden', !analytics);
  document.querySelectorAll('#view-dashboard [data-home-tab]').forEach((b) => {
    const on = (b.dataset.homeTab === 'analytics') === analytics;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
  });
  $('#view-dashboard [data-home-tab="analytics"]')?.classList.toggle('hidden', !viewRegistry.has('analytics'));
}

// A stage's count opens its screen on that stage (the card's `open`, else the screen).
function openHomeStage(id) {
  const stage = homeStages().find((s) => s.id === id);
  if (!stage) return;
  if (stage.open) stage.open(ownOf(homeView.data || {}, stage.card), homeView.data || {});
  else showView(stage.view);
}

// #566 one way back: a write-doc run's row opens its document in the Documents editor (the same names and rules), not
// the run screen; any other run its gate, or the run
function homeDocument(runId) {
  const r = state.runs.get(runId)?.run || homeView.data?.runs.find((row) => row.runId === runId);
  const inputs = r?.inputs || {};
  if (window.DocModel?.isWriteDocRun(r) && inputs.item && inputs.document && window.DocsActions) {
    return () => window.DocsActions.openDoc(inputs.item, inputs.document, { runId, projectId: r.projectId || null });
  }
}

function openHomeRun(runId) {
  const openDocument = homeDocument(runId);
  if (openDocument) return openDocument();
  return state.runs.has(runId) && pendingGates().some((g) => g.run_id === runId) ? openGateOf(runId) : showRun(runId);
}

function onHomeClick(e) {
  const tab = e.target.closest('[data-home-tab]');
  if (tab) return showView(tab.dataset.homeTab === 'analytics' ? 'analytics' : 'dashboard');
  const run = e.target.closest('[data-home-run]');
  if (run) return openHomeRun(run.dataset.homeRun);
  const act = e.target.closest('[data-home-act]')?.dataset.homeAct;
  // #644: the onboarding wizard when the build front registered it, the old dialog otherwise
  if (act === 'project') return window.Actions.call('openProjectWizard');
  if (act === 'idea') return viewAvailable('inbox') ? showView('inbox') : undefined;
  if (act === 'run') return openDrawer();
  const phase = e.target.closest('[data-home-phase]');
  if (phase) {
    homeView.phase = homeView.phase === phase.dataset.homePhase ? null : phase.dataset.homePhase;
    paintHome();
    return;
  }
  const stage = e.target.closest('[data-stage]');
  if (stage) return openHomeStage(stage.dataset.stage);
  // a card's button: the first card whose actions name the attribute
  for (const card of homeCards()) {
    for (const [attr, fn] of Object.entries(card.actions || {})) {
      const el = e.target.closest(`[${attr}]`);
      if (el) return fn(el.dataset?.[attr.replace(/^data-/, '').replace(/-([a-z])/g, (m, c) => c.toUpperCase())] ?? el.getAttribute(attr), ownOf(homeView.data || {}, card), homeView.data || {});
    }
  }
  return undefined;
}

registerView({
  id: 'dashboard',
  // #254: the menu's first entry, Home
  nav: { label: 'Dashboard', area: 'home', icon: window.Icons.icon('gauge') },
  // the only section shown before any showView: no `hidden`
  markup: () => `
      <section id="view-dashboard" class="view">
        <div class="home-main">
          <div class="home-head">
            <h1>${t('dashboard.home')}</h1>
            <div class="tabs page-tabs" role="tablist" aria-label="${t('dashboard.home')}"><button type="button" class="tab active" role="tab" aria-selected="true" data-home-tab="overview" data-testid="home-tab-overview">${t('dashboard.overview')}</button><button type="button" class="tab" role="tab" aria-selected="false" data-home-tab="analytics" data-testid="home-tab-analytics">${t('dashboard.analytics')}</button></div>
          </div>
          <div id="home-overview" class="home-overview" role="tabpanel">
            <div id="home-body"></div>
          </div>
          ${viewRegistry.get('analytics')?.panel?.() ||'<div id="view-analytics" class="hidden"></div>'}
        </div>
      </section>`,
  mount() {
    $('#view-dashboard').addEventListener('click', onHomeClick);
    // an open Home stays current without run events (a gate waiting in another app, the ages)
    setInterval(() => {
      if (state.view !== 'dashboard' || document.hidden) return;
      homeView.at = 0;
      renderDashboard();
    }, HOME_REFRESH_MS);
    // the start screen's sidebar entry starts highlighted, as showView would
    $('nav.sidebar [data-view="dashboard"]').classList.toggle('active', state.view === 'dashboard');
  },
  show() {
    paintHomeTabs();
    homeView.html = null;
    homeView.at = 0; // opened: read again
    renderDashboard();
  },
});
// #245: what the frame (boot, the header, Developer mode), the usage widget and the Analytics tab ask of
// Home, through actions.js: renderHome({ reload }) draws and reads, paintHome redraws what was read,
// paintHomeTabs the Overview / Analytics tabs
Actions.register('renderHome', renderDashboard);
Actions.register('paintHome', paintHome);
Actions.register('paintHomeTabs', paintHomeTabs);
