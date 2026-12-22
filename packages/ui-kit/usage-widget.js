/* global api */
// The top bar's usage widget and its popover: tokens, cost and budgets per CLI (loadUsage, and
// loadUsageThrottled while a run streams results), this orchestrator's or the whole machine's
// (setUsageScope). Also the helpers the Usage and Workflows screens and the run list share: fmtTok,
// fmtUsd, costInTokens / fmtTokCost / ioTok / fmtCostOf (#143), parseAmount, meterHtml, the budget status and runsTableHtml. initUsageWidget() wires it
// from app.js's init(). #778: an import's job or reading turn that ended (api.onOnboardingChanged) reads the usage again,
// and money spent with no token count is said in dollars, never "0 tokens".

// Usage (tokens / cost / budgets per CLI)
function fmtTok(n) {
  n = Number(n) || 0;
  const a = Math.abs(n);
  const short = (v, s) => `${v.toFixed(v < 100 ? 1 : 0).replace(/\.0$/, '')}${s}`;
  if (a >= 1e9) return short(n / 1e9, 'B');
  if (a >= 1e6) return short(n / 1e6, 'M');
  if (a >= 1e3) return short(n / 1e3, 'K');
  return String(Math.round(n));
}
// approx (#72): the amount includes a cost the app does not know; #387: drawn by I18n.formatCost (the
// interface language, always in US$)
const fmtUsd = (n, approx = false) => `${approx ? '≈ ' : ''}${I18n.formatCost(n)}`;
// #143 Show costs in (settings.costUnit, I18n.costsInTokens): tokens unless the user chose dollars, read
// on each draw so the setting applies at once; fmtTokCost: a cost in tokens (I18n.formatTokenCost)
const costInTokens = () => I18n.costsInTokens(typeof state !== 'undefined' ? state?.settings : null);
const fmtTokCost = (n, approx = false) => I18n.formatTokenCost(n, undefined, approx);
// #143: a usage total's token figure (SessionCost.tokenFigure: input + output, the cache left out) and its cost as the setting says
const ioTok = (tk) => SessionCost.tokenFigure(tk).total;
const fmtCostOf = (tokens, usd, approx = false) => (costInTokens() ? fmtTokCost(tokens) : fmtUsd(usd, approx));
// Separate a known price from the preferred token figure. An unpriced session is not free.
function runPriceHtml(usd, approx, unknown, partial) {
  if (!costInTokens() || unknown || !(usd > 0)) return '';
  const suffix = partial ? ' (' + t('run_list.cost_partial') + ')' : '';
  return `<br><span class="muted small" data-testid="run-price">${fmtUsd(usd, approx || partial)}${suffix}</span>`;
}
function usageRunPrice(row) {
  if (row.costApprox && !row.costUsd) return t('run_list.cost_unknown');
  return fmtUsd(row.costUsd, row.costApprox);
}
// Parses "12.5", "12,5", "$50", "1.5M", "200k" (empty -> null, invalid -> NaN).
function parseAmount(v) {
  const t = String(v ?? '').trim().replace(/[\s$_]/g, '');
  if (!t) return null;
  const m = /^(\d+(?:[.,]\d+)?)([kmb])?$/i.exec(t);
  if (!m) return NaN;
  return Number(m[1].replace(',', '.')) * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase()] || 1);
}
const STATUS_RANK = { ok: 0, warn: 1, over: 2 };
const STATUS_TEXT = { get ok() { return t('usage_widget.within_budget'); }, get warn() { return t('usage_widget.near_limit'); }, get over() { return t('usage_widget.over_limit'); } };
const pctStatus = (p) => (p == null ? 'ok' : p >= 1 ? 'over' : p >= 0.8 ? 'warn' : 'ok');
const worstStatus = (providers) => (providers || []).reduce((w, p) => ((STATUS_RANK[p.status] || 0) > STATUS_RANK[w] ? p.status : w), 'ok');
function monthLabel(ym) {
  const [y, m] = String(ym || '').split('-').map(Number);
  return y && m ? new Date(y, m - 1, 1).toLocaleString(typeof uiLocale === 'function' ? uiLocale() : 'en-US', { month: 'long', year: 'numeric' }) : t('usage_widget.this_month');
}

