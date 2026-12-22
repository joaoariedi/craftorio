// @ts-check
/* global api */
// Workflows › Runs (the redesigned screen; it replaced the shared run list there, which Projects ›
// Project still uses): it reads window.RunsBoardData (workflows-runs-data.js: the engine's runs:board and
// runs:board-detail) and draws a summary strip (now, waiting for you, last 24 h, spent today, average
// duration), the "Needs you" band (open gates, paused runs, runs out of credits, failures nobody resumed;
// #821: the same runs as the "Waiting for you" card and the Waiting chip), the status chips
// and filters, the run queue and the runs that only wait (#424: runs:board's queue, areas/runs.js runQueue; texts from
// run-queue.js RunQueue), the runs in progress in one lane per workflow with the Roadmap's stations as columns,
// the finished runs by the owner's day (a parent's child runs under it; older days as totals until
// Show) and the selected run's stations (who worked there, time, cost, why it failed).
// #406: in Simulation mode simulated runs are listed by default (decided the first time it shows);
// when they are hidden, a visible line under the toolbar gives their count and a Show action.
// Each run is a `run-list-row` (data-run: its id) whose header (.pr-row) selects it and opens, under it,
// the run lists' card (run-list.js projectRunBody: the run id, Resume from step…, Send to supervisor,
// Open run, the task, the agents' sessions with their terminals, the Artifacts and Repository columns),
// wired by run-list.js wireRunCards on state.wr (the open cards: expanded, their full rows from
// runs:list { ids }, msgs, arts, repo), so refreshRunRow and the minute tick keep them current.
// window.RunsBoard: mount, show, render, load, refreshSoon (run events, at most every 10 s), showRun
// (a deep link: every period, the run's day open, its card open, scrolled to) and setQuery (Home's
// "running" stage). Reads again every 10 s while it shows. The Artifacts tab (views/artifacts/) is a
// button of its toolbar. Uses app.js globals ($, esc, state, showView, showRun, openGateOf, openDrawer,
// showToast, errMsg, noteRunMeta, runTitleHtml, dateOf, simulationMode), run-list.js (projectRunBody, wireRunCards,
// ensureRunArtifacts, ensureRunRepo, runCostText), StatusPill, RunProgress, Select, I18n and TimeZone.
(() => {
  const D = () => window.RunsBoardData;
  const REFRESH_MS = 10000;
  const DEFAULT_QUERY = { status: 'all', workflow: 'all', origin: 'all', period: 'all', q: '', showSim: false, days: [], open: null };
  /** @type {{ query: Record<string, any>, data: Record<string, any> | null, detail: Record<string, any> | null, selected: string | null, closed: Set<string>, view: string, seq: number, timer: ReturnType<typeof setInterval> | undefined, soon: ReturnType<typeof setTimeout> | undefined, lastLoad: number, error: string | null, scrollTo: string | null, wired: boolean, simFor: boolean | null }} */
  const rb = { query: { ...DEFAULT_QUERY }, data: null, detail: null, selected: null, closed: new Set(), view: 'list', seq: 0, timer: undefined, soon: undefined, lastLoad: 0, error: null, scrollTo: null, wired: false, simFor: null };
  const wr = () => {
    const s = /** @type {Record<string, any>} */ (state.wr);
    if (!s.expanded) s.expanded = new Set();
    if (!s.msgs) s.msgs = new Map();
    if (!Array.isArray(s.runs)) s.runs = [];
    return s;
  };
  const visible = () => state.view === 'workflows' && state.workflowsTab === 'runs';

  // ---- formats ---------------------------------------------------------------------------------
  const num = (n) => I18n.formatNumber(n);
  const usd = (n) => (n == null ? '—' : I18n.formatCost(n));
  const tok = (n) => (n == null ? '—' : I18n.formatTokens(n));
  const price = (r) => r.tokensDetail ? runPriceHtml(r.usd, r.usdApprox, r.usdUnknown, r.usdPartial) : '';
  // the run lists' cost text (tokens when Settings › Show costs in says so; #117 unknown; partial)
  const costHtml = (r) => runCostText({ usd: r.usd, approx: r.usdApprox, unknown: r.usdUnknown, partial: r.usdPartial, runTokens: r.tokensDetail || null }, fmtUsd);
  const dur = (m) => (m == null ? '—' : m < 60 ? t('runsboard.minutes', { n: m }) : t('runsboard.hours_minutes', { h: Math.floor(m / 60), m: m % 60 }));
  const time = (iso) => (iso ? (window.TimeZone ? TimeZone.formatTime(iso, TimeZone.current()) : new Date(iso).toLocaleTimeString(I18n.getLanguage(), { hour: '2-digit', minute: '2-digit' })) : '');
  const started = (iso) => (iso ? `<span data-testid="run-list-started"${window.TimeZone ? ` title="${esc(TimeZone.titleOf(iso, TimeZone.current()))}"` : ''}>${esc(dateOf(iso))}</span>` : '');
  const pill = (status) => (status === 'waiting' ? StatusPill.statusPill('running', { waiting: true }) : StatusPill.statusPill(status));
  const runPill = (r) => (r.status === 'waiting' ? pill('waiting') : StatusPill.runPill(r.status, r.resumedBy));
  const readable = (id) => String(id || '').replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
  const stationName = (st) => (st.gate ? t('backlog_roadmap.your_check') : st.grouped ? RunProgress.groupName(st.name, t) : readable(st.name));
  const ICON = {
    check: window.Icons.icon('check'),
    cross: window.Icons.icon('close'),
    caret: window.Icons.icon('chevron-right'),
  };
  const SEP = ' · ';
  // the timeline's dot of each station state (the others: a hollow dot)
  const DOT_CLASS = { done: 'ok', failed: 'bad', running: 'live', waiting: 'live', stopped: 'stop' };
  const wfLabel = (name) => (typeof displayName === 'function' ? displayName(name) : name);
  const originText = (o = {}) => (o.kind === 'roadmap' ? t('runsboard.origin_roadmap_stage', { stage: o.stage }) : t(`runsboard.origin_${o.kind || 'manual'}`));

  // ---- parts -----------------------------------------------------------------------------------
  function stepCell(st) {
    if (!st) return '';
    const tip = esc(`${stationName(st)}: ${t(`runsboard.state_${st.state}`)}${st.round > 1 ? ` · ${t('runsboard.round_n', { n: st.round })}` : ''}`);
    if (st.state === 'skipped') return `<span class="rnb-step-skip" title="${tip}">—</span>`;
    if (st.state === 'done') return `<span class="rnb-dot ok" title="${tip}">${ICON.check}</span>`;
    if (st.state === 'failed') return `<span class="rnb-dot bad" title="${tip}">${ICON.cross}</span>`;
    if (st.state === 'running' || st.state === 'waiting') return `<span title="${tip}">${pill(st.state)}</span>`;
    if (st.state === 'stopped') return `<span class="rnb-dot stop" title="${tip}"></span>`;
    return `<span class="rnb-dot" title="${tip}"></span>`;
  }
  function miniSteps(r) {
    if (r.children?.length) {
      const seg = r.children.map((c) => `<span class="rnb-seg rnb-seg-${esc(c.chip)}"></span>`).join('');
      return `<span class="rnb-segs" title="${esc(t('runsboard.children_bar', { n: r.children.length }))}">${seg}</span>`;
    }
    const list = (r.stations || []).filter((st) => st.state !== 'skipped');
    if (!list.some((st) => st.state !== 'pending')) return `<span class="muted" title="${esc(t('runsboard.no_steps'))}">—</span>`;
    return `<span class="rnb-mini" title="${esc(list.map((st) => `${stationName(st)}: ${t(`runsboard.state_${st.state}`)}`).join(' · '))}">${list.map((st) => `<span class="rnb-dot sm ${st.state === 'done' ? 'ok' : st.state === 'failed' ? 'bad' : st.state === 'stopped' ? 'stop' : ''}"></span>`).join('')}</span>`;
  }
  function result(r) {
    const x = r.result || {};
    const link = (key) => (x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener" class="rnb-link">${t(key, { pr: x.pr })}</a>` : `<span>${t(key, { pr: x.pr })}</span>`);
    if (x.kind === 'pr_merged') return link('runsboard.pr_merged');
    if (x.kind === 'pr_open') return link('runsboard.pr_open');
    if (x.kind === 'pr_closed') return link('runsboard.pr_closed');
    if (x.kind === 'merged_locally') return `<span class="rnb-ok">${t('runsboard.merged_locally')}</span>`;
    if (x.kind === 'children') return `<span class="${x.delivered < x.total ? 'rnb-bad' : 'rnb-ok'}">${t('runsboard.delivered_of', { count: x.delivered, total: x.total })}</span>`;
    return `<span class="muted">${t('runsboard.no_pr')}</span>`;
  }
  const roundsText = (n) => (n ? t('runsboard.rounds', { count: n }) : '');
  const failureLine = (f) => (!f ? '' : f.testCount ? t('runsboard.tests_failed_line', { count: f.testCount }) : f.message || t('runsboard.failed_no_reason'));
  // the run lists' badges (run-list.js runListRow): simulated, this window, another window, retry of, project
  function badges(r) {
    return [
      r.mock ? `<span class="badge p-mock">${t('run_list.simulated')}</span>` : '',
      r.current ? `<span class="badge live">${t('run_list.this_window')}</span>` : '',
      r.runningElsewhere ? `<span class="badge" title="${t('run_list.another_app_process_on_this_workspace')}">${t('run_list.another_window')}</span>` : '',
      r.retryOf ? `<span class="badge" title="${t('run_list.started_by_a_retry_of_the')}">${t('run_list.retry_of')} ${esc(String(r.retryOf).slice(9))}</span>` : '',
      r.chain && window.ChainModel ? ChainModel.chainBadgesHtml(r.chain) : '',
      r.project ? `<span class="badge" title="${t('run_list.project')}">${esc(r.project.name)}</span>` : '',
    ].filter(Boolean).join(' ');
  }
  // the card the run lists open under a row; its full row comes from runs:list { ids } (loadCards)
  function cardHtml(id) {
    const full = wr().runs.find((x) => x.runId === id);
    if (!full) return `<div class="pr-body"><p class="muted small">${t('runsboard.loading')}</p></div>`;
    ensureRunArtifacts(wr(), full, render);
    ensureRunRepo(wr(), full, render);
    return projectRunBody(full, wr());
  }
  // a run's row: the `run-list-row` around its header (.pr-row) and, open, its card
  function rowShell(r, cls, header, extra = '') {
    const open = wr().expanded.has(r.id);
    return `<div class="pr-run rnb-run${open ? ' open' : ''}${rb.selected === r.id ? ' rnb-row-selected' : ''}" data-testid="run-list-row" data-run="${esc(r.id)}">
      <div class="pr-row rnb-row ${cls}" ${extra} tabindex="0" aria-expanded="${open}" title="${t(open ? 'run_list.hide_sessions' : 'run_list.show_sessions')}">${header}</div>
      ${open ? cardHtml(r.id) : ''}
    </div>`;
  }
  const titleLine = (r, lead = '') => `<div class="rnb-title">${lead}<b class="rnb-title-text">${runTitleHtml(r, r.id)}</b>${StatusPill.resumedLink(r.resumedBy)} ${badges(r)}</div>`;

  // #423: "0/3 working · 1 waiting": the run slots in use (of the limit) vs the live runs that only wait and hold none
  const slotsHtml = (slots) => (slots ? `<div class="small muted" data-testid="run-slots-summary" title="${esc(t('run_slots.hint'))}">${esc(t('run_slots.summary', { used: slots.used, max: slots.max, waiting: slots.waiting }))}${slots.onCi ? esc(t('run_slots.on_ci', { count: slots.onCi })) : ''}</div>` : '');

  // #424: since when an entry of the queue or the waiting list waits ("2 min ago", the full time on hover)
  const sinceHtml = (iso, testid) => (iso ? `<span class="rnb-queue-since muted" data-testid="${testid}"${window.TimeZone ? ` title="${esc(TimeZone.titleOf(iso, TimeZone.current()))}"` : ''}>${esc(fmtRelative(iso) || dateOf(iso))}</span>` : '');
  const issueHtml = (n) => (n ? `<span class="rnb-queue-issue">#${esc(String(n))}</span>` : '');
  // #424: the run queue (areas/runs.js runQueue), above the runs: who waits for a free run slot, in order (a returning
  // run first, marked as going first), with its title, issue, why and since when; a click opens its run or its stage
  function queueHtml(q) {
    const list = q?.queued || [];
    if (!list.length) return '';
    const row = (e, i) => {
      return `<li class="rnb-queue-item${e.returning ? ' returning' : ''}" data-testid="runs-queue-item">
        <span class="rnb-queue-pos" aria-label="${esc(t('run_queue.position', { n: e.position }))}">${esc(String(e.position))}</span>
        <button type="button" class="rnb-queue-title text-cut" data-rb-act="queue_entry" data-rb-id="q${i}" title="${esc(e.title)}">${esc(e.title)}</button>
        ${issueHtml(e.issue)}
        ${e.returning ? `<span class="badge live" title="${esc(t('run_queue.goes_first_hint'))}">${esc(t('run_queue.goes_first'))}</span>` : ''}
        <span class="rnb-queue-why muted text-cut">${esc(RunQueue.reasonText(e))}</span>
        ${sinceHtml(e.since, 'runs-queue-since')}
      </li>`;
    };
    return `<section class="rnb-queue" data-testid="runs-queue-section" aria-label="${esc(t('run_queue.title'))}">
      <div class="rnb-queue-head"><b>${esc(t('run_queue.title'))}</b> <span class="badge">${esc(String(list.length))}</span></div>
      <ol class="rnb-queue-list">${list.map(row).join('')}</ol>
    </section>`;
  }
  // #424: the live runs that only wait (a merge, a person's answer) and hold no slot (#423), apart from the queue, each
  // with the link to its gate or its PR
  function waitingHtml(q) {
    const list = q?.waiting || [];
    if (!list.length) return '';
    const link = (w) => {
      if (w.waits === 'gate') return `<button type="button" class="btn sm" data-testid="runs-waiting-link" data-rb-act="review" data-rb-id="${esc(w.runId)}">${esc(t('run_queue.open_gate'))}</button>`;
      if (w.prUrl) return `<a class="btn sm" data-testid="runs-waiting-link" href="${esc(w.prUrl)}" target="_blank" rel="noopener">${esc(t('run_queue.open_pr', { pr: w.pr }))}</a>`;
      return `<button type="button" class="btn sm" data-testid="runs-waiting-link" data-rb-act="open" data-rb-id="${esc(w.runId)}">${esc(t('runsboard.open'))}</button>`;
    };
    const row = (w) => `<li class="rnb-queue-item" data-testid="runs-waiting-item">
        <button type="button" class="rnb-queue-title text-cut" data-rb-act="open" data-rb-id="${esc(w.runId)}" title="${esc(w.title)}">${esc(w.title)}</button>
        ${issueHtml(w.issue)}
        <span class="badge ${w.waits === 'gate' ? 'warn' : ''}">${esc(RunQueue.waitsText(w))}</span>
        ${sinceHtml(w.since, 'runs-waiting-since')}
        ${link(w)}
      </li>`;
    return `<section class="rnb-queue rnb-waiting" data-testid="runs-waiting-section" aria-label="${esc(t('run_queue.waiting_title'))}">
      <div class="rnb-queue-head"><b>${esc(t('run_queue.waiting_title'))}</b> <span class="badge">${esc(String(list.length))}</span></div>
      <ul class="rnb-queue-list">${list.map(row).join('')}</ul>
    </section>`;
  }

  function summaryHtml(s, slots = null) {
    const card = (cls, head, big, foot, extra = '') => `<div class="rnb-kpi ${cls}"><div class="rnb-kpi-head">${head}</div><div class="rnb-kpi-big">${big}</div>${extra}<div class="rnb-kpi-foot">${foot}</div></div>`;
    const rate = s.last24h.rate;
    const w = s.waiting;
    return `<section class="rnb-summary" aria-label="${t('runsboard.summary')}" data-testid="runsboard-summary">
      ${card('', t('runsboard.now'), t('runsboard.n_running', { n: s.running }), t('runsboard.agents_active', { count: s.activeAgents }), slotsHtml(slots))}
      ${card(w.count ? 'rnb-kpi-warn' : '', t('runsboard.waiting_for_you'), t('runsboard.n_runs', { count: w.count }), w.count ? t('runsboard.waiting_since', { time: dur(w.sinceMinutes) }) : t('runsboard.nothing_waits'))}
      ${card('', t('runsboard.last_24h'), `${s.last24h.success} <small class="rnb-ok">${t('runsboard.word_success')}</small> · ${s.last24h.failed} <small class="rnb-bad">${t('runsboard.word_failed')}</small>`,
    rate == null ? t('runsboard.no_finished_runs') : s.last24h.prevRate == null ? t('runsboard.success_rate', { rate }) : t('runsboard.success_rate_vs', { rate, prev: s.last24h.prevRate }),
    rate == null ? '' : `<div class="rnb-bar" role="img" aria-label="${t('runsboard.success_rate', { rate })}"><span style="width:${rate}%"></span></div>`)}
      ${card('', t('runsboard.spent_today'), `${s.spent.approx ? '≈ ' : ''}${usd(s.spent.usd)}`, s.spent.perRunUsd == null ? t('runsboard.tokens_today', { tokens: tok(s.spent.tokens) }) : t('runsboard.tokens_per_run', { tokens: tok(s.spent.tokens), usd: usd(s.spent.perRunUsd) }))}
      ${card('', t('runsboard.avg_duration'), dur(s.avgMinutes), s.avgRounds == null ? t(`runsboard.in_period_${rb.query.period}`) : t('runsboard.avg_rounds', { avg: num(s.avgRounds), period: t(`runsboard.in_period_${rb.query.period}`) }))}
    </section>`;
  }

  function attentionHtml({ items: list = [], total = 0 } = {}) {
    if (!list.length) return '';
    const item = (a) => `<b>${esc(a.title)}</b> ${t(`runsboard.attention_${a.reason}`, { time: dur(a.sinceMinutes) })}`;
    const review = list.find((a) => a.reason === 'review' || a.reason === 'paused');
    const failed = list.filter((a) => a.reason === 'failed' || a.reason === 'tests_failed').length;
    const titles = list.map((a) => a.title).join(SEP);
    return `<section class="rnb-attention" aria-label="${t('runsboard.needs_you')}" data-testid="runsboard-attention">
      <span class="rnb-attention-badge">${t('runsboard.needs_you_n', { n: total })}</span>
      <span class="rnb-attention-text text-cut" title="${esc(titles)}">${list.map(item).join(SEP)}</span>
      ${review ? `<button type="button" class="btn primary sm" data-rb-act="${review.reason === 'paused' ? 'retry' : 'review'}" data-rb-id="${esc(review.runId)}" data-testid="runsboard-attention-review">${t(review.reason === 'paused' ? 'runsboard.retry' : 'runsboard.review')}</button>` : ''}
      ${failed ? `<button type="button" class="btn sm" data-rb-status="failed">${t('runsboard.see_failures', { count: failed })}</button>` : ''}
    </section>`;
  }

  function toolbarHtml(d) {
    const q = rb.query;
    const chips = ['all', 'running', 'waiting', 'success', 'failed'].map((s) => `<button type="button" class="chip rnb-chip rnb-chip-${s}${q.status === s ? ' active' : ''}" data-rb-status="${s}" data-testid="runsboard-status-${s}" aria-pressed="${q.status === s}">${t(`runsboard.status_${s}`)} <b>${d.counts[s] ?? 0}</b></button>`).join('');
    const views = ['list', 'workflow', 'timeline'].map((v) => `<button type="button" class="${rb.view === v ? 'active' : ''}" data-rb-view="${v}" aria-pressed="${rb.view === v}">${t(`runsboard.view_${v}`)}</button>`).join('');
    // #310: the runs of one workflow, its count beside its name
    const wf = Select.markup(`id="rnb-workflow" data-testid="runs-workflow-filter" aria-label="${esc(t('runsboard.workflow'))}" title="${esc(t('workflows.show_the_runs_of_one_workflow'))}"`, [['all', t('runsboard.all_workflows')], ...d.workflows.map((w) => [w.id, `${w.document ? t('runsboard.documents') : wfLabel(w.name)} (${w.count})`])], q.workflow); // #741: write-doc reads "Documents"
    const origin = Select.markup(`id="rnb-origin" data-testid="runsboard-origin" aria-label="${esc(t('runsboard.origin'))}"`, [['all', t('runsboard.origin_all')], ...d.origins.map((o) => [o, t(`runsboard.origin_${o}`)])], q.origin);
    const period = Select.markup(`id="rnb-period" data-testid="runsboard-period" aria-label="${esc(t('runsboard.period'))}"`, ['all', '24h', '7d', '30d'].map((p) => [p, t(`runsboard.period_${p}`)]), q.period);
    return `<div class="rnb-toolbar">
      <div class="rnb-toolbar-row" role="group" aria-label="${t('runsboard.status')}">
        <div class="seg sm" role="tablist" aria-label="${t('workflows.runs')}"><button type="button" class="active" role="tab" aria-selected="true">${t('workflows.all_runs')}</button><button type="button" role="tab" id="wf-tab-artifacts" data-rb-act="artifacts" aria-selected="false" title="${t('workflows.the_files_the_runs_produced_a')}">${t('workflows.artifacts')}</button></div>
        ${chips}<span class="spacer"></span><div class="seg sm" role="group" aria-label="${t('runsboard.view')}">${views}</div>
        <button type="button" class="btn primary sm" data-rb-act="new_run" data-testid="runsboard-new-run">${t('runsboard.new_run')}</button>
      </div>
      <div class="rnb-toolbar-row">${wf}${origin}${period}
        <label class="check small rnb-nowrap"><input type="checkbox" id="rnb-sim" data-testid="runsboard-simulated"${q.showSim ? ' checked' : ''} /><span>${t('workflows.show_simulated')}</span></label>
        <span class="spacer"></span>
        <input type="text" id="rnb-search" class="rnb-search" data-testid="runsboard-search" value="${esc(q.q)}" placeholder="${t('runsboard.search')}" aria-label="${t('workflows.search_runs')}" spellcheck="false" />
      </div>
      ${!q.showSim && d.hiddenSim ? `<p class="rnb-sim-hidden muted small" data-testid="runsboard-sim-hidden">${t('runsboard.sim_hidden', { count: d.hiddenSim })}${SEP}<button type="button" class="link-btn" data-rb-act="show_sim">${t('runsboard.show')}</button></p>` : ''}
    </div>`;
  }

  function laneHtml(lane) {
    const cols = lane.columns;
    const grid = `grid-template-columns: minmax(160px, 1fr) repeat(${cols.length}, 100px) 150px 20px`;
    const head = `<div class="rnb-grid-run rnb-head" style="${grid}" aria-hidden="true"><span>${t('runsboard.col_run')}</span>${cols.map((c) => `<span class="rnb-c text-cut" title="${esc(stationName(c))}">${esc(stationName(c))}</span>`).join('')}<span>${t('runsboard.col_progress')}</span><span></span></div>`;
    const row = (r) => {
      const by = new Map(r.stations.map((st) => [st.key, st]));
      const activity = r.waitsCredits ? `<span class="text-cut">${t('runsboard.attention_credits')}</span>` : r.chip === 'waiting'
        ? `<button type="button" class="link-btn" data-rb-act="review" data-rb-id="${esc(r.id)}">${t('runsboard.open_review')}</button>`
        : r.at ? `<span class="text-cut">${esc(stationName(r.at))}${r.at.agents?.length ? ` · ${esc(r.at.agents.join(', '))}` : ''}${r.rounds > 1 ? ` · ${t('runsboard.round_n', { n: r.rounds })}` : ''}</span>` : '';
      const header = `<div class="fit-box">${titleLine(r)}
          <div class="rnb-meta"><span class="rnb-tag rnb-tag-origin">${esc(originText(r.origin))}</span>${activity}<span class="rnb-meta-time">${esc(wfLabel(r.workflowName || ''))} · ${started(r.startedAt)}</span></div></div>
        ${cols.map((c) => `<span class="rnb-c">${stepCell(by.get(c.key))}</span>`).join('')}
        <div class="rnb-progress"><span class="rnb-ring${r.chip === 'waiting' ? ' warn' : ''}" style="--p:${r.progress || 0}" role="img" aria-label="${t('runsboard.progress_pct', { n: r.progress || 0 })}">${r.progress || 0}%</span><span class="rnb-progress-text">${dur(r.minutes)}<br><span data-testid="run-list-cost">${costHtml(r)}</span>${price(r)}</span></div>
        <span class="rnb-caret">${ICON.caret}</span>`;
      return rowShell(r, `rnb-grid-run${r.chip === 'waiting' ? ' rnb-row-waiting' : ''}`, header, `style="${grid}"`);
    };
    return `<div class="rnb-lane" role="group" aria-label="${esc(lane.name)}"><div class="rnb-lane-head"><b>${esc(wfLabel(lane.name))}</b><span class="muted small">${t('runsboard.n_runs', { count: lane.runs.length })}</span></div>${head}${lane.runs.map(row).join('')}</div>`;
  }
  function runningHtml(lanes) {
    const all = lanes.flatMap((l) => l.runs);
    const left = all.reduce((m, r) => Math.max(m, r.leftMinutes || 0), 0);
    return `<section class="rnb-card" aria-label="${t('runsboard.in_progress')}" data-testid="runsboard-running">
      <div class="rnb-card-head"><b>${t('runsboard.in_progress')}</b>${all.length ? `<span class="muted small">${left ? t('runsboard.in_progress_line', { count: all.length, eta: dur(left) }) : t('runsboard.n_runs', { count: all.length })}</span>` : ''}</div>
      ${all.length ? lanes.map(laneHtml).join('') : `<p class="empty-state rnb-empty muted small">${t('runsboard.nothing_running')}</p>`}
    </section>`;
  }

  function doneRow(r, child = false) {
    const parent = !!r.children?.length;
    const showKids = parent && !rb.closed.has(r.id);
    const wf = esc(wfLabel(r.workflowName || ''));
    const sub = r.failure ? `<span class="rnb-bad">${esc(failureLine(r.failure))}${r.rounds > 1 ? ` · ${roundsText(r.rounds)}` : ''}</span> · ${wf} · ${started(r.startedAt)}`
      : parent ? `${t('runsboard.children_line', { n: r.children.length, ok: r.children.filter((c) => c.chip === 'success').length, failed: r.children.filter((c) => c.chip === 'failed').length, time: '' }).replace(/ · $/, '')} · ${wf} · ${started(r.startedAt)}`
        : [wf, child ? '' : esc(originText(r.origin)), roundsText(r.rounds), started(r.startedAt)].filter(Boolean).join(' · ');
    const delta = r.estimateDeltaPct == null ? '' : `<br><span class="${r.estimateDeltaPct <= 0 ? 'rnb-ok' : 'rnb-warn'}" title="${t('runsboard.vs_median')}">${t('runsboard.vs_estimate', { pct: `${r.estimateDeltaPct > 0 ? '+' : '−'}${Math.abs(r.estimateDeltaPct)}%` })}</span>`;
    const fold = parent ? `<button type="button" class="rnb-fold${showKids ? ' open' : ''}" data-rb-fold="${esc(r.id)}" aria-expanded="${showKids}" aria-label="${t(showKids ? 'runsboard.fold' : 'runsboard.unfold')}">${ICON.caret}</button>` : '';
    const header = `<span>${runPill(r)}</span>
      <div class="fit-box${child ? ' rnb-child' : ''}">${titleLine(r, fold)}<div class="rnb-sub text-cut">${sub}</div></div>
      <span>${miniSteps(r)}</span>
      <span class="mono small">${dur(r.minutes)}${delta}</span>
      <span class="mono small"><span data-testid="run-list-cost">${costHtml(r)}</span>${price(r)}</span>
      <span class="small rnb-result">${result(r)}</span>`;
    return rowShell(r, `rnb-grid-done${parent ? ' rnb-row-parent' : ''}`, header) + (showKids ? r.children.map((c) => doneRow(c, true)).join('') : '');
  }

  function doneHtml(groups) {
    const head = `<div class="rnb-grid-done rnb-head" aria-hidden="true"><span>${t('runsboard.col_status')}</span><span>${t('runsboard.col_run')}</span><span>${t('runsboard.col_steps')}</span><span>${t('runsboard.col_duration')}</span><span>${t('runsboard.col_cost')}</span><span>${t('runsboard.col_result')}</span></div>`;
    const dayName = (g) => (g.day === 'today' || g.day === 'yesterday' ? t(`runsboard.day_${g.day}`) : window.TimeZone ? TimeZone.formatLocale(TimeZone.startOfDayKey(g.key, TimeZone.current()) + 12 * 36e5, { weekday: 'short', day: '2-digit', month: '2-digit' }, TimeZone.current()) : g.key);
    const totals = (g) => t('runsboard.day_totals', { count: g.totals.runs, ok: g.totals.success, failed: g.totals.failed, usd: usd(g.totals.usd) });
    const group = (g, i) => (g.collapsed
      ? `<div class="rnb-day"><b>${esc(dayName(g))}</b><span>${totals(g)}</span><button type="button" class="link-btn" data-rb-day="${esc(g.key)}">${t('runsboard.show')}</button></div>`
      : `${i ? `<div class="rnb-day rnb-day-open"><b>${esc(dayName(g))}</b><span>${totals(g)}</span></div>` : ''}${head}${g.runs.map((r) => doneRow(r)).join('')}`);
    const first = groups[0];
    return `<section class="rnb-card" aria-label="${t('runsboard.finished')}" data-testid="runsboard-done">
      <div class="rnb-card-head"><b>${t('runsboard.finished')}</b>${first ? `<span class="muted small">${esc(dayName(first))} · ${totals(first)}</span>` : ''}</div>
      ${groups.length ? `<div>${groups.map(group).join('')}</div>` : `<p class="empty-state rnb-empty muted small">${t('runsboard.nothing_matches')}</p>`}
    </section>`;
  }

  function detailHtml(d) {
    if (!d) return `<aside class="rnb-detail" aria-label="${t('runsboard.detail')}" data-testid="runsboard-detail"><p class="muted small">${t('runsboard.pick_a_run')}</p></aside>`;
    const kv = (k, v) => `<div class="rnb-kv"><span class="rnb-lbl">${k}</span><span class="mono">${v}</span></div>`;
    const icon = (s) => `<span class="rnb-dot ${DOT_CLASS[s] || ''}">${s === 'done' ? ICON.check : s === 'failed' ? ICON.cross : ''}</span>`;
    const who = (x) => x.agents.filter((a) => !a.human).map((a) => `${esc(a.name)}${a.model ? ` (${esc(a.model)})` : ''}`).join(', ');
    const step = (x) => `<li class="rnb-tl${x.state === 'pending' ? ' muted' : ''}">${icon(x.state)}<div class="fit-box">
      <div><b>${esc(stationName(x))}</b>${who(x) ? ` · ${who(x)}` : ''}</div>
      <div class="rnb-tl-sub${x.state === 'failed' ? ' rnb-bad' : ''}">${[x.state === 'pending' ? t('runsboard.state_pending') : '', x.minutes != null ? dur(x.minutes) : '', x.usd ? usd(x.usd) : '', x.round > 1 ? t('runsboard.round_n', { n: x.round }) : '', x.failure ? esc(failureLine(x.failure)) : ''].filter(Boolean).join(' · ')}</div>
      ${x.failure?.tests?.length ? `<pre class="rnb-log">${x.failure.tests.map((s) => `✕ ${esc(s)}`).join('\n')}</pre>` : ''}</div></li>`;
    const pr = d.pr?.url ? `<a href="${esc(d.pr.url)}" target="_blank" rel="noopener" class="btn sm">${t('runsboard.open_pr', { pr: d.pr.number })}</a>` : '';
    const detailCost = d.usdUnknown ? `<span title="${esc(t('runsboard.cost_unknown'))}">—</span>` : usd(d.usd);
    return `<aside class="rnb-detail" aria-label="${t('runsboard.detail')}" data-testid="runsboard-detail">
      <div class="rnb-detail-top">${pill(d.status)}<span class="mono small muted text-cut" title="${esc(d.id)}">${esc(d.id)}</span></div>
      <h2 class="rnb-detail-title">${esc(d.title)}</h2>
      <div class="rnb-detail-sub muted small">${esc(wfLabel(d.workflowName || ''))} · ${esc(originText(d.origin))}</div>
      <div class="rnb-kvs">${kv(t('runsboard.col_duration'), dur(d.minutes))}${kv(t('runsboard.col_cost'), detailCost)}${kv(t('runsboard.col_rounds'), d.rounds || '—')}</div>
      ${runProgressStrip({ ...d, status: d.runStatus })}
      <div class="rnb-lbl">${t('runsboard.timeline')}</div>
      ${d.timeline.length ? `<ol class="rnb-timeline">${d.timeline.map(step).join('')}</ol>` : `<p class="muted small">${t('runsboard.no_steps')}</p>`}
      ${!d.timeline.some((x) => x.failure) && d.failure ? `<p class="small rnb-bad">${esc(failureLine(d.failure))}</p>` : ''}
      <div class="rnb-detail-actions">
        ${d.status === 'waiting' ? `<button type="button" class="btn primary sm" data-rb-act="review" data-rb-id="${esc(d.id)}">${t('runsboard.review')}</button>` : ''}
        ${d.resumable ? `<button type="button" class="btn primary sm" data-rb-act="retry" data-rb-id="${esc(d.id)}">${t('runsboard.retry')}</button>` : ''}
        <button type="button" class="btn sm" data-rb-act="open" data-rb-id="${esc(d.id)}">${t('runsboard.open')}</button>
        ${pr}
      </div>
    </aside>`;
  }

  function emptyHtml() {
    return `<div class="empty-state" data-testid="runsboard-empty"><b>${esc(t('workflows.no_workflows_have_run_yet'))}</b><button type="button" class="btn primary" data-rb-act="new_run">${t('run_list.start_workflow')}</button></div>`;
  }
  const noRunsAtAll = (d) => !d.totalRuns && !d.hiddenSim;

  // ---- drawing and reading -----------------------------------------------------------------------
  function render() {
    const box = $('#runsboard-body');
    if (!box) return;
    // a run's title being edited stays until it is saved or cancelled (run-meta.js renders again)
    const active = document.activeElement;
    if (active && box.contains(active) && active.classList.contains('run-title-input')) return;
    const d = rb.data;
    if (!d) { box.innerHTML = rb.error ? `<p class="error small">${esc(rb.error)}</p>` : `<p class="muted small">${t('runsboard.loading')}</p>`; return; }
    const focus = focusKey();
    box.innerHTML = noRunsAtAll(d) ? emptyHtml() : `${rb.error ? `<p class="error small">${esc(rb.error)}</p>` : ''}${summaryHtml(d.summary, d.slots)}${attentionHtml(d.attention)}${toolbarHtml(d)}${queueHtml(d.queue)}${waitingHtml(d.queue)}${runningHtml(d.running)}
      <div class="rnb-split">${doneHtml(d.done)}${detailHtml(rb.detail)}</div>`;
    wireRunCards(box, wr(), render, { rows: false });
    restoreFocus(focus);
    if (rb.scrollTo) {
      const row = box.querySelector(`[data-testid="run-list-row"][data-run="${CSS.escape(rb.scrollTo)}"]`);
      if (row) { rb.scrollTo = null; row.scrollIntoView({ block: 'center' }); }
    }
  }
  // what had the keyboard focus, so a redraw puts it back: the search box (with its caret), a row, a chip, a button
  const FOCUS_ATTRS = ['data-rb-status', 'data-rb-fold', 'data-rb-day', 'data-rb-view'];
  function focusKey() {
    const el = /** @type {HTMLElement | null} */ (document.activeElement);
    if (!el || !$('#runsboard-body')?.contains(el)) return null;
    if (el.id) return `#${CSS.escape(el.id)}`;
    const run = /** @type {HTMLElement | null} */ (el.closest('[data-run]'));
    if (el.classList.contains('pr-row') && run) return `[data-run="${CSS.escape(run.dataset.run || '')}"] > .pr-row`;
    const attr = FOCUS_ATTRS.find((a) => el.hasAttribute(a));
    if (attr) return `[${attr}="${CSS.escape(el.getAttribute(attr) || '')}"]`;
    if (el.dataset.rbAct) return `[data-rb-act="${CSS.escape(el.dataset.rbAct)}"]${el.dataset.rbId ? `[data-rb-id="${CSS.escape(el.dataset.rbId)}"]` : ''}`;
    return null;
  }
  function restoreFocus(key) {
    const el = key && $('#runsboard-body')?.querySelector(key);
    if (!el) return;
    el.focus({ preventScroll: true });
    if (el.id === 'rnb-search') el.setSelectionRange(el.value.length, el.value.length);
  }
  const firstRun = (d) => d.running[0]?.runs[0]?.id || d.done.find((g) => g.runs.length)?.runs[0]?.id || null;
  // the open cards' full rows (runs:list { ids }: sessions, artifact count, error, task), noted for the titles
  async function loadCards() {
    const ids = [...wr().expanded];
    if (!ids.length) { wr().runs = []; return; }
    const res = await api.listRuns({ ids });
    wr().runs = res?.runs || [];
    noteRunMeta(wr().runs);
  }
  // #657: the board as it last showed for the same filters, drawn until the engine answers; { query, data }. Only the
  // board without filters is kept for the next window, which starts on it (#310: a filter is not saved)
  const queryKey = (query = rb.query) => JSON.stringify({ ...query, open: null });
  const unfiltered = (key) => key === queryKey({ ...DEFAULT_QUERY, showSim: rb.query.showSim });
  function recall() {
    const last = rb.data ? null : window.LastState?.read('runs-board');
    if (last?.query === queryKey()) rb.data = last.data;
  }
  async function load() {
    const query = queryKey();
    const seq = ++rb.seq;
    rb.lastLoad = Date.now();
    try {
      const [data] = await Promise.all([D().load(rb.query), loadCards()]);
      if (seq !== rb.seq) return; // a newer read won
      noteRunMeta(listedRuns(data));
      if (!rb.selected || (!rb.scrollTo && !listedRuns(data).some((r) => r.id === rb.selected))) rb.selected = firstRun(data);
      const detail = rb.selected ? await D().detail(rb.selected) : null;
      if (seq !== rb.seq) return;
      rb.data = data;
      window.LastState?.save('runs-board', { query, data }, { disk: unfiltered(query) });
      rb.detail = detail;
      rb.error = null;
    } catch (e) {
      if (seq !== rb.seq) return;
      rb.error = t('runsboard.could_not_read', { error: errMsg(e) });
    }
    if (visible()) render();
  }
  const listedRuns = (d) => [...d.running.flatMap((l) => l.runs), ...d.done.flatMap((g) => g.runs.flatMap((r) => [r, ...(r.children || [])]))];
  // a click wins over a read in flight (rb.seq): the older read drops its answer
  async function select(id) {
    const seq = ++rb.seq;
    rb.selected = id;
    let detail = null;
    try { detail = await D().detail(id); } catch (e) { showToast(t('runsboard.could_not_read', { error: errMsg(e) })); }
    if (seq !== rb.seq) return;
    rb.detail = detail;
    render();
  }
  // a row's header: selects the run and opens (or closes) its card
  async function toggle(id) {
    const open = wr().expanded;
    if (open.has(id) && rb.selected === id) {
      open.delete(id);
      // a reopened card starts on Produced and its first pages again (#289)
      if (wr().arts?.get(id)) wr().arts.get(id).filter = null;
      wr().runs = wr().runs.filter((r) => r.runId !== id);
      return render();
    }
    open.add(id);
    render();
    try { await loadCards(); } catch (e) { showToast(t('runsboard.could_not_read', { error: errMsg(e) })); }
    return select(id);
  }
  async function act(action, id) {
    try {
      if (action === 'open') return showRun(id);
      if (action === 'review') return state.runs.has(id) ? openGateOf(id) : showRun(id);
      if (action === 'queue_entry') return RunQueue.openEntry?.(rb.data?.queue?.queued?.[Number(String(id).slice(1))]);
      if (action === 'retry') return window.openResumeDialog ? window.openResumeDialog(id) : showRun(id);
      if (action === 'new_run') return openDrawer();
      if (action === 'open_folder') return await api.openPath(state.ws.workflows);
      if (action === 'artifacts') return showView('artifacts');
      if (action === 'show_sim') { rb.query.showSim = true; return await load(); }
    } catch (e) { showToast(t('runsboard.action_failed'), errMsg(e)); }
    return null;
  }

  function onClick(e) {
    if (e.target.closest('a[href]')) return; // a PR link opens outside
    const el = e.target.closest('[data-rb-status],[data-rb-view],[data-rb-fold],[data-rb-day],[data-rb-act]');
    if (el) {
      if (el.dataset.rbStatus) { rb.query.status = el.dataset.rbStatus; return load(); }
      if (el.dataset.rbView) {
        rb.view = el.dataset.rbView;
        if (rb.view !== 'list') showToast(t('runsboard.view_not_ready'));
        return render();
      }
      if (el.dataset.rbFold) { const id = el.dataset.rbFold; rb.closed.has(id) ? rb.closed.delete(id) : rb.closed.add(id); return render(); }
      if (el.dataset.rbDay) { rb.query.days = [...new Set([...rb.query.days, el.dataset.rbDay])]; return load(); }
      return act(el.dataset.rbAct, el.dataset.rbId || null);
    }
    // a row's header (not a control inside it: the title's pencil, the Resumed link, a badge link)
    const header = e.target.closest('.pr-row.rnb-row');
    if (header && !e.target.closest('button, a, input, select, textarea')) return toggle(header.closest('[data-run]').dataset.run);
    return null;
  }
  function wire() {
    const box = $('#runsboard-body');
    if (!box || rb.wired) return;
    rb.wired = true;
    box.addEventListener('click', onClick);
    box.addEventListener('keydown', (e) => {
      if (e.target.classList?.contains('pr-row') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(e.target.closest('[data-run]').dataset.run); }
    });
    box.addEventListener('change', (e) => {
      const id = e.target.id;
      if (id === 'rnb-workflow') rb.query.workflow = e.target.value;
      else if (id === 'rnb-origin') rb.query.origin = e.target.value;
      else if (id === 'rnb-period') { rb.query.period = e.target.value; rb.query.days = []; }
      else if (id === 'rnb-sim') rb.query.showSim = e.target.checked;
      else return;
      load();
    });
    let timer = null;
    box.addEventListener('input', (e) => {
      if (e.target.id !== 'rnb-search') return;
      clearTimeout(timer);
      timer = setTimeout(() => { rb.query.q = e.target.value.trim(); load(); }, 250);
    });
  }
  // reads again every REFRESH_MS while the tab shows (a read is local: the run index and the live runs)
  function startRefresh() {
    clearInterval(rb.timer);
    rb.timer = setInterval(() => {
      if (!visible()) { clearInterval(rb.timer); rb.timer = undefined; return; }
      // not while a select of the toolbar is open or focused: a redraw would close it mid-choice
      const el = document.activeElement;
      if (!document.hidden && !(el?.tagName === 'SELECT' && $('#runsboard-body')?.contains(el))) load();
    }, REFRESH_MS);
  }
  // run events: one read at most every REFRESH_MS while the tab shows
  function refreshSoon() {
    if (rb.soon || !visible()) return;
    rb.soon = setTimeout(() => { rb.soon = undefined; if (visible()) load(); }, Math.max(0, REFRESH_MS - (Date.now() - rb.lastLoad)));
  }
  // #406: Simulation mode lists simulated runs by default. Set when it first shows (after boot read
  // the settings) and again when the mode changed since (Settings › Execution); the owner's own
  // choice (the box, a setQuery, a deep link) stays while the mode doesn't change.
  function decideSim() {
    const on = simulationMode();
    if (rb.simFor === on) return;
    rb.simFor = on;
    rb.query.showSim = on;
  }
  function show() { wire(); decideSim(); recall(); render(); load(); startRefresh(); }
  // a deep link (app.js openPastRun, Home): every period, the run's day listed, its card open, scrolled to
  function showRun(runId) {
    rb.simFor = simulationMode();
    rb.query = { ...DEFAULT_QUERY, period: 'all', showSim: true, open: runId };
    rb.selected = runId;
    rb.scrollTo = runId;
    wr().expanded.add(runId);
    state.workflowsTab = 'runs';
    showView('workflows');
  }
  function setQuery(patch) {
    if ('showSim' in patch) rb.simFor = simulationMode();
    rb.query = { ...rb.query, ...patch, days: [] };
  }

  window.RunsBoard = { load, query: () => ({ ...rb.query }), refreshSoon, render: () => { if (visible()) render(); }, setQuery, show, showRun };
})();

// #245: the run lists (run-list.js renderRunListsSoon) and the frame repaint Workflows › Runs while it
// shows: these live here, in the run kit, so the kit never reads the Workflows screen (workflows.js)
const workflowRunsVisible = () => state.view === 'workflows' && state.workflowsTab === 'runs';
function renderWorkflowRuns() { window.RunsBoard?.render(); }
