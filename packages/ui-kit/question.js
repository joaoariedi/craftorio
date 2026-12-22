// @ts-check
// The app's one question component (#591): wherever a person decides (an import, a run's gate, a writer's
// doubts, a setting's "How it works"), the screen draws this instead of its own form, so one adjustment
// reaches every screen. It receives data and returns the choice; it knows nothing of who asks. Its look
// is the approved design (craftorio-docs assets/issues/project-import: question-component.html and
// layout.md, the contract of every distance); the look is question.css.
// - markup(spec, uid?) → the component's HTML, a pure function of `spec` (`uid` makes its ids unique; mount
//   gives one per instance). spec = {
//     before, title, after, note: the title in a band of fixed height (a line before it, one after it,
//       a note that says what changed, role=status);
//     options: [{ id, icon, label, name, line, usualName, howItWorks, oracleSays, warning, pick, field }]
//       (`name`: the radio's accessible name instead of its label, e.g. the branch a branch's card stands for),
//     recommended: { id, reason, mark, selected, proof, proofFrom }: `mark` is the text at the end of its line
//       ("Recommended", "What I read"; default the catalog's "Recommended"), `selected: true` comes with it already
//       marked (one click per screen when the person agrees; without it nothing is marked); #720 `proof`: what proves
//       it, a line under the list that describes the recommended card (question-proof, data-from = proofFrom:
//       'reading' by default, or 'correction'), never inside it: every card of a list keeps its height;
//     chosen: the id of the person's own earlier answer, marked when drawn instead of the recommended one (#607);
//     heading: { level, id }: the title as another heading than an h3 (a screen whose title the question is: level 1
//       and the screen's id), which can then take the focus (tabindex -1) (#607);
//     keepHistory: keep previous exchanges visible inside a scrollable conversation,
//     historyNode: optional existing transcript before live replies in keepHistory mode,
//     readyQuestions: [{ question, answer, offer? }], ask: async (text) → answer,
//     mainButton: { label, labelOther }: `labelOther` once another option than the recommended one is marked;
//     ownAnswer: { label, placeholder, button, onAnswer(text) }: a quiet action beside the main button
//       that lets the person write their own answer instead of the options;
//     onChoose(id) }.
//   An answer is a string, or { text, offer: optionId }: the Oracle offers to mark that option, a "Mark
//   <label>" pill under its answer that selects it (never chooses). onChoose and choice() give the
//   option's own id (a number stays a number). Every part may be left out: no title, no recommended mark,
//   no usual name, no "How it works", no Oracle (its column shows only with a reason, ready questions or
//   `ask`), no line to write in (no `ask`: no AI connected), no main button. With no option, no main button and no
//   own answer, only the Oracle is drawn (beside a screen that asks nothing: the import's end).
// - The parts inside an option's card, general and so the component's (drawn by it, wired by it):
//   `oracleSays`: what the Oracle says when that option is marked instead of the recommended one (what
//     changes, never a judgement); the reason comes back with the recommended one;
//   `pick`: a quiet control inside the option's line, where `line` says `{pick}`: { label, value,
//     items: [{ value, meta }], suggested, suggestedLabel, filter, onPick(value) }. It opens a list
//     with a filter (the branches of a project, say), the suggested one marked; arrows, Enter and Esc;
//   `warning`: a line in the marked card only (a branch that looks wrong);
//   `field`: an optional value of the marked card only: { add, label, placeholder, value, onSave(value) },
//     a quiet "add" that opens a field in place (an environment's address).
//   `drawHow(container)`: a slot, not a part: the caller's own drawing under the opened explanation (the
//     import's branch diagram), called once when it first opens. Anything else a caller needs inside a
//     card (a select of its own) is out of the component.
//   `howItWorks` keeps its line breaks (one sentence per line, as the design writes it).
// - The options are cards in a role="radiogroup" named by the title: an icon (Icons.icon, drawn at 20 in a
//   box of 24 on the optical centre of the label's first line), the label, at the end of its line the
//   recommended mark, the usual name and "How it works" (one baseline, one right edge), and its one line.
//   "How it works" opens its explanation in place of the line, inside the card (it never chooses the
//   option; Esc closes it). Each option is named by its label and described by its recommended mark and
//   its line (aria-describedby). Roving tabindex: arrows move between the options (also from a card's
//   "How it works", which Tab may reach first, #607), Space selects the focused one, Enter selects it and calls onChoose(id); a click selects; the main button calls
//   onChoose(choice) and stays disabled until something is chosen.
// - The Oracle beside them (above them when the component is narrow): its face (Robots' visor, decoration,
//   aria-hidden), the balloon of what it said (the reason, or what the marked option changes), and under
//   it the person's turn. What the Oracle said ("reason", "answer", "error"), what the person said
//   ("asked", the person's colour, closing to the right) and what may be clicked (hollow pills, and the
//   field to write in) are told apart. At rest only "Ask the Oracle" shows; it opens the ready questions
//   (answered from the data, with no AI) and the line to write in (to `spec.ask`; without it a line says
//   only the ready questions answer and how to connect one). Once asked, the last question and its answer show, then "Another
//   question"; when `ask` throws, an error balloon says so and the rest keeps working.
// - One Oracle balloon at a time in the whole app: the question whose Oracle spoke last (on mount with a
//   reason, on a ready or typed question) shows its balloons; the others' balloon areas are hidden.
// - mount(container, spec) → { choice(), destroy() }: draws the component in `container` and wires it
//   (listeners on its root only); destroy removes it, its listeners and its turn to speak (an answer
//   arriving after destroy, or after another mount replaced it, is dropped). The keys it handles (Esc
//   on an open "How it works", a list or a field, Enter/Space on an option, Enter in a field) do not
//   reach the host. While `ask` runs the face draws the thinking Oracle and a balloon says it thinks;
//   once it answered, the speaking one. A `code` piece in backticks inside any text is drawn as code:
//   prose(text) → that HTML, escaped, for the screens that write such texts around the component.
// Browser: window.Question; Node: module.exports (markup only needs no DOM).
(function (root) {
  const isNode = typeof module === 'object' && module.exports;
  const t = (...a) => (isNode ? require('@craftorio/shared/i18n') : root.I18n)?.t(...a) ?? a[0];
  const icon = (name) => (isNode ? require('./icons.js') : root.Icons)?.icon(name) ?? '';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  // a sentence's `code` piece (a branch, a file) in the code font, as the design draws it
  const prose = (s) => esc(s).replace(/`([^`\n]+)`/g, '<code>$1</code>');
  const OPTION = '[data-testid="question-option"]';
  const HOW = '[data-testid="question-how"]';
  const tid = (name) => `[data-testid="${name}"]`;

  const hasOracle = (spec) => !!(spec.recommended?.reason || spec.readyQuestions?.length || typeof spec.ask === 'function');
  const recommendedId = (spec) => (spec.recommended?.id != null && (spec.options || []).some((o) => o.id === spec.recommended.id) ? spec.recommended.id : null);
  // the option marked when the component is drawn: the person's earlier answer, else the recommended one, when the caller says so
  const preselected = (spec) => (spec.chosen != null && (spec.options || []).some((o) => o.id === spec.chosen) ? spec.chosen
    : spec.recommended?.selected ? recommendedId(spec) : null);

  // the option a data attribute names, with its original id (a number stays a number)
  const optionOf = (spec, attr) => (spec.options || []).find((o) => String(o.id) === String(attr));

  // what the Oracle said or was told: a balloon (never a button)
  function balloonHtml(kind, text) {
    return `<div class="question-balloon question-balloon-${kind}" data-testid="question-balloon" data-kind="${kind}"><p class="question-balloon-text">${prose(text)}</p></div>`;
  }
  // a pill the person may click under the Oracle's answer: mark the option it offers
  const offerHtml = (offer) => `<button type="button" class="question-pill question-offer" data-testid="question-offer" data-option-id="${esc(offer.id)}">${esc(t('question.offer', { option: offer.label ?? offer.id }))}</button>`;

  // ---- the parts inside an option's card ----------------------------------------------------------------
  // inside the line's <p>: phrasing elements only (a <div> would close the paragraph)
  function pickHtml(o, uid, i, on) {
    const p = o.pick;
    const popId = `${uid}-pick-${i}`;
    return '<span class="question-pick-wrap">'
      + `<button type="button" class="question-pick" data-testid="question-pick" aria-haspopup="listbox" aria-expanded="false" aria-controls="${popId}" tabindex="${on ? 0 : -1}"`
      + `${p.label ? ` aria-label="${esc(`${p.label}: ${p.value ?? ''}`)}"` : ''}><code class="question-pick-current">${esc(p.value ?? '')}</code>${icon('chevron-down')}</button>`
      + `<span class="question-pick-pop" id="${popId}" data-testid="question-pick-pop" hidden></span></span>`;
  }
  // the open list, in the page only while it is open: one list and one filter at a time
  function pickListHtml(p, popId) {
    const items = (p.items || []).map((it, k) => `<span class="question-pick-item" role="option" id="${popId}-${k}" data-testid="question-pick-item" data-value="${esc(it.value)}" aria-selected="${String(it.value === p.value)}">`
      + `<span class="question-pick-value">${esc(it.value)}</span><span class="question-pick-meta">`
      + `${it.value === p.suggested ? `<span class="question-pick-suggested">${esc(p.suggestedLabel || t('question.pick_suggested'))}</span>${it.meta ? ' · ' : ''}` : ''}${esc(it.meta || '')}</span></span>`).join('');
    return `<label class="question-pick-filter">${icon('search')}<input type="text" autocomplete="off" data-testid="question-pick-filter" placeholder="${esc(p.filter || t('question.pick_filter'))}" aria-label="${esc(p.filter || t('question.pick_filter'))}" aria-controls="${popId}-list" /></label>`
      + `<span class="question-pick-list" id="${popId}-list" role="listbox"${p.label ? ` aria-label="${esc(p.label)}"` : ''}>${items}</span>`
      + `<span class="question-pick-empty" data-testid="question-pick-empty" hidden>${esc(t('question.pick_empty'))}</span>`;
  }

  function lineHtml(o, uid, i, on, lineId) {
    if (!o.line) return '';
    const parts = String(o.line).split('{pick}');
    const body = o.pick && parts.length === 2 ? `${prose(parts[0])}${pickHtml(o, uid, i, on)}${prose(parts[1])}` : prose(o.line);
    return `<p class="question-option-line" id="${lineId}">${body}</p>`;
  }

  function fieldHtml(f) {
    const saved = f.value
      ? `<code class="question-field-value" data-testid="question-field-value">${esc(f.value)}</code><button type="button" class="question-link" data-testid="question-field-add">${esc(t('question.field_change'))}</button>`
      : `<button type="button" class="question-link" data-testid="question-field-add">${esc(f.add || f.label || '')}</button>`;
    return `<span class="question-field" data-testid="question-field"><span class="question-field-shown">${saved}</span>`
      + '<span class="question-field-form" hidden>'
      + `<input type="text" autocomplete="off" class="question-field-input" data-testid="question-field-input" aria-label="${esc(f.label || f.add || '')}" placeholder="${esc(f.placeholder || '')}" value="${esc(f.value || '')}" />`
      + `<button type="button" class="question-btn" data-testid="question-field-done">${esc(t('question.field_done'))}</button>`
      + '</span></span>';
  }

  function optionHtml(o, i, spec, uid) {
    const recId0 = recommendedId(spec);
    const recommended = recId0 != null && recId0 === o.id;
    const chosen = preselected(spec);
    const on = chosen != null && chosen === o.id;
    const focusId = chosen ?? recId0 ?? spec.options[0]?.id;
    const bodyId = `${uid}-how-${i}`;
    const labelId = `${uid}-label-${i}`;
    const recId = `${uid}-rec-${i}`;
    const lineId = `${uid}-line-${i}`;
    const how = o.howItWorks
      ? `<button type="button" class="question-link question-how" data-testid="question-how" aria-expanded="false" aria-controls="${bodyId}">${esc(t('question.how_it_works'))}</button>`
      : '';
    const end = (recommended ? `<span class="question-recommended" id="${recId}" data-testid="question-recommended">${esc(spec.recommended.mark || t('question.recommended'))}</span>` : '')
      + (o.usualName ? `<span class="question-usual-name" data-testid="question-usual-name">${esc(o.usualName)}</span>` : '')
      + how;
    // the radio's name is its label only, not its "How it works" nor the opened explanation; its
    // description is the recommended mark, its one line and (#720) the proof under the list
    const described = [recommended && recId, o.line && lineId, recommended && spec.recommended.proof && `${uid}-proof`].filter(Boolean).join(' ');
    // `name`: the radio's name when the label is not what it is known by (a branch's card: the branch)
    const named = o.name ? `aria-label="${esc(o.name)}"` : `aria-labelledby="${labelId}"`;
    return `<div class="question-option${recommended ? ' is-recommended' : ''}" role="radio" aria-checked="${String(on)}" ${named}`
      + `${described ? ` aria-describedby="${described}"` : ''} tabindex="${o.id === focusId ? 0 : -1}"`
      + ` data-testid="question-option" data-option-id="${esc(o.id)}">`
      // an option without an icon of its own gets the radio's dot: a list has icons on every card, or dots
      + `<span class="question-option-icon" aria-hidden="true">${o.icon ? icon(o.icon) : '<i class="question-dot"></i>'}</span>`
      + `<span class="question-option-label" id="${labelId}">${prose(o.label)}</span>`
      + (end ? `<span class="question-option-end">${end}</span>` : '')
      + lineHtml(o, uid, i, on, lineId)
      + (o.howItWorks ? `<p class="question-how-body" id="${bodyId}" data-testid="question-how-body" hidden>${prose(o.howItWorks)}</p>` : '')
      + (o.howItWorks && typeof o.drawHow === 'function' ? '<span class="question-how-slot" data-testid="question-how-slot" hidden></span>' : '')
      + (o.warning ? `<p class="question-warning" data-testid="question-warning" role="status">${icon('circle-alert')}<span>${prose(o.warning)}</span></p>` : '')
      + (o.field ? fieldHtml(o.field) : '')
      + '</div>';
  }

  // the Oracle's first balloon: the reason, or what the marked option changes
  const saidFor = (spec, chosen) => {
    const o = chosen != null && chosen !== recommendedId(spec) ? (spec.options || []).find((x) => x.id === chosen) : null;
    return o?.oracleSays || spec.recommended?.reason || '';
  };

  function oracleHtml(spec) {
    if (!hasOracle(spec)) return '';
    const face = root.Robots?.svg ? root.Robots.svg('oracle', 'idle', { visor: true }) : '';
    const ready = (spec.readyQuestions || []).map((r, i) => `<button type="button" class="question-pill question-ready" data-testid="question-ready" data-ready-index="${i}">${esc(r.question)}</button>`).join('');
    const ask = typeof spec.ask === 'function'
      ? '<span class="question-ask" data-testid="question-ask" hidden>'
        + `<input type="text" autocomplete="off" class="question-ask-input" data-testid="question-ask-input" placeholder="${esc(t('question.ask_placeholder'))}" aria-label="${esc(t('question.ask_placeholder'))}" />`
        + `<button type="button" class="question-ask-send" data-testid="question-ask-send" aria-label="${esc(t('question.ask_send'))}" title="${esc(t('question.ask_send'))}" disabled>${icon('arrow-up')}</button>`
        + '</span>'
      : `<p class="question-no-ai" data-testid="question-no-ai" hidden>${esc(t('question.no_ai'))}</p>`;
    const said = saidFor(spec, preselected(spec));
    return '<aside class="question-oracle-col">'
      + `<span class="question-oracle" data-testid="question-oracle" aria-hidden="true">${face}</span>`
      + `<div class="question-balloons" data-testid="question-balloons" aria-live="polite">${said ? balloonHtml('reason', said) : ''}</div>`
      + '<div class="question-talk" data-testid="question-talk">'
      + ask
      + `<span class="question-ready-list" data-testid="question-ready-list" hidden>${ready}</span>`
      + `<button type="button" class="question-open" data-testid="question-open">${esc(t('question.ask_open'))}</button>`
      + '</div></aside>';
  }

  function mainLabel(spec, chosen) {
    const mb = spec.mainButton || {};
    const rec = recommendedId(spec);
    return (chosen != null && rec != null && chosen !== rec && mb.labelOther) || mb.label || t('question.continue');
  }

  // #720: the recommended option's proof, under the list and not in its card: a card only grows when it opens something
  // (craftorio-docs assets/issues/project-import/layout.md, section 6), and every card of a list keeps its height
  function proofHtml(spec, uid) {
    const rec = spec.recommended;
    if (!rec?.proof || recommendedId(spec) == null) return '';
    const from = rec.proofFrom || 'reading';
    return `<p class="question-proof" id="${uid}-proof" data-testid="question-proof" data-from="${esc(from)}">${icon(from === 'correction' ? 'pencil' : 'search')}<span>${prose(rec.proof)}</span></p>`;
  }

  function footHtml(spec) {
    if (!spec.mainButton && !spec.ownAnswer) return '';
    const chosen = preselected(spec);
    const own = spec.ownAnswer;
    return '<div class="question-foot" data-testid="question-foot">'
      + '<span class="question-foot-actions">'
      + (spec.mainButton ? `<button type="button" class="question-btn primary question-main" data-testid="question-main"${chosen == null ? ' disabled' : ''}><span class="question-main-label">${esc(mainLabel(spec, chosen))}</span>${icon('arrow-right')}</button>` : '')
      + (own ? `<button type="button" class="question-quiet" data-testid="question-own">${esc(own.label || '')}</button>` : '')
      + '</span>'
      + (own ? '<span class="question-own" hidden><span class="question-own-form">'
        + `<input type="text" autocomplete="off" class="question-own-input" data-testid="question-own-input" aria-label="${esc(own.label || '')}" placeholder="${esc(own.placeholder || '')}" />`
        + `<button type="button" class="question-btn primary question-own-send" data-testid="question-own-send">${esc(own.button || t('question.continue'))}</button>`
        + `</span><span class="question-foot-actions"><button type="button" class="question-quiet" data-testid="question-own-cancel">${esc(t('question.cancel'))}</button></span></span>` : '')
      + '</div>';
  }

  function markup(spec = {}, uid = 'question') {
    const options = spec.options || [];
    const titleId = spec.heading?.id || `${uid}-title`;
    const tag = `h${spec.heading?.level || 3}`;
    const title = spec.title ? `<${tag} class="question-title" id="${esc(titleId)}" data-testid="question-title"${spec.heading ? ' tabindex="-1"' : ''}>${prose(spec.title)}</${tag}>` : '';
    const head = title || spec.before || spec.after || spec.note
      ? '<div class="question-head">'
        + (spec.before ? `<p class="question-before">${esc(spec.before)}</p>` : '')
        + title
        + (spec.after ? `<p class="question-after">${esc(spec.after)}</p>` : '')
        + (spec.note ? `<p class="question-note" data-testid="question-note" role="status">${esc(spec.note)}</p>` : '')
        + '</div>'
      : '';
    const full = { ...spec, options };
    // nothing to choose nor to answer: the Oracle alone
    if (!options.length && !spec.mainButton && !spec.ownAnswer) return `<section class="question question-alone" data-testid="question">${head}<div class="question-body">${oracleHtml(full)}</div></section>`;
    return `<section class="question" data-testid="question">${head}`
      + `<div class="question-body${hasOracle(spec) ? '' : ' no-oracle'}">`
      + '<div class="question-col">'
      + `<div class="question-options" role="radiogroup"${title ? ` aria-labelledby="${titleId}"` : ''}>${options.map((o, i) => optionHtml(o, i, full, uid)).join('')}</div>`
      + proofHtml(full, uid)
      + footHtml(spec)
      + '</div>'
      + oracleHtml(spec)
      + '</div></section>';
  }

  // ---- one Oracle balloon at a time --------------------------------------------------------------------
  let speaking = null; // the mounted question whose Oracle spoke last
  function speak(inst) {
    if (speaking && speaking !== inst) speaking.silence();
    speaking = inst;
    inst.unsilence();
  }

  let seq = 0;
  function mount(container, spec = {}) {
    const uid = `question-${++seq}`;
    container.innerHTML = markup(spec, uid);
    const el = container.querySelector(tid('question'));
    const q = (name) => el.querySelector(tid(name));
    const balloons = q('question-balloons');
    const historyNode = spec.keepHistory && spec.historyNode;
    if (historyNode && balloons) balloons.prepend(historyNode);
    const talk = q('question-talk');
    const readyList = q('question-ready-list');
    const askBox = q('question-ask');
    const noAi = q('question-no-ai');
    const openBtn = q('question-open');
    const input = q('question-ask-input');
    const send = q('question-ask-send');
    const main = q('question-main');
    const face = q('question-oracle');
    let chosen = preselected(spec);
    let pending = false;
    let destroyed = false; // an answer arriving after destroy must not take the turn from a live question

    const options = () => [...el.querySelectorAll(OPTION)];
    const inst = {
      silence() { if (balloons && !historyNode) balloons.hidden = true; },
      unsilence() { if (balloons) balloons.hidden = false; },
    };
    const gone = () => destroyed || el.isConnected === false; // destroyed, or replaced by another mount
    const drawFace = (state) => {
      if (face && root.Robots?.svg) face.innerHTML = root.Robots.svg('oracle', state, { visor: true });
    };

    // the person's turn: closed ("Ask the Oracle" or "Another question"), open (the ready questions
    // and the line to write in) or pending (only the question and "thinking")
    function followReply() {
      if (!face || !balloons) return;
      const reply = balloons.querySelectorAll('[data-kind="reason"], [data-kind="answer"], [data-kind="error"]');
      const latest = reply[reply.length - 1];
      if (!latest || latest.contains(face)) return;
      const previous = face.closest('.question-balloon');
      const start = face.getBoundingClientRect().top;
      latest.append(face);
      if (!previous && !historyNode) return;
      const frame = balloons.getBoundingClientRect();
      balloons.scrollTop += Math.min(latest.getBoundingClientRect().top - frame.top - 1,
        Math.max(0, latest.getBoundingClientRect().bottom - frame.bottom + 1));
      if (!face.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const offset = Math.max(start, frame.top) - face.getBoundingClientRect().top;
      face.animate([
        { transform: 'translateY(' + offset + 'px)' },
        { transform: 'translateY(2px)', offset: 0.82 },
        { transform: 'translateY(0)' },
      ], { duration: 340, easing: 'cubic-bezier(.22,.75,.24,1)' });
    }
    function turn(state) {
      const left = readyList ? [...readyList.children].some((b) => !b.hidden) : false;
      if (readyList) readyList.hidden = state !== 'open' || !left;
      if (askBox) askBox.hidden = !spec.keepHistory && state !== 'open';
      if (noAi) noAi.hidden = state !== 'open';
      // nothing of the person's turn while the Oracle thinks: no empty row under its balloon
      if (talk) talk.hidden = !spec.keepHistory && state === 'pending';
      if (openBtn) {
        // nothing to open: no ready question left and no line to write in
        openBtn.hidden = (spec.keepHistory && !!askBox) || state !== 'closed' || (!left && !askBox);
        const asked = balloons ? balloons.querySelector('[data-kind="asked"]') : null;
        openBtn.textContent = asked ? t('question.ask_another') : (spec.askLabel || t('question.ask_open'));
      }
    }
    // a new exchange: the earlier question and its answer leave the view (they stay in the page, hidden)
    function newExchange() {
      if (!balloons || !talk) return;
      if (!spec.keepHistory) for (const b of balloons.querySelectorAll('[data-kind="asked"], [data-kind="answer"], [data-kind="error"]')) b.hidden = true;
      for (const b of talk.querySelectorAll(tid('question-offer'))) b.hidden = true;
    }
    // an answer is a string or { text, offer: optionId } (the Oracle offers to mark that option)
    const say = (kind, said) => {
      if (gone() || !balloons) return;
      const text = said && typeof said === 'object' ? said.text : said;
      const offer = said && typeof said === 'object' && said.offer != null ? optionOf(spec, said.offer) : null;
      balloons.insertAdjacentHTML('beforeend', balloonHtml(kind, String(text ?? '')));
      if (offer && openBtn) openBtn.insertAdjacentHTML('beforebegin', offerHtml(offer));
      speak(inst);
      if (spec.keepHistory && kind !== 'asked') followReply();
    };

    function select(opt) {
      const attr = opt.getAttribute('data-option-id');
      chosen = optionOf(spec, attr)?.id ?? attr;
      for (const o of options()) {
        o.setAttribute('aria-checked', String(o === opt));
        o.setAttribute('tabindex', o === opt ? '0' : '-1');
        // the controls inside a card answer only in the marked one
        for (const c of o.querySelectorAll(tid('question-pick'))) c.setAttribute('tabindex', o === opt ? '0' : '-1');
      }
      if (main) {
        main.disabled = false;
        const label = main.querySelector('.question-main-label');
        if (label) label.textContent = mainLabel(spec, chosen);
      }
      const reason = balloons?.querySelector('[data-kind="reason"] .question-balloon-text');
      const said = saidFor(spec, chosen);
      if (reason && said) reason.innerHTML = prose(said);
    }
    function moveTo(opt) {
      for (const o of options()) o.setAttribute('tabindex', o === opt ? '0' : '-1');
      opt.focus({ preventScroll: true });
      opt.scrollIntoView?.({ block: 'nearest' }); // focus never scrolls the page (#208): a card out of sight is brought in here
    }
    function toggleHow(btn, open) {
      const card = btn.closest(OPTION);
      const body = card?.querySelector(tid('question-how-body'));
      const line = card?.querySelector('.question-option-line');
      const on = open ?? btn.getAttribute('aria-expanded') !== 'true';
      btn.setAttribute('aria-expanded', String(on));
      if (body) body.hidden = !on;
      // the caller's own drawing under the explanation (a slot: what it draws is not the component's)
      const slot = card?.querySelector(tid('question-how-slot'));
      if (slot) {
        slot.hidden = !on;
        if (on && !slot.childNodes.length) optionOf(spec, card.getAttribute('data-option-id'))?.drawHow?.(slot);
      }
      // the explanation takes the place of the line; the line keeps describing the option
      if (line && body) line.classList.toggle('is-replaced', on);
    }

    // ---- the pick control inside an option's line ----
    const pickOf = (node) => node.closest?.('.question-pick-wrap');
    const pickSpec = (wrap) => optionOf(spec, wrap.closest(OPTION)?.getAttribute('data-option-id'))?.pick;
    const pickItems = (wrap) => [...wrap.querySelectorAll(tid('question-pick-item'))].filter((x) => !x.hidden);
    function pickActive(wrap, item) {
      const filter = wrap.querySelector(tid('question-pick-filter'));
      for (const x of wrap.querySelectorAll(tid('question-pick-item'))) x.classList.toggle('is-active', x === item);
      if (filter) { if (item) filter.setAttribute('aria-activedescendant', item.id); else filter.removeAttribute('aria-activedescendant'); }
    }
    function pickOpen(wrap, on) {
      const btn = wrap.querySelector(tid('question-pick'));
      const pop = wrap.querySelector(tid('question-pick-pop'));
      btn.setAttribute('aria-expanded', String(on));
      pop.hidden = !on;
      pop.innerHTML = on ? pickListHtml(pickSpec(wrap), pop.id) : '';
      if (on) {
        const filter = wrap.querySelector(tid('question-pick-filter'));
        pickFilter(wrap);
        pickActive(wrap, wrap.querySelector('[aria-selected="true"]') || pickItems(wrap)[0] || null);
        filter.focus({ preventScroll: true });
      }
    }
    function pickFilter(wrap) {
      const text = (wrap.querySelector(tid('question-pick-filter')).value || '').trim().toLowerCase();
      for (const x of wrap.querySelectorAll(tid('question-pick-item'))) x.hidden = !!text && !String(x.getAttribute('data-value')).toLowerCase().includes(text);
      const left = pickItems(wrap);
      wrap.querySelector(tid('question-pick-empty')).hidden = left.length > 0;
      if (!left.some((x) => x.classList.contains('is-active'))) pickActive(wrap, left[0] || null);
    }
    function pickChoose(wrap, item) {
      const value = item.getAttribute('data-value');
      const p = pickSpec(wrap);
      if (p) p.value = value; // the list opened again marks it
      const cur = wrap.querySelector('.question-pick-current');
      if (cur) cur.textContent = value;
      const btn = wrap.querySelector(tid('question-pick'));
      if (p?.label) btn.setAttribute('aria-label', `${p.label}: ${value}`);
      pickOpen(wrap, false);
      btn.focus({ preventScroll: true });
      p?.onPick?.(value);
    }

    // ---- an optional value of the marked card ----
    function fieldOpen(box, on) {
      box.querySelector('.question-field-shown').hidden = on;
      box.querySelector('.question-field-form').hidden = !on;
      if (on) box.querySelector(tid('question-field-input')).focus({ preventScroll: true });
      else box.querySelector(tid('question-field-add')).focus({ preventScroll: true });
    }
    function fieldSave(box) {
      const f = optionOf(spec, box.closest(OPTION)?.getAttribute('data-option-id'))?.field;
      const value = (box.querySelector(tid('question-field-input')).value || '').trim();
      if (f) f.value = value;
      box.querySelector('.question-field-shown').innerHTML = value
        ? `<code class="question-field-value" data-testid="question-field-value">${esc(value)}</code><button type="button" class="question-link" data-testid="question-field-add">${esc(t('question.field_change'))}</button>`
        : `<button type="button" class="question-link" data-testid="question-field-add">${esc(f?.add || f?.label || '')}</button>`;
      fieldOpen(box, false);
      f?.onSave?.(value);
    }

    // ---- the person's own answer, beside the main button ----
    const own = q('question-own');
    const ownForm = el.querySelector('.question-own');
    const ownInput = q('question-own-input');
    const actions = el.querySelector('.question-foot-actions');
    let before = null; // the option marked before the person started writing their own answer
    function ownOpen(on) {
      if (!ownForm || !actions) return;
      actions.hidden = on;
      ownForm.hidden = !on;
      el.querySelector('.question-foot')?.classList.toggle('is-own', on);
      if (on) {
        // writing their own answer, no option is the answer: none stays marked
        before = options().find((o) => o.getAttribute('aria-checked') === 'true') || null;
        for (const o of options()) o.setAttribute('aria-checked', 'false');
        chosen = null;
        if (main) main.disabled = true;
        ownInput?.focus({ preventScroll: true });
      } else {
        if (before) select(before);
        own?.focus({ preventScroll: true });
      }
    }
    function ownDone() {
      const text = (ownInput?.value || '').trim();
      if (text) spec.ownAnswer?.onAnswer?.(text);
      else ownInput?.focus({ preventScroll: true });
    }

    async function sendTyped() {
      const text = (input?.value || '').trim();
      if (!text || pending) return;
      input.value = '';
      send.disabled = true;
      newExchange();
      say('asked', text);
      pending = true;
      drawFace('thinking');
      turn('pending');
      balloons.insertAdjacentHTML('beforeend', `<div class="question-balloon question-balloon-thinking" data-testid="question-thinking" role="status"><p class="question-balloon-text">${esc(t('question.thinking'))}</p></div>`);
      if (spec.keepHistory) balloons.scrollTop = balloons.scrollHeight;
      balloons.setAttribute('aria-busy', 'true');
      let answer;
      try {
        answer = await spec.ask(text);
      } catch (err) {
        say('error', t('question.ai_failed', { error: err?.message || String(err) }));
        return;
      } finally {
        // only destroy skips this: a question hidden by its screen (off the page) comes back usable
        if (!destroyed) {
          pending = false;
          drawFace('speaking');
          balloons.querySelector(tid('question-thinking'))?.remove();
          balloons.removeAttribute('aria-busy');
          if (send) send.disabled = !input.value.trim();
          turn('closed');
        }
      }
      say('answer', answer);
    }

    // a click inside a card's own parts (the pick, the field): true when handled, so the option is not marked
    function clickPart(target) {
      const wrap = pickOf(target);
      if (wrap && el.contains(wrap) && wrap.closest(OPTION)?.getAttribute('aria-checked') === 'true') {
        const item = target.closest?.(tid('question-pick-item'));
        if (item) pickChoose(wrap, item);
        else if (target.closest?.(tid('question-pick'))) pickOpen(wrap, wrap.querySelector(tid('question-pick-pop')).hidden);
        return true; // the list and its filter never mark the option
      }
      const field = target.closest?.(tid('question-field'));
      if (!field || !el.contains(field)) return false;
      if (target.closest?.(tid('question-field-add'))) fieldOpen(field, true);
      else if (target.closest?.(tid('question-field-done'))) fieldSave(field);
      return true;
    }
    function askReady(ready) {
      const r = spec.readyQuestions?.[Number(ready.getAttribute('data-ready-index'))];
      if (!r) return;
      ready.hidden = true; // asked: it moves into the balloons
      newExchange();
      say('asked', r.question);
      say('answer', r.offer != null ? { text: r.answer, offer: r.offer } : r.answer);
      drawFace('speaking');
      turn('closed');
    }
    function markOffered(offer) {
      const opt = options().find((o) => o.getAttribute('data-option-id') === offer.getAttribute('data-option-id'));
      if (opt) { select(opt); opt.focus({ preventScroll: true }); }
    }
    function openTurn() {
      turn('open');
      const first = input ?? [...(readyList?.children || [])].find((b) => !b.hidden);
      first?.focus({ preventScroll: true });
    }
    // the buttons, by test id: what each one does
    const BUTTONS = {
      'question-open': () => openTurn(),
      'question-ready': (b) => askReady(b),
      'question-offer': (b) => markOffered(b),
      'question-ask-send': () => sendTyped(),
      'question-main': () => { if (chosen != null) spec.onChoose?.(chosen); },
      'question-own': () => ownOpen(true),
      'question-own-send': () => ownDone(),
      'question-own-cancel': () => ownOpen(false),
    };

    const onClick = (e) => {
      const target = e.target;
      const how = target.closest?.(HOW);
      if (how && el.contains(how)) { toggleHow(how); return; }
      if (clickPart(target)) return;
      for (const [name, act] of Object.entries(BUTTONS)) {
        const b = target.closest?.(tid(name));
        if (b && el.contains(b)) { act(b); return; }
      }
      const opt = target.closest?.(OPTION);
      if (opt && el.contains(opt)) select(opt);
    };
    const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
    // the pick list: its filter moves through the list, Enter picks, Esc closes
    function keyPick(e, wrap) {
      const target = e.target;
      const pop = wrap.querySelector(tid('question-pick-pop'));
      if (e.key === 'Escape' && !pop.hidden) { stop(e); pickOpen(wrap, false); wrap.querySelector(tid('question-pick'))?.focus({ preventScroll: true }); return; }
      if (!target.matches?.(tid('question-pick-filter'))) {
        if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); // the button's own keys, not the option's
        return;
      }
      const list = pickItems(wrap);
      const at = list.findIndex((x) => x.classList.contains('is-active'));
      const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: list.length - 1 }[e.key];
      if (to !== undefined && list.length) { stop(e); pickActive(wrap, list[(to + list.length) % list.length]); }
      else if (e.key === 'Enter') { stop(e); if (list[at]) pickChoose(wrap, list[at]); }
    }
    // a text line of the component: Enter does `done`, Esc does `cancel` (when given); neither reaches the host
    function keyLine(e, done, cancel) {
      if (e.key === 'Enter') { stop(e); done(); } else if (e.key === 'Escape' && cancel) { stop(e); cancel(); }
    }
    function keyField(e, field) {
      if (e.target.matches?.(tid('question-field-input'))) keyLine(e, () => fieldSave(field), () => fieldOpen(field, false));
      else if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
    }
    // a key on an option's card, or on its How it works, which answers only the arrows here (Enter and Space open it)
    function keyOption(e, card) {
      const list = options();
      const at = list.indexOf(card);
      const to = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: list.length - 1 }[e.key];
      if (to !== undefined) {
        e.preventDefault();
        moveTo(list[(to + list.length) % list.length]);
      } else if (e.target === card && (e.key === ' ' || e.key === 'Enter')) {
        // the choice is made here, not also the host's Enter (a wizard's next step)
        stop(e);
        select(card);
        if (e.key === 'Enter') spec.onChoose?.(chosen);
      }
    }
    function closeHow(e) {
      const card = e.target.closest?.(OPTION);
      const open = card ? card.querySelector(`${HOW}[aria-expanded="true"]`) : null;
      // handled here: the hosting screen (a wizard, a dialog) must not also close on this Esc
      if (open) { stop(e); toggleHow(open, false); open.focus({ preventScroll: true }); }
    }
    const onKey = (e) => {
      const target = e.target;
      if (target.matches?.(tid('question-ready')) && e.key === ' ') { stop(e); return; }
      const wrap = pickOf(target);
      if (wrap && el.contains(wrap)) { keyPick(e, wrap); return; }
      const field = target.closest?.(tid('question-field'));
      if (field && el.contains(field)) { keyField(e, field); return; }
      if (target === ownInput) { keyLine(e, ownDone, () => ownOpen(false)); return; }
      if (e.key === 'Escape') { closeHow(e); return; }
      if (target === input) { keyLine(e, sendTyped, null); return; }
      const card = target.closest?.(HOW) || target.matches?.(OPTION) ? target.closest(OPTION) : null;
      if (card) keyOption(e, card);
    };
    const onInput = (e) => {
      const target = e.target;
      if (target === input && send) send.disabled = !input.value.trim() || pending;
      const wrap = pickOf(target);
      if (wrap && target.matches?.(tid('question-pick-filter'))) pickFilter(wrap);
    };

    el.addEventListener('click', onClick);
    el.addEventListener('keydown', onKey);
    el.addEventListener('input', onInput);
    let resize;
    if (spec.keepHistory && balloons) {
      el.classList.add('question-history');
      followReply();
      // Keep the latest reply in view when columns stack, unless reading older messages.
      if (typeof ResizeObserver !== 'undefined') {
        let atEnd = true;
        balloons.addEventListener('scroll', () => {
          balloons.classList.toggle('has-earlier', balloons.scrollTop > 1);
          atEnd = balloons.scrollHeight - balloons.scrollTop - balloons.clientHeight < 5;
        });
        resize = new ResizeObserver(() => {
          if (!atEnd || !face) return;
          const reply = face.closest('.question-balloon');
          if (reply && reply.offsetHeight <= balloons.clientHeight) balloons.scrollTop = balloons.scrollHeight;
        });
        resize.observe(balloons);
      }
      input?.addEventListener('focus', () => { if (!pending) turn('open'); });
    }
    turn('closed');
    if (spec.recommended?.reason && balloons) speak(inst);
    else inst.silence();

    return {
      choice: () => chosen,
      destroy() {
        destroyed = true;
        resize?.disconnect();
        el.removeEventListener('click', onClick);
        el.removeEventListener('keydown', onKey);
        el.removeEventListener('input', onInput);
        el.remove();
        if (speaking === inst) speaking = null;
      },
    };
  }

  const api = {
    markup,
    mount,
    prose,
  };
  if (isNode) module.exports = api;
  else root.Question = api;
})(typeof window !== 'undefined' ? window : globalThis);