// #389: first paint first: the usage and the 24/7 chip (slow reads) are asked once Home is drawn
// (call the returned function), their widgets show that they are loading meanwhile; asked anyway
// after `ms` if init() fails before that.
function deferSlowReads(ms) {
  let asked = false;
  const ask = () => {
    clearTimeout(fallback);
    if (asked) return;
    asked = true;
    loadUsage();
    window.OccupancyChip?.refresh?.();
  };
  const fallback = setTimeout(ask, ms);
  return ask;
}

let usageLoading = null;
let usageLastLoad = 0;
let usageTimer = null;
function loadUsage() {
  if (usageLoading) return usageLoading;
  usageLoading = (async () => {
    const scope = state.usageScope;
    try {
      const u = await api.getUsage(scope);
      if (scope === state.usageScope) { state.usage = u; state.usageError = null; }
    } catch (e) {
      if (scope === state.usageScope) state.usageError = errMsg(e);
    }
    usageLoading = null;
    usageLastLoad = Date.now();
    if (scope !== state.usageScope) return loadUsage(); // scope changed while loading
    renderUsageAll();
  })();
  if (usageBusy()) $('#usage-widget')?.setAttribute('aria-busy', 'true');
  return usageLoading;
}

// #389: true while the usage is read and nothing of this scope is on screen yet (the widget and
// Home's "Cost today" show their loading state; the app reads it after the first paint)
const usageBusy = () => !!usageLoading && (!state.usage || usageStale());

function setUsageScope(scope) {
  if (scope !== 'machine') scope = 'orchestrator';
  if (scope === state.usageScope) return;
  state.usageScope = scope;
  if (!$('#usage-pop').classList.contains('hidden')) loadUsageReport();
  try { localStorage.setItem(USAGE_SCOPE_KEY, scope); } catch { /* ignore */ }
  state.usageError = null;
  renderUsageAll();
  loadUsage();
}

