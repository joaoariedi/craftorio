// @ts-check
// The PRs / MRs screen (proposal B of 2026-12-01; #231: the screen for everyone, drawn by pulls.js into its box, no
// lab tab, no sample data). #225: the list is pulls:list's (a state, filters, a page cursor → counts per state, the
// PRs). #226: pulls:detail (body, labels, reviewers, the run with its gates and fix rounds, one timeline of the run's
// and the PR's events), read when the Details open. #227: the Files changed tab (status, +/-, viewed through
// pulls:viewed, a diff with both line numbers; a large file's diff and a commit's changes through pulls:files), the
// Commits tab, "All changes" / "Since my review". #229: the Checks tab (status, name linking to the platform, duration;
// a failed one's log end, Rerun through pulls:rerunCheck, "Open a fix run" through pulls:fixRun on a PR no run opened).
// #228: threads (resolved ones collapsed, an agent's answer with its round) and reviews; a thread answered
// (pulls:reply) and resolved (pulls:resolveThread); a diff line's comment to the review draft (pulls:draft, draftAdd,
// draftRemove), published (pulls:submitReview) or sent to the agents (pulls:sendToAgents); a refusal said (role alert).
// #231: the selected PR's Merge / Merge ignoring protection / Close (window.PullsActions, pulls-actions.js: pr-merge,
// pr-merge-admin, pr-close; the list read again after); open(url) (the run's PR card) shows that PR's Details.
// - Inbox: state tabs (Open / Merged / Closed, counted), filter chips (author, from a run, CI, review), a debounced
//   search; each change reads pulls:list again (seq: the latest wins). Open PRs grouped by next step (Need you, Agents
//   working, Waiting, Others); "Load more" (or scrolling); empty and error (rate limit) said. The selected PR beside:
//   its path Issue → Run → CI → Review → Fix → Merge, what it needs, details, the platform's link, Merge / Close.
// - Details: the header, the run's and the PR's story (each event with its actor), the run's panel (gates, fix rounds;
//   none for a PR no run opened), the tabs (Requests, Files, Checks, Commits, Gates), Open the run, Merge, Close.
// - Review: the changed files with their fix round, one file's diff with a comment for the agent or the platform, the
//   review draft. #230: on GitLab the words are GitLab's (MR, !<iid>: window.PullsView.platformText / platformOf).
// Uses app.js globals (api, esc, errMsg, t, showToast, showView, window.showRun), window.CurrentProject,
// window.PrCard (fmtK), window.PullsActions, window.PullsView, #421 window.PullsCraftorioReview (pulls-review.js),
// #317 window.PullsReviewAs (pulls-review-as.js: the verdicts one may give on the PR, a refused review in words).
// Browser: window.PullsPreview = { open, reload, render }.

