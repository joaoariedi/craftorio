// Documents screen (#647, #671, #650, views/docs/docs.js): the item's SDLC steps with their documents
// and the markup of the list area: the Items rows (their stage chain, the pill of their latest
// document, their actions, #671 mock-1; #12 the link to the issue their documents name in `issue:`
// instead of "Create epic", no "Write the plan" once its issues are all closed, and a Done badge, the row
// last, once the plan is built and the test passed or its epic is closed: the item's issueState/epicState
// docs:list reads from the Backlog's synced issues) and the Intents tab (#650, spec R16: every
// docs/work/<item>/intent.md with its status and its link back to the maintain.md that opened it).
// #182 a row shows the item's title, else its name without the date of its folder (YYYY-MM-DD-<name>),
// and that date in the interface language (docs-item-date); sortHtml/bindSort: the Items' order (docs-sort).
// #308 missingRepoHtml: the notice shown instead of the rows when the manifest's documents repository is not added.
// #319 the rows became cards (cardHtml, frozen mockup documentos-proposta@2026-12-06): the title, a summary, the
// date (an undated folder's: docs:list's `created`, its oldest document's day), a badge in words, the five-stage track (trackHtml; each written document opens from its stage's name,
// once), a detail line and the actions of DocModel.itemState; filtersHtml (with their counts) and legendHtml.
// #859 a paused writing run's card stays listed (All and the Paused filter), its badge idle like a stopped one.
// Markup only, from the values docs.js passes; the clicks are docs.js's (data-docs-*). Uses app.js
// globals (esc, t), DocsPanels.openLabel, DocModel.ACCEPTED and DocModel.issueRef, and window.Platforms
// (parseRepoUrl, projectPlatform, findPlatform) for the issue links. Browser: window.DocsList.
(() => {
  // #671 the SDLC steps of an item (living-doc.jpg), each with its document; the intent and the spec are written here.
  // #352 one vocabulary across the Documents screens: each step is named like the list card's track (TRACK,
  // docs.stage_*), so editing intent.md highlights Intent; the shipping step is deploy.md, Maintain comes after it
  const SDLC = [
    { name: () => t('docs.read_stages_intent'), doc: 'intent', file: 'intent.md' },
    { name: () => t('docs.stage_spec'), doc: 'spec', file: 'spec.md' },
    { name: () => t('docs.read_stages_plan'), doc: 'plan', file: 'plan.md' },
    { name: () => t('docs.read_stages_build'), doc: null, file: 'test.md' },
    { name: () => t('docs.read_stages_shipped'), doc: null, file: 'deploy.md' },
    // #650 maintain.md: the Monitor's and the Night watch's incidents, read here (no writer, no gate)
    { name: () => t('docs.read_stages_maintain'), doc: 'maintain', file: 'maintain.md' },
  ];
  // an item's front matter `stage` (or its latest document) → its SDLC step
  const STAGE_STEP = { intent: 0, spec: 1, design: 1, plan: 2, build: 2, test: 3, deploy: 4, maintain: 5 };
  const stepOfDoc = (doc) => SDLC.findIndex((s) => s.doc === doc);
  const fileName = (path) => String(path || '').split('/').pop();
  // #264 the folder an item's documents really are in (`intents/<item>/` with #259's setting): a document's
  // path (the open one's), else the item's first document (docs:list), else the default docs/work/<item>/
  const itemFolder = (it, item, file) => (file || it?.docs?.[0]?.file || `docs/work/${item}/`).replace(/[^/]*$/, ''); // i18n-ignore
  const docFile = (doc) => SDLC[stepOfDoc(doc)]?.file || `${doc}.md`;
  // the status past the SDLC gate (DocModel.ACCEPTED), read when drawn: the module may load later
  const acceptedStatus = (doc) => window.DocModel?.ACCEPTED?.[doc];
  // #263 a document past its SDLC gate (a spec's `signed-off` spelling too): DocModel's one rule, read when called
  const isAcceptedStatus = (doc, status) => !!window.DocModel?.isAcceptedStatus?.(doc, status);
  // a spec's front matter writes its status `signed off` or `signed-off`
  const signedOff = (status) => isAcceptedStatus('spec', status);
  // #263 the run in progress that writes the item's `doc` (docs:list's runId/runDoc), else null
  const runOf = (it, doc) => (it?.runId && it.runDoc === doc ? it.runId : null);

  function statusLabel(status) {
    if (status === 'accepted') return t('docs.status_accepted');
    if (status === 'signed off') return t('docs.status_signed_off');
    if (status === 'draft') return t('docs.status_draft');
    return esc(status || '');
  }
  // #261 `cls` adds a class and the full status as the tooltip (the editor head cuts a long status)
  const statusBadge = (status, testid = '', cls = '') => `<span class="badge${status === 'draft' ? '' : ' docs-done'}${cls ? ` ${cls}` : ''}"${testid ? ` data-testid="${testid}"` : ''}${cls ? ` title="${statusLabel(status)}"` : ''}>${statusLabel(status)}</span>`;

  // #319 the documents an item's card opens: its documents and the one its write-doc run writes (with that run)
  const openableDocs = (it) => {
    const names = it.docs.map((d) => d.doc);
    if (it.runId && it.runDoc && !names.includes(it.runDoc)) names.push(it.runDoc);
    return names;
  };
  // #319 the document a card's action opens: the one its run writes, else its latest document
  const actionDoc = (it) => (it.runId && it.runDoc) || it.docs[it.docs.length - 1]?.doc || 'intent';

  // #12 the item's issue from its documents' `issue:` field (DocModel.issueRef), null without one
  const issueOf = (it) => (it.issue ? window.DocModel?.issueRef?.(it.issue) || null : null);
  // #12 a ref's page: its URL when the `issue:` gave one, owner/repo#N on the project's host (the default
  // platform's without one), #N in the project's repository
  function issueHref(ref, project) {
    if (ref.url) return ref.url;
    const P = window.Platforms;
    const repo = P?.parseRepoUrl?.(project?.repo);
    const path = ref.repo || repo?.path;
    if (!P || !path) return '';
    const platform = (repo && P.projectPlatform?.(project)) || P.platformOrDefault?.();
    return platform?.issueUrl?.(`https://${repo?.host || platform.host}/${path}`, ref.number) || '';
  }
  // #12 the row's link to its issue, "Epic owner/repo#628 · #629" for an epic's phase, opening the epic
  function issueLink(it, project) {
    const ref = issueOf(it);
    if (!ref) return '';
    const name = (r) => `${r.repo || ''}#${r.number}`;
    // "epic #628" alone: the epic is the item's own ref, named once
    const own = ref.epic && name(ref.epic) === name(ref) ? '' : ` · ${name(ref)}`;
    const label = ref.epic ? `${t('docs.item_epic', { ref: name(ref.epic) })}${own}` : t('docs.item_issue', { ref: name(ref) }); // i18n-ignore
    const href = ref.epic ? issueHref(ref.epic, project) : issueHref(ref, project);
    return `<a class="docs-item-issue small" data-testid="docs-item-issue-link"${href ? ` href="${esc(href)}" target="_blank" rel="noopener"` : ''} title="${esc(ref.text)}">${esc(label)}</a>`;
  }

  // #12 a built plan whose test passed, or a closed epic (docs:list's issueState/epicState): DocModel.isDone, the
  // same rule as the card's state
  const isDone = (it) => !!window.DocModel?.isDone?.(it);

  // ---- #319 the item cards (frozen mockup documentos-proposta@2026-12-06) -----------------------------------
  // the five stages of the track (DocModel.itemState's), each with its name and a status said in words too
  const TRACK = ['intent', 'spec', 'plan', 'roadmap'];
  const STATUS_WORD = { done: 'docs.legend_done', running: 'docs.legend_running', waiting: 'docs.legend_waiting', failed: 'docs.legend_failed', skipped: 'docs.legend_skipped', pending: 'docs.status_pending' };
  // the legend: every stage status but pending, in STATUS_WORD's order (one list, not a copy of the roadmap's states)
  const LEGEND = Object.keys(STATUS_WORD).filter((s) => s !== 'pending');
  const FILTERS = ['all', 'you', 'running', 'done', 'stopped', 'paused'];
  const GATE_ACTIONS = ['accept', 'back', 'back-to-edit', 'signoff'];
  const stateKey = (state) => String(state || '').replace(/-/g, '_');
  const number = (n) => Number(n).toLocaleString(uiLocale());

  // the badge's tone and its words, with the data the engine gave (a PR and its CI, a version…)
  function badgeHtml(it, s) {
    if (!s.state) return '';
    const tone = s.state === 'failed' ? 'fail' : ['stopped', 'paused'].includes(s.state) ? 'idle' : s.filter === 'done' ? 'done' : s.waitsForOwner ? 'you' : 'run';
    const part = (key, params) => ` · ${t(key, params)}`; // i18n-ignore
    let extra = '';
    if (s.state === 'spec-writing' && s.stages.intent.status === 'skipped') extra = part('docs.badge_started_at_spec');
    if (['plan-accepted', 'plan-on-roadmap'].includes(s.state)) extra = part('docs.badge_issues', { count: (it.issues || []).length });
    if (s.state === 'pr-waiting' && ['success', 'failure', 'pending'].includes(it.pr?.ci)) extra = part(`docs.badge_ci_${it.pr.ci}`);
    if (s.state === 'failed' && it.build?.error) extra = ` · ${esc(it.build.error)}`; // i18n-ignore
    const words = `${t(`docs.badge_${stateKey(s.state)}`, { number: it.pr?.number ?? '', version: it.release?.version ?? '' })}${extra}`;
    return `<span class="docs-badge ${tone}" data-testid="docs-item-badge" title="${esc(words)}">${words}</span>`;
  }

  // the detail line: what the state means, with the data the engine gave
  function detailText(it, s) {
    if (!s.state) {
      const latest = it.docs[it.docs.length - 1];
      return latest ? `${esc(fileName(latest.file) || docFile(latest.doc))} · ${statusLabel(latest.status).toLowerCase()}` : ''; // i18n-ignore
    }
    const key = `docs.detail_${stateKey(s.state)}`;
    if (s.state === 'spec-writing' && s.stages.intent.status === 'skipped') return t('docs.detail_spec_skipped_intent');
    if (s.state === 'spec-signoff' && it.mockups > 0) return `${t(key)} · ${t('docs.detail_mockups', { count: it.mockups })}`; // i18n-ignore
    if (['plan-accepted', 'plan-on-roadmap'].includes(s.state)) return t(key, { issues: (it.issues || []).map((i) => `#${i.number}`).join(', ') }); // i18n-ignore
    if (s.state === 'building' && it.build?.steps) return t('docs.detail_building_steps', { done: it.build.steps.done, total: it.build.steps.total });
    if (s.state === 'run-gate' && it.build?.gate?.question) return t('docs.detail_run_gate_question', { question: esc(it.build.gate.question) });
    if (s.state === 'failed' && it.build?.error) return t('docs.detail_failed_error', { error: esc(it.build.error) });
    if (s.state === 'on-main' && it.nextRelease) return t('docs.detail_on_main_next', { number: it.pr?.number ?? '', version: esc(it.nextRelease) });
    return t(key, { number: it.pr?.number ?? '', version: esc(it.release?.version ?? '') });
  }

  // a stage's sub-line in words, from its key and its data (`2/4` steps)
  function subText(st) {
    if (!st.key) return '';
    if (st.key === 'steps') {
      const [done, total] = String(st.sub || '').split('/');
      return t('docs.sub_steps', { done, total });
    }
    return t(`docs.sub_${st.key}`, { value: esc(st.sub ?? '') });
  }

  // the five-stage track: colour, the stage's name (a written document's opens it, one button per document) and its sub-line
  function trackHtml(it, stages) {
    const docs = openableDocs(it);
    const run = (doc) => (runOf(it, doc) ? ` data-run="${esc(it.runId)}"` : '');
    return `<ol class="docs-track" aria-label="${esc(t('docs.track'))}">${TRACK.map((k) => {
      const st = k === 'roadmap' ? { status: it.roadmap || isDone(it) || stages.build?.status === 'done' ? 'done' : stages.build?.status || 'pending' } : stages[k] || { status: 'pending' };
      const name = k === 'roadmap' ? t('docs.stage_roadmap') : SDLC[TRACK.indexOf(k)].name();
      const label = docs.includes(k)
        ? `<button type="button" class="docs-track-name" data-docs-open="${k}" data-item="${esc(it.item)}"${run(k)} aria-label="${esc(DocsPanels.openLabel(k))}" title="${esc(DocsPanels.openLabel(k))}">${name}</button>`
        : `<span class="docs-track-name">${name}</span>`;
      return `
          <li class="docs-track-stage ${st.status}" data-stage="${k}" data-status="${st.status}"><span class="docs-seg" aria-hidden="true"></span>${label}<span class="sr-only"> · ${t(STATUS_WORD[st.status] || STATUS_WORD.pending)}</span><span class="docs-track-sub">${subText(st)}</span></li>`;
    }).join('')}</ol>`;
  }

  // the state's actions, the primary first; a later phase's stays visible and disabled (Archive, a site never given)
  // #369 a card never runs a document's step (write the spec or the plan, create the issues, send for review): it
  // opens the document
  function actionsHtml(it, s) {
    const doc = actionDoc(it);
    return s.actions.map((id, i) => {
      const label = id === 'accept' && doc === 'plan' ? t('docs.accept_plan') : t(`docs.action_${stateKey(id)}`);
      const primary = i === 0 && (s.waitsForOwner || s.state === 'building');
      const off = id === 'archive' || (id === 'open-site' && !it.release?.url);
      const testid = `docs-action-${id}`;
      // a gate's answer opens the document at its gate, the owner confirms there (the tooltip says so)
      const hint = off ? ` disabled title="${esc(t('docs.later_phase'))}"` : GATE_ACTIONS.includes(id) ? ` title="${esc(t('docs.action_opens_gate'))}"` : '';
      return `<button type="button" class="btn sm${primary ? ' primary' : ''}" data-testid="${testid}" data-action="${id}" data-item="${esc(it.item)}"${hint}>${label}</button>`;
    }).join('');
  }

  // #566 Maintain left the editor's steps on top and stays on the item's card: a quiet button, once the item has its
  // maintain.md (#650 `maintain`, the incidents of the Monitor and the Night watch), opens it in the editor
  const maintainHtml = (it) => (it.maintain
    ? `<button type="button" class="btn sm ghost" data-testid="docs-open-maintain" data-docs-open="maintain" data-item="${esc(it.item)}" title="${esc(t('docs.open_maintain_help'))}">${t('docs.read_stages_maintain')}</button>`
    : '');

  // #652 an act kept on this computer (no network, the remote refused it): "Not published" and the reason, on the card
  // and on the document; published by the next sync
  const unpublishedHtml = (u) => (u
    ? `<span class="badge warn docs-unpublished" data-testid="docs-unpublished" role="status" title="${esc(t('docs.not_published_help'))}">${esc(t('docs.not_published', { reason: u.reason || '' }))}</span>`
    : '');

  // #652 a section changed here and on the remote (docs:list's `conflict` on a document, e.g. found by the sync every few
  // minutes or at a run's end): the card says it; the document opens its conflict screen
  const conflictBadgeHtml = (it) => ((it.docs || []).some((d) => d.conflict)
    ? `<span class="badge warn docs-conflict-badge" data-testid="docs-conflict-badge" role="status" title="${esc(t('docs.conflict_badge_help'))}">${esc(t('docs.conflict_badge'))}</span>`
    : '');

  // #652 what the remote brought (docs:sync's or an act's `arrived`), one line each: "Ana published the spec of Export runs"
  const newsHtml = (arrived) => (arrived || []).map((a) => `<p class="docs-remote-line small">${esc(t('docs.remote_published', { author: a.author || '', doc: a.doc || '', title: a.title || itemLabel(a.item || '') }))}</p>`).join('');

  function cardHtml(it, project) {
    const s = window.DocModel.itemState(it);
    const tone = s.state === 'failed' ? ' failed' : s.waitsForOwner ? ' waits' : '';
    const title = it.title || itemLabel(it.item);
    const doc = actionDoc(it);
    const run = runOf(it, doc);
    const kind = kindOf(it);
    const direct = s.actions.find((id) => ['edit', 'open-plan', 'open-spec', 'open-intent'].includes(id));
    const other = s.actions.filter((id) => id !== direct);
    const openLabel = direct && direct !== 'edit' ? t(`docs.action_${stateKey(direct)}`) : t('docs.home_open');
    const extra = maintainHtml(it) + unpublishedHtml((it.docs || []).find((d) => d.unpublished)?.unpublished) + conflictBadgeHtml(it);
    const open = `data-docs-open="${esc(doc)}" data-item="${esc(it.item)}"${run ? ' data-run="' + esc(run) + '"' : ''}`;
    return `
      <article class="docs-item-card${tone}" data-testid="docs-item-card" data-item="${esc(it.item)}" data-state="${esc(s.state || '')}">
        <div class="docs-card-main">
          <button type="button" class="docs-open-name" data-testid="docs-open-name" ${open} title="${esc(title)}">${window.Icons.icon('document')}<span class="docs-item-title" data-testid="docs-item-title">${esc(title)}</span></button>
          ${kind === 'intent' ? trackHtml(it, s.stages) : ''}
          ${extra ? `<div class="row">${extra}</div>` : ''}
        </div>
        <span class="docs-kind">${esc(kind === 'intent' ? t('docs.read_stages_intent') : kind.toUpperCase())}</span>
        <div class="docs-situation">${badgeHtml(it, s) || statusLabel(it.docs.at(-1)?.status)}</div>
        <div class="docs-created">${dateHtml(it) || '—'}</div>
        <div class="docs-row-open${direct ? ' docs-item-actions' : ''}">
          <button type="button" class="btn sm btn-icon primary" data-testid="docs-row-open" ${open}${direct ? ` data-action="${direct}"` : ''} aria-label="${esc(openLabel + ' · ' + title)}" title="${esc(openLabel)}">${esc(t('docs.home_open'))}${window.Icons.icon('open')}</button>
        </div>
        <details class="docs-row-extras">
          <summary aria-label="${esc(t('docs.home_details', { title }))}" title="${esc(t('docs.home_details', { title }))}">${esc(t('docs.signoff_details'))}${window.Icons.icon('chevron-right')}</summary>
          <div class="docs-card-foot">
            ${it.summary ? `<p class="docs-item-summary" data-testid="docs-item-summary">${esc(it.summary)}</p>` : ''}
            <span class="docs-item-detail" data-testid="docs-item-detail">${detailText(it, s)}</span>
            ${issueLink(it, project)}
            ${isDone(it) ? `<span class="badge docs-done" data-testid="docs-item-done">${t('docs.item_done')}</span>` : ''}
            ${other.length ? `<div class="row docs-item-actions">${actionsHtml(it, { ...s, actions: other })}</div>` : ''}
          </div>
        </details>
      </article>`;
  }

  const kindOf = (it) => ['rfc', 'prd'].includes(it.type) ? it.type : 'intent';
  const normalize = (v) => String(v || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  function search(items, query, kind) {
    const q = normalize(query).trim();
    return items.filter((it) => (!kind || kindOf(it) === kind) && (!q || [it.title, it.summary, it.item].some((v) => normalize(v).includes(q))));
  }

  // #758 The editor hides the scrolling view's contents. Refresh replaces its
  // buttons too, so remember the item and control instead of a detached node.
  function listPosition() {
    const button = document.activeElement;
    if (!button?.closest?.('#docs-list-area')) return null;
    const { item, docsIntent, docsOpen, testid, action } = button.dataset;
    if (!item && !docsIntent) return null;
    return { item, docsIntent, docsOpen, testid, action, top: document.querySelector('#view-docs').scrollTop };
  }

  function restorePosition(pos, { reveal = false } = {}) {
    if (!pos) return;
    const list = document.querySelector(pos.docsIntent ? '#docs-intents' : '#docs-list');
    const buttons = [...list.querySelectorAll('button')].filter(({ dataset: d }) =>
      pos.docsIntent ? d.docsIntent === pos.docsIntent : d.item === pos.item);
    const match = buttons.find(({ dataset: d }) =>
      d.testid === pos.testid && d.action === pos.action && d.docsOpen === pos.docsOpen);
    const target = match || buttons.find((b) => b.classList.contains('docs-open-name'));
    if (!target) return;
    const details = target.closest('details');
    if (details) details.open = true;
    document.querySelector('#view-docs').scrollTop = pos.top;
    target.focus({ preventScroll: true });
    if (reveal) target.scrollIntoView?.({ block: 'nearest' });
  }

  function renderHome(docs, project, notice) {
    const position = !docs.open && listPosition();
    const trigger = document.querySelector('#docs-new-trigger');
    if (trigger) trigger.disabled = !!notice || !docs.projectId;
    const items = search(docs.items, docs.query, docs.kind);
    const total = document.querySelector('#docs-total');
    if (total) total.textContent = notice || !docs.projectId ? '' : number(items.length);
    const tools = document.querySelector('#docs-list-tools');
    if (tools) tools.innerHTML = notice || !docs.projectId || !docs.items.length ? '' : filtersHtml(window.DocModel.filterCounts(items), docs.filter);
    const list = document.querySelector('#docs-list');
    const empty = '<div class="empty-state" data-testid="docs-filter-empty"><b>' + esc(t('docs.home_empty')) + '</b><button type="button" class="link-btn" data-docs-filter="reset">' + esc(t('docs.home_clear')) + '</button></div>'; // i18n-ignore
    list.innerHTML = notice || (docs.items.length && !items.length ? empty : itemsHtml(items, docs.projectId, project, docs.sort, { filter: docs.filter, pinned: window.DocsNewItem?.pinned?.() }));
    const box = document.querySelector('#docs-intents');
    if (box) box.innerHTML = intentsHtml(search(docs.intents, docs.query, docs.kind), docs.projectId);
    restorePosition(position);
  }

  // the filters with their counts (DocModel.filterCounts), the chosen one pressed
  function filtersHtml(counts, active = 'all') {
    return `<div id="docs-filters" class="docs-filters" role="group" aria-label="${esc(t('docs.filters'))}">${FILTERS.map((f) => `<button type="button" class="docs-filter${f === active ? ' active' : ''}" aria-pressed="${f === active}" data-testid="docs-filter-${f}" data-docs-filter="${f}">${t(`docs.filter_${f}`)} <span class="docs-filter-count">${counts?.[f] ?? 0}</span></button>`).join('')}</div>`;
  }

  // the track's colours, each said in words
  const legendHtml = () => `<div class="docs-legend" data-testid="docs-legend">${LEGEND.map((s) => `<span class="docs-legend-item ${s}"><b aria-hidden="true"></b>${t(STATUS_WORD[s])}</span>`).join('')}</div>`;

  const noProject = () => `<div class="empty-state"><b>${t('docs.no_project_chosen')}</b><p class="muted">${t('docs.choose_a_project_in_the_header')}</p></div>`;

  // #182 an item's name without the date of its folder (docs/work/YYYY-MM-DD-<name>/), and that date as a
  // calendar day in the interface language (11/29/2026, 29/11/2026), '' for an undated folder
  const itemLabel = (id) => window.DocModel?.itemLabel?.(id) ?? id;
  const itemDate = (id) => window.DocModel?.itemDate?.(id) || '';
  function dateText(day) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day || '');
    if (!m) return '';
    return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).toLocaleDateString(uiLocale(), { timeZone: 'UTC' });
  }
  const dateHtml = (it) => {
    const day = itemDate(it.item) || it.created || '';
    return day ? `<span class="docs-item-date muted small" data-testid="docs-item-date" title="${esc(day)}">${esc(dateText(day))}</span>` : '';
  };
  // 'date': newest first (an undated folder last), else the folders' order (oldest first)
  const byDate = (a, b) => (itemDate(b.item) || '').localeCompare(itemDate(a.item) || '') || a.item.localeCompare(b.item);

  // the Items tab: one card per docs/work/<item>/
  // #12 project: the project's { repo, platform } for the issue links (optional); done items come last
  // #182 sort: 'date' (newest first) or the folders' order
  // #319 filter: the filter group shown (DocModel.itemState's), 'all' every card; pinned: the item the New item
  // composer's run writes, the first card
  function itemsHtml(items, projectId, project = null, sort = 'oldest', { filter = 'all', pinned = '' } = {}) {
    if (!projectId) return noProject();
    if (!items.length) return `<div class="empty-state" data-testid="docs-empty"><b>${t('docs.no_item_yet')}</b><p class="muted">${t('docs.home_first')}</p></div>`;
    const sorted = [...items].sort(sort === 'title' ? (a, b) => (a.title || itemLabel(a.item)).localeCompare(b.title || itemLabel(b.item), uiLocale())
      : sort === 'date' ? byDate : (a, b) => Number(isDone(a)) - Number(isDone(b)) || byDate(b, a));
    const ordered = sort === 'date' ? sorted.sort((a, b) => Number(b.item === pinned) - Number(a.item === pinned) || Number(isDone(a)) - Number(isDone(b))) : sorted;
    const shown = filter === 'all' ? ordered : ordered.filter((it) => window.DocModel.itemState(it).filter === filter);
    if (!shown.length) return `<div class="empty-state" data-testid="docs-filter-empty"><b>${t(filter === 'paused' ? 'docs.filter_empty_paused' : 'docs.filter_empty')}</b><p class="muted">${t('docs.filter_empty_help')}</p></div>`;
    return '<div class="docs-row-head" aria-hidden="true"><span>' + esc(t('docs.home_doc')) + '</span><span>' + esc(t('docs.home_type_head')) // i18n-ignore
      + '</span><span>' + esc(t('docs.home_state')) + '</span><span>' + esc(t('docs.home_created')) + '</span></div>' // i18n-ignore
      + shown.map((it) => cardHtml(it, project)).join('');
  }

  // #308 the name a repository is known by: the last segment of its slug or URL, without .git (OnboardingModel)
  const repoName = (repo) => window.OnboardingModel.repoShortName(repo);

  // #308 the manifest's documents repository is not a workspace project: the notice and its Add button
  // (data-docs-add-repo, clicked through #docs-list), with why the last Add failed (error) when it did
  function missingRepoHtml(location, projectName, { error = '', busy = false } = {}) {
    const repo = location?.missingRepo || '';
    const name = repoName(repo);
    return `
      <div class="empty-state docs-missing-repo" data-testid="docs-missing-repo">
        <b>${esc(t('docs.documents_live_in', { project: projectName || '', repo }))}</b>
        <p class="muted">${esc(t('docs.add_repo_help', { name }))}</p>
        <button type="button" class="btn primary" data-testid="docs-add-repo" data-docs-add-repo="${esc(repo)}"${busy ? ' disabled' : ''}>${esc(t('docs.add_repo', { name }))}</button>
        ${error ? `<p class="error small" role="alert" data-testid="docs-add-repo-error">${esc(error)}</p>` : ''}
      </div>`;
  }

  // "checkout" of `../checkout/maintain.md`
  const fromItem = (from) => String(from || '').split('/').filter((s) => s && s !== '..')[0] || from;

  // #650 the Intents tab lists the front matter as written: the intent's status word itself ("draft",
  // "accepted"), like its file name; the screen's own word for it (#566 "Approved") is the tooltip
  const intentStatusBadge = (status) => `<span class="badge mono${status === 'draft' ? '' : ' docs-done'}" title="${statusLabel(status)}">${esc(status || '')}</span>`;

  // #650 the Intents tab: every item's intent, its status and its link back
  function intentsHtml(intents, projectId) {
    if (!projectId) return noProject();
    if (!intents.length) return `<div class="empty-state" data-testid="docs-intents-empty"><b>${t('docs.no_intent_yet')}</b><p class="muted">${t('docs.no_intent_yet_help')}</p></div>`;
    return intents.map((i) => {
      const back = i.from ? `<span class="docs-intent-from muted small" title="${esc(i.from)}">${esc(t('docs.links_back', { item: fromItem(i.from) }))}</span>` : '';
      const hint = i.status === 'draft' ? esc(t('docs.open_to_validate')) : esc(i.file);
      return `
      <button type="button" class="docs-item docs-intent-row" data-testid="docs-intent-row" data-docs-intent="${esc(i.item)}" title="${hint}">
        <span class="docs-item-main">
          <b class="docs-item-title">${esc(i.title || itemLabel(i.item))}</b>
          <span class="mono muted small docs-intent-file">${esc(i.file)}</span>
        </span>
        ${back}
        ${intentStatusBadge(i.status)}
      </button>`;
    }).join('');
  }

  // #650 the list's tabs (Items | Intents) and their panels
  function tabsHtml() {
    return `
            <div id="docs-views" class="seg sm docs-views" role="tablist" aria-label="${t('docs.documents')}">
              <button type="button" role="tab" class="active" aria-selected="true" aria-controls="docs-list" data-testid="docs-view-items" data-docs-view="items">${t('docs.items')}</button>
              <button type="button" role="tab" aria-selected="false" tabindex="-1" aria-controls="docs-intents" data-testid="docs-view-intents" data-docs-view="intents">${t('docs.intents')}</button>
            </div>`;
  }

  // #182 the Items' order, next to the tabs: the folders' order (oldest first) or newest first; the
  // options carry data-docs-sort (a click on one, as the select's change, sets the order); the select is
  // the app's (Select.markup), its options passed as markup to keep their ids and test ids
  function sortHtml(sort = 'oldest') {
    const option = (value, id, label) => `<option value="${value}" id="${id}" data-testid="${id}" data-docs-sort="${value}"${sort === value ? ' selected' : ''}>${esc(label)}</option>`;
    const options = option('title', 'docs-sort-title', t('docs.home_title_order')) + option('oldest', 'docs-sort-oldest', t('docs.sort_oldest_first'))
      + option('date', 'docs-sort-date', t('docs.sort_newest_first'));
    return `
            <label class="docs-sort muted small">${t('docs.sort')}
              ${Select.markup(`id="docs-sort" data-testid="docs-sort" aria-label="${esc(t('docs.sort'))}"`, options)}
            </label>`;
  }
  function listBarHtml(sort) {
    const types = [ ['intent', t('docs.read_stages_intent')], ['rfc', 'RFC'], ['prd', 'PRD'] ];
    const type = Select.markup(`id="docs-type" aria-label="${esc(t('docs.home_type'))}"`, `<option value="">${esc(t('docs.home_type_all'))}</option>`
      + types.map(([key, label]) => `<option value="${key}">${esc(label)}</option>`).join(''));
    return `<div class="row docs-list-bar">
      <label class="docs-search">${window.Icons.icon('search')}<input type="search" id="docs-search" data-testid="docs-search" placeholder="${esc(t('docs.home_search'))}" aria-label="${esc(t('docs.home_search'))}"/></label>
      ${type}${sortHtml(sort)}
      <details id="docs-list-more"><summary class="btn btn-icon ghost" aria-label="${esc(t('docs.home_more'))}">${window.Icons.icon('more')}</summary>${tabsHtml()}</details>
    </div>`;
  }

  function bindHome(docs, render) {
    const q = document.querySelector('#docs-search');
    const kind = document.querySelector('#docs-type');
    if (q) q.oninput = () => { docs.query = q.value; render(); };
    if (kind) kind.onchange = () => { docs.kind = kind.value; render(); };
    bindSort((sort) => { docs.sort = sort; render(); });
    document.querySelector('#docs-list-area')?.addEventListener('click', (e) => {
      const f = e.target.closest?.('[data-docs-filter]')?.dataset?.docsFilter || e.target?.dataset?.docsFilter;
      if (!f) return;
      if (f === 'reset') {
        docs.query = q.value = '';
        docs.kind = kind.value = '';
        kind.dispatchEvent(new Event('change', { bubbles: true }));
      }
      docs.filter = FILTERS.includes(f) ? f : 'all';
      render();
      document.querySelector('[data-docs-filter="' + docs.filter + '"]')?.focus?.({ preventScroll: true });
    });
  }

  // #182 wires the order's select (its change, or a click on an option's data-docs-sort) to onSort(sort),
  // the select kept on the chosen value: 'date' (newest first) or 'oldest'
  function bindSort(onSort) {
    const select = document.querySelector('#docs-sort');
    const set = (value) => {
      const sort = ['date', 'title'].includes(value) ? value : 'oldest';
      if (select && select.value !== sort) select.value = sort;
      onSort(sort);
    };
    if (select) select.onchange = (e) => set(e.target.value);
    document.querySelector('#docs-list-area')?.addEventListener('click', (e) => {
      const option = e.target.closest?.('[data-docs-sort]');
      if (option) set(option.dataset.docsSort);
    });
  }

  // shows the panel of `view` (items | intents) and marks its tab
  function applyView(view) {
    for (const tab of document.querySelectorAll('#docs-views [data-docs-view]')) {
      const on = tab.dataset.docsView === view;
      tab.classList.toggle('active', on);
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
    }
    document.querySelector('#docs-list')?.classList.toggle('hidden', view !== 'items');
    document.querySelector('#docs-intents')?.classList.toggle('hidden', view !== 'intents');
    // #319 the filters and the legend belong to the Items' cards
    document.querySelector('#docs-list-tools')?.classList.toggle('hidden', view !== 'items');
  }

  window.DocsList = {
    SDLC,
    STAGE_STEP,
    acceptedStatus,
    actionDoc,
    applyView,
    bindHome,
    renderHome,
    bindSort,
    cardHtml,
    docFile,
    fileName,
    filtersHtml,
    intentsHtml,
    isAcceptedStatus,
    isDone,
    issueOf,
    itemFolder,
    itemsHtml,
    legendHtml,
    listBarHtml,
    listPosition,
    restorePosition,
    missingRepoHtml,
    newsHtml,
    repoName,
    runOf,
    signedOff,
    sortHtml,
    statusBadge,
    statusLabel,
    stepOfDoc,
    tabsHtml,
    trackHtml,
    unpublishedHtml,
  };
})();
