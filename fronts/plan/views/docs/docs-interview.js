// @ts-check
// Documents screen (#333, views/docs/docs.js): the optional interview before an intent's first draft (frozen frames
// craftorio-docs assets/issues/editor-redesign/C7a, C7b, C7c). The composer (docs-new-item.js) offers "Start with an
// interview" (HOW, howDefault: recommended, preselected) or "Write directly" (nextStep: the understanding card or the
// draft); with the interview write-doc.yaml runs its `interview` step (the writer reads the code and the idea: an
// `understanding` and 4 to 6 `questions`) and waits at its `interview_answers` gate. Pure part (Node and page), every
// function returns a NEW state: create({ idea, understanding, questions }) opens on the understanding (at most 6
// questions kept); confirm opens the questions; adjust(correction) → 'rewriting' (the writer rewrites the WHOLE
// understanding, rewritten replaces it, nothing appended); answer (an option id or { other }), skip, back; finish
// ("Done, go ahead and write", at any time: every unanswered question skipped); resume (the first unanswered one);
// draftLines (the forming draft beside it: an answer's label, a skipped question's recommendation as an open decision);
// progress ("Question N of ~T"); feedback (the gate's `write` feedback the draft prompt reads). Page part: boxHtml (the
// idea, the understanding card with "It's right" / "Adjust" and the correction, the question card with its options,
// "Recommended" and "Other", back / skip / done, the writing card, the draft beside it) and controller(ctx), the
// one docs.js feeds the run's events (event: the interview step and its gate, never the drawer nor the generic
// gate answers; bar: the next step bar's status line while it asks). Only "Adjust" (choice adjust, the correction) and
// "Done, go ahead and write" (choice write, feedback) answer the gate; confirming, answering, skipping and going back
// stay on the screen (controller(ctx)). Uses app.js globals (esc, t, api) and DocsPanels.nextStepBar.
// #741: shownRunId() is the run whose interview is on screen; a change reports it (reportNotifyContext, docRunId).
// #857: an option row's text sits outside its control (the radio button) so it can be selected and copied into
// "Other"; selecting(e) says a click ended a text selection inside an option row (it selects, it does not choose).
// Browser: window.DocsInterview; Node: module.exports (HOW, howDefault, nextStep, create, confirm, adjust, rewritten,
// answer, skip, back, finish, resume, draftLines, progress, feedback).
(function (root) {
  'use strict';

  /** @type {Record<string, any>} */
  const g = /** @type {Record<string, any>} */ (/** @type {unknown} */ (root)); // the page's window or Node's globalThis

  /**
   * @typedef {{ id: string, label: string, recommended?: boolean }} Option
   * @typedef {{ id: string, q: string, why?: string, section?: string, options: Option[] }} Question
   * @typedef {string | { other: string }} Answer
   * @typedef {{ phase: string, idea: string, understanding: string, questions: Question[], index: number,
   *   answers: Record<string, Answer>, skipped: string[], correction: string }} State
   * @typedef {{ id: string, tag: 'answered' | 'open', text: string, q: string, num: number }} DraftLine
   */

  const HOW = ['interview', 'direct'];
  const howDefault = 'interview';
  const MAX_QUESTIONS = 6;
  const GATE = 'interview_answers';

  /** @param {string} how */
  const nextStep = (how) => (how === 'direct' ? 'draft' : 'understanding');

  /** @param {State} s @param {Partial<State>} patch @returns {State} */
  const next = (s, patch) => ({ ...structuredClone(s), ...patch });
  /** @param {State} s */
  const current = (s) => s.questions[s.index] || null;

  /** @param {{ idea?: string, understanding?: string, questions?: Question[] }} args @returns {State} */
  function create({ idea = '', understanding = '', questions = [] } = {}) {
    const list = Array.isArray(questions) ? questions.slice(0, MAX_QUESTIONS) : [];
    return { phase: 'understanding', idea: String(idea || ''), understanding: String(understanding || ''), questions: structuredClone(list), index: 0, answers: {}, skipped: [], correction: '' };
  }

  /** @param {State} s */
  const confirm = (s) => next(s, { phase: 'questions', index: 0 });

  /** @param {State} s @param {string} correction */
  function adjust(s, correction) {
    const text = String(correction || '').trim();
    return text ? next(s, { phase: 'rewriting', correction: text }) : next(s, {});
  }

  // the interview step's next visit may ask other questions (nothing answered yet: the adjustment comes first)
  /** @param {State} s @param {string} understanding @param {Question[]} [questions] */
  function rewritten(s, understanding, questions) {
    const patch = { phase: 'understanding', understanding: String(understanding || ''), correction: '' };
    if (!Array.isArray(questions) || !questions.length) return next(s, patch);
    return next(s, { ...patch, questions: structuredClone(questions.slice(0, MAX_QUESTIONS)), answers: {}, skipped: [], index: 0 });
  }

  // a pick (frame C7b): the answer selected, its line in the draft at once, the question still shown
  /** @param {State} s @param {Answer} value */
  function answer(s, value) {
    const q = current(s);
    if (!q) return next(s, {});
    const out = next(s, {});
    out.answers[q.id] = structuredClone(value);
    out.skipped = out.skipped.filter((id) => id !== q.id);
    return out;
  }

  /** @param {State} s */
  const finish = (s) => next(s, { phase: 'writing', skipped: s.questions.filter((q) => !(q.id in s.answers)).map((q) => q.id) });
  /** @param {State} s */
  const isLast = (s) => s.index >= s.questions.length - 1;

  // "Answer and continue": the next question, or the writing after the last one; nothing without an answer
  /** @param {State} s */
  function proceed(s) {
    const q = current(s);
    if (!q || !(q.id in s.answers)) return next(s, {});
    return isLast(s) ? finish(s) : next(s, { index: s.index + 1 });
  }

  // "Skip this one": an answer given dropped, an open decision instead; the last one starts the writing
  /** @param {State} s */
  function skip(s) {
    const q = current(s);
    if (!q) return next(s, {});
    const out = next(s, {});
    delete out.answers[q.id];
    if (!out.skipped.includes(q.id)) out.skipped.push(q.id);
    return isLast(s) ? finish(out) : next(out, { index: s.index + 1 });
  }

  /** @param {State} s */
  const back = (s) => s.index === 0 ? next(s, { phase: 'understanding' }) : next(s, { index: s.index - 1 });

  // the draft written (frame C7c, "Draft ready"): the answers and the open decisions kept
  /** @param {State} s */
  const ready = (s) => next(s, { phase: 'ready' });

  /** @param {State} s */
  const unansweredIndex = (s) => s.questions.findIndex((q) => !(q.id in s.answers));

  /** @param {State} s */
  function resume(s) {
    const at = unansweredIndex(s);
    return next(s, { phase: 'questions', index: at === -1 ? Math.max(0, s.questions.length - 1) : at });
  }

  /** @param {Question} q */
  const recommended = (q) => (q.options || []).find((o) => o.recommended) || (q.options || [])[0] || null;
  /** @param {Question} q @param {Answer} value */
  function answerText(q, value) {
    if (value && typeof value === 'object') return String(value.other || '');
    return (q.options || []).find((o) => o.id === value)?.label || String(value || '');
  }

  /** @param {State} s @returns {DraftLine[]} */
  function draftLines(s) {
    /** @type {DraftLine[]} */
    const lines = [];
    s.questions.forEach((q, i) => {
      if (q.id in s.answers) lines.push({ id: q.id, tag: 'answered', text: answerText(q, s.answers[q.id]), q: q.q, num: i + 1 });
      else if (s.skipped.includes(q.id)) lines.push({ id: q.id, tag: 'open', text: recommended(q)?.label || '', q: q.q, num: i + 1 });
    });
    return lines;
  }

  /** @param {State} s */
  const progress = (s) => ({ num: Math.min(s.index + 1, s.questions.length), total: s.questions.length, answered: Object.keys(s.answers).length });

  // the `write` answer's feedback (English, for the writer): the confirmed understanding, each answer, each question
  // left open with the writer's own recommendation; write-doc.yaml's draft prompt turns the open ones into decisions
  /** @param {State} s */
  function feedback(s) {
    const lines = draftLines(finish(s));
    const answered = lines.filter((l) => l.tag === 'answered');
    const open = lines.filter((l) => l.tag === 'open');
    return [
      `Confirmed understanding: ${s.understanding}`,
      'Answers:', ...(answered.length ? answered.map((l) => `- ${l.q} ${l.text}${typeof s.answers[l.id] === 'object' ? " (the owner's own answer)" : ''}`) : ['- none']),
      'Open (skipped or not asked; an open decision each, with your recommendation):', ...(open.length ? open.map((l) => `- ${l.q} Recommended: ${l.text}`) : ['- none']),
    ].join('\n');
  }

  // `pure`, not `api`: the page's controller calls app.js's global api (resolveApproval, runEvents)
  const pure = { HOW, howDefault, nextStep, create, confirm, adjust, rewritten, answer, proceed, skip, back, finish, ready, resume, draftLines, progress, feedback };
  if (typeof module === 'object' && module.exports) { module.exports = pure; return; }

  // ---- the page -----------------------------------------------------------------------------------------------
  // esc and t: app.js's page globals (lexical, not window properties), as docs-writer.js uses them
  /** @param {string} why */
  const off = (why) => ` disabled title="${esc(why)}"`; // i18n-ignore

  // an option row of the frames (radio, label, the "Recommended" badge): the understanding's and the question's.
  // #857 the row is not a button: its control is the radio (a button named by the label), so the label's text can be
  // selected and copied; a click anywhere on the row still reaches the row's data attributes (closest)
  /** @param {string} attrs @param {boolean} on @param {string} label @param {string} [extra] @param {string} [control] the radio's own attributes @param {string} [name] the radio's accessible name (default: the label) */
  const row = (attrs, on, label, extra = '', control = '', name = label) => `<div class="docs-decision-option" ${attrs}><button type="button" class="docs-decision-radio" aria-pressed="${on}" aria-label="${esc(name)}"${control}></button><span class="docs-decision-text">${esc(label)}</span>${extra}</div>`; // i18n-ignore
  // #857 a recommended option's row: the badge, and the radio named "label, Recommended" as the old button read
  /** @param {string} attrs @param {boolean} on @param {string} label @param {boolean} recommended */
  const optionRow = (attrs, on, label, recommended) =>
    recommended ? row(attrs, on, label, recBadge(), '', `${label}, ${t('docs.interview_recommended')}`) : row(attrs, on, label);
  // #857 a click that ends a text selection inside the clicked option row: the person selected its text (to copy it),
  // not chose it; the click is prevented and nothing is chosen. A click on the row's own radio (keyboard Enter/Space,
  // or the mouse on the radio) always chooses: it selects no text.
  /** @param {Event} e */
  function selecting(e) {
    if (/** @type {HTMLElement} */ (e.target)?.closest?.('.docs-decision-radio')) return false;
    const at = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target)?.closest?.('.docs-decision-option') || null);
    const sel = g.getSelection?.() || g.document?.getSelection?.();
    if (!at || !sel || sel.isCollapsed || !String(sel).trim()) return false;
    if (![sel.anchorNode, sel.focusNode].some((n) => n && at.contains(n))) return false;
    e.preventDefault?.();
    return true;
  }
  const recBadge = () => `<span class="badge docs-decision-rec">${writerFace('idle')}${esc(t('docs.interview_recommended'))}</span>`; // i18n-ignore

  /** @param {string} state */
  function writerFace(state) {
    return `<span class="docs-writer-face" aria-hidden="true">${g.Robots?.svg('writer', state, { visor: true }) || ''}</span>`;
  }

  /** @param {string} [clock] @param {boolean} [reading] @param {string} [doc] */
  function waitingHtml(clock = '', reading = !!clock, doc = 'intent') {
    const spec = doc === 'spec' || doc === 'plan';
    const title = spec ? 'docs.' + doc + (reading ? '_writing' : '_preparing') : reading ? 'docs.intent_reading' : 'docs.intent_preparing';
    const detail = spec ? 'docs.' + doc + (reading ? '_reading_detail' : '_preparing_detail')
      : (reading ? 'docs.intent_reading_detail' : 'docs.intent_preparing_detail');
    if (spec) return writingHtml(null, { doc, title, detail }, clock);
    return `<div class="docs-intent-wait">
      ${writerFace('thinking')}
      <h2>${esc(t(title))}</h2>
      <p>${esc(t(detail))}</p>
      <span class="docs-intent-wave" aria-hidden="true"></span>
      ${clock || (spec ? '' : esc(t('docs.run_usual', { duration: t('docs.intent_one_minute') })))}
    </div>`;
  }

  /** @param {State} s @param {{ fixing?: boolean, correction?: string, adjusted?: boolean }} ui */
  function understandingHtml(s, ui) {
    const rewriting = s.phase === 'rewriting';
    const actions = rewriting
      ? `<p role="status">${esc(t('docs.interview_rereading'))}</p>`
      : `${ui.fixing ? `<label class="docs-decision-other-field"><span>${esc(t('docs.interview_what_wrong'))}</span>
          <textarea rows="3" class="docs-decision-other-text" data-testid="docs-interview-correction" data-docs-interview-text="correction" placeholder="${esc(t('docs.interview_in_your_words'))}">${esc(ui.correction || '')}</textarea></label>` : ''}
        <div class="docs-interview-actions">
          ${ui.fixing
            ? `<button type="button" class="btn primary" data-testid="docs-interview-correction-send" data-docs-interview="correction-send"${(ui.correction || '').trim() ? '' : off(t('docs.interview_write_what_to_adjust'))}>${esc(t('docs.interview_send_adjustment'))}</button>`
            : `<button type="button" class="btn primary" data-testid="docs-interview-confirm" data-docs-interview="confirm">${esc(t('docs.interview_confirm_next'))} <span aria-hidden="true">→</span></button>`}
          <button type="button" class="btn ghost" data-testid="docs-interview-adjust" data-docs-interview="adjust" aria-expanded="${!!ui.fixing}">${esc(t(ui.fixing ? 'common.cancel' : 'docs.interview_adjust'))}</button>
        </div>`;
    const count = s.questions.length;
    return `<article class="docs-intent-confirm" data-testid="docs-interview-understanding-card">
        <div class="docs-writer-byline">${writerFace(rewriting ? 'thinking' : 'idle')}<strong>${esc(t('docs.intent_writer'))}</strong><span aria-hidden="true">·</span>${esc(t('docs.intent_interview'))}</div>
        <h2>${esc(t(ui.adjusted ? 'docs.intent_confirm_again' : 'docs.intent_confirm'))}</h2>
        <p class="docs-interview-understanding" data-testid="docs-interview-understanding">${esc(s.understanding)}</p>
        ${actions}
        ${!rewriting && !ui.fixing && count ? `<p class="muted docs-interview-note">${esc(t('docs.intent_up_next', { count }))}</p>` : ''}
      </article>`;
  }

  /** @param {State} s @param {{ otherOpen?: boolean, other?: string }} ui */
  function questionHtml(s, ui) {
    const q = current(s) || s.questions[s.questions.length - 1];
    if (!q) return '';
    const p = progress(s);
    const chosen = s.answers[q.id];
    const isOther = !!chosen && typeof chosen === 'object';
    const opt = (/** @type {Option} */ o) => optionRow(`data-testid="docs-interview-option" data-docs-interview-option="${esc(o.id)}"${o.recommended ? ' data-recommended="true"' : ''}`, chosen === o.id, o.label, !!o.recommended); // i18n-ignore
    const dots = s.questions.map((x, i) => {
      const label = t(x.id in s.answers ? 'docs.interview_dot_answered' : 'docs.interview_dot', { num: i + 1 });
      return `<button type="button" class="docs-interview-dot" data-docs-interview-go="${i}" data-answered="${x.id in s.answers}"${i === s.index ? ' aria-current="true"' : ''} aria-label="${esc(label)}" title="${esc(label)}"></button>`; // i18n-ignore
    }).join('');
    const otherText = ui.otherOpen ? ui.other || '' : isOther ? /** @type {{ other: string }} */ (chosen).other : ui.other || '';
    return `
      <article class="docs-intent-confirm docs-intent-question">
        <div class="docs-writer-byline">${writerFace('idle')}<strong>${esc(t('docs.intent_writer'))}</strong><span aria-hidden="true">·</span>
          <span data-testid="docs-interview-progress">${esc(t('docs.intent_question_number', { num: p.num, total: p.total }))}</span>
        </div>
        <div class="docs-interview-dots">${dots}</div>
        <div class="docs-question-window"><div class="docs-question-page" data-index="${s.index}">
        <h2 data-testid="docs-interview-question">${esc(q.q)}</h2>
        ${q.why ? `<p class="muted small docs-interview-why">${esc(q.why)}</p>` : ''}
        <div class="docs-decision-options">
          ${(q.options || []).map(opt).join('')}
          ${row('data-testid="docs-interview-other" data-docs-interview="other"', !!ui.otherOpen || isOther, t('docs.interview_other'), '', ` aria-expanded="${!!ui.otherOpen || isOther}"`)}
          ${ui.otherOpen || isOther ? `<label class="docs-decision-other-field"><span class="muted small">${esc(t('docs.interview_your_answer'))}</span>
            <textarea rows="2" class="docs-decision-other-text" data-testid="docs-interview-other-text" data-docs-interview-text="other" placeholder="${esc(t('docs.interview_in_your_words'))}">${esc(otherText)}</textarea></label>` : ''}
        </div>
        <div class="docs-interview-foot">
          <div class="docs-question-next"></div>
          <div class="docs-interview-actions">
            <button type="button" class="btn" data-testid="docs-interview-back" data-docs-interview="back" title="${esc(t(s.index === 0 ? 'docs.intent_back_to_idea' : 'docs.interview_back_help'))}">← ${esc(t('docs.interview_back'))}</button>
            <button type="button" class="btn" data-testid="docs-interview-skip" data-docs-interview="skip">${esc(t('docs.interview_skip'))}</button>
          </div>
          <button type="button" class="btn" data-testid="docs-interview-done" data-docs-interview="done">${esc(t('docs.interview_done'))}</button>
        </div>
        <p class="muted small docs-interview-note">${esc(t('docs.interview_skipped_become_decisions'))}</p>
        </div></div>
      </article>`; // i18n-ignore
  }

  /** @param {State} s */
  function counts(s) {
    const lines = draftLines(s);
    const answered = lines.filter((l) => l.tag === 'answered').length;
    return { answered, open: lines.length - answered };
  }

  // frame C7c's sentence ("4 answers ... and 2 unanswered questions became open decisions ..."), each count a catalog
  // plural (i18n.js picks the form), the open part only when a question is left; `ready` the written draft's tense
  /** @param {State} s @param {boolean} ready */
  function countsText(s, ready) {
    const c = counts(s);
    const answered = t(ready ? 'docs.interview_ready_answered' : 'docs.interview_writing_answered', { count: c.answered });
    if (!c.open) return t(ready ? 'docs.interview_ready_text_all' : 'docs.interview_writing_text_all', { answered });
    const open = t(ready ? 'docs.interview_ready_open' : 'docs.interview_writing_open', { count: c.open });
    return t(ready ? 'docs.interview_ready_text' : 'docs.interview_writing_text', { answered, open });
  }

  /** @param {State | null} s @param {any} [ui] @param {string} [clock] */
  function writingHtml(s, ui = {}, clock = '') {
    const staged = ui.doc === 'spec' || ui.doc === 'plan';
    const title = ui.preparing ? 'docs.preparing_document' : ui.title || (staged ? 'docs.' + ui.doc + '_writing' : ui.sending ? 'docs.intent_updating' : ui.waiting ? 'docs.intent_wait_review' : 'docs.intent_writing');
    const detail = ui.preparing ? t('docs.preparing_document_hint') : staged ? t(ui.detail || 'docs.' + ui.doc + '_writing_detail') : ui.waiting ? t('docs.interview_more_wait') : s ? countsText(s, false) : t('docs.intent_writing_detail');
    return `<div class="docs-intent-wait docs-interview-writing" role="status"${ui.preparing ? ' data-preparing="true"' : ''}>
      ${writerFace('thinking')}
      <h2>${esc(t(title))}</h2>
      <p>${esc(detail)}</p>
      <span class="docs-intent-wave" aria-hidden="true"></span>
      <div class="docs-intent-clock" aria-live="off">${clock}</div>
    </div>`;
  }

  /** @param {State} s @param {any} ui */
  function readyHtml(s, ui) {
    const duration = ui.tookMs && g.DocsRun?.duration?.(ui.tookMs);
    return `<article class="docs-intent-confirm docs-interview-ready" data-testid="docs-interview-ready">
      <div class="docs-writer-byline">${writerFace('done')}<strong>${esc(t('docs.intent_writer'))}</strong>
        ${duration ? `<span aria-hidden="true">·</span>${esc(duration)}` : ''}</div>
      <h2>${esc(t('docs.interview_ready'))}</h2>
      <p class="docs-interview-understanding">${esc(countsText(s, true))}</p>
      <div class="docs-intent-clock"></div>
      <div class="docs-interview-actions">
        <div class="docs-question-next"></div>
        ${unansweredIndex(s) < 0 ? '' : `<button type="button" class="btn ghost" data-testid="docs-interview-more" data-docs-interview="more">${esc(t('docs.interview_more'))}</button>`}
      </div>
      <details class="docs-question-idea">
        <summary>${esc(t('docs.intent_show_answers'))}</summary>
        ${draftHtml(s)}
      </details>
    </article>`;
  }

  // The optional summary after writing, by the intent's sections (a question's optional `section`, else the
  // expected outcome): an answer under its section, a question not reached yet as "Still to write" (data-tag
  // pending), a skipped one under Decisions as an open decision with the recommendation
  /** @type {Record<string, string>} */
  const SEC_KEY = { problem: 'docs.interview_sec_problem', outcome: 'docs.interview_sec_outcome', affected: 'docs.interview_sec_affected', constraints: 'docs.interview_sec_constraints', decisions: 'docs.interview_sec_decisions' };
  const SECTIONS = ['problem', 'outcome', 'affected', 'constraints'];
  /** @param {State | null} s */
  function draftHtml(s) {
    const done = new Map((s ? draftLines(s) : []).map((l) => [l.id, l]));
    /** @type {Record<string, Array<{ tag: string, text: string, num: number }>>} */
    const by = { decisions: [] };
    (s?.questions || []).forEach((q, i) => {
      const l = done.get(q.id);
      const sec = l?.tag === 'open' ? 'decisions' : (SECTIONS.includes(String(q.section)) ? String(q.section) : 'outcome');
      const text = !l ? t('docs.interview_pending_line', { num: i + 1 }) : l.tag === 'open' ? t('docs.interview_open_line', { question: l.q, recommended: l.text }) : l.text;
      (by[sec] ||= []).push({ tag: l?.tag || 'pending', text, num: i + 1 });
    });
    const tagKey = { answered: 'docs.interview_tag_answered', open: 'docs.interview_tag_open', pending: 'docs.interview_tag_pending' };
    const line = (/** @type {{ tag: string, text: string, num: number }} */ l) => `<li class="docs-interview-line" data-testid="docs-interview-draft-line" data-tag="${l.tag}"><span class="docs-interview-line-text">${esc(l.text)}</span><span class="muted small">${esc(t(tagKey[/** @type {'answered'} */ (l.tag)], { num: l.num }))}</span></li>`; // i18n-ignore
    const sections = [...SECTIONS, 'decisions'].filter((k) => by[k]?.length)
      .map((k) => `<section class="docs-interview-section"><h3>${esc(t(SEC_KEY[k]))}</h3><ul>${by[k].map(line).join('')}</ul></section>`).join(''); // i18n-ignore
    const title = t(s?.phase === 'ready' ? 'docs.interview_draft_title_ready' : 'docs.interview_draft_title');
    return `
      <aside class="docs-interview-draft" data-testid="docs-interview-draft" aria-label="${esc(title)}">
        <div class="docs-interview-draft-head"><strong>${esc(title)}</strong><span class="muted small">${esc(t('docs.interview_draft_help'))}</span></div>
        ${sections}
      </aside>`; // i18n-ignore
  }

  // the whole interview (data-testid docs-interview only while it is on: #docs-interview-box carries none)
  /** @param {State | null} s @param {any} ui */
  function boxHtml(s, ui = {}) {
    const idea = s?.idea || ui.idea || '';
    let card = waitingHtml();
    if (s?.phase === 'understanding' || s?.phase === 'rewriting') card = understandingHtml(s, ui);
    else if (s?.phase === 'questions') card = questionHtml(s, ui);
    else if (s?.phase === 'writing') card = writingHtml(s, ui);
    else if (s?.phase === 'ready') card = readyHtml(s, ui);
    return `
      <div class="docs-interview" data-testid="docs-interview" data-phase="${esc(s?.phase || 'reading')}">
        <div class="docs-interview-main">
          ${card}
        </div>
        ${idea && s?.phase === 'questions' ? `<details class="docs-question-idea"><summary>${esc(t('docs.interview_your_idea'))}</summary><p>${esc(idea)}</p></details>` : ''}
      </div>`; // i18n-ignore
  }

  // the next step bar's status line while the interview asks (the draft's own moment once it writes: '')
  /** @param {State | null} s */
  function hint(s) {
    if (!s) return t('docs.interview_reading');
    if (s.phase === 'rewriting') return t('docs.interview_rereading');
    if (s.phase === 'understanding') return t('docs.interview_hint_confirm');
    if (s.phase === 'questions') { const p = progress(s); return t('docs.interview_hint_question', { num: p.num, total: p.total }); }
    if (s.phase === 'ready') return t('docs.interview_hint_ready');
    return '';
  }

  // frame C7b's one filled next step in the bar: { action, label, disabled, why, hint }, null while the writer works
  // (understanding: "It's right, continue", or "Send the adjustment" under "Adjust"; a question: "Answer and continue",
  // off until an option is chosen or "Other" written, "Answer and write the draft" on the last one)
  /** @param {State | null} s @param {any} ui */
  function nextOf(s, ui = {}) {
    if (!s || s.phase === 'rewriting' || s.phase === 'writing') return null;
    if (s.phase === 'ready') return { action: 'open-draft', testid: 'docs-interview-open-draft', label: t('docs.interview_open_draft'), disabled: false, why: '', hint: t('docs.interview_hint_ready') };
    if (s.phase === 'understanding') {
      if (ui.fixing) return { action: 'correction-send', label: t('docs.interview_send_adjustment'), disabled: !String(ui.correction || '').trim(), why: t('docs.interview_write_what_to_adjust'), hint: t('docs.interview_hint_adjust') };
      return { action: 'confirm', label: t('docs.interview_confirm_next'), disabled: false, why: '', hint: t(ui.adjusted ? 'docs.interview_hint_confirm_again' : 'docs.interview_hint_confirm') };
    }
    const q = current(s) || s.questions[s.questions.length - 1];
    if (!q) return null;
    const p = progress(s);
    const chosen = q.id in s.answers;
    const last = s.index >= s.questions.length - 1;
    const disabled = ui.otherOpen ? !String(ui.other || '').trim() : !chosen;
    return {
      action: 'answer-next', label: t(last ? 'docs.interview_answer_and_write' : 'docs.interview_answer_and_continue'), disabled,
      why: t(ui.otherOpen ? 'docs.interview_write_your_answer' : 'docs.interview_choose_or_skip'),
      hint: t(chosen ? 'docs.interview_hint_chosen' : 'docs.interview_hint_question', { num: p.num, total: p.total }),
    };
  }

  /** @type {string | null} */
  let shown = null; // #741 the run whose document's interview is on screen (DocsInterview.shownRunId)

  // The controller: ctx { docs, renderGate, error, reload, moment }. Its state on the open document: o.interview { s,
  // gate, ui, pending, after, more }, kept by run id while the run lasts (the document left and opened again finds it;
  // another document's editor never shows it)
  /** @param {{ docs: any, renderGate: () => void, error: (m: string) => void, reload?: () => any, moment?: (o: any) => string }} ctx */
  function controller(ctx) {
    const $ = (/** @type {string} */ sel) => document.querySelector(sel);
    const mine = (/** @type {any} */ o) => ctx.docs.open === o;
    /** @type {Map<string, any>} */
    const kept = new Map(); // run id → its interview
    const freshOther = (/** @type {any} */ ui) => { ui.otherOpen = false; ui.other = ''; }; // a question change

    // Only the final answer goes to the engine. Scope local progress to the pending approval.
    /** @param {any} o @param {any} gate */
    function progressKey(o, gate) {
      return o.runId && gate?.approval_id
        ? 'craftorio.docs.interview.' + JSON.stringify([ctx.docs.projectId, o.runId, gate.approval_id])
        : '';
    }

    /** @param {any} o */
    function remember(o) {
      const iv = o.interview;
      const s = iv?.s;
      const key = progressKey(o, iv?.gate);
      if (!key || !s || !['questions', 'understanding'].includes(s.phase)) return;
      const { phase, index, answers, skipped } = s;
      const { otherOpen, other, fixing, correction } = iv.ui;
      try {
        g.localStorage?.setItem(key, JSON.stringify({ phase, index, answers, skipped, otherOpen, other, fixing, correction }));
      } catch { /* Private browsing or a full store: the in-memory interview still works. */ }
    }

    /** @param {any} o @param {any} gate */
    function forget(o, gate) {
      const key = progressKey(o, gate);
      try { if (key) g.localStorage?.removeItem(key); } catch { /* Storage unavailable. */ }
    }

    /** @param {any} o */
    function recall(o) {
      const iv = o.interview;
      const key = progressKey(o, iv.gate);
      if (!key) return;
      try {
        const saved = JSON.parse(g.localStorage?.getItem(key) || 'null');
        const s = /** @type {State} */ (iv.s);
        if (!saved || !Number.isInteger(saved.index) || !s.questions[saved.index]) return;
        s.phase = saved.phase === 'questions' ? 'questions' : 'understanding';
        s.index = saved.index;
        for (const q of s.questions) {
          const value = saved.answers?.[q.id];
          if (typeof value === 'string' && q.options?.some((opt) => opt.id === value)) s.answers[q.id] = value;
          else if (typeof value?.other === 'string') s.answers[q.id] = { other: value.other };
          else if (Array.isArray(saved.skipped) && saved.skipped.includes(q.id)) s.skipped.push(q.id);
        }
        iv.ui.otherOpen = saved.otherOpen === true;
        iv.ui.other = typeof saved.other === 'string' ? saved.other : '';
        iv.ui.fixing = saved.fixing === true;
        iv.ui.correction = typeof saved.correction === 'string' ? saved.correction : '';
      } catch { /* A malformed draft never blocks the real gate. */ }
    }

    // Animate only navigation. Repainting a selection must not move the question.
    /** @param {HTMLElement} box @param {HTMLElement | null | undefined} previous @param {boolean} answered */
    function slideQuestion(box, previous, answered) {
      const current = box.querySelector('.docs-question-page');
      if (!previous || !current?.animate || previous.dataset.index === current.getAttribute('data-index')
          || g.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
      const direction = Number(current.getAttribute('data-index')) > Number(previous.dataset.index) ? 1 : -1;
      const writer = box.querySelector('.docs-writer-byline .docs-writer-face');
      if (answered && writer && g.Robots?.svg) {
        writer.innerHTML = g.Robots.svg('writer', 'done', { visor: true });
        g.setTimeout(() => {
          if (writer.isConnected) writer.innerHTML = g.Robots.svg('writer', 'idle', { visor: true });
        }, 850);
      }
      // Keep the old page only as an inert visual during the slide.
      previous.inert = true;
      previous.setAttribute('aria-hidden', 'true');
      previous.className = 'docs-question-leaving';
      previous.querySelectorAll('[id], [data-testid]').forEach((el) => {
        el.removeAttribute('id');
        el.removeAttribute('data-testid');
      });
      current.after(previous);
      const timing = { duration: 360, easing: 'cubic-bezier(.32,0,.18,1)' };
      const offset = (/** @type {number} */ sign) => 'translateX(' + sign * direction * 102 + '%)';
      const exit = previous.animate([{ transform: 'none', opacity: 1 }, { transform: offset(-1), opacity: 0 }], timing);
      exit.onfinish = exit.oncancel = () => previous.remove();
      current.animate([{ transform: offset(1), opacity: 0 }, { transform: 'none', opacity: 1 }], timing);
    }

    // the box and the editor's class follow the document shown: its interview, or none (another document, the list)
    /** @param {any} o */
    function render(o, answered = false, keepShown = false) {
      const box = /** @type {HTMLElement | null} */ ($('#docs-interview-box'));
      if (!box || (o && !mine(o))) return;
      if (o && !o.interview && o.runId && kept.has(o.runId)) o.interview = kept.get(o.runId);
      const iv = o?.interview || null;
      if (iv?.left && o.data) reconcile(o); // the document read again: the events it missed while left
      box.hidden = !iv;
      const previous = /** @type {HTMLElement | null} */ (box.querySelector?.('.docs-question-page'));
      const before = box.querySelector?.('[data-testid="docs-interview-progress"]')?.textContent;
      box.innerHTML = iv ? boxHtml(iv.s, iv.ui) : '';
      if (before !== box.querySelector?.('[data-testid="docs-interview-progress"]')?.textContent) box.scrollTop = 0;
      $('#docs-editor-body')?.classList.toggle('docs-interviewing', !!iv);
      if (!box.dataset.wired) { box.dataset.wired = '1'; box.addEventListener('click', onClick); box.addEventListener('input', onInput); }
      if (o) ctx.renderGate();
      if (previous) slideQuestion(box, previous, answered);
      // #741 the engine learns which document's run is on screen: no nudge while it is, one when it is left
      // (`keepShown`: the same run's document opened again, its interview drawn back once read: no "left" in between)
      const id = (iv && o?.runId) || (keepShown ? shown : null);
      if (id !== shown) { shown = id; g.reportNotifyContext?.(); }
    }
    // the document left (the list, another document): docs.js drops its run's events from now on, so every kept
    // interview is caught up from the run's log when its document is open again. `nextRunId`: the run of the document
    // opened next; the same run as the one shown (its document reopened from the run queue) is not a leave (#741)
    const clear = (/** @type {string | null} */ nextRunId = null) => {
      for (const iv of kept.values()) iv.left = true;
      render(null, false, !!nextRunId && nextRunId === shown);
    };

    /** @param {any} o */
    function open(o) {
      if (!o.interview) o.interview = (o.runId && kept.get(o.runId)) || { s: null, gate: null, pending: null, ui: { idea: g.DocsNewItem?.ideaOf?.(o.item) || '' } };
      if (o.runId) kept.set(o.runId, o.interview);
      return o.interview;
    }

    // the interview over (the draft opened, the run ended)
    /** @param {any} o */
    function drop(o) {
      forget(o, o.interview?.gate);
      if (o.runId) kept.delete(o.runId);
      o.interview = null;
      render(o);
    }

    // the gate answered (adjust: the correction; write: the answers); before the gate arrives, sent once it does
    /** @param {any} o @param {string} choice @param {string} text */
    async function respond(o, choice, text) {
      const iv = o.interview;
      if (!iv) return;
      if (!iv.gate) { iv.pending = { choice, text }; return; }
      const gate = iv.gate;
      iv.gate = null;
      iv.resolving = true; // its approval.resolved not in the run's log yet: reconcile waits for the live events
      try {
        await api.resolveApproval(gate.approval_id, choice, text, o.runId);
        forget(o, gate);
      } catch (e) {
        // not sent: back to the card it was sent from (the understanding, or the first unanswered question)
        iv.gate = gate;
        if (iv.s) iv.s = choice === 'adjust' ? rewritten(iv.s, iv.s.understanding) : resume(iv.s);
        render(o);
        ctx.error(e instanceof Error ? e.message : String(e));
      } finally { iv.resolving = false; }
    }

    // "Answer more questions" after the draft: the new answers go to the writer in ONE request at the edit gate (the
    // whole document rewritten, as docs.js's requests send a selection), then the ready card again
    /** @param {any} o @param {any} gate */
    async function sendMore(o, gate) {
      const iv = o.interview;
      const src = o.data?.source?.markdown;
      if (!iv?.more || !gate?.approval_id || typeof src !== 'string') return;
      const { text, answers, sent } = iv.more;
      const tr = o.data.translation?.markdown;
      const whole = (/** @type {string} */ md) => ({ start: 1, end: md.split('\n').length });
      // the chat shown only while this document is the one open (another document's chat never gets these messages)
      const show = () => { if (ctx.docs.open === o) ctx.docs.chat?.setMessages?.(o.messages); };
      const say = (/** @type {string} */ role, /** @type {string} */ said) => { o.messages = [...(o.messages || []), { role, text: said, ts: new Date().toISOString() }]; show(); };
      const asked = !!String(answers || '').trim(); // no answer at all: no empty bubble
      iv.more = null;
      iv.ui.waiting = false;
      iv.ui.sending = true;
      o.requesting = true;
      if (asked) say('user', answers); // the chat holds the request and the writer's answer, as docs.js's requests and decisions do
      render(o);
      try {
        // #580 the translation only for a document that has one
        const prompt = [`Request: ${text}`, `Document: the ${o.doc || 'intent'} of \`${o.item}\`.`, `Answer source_text with the whole document (its front matter too), ${typeof tr === 'string' ? 'translation_text with the whole document in its translation, ' : ''}reply with one sentence.`].join('\n'); // i18n-ignore
        const turn = await api.requestEdit(o.runId, gate.approval_id, prompt);
        const out = turn?.output || {};
        if (typeof out.source_text !== 'string') throw new Error(t('docs.the_writer_gave_no_text'));
        const done = await api.applyDocRequest(ctx.docs.projectId, o.item, o.doc, `req-${Date.now()}`, text, { lines: whole(src), text: out.source_text },
          typeof tr === 'string' && typeof out.translation_text === 'string' ? { lines: whole(tr), text: out.translation_text } : null, o.runId);
        g.DocsActions?.published?.(done?.publish); // #652 the act published: what arrived, a conflict
        if (done?.commit && g.DocsWriter) o.lastChange = g.DocsWriter.changeOf({ commit: done.commit, before: src, after: out.source_text }); // #858 shown with its Undo
        o.problems = done?.problems || []; // the rewritten document's lint problems, as docs.js's requests show them
        say('agent', out.reply || turn.text || '');
        iv.sent = sent; // the next "Answer more questions" shows only what changed after these
        if (iv.s) iv.s = ready(iv.s);
      } catch (e) {
        if (asked) { o.messages = (o.messages || []).slice(0, -1); show(); } // the request not made: out of the chat again
        if (iv.s) iv.s = resume(iv.s);
        ctx.error(e instanceof Error ? e.message : String(e));
      } finally {
        o.requesting = false;
        iv.ui.sending = false;
        // the document shown, maybe read again while the request was out (left and reopened): its object, not `o`
        const shown = ctx.docs.open;
        if (shown?.interview === iv) { render(shown); await ctx.reload?.(); }
      }
    }

    // a gate restored on reopening: the interview's last understanding and questions, from the run's events
    /** @param {any} o */
    async function restore(o) {
      const gate = o.interview?.gate;
      const events = await api.runEvents(o.runId).catch(() => []);
      if (o.interview?.gate !== gate) return;
      const out = [...(events || [])].reverse().find((ev) => ev.type === 'step.finished' && ev.step_id === 'interview')?.output;
      if (out && o.interview && !o.interview.s) { o.interview.s = create({ idea: o.interview.ui.idea, understanding: out.understanding, questions: out.questions }); recall(o); render(o); }
    }

    // a kept interview caught up with the events its document missed while left (review 2): the run ended → gone; the
    // new answers waiting for the edit gate → sent now it waits; the correction's rewrite or the draft finished after
    // the interview gate's last answer → the rewritten understanding, or the ready card
    /** @param {any} o */
    async function reconcile(o) {
      const iv = o.interview;
      iv.left = false;
      if (iv.ui.sending) return; // "Answer more questions" out: its finally redraws the document shown
      if (iv.more) { if (o.gate?.step_id === 'edit') sendMore(o, o.gate); return; }
      const phase = iv.s?.phase;
      if (!['writing', 'rewriting'].includes(phase) || iv.pending || iv.resolving) return;
      /** @type {any[]} */
      let events = [];
      try { events = (await api.runEvents(o.runId)) || []; } catch { return; }
      if (!mine(o) || o.interview !== iv || iv.s?.phase !== phase) return; // live events came first
      const at = (/** @type {(ev: any) => boolean} */ pred) => { for (let i = events.length - 1; i >= 0; i--) if (pred(events[i])) return i; return -1; };
      if (at((ev) => (g.DocsRun?.RUN_ENDED || []).includes(ev.type)) !== -1) { drop(o); return; }
      const asked = new Set(events.filter((ev) => ev.type === 'approval.requested' && ev.step_id === GATE).map((ev) => ev.approval_id));
      const answered = at((ev) => ev.type === 'approval.resolved' && asked.has(ev.approval_id));
      const done = at((ev) => ev.type === 'step.finished' && ev.step_id === (phase === 'rewriting' ? 'interview' : 'draft'));
      if (answered === -1 || done < answered) return;
      const out = events[done].output || {};
      if (phase === 'rewriting') iv.s = rewritten(iv.s, out.understanding, out.questions);
      else if (!g.DocsPrimary?.MANUAL_REVIEW) { drop(o); await ctx.reload?.(); return; }
      else { iv.s = ready(iv.s); iv.ui.tookMs = took(events, events[done]); }
      render(o);
    }

    // how long the draft took (frame C7c's "Draft ready · 1 min 48 s"), from the run's events
    /** @param {any[]} events @param {any} ev */
    function took(events, ev) {
      const start = [...(events || [])].reverse().find((e) => e.type === 'step.started' && e.step_id === ev.step_id);
      const ms = Date.parse(String(ev.ts || '')) - Date.parse(String(start?.ts || ''));
      return Number.isFinite(ms) && ms > 0 ? ms : 0;
    }

    // true when the event is the interview's (docs.js handles it no further)
    /** @param {any} o @param {any} ev */
    function event(o, ev) {
      const iv = o.interview;
      if (ev.type === 'step.started' && ev.step_id === 'interview') { open(o); render(o); return true; }
      if (ev.type === 'step.finished' && ev.step_id === 'interview') {
        const out = ev.output || {};
        const cur = open(o);
        cur.s = cur.s ? rewritten(cur.s, out.understanding, out.questions) : create({ idea: cur.ui.idea, understanding: out.understanding, questions: out.questions });
        render(o);
        return true;
      }
      if (ev.type === 'approval.requested' && ev.step_id === GATE) {
        const cur = open(o);
        const changed = cur.gate && cur.gate.approval_id !== ev.approval_id;
        if (changed) { forget(o, cur.gate); cur.s = null; cur.ui = { idea: cur.ui.idea }; }
        cur.gate = ev;
        if (!cur.s) restore(o);
        const p = cur.pending;
        cur.pending = null;
        if (p) respond(o, p.choice, p.text);
        render(o);
        return true;
      }
      if (ev.type === 'approval.resolved' && ev.approval_id) forget(o, ev);
      return iv ? after(o, iv, ev) : false;
    }

    // the events after the interview's gate: the extra questions' edit gate, the draft's writing and the run's end
    /** @param {any} o @param {any} iv @param {any} ev */
    function after(o, iv, ev) {
      if (ev.type === 'approval.resolved' && ev.approval_id === iv.gate?.approval_id) { iv.gate = null; return true; }
      if (ev.type === 'approval.requested' && ev.step_id === 'edit' && iv.more) sendMore(o, ev);
      if (ev.type === 'step.started' && ['draft', 'compete'].includes(ev.step_id) && iv.s) { if (iv.s.phase !== 'writing') iv.s = finish(iv.s); render(o); }
      if (ev.type === 'step.finished' && ev.step_id === 'draft') {
        if (!iv.s || !g.DocsPrimary?.MANUAL_REVIEW) { drop(o); return false; }
        iv.s = ready(iv.s);
        iv.ui.tookMs = took(o.events, ev);
        render(o);
      }
      if ((g.DocsRun?.RUN_ENDED || []).includes(ev.type)) drop(o);
      return false;
    }

    /** @param {Event} e */
    function onInput(e) {
      const el = /** @type {HTMLTextAreaElement} */ (e.target);
      const o = ctx.docs.open;
      const which = el?.dataset?.docsInterviewText;
      if (!o?.interview || !which) return;
      if (which === 'other') o.interview.ui.otherOpen = true;
      o.interview.ui[which] = el.value;
      remember(o);
      ctx.renderGate(); // the bar's next step follows the text (off while empty)
      const send = /** @type {HTMLButtonElement | null} */ (which === 'correction' ? $('[data-docs-interview="correction-send"]') : null);
      if (!send) return;
      send.disabled = !el.value.trim();
      send.title = send.disabled ? t('docs.interview_write_what_to_adjust') : '';
    }

    // "Done, go ahead and write" (the card's, the last question's "Answer and continue" or "Skip this one"): the gate's
    // `write` answer; after the draft ("Answer more questions") the edit gate's request instead, once that gate waits
    /** @param {any} o */
    function write(o) {
      const iv = o.interview;
      const text = feedback(iv.s);
      // the chat shows the owner's own words: each answer new since the last one sent, "question answer" (docs-decisions.js)
      const same = (/** @type {any} */ a, /** @type {any} */ b) => JSON.stringify(a) === JSON.stringify(b);
      const lines = draftLines(iv.s).filter((l) => l.tag === 'answered');
      const fresh = lines.filter((l) => !same(iv.s.answers[l.id], iv.sent?.[l.id]));
      const sent = structuredClone(iv.s.answers);
      iv.s = finish(iv.s);
      if (!iv.after) { iv.sent = sent; respond(o, 'write', text); return; }
      const said = (fresh.length ? fresh : lines).map((l) => `${l.q} ${l.text}`).join('\n');
      iv.more = { text: `Build the owner's new interview answers into the draft (a question now answered leaves Open questions):\n${text}`, answers: said, sent }; // i18n-ignore
      if (o.gate?.step_id === 'edit') sendMore(o, o.gate);
      else iv.ui.waiting = true;
    }

    // one action of the card or of the bar's next step; false when it is not the interview's
    /** @param {any} o @param {string} action */
    function act(o, action) {
      const iv = o.interview;
      const ui = iv.ui;
      const focus = (/** @type {string} */ sel) => /** @type {HTMLElement | null} */ ($(sel))?.focus?.();
      if (action === 'confirm') { iv.s = confirm(iv.s); ui.fixing = false; }
      else if (action === 'adjust') { ui.fixing = !ui.fixing; render(o); focus('[data-docs-interview-text="correction"]'); return true; }
      else if (action === 'correction-send') {
        const text = String(ui.correction || '').trim();
        if (!text) return true;
        iv.s = adjust(iv.s, text); ui.fixing = false; ui.correction = ''; ui.adjusted = true;
        respond(o, 'adjust', text);
      } else if (action === 'other') { ui.otherOpen = true; render(o); focus('[data-docs-interview-text="other"]'); return true; }
      else if (action === 'answer-next') {
        const q = current(iv.s);
        const other = String(ui.other || '').trim();
        // "Other" written now, or an "Other" answer edited when its question shows again
        if (q && other && (ui.otherOpen || typeof iv.s.answers[q.id] === 'object')) iv.s = answer(iv.s, { other });
        if (!q || !(q.id in iv.s.answers)) return true; // nothing chosen: the button is off
        iv.s = proceed(iv.s);
        freshOther(ui);
        if (iv.s.phase === 'writing') write(o);
      } else if (action === 'back') { iv.s = iv.after && !iv.s.index ? ready(iv.s) : back(iv.s); freshOther(ui); }
      else if (action === 'skip') { iv.s = skip(iv.s); freshOther(ui); if (iv.s.phase === 'writing') write(o); }
      else if (action === 'done') write(o);
      else if (action === 'more' && unansweredIndex(iv.s) >= 0) { iv.s = resume(iv.s); iv.after = true; freshOther(ui); }
      else if (action === 'open-draft') { drop(o); ctx.reload?.(); return true; }
      else return false;
      render(o, action === 'answer-next');
      return true;
    }

    /** @param {Event} e */
    function onClick(e) {
      const at = (/** @type {string} */ sel) => /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target)?.closest?.(sel) || null);
      const o = ctx.docs.open;
      const iv = o?.interview;
      if (!iv?.s || selecting(e)) return;
      const option = at('[data-docs-interview-option]');
      const go = at('[data-docs-interview-go]');
      if (option) { iv.s = answer(iv.s, option.dataset.docsInterviewOption || ''); freshOther(iv.ui); render(o); }
      else if (go) { iv.s = { ...iv.s, index: Math.max(0, Math.min(Number(go.dataset.docsInterviewGo) || 0, iv.s.questions.length - 1)) }; freshOther(iv.ui); render(o); }
      else if (!act(o, at('[data-docs-interview]')?.dataset.docsInterview || '')) return;
      remember(o);
    }

    // the bar's next step (docs.js's editor click, before its own primary): true when it was the interview's
    /** @param {(sel: string) => HTMLElement | null} el */
    function click(el) {
      const btn = el('[data-docs-interview-next]');
      const o = ctx.docs.open;
      if (!btn || !o?.interview?.s) return false;
      if (!(/** @type {HTMLButtonElement} */ (btn)).disabled) {
        act(o, btn.dataset.docsInterviewNext || '');
        remember(o);
      }
      return true;
    }

    // the next step bar while the interview asks (otherwise docs.js's own, `fallback`): frame C7b's one filled step,
    // frame C7c's "Open the draft and review" once the draft is ready
    /** @param {any} o @param {string} fallback */
    function bar(o, fallback) {
      const iv = o?.interview;
      if (!iv) return fallback;
      const n = nextOf(iv.s, iv.ui);
      const text = n ? (n.disabled ? n.why : n.hint) : hint(iv.s);
      if (!n && !text) return fallback;
      const btn = n ? `<button type="button" id="docs-next-step" class="btn primary docs-primary" data-testid="${esc(n.testid || 'docs-next-step')}" data-docs-interview-next="${esc(n.action)}"${n.disabled ? off(n.why) : ''}>${esc(n.label)}</button>` : ''; // i18n-ignore
      return g.DocsPanels.nextStepBar(null, text, 0, btn);
    }

    return { bar, clear, click, event, render };
  }

  /** @param {any} q @param {any} draft @param {number} done @param {number} total */
  function pendingHtml(q, draft, done, total, saving = false) {
    const pick = draft?.pick;
    const other = pick === 'other';
    const why = !pick ? t('docs.read_pick') : other && !draft.text.trim() ? t('docs.decision_write_answer') : '';
    const option = (/** @type {string} */ key, /** @type {string} */ label, recommended = false) =>
      optionRow(`data-docs-pick="${key}"`, pick === key, label, recommended);
    const dots = Array.from({ length: total }, (_, i) =>
      `<span class="docs-interview-dot" data-answered="${i < done}" aria-current="${i === done}"></span>`).join('');
    return `<article class="docs-intent-confirm docs-intent-question" data-question="${esc(q.id)}">
      <div class="docs-pending-count">${esc(t('docs.intent_question_number', { num: done + 1, total }))}</div>
      <div class="docs-interview-dots" aria-hidden="true">${dots}</div>
      <h2>${esc(q.question)}</h2>
      <div class="docs-decision-options">
        ${q.options.map((/** @type {Option} */ opt, /** @type {number} */ i) => option(String(i), opt.label, opt.recommended)).join('')}
        ${option('unknown', t('docs.read_unknown'))}
        ${option('other', t('docs.interview_other'))}
        ${other ? `<label class="docs-decision-other-field"><span class="muted small">${esc(t('docs.interview_your_answer'))}</span>
          <textarea rows="2" class="docs-decision-other-text" data-docs-free-answer placeholder="${esc(t('docs.interview_in_your_words'))}">${esc(draft.text)}</textarea></label>` : ''}
      </div>
      <div class="docs-interview-foot">
        <button type="button" class="btn primary docs-primary" data-docs-save-pick="${esc(q.id)}" aria-busy="${saving}"${saving ? off(t('docs.read_saving')) : why ? off(why) : ''}>${esc(t(saving ? 'docs.read_saving' : 'docs.interview_answer_and_continue'))}</button>
        <button type="button" class="btn" data-docs-read="writer">${writerFace('idle')}${esc(t('docs.read_help'))}</button>
      </div>
      <p id="docs-answer-required" class="error small" role="alert" hidden></p>
    </article>`; // i18n-ignore
  }

  function planSavingHtml(clock = '') {
    return `<div role="status" class="docs-intent-wait">
      ${writerFace('thinking')}
      <h2>${esc(t('docs.plan_approving'))}</h2>
      <span class="docs-intent-wave" aria-hidden="true"></span>
      <div class="docs-intent-clock" aria-live="off">${clock}</div>
    </div>`;
  }

  const shownRunId = () => shown;
  g.DocsInterview = { ...pure, planSavingHtml, row, pendingHtml, selecting, boxHtml, controller, draftHtml, hint, shownRunId, waitingHtml, writingHtml };
})(typeof window !== 'undefined' ? window : globalThis);
