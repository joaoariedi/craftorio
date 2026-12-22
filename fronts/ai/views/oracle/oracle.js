// @ts-check
// One conversation shared by Home, the drawer and the Agents window (#171, #263).
// AgentChat handles the message window and drafts (#274, #660). The Updates tab
// renders system events separately, preserving action cards and gate context in
// the conversation. Opening an update never runs an action or sends a prompt.
(() => {
  const M = window.OracleChatModel;
  /** @type {Record<string, any>} */
  const or = {
    messages: [], service: null, pending: null, error: null, loaded: false, drawer: false,
    drafts: { text: '', images: [] }, pasteError: null, memory: M.memoryForm(''), memoryOpen: false, refilledFor: null,
    wake: null, nightForm: null, acting: new Set(), live: null, liveIn: null,
    // #183: the question box's context chip ({ label, ref, text, starters }), the questions waiting
    // for the one in flight, and the context of the one in flight
    context: null, queue: [], pendingRef: null,
    // #660: Home's dock is closed unless the person opened it (remembered on this computer)
    dock: M.dockOpen(readDock()),
  };
  function readDock() {
    try { return localStorage.getItem(M.DOCK_KEY); } catch { return null; }
  }
  const SURFACES = ['dock', 'drawer'];
  const WINDOW = 'window';
  const ALL_SURFACES = [...SURFACES, WINDOW];
  const chats = {}; // each surface's shared chat (#274, agent-chat.js), mounted with it
  const shownIn = (w) => (w === 'drawer' ? or.drawer : w === WINDOW ? or.window : dockShown());
  // the surface the owner talks in: the Agents window's pane when it shows the Oracle, else the drawer or Home's dock
  const activeSurface = () => (or.window && chats[WINDOW] ? WINDOW : or.drawer || !onDashboard() ? 'drawer' : 'dock');
  // #23: the starter questions in the interface's language, read at render time
  const suggestions = () => [
    t('oracle.suggest_overnight'),
    t('oracle.suggest_failed_runs'),
    t('oracle.suggest_tokens'),
    t('oracle.suggest_next'),
  ];
  let drawerTrigger = null;
  const attachmentCache = new Map(); // a stored image's name → data: URL (or a pending promise)
  const avatar = (cls = '') => `<span class="oracle-avatar ${cls}" aria-hidden="true">${Robots.svg('oracle', 'idle', { visor: true })}</span>`;
  const onDashboard = () => state.view === 'dashboard';
  const dockShown = () => onDashboard() && or.dock;
  const inView = () => or.drawer || dockShown() || !!or.window;
  const view = () => M.chatView({ messages: or.messages, service: or.service, pending: or.pending, error: or.error, drafts: or.drafts, open: inView() && !newsOpen.has(activeSurface()) });
  const money = (n) => I18n.formatCost(n); // #387: the interface language, in US$
  // #143: today's spending and cap ('' with no cap), in tokens (status today.spentTokens / limitTokens) or in US$
  const budgetFigures = (d, tokens) => (tokens
    ? { spent: I18n.formatTokenCost(d.spentTokens), limit: d.limitTokens ? I18n.formatTokenCost(d.limitTokens) : '' }
    : { spent: money(d.spentUsd), limit: d.limitUsd ? money(d.limitUsd) : '' });
  const screen = () => (window.supervisorScreenContext ? window.supervisorScreenContext() : state.view || '');
  async function load() {
    try {
      [or.messages, or.service, or.wake] = await Promise.all([api.oracleHistory(), api.oracleState(), api.oracleWakeState().catch(() => null)]);
      or.loaded = true;
    } catch (e) {
      or.error = errMsg(e);
      render();
      return;
    }
    renderAndSendQueued();
  }
  // a wake-up, a card or a result arrived (oracle:changed): reload once the burst is over
  let reloadTimer = null;
  function reloadSoon() {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => { if (!or.pending) load(); }, 300);
  }
  // ---- action cards, the Night watch, watches and mutes (#123) --------------------------------
  // the result of a card's button: the conversation and the state come back
  async function cardAction(id, call) {
    or.acting.add(id);
    render();
    try {
      const out = await call();
      if (out?.messages) or.messages = out.messages;
      if (out?.state) or.service = out.state;
      or.error = null;
    } catch (e) { or.error = errMsg(e); }
    or.acting.delete(id);
    await load();
  }
  const doAction = (id) => cardAction(id, () => api.oracleAct({ actionId: id, mock: simulationMode() }));
  const dismissAction = (id) => cardAction(id, () => api.oracleDismiss({ actionId: id }));
  async function undoAction(id) {
    if (!await confirmDialog(t('oracle.undo_this_action'), t('oracle.the_backup_taken_before_the_action'), t('common.undo'))) return;
    cardAction(id, () => api.oracleUndo({ actionId: id }));
  }
  async function startNightWatch() {
    const f = or.nightForm;
    const until = f.until ? new Date(TimeZone.parseInput(f.until, TimeZone.current())) : null;
    if (!until || !(until > new Date())) { or.nightForm = { ...f, error: t('oracle.night_until_in_future') }; render(); return; }
    or.nightForm = { ...f, saving: true, error: null };
    render();
    try {
      const out = await api.setOracleNightWatch({ on: true, until: until.toISOString(), from: 'the Oracle drawer' });
      or.messages = out.messages;
      or.service = out.state;
      or.nightForm = null;
    } catch (e) { or.nightForm = { ...f, saving: false, error: errMsg(e) }; }
    render();
  }
  async function stopNightWatch() {
    try {
      const out = await api.setOracleNightWatch({ on: false });
      or.messages = out.messages;
      or.service = out.state;
    } catch (e) { or.error = errMsg(e); }
    render();
  }
  async function setWatch(call) {
    try { or.wake = { ...or.wake, ...(await call()) }; } catch (e) { or.error = errMsg(e); }
    render();
  }
  // the conversation is in view: its answers so far are read
  const newsOpen = new Set();
  const newsMarkup = new WeakMap();
  const isNews = m => m.role === 'system' && !m.error;
  const conversation = () => or.messages.filter(m => !isNews(m));
  const newsKey = () => 'craftorio.oracle.news:' + (state.ws?.projects || location.origin);
  let seen = '';

  function newsCount() {
    let at = seen;
    try { at = localStorage.getItem(newsKey()) || at; } catch { /* session only */ }
    if (!at && or.loaded) {
      at = seen = or.service?.readAt || or.messages.find(isNews)?.ts || '';
      if (at) try { localStorage.setItem(newsKey(), at); } catch { /* session only */ }
    }
    return or.messages.filter(m => isNews(m) && m.ts > at).length;
  }

  function indicator() {
    return { count: view().unread + newsCount(), open: or.drawer || dockShown() };
  }

  function selectTab(w, news) {
    if (news) newsOpen.add(w);
    else {
      newsOpen.delete(w);
      const list = $('#oracle-events-' + w);
      if (list) { list.replaceChildren(); delete list.dataset.limit; newsMarkup.delete(list); }
    }
    $('#oracle-chat-' + w)?.classList.toggle('hidden', news);
    $('#oracle-updates-' + w)?.classList.toggle('hidden', !news);
    if (!news) Actions.call('toggleNotificationCenter', false);
    document.querySelector('[data-oracle-news="' + w + '"]')?.setAttribute('aria-pressed', String(news));
    document.querySelector('[data-oracle-chat="' + w + '"]')?.setAttribute('aria-pressed', String(!news));
  }

  function paintNews(w) {
    const count = newsCount();
    const badge = document.querySelector('[data-oracle-news="' + w + '"] .oracle-counter');
    if (badge) badge.textContent = count ? String(count) : '';
    if (!newsOpen.has(w)) return;
    const box = $('#oracle-events-' + w);
    const all = or.messages.filter(isNews);
    const limit = Number(box.dataset.limit) || 40;
    const rows = all.slice(-limit).reverse();
    const html = rows.map((m, i) => messageHtml(m, '', i, rows)).join('');
    const more = all.length > limit ? `<button type="button" class="btn sm" data-older>${t('agent_chat.show_earlier')}</button>` : '';
    const mark = count ? `<button type="button" class="btn sm ghost" data-read>${t('oracle.mark_read')}</button>` : '';
    const content = mark + (html || `<p class="muted">${t('oracle.empty_updates')}</p>`) + more;
    if (newsMarkup.get(box) === content) return;
    newsMarkup.set(box, content);
    box.innerHTML = content;
    const older = box.querySelector('[data-older]');
    if (older) older.onclick = () => { box.dataset.limit = String(limit + 40); paintNews(w); };
    const read = box.querySelector('[data-read]');
    if (read) read.onclick = () => {
      seen = rows[0]?.ts || '';
      try { localStorage.setItem(newsKey(), seen); } catch { /* session only */ }
      render();
    };
  }
  function markRead() {
    if (!inView() || newsOpen.has(activeSurface())) return;
    const last = or.messages.filter((m) => m.role === 'oracle').at(-1);
    if (!last || (or.service?.readAt && or.service.readAt >= last.ts)) return;
    if (or.service) or.service = { ...or.service, readAt: last.ts };
    api.markOracleRead({ at: last.ts }).catch(() => {});
  }
  // A question without the text box (a suggestion, a gate's starter, OracleChat.ask), through the chat
  // in view. queued: the context the question was asked with (a queued gate question keeps its gate)
  function ask(question, queued) {
    const q = String(question ?? '').trim();
    if (!q) return;
    const v = view();
    // #183: a question asked while another is answered waits in line, with its context
    if (or.pending || v.state === 'answering') {
      or.queue.push({ q, context: queued ? queued.context : or.context });
      render();
      return;
    }
    if (!v.chipsEnabled) return;
    nextQueued = queued || null;
    if (activeSurface() === 'dock') setDock(true); // #660: a question asked on Home opens the dock
    chats[activeSurface()].ask(q);
  }
  // The chat's send (#274; the box is already empty, a failure or a refusal gives the question back):
  // the question with the screen, the pasted images and the gate context (#183); w: the surface it came from
  let nextQueued = null;
  async function send(q, w) {
    const queued = nextQueued;
    nextQueued = null;
    const images = queued ? [] : or.drafts.images;
    const ctx = queued ? queued.context : or.context;
    Object.assign(or, { pending: q || t('oracle.pending_images', { count: images.length }), pendingSince: Date.now(), pendingRef: ctx?.ref || '', error: null, pasteError: null, live: window.LiveTurn.create({ agent: t('oracle.oracle_2') }), liveIn: w });
    chats[w].setLiveTurn(or.live);
    render();
    try {
      const context = ctx ? { label: ctx.label, ref: ctx.ref, text: ctx.text } : undefined;
      const out = await api.askOracle({ question: q, screen: screen(), images: images.map((i) => ({ dataUrl: i.dataUrl })), context, mock: simulationMode() });
      or.messages = out.messages;
      or.service = out.state;
      // a daily budget shows as the paused state; a monthly one as an error
      if (out.refused) return { ok: false, error: out.refused.reason === 'daily-budget' ? '' : out.refused.text, messages: out.messages };
      if (!queued) or.drafts.images = [];
      return { messages: out.messages };
    } finally {
      Object.assign(or, { pending: null, pendingRef: null, live: null });
    }
  }
  // Resume the queue after a reply or refresh. While paused or unavailable, keep showing the queued questions.
  function renderAndSendQueued() {
    render();
    if (or.queue.length && view().chipsEnabled) { const next = or.queue.shift(); ask(next.q, next); }
  }
  // ---- the memory form ---------------------------------------------------------------------
  async function openMemory() {
    selectTab(activeSurface(), false);
    or.memoryOpen = true;
    try { or.memory = M.editMemory(M.memoryForm((await api.oracleMemory()).text)); } catch (e) { or.memory = { ...M.editMemory(M.memoryForm('')), error: errMsg(e) }; }
    render();
    /** @type {HTMLElement | null} */ (document.querySelector(`#oracle-mem-${activeSurface()}`))?.focus({ preventScroll: true });
  }
  async function saveMemory() {
    or.memory = { ...or.memory, saving: true };
    render();
    or.memory = await M.saveMemory(or.memory, (text) => api.saveOracleMemory(text));
    render();
  }
  // #184: Import, the decisions of a pasted text added to the draft (saved with Save); `rev` redraws the form
  function toggleImport(on) {
    or.memory = { ...or.memory, importing: on, importText: on ? or.memory.importText || '' : '', rev: (or.memory.rev || 0) + 1 };
    render();
    if (on) /** @type {HTMLElement | null} */ (document.querySelector(`#oracle-mem-import-${activeSurface()}`))?.focus({ preventScroll: true });
  }
  async function importMemory() {
    try {
      const out = await api.importOracleMemory({ text: or.memory.importText || '', base: or.memory.draft });
      or.memory = { ...or.memory, draft: out.text, importing: false, importText: '', error: null, rev: (or.memory.rev || 0) + 1 };
    } catch (e) {
      or.memory = { ...or.memory, error: errMsg(e) };
    }
    render();
  }
  /** A click on the memory panel's buttons: true when it handled it. */
  function memoryClick(t) {
    if (t.closest('[data-oracle-mem-cancel]')) { or.memory = M.cancelMemory(or.memory); or.memoryOpen = false; render(); return true; }
    if (t.closest('[data-oracle-mem-close]')) { or.memoryOpen = false; render(); return true; }
    if (t.closest('[data-oracle-mem-edit]')) { or.memory = M.editMemory(or.memory); render(); return true; }
    if (t.closest('[data-oracle-mem-import-open]')) { toggleImport(!or.memory.importing); return true; }
    if (t.closest('[data-oracle-mem-import-cancel]')) { toggleImport(false); return true; }
    if (t.closest('[data-oracle-mem-import]')) { importMemory(); return true; }
    return false;
  }
  // ---- drafts and pasted images ------------------------------------------------------------
  function setDraftText(text) {
    or.drafts.text = text;
    ALL_SURFACES.forEach((w) => { const el = $(`#oracle-q-${w}`); if (el && el.value !== text) el.value = text; });
  }
  const readFile = (file) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve({ type: file.type, size: file.size, name: file.name || '', dataUrl: r.result });
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
  // images given as { type, size, dataUrl } (the paste handler, or the screenshot script)
  function attach(files) {
    const out = M.addImages(or.drafts.images, files);
    or.drafts.images = out.images;
    or.pasteError = out.error;
    render();
  }
  async function onPaste(e) {
    const files = [...(e.clipboardData?.items || [])].filter((i) => i.kind === 'file' && i.type.startsWith('image/')).map((i) => i.getAsFile()).filter(Boolean);
    if (!files.length) return; // text: the textarea's own paste
    e.preventDefault();
    attach(await Promise.all(files.map(readFile)));
  }
  // ---- links in the answers ----------------------------------------------------------------
  // In the Agents window (#263) the page has no screens: a link's target goes to the main window,
  // which runs the same function (AgentsWindow.onNavigate); in the main window toMain answers false.
  const toMain = (name, target) => !!window.AgentsWindow?.toMainWindow?.(name, target);
  // #240: a request's line opens its owner's conversation at the request's card
  const OWNERS = { 'product-owner': 'Product Owner', supervisor: 'Supervisor' };
  async function openRequest(link) {
    const { oracleOpenRequest: to, ref, project } = link;
    if (toMain('oracle:request', { oracleOpenRequest: to, ref, project })) return;
    closeDrawer();
    if (to === 'supervisor') window.openSupervisorChat?.();
    else {
      if (project) window.BacklogActions?.focusProject?.(project);
      showView('backlog');
      await window.BacklogPO?.open();
    }
    window.AgentRequest.reveal(ref);
  }
  function follow(target) {
    if (toMain('oracle:follow', target)) return;
    if (target.kind === 'run') { closeDrawer(); selectRun(target.runId); }
    else if (target.kind === 'issue') {
      closeDrawer();
      // the issue's own project: the link's repository, or the run named in the same answer
      const projectId = M.issueProject(target, {
        projects: state.projects || [],
        runProject: target.runId ? state.runs.get(target.runId)?.run?.project : null,
        currentId: window.BacklogActions?.projectId?.(),
      });
      window.BacklogActions?.focusProject?.(projectId);
      window.BacklogActions?.focusIssue?.(target.number);
      showView('backlog');
    } else if (target.kind === 'file') {
      closeDrawer();
      window.Actions.call('openArtifactsAt', { projectId: '', path: target.path, mock: !!state.runs.get(target.runId)?.run?.mock });
    }
  }
  // a run's own line (a watch, an action) and the Oracle's settings
  function openRun(runId) {
    if (toMain('oracle:run', runId)) return;
    closeDrawer();
    window.showRun(runId);
  }
  function openSettings() {
    if (toMain('oracle:settings', null)) return;
    closeDrawer();
    showView('settings', { tab: 'budget' });
    setTimeout(() => { $('#set-oracle-budget')?.focus({ preventScroll: true }); $('#set-oracle-budget')?.scrollIntoView({ block: 'center' }); }, 100);
  }
  window.AgentsWindow?.onNavigate?.('oracle:follow', follow);
  window.AgentsWindow?.onNavigate?.('oracle:request', openRequest);
  window.AgentsWindow?.onNavigate?.('oracle:run', openRun);
  window.AgentsWindow?.onNavigate?.('oracle:settings', openSettings);
  // run ids, #issues and local L-n issues (#552) in the text become links; links and absolute paths get their target
  // Fold only sections with an explicit heading. Preserve the introduction and
  // the existing link targets; never infer sections from arbitrary prose.
  function foldSections(box) {
    if (box.textContent.length < 900 || !box.closest('.oracle-msg')) return;
    const headings = [...box.children].filter(el => el.matches('h2,h3,h4') ||
      (el.matches('p') && el.firstElementChild?.matches('strong') && el.textContent.trim() === el.firstElementChild.textContent.trim()));
    if (headings.length < 2) return;
    for (const heading of headings) {
      const fold = document.createElement('details');
      const title = document.createElement('summary');
      title.append(...heading.childNodes);
      fold.append(title);
      heading.replaceWith(fold);
      while (fold.nextElementSibling && !headings.includes(fold.nextElementSibling)) fold.append(fold.nextElementSibling);
      if (fold.childElementCount === 1) fold.replaceWith(title.textContent);
    }
  }
  function decorate(box) {
    const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (/** @type {HTMLElement} */ (n.parentElement).closest('a, pre') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
    /** @type {any[]} */
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      const pieces = M.linkPieces(node.nodeValue);
      if (!pieces.some((p) => p.href)) continue;
      const frag = document.createDocumentFragment();
      for (const p of pieces) {
        if (!p.href) { frag.append(p.text); continue; }
        const a = document.createElement('a');
        a.href = p.href;
        a.textContent = p.text;
        frag.append(a);
      }
      node.replaceWith(frag);
    }
    // a #<number> without a repository belongs to the project of the first run the answer names
    const contextRun = box.textContent.match(/\b\d{8}-\d{6}-[0-9a-f]{8}\b/)?.[0];
    box.querySelectorAll('a[href]').forEach((a) => {
      const t = M.linkTarget(a.getAttribute('href'));
      if (t.kind === 'issue' && !t.repo && contextRun) t.runId = contextRun;
      if (t.kind === 'external') { a.target = '_blank'; a.rel = 'noopener'; return; }
      if (t.kind === 'none' || t.kind === 'path') return;
      a.classList.add('oracle-link');
      a.dataset.oracleLink = JSON.stringify(t);
      a.title = t.kind === 'run' ? I18n.t('oracle.open_run_runid', { runId: t.runId }) : t.kind === 'issue' ? I18n.t('oracle.open_number_in_the_backlog', { number: typeof t.number === 'string' ? t.number : `#${t.number}` }) : I18n.t('oracle.open_path_in_artifacts', { path: t.path });
    });
    box.querySelectorAll('code').forEach((c) => {
      if (c.closest('a')) return;
      const t = M.linkTarget(c.textContent);
      if (t.kind === 'file') {
        c.classList.add('oracle-link');
        c.dataset.oracleLink = JSON.stringify(t);
        c.title = I18n.t('oracle.open_path_in_artifacts', { path: t.path });
      } else if (t.kind === 'path') {
        c.classList.add('oracle-path');
        c.dataset.oracleCopy = t.path;
        c.title = I18n.t('oracle.path_click_to_copy', { path: t.path });
      }
    });
    foldSections(box);
  }
  // ---- rendering ---------------------------------------------------------------------------
  const time = (t) => (t ? new Date(t).toLocaleString(undefined, { timeZone: TimeZone.current() }) : '');
  function thumbsHtml(names = []) {
    if (!names.length) return '';
    return `<div class="oracle-thumbs">${names.map((n) => {
      const url = attachmentCache.get(n);
      return `<span class="oracle-thumb" title="${esc(n)}">${typeof url === 'string' ? `<img src="${esc(url)}" alt="${t('oracle.pasted_image_n', { n: esc(n) })}" />` : `<span class="muted small">${t('oracle.image')}</span>`}</span>`;
    }).join('')}</div>`;
  }
  function loadAttachments(names = []) {
    for (const n of names) {
      if (attachmentCache.has(n)) continue;
      attachmentCache.set(n, api.oracleAttachment(n).then((url) => { attachmentCache.set(n, url || ''); render(); }).catch(() => attachmentCache.set(n, '')));
    }
  }
  // #183: the "Ask for changes" text the Oracle proposes (```gate-feedback blocks), out of the prose
  function feedbackBlocks(text) {
    const blocks = [];
    const rest = String(text || '').replace(/```gate-feedback[^\n]*\n([\s\S]*?)```/g, (_, b) => { blocks.push(b.trim()); return ''; });
    return { rest, blocks: blocks.filter(Boolean) };
  }
  // each proposal as a card; "Use this text" fills the gate's feedback box (never answers it)
  const feedbackCardsHtml = (blocks, ref) => blocks.map((b) => `<div class="oracle-feedback-card" data-testid="oracle-feedback-card">
      <div class="muted small">${t('oracle.proposed_text_for_ask_for_changes')}</div>
      <div class="oracle-text">${esc(b)}</div>
      ${ref ? `<div class="row oracle-card-actions"><button class="btn primary sm" type="button" data-oracle-use-text="${esc(ref)}" data-text="${esc(b)}" title="${t('oracle.put_this_text_in_the_gate')}">${t('oracle.use_this_text')}</button></div>` : ''}
    </div>`).join('');
  const runLinkHtml = (n) => `<a href="#" class="oracle-run-link" data-oracle-open-run="${esc(n.runId || '')}" title="${esc(`${n.issueKey} ${n.issueTitle || ''} · ${t('oracle.open_the_run')} ${n.runId || ''}`)}">${esc(n.issueKey)}${n.issueTitle ? ` ${esc(n.issueTitle)}` : ''}</a>`;
  // #244: a routine run event, written by the app (no model call): the status leads, the run id opens the run.
  // that finished together are one message, "2 runs finished", a line each ('' for the notices the first draws).

  function runNoticeHtml(m, i, all) {
    const group = M.noticeGroup(all, i);
    if (group === null) return '';
    if (!group) {
      const link = m.runId ? `<a href="#" data-oracle-open-run="${esc(m.runId)}" title="${esc(m.runId)}">${t('oracle.run_details')}</a>` : '';
      const reason = M.noticeReason(m);
      const cost = m.runCostUsd == null ? '' : esc(I18n.formatCost(m.runCostUsd));
      return `<div class="sup-wmsg system oracle-notice-msg" data-testid="oracle-run-notice" data-run="${esc(m.runId || '')}"><div class="sup-wmsg-meta oracle-meta">${StatusPill.statusPill(m.status || 'notice')} ${esc(time(m.ts))} ${cost}</div>${link}<div>${esc(reason || (!m.status || !m.runId ? m.text : ''))}</div></div>`;
    }
    const cost = (n) => esc(I18n.formatCost(n.runCostUsd || 0));
    if (group.length === 1) {
      // a failed run keeps why it failed: the engine's notice text ends with "(<error>)." after the issue
      const reason = M.noticeReason(m);
      return `<div class="sup-wmsg system oracle-notice-msg" data-testid="oracle-run-event" data-run="${esc(m.runId || '')}"><div class="sup-wmsg-meta oracle-meta">${esc(time(m.ts))} · ${StatusPill.statusPill(m.status || 'notice')}</div><div>${t('oracle.run_finished_issue', { issue: runLinkHtml(m), cost: cost(m) })}</div>${reason ? `<div class="muted small" data-testid="oracle-run-reason">${esc(reason)}</div>` : ''}</div>`;
    }
    const rows = group.map((n) => `<li class="oracle-notice-row" data-run="${esc(n.runId || '')}">${runLinkHtml(n)} ${StatusPill.statusPill(n.status || 'notice')} <span class="muted">${cost(n)}</span>${M.noticeReason(n) ? ` <span class="muted">(${esc(M.noticeReason(n))})</span>` : ''}</li>`).join('');
    return `<div class="sup-wmsg system oracle-notice-msg" data-testid="oracle-run-event"><div class="sup-wmsg-meta oracle-meta">${esc(time(m.ts))} · ${esc(t('oracle.runs_finished', { count: group.length }))}</div>
        <ul class="oracle-notice-group small">${rows}</ul></div>`;
  }

  function messageHtml(m, ref, i, all) {
    if (m.role === 'user') {
      loadAttachments(m.attachments);
      return `<div class="sup-wmsg user"><div class="sup-wmsg-meta oracle-meta">${t('oracle.you')} ${esc(time(m.ts))}${m.screen ? ` · <span class="oracle-cut" title="${esc(m.screen)}">${esc(m.screen)}</span>` : ''}${m.unanswered ? ` · <span class="badge warn">${t('oracle.no_answer')}</span>` : ''}${m.refused ? ` · <span class="badge warn" title="${esc(m.refused.text || '')}">${t('oracle.not_sent')} ${m.refused.reason === 'daily-budget' ? t('oracle.daily_budget') : t('oracle.monthly_budget')}</span>` : ''}</div>${m.context?.label ? `<div class="oracle-cut small muted" title="${esc(m.context.label)}">${t('oracle.about')} ${esc(m.context.label)}</div>` : ''}<div class="oracle-text">${esc(m.text)}</div>${thumbsHtml(m.attachments)}</div>`;
    }
    if (m.kind === 'action' && m.action) return cardHtml(m);
    if (m.kind === 'gate-analysis') {
      const meta = M.metaParts(m, { fmtTime: time, fmtCost }).map(esc).join(' · ');
      const proof = m.baseProof?.command ? `<details class="oracle-fold"><summary>${t('oracle.gate_base_check')}</summary><div class="oracle-text">${esc(m.baseProof.output)}</div></details>` : '';
      return `<div class="sup-wmsg oracle-msg" data-testid="oracle-gate-analysis"><div class="sup-wmsg-meta oracle-meta">${t('oracle.gate_analysis_title')} · ${meta}</div><div class="oracle-text">${esc(m.text)}</div>${proof}</div>`;
    }
    if (m.kind === 'delegation') {
      return `<div class="sup-wmsg system oracle-delegation${m.failed ? ' error' : ''}"><div class="sup-wmsg-meta oracle-meta">${M.delegationParts(m, { fmtTime: time, fmtCost }).map(esc).join(' · ')}${m.failed ? ` · <span class="pill pill-failed">${t('oracle.failed')}</span>` : ''}</div>
        <div class="oracle-cut small" title="${esc(m.question)}">${esc(m.question)}</div>
        <details class="oracle-fold"><summary>${t('oracle.answer')}${m.ref ? ` <span class="muted small">(${esc(m.ref)})</span>` : ''}</summary><div class="md md-compact oracle-md">${markdownHtml(m.text || '')}</div></details></div>`;
    }
    // #240: a request it sent to an owner's inbox: one short line, the link opens the owner's message
    if (m.kind === 'request') {
      const owner = OWNERS[m.to] || m.to;
      return `<div class="sup-wmsg system oracle-request${m.failed ? ' error' : ''}" data-testid="oracle-request"><div class="sup-wmsg-meta oracle-meta">${t('oracle.sent_to_the_owner', { owner: esc(owner) })} <span class="badge">${esc(m.requestKind)}</span> · <span class="pill ${m.failed ? `pill-failed">${t('oracle.failed')}` : m.pending ? `pill-cancelled" title="${t('oracle.a_card_waits_for_your_click', { owner: esc(owner) })}">${t('oracle.waits_for_your_click')}` : `pill-success">${t('oracle.done')}`}</span> · ${esc(window.AgentRequest.usd(m.costUsd))} · ${esc(time(m.ts))} · <a href="#" data-oracle-open-request="${esc(m.to)}" data-ref="${esc(m.ref)}" data-project="${esc(m.projectId || '')}" title="${t('oracle.the_request_and_its_result_in', { owner: esc(owner) })}">${t('oracle.open')}</a></div><div class="oracle-cut small" title="${esc(m.text)}">${esc(m.text)}</div></div>`;
    }
    if (m.kind === 'wake') {
      const targets = (m.runIds || []).map((id, index, ids) => `<a href="#" data-oracle-open-run="${esc(id)}" title="${esc(id)}">${t('oracle.run_details')}${ids.length > 1 ? ' ' + (index + 1) : ''}</a>`).join(' · ');
      const mutes = (m.runIds || []).map((id) => {
        const muted = (or.wake?.muted || []).includes(id);
        return `<button class="btn ghost sm" type="button" data-oracle-mute="${esc(id)}" data-on="${muted ? '0' : '1'}" title="${muted ? t('oracle.its_events_wake_the_oracle_again') : t('oracle.its_events_no_longer_wake_the')}">${muted ? t('oracle.unmute') : t('oracle.mute')} ${esc(id)}</button>`;
      }).join('');
      return `<div class="sup-wmsg system oracle-wake"><details class="oracle-fold"><summary><span class="sup-wmsg-meta">${esc(time(m.ts))}</span> ${esc(m.text)}</summary>
        <ul class="oracle-events small">${(m.events || []).map((l) => `<li>${esc(l)}</li>`).join('')}</ul>${mutes ? `<div class="row oracle-card-actions">${mutes}</div>` : ''}</details>${targets}</div>`;
    }
    if (m.kind === 'notice') return runNoticeHtml(m, i, all);
    // #244: the wake-ups a budget refused, as one digest
    if (m.kind === 'wake-refused') {
      return `<div class="sup-wmsg system oracle-wake"><details class="oracle-fold"><summary><span class="sup-wmsg-meta">${esc(time(m.lastTs || m.ts))}</span> <span class="badge warn">${t('oracle.paused_by_budget')}</span> ${esc(m.text)}</summary>
        <ul class="oracle-events small">${(m.events || []).map((l) => `<li>${esc(l)}</li>`).join('')}</ul></details></div>`;
    }
    if (m.role === 'system') return `<div class="sup-wmsg system${m.error ? ' error' : ''}"><div class="sup-wmsg-meta">${esc(time(m.ts))}</div><div>${esc(m.text)}</div></div>`;
    const meta = M.metaParts(m, { fmtTime: time, fmtCost }).map(esc).join(' · ');
    const tag = m.wake ? ` · <span class="badge">${t('oracle.wake_up')}</span>` : m.kind === 'night-summary' ? ` · <span class="badge warn">${t('oracle.night_watch')}</span>` : m.stopped ? ` · <span class="badge warn" title="${t('oracle.you_stopped_this_turn_the_answer')}">${t('oracle.stopped')}</span>` : '';
    const fb = feedbackBlocks(m.text);
    return `<div class="sup-wmsg oracle-msg"><div class="sup-wmsg-meta oracle-meta">${t('oracle.oracle')} ${meta}${tag}</div><div class="md md-compact oracle-md">${markdownHtml(fb.rest)}</div>${feedbackCardsHtml(fb.blocks, ref)}${m.kind === 'night-summary' ? summaryUndoHtml(m) : ''}</div>`;
  }
  // a card: the title leads; what changes, where, the backup and why; who asked; its buttons
  function cardHtml(m) {
    const a = m.action;
    const v = M.actionView({ ...a, status: or.acting.has(a.id) ? 'running' : a.status }, { unavailable: view().state === 'unavailable' });
    const field = (label, value) => (value ? `<dt>${label}</dt><dd>${esc(value)}</dd>` : '');
    return `<div class="sup-wmsg oracle-msg oracle-card${v.fromContent ? ' from-content' : ''}" data-oracle-card="${esc(a.id)}">
      <div class="sup-wmsg-meta oracle-meta">${t('oracle.oracle')} ${esc(time(m.ts))}</div>
      <div class="oracle-card-head"><span class="oracle-card-title" title="${esc(a.title)}">${esc(a.title)}</span><span class="pill pill-${esc(v.pill)}">${esc(v.label)}</span></div>
      <dl class="oracle-card-fields small">${field(esc(t('oracle.card_change')), a.change)}${field(esc(t('oracle.card_where')), a.where)}${field(esc(t('oracle.card_backup')), a.backup)}${field(esc(t('oracle.card_why')), a.why)}</dl>
      <div class="oracle-card-from small${v.fromContent ? ' warn' : ' muted'}">${v.auto ? `<span class="badge warn">${t('oracle.night_watch')}</span> ${t('oracle.done_without_asking')} ` : ''}${esc(v.requester)}</div>
      ${a.result ? `<div class="oracle-card-result small${a.result.ok ? '' : ' error'}">${esc(a.result.text)}</div>` : ''}
      ${v.canDo || v.canUndo ? `<div class="row oracle-card-actions">
        ${v.canDo ? `<button class="btn primary sm" type="button" data-oracle-act="${esc(a.id)}">${t('oracle.do_it')}</button><button class="btn ghost sm" type="button" data-oracle-dismiss="${esc(a.id)}">${t('common.dismiss')}</button>` : ''}
        ${v.canUndo ? `<button class="btn ghost sm" type="button" data-oracle-undo="${esc(a.id)}" title="${t('oracle.put_back_the_backup_taken_before')}">${t('common.undo')}</button>` : ''}
      </div>` : ''}
    </div>`;
  }
  // the morning summary's Undo buttons, for the actions that can still be undone
  function summaryUndoHtml(m) {
    const cards = or.messages.filter((x) => x.kind === 'action' && (m.actions || []).includes(x.action?.id) && x.action.result?.undoable);
    return cards.length ? `<div class="row oracle-card-actions">${cards.map((x) => `<button class="btn ghost sm oracle-cut" type="button" data-oracle-undo="${esc(x.action.id)}" title="${t('oracle.undo_title', { title: esc(x.action.title) })}">${t('oracle.undo')} ${esc(x.action.title)}</button>`).join('')}</div>` : '';
  }
  // the Night watch (its form, or its strip while on) and the runs watched or muted
  function opsHtml(w) {
    const nw = M.nightWatchView(or.service?.nightWatch, { fmtTime: time });
    const parts = [];
    if (or.nightForm) {
      const f = or.nightForm;
      parts.push(`<form class="oracle-night-form" data-oracle-night-form>
        <div class="field">
          <label for="oracle-night-until-${w}">${t('oracle.night_watch_until')}</label>
          <input type="datetime-local" id="oracle-night-until-${w}" class="oracle-night-until" value="${esc(f.until || '')}"${f.saving ? ' disabled' : ''} />
          <div class="hint">${t('oracle.until_then_the_oracle_fixes_what')}</div>
          ${f.error ? `<p class="error small">${esc(f.error)}</p>` : ''}
        </div>
        <div class="row"><button class="btn primary sm" type="submit"${f.saving ? ' disabled' : ''}>${t('oracle.start')}</button><button class="btn ghost sm" type="button" data-oracle-night-cancel>${t('common.cancel')}</button></div>
      </form>`);
    } else if (nw.active) {
      parts.push(`<div class="row oracle-ops-row"><span class="badge warn" title="${t(nw.selfHealing ? 'oracle.repairs_that_keep_the_roadmap_going_turn_off' : 'oracle.repairs_that_keep_the_roadmap_going')}">${esc(nw.label)}</span><span class="spacer"></span>${nw.selfHealing ? '' : `<button class="btn ghost sm" type="button" data-oracle-night-off>${t('oracle.turn_off')}</button>`}</div>`);
    }
    // the runs and roadmaps watched, the runs muted: one compact row (the full id on hover)
    const watching = (or.wake?.watching || []).map((x) => {
      const name = x.runId ? x.runId : `roadmap of ${x.projectId}`;
      return `<button class="btn ghost sm oracle-cut" type="button" data-oracle-unwatch="${esc(JSON.stringify(x.runId ? { runId: x.runId } : { projectId: x.projectId }))}" title="${t('oracle.watching_name_its_events_wake_the', { name: esc(name) })}">${esc(name)} ×</button>`;
    });
    const muted = (or.wake?.muted || []).map((id) => `<button class="btn ghost sm oracle-cut" type="button" data-oracle-mute="${esc(id)}" data-on="0" title="${t('oracle.muted_id_s_events_do_not', { id: esc(id) })}">${esc(id)} ×</button>`);
    if (watching.length || muted.length) {
      parts.push(`<div class="row oracle-ops-row small">${watching.length ? `<span class="muted">${t('oracle.watching')}</span>${watching.join('')}` : ''}${muted.length ? `<span class="muted">${t('oracle.muted')}</span>${muted.join('')}` : ''}</div>`);
    }
    if (or.wake?.wakeScope === 'off') parts.push(`<div class="muted small">${t('oracle.run_events_do_not_wake_the')}</div>`);
    return parts.join('');
  }
  // an answer's "Use this text" belongs to the gate its question was about
  function refAt(all, i) {
    for (let j = i; j >= 0; j--) if (all[j].role === 'user') return all[j].context?.ref || '';
    return '';
  }
  // the conversation's own parts around the shared chat's messages (#274)
  // the Home redesign (2026-11-28): one sentence, the whole description one click away
  const emptyHtml = () => `<div class="svc-empty small oracle-intro"><p>${t('oracle.intro_short')}</p><details class="oracle-intro-more"><summary class="muted">${t('oracle.what_the_oracle_can_do')}</summary><p class="muted">${t('oracle.the_oracle_keeps_one_conversation_for')}</p></details></div>`;
  const pendingHtml = (f) => `<div class="sup-wmsg user"><div class="sup-wmsg-meta">${t('oracle.you_2')}</div><div class="oracle-text">${esc(or.pending || f.text)}</div>${or.drafts.images.length ? `<div class="oracle-thumbs">${or.drafts.images.map((i) => `<span class="oracle-thumb"><img src="${esc(i.dataUrl)}" alt="" /></span>`).join('')}</div>` : ''}</div>`;
  // the questions waiting for the one in flight (#183), and an error of the Oracle's own buttons
  const afterHtml = () => or.queue.map(({ q, context }) => `<div class="sup-wmsg user oracle-queued"><div class="sup-wmsg-meta">${t('oracle.you')} <span class="badge">${t('oracle.queued')}</span>${context ? ` · <span class="muted" title="${esc(context.label)}">${esc(context.label)}</span>` : ''}</div><div class="oracle-text">${esc(q)}</div></div>`).join('')
    + (or.error ? `<div class="sup-wmsg system error"><div class="sup-wmsg-meta">${t('oracle.now')}</div><div>${esc(or.error)}</div></div>` : '');
  function noticeHtml(v) {
    if (v.state === 'paused') {
      const f = budgetFigures(v.today || {}, v.today?.unit === 'tokens');
      return `<div class="oracle-notice-box"><span class="badge warn">${I18n.t('oracle.paused_by_budget')}</span> <span>${I18n.t('oracle.spent_spentusd_of_limitusd_today', { spentUsd: esc(f.spent), limitUsd: esc(f.limit) })} <a href="#" data-oracle-settings>${I18n.t('oracle.raise_it_in_settings')}</a>${I18n.t('oracle.or_it_resumes_tomorrow')}</span></div>`;
    }
    if (v.state === 'unavailable') {
      const o = v.owner;
      return `<div class="oracle-notice-box"><span class="badge">${t('oracle.unavailable')}</span> <span>${t('oracle.the_oracle_answers_in_another_app', { pid: esc(String(o.pid)), value: esc(o.host || '?'), value2: o.since ? `, since ${esc(time(o.since))}` : '' })}</span></div>`;
    }
    return '';
  }
  function memoryHtml(w) {
    const f = or.memory;
    if (!or.memoryOpen) return '';
    if (!f.editing) {
      return `<div class="oracle-memory-view"><div class="row oracle-memory-head"><b>${t('oracle.memory')}</b><span class="badge">${t('oracle.saved')}</span><span class="spacer"></span><button class="btn ghost sm" type="button" data-oracle-mem-edit>${t('oracle.edit')}</button><button class="btn ghost sm" type="button" data-oracle-mem-close>${t('common.close')}</button></div>
        <div class="oracle-memory-text small">${f.text.trim() ? esc(f.text) : `<span class="muted">${t('oracle.empty')}</span>`}</div></div>`;
    }
    return `<form class="oracle-memory-form" data-oracle-mem-form>
      <div class="field">
        <label for="oracle-mem-${w}">${t('oracle.memory')}</label>
        <textarea id="oracle-mem-${w}" class="oracle-mem-input" rows="8"${f.saving ? ' disabled' : ''}>${esc(f.draft)}</textarea>
        <div class="hint">${t('oracle.your_standing_decisions_e_g_ui')}</div>
        ${f.error ? `<p class="error small oracle-mem-error">${esc(f.error)}</p>` : ''}
      </div>
      <div class="row"><button class="btn primary sm" type="submit"${f.saving ? ' disabled' : ''}>${t('common.save')}</button><button class="btn ghost sm" type="button" data-oracle-mem-cancel>${t('common.cancel')}</button><span class="spacer"></span><button class="btn ghost sm" type="button" data-oracle-mem-import-open data-testid="oracle-memory-import-open" title="${t('oracle.add_standing_decisions_from_a_pasted')}"${f.importing ? ' aria-expanded="true"' : ''}>${t('oracle.import')}</button></div>
      ${f.importing ? `<div class="field oracle-mem-import" data-testid="oracle-memory-import">
        <label for="oracle-mem-import-${w}">${t('oracle.pasted_text')}</label>
        <textarea id="oracle-mem-import-${w}" class="oracle-mem-import-input" rows="4" placeholder="${t('oracle.e_g_a_claude_code_memory')}">${esc(f.importText || '')}</textarea>
        <div class="hint">${t('oracle.one_decision_per_line_headings_and')}</div>
        <div class="row"><button class="btn primary sm" type="button" data-oracle-mem-import>${t('oracle.import')}</button><button class="btn ghost sm" type="button" data-oracle-mem-import-cancel>${t('common.cancel')}</button></div>
      </div>` : ''}
    </form>`;
  }
  // #244: the model every turn uses, and whether the last turn started a fresh session or resumed it

  function statusHtml() {
    const s = or.service;
    if (!s?.model) return '';
    const session = s.sessionMode === 'fresh' ? t('oracle.fresh_session') : s.sessionMode === 'resumed' ? t('oracle.resumed_session') : '';
    const title = [s.model, session, s.effort].filter(Boolean).join(' · ');
    return `<span class="badge" data-testid="oracle-model" title="${esc(title)}">${esc(Robots.plaqueFor(s.model))} ${window.Icons.icon('info')}</span>`;
  }

  function footHtml(v) {
    const today = v.today;
    // #143: a daily cap in tokens only (or the one that paused it) reads in tokens
    const f = budgetFigures(today || {}, !!today?.limitTokens && (today.unit === 'tokens' || !today.limitUsd));
    const budget = !today ? '' : f.limit ? t('oracle.foot_budget', { spentUsd: f.spent, limitUsd: f.limit }) : t('oracle.foot_no_cap', { spentUsd: f.spent });
    return simulationMode() ? t('oracle.foot_simulated') : budget;
  }
  // #274: the turn a surface shows without having sent it: the other surface's question in flight, or
  // the Oracle's own turn
  function turnElsewhere(w) {
    if (or.pending) return or.liveIn === w ? null : { text: or.pending, since: or.pendingSince };
    return or.service?.busy ? { since: or.busySince } : null;
  }
  // the Home redesign (2026-11-28): a surface's field and Send in the interface language at every draw (they were
  // written once, as the page loaded, before the chosen language applied)
  function localizeForm(w) {
    const input = $(`#oracle-q-${w}`);
    if (input && input.placeholder !== t('oracle.ask_the_oracle')) input.placeholder = t('oracle.ask_the_oracle');
    const label = $(`#oracle-q-label-${w}`);
    if (label && label.textContent !== t('oracle.your_question')) label.textContent = t('oracle.your_question');
    const hint = $(`#oracle-hint-${w}`);
    if (hint && hint.textContent !== t('oracle.question_hint')) hint.textContent = t('oracle.question_hint');
    const send = $(`#oracle-chat-${w} .oracle-send`);
    if (send && !send.querySelector('*') && send.textContent !== t('agent_chat.send')) send.textContent = t('agent_chat.send');
  }

  function paintBudget(w, v) {
    const foot = $(`#oracle-foot-${w}`);
    foot.title = footHtml(v);
    const day = v.today || {};
    const tokens = !!day.limitTokens && (day.unit === 'tokens' || !day.limitUsd);
    const f = budgetFigures(day, tokens);
    const pct = tokens ? day.spentTokens / day.limitTokens : day.spentUsd / day.limitUsd;
    foot.textContent = simulationMode() ? t('oracle.sim_short') : v.today ? t('oracle.today_short', { amount: f.limit ? t('oracle.today_limit', f) : f.spent }) : '';
    if (!simulationMode() && f.limit && Number.isFinite(pct)) foot.style.setProperty('--oracle-spent', Math.min(100, 100 * pct) + '%');
    else foot.style.removeProperty('--oracle-spent');
  }

  function surfaceLabel() {
    const project = !or.window && onDashboard() && state.projects?.find((p) => p.id === window.CurrentProject?.get());
    return project ? t('oracle.project_name', { name: project.name }) : screen();
  }

  function render() {
    const v = view();
    // a failed answer keeps its question in the input, once
    const last = or.messages.at(-1);
    if (v.state === 'error' && v.resendText && !or.drafts.text && last && or.refilledFor !== last.id) { or.refilledFor = last.id; setDraftText(v.resendText); }
    const where = surfaceLabel();
    // a turn the Oracle answers on its own (the service is busy, no send here) runs since it was first seen
    if (!or.service?.busy) or.busySince = null; else if (!or.busySince) or.busySince = Date.now();
    for (const w of ALL_SURFACES) {
      if (!shownIn(w) || !chats[w]) continue;
      const chat = chats[w];
      paintNews(w);
      chat.update({ messages: conversation(), turn: turnElsewhere(w) });
      localizeForm(w);
      const memBox = $(`#oracle-memory-${w}`);
      const editingHere = memBox.querySelector('textarea');
      // the form is redrawn on its own changes only, never while typing
      if (!editingHere || !or.memory.editing || or.memory.saving || or.memory.error !== memBox.dataset.error || String(or.memory.rev || 0) !== memBox.dataset.rev) {
        memBox.innerHTML = memoryHtml(w);
        memBox.dataset.error = or.memory.error || '';
        memBox.dataset.rev = String(or.memory.rev || 0);
      }
      memBox.classList.toggle('hidden', !or.memoryOpen);
      // the Night watch form is redrawn on its own changes only, never while picking the time
      const ops = $(`#oracle-ops-${w}`);
      const nf = or.nightForm;
      const key = nf ? `form:${nf.saving ? 1 : 0}:${nf.error || ''}` : 'strip';
      if (!nf || !(ops.querySelector('[data-oracle-night-form]') && ops.dataset.key === key)) ops.innerHTML = opsHtml(w);
      ops.dataset.key = key;
      ops.classList.toggle('hidden', !ops.innerHTML.trim());
      // while on, the strip's Turn off is the control
      const nightOn = M.nightWatchView(or.service?.nightWatch).active;
      /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('[data-oracle-night]')).forEach((b) => (b.disabled = nightOn || v.state === 'unavailable'));
      $(`#oracle-screen-${w}`).textContent = where;
      $(`#oracle-screen-${w}`).title = where;
      $(`#oracle-status-${w}`).innerHTML = statusHtml();
      $(`#oracle-notice-${w}`).innerHTML = noticeHtml(v);
      $(`#oracle-context-${w}`).innerHTML = or.context ? `<span class="oracle-context-chip" data-testid="oracle-context-chip" title="${esc(or.context.label)}"><span class="oracle-cut">${esc(or.context.label)}</span><button class="icon-btn" type="button" data-oracle-uncontext aria-label="${t('oracle.remove_the_gate_context')}" title="${t('oracle.remove_the_gate_context_the_next')}">${window.Icons.icon('close')}</button></span>` : '';
      const starters = or.context?.starters?.length ? or.context.starters : null;
      const startersOn = v.state !== 'unavailable' && (v.chipsEnabled || v.state === 'answering');
      $(`#oracle-starters-${w}`).innerHTML = starters
        ? starters.map((q) => `<button class="chip" type="button" data-oracle-q="${esc(q)}"${startersOn ? '' : ' disabled'}>${esc(q)}</button>`).join('') : '';
      $(`#oracle-chips-${w}`).innerHTML = !starters && v.state !== 'unavailable' && M.conversationStart(or.messages)
        ? suggestions().map((q) => `<button class="chip" type="button" data-testid="oracle-suggestion" data-oracle-q="${esc(q)}"${v.chipsEnabled ? '' : ' disabled'}>${esc(q)}</button>`).join('') : '';
      $(`#oracle-thumbs-${w}`).innerHTML = v.attachments.map((i) => `<span class="oracle-thumb draft" title="${esc(i.name || t('oracle.pasted_image'))}"><img src="${esc(i.dataUrl)}" alt="${t('oracle.pasted_image')}" /><button class="icon-btn" type="button" data-oracle-unpaste="${esc(i.id)}" title="${t('oracle.remove_this_image')}" aria-label="${t('oracle.remove_this_image')}">${window.Icons.icon('close')}</button></span>`).join('');
      chat.form.classList.toggle('hidden', v.state === 'unavailable');
      // Send and the text box follow the state (paused, unavailable, answering); the chips just redrawn get the busy lock
      chat.refresh();
      const input = $('#oracle-q-' + w);
      input.title = t('oracle.question_hint') + ' ' + t('oracle.foot_each_message');
      chat.form.querySelector('.oracle-clip').disabled = !v.inputEnabled;
      const sendButton = chat.form.querySelector('.oracle-send');
      if (sendButton) {
        sendButton.setAttribute('aria-label', t('agent_chat.send'));
        sendButton.innerHTML = window.Icons.icon('arrow-up');
      }
      const pe = $(`#oracle-paste-error-${w}`);
      pe.textContent = or.pasteError || '';
      pe.classList.toggle('hidden', !or.pasteError);
      paintBudget(w, v);
    }
    markRead();
    window.dispatchEvent(new CustomEvent('nav-oracle-refresh', { detail: v.unread }));
    window.GateOracle?.paint?.();
    window.AgentsWindow?.changed?.();
  }
  // ---- the drawer and the dock -------------------------------------------------------------
  // side: beside the screen (#183, a gate stays answerable on the left): no backdrop, the content narrows.
  // A screen drawn to narrow with it (#929: Settings › Agents and accounts) marks itself data-oracle-beside: it opens beside it
  const wantsSide = () => [...document.querySelectorAll('.content [data-oracle-beside]')].some((el) => /** @type {HTMLElement} */ (el).offsetParent !== null);

  function openDrawer({ side = wantsSide(), news = false } = {}) {
    selectTab(onDashboard() ? 'dock' : 'drawer', news);
    if (onDashboard()) { setDock(true); render(); $(news ? '[data-oracle-news="dock"]' : '#oracle-q-dock')?.focus({ preventScroll: true }); return; }
    or.drawer = true;
    $('#oracle-drawer').classList.add('open');
    $('#oracle-drawer').classList.toggle('side', side);
    $('.shell')?.classList.toggle('oracle-side', side);
    $('#oracle-drawer').setAttribute('aria-hidden', 'false');
    $('#oracle-backdrop').classList.toggle('hidden', side);
    render();
    const loading = load();
    setTimeout(() => { if (or.drawer) $(newsOpen.has('drawer') ? '[data-oracle-news="drawer"]' : '#oracle-q-drawer')?.focus({ preventScroll: true }); }, 200);
    return loading;
  }

  function closeDrawer() {
    if (!or.drawer) return;
    selectTab('drawer', false);
    or.drawer = false;
    $('#oracle-drawer').classList.remove('open', 'side');
    $('.shell')?.classList.remove('oracle-side');
    $('#oracle-drawer').setAttribute('aria-hidden', 'true');
    $('#oracle-backdrop').classList.add('hidden');
    drawerTrigger?.focus({ preventScroll: true });
    drawerTrigger = null;
    chats.drawer?.showLatest(); // #660: the earlier messages asked for leave with the conversation
    render();
  }
  // #660: Home's dock opened or closed (one click on its head's toggle; remembered on this computer).

  function setDock(open) {
    const changed = or.dock !== open;
    if (changed) {
      if (!open) { $('#view-dashboard').classList.remove('oracle-wide'); $('.oracle-expand')?.setAttribute('aria-pressed', 'false'); }
      or.dock = open;
      try { localStorage.setItem(M.DOCK_KEY, open ? 'open' : 'closed'); } catch { /* storage unavailable */ }
      if (!open && chats.dock) { chats.dock.update({ messages: [] }); chats.dock.showLatest(); }
    }
    paintDock();
    if (changed) render();
  }
  function paintDock() {
    $('#oracle-dock')?.classList.toggle('closed', !or.dock);
    $('#view-dashboard')?.classList.toggle('oracle-dock-closed', !or.dock);
    const b = $('[data-oracle-dock-toggle]');
    if (!b) return;
    b.setAttribute('aria-expanded', String(or.dock));
    b.title = t(or.dock ? 'oracle.dock_close' : 'oracle.dock_open');
    b.setAttribute('aria-label', b.title);
    b.innerHTML = window.Icons.icon(or.dock ? 'close' : 'chevron-left');
  }
  // #183: the chat about something on screen (a gate): its context chip and starters, the drawer beside it
  // #271: a context with a first `question` (a failed roadmap item) asks it at once, once the chat is
  // loaded (a chat that could not load shows its error, nothing is asked); while the Oracle answers
  // another question it waits in line with its context (ask)

  function openWith(context) {
    or.context = context || null;
    const loading = openDrawer({ side: true });
    if (context?.question) Promise.resolve(loading).then(() => { if (or.loaded && or.context === context) ask(context.question); });
  }
  const iconLabel = (attr, key) => `data-i18n-${attr}="${key}" ${attr}="${esc(t(key))}"`;
  const OPEN_WINDOW_BUTTON = `<button class="icon-btn" type="button" data-agents-window="oracle" data-testid="agent-chat-open-window" ${iconLabel('title', 'oracle.open_in_a_window_ctrl_shift')} ${iconLabel('aria-label', 'oracle.open_the_oracle_in_a_window')}>${window.Icons.icon('open')}</button>`;
  const surfaceHtml = (w) => `
    <div class="drawer-head oracle-head">
      <div class="oracle-who">${avatar()}
        <div class="sup-head">
          <h2 class="drawer-title oracle-title" data-i18n="oracle.oracle_2">${t('oracle.oracle_2')}</h2>
          <div class="muted small oracle-cut" id="oracle-screen-${w}"></div>
        </div>
      </div>
      <div class="row">
        <button class="icon-btn" type="button" data-oracle-night data-testid="oracle-night-watch" ${iconLabel('aria-label', 'oracle.night_watch')} ${iconLabel('title', 'oracle.night_watch')}>${window.Icons.icon('moon')}</button>
        <button class="icon-btn" type="button" data-oracle-memory ${iconLabel('aria-label', 'oracle.memory')} ${iconLabel('title', 'oracle.memory')}>${window.Icons.icon('layers')}</button>
        ${w === 'dock' ? `<button type="button" class="icon-btn oracle-expand" aria-pressed="false" ${iconLabel('title', 'oracle.widen')} ${iconLabel('aria-label', 'oracle.widen')}>${window.Icons.icon('expand')}</button>` : w === WINDOW ? '' : OPEN_WINDOW_BUTTON}
        ${w === 'dock' ? '<button class="icon-btn oracle-dock-toggle" type="button" data-oracle-dock-toggle data-testid="oracle-dock-toggle"></button>' : ''}
        ${w === 'drawer' ? `<button id="btn-oracle-close" data-testid="oracle-close" class="icon-btn" type="button" ${iconLabel('aria-label', 'oracle.close_esc')} ${iconLabel('title', 'oracle.close_esc')}>${window.Icons.icon('close')}</button>` : ''}
      </div>
    </div>
    <div class="oracle-switch">
      <button type="button" aria-pressed="false" data-testid="oracle-activity" data-oracle-news="${w}"><span data-i18n="oracle.activity_tab">${t('oracle.activity_tab')}</span><span class="oracle-counter"></span></button>
      <button type="button" aria-pressed="true" data-testid="oracle-conversation" data-oracle-chat="${w}" data-i18n="oracle.chat_tab">${t('oracle.chat_tab')}</button>
    </div>
    <div id="oracle-updates-${w}" class="oracle-news-list hidden">
      <div class="oracle-news-notifications">
        <button class="btn sm ghost" type="button" data-oracle-notifications data-testid="oracle-notifications" aria-expanded="false" data-i18n="oracle.notifications">${t('oracle.notifications')}</button>
      </div>
      <div id="oracle-events-${w}"></div>
    </div>
    <div id="oracle-chat-${w}" class="drawer-body svc-body oracle-body"></div>`;

  function mountChat(w) {
    const chat = window.AgentChat.create($(`#oracle-chat-${w}`), {
      agent: 'Oracle',
      ...(w === WINDOW ? { agentId: 'oracle' } : {}),
      ids: { messages: `oracle-log-${w}`, input: `oracle-q-${w}` },
      classes: { messages: 'svc-log oracle-log', form: 'svc-form', input: 'svc-input oracle-input', send: 'oracle-send', live: 'oracle-live' },
      placeholder: t('oracle.ask_the_oracle'),
      renderMessage: (m, i, all) => messageHtml(m, refAt(all, i), i, all),
      emptyHtml,
      pendingHtml,
      afterHtml,
      onRender: (log, added) => added.forEach((el) => el.querySelectorAll('.oracle-md').forEach(decorate)),
      onInput: setDraftText,
      canSend: () => view().ready,
      inputEnabled: () => view().inputEnabled,
      hasDraft: () => or.drafts.images.length > 0,
      onPaste,
      send: (q) => send(q, w),
      onStop: () => api.cancelChatTurn('oracle', '').catch((err) => { or.error = errMsg(err); render(); }),
      onDone: renderAndSendQueued,
    });
    chat.slot('top').innerHTML = `<div id="oracle-memory-${w}" class="oracle-memory hidden" data-testid="oracle-memory"></div>
      <div id="oracle-ops-${w}" class="oracle-ops hidden"></div>`;
    chat.slot('pills').innerHTML = `<div id="oracle-notice-${w}" class="oracle-notice"></div>
      <div id="oracle-chips-${w}" class="svc-chips"></div>`;
    const tools = chat.slot('actions');
    tools.innerHTML = `<button type="button" class="icon-btn oracle-clip" ${iconLabel('aria-label', 'oracle.upload_image')} ${iconLabel('title', 'oracle.upload_image')}>${window.Icons.icon('paperclip')}</button><input type="file" hidden multiple accept="image/*" ${iconLabel('aria-label', 'oracle.upload_image')}>`;
    const picker = tools.querySelector('input');
    tools.querySelector('button').onclick = () => picker.click();
    picker.onchange = async () => { const files = [...picker.files]; picker.value = ''; if (files.length) attach(await Promise.all(files.map(readFile))); };
    chat.slot('compose').innerHTML = `<div id="oracle-thumbs-${w}" class="oracle-thumbs"></div>
      <div id="oracle-context-${w}" class="oracle-context"></div>
      <label for="oracle-q-${w}" id="oracle-q-label-${w}" class="sr-only">${t('oracle.your_question')}</label>`;
    $(`#oracle-q-${w}`)?.removeAttribute('aria-label');
    chat.slot('foot').innerHTML = `<p id="oracle-hint-${w}" class="sr-only" data-testid="oracle-question-hint">${t('oracle.question_hint')}</p>
      <div id="oracle-starters-${w}" class="svc-chips oracle-starters" role="group" aria-label="${t('oracle.suggested_questions_about_the_gate')}"></div>
      <p id="oracle-paste-error-${w}" class="error small oracle-paste-error hidden"></p>
      <div class="oracle-budget"><p id="oracle-foot-${w}" class="muted small svc-note"></p><div class="small oracle-status" id="oracle-status-${w}"></div></div>`;
    chats[w] = chat;
  }
  function bindOps() {
    /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('[data-oracle-notifications]')).forEach((b) => {
      b.onclick = () => Actions.call('openOracleNotifications', b, b.parentElement);
    });
    /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('[data-oracle-memory]')).forEach((b) => (b.onclick = () => (or.memoryOpen && or.memory.editing ? null : openMemory())));
    /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('[data-oracle-night]')).forEach((b) => (b.onclick = () => {
      if (M.nightWatchView(or.service?.nightWatch).active) return;
      selectTab(activeSurface(), false);
      or.nightForm = or.nightForm ? null : { until: M.defaultNightEnd(new Date(), TimeZone.current()), saving: false, error: null };
      render();
      if (or.nightForm) /** @type {HTMLElement | null} */ (document.querySelector(`#oracle-night-until-${or.window ? WINDOW : or.drawer ? 'drawer' : 'dock'}`))?.focus({ preventScroll: true });
    }));
  }
  window.AgentsWindow?.register({
    id: 'oracle',
    name: 'Oracle',
    order: 1,
    color: '#1E3A8A',
    avatar: () => Robots.svg('oracle', 'idle', { bubble: false, plaque: '' }),
    mount(el) {
      el.innerHTML = surfaceHtml(WINDOW);
      mountChat(WINDOW);
      bindOps();
      or.window = true;
      render();
      if (!or.loaded) load();
      setTimeout(() => $(`#oracle-q-${WINDOW}`)?.focus({ preventScroll: true }), 50);
    },
    unmount() {
      or.window = false;
      delete chats[WINDOW];
    },
    unread: () => view().unread,
    busy: () => !!(or.pending || or.service?.busy),
    header: () => ({
      model: or.service?.model || '',
      cost: or.messages.reduce((a, m) => a + (m.costUsd || 0), 0),
      tokens: or.messages.some((m) => m.tokens != null) ? or.messages.reduce((a, m) => a + (Number(m.tokens) || 0), 0) : null,
    }),
  });
  registerView({
    id: 'oracle',
    modals: () => `
  <div id="oracle-backdrop" class="drawer-backdrop sup-backdrop hidden"></div>
  <aside id="oracle-drawer" class="drawer sup-drawer oracle-drawer" aria-hidden="true" aria-label="${t('oracle.oracle_2')}">${surfaceHtml('drawer')}</aside>`,
    mount() {
      // Anchor the drawer and its backdrop below the header even when the toolbar wraps.
      $('.shell').append($('#oracle-backdrop'), $('#oracle-drawer'));
      const dash = $('#view-dashboard');
      dash.classList.add('oracle-docked');
      (window.ViewRegistry?.draw || ((box, html) => box.insertAdjacentHTML('beforeend', html())))(dash, () => `<aside id="oracle-dock" class="card oracle-dock" aria-label="${t('oracle.oracle_2')}">${surfaceHtml('dock')}</aside>`);
      // Home's Overview shows the dock: the drawer closes there
      SURFACES.forEach(mountChat);
      const expand = dash.querySelector('.oracle-expand');
      expand.onclick = () => expand.setAttribute('aria-pressed', String(dash.classList.toggle('oracle-wide')));
      selectTab('dock', true);
      paintDock();
      const dashView = viewRegistry.get('dashboard');
      const showDash = dashView.show;
      dashView.show = () => { showDash(); closeDrawer(); render(); };
      $('#btn-oracle-close').onclick = closeDrawer;
      $('#oracle-backdrop').onclick = closeDrawer;
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && or.drawer) closeDrawer(); });
      bindOps();
      // #273: the messages' times follow the chosen zone, in the surfaces not shown too (render skips
      // them, and coming back to one does not redraw it); #660: a closed dock draws none (opening it draws them)
      TimeZone.onChange(() => {
        for (const w of ALL_SURFACES) if (w !== 'dock' || or.dock) chats[w]?.update({ messages: conversation(), turn: turnElsewhere(w) });
        render();
      });
      document.addEventListener('input', (/** @type {Event & { target: any }} */ e) => {
        if (e.target.classList?.contains('oracle-mem-input')) or.memory = { ...or.memory, draft: e.target.value };
        if (e.target.classList?.contains('oracle-mem-import-input')) or.memory = { ...or.memory, importText: e.target.value };
        if (e.target.classList?.contains('oracle-night-until') && or.nightForm) or.nightForm = { ...or.nightForm, until: e.target.value };
      });
      document.addEventListener('submit', (/** @type {Event & { target: any }} */ e) => {
        if (e.target.matches?.('[data-oracle-mem-form]')) { e.preventDefault(); saveMemory(); }
        if (e.target.matches?.('[data-oracle-night-form]')) { e.preventDefault(); startNightWatch(); }
      });
      api.onOracleChanged?.(reloadSoon);
      // #180: the question in flight, as the service reports it
      api.onChatProgress?.((p) => {
        if (p?.chat !== 'oracle') return;
        // #263: a question sent from the other window: shown as a turn started elsewhere until its
        // end, when oracle:changed reloads the conversation (reloadSoon)
        let started = false;
        if (!or.live) {
          if (p.phase === 'end' || or.pending) return;
          Object.assign(or, { pending: '…', pendingSince: Date.now(), liveIn: null, live: window.LiveTurn.create({ agent: t('oracle.oracle_2') }), elsewhere: true });
          started = true;
        }
        window.LiveTurn.apply(or.live, p);
        // a turn started elsewhere has no surface of its own: every mounted chat shows its steps
        for (const c of or.liveIn ? [chats[or.liveIn]] : Object.values(chats)) c?.setLiveTurn(or.live);
        if (started) render();
        // Reload the conversation and send queued questions when a turn from another window ends.
        if (p.phase === 'end' && or.elsewhere) { Object.assign(or, { pending: null, live: null, liveIn: null, elsewhere: false }); load(); }
      });
      document.addEventListener('click', (e) => {
        const t = /** @type {EventTarget & { closest(selector: string): (HTMLElement & { disabled?: boolean, target?: string }) | null }} */ (e.target);
        const tab = t.closest('[data-oracle-chat], [data-oracle-news]');
      if (tab) { selectTab(tab.dataset.oracleChat || tab.dataset.oracleNews, !!tab.dataset.oracleNews); render(); return; }
      const chip = t.closest('[data-oracle-q]');
        if (chip) { ask(chip.dataset.oracleQ); return; }
        if (t.closest('[data-oracle-dock-toggle]')) { setDock(!or.dock); if (or.dock) $('#oracle-q-dock')?.focus({ preventScroll: true }); return; }
        if (t.closest('[data-oracle-uncontext]')) { or.context = null; render(); return; }
        const use = t.closest('[data-oracle-use-text]');
        if (use) { window.GateOracle?.useText(use.dataset.oracleUseText, use.dataset.text); return; }
        const un = t.closest('[data-oracle-unpaste]');
        if (un) { or.drafts.images = M.removeImage(or.drafts.images, un.dataset.oracleUnpaste); or.pasteError = null; render(); return; }
        if (memoryClick(t)) return;
        const act = t.closest('[data-oracle-act]');
        if (act) { act.disabled = true; doAction(act.dataset.oracleAct); return; }
        const dismiss = t.closest('[data-oracle-dismiss]');
        if (dismiss) { dismissAction(dismiss.dataset.oracleDismiss); return; }
        const undoBtn = t.closest('[data-oracle-undo]');
        if (undoBtn) { undoAction(undoBtn.dataset.oracleUndo); return; }
        const runLink = t.closest('[data-oracle-open-run]');
        if (runLink) { e.preventDefault(); openRun(runLink.dataset.oracleOpenRun); return; }
        const requestLink = t.closest('[data-oracle-open-request]');
        if (requestLink) { e.preventDefault(); openRequest({ ...requestLink.dataset }); return; }
        const mute = t.closest('[data-oracle-mute]');
        if (mute) { setWatch(() => api.muteOracleRun({ runId: mute.dataset.oracleMute, on: mute.dataset.on === '1' })); return; }
        const unwatch = t.closest('[data-oracle-unwatch]');
        if (unwatch) { setWatch(() => api.oracleWatch({ ...JSON.parse(/** @type {string} */ (unwatch.dataset.oracleUnwatch)), on: false })); return; }
        if (t.closest('[data-oracle-night-cancel]')) { or.nightForm = null; render(); return; }
        if (t.closest('[data-oracle-night-off]')) { stopNightWatch(); return; }
        if (t.closest('[data-oracle-settings]')) { e.preventDefault(); openSettings(); return; }
        const link = t.closest('[data-oracle-link]');
        if (link) { e.preventDefault(); follow(JSON.parse(/** @type {string} */ (link.dataset.oracleLink))); return; }
        const copy = t.closest('[data-oracle-copy]');
        if (copy) { api.clipboardWrite(copy.dataset.oracleCopy).then(() => { copy.title = I18n.t('oracle.copied'); }).catch(() => {}); return; }
        // any other link in an answer: not a navigation of the app's page
        const a = t.closest('.oracle-md a[href]');
        if (a && !a.target) e.preventDefault();
      });
      load();
    },
  });

  function toggle(trigger) {
    if ((or.drawer || dockShown()) && !newsOpen.has(activeSurface())) { selectTab(activeSurface(), true); render(); }
    else if (or.drawer) closeDrawer();
    else if (dockShown()) setDock(false);
    else {
      if (!onDashboard()) drawerTrigger = trigger;
      openDrawer({ news: true });
    }
  }
  window.OracleChat = { indicator, toggle, ask, attach, open: () => openDrawer({ news: true }), openWith, close: closeDrawer, reload: load, pendingRef: () => (or.pending ? or.pendingRef || '' : null) };
})();