(() => {
  const GROUPS = ['needYou', 'agents', 'waiting', 'others'];
  const GROUP_TONE = { needYou: 'warn', agents: 'run', waiting: 'wait', others: 'idle' };
  const NEXT_TONE = { ready: 'ok', changes: 'warn', conflict: 'bad', fixing: 'run', ci: 'wait', waits_for: 'idle', check_failed: 'bad', check_failed_running: 'bad', draft: 'idle', review: 'wait', open: 'idle', merged: 'idle', closed: 'idle' };
  const CI_TONE = { passed: 'ok', failed: 'bad', running: 'wait', none: 'idle', unknown: 'idle' };
  const BUCKET_TONE = { pass: 'ok', fail: 'bad', pending: 'wait', skipping: 'idle' };
  const TABS = ['requests', 'files', 'checks', 'commits', 'gates'];
  const STATES = ['open', 'merged', 'closed'];
  // #225: pulls:list's filters, each chip steps through its values and back to "any" ('' : no filter)
  const FILTERS = { author: ['people', 'bots'], fromRun: ['true', 'false'], ci: ['passed', 'failed', 'running', 'none'], review: ['approved', 'changes_requested', 'required', 'none'] };
  const SEARCH_WAIT = 250;
  const ui = {
    screen: 'inbox', selected: 0, state: 'open', tab: 'requests', since: false,
    // #231: the PR the run's card asked to open (its url), once the list is read
    pendingUrl: /** @type {string | null} */ (null),
    // #225: the list read from pulls:list
    filters: /** @type {Record<string, string>} */ ({}), search: '', projectId: /** @type {string | null} */ (null), loaded: false, loading: false, seq: 0,
    pulls: /** @type {any[]} */ ([]), counts: /** @type {Record<string, number> | null} */ (null), cursor: /** @type {string | null} */ (null), error: /** @type {string | null} */ (null), moreError: /** @type {string | null} */ (null),
    // #228: the project's platform id (pulls:list's platform): a draft comment's target when it goes to the platform;
    // #231: why the list is empty (pulls:list's reason: no_remote, no_cli; no_project: none in the header)
    platform: /** @type {string | null} */ (null), reason: /** @type {string | null} */ (null),
    // #226: the selected PR's detail read from pulls:detail (detailFor: its url; detailSeq: the latest read wins)
    detail: /** @type {Record<string, any> | null} */ (null), detailFor: /** @type {string | null} */ (null), detailError: /** @type {string | null} */ (null), detailLoading: false, detailSeq: 0,
    // #227: the open file, the diffs read alone (large files), the chosen commit's changes (pulls:files; latest wins)
    openFile: /** @type {string | null} */ (null), fileDiffs: /** @type {Record<string, any>} */ ({}), fileLoading: /** @type {string | null} */ (null),
    fileError: /** @type {string | null} */ (null), filesSeq: 0,
    commit: /** @type {{ sha: string, files?: any[], diffs?: Record<string, any>, loading?: boolean, error?: string | null } | null} */ (null),
    // #228: the review draft from pulls:draft (draftFor: its PR's url), the file shown in the Review, the comment being
    // written on a line, the expanded resolved threads, the replies being written, the review's kind and summary, the
    // last refusal of a thread's or the review's action, a write under way (busy: no second post)
    draft: /** @type {{ comments: any[] } | null} */ (null), draftFor: /** @type {string | null} */ (null), file: /** @type {string | null} */ (null),
    composer: /** @type {{ path: string, line: number, to: string, body: string, error?: string } | null} */ (null),
    expanded: new Set(), replies: /** @type {Record<string, string>} */ ({}), threadError: /** @type {Record<string, string>} */ ({}),
    reviewKind: 'comment', reviewBody: '', reviewError: /** @type {string | null} */ (null), reviewDetails: /** @type {string | null} */ (null), busy: false,
    // #229: a check's last refusal (by name); the checks seen failed ("<url>\n<name>": rerun, they keep "Open a fix run")
    checkError: /** @type {Record<string, string>} */ ({}), failedSeen: new Set(),
  };

  // #230: the listed project's platform's words (pulls.js platformText: MR on GitLab), its name and its sign (#, !)
  const L = (key, params) => (window.PullsView?.platformText || ((k, x) => t(k, x)))(`pulls_preview.${key}`, params, ui.platform);
  const platform = () => window.PullsView?.platformOf?.(ui.platform) || null;
  const num = (n) => `${platform()?.request?.sign || '#'}${n}`;
  const pill = (tone, text, testid = '', title = '') => `<span class="pulls-pill pulls-tone-${esc(tone)}"${testid ? ` data-testid="${testid}"` : ''}${title ? ` title="${esc(title)}"` : ''}>${esc(text)}</span>`;
  const ICON_OUT = window.Icons.icon('open');
  const githubLink = (p, testid = 'pulls-preview-github') => `<a class="btn sm pulls-ext" data-testid="${testid}" href="${esc(p.url)}" target="_blank" rel="noopener" title="${esc(L('github_title'))}">${esc(platform()?.label || '')}${ICON_OUT}</a>`;
  const fmtK = (n) => (window.PrCard?.fmtK ? window.PrCard.fmtK(n) : String(n));
  const base = (path) => String(path || '').split('/').pop();
  // #225: what the platform does not say (GitLab's list has no size) is left out, never drawn as 0
  const lines = (p) => (p.additions == null && p.deletions == null ? ''
    : `<span class="pulls-add">+${esc(p.additions ?? 0)}</span> <span class="pulls-del">−${esc(p.deletions ?? 0)}</span>`);
  const sizeText = (p) => (p.commits == null || p.changedFiles == null ? '' : esc(L('commits_files', { commits: p.commits, files: p.changedFiles })));
  // a run's PR names its run, any other one its author (a person or a bot); none when the platform names nobody
  const originText = (p) => (p.runId ? L('origin_run', { id: p.runId }) : p.author || '');
  const nextText = (p) => L(`next.${p.next.key}`, { count: 0, ...p.next });
  // a channel's Pull with the parts the drawing reads (a PR no run opened has no CI or review details)
  const pullOf = (p) => ({ ...p, ci: { status: 'none', passed: 0, total: 0, failed: [], ...p.ci }, review: { status: 'none', by: [], ...p.review }, next: p.next || { key: p.state } });
  const visible = () => ui.pulls;
  const selected = () => ui.pulls.find((p) => p.number === ui.selected) || ui.pulls[0];
  const timeOfDay = (iso) => new Date(iso).toLocaleTimeString(window.I18n?.getLanguage?.() || 'en', { hour: '2-digit', minute: '2-digit' });
  // '' for an unknown date
  function age(iso) {
    const at = iso ? Date.parse(iso) : NaN;
    if (Number.isNaN(at)) return '';
    const min = Math.max(1, Math.round((Date.now() - at) / 60000));
    if (min < 60) return L('age_min', { count: min });
    if (min < 1440) return L('age_hours', { count: Math.round(min / 60) });
    return L('age_days', { count: Math.round(min / 1440) });
  }
  // #226: the parts pulls:detail gives; #227: and the files, diffs, commits and sinceReview (null: the owner never
  // reviewed the PR); #228: threads, reviews; #229: checks
  const LIVE_PARTS = ['body', 'labels', 'reviewers', 'run', 'fixRounds', 'timeline', 'commits', 'diffs', 'files', 'sinceReview', 'changesError', 'threads', 'reviews', 'checks', 'reviewAs'];
  // what a PR's details give: pulls:detail's parts once read (empty before); #228: the review draft is pulls:draft's
  function detailOf(p) {
    /** @type {Record<string, any>} the channel's shapes (packages/contract) */
    const empty = { body: null, labels: [], reviewers: [], run: null, fixRounds: { used: 0, max: 3, tokens: 0 }, timeline: [], threads: [], reviews: [], files: [], diffs: {}, checks: [], commits: [], reviewDraft: { comments: [] }, sinceReview: { commits: [], files: [] } };
    const live = ui.detailFor === p.url && ui.detail ? ui.detail : {};
    const own = Object.fromEntries(LIVE_PARTS.filter((k) => live[k] != null || (k === 'sinceReview' && k in live)).map((k) => [k, live[k]]));
    const reviewDraft = ui.draftFor === p.url && ui.draft ? ui.draft : { comments: [] };
    return /** @type {Record<string, any>} */ ({ ...empty, ...own, reviewDraft });
  }
  const projectOf = () => window.CurrentProject?.get() || ui.projectId;
  // a write channel's answer, a failed call as { ok: false, error } (never thrown into a click)
  async function attempt(fn) {
    try { return (await fn()) || {}; } catch (e) { return { ok: false, queued: false, error: errMsg(e) }; }
  }

  // the requests the agents can take: the unresolved threads and the reviews asking for changes, with the agent's answer
  function requestsOf(d) {
    const threads = d.threads.filter((x) => !x.resolved).map((x) => {
      const first = x.comments[0] || {};
      const answer = [...x.comments].reverse().find((c) => c.agent);
      return { id: x.id, where: `${base(x.path)}:${x.line}`, author: first.author, body: first.body, answer: answer ? { body: answer.body, round: answer.agent.round } : null };
    });
    const reviews = d.reviews.filter((r) => r.state === 'CHANGES_REQUESTED').map((r) => ({ id: r.id, where: L('where_review'), author: r.author, body: r.body, answer: r.answer || null }));
    return [...threads, ...reviews].map((r) => ({ ...r, state: r.answer ? 'fixed' : 'new' }));
  }

  // the path Issue → Run → CI → Review → Fix → Merge from the PR, its run and its fix rounds; the first step that is
  // not done is the current one
  function pathOf(p, d) {
    const run = d.run;
    const gatesOk = run && run.gates.every((g) => ['approved', 'passed'].includes(g.status));
    const asks = requestsOf(d).length;
    const review = { approved: ['ok', 'approved'], changes_requested: ['warn', 'requests'], required: ['idle', 'waiting'] }[p.review.status] || ['idle', 'none'];
    const steps = [
      run && { step: 'issue', value: run.issue != null ? `#${run.issue}` : '—', tone: 'ok', label: 'done' },
      run && { step: 'run', value: run.id, tone: gatesOk ? 'ok' : 'wait', label: gatesOk ? 'passed' : 'waiting' },
      { step: 'ci', value: `${p.ci.passed}/${p.ci.total}`, tone: CI_TONE[p.ci.status] || 'idle', label: p.ci.status },
      { step: 'review', value: p.review.by[0] || '—', tone: review[0], label: review[1], count: asks },
      { step: 'fix', value: `${d.fixRounds.used}/${d.fixRounds.max}`, tone: d.fixRounds.used ? 'run' : 'idle', label: d.fixRounds.used ? 'rounds' : 'not_run' },
      { step: 'merge', value: p.base, tone: 'idle', label: 'later', later: true },
    ].filter(Boolean);
    const current = steps.find((s) => s.tone !== 'ok' && !s.later);
    if (current) current.current = true;
    return steps;
  }

  // #225: the state tabs with the platform's counts, the filter chips (each click steps to its next value) and the search
  function filtersHtml() {
    const counts = ui.counts || {};
    const states = STATES.map((s) => `<button type="button" id="pp-state-${s}" class="${ui.state === s ? 'active' : ''}" aria-pressed="${ui.state === s}" data-testid="pulls-preview-state-tab" data-state="${s}" data-pp-act="state" data-value="${s}">${esc(L(`state.${s}`))} <span class="badge" data-testid="pulls-preview-count">${esc(counts[s] ?? 0)}</span></button>`).join('');
    const chips = Object.entries(FILTERS).map(([f, values]) => {
      const now = ui.filters[f] || '';
      const after = values[values.indexOf(now) + 1] || '';
      const label = `${L(`filter.${f}`)}: ${L(`filter_value.${now || 'any'}`)}`;
      return `<button type="button" id="pp-filter-${f}" class="${now ? 'active' : ''}" aria-pressed="${!!now}" data-testid="pulls-preview-filter" data-pp-act="filter" data-filter="${f}" data-value="${after}" title="${esc(L('filter_hint'))}">${esc(label)}</button>`;
    }).join('');
    const search = `<input type="search" id="pp-search" class="pulls-search" data-pp-search data-testid="pulls-preview-search" aria-label="${esc(L('search_label'))}" placeholder="${esc(L('search_placeholder'))}" maxlength="200" value="${esc(ui.search)}">`;
    return `<div class="seg" role="group" aria-label="${esc(L('state_label'))}">${states}</div><div class="seg pulls-filters" role="group" aria-label="${esc(L('filters_label'))}">${chips}</div>${search}`;
  }

  // the filters pulls:list takes: the chips' values (fromRun a flag) and the search
  function filtersParam() {
    /** @type {Record<string, string | boolean>} */
    const out = {};
    for (const [f, v] of Object.entries(ui.filters)) if (v) out[f] = f === 'fromRun' ? v === 'true' : v;
    if (ui.search.trim()) out.search = ui.search.trim();
    return out;
  }

  // ---- Inbox ------------------------------------------------------------------------------------------

  // a merged / closed PR: when, and by whom when the platform says it
  function closedByHtml(p) {
    if (p.state === 'merged') return `<span class="pulls-closed-by" data-testid="pulls-preview-closed-by">${esc(L(p.mergedBy ? 'merged_by' : 'merged_on', { who: p.mergedBy, age: age(p.mergedAt || p.closedAt || p.updatedAt) }))}</span>`;
    if (p.state === 'closed') return `<span class="pulls-closed-by" data-testid="pulls-preview-closed-by">${esc(L('closed_on', { age: age(p.closedAt || p.updatedAt) }))}</span>`;
    return '';
  }

  // #422, #439: what the run does with its PR's merge, read from the run, never the project setting (run-pr.js
  // pullAutoMerge: merging, off, no_run, the monitor's states); the platform's reason on hover
  const AUTO_MERGE_TONE = { cancelled: 'warn', conflict: 'bad', merged: 'ok', merging: 'run', no_run: 'idle', off: 'idle', refused: 'warn', requested: 'run', waiting_checks: 'wait' };
  const autoMergeHtml = ({ autoMerge: a }) => (a?.state ? pill(AUTO_MERGE_TONE[a.state] || 'idle', L(`auto_merge.${a.state}`), 'pull-auto-merge-state', a.reason || '') : '');

  // #621: an open PR's review state: a draft whose pipeline runs (nobody is asked to review it yet), else ready
  const draftPill = (d) => pill(d ? 'wait' : 'ok', L(`review_state.${d ? 'draft' : 'ready'}`), 'pull-review-state');
  const reviewStateHtml = (p) => (p.state === 'merged' || p.state === 'closed' ? '' : draftPill(!!p.draft || p.state === 'draft'));

  function itemHtml(p) {
    const on = p.number === ui.selected;
    const updated = age(p.updatedAt);
    const when = p.state !== 'open' ? closedByHtml(p) : updated ? `<span class="pulls-age">${esc(updated)}</span>` : '';
    const origin = originText(p);
    return `<button type="button" class="pulls-item${on ? ' on' : ''}" data-testid="pulls-preview-entry" data-number="${p.number}" data-pp-act="select" aria-pressed="${on}">
      <span class="pulls-item-head"><span class="mono pulls-num">${esc(num(p.number))}</span><b class="text-cut" title="${esc(p.title)}">${esc(p.title)}</b>${p.stack ? pill('idle', L('stack', p.stack)) : ''}</span>
      <span class="pulls-item-meta">${pill(NEXT_TONE[p.next.key] || 'idle', nextText(p))}${reviewStateHtml(p)}${autoMergeHtml(p)}${origin ? pill('run', origin) : ''}${when}</span>
    </button>`;
  }

  function listHtml() {
    const list = visible();
    if (ui.error) return `<p class="pulls-error" role="alert" data-testid="pulls-preview-error">${esc(L('error', { error: ui.error }))}</p>`;
    if (!list.length && (ui.loading || !ui.loaded)) return `<p class="muted pulls-loading" data-testid="pulls-preview-loading">${esc(L('loading'))}</p>`;
    // a page further down that failed keeps the list and its cursor: the error next to Load more, which tries again
    const moreError = ui.moreError ? `<p class="pulls-error" role="alert" data-testid="pulls-preview-more-error">${esc(L('error', { error: ui.moreError }))}</p>` : '';
    const more = ui.cursor ? `${moreError}<button type="button" class="btn sm pulls-more" data-testid="pulls-preview-more" data-pp-act="more"${ui.loading ? ' disabled' : ''}>${esc(L(ui.loading ? 'loading' : 'load_more'))}</button>` : '';
    // none matched in what was read so far: older PRs may still match (the cursor), Load more reads them; #231: no open
    // PR at all (no search, no filter), no project, no remote or no CLI say so in the old list's words (data-reason)
    const unfiltered = ui.state === 'open' && !ui.search.trim() && !Object.values(ui.filters).some(Boolean);
    const reason = ui.reason || (unfiltered && !ui.cursor ? 'none' : '');
    const emptyText = reason ? window.PullsView.emptyText(reason, ui.platform) : L('empty_filtered');
    if (!list.length) return `<p class="muted pulls-empty" data-testid="pulls-preview-empty"${reason ? ` data-reason="${esc(reason)}"` : ''}>${esc(emptyText)}</p>${more}`;
    // merged and closed PRs have no next step to group by: one list, the latest first as the platform gives them
    if (ui.state !== 'open') return `${list.map(itemHtml).join('')}${more}`;
    return GROUPS.map((g) => {
      const items = list.filter((p) => p.group === g);
      return items.length ? `<section class="pulls-group" data-group="${g}"><h3 class="pulls-label"><span class="pulls-dot pulls-tone-${GROUP_TONE[g]}"></span>${esc(L(`group.${g}`))} <span class="badge">${items.length}</span></h3>${items.map(itemHtml).join('')}</section>` : '';
    }).join('') + more;
  }

  const pathHtml = (steps) => `<div class="pulls-path">${steps.map((s) => `<div class="pulls-step${s.current ? ' current' : ''}${s.later ? ' later' : ''}"><small>${esc(L(`path.${s.step}`))}</small><b class="text-cut" title="${esc(s.value)}">${esc(s.value)}</b>${pill(s.tone, L(`path_state.${s.label}`, s))}</div>`).join('')}</div>`;

  function previewHtml(p) {
    const d = detailOf(p);
    const needs = p.group === 'needYou';
    return `<section class="pulls-preview" aria-label="${esc(L('preview_label'))}">
      <div class="pulls-pane-head">
        <div class="pulls-title-row"><span class="mono pulls-num">${esc(num(p.number))}</span><h2>${esc(p.title)}</h2><div class="pulls-btns"><button type="button" class="btn sm" data-testid="pulls-preview-details" data-pp-act="details">${esc(L('details'))}</button>${githubLink(p)}</div></div>
        <div class="muted small">${[p.head ? `<span class="mono">${esc(p.head)} → ${esc(p.base)}</span>` : '', sizeText(p), lines(p)].filter(Boolean).join(' · ')}</div>
      </div>
      <div class="pulls-pane-sec"><span class="pulls-label">${esc(L('path_label'))}</span>${pathHtml(pathOf(p, d))}</div>
      <div class="pulls-pane-sec">
        ${p.group ? `<div class="pulls-band pulls-band-${needs ? 'warn' : 'idle'}"><b>${esc(L(`group.${p.group}`))}</b><span>${esc(nextText(p))}</span></div>` : ''}${window.PullsCraftorioReview.html(p)}
      </div>
      <div class="pulls-pane-foot">
        <button type="button" class="btn sm" data-pp-act="review">${esc(L('review_files'))}</button>${window.PullsActions.html(p)}
      </div>
    </section>`;
  }

  function inboxHtml() {
    const shown = visible();
    const sel = shown.find((p) => p.number === ui.selected) || shown[0];
    if (sel) ui.selected = sel.number;
    return `<div class="pulls-inbox"><div class="pulls-list" aria-label="${esc(L('list_label'))}">${listHtml()}</div>${sel ? previewHtml(sel) : ''}</div>`;
  }

  // ---- Details ----------------------------------------------------------------------------------------

  // #226: a gate's and a review's state → its tone; a review's state → its tag (the platform's word when unknown)
  const gateTone = (status) => ({ approved: 'ok', passed: 'ok', failed: 'bad' })[status] || 'wait';
  const REVIEW_TONE = { approved: 'ok', changes_requested: 'warn', commented: 'idle' };
  const reviewState = (state) => String(state || '').toLowerCase();
  const reviewTag = (state) => (REVIEW_TONE[reviewState(state)] ? L(`tag.${reviewState(state)}`) : reviewState(state).replace(/_/g, ' '));
  const actorOf = (e) => String(e.actor || '');
  const cut = (s, n = 140) => (String(s || '').length > n ? `${String(s).slice(0, n - 1)}…` : String(s || ''));

  // one timeline event → its title, its tag (tone + text) and its line under
  function storyOf(e, p, d) {
    const who = actorOf(e);
    if (e.kind === 'run_started') return [L('story.run_started', { issue: e.issue ?? '—' }), 'idle', L('tag.roadmap'), e.agents ? L('story.agents', { agents: e.agents }) : ''];
    if (e.kind === 'gate') return [L('story.gate', { name: e.name }), gateTone(e.status), L(`tag.${e.status}`), e.note || ''];
    if (e.kind === 'opened') return [L('story.opened', { number: p.number }), 'idle', e.commits != null ? L('tag.commits', { count: e.commits }) : '', e.files != null ? L('story.files', { count: e.files }) : ''];
    if (e.kind === 'checks') return [L('story.checks'), CI_TONE[e.status] || 'idle', L('of', { done: e.passed, total: e.total }), ''];
    if (e.kind === 'review') {
      const asks = reviewState(e.state) === 'changes_requested';
      return [L(asks ? 'story.review' : 'story.reviewed', { who }), REVIEW_TONE[reviewState(e.state)] || 'idle', reviewTag(e.state), e.body ? cut(e.body) : ''];
    }
    if (e.kind === 'comment') return [L('story.comment', { who }), 'idle', L('tag.commented'), cut(e.body)];
    if (e.kind === 'commit') return [L('story.commit', { sha: e.sha || '', who }), 'idle', '', cut(e.message)];
    if (e.kind === 'fix_round') return [L('story.fix_round', { round: e.round }), 'run', L('tag.agents'), e.commit ? L('story.fix_commit', { commit: e.commit }) : ''];
    return [e.kind, 'idle', '', ''];
  }

  // #226: one list in the channel's order (time order), each event with its kind and its actor
  function storyHtml(p, d) {
    if (!d.timeline.length) return `<p class="muted small" data-testid="pull-detail-timeline">${esc(L('story_empty'))}</p>`;
    return `<ol class="pulls-story" data-testid="pull-detail-timeline">${d.timeline.map((e) => {
      const [title, tone, tag, sub] = storyOf(e, p, d);
      const who = actorOf(e);
      return `<li data-testid="pull-detail-event" data-kind="${esc(e.kind)}" data-actor="${esc(who)}"><span class="pulls-dot pulls-tone-${esc(tone)}"></span><div class="pulls-story-top"><b>${esc(title)}</b><span class="pulls-actor" data-testid="pull-detail-actor" title="${esc(L('story.by', { who }))}">${esc(who)}</span><span class="muted small">${esc(timeOfDay(e.at))}</span></div><div class="pulls-story-sub">${tag ? pill(tone, tag) : ''}${sub ? `<span class="muted small text-cut" title="${esc(sub)}">${esc(sub)}</span>` : ''}</div></li>`;
    }).join('')}</ol>`;
  }

  // #226: the run that opened the PR: its id, workflow and issue, its gates (status, who, when), its fix rounds
  function runPanelHtml(d) {
    const r = d.run;
    if (!r) return '';
    const gates = (r.gates || []).map((g) => `<li data-testid="pull-detail-gate" data-name="${esc(g.name)}" data-status="${esc(g.status)}" data-by="${esc(g.by || '')}" data-at="${esc(g.at || '')}">${pill(gateTone(g.status), L(`tag.${g.status}`))}<span class="text-cut" title="${esc(g.name)}">${esc(g.name)}</span><span class="muted small pulls-push">${esc([g.by, g.at ? timeOfDay(g.at) : ''].filter(Boolean).join(' · '))}</span></li>`).join('');
    const where = [L('run_workflow', { id: r.id, workflow: r.workflow || '—' }), r.issue != null ? L('run_issue', { issue: r.issue }) : ''].filter(Boolean).join(' · ');
    const f = d.fixRounds;
    return `<section class="pulls-run" data-testid="pull-detail-run" data-run-id="${esc(r.id)}" aria-label="${esc(L('run_panel'))}">
      <span class="pulls-label">${esc(L('run_panel'))}</span>
      <span class="small text-cut" title="${esc(where)}">${esc(where)}</span>
      ${gates ? `<ul class="pulls-gates">${gates}</ul>` : ''}
      <span class="muted small" data-testid="pull-detail-fix-rounds" data-used="${esc(f.used)}" data-max="${esc(f.max)}">${esc(L('fix_rounds', { used: f.used, max: f.max }))}</span>
    </section>`;
  }

  // #226: the PR's body, labels and reviewers (with their review state) under the title, once pulls:detail answered
  function aboutHtml(d) {
    if (!ui.detail) return '';
    const body = d.body ? `<p class="pulls-body text-prose" title="${esc(d.body)}">${esc(d.body)}</p>` : `<p class="pulls-body muted">${esc(L('detail_no_body'))}</p>`;
    const labels = d.labels.map((l) => `<span class="pulls-pill pulls-tone-idle" data-testid="pull-detail-label">${esc(l)}</span>`).join('');
    const reviewers = d.reviewers.map((r) => `<span class="pulls-pill pulls-tone-${REVIEW_TONE[reviewState(r.state)] || 'idle'}" data-testid="pull-detail-reviewer" title="${esc(reviewTag(r.state))}">${esc(r.login)} · ${esc(reviewTag(r.state))}</span>`).join('');
    return `${body}${labels || reviewers ? `<div class="pulls-btns">${labels}${reviewers ? `<span class="muted small">${esc(L('reviewers_label'))}</span>${reviewers}` : ''}</div>` : ''}`;
  }

  function requestCardHtml(r) {
    const answer = r.answer ? `<div class="pulls-answer">${pill('run', L('agent_answer', { round: r.answer.round }))}<div class="text-prose">${esc(r.answer.body)}</div></div>` : '';
    return `<article class="pulls-req"><div class="pulls-req-head">${pill(r.answer ? 'ok' : 'warn', L(`request.${r.state}`))}<span class="mono muted small">${esc(r.where)}</span><span class="muted small pulls-push">${esc(r.author)}</span></div>
      <div class="pulls-req-body"><div class="text-prose">${esc(r.body)}</div>${answer}</div></article>`;
  }

  // #228: one review thread: its file:line and first author lead; a resolved one is collapsed (Show expands it); an
  // open one has its comments (an agent's answer marked with its round), a reply box, Reply and Resolve
  function threadHtml(x) {
    const open = !x.resolved || ui.expanded.has(x.id);
    const first = x.comments[0] || {};
    const where = `${x.path || ''}${x.line != null ? `:${x.line}` : ''}`;
    const id = esc(x.id);
    const off = ui.busy ? ' disabled' : '';
    const toggle = x.resolved ? `${pill('ok', L('thread_resolved'), 'pr-thread-resolved')}<button type="button" class="link-btn" aria-expanded="${open}" data-pp-act="thread-toggle" data-thread="${id}">${esc(L(open ? 'thread_hide' : 'thread_show'))}</button>` : '';
    const head = `<div class="pulls-thread-head"><span class="mono small text-cut" title="${esc(where)}">${esc(where)}</span><span class="muted small">${esc(first.author || '')}</span><span class="pulls-push"></span>${toggle}</div>`;
    const comments = open ? x.comments.map((c) => `<div class="pulls-thread-comment" data-testid="pr-thread-comment"><div class="pulls-thread-who"><b>${esc(c.author)}</b>${c.agent ? pill('run', L('round_n', { round: c.agent.round }), 'pr-agent-round') : ''}<span class="muted small pulls-push">${esc(age(c.at))}</span></div><div class="text-prose">${esc(c.body)}</div></div>`).join('') : '';
    const error = ui.threadError[x.id] ? `<p class="pulls-error" role="alert">${esc(ui.threadError[x.id])}</p>` : '';
    const reply = !x.resolved
      ? `<div class="pulls-thread-reply"><textarea rows="1" data-testid="pr-thread-reply" data-pp-reply="${id}" aria-label="${esc(L('thread_reply_label', { who: first.author || '' }))}" placeholder="${esc(L('thread_reply_placeholder'))}">${esc(ui.replies[x.id] || '')}</textarea>
        <div class="pulls-btns"><button type="button" class="btn sm pulls-acc" data-testid="pr-thread-reply-send" data-pp-act="thread-reply" data-thread="${id}"${off}>${esc(L('reply'))}</button><button type="button" class="btn sm" data-testid="pr-thread-resolve" data-pp-act="thread-resolve" data-thread="${id}" data-value="true"${off}>${esc(L('thread_resolve'))}</button></div></div>`
      : open ? `<div class="pulls-btns"><button type="button" class="btn sm" data-pp-act="thread-resolve" data-thread="${id}" data-value="false"${off}>${esc(L('thread_unresolve'))}</button></div>` : '';
    return `<article class="pulls-thread${x.resolved ? ' resolved' : ''}" data-testid="pr-thread" data-thread-id="${id}" data-path="${esc(x.path || '')}" data-line="${esc(x.line ?? '')}" data-resolved="${x.resolved === true}">${head}${comments}${error}${reply}</article>`;
  }

  // #228: every review thread of the PR (GitHub's order)
  const threadsHtml = (d) => `<section class="pulls-threads" aria-label="${esc(L('threads_label'))}"><span class="pulls-label">${esc(L('threads_label'))}</span>${d.threads.length ? d.threads.map(threadHtml).join('') : `<p class="muted small">${esc(L('threads_empty'))}</p>`}</section>`;

  const rowsHtml = (list, cells) => (list.length ? `<div class="pulls-rows">${list.map((x) => `<div class="pulls-row">${cells(x)}</div>`).join('')}</div>` : `<p class="muted small">${esc(L('tab_empty'))}</p>`);
  const kind = (status) => ({ added: 'A', removed: 'D', renamed: 'R' })[status] || 'M';
  const duration = (s) => (s == null ? '…' : s < 60 ? L('sec', { count: s }) : L('min', { count: Math.round(s / 60) }));

  // #229: a check's name as a safe piece of an id; a second check of that name gets -2 (a matrix in two workflows)
  const checkId = (name, ids) => { const id = String(name).replace(/[^A-Za-z0-9_-]/g, '-'); ids.set(id, (ids.get(id) || 0) + 1); return ids.get(id) > 1 ? `${id}-${ids.get(id)}` : id; };
  const failedKey = (p, name) => `${p.url}\n${name}`;

  // #229: the Checks tab: each check with its status, its name linking to the platform and its duration; a failed one
  // with Log, Rerun, "Open a fix run" (an open PR no run opened: its run takes the fix rounds otherwise) and its log
  function checksTabHtml(p, d) {
    if (!d.checks.length) return `<div class="pulls-tab-body"><p class="muted small">${esc(L('tab_empty'))}</p></div>`;
    const [off, ids] = [ui.busy ? ' disabled' : '', new Map()];
    const fixable = !d.run && !p.runId && (p.state || 'open') === 'open';
    const check = (c) => {
      if (c.bucket === 'fail') ui.failedSeen.add(failedKey(p, c.name));
      const id = checkId(c.name, ids);
      const name = esc(c.name);
      const link = c.url
        ? `<a class="text-cut" href="${esc(c.url)}" target="_blank" rel="noopener" title="${esc(L('check_link', { name: c.name }))}">${name}</a>`
        : `<span class="text-cut">${name}</span>`;
      const hasLog = c.bucket === 'fail' && c.log != null;
      const logBtn = hasLog ? `<button type="button" class="btn sm" id="pp-check-log-${id}" data-testid="pulls-check-log-open" data-pp-act="check-log" data-name="${name}" data-check-id="${id}" aria-controls="pp-log-${id}">${esc(L('check_log'))}</button>` : '';
      const rerun = c.bucket === 'fail' ? `<button type="button" class="btn sm" id="pp-check-rerun-${id}" data-testid="pulls-check-rerun" data-pp-act="check-rerun" data-name="${name}"${off}>${esc(L('check_rerun'))}</button>` : '';
      const fix = fixable && (c.bucket === 'fail' || (c.bucket === 'pending' && ui.failedSeen.has(failedKey(p, c.name))))
        ? `<button type="button" class="btn sm pulls-acc" id="pp-check-fix-run-${id}" data-testid="pulls-check-fix-run" data-pp-act="check-fix-run" data-name="${name}" title="${esc(L('check_fix_title'))}"${off}>${esc(L('check_fix_run'))}</button>` : '';
      const log = hasLog ? `<pre class="pulls-check-log" id="pp-log-${id}" data-testid="pulls-check-log" data-name="${name}" tabindex="-1" aria-label="${esc(L('check_log_label', { name: c.name }))}">${esc(c.log)}</pre>` : '';
      const error = ui.checkError[c.name] ? `<p class="pulls-error" role="alert">${esc(ui.checkError[c.name])}</p>` : '';
      return `<div class="pulls-check"><div class="pulls-row" data-testid="pulls-check-row" data-name="${name}" data-bucket="${esc(c.bucket)}">${pill(BUCKET_TONE[c.bucket] || 'idle', L(`bucket.${c.bucket}`))}${link}<span class="muted small pulls-push">${esc(duration(c.durationSec))}</span>${logBtn}${rerun}${fix}</div>${log}${error}</div>`;
    };
    return `<div class="pulls-tab-body"><div class="pulls-rows">${d.checks.map(check).join('')}</div></div>`;
  }

  function tabBodyHtml(p, d) {
    if (ui.tab === 'requests') {
      // #228: the threads are drawn whole above; the reviews asking for changes keep their request card
      const asks = requestsOf(d).filter((q) => !d.threads.some((x) => x.id === q.id));
      const r = d.fixRounds;
      return `<div class="pulls-tab-body">${threadsHtml(d)}${asks.map(requestCardHtml).join('')}</div>
        <div class="pulls-pane-foot"><span class="muted small">${esc(L('rounds', { used: r.used, max: r.max, tokens: fmtK(r.tokens) }))}</span></div>`;
    }
    if (ui.tab === 'files') return filesTabHtml(d);
    if (ui.tab === 'checks') return checksTabHtml(p, d);
    if (ui.tab === 'commits') return commitsTabHtml(d);
    return `<div class="pulls-tab-body">${rowsHtml(d.run?.gates || [], (g) => `${pill(gateTone(g.status), L(`tag.${g.status}`))}<span>${esc(g.name)}</span><span class="muted small pulls-push">${esc(g.by)}</span>`)}</div>`;
  }

  // #227: "All changes" / "Since my review" over the Files changed and Commits tabs; disabled when the owner never
  // reviewed the PR (sinceReview null)
  function sinceHtml(d) {
    const none = !d.sinceReview;
    const on = sinceOn(d);
    const btn = (v) => `<button type="button" class="${on === v ? 'active' : ''}" aria-pressed="${on === v}" data-pp-act="since" data-value="${v}"${v ? ` data-testid="pull-since-review"${none ? ` disabled title="${esc(L('since_none'))}"` : ''}` : ''}>${esc(L(v ? 'since_review' : 'all_changes'))}</button>`;
    return `<div class="seg sm" role="group" aria-label="${esc(L('show_label'))}">${btn(false)}${btn(true)}</div>`;
  }
  const sinceOn = (d) => ui.since && !!d.sinceReview;

  // #227: the chosen commit once its changes are read (null while loading or after a failed read)
  const chosenCommit = () => (ui.commit && !ui.commit.error && !ui.commit.loading ? ui.commit : null);
  // #227: a file's diff already at hand: the chosen commit's, the detail's, or the one read alone (a large file)
  function knownDiff(d, path) {
    const commit = chosenCommit();
    return commit ? commit.diffs?.[path] : d.diffs[path] || ui.fileDiffs[path];
  }

  // #227: the open file's diff, or why it is not shown
  function openDiffHtml(d) {
    const path = ui.openFile;
    if (!path) return '';
    const diff = knownDiff(d, path);
    if (diff) return window.PullsDiff.fileHtml(diff, null, path);
    if (ui.fileLoading === path) return `<p class="muted small pulls-loading" data-testid="pull-diff-loading">${esc(L('diff_loading'))}</p>`;
    if (ui.fileError) return `<p class="pulls-error" role="alert" data-testid="pull-diff-error">${esc(L('diff_error', { error: ui.fileError }))}</p>`;
    return `<p class="muted small">${esc(L('diff_none'))}</p>`;
  }

  // #227: the Files changed tab: the PR's files (or the chosen commit's), each with its status, +/- and the owner's
  // viewed mark; a file opens its diff below the list
  function filesTabHtml(d) {
    if (ui.commit?.loading) return `<div class="pulls-tab-body"><p class="muted small pulls-loading">${esc(L('diff_loading'))}</p></div>`;
    const commit = ui.commit && !ui.commit.error ? ui.commit : null;
    const all = commit ? commit.files || [] : d.files;
    const files = !commit && sinceOn(d) ? all.filter((f) => d.sinceReview.files.includes(f.path)) : all;
    const band = ui.commit
      ? `<div class="pulls-btns"><span class="small">${esc(L('commit_only', { sha: ui.commit.sha }))}</span><button type="button" class="link-btn small" data-pp-act="commit_clear">${esc(L('commit_clear'))}</button></div>${ui.commit.error ? `<p class="pulls-error" role="alert">${esc(L('diff_error', { error: ui.commit.error }))}</p>` : ''}`
      : d.changesError ? `<p class="pulls-error" role="alert" data-testid="pull-files-error">${esc(L('changes_error', { error: d.changesError }))}</p>` : '';
    const row = (f) => {
      const viewed = !!f.viewed;
      const open = ui.openFile === f.path;
      return `<div class="pulls-row pulls-file-row${open ? ' on' : ''}${viewed ? ' seen' : ''}" data-testid="pull-file" data-pp-act="file" data-path="${esc(f.path)}" data-status="${esc(f.status)}" data-additions="${esc(f.additions ?? 0)}" data-deletions="${esc(f.deletions ?? 0)}" data-viewed="${viewed}">
        <span class="pulls-kind pulls-kind-${kind(f.status)}">${kind(f.status)}</span><button type="button" class="link-btn mono text-cut" data-pp-act="file" data-path="${esc(f.path)}" aria-expanded="${open}" title="${esc(f.path)}">${esc(f.path)}</button>${f.fixRound ? pill('run', L('round_n', { round: f.fixRound })) : ''}
        <span class="small pulls-push">${lines(f)}</span><input type="checkbox" data-testid="pull-file-viewed" data-pp-act="viewed" data-path="${esc(f.path)}" data-value="${!viewed}" data-viewed="${viewed}" aria-label="${esc(L('viewed_label', { path: f.path }))}" title="${esc(L('viewed'))}"${viewed ? ' checked' : ''}></div>`;
    };
    return `<div class="pulls-tab-body">${sinceHtml(d)}${band}${files.length ? `<div class="pulls-rows">${files.map(row).join('')}</div>` : `<p class="muted small">${esc(L('tab_empty'))}</p>`}${openDiffHtml(d)}<div><button type="button" class="btn sm" data-pp-act="review">${esc(L('review_files'))}</button></div></div>`;
  }

  // #227: the Commits tab: each commit with its message, author, age and CI; a commit shows only its changes
  function commitsTabHtml(d) {
    const commits = sinceOn(d) ? d.commits.filter((c) => d.sinceReview.commits.includes(c.sha)) : d.commits;
    const row = (c) => `<div class="pulls-row pulls-commit-row" data-testid="pull-commit" data-pp-act="commit" data-sha="${esc(c.sha)}" data-author="${esc(c.author)}" data-ci="${esc(c.ci)}">
      <button type="button" class="link-btn text-cut" data-pp-act="commit" data-sha="${esc(c.sha)}" title="${esc(c.message)}">${esc(c.message)}</button><span class="muted small pulls-push">${esc(c.author)}</span><span class="muted small">${esc(age(c.at))}</span>${pill(CI_TONE[c.ci] || 'idle', L(`ci.${c.ci}`))}<span class="mono small">${esc(c.sha)}</span></div>`;
    return `<div class="pulls-tab-body">${sinceHtml(d)}${commits.length ? `<div class="pulls-rows">${commits.map(row).join('')}</div>` : `<p class="muted small">${esc(L('tab_empty'))}</p>`}</div>`;
  }

  function tabCount(p, d, tab) {
    if (tab === 'requests') return requestsOf(d).length;
    if (tab === 'files') return d.files.length || p.changedFiles || 0;
    // #229: the channel's checks once read (the list's CI line before)
    if (tab === 'checks') return d.checks.length ? `${d.checks.filter((c) => c.bucket === 'pass').length}/${d.checks.length}` : `${p.ci.passed}/${p.ci.total}`;
    if (tab === 'gates') return d.run?.gates.length || 0;
    return d.commits.length;
  }

  function nowHtml(p, d) {
    const fixed = requestsOf(d).filter((r) => r.answer).length;
    if (!fixed || p.ci.status !== 'running' && !d.timeline.some((e) => e.kind === 'checks' && e.status === 'running')) return '';
    const last = [...d.timeline].reverse().find((e) => e.kind === 'checks') || {};
    return `<div class="pulls-band pulls-band-wait">${pill('wait', L('now'))}<div><b>${esc(L('now_fixed', { count: fixed, done: last.passed ?? 0, total: last.total ?? 0 }))}</b><div class="pulls-band-hint">${esc(L('now_fixed_hint'))}</div></div></div>`;
  }

  function detailsHtml() {
    const p = selected();
    const d = detailOf(p);
    const tabs = TABS.map((tab) => `<button type="button" role="tab" id="pp-tab-${tab}" class="pulls-tab${ui.tab === tab ? ' on' : ''}" aria-selected="${ui.tab === tab}" data-pp-act="tab" data-value="${tab}">${esc(L(`tab.${tab}`))} <span class="badge">${esc(tabCount(p, d, tab))}</span></button>`).join('');
    const run = d.run ? pill('run', L('run_workflow', { id: d.run.id, workflow: d.run.workflow || '—' })) : '';
    const head = `<button type="button" class="link-btn pulls-back" data-pp-act="inbox">← ${esc(L('back_list'))}</button>
      <div class="pulls-detail-head" data-testid="pull-detail-head">
        <div class="pulls-detail-title"><h2>${esc(p.title)} <span class="muted">${esc(num(p.number))}</span></h2><div class="pulls-btns">${p.state ? pill(p.state === 'open' ? 'ok' : 'idle', L(`pr_state.${p.state}`)) : ''}${run}${p.head ? `<span class="mono muted small">${esc(p.head)} → ${esc(p.base)}</span>` : ''}</div>${aboutHtml(d)}</div>
        <div class="pulls-btns">${githubLink(p, 'pull-detail-github')}${d.run ? `<button type="button" class="btn sm" data-testid="pull-detail-open-run" data-pp-act="open-run" data-run="${esc(d.run.id)}">${esc(L('open_run'))}</button>` : ''}${window.PullsActions.html(p)}</div>
      </div>`;
    // #226: a PR the platform cannot read says why (no run panel, no timeline); the read under way says so
    if (ui.detailError) return `${head}<p class="pulls-error" role="alert" data-testid="pull-detail-error">${esc(L('detail_error', { error: ui.detailError }))}</p>`;
    if (ui.detailLoading || !ui.detail || ui.detailFor !== p.url) return `${head}<p class="muted pulls-loading" data-testid="pull-detail-loading">${esc(L('detail_loading'))}</p>`;
    return `${head}${nowHtml(p, d)}
      <div class="pulls-detail">
        <section class="pulls-story-col" aria-label="${esc(L('story_label'))}"><span class="pulls-label">${esc(L('story_label'))}</span>${storyHtml(p, d)}</section>
        <div class="pulls-side">${runPanelHtml(d)}${window.PullsCraftorioReview.html(p)}<section class="pulls-inspector"><div class="pulls-tabs" role="tablist">${tabs}</div>${tabBodyHtml(p, d)}</section></div>
      </div>`;
  }

  // ---- Review -----------------------------------------------------------------------------------------

  // #228: the review draft: its count, each comment (where, to whom, its text, Remove), the review's kind and summary,
  // the refusal of the last send (role alert: the draft is kept), Send to the agents (a run's PR) and Publish on GitHub
  function draftHtml(d) {
    const comments = d.reviewDraft.comments;
    const off = ui.busy ? ' disabled' : '';
    const list = comments.length ? comments.map((c) => `<div class="pulls-note" data-testid="pr-draft-comment" data-path="${esc(c.path)}" data-line="${esc(c.line ?? '')}" data-to="${esc(c.to)}"><div class="pulls-note-head"><span class="mono muted small text-cut" title="${esc(c.path)}:${esc(c.line ?? '')}">${esc(base(c.path))}:${esc(c.line ?? '')}</span>${pill(c.to === 'agent' ? 'run' : 'idle', L(`draft_to.${c.to}`))}<button type="button" class="link-btn pulls-push" data-pp-act="draft-remove" data-value="${esc(c.id)}" aria-label="${esc(L('draft_remove', { line: c.line ?? '' }))}" title="${esc(L('draft_remove', { line: c.line ?? '' }))}"${off}>${window.Icons.icon('close')}</button></div><span class="text-prose">${esc(c.body)}</span></div>`).join('')
      : `<p class="muted small">${esc(L('draft_empty'))}</p>`;
    const fixed = requestsOf(d).filter((r) => r.answer).length;
    // #317: the verdicts the signed-in account may give (pulls-review-as.js); #230: no request changes on GitLab
    const kinds = window.PullsReviewAs.kindsHtml(selected(), d, { L, kind: ui.reviewKind, noChanges: platform()?.requestsChanges === false });
    ui.reviewKind = kinds.kind;
    const error = window.PullsReviewAs.errorHtml(ui.reviewError, ui.reviewDetails, L);
    const agents = d.run ? `<button type="button" class="btn sm pulls-acc" data-testid="pr-send-agents" data-pp-act="send-agents"${off}>${esc(L(ui.busy ? 'sending' : 'send_agents', { round: d.fixRounds.used + 1, max: d.fixRounds.max }))}</button>` : '';
    return `<aside class="pulls-draft" data-testid="pr-review-draft" aria-label="${esc(L('draft_title'))}">
          <div class="pulls-draft-head"><b>${esc(L('draft_title'))} <span class="badge" data-testid="pr-draft-count">${comments.length}</span></b><span class="muted small">${esc(L('draft_hint'))}</span></div>
          <div class="pulls-draft-body">${list}${fixed ? `<div class="pulls-fixed">${esc(L('fixed_threads', { count: fixed }))} <button type="button" class="link-btn" data-pp-act="details">${esc(L('see_resolve'))}</button></div>` : ''}</div>
          <div class="pulls-draft-foot">
            <fieldset class="pulls-kinds"><legend class="pulls-label">${esc(L('review_kind_label'))}</legend>${kinds.html}</fieldset>
            <label class="pulls-sr" for="pulls-pp-review-body">${esc(L('review_body_label'))}</label><textarea id="pulls-pp-review-body" rows="2" data-pp-review-body placeholder="${esc(L('review_body_label'))}">${esc(ui.reviewBody)}</textarea>
            ${error}
            <div class="pulls-btns">${agents}<button type="button" class="btn sm primary" data-testid="pr-publish" data-pp-act="publish"${off}>${esc(L(ui.busy ? 'sending' : 'publish_github'))}</button></div>
          </div>
        </aside>`;
  }

  function reviewHtml() {
    const p = selected();
    const d = detailOf(p);
    const back = `<button type="button" class="link-btn pulls-back" data-pp-act="details">← ${esc(L('back_details', { number: p.number }))}</button>`;
    if (ui.detailError) return `${back}<p class="pulls-error" role="alert" data-testid="pull-detail-error">${esc(L('detail_error', { error: ui.detailError }))}</p>`;
    if (ui.detailLoading || !ui.detail || ui.detailFor !== p.url) return `${back}<p class="muted pulls-loading" data-testid="pull-detail-loading">${esc(L('detail_loading'))}</p>`;
    const path = d.files.some((f) => f.path === ui.file) ? ui.file : (d.files.find((f) => d.diffs[f.path]) || d.files[0])?.path;
    // "since my review" filters only when the platform says what changed since (#227: null when the owner never reviewed)
    const since = d.sinceReview || { commits: [], files: [] };
    const filtered = ui.since && since.files.length;
    const files = d.files.filter((f) => !filtered || since.files.includes(f.path) || f.viewed).map((f) => `<button type="button" class="pulls-file mono${f.path === path ? ' on' : ''}${f.viewed ? ' seen' : ''}" data-testid="pr-review-file" data-path="${esc(f.path)}" data-pp-act="review-file" data-value="${esc(f.path)}" aria-pressed="${f.path === path}"><span class="pulls-kind pulls-kind-${kind(f.status)}">${kind(f.status)}</span><span class="text-cut" title="${esc(f.path)}">${esc(base(f.path))}</span>${f.fixRound ? pill('run', L('round_n', { round: f.fixRound })) : f.viewed ? `<span class="small">✓ ${esc(L('viewed'))}</span>` : lines(f)}</button>`).join('');
    // #227: a large file's diff, once read alone (pulls:files with its path), shows here too
    const diff = path ? d.diffs[path] || ui.fileDiffs[path] : null;
    const drafted = new Set(d.reviewDraft.comments.filter((c) => c.path === path).map((c) => c.line));
    const code = diff
      ? `<div class="pulls-code-head"><span class="mono small text-cut" title="${esc(path)}">${esc(path)}</span>${diff.commit ? `<span class="muted small">${esc(L('commit_by', { sha: diff.commit }))}</span>` : ''}</div>${window.PullsDiff.reviewHtml(diff, path, drafted, { L, composer: ui.composer, platform: ui.platform, busy: ui.busy })}`
      : `<p class="muted">${esc(L('review_empty'))}</p>`;
    return `${back}
      <div class="pulls-pp-head"><div><h2>${esc(L('review_title'))}</h2><p class="muted small">${esc(L('review_summary', { files: d.files.length, seen: d.files.filter((f) => f.viewed).length, commits: since.commits.length }))}</p></div></div>
      <div class="pulls-review">
        <aside class="pulls-files"><span class="pulls-label">${esc(L('files_label'))}</span>${files}</aside>
        <section class="pulls-code">${code}</section>
        ${draftHtml(d)}
      </div>`;
  }

  // ---- drawing and clicks -----------------------------------------------------------------------------

  // the head's right side, on the tabs' row: the inbox's filters, the review's "since my review"
  function toolsHtml() {
    if (ui.screen === 'review') {
      const since = [false, true].map((v) => `<button type="button" class="${ui.since === v ? 'active' : ''}" aria-pressed="${ui.since === v}" data-pp-act="since" data-value="${v}">${esc(L(v ? 'since_review' : 'all_changes'))}</button>`).join('');
      return `<div class="seg" role="group" aria-label="${esc(L('show_label'))}">${since}</div>`;
    }
    if (ui.screen !== 'inbox') return '';
    return filtersHtml();
  }

  /** @type {HTMLElement | null} */
  let toolsBox = null;
  /** @type {HTMLElement | null} */
  let previewBox = null;
  // the tools' last markup: unchanged, they are not redrawn (the search input keeps its focus and caret)
  let toolsDrawn = '';
  /** @type {ReturnType<typeof setTimeout> | null} */
  let searchTimer = null;

  function draw(box) {
    // #231: a PR's Details or Review whose PR left the list (read again): back on the inbox
    if (!selected()) ui.screen = 'inbox';
    box.dataset.screen = ui.screen;
    box.innerHTML = ui.screen === 'details' ? detailsHtml() : ui.screen === 'review' ? reviewHtml() : inboxHtml();
    if (!toolsBox) return;
    const html = toolsHtml();
    if (html !== toolsDrawn) { toolsBox.innerHTML = html; toolsDrawn = html; }
  }

  // #225: reads the list from pulls:list (the state, the filters; `more`: the next page after the current one); the
  // latest read wins (seq), an error (the platform's rate limit) is kept and said, never an empty list
  async function load({ more = false } = {}) {
    const projectId = window.CurrentProject?.get() || null;
    const mine = ++ui.seq;
    ui.projectId = projectId;
    ui.loading = true;
    ui.moreError = null;
    if (!more) { ui.pulls = []; ui.cursor = null; ui.error = null; }
    if (previewBox) draw(previewBox);
    let answer = null;
    let failed = null;
    try {
      answer = projectId ? await api.listPullRequests(projectId, ui.state, filtersParam(), more ? ui.cursor : null) : { projects: [] };
    } catch (e) { failed = errMsg(e); }
    if (mine !== ui.seq) return;
    const project = answer?.projects?.[0] || null;
    const page = (project?.pulls || []).map(pullOf);
    ui.loading = false;
    ui.loaded = true;
    if (more && (failed || project?.error)) {
      ui.moreError = failed || project?.error;
      if (previewBox) draw(previewBox);
      return;
    }
    keepPage(project, page, { more, failed, projectId });
    if (!more && ui.pendingUrl && !ui.error) { await openPending(); return; }
    if (previewBox) draw(previewBox);
  }

  // the page read by load(): its PRs (added after the current ones with `more`), counts, platform, cursor, the error and
  // the reason of an empty list (pulls:list's no_remote / no_cli; no_project without a project in the header)
  function keepPage(project, page, { more, failed, projectId }) {
    ui.error = failed || project?.error || null;
    ui.pulls = more ? [...ui.pulls, ...page.filter((p) => !ui.pulls.some((q) => q.number === p.number))] : page;
    ui.counts = project?.counts || ui.counts;
    ui.platform = project?.platform || ui.platform;
    ui.reason = projectId ? project?.reason || null : 'no_project';
    ui.cursor = project?.nextCursor || null;
  }

  // #231: the PR the run's card asked for: selected, its Details open. One outside the open list is searched by its
  // number among the merged then the closed ones (the inbox then shows that state and search); not found (another
  // page), it opens from its url alone, its state and branches unknown (not drawn)
  async function openPending() {
    const url = String(ui.pendingUrl);
    const number = Number(/(\d+)\/?$/.exec(url)?.[1]) || 0;
    ui.pendingUrl = null;
    let p = ui.pulls.find((x) => x.url === url);
    for (const state of p ? [] : ['merged', 'closed']) {
      const project = (await attempt(() => api.listPullRequests(projectOf(), state, { search: String(number) }, null))).projects?.[0];
      const found = project?.pulls?.find((x) => x.url === url);
      if (!found) continue;
      p = pullOf(found);
      Object.assign(ui, { state, search: String(number), filters: {}, pulls: [p], counts: project.counts || ui.counts, cursor: null });
      toolsDrawn = '';
      break;
    }
    if (!p) ui.pulls = [...ui.pulls, (p = pullOf({ number, url, title: num(number), state: null, next: { key: 'open' }, group: null, head: '', base: '' }))];
    Object.assign(ui, { selected: p.number, screen: 'inbox' });
    openPull('details');
    if (previewBox) draw(previewBox);
  }

  // #231: the screen with the PR of `url` selected, its Details open (the run's PR card); the Open list read first
  function open(url) {
    if (!url) return;
    Object.assign(ui, { pendingUrl: String(url), screen: 'inbox', state: 'open', filters: {}, search: '' });
    toolsDrawn = '';
    showView('pulls');
  }

  // #231: after a Merge / Close (pulls-actions.js), back on the inbox: the list and the menu's count read again (only:
  // the screen was just read)
  const pullAction = (el) => window.PullsActions.run(el, { platform: ui.platform, projectId: projectOf(), onDone: async () => { ui.screen = 'inbox'; await load(); window.PullsView.refreshCount(false); } });

  // #226: reads the PR's detail from pulls:detail (the header's project, the PR's url); the latest read wins (detailSeq),
  // the channel's { error } or a failed call is kept and said, never an empty detail
  async function loadDetail(p) {
    const projectId = window.CurrentProject?.get() || ui.projectId;
    const mine = ++ui.detailSeq;
    ui.detailFor = p.url;
    ui.detail = null;
    ui.detailError = null;
    ui.detailLoading = true;
    let answer = null;
    let failed = null;
    try {
      answer = await api.pullRequestDetail(projectId, p.url);
    } catch (e) { failed = errMsg(e); }
    if (mine !== ui.detailSeq) return;
    ui.detailLoading = false;
    ui.detailError = failed || answer?.error || null;
    ui.detail = ui.detailError ? null : answer || null;
    if (previewBox && ui.screen !== 'inbox') draw(previewBox);
  }

  // #227: pulls:files of the selected PR (a commit's changes, or one file's whole diff); the latest read wins (filesSeq)
  // → the answer, or { error } (a failed call too)
  async function readFiles(p, commit, path) {
    const projectId = window.CurrentProject?.get() || ui.projectId;
    const mine = ++ui.filesSeq;
    let answer;
    try {
      answer = path ? await api.pullRequestFiles(projectId, p.url, commit || null, path) : await api.pullRequestFiles(projectId, p.url, commit);
    } catch (e) { answer = { error: errMsg(e) }; }
    return mine === ui.filesSeq && ui.detailFor === p.url ? answer || { error: '' } : null;
  }

  // #227: a file absent from the detail's diffs (a large one) is read alone; with a commit chosen, at that commit
  // (kept in the commit's diffs)
  async function loadFileDiff(p, path) {
    const commit = chosenCommit();
    ui.fileLoading = path;
    ui.fileError = null;
    if (previewBox) draw(previewBox);
    const answer = await readFiles(p, commit?.sha || null, path);
    if (!answer) return;
    ui.fileLoading = null;
    if (answer.error != null) ui.fileError = answer.error;
    else if (answer.diffs?.[path]) {
      if (commit) commit.diffs = { ...commit.diffs, [path]: answer.diffs[path] };
      else ui.fileDiffs[path] = answer.diffs[path];
    }
    if (previewBox) draw(previewBox);
  }

  // #227: only the commit's changes, in the Files changed tab
  async function loadCommit(p, sha) {
    ui.commit = { sha, loading: true };
    ui.openFile = null;
    ui.tab = 'files';
    if (previewBox) draw(previewBox);
    const answer = await readFiles(p, sha, null);
    if (!answer) return;
    ui.commit = answer.error != null ? { sha, error: answer.error } : { sha, files: answer.files || [], diffs: answer.diffs || {} };
    if (previewBox) draw(previewBox);
  }

  // #227: the owner's viewed mark (pulls:viewed), drawn at once and kept by the engine
  async function markViewed(p, path, on) {
    const projectId = window.CurrentProject?.get() || ui.projectId;
    const lists = [ui.detail?.files, ui.commit?.files].filter(Array.isArray);
    const set = (v) => lists.forEach((l) => l.forEach((f) => { if (f.path === path) f.viewed = v; }));
    set(on);
    if (previewBox) draw(previewBox);
    try {
      const answer = await api.pullRequestFileViewed(projectId, p.url, path, on);
      if (answer?.error) throw new Error(answer.error);
    } catch (e) {
      set(!on);
      showToast(L('viewed_failed'), errMsg(e));
      if (previewBox) draw(previewBox);
    }
  }

  // #228: another PR: what was being written and the last refusals belong to the previous one
  function resetWrites() {
    Object.assign(ui, { file: null, composer: null, replies: {}, threadError: {}, reviewError: null, reviewDetails: null, reviewBody: '', reviewKind: 'comment', checkError: {} });
    ui.expanded.clear();
  }

  // #228: reads the PR's review draft (kept by the app: it survives closing the screen); a failed read keeps the
  // one shown, its error said in the draft
  async function loadDraft(p) {
    const r = await attempt(() => api.pullRequestDraft(projectOf(), p.url));
    if (Array.isArray(r.comments)) { ui.draft = { comments: r.comments }; ui.draftFor = p.url; }
    else ui.reviewError = r.error || null;
    if (previewBox && ui.screen !== 'inbox') draw(previewBox);
  }

  // #228: a thread's reply or (un)resolution through its channel; accepted, the thread changes at once in the detail
  // shown (no read again), refused, it says why under the thread
  async function threadAction(box, act, id, resolved) {
    const p = selected();
    const thread = (ui.detail?.threads || []).find((x) => x.id === id);
    if (!p || !thread || ui.busy) return;
    const body = String(ui.replies[id] || '').trim();
    if (act === 'thread-reply' && !body) return;
    ui.busy = true;
    draw(box);
    const r = await attempt(() => (act === 'thread-reply'
      ? api.replyPullRequestThread(projectOf(), p.url, id, body)
      : api.resolvePullRequestThread(projectOf(), p.url, id, resolved)));
    ui.busy = false;
    if (r.ok) {
      delete ui.threadError[id];
      if (act === 'thread-reply') {
        thread.comments = [...thread.comments, { id: `reply-${Date.now()}`, author: L('thread_you'), body, at: new Date().toISOString(), agent: null }];
        ui.replies[id] = '';
      } else {
        thread.resolved = resolved;
        ui.expanded.delete(id);
      }
    } else ui.threadError[id] = r.error || L('error', { error: '' });
    draw(box);
  }

  // #229: a failed check's Rerun (pulls:rerunCheck: the statuses repainted from its answer) or "Open a fix run"
  // (pulls:fixRun: the run started opens in the Run screen); a refusal is said under the check, its status kept
  async function checkAction(box, act, name) {
    const p = selected();
    if (!p || !name || ui.busy) return;
    ui.busy = true;
    delete ui.checkError[name];
    draw(box);
    const r = await attempt(() => (act === 'check-rerun'
      ? api.rerunPullRequestCheck(projectOf(), p.url, name)
      : api.startPullRequestFixRun(projectOf(), p.url, name)));
    ui.busy = false;
    if (act === 'check-fix-run' && r.runId) { draw(box); window.showRun(r.runId, { running: true }); return; }
    if (act === 'check-rerun' && r.ok) {
      if (Array.isArray(r.checks) && ui.detail && ui.detailFor === p.url) ui.detail.checks = r.checks;
    } else if (ui.detailFor === p.url) ui.checkError[name] = r.error || L('error', { error: '' });
    draw(box);
  }

  // #229: the checks' clicks → true when `act` was one of them (the log is open: Log focuses it, into view)
  function checkClick(box, el, act) {
    if (act === 'check-rerun' || act === 'check-fix-run') checkAction(box, act, el.dataset.name);
    else if (act === 'check-log') /** @type {HTMLElement | null} */ (box.querySelector?.(`#pp-log-${el.dataset.checkId || checkId(el.dataset.name || '', new Map())}`))?.focus?.();
    else return false;
    return true;
  }

  // #228: the composer's comment → the draft (pulls:draftAdd)
  async function addComment(box) {
    const p = selected();
    const c = ui.composer;
    if (!p || !c || ui.busy) return;
    ui.busy = true;
    draw(box);
    const r = await attempt(() => api.addPullRequestDraftComment(projectOf(), p.url, { path: c.path, line: c.line, body: c.body, to: c.to }));
    ui.busy = false;
    if (Array.isArray(r.comments)) { ui.draft = { comments: r.comments }; ui.draftFor = p.url; ui.composer = null; }
    else c.error = r.error || null;
    draw(box);
  }

  // #228: the draft sent: published on GitHub as one review of the chosen kind, or to the agents as a fix round; the
  // draft is read again after (what was sent left it); a refusal is said in the draft, which keeps its comments
  async function sendDraft(box, act) {
    const p = selected();
    if (!p || ui.busy) return;
    ui.busy = true;
    ui.reviewError = ui.reviewDetails = null;
    draw(box);
    const r = await attempt(() => (act === 'publish'
      ? api.submitPullRequestReview(projectOf(), p.url, ui.reviewKind, ui.reviewBody)
      : api.sendPullRequestDraftToAgents(projectOf(), p.url)));
    ui.busy = false;
    // nothing was posted (no GitHub comment, no summary, a plain comment): said in the draft, never "published"
    if (act === 'publish' && r.ok && r.nothing) {
      ui.reviewError = L('nothing_to_publish');
      draw(box);
      return;
    }
    if (act === 'publish' ? r.ok : r.queued) {
      if (act === 'publish') { ui.reviewBody = ''; showToast(L('publish_github'), L('published')); }
      else showToast(L('draft_title'), L('sent_agents', { round: r.round ?? '' }));
      await loadDraft(p);
      return;
    }
    Object.assign(ui, { reviewError: window.PullsReviewAs.refusalText(r, L) || L('error', { error: '' }), reviewDetails: r.details || null });
    draw(box);
  }

  // the list's end in sight: the next page
  function onScroll(e) {
    const list = e.target;
    if (!ui.cursor || ui.loading || !list?.classList?.contains('pulls-list')) return;
    if (list.scrollTop + list.clientHeight >= list.scrollHeight - 80) load({ more: true });
  }

  // #228: a draft comment removed (pulls:draftRemove)
  function removeDraftComment(box, id) {
    const p = selected();
    if (!p) return;
    attempt(() => api.removePullRequestDraftComment(projectOf(), p.url, id)).then((r) => {
      if (Array.isArray(r.comments)) { ui.draft = { comments: r.comments }; ui.draftFor = p.url; } else ui.reviewError = r.error || null;
      draw(box);
    });
  }

  // #228: the threads', the composer's and the draft's clicks → true when `act` was one of them
  function writeClick(box, el, act, value) {
    if (act === 'thread-reply' || act === 'thread-resolve') threadAction(box, act, el.dataset.thread, value !== 'false');
    else if (act === 'composer-add') addComment(box);
    else if (act === 'publish' || act === 'send-agents') sendDraft(box, act);
    else if (act === 'draft-remove') removeDraftComment(box, value);
    else if (act === 'line-comment') {
      const row = el.closest('[data-testid="pr-diff-line"]');
      ui.composer = { path: row?.dataset.path || '', line: Number(el.dataset.line), to: 'agent', body: '' };
      draw(box);
      /** @type {HTMLTextAreaElement | null} */ (box.querySelector('[data-pp-composer]'))?.focus({ preventScroll: true });
    } else {
      if (act === 'composer-to' && ui.composer) ui.composer.to = value && value === ui.platform ? value : 'agent';
      else if (act === 'composer-cancel') ui.composer = null;
      else if (act === 'thread-toggle') { const id = el.dataset.thread; if (ui.expanded.has(id)) ui.expanded.delete(id); else ui.expanded.add(id); }
      // the review's file list has its own act (#227's Files changed rows are 'file', onFilesClick); a file
      // absent from the detail's diffs (a large one) is read alone, like in Files changed
      else if (act === 'review-file') {
        ui.file = value;
        ui.composer = null;
        const p = selected();
        const d = p && detailOf(p);
        if (d && value && !d.diffs[value] && !ui.fileDiffs[value] && !chosenCommit()) { loadFileDiff(p, value); return true; }
      }
      else return false;
      draw(box);
    }
    return true;
  }

  function onClick(box, e) {
    const el = e.target.closest('[data-pp-act]');
    if (!el || el.disabled) return;
    const { ppAct: act, value } = el.dataset;
    if (act === 'more') { load({ more: true }); return; }
    if (act === 'pull-action') { pullAction(el); return; }
    if (act === 'open-run') { window.showRun(el.dataset.run); return; }
    if (checkClick(box, el, act) || writeClick(box, el, act, value)) return;
    if (act === 'state' || act === 'filter') {
      if (act === 'state') ui.state = value;
      else ui.filters[el.dataset.filter] = value || '';
      load();
      return;
    }
    if (act === 'select') ui.selected = Number(el.dataset.number);
    else if (act === 'details' || act === 'review') openPull(act);
    else if (act === 'inbox') ui.screen = act;
    else if (act === 'tab') ui.tab = value;
    else if (act === 'since') { ui.since = value === 'true'; if (leaveCommit()) return; }
    else if (act === 'file' || act === 'commit' || act === 'viewed' || act === 'commit_clear') { onFilesClick(el, act); return; }
    draw(box);
  }

  // the selected PR's Details or Review screen
  function openPull(act) {
    const p = selected();
    if (act === 'details') {
      // #226: from the list, the selected PR's detail is read again (back from the review keeps the one read)
      if (p && (ui.screen === 'inbox' || ui.detailFor !== p.url)) {
        // #227: a new detail forgets the open file, the files read alone and the chosen commit
        Object.assign(ui, { openFile: null, fileDiffs: {}, fileLoading: null, fileError: null, commit: null });
        resetWrites();
        loadDetail(p);
        loadDraft(p);
      }
      ui.screen = 'details';
      ui.tab = 'requests';
      return;
    }
    // #228: the review needs the PR's files (its detail) and its draft, read again on each opening
    if (p && ui.detailFor !== p.url) { resetWrites(); loadDetail(p); }
    if (p) loadDraft(p);
    ui.screen = 'review';
  }

  // #227: back to all the PR's changes; an open file whose diff was read only at the chosen commit (a large one) is
  // read again for the whole PR → true when that read draws the screen
  function leaveCommit() {
    if (!ui.commit) return false;
    ui.commit = null;
    const p = selected();
    if (!p || !ui.openFile || knownDiff(detailOf(p), ui.openFile)) return false;
    loadFileDiff(p, ui.openFile);
    return true;
  }

  // #227: the Files changed and Commits tabs' clicks
  function onFilesClick(el, act) {
    const p = selected();
    if (!p) return;
    const path = el.dataset.path;
    if (act === 'viewed') { markViewed(p, path, el.dataset.value === 'true'); return; }
    if (act === 'commit') { loadCommit(p, el.dataset.sha); return; }
    if (act === 'commit_clear' && leaveCommit()) return;
    if (act === 'file') {
      ui.openFile = ui.openFile === path ? null : path;
      ui.fileError = null;
      const d = detailOf(p);
      if (ui.openFile && !knownDiff(d, path)) { loadFileDiff(p, path); return; }
    }
    if (previewBox) draw(previewBox);
  }

  // #225: the text search, read again once the typing pauses
  function onSearch(e) {
    if (!e.target?.dataset || !('ppSearch' in e.target.dataset)) return;
    const value = String(e.target.value || '').slice(0, 200);
    if (value === ui.search) return;
    ui.search = value;
    toolsDrawn = toolsHtml();
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { searchTimer = null; load(); }, SEARCH_WAIT);
  }

  function onInput(e) {
    if (e.target?.dataset && 'ppSearch' in e.target.dataset) return;
    // #228: what is being written is kept across redraws (a reply, the comment, the review's summary and kind)
    if (e.target.dataset?.ppReply) ui.replies[e.target.dataset.ppReply] = e.target.value;
    else if (e.target.matches?.('[data-pp-composer]') && ui.composer) ui.composer.body = e.target.value;
    else if (e.target.matches?.('[data-pp-review-body]')) ui.reviewBody = e.target.value;
    else if (e.target.matches?.('[data-pp-kind]') && e.target.checked) ui.reviewKind = e.target.value;
  }

  // draws the screen into the box pulls.js gives, and its filters into the head's `tools` slot (listeners bound once)
  // → whether it started reading the list (false: drawn from what was read before)
  /** @param {HTMLElement | null} box @param {HTMLElement | null} [tools] */
  function render(box, tools = null) {
    if (!box) return true;
    if (!box.dataset.ppBound) {
      box.dataset.ppBound = '1';
      box.addEventListener('click', (e) => onClick(box, e));
      box.addEventListener('change', onInput);
      box.addEventListener('input', onInput);
      // scroll does not bubble: caught on the way down, for the list's "more on scroll"
      box.addEventListener('scroll', onScroll, true);
    }
    previewBox = box;
    // a new tools box, or an empty one: drawn again
    if (tools !== toolsBox || !tools?.innerHTML) toolsDrawn = '';
    toolsBox = tools;
    if (tools && !tools.dataset.ppBound) {
      tools.dataset.ppBound = '1';
      tools.addEventListener('click', (e) => onClick(box, e));
      tools.addEventListener('input', onSearch);
    }
    // the first opening, another project in the header, or a PR to open (#231): read the list
    const projectId = window.CurrentProject?.get() || null;
    if (ui.pendingUrl || (!ui.loaded && !ui.loading) || projectId !== ui.projectId) { ui.selected = 0; load(); return true; }
    draw(box);
    return ui.loading;
  }

  // #231: the list read again (pulls.js's timer and Refresh), the selection kept
  function reload() {
    if (previewBox && ui.screen === 'inbox') load();
  }

  window.PullsPreview = { open, reload, render };
})();
