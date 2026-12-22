/* global esc, t, TimeZone, api, confirmDialog, showToast, errMsg */
// The PR monitor's card on a run (#809): the run chat's `pr_card` item (run-chat-model.js) and the Run
// screen's Details (run.js renderRunPrMonitor) draw it the same way. Its PR's link leads ("#42"), then
// the five lines (packages/shared/pr-card.js: CI, Review, Conflicts, Comments, Result), each a label and
// a badge, the time of the last read and, only after a read that failed, why (the last lines stay).
// #810: then what blocks the merge, the last failed merge's message and the buttons Merge (a merge commit),
// Merge ignoring protection (only with that permission, asks first) and Close (asks first); one click handler
// here for the run's cards and the Roadmap's (backlog-roadmap-pr-card.js), on runs:mergePr / runs:closePr.
// No Approve: the run ends by itself on the merge. Test ids: pr-monitor-card, pr-monitor-link,
// pr-monitor-<line>, pr-monitor-read-at, pr-monitor-read-error (fronts/build/features/steps/pr-monitor.steps.js),
// pr-merge, pr-merge-admin, pr-close, pr-merge-blocked, pr-merge-error (pr-merge.steps.js).
// #811: then the PR's requests, the owner's note, Ask for a fix (runs:askFix) and the fix rounds (fixHtml).
// #231: the head's "Open in PRs" (pr-open-pulls, data-pr-open) shows the PRs screen with that PR's Details
// (window.PullsPreview.open).
// Browser: window.PrMonitorCard.
(function (root) {
  const timeOf = (iso) => (iso ? TimeZone.formatTime(iso, TimeZone.current()) : '');

  // card: { url, number, state, lines: [{ key, label, text, tone }], checkedAt, error, buttons, blocked,
  // mergeError } → HTML; its title follows the state (waiting, merged, closed without merging: PrCard.title)
  function html(card, { item = '', runId = '' } = {}) {
    const n = card.number ? `${card.banner ? root.PrCard.kindOf(card.url) + " " : ""}#${card.number}` : t('pr_card.open_pr');
    const link = card.url ? `<a class="pr-monitor-link mono" data-testid="pr-monitor-link" href="${esc(card.url)}" target="_blank" rel="noopener" title="${esc(card.url)}">${esc(n)}</a>` : '';
    // the card redesign (proposal B): the Result band, the other lines as tiles (PrCard.bodyHtml)
    const v = root.PrCard.verdict(card.pr || {}, { fork: !!card.fork, state: card.state, fixes: card.fixes });
    const body = root.PrCard.bodyHtml(card.lines || [], v, { testid: (key) => `pr-monitor-${key}`, blocked: card.blocked || '', url: card.url });
    const at = card.checkedAt ? t('pr_card.checked_at', { time: timeOf(card.checkedAt) }) : t('pr_card.not_read');
    const error = card.error ? `<p class="pr-monitor-error small" data-testid="pr-monitor-read-error" role="status">${esc(t('pr_card.read_failed', { error: card.error, time: timeOf(card.checkedAt) || '—' }))}</p>` : '';
    const actions = v.ended || card.banner ? '' : root.PrCard.actionsHtml({ ...card, blocked: '' }, { runId });
    // #231: the PR on the PRs screen (its Details); never data-pr-action (that one is a merge / close)
    const openLabel = t(root.PrCard.kindOf(card.url) === 'MR' ? 'pr_card.open_in_pulls_mr' : 'pr_card.open_in_pulls');
    const open = card.url ? `<button type="button" class="btn sm ghost pr-open-pulls" data-testid="pr-open-pulls" data-pr-open="${esc(card.url)}">${esc(openLabel)}</button>` : '';
    if (card.banner) return bannerHtml(card, runId, n, error);
    const title = root.PrCard.title(card.state, { release: !!card.release });
    return `<div class="pr-monitor" data-testid="pr-monitor-card"${item ? ` data-item="${esc(item)}"` : ''}>
      <div class="pr-monitor-head"><b>${esc(title)}</b>${link}${card.overview ? '<span class="ro-refs"></span>' : ''}<span class="pr-monitor-at muted small" data-testid="pr-monitor-read-at">${esc(at)}</span>${open}</div>
      ${body}${card.overview ? '<div class="ro-receipt"></div>' : ''}${error}${actions}${fixHtml(card, { runId })}</div>`;
  }

  // #811: what the owner picked and wrote for the next fix, per run: the card redraws on every read, the
  // selection and the note survive it (cleared once the fix is asked)
  const drafts = new Map();
  const draftOf = (runId) => drafts.get(runId) || { ids: new Set(), note: '' };

  // #811: the PR's requests (a checkbox on a trusted one, a link to each, the untrusted mark), the note, Ask for a
  // fix (enabled once a request is checked or a note written) and the fix rounds with their tokens. Test ids:
  // pr-fix-requests, pr-request-item, pr-request-untrusted, pr-fix-note, pr-ask-fix, pr-fix-round, pr-fix-tokens,
  // pr-fix-limit, pr-fix-error (fronts/build/features/steps/pr-fix.steps.js)
  function fixHtml(card, { runId = '' } = {}) {
    const asks = root.PrCard.ended(card.state) ? [] : card.requests || [];
    const fixes = card.fixes || [];
    const canAsk = !!runId && (card.buttons || []).some((b) => b.id === 'ask_fix');
    const draft = draftOf(runId);
    const items = asks.map((r) => {
      const checked = r.selectable && draft.ids.has(r.id);
      const box = `<input type="checkbox" class="pr-request-check" data-pr-request="${esc(r.id)}" aria-label="${esc(r.text)}"${checked ? ' checked' : ''}${r.selectable && canAsk ? '' : ' disabled'}>`;
      const linkHtml = r.url ? `<a class="pr-request-link mono" href="${esc(r.url)}" target="_blank" rel="noopener" title="${esc(r.url)}">${esc(r.text)}</a>` : `<span class="mono">${esc(r.text)}</span>`;
      const mark = r.mark ? `<span class="pill pill-idle" data-testid="pr-request-untrusted">${esc(r.mark)}</span>` : '';
      const body = r.body && r.kind !== 'ci_failed' ? `<div class="small muted pr-request-body" title="${esc(r.body)}">${esc(r.body)}</div>` : '';
      return `<li class="pr-request-item" data-testid="pr-request-item"><div class="pr-request-head">${box}${linkHtml}${mark}</div>${body}</li>`;
    }).join('');
    const list = asks.length ? `<div class="pr-fix-requests" data-testid="pr-fix-requests" role="group" aria-label="${esc(t('pr_card.requests'))}">
        <div class="small muted">${esc(t('pr_card.requests'))}</div><ul class="pr-request-list">${items}</ul></div>` : '';
    const ready = draft.ids.size > 0 || !!draft.note.trim();
    const ask = canAsk ? `<div class="pr-fix-ask" data-run="${esc(runId)}">
        <textarea class="pr-fix-note" data-testid="pr-fix-note" rows="2" aria-label="${esc(t('pr_card.fix_note'))}" placeholder="${esc(t('pr_card.fix_note'))}">${esc(draft.note)}</textarea>
        <button type="button" class="btn sm primary" data-testid="pr-ask-fix" data-pr-action="ask_fix" data-run="${esc(runId)}"${ready ? '' : ' disabled'}>${esc(t('pr_card.ask_fix'))}</button></div>` : '';
    const rounds = fixes.map((f) => {
      const status = `<span class="pill ${({ fixed: 'pill-success', failed: 'pill-failed' })[f.status] || 'pill-running'}">${esc(t(`pr_card.fix_status.${f.status || 'requested'}`))}</span>`;
      const what = [...(f.sent || []), f.note ? `“${f.note}”` : ''].filter(Boolean).join(' · ');
      const sent = `<div class="small muted pr-fix-sent" title="${esc(what)}">${esc(t('pr_card.fix_sent', { agent: f.agent || 'developer', what: what || '—' }))}</div>`;
      const tokens = f.status !== 'requested' && f.tokens ? `<span class="small muted" data-testid="pr-fix-tokens">${esc(root.PrCard.tokensText(f.tokens))}</span>` : '';
      const commit = f.commit ? `<span class="mono small">${esc(String(f.commit).slice(0, 7))}</span>` : '';
      const why = f.status === 'failed' ? `<div class="small warn-text" data-testid="pr-fix-error" role="status">${esc(t('pr_card.fix_failed', { reason: f.reason || '?' }))}</div>` : '';
      return `<li class="pr-fix-round" data-testid="pr-fix-round"><div class="pr-request-head"><b>${esc(t('pr_card.fix_round', { round: f.round, max: root.PrCard.FIX_ROUNDS }))}</b> ${status} ${commit} ${tokens}</div>${sent}${why}</li>`;
    }).join('');
    const roundsHtml = rounds ? `<ol class="pr-fix-rounds">${rounds}</ol>` : '';
    const limit = card.fixLimit ? `<div class="small muted" data-testid="pr-fix-limit">${esc(card.fixLimit)}</div>` : '';
    return list || roundsHtml || limit ? `<div class="pr-fix">${list}${ask}${roundsHtml}${limit}</div>` : '';
  }

  // #811: Ask for a fix: the checked requests and the note to runs:askFix; nothing reaches an agent before
  async function askFix(b) {
    const runId = b.dataset.run;
    const draft = draftOf(runId);
    b.disabled = true;
    try {
      const r = await api.askRunPrFix(runId, [...draft.ids], draft.note.trim());
      if (r && r.queued === false) showToast(t('pr_card.ask_fix_failed', { error: r.error || '?' }));
      else drafts.delete(runId);
    } catch (err) {
      showToast(t('pr_card.action_failed'), errMsg(err));
    } finally {
      b.disabled = false;
    }
  }

  // #811: keeps the draft and the button's state as the owner checks a request or writes the note
  function onFixInput(e) {
    const box = e.target?.closest?.('.pr-fix');
    const runId = box?.querySelector('.pr-fix-ask')?.dataset.run;
    if (!runId) return;
    const draft = draftOf(runId);
    if (e.target.matches('input[data-pr-request]')) {
      if (e.target.checked) draft.ids.add(e.target.dataset.prRequest);
      else draft.ids.delete(e.target.dataset.prRequest);
    } else if (e.target.matches('textarea.pr-fix-note')) draft.note = e.target.value;
    else return;
    drafts.set(runId, draft);
    const button = box.querySelector('[data-testid="pr-ask-fix"]');
    if (button) button.disabled = !(draft.ids.size > 0 || draft.note.trim());
  }

  // The Run screen's card (#run-pr-monitor, run.js renderRunScreen): the view's last `pr.monitor` event
  // (app.js RUN_EVENT_REDUCERS keeps it as v.prMonitor, #810: and the last merge tried as v.prMerge); redrawn
  // only when another read or merge arrives
  // One read per engine poll, only for the displayed run. Never create a
  // pr.monitor event: that event also enables actions and releases a run slot.
  let preview;
  function ciTarget(view) {
    const { run, prMonitor: monitor } = view;
    const events = view.events || [];
    const probe = events.findLast(e => e.type === 'step.probe' && e.step_id === 'ci' && e.probe === 'pr_checks');
    const output = events.findLast(e => e.type === 'step.finished' && e.step_id === 'ci' && e.output?.pr_url);
    const pr = typeof runPr === 'function' ? runPr(run) : run.pr;
    const url = monitor?.url || (probe?.seq > (output?.seq || 0) && /^https?:/.test(probe.target) && probe.target) || output?.output.pr_url || pr?.url || probe?.target;
    const latest = events.findLast(e => e === output || e === probe);
    return { probe, output, pr, url, latest };
  }

  // The CI step reports failures before the PR monitor starts (#816).
  // A new poll supersedes the previous failure even if the PR list is cached.
  function probeResult(event) {
    if (event?.type === 'step.finished') {
      const status = event.output.ci_status;
      return status === 'success' ? 'passed' : status;
    }
    if (['run.watcher_failed_log', 'run.watcher_failed_running'].includes(event?.reason_key)) return 'failed';
    if (event?.state === 'pending') return 'running';
    if (event?.state === 'failing') return 'failed';
    return event?.state;
  }

  function failedNames(probe) {
    const reason = probe?.reason || probe?.detail || '';
    const names = reason.match(/^checks failed: ([^;]+)/)?.[1] ||
      reason.match(/(?:^woke the agent: |; |^)([^;]+?) failed\b/)?.[1];
    return names ? names.split(', ') : [];
  }

  // A human decision freezes engine polls. Read only the visible PR summary,
  // never its diffs/logs or a synthetic monitor event that could enable actions.
  function refreshGate(view, ctx) {
    if (state.view !== 'run' || document.hidden || ctx.nextRead > Date.now()) return;
    ctx.nextRead = Date.now() + 30000;
    ctx.loading = true;
    readCi(ctx, view.run.projectId);
    if (typeof root.setTimeout === 'function') {
      root.clearTimeout(ctx.timer);
      ctx.timer = root.setTimeout(() => {
        if (preview === ctx && state.view === 'run' && !document.hidden) scheduleRender();
      }, 30000);
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (preview?.gateId && !document.hidden && state.view === 'run') {
      preview.nextRead = 0;
      scheduleRender();
    }
  });

  function refreshChecks(view, ctx, tick) {
    const { run, prMonitor: monitor } = view;
    if (!run.projectId || run.mock || state.simulationOnly || view.past || ctx.loading ||
        run.status !== 'running' || view.prMerge?.merged || root.PrCard.ended(monitor?.state)) return;
    if (ctx.gateId) return refreshGate(view, ctx);
    if (!monitor && ctx.status === 'failed' && typeof api.pullRequestDetail === 'function') {
      if (ctx.tick === tick) return;
      ctx.tick = tick;
      ctx.loading = true;
      readMonitorChecks(ctx, run.projectId, 'failed');
      return;
    }
    if (!monitor) {
      if (ctx.tick === tick || typeof api.listPullRequests !== 'function') return;
      ctx.tick = tick;
      ctx.loading = true;
      readCi(ctx, run.projectId);
      return;
    }
    const result = monitor.ci?.status;
    const stamp = JSON.stringify([monitor.head, result, monitor.ci?.failed, monitor.ci?.running]);
    if ((monitor.ci?.total && result !== 'failed') || !['passed', 'running', 'failed'].includes(result) ||
        typeof api.pullRequestDetail !== 'function' || ctx.stamp === stamp) return;
    ctx.stamp = stamp;
    ctx.counts = null;
    ctx.loading = true;
    readMonitorChecks(ctx, run.projectId, result);
  }

  function ciPreview(view, gate) {
    const run = view?.run;
    const last = view?.trail?.steps?.at(-1);
    const monitor = view?.prMonitor;
    if (!run || (view.approvals?.size && !gate) ||
        (!monitor && (run.status !== 'running' || view.past || (!gate && last?.step !== 'ci')))) {
      preview = null;
      return null;
    }
    const { probe, output, pr, url, latest } = ciTarget(view);
    const match = typeof url === 'string' && url.match(/^https?:\/\/[^\s]+\/(?:pull|merge_requests)\/(\d+)\/?$/);
    if (!match) { preview = null; return null; }
    const number = Number(match[1]);
    const gateId = gate?.step_id === 'ci_failed' && typeof api !== 'undefined' && typeof api.listPullRequests === 'function' ? gate.approval_id : null;
    const id = JSON.stringify([run.id, run.projectId, url, gateId]);
    if (preview?.id !== id) preview = { id, number, url, gateId, revision: 0 };
    const status = probeResult(latest);
    // In-flight reads from an earlier attempt must not supply this attempt's logs.
    if (preview.status !== status) {
      preview = { ...preview, status, loading: false, counts: null, logs: null, stale: false };
    }
    const ctx = preview;
    const tick = [monitor?.checked_at, monitor?.seq, probe?.seq || probe?.ts, ctx.status, output?.seq || output?.ts].join('/');
    refreshChecks(view, ctx, tick);
    return { ...ctx, draft: probe?.draft === true || (ctx.pull?.draft ?? (last?.draft || pr?.state === 'draft')),
      wait: last?.wait, since: last?.waitSince, seq: tick, probe };
  }

  // The monitor can report only an outcome. Read the individual checks for
  // this exact PR once per head/outcome, without inferring a job count.
  async function readMonitorChecks(ctx, projectId, status) {
    try {
      const detail = await api.pullRequestDetail(projectId, ctx.url);
      if (ctx !== preview || !detail?.checks?.length) return;
      const checks = detail.checks;
      const names = bucket => checks.filter(c => c.bucket === bucket).map(c => c.name);
      const failed = names('fail'), running = names('pending');
      const observed = failed.length ? 'failed' : running.length ? 'running' : 'passed';
      if (observed !== status) return;
      ctx.counts = { status, passed: names('pass').length, skipped: names('skipping').length,
        total: checks.length, failed, running };
      ctx.logs = checks.filter(c => c.bucket === 'fail').map(c => ({ name: c.name, url: c.url }));
    } catch {
      // The event's aggregate result remains usable offline.
    } finally {
      ctx.loading = false;
      ctx.revision++;
      if (preview === ctx && state.view === 'run') scheduleRender();
    }
  }

  async function readCi(ctx, projectId) {
    try {
      const response = await api.listPullRequests(projectId, 'open', { search: String(ctx.number) }, null);
      if (preview !== ctx) return;
      const project = response?.projects?.find(p => p.projectId === projectId);
      const pull = project?.pulls?.find(p => p.url === ctx.url);
      if (!pull || project.error || (ctx.gateId && !pull.ci?.status)) throw new Error('PR unavailable');
      ctx.pull = pull;
      ctx.checkedAt = new Date().toISOString();
      ctx.stale = false;
      if (ctx.gateId) return;
      // The detail includes diffs and logs. Read it only on a changed PR.
      if (typeof api.pullRequestDetail === 'function' && !pull.comments &&
          (!ctx.commentsRead || ctx.updatedAt !== pull.updatedAt)) {
        ctx.revision++;
        if (state.view === 'run') scheduleRender();
        const detail = await api.pullRequestDetail(projectId, pull.url).catch(() => null);
        if (preview !== ctx) return;
        ctx.commentsRead = true;
        ctx.updatedAt = pull.updatedAt;
        ctx.logs = detail?.checks?.filter(c => c.bucket === 'fail').map(c => ({ name: c.name, url: c.url }));
        ctx.comments = detail?.threads ? { unanswered: detail.threads.filter(thread => !thread.resolved).length } : null;
      }
    } catch {
      ctx.stale = true;
    } finally {
      ctx.loading = false;
      ctx.revision++;
      if (preview === ctx && state.view === 'run') scheduleRender();
    }
  }

  const label = (key, params) => t(`run.banner_${key}`, params);
  const icon = name => root.Icons?.icon(name) || '';

  function ciTime(events, since, finished) {
    const start = events.findLast(e => e.step_id === 'ci' && e.type === 'step.started')?.ts || since;
    const finish = finished && events.findLast(e => e.step_id === 'ci' && e.type === 'step.finished')?.ts;
    const end = finish && (!start || Date.parse(finish) >= Date.parse(start)) ? finish : null;
    if (!start && !end) return '';
    const elapsed = (end ? Date.parse(end) : Date.now()) - Date.parse(start);
    const minutes = elapsed >= 60000 ? ' · ' + label('min', { count: Math.floor(elapsed / 60000) }) : '';
    return label(end ? 'end' : 'since', { time: timeOf(end || start) }) + minutes;
  }

  function initialBanner(view, ctx, card, gate) {
    const events = view.events || [];
    const pr = card.pr;
    const ci = pr.ci || {};
    const merged = card.state === 'merged';
    const draft = !merged && (pr.state === 'draft' || pr.draft === true || ['draft', 'testing'].includes(pr.draft?.state));
    const failed = ci.status === 'failed' || !!ci.failed?.length;
    const passed = !failed && ci.status === 'passed';
    const base = view.run.inputs?.base_branch || pr.baseBranch || label('base');
    const result = failed ? label('failed') : passed ? t('run.pr_ci_passed') : '';
    const b = { base, draft, tone: 'blue', pill: draft ? label('draft') : label('waiting'),
      text: draft && !passed ? t('run.pr_ci_draft') + '.' : '', emphasis: '', gate, ci,
      heading: result || (ci.status === 'none' ? card.lines.find(l => l.key === 'ci')?.text : label('working')),
      time: ciTime(events, ctx?.since, passed || merged || !!gate || (failed && !ci.running?.length)) };
    if (ctx?.wait === 'run.waiting_pr_checks_none' && !view.prMonitor && !result) b.heading = t(ctx.wait);
    return b;
  }

  function mergedBanner(b, view, card, events) {
    const { base } = b;
    const commit = view.prMerge?.commit || view.run.mergedCommit ||
      events.findLast(e => e.type === 'step.finished' && e.step_id === 'pr_monitor' && e.output?.commit)?.output.commit ||
      events.findLast(e => e.type === 'worktree.merged')?.commit;
    b.commit = /^[a-f0-9]{7,64}$/i.test(commit || '') ? commit : '';
    b.tone = 'green';
    b.pill = t('pr_card.title_merged');
    b.text = label('merged');
    b.emphasis = base;
    if (!['passed', 'failed'].includes(b.ci.status)) b.heading = card.lines.find(l => l.key === 'ci')?.text || t('pr_card.ci');
  }

  function stoppedBanner(b, events, failed) {
    const count = events.filter(e => e.type === 'step.finished' && e.step_id === 'ci' && e.output?.ci_status === 'failed').length;
    b.tone = 'red';
    b.pill = label('decision');
    b.heading = failed ? label('failed') : t('pr_card.ci');
    b.text = failed ? (count > 1 ? label('failures', { count }) : label('failed') + '.') : label('check_ci');
    b.emphasis = failed ? label('stopped') : '';
    b.action = label('decide');
  }

  function blockedBanner(b, card, conflict) {
    b.tone = 'red';
    b.pill = label('blocked');
    b.text = conflict ? label('conflict', { base: b.base }) : card.blocked || label('decision');
    b.emphasis = conflict ? label('continue') : '';
    b.action = conflict ? label('resolve') : label('decide');
  }

  function failedBanner(b, needsDecision) {
    if (needsDecision) {
      b.tone = 'yellow';
      b.pill = label('decision');
      b.text = label('check_ci');
      b.heading = label('failed');
      b.detailsAction = true;
      b.action = t('run.pr_controls');
    } else if (b.ci.status === 'failed' || b.ci.failed?.length) {
      b.showFailure = true;
      b.text = label(b.ci.failed?.length > 1 ? 'treating' : 'retrying');
    }
  }

  function reviewBanner(b, card, changes, review) {
    b.tone = 'yellow';
    b.pill = root.PrCard.title(card.state, { release: !!card.release });
    b.merge = !changes && !review;
    b.text = changes ? label('changes') : b.ci.status === 'passed' ? label('green') : '';
    b.emphasis = changes ? '' : review ? label('approval') : label('ready');
    const count = Number(card.pr.comments?.unanswered);
    if (b.merge && b.ci.status === 'passed' && count > 0) {
      b.text += ' ' + label('unanswered', { count });
      b.emphasis = '';
    }
    b.action = b.merge ? label('merge') : label('review');
  }

  function bannerModel(view, ctx, card, gate, runId) {
    const b = initialBanner(view, ctx, card, gate);
    const { ci, draft } = b;
    const events = view.events || [];
    const pr = card.pr;
    const failed = ci.status === 'failed' || !!ci.failed?.length;
    const fixing = view.prFixes?.at(-1)?.status === 'requested';
    const conflict = pr.conflicts?.status === 'base';
    const review = !draft && pr.review?.status === 'required';
    const changes = pr.review?.status === 'changes_requested';
    const automatic = ['requested', 'waiting_checks'].includes(card.autoMerge?.state);
    const canMerge = runId && !automatic && card.buttons.some(x => x.id === 'merge');
    if (card.state === 'merged') mergedBanner(b, view, card, events);
    else if (gate?.step_id === 'ci_failed') stoppedBanner(b, events, failed);
    else if (gate || (conflict && view.prMonitor && !fixing && !draft)) blockedBanner(b, card, conflict);
    else if (failed || fixing) failedBanner(b, view.prMonitor && !fixing && !automatic);
    else if (view.prMonitor && !draft && (changes || review || canMerge)) reviewBanner(b, card, changes, review);
    else if (automatic) b.text = label('automatic');
    if (ctx?.gateId && !view.prMerge?.merged) gateHistoryBanner(b, ctx, failed);
    return finishBanner(b, view, card, ctx);
  }

  // the banner of a gate's PR history (split from bannerModel for the complexity limit)
  function gateHistoryBanner(b, ctx, failed) {
    const ci = b.ci;
    if (ctx.pull) {
      b.time = ctx.pull.headSha?.slice(0, 7) || '';
      b.tone = failed ? 'red' : 'yellow';
      b.heading = ci.running?.length || ci.status === 'running' ? label('working') :
        ci.status === 'passed' ? t('run.pr_ci_passed') : failed ? label('failed') : t('pr_card.ci');
      b.text = t('run.pr_gate_history');
      b.emphasis = '';
    }
    if (ctx.stale) b.emphasis = t('run.pr_ci_stale');
  }

  function finishBanner(b, view, card, ctx) {
    if (card.release && b.tone === 'blue' && !b.draft && view.prMonitor) b.pill = t('pr_card.title_release');
    if (b.tone === 'blue' && !card.error && !ctx?.stale) b.emphasis = label('hands_off');
    if (ctx?.stale && !view.prMonitor) b.emphasis = t('run.pr_ci_stale');
    return b;
  }

  function checksHtml(b) {
    const ci = b.ci;
    const passed = ci.passed || 0, failed = ci.failed?.length || 0, pending = ci.running?.length || 0;
    const skipped = Array.isArray(ci.skipped) ? ci.skipped.length : Number(ci.skipped) || 0;
    const parts = [
      [passed, 'rb-pass', passed === ci.total ? t('run.pr_checks_passed', { passed, total: ci.total }) : label(passed === 1 ? 'one' : 'pass', { count: passed })],
      [pending, '', t('run.pr_checks_pending', { count: pending })],
      [failed, 'rb-bad', label(failed === 1 ? 'bad_one' : 'bad', { count: failed })],
      [skipped, 'rb-skip', label('skip', { count: skipped })],
    ].filter(([count]) => count > 0);
    const aggregate = !parts.length && ci.status === 'passed';
    const passedBar = '<i class="rb-pass"></i>';
    const bars = aggregate ? passedBar : parts.map(([n, cls]) => n > 64 || ci.total > 100 ? `<i class="${cls}" style="flex:${Number(n)}"></i>` : `<i class="${cls}"></i>`.repeat(n)).join('');
    const counts = aggregate ? `<span class="rb-check-dot rb-pass">${esc(label('all_passed'))}</span>` : parts.map(([, cls, text]) => `<span class="rb-check-dot ${cls}">${esc(text)}</span>`).join('');
    return `<div><div class="rb-inline"><b data-testid="pr-monitor-ci">${esc(b.heading)}</b><span>${esc(b.time)}</span></div>
      <div class="rb-bars" aria-hidden="true">${bars}</div><div class="rb-count">${counts}</div></div>`;
  }

  function badgeCount(pr, key, later) {
    if (later) return 0;
    if (key === 'comments') return Number(pr.comments?.unanswered);
    if (key === 'conflicts') return Number(pr.conflicts?.status === 'base');
    return Number(['required', 'changes_requested'].includes(pr.review?.status));
  }

  function bannerIndicators(card) {
    const b = card.banner;
    const keys = [['conflicts', 'git-merge'], ['review', 'user'], ['comments', 'chat']];
    let icons = '', data = '';
    for (const [key, glyph] of keys) {
      const line = card.lines.find(l => l.key === key);
      const later = key === 'review' && b.draft && card.pr.review?.status !== 'changes_requested';
      const text = later ? label('after') : card.pr[key] && line?.text || label('unknown');
      const title = t('pr_card.' + key);
      const count = root.PrCard.ended(card.state) ? 0 : badgeCount(card.pr, key, later);
      const cls = !count ? '' : key === 'conflicts' ? 'rb-alert' : 'rb-warn';
      const clear = key === 'conflicts' && card.pr.conflicts?.status === 'none';
      const tip = esc(clear ? label('no_conflicts') : title + ' · ' + text);
      icons += `<button type="button" class="${cls}" data-testid="pr-info-${key}" aria-label="${tip}" aria-controls="rb-details">${icon(glyph)}${count || ''}<span aria-hidden="true" class="rb-tip">${tip}</span></button>`;
      if ((key === 'conflicts' || key === 'comments') && !count) continue;
      const reason = key === 'review' && !later && card.pr.review?.status === 'required'
        ? label('rule', { base: b.base }) : text;
      data += `<div class="rb-key" data-testid="pr-monitor-${key}">${icon(glyph)}${esc(title)} <b>${esc(reason)}</b></div>`;
    }
    return { icons, data };
  }

  function primaryAction(card, runId) {
    const b = card.banner;
    const attrs = b.gate ? `data-pr-gate-open data-open-label="${esc(b.action)}" aria-expanded="false" aria-controls="run-gates"` : b.merge ?
      `data-pr-action="merge" data-run="${esc(runId)}" data-confirm="${esc(label('confirm'))}"` :
      b.detailsAction ? 'data-show-details' : `data-pr-open="${esc(card.url)}"`;
    return b.action ? `<button type="button" class="btn sm rb-primary" data-testid="${b.merge ? 'pr-merge' : b.gate || b.detailsAction ? 'pr-banner-action' : 'pr-open-pulls'}" ${attrs}>${esc(b.action)}</button>` : root.PrCard.openLinkHtml(card.url);
  }

  function otherActions(card, runId) {
    const b = card.banner;
    const options = card.pr.merge_options;
    const buttons = card.buttons.filter(x => {
      if (x.id === 'merge_admin') return options?.bypass === true && !card.fork;
      return x.id !== 'ask_fix' && !(b.merge && x.id === 'merge');
    }).map(x => x.id === 'merge_admin' && options.ignores?.includes('approvals_missing')
      ? { ...x, confirm: label('bypass', { base: b.base }) } : x);
    const other = runId && buttons.length ? `<details class="rb-more"><summary class="btn sm ghost" data-testid="pr-banner-more">${esc(label('more'))} ${icon('chevron-down')}</summary>
      ${root.PrCard.actionsHtml({ buttons }, { runId })}</details>` : '';
    const blocked = options?.blockers?.length && options.blockers.every(code => code === 'approvals_missing')
      ? '' : card.blocked;
    const feedback = root.PrCard.actionsHtml({ blocked, mergeError: card.mergeError,
      closeError: card.closeError, autoMerge: card.autoMerge }, { runId });
    return { other, feedback };
  }

  function bannerHtml(card, runId, n, error) {
    let { icons, data } = bannerIndicators(card);
    const primary = primaryAction(card, runId);
    const { other, feedback } = otherActions(card, runId);
    const b = card.banner;
    const stateLine = card.lines.find(line => line.key === 'state');
    if (stateLine && card.pr.draft?.state === 'ready' && !root.PrCard.ended(card.state)) {
      data += `<div class="rb-key" data-testid="pr-ready-detail">${esc(stateLine.text)}</div>`;
    }
    const copy = b.commit ? ` · <button type="button" class="rb-copy" data-testid="pr-copy-commit" data-sha="${esc(b.commit)}" aria-label="${esc(label('copy'))}" title="${esc(label('copy'))}">${esc(b.commit.slice(0, 7))} ${icon('copy')}</button>` : '';
    const command = 'git pull';
    const pull = b.tone === 'green' ? `${copy} · ${esc(label('pull'))} <code>${command}</code>` : '';
    // The number opens the PR discussion unless the primary action already opens it.
    const number = card.url &&
      (!b.action || b.merge || b.detailsAction || b.gate)
      ? `<button type="button" class="rb-number" data-testid="pr-open-pulls" data-pr-open="${esc(card.url)}" title="${esc(t('pr_card.open_in_pulls'))}">${esc(n)}</button>`
      : `<span class="rb-number">${esc(n)}</span>`;
    const updated = card.checkedAt ? label('updated', { time: timeOf(card.checkedAt) }) : '';
    const external = b.action ? root.PrCard.openLinkHtml(card.url) : '';
    const log = (b.ci.failed || []).map(name => {
      const url = b.logs?.find(check => check.name === name)?.url;
      const more = /^https?:\/\//.test(url) ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(label('log'))} ↗</a>` : '';
      return `<div class="rb-log" data-testid="pr-check-failure"><strong>${esc(name)}</strong>${more}</div>`;
    }).join('');
    return `<div class="pr-monitor rb-card" data-testid="pr-monitor-card">
      <div class="rb-banner">
        <div><div class="rb-head">${icon('pull-request')} <span data-testid="pr-banner-number">${number}</span><span class="rb-pill" data-testid="pr-monitor-state">${esc(b.pill)}</span>${updated ? `<span class="rb-updated" data-testid="pr-monitor-read-at">${esc(updated)}</span>` : ''}</div>
        <div class="rb-brief" data-testid="pr-monitor-result">${esc(b.text)} <b>${esc(b.emphasis)}</b>${pull}</div></div>
        ${checksHtml(b)}
        <div class="rb-act"><div class="rb-icons">${icons}</div>
        <button type="button" class="rb-trigger" data-testid="pr-banner-details" aria-expanded="${!!card.expanded}" aria-controls="rb-details">${esc(t('run.metrics_details'))} ${icon('chevron-down')}</button>${primary}</div>
      </div>${error}
      ${b.showFailure && log ? `<div class="rb-failures">${log}</div>` : ''}
      <div class="rb-expanded" id="rb-details"${card.expanded ? '' : ' hidden'}>
        <div class="rb-data">${data}${external}</div>${b.showFailure ? '' : log}
        ${feedback}
        ${card.overview ? '<span class="ro-refs"></span><div class="ro-receipt"></div>' : ''}
        ${other}${fixHtml(card, { runId })}
      </div></div>`;
  }

  function monitorLayout(v) {
    const only = !v?.past && v?.approvals?.size === 1 && [...v.approvals.values()][0];
    const gate = ['ci_failed', 'merge_blocked'].includes(only?.step_id) ? only : null;
    const ctx = ciPreview(v, gate);
    const monitor = v?.prMonitor;
    const merge = v?.prMerge;
    const state = merge?.merged ? 'merged' : monitor?.state;
    const ended = root.PrCard.ended(state);
    const notice = document.querySelector('#view-run .run-notice');
    const layout = document.getElementById('run-layout');
    const live = !v?.past && v?.run?.status === 'running';
    const runId = live && monitor && !gate ? v.run.id : '';
    const visible = !!(monitor || ctx);
    const banner = visible && notice && layout && (!v.approvals?.size || gate) && !v.answered?.size &&
      ((state === 'merged' && ['success', 'running'].includes(v.run.status)) || (live && !ended));
    return { gate, ctx, monitor, merge, state, ended, notice, layout, live, runId, visible, banner };
  }

  function positionBanner(box, { visible, banner, layout, notice, gate }) {
    box.classList.toggle('hidden', !visible);
    if (banner && box.parentElement !== notice) notice.append(box);
    if (!banner && layout && box.parentElement === notice) layout.before(box);
    if (notice && !banner) delete notice.dataset.prTone;
    if (notice && (!gate || !banner)) delete notice.dataset.prGate;
    else if (notice && box.dataset.gate !== gate.approval_id) notice.dataset.prGate = 'closed';
    box.dataset.gate = banner && gate ? gate.approval_id : '';
  }

  function monitorData(monitor, ctx) {
    if (ctx?.gateId && ctx.pull) {
      return { ...(monitor || ctx.pull), url: ctx.url, number: ctx.number,
        checked_at: ctx.checkedAt, ci: ctx.pull.ci };
    }
    if (!monitor) {
      const checks = ctx.counts || ctx.pull?.ci;
      const status = ['passed', 'failed', 'running'].includes(ctx.status) ? ctx.status :
        ['run.watcher_failed_log', 'run.watcher_failed_running'].includes(ctx.wait) ? 'failed' : checks?.status || 'running';
      const ci = checks?.status === status ? { ...checks } : { status };
      if (status === 'failed' && !ci.failed?.length) ci.failed = failedNames(ctx.probe);
      return { ...ctx.pull, url: ctx.url, number: ctx.number, draft: ctx.draft,
        checked_at: ctx.checkedAt, comments: ctx.pull?.comments || ctx.comments, ci };
    }
    const ev = { ...monitor };
    // Keep check counts only for the same PR and outcome. Permissions always come from the monitor.
    const counts = ctx?.counts || ctx?.pull?.ci;
    if (monitor.ci && counts?.total && counts.status === monitor.ci.status && !monitor.ci.total) {
      ev.ci = { ...monitor.ci, ...counts };
    }
    return ev;
  }

  function monitorCard(v, box, { state, ended, merge, monitor, ctx }, fixEvents) {
    const ev = monitorData(monitor, ctx);
    const requests = root.PrCard.requests(ev.requests);
    const fixes = fixEvents.reduce((list, f) => root.PrCard.foldFix(list, f), []);
    const card = {
      expanded: (box.dataset.run === v.run.id && !!box.querySelector('.rb-expanded:not([hidden])')) || !!ev.merge_error || !!ev.close_error || !!merge?.error,
      overview: state === 'merged' && v.run.status === 'success',
      url: ev.url, number: ev.number, state, release: !!ev.release, pr: ev, fork: !!ev.fork,
      lines: root.PrCard.lines(ev, { fork: !!ev.fork }), checkedAt: ev.checked_at, error: ev.error,
      requests, fixes, fixLimit: root.PrCard.fixLimit(fixes),
      buttons: root.PrCard.buttons(monitor?.merge_options, { fork: !!ev.fork, state, requests, fixes }),
      blocked: ended ? '' : root.PrCard.blocked(ev),
      mergeError: ended ? null : ev.merge_error || (merge ? merge.error || t('pr_card.merge_refused') : null),
      closeError: ended ? null : ev.close_error || null,
      autoMerge: ended ? null : ev.auto_merge || null,
    };
    return card;
  }

  function drawMonitor(v, box, card, runId) {
    const moreOpen = box.dataset.run === v.run.id && !!box.querySelector('.rb-more[open]');
    const focus = box.contains(document.activeElement) && document.activeElement.dataset.testid;
    const selection = focus === 'pr-fix-note' && [document.activeElement.selectionStart, document.activeElement.selectionEnd];
    box.innerHTML = html(card, { runId });
    if (moreOpen) box.querySelector('.rb-more')?.setAttribute('open', '');
    box.dataset.run = v.run.id;
    if (focus) box.querySelector('[data-testid="' + CSS.escape(focus) + '"]')?.focus({ preventScroll: true });
    if (selection) box.querySelector('.pr-fix-note')?.setSelectionRange(...selection);
  }

  function renderRun(v) {
    const box = document.getElementById('run-pr-monitor');
    if (!box) return;
    const layout = monitorLayout(v);
    const { gate, ctx, monitor, merge, notice, live, runId, visible, banner } = layout;
    positionBanner(box, layout);
    const fixEvents = v?.prFixes || [];
    const minute = visible && live && !gate && (!monitor || monitor.ci?.status === 'running' || monitor.ci?.running?.length) ? Math.floor(Date.now() / 60000) : null;
    const key = visible ? JSON.stringify([v.run.id, minute, !!banner, ctx?.id, ctx?.revision, ctx?.wait, ctx?.seq, ctx?.draft,
      monitor?.seq, monitor?.ts, monitor?.checked_at, monitor?.error, merge?.ts, layout.state, gate?.approval_id,
      v.run.status, v.run.mergedCommit, fixEvents.length, root.I18n?.getLanguage?.()]) : '';
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    if (!visible) { box.innerHTML = ''; box.dataset.run = ''; return; }
    const card = monitorCard(v, box, layout, fixEvents);
    if (banner) {
      card.banner = bannerModel(v, ctx, card, gate, runId);
      card.banner.logs = ctx?.logs;
      notice.dataset.prTone = card.banner.tone;
    }
    drawMonitor(v, box, card, runId);
    if (banner && gate) syncGateToggle(notice);
  }

  function syncGateToggle(notice) {
    const toggle = notice.querySelector?.('[data-pr-gate-open]');
    if (!toggle) return;
    const open = notice.dataset.prGate === 'open';
    toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = open ? label('collapse') : toggle.dataset.openLabel;
  }

  // The PR gate scrolls independently of the run. Start at the question before focusing it.
  function gateHeading(card) {
    const heading = card.querySelector('.run-gate-head');
    if (heading) {
      heading.tabIndex = -1;
      card.closest('.run-gates').scrollTop = 0;
    }
    return heading;
  }

  function onBannerClick(button) {
    const box = button.closest('.rb-card');
    if (button.hasAttribute('data-pr-gate-open')) {
      const notice = box.closest('.run-notice');
      const open = notice.dataset.prGate !== 'open';
      notice.dataset.prGate = open ? 'open' : 'closed';
      syncGateToggle(notice);
      if (open) root.focusRunGate?.();
    } else if (button.dataset.sha) {
      api.clipboardWrite(button.dataset.sha).then(() => showToast(label('copied')))
        .catch(err => showToast(t('pr_card.action_failed'), errMsg(err)));
    } else {
      const panel = box.querySelector('.rb-expanded');
      panel.hidden = button.matches('.rb-trigger') && !panel.hidden;
      box.querySelector('.rb-trigger').setAttribute('aria-expanded', String(!panel.hidden));
    }
  }

  // #810: a click on Merge / Merge ignoring protection / Close (data-pr-action, data-run): asks first when the
  // button has data-confirm; the buttons stay disabled until the service answers (the card redraws on the event)
  async function act(b) {
    const runId = b.dataset.run;
    const action = b.dataset.prAction;
    if (!runId || b.disabled) return;
    if (action === 'ask_fix') return askFix(b);
    if (b.dataset.confirm) {
      if (!await confirmDialog(b.textContent, b.dataset.confirm, action === 'merge' ? t('pr_card.merge') : root.PrCard.confirmYes(action))) return;
    }
    // the merge happens here, in the card: its button says "Merging…" until the service answers (the card then
    // redraws on the event: merged, or the refusal's message)
    const done = root.PrCard.setMerging(b);
    try {
      const r = action === 'close' ? await api.closeRunPr(runId) : await api.mergeRunPr(runId, action === 'merge_admin');
      if (r && r.merged === false && r.error) showToast(t('pr_card.merge_failed', { error: r.error }));
      if (r && r.closed === false && r.error) showToast(t('pr_card.close_failed', { error: r.error }));
    } catch (err) {
      showToast(t('pr_card.action_failed'), errMsg(err));
    } finally {
      done();
    }
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('click', (e) => {
      const button = e.target?.closest?.('.rb-trigger, .rb-icons button, .rb-copy, [data-pr-gate-open], [data-show-details]');
      if (button?.closest('.rb-card')) return onBannerClick(button);
      const open = e.target?.closest?.('[data-pr-open]');
      if (open) {
        e.preventDefault();
        root.PullsPreview?.open(open.dataset.prOpen);
        return;
      }
      const b = e.target?.closest?.('button[data-pr-action]');
      if (!b) return;
      e.preventDefault();
      act(b);
    });
    document.addEventListener('input', onFixInput);
    document.addEventListener('change', onFixInput);
  }

  root.PrMonitorCard = { html, renderRun, gateHeading, syncGateToggle };
})(window);
