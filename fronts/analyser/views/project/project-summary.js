/* global api */
// A project's Summary tab (the project screen's tabs: the first one, a panel of the other tabs): a grid of
// cards, each the short answer of a tab with its "Open" (data-pv-goto, routed by project.js):
// - Quality (project-summary-quality): the Oracle report's verdict in one sentence, the top 3 findings with
//   their score, the Danger Zone count, the findings open and filed (api.architectureReport, architectureFacts);
// - Security (project-summary-security, #154): the open findings per severity, the 3 worst, how many are new or
//   have an issue, the last run and the tools to update (ProjectSecurity.summary); before any run, how many
//   tools apply;
// - Reports (project-summary-reports): each analysis seed with its status in the Reports tab's words and how many
//   need an update (api.listSeeds, ProjectSeeds.statusOf / isStale);
// - Conflicts (project-summary-conflicts): the 3 files most runs edited in the last 30 days, their runs and share,
//   the merge conflicts that named them (api.getRepositoryPerformance);
// - Recent runs (project-summary-runs): the page's first 4 runs (the Runs tab's list, already read), a click
//   opens the run (showRun); each run is one button, so its title is plain text (#515: runTitleHtml's rename
//   pencil is a button, and a browser closes the row at a button inside it);
// - City (project-summary-city): what the city shows, and its door;
// - Project (project-summary-project, #project-info): folder, repository, commits not pushed, the default
//   workflow, and "Configure" for the Settings tab.
// Read once per project page (show(pv, box, { reload }) again on the way back) and drawn as each answer arrives;
// a failed read leaves its card with a short line. onData(cb) tells project.js the reports' count for the sidebar.
// Uses app.js globals at call time: api, esc, t, fmtNum, StatusPill, runTitle, stepName, dateOf.
// Browser: window.ProjectSummary.
(() => {
  const DAY = 864e5;
  const RUNS = 4;
  const TOP = 3;
  let cur = null; // { id, box, pv, quality, reports, conflicts, seq }
  let onDataCb = null;

  const iso = (d) => d.toISOString().slice(0, 10);
  const plural = (n, key) => t(key, { count: n });
  const pct = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`);
  const sevClass = (s) => (['high', 'medium', 'low'].includes(s) ? `sev-${s}` : 'sev-low');
  const target = (f) => {
    const files = f.files || [];
    return files.length ? `${files[0].path}${files.length > 1 ? ` +${files.length - 1}` : ''}` : f.kind || '';
  };

  const card = (id, title, goto, body, extra = '') => `<section class="card pv-sum-card" data-testid="project-summary-${id}" aria-label="${esc(title)}">
      <header class="pv-sum-head"><h3>${esc(title)}</h3>${extra}<span class="spacer"></span>
        <button type="button" class="link-btn" data-pv-goto="${goto}" data-testid="project-summary-open-${id}">${t('project_summary.open')}</button></header>
      ${body}
    </section>`;
  const loading = () => `<p class="small muted" role="status">${t('project_summary.reading')}</p>`;
  const failed = () => `<p class="small muted">${t('project_summary.could_not_read')}</p>`;

  function qualityHtml() {
    const q = cur.quality;
    if (q === null) return loading();
    if (!q) return failed();
    const report = q.view?.report;
    if (!report) return `<p class="small muted">${t('project_summary.quality_never')}</p>`;
    const danger = q.facts?.model?.complexity?.status === 'measured' ? q.facts.model.danger_zone || [] : null;
    const ranked = ArchitectureFactsView.rankFindings(q.view.findings || [], danger || []);
    const open = ranked.filter((f) => !f.filed).length;
    const risks = ranked.slice(0, TOP).map((f) => `<li class="pv-sum-risk ${sevClass(f.severity)}"><span class="arch-score">${f.score}</span>
        <span class="mono small text-cut" title="${esc(target(f))}">${esc(target(f))}</span></li>`).join('');
    const facts = [
      danger ? t('project_summary.quality_danger', { count: danger.length }) : '',
      plural(open, 'project_summary.quality_open'),
      ranked.length - open ? plural(ranked.length - open, 'project_summary.quality_filed') : '',
    ].filter(Boolean).map((s) => `<span>${esc(s)}</span>`).join('');
    return `<p class="pv-sum-verdict" title="${esc(report.report?.summary || '')}">${esc(ArchitectureFactsView.firstSentence(report.report?.summary || ''))}</p>
      ${risks ? `<ol class="pv-sum-list">${risks}</ol>` : ''}
      <p class="row small muted pv-sum-facts">${facts}</p>`;
  }

  function securityHtml() {
    const s = cur.security;
    const V = window.ProjectSecurityView;
    if (s === null) return loading();
    if (!s || !V) return failed();
    if (!s.ran) return `<p class="small muted" data-testid="project-summary-security-never">${plural(s.tools, 'project_security.summary_never')}</p>`;
    const c = s.counts;
    const foot = [
      c.new ? plural(c.new, 'project_security.summary_new') : '',
      plural(c.filed, 'project_security.summary_filed'),
      s.lastRun ? t('project_security.last_run', { date: dateOf(s.lastRun) }) : '',
    ].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('');
    const staleTools = s.staleTools ? `<span class="warn-text">${esc(plural(s.staleTools, 'project_security.stale_tools'))}</span>` : '';
    if (!c.open) return `<p class="pv-sum-verdict" data-testid="project-summary-security-none">${t('project_security.empty_title')}</p><p class="row small muted pv-sum-facts">${foot}${staleTools}</p>`;
    const sevs = V.SEVERITIES.filter((sev) => c.severity[sev]).map((sev) => `<span class="psec-sum-sev sev-${sev}"><span class="psec-sq" aria-hidden="true"></span>${c.severity[sev]} ${esc(V.sevLabel(sev).toLowerCase())}</span>`).join('');
    const top = s.findings.filter((f) => f.state === 'new' || f.state === 'known').slice(0, TOP).map((f) => `<li class="pv-sum-row sev-${esc(f.severity)}"><span class="badge psec-sev">${esc(V.sevLabel(f.severity))}</span>
        <span class="mono small psec-sum-target">${esc(V.target(f))}</span><span class="small muted text-cut" title="${esc(V.titleOf(f))}">${esc(V.titleOf(f))}</span></li>`).join('');
    return `<p class="row psec-sum-sevs" data-testid="project-summary-security-counts">${sevs}</p>
      <ol class="pv-sum-list">${top}</ol>
      <p class="row small muted pv-sum-facts">${foot}${staleTools}</p>`;
  }

  function reportsHtml() {
    const rows = cur.reports;
    if (rows === null) return loading();
    if (!rows) return failed();
    if (!rows.length) return `<p class="small muted">${t('project_seeds.no_analysis_seed')}</p>`;
    const list = rows.map((r) => {
      const [status, cls] = window.ProjectSeeds?.statusOf?.(r) || ['', ''];
      return `<li class="pv-sum-row"><span class="text-cut" title="${esc(r.name)}">${esc(r.name)}</span><span class="badge ${cls}" title="${esc(status)}">${esc(status)}</span></li>`;
    }).join('');
    const stale = rows.filter((r) => window.ProjectSeeds?.isStale?.(r)).length;
    return `<ul class="pv-sum-list pv-sum-reports">${list}</ul>
      <p class="small muted">${stale ? plural(stale, 'project_summary.reports_stale') : t('project_summary.reports_up_to_date')}</p>`;
  }

  function conflictsHtml() {
    const p = cur.conflicts;
    if (p === null) return loading();
    if (!p) return failed();
    if (p.project?.isGit === false) return `<p class="small muted">${t('project_summary.conflicts_not_git')}</p>`;
    const files = [...(p.files || [])].sort((a, b) => b.runs - a.runs).slice(0, TOP);
    if (!files.length) return `<p class="small muted">${t('project_summary.conflicts_none')}</p>`;
    const named = (file) => (p.conflicts || []).filter((c) => (c.files || []).includes(file)).length;
    const rows = files.map((f) => `<li class="pv-sum-row"><span class="mono small text-cut" title="${esc(f.file)}">${esc(f.file)}</span>
        <span class="small muted">${esc(plural(f.runs, 'project_conflict_map.runs_count'))} · ${pct(f.share)}</span>
        ${named(f.file) ? `<span class="badge warn">${esc(plural(named(f.file), 'project_conflict_map.conflicts_count'))}</span>` : ''}</li>`).join('');
    return `<ul class="pv-sum-list">${rows}</ul>`;
  }

  function runsHtml() {
    const runs = cur.pv?.runs;
    if (runs == null) return loading();
    if (!runs.length) return `<p class="small muted">${t('project.no_workflows_have_run_in_this')}</p>`;
    const name = (r) => stepName(String(r.workflow || r.file || 'workflow').replace(/\.ya?ml$/i, ''));
    return `<ul class="pv-sum-list pv-sum-runs">${runs.slice(0, RUNS).map((r) => `<li><button type="button" class="pv-sum-run" data-pv-run="${esc(r.runId)}" data-pv-run-workflow="${esc(r.workflow || '')}" data-testid="project-summary-run">
        ${StatusPill.runPill(r.status, r.resumedBy)}
        <span class="pv-sum-run-title text-cut" title="${esc(runTitle(r))}">${esc(runTitle(r))}</span>
        <span class="small muted">${esc(name(r))}</span>
        <span class="small muted">${r.startedAt ? esc(dateOf(r.startedAt)) : ''}</span>
      </button></li>`).join('')}</ul>`;
  }

  function projectHtml() {
    const pv = cur.pv;
    const p = pv?.project;
    const local = pv?.local;
    const def = p?.defaultWorkflow ? String(p.defaultWorkflow).replace(/\.ya?ml$/i, '') : '';
    return `<dl class="kv" id="project-info">
      <dt>${t('project.folder')}</dt><dd class="${p && !p.exists ? 'warn-text' : ''}">${esc(p?.folder || '—')}${p && !p.exists ? t('project.not_found') : ''}</dd>
      <dt>${t('project.repository')}</dt><dd>${esc(p?.repo || '—')}</dd>
      ${def ? `<dt>${t('project_summary.default_workflow')}</dt><dd>${esc(stepName(def))}</dd>` : ''}
      ${local?.ahead > 0 ? `<dt>${t('project.not_pushed')}</dt><dd class="warn-text">${t(local.issues?.length ? 'project.commits_on_local_base_closes' : 'project.commits_on_local_base', { count: local.ahead, base: esc(local.base), issues: esc((local.issues || []).map((n) => `#${n}`).join(', ')) })}</dd>` : ''}
    </dl>`;
  }

  function render() {
    if (!cur?.box) return;
    cur.box.innerHTML = `<div class="pv-sum-grid" data-testid="project-summary">
      ${card('quality', t('project.tab_quality'), 'quality', qualityHtml())}
      ${card('security', t('project.tab_security'), 'security', securityHtml())}
      ${card('reports', t('project.tab_reports'), 'reports', reportsHtml())}
      ${card('conflicts', t('project.conflict_map'), 'code:conflicts', conflictsHtml(), `<span class="small muted">${t('project_summary.last_30_days')}</span>`)}
      <div class="pv-sum-wide">${card('runs', t('project_summary.recent_runs'), 'runs', runsHtml())}</div>
      ${card('city', t('project.city'), 'code:city', `<p class="small muted">${t('project_summary.city_text')}</p>`)}
      ${card('project', t('project.project'), 'settings', projectHtml())}
    </div>`;
  }

  async function load() {
    const c = cur;
    const seq = ++c.seq;
    const to = new Date();
    const from = new Date(to.getTime() - 30 * DAY);
    const settle = (p) => Promise.resolve().then(() => p()).then((v) => v, () => undefined);
    const quality = Promise.all([settle(() => api.architectureReport(c.id, {})), settle(() => api.architectureFacts(c.id, {}))]).then(([view, facts]) => {
      if (cur !== c || seq !== c.seq) return;
      c.quality = view === undefined ? undefined : { view, facts };
      render();
    });
    const reports = settle(() => api.listSeeds({ projectId: c.id })).then((rows) => {
      if (cur !== c || seq !== c.seq) return;
      c.reports = Array.isArray(rows) ? rows : undefined;
      onDataCb?.({ id: c.id, stale: (c.reports || []).filter((r) => window.ProjectSeeds?.isStale?.(r)).length });
      render();
    });
    const conflicts = settle(() => api.getRepositoryPerformance({ projectId: c.id, from: iso(from), to: iso(to) })).then((perf) => {
      if (cur !== c || seq !== c.seq) return;
      c.conflicts = perf || undefined;
      render();
    });
    const security = Promise.resolve(window.ProjectSecurity?.summary(c.id)).then((s) => {
      if (cur !== c || seq !== c.seq) return;
      c.security = s || undefined;
      if (s) onDataCb?.({ id: c.id, open: s.counts.open, worst: s.counts.worst });
      render();
    });
    await Promise.all([quality, reports, conflicts, security]);
  }

  /** Draws the Summary of the page `pv` into `box`; reads its answers on a project's first show or when `reload`. */
  function show(pv, box, { reload = false } = {}) {
    if (cur?.id !== pv.id || reload) {
      cur = { id: pv.id, box, pv, quality: null, reports: null, conflicts: null, security: null, seq: cur?.id === pv.id ? cur.seq : 0 };
      cur.box = box;
      render();
      load();
      return;
    }
    Object.assign(cur, { box, pv });
    render();
  }

  /** A click on a recent run: the Run screen; true when it was the Summary's. */
  function onClick(e) {
    const run = e.target.closest('[data-pv-run]'); // (only the Summary's runs carry it)
    if (!run) return false;
    showRun(run.dataset.pvRun, { workflow: run.dataset.pvRunWorkflow || undefined });
    return true;
  }

  window.ProjectSummary = {
    onClick,
    onData: (cb) => { onDataCb = cb; },
    show,
  };
})();
