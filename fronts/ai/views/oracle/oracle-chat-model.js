// The Oracle's chat as pure state (#171), like views/runchat/run-chat-model.js: from the history
// (oracle:history), the service state (oracle:state) and the drafts, the drawer's state (empty,
// conversation, answering, error, paused, unavailable), the unread count, whether Send is
// enabled, the pasted images, the memory form, a message's meta line and where a link goes; and
// (#123) an action card's badge and buttons, a delegation's meta line and the Night watch; (#416) the run
// notices that finished together and whether the conversation is at its start (the suggestions);
// (#660) whether Home's dock is open.
// No DOM here: views/oracle/oracle.js renders it, a test feeds it plain objects.
// Browser: window.OracleChatModel; Node: module.exports.
(function (root) {
  const i18n = () => (typeof module === 'object' && module.exports ? require('@craftorio/shared/i18n') : root.I18n);
  const t = (...a) => i18n()?.t(...a) ?? a[0];
  // #387: the default cost of a meta line, in the interface language, in US$
  const defaultCost = (n) => i18n().formatCost(n, undefined, 4);
  // packages/engine/domains/oracle/oracle.js ATTACHMENT_LIMITS (the service checks them again)
  const LIMITS = Object.freeze({ maxBytes: 5 * 1048576, maxCount: 4 });
  const IMAGE_TYPES = ['image/gif', 'image/jpeg', 'image/png', 'image/webp'];
  // a run id (20261002-003425-77147dbf), an issue (#171, not an HTML entity), a run's file
  const RUN_ID = /\b\d{8}-\d{6}-[0-9a-f]{8}\b/g;
  const ISSUE = /(^|[^\w&/#])#(\d{1,6})\b/g;
  // #552: a local issue's key (L-3, RoadmapModel.issueLabel), not part of a longer word (URL-3, HTML-5)
  const LOCAL_ISSUE = /(^|[^\w-])(L-\d{1,6})\b/g;
  const RUN_FILE = /[\\/]runs[\\/](\d{8}-\d{6}-[0-9a-f]{8})[\\/]/;
  const ABS_PATH = /^(?:[A-Za-z]:[\\/]|\/)[^\s]*$/;

  // a failed wake-up (#123) is not a failed question: nothing to resend
  const isError = (m) => m?.role === 'system' && !!m.error && !m.wake;
  const ms = (t) => { const n = Date.parse(t || ''); return Number.isFinite(n) ? n : 0; };

  /** The Oracle's answers after the last read time (null: never read, all of them). */
  function unreadCount(messages = [], readAt = null) {
    const after = ms(readAt);
    return messages.filter((m) => m.role === 'oracle' && (!readAt || ms(m.ts) > after)).length;
  }

  /**
   * The drawer's state. `service`: oracle:state (or null before it loads); `pending`: the question
   * being sent; `error`: the last ask's thrown error; `drafts`: { text, images }.
   */
  function chatView({ messages = [], service = null, pending = null, error = null, drafts = {}, open = false } = {}) {
    const owner = service?.owner;
    const today = service?.today || null;
    let state = 'conversation';
    if (owner && !owner.self) state = 'unavailable';
    else if (pending || service?.busy) state = 'answering';
    else if (service?.paused) state = 'paused';
    else if (error || isError(messages.at(-1))) state = 'error';
    else if (!messages.length) state = 'empty';
    const blocked = state === 'unavailable' || state === 'paused';
    const ready = !blocked && state !== 'answering';
    const images = drafts.images || [];
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    return {
      state,
      unread: open ? 0 : unreadCount(messages, service?.readAt ?? null),
      canSend: ready && (!!String(drafts.text || '').trim() || images.length > 0),
      // #274: the shared chat's Send waits only for a turn or a block (an empty box sends nothing)
      ready,
      chipsEnabled: ready,
      inputEnabled: !blocked,
      attachments: images,
      // the error state keeps the question to resend: the thrown one, or the last one asked
      resendText: state === 'error' ? (error ? drafts.text || '' : lastUser?.text || '') : '',
      errorText: state === 'error' ? error || messages.at(-1).text : '',
      owner: state === 'unavailable' ? owner : null,
      today,
    };
  }

  /**
   * Adds pasted images ({ type, size, dataUrl }) to the drafts: non-images are skipped; one image
   * over the size cap, or more than the cap in all, adds nothing and returns an error.
   */
  function addImages(images = [], files = [], nextId = () => `img-${Math.random().toString(36).slice(2, 9)}`) {
    const pics = files.filter((f) => IMAGE_TYPES.includes(f?.type));
    if (!pics.length) return { images, error: null };
    const big = pics.find((f) => Number(f.size) > LIMITS.maxBytes);
    if (big) return { images, error: `The image is over ${LIMITS.maxBytes / 1048576} MB: nothing was added.` };
    if (images.length + pics.length > LIMITS.maxCount) return { images, error: `At most ${LIMITS.maxCount} images per message: nothing was added.` };
    return { images: [...images, ...pics.map((f) => ({ id: nextId(), type: f.type, size: Number(f.size) || 0, dataUrl: f.dataUrl, name: f.name || '' }))], error: null };
  }

  const removeImage = (images = [], id) => images.filter((i) => i.id !== id);

  // ---- the memory form: { text (saved), draft, editing, saving, error } ----------------------
  const memoryForm = (text = '') => ({ text, draft: text, editing: false, saving: false, error: null });
  const editMemory = (f) => ({ ...f, editing: true, draft: f.text, error: null });
  const cancelMemory = (f) => ({ ...f, editing: false, draft: f.text, error: null });
  /** Saves the draft with `save(text)` (oracle:saveMemory): the saved text, or the error with the draft kept. */
  async function saveMemory(f, save) {
    try {
      const out = await save(f.draft);
      const text = typeof out?.text === 'string' ? out.text : f.draft;
      return { ...f, text, draft: text, editing: false, saving: false, error: null };
    } catch (e) {
      return { ...f, editing: true, saving: false, error: String(e?.message || e) };
    }
  }

  // ---- messages ------------------------------------------------------------------------------
  const tokenTotal = (tokens = {}) => Object.values(tokens || {}).reduce((s, v) => s + (Number(v) || 0), 0);

  /** An Oracle message's meta parts: time · model or "simulated" · cost · tokens. */
  function metaParts(m, { fmtTime = (t) => t, fmtCost = defaultCost } = {}) {
    const tokens = tokenTotal(m.tokens);
    return [
      m.ts ? fmtTime(m.ts) : '',
      // #121: in the interface language
      m.simulated ? t('oracle_chat_model.simulated') : m.model || '',
      fmtCost(m.costUsd || 0),
      t('oracle_chat_model.tokens_n', { n: i18n().formatNumber(tokens) }),
    ].filter(Boolean);
  }

  // ---- part 2 (#123): action cards, delegations, wake-ups, the Night watch -------------------
  // status → pill (the shared status pill: .pill.pill-<pill>); its label oracle_chat_model.status_<status>, read at
  // the call so it follows the interface language (#41)
  const ACTION_STATUS = { proposed: 'cancelled', running: 'running', done: 'success', failed: 'failed', dismissed: 'idle', undone: 'idle' };
  // the agents the Oracle delegates to: their names oracle_chat_model.delegate_<id> (#121), read at the call
  const DELEGATES = { analyzer: 'analyzer', checker: 'checker', 'issue-draft': 'issue_draft', 'product-owner': 'product_owner', supervisor: 'supervisor' };

  /**
   * An action card's view: its status badge, who asked for it, and which buttons it shows.
   * `unavailable`: another app process owns the Oracle (this one is read-only).
   */
  function actionView(action = {}, { unavailable = false } = {}) {
    const status = action.status || 'proposed';
    const [label, pill] = ACTION_STATUS[status] ? [t(`oracle_chat_model.status_${status}`), ACTION_STATUS[status]] : [status, 'idle'];
    const preview = !!action.result?.preview;
    return {
      status,
      label: preview && status === 'done' ? t('oracle_chat_model.previewed') : label,
      pill: preview && status === 'done' ? 'idle' : pill,
      auto: !!action.result?.auto,
      fromContent: action.requestedBy === 'content',
      // #121: in the interface language
      requester: action.requestedBy === 'owner' ? t('oracle_chat_model.requester_owner')
        : action.requestedBy === 'content' ? t(action.source ? 'oracle_chat_model.requester_content_source' : 'oracle_chat_model.requester_content', { source: action.source })
          : t('oracle_chat_model.requester_oracle'),
      canDo: status === 'proposed' && !unavailable,
      canDismiss: status === 'proposed' && !unavailable,
      canUndo: status === 'done' && !!action.result?.undoable && !unavailable,
    };
  }

  /** A delegation's meta parts: the agent asked · cost · time (the cost before the long time). */
  function delegationParts(m, { fmtTime = (t) => t, fmtCost = defaultCost } = {}) {
    const agent = DELEGATES[m.to] ? t(`oracle_chat_model.delegate_${DELEGATES[m.to]}`) : m.to || t('oracle_chat_model.delegate_agent');
    return [t('oracle_chat_model.asked_the_agent', { agent }), fmtCost(m.costUsd || 0), m.ts ? fmtTime(m.ts) : ''].filter(Boolean);
  }

  /** The Night watch's view from oracle:state's nightWatch ({ on, until, active, selfHealing }); #278: under Self-healing it is on with no end time, and turned off in Settings. */
  function nightWatchView(nw = null, { fmtTime = (t) => t } = {}) {
    const active = !!nw?.active;
    const selfHealing = active && !!nw.selfHealing;
    return { active, selfHealing, until: active ? nw.until || null : null, label: selfHealing ? t('oracle_chat_model.self_healing_is_on') : active ? (nw.until ? t('oracle_chat_model.night_watch_until_until', { until: fmtTime(nw.until) }) : t('oracle_chat_model.night_watch_on')) : t('oracle_chat_model.night_watch_off') };
  }

  /** The default end of a Night watch: the next 07:00 in the owner's zone (#273, time-zone.js; unset: the computer's), as a datetime-local value. */
  function defaultNightEnd(now = new Date(), timeZone = null) {
    const TZ = typeof TimeZone !== 'undefined' ? TimeZone : require('@craftorio/shared/time-zone');
    return TZ.inputValue(TZ.nextAt(7, 0, timeZone, now), timeZone);
  }

  /** Where a link goes: { kind: 'run' | 'issue' | 'file' | 'path' | 'external' | 'none', ... }. */
  function linkTarget(href = '') {
    const h = String(href || '').trim();
    let m = /^(?:run:)?(\d{8}-\d{6}-[0-9a-f]{8})$/.exec(h);
    if (m) return { kind: 'run', runId: m[1] };
    m = /^#(\d+)$/.exec(h);
    if (m) return { kind: 'issue', number: Number(m[1]) };
    // #552: a local issue keeps its key as its number ("L-3"): BacklogActions.focusIssue searches it
    m = /^(L-\d+)$/.exec(h);
    if (m) return { kind: 'issue', number: m[1] };
    // https://github.com/o/n/issues/5, https://gitlab.com/g/n/-/merge_requests/5: the repository too
    m = /^(?:https?:\/\/[^/]+\/(.+?)|.*?)(?:\/-)?\/(?:issues|pull|merge_requests)\/(\d+)\/?$/.exec(h);
    if (m) return m[1] ? { kind: 'issue', number: Number(m[2]), repo: repoSlug(m[1]) } : { kind: 'issue', number: Number(m[2]) };
    if (/^https?:\/\//i.test(h)) return { kind: 'external', url: h };
    const p = h.replace(/^file:\/\/\/?/i, '');
    m = RUN_FILE.exec(p);
    if (m && ABS_PATH.test(p)) return { kind: 'file', path: p, runId: m[1] };
    if (ABS_PATH.test(p)) return { kind: 'path', path: p };
    return { kind: 'none' };
  }

  /** Splits plain text into text and link pieces (run ids, #issues, L-n local issues): [{ text } | { text, href }]. */
  function linkPieces(text = '') {
    const found = [];
    for (const m of text.matchAll(RUN_ID)) found.push({ at: m.index, end: m.index + m[0].length, href: m[0] });
    for (const m of text.matchAll(ISSUE)) {
      const at = m.index + m[1].length;
      found.push({ at, end: at + m[2].length + 1, href: `#${m[2]}` });
    }
    for (const m of text.matchAll(LOCAL_ISSUE)) {
      const at = m.index + m[1].length;
      found.push({ at, end: at + m[2].length, href: m[2] });
    }
    found.sort((a, b) => a.at - b.at);
    const out = [];
    let i = 0;
    for (const f of found) {
      if (f.at < i) continue;
      if (f.at > i) out.push({ text: text.slice(i, f.at) });
      out.push({ text: text.slice(f.at, f.end), href: f.href });
      i = f.end;
    }
    if (i < text.length) out.push({ text: text.slice(i) });
    return out;
  }

  /** owner/name of a repository (https://github.com/o/n.git, git@github.com:o/n, o/n), lower case. */
  function repoSlug(repo = '') {
    const m = /([^/:\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(String(repo || '').trim());
    return m ? `${m[1]}/${m[2]}`.toLowerCase() : '';
  }

  /**
   * The project whose Backlog a #<number> link opens: the one with the link's repository, else the
   * project of the run named in the same message (runProject: its id or name), else the only
   * project with a repository, else the current one (currentId).
   */
  function issueProject(target = {}, { projects = [], runProject = null, currentId = null } = {}) {
    const withRepo = projects.filter((p) => p.repo);
    const byRepo = target.repo && withRepo.find((p) => repoSlug(p.repo) === target.repo);
    if (byRepo) return byRepo.id;
    const byRun = runProject && projects.find((p) => p.id === runProject || p.name === runProject);
    if (byRun) return byRun.id;
    if (withRepo.length === 1) return withRepo[0].id;
    return currentId || null;
  }

  // #416: run notices posted within one wake-up window (packages/engine/domains/oracle/oracle-wake.js BATCH_MS) finished together
  const GROUP_MS = 30e3;
  const isRunNotice = (m) => m?.kind === 'notice' && !!m.issueKey;
  /**
   * #416: the run notices that finished together, drawn as one group: the group (its notices) at its
   * first notice, null at the others (drawn by the first), undefined when all[i] is not a run notice of an issue.
   */
  function noticeGroup(all = [], i = 0) {
    if (!isRunNotice(all[i])) return undefined;
    const together = (a, b) => isRunNotice(a) && isRunNotice(b) && Math.abs(ms(b.ts) - ms(a.ts)) <= GROUP_MS;
    if (i > 0 && together(all[i - 1], all[i])) return null;
    const group = [all[i]];
    for (let j = i + 1; j < all.length && together(all[j - 1], all[j]); j++) group.push(all[j]);
    return group;
  }

  /**
   * #416: why a run notice's run failed: the engine's text ends with "(<error>)." after the issue
   * (oracle-wake.js finishedNotice); '' when there is none (a success). Language-independent: it looks after the issue's title.
   */
  function noticeReason(m) {
    const text = String(m?.text || '');
    const after = [m?.issueTitle, m?.issueKey].filter(Boolean).map((s) => text.indexOf(s) + (text.includes(s) ? s.length : 0)).find((n) => n > 0) || 0;
    const open = text.indexOf('(', after);
    const close = text.lastIndexOf(')');
    return open >= 0 && close > open ? text.slice(open + 1, close).trim() : '';
  }

  /** #416: a conversation still at its start: no question asked and no answer yet (only run notices or wake-ups, or nothing). */
  const conversationStart = (messages = []) => !messages.some((m) => m.role === 'user' || m.role === 'oracle');

  // #660: whether Home's dock is open, from what this computer remembers (DOCK_KEY in localStorage):
  // closed unless the person opened it (a closed dock draws none of the history)
  const DOCK_KEY = 'craftorio.oracleDock';
  const dockOpen = (stored) => stored === 'open';

  const api = {
    actionView,
    addImages,
    cancelMemory,
    chatView,
    conversationStart,
    defaultNightEnd,
    delegationParts,
    DOCK_KEY,
    dockOpen,
    editMemory,
    issueProject,
    LIMITS,
    linkPieces,
    linkTarget,
    memoryForm,
    metaParts,
    nightWatchView,
    noticeGroup,
    noticeReason,
    removeImage,
    repoSlug,
    saveMemory,
    tokenTotal,
    unreadCount,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OracleChatModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
