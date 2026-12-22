/* global api, errMsg, esc, showToast, state, t */
// The imports' progress (#641, #724, #732) and what the rest of the app asks of it. Subscribed to onboarding:changed
// (api.onOnboardingChanged) as it loads; window.ProjectImportTray = { analyzing(projectId), name(projectId, name), refresh() }:
// - #onboarding-tray (data-testid="onboarding-tray"): one tray-item per imported project (data-project, data-status = the
//   engine's status), its name, a running one tray-spinner, and when failed (or a paid job failed, #725) the reason and
//   Retry (api.retryOnboarding); a finished one can be dismissed. Hidden while the import is open (it shows the progress
//   itself): refresh() as it opens and closes; #773: a blocked one (tools missing) names them (tray-missing-tools) and
//   tray-open-tools opens the import at their list (ProjectImport.open({ projectId, tools: true }));
// - #724: a finished import (ready / analyzed, no paid job failed) leaves the tray LEAVE_MS later with the toast
//   "<name> imported" and Open the project (Actions openProject); none when the import showed that project as it finished
//   or shows it still. Running again or failed meanwhile, it stays;
// - #732: the Projects list (state.projects, read by the start panel, the backlog's pickers, the header) is read again when
//   a project shows up and at each status change (its clone done: its folder);
// - #846: analyzing(projectId) is true while that project is copied or analysed: the Start panel then refuses to analyse it.
// - #721: the engine back after a restart (api.onReconnect), the imports still copying or analysing are read again
//   (api.onboardingStatus: the engine resumes a cut analysis); an analysed one says what its analyses cost (tray-cost, and
//   the "imported" toast), from the jobs' costUsd.
// Uses app.js globals (api, errMsg, esc, showToast, state, t), window.Actions, window.OnboardingModel and window.ProjectImport.

