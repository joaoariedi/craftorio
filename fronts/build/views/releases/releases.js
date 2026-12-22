// @ts-check
// Releases screen (#260, redesigned in #270; Code & Build › Releases): for the project chosen in the header,
// everything comes from window.ReleasesSource (releases-source.js: the engine's releases:overview, built by
// packages/engine/domains/releases/release-overview.js). Top to bottom: the indicators; the steps of the
// release; what comes next, drawn by the project's release flow (milestone: the roadmap's release and its
// progress, the version with its reason, the issues, the notes and "Ready to ship?"; per_merge: the release
// going out and the merges queued; train: the next departure; rc_stable: the candidates since the stable,
// each with Hold and Promote to stable); the shipped releases as a timeline (#46: another product's
// release says which, and is never the latest). "Compare" opens a second page: any two releases, or a
// release and the next.
// The buttons are the engine's release channels (ACTIONS): run the checks (releases:start, confirmed unless
// simulated), the notes (releases:notes, saved when the field is left; Regenerate empties them), Hold and
// Promote (releases:hold / releases:promote, this view's dialog, #489), a release's run summary
// (releases:summary, #290), the map (#376), the roadmap. What the engine does not keep yet (the train's
// schedule, #269; a release per merge) says so in a toast. #436: the last releases above the version and
// "Suggest version" (window.ReleaseName).
// #274: the timeline holds the project's existing releases too (its tags and platform releases, `source: imported`:
// no runs, cost or tests, "—"; a link to the platform's release; the owner's merged PRs it shipped), shown a page at
// a time (Show more), with Refresh (releases:overview read again with `refresh`). A fork's are its upstream's
// ("Releases of owner/repo", read only): Run checks is off, saying why. The release candidates (#489): the newest
// three as cards (issues as the first few and "+N", the run as a short link), the older ones a compact list behind
// a button; Hold on each, Promote on the newest not on hold (another one's in its "⋯" menu).
// The flow is the project's own (its release workflow's variant), from the engine.
// #286: under the steps, the "Release process" card (release-process, processHtml): the flow read from the
// project's files (ReleasesSource.loadProcess, releases:analysis, read-only and offline) in release-process-flow,
// one release-process-finding data-finding per gap or risk with Apply (releases:apply-suggestion: an issue of type
// ci with the suggested change), then release-process-filed naming the issue (#n).
// Registers itself with registerView (view-registry.js); uses app.js globals ($, esc, t, dateOf, uiLocale,
// showToast, markdownHtml, confirmDialog, developerMode, simulationMode, showView) and window.CurrentProject,
// window.showRun, window.ReleaseName, window.ProjectCityRelease.