function renderScopeToggles() {
  document.querySelectorAll('[data-scope]').forEach((b) => {
    const on = b.dataset.scope === state.usageScope;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
}

// True while the data on screen belongs to the other scope (a reload is in flight).
const usageStale = () => !!state.usage && (state.usage.scope || 'orchestrator') !== state.usageScope;

// At most one load every 5 s while a run is streaming results.
function loadUsageThrottled() {
  if (usageTimer) return;
  const wait = Math.max(0, 5000 - (Date.now() - usageLastLoad));
  usageTimer = setTimeout(() => { usageTimer = null; loadUsage(); }, wait);
}

function renderUsageAll() {
  renderScopeToggles();
  renderUsageWidget();
  if (!$('#usage-pop').classList.contains('hidden')) renderUsagePopover();
  if (state.view === 'usage') window.renderUsage?.(); // the Usage screen's, when its front is shipped (#579)
  if (state.view === 'dashboard') Actions.call('paintHome'); // Home's "Cost today", when Home is on the page (#242, #245)
}

function renderUsageWidget() {
  const u = state.usage;
  const btn = $('#usage-widget');
  btn.setAttribute('aria-busy', String(usageBusy()));
  btn.classList.toggle('unavailable', !u && !!state.usageError);
  if (!u) {
    $('#usage-widget-text').textContent = state.usageError ? t('usage_widget.usage_unavailable') : '—';
    $('#usage-widget-dot').className = 'u-dot';
    $('#usage-widget-today').classList.add('hidden');
    $('#usage-widget-scope').classList.add('hidden');
    return;
  }
  const m = u.totals?.month || {};
  const worst = worstStatus(u.providers);
  const machine = u.scope === 'machine';
  const today = u.totals?.today;
  const period = today || m;
  const tokens = ioTok(period.tokens) || Number(period.tokens?.total) || 0;
  const amount = !tokens && period.costUsd > 0 ? fmtUsd(period.costUsd, period.costApprox) : fmtTokCost(tokens);
  const label = today ? t('usage_widget.header_today', { amount }) : t('usage_widget.this_month') + ' · ' + amount;
  const runs = !machine && today?.runs > 0 ? t(today.runs === 1 ? 'usage_widget.header_run' : 'usage_widget.header_runs', { count: today.runs }) : '';
  const display = $('#usage-widget-text');
  if (today) {
    display.innerHTML = `<span class="muted">${t('usage_widget.day_label')}</span> <b>${esc(amount)}</b>${runs ? ` <span class="muted">·</span> ${esc(runs)}` : ''}`;
  } else display.textContent = label;
  if (!btn.querySelector('.ui-icon')) btn.insertAdjacentHTML('beforeend', window.Icons.icon('chevron-down'));
  $('#usage-widget-dot').className = `u-dot st-${worst}`;
  $('#usage-widget-scope').classList.toggle('hidden', !machine);
  const usageTitle = t(machine ? 'usage_widget.machine_usage_in_month' : 'usage_widget.orchestrator_usage_in_month', {
    month: monthLabel(u.month), total: I18n.formatTokens(ioTok(m.tokens) || Number(m.tokens?.total) || 0),
    costUsd: fmtUsd(m.costUsd, m.costApprox), status: STATUS_TEXT[worst],
  });
  btn.title = [usageTitle, today ? label : '', runs, period.costApprox ? t('run_list.cost_approx_tip') : ''].filter(Boolean).join(' · ');
  renderSpending(u.spending);
}

// #206: today's (or tonight's, under the Night watch) spending against the budget, "$38 / $60 today":
// shown when a budget is set or something was spent today; warn at 80 %, over at 100 %.
// #143: a cap may be in US$ or in tokens (limitTokens): the period and the percent follow the cap's own
// unit (both set: the nearer to its limit), as budget.js meterText picks the line
const hasCap = (p) => !!(p?.limitUsd || p?.limitTokens);
const capShare = (p) => Math.max(p.limitUsd ? p.spentUsd / p.limitUsd : 0, p.limitTokens ? (Number(p.spentTokens) || 0) / p.limitTokens : 0);
function renderSpending(sp) {
  const el = $('#usage-widget-today');
  const p = hasCap(sp?.night) ? sp.night : sp?.day;
  const show = !!p && hasCap(p) && capShare(p) >= 0.8;
  el.classList.toggle('hidden', !show);
  if (!show) return;
  const pct = capShare(p);
  const tokensOnly = p.limitTokens && !p.limitUsd;
  const spent = tokensOnly ? fmtTokCost(p.spentTokens) : fmtUsd(p.spentUsd, p.estimated);
  const limit = tokensOnly ? fmtTokCost(p.limitTokens) : p.limitUsd ? fmtUsd(p.limitUsd) : '';
  const amount = limit ? spent + ' / ' + limit : spent;
  el.textContent = t(p === sp.night ? 'usage_widget.amount_tonight' : 'usage_widget.amount_today', { amount });
  el.className = `u-today mono${pct >= 1 ? ' st-over' : pct >= 0.8 ? ' st-warn' : ''}`;
  const night = p === sp.night;
  const raised = p.raised ? t('usage_widget.raised_for_this_period') : '';
  const budget = !hasCap(p) ? t('usage_widget.no_budget_set') : night ? t('usage_widget.against_the_night_budget', { raised }) : t('usage_widget.against_the_daily_budget', { raised });
  el.title = `${night ? t('usage_widget.spent_since_the_night_watch') : t('usage_widget.spent_today')}${budget}${p.estimated ? t('usage_widget.some_costs_are_estimated') : ''}.`;
}

function toggleUsagePopover() {
  if ($('#usage-pop').classList.contains('hidden')) openUsagePopover();
  else closeUsagePopover();
}

function openUsagePopover() {
  $('#usage-pop').classList.remove('hidden');
  $('#usage-widget').setAttribute('aria-expanded', 'true');
  loadUsageReport();
  renderUsagePopover();
  loadUsage();
}

function closeUsagePopover() {
  $('#usage-pop').classList.add('hidden');
  $('#usage-widget').setAttribute('aria-expanded', 'false');
}

function meterHtml(label, pct, used, limit, compact = false) {
  return meterRaw(label, pct, `${used} / ${limit} · ${Math.round((Number(pct) || 0) * 100)}%`, compact);
}

// pct is a 0..1+ fraction (null = unknown); detail is the right-hand text.
function meterRaw(label, pct, detail, compact = false) {
  const p = Number(pct) || 0;
  const w = Math.min(100, Math.max(0, p * 100));
  return `<div class="meter st-${pctStatus(pct)}${compact ? ' compact' : ''}">
    <div class="meter-top"><span>${esc(label)}</span><span class="mono">${esc(detail)}</span></div>
    <div class="meter-bar"><span style="width:${w.toFixed(1)}%"></span></div>
  </div>`;
}

let usageReport = null;
async function loadUsageReport() {
  const scope = state.usageScope;
  const to = window.TimeZone.dayKey(Date.now(), window.TimeZone.current());
  const from = window.TimeZone.shiftDay(to, -29);
  if (usageReport?.scope === scope && usageReport.to === to && Date.now() - usageReport.at < 60000) return;
  const request = { scope, to, at: Date.now(), loading: true };
  usageReport = request;
  try {
    const [today, period] = await Promise.all([api.getAnalytics({ scope, from: to, to }), api.getAnalytics({ scope, from, to })]);
    request.days = period.byDay;
    request.models = today.byModel.filter((m) => m.tokens > 0);
  } catch {
    request.at = 0;
  }
  request.loading = false;
  if (request === usageReport && !$('#usage-pop').classList.contains('hidden')) renderUsagePopover();
}

function usageModelChart(report) {
  if (!report?.days) return `<p class="muted small">${t(report?.loading ? 'usage_widget.loading' : 'usage_widget.usage_unavailable')}</p>`;
  const total = report.models.reduce((sum, m) => sum + m.tokens, 0);
  const largest = Math.max(1, ...report.days.map((d) => d.tokens));
  const sum = report.days.reduce((n, d) => n + d.tokens, 0);
  const colors = ['var(--accent)', 'var(--green)', 'var(--amber)', 'var(--muted)'];
  const segments = report.models.map((m, i) => `<i style="background:${colors[i % 4]};flex:${m.tokens}"></i>`);
  const models = report.models.map((m, i) => `<div class="up-line"><i style="background:${colors[i % 4]}"></i><span class="up-model" title="${esc(m.provider)}">${esc(m.model)}</span><span>${fmtTok(m.tokens)}</span><span class="muted">${Math.round(m.tokens * 100 / total)}%</span></div>`);
  const bars = report.days.map((d) => `<i title="${esc(d.day)} · ${fmtTokCost(d.tokens)}" style="height:${Math.max(3, 100 * d.tokens / largest)}%;opacity:${d.tokens ? 1 : 0.2}"></i>`);
  return `<b>${t('usage_widget.by_model')}</b>
    ${total ? `<div class="up-dist">${segments.join('')}</div>${models.join('')}` : `<p class="muted small">${t('usage_widget.model_empty')}</p>`}
    <div class="up-line up-period"><b>${t('usage_widget.report_month')}</b><span>${fmtTokCost(sum)}</span></div>
    <div class="up-bars">${bars.join('')}</div>`;
}

function renderUsagePopover() {
  const u = state.usage;
  const stamp = $('#usage-pop-month');
  if (stamp.previousElementSibling) stamp.previousElementSibling.textContent = t('usage_widget.report_today');
  stamp.textContent = '';
  $('#usage-pop').setAttribute('aria-label', t('usage_widget.report_today'));
  const body = $('#usage-pop-body');
  body.classList.toggle('stale', usageStale());
  if (!u) {
    body.innerHTML = `<p class="muted small up-empty">${state.usageError ? t('usage_widget.usage_unavailable') : t('usage_widget.loading')}</p>`;
    return;
  }
  const providers = (u.providers || []).map((p) => {
    const m = p.month || {}, b = p.budget || {};
    const bar = p.usedPctUsd != null ? meterHtml(t('usage_widget.cost_budget'), p.usedPctUsd, fmtUsd(m.costUsd, m.costApprox), fmtUsd(b.monthlyUsd), true)
      : p.usedPctTokens != null ? meterHtml(t('usage_widget.token_budget'), p.usedPctTokens, fmtTok(m.tokens?.total), fmtTok(b.monthlyTokens), true)
      : `<div class="muted small">${t('usage_widget.no_budget')}</div>`;
    return `<div class="up-row">
      <div class="up-line">
        <b>${esc(p.name)}</b>
        <span class="u-inst ${p.installed ? 'on' : 'off'}">${p.installed ? t('usage_widget.installed') : t('usage_widget.not_installed')}</span>
        ${planWorst(p) != null ? `<span class="u-plan-pct st-${pctStatus(planWorst(p) / 100)}" title="${t('usage_widget.most_used_plan_rate_limit_window')}">${t('usage_widget.plan_p', { p: Math.round(planWorst(p)) })}</span>` : ''}
        <span class="spacer"></span>
        <span class="mono small">${costInTokens() ? t('usage_widget.tok_figure', { figure: I18n.formatTokens(ioTok(m.tokens)) }) : `${fmtTok(m.tokens?.total)} ${t('usage_widget.tok')} ${fmtUsd(m.costUsd, m.costApprox)}`}</span>
      </div>
      ${bar}
    </div>`;
  }).join('') || `<p class="muted small up-empty">${t('usage_widget.no_providers')}</p>`;
  const day = u.totals?.today;
  const expanded = body.querySelector('details')?.open;
  const figure = (label, value) => `<div><span class="muted small">${t(label)}</span><strong>${esc(String(value))}</strong></div>`;
  body.innerHTML = `<div class="up-report">
    <div class="up-totals">
      ${figure('usage_widget.tokens', day ? fmtTok(ioTok(day.tokens)) : '—')}
      ${u.scope === 'machine' ? '' : figure('dashboard.runs_today', day?.runs ?? '—')}
      ${figure('usage_widget.report_cost', day ? fmtUsd(day.costUsd, day.costApprox) : '—')}
    </div>
    ${usageModelChart(usageReport)}
    <details ${expanded ? 'open' : ''}><summary>${t('usage_widget.provider_details')} · ${esc(monthLabel(u.month))}</summary>${providers}</details>
  </div>`;
}

// Highest used % (0..100) across the plan's rate-limit windows, or null.
function planWorst(p) {
  const v = (p.plan?.windows || []).map((w) => w.usedPercent).filter((x) => x != null);
  return v.length ? Math.max(...v) : null;
}

// Recent runs table, shared by Usage > Recent runs and Workflows > Runs. #820: a run's tokens are its
// `figure` (input + output), the Run screen's total.
function runsTableHtml(u) {
  const runs = u.runs || [];
  if (!runs.length) return `<div class="s-row"><div class="s-label"><span>${t('usage_widget.no_runs_recorded_yet_simulation_runs')}</span></div></div>`;
  const names = Object.fromEntries((u.providers || []).map((p) => [p.id, p.name]));
  return `<table class="u-table">
    <thead><tr><th>${t('usage_widget.date')}</th><th>${t('usage_widget.workflow')}</th><th>${t('usage_widget.status')}</th><th class="num">${t('usage_widget.tokens')}</th><th class="num">${t('usage_widget.cost')}</th><th>${t('usage_widget.by_provider')}</th></tr></thead>
    <tbody>${runs.map((r) => `<tr title="${esc(r.runId)}" data-testid="usage-run" data-run="${esc(r.runId)}">
      <td class="nowrap">${r.startedAt ? esc(dateOf(r.startedAt)) : '—'}</td>
      <td>${esc(r.workflow || '—')}</td>
      <td>${r.status ? StatusPill.statusPill(r.status) : '<span class="pill pill-idle">—</span>'}</td>
      <td class="num mono">${fmtTok(r.figure)}</td>
      <td class="num mono"><span data-testid="usage-run-cost"${r.costApprox && !costInTokens() ? approxTitle() : ''}>${costInTokens() ? fmtTokCost(r.figure) : usageRunPrice(r)}</span>${runPriceHtml(r.costUsd, r.costApprox)}</td>
      <td><div class="u-split">${Object.entries(r.byProvider || {}).map(([id, v]) =>
        `<span class="badge p-${esc(id)}" title="${esc(names[id] || id)}">${esc(id)} ${costInTokens() ? fmtTokCost(v.figure) : `${fmtTok(v.figure)} · ${usageRunPrice(v)}`}</span>`).join('')}</div></td>
    </tr>`).join('')}</tbody>
  </table>`;
}

function initUsageWidget() {
  $('#usage-widget').onclick = toggleUsagePopover;
  $('#usage-pop-open').onclick = () => { closeUsagePopover(); showView('usage'); };
  document.addEventListener('mousedown', (e) => {
    if (!$('#usage-pop').classList.contains('hidden') && !e.target.closest('.usage-wrap')) closeUsagePopover();
  });
  document.querySelectorAll('[data-scope]').forEach((b) => (b.onclick = () => setUsageScope(b.dataset.scope)));
  renderScopeToggles();
  // #24 a language change repaints index.html's placeholder title (data-i18n-title): the widget's
  // own title, with the month and the brand, comes back in the new language
  globalThis.I18n?.onChange?.(() => { if (state.usage) renderUsageAll(); });
  // #778: an import spends outside any run (its readings' AI turn, its paid analyses): a job or a turn that ended reads
  // the usage again, so the header's day total counts it while the import goes on
  if (typeof globalThis.api?.onOnboardingChanged === 'function') globalThis.api.onOnboardingChanged(onImportSpent);
}

// #778: what an import has spent so far, as a mark that changes when a job or the docs reading's turn ends (its cost)
const importSpendMarks = new Map();
function importSpendMark(s) {
  const jobs = Object.entries(s?.jobs || {}).map(([id, j]) => `${id}:${j?.status}:${j?.costUsd ?? ''}`);
  const turn = s?.readings?.docs?.turn;
  return [...jobs, turn ? `docs:${turn.status}:${turn.costUsd ?? ''}` : ''].join('|');
}
function onImportSpent(s) {
  if (!s?.projectId) return;
  const mark = importSpendMark(s);
  if (importSpendMarks.get(s.projectId) === mark) return;
  const first = !importSpendMarks.has(s.projectId);
  importSpendMarks.set(s.projectId, mark);
  if (!first || /:(done|failed):/.test(mark)) loadUsageThrottled();
}

// #245: the frame starts the widget through the registries (page-boot.js PageBoot, actions.js): wired
// at boot, its slow reads asked once Home is drawn (#389, deferSlowReads); a run event reloads the usage,
// Esc closes the popover.
let askSlowReads = null;
PageBoot.register('start', () => { initUsageWidget(); askSlowReads = deferSlowReads(10000); }, { name: 'initUsageWidget' });
PageBoot.register('home', () => askSlowReads?.(), { name: 'askSlowReads' });
Actions.register('closeUsagePopover', closeUsagePopover);
Actions.register('loadUsage', loadUsage);
Actions.register('loadUsageThrottled', loadUsageThrottled);