(function () {
  const LEAVE_MS = 5000;
  const ACTIVE = ['cloning', 'analyzing'];
  const PAID = ['projectMap'];
  /** @type {any} */
  let tray = null;
  const names = new Map(); // projectId → the name shown in the import (the event carries no name)
  const states = new Map(); // projectId → the engine's last state, in arrival order

  const failedPaid = (s) => PAID.find((id) => s?.jobs?.[id]?.status === 'failed') || null;
  // #721: what the analyses really cost once they ended (the jobs' costUsd, the only figure they report), null when none says
  const COSTED = ['profile', 'projectMap'];
  function spentOf(s) {
    if (s?.status !== 'analyzed') return null;
    const costs = COSTED.map((id) => s.jobs?.[id]?.costUsd).filter((c) => Number.isFinite(c));
    return costs.length ? costs.reduce((a, b) => a + b, 0) : null;
  }
  const jobReason = (job) => { const f = window.OnboardingModel.jobFailure(job, t('onboarding.no_reason')); return t(f.key, f.params); };
  const shownInImport = (pid) => window.ProjectImport?.projectId?.() === pid;
  const leaving = new Map(); // projectId → the timer that takes a finished import out of the tray

  const isDone = (s) => ['ready', 'analyzed'].includes(s.status) && !failedPaid(s);
  function scheduleLeave(s) {
    const pid = s.projectId;
    if (!isDone(s)) {
      clearTimeout(leaving.get(pid));
      leaving.delete(pid);
      return;
    }
    if (leaving.has(pid)) return;
    // the import showed it when it finished (or still shows it 5 s later): no toast either way
    const notify = !shownInImport(pid);
    leaving.set(pid, setTimeout(() => {
      leaving.delete(pid);
      if (!states.has(pid) || !isDone(states.get(pid))) return;
      const spent = spentOf(states.get(pid));
      states.delete(pid);
      render();
      if (!notify || shownInImport(pid)) return;
      const name = names.get(pid) || pid;
      showToast(t('onboarding.imported', { name }), spent == null ? '' : t('onboarding.tray_spent', { cost: window.I18n.formatCost(spent) }), null, null, {
        action: { label: t('onboarding.open_project'), run: () => window.Actions.call('openProject', pid) },
      });
    }, LEAVE_MS));
  }

  function render() {
    if (!tray) {
      tray = document.createElement('aside');
      tray.setAttribute('id', 'onboarding-tray');
      tray.setAttribute('data-testid', 'onboarding-tray');
      tray.setAttribute('aria-live', 'polite');
      tray.setAttribute('aria-label', t('onboarding.tray_title'));
      tray.className = 'onboarding-tray';
      tray.addEventListener('click', onClick);
      document.body.appendChild(tray);
    }
    tray.hidden = !!window.ProjectImport?.isOpen?.() || states.size === 0;
    const item = (s) => {
      const name = names.get(s.projectId) || s.projectId;
      // #725: a failed paid analysis (the onboarding analyzed) says why too, with its Retry
      const job = s.status === 'failed' ? null : failedPaid(s);
      const why = s.status === 'failed' ? (s.reason || t('onboarding.no_reason')) : job ? jobReason(s.jobs[job]) : '';
      const failed = why
        ? `<p class="small tray-reason"${job ? ` title="${esc(s.jobs[job].error || '')}"` : ''}>${esc(why)}</p>
           <button type="button" class="btn small" data-act="retry" data-project="${esc(s.projectId)}">${esc(t('onboarding.retry'))}</button>` : '';
      const dismiss = ACTIVE.includes(s.status) ? ''
        : `<button type="button" class="btn ghost small tray-dismiss" data-act="dismiss" data-project="${esc(s.projectId)}" aria-label="${esc(t('onboarding.dismiss', { name }))}">${window.Icons.icon('close')}</button>`;
      const spent = spentOf(s);
      const cost = spent == null ? '' : `<p class="small muted tray-cost" data-testid="tray-cost">${esc(t('onboarding.tray_spent', { cost: window.I18n.formatCost(spent) }))}</p>`;
      // #773: what is missing, and the import opened at its list (the install and Check again are there)
      const tools = s.status === 'blocked' ? (s.missingTools || []).map((m) => m.runtime || m.tool) : [];
      const missing = tools.length ? `<p class="small tray-reason" data-testid="tray-missing-tools">${esc(t('onboarding.tray_missing', { tools: tools.join(', ') }))}</p>
           <button type="button" class="btn small" data-act="tools" data-testid="tray-open-tools" data-project="${esc(s.projectId)}">${esc(t('onboarding.tray_open_tools'))}</button>` : '';
      return `<li class="tray-item" data-testid="tray-item" data-project="${esc(s.projectId)}" data-status="${esc(s.status)}">
          <div class="tray-head">${ACTIVE.includes(s.status) ? '<span class="spinner" data-testid="tray-spinner" aria-hidden="true"></span>' : ''}<strong class="tray-name" title="${esc(name)}">${esc(name)}</strong><span class="badge status-${esc(s.status)}">${esc(t(`onboarding.status_${s.status}`))}</span>${dismiss}</div>
          ${cost}${failed}${missing}
        </li>`;
    };
    tray.innerHTML = `<h3 class="tray-title">${esc(t('onboarding.tray_title'))}</h3>
      <ul class="tray-items">${[...states.values()].reverse().map(item).join('')}</ul>`;
  }

  async function onClick(e) {
    const btn = e.target?.closest?.('[data-act]');
    const id = btn?.dataset.project;
    if (!id) return;
    if (btn.dataset.act === 'dismiss') { states.delete(id); render(); return; }
    if (btn.dataset.act === 'tools') { window.ProjectImport?.open?.({ projectId: id, tools: true }); return; }
    if (btn.dataset.act !== 'retry') return;
    try {
      remember(await api.retryOnboarding(id));
    } catch (err) {
      showToast(t('onboarding.action_failed'), errMsg(err));
    }
  }

  // the import opened or closed: only a tray that exists follows (none before the first import)
  const refresh = () => { if (tray) render(); };

  function remember(s) {
    if (!s?.projectId) return;
    states.delete(s.projectId);
    states.set(s.projectId, s);
    if (s.name && !names.has(s.projectId)) names.set(s.projectId, s.name);
    scheduleLeave(s);
    render();
  }

  // #732: the list read again when a project shows up and at each status change; only the latest read applies (an older
  // answer arriving late never wins)
  const listedStatus = new Map(); // projectId → the status the list was last read at
  let listReads = 0;
  async function refreshProjectList(ev) {
    if (!ev?.projectId || listedStatus.get(ev.projectId) === ev.status) return;
    listedStatus.set(ev.projectId, ev.status);
    const read = ++listReads;
    let list;
    try { list = await api.listProjects(); } catch { return; } // the list stays as it was
    if (read !== listReads || !Array.isArray(list)) return;
    state.projects = list;
    const fresh = list.find((p) => p.id === ev.projectId);
    if (fresh && state.pv?.id === fresh.id && state.pv.project) state.pv.project = { ...state.pv.project, ...fresh };
    window.CurrentProject?.refresh?.();
    if (state.view === 'projects') window.ProjectsView?.render?.(); // the open Projects screen draws its cards again
  }

  if (typeof window.api?.onOnboardingChanged === 'function') {
    window.api.onOnboardingChanged(remember);
    window.api.onOnboardingChanged(refreshProjectList);
  }
  // #721: the engine back (restarted): each import the tray shows as copying or analysing is read again, so it shows the
  // analysis the new engine resumed, or its failure with Retry, without a page reload
  window.api?.onReconnect?.(() => {
    for (const [pid, s] of states) {
      if (ACTIVE.includes(s.status)) Promise.resolve().then(() => api.onboardingStatus(pid)).then(remember, () => {});
    }
  });

  window.ProjectImportTray = {
    analyzing: (projectId) => ACTIVE.includes(states.get(projectId)?.status),
    name: (projectId, name) => names.set(projectId, name),
    refresh,
  };
})();
