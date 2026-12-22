// The PR monitor's card (#809): the five lines a run waiting for its PR/MR's merge shows (the run chat,
// the Run screen and the Roadmap item), from the engine's `pr.monitor` event (run/transitions.js
// pollPrMonitor; its fields are run-pr.js fetchPrMonitor's). One text per line, from the i18n catalog:
// - lines(pr, { fork }) → [{ key, label, text, tone (ok | bad | wait | warn | idle: its badge) }], keys in order ci, review, conflicts, comments, result;
//   #621: led by a line state ("draft, testing" / "ready for review", and where it was tested) once the PR is a draft or ready;
//   Result reads "Ready to merge" or what blocks the merge (the engine's words), and in Fork + PR it
//   says the PR waits for the maintainers. [] when the PR was never read.
// - lineHtml(line, testid) → one line's HTML, a label and its badge (TONE_PILL: the tone's pill class), the
//   same on the run's card (fronts/build/views/runchat/pr-monitor-card.js) and the Roadmap's (backlog-roadmap-pr-card.js).
// - title(state, { release }) → the card's title: waiting for the merge (#613 `release`, a version's pull request:
//   for the team to approve the version), merged or closed without merging.
// - buttons(mergeOptions, { fork, state }), blocked(pr), actionsHtml(...) (#810): Merge, Merge ignoring
//   protection and Close, what blocks the merge, a failed merge's message.
// - requests(list), fixLimit(fixes), tokensText(n), FIX_ROUNDS (#811): the PR's requests on the card (only a
//   trusted one is selectable), Ask for a fix (a button of buttons()), the limit of fix rounds and their tokens.
// - fmtK(n) (#811): a token count, 1.2k past a thousand (the shared copy; older views keep their own for now).
// - The card redesign (2026-11-28, proposal B): verdict(pr, …) → the Result band's state; bodyHtml(lines, verdict, …)
//   → the band and the other lines as tiles (tileHtml); rowHtml / openLinkHtml → the buttons' row with "Open on
//   GitHub / GitLab" and Close at its end; setMerging(button) → "Merging…" while a merge runs, in the card itself.
//   The run's card, the Roadmap's and the PRs screen's entries draw it the same way.
// Browser: window.PrCard; Node: module.exports.
(function (root) {
  const tr = () => (typeof module === 'object' && module.exports ? require('./i18n').t : root.I18n?.t || root.t);
  const t = (...a) => tr()?.(...a) ?? a[0];
  const KEYS = ['ci', 'review', 'conflicts', 'comments', 'result'];
  const names = (list) => (Array.isArray(list) ? list.filter(Boolean).join(', ') : '');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  // #621: the run's draft (the engine's `draft` { state: testing | ready | draft, note?, not_on_ci?, reason? }, engine/run/pr-draft.js),
  // else the PR's own state when it is a draft; '' for any other (no State line: a card from before the draft rule)
  function stateOf(pr) {
    const d = pr?.draft;
    if (d?.state) return d.state;
    return pr?.state === 'draft' ? 'testing' : '';
  }
  const STATE_TEXTS = {
    testing: () => t('pr_card.state.testing'),
    ready: (d) => [t('pr_card.state.ready'), d?.note ? t('pr_card.state.tested_here') : d?.not_on_ci ? t('pr_card.state.not_on_ci') : ''].filter(Boolean).join(' · '),
    draft: (d) => (d?.reason ? `${t('pr_card.state.draft')} · ${d.reason}` : t('pr_card.state.draft')),
  };

  const TEXTS = {
    // no CI on a GitLab merge request (#230) speaks of merge requests, not of PRs; #447: failed checks with others
    // still running say so ("failed (quick) · 1 running")
    ci: (c, pr) => (c.status === 'failed' && c.running?.length ? t('pr_card.ci.failed_running', { jobs: names(c.failed) || '?', count: c.running.length })
      : c.status === 'failed' ? t('pr_card.ci.failed', { jobs: names(c.failed) || '?' })
      : c.status === 'none' && isGitlab(pr?.url) ? t('pr_card.ci.none_mr')
      : ['passed', 'running', 'manual', 'none'].includes(c.status) ? t(`pr_card.ci.${c.status}`) : String(c.status || '')),
    review: (r) => (r.status === 'changes_requested' ? t('pr_card.review.changes_requested', { who: names(r.by) || '?' })
      : ['approved', 'required', 'none'].includes(r.status) ? t(`pr_card.review.${r.status}`) : String(r.status || '')),
    conflicts: (c) => t(c.status === 'base' ? 'pr_card.conflicts.base' : 'pr_card.conflicts.none'),
    comments: (c) => t('pr_card.comments.unanswered', { count: Number(c.unanswered) || 0 }),
  };

  function resultText(r, fork) {
    const blockers = names(r?.blockers);
    const what = r?.ready ? t('pr_card.ready_to_merge') : blockers;
    if (!fork) return what;
    return what ? `${t('pr_card.waits_for_maintainers')} · ${what}` : t('pr_card.waits_for_maintainers');
  }

  // the line's badge: ok (green), bad (red), wait (in progress), warn (asks for you: amber), idle (nothing to say)
  const TONES = {
    ci: (c) => ({ passed: 'ok', failed: 'bad', running: 'wait', manual: 'wait' })[c?.status] || 'idle',
    review: (r) => ({ approved: 'ok', changes_requested: 'warn', required: 'warn' })[r?.status] || 'idle',
    conflicts: (c) => (c?.status === 'base' ? 'bad' : 'ok'),
    comments: (c) => (Number(c?.unanswered) ? 'warn' : 'ok'),
    result: (r) => (r?.ready ? 'ok' : 'wait'),
    state: (s) => ({ ready: 'ok', testing: 'wait', draft: 'warn' })[s] || 'idle',
  };

  function lines(pr, { fork = false } = {}) {
    if (!pr?.ci && !pr?.result) return [];
    const st = stateOf(pr);
    const head = st && STATE_TEXTS[st] ? [{ key: 'state', label: t('pr_card.state'), text: STATE_TEXTS[st](pr.draft), tone: TONES.state(st) }] : [];
    return [...head, ...KEYS.map((key) => ({
      key,
      label: t(`pr_card.${key}`),
      text: key === 'result' ? resultText(pr.result, fork) : pr[key] ? TEXTS[key](pr[key], pr) : '',
      tone: TONES[key](pr[key]),
    }))];
  }

  const TONE_PILL = { ok: 'pill-success', bad: 'pill-failed', wait: 'pill-running', warn: 'pill-paused', idle: 'pill-idle' };

  function lineHtml(l, testid) {
    return `<div class="pr-monitor-line" data-testid="${esc(testid)}" data-line="${esc(l.key)}"><span class="pr-monitor-label">${esc(l.label)}</span><span class="pill ${TONE_PILL[l.tone] || 'pill-idle'} pr-monitor-value" title="${esc(l.text)}">${esc(l.text)}</span></div>`;
  }

  const title = (state, { release = false } = {}) => t(state === 'merged' ? 'pr_card.title_merged' : state === 'closed' ? 'pr_card.title_closed' : release ? 'pr_card.title_release' : 'pr_card.title');

  // #810: the card's merge choices (the engine's merge_options, run-pr.js mergeOptions) → its buttons, in order
  // Merge (a merge commit, no question), Merge ignoring protection (names what it ignores, asks first), Close
  // (asks first): [{ id: merge | merge_admin | close, label, confirm }]. None once the PR ended, and in Fork + PR
  // never a merge (the upstream's maintainers merge).
  // whether a PR's state is its last (run-pr.js prEnded's rule, for the renderer)
  const ended = (state) => ['merged', 'closed'].includes(state);
  const blockerText = (codes) => (Array.isArray(codes) ? codes.map((c) => t(`pr_card.blocked.${c}`)).join(', ') : '');
  // #811: and Ask for a fix (ask_fix) while the card has requests, no fix round runs and fewer than FIX_ROUNDS
  // were taken (`fixes`: the card's rounds, fixRounds)
  function buttons(o, { fork = false, state = null, requests: asks = [], fixes = [] } = {}) {
    if (!o || ended(state)) return [];
    const what = blockerText(o.ignores);
    return [
      o.merge && !fork ? { id: 'merge', label: t('pr_card.merge'), confirm: null } : null,
      o.bypass && !fork ? { id: 'merge_admin', label: t('pr_card.merge_admin', { what }), confirm: t('pr_card.merge_admin_confirm', { what }) } : null,
      o.close ? { id: 'close', label: t('pr_card.close'), confirm: t('pr_card.close_confirm') } : null,
      canAskFix(asks, fixes) ? { id: 'ask_fix', label: t('pr_card.ask_fix'), confirm: null } : null,
    ].filter(Boolean);
  }

  // #811: the fix rounds a run takes before it asks the owner: the one value, the engine's MAX_FIX_ROUNDS too
  // (engine/run/pr-fix.js requires it from here)
  const FIX_ROUNDS = 5;
  const roundsTaken = (fixes) => (Array.isArray(fixes) ? fixes.reduce((n, f) => Math.max(n, Number(f?.round) || 0), 0) : 0);
  const canAskFix = (asks, fixes) => Array.isArray(asks) && asks.length > 0
    && !(fixes || []).some((f) => f?.status === 'requested') && roundsTaken(fixes) < FIX_ROUNDS;
  // the limit's text once FIX_ROUNDS rounds were taken, '' before
  const fixLimit = (fixes) => (roundsTaken(fixes) >= FIX_ROUNDS ? t('pr_card.fix_limit', { max: FIX_ROUNDS }) : '');

  // #811: one request's line: its author and file:line (a failed CI: its job), never its body
  const where = (r) => (r?.file ? `${r.file}${r.line != null ? `:${r.line}` : ''}` : '');
  const requestText = (r) => (r?.kind === 'ci_failed'
    ? `${t('pr_card.ci')}: ${String(r.body || '?')}`
    : [r?.author ? `@${r.author}` : '', where(r)].filter(Boolean).join(' · '));

  // #811: the engine's requests (run-pr.js fetchPrMonitor) → the card's: only a trusted one can be selected; an
  // untrusted one carries its mark (pr_card.untrusted)
  const requests = (list) => (Array.isArray(list) ? list : []).filter((r) => r && r.id != null).map((r) => ({
    id: String(r.id), kind: r.kind || 'comment', author: r.author || null, file: r.file || null, line: r.line ?? null,
    url: r.url || '', body: String(r.body || ''), trusted: !!r.trusted, selectable: !!r.trusted,
    text: requestText(r), mark: r.trusted ? '' : t('pr_card.untrusted'),
  }));

  // #811: one `pr.fix` event (transitions.js queuePrFix / prFixOutcome) into the card's rounds, in place: one round
  // per `round` (requested → fixed with its commit, or failed with why), its tokens; the run chat's card
  // (run-chat-model.js) and the Run screen's Details (pr-monitor-card.js renderRun) fold them the same way
  function foldFix(fixes, ev) {
    const list = Array.isArray(fixes) ? fixes : [];
    const round = Number(ev?.round) || list.length + 1;
    let f = list.find((x) => x.round === round);
    if (!f) list.push(f = { round, status: null, commit: null, tokens: null, reason: null, agent: 'developer', ids: [], note: '', sent: [] });
    f.status = ev.status || f.status;
    if (ev.commit) f.commit = String(ev.commit);
    if (ev.tokens != null) f.tokens = Number(ev.tokens) || 0;
    if (ev.reason) f.reason = String(ev.reason);
    if (Array.isArray(ev.ids)) f.ids = ev.ids.map(String);
    if (ev.note != null) f.note = String(ev.note || '');
    if (Array.isArray(ev.requests)) f.sent = requests(ev.requests).map((r) => r.text);
    return list;
  }

  const fmtK = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n || 0));
  const tokensText = (n) => t('pr_card.fix_tokens', { tokens: fmtK(Number(n) || 0) });

  // what blocks the merge: the same codes as the buttons (merge_options.blockers, the event's; mergeOptions on
  // the Roadmap's item), '' when nothing does or the PR ended
  const blocked = (pr) => {
    const o = pr?.merge_options || pr?.mergeOptions;
    return o && !ended(pr.state) ? blockerText(o.blockers) : '';
  };

  // ---- the card's look (the PR card redesign, 2026-11-28, the owner's Claude Design proposal B) ----------------
  // The Result line leads as a band in the state's colour (verdict), the other lines sit side by side as tiles,
  // each with its icon; the buttons' row carries "Open on GitHub / GitLab" and Close sits apart at its end.
  // #503: the icons are the UI kit's (packages/ui-kit/icons.js, window.Icons in the renderer): a tone or a
  // verdict's icon → the kit's name. In Node (the engine reads FIX_ROUNDS and the texts) there is no kit: no icon.
  const ICONS = {
    bad: 'close',
    fix: 'wrench',
    idle: 'minus',
    merge: 'git-merge',
    ok: 'check',
    open: 'open',
    users: 'users',
    wait: 'clock',
    warn: 'alert',
  };
  const icon = (name) => (root.Icons ? root.Icons.icon(ICONS[name] || ICONS.idle) : '');

  // the platform a PR/MR's link points at: GitLab (an MR) or GitHub (a PR, the default)
  const isGitlab = (url) => /gitlab/i.test(String(url || '')) || /\/-\/merge_requests\//.test(String(url || ''));
  const platformName = (url) => (isGitlab(url) ? 'GitLab' : 'GitHub');
  const kindOf = (url) => (isGitlab(url) ? 'MR' : 'PR');

  // the band's state from the PR's lines: merged and closed end it; then a fork waits for the maintainers, a ready
  // PR is green, a fix round in progress, something failed (red), changes asked, CI still running, approvals missing
  function verdict(pr, { fork = false, state = pr?.state, fixes = [] } = {}) {
    if (state === 'merged') return { tone: 'ok', icon: 'merge', title: t('pr_card.title_merged'), ended: true };
    if (state === 'closed') return { tone: 'idle', icon: 'bad', title: t('pr_card.title_closed'), ended: true };
    const tone = (key) => TONES[key](pr?.[key]);
    if (fork) return { tone: 'idle', icon: 'users', title: t('pr_card.waits_for_maintainers') };
    if (pr?.result?.ready) return { tone: 'ok', icon: 'ok', title: t('pr_card.ready_to_merge'), sub: t('pr_card.verdict.ready_sub') };
    const fixing = (fixes || []).find((f) => f?.status === 'requested');
    if (fixing) return { tone: 'wait', icon: 'fix', title: t('pr_card.verdict.fixing'), sub: t('pr_card.fix_round', { round: fixing.round, max: FIX_ROUNDS }) };
    if (['ci', 'conflicts'].some((k) => tone(k) === 'bad')) return { tone: 'bad', icon: 'warn', title: t('pr_card.verdict.blocked') };
    if (pr?.review?.status === 'changes_requested') return { tone: 'warn', icon: 'warn', title: t('pr_card.verdict.changes') };
    if (tone('ci') === 'wait') return { tone: 'wait', icon: 'wait', title: t('pr_card.verdict.waiting_ci') };
    if (pr?.review?.status === 'required') return { tone: 'warn', icon: 'warn', title: t('pr_card.verdict.approval') };
    return { tone: 'bad', icon: 'warn', title: t('pr_card.verdict.blocked') };
  }

  // one line as a tile: its icon (the tone's), its label and its text
  function tileHtml(l, testid) {
    return `<div class="pr-tile tone-${esc(l.tone)}" data-testid="${esc(testid)}" data-line="${esc(l.key)}"><span class="pr-tile-label">${icon(l.tone)}${esc(l.label)}</span><b class="pr-tile-value" title="${esc(l.text)}">${esc(l.text)}</b></div>`;
  }

  // The card's body: the band (the Result line: the verdict's title over what blocks the merge or the engine's
  // words) and the other lines as tiles. `testid(key)`: each line's test id; `blocked`: what blocks the merge in the
  // catalog's words (data-testid pr-merge-blocked on it). The line's label (Result) stays for a screen reader. An
  // ended PR: the band alone, with the link to open it.
  function bodyHtml(lineList, v, { testid = () => 'pr-card-line', blocked: why = '', url = '' } = {}) {
    const result = (lineList || []).find((l) => l.key === 'result');
    const sub = v.ended ? '' : why ? `<span class="pr-verdict-sub" data-testid="pr-merge-blocked">${esc(why)}</span>`
      : (v.sub || (result && result.text !== v.title ? result.text : '')) ? `<span class="pr-verdict-sub">${esc(v.sub || result.text)}</span>` : '';
    const open = v.ended ? openLinkHtml(url) : '';
    const band = `<div class="pr-verdict tone-${esc(v.tone)}" role="status" data-testid="${esc(testid('result'))}" data-line="result">${icon(v.icon)}<div class="pr-verdict-text">${result ? `<span class="sr-only">${esc(result.label)}: </span>` : ''}<b class="pr-verdict-title">${esc(v.title)}</b>${sub}</div>${open}</div>`;
    if (v.ended) return band;
    const tiles = (lineList || []).filter((l) => l.key !== 'result').map((l) => tileHtml(l, testid(l.key))).join('');
    return `${band}<div class="pr-tiles">${tiles}</div>`;
  }

  // "Open on GitHub" / "Open on GitLab": the PR/MR in the browser
  const openLinkHtml = (url) => (url ? `<a class="btn sm pr-open-link" data-testid="pr-open-link" href="${esc(url)}" target="_blank" rel="noopener" title="${esc(url)}">${esc(t('pr_card.open_on', { platform: platformName(url) }))}${icon('open')}</a>` : '');

  // one button of the row: Merge (the accent one, its icon), Merge ignoring protection (amber), Close (quiet, apart)
  function buttonHtml(b, attrs, url = '') {
    const label = b.id === 'close' && url ? t('pr_card.close_kind', { kind: kindOf(url) }) : b.label;
    const cls = b.id === 'merge' ? 'primary' : b.id === 'merge_admin' ? 'ghost pr-btn-warn' : 'ghost pr-btn-close';
    return `<button type="button" class="btn sm ${cls}" data-testid="${TESTIDS[b.id]}"${attrs}${b.confirm ? ` data-confirm="${esc(b.confirm)}"` : ''} title="${esc(b.confirm || label)}">${b.id === 'merge' ? icon('merge') : ''}${esc(label)}</button>`;
  }
  // the row: the merge buttons, Open on GitHub / GitLab, then Close at the end; `attrs(b)`: the button's own data-*
  function rowHtml(list, url, attrs, cls = '') {
    const main = list.filter((b) => b.id !== 'close').map((b) => buttonHtml(b, attrs(b))).join('');
    const close = list.filter((b) => b.id === 'close').map((b) => buttonHtml(b, attrs(b), url)).join('');
    const open = openLinkHtml(url);
    if (!main && !close && !open) return '';
    return `<div class="pr-monitor-actions${cls ? ` ${cls}` : ''}" role="group" aria-label="${esc(t('pr_card.actions'))}">${main}${open}${close ? `<span class="pr-actions-gap"></span>${close}` : ''}</div>`;
  }

  // while a merge runs: its button says so and every button of its row waits
  function setMerging(btn) {
    const group = btn.closest?.('.pr-monitor-actions')?.querySelectorAll?.('button') || [btn];
    group.forEach((x) => { x.disabled = true; });
    if (/merge/.test(btn.dataset?.prAction || btn.dataset?.pullAction || '')) {
      btn.dataset.label = btn.innerHTML;
      btn.classList.add('pr-merging');
      btn.setAttribute('aria-busy', 'true');
      btn.textContent = t('pr_card.merging');
    }
    return () => {
      group.forEach((x) => { x.disabled = false; });
      if (btn.dataset?.label != null) { btn.innerHTML = btn.dataset.label; delete btn.dataset.label; }
      btn.classList.remove('pr-merging');
      btn.removeAttribute('aria-busy');
    };
  }

  const TESTIDS = { merge: 'pr-merge', merge_admin: 'pr-merge-admin', close: 'pr-close' };
  // #231: the confirmation's yes button of an action that asks first (Close, Merge ignoring protection)
  const confirmYes = (id) => t(id === 'close' ? 'pr_card.close_confirm_yes' : 'pr_card.merge_admin_confirm_yes');
  // the buttons' row, what blocks the merge and the last failed merge's message (one HTML for the run's card and
  // the Roadmap's); a click is handled by pr-monitor-card.js (data-pr-action, data-run, data-confirm). No merge or
  // close without the run they act on (a past run's card); Open on GitHub / GitLab always. `blocked` is drawn here
  // only when the card has no band (the band shows it, bodyHtml)
  // #422: the run's auto-merge (the `pr.monitor` event's auto_merge { state, reason? }): what it waits for, and the
  // platform's reason when it refused (the run keeps waiting)
  function autoMergeHtml(a) {
    if (!a?.state) return '';
    const warn = a.state === 'refused' || a.state === 'cancelled' || a.state === 'conflict';
    const text = t(`pr_card.auto_merge.${a.state}`) + (a.reason && warn ? ` · ${a.reason}` : '');
    return `<div class="small ${warn ? 'warn-text' : 'muted'}" data-testid="pr-auto-merge" role="status"${a.reason ? ` title="${esc(a.reason)}"` : ''}>${esc(text)}</div>`;
  }

  function actionsHtml({ buttons: list = [], blocked: why = '', mergeError = null, closeError = null, url = '', autoMerge = null } = {}, { runId = '' } = {}) {
    // #811: Ask for a fix sits with the requests it sends (pr-monitor-card.js fixHtml), not in this row
    const shown = (runId ? list || [] : []).filter((b) => b.id !== 'ask_fix');
    const row = rowHtml(shown, url, (b) => ` data-pr-action="${esc(b.id)}" data-run="${esc(runId)}"`);
    const blockedLine = why ? `<div class="small muted" data-testid="pr-merge-blocked">${esc(t('pr_card.merge_blocked', { what: why }))}</div>` : '';
    const error = (mergeError ? `<div class="small warn-text" data-testid="pr-merge-error" role="status">${esc(t('pr_card.merge_failed', { error: mergeError }))}</div>` : '')
      + (closeError ? `<div class="small warn-text" data-testid="pr-close-error" role="status">${esc(t('pr_card.close_failed', { error: closeError }))}</div>` : '');
    return autoMergeHtml(autoMerge) + blockedLine + error + row;
  }

  const api = {
    FIX_ROUNDS,
    KEYS,
    TONE_PILL,
    actionsHtml,
    blocked,
    bodyHtml,
    buttons,
    confirmYes,
    ended,
    fixLimit,
    fmtK,
    foldFix,
    kindOf,
    lineHtml,
    lines,
    openLinkHtml,
    platformName,
    requestText,
    requests,
    roundsTaken,
    rowHtml,
    setMerging,
    tileHtml,
    title,
    tokensText,
    verdict,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PrCard = api;
})(typeof window !== 'undefined' ? window : globalThis);
