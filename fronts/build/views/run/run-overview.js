// @ts-check
// Coordinate the selected run's overview with the existing steps, sessions and artifacts.
window.RunOverview = (() => {
  const icon = (name) => Icons.icon(name);
  const link = (action, label) => `<button type="button" class="ro-link" data-testid="run-overview-${action}-link" data-overview="${action}">${label}${icon('chevron-right')}</button>`;
  const clock = (ms) => Number.isFinite(ms) ? timeOf(ms) : '—';

  function openSteps(step) {
    const details = $('#run-step-details');
    details.hidden = false;
    details.open = true;
    renderSteps();
    const all = details.querySelector('summary');
    const card = step && Array.from($('#steps').querySelectorAll('li[data-step]')).find(el => el.getAttribute('data-step') === step);
    const group = card?.closest('details');
    if (group) group.open = true;
    if (card) card.tabIndex = -1;
    const target = card || all;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest' });
  }

  // A CI poll can follow step.finished without starting another agent visit.
  // Bound each sleep by the next event that ends it, including an early wake.
  function ciWaits(view) {
    const waits = new Map();
    let visit = null, pending = null;
    for (const e of view.events || []) {
      const ci = e.step_id === 'ci';
      const boundary = e.type === 'step.started' || e.type === 'workflow.finished' ||
        (ci && ['step.waiting', 'step.finished', 'step.probe'].includes(e.type)) ||
        (e.type === 'step.transition' && e.from === 'ci' && e.to !== 'ci');
      if (!boundary) continue;
      const at = Date.parse(e.ts);
      if (pending && Number.isFinite(at)) {
        pending.end = Math.min(pending.end, at);
        pending = null;
      }
      if (e.type === 'step.started') visit = ci ? e.visit || 1 : null;
      if (e.type !== 'step.waiting' || !ci || visit == null || !Number.isFinite(at)) continue;
      const until = e.until ? Date.parse(e.until) : at + Number(e.interval_ms);
      if (!Number.isFinite(until) || until <= at) continue;
      if (!waits.has(visit)) waits.set(visit, []);
      pending = { start: at, end: until };
      waits.get(visit).push(pending);
    }
    return waits;
  }

  // #926: one line per provider the run used (a simulated session counts as the provider it simulates): the account of
  // its latest session and why it was chosen, or, while its agent waits for an account, why and the next attempt. The
  // wait ends as in the Activity (RunChatModel.endsWait). Empty for a run with no account id (Accounts v2 off).
  function accountLines(view) {
    const lines = new Map();
    for (const s of view.sessions?.values() || []) {
      if (!s?.account_id) continue;
      const provider = s.simulates || s.provider;
      lines.set(provider, { provider, id: s.account_id, account: String(s.account || ''), choice: s.choice_reason, wait: null });
    }
    const open = new Map(); // agent → its wait in progress
    for (const e of view.events || []) {
      for (const agent of open.keys()) if (window.RunChatModel.endsWait(e, agent)) open.delete(agent);
      if (e.type === 'run.waiting_credits' && e.reason) open.set(e.agent, e);
    }
    if (view.past || view.run?.finishedAt != null) open.clear();
    for (const e of open.values()) {
      const line = lines.get(e.provider) || { provider: e.provider, id: '', account: '', choice: '', wait: null };
      line.wait = e;
      lines.set(e.provider, line);
    }
    return Array.from(lines.values());
  }

  function accountLine(line) {
    const accounts = window.RunAccounts;
    const { name, removed } = accounts.name(line.id, line.account);
    const lead = name ? `<span class="ro-account-name" data-testid="run-overview-account-name" title="${esc(name)}">${esc(name)}</span>` : '';
    const mark = removed ? ` <span class="badge">${t('run.account_removed')}</span>` : '';
    const why = line.wait
      ? `<span data-testid="run-account-waiting">${StatusPill.statusPill('waiting_account')}</span>
        <span data-testid="run-overview-account-reason">${esc(accounts.words('account_wait', line.wait.reason))}</span>
        <small data-testid="run-account-next-attempt">${esc(accounts.nextAttempt(line.wait.next_attempt))}</small>`
      : `<span data-testid="run-overview-account-reason">${esc(accounts.words('account_reason', line.choice))}</span>`;
    return `<li data-testid="run-overview-account" data-provider="${esc(line.provider)}"${line.wait ? ' data-state="waiting"' : ''}>
      <span class="ro-account-head">${lead}${mark}</span>
      <span class="ro-account-why small muted"><b>${esc(cliName(line.provider))}</b> · ${why}</span></li>`;
  }

  function accounts(run) {
    if (!run.accounts.length || !window.RunAccounts) return '';
    return `<section data-testid="run-overview-accounts"><h3>${t('run.overview_accounts')}</h3>
      <ul class="ro-account-list">${run.accounts.map(accountLine).join('')}</ul></section>`;
  }

  // #822: a visit that ended without an error can still have routed on a failure: what its output says, as a
  // status pill id; null when the visit simply succeeded. The trail's own status stays (the timeline reads it).
  // A review answers `verdict` or `approved`, its own or one per reviewer in `results`; a human gate's `approved`
  // is the owner's decision, never a review.
  const asksChanges = (answer) => answer?.verdict === 'changes_requested' || answer?.approved === false;
  function routedOutcome(step, output) {
    const ci = window.RunDeliveries.ciState(output);
    if (ci && ci !== 'success') return ci;
    if (RunMetrics.stepType(step) !== 'ai') return null;
    return [output, ...Object.values(output?.results || {})].some(asksChanges) ? 'sent_back' : null;
  }
  /** The pill of a visit, here and in Diagnostics. */
  const visitStatus = (s) => s.outcome || (s.status === 'done' ? 'success' : s.status);

  // The shared trail describes visits. Only the matching finish event can tell us
  // a test was skipped or give us the test counts for that particular attempt.
  function snapshot(view) {
    const r = view.run;
    const outcomes = new Map();
    let commit = r.mergedCommit;
    let suite = null;
    for (const e of view.events || []) {
      if (e.type === 'worktree.merged' && e.commit) commit = e.commit;
      if (e.type !== 'step.finished') continue;
      const out = e.output;
      if (out?.kind === 'suite') suite = out;
      outcomes.set(e.step_id + ':' + (e.visit || 1), e);
    }
    const steps = (view.trail?.steps || []).map(s => {
      const event = outcomes.get(s.step + ':' + (s.visit || 1));
      if (!event || s.status !== 'done') return s;
      const outcome = event.error ? null : routedOutcome(s, event.output);
      if (outcome) return { ...s, outcome };
      if (RunMetrics.stepType(s) !== 'machine') return s;
      const result = window.RunChatModel.machineOutcome(event);
      return result === 'passed' ? s : { ...s, status: result === 'not_run' ? 'skipped' : result };
    });
    return { ...r, ciWaits: ciWaits(view), groups: view.groups, pipeline: $('#run-progress-row')._pipeline ?? runStations(view), mergedCommit: commit, suite, steps, sessions: view.sessions, accounts: accountLines(view), stepNames: window.runStepNames?.(r) ?? r.stepNames };
  }

  function quality(run) {
    const suite = run.suite;
    if (!suite || suite.status === 'skipped' || suite.status === 'not_run') return '';
    const counts = [];
    if (Number.isInteger(suite.passed)) counts.push(t('runchat.orch_passed_count', { count: suite.passed }));
    if (Number.isInteger(suite.failed)) counts.push(t('runchat.orch_failed_count', { count: suite.failed }));
    return counts.length ? `<p class="ro-quality"><b>${t('run.overview_quality')}</b> · ${counts.join(' · ')}</p>` : '';
  }

  function recent(run) {
    const rows = run.steps.slice(-4).reverse().map((s, i) => {
      const name = agentLabel(s.step, run.stepNames);
      const label = s.visit > 1 ? t('run.timeline_visit', { name, number: s.visit }) : name;
      const status = visitStatus(s);
      const glyph = { success: 'circle-check', failed: 'circle-alert', sent_back: 'refresh', waiting: 'user' }[status] || 'clock';
      return `<li><time>${clock(Date.parse(s.ts) + (s.durationMs || 0))}</time>
        <button type="button" data-overview="${run.steps.length - 1 - i}" class="ro-item text-prose" data-testid="run-overview-recent-step">
        ${icon(glyph)}${esc(label)}${StatusPill.statusPill(status)}</button></li>`;
    });
    if (run.status === 'success') rows.unshift(`<li><time>${clock(run.finishedAt)}</time><span>${icon('circle-check')}${t('run.timeline_complete')}</span></li>`);
    return `<section class="ro-recent"><header><h3>${t('run.overview_recent')}</h3>${run.steps.length ? link('steps', t('run.overview_steps')) : ''}</header>
      ${rows.length ? `<ol>${rows.join('')}</ol>` : `<p class="small muted">${t('run.no_step_has_run_yet')}</p>`}${quality(run)}</section>`;
  }

  function info(run) {
    const longest = run.steps.reduce((best, s) => s.durationMs > (best?.durationMs || 0) ? s : best, null);
    const when = run.startedAt ? dateOf(run.startedAt) : '';
    const step = longest ? `<p>${t('run.timeline_longest')} · ${esc(agentLabel(longest.step, run.stepNames))} · ${RunMetrics.duration(longest.durationMs)}</p>` : '';
    return `<details class="ro-info"><summary data-testid="run-overview-info">${t('run.overview_info')}</summary>${step}
      <p class="text-prose">${esc([run.workflow, when, run.id].filter(Boolean).join(' · '))}</p></details>`;
  }

  // The monitor keeps the PR actions, read errors and fix history. Complete its
  // merged receipt in place instead of showing a second success message.
  const go = (tab) => { switchTab(tab); $('#view-run [data-tab="' + tab + '"]')?.focus({ preventScroll: true }); };
  function mergedReceipt(view, run) {
    const receipt = $('#run-pr-monitor .ro-receipt');
    if (!receipt || run.status !== 'success') return false;
    const { issues, commit, reported } = window.RunDeliveries.facts(view);
    const refs = issues.filter(issue => issue?.number != null).map(issue =>
      window.RunDeliveries.ref(issue.url, t('run.delivery_issue', { number: issue.number })));
    if (commit) refs.unshift(`<code title="${esc(String(commit))}">${esc(String(commit).slice(0, 9))}</code>`);
    const target = $('#run-pr-monitor .ro-refs');
    const refsHtml = refs.join(' · ');
    if (target._html !== refsHtml) target.innerHTML = target._html = refsHtml;
    const files = reported.length ? esc(t('run.delivery_reported')) + ' · ' + new Set(reported).size : '';
    const details = `<span class="small muted">${files}</span>${quality(run)}${link('artifacts', t('run.overview_deliveries'))}`;
    if (receipt._html !== details) {
      receipt.innerHTML = receipt._html = details;
      receipt.querySelector('button').onclick = () => go('artifacts');
    }
    return true;
  }

  function render(view, { receiptOnly = false } = {}) {
    window.RunAccounts?.ensure(view); // #926: the accounts' current names, read once per run with an account id (any tab)
    const progress = $('#run-progress-row');
    const tabs = $('#view-run .run-tabs-line');
    if (progress && tabs && progress.parentElement !== tabs && (receiptOnly || !view?.run || view.run.status === 'loading')) tabs.append(progress);
    if (receiptOnly) {
      if (view?.run?.status === 'success' && $('#run-pr-monitor .ro-receipt')) mergedReceipt(view, snapshot(view));
      return;
    }
    const box = $('#run-overview');
    const r = view?.run;
    if (!box || !r || r.status === 'loading') {
      window.RunTimeline?.close?.();
      if (box) { box.replaceChildren(); box._run = null; }
      return;
    }
    const run = snapshot(view);
    const openStep = (index) => openSteps(run.steps[index]?.step);
    if (box._run !== run.id) {
      window.RunTimeline?.close?.();
      box._run = run.id;
      box.innerHTML = '<div class="ro-result"></div><div class="ro-stats"></div><div class="ro-time"></div><div class="ro-grid"><div></div><div></div></div><div class="ro-accounts"></div><div class="ro-more"></div>';
      $('#run-layout').scrollTop = 0;
    }
    // Replace only changed blocks. New session events should not close run details or move keyboard focus.
    function update(selector, html) {
      const el = box.querySelector(selector);
      if (el._html === html) return false;
      const active = document.activeElement;
      const focused = Array.from(el.querySelectorAll('button, summary')).find(node => node === active);
      const expanded = el.querySelector('details')?.open;
      el.innerHTML = el._html = html;
      if (expanded && el.querySelector('details')) el.querySelector('details').open = true;
      if (focused) {
        const keys = ['data-overview', 'data-point', 'data-phase', 'data-pass', 'data-testid', 'aria-label'];
        const replacement = Array.from(el.querySelectorAll('button, summary')).find(node =>
          node.tagName === focused.tagName && keys.every(key => node.getAttribute(key) === focused.getAttribute(key)));
        replacement?.focus({ preventScroll: true });
      }
      return true;
    }
    const merged = run.mergedCommit ? t('run.overview_commit', { sha: String(run.mergedCommit).slice(0, 9) }) : '';
    update('.ro-result', run.status === 'success' && !mergedReceipt(view, run) ? `<strong>${icon('circle-check')}${esc(merged || t('run.timeline_complete'))}</strong>${link('artifacts', t('run.overview_deliveries'))}` : '');
    update('.ro-stats', RunMetrics.summary(run));
    const slot = box.querySelector('.ro-metrics-map dd');
    if (slot && progress && progress.parentElement !== slot) slot.append(progress);
    if (update('.ro-time', RunTimeline.render(run))) RunTimeline.bind(box, run, { openStep });
    update('.ro-grid > div:first-child', recent(run));
    update('.ro-grid > div:last-child', RunMetrics.agents(run));
    update('.ro-accounts', accounts(run));
    update('.ro-more', info(run));
    RunMetrics.bind(box, run, { openSteps: () => openSteps(), openActivity: () => go('activity') });
    box.onclick = (event) => {
      const action = event.target.closest('[data-overview]')?.dataset.overview;
      if (action === 'artifacts') go(action);
      else if (action === 'steps') openSteps();
      else if (action != null) openStep(Number(action));
    };
  }
  function tick(run) {
    const duration = document.querySelector('[data-testid="run-overview-duration"]');
    if (duration && run.startedAt && !run.finishedAt) duration.textContent = RunMetrics.duration(Math.max(0, Date.now() - run.startedAt));
  }
  return { render, tick, snapshot, visitStatus };
})();
