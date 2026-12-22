// @ts-check
// Documents screen (#567, views/docs/docs-notes.js): the markup of the ONE list of what the person answers after the
// review (craftorio-docs assets/issues/documents-simple-flow/mockup.html): each reviewer's note is a question with two
// answers (Apply / Leave as it is), the writer's own questions (docs-decisions.js cardHtml) sit in the same list.
// listHtml({ entries, left, total, locked, why, busy, moreOpen }) → '' without entries. An entry:
//   { kind: 'note', state, index (in o.notes), note, place: { id, title }, passage }
//   { kind: 'question', state, decision, place, other }
//   { kind: 'answered', state: 'done', index (in o.answeredQuestions), items: [{ id, question, choice }], undo }
// state: open | pending (its request is on its way to the writer) | editing (its text is in the writer's drawer) | done.
// ordered(entries): what is important first (a `major` note, a question: it says so in words), then the optional notes,
// then the answered ones; the given order kept inside each. `locked` (#332) why nothing can be answered (the read-only
// original); `why` why a note cannot be applied (no run); `busy` why Undo of an applied one waits. Test ids:
// docs-review-notes, docs-answers-left, docs-review-note (docs-note-text, docs-note-apply, docs-note-discard,
// docs-note-more; #808 docs-note-send-again in place of Apply on a note the writer left as it was), docs-answer-pending, docs-answer-done (data-answer applied | left, docs-answer-undo).
// keepFocus(box, draw): draws the list again with the keyboard's focus on the same control, or on the next one to answer.
// Uses app.js globals (esc, t), Icons, Menu. Browser: window.DocsAnswers; Node: module.exports (ordered).
(function (root) {
  'use strict';

  /** @type {Record<string, any>} */
  const g = /** @type {Record<string, any>} */ (/** @type {unknown} */ (root)); // the page's window or Node's globalThis

  /** @param {any} e */
  const important = (e) => e.kind !== 'note' || e.note?.severity === 'major';
  /** @param {any} e */
  const rank = (e) => (e.state === 'done' ? 2 : important(e) ? 0 : 1);
  /** @param {any[]} entries @returns {any[]} */
  const ordered = (entries) => [0, 1, 2].flatMap((r) => (entries || []).filter((e) => rank(e) === r));

  if (typeof module === 'object' && module.exports) { module.exports = { ordered }; return; }

  /** @param {string} why */
  const off = (why) => (why ? ` disabled title="${esc(why)}"` : ''); // i18n-ignore

  // the section an answer is about, as its heading: a button that shows it in the document ("General": the whole one)
  /** @param {{ id: string, title: string }} place */
  function placeHtml(place) {
    const title = esc(place.title);
    if (place.id === g.DocsReview.GENERAL) return `<h4 class="docs-answer-place" title="${title}">${title}</h4>`; // i18n-ignore
    return `<h4 class="docs-answer-place"><button type="button" class="link-btn" data-docs-section="${esc(place.id)}" title="${title}">${title}</button></h4>`; // i18n-ignore
  }
  // how much it matters, in words, who asks and where
  /** @param {any} e */
  function metaHtml(e) {
    const imp = important(e);
    return `
          <div class="docs-answer-meta">
            <span class="badge${imp ? ' docs-answer-important' : ''}">${t(imp ? 'docs.answer_important' : 'docs.answer_optional')}</span>
            <span class="docs-answer-who">${t(e.kind === 'note' ? 'docs.reviewer_suggests' : 'docs.writer_asks')}</span>
            ${placeHtml(e.place)}
          </div>`;
  }

  // #566 the note's ⋯ with its Edit (the shared menu, Menu.menuHtml, bound by docs-notes.js), hidden while closed
  /** @param {number} i @param {boolean} open @param {string} locked */
  function noteMenu(i, open, locked) {
    const hidden = open ? '' : ' hidden';
    const entry = { id: 'edit', label: t('docs.edit'), testid: 'docs-note-edit', disabledReason: locked, attrs: `data-docs-note-edit="${i}"${hidden}` };
    const more = esc(t('docs.note_more'));
    return `
            <button type="button" class="btn sm ghost docs-note-more" data-testid="docs-note-more" data-docs-note-more="${i}" aria-haspopup="menu" aria-expanded="${open}" aria-label="${more}" title="${more}">⋯</button>
            <div class="docs-note-menu" data-docs-note-menu="${i}"${hidden}>${g.Menu.menuHtml([entry], { label: t('docs.note_more') })}</div>`; // i18n-ignore
  }

  /** @param {any} e @param {any} ctx */
  function noteHtml(e, { locked, why, moreOpen }) {
    const { note, index: i } = e;
    const imp = important(e);
    const hint = imp ? `${g.DocsDecisions.recommendedHtml()} ${t('docs.recommended_apply')}` : t('docs.optional_stays');
    // #808 a note the writer left as it was: "Send again" puts its text in the writer's drawer, to say it otherwise
    const send = note.unchanged
      ? `<button type="button" class="btn sm${imp ? ' docs-answer-rec' : ' ghost'}" data-testid="docs-note-send-again" data-docs-note-edit="${i}"${off(locked || why)}>${t('docs.send_again')}</button>`
      : `<button type="button" class="btn sm${imp ? ' docs-answer-rec' : ' ghost'}" data-testid="docs-note-apply" data-docs-note-apply="${i}"${off(locked || why)}>${t('docs.apply')}</button>`; // i18n-ignore
    return `
        <li class="docs-answer docs-review-note" data-testid="docs-review-note" data-docs-notes-group="${esc(e.place.id)}" data-docs-section="${esc(e.place.id)}">${metaHtml(e)}
          ${e.passage ? `<blockquote class="docs-note-quote" title="${esc(e.passage)}">“${esc(e.passage)}”</blockquote>` : ''}
          <p class="docs-note-text" data-testid="docs-note-text">${esc(note.text)}</p>
          ${note.error ? `<p class="error small" data-testid="docs-note-error" role="alert">${esc(note.error)}</p>` : ''}
          <div class="row docs-note-actions">
            ${send}
            <button type="button" class="btn sm ghost" data-testid="docs-note-discard" data-docs-note-dismiss="${i}"${off(locked)}>${t('docs.leave_as_is')}</button>${noteMenu(i, moreOpen === i, locked)}
          </div>
          <p class="muted small docs-answer-hint">${hint}</p>
        </li>`; // i18n-ignore
  }

  // on its way to the writer, or being reworded in the drawer: what happens, nothing to click
  /** @param {any} e */
  function waitingHtml(e) {
    const said = e.kind === 'note' ? e.note.text : e.decision.question;
    const line = e.state === 'editing' ? t('docs.answer_editing') : `<span class="spinner" aria-hidden="true"></span> ${t('docs.answer_applying')}`; // i18n-ignore
    return `
        <li class="docs-answer docs-answer-pending" data-testid="docs-answer-pending">${metaHtml(e)}
          <p class="docs-note-text">${esc(said)}</p>
          <p class="muted small docs-answer-hint">${line}</p>
        </li>`; // i18n-ignore
  }

  // an answered one: what was answered, and its Undo (a note's, or the writer's questions answered in one request)
  /** @param {any} e @param {any} ctx */
  function doneHtml(e, { locked, busy }) {
    const note = e.kind === 'note';
    const left = note && e.note.answer === 'left';
    const key = `${note ? 'note' : 'question'}:${e.index}`;
    const said = note ? t(left ? 'docs.note_left_as_is' : 'docs.answer_applied') : t('docs.answer_answered');
    const what = note ? `${e.place.title}: ${e.note.text}` : e.items.map((/** @type {any} */ x) => `${x.id} · ${x.question}: ${x.choice}`).join(' · ');
    const undo = note || e.undo ? `
          <button type="button" class="btn sm ghost docs-answer-undo" data-testid="docs-answer-undo" data-docs-answer-undo="${key}" aria-label="${esc(`${t('docs.change_undo')}: ${what}`)}"${off(locked || (left ? '' : busy))}>${g.Icons.icon('undo')}${t('docs.change_undo')}</button>` : '';
    return `
        <li class="docs-answer docs-answer-done" data-testid="docs-answer-done" data-answer="${left ? 'left' : 'applied'}">
          <span class="docs-answer-mark" aria-hidden="true">${g.Icons.icon(left ? 'minus' : 'check')}</span>
          <p class="docs-answer-said" title="${esc(what)}"><b>${said}</b> <span class="muted">· ${esc(what)}</span></p>${undo}
        </li>`; // i18n-ignore
  }

  /** @param {{ entries: any[], left: number, total: number, locked?: string, why?: string, busy?: string, moreOpen?: number | null }} args */
  function listHtml({ entries, left, total, locked = '', why = '', busy = '', moreOpen = null }) {
    if (!entries.length) return '';
    const ctx = { locked, why, busy, moreOpen };
    /** @param {any} e */
    const item = (e) => {
      if (e.state === 'done') return doneHtml(e, ctx);
      if (e.state !== 'open') return waitingHtml(e);
      return e.kind === 'note' ? noteHtml(e, ctx) : g.DocsDecisions.cardHtml({ ...e, meta: metaHtml(e), off: off(locked) });
    };
    // a control that is off says why in view too (#322)
    const openNote = entries.some((e) => e.kind === 'note' && e.state === 'open');
    const applied = entries.some((e) => e.state === 'done' && e.note?.answer !== 'left');
    const reason = locked || (openNote && why) || (applied && busy) || '';
    const optional = entries.filter((e) => !important(e) && e.state === 'open');
    const main = entries.filter((e) => !optional.includes(e));
    const count = left ? t('docs.answers_left', { count: left, total }) : t('docs.answers_all', { total });
    return `
      <div class="docs-answers" data-testid="docs-review-notes">
        <div class="docs-answers-head"><h3>${t(main.length ? 'docs.read_question' : 'docs.read_review')}</h3><span class="docs-answers-left" data-testid="docs-answers-left">${esc(count)}</span></div>
        <div class="docs-answers-bar" aria-hidden="true"><span style="width:${total ? Math.round((100 * (total - left)) / total) : 0}%"></span></div>
        ${reason ? `<p class="muted small docs-answers-why" data-testid="doc-note-apply-why">${esc(reason)}</p>` : ''}
        <ul class="docs-answers-list">${ordered(main).map(item).join('')}</ul>
        ${optional.length ? `<details class="docs-read-optional"><summary>${t('docs.read_suggestions')} (${optional.length})</summary><ul class="docs-answers-list">${optional.map(item).join('')}</ul></details>` : ''}
      </div>`; // i18n-ignore
  }

  // a redraw drops the focused control: back to the same one, else the first control to answer at its place or after,
  // else the last Undo (the answer just given may be the last one)
  const CONTROL = 'button:not([disabled]):not([data-docs-section]), textarea';
  /** @param {any} box @param {() => void} draw */
  function keepFocus(box, draw) {
    const el = globalThis.document?.activeElement;
    const had = !!el && el !== globalThis.document?.body && !!box.contains?.(el);
    if (!had) { draw(); return; }
    const was = /** @type {HTMLTextAreaElement} */ (el);
    const at = [...box.querySelectorAll('.docs-answer')].indexOf(was.closest('.docs-answer'));
    const data = [...was.attributes].filter((a) => a.name.startsWith('data-')).map((a) => `[${a.name}="${CSS.escape(a.value)}"]`).join('');
    const caret = was.tagName === 'TEXTAREA' ? was.selectionStart : null;
    draw();
    const same = data ? box.querySelector(`${was.tagName.toLowerCase()}${data}:not([disabled])`) : null;
    if (same) {
      same.focus({ preventScroll: true });
      if (caret !== null) same.setSelectionRange?.(caret, caret);
      return;
    }
    const open = [...box.querySelectorAll('.docs-answer:not(.docs-answer-done):not(.docs-answer-pending)')];
    const all = [...box.querySelectorAll('.docs-answer')];
    const next = open.find((li) => all.indexOf(li) >= at) || open[0];
    const control = next?.querySelector(CONTROL) || [...box.querySelectorAll('.docs-answer-undo:not([disabled])')].pop();
    control?.focus({ preventScroll: true });
  }

  g.DocsAnswers = { keepFocus, listHtml, ordered };
})(typeof window !== 'undefined' ? window : globalThis);
