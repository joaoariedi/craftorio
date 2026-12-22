// @ts-check
// Documents screen (#332, views/docs/docs.js; frames C6, C6b): the document language is a preference set once
// (Settings › General › Language › Documents, settings.language.documents; unset or "Same as the interface", the
// interface's), the other language following unseen. The editor shows one language ('pt': the pt-BR translation,
// 'en': the English source); the English original opens read-only from the toolbar's discreet More menu (Menu.menuHtml,
// bound with Menu.bindLater, placed in the window with Menu.place) and its banner's Back returns to the preferred language; on the original nothing writes
// (the next step, the writer's drawer, a note's Apply / Edit / Discard and a change's Undo / Mark reviewed are off,
// saying why; blocks(el, o) refuses their clicks). The languages are named in the interface's words (i18n
// docs.language_name_*). A lag line (C6b) when a live change touched the source and not the shown translation.
// create({ docs, liveChanges, settings, redraw, renderToolbar }) → { preferred, more, lag, bindMore, show, click, readOnly,
// blocks, lockToggle }. Uses app.js globals (t) and window.Language, window.I18n, window.Menu.
// Browser: window.DocsLanguage.
(function (root) {
  'use strict';

  /** @type {Record<string, any>} */
  const g = /** @type {Record<string, any>} */ (/** @type {unknown} */ (root)); // the page's window or Node's globalThis
  // the controls that write, off on the original (frame C6)
  const WRITES = '[data-docs-note-apply], [data-docs-note-edit], [data-docs-note-dismiss], [data-docs-undo], [data-docs-reviewed], [data-docs-writer-toggle], [data-docs-answer-undo], [data-docs-option], [data-docs-decision-send], [data-docs-queue-retry]';

  /**
   * @typedef {(sel: string) => any} Find
   * @param {{ docs: any, liveChanges: (o: any) => any[], settings: () => any, redraw: (on: boolean) => void, renderToolbar: () => void }} deps
   */
  function create({ docs, liveChanges, settings, redraw, renderToolbar }) {
    /** @type {{ close: () => void } | null} */
    let moreMenu = null; // the open More menu's keyboard and outside-click binding

    // 'pt' or 'en', read when a document opens (the interface may change after the boot)
    function preferred() {
      const v = settings()?.language?.documents;
      const code = v && v !== g.Language.SAME_AS_INTERFACE ? v : g.I18n.getLanguage();
      return code === 'pt-BR' ? 'pt' : 'en';
    }
    // the More menu and the original's banner: only while the document shows in Português (Brasil), its original being
    // the English source ({ mine, original }: the languages' names; null: nothing to offer)
    // the names in the interface's own words (frame C6: "inglês", "português" in pt-BR)
    /** @param {any} o */
    const more = (o) => (preferred() === 'pt' && o.data?.translation
      ? { mine: t('docs.language_name_pt'), original: t('docs.language_name_en') } : null);
    // (frame C6b) the shown translation is behind: a live change touched the source and not its translation
    /** @param {any} o */
    function lag(o) {
      if (o.lang !== 'pt' || o.original || !o.data?.translation?.file) return false;
      return liveChanges(o).some((c) => Array.isArray(c.files) && c.files.includes(o.data.source?.file) && !c.files.includes(o.data.translation.file));
    }

    // after the toolbar is drawn: the open menu's binding, deferred so the opening click does not count as outside
    /** @param {any} box @param {any} o */
    function bindMore(box, o) {
      moreMenu?.close(); moreMenu = null;
      const pop = o.moreOpen ? box.querySelector?.('[data-docs-more-pop]') : null;
      if (!pop) return;
      // placed in the window (Menu.place, #131): the editor's pane scrolls and the writer's drawer may leave it a short
      // box (the item head on two lines, #518), where an absolute pop would be cut and a scroll to it closes the menu
      const anchor = box.querySelector?.('[data-docs-more]');
      if (pop.style && anchor?.getBoundingClientRect) g.Menu.place?.(pop, anchor, { gap: 6 });
      const opened = g.Menu.bindLater(pop, { anchor: () => box.querySelector('[data-docs-more]'), onClose: () => { if (docs.open === o && moreMenu === opened) { o.moreOpen = false; renderToolbar(); } } }, (/** @type {any} */ h) => moreMenu === h);
      moreMenu = opened;
    }

    // the original (the English source) read-only, then back to the document in the preferred language
    /** @param {boolean} on */
    function show(on) {
      const o = docs.open;
      o.original = on; o.lang = on ? 'en' : preferred(); o.moreOpen = false; o.selection = null;
      redraw(on);
    }

    // the More button and the original's View / Back; true when handled
    /** @param {Find} el @param {any} o */
    function click(el, o) {
      if (el('[data-docs-more]')) { o.moreOpen = !o.moreOpen; renderToolbar(); return true; }
      const original = el('[data-docs-original]');
      if (!original) return false;
      show(original.dataset.docsOriginal === 'view');
      return true;
    }

    // on the original: why nothing writes ('' otherwise)
    /** @param {any} o */
    const readOnly = (o) => (o.original ? t('docs.original_step_why', { language: t('docs.language_name_en') }) : '');
    // on the original, a click on a control that writes (a note's Apply / Edit / Discard, a change's Undo / Mark
    // reviewed, the writer's drawer toggle) does nothing: true when it is one of them
    /** @param {Find} el @param {any} o */
    const blocks = (el, o) => !!o.original && !!el(WRITES);
    /** @param {any} o @param {any} toggle */
    function lockToggle(o, toggle) {
      if (!toggle) return;
      const why = readOnly(o);
      toggle.disabled = !!why;
      if (why) toggle.setAttribute?.('title', why); else toggle.removeAttribute?.('title');
    }

    // #566 the ⋯ menu into its box in the title bar (DocsPanels.moreMenu), then bound: Compare versions (not on maintain.md,
    // which has no writer), View the original (a translation shown), `quiet` { pause, details } docs.js's
    /** @param {any} box @param {any} o @param {{ pause: boolean, details: boolean, approveOnly?: string | null }} quiet */
    function renderMore(box, o, quiet) {
      if (!box) return;
      box.innerHTML = g.DocsPanels.moreMenu({ more: more(o), moreOpen: o.moreOpen, metadata: o.metadata, versions: o.doc !== 'maintain', ...quiet });
      bindMore(box, o);
    }

    return { bindMore, blocks, click, lag, lockToggle, more, preferred, readOnly, renderMore, show };
  }

  g.DocsLanguage = { create };
})(typeof window !== 'undefined' ? window : globalThis);
