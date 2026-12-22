// @ts-check
// Documents screen (#329, views/docs/docs.js): the reviewer's notes in the editor, #567 questions with two answers in the
// ONE list beside the document (#docs-notes, its markup docs-answers.js's) with the writer's own questions
// (ctx.questions, docs-decisions.js). create(ctx) → { answered, applyAll, bySection, handBack, markReader, next, onNote,
// recall, render, reopen, restore, stopEditing, undo }. A note stays in o.notes once answered: `answer` 'applied' (with
// the `commit` of its change) | 'left'; on its way to the writer it is `queued` (o.pendingNotes, the next jobs of
// DocsRequests, one at a time; at the approval gate the run goes back to editing first). #808 applied only when its
// text changed: a writer's answer that left it as it was, or a change in which none of the other sections the note
// names (by title) changed, leaves it open, `unchanged` with the reason in `error` ("Send again" / "Leave as it is");
// a note that names other sections asks for the whole sections from its own to them (selection `sections`).
// - render: the score's line (#docs-verdict), the list and the rubric checks (folded); nothing drawn again when nothing
//   changed, the keyboard's focus kept (DocsAnswers.keepFocus);
// - onNote(action, i): apply, dismiss ("Leave as it is": nothing is sent), more (its ⋯), edit (its text in the writer's
//   drawer, o.editing: asked, it is the note's answer; the drawer closed without asking opens the note again, stopEditing);
// - undo('note:<i>' | 'question:<i>'): the note left is open again; an applied answer's change is taken back (ctx.undo);
// - applyAll: "Apply the N recommended"'s notes, the major ones;
// - bySection(o, list) → { [shown section id]: n } for the section list (grouped on the source, matched by index in PT);
// - recall(o): the document opened again: the notes of this review applied since (by their change's subject) and left as
//   they were (kept for the session) are answered; handBack / restore: a note not sent when its document was left is open
//   again, in this document only; markReader: the open notes' passages underlined in the reader.
// ctx: docs, outline, sectionsOf, sectionAt, matchesNote, noteKey, changed, renderChip, setDrawer, answerGate, yesNoGate,
// editorError, stale(o) (#366 the text changed since the verdict), readOnly(o) (#332 why nothing writes on the original),
// questions, liveChanges(o), send, wake, undo. Uses app.js globals ($, t, showToast). Browser: window.DocsNotes.
(function (root) {
  'use strict';

  function create(ctx) {
    const { docs } = ctx;
    const openNotes = (o) => root.DocsReview.open(o?.notes);
    const sourceSections = (o) => root.DocsSections.split(o?.data?.source?.markdown || '');
    // the notes a request in flight could not send once their document was left: { 'item/doc': [note…] }
    /** @type {Map<string, any[]>} */
    const left = new Map();
    const keyOf = (o) => `${o.item}/${o.doc}`;
    // the texts of the notes left as they were, by review, for the session
    /** @type {Map<string, Set<string>>} */
    const leftTexts = new Map();
    const reviewOf = (o) => `${keyOf(o)}/${o.runId || ''}/${o.reviewVisit ?? ''}`;

    // #762 drafts stay in this renderer. Only a commit id and an opaque note
    // fingerprint may survive it. A later review must never inherit an answer.
    const edits = new Map();
    const editKey = (o, n) => 'docs.note.v1:' + root.DocModel.version(JSON.stringify([
      docs.projectId, reviewOf(o), o.notes.indexOf(n), n.anchor, n.severity, n.text, n.quote,
    ]));

    function saveDraft(o, n, value) {
      n.reviewDraft = value;
      const key = editKey(o, n);
      if (value === n.text) edits.delete(key);
      else edits.set(key, { value });
    }

    function forgetEdit(o, n) { clearKey(editKey(o, n)); }

    function clearKey(key) {
      edits.delete(key);
      try { root.localStorage.removeItem(key); } catch { /* session only */ }
    }

    function rememberApplied(o, n) {
      const key = editKey(o, n);
      edits.delete(key);
      if (!n.commit || !n.reviewRequest || n.reviewRequest === n.text) return;
      edits.set(key, { value: n.reviewRequest, commit: n.commit });
      try { root.localStorage.setItem(key, n.commit); } catch { /* session only */ }
    }

    // #768 an edited request has a different commit subject. Match the exact
    // live commit after this review, never just an anchor or a draft's text.
    function editedChange(o, n, since) {
      const key = editKey(o, n);
      const edit = edits.get(key);
      if (edit) n.reviewDraft = edit.value;
      let commit = edit?.commit;
      try { commit ||= root.localStorage.getItem(key); } catch { /* session only */ }
      if (!commit) return null;
      const change = since.find((c) => c.commit === commit);
      if (change && edit?.commit === commit) n.reviewRequest = edit.value;
      return change;
    }

    function bySection(o, list) {
      const src = sourceSections(o);
      const counts = root.DocsReview.counts(root.DocsReview.group(openNotes(o), src, o.doc));
      const out = {};
      list.forEach((s) => { if (counts[src[s.index]?.id]) out[s.id] = counts[src[s.index].id]; });
      return out;
    }

    // ---- the list ------------------------------------------------------------------------------------
    // the passage a note is about, in the language read: its quote; in PT the translation's block of the same place;
    // without a quote the block its section names (none for a note about the whole document)
    function passageOf(o, n, place) {
      const tr = o.lang === 'pt' && o.data?.translation ? o.data.translation.markdown : '';
      if (n.quote && !tr) return n.quote;
      if (!n.quote && place === root.DocsReview.GENERAL) return '';
      const sel = selection(o, n);
      const found = sel && (!n.quote || root.DocsReview.holds(sel.text, n.quote));
      const plain = root.DocsReview.flat;
      if (!found) return n.quote || '';
      if (!tr) return plain(sel.text);
      const lines = root.DocModel.alignedLines(o.data.source.markdown, tr, { start: Number(sel.src.split('-')[0]) });
      return lines ? plain(tr.split('\n').slice(lines.start - 1, lines.end).join('\n')) : n.quote || '';
    }

    function entriesOf(o) {
      const src = sourceSections(o);
      const shown = ctx.sectionsOf(o);
      const place = (id) => {
        const k = src.findIndex((s) => s.id === id);
        return k < 0 ? { id: root.DocsReview.GENERAL, title: t('docs.notes_general') } : { id, title: shown.find((s) => s.index === k)?.title || src[k].title || t('docs.section_intro') };
      };
      const mine = (o.notes || []).map((note, index) => {
        const at = place(root.DocsReview.placeOf(note, src, o.doc));
        const state = note.answer ? 'done' : o.editing?.note === note ? 'editing' : note.queued ? 'pending' : 'open';
        return { kind: 'note', state, index, note, place: at, passage: state === 'open' ? passageOf(o, note, at.id) : '' };
      });
      return [...mine, ...ctx.questions.entries(o, place)];
    }

    /** @type {{ open: any, band: string, list: string }} */
    let drawn = { open: null, band: '', list: '' };
    function render() {
      const o = docs.open;
      const box = $('#docs-notes');
      const band = $('#docs-verdict');
      if (!o || !box) return;
      takenBack(o);
      const was = drawn.open === o ? drawn : { open: o, band: null, list: null };
      const busy = root.DocsPrimary.isBusy(o);
      const whenOpen = !!band?.querySelector?.('details.docs-verdict-when')?.open;
      const verdict = root.DocsReview.verdictHtml({ score: o.score, missing: o.summary, stale: !!ctx.stale?.(o), again: !!o.gate?.edit && !busy, whenOpen: was.band !== null && whenOpen }); // #366; #566 Review again beside it
      if (band && verdict !== was.band) {
        band.classList.toggle('hidden', !verdict);
        band.innerHTML = verdict;
      }
      const entries = entriesOf(o);
      const { left: count } = root.DocsPrimary.toResolve(o);
      const total = count + entries.reduce((n, e) => n + (e.state !== 'done' ? 0 : e.items ? e.items.length : 1), 0);
      // an approved document's answers stay as they were given (its run only merges now)
      const approved = root.DocsPrimary.isAccepted(o) && !o.gate?.edit ? t(`docs.doc_approved_${o.doc}`) : '';
      const waits = o.runId && o.gate ? '' : t('docs.the_writer_is_not_waiting');
      const list = root.DocsAnswers.listHtml({ entries, left: count, total, locked: ctx.readOnly?.(o) || approved, why: waits, busy: busy ? t('docs.primary_wait_request') : waits, moreOpen: o.noteMore ?? null }); // #332 locked: the read-only original
      const checks = root.DocsPanels.review({ checks: o.checks });
      const foldOpen = was.list !== null && !!box.querySelector?.('details.docs-checks-fold')?.open;
      const fold = checks ? `<details class="docs-checks-fold"${foldOpen ? ' open' : ''}><summary>${t('docs.review_checks')}</summary>${checks}</details>` : ''; // i18n-ignore
      const html = list || fold ? `${list || `<p class="muted small">${t('docs.notes_open_none')}</p>`}${fold}` : ''; // i18n-ignore
      drawn = { open: o, band: verdict, list: html };
      if (html === was.list) return;
      box.classList.toggle('hidden', !html);
      root.DocsAnswers.keepFocus(box, () => { box.innerHTML = html; });
      box.oninput = ctx.questions.onInput;
      markReader();
      bindNoteMenu(o, box);
    }

    // #566 the note's open ⋯ (Menu.bindLater: its Edit focused, Esc or a click outside closes it, the focus back on the ⋯)
    /** @type {any} */
    let noteMenu = null;
    function bindNoteMenu(o, box) {
      noteMenu?.close(); noteMenu = null;
      const i = o.noteMore;
      if (i == null) return;
      const menu = box.querySelector?.(`[data-docs-note-menu="${i}"]:not([hidden]) [role="menu"]`);
      if (!menu) return;
      const anchor = () => $(`#docs-notes [data-docs-note-more="${i}"]`);
      const opened = root.Menu.bindLater(menu, { anchor, onClose: (why) => {
        if (docs.open !== o || noteMenu !== opened || o.noteMore !== i) return;
        o.noteMore = null;
        ctx.changed();
        if (why === 'escape') anchor()?.focus?.();
      } }, (/** @type {any} */ h) => noteMenu === h);
      noteMenu = opened;
    }

    // ---- the reader ----------------------------------------------------------------------------------
    // the open notes of the text shown: the chosen section's (matched by index in PT), all of them in the whole document
    function shownNotes(o) {
      if (o.source || o.tab === 'diff') return [];
      if (o.tab === 'preview') return openNotes(o);
      const shown = ctx.sectionsOf(o);
      const i = shown[ctx.sectionAt(o, shown)]?.index;
      const src = sourceSections(o);
      return src[i] ? root.DocsReview.group(openNotes(o), src, o.doc)[src[i].id] || [] : [];
    }

    // their passages underlined in the reader (<mark class="note-ref">): a note's quote when it has one, else the block
    // its anchor names (a requirement, a subheading)
    const REF_CSS = 'mark.note-ref{background:rgba(245,158,11,.14);color:inherit;text-decoration:underline wavy #f59e0b;text-decoration-thickness:1.5px;text-underline-offset:3px}'
      + '.note-ref-block{text-decoration:underline wavy #f59e0b;text-decoration-thickness:1.5px;text-underline-offset:3px}'; // i18n-ignore
    function markReader() {
      let doc = null;
      try { doc = $('#docs-reader')?.contentDocument; } catch { return; }
      if (!doc?.body) return;
      if (!doc.getElementById('note-ref-style')) {
        const st = doc.createElement('style');
        st.id = 'note-ref-style';
        st.textContent = REF_CSS;
        (doc.head || doc.body).appendChild(st);
      }
      doc.querySelectorAll('mark.note-ref').forEach((m) => {
        const p = m.parentNode;
        while (m.firstChild) p.insertBefore(m.firstChild, m);
        p.removeChild(m);
        p.normalize();
      });
      doc.querySelectorAll('.note-ref-block').forEach((el) => el.classList.remove('note-ref-block'));
      const o = docs.open;
      if (!o) return;
      for (const n of shownNotes(o)) {
        if (n.quote && wrapQuote(doc, String(n.quote).trim())) continue;
        const a = ctx.noteKey(n.anchor).toLowerCase();
        const el = a ? doc.getElementById(a) || doc.getElementById(`${o.doc}-${a}`) : null;
        if (el && el.tagName !== 'H2') el.classList.add('note-ref-block'); // a section's own ## heading: nothing more precise
      }
    }

    // the first block whose text holds `quote` (it may cross inline tags): each text node's part wrapped in a mark
    function wrapQuote(doc, quote) {
      if (!quote) return false;
      for (const block of doc.querySelectorAll('[data-src]')) {
        const nodes = [];
        const walker = doc.createTreeWalker(block, 4); // NodeFilter.SHOW_TEXT
        for (let x = walker.nextNode(); x; x = walker.nextNode()) nodes.push(x);
        const at = nodes.map((x) => x.nodeValue).join('').indexOf(quote);
        if (at < 0) continue;
        const end = at + quote.length;
        let pos = 0;
        for (const x of nodes) {
          const s = pos;
          const e = pos + x.nodeValue.length;
          pos = e;
          if (e <= at || s >= end) continue;
          const r = doc.createRange();
          r.setStart(x, Math.max(at, s) - s);
          r.setEnd(x, Math.min(end, e) - s);
          const m = doc.createElement('mark');
          m.className = 'note-ref';
          r.surroundContents(m);
        }
        return true;
      }
      return false;
    }

    // the selection a note points to: the block that holds its quote (its section's first, #567), else the first block of
    // its section; a note about the whole document with no quote, the document's first section with text
    function selection(o, n) {
      const md = o?.data?.source?.markdown;
      const list = ctx.outline(md || '', o?.doc);
      const src = sourceSections(o);
      const place = root.DocsReview.placeOf(n, src, o?.doc);
      const pinned = src.find((s) => s.id === place);
      const within = (b) => b.start >= pinned.start && b.start <= pinned.end;
      const textOf = (b) => md.split('\n').slice(b.start - 1, b.end).join('\n');
      const blocks = list.flatMap((sec) => sec.blocks.filter((b) => b.heading === null).map((b) => ({ sec, b })));
      const quoted = blocks.filter((x) => root.DocsReview.holds(textOf(x.b), n.quote));
      const hit = (pinned && quoted.find((x) => within(x.b))) || quoted[0]
        || blocks.find((x) => ctx.matchesNote(x.sec, o.doc, n.anchor)) || (pinned && blocks.find((x) => within(x.b))) || blocks[0];
      if (!hit) return null;
      const text = textOf(hit.b);
      return { file: o.data.source.file, src: `${hit.b.start}-${hit.b.end}`, text: n.quote && text.includes(n.quote) ? n.quote : text, title: hit.sec.title || hit.sec.text };
    }

    // ---- the answers ---------------------------------------------------------------------------------
    const request = (n) => `Apply the review note on #${ctx.noteKey(n.anchor)}: ${n.reviewRequest || n.text}`;
    // the subject docs:apply-request gives that request's commit (one rule, DocModel.requestSubject)
    const subjectOf = (n) => root.DocModel.requestSubject(request(n));
    const isOpen = (n) => root.DocsReview.open([n]).length > 0;
    // #808 the commits that did not do what their note asked (the note stays open; recall never marks it applied)
    const missed = new Set();
    const escRe = (s) => String(s).replace(/[.*+?^$()|[\]{}\\]/g, '\\$&');

    // #808 the other sections a note names by their title (as written: "Move P1 to Risks"), in the source or its
    // translation; a section's own title, or one shorter than 4 letters, is no request about it
    const named = (o, n, markdown = o?.data?.source?.markdown || '') => {
      const src = root.DocsSections.split(markdown);
      const tr = o?.data?.translation ? root.DocsSections.split(o.data.translation.markdown) : [];
      const pinned = root.DocsReview.placeOf(n, src, o?.doc);
      const words = `${n.text}\n${n.reviewRequest || ''}`;
      const says = (title) => title.length >= 4 && new RegExp(`(^|[^\\p{L}\\p{N}])${escRe(title)}($|[^\\p{L}\\p{N}])`, 'u').test(words);
      return src.filter((s, k) => !s.intro && s.id !== pinned && [s.title, tr[k]?.title].some((x) => x && says(x)));
    };

    // the selection a note's request goes with: its passage, or (#808) the whole sections from its own to the ones it names
    function requestSelection(o, n) {
      const sel = selection(o, n);
      const others = named(o, n);
      if (!sel || !others.length) return sel;
      const src = sourceSections(o);
      const pinned = src.find((s) => s.id === root.DocsReview.placeOf(n, src, o.doc));
      const ids = [...(pinned ? [pinned.id] : []), ...others.map((s) => s.id)];
      const at = ids.map((id) => src.findIndex((s) => s.id === id));
      const first = src[Math.min(...at)];
      const last = src[Math.max(...at)];
      const text = o.data.source.markdown.split('\n').slice(first.start - 1, last.end).join('\n');
      return { ...sel, src: `${first.start}-${last.end}`, text, sections: ids };
    }

    // #808 a change in which none of the sections the note names changed did not do what the note asked
    function untouched(o, n, res) {
      if (!res?.commit || typeof res.before !== 'string' || typeof res.after !== 'string') return [];
      const others = named(o, n, res.before);
      const now = root.DocsSections.split(res.after);
      if (!others.length || others.some((s) => now.find((x) => x.id === s.id)?.text !== s.text)) return [];
      const shown = ctx.sectionsOf(o);
      return others.map((s) => shown.find((x) => x.index === s.index)?.title || s.title);
    }

    // a note's request answered by the writer; a failed one is open again, saying why; #808 one the writer left as it
    // was, or whose change missed the sections it names, is open again with the reason, never applied by itself
    function answered(o, n, res) {
      n.queued = false;
      o.pendingNotes = (o.pendingNotes || []).filter((x) => x !== n);
      if (o.editing?.note === n) o.editing = null;
      n.error = res?.ok === false ? res.error || '' : '';
      n.unchanged = false;
      const missing = res?.ok === false ? [] : untouched(o, n, res);
      if (res?.unchanged) {
        n.unchanged = true;
        n.error = res.reply ? t('docs.note_unchanged', { reply: res.reply }) : t('docs.request_unchanged');
      } else if (missing.length) {
        missed.add(res.commit);
        n.unchanged = true;
        n.error = t('docs.note_sections_unchanged', { sections: missing.map((x) => `"${x}"`).join(', ') });
      } else if (res?.ok !== false) { n.answer = 'applied'; n.commit = res?.commit || null; rememberApplied(o, n); }
      if (docs.open !== o) return;
      ctx.changed();
    }

    // the next job of DocsRequests: the oldest note on its way
    function next(o) {
      const n = (o.pendingNotes || [])[0];
      if (!n) return null;
      return async () => {
        const res = await ctx.send(o, { text: request(n), said: n.reviewRequest || n.text, selection: requestSelection(o, n), reviewed: true });
        answered(o, n, res);
        if (res?.ok === false && docs.open === o) ctx.editorError(res.error);
      };
    }

    // the notes given to the writer: sent at the edit gate, one at a time; at the approval gate the run goes back to
    // editing first (a revise that does not go through opens them again)
    async function give(o, list) {
      for (const n of list) { n.queued = true; n.error = ''; }
      o.pendingNotes = [...(o.pendingNotes || []), ...list];
      ctx.changed();
      const g = o.gate;
      if (!g || g.edit) { await ctx.wake(o); return; }
      if (ctx.yesNoGate(g)) return;
      await ctx.answerGate('revise');
      if (o.gate !== g) return;
      for (const n of list) n.queued = false;
      o.pendingNotes = o.pendingNotes.filter((x) => !list.includes(x));
      if (docs.open === o) ctx.changed();
    }

    // #566 "Apply the N recommended": the open `major` notes only (an optional one is applied or left one by one)
    async function applyAll() {
      const o = docs.open;
      const list = root.DocsPrimary.toResolve(o).majors; // the notes of the N the button names
      if (list.length && o.runId && o.gate) await give(o, list);
    }

    async function onNote(action, i) {
      const o = docs.open;
      const n = o?.notes[i];
      if (!n || !isOpen(n)) return undefined;
      if (action === 'more') { o.noteMore = o.noteMore === i ? null : i; return ctx.changed(); } // #566 the note's ⋯ (Edit)
      o.noteMore = null;
      if (action === 'apply') return o.runId && o.gate ? give(o, [n]) : undefined;
      if (action === 'dismiss') {
        forgetEdit(o, n);
        n.answer = 'left';
        n.error = '';
        leftTexts.set(reviewOf(o), new Set([...(leftTexts.get(reviewOf(o)) || []), n.text]));
        return ctx.changed();
      }
      // edit: its text in the writer's drawer, on its passage
      stopEditing();
      n.queued = true;
      o.selection = requestSelection(o, n);
      const section = sourceSections(o).find((s) => s.start <= Number(o.selection?.src.split('-')[0]) && s.end >= Number(o.selection?.src.split('-')[0]));
      const shown = section && ctx.sectionsOf(o).find((s) => s.index === section.index);
      if (o.lang === 'pt' && shown && o.selection) o.selection.title = shown.title;
      o.editing = { note: n, selection: o.selection };
      ctx.setDrawer(true); // #325 the text box is in the drawer, closed by default
      if (docs.chat?.input) { docs.chat.input.value = n.text; docs.chat.input.focus?.(); }
      ctx.renderChip();
      if (o.gate && !o.gate.edit && !ctx.yesNoGate(o.gate)) await ctx.answerGate('revise');
      return ctx.changed();
    }

    // the drawer closed, or another note edited, before the reworded note was asked: it is open again
    function stopEditing() {
      const o = docs.open;
      if (!o?.editing) return;
      const { note } = o.editing;
      o.editing = null;
      note.queued = false;
      if (docs.chat?.input && docs.chat.input.value === note.text) docs.chat.input.value = '';
      ctx.changed();
    }

    // an answer taken back: 'note:<index in o.notes>' or 'question:<index in o.answeredQuestions>'
    async function undo(key) {
      const o = docs.open;
      const [kind, i] = String(key).split(':');
      const n = kind === 'note' ? o?.notes[Number(i)] : null;
      const commit = n ? n.commit : o?.answeredQuestions?.[Number(i)]?.commit;
      if (!o || (n ? !n.answer : !commit)) return;
      const open = () => {
        if (!n) return ctx.questions.undone(o, (c) => c === commit);
        forgetEdit(o, n);
        if (n.answer === 'left') leftTexts.get(reviewOf(o))?.delete(n.text);
        n.answer = null;
        n.commit = null;
      };
      if (!commit) { open(); ctx.changed(); return; } // left as it was, or already covered: no change to take back
      if (root.DocsPrimary.isBusy(o)) return;
      o.answering = true; // nothing is sent nor approved while the text goes back
      ctx.changed();
      let done = false;
      try { done = await ctx.undo(commit); } finally { o.answering = false; }
      if (done) open(); // else refused, the toast says why: the answer stays
      if (docs.open !== o) return;
      ctx.changed();
      await ctx.wake(o);
    }

    // a change undone elsewhere (Compare versions): its answer is open again
    function takenBack(o) {
      const undone = (commit) => (o.changes || []).some((c) => c.commit === commit && c.undone);
      for (const n of o.notes || []) if (n.commit && undone(n.commit)) { forgetEdit(o, n); n.answer = null; n.commit = null; }
      ctx.questions.undone(o, undone);
    }

    // this review's notes answered before: applied since it (the change's subject names the note), or left as they were
    function recall(o) {
      const since = ctx.liveChanges(o).filter((c) => !(o.reviewedChanges || []).includes(c.commit) && !missed.has(c.commit));
      const texts = leftTexts.get(reviewOf(o));
      for (const n of o.notes) {
        if (!isOpen(n)) continue;
        const c = editedChange(o, n, since) || since.find((x) => String(x.subject || '').trim() === subjectOf(n).trim());
        if (c) { n.answer = 'applied'; n.commit = c.commit; } else if (texts?.has(n.text)) n.answer = 'left';
      }
    }

    // the notes on their way open again (no writer will come)
    function reopen(o) {
      for (const n of o.pendingNotes || []) n.queued = false;
      o.pendingNotes = [];
    }

    // notes not sent because their document was left: open again, in the document shown when it is the same one, else
    // kept for its next opening
    function handBack(o) {
      const rest = [...(o.pendingNotes || [])];
      reopen(o);
      if (!rest.length) return;
      const shown = docs.open && keyOf(docs.open) === keyOf(o) ? docs.open : null;
      if (!shown) { left.set(keyOf(o), rest); return; }
      shown.notes = [...shown.notes, ...rest.filter((n) => !shown.notes.some((x) => x.text === n.text))];
      ctx.changed();
    }

    // a document opened again: the notes handed back while it was closed
    function restore(o) {
      const kept = left.get(keyOf(o));
      if (!kept) return;
      left.delete(keyOf(o));
      o.notes = [...kept];
    }

    return {
      // Capture this review before acceptance can change the open document.
      onAccepted(o) {
        const keys = (o.notes || []).map(n => editKey(o, n));
        return () => keys.forEach(clearKey);
      },
      answered,
      applyAll,
      entriesOf,
      bySection,
      handBack,
      markReader,
      next,
      onNote,
      recall,
      saveDraft,
      render,
      reopen,
      restore,
      stopEditing,
      undo,
    };
  }

  root.DocsNotes = { create };
})(typeof window !== 'undefined' ? window : globalThis);