(() => {
  const NEXT = '__next__';
  /** @type {{ data: any, flow: string | null, filter: string, notesTab: string, page: string, base: string | null, target: string | null, open: Record<string, string>, summaries: Record<string, string>, summaryErrors: Record<string, string>, promote: any, busy: boolean, version: string | null, from: string | null, loadedKey: string, shown: number, rcAll: boolean, process: any, filed: Record<string, number>, applying: Record<string, boolean> }} */
  const lab = { data: null, flow: null, filter: 'all', notesTab: 'preview', page: 'main', base: null, target: null, open: {}, summaries: {}, summaryErrors: {}, promote: null, busy: false, version: null, from: null, loadedKey: '', shown: 0, rcAll: false, process: null, filed: {}, applying: {} };
  // #274: the releases the timeline shows at first, and each Show more adds
  const PAGE = 20;
  const source = () => window.ReleasesSource;
  const dash = '—';
  const BUMPS = ['patch', 'minor', 'major'];
  // a version as shown: one leading "v" (a recorded "v1.6.0" never becomes "vv1.6.0")
  const vname = (s) => `v${String(s || '').replace(/^v/i, '')}`;
  // the version the release checks start with: the owner's (typed or picked), else the roadmap's name, else the suggestion
  const versionField = (v) => (lab.version != null ? lab.version : v.named || v.suggested || '');
  // #500: the branch the release starts from: the owner's (typed), else the project's default branch (next.base)
  const fromField = (n) => (lab.from != null ? lab.from : n.base || '');
  // #314: "Tag: v0.3.0", the tag Ship creates for the name in the field (the repository's tag prefix, next.tagPrefix:
  // ReleaseVersion.releaseTag, the engine's own rule); '' for an empty name (the run is then release-<run id>)
  const tagPreview = (name) => {
    const tag = window.ReleaseVersion ? window.ReleaseVersion.releaseTag(name, lab.data?.next?.tagPrefix ?? null) : String(name || '').trim();
    return tag ? t('releases_screen.tag_preview', { tag }) : '';
  };
  const tagPreviewHtml = (name) => {
    const prefix = lab.data?.next?.tagPrefix;
    const tip = prefix ? ` title="${esc(t('releases_screen.tag_preview_tip', { prefix }))}"` : '';
    return `<span id="rel-version-tag" class="mono muted small" data-testid="rl-release-tag"${tip}>${esc(tagPreview(name))}</span>`;
  };
  const showTagPreview = (name) => { const el = $('#rel-version-tag'); if (el) el.textContent = tagPreview(name); };

  const money = (n) => new Intl.NumberFormat(uiLocale(), { style: 'currency', currency: 'USD' }).format(Number(n) || 0);
  const num = (n) => new Intl.NumberFormat(uiLocale()).format(Number(n) || 0);
  const pct = (part, whole) => (whole ? Math.max(2, Math.round((part / whole) * 100)) : 0);
  const issueById = (n) => (lab.data?.next?.issues || []).find((i) => i.number === n);
  const KIND_TONE = { bug: 'red', enhancement: 'info', breaking: 'orange', security: 'orange' };
  const AREA_TONE = ['accent', 'purple', 'green', 'amber', 'info'];

  const chip = (text, tone = '') => `<span class="rl-chip${tone ? ` rl-${tone}` : ''}">${text}</span>`;
  // blocked: the reason the action cannot run now (the button is disabled and says why)
  const actBtn = (label, name, cls = '', arg = '', blocked = '') => `<button type="button" class="btn sm ${cls}" data-rl-action="${esc(name)}"${arg ? ` data-rl-arg="${esc(arg)}"` : ''}${blocked ? ` disabled title="${esc(blocked)}"` : ''}>${label}</button>`;
  // the next release has nothing since the last one (releases:overview's next.nothing): why its actions are off
  // #274: a fork's releases are its upstream's: no release run starts here either
  const nothingReason = (n) => (n?.nothing ? t('releases_screen.nothing_to_release_blocked', { version: `v${n.nothing.version}` })
    : lab.data?.upstream ? t('releases_screen.fork_no_release', { repo: lab.data.upstream.repo }) : '');
  // the local main behind origin: its release would be refused at Ship (update it first, Backlog › Update)
  const startReason = (n) => nothingReason(n) || (n?.behind ? t('releases_screen.base_behind_blocked', { count: n.behind }) : '');
  const bar = (value, tone) => `<div class="rl-bar"><div class="rl-bar-fill rl-bg-${tone}" style="width:${value}%"></div></div>`;

  // ---- header, indicators, steps ------------------------------------------------------------------

  function headHtml(d) {
    return `
      <div class="page-head rl-head">
        <div>
          <div class="rl-row"><h1>${t('releases_screen.title')}</h1>${chip(esc(d.projectId))}</div>
          <p class="muted small">${t('releases_screen.subtitle')}</p>
        </div>
        <span class="spacer"></span>
        ${chip(esc(t('releases_screen.flow_chip', { flow: t(`releases_screen.flow_${lab.flow}`) })))}
        ${lab.flow !== 'rc_stable' ? `<button type="button" class="btn sm" data-testid="release-flow-switch" data-rl-action="flow-switch" title="${esc(t('releases_screen.flow_switch_tip'))}">${esc(t('releases_screen.flow_switch'))}</button>` : ''}
        ${d.stable ? `<span class="rl-chip rl-green rl-lg" data-testid="rl-stable">${t('releases_screen.stable_latest', { version: esc(d.stable.version) })}</span>` : ''}
        ${actBtn(t('releases_screen.project_map'), 'map', '', d.releases[0]?.tag || '')}
      </div>
      `;
  }


  function kpisHtml(d) {
    const value = (k) => (k.value == null ? dash : k.unit === 'usd' ? money(k.value) : k.unit === 'issues' ? t('releases_screen.issues_count', { count: k.value }) : k.unit === 'tests' ? `${num(k.value)} ✔` : esc(k.value));
    const hint = (k) => {
      const p = { ...(k.hintParams || {}) };
      if (p.perIssue != null) p.perIssue = money(p.perIssue);
      for (const n of ['unit', 'e2e', 'delta']) if (p[n] != null) p[n] = num(p[n]);
      return esc(t(`releases_screen.kpi_${k.hint}`, p));
    };
    return `<section class="rl-kpis" aria-label="${t('releases_screen.indicators')}" data-testid="rl-kpis">${d.kpis.map((k) => `
      <div class="rl-card rl-kpi"><div class="rl-lbl">${esc(t(`releases_screen.kpi_${k.id}`))}</div>
        <div class="rl-kpi-value${k.tone === 'ok' ? ' rl-text-green' : ''}">${value(k)}</div><div class="muted small">${hint(k)}</div></div>`).join('')}</section>`;
  }

  // the release run's suites in the "Ready to ship?" panel: "Unit: passed (812) · E2E: running"
  function suitesText(suites) {
    const one = (label, s) => {
      const counts = s.passed != null || s.failed != null ? ` (${t('releases_screen.suite_counts', { passed: s.passed ?? 0, failed: s.failed ?? 0 })})` : '';
      return `${esc(label)}: ${esc(t(`releases_screen.suite_state_${s.state}`))}${esc(counts)}`;
    };
    return `${one(t('releases_screen.unit'), suites.unit)} · ${one(t('releases_screen.e2e'), suites.e2e)}`;
  }

  // the steps of the release in this flow, and the index of the current one at each moment of the release run
  // (runMoment): idle (no run; rc_stable with candidates waiting: the night train), checks, ship (its Ship gate)
  // and after (a gate after Ship: the push or the release CI failed)
  const STEPS = {
    milestone: { steps: ['merges', 'version_notes', 'checks', 'ship', 'stable'], idle: 1, checks: 2, ship: 3, after: 3 },
    per_merge: { steps: ['merge', 'checks', 'tag_notes', 'push'], idle: 0, checks: 1, ship: 2, after: 3 },
    train: { steps: ['boarding', 'boarding_closes', 'checks', 'departure'], idle: 0, checks: 2, ship: 3, after: 3 },
    rc_stable: { steps: ['merge', 'rc_built', 'night_train', 'promote'], idle: 0, checks: 1, ship: 1, after: 1, waitingCandidates: 2 },
  };
  const AFTER_SHIP = ['ship_failed', 'release_ci_failed'];
  // releases:overview's run: none, running (gate null), or waiting at the gate `gate` (the step id); an engine
  // that does not say which gate meant the Ship gate. A gate of the checks (regression_failed, suite_blocked)
  // stays on the checks.
  function runMoment(run) {
    if (!run) return 'idle';
    if (run.gate === 'ship' || (run.waiting && !run.gate)) return 'ship';
    return AFTER_SHIP.includes(run.gate) ? 'after' : 'checks';
  }
  function currentStep(d) {
    const flow = STEPS[lab.flow];
    const moment = runMoment(d?.run);
    if (moment === 'idle' && flow.waitingCandidates != null && d?.flows?.rc_stable?.candidates?.length) return flow.waitingCandidates;
    return flow[moment];
  }

  function stepsHtml(d) {
    const { steps } = STEPS[lab.flow];
    const at = currentStep(d);
    const runLink = d?.run?.runId ? ` ${actBtn(t('releases_screen.open_run'), 'open-run', 'rl-step-run', d.run.runId)}` : '';
    return `<section class="rl-card rl-steps" aria-label="${t('releases_screen.steps')}" data-testid="rl-steps">${steps.map((s, k) => {
      const st = k < at ? 'done' : k === at ? 'now' : 'todo';
      return `${k ? `<span class="rl-step-line rl-${st}"></span>` : ''}<div class="rl-step rl-${st}" data-step="${s}">
        <span class="rl-dot">${st === 'done' ? '✓' : k + 1}</span>
        <div><b>${esc(t(`releases_screen.step_${s}`))}</b><div class="small ${st === 'now' ? 'rl-text-accent' : 'muted'}">${esc(st === 'now' ? t('releases_screen.you_are_here') : t(`releases_screen.step_${s}_hint`))}${st === 'now' ? runLink : ''}</div></div></div>`;
    }).join('')}</section>`;
  }

  // ---- the next release (the roadmap's milestone) ---------------------------------------------------

  function versionHtml(v, { compact = false } = {}) {
    if (!BUMPS.includes(v.bump)) {
      return `<div class="rl-why" data-testid="rl-version-reason"><div class="rl-why-text"><b>${t('releases_screen.why_version', { version: esc(v.suggested || dash) })}</b>
        <span>${esc(v.bump === 'first' ? t('releases_screen.reason_first') : v.bump === 'none' && v.reason && window.ReleaseVersion ? ReleaseVersion.reasonText(v.reason) : t('releases_screen.reason_not_version', { last: v.last || '' }))}</span></div></div>`;
    }
    const counts = [
      chip(`${t('releases_screen.label_breaking')} · ${v.counts.breaking}`, 'red'),
      chip(`${t('releases_screen.label_enhancement')} · ${v.counts.enhancement}`, 'info'),
      chip(`${t('releases_screen.label_bug')} · ${v.counts.bug}`, 'red'),
    ].join('');
    const path = v.alternatives.map((a) => `<span class="rl-ver${a.version === v.suggested ? ' on' : ''}">${esc(a.version)} ${esc(t(`releases_screen.bump_${a.bump}`))}</span>`).join('');
    const other = v.alternatives.find((a) => a.bump === 'patch' && a.version !== v.suggested);
    return `
      <div class="rl-why" data-testid="rl-version-reason">
        <div class="rl-why-text"><b>${t('releases_screen.why_version', { version: esc(v.suggested) })}</b>
          <span>${esc(v.reason && window.ReleaseVersion ? ReleaseVersion.reasonText(v.reason) : t(`releases_screen.reason_${v.bump}`, { enhancement: v.counts.enhancement, bug: v.counts.bug, last: v.last }))}</span>
          ${compact ? '' : `<div class="muted small">${v.decidedBy.length ? t('releases_screen.reason_rule', { issues: esc(v.decidedBy.map((n) => `#${n}`).join(', ')) }) : t('releases_screen.reason_rule_plain')}</div>`}
          ${!compact && v.named && v.named !== v.suggested ? `<div class="small rl-text-yellow" data-testid="rl-roadmap-name">${t('releases_screen.roadmap_named', { named: esc(v.named), suggested: esc(v.suggested) })}</div>` : ''}</div>
        ${compact ? '' : `<div class="rl-path mono"><span class="rl-ver">${esc(v.last)}</span><span class="muted">→</span>${path}</div>
        <div class="rl-row rl-wrap rl-full">${counts}<span class="spacer"></span>${v.named && v.named !== v.suggested ? `<button type="button" class="btn sm ghost" data-rl-use-version="${esc(v.suggested)}">${t('releases_screen.use_anyway', { version: esc(v.suggested) })}</button>` : ''}${other ? `<button type="button" class="btn sm ghost" data-rl-use-version="${esc(other.version)}">${t('releases_screen.use_anyway', { version: esc(other.version) })}</button>` : ''}</div>`}
      </div>`;
  }

  function issuesTableHtml(n) {
    const kinds = ['bug', 'enhancement'].map((k) => ({ k, count: n.issues.filter((i) => i.kind === k).length })).filter((x) => x.count);
    const shown = n.issues.filter((i) => lab.filter === 'all' || i.kind === lab.filter);
    const filterBtn = (id, label) => `<button type="button" class="btn sm${lab.filter === id ? ' rl-on' : ' ghost'}" data-rl-filter="${id}" aria-pressed="${lab.filter === id}">${label}</button>`;
    return `
      <div class="rl-row rl-wrap">${filterBtn('all', t('releases_screen.filter_all', { count: n.issues.length }))}
        ${kinds.map(({ k, count }) => filterBtn(k, `<span class="rl-swatch rl-bg-${KIND_TONE[k]}"></span>${esc(t(`releases_screen.filter_${k}`, { count }))}`)).join('')}</div>
      <div class="rl-table" data-testid="rl-next-issues">
        <div class="rl-tr rl-th"><span>${t('releases_screen.col_issue')}</span><span>${t('releases_screen.col_title')}</span><span>${t('releases_screen.col_area')}</span><span class="rl-num">${t('releases_screen.col_cost')}</span></div>
        ${shown.map((i) => `<div class="rl-tr"><span class="mono muted">#${esc(i.number)}</span>
          <span class="rl-ellipsis" title="${esc(i.title)}">${chip(esc(t(`releases_screen.kind_${i.kind}`)), KIND_TONE[i.kind])} ${esc(i.title)}</span>
          <span class="rl-row">${i.area ? chip(esc(i.area)) : ''}${i.complexity != null && i.impact != null ? chip(esc(t('releases_screen.weight', { complexity: i.complexity, impact: i.impact }))) : ''}</span>
          <span class="mono rl-num">${i.cost == null ? dash : money(i.cost)}</span></div>`).join('')}
        ${shown.length ? '' : `<div class="rl-tr"><span></span><span class="muted">${t('releases_screen.no_issue_yet')}</span><span></span><span></span></div>`}
      </div>`;
  }

  function notesHtml(n) {
    const tab = (id, label) => `<button type="button" class="btn sm${lab.notesTab === id ? ' rl-on' : ' ghost'}" data-rl-notes-tab="${id}" aria-pressed="${lab.notesTab === id}">${label}</button>`;
    return `
      <div class="rl-notes">
        <div class="rl-row"><b>${t('releases_screen.release_notes')}</b><span class="spacer"></span>
          ${tab('preview', t('releases_screen.preview'))}${tab('edit', t('releases_screen.edit'))}${actBtn(t('releases_screen.regenerate'), 'regenerate-notes', 'ghost', '', nothingReason(n))}</div>
        ${lab.notesTab === 'edit'
          ? `<textarea id="rel-notes" class="rl-notes-edit" data-testid="release-notes" rows="9" spellcheck="true" aria-label="${t('releases_screen.release_notes')}">${esc(n.notes.markdown)}</textarea>`
          : `<div class="rl-notes-preview md md-compact" data-testid="rl-notes-preview">${markdownHtml(n.notes.markdown)}</div>`}
        <div class="muted small">${t('releases_screen.notes_hint')}</div>
      </div>`;
  }

  // #687: the mode the release will run in (the project's runs' mode: Local merges and pushes the base, Remote and Fork
  // go through a pull request), said before Run checks
  const modeHtml = (n) => (n.mode?.mode
    ? `<div class="muted small" data-testid="rl-release-mode" data-mode="${esc(n.mode.mode)}" title="${esc(t('releases_screen.release_mode_hint'))}">${esc(t('releases_screen.release_mode', { mode: t(`releases_screen.release_mode_${n.mode.mode}`) }))}</div>`
    : '');

  function readinessHtml(n) {
    const max = Math.max(...n.runs.map((r) => r.cost), 0.01);
    return `
      <aside class="rl-ready" aria-label="${t('releases_screen.ready_title')}">
        <div class="rl-lbl">${t('releases_screen.ready_title')}</div>
        ${n.nothing ? `<div class="rl-nothing" role="status" data-testid="rl-nothing"><b>${esc(t('releases_screen.nothing_to_release', { version: `v${n.nothing.version}` }))}</b>
          <div class="muted small">${esc(t('releases_screen.nothing_to_release_hint', { date: n.nothing.date ? dateOf(n.nothing.date) : '' }))}</div></div>` : `<ul class="rl-checks">${n.readiness.map((r) => `<li><span class="${r.ok ? 'rl-text-green' : 'rl-text-yellow'}" aria-hidden="true">${r.ok ? '✔' : '●'}</span>
          <div>${esc(t(`releases_screen.ready_${r.id}`, r.params || {}))}<div class="muted small"${r.suites ? ' data-testid="rl-ready-suites"' : ''}>${r.suites ? suitesText(r.suites) : esc(t(`releases_screen.ready_${r.id}_hint`, r.params || {}))}${r.runId ? ` ${actBtn(t('releases_screen.open_run'), 'open-run', 'rl-step-run', r.runId)}` : ''}</div></div></li>`).join('')}</ul>`}
        <div class="rl-sep"></div>
        <div class="rl-lbl">${t('releases_screen.cost_per_run')}</div>
        <div class="rl-costs">${n.runs.map((r) => `<div class="rl-cost"><span class="mono muted" title="${esc(r.runId || '')}">${r.issue != null ? `#${esc(r.issue)}` : dash}</span>${bar(pct(r.cost, max), 'accent')}<span class="mono rl-num">${money(r.cost)}</span></div>`).join('')}</div>
        <span class="spacer-v"></span>
        ${lab.data?.run ? `<span class="rl-chip rl-info rl-lg rl-center" data-testid="rl-release-run">${runMoment(lab.data.run) === 'ship' ? t('releases_screen.waiting_ship') : lab.data.run.waiting ? t('releases_screen.waiting_you') : t('releases_screen.release_run_live')}</span>
        ${actBtn(t('releases_screen.open_run'), 'open-run', 'primary rl-block', lab.data.run.runId)}`
        : `<label class="rl-row small" for="rel-from" title="${esc(t('releases_screen.release_from_hint'))}"><span class="muted">${t('releases_screen.release_from')}</span>
          <input id="rel-from" class="mono rl-from" data-testid="rl-release-from" value="${esc(fromField(n))}" placeholder="${esc(t('releases_screen.release_from_default'))}" autocomplete="off" /></label>
        ${modeHtml(n)}
        <label class="check small sim-only"><input type="checkbox" id="rel-simulate"${state.simulationOnly ? ' checked' : ''} title="${t('releases.developer_mode_the_run_is_simulated')}" /><span>${t('releases_screen.simulated')}</span></label>
        ${actBtn(t('releases_screen.run_checks'), 'run-checks', 'primary rl-block', '', startReason(n))}`}
        <div class="muted small rl-center">${t('releases_screen.run_checks_hint')}</div>
      </aside>`;
  }

  // the shipped releases as ReleaseName / ReleaseVersion read them (newest first, as recorded)
  const recentOf = (d) => (d.releases || []).map((r) => ({ version: r.name || r.version, date: r.date, issues: r.issueList || [], ...(r.status ? { status: r.status } : {}), ...(r.product ? { product: r.product } : {}) }));

  function milestoneHtml(d) {
    const n = d.next;
    const m = d.flows.milestone;
    const total = m ? m.done + m.running + m.waiting : 0;
    return `
      <section class="rl-card rl-next" aria-label="${t('releases_screen.next_release')}" data-testid="release-next" data-flow="milestone">
        <div class="rl-next-main">
          ${window.ReleaseName ? `<div class="rl-recent"><span class="rl-lbl">${t('release_version.last_releases')}</span>${window.ReleaseName.recentHtml(recentOf(d))}</div>` : ''}
          <div class="rl-row rl-wrap"><h2>${m ? t('releases_screen.roadmap_release', { name: esc(m.name) }) : t('releases_screen.next_release')}</h2>
            ${n.since ? chip(t('releases_screen.since', { date: esc(dateOf(n.since)) })) : ''}<span class="spacer"></span>
            <label class="muted small" for="rel-version">${t('releases_screen.version')}</label>
            <input id="rel-version" class="mono rl-version" value="${esc(versionField(n.version))}" autocomplete="off" />
            ${tagPreviewHtml(versionField(n.version))}
            ${n.version.named && lab.version == null ? chip(t('releases_screen.named_by_roadmap'), 'info') : chip(esc(t(`releases_screen.bump_suggested_${BUMPS.includes(n.version.bump) || n.version.bump === 'none' ? n.version.bump : 'first'}`)), 'info')}
            ${window.ReleaseName ? window.ReleaseName.suggestHtml() : ''}</div>
          ${window.ReleaseName ? window.ReleaseName.reasonHtml('rel-version-reason') : ''}
          ${m ? `<div class="rl-progress"><div class="rl-stack">
            <div class="rl-bg-green" style="width:${pct(m.done, total)}%"></div><div class="rl-bg-accent" style="width:${pct(m.running, total)}%"></div></div>
            <b>${t('releases_screen.ready_of', { done: m.done, total })}</b></div>
          <div class="rl-row rl-wrap muted small"><span><span class="rl-swatch rl-bg-green"></span> ${t('releases_screen.legend_done', { count: m.done })}</span><span><span class="rl-swatch rl-bg-accent"></span> ${t('releases_screen.legend_running', { count: m.running })}</span><span><span class="rl-swatch rl-dim"></span> ${t('releases_screen.legend_waiting', { count: m.waiting })}</span>
            <span class="spacer"></span>${actBtn(t('releases_screen.open_roadmap'), 'open-roadmap', 'ghost')}</div>` : `<div class="muted small">${t('releases_screen.no_roadmap_release')}</div>`}
          ${versionHtml(n.version)}
          ${issuesTableHtml(n)}
          ${notesHtml(n)}
        </div>
        ${readinessHtml(n)}
      </section>`;
  }

  // ---- the other flows ---------------------------------------------------------------------------

  function perMergeHtml(d) {
    const f = d.flows.per_merge;
    return `
      <div class="rl-split" data-testid="rl-flow-per_merge">
        <section class="rl-card rl-pad rl-grow2 rl-accent-border">
          <div class="rl-row"><h2>${t('releases_screen.release_going_out')}</h2>${chip(t('releases_screen.automatic'), 'info')}</div>
          <div class="rl-empty-time"><b>${t('releases_screen.nothing_going_out')}</b><div class="muted small">${t('releases_screen.nothing_going_out_hint')}</div></div>
          <div class="muted small">${t('releases_screen.failure_waits')}</div>
        </section>
        <aside class="rl-card rl-pad rl-grow1">
          <div class="rl-lbl">${t('releases_screen.queue_title')}</div>
          <div class="rl-table">${f.queue.map((q) => `<div class="rl-tr rl-tr3"><span class="mono muted">#${esc(q.issue)}</span><span class="rl-ellipsis">${esc(issueById(q.issue)?.title || '')}</span>${q.version ? chip(esc(vname(q.version))) : ''}</div>`).join('') || `<div class="rl-tr rl-tr3"><span></span><span class="muted">${t('releases_screen.no_issue_yet')}</span><span></span></div>`}</div>
        </aside>
      </div>
      <section class="rl-card rl-pad rl-row rl-wrap rl-gap-lg">
        <div><div class="rl-lbl">${t('releases_screen.today')}</div><div class="rl-kpi-value">${f.stats.today == null ? dash : num(f.stats.today)}</div></div>
        <div><div class="rl-lbl">${t('releases_screen.merge_to_tag')}</div><div class="rl-kpi-value">${esc(f.stats.mergeToTag ?? dash)}</div></div>
        <div><div class="rl-lbl">${t('releases_screen.blocked_checks')}</div><div class="rl-kpi-value">${esc(f.stats.blocked ?? dash)}</div></div>
        <span class="spacer"></span><span class="muted small rl-narrow">${t('releases_screen.per_merge_note')}</span>
      </section>`;
  }

  function trainHtml(d) {
    const f = d.flows.train;
    const n = d.next;
    return `
      <section class="rl-card rl-next" data-testid="rl-flow-train">
        <div class="rl-train-side">
          <div class="rl-lbl">${t('releases_screen.next_train')}</div>
          ${f.departure ? `<div class="rl-big">${esc(dateOf(f.departure))}</div>` : `<div class="rl-empty-time"><b>${t('releases_screen.no_departure')}</b><div class="muted small">${t('releases_screen.no_departure_hint')}</div></div>`}
          <div class="muted small">${f.closesBeforeHours == null ? t('releases_screen.boarding_not_set') : t('releases_screen.boarding_closes', { hours: f.closesBeforeHours })}</div>
          <div class="rl-row"><span class="mono rl-big2">${esc(vname(n.version.named || n.version.suggested))}</span>${chip(esc(t(`releases_screen.bump_suggested_${BUMPS.includes(n.version.bump) || n.version.bump === 'none' ? n.version.bump : 'first'}`)), 'info')}</div>
        </div>
        <div class="rl-next-main">
          <div class="rl-row"><h2>${t('releases_screen.boarded')}</h2>${chip(`${t('releases_screen.issues_count', { count: n.issues.length })} · ${money(n.cost)}`)}</div>
          <div class="rl-table">${n.issues.map((i) => `<div class="rl-tr rl-tr3"><span class="mono muted">#${esc(i.number)}</span><span class="rl-ellipsis">${esc(i.title)}</span><span></span></div>`).join('')}</div>
          <div class="rl-row"><h3 class="rl-text-yellow">${t('releases_screen.may_miss')}</h3></div>
          ${f.atRisk.length ? `<div class="rl-table rl-warn-border">${f.atRisk.map((r) => `<div class="rl-tr rl-tr3"><span class="mono muted">#${esc(r.number ?? dash)}</span><span class="rl-ellipsis muted">${esc(t(`releases_screen.at_risk_${r.state}`))}</span><span class="small rl-text-yellow">${esc(t(`releases_screen.at_risk_${r.state}_hint`))}</span></div>`).join('')}</div>` : `<div class="muted small">${t('releases_screen.none_at_risk')}</div>`}
          <div class="muted small">${t('releases_screen.next_train_after')}</div>
        </div>
      </section>`;
  }

  // #274: the candidates the screen shows as cards (the newest); the older ones are a compact list behind a button
  const RC_CARDS = 3;
  const RC_ISSUES = 6;
  const rcMark = (ok, failed) => (ok == null ? dash : ok ? '✔' : `✖${failed ? ` ${t('releases_screen.failures', { count: failed })}` : ''}`);
  const rcTests = (c) => `${t('releases_screen.unit')} ${rcMark(c.unit)} · ${t('releases_screen.e2e')} ${rcMark(c.e2e, c.e2eFailed)}`;
  // the first issues and "+N" for the rest (all of them in the title)
  const rcIssues = (c) => {
    const all = c.issues.map((n) => `#${n}`);
    const more = all.length - RC_ISSUES;
    return `<span class="rl-rc-issues" title="${esc(all.join(' '))}">${esc(all.slice(0, RC_ISSUES).join(' '))}${more > 0 ? ` <span class="muted">${esc(t('releases_screen.rc_issues_more', { count: more }))}</span>` : ''}</span>`;
  };
  // the run as a short link (its id in the title)
  const rcRun = (c) => (c.runId ? `<button type="button" class="btn sm ghost" data-testid="candidate-run" data-rl-action="open-run" data-rl-arg="${esc(c.runId)}" title="${esc(t('releases_screen.rc_run_tip', { runId: c.runId }))}">${t('releases_screen.rc_run')}</button>` : '');
  const holdBtn = (c) => `<button type="button" class="btn sm" data-testid="hold-candidate" data-rl-action="hold" data-rl-arg="${esc(c.tag)}" data-tag="${esc(c.tag)}" data-held="${!!c.held}"${c.held ? '' : ` title="${t('releases.hold_tip')}"`}>${c.held ? t('releases_screen.take_off_hold') : t('releases_screen.hold')}</button>`;
  const promoteBtn = (c, primary) => `<button type="button" class="btn sm${primary ? ' primary' : ''}" data-testid="promote-to-stable" data-rl-action="promote" data-rl-arg="${esc(c.tag)}" data-tag="${esc(c.tag)}" data-commit="${esc(c.commit || '')}">${t('releases_screen.promote')}</button>`;
  // Promote: on the candidate the night train would promote (the newest not on hold); another one's in its menu
  const rcActions = (c, target) => `${rcRun(c)}${holdBtn(c)}${c === target ? promoteBtn(c, true)
    : `<details class="rl-rc-more"><summary class="btn sm ghost" aria-label="${esc(t('releases_screen.rc_more_actions'))}" title="${esc(t('releases_screen.rc_more_actions'))}">⋯</summary><div class="rl-rc-menu">${promoteBtn(c, false)}</div></details>`}`;
  const rcAttrs = (c) => `data-testid="release-candidate" data-held="${!!c.held}" data-tag="${esc(c.tag)}"`;
  const rcTag = (c) => `<b class="mono rl-rc-tag"${c.commit ? ` title="${esc(t('releases.commit_sha', { sha: String(c.commit).slice(0, 8) }))}"` : ''}>${esc(c.tag)}</b>`;
  // (spaces between the tag, the chips and the rest: a text match reads the tag as a word)
  const rcChips = (c) => `${c.newest ? chip(t('releases_screen.newest'), 'green') : ''} ${c.held ? `<span class="rl-chip rl-yellow" title="${t('releases.held_tip')}">${t('releases_screen.held')}</span>` : ''}`;
  function rcCard(c, target) {
    return `<div class="rl-rc${c.newest ? ' newest' : ''}${c.held ? ' held' : ''}" ${rcAttrs(c)}>
      <div class="rl-rc-head">${rcTag(c)} <span class="rl-row">${rcChips(c)}</span></div>
      <div class="muted small">${c.date ? esc(dateOf(c.date)) : ''}</div>
      <div class="small">${rcIssues(c)}</div>
      <div class="muted small">${rcTests(c)}</div>
      <div class="rl-row rl-wrap rl-rc-actions">${rcActions(c, target)}</div></div>`;
  }
  function rcRow(c, target) {
    return `<div class="rl-rc-row${c.held ? ' held' : ''}" ${rcAttrs(c)}>${rcTag(c)} <span class="muted small">${c.date ? esc(dateOf(c.date)) : ''}</span>
      <span class="small rl-ellipsis">${rcIssues(c)}</span><span class="rl-row">${rcChips(c)}</span><span class="rl-row rl-rc-actions">${rcActions(c, target)}</span></div>`;
  }

  function rcHtml(d) {
    const f = d.flows.rc_stable;
    const v = d.next.version;
    // the candidate a promotion is about: the newest not on hold (as the night train), else the newest
    const newest = f.candidates.find((c) => !c.held) || f.candidates[0];
    if (!newest) {
      return `<section class="rl-card rl-pad rl-accent-border" data-testid="rl-flow-rc_stable">
        <div class="rl-row rl-wrap"><h2>${t('releases_screen.candidates_since', { version: esc(d.stable?.version || dash) })}</h2></div>
        <div class="rl-empty-time"><b>${t('releases_screen.no_candidates')}</b><div class="muted small">${t('releases_screen.no_candidates_hint')}</div></div></section>`;
    }
    return `
      <section class="rl-card rl-pad rl-accent-border" data-testid="rl-flow-rc_stable">
        <div class="rl-row rl-wrap"><h2>${t('releases_screen.candidates_since', { version: esc(d.stable?.version || dash) })}</h2><span class="spacer"></span><span class="muted small">${t('releases_screen.night_train_promotes')}</span></div>
        <div data-testid="release-candidates">
          <div class="rl-rcs">${f.candidates.slice(0, RC_CARDS).map((c) => rcCard(c, newest)).join('')}</div>
          ${f.candidates.length > RC_CARDS ? `${lab.rcAll ? `<div class="rl-rc-list" data-testid="rl-older-candidates">${f.candidates.slice(RC_CARDS).map((c) => rcRow(c, newest)).join('')}</div>` : ''}
            <button type="button" class="btn sm ghost" data-rl-rc-all data-testid="rl-older-candidates-toggle" aria-expanded="${!!lab.rcAll}">${esc(t(lab.rcAll ? 'releases_screen.rc_hide_older' : 'releases_screen.rc_show_older', { count: f.candidates.length - RC_CARDS }))}</button>` : ''}
        </div>
        <div class="rl-split">
          <div class="rl-box rl-grow2">
            <div class="rl-row"><b class="mono">${esc(newest.tag)}</b><span class="spacer"></span>${newest.runId ? actBtn(t('releases_screen.open_run'), 'open-run', '', newest.runId || '') : ''}</div>
            <div class="muted small">${t('releases_screen.rc_carries', { version: esc(d.stable?.version || dash), count: newest.issues.length })}</div>
            <div class="rl-row rl-wrap">${newest.issues.map((n) => chip(`#${esc(n)}`)).join('')}</div>
          </div>
          <div class="rl-box rl-grow1 rl-soft">
            <div class="rl-lbl">${t('releases_screen.on_promote')}</div>
            <div class="rl-row mono"><span class="muted">${esc(newest.tag)}</span><span class="muted">→</span><b class="rl-big2">${esc(vname(newest.stable || d.promoteVersion || v.suggested))}</b></div>
            ${vname(newest.stable || d.promoteVersion || v.suggested) === vname(v.suggested) ? versionHtml(v, { compact: true }) : `<div class="muted small">${t('releases_screen.stable_from_candidates')}</div>`}
            <div class="muted small">${t('releases_screen.promote_tag_only')}</div>
          </div>
        </div>
      </section>`;
  }

  const FLOW_HTML = { milestone: milestoneHtml, per_merge: perMergeHtml, train: trainHtml, rc_stable: rcHtml };

  // ---- shipped releases --------------------------------------------------------------------------

  // a suite's result: its counts when recorded; only 'pass' is green, a suite that did not run is neutral
  const suiteFailed = (x) => !!x && (x.failed > 0 || ['fail', 'broken', 'blocked'].includes(x.status));
  const suiteMark = (x) => (x.status === 'not_run' ? dash : x.status && x.status !== 'pass' && !x.failed ? '✖' : '✔');
  const suiteText = (x) => `${x.passed != null ? `${num(x.passed)} ` : ''}${suiteMark(x)}${x.failed ? ` · ${t('releases_screen.failures', { count: x.failed })}` : ''}`;

  function testsChips(r) {
    const s = (name, x) => (x ? chip(`${name} ${suiteText(x)}`, suiteFailed(x) ? 'yellow' : x.status === 'not_run' ? '' : 'green') : '');
    return `${s(t('releases_screen.unit'), r.tests?.unit)} ${s(t('releases_screen.e2e'), r.tests?.e2e)}`;
  }

  function stackHtml(parts) {
    const total = parts.reduce((a, p) => a + p.count, 0);
    return `<div class="rl-stack">${parts.filter((p) => p.count).map((p) => `<div class="rl-bg-${p.tone}" style="width:${pct(p.count, total)}%"></div>`).join('')}</div>`;
  }

  // a shipped release's panel (its issues, notes or run summary), one open at a time per release
  const panelBtn = (r, panel, label) => `<button type="button" class="btn sm${lab.open[r.id] === panel ? ' rl-on' : ''}" data-rl-panel="${esc(panel)}" data-rl-arg="${esc(r.id)}"${panel === 'summary' ? ' data-testid="release-summary-link"' : ''} aria-expanded="${lab.open[r.id] === panel}">${label}</button>`;
  function panelHtml(r) {
    const panel = lab.open[r.id];
    if (panel === 'issues') {
      return `<div class="rl-table" data-testid="rl-release-issues">${(r.issueList || []).map((i) => `<div class="rl-tr rl-tr3"><span class="mono muted">#${esc(i.number)}</span><span class="rl-ellipsis" title="${esc(i.title)}">${esc(i.title)}</span>${chip(esc(t(`releases_screen.kind_${i.kind}`)), KIND_TONE[i.kind])}</div>`).join('')}</div>`;
    }
    if (panel === 'notes') return `<div class="rl-notes-preview md md-compact" data-testid="rl-release-notes">${markdownHtml(r.notes || '')}</div>`;
    if (panel === 'summary') {
      const text = lab.summaries[r.id];
      const error = lab.summaryErrors[r.id];
      return `<div class="rl-notes-preview md md-compact" data-testid="release-summary">${error ? `<p class="error small">${esc(error)}</p>` : text == null ? `<p class="muted small">${t('releases.loading')}</p>` : markdownHtml(text || t('releases_screen.no_summary'))}</div>`;
    }
    return '';
  }

  const labelled = (r) => r.kinds.bug + r.kinds.enhancement + r.kinds.security > 0;
  const imported = (r) => r.source === 'imported';
  // #274: the platform's page of a release (GitHub, GitLab)
  const platformLink = (r) => (r.url ? `<a class="btn sm" data-testid="release-platform-link" href="${esc(r.url)}" target="_blank" rel="noopener">${esc(t('releases_screen.view_on', { platform: lab.data?.platformLabel || t('releases_screen.platform') }))}</a>` : '');

  // #274: an imported release's body: its platform name, that nothing of it was recorded by Craftorio, and the owner's
  // merged PRs it shipped
  function importedBody(r) {
    const prs = (r.contributions || []).map((c) => `<span class="rl-chip rl-green" title="${esc(c.title || '')}">${c.url ? `<a href="${esc(c.url)}" target="_blank" rel="noopener">#${esc(c.number ?? '?')}</a>` : `#${esc(c.number ?? '?')}`}${c.title ? ` ${esc(c.title)}` : ''}</span>`).join(' ');
    return `${r.title ? `<div><b>${esc(r.title)}</b></div>` : ''}<div class="muted small" data-testid="release-imported-hint">${esc(t(r.upstream ? 'releases_screen.imported_upstream_hint' : 'releases_screen.imported_hint', { repo: r.upstream || '' }))}</div>
      ${prs ? `<div class="rl-row rl-wrap small" data-testid="release-contributions"><span class="muted">${t('releases_screen.your_prs')}</span>${prs}</div>` : ''}`;
  }

  function releaseHtml(r) {
    const kinds = [{ count: r.kinds.bug, tone: 'red' }, { count: r.kinds.enhancement, tone: 'info' }, { count: r.kinds.security, tone: 'orange' }];
    const areas = r.areas.map((a, k) => ({ count: a.count, tone: AREA_TONE[k % AREA_TONE.length] }));
    const head = `<div class="rl-row rl-wrap"><b class="rl-big2"${r.tag && r.tag !== r.name ? ` title="${esc(t('releases.tag_name', { tag: r.tag }))}"` : ''}>${esc(r.product ? r.name : vname(r.version))}</b> ${r.latest ? `<span class="rl-chip rl-green" data-testid="release-latest" title="${t('releases.latest_tip')}">${t('releases_screen.latest')}</span> ` : ''}
      <span class="muted">${r.date ? esc(dateOf(r.date)) : ''}${r.commit ? ` · ${t('releases_screen.commit')} <span class="mono">${esc(String(r.commit).slice(0, 8))}</span>` : ''}</span><span class="spacer"></span>
      ${imported(r) ? `${r.prerelease ? chip(t('releases_screen.prerelease'), 'yellow') : ''} <span class="rl-chip rl-info" data-testid="release-source" data-source="imported" title="${esc(t('releases_screen.imported_tip'))}">${t('releases_screen.imported')}</span> ${chip(esc(t('releases_screen.no_runs_cost', { dash })))}`
        : `${testsChips(r)} ${chip(`${t('releases_screen.runs_count', { count: r.runs })} · ${money(r.cost)}`)}`}</div>
      ${r.product || r.rc ? `<div class="rl-row rl-wrap small">${r.product ? chip(esc(t('releases_screen.product_release', { product: r.product })), 'info') : ''}${r.rc ? `<span class="muted mono">${esc(t('releases.from_rc', { rc: r.rc }))}</span>` : ''}</div>` : ''}`;
    const body = imported(r) ? importedBody(r) : r.issues
      ? `<div class="rl-grid3">
          <div><div class="rl-lbl">${t('releases_screen.issues_by_kind', { count: r.issues })}</div>${labelled(r) ? `${stackHtml(kinds)}<div class="muted small">${esc(t('releases_screen.kinds_line', { bug: r.kinds.bug, enhancement: r.kinds.enhancement, security: r.kinds.security }))}</div>` : `<div class="muted small">${t('releases_screen.no_labels')}</div>`}</div>
          <div><div class="rl-lbl">${t('releases_screen.by_area')}</div>${r.areas.length ? `${stackHtml(areas)}<div class="muted small">${esc(r.areas.map((a) => `${a.name} ${a.count}`).join(' · '))}</div>` : `<div class="muted small">${t('releases_screen.no_area_labels')}</div>`}</div>
          <div><div class="rl-lbl">${t('releases_screen.efficiency')}</div><div>${t('releases_screen.per_issue', { cost: money(r.cost / r.issues) })}</div></div>
        </div>`
      : `<div class="muted">${t('releases_screen.technical_release')}</div>`;
    return `
      <div class="rl-tl-item">
        <div class="rl-tl-rail"><span class="rl-tl-dot${r.latest ? ' on' : ''}"></span><span class="rl-tl-line"></span></div>
        <article class="rl-card rl-pad rl-grow2" data-testid="release-row" data-release="${esc(r.id)}">${head}${body}
          <div class="rl-row rl-wrap">${r.issues ? panelBtn(r, 'issues', t('releases_screen.issues_count', { count: r.issues })) : ''}${r.notes ? panelBtn(r, 'notes', t('releases_screen.notes')) : ''}${r.summary || (lab.data?.mock && !imported(r)) ? panelBtn(r, 'summary', t('releases_screen.run_summary')) : ''}${platformLink(r)}${r.tag ? `<button type="button" class="btn sm" data-testid="release-show-map" data-rl-action="map" data-rl-arg="${esc(r.tag)}" data-tag="${esc(r.tag)}" title="${t('releases.the_project_city_at_the_previous')}">${t('releases_screen.show_on_map')}</button>` : ''}</div>
          ${panelHtml(r)}
        </article>
      </div>`;
  }

  function shippedHtml(d) {
    const [a, b] = d.releases.filter((r) => !r.product);
    // #274: a fork lists its upstream's releases, read only
    const title = d.upstream ? t('releases_screen.upstream_releases', { repo: esc(d.upstream.repo) }) : t('releases_screen.shipped');
    const shown = d.releases.slice(0, lab.shown || PAGE);
    const more = d.releases.length - shown.length;
    return `
      <section class="rl-shipped" aria-label="${esc(title)}">
        <div class="rl-row rl-wrap"><h2 data-testid="rl-shipped-title">${title}</h2><span class="muted">${t('releases_screen.releases_count', { count: d.releases.length })}</span><span class="spacer"></span>
          <button type="button" class="btn sm ghost" data-rl-action="refresh-history" data-testid="rl-refresh-history" title="${esc(t('releases_screen.refresh_history_tip'))}">${t('releases_screen.refresh_history')}</button>
          ${b ? `<button type="button" class="btn sm" data-rl-compare="${esc(b.id)}|${esc(a.id)}" data-testid="rl-open-compare">${t('releases_screen.compare_pair', { base: esc(b.version), target: esc(a.version) })}</button>`
            : a ? `<button type="button" class="btn sm" data-rl-compare="${esc(a.id)}|${NEXT}" data-testid="rl-open-compare">${t('releases_screen.compare_next', { base: esc(a.version) })}</button>` : ''}</div>
        ${d.upstream ? `<div class="muted small" data-testid="rl-upstream-hint">${esc(t('releases_screen.upstream_hint', { repo: d.upstream.repo }))}</div>` : ''}
        ${d.importError ? `<div class="small rl-text-yellow" role="status" data-testid="rl-import-error">${esc(t('releases_screen.import_error', { error: d.importError }))}</div>` : ''}
        <div class="rl-shipped-list" data-testid="releases-list">${shown.map(releaseHtml).join('') || `<div class="empty-state"><b>${t('releases_screen.no_release_yet')}</b><p class="muted">${t('releases.draw_a_cut_line_on_the')}</p></div>`}</div>
        ${more > 0 ? `<button type="button" class="btn sm" data-rl-more data-testid="rl-show-more">${t('releases_screen.show_more', { count: Math.min(more, PAGE), left: more })}</button>` : ''}
      </section>`;
  }

  // ---- compare -----------------------------------------------------------------------------------

  // a release, or the next one, as the comparison's columns read them
  function sideOf(id) {
    const d = lab.data;
    if (id === NEXT) {
      const n = d.next || { issues: [], runs: [], cost: 0, notes: { markdown: '' } };
      const kinds = { bug: n.issues.filter((i) => i.kind === 'bug').length, enhancement: n.issues.filter((i) => i.kind === 'enhancement').length, security: 0 };
      return { id, label: t('releases_screen.next_unreleased'), issues: n.issues.length, runs: n.runs.length, cost: n.cost, kinds, areas: [], tests: null, commit: null, code: null, notes: n.notes.markdown };
    }
    const r = d.releases.find((x) => x.id === id);
    return { ...r, label: `v${r.version}` };
  }

  function compareHtml() {
    const d = lab.data;
    // the releases and the next one, as the app's select builds it (select.js, #383)
    const choices = [...d.releases.map((r) => [r.id, r.product ? r.name : `${vname(r.version)} · ${dateOf(r.date)}`]), [NEXT, t('releases_screen.next_unreleased')]];
    const pick = (id, side, value) => window.Select.markup(`id="${id}" data-rl-side="${side}"`, choices, value);
    const a = sideOf(lab.base);
    const b = sideOf(lab.target);
    const delta = (x, y, fmt = num) => (x == null || y == null ? '—' : `${y - x >= 0 ? '+' : '−'}${fmt(Math.abs(y - x))}`);
    const testCell = (s) => (s ? suiteText(s) : dash);
    // #274: an imported release has no runs nor cost (null): "—", not 0
    const numOr = (n) => (n == null ? dash : num(n));
    const moneyOr = (n) => (n == null ? dash : money(n));
    const perIssue = (s) => (s.issues && s.cost != null ? money(s.cost / s.issues) : dash);
    const rows = [
      ['issues', num(a.issues), num(b.issues), delta(a.issues, b.issues)],
      ['runs', numOr(a.runs), numOr(b.runs), delta(a.runs, b.runs)],
      ['cost', moneyOr(a.cost), moneyOr(b.cost), delta(a.cost, b.cost, money)],
      ['cost_per_issue', perIssue(a), perIssue(b), '—'],
      ['unit', testCell(a.tests?.unit), testCell(b.tests?.unit), delta(a.tests?.unit?.passed, b.tests?.unit?.passed)],
      ['e2e', testCell(a.tests?.e2e), testCell(b.tests?.e2e), delta(a.tests?.e2e?.passed, b.tests?.e2e?.passed)],
      ['commit', a.commit ? String(a.commit).slice(0, 8) : '—', b.commit ? String(b.commit).slice(0, 8) : '—', ''],
    ];
    // a release's code is against the release before it: shown only when the base is that one
    const mains = d.releases.filter((r) => !r.product);
    const at = (id) => mains.findIndex((r) => r.id === id);
    const code = b.id !== NEXT && a.id !== NEXT && at(a.id) === at(b.id) + 1 ? b.code : null;
    const kindsStack = (s) => stackHtml([{ count: s.kinds.bug, tone: 'red' }, { count: s.kinds.enhancement, tone: 'info' }, { count: s.kinds.security, tone: 'orange' }]);
    return `
      <div class="rl-compare" data-testid="rl-compare">
        <button type="button" class="btn sm ghost rl-back" data-rl-back>${t('releases_screen.back')}</button>
        <div class="rl-row rl-wrap rl-end">
          <div class="rl-grow1"><h1>${t('releases_screen.compare_title')}</h1><p class="muted small">${t('releases_screen.compare_subtitle')}</p></div>
          <div class="field"><label for="rel-base">${t('releases_screen.base')}</label>${pick('rel-base', 'base', lab.base)}</div>
          <button type="button" class="btn sm" data-rl-swap aria-label="${t('releases_screen.swap')}" title="${t('releases_screen.swap')}">${window.Icons.icon('arrow-left-right')}</button>
          <div class="field"><label for="rel-target">${t('releases_screen.target')}</label>${pick('rel-target', 'target', lab.target)}</div>
        </div>
        <section class="rl-card rl-table rl-cmp" data-testid="rl-compare-table">
          <div class="rl-tr rl-th"><span>${t('releases_screen.indicator')}</span><span>${esc(a.label)}</span><span>${esc(b.label)}</span><span class="rl-num">${t('releases_screen.difference')}</span></div>
          ${rows.map(([k, x, y, z]) => `<div class="rl-tr"><span class="muted">${esc(t(`releases_screen.cmp_${k}`))}</span><span>${esc(x)}</span><span>${esc(y)}</span><span class="rl-num muted">${esc(z)}</span></div>`).join('')}
        </section>
        <div class="rl-split">
          <section class="rl-card rl-pad rl-grow1"><h3>${t('releases_screen.scope')}</h3>
            ${[a, b].map((s) => `<div><div class="rl-row small"><span class="mono">${esc(s.label)}</span><span class="spacer"></span><span class="muted">${!s.issues ? t('releases_screen.no_issues') : labelled(s) ? esc(t('releases_screen.kinds_line', s.kinds)) : t('releases_screen.no_labels')}</span></div>${s.issues && labelled(s) ? kindsStack(s) : '<div class="rl-stack rl-empty-stack"></div>'}</div>`).join('')}
          </section>
          <section class="rl-card rl-pad rl-grow1"><h3>${t('releases_screen.code_between', { base: esc(a.label), target: esc(b.label) })}</h3>
            ${code ? `<div class="rl-grid3">
              <div class="rl-soft rl-box"><div class="rl-lbl">${t('releases_screen.commits')}</div><div class="rl-kpi-value">${num(code.commits)}</div></div>
              <div class="rl-soft rl-box"><div class="rl-lbl">${t('releases_screen.files')}</div><div class="rl-kpi-value">${num(code.files)}</div></div>
              <div class="rl-soft rl-box"><div class="rl-lbl">${t('releases_screen.lines')}</div><div class="rl-kpi-value"><span class="rl-text-green">+${num(code.added)}</span> <span class="rl-text-red">−${num(code.removed)}</span></div></div></div>
              <div class="rl-lbl">${t('releases_screen.files_by_folder')}</div>
              <div class="rl-costs">${code.folders.map((f) => `<div class="rl-cost rl-cost-wide"><span class="mono muted rl-ellipsis">${esc(f.path)}</span>${bar(pct(f.share, code.folders[0].share), 'accent')}<span class="mono rl-num">${esc(String(f.share))}%</span></div>`).join('')}</div>`
              : `<div class="muted">${t('releases_screen.code_unknown')}</div>`}
            ${b.tag ? actBtn(t('releases_screen.open_on_map'), 'map', '', `${b.tag}|${a.tag || ''}`) : ''}
          </section>
        </div>
        <section class="rl-split">${[a, b].map((s) => `<div class="rl-card rl-pad rl-grow1"><div class="rl-row"><b class="mono">${esc(s.label)}</b><span class="muted">${t('releases_screen.notes')}</span></div><div class="md md-compact">${markdownHtml(s.notes || '')}</div></div>`).join('')}</section>
      </div>`;
  }

  // #286: the "Release process" card: the flow read from the project's files (releases:analysis, read-only),
  // then one row per finding (a gap or a risk) with its suggested change and Apply, which files it as a ci issue;
  // a filed one names its issue (#n) instead of Apply. No card when the engine could not read it.
  // The pieces line (CI, versioning, changelog, who tags, signing) and the flow's label: the wizard's own
  // (OnboardingModel.releaseProcessLines). A finding Applied before (`filed`, from the engine) names its issue too.
  function processHtml() {
    const p = lab.process;
    if (!p?.flow) return '';
    const lines = window.OnboardingModel.releaseProcessLines(p);
    const pieces = lines.pieces.map(([k, parts]) => `${t(k)}: ${parts.map((v) => (typeof v === 'string' ? v : t(v.key))).join(' · ')}`).join(' · ');
    // #387: the engine's findings stay English; the screen translates them by id
    const findingText = (f, part, english) => I18n.translated(`release_analysis.${String(f.id || '').replace(/-/g, '_')}_${part}`, english);
    const finding = (f) => {
      const filed = lab.filed[f.id] || f.filed?.number;
      const title = findingText(f, 'title', f.title) || f.id;
      const suggestion = findingText(f, 'suggestion_title', f.suggestion?.title || '');
      const act = filed ? `<span class="badge" data-testid="release-process-filed" title="${esc(t('releases_screen.process_filed', { number: filed }))}">#${esc(String(filed))}</span>`
        : actBtn(t('releases_screen.process_apply'), 'apply-suggestion', '', f.id, lab.applying[f.id] ? t('releases_screen.process_applying') : '');
      return `<div class="rl-row rl-process-finding" data-testid="release-process-finding" data-finding="${esc(f.id)}">
          <div class="rl-grow1"><b>${esc(title)}</b><div class="muted small rl-ellipsis" title="${esc(suggestion)}">${esc(suggestion)}</div></div>${act}</div>`;
    };
    const findings = (p.findings || []).length ? p.findings.map(finding).join('') : `<div class="muted small">${t('releases_screen.process_none')}</div>`;
    return `<article class="rl-card rl-pad" data-testid="release-process">
        <div class="rl-row"><h3>${t('releases_screen.process_title')}</h3><span class="spacer"></span><span data-testid="release-process-flow">${chip(esc(t(lines.flow)))}</span></div>
        <div class="muted small rl-ellipsis" data-testid="release-process-pieces" title="${esc(pieces)}">${esc(pieces)}</div>
        ${findings}
      </article>`;
  }

  // Apply: the finding's suggested change filed as a ci issue (releases:apply-suggestion); nothing else changes.
  // The button is off while the call runs (a second click files nothing); the engine answers an issue already filed.
  async function applySuggestion(id) {
    if (!id || lab.filed[id] || lab.applying[id]) return;
    lab.applying[id] = true;
    render();
    try {
      const { issue } = await api.applyReleaseSuggestion(projectOf(), id, null);
      lab.filed[id] = issue.number;
      showToast(t('releases_screen.process_filed', { number: issue.number }));
    } finally {
      delete lab.applying[id];
      render();
    }
  }

  // ---- drawing and clicks ------------------------------------------------------------------------

  function render() {
    const box = $('#rel-body');
    const d = lab.data;
    if (!d) { box.innerHTML = `<div class="empty-state"><b>${t('releases_screen.no_data')}</b></div>`; return; }
    const known = (id) => id === NEXT || d.releases.some((r) => r.id === id);
    if (lab.page === 'compare' && known(lab.base) && known(lab.target)) { box.innerHTML = compareHtml(); return; }
    lab.page = 'main';
    // #489: release candidates show in every flow that has some (an rc per merge into main), not only in RC → stable
    const candidates = lab.flow !== 'rc_stable' && d.flows?.rc_stable?.candidates?.length ? rcHtml(d) : '';
    box.innerHTML = `${headHtml(d)}${kpisHtml(d)}${stepsHtml(d)}${processHtml()}${d.next ? FLOW_HTML[lab.flow](d) : `<div class="empty-state"><b>${t('releases_screen.no_project')}</b></div>`}${candidates}${shippedHtml(d)}`;
  }

  // what the screen keeps per project and source: dropped when either changes
  function resetFor(key) {
    if (lab.loadedKey === key) return;
    Object.assign(lab, { loadedKey: key, open: {}, summaries: {}, summaryErrors: {}, version: null, from: null, base: null, target: null, page: 'main', filter: 'all', shown: 0, filed: {} });
  }

  // refresh: the project's existing releases read again from its platform at once (#274)
  async function load(refresh = false) {
    const projectId = window.CurrentProject?.get() || null;
    const data = await source().load(projectId, refresh);
    resetFor(`${data?.projectId || projectId || ''}:${data?.next?.since || ''}`);
    return data;
  }

  async function refresh() {
    try {
      // #286: the release process is read beside the overview (its own failure only leaves the card out)
      const [data, process] = await Promise.all([load(), source().loadProcess?.(window.CurrentProject?.get() || null) ?? null]);
      lab.data = data;
      lab.flow = lab.data.flow;
      lab.process = process;
    } catch (e) {
      lab.data = null;
      showToast(t('releases_screen.no_data'), errMsg(e));
    }
    render();
  }

  const projectOf = () => lab.data?.projectId || null;
  const candidateOf = (tag) => (lab.data?.flows?.rc_stable?.candidates || []).find((c) => c.tag === tag) || null;

  // run the release checks: the Releases screen's start (the whole unit and E2E suites, then the Ship gate)
  async function startChecks() {
    if (lab.data?.next?.nothing || lab.data?.next?.behind || lab.data?.upstream) return;
    const simulated = !!(/** @type {HTMLInputElement | null} */ ($('#rel-simulate')))?.checked && simulationMode();
    const field = /** @type {HTMLInputElement | null} */ ($('#rel-version'));
    const version = String(field ? field.value : versionField(lab.data?.next?.version || {})).trim();
    // #500: empty: the engine's default (the project's default branch)
    const fromInput = /** @type {HTMLInputElement | null} */ ($('#rel-from'));
    const base = String(fromInput ? fromInput.value : fromField(lab.data?.next || {})).trim();
    if (!simulated && !await confirmDialog(t('releases.run_the_release_checks'), t('releases.the_whole_unit_suite_and_the'), t('releases.run'), { tone: 'primary' })) return;
    const { runId } = await api.startRelease(projectOf(), version, simulated, base);
    window.showRun(runId);
  }

  // the next release's notes as the owner edited them: saved, and the data read again without a redraw
  // (the field stays as typed; a redraw here could swallow the click that left the field)
  async function saveNotes(text) {
    await api.saveReleaseNotes(projectOf(), text);
    lab.data = await load();
  }

  // Regenerate: empty notes are generated again; edited ones are asked about first (no way back)
  async function regenerateNotes() {
    if (lab.data?.next?.nothing) return;
    if (!lab.data?.next?.notes?.generated && !await confirmDialog(t('releases_screen.regenerate_title'), t('releases_screen.regenerate_text'), t('releases_screen.regenerate'))) return;
    await api.saveReleaseNotes(projectOf(), '');
    await refresh();
  }

  // Hold on the candidate, or off when it is held (the night's train never promotes a held one)
  async function holdCandidate(tag) {
    const c = candidateOf(tag);
    await api.holdCandidate(projectOf(), tag, !c?.held);
    await refresh();
  }

  // the promotion's dialog: the stable version suggested for the candidate, editable; a refusal stays in it
  function openPromote(tag) {
    const c = candidateOf(tag);
    if (!c) return;
    lab.promote = { tag, commit: c.commit || '' };
    $('#rel-promote-title').textContent = t('releases.promote_title', { rc: tag });
    $('#rel-promote-text').textContent = t('releases.promote_dialog_text', { commit: String(c.commit || '').slice(0, 8) });
    /** @type {HTMLInputElement} */ ($('#rel-promote-version')).value = c.stable || lab.data?.promoteVersion || lab.data?.next?.version?.suggested || '';
    // the version the rc was built with (package.json's, in its tag): a promotion does not rebuild it
    const built = (/^v?(.+)-rc\.\d+$/.exec(tag || '') || [])[1] || '';
    $('#rel-promote-built').textContent = built ? t('releases.promote_built_as', { version: built }) : '';
    $('#rel-promote-error').textContent = '';
    $('#rel-promote-modal').classList.remove('hidden');
    $('#rel-promote-version').focus({ preventScroll: true });
  }
  const closePromote = () => { $('#rel-promote-modal').classList.add('hidden'); lab.promote = null; };
  async function confirmPromote() {
    const version = /** @type {HTMLInputElement} */ ($('#rel-promote-version')).value.trim();
    if (!version) { $('#rel-promote-error').textContent = t('releases.version_needed'); return; }
    if (!lab.promote || lab.busy) return;
    lab.busy = true;
    try {
      await api.promoteRelease(projectOf(), lab.promote.commit, version);
      closePromote();
      await refresh();
    } catch (e) {
      $('#rel-promote-error').textContent = errMsg(e);
    } finally {
      lab.busy = false;
    }
  }

  // the project city at a release (in colour what it changed since the tag before it, or since `from`)
  function showMap(arg) {
    const [to, from] = String(arg || '').split('|');
    if (to) window.ProjectCityRelease?.showRelease(projectOf(), { to, ...(from ? { from } : {}) });
  }

  // #274: Refresh: the existing releases (tags, the platform's) read again now
  async function refreshHistory() {
    lab.data = await load(true);
    lab.flow = lab.data.flow;
    render();
  }

  // the engine's channels behind the buttons; one not here is something the engine does not keep yet
  const ACTIONS = {
    'refresh-history': () => refreshHistory(),
    'run-checks': () => startChecks(),
    'open-run': (arg) => { if (arg) window.showRun(arg); },
    'regenerate-notes': () => regenerateNotes(),
    hold: (arg) => holdCandidate(arg),
    promote: (arg) => openPromote(arg),
    map: (arg) => showMap(arg),
    'open-roadmap': () => showView('roadmap'),
    // #286: a release process finding's suggested change, filed as a ci issue
    'apply-suggestion': (arg) => applySuggestion(arg),
    // #285: the ci workflow applies the rc-stable template through a PR; the flow setting follows after merge
    // (the same request as releaseFlowSwitchRun, packages/engine/domains/releases/release-flow-templates.js)
    'flow-switch': () => openDrawer({
      project: projectOf(),
      workflow: 'ci.yaml',
      inputs: { task: 'Switch the release flow to rc-stable: apply the rc-stable release-flow template to the pipeline and the release process', template: 'rc-stable' },
    }),
  };

  async function runAction(name, arg) {
    if (!lab.data) return;
    const act = ACTIONS[name];
    if (!act) { showToast(t('releases_screen.not_in_engine_title'), t('releases_screen.not_in_engine_text')); return; }
    try { await act(arg); } catch (e) { showToast(t('releases_screen.action_failed'), errMsg(e)); }
  }

  // a release's panel: open, switch or close; the run summary is read when first opened (again after an error)
  async function togglePanel(id, panel) {
    lab.open[id] = lab.open[id] === panel ? '' : panel;
    render();
    const r = (lab.data?.releases || []).find((x) => x.id === id);
    if (panel !== 'summary' || lab.open[id] !== 'summary' || lab.summaries[id] != null || !r) return;
    delete lab.summaryErrors[id];
    try {
      lab.summaries[id] = (await api.readReleaseSummary(projectOf(), r.name || r.version)).text || '';
    } catch (e) {
      lab.summaryErrors[id] = errMsg(e);
    }
    render();
  }

  registerView({
    id: 'releases',
    nav: { label: 'Releases', area: 'build', title: 'What shipped and what the next release holds: checked by the release workflow, pushed only on your Ship', icon: window.Icons.icon('tag') },
    markup: () => `
      <section id="view-releases" class="view hidden">
        <div id="rel-body" class="rl-body"></div>
        <div id="rel-promote-modal" class="modal hidden" role="dialog" aria-modal="true" aria-labelledby="rel-promote-title" data-testid="promote-dialog">
          <form id="rel-promote-form" class="modal-card">
            <h3 id="rel-promote-title">${t('releases.promote_to_stable')}</h3>
            <p id="rel-promote-text" class="muted small"></p>
            <div class="field">
              <label for="rel-promote-version">${t('releases.stable_version')}</label>
              <input type="text" id="rel-promote-version" data-testid="stable-version-input" autocomplete="off" placeholder="${t('releases.version_placeholder')}" />
              <div class="hint">${t('releases.stable_version_hint')}</div>
              <div id="rel-promote-built" class="hint" data-testid="promote-built-version"></div>
            </div>
            <p id="rel-promote-error" class="error small" role="alert" data-testid="promote-error"></p>
            <div class="modal-actions">
              <button type="button" id="rel-promote-cancel" class="btn ghost">${t('common.cancel')}</button>
              <button type="submit" class="btn primary" data-testid="confirm-promote">${t('releases.promote')}</button>
            </div>
          </form>
        </div>
      </section>`,
    mount() {
      const box = $('#rel-body');
      $('#rel-promote-form').addEventListener('submit', (e) => { e.preventDefault(); confirmPromote(); });
      $('#rel-promote-cancel').addEventListener('click', closePromote);
      box.addEventListener('click', (e) => {
        const el = (sel) => e.target.closest(sel);
        if (el('[data-rl-filter]')) { lab.filter = el('[data-rl-filter]').dataset.rlFilter; render(); return; }
        if (el('[data-rl-notes-tab]')) { lab.notesTab = el('[data-rl-notes-tab]').dataset.rlNotesTab; render(); return; }
        if (el('[data-testid="suggest-version"]') && window.ReleaseName && lab.data?.next) {
          const input = /** @type {HTMLInputElement} */ ($('#rel-version'));
          window.ReleaseName.suggest({ input, reasonEl: $('#rel-version-reason'), releases: recentOf(lab.data), issues: lab.data.next.issues, ...lab.data.next.intent });
          lab.version = input.value;
          showTagPreview(input.value);
          return;
        }
        if (el('[data-rl-use-version]')) { lab.version = el('[data-rl-use-version]').dataset.rlUseVersion; render(); return; }
        if (el('[data-rl-compare]')) { [lab.base, lab.target] = el('[data-rl-compare]').dataset.rlCompare.split('|'); lab.page = 'compare'; render(); box.scrollIntoView?.({ block: 'start' }); return; }
        if (el('[data-rl-back]')) { lab.page = 'main'; render(); return; }
        if (el('[data-rl-more]')) { lab.shown = (lab.shown || PAGE) + PAGE; render(); return; }
        if (el('[data-rl-rc-all]')) { lab.rcAll = !lab.rcAll; render(); return; }
        if (el('[data-rl-swap]')) { [lab.base, lab.target] = [lab.target, lab.base]; render(); return; }
        if (el('[data-rl-panel]')) { togglePanel(el('[data-rl-panel]').dataset.rlArg, el('[data-rl-panel]').dataset.rlPanel); return; }
        const action = el('[data-rl-action]');
        if (action) runAction(action.dataset.rlAction, action.dataset.rlArg || '');
      });
      box.addEventListener('input', (e) => {
        if (e.target.id === 'rel-version') { lab.version = e.target.value; showTagPreview(e.target.value); }
        if (e.target.id === 'rel-from') lab.from = e.target.value;
      });
      box.addEventListener('change', (e) => {
        const side = e.target.closest('[data-rl-side]');
        if (side) { lab[side.dataset.rlSide] = side.value; render(); return; }
        // the notes: saved by the engine when the field is left
        if (e.target.id === 'rel-notes' && lab.data) {
          // edited by the owner from now on: Regenerate asks first even before the save comes back
          Object.assign(lab.data.next.notes, { markdown: e.target.value, generated: false });
          saveNotes(e.target.value).catch((err) => showToast(t('releases_screen.action_failed'), errMsg(err)));
        }
      });
    },
    show: refresh,
  });
})();
