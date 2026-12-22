// @ts-check
// Documents screen (#326, views/docs/docs.js): the writer's changes reviewed one at a time in the section pane, on
// the sections layout of #325 (design C1). Pure part (Node and page): kindOf(change) → 'note' | 'option' | 'request'
// from the request's subject (docs-notes.js's request, #327's "Record the chosen option for …"); items({ changes,
// unreviewed, reads }) → one item per live change and per `##` section it touched (DocsSections.split of the source
// before the change and at it, read with docs:read-at), oldest first, with the changed passage (the paragraphs that
// differ), its pt-BR passage (`translation`, null without the translation's texts) and reviewed (not in toReview); #569 a
// section whose pt-BR text alone changed is an item too (`translationOnly`, shown in pt-BR); pending(items) → { [section id]: n }; toReview(changes, unreviewed) → the
// changes still to review (live, queued, not a chosen option: it enters reviewed), the rule every counter uses.
// Page part: create(ctx) → { render, pendingBySection, remaining, adjust }: the chosen section's first change still to
// review in #docs-change-box (named "<kind> · <section>", "1 of N", before and after as text with DocsDiff.textDiff,
// Looks good / Undo / Ask for an adjustment, a discreet link to the git-like Diff tab until #330); the focus moves to
// the next change after an answer (o.focusReview). Sections of the shown text (PT too) match the source's by index.
// #362 frame C1: before / after in the language shown (an item's `translation` passage, from docs:read-at's pt-BR
// text), the counter keeping its position (answer(commit) records o.answered), Enter = Looks good (keydown(e)) with
// its hint, the actions under the two sides, and next() → the bar's step while changes are left ({ commit } | { section }
// | #569 { change }: one no section of the text shows, opened in Compare versions); undo(commit) the change reverted → true
// (#569 a refusal named in plain words, with Open that change). ctx: { docs, liveChanges(o), shownMarkdown(o), sectionAt(o, list),
// renderChip, setDrawer, accept(commit), reload, editorError, showTab }. Uses app.js globals ($, esc, t, api, errMsg, showToast).
// #366 reviewedAt / changedSince: the commits the reviewer read, and whether the text changed after its verdict;
// recorded: the verdict docs:changes kept (a document opened after its review).
// Browser: window.DocsChanges; Node: module.exports (changedSince, items, kindOf, pending, recorded, reviewedAt, toReview).
(function (root) {
  'use strict';

  /** @type {Record<string, any>} */
  const g = /** @type {Record<string, any>} */ (/** @type {unknown} */ (root)); // the page's window or Node's globalThis
  const sections = () => (typeof module === 'object' && module.exports ? require('./docs-sections.js') : g.DocsSections);

  const NOTE = /^Apply the review note on #/;
  const OPTION = /^Record the chosen option for /;

  /** @param {{ subject?: string }} change */
  function kindOf(change) {
    const s = String(change?.subject || '');
    if (NOTE.test(s)) return 'note';
    if (OPTION.test(s)) return 'option';
    return 'request';
  }

  // the changes still to review: live, in the run's queue and not a chosen option (it enters reviewed); the one rule
  // the review, the section list, the Diff tab's cards and the sign-off all count with
  /** @param {Array<{ commit: string, subject?: string, undone?: boolean }>} changes @param {string[]} unreviewed */
  const toReview = (changes, unreviewed) => (changes || []).filter((c) => !c.undone && (unreviewed || []).includes(c.commit) && kindOf(c) !== 'option');

  // #366 the commits the reviewer read: at its verdict, the live ones the person has reviewed too (one still to review
  // when the verdict arrives, e.g. a run followed again after a request, counts as made after it)
  /** @param {Array<{ commit: string, subject?: string, undone?: boolean }>} changes @param {string[]} unreviewed */
  function reviewedAt(changes, unreviewed) {
    const pending = toReview(changes, unreviewed).map((c) => c.commit);
    return (changes || []).filter((c) => !c.undone && !pending.includes(c.commit)).map((c) => c.commit);
  }
  // #366 the text changed after the review: a live change the reviewer has not read, or an undone one it read (undoing
  // a change made after the review brings back the text it read: no change)
  /** @param {Array<{ commit: string, undone?: boolean }>} changes @param {string[] | null | undefined} reviewed */
  const changedSince = (changes, reviewed) => !!reviewed && (changes || []).some((c) => !!c.undone === reviewed.includes(c.commit));
  // #366 docs:changes' recorded verdict ({ visit, output, reviewed }, channels/docs.js): `show` it when its visit is not
  // the one on screen (a document opened after the review; never twice, so dismissed notes stay dismissed); `reviewed`
  // the commits the reviewer read, which replace reviewedAt's guess (null: not recorded)
  /** @param {unknown} shownVisit @param {{ review?: { visit?: unknown, output?: object, reviewed?: string[] } } | null | undefined} ch */
  function recorded(shownVisit, ch) {
    const r = ch?.review;
    return { show: r?.output && r.visit !== shownVisit ? r : null, reviewed: Array.isArray(r?.reviewed) ? r.reviewed : null };
  }

  // a section's text without its heading line, as paragraphs (blank lines between them)
  /** @param {string} text */
  const paragraphs = (text) => String(text || '').split('\n').slice(1).join('\n').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);

  // the changed passage of a section: its paragraphs without those the two sides share at the start and the end
  /** @param {string} beforeText @param {string} afterText */
  function passage(beforeText, afterText) {
    const a = paragraphs(beforeText);
    const b = paragraphs(afterText);
    let head = 0;
    while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
    let tail = 0;
    while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
    return { before: a.slice(head, a.length - tail).join('\n\n'), after: b.slice(head, b.length - tail).join('\n\n') };
  }

  /**
   * @param {{ changes: Array<{ commit: string, messageId?: string, subject?: string, undone?: boolean }>,
   *   unreviewed: string[], reads: Record<string, { before?: string, after?: string,
   *   translation?: { before?: string, after?: string } | null } | undefined> }} args
   */
  function items({ changes, unreviewed, reads }) {
    const S = sections();
    const out = [];
    const todo = new Set(toReview(changes, unreviewed).map((c) => c.commit));
    for (const c of changes || []) {
      const read = reads?.[c.commit];
      if (c.undone || !read || typeof read.before !== 'string' || typeof read.after !== 'string') continue;
      const kind = kindOf(c);
      const before = S.split(read.before);
      const was = new Map(before.map((/** @type {any} */ s, /** @type {number} */ k) => [s.id, k]));
      const after = S.split(read.after);
      // #362 the pt-BR text's sections, matched by index with the source's; #569 only while the two have as many (a
      // translation behind a section the source added or removed pairs with nothing), else the pt-BR before by its own
      // index when the pt-BR kept its sections, else unknown
      const tr = read.translation && typeof read.translation.after === 'string' ? { before: S.split(read.translation.before || ''), after: S.split(read.translation.after) } : null;
      const trNow = tr && tr.after.length === after.length ? tr.after : null;
      /** @param {number | undefined} at @param {number} k @returns {string | null} */
      const trBefore = (at, k) => {
        if (!tr) return null;
        if (tr.before.length === before.length) return at === undefined ? '' : tr.before[at]?.text || '';
        return tr.before.length === tr.after.length ? tr.before[k]?.text || '' : null;
      };
      after.forEach((/** @type {any} */ s, /** @type {number} */ k) => {
        const at = was.get(s.id);
        const prev = at === undefined ? null : before[at];
        const trPrev = trNow ? trBefore(at, k) : null;
        // #569 a section whose pt-BR text alone changed is the change's too (its translation reviewed in its place)
        const trChanged = !!(trNow && trPrev !== null && trPrev !== trNow[k].text);
        if (prev && prev.text === s.text && !trChanged) return;
        out.push({
          ...(prev && prev.text === s.text ? { translationOnly: true } : {}),
          commit: c.commit,
          messageId: c.messageId,
          subject: c.subject || '',
          kind,
          section: s.id,
          sectionTitle: s.title,
          reviewed: !todo.has(c.commit),
          ...passage(prev ? prev.text : '', s.text),
          translation: trNow ? passage(trPrev || '', trNow[k].text) : null,
        });
      });
    }
    return out;
  }

  /** @param {Array<{ section: string, reviewed: boolean }>} list */
  function pending(list) {
    /** @type {Record<string, number>} */
    const out = {};
    for (const i of list || []) if (!i.reviewed) out[i.section] = (out[i.section] || 0) + 1;
    return out;
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = {
      changedSince,
      items,
      kindOf,
      pending,
      recorded,
      reviewedAt,
      toReview,
    };
    return;
  }

  // ---- the page ---------------------------------------------------------------------------------------
  // the request in plain words under the title: a note's text, a typed request as written
  // #374 a change's request in the interface language: a chosen option's subject (the commit's, in English) translated
  /** @param {string | undefined} subject */
  const subjectText = (subject) => {
    const s = String(subject || '');
    return OPTION.test(s) ? t('docs.change_option_request', { choices: s.replace(OPTION, '') }) : s;
  };
  /** @param {{ kind: string, subject: string }} i */
  const requestText = (i) => (i.kind === 'note' ? i.subject.replace(/^Apply the review note on #[^:]*:\s*/, '') : subjectText(i.subject));

  /** @param {Array<{ text: string, changed: boolean }>} parts */
  const partsHtml = (parts) => parts.map((p) => (p.changed ? `<mark>${esc(p.text)}</mark>` : esc(p.text))).join('');

  /** @param {any} ctx */
  function create(ctx) {
    const { docs } = ctx;

    /** @param {any} o */
    const all = (o) => items({ changes: ctx.liveChanges(o), unreviewed: o.unreviewed || [], reads: o.diffs || {} });

    // the source's sections and the shown text's (PT: the translation), matched by index
    /** @param {any} o */
    function lists(o) {
      const S = sections();
      return { src: S.split(o.data?.source?.markdown || ''), shown: S.split(ctx.shownMarkdown(o)) };
    }

    // { [shown section id]: n } the changes each section of the shown text still has to review
    /** @param {any} o */
    function pendingBySection(o) {
      const p = pending(all(o));
      const { src, shown } = lists(o);
      /** @type {Record<string, number>} */
      const out = {};
      shown.forEach((/** @type {any} */ s, /** @type {number} */ i) => { if (src[i] && p[src[i].id]) out[s.id] = p[src[i].id]; });
      return out;
    }

    // the changes still to review before the sign-off (toReview): read or not, with a section item or not (a removed
    // section, a `#` title or the front matter alone still counts: never a guessed "nothing left")
    function remaining() {
      const o = docs.open;
      return o ? toReview(ctx.liveChanges(o), o.unreviewed).length : 0;
    }

    // the chosen section's items still to review, oldest first, with its shown title; #362 `done`: how many of the
    // section's changes were answered since the document opened (o.answered), so the counter keeps its position
    /** @param {any} o */
    function current(o) {
      const { src, shown } = lists(o);
      const at = ctx.sectionAt(o, shown);
      const id = src[at]?.id;
      const done = id ? (o.answered || []).filter((/** @type {any} */ a) => a.section === id).length : 0;
      return { title: shown[at]?.title || src[at]?.title || '', list: id ? all(o).filter((i) => i.section === id && !i.reviewed) : [], done };
    }

    // #362 the change under review (frame C1's "one at a time" view, the edit tab): null in the whole document, the
    // git view or the Markdown source, or when the chosen section has none left; #332 none on the original, read-only
    /** @param {any} o */
    const shownItem = (o) => (!o || o.source || o.original || o.tab !== 'edit' ? null : current(o).list[0] || null);

    // #362 the next step while changes are left to review (DocsPrimary): Looks good on the shown change, else the
    // section of the oldest change left ({ commit } | { section } | { change } | null); #569 a change no section of
    // the text shows (its front matter or title alone, a section since removed) is reached in the git view: { change }
    function next() {
      const o = docs.open;
      if (!o || !remaining()) return null;
      const i = shownItem(o);
      if (i) return { commit: i.commit };
      const here = new Set(lists(o).src.map((/** @type {any} */ s) => s.id));
      const first = all(o).find((x) => !x.reviewed && here.has(x.section));
      if (first) return { section: first.section };
      const shown = new Set(all(o).filter((x) => here.has(x.section)).map((x) => x.commit));
      const unseen = toReview(ctx.liveChanges(o), o.unreviewed).find((c) => !shown.has(c.commit));
      return unseen ? { change: unseen.commit } : null;
    }

    // #362 a change answered (Looks good or Undo) before the document is read again: its section's counter moves on
    /** @param {string} commit */
    function answer(commit) {
      const o = docs.open;
      if (!o) return;
      const cur = shownItem(o);
      const i = cur && cur.commit === commit ? cur : all(o).find((x) => x.commit === commit);
      if (i) o.answered = [...(o.answered || []), { commit, section: i.section }];
    }

    // #362 Enter = Looks good on the shown change (frame C1), outside a field, a button or a link; true when it answered
    /** @param {any} e */
    function keydown(e) {
      if (e?.key !== 'Enter' || e.defaultPrevented || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return false;
      const el = e.target;
      if (el?.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(String(el?.tagName || ''))) return false;
      const i = shownItem(docs.open);
      if (!i) return false;
      e.preventDefault?.();
      ctx.accept(i.commit);
      return true;
    }

    function render() {
      const o = docs.open;
      const box = $('#docs-change-box');
      if (!o || !box) return;
      const i = shownItem(o);
      if (!i) { box.innerHTML = ''; o.focusReview = false; return; }
      const { title, list, done } = current(o);
      const side = (o.lang === 'pt' || i.translationOnly) && i.translation ? i.translation : i; // #362 the language shown; #569 a translation-only change shows its pt-BR text
      const d = g.DocsDiff.textDiff(side.before, side.after);
      const ask = requestText(i);
      const active = globalThis.document?.activeElement;
      const hadFocus = !!active && active !== globalThis.document?.body && !!box.contains?.(active); // kept across a redraw
      box.innerHTML = `
        <section class="docs-change-review" data-testid="docs-change-review" aria-labelledby="docs-change-title">
          <div class="docs-change-review-head">
            <b id="docs-change-title" class="docs-change-review-title" data-testid="docs-change-title" title="${esc(i.subject)}">${esc(`${t(`docs.change_kind_${i.kind}`)} · ${title}`)}</b>
            <span class="badge" data-testid="docs-change-counter">${esc(t('docs.change_counter', { n: done + 1, total: done + list.length }))}</span>
          </div>
          ${ask ? `<p class="muted small docs-change-review-ask" title="${esc(ask)}">“${esc(ask)}”</p>` : ''}
          <div class="docs-change-review-sides">
            <div class="docs-change-side before"><span class="docs-change-side-label">${t('docs.change_before')}</span><p class="docs-change-text" data-testid="docs-change-before">${partsHtml(d.before)}</p></div>
            <div class="docs-change-side after"><span class="docs-change-side-label">${t('docs.change_after')}</span><p class="docs-change-text" data-testid="docs-change-after">${partsHtml(d.after)}</p></div>
          </div>
          <div class="row docs-change-review-actions">
            <button type="button" class="btn sm" data-testid="docs-change-accept" data-docs-reviewed="${esc(i.commit)}">${t('docs.change_looks_good')}</button>
            ${o.runId ? `<button type="button" class="btn sm ghost" data-testid="docs-change-undo" data-docs-undo="${esc(i.commit)}">${t('docs.change_undo')}</button>` : ''}
            <button type="button" class="btn sm ghost" data-testid="docs-change-adjust" data-docs-adjust="${esc(i.commit)}">${t('docs.change_adjust')}</button>
            <span class="spacer"></span>
            <button type="button" class="btn sm ghost docs-change-git" data-testid="docs-change-git-view" data-docs-tab="diff">${t('docs.change_git_view')}</button>
          </div>
          <p class="muted small docs-change-keys" data-testid="docs-change-keys">${t('docs.change_enter_hint')}</p>
        </section>`; // i18n-ignore
      if (o.focusReview || hadFocus) {
        o.focusReview = false;
        box.querySelector?.('[data-docs-reviewed]')?.focus?.();
      }
    }

    // Ask for an adjustment: the change's passage in the current source as the selection, cut to its first block (the
    // writer gets one block, DocModel.selectionPayload: the chip shows exactly what is sent), the writer's drawer open
    /** @param {string} commit */
    function adjust(commit) {
      const o = docs.open;
      const md = o?.data?.source?.markdown;
      if (!md) return;
      const { src, shown } = lists(o);
      const at = ctx.sectionAt(o, shown);
      const sec = src[at];
      const item = all(o).find((i) => i.commit === commit && i.section === sec?.id) || all(o).find((i) => i.commit === commit);
      const s = sec && item?.section === sec.id ? sec : src.find((/** @type {any} */ x) => x.id === item?.section);
      if (!s) return;
      const rows = md.split('\n');
      const want = String(item?.after || '').split('\n');
      let start = s.start + 1;
      let end = s.end;
      const from = want[0] ? rows.findIndex((r, n) => n >= s.start && n < s.end && r.trim() === want[0].trim()) : -1;
      if (from >= 0) { start = from + 1; end = Math.min(s.end, from + want.length); }
      while (start < end && !rows[start - 1].trim()) start += 1;
      const block = g.DocModel.sections(md).flatMap((/** @type {any} */ x) => x.blocks).find((/** @type {any} */ b) => b.start <= start && start <= b.end);
      if (block) end = Math.min(end, block.end);
      const text = rows.slice(start - 1, end).join('\n');
      // a change that emptied its section leaves no passage: no selection rather than an empty one (the drawer still opens)
      o.selection = text.trim() ? { file: o.data.source.file, src: `${start}-${end}`, text, title: shown[at]?.title || s.title } : null;
      ctx.renderChip();
      ctx.setDrawer(true);
      docs.chat?.refresh?.();
    }

    // Undo on a change (the review's, the git view's): a revert commit, the counter keeping its position (#362), the
    // focus on the next change (#326); #569 refused when a later change touches the same lines: said in the interface's
    // language naming that change, with "Open that change" (Compare versions on it, its own Undo), never git's words
    /** @param {string} commit */
    async function undo(commit) {
      const o = docs.open;
      const change = (o.changes || []).find((/** @type {any} */ c) => c.commit === commit);
      try {
        const res = await api.undoDocChange(docs.projectId, commit, o.runId);
        if (res && !res.commit) { blocked(o, res.blockedBy); return false; }
        g.DocsActions?.published?.(res?.publish); // #652 the undo published
        answer(commit);
        o.changeOpen = null;
        o.focusReview = true;
        await ctx.reload();
        showToast(t('docs.change_undone'), change ? requestText({ kind: kindOf(change), subject: change.subject }) : '');
        return true;
      } catch (e) { ctx.editorError(errMsg(e)); }
      return false;
    }
    /** @param {any} o @param {{ commit?: string, subject?: string } | null | undefined} later */
    function blocked(o, later) {
      const named = later?.subject ? requestText({ kind: kindOf(later), subject: later.subject }) : '';
      const open = () => { if (docs.open !== o || !later?.commit) return; o.changeOpen = later.commit; ctx.showTab('diff'); };
      showToast(t('docs.undo_blocked_title'), named ? t('docs.undo_blocked_by', { change: named }) : t('docs.undo_blocked'), null, null,
        later?.commit ? { action: { label: t('docs.undo_blocked_open'), run: open } } : undefined);
    }

    return { adjust, answer, keydown, next, pendingBySection, remaining, render, undo };
  }

  g.DocsChanges = {
    changedSince,
    create,
    items,
    kindOf,
    pending,
    recorded,
    reviewedAt,
    subjectText,
    toReview,
  };
})(typeof window !== 'undefined' ? window : globalThis);
