// @ts-check
// Documents screen (#328, views/docs/docs.js): the writer's drawer ("Ask for a change") and the requests waiting in it.
// A request: { id, text, section, passage, selection, attachments?, error? }. Pure part (Node and page): requestFor({
// text, selection, markdown }) → the request with the `##` section holding the selection (DocsSections.split) and the
// passage; add / edit / remove → a NEW queue (ids unique strings; a blank text changes nothing); marked(selection,
// markdown) / locate(selection, markdown) (#567): a selection that waits keeps its lines' text and finds them again once
// the requests sent before it moved them; toggleQueue / close / closesOn: the drawer's state { panel, back }, collapsing
// the queue returns to the panel it was opened from, Esc closes. Page part: headerHtml (title · selection · queue toggle ·
// the close × last, tooltip "Close (Esc)"), queueHtml (each request with its section and passage, edit / remove; #567 sent
// by the screen, docs-requests.js: no button for it, a failed one says why and has its Try again).
// #858 changeOf({ commit, before, after, outside }) → the last request's change (the differing lines only, o.lastChange);
// lastChangeHtml(o) its card in the writer's chat (before / after, the lines left outside the selection, Undo).
// Uses app.js globals (esc, t).
// Browser: window.DocsWriter; Node: module.exports (add, changeOf, close, closesOn, edit, locate, marked, remove,
// requestFor, toggleQueue).
(function (root) {
  'use strict';

  /** @type {Record<string, any>} */
  const g = /** @type {Record<string, any>} */ (/** @type {unknown} */ (root)); // the page's window or Node's globalThis
  const sections = () => (typeof module === 'object' && module.exports ? require('./docs-sections.js') : g.DocsSections);

  /**
   * @typedef {{ start: number, end: number }} Lines
   * @typedef {{ file?: string, anchor?: string, lines?: Lines, passage?: string, context?: any, version?: string }} Selection
   * @typedef {{ id?: string, text: string, section?: string, passage?: string, selection?: Selection, attachments?: any[] }} Request
   * @typedef {{ panel?: string, back?: string | null }} DrawerState
   */

  /** @param {{ text?: string, selection?: Selection, markdown?: string }} args */
  function requestFor({ text, selection, markdown }) {
    const at = Number(selection?.lines?.start);
    const hit = (sections().split(markdown || '') || []).find((/** @type {any} */ s) => s.start <= at && at <= s.end);
    return { text: String(text || '').trim(), section: hit ? hit.title : '', passage: String(selection?.passage || '').trim(), selection };
  }

  /** @param {Request[]} queue */
  function nextId(queue) {
    const used = new Set((queue || []).map((q) => q.id));
    let n = (queue || []).length + 1;
    while (used.has(`q${n}`)) n += 1;
    return `q${n}`;
  }

  /** @param {Request[]} queue @param {Request} request */
  function add(queue, request) {
    const list = queue || [];
    const text = String(request?.text || '').trim();
    if (!text) return list.slice();
    return list.concat([{ ...request, text, id: nextId(list) }]);
  }

  /** @param {Request[]} queue @param {string} id @param {string} text */
  function edit(queue, id, text) {
    const clean = String(text || '').trim();
    return (queue || []).map((q) => (q.id === id && clean ? { ...q, text: clean, error: null } : q));
  }

  /** @param {Request[]} queue @param {string} id */
  const remove = (queue, id) => (queue || []).filter((q) => q.id !== id);

  /** @param {any} selection @param {string} markdown */
  function marked(selection, markdown) {
    const [start, end = start] = String(selection?.src || '').split('-').map(Number);
    return start ? { ...selection, block: String(markdown || '').split('\n').slice(start - 1, end).join('\n') } : selection;
  }
  // its lines where they are now (the nearest when the same text is there twice); as they were when the text itself changed
  /** @param {any} selection @param {string} markdown */
  function locate(selection, markdown) {
    if (!selection?.block) return selection;
    const rows = String(markdown || '').split('\n');
    const want = selection.block.split('\n');
    const was = Number(String(selection.src).split('-')[0]) - 1;
    const found = rows.map((_, n) => n).filter((n) => want.every((/** @type {string} */ r, /** @type {number} */ k) => rows[n + k] === r))
      .sort((a, b) => Math.abs(a - was) - Math.abs(b - was));
    return found.length ? { ...selection, src: `${found[0] + 1}-${found[0] + want.length}` } : selection;
  }

  /** @param {DrawerState} state */
  function toggleQueue(state) {
    if (state?.panel === 'queue') return { panel: state.back || 'closed', back: null };
    return { panel: 'queue', back: state?.panel || 'closed' };
  }

  /** @param {DrawerState} [_state] */
  const close = (_state) => ({ panel: 'closed', back: null });

  /** @param {{ key?: string }} e */
  const closesOn = (e) => e?.key === 'Escape';

  // #858 what one request changed: the lines that differ between the text before it and after it (the common lines
  // at both ends left out), its commit (the Undo) and the lines the writer changed outside the selection (not applied)
  /** @param {{ commit: string, before: string, after: string, outside?: number }} args */
  function changeOf({ commit, before, after, outside = 0 }) {
    const a = String(before ?? '').split('\n');
    const b = String(after ?? '').split('\n');
    let p = 0;
    while (p < a.length && p < b.length && a[p] === b[p]) p += 1;
    let q = 0;
    while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q += 1;
    return { commit, before: a.slice(p, a.length - q).join('\n'), after: b.slice(p, b.length - q).join('\n'), outside: Number(outside) || 0 };
  }

  const api = { add, changeOf, close, closesOn, edit, locate, marked, remove, requestFor, toggleQueue };
  if (typeof module === 'object' && module.exports) { module.exports = api; return; }

  // esc and t: app.js's page globals (lexical, not window properties), as docs-changes.js uses them

  // the queue toggle (C3 "2 na fila ▾" / "Fila vazia", C3b "Ocultar a fila ▴"); aria-expanded tells whether it is open
  /** @param {number} count @param {boolean} open */
  function toggleHtml(count, open) {
    const label = open ? t('docs.queue_hide') : count > 0 ? t('docs.queue_count', { count }) : t('docs.queue_none');
    return `<button type="button" class="docs-queue-toggle${count > 0 ? ' has-items' : ''}" data-docs-queue-toggle aria-expanded="${open ? 'true' : 'false'}" data-testid="docs-queue-toggle">` + // i18n-ignore
      `${esc(label)}${open && count > 0 ? ` <span class="badge">${count}</span>` : ''} <span aria-hidden="true">${open ? '▴' : '▾'}</span></button>`; // i18n-ignore
  }

  // the drawer's header row: "Ask for a change" · the selection · Queue · ×
  /** @param {{ request?: { section?: string, passage?: string } | null, queueCount?: number, queueOpen?: boolean }} args */
  function headerHtml({ request, queueCount = 0, queueOpen = false }) {
    const section = request?.section ? `<span class="docs-writer-sel-section">${esc(request.section)}</span>` : ''; // i18n-ignore
    const passage = request?.passage ? `<span class="docs-writer-sel-passage" title="${esc(request.passage)}">“${esc(request.passage)}”</span>` : ''; // i18n-ignore
    const sep = section && passage ? '<span class="muted" aria-hidden="true">·</span>' : ''; // i18n-ignore
    const tip = esc(t('docs.writer_close_tooltip'));
    return '<div class="docs-writer-head-row">' + // i18n-ignore
      `<h3 class="docs-writer-title"><span class="docs-writer-face" aria-hidden="true">${g.Robots?.svg('writer', 'idle', { visor: true }) || ''}</span>${esc(t('docs.intent_writer'))}</h3>` + // i18n-ignore
      `<span class="docs-writer-sel" data-testid="docs-writer-selection">${section}${sep}${passage}</span>` + // i18n-ignore
      toggleHtml(queueCount, queueOpen) +
      `<button type="button" class="icon-btn docs-writer-close" data-testid="docs-writer-close" data-docs-writer-close title="${tip}" aria-label="${tip}">${window.Icons.icon('close')}</button>` + // i18n-ignore
      '</div>';
  }

  // the requests waiting (C3b): the header (the count, the toggle) always shown, the requests always in the page (hidden
  // while it is collapsed, C3), each with its section and its passage, edit / remove, and the error of a send that failed
  // with its Try again. #567 they are sent by the screen: `why` says what they wait for, nothing to click
  /** @param {Request[]} queue @param {{ why?: string, editing?: string | null, open?: boolean }} [opts] */
  function queueHtml(queue, opts = {}) {
    const list = queue || [];
    const open = opts.open !== false;
    const items = list.map((/** @type {Request & { error?: string }} */ q) => {
      const id = esc(q.id);
      const body = opts.editing === q.id
        ? `<input type="text" class="docs-queue-input" data-docs-queue-input="${id}" value="${esc(q.text)}" aria-label="${esc(t('docs.queue_edit'))}">` // i18n-ignore
        : `<span class="docs-queue-text" title="${esc(q.text)}">${esc(q.text)}</span>`; // i18n-ignore
      // C3b: the section, the passage on up to two lines, then the request.
      return `<li class="docs-queue-item" data-testid="docs-queue-item" data-docs-queue-id="${id}">` + // i18n-ignore
        '<div class="docs-queue-where">' + // i18n-ignore
        `<span class="docs-queue-section" data-testid="docs-queue-item-section">${esc(q.section || t('docs.section_intro'))}</span>` + // i18n-ignore
        `<span class="docs-queue-passage" data-testid="docs-queue-item-passage" title="${esc(q.passage || '')}">“${esc(q.passage || '')}”</span>` + // i18n-ignore
        '</div>' + body + // i18n-ignore
        (q.error ? `<span class="error small docs-queue-error" title="${esc(q.error)}">${esc(q.error)}</span>` : '') + // i18n-ignore
        '<span class="docs-queue-actions">' + // i18n-ignore
        (q.error ? `<button type="button" class="btn sm ghost" data-testid="docs-queue-retry" data-docs-queue-retry="${id}">${esc(t('docs.try_again'))}</button>` : '') + // i18n-ignore
        `<button type="button" class="btn sm ghost" data-docs-queue-edit="${id}">${esc(t('docs.queue_edit'))}</button>` + // i18n-ignore
        `<button type="button" class="docs-chip-x" data-docs-queue-remove="${id}" aria-label="${esc(t('docs.remove_from_queue'))}" title="${esc(t('docs.remove_from_queue'))}">${window.Icons.icon('close')}</button>` + // i18n-ignore
        '</span></li>'; // i18n-ignore
    }).join('');
    return `<div class="docs-writer-queue${open ? ' open' : ''}" data-testid="docs-writer-queue">` + // i18n-ignore
      `<div class="docs-queue-head"><b class="docs-queue-title">${esc(t('docs.queue'))}</b>${toggleHtml(list.length, open)}</div>` + // i18n-ignore
      (!list.length ? (open ? `<p class="muted small">${esc(t('docs.queue_empty'))}</p>` : '') // i18n-ignore
        : `<ol class="docs-queue-list"${open ? '' : ' hidden'}>${items}</ol>`) + // i18n-ignore
      (list.length && open && opts.why ? `<p class="muted small docs-queue-why">${esc(opts.why)}</p>` : '') + // i18n-ignore
      '</div>';
  }

  // #858 the last request's change in the writer's chat (o.lastChange, changeOf): before and after of the passage, its
  // words that changed marked (DocsDiff.textDiff), the lines left outside the selection, Undo; nothing once undone
  /** @param {any} o */
  function lastChangeHtml(o) {
    const c = o?.lastChange;
    if (!c?.commit || (o.changes || []).some((/** @type {any} */ x) => x.commit === c.commit && x.undone)) return '';
    const d = g.DocsDiff.textDiff(c.before, c.after);
    const parts = (/** @type {Array<{ text: string, changed: boolean }>} */ list) => list.map((p) => (p.changed ? `<mark>${esc(p.text)}</mark>` : esc(p.text))).join(''); // i18n-ignore
    const help = esc(t('docs.last_change_undo_help'));
    return `<section class="docs-change-review docs-last-change" data-testid="docs-last-change" data-commit="${esc(c.commit)}">` + // i18n-ignore
      `<div class="docs-change-review-head"><b class="docs-change-review-title">${esc(t('docs.last_change_title'))}</b></div>` + // i18n-ignore
      '<div class="docs-change-review-sides">' + // i18n-ignore
      `<div class="docs-change-side before"><span class="docs-change-side-label">${esc(t('docs.change_before'))}</span><p class="docs-change-text" data-testid="docs-last-change-before">${parts(d.before)}</p></div>` + // i18n-ignore
      `<div class="docs-change-side after"><span class="docs-change-side-label">${esc(t('docs.change_after'))}</span><p class="docs-change-text" data-testid="docs-last-change-after">${parts(d.after)}</p></div>` + // i18n-ignore
      '</div><div class="docs-last-change-foot">' + // i18n-ignore
      (c.outside ? `<span class="muted small" data-testid="docs-last-change-outside">${esc(t('docs.request_outside', { count: c.outside }))}</span>` : '<span></span>') + // i18n-ignore
      `<button type="button" class="btn sm" data-testid="docs-last-change-undo" data-docs-writer-undo="${esc(c.commit)}" title="${help}" aria-label="${help}">${esc(t('docs.last_change_undo'))}</button>` + // i18n-ignore
      '</div></section>'; // i18n-ignore
  }

  // the page's drawer and the requests waiting, over the open document (docs.js's docs.open: selection, queue, drawer
  // { panel, back }, queueEditing). ctx: { docs, moment(o), setDrawer(open), drawerOpen(), retry(o, id), wake(o),
  // undo(commit) → Promise<boolean> (#858 the last request's Undo, DocsChanges' undo) }
  /** @param {any} ctx */
  function create(ctx) {
    const $ = (/** @type {string} */ s) => document.querySelector(s);
    // what the waiting requests wait for, in words
    /** @param {any} o */
    const whyOf = (o) => ctx.readOnly?.(o) || t(g.DocsPrimary?.MANUAL_REVIEW && ctx.moment(o)?.id === 'reviewing' ? 'docs.queue_wait_review' : 'docs.queue_wait'); // #332
    function render() {
      const o = ctx.docs.open;
      if (!o) return;
      const s = o.selection;
      const head = $('#docs-writer-head');
      if (head) head.innerHTML = headerHtml({ request: s ? { section: s.title, passage: s.text } : null, queueCount: o.queue.filter((/** @type {any} */ q) => !q.sending).length, queueOpen: o.drawer?.panel === 'queue' });
      const box = $('#docs-queue');
      if (!box) return;
      const field = () => /** @type {HTMLInputElement | null} */ (box.querySelector('[data-docs-queue-input]'));
      const typing = field()?.value; // a redraw while a request is edited keeps what was typed
      const open = o.drawer?.panel === 'queue'; // an open empty queue says so (C3b), a collapsed one draws nothing
      const waiting = o.queue.filter((/** @type {any} */ q) => !q.sending);
      box.innerHTML = waiting.length || open ? queueHtml(waiting, { why: whyOf(o), open, editing: o.queueEditing }) : '';
      const input = field();
      if (input && typing != null) input.value = typing;
      input?.focus({ preventScroll: true });
    }
    /** @param {any} o */
    function closeDrawer(o) {
      o.drawer = close(o.drawer);
      stopQueueEdit(o);
      ctx.setDrawer(false);
    }
    // #567 a waiting request no longer being edited goes by itself (the writer may have become free meanwhile)
    /** @param {any} o @param {string | null} [next] the request edited now, if any */
    function stopQueueEdit(o, next = null) {
      const was = o.queueEditing;
      o.queueEditing = next;
      if (was && was !== next) ctx.wake(o);
    }
    // a click of the drawer's header, the queue or the selection actions: true when it was one of them
    /** @param {(sel: string) => HTMLElement | null} el @param {any} o */
    function click(el, o) {
      if (el('[data-docs-writer-close]')) { closeDrawer(o); return true; }
      if (el('[data-docs-queue-toggle]')) {
        o.drawer = toggleQueue(o.drawer?.panel === 'queue' ? o.drawer : { panel: ctx.drawerOpen() ? 'chat' : 'closed' });
        if (o.drawer.panel === 'closed') closeDrawer(o);
        else ctx.setDrawer(true);
        render();
        return true;
      }
      const ed = el('[data-docs-queue-edit]');
      if (ed) { stopQueueEdit(o, ed.dataset.docsQueueEdit || null); render(); return true; }
      const rm = el('[data-docs-queue-remove]');
      if (rm) {
        const note = o.queue.find((/** @type {any} */ q) => q.id === rm.dataset.docsQueueRemove)?.note;
        if (note) ctx.reopenNote(o, note); // #567 a note's text reworded, taken back: the note is open again
        o.queue = remove(o.queue, rm.dataset.docsQueueRemove || ''); render(); ctx.docs.chat?.setMessages?.(o.messages); return true; // #566 its waiting message too
      }
      const again = el('[data-docs-queue-retry]');
      if (again) { ctx.retry(o, again.dataset.docsQueueRetry); ctx.docs.chat?.setMessages?.(o.messages); return true; }
      const undo = el('[data-docs-writer-undo]'); // #858 the last request undone: the card goes once it is
      if (undo) {
        const commit = undo.dataset.docsWriterUndo || '';
        Promise.resolve(ctx.undo?.(commit)).then((done) => {
          if (done && o.lastChange?.commit === commit) o.lastChange = null;
          if (ctx.docs.open === o) ctx.docs.chat?.render?.();
        });
        return true;
      }
      return false;
    }
    // Enter saves a queued request being edited, Esc cancels it; elsewhere Esc closes the drawer (the page or the reader)
    /** @param {KeyboardEvent} e */
    function keydown(e) {
      const o = ctx.docs.open;
      if (!o || e.defaultPrevented) return;
      const target = /** @type {Element | null} */ (e.target);
      const input = /** @type {HTMLInputElement | null} */ (target?.closest?.('[data-docs-queue-input]') || null);
      if (input && (e.key === 'Enter' || e.key === 'Escape')) {
        e.preventDefault();
        if (e.key === 'Enter') o.queue = edit(o.queue, input.dataset.docsQueueInput || '', input.value);
        o.queueEditing = null;
        render();
        ctx.docs.chat?.setMessages?.(o.messages); // #566 its waiting message reads the new text
        ctx.wake(o); // #567 sent by itself once it is no longer being edited
        return;
      }
      if (closesOn(e) && ctx.drawerOpen() && !document.querySelector('.modal:not(.hidden)')) closeDrawer(o);
    }
    return { click, closeDrawer, keydown, render };
  }

  g.DocsWriter = { ...api, create, headerHtml, lastChangeHtml, queueHtml };
})(typeof window !== 'undefined' ? window : globalThis);
