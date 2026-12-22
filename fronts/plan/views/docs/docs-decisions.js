// @ts-check
// Documents screen (#327, views/docs/docs.js): the writer's open decisions, questions of the one list to answer (#567,
// docs-answers.js, craftorio-docs assets/issues/documents-simple-flow): a click on an option is the answer, sent at once.
// Pure part (Node and page): parse(markdown) → the OPEN decisions ({ id, question, section, line, options: [{ text,
// recommended }] }), each `**D<n>. question**` row (DocModel.isDecisionRow's rule) under an "Open questions" /
// "Decisões em aberto" / "Perguntas em aberto" / "Questões em aberto" `##` section (DocsSections.split's id and lines), outside fenced code;
// its options as written (the **Recommended:** / **Recomendado:** answer, then each alternative), one with a
// **Chosen:** / **Escolhido:** line left out. answers: { [id]: { option: n } | { other: text } }. acceptAll → every
// decision with a recommended option on it, the answers given kept (new object); batch → [{ id, question, choice, other }]
// what the writer's ONE turn gets (run:request-edit's decisions); subject → the request's one line, "Record the chosen
// option for D1: …" (its commit is a chosen option, DocsChanges.kindOf, and enters reviewed); openBySection(markdown) →
// { [section id]: n }.
// #374 parse gives an option's title (a bold phrase opening it) and label(option) its short label (the title,
// else its first clause, capitalised, ≤ 60 characters; labels(options): two equal ones get their whole text, cut);
// subject is cut at a word boundary (≤ 119, the engine keeps 120), the writer's prompt keeps the whole request; decided(markdown) → the recorded decisions ({ id, section }, "Decided · N");
// keepDecisions(text, rows, start, decisions, sent) → the writer's text with each decision it dropped back (an answered
// one with its **Chosen:** line), applied by the one writer turn; recordChoices(markdown, range, answers) → the range's
// lines with each answered decision's chosen line after its last non-blank row (a guided choice, no writer turn). #806
// both write **Escolhido:** when the decision's own rows use the Portuguese labels, **Chosen:** otherwise.
// Page part: cardHtml({ decision, other, meta, off }) → a question of the list (one button per option, the recommended one
// badged, recommendedHtml() the badge, "Other" opening a text and its Answer); create(ctx) → { acceptRecommended, click, entries, next, onInput,
// reopen, undone }: o.answers the answers on their way to the writer (sent in ONE turn, the next job of DocsRequests; a
// draft no run is writing gets its writer first), o.drafts the "Other" texts being typed, o.answeredQuestions the ones
// in the document ({ items: [{ id, question, choice }], commit }), listed as answered with their Undo. Read in PT, the
// translation's texts of the same id. Uses app.js globals ($, esc, t, api, errMsg) in the page.
// Browser: window.DocsDecisions; Node: module.exports.
(function (root) {
  'use strict';

  /** @type {Record<string, any>} */
  const g = /** @type {Record<string, any>} */ (/** @type {unknown} */ (root)); // the page's window or Node's globalThis
  const sections = () => (typeof module === 'object' && module.exports ? require('./docs-sections.js') : g.DocsSections);
  const model = () => (typeof module === 'object' && module.exports ? require('@craftorio/shared/doc-model') : g.DocModel);

  const FENCE = /^\s*(```|~~~)/; // DocModel's FENCE
  const DECISION = /^\*\*(D\d+)\.\s*(.*?)\*\*(.*)$/; // DocModel's isDecisionRow (`**D<n>.`), with its question
  const OPEN_SECTION = /^(open-questions|open-decisions|(decisoes|perguntas|questoes)-em-aberto)(-\d+)?$/; // DocsSections.split's ids (#384 the writer's pt-BR "Questões em aberto" too)
  const RECOMMENDED = /\*\*(Recommended|Recomendado):\*\*\s*(.*)$/; // DocModel's RECOMMENDED
  const CHOSEN = /\*\*(Chosen|Escolhido):\*\*/; // DocModel's CHOSEN (isChosenLine)
  const ALTERNATIVE = /^\s*-\s*(Alternative|Alternativa):\s*(.+)$/;
  const ALTERNATIVES = /^\s*-\s*(Alternatives|Alternativas):\s*$/;
  const ALTERNATIVES_LINE = /^\s*-\s*(Alternatives|Alternativas):\s*(.+)$/;
  const ITEM = /^\s+-\s+(.+)$/;
  const TITLE = /^\s*\*\*([^*]+)\*\*\s*(.*)$/; // #374 a bold phrase opening an option: the writer-given title
  const CLAUSE = /, |; |: | — | \(|\. /; // #374 where an option's first clause ends
  const LABEL_MAX = 60; // #374 an option's short label, at most (then cut at a word boundary, with "…")

  // an option's or a question's plain text: no bold, italics or backticks, a trailing period dropped
  /** @param {string} s */
  const plain = (s) => String(s || '').replace(/\*\*|\*|`/g, '').trim().replace(/\.$/, '').trim();

  /**
   * @typedef {{ text: string, recommended: boolean, title?: string }} Option
   * @typedef {{ id: string, question: string, section: string, line: number, options: Option[] }} Decision
   * @typedef {Record<string, { option?: number, other?: string } | undefined>} Answers
   */

  // an option as written: its whole plain text; #374 a bold phrase opening it (with more text after) its title
  /** @param {string} raw @param {boolean} recommended @returns {Option} */
  function optionOf(raw, recommended) {
    /** @type {Option} */
    const o = { text: plain(raw), recommended };
    const m = TITLE.exec(raw);
    if (m && plain(m[1]) && plain(m[2])) o.title = plain(m[1]);
    return o;
  }

  // #374 an option's short label: its title, else its first clause; capitalised, no trailing period, at most
  // LABEL_MAX characters (cut at a word boundary, ending with "…")
  /** @param {string} text @param {number} max */
  function cutAt(text, max) {
    let s = String(text || '').trim().replace(/[.\s]+$/, '');
    if (s.length > max) {
      const cut = s.slice(0, max + 1).lastIndexOf(' ');
      s = `${s.slice(0, cut > 0 ? cut : max).replace(/[,;:\s]+$/, '')}…`;
    }
    return s;
  }
  /** @param {string} s */
  const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

  /** @param {Partial<Option> | null | undefined} option */
  function label(option) {
    const text = String(option?.text || '');
    const at = text.search(CLAUSE);
    return capital(cutAt(String(option?.title || (at > 0 ? text.slice(0, at) : text)), LABEL_MAX));
  }

  // #374 the labels of a decision's options: two options with the same short label get their whole text (cut at
  // LABEL_MAX) instead, so they read apart
  /** @param {Array<Partial<Option>>} options */
  function labels(options) {
    const out = (options || []).map(label);
    return out.map((s, i) => (out.indexOf(s) !== out.lastIndexOf(s) ? capital(cutAt(String(options[i]?.text || ''), LABEL_MAX)) : s));
  }

  const choiceOf = (/** @type {string} */ line) => plain(line.split(CHOSEN).pop() || '');

  // Older Intents put the alternatives in the numbered question itself.
  /** @param {string} row */
  function questionRow(row) {
    const standard = DECISION.exec(row);
    if (standard) return { id: standard[1], question: plain(standard[2] || standard[3]), extra: standard[3], options: [] };
    const numbered = model().NUMBERED_QUESTION.exec(row);
    if (!numbered) return null;
    const question = plain(numbered[2]);
    const tail = /^[^:]+:\s+([^:;()?]+)\?$/.exec(question)?.[1];
    const parts = tail && /\s+(?:or|ou)\s+/i.test(tail) ? tail.split(/,\s+(?:or\s+|ou\s+)?|\s+(?:or|ou)\s+/i) : [];
    return { id: 'N' + numbered[1], question, extra: '', options: parts.map((text) => optionOf(text, false)) };
  }

  // #829 Match DocModel.decisionCount's explicit D labels anywhere, including Plan risks.
  // Older numbered questions are only decisions in an Open questions section.
  /** @param {string | undefined | null} markdown @returns {{ open: Decision[], history: Array<Decision & { choice: string }>, decided: Array<{ id: string, section: string }> }} */
  function scan(markdown) {
    const rows = String(markdown || '').split('\n').map((r) => r.replace(/\r$/, ''));
    /** @type {Decision[]} */
    const out = [];
    /** @type {Array<{ id: string, section: string }>} */
    const decided = [];
    /** @type {Array<Decision & { choice: string }>} */
    const history = [];
    for (const s of sections().split(markdown || '')) {
      const numbered = OPEN_SECTION.test(s.id);
      let fenced = false;
      /** @type {(Decision & { chosen?: string }) | null} */
      let cur = null;
      let inAlts = false;
      const close = () => {
        if (cur?.chosen) {
          decided.push({ id: cur.id, section: cur.section });
          history.push({ ...cur, choice: cur.chosen });
        }
        else if (cur) { delete cur.chosen; out.push(cur); }
        cur = null;
      };
      for (let n = s.start; n <= s.end; n += 1) {
        const row = rows[n - 1] ?? '';
        const fence = FENCE.test(row);
        if (fence) fenced = !fenced;
        if (fence || fenced) continue;
        const d = questionRow(row);
        if (d && (numbered || d.id.startsWith('D'))) {
          close();
          cur = { id: d.id, question: d.question, section: s.id, line: n, options: d.options };
          inAlts = false;
          const rec = RECOMMENDED.exec(d.extra);
          if (rec && plain(rec[2])) cur.options.push(optionOf(rec[2], true));
          if (CHOSEN.test(d.extra)) cur.chosen = choiceOf(d.extra);
          continue;
        }
        if (!cur) continue;
        if (CHOSEN.test(row)) { cur.chosen = choiceOf(row); continue; }
        const rec = RECOMMENDED.exec(row);
        if (rec) { inAlts = false; if (plain(rec[2])) cur.options.push(optionOf(rec[2], true)); continue; }
        const alt = ALTERNATIVE.exec(row);
        if (alt) { inAlts = false; cur.options.push(optionOf(alt[2], false)); continue; }
        if (ALTERNATIVES.test(row)) { inAlts = true; continue; }
        const alts = ALTERNATIVES_LINE.exec(row); // the one-line form (#333, write-doc's draft prompt): `; ` between options
        if (alts) { inAlts = false; alts[2].split(';').filter((raw) => plain(raw)).forEach((raw) => cur?.options.push(optionOf(raw, false))); continue; }
        const item = inAlts ? ITEM.exec(row) : null;
        if (item) { cur.options.push(optionOf(item[1], false)); continue; }
        if (row.trim()) inAlts = false;
      }
      close();
    }
    return { open: out, decided, history };
  }

  /** @param {string | undefined | null} markdown @returns {Decision[]} */
  const parse = (markdown) => scan(markdown).open;

  // #374 the decisions already recorded (a **Chosen:** / **Escolhido:** answer), { id, section }: "Decided · N"
  /** @param {string | undefined | null} markdown */
  const decided = (markdown) => scan(markdown).decided;

  // { [section id]: n } the open decisions each section holds (the section list's 'decisions' state)
  /** @param {string | undefined | null} markdown */
  function openBySection(markdown) {
    /** @type {Record<string, number>} */
    const out = {};
    for (const d of parse(markdown)) out[d.section] = (out[d.section] || 0) + 1;
    return out;
  }

  // a valid answer: an option of the decision, or an "Other" text that is not blank
  /** @param {Decision} d @param {Answers} answers */
  function valid(d, answers) {
    const a = answers?.[d.id];
    if (!a) return false;
    if (Number.isInteger(a.option)) return Number(a.option) >= 0 && Number(a.option) < d.options.length;
    return typeof a.other === 'string' && !!a.other.trim();
  }

  /** @param {Decision[]} decisions @param {Answers} answers @returns {Answers} */
  function acceptAll(decisions, answers) {
    /** @type {Answers} */
    const out = { ...(answers || {}) };
    for (const d of decisions || []) {
      if (valid(d, out)) continue; // an answer the person already gave (an option or a typed "Other") is kept
      const i = d.options.findIndex((o) => o.recommended);
      if (i >= 0) out[d.id] = { option: i };
    }
    return out;
  }

  /** @param {Decision[]} decisions @param {Answers} answers */
  function batch(decisions, answers) {
    return (decisions || []).filter((d) => valid(d, answers)).map((d) => {
      const a = answers[d.id] || {};
      const other = !Number.isInteger(a.option);
      return { id: d.id, question: d.question, choice: other ? String(a.other).trim() : d.options[Number(a.option)].text, other };
    });
  }

  // the request naming every chosen option, whole (the writer's prompt)
  /** @param {Decision[]} decisions @param {Answers} answers */
  function request(decisions, answers) {
    const parts = batch(decisions, answers).map((b) => `${b.id}: ${b.choice.replace(/\s+/g, ' ')}`);
    return `Record the chosen option for ${parts.join('; ')}`;
  }

  // the commit's subject: the request, #374 at most SUBJECT_MAX characters cut at a word boundary with "…" (the
  // engine keeps 120, docs:apply-request: the v-change card never ends mid-word)
  const SUBJECT_MAX = 119;
  /** @param {Decision[]} decisions @param {Answers} answers */
  function subject(decisions, answers) {
    const s = request(decisions, answers);
    return s.length > SUBJECT_MAX ? cutAt(s, SUBJECT_MAX) : s;
  }

  // #374 the writer's replacement of `rows` (the source lines from line `start`) with no decision lost: a decision of
  // those lines (`decisions`, the open ones) whose `**D<n>.` row the text no longer holds comes back after the text as
  // written, an answered one (`sent`, batch's entries) with its **Chosen:** / **Escolhido:** line, so a partial record
  // keeps the rest open and the recorded ones read decided whatever the writer gave back
  /** @param {string} text @param {string[]} rows @param {number} start @param {Decision[]} decisions @param {Array<{ id: string, choice: string }>} sent */
  function keepDecisions(text, rows, start, decisions, sent) {
    const clean = rows.map((r) => String(r).replace(/\r$/, ''));
    const end = start + clean.length - 1;
    const has = new Set(String(text || '').split('\n').map((r) => DECISION.exec(r.replace(/\r$/, ''))?.[1]).filter(Boolean));
    const inRows = (decisions || []).filter((d) => d.line >= start && d.line <= end).sort((a, b) => a.line - b.line);
    const blocks = [];
    for (const [i, d] of inRows.entries()) {
      if (has.has(d.id)) continue;
      const stop = i + 1 < inRows.length ? inRows[i + 1].line - 1 : end;
      const block = clean.slice(d.line - start, stop - start + 1);
      while (block.length && !block[block.length - 1].trim()) block.pop();
      const answer = (sent || []).find((x) => x.id === d.id);
      if (answer) block.push(chosenLine(block, clean.join('\n'), answer.choice));
      blocks.push(block.join('\n'));
    }
    if (!blocks.length) return text;
    const tail = clean.length && !clean[clean.length - 1].trim() ? '\n' : '';
    return `${String(text || '').replace(/\s+$/, '')}\n\n${blocks.join('\n\n')}${tail}`;
  }

  // #806 a recorded choice in the file's language: **Escolhido:** when the decision's own rows use the Portuguese
  // labels (else, with no label of either language there, the file's), **Chosen:** otherwise
  const PT_LABEL = /\*\*(Recomendado|Escolhido):\*\*|^\s*-\s*Alternativas?:/;
  const EN_LABEL = /\*\*(Recommended|Chosen):\*\*|^\s*-\s*Alternatives?:/;
  /** @param {string[]} rows @param {string} markdown @param {string} choice */
  function chosenLine(rows, markdown, choice) {
    const own = rows.some((r) => PT_LABEL.test(r)) ? true : rows.some((r) => EN_LABEL.test(r)) ? false : String(markdown || '').split('\n').some((r) => PT_LABEL.test(r));
    return `**${own ? 'Escolhido' : 'Chosen'}:** ${String(choice).replace(/\s+/g, ' ')}`;
  }

  // a choice is a receipt: each answered decision of `range` (the lines from the first decision to the end of its
  // section) gets its chosen line in the file's language (chosenLine), after the decision's last non-blank row (its rows
  // DocModel.decisionEnd's, the reader's open-decision rule; #806:
  // its question, recommendation and alternatives may be paragraphs of their own), the alternatives kept verbatim;
  // → the range's lines as they become
  /** @param {string} markdown @param {{ start: number, end: number }} range @param {Array<{ id: string, choice: string }>} answers */
  function recordChoices(markdown, range, answers) {
    const rows = String(markdown || '').split('\n').slice(range.start - 1, range.end);
    for (const d of parse(markdown).slice().reverse()) {
      const answer = (answers || []).find((a) => a.id === d.id);
      if (!answer || d.line < range.start || d.line > range.end) continue;
      const at = d.line - range.start;
      let end = model().decisionEnd(rows, at);
      while (end > at + 1 && !rows[end - 1].trim()) end--;
      rows.splice(end, 0, chosenLine(rows.slice(at, end), markdown, answer.choice));
    }
    return rows.join('\n');
  }

  // the pure part: Node's exports, and the page's DocsDecisions with it (below)
  const pure = {
    acceptAll,
    batch,
    decided,
    keepDecisions,
    history: (/** @type {string} */ md) => scan(md).history,
    label,
    labels,
    openBySection,
    parse,
    recordChoices,
    subject,
    valid,
  };
  if (typeof module === 'object' && module.exports) {
    module.exports = pure;
    return;
  }

  // ---- the page ---------------------------------------------------------------------------------------
  // #567 the "Recommended" badge: on a question's option, and on an important note's answer (DocsAnswers)
  const recommendedHtml = () => `<span class="badge docs-decision-rec">${t('docs.decision_recommended')}</span>`;

  // a question of the list: `meta` its heading (DocsAnswers), `other` the text typed in "Other" (undefined: closed), `off`
  // the attributes of a control that cannot answer now ('' when it can)
  /** @param {{ decision: Decision, other?: string, meta?: string, off?: string }} args */
  function cardHtml({ decision: d, other, meta = '', off = '' }) {
    const id = esc(d.id);
    const qid = `docs-decision-q-${id}`;
    // #374 each option by its short label, the whole text on demand (its tooltip)
    const names = labels(d.options);
    const option = (/** @type {Option} */ o, /** @type {number} */ i) => `
            <button type="button" class="docs-decision-option" data-testid="docs-decision-option" data-docs-decision="${id}" data-docs-option="${i}"${o.recommended ? ' data-recommended="true"' : ''}${off || ` title="${esc(o.text)}"`}><span class="docs-decision-text" data-testid="docs-decision-option-label">${esc(names[i])}</span>${o.recommended ? recommendedHtml() : ''}</button>`;
    const open = typeof other === 'string';
    const blank = !String(other || '').trim();
    const field = open ? `
            <label class="docs-decision-other-field"><span class="muted small">${t('docs.decision_other_label')}</span>
              <textarea rows="2" class="docs-decision-other-text" data-testid="docs-decision-other-text" data-docs-decision="${id}" placeholder="${esc(t('docs.decision_other_placeholder'))}"${off}>${esc(other)}</textarea></label>
            <button type="button" class="btn sm docs-decision-send" data-testid="docs-decision-other-send" data-docs-decision-send="${id}"${off || (blank ? ` disabled title="${esc(t('docs.decision_write_answer'))}"` : '')}>${t('docs.action_answer')}</button>` : '';
    return `
        <li class="docs-answer docs-decision-card" data-testid="docs-decision-card" data-docs-decision="${id}">${meta}
          <p id="${qid}" class="docs-decision-question"><span class="mono docs-decision-id">${id}</span> ${esc(d.question)}</p>
          <div class="docs-decision-options" role="group" aria-labelledby="${qid}">${d.options.map(option).join('')}
            <button type="button" class="docs-decision-option" data-docs-decision="${id}" data-docs-option="unknown"${off}>${esc(t('docs.read_unknown'))}</button>
            <button type="button" class="docs-decision-option docs-decision-other" data-testid="docs-decision-other" data-docs-decision="${id}" data-docs-option="other" aria-expanded="${open}"${off}><span class="docs-decision-text">${t('docs.decision_other')}</span></button>${field}
          </div>
        </li>`; // i18n-ignore
  }

  // the editor's part (docs.js). ctx: { docs (docs.js' state), changed (the list, the sections and the bar drawn again),
  // wake(o) (DocsRequests: the writer asked for, or started), reload, editorError }
  /** @param {any} ctx */
  function create(ctx) {
    const { docs } = ctx;
    /** @param {any} o @returns {Decision[]} */
    const all = (o) => parse(o?.data?.source?.markdown);

    // the questions' texts in the language read: in PT the translation's decision of the same id (when it has as many
    // options); the batch sent to the writer keeps the source's
    /** @param {any} o @param {Decision[]} list @returns {Decision[]} */
    function readable(o, list) {
      if (o.lang !== 'pt' || !o.data?.translation) return list;
      const pt = new Map(parse(o.data.translation.markdown).map((d) => [d.id, d]));
      return list.map((d) => {
        const tr = pt.get(d.id);
        if (!tr) return d;
        // the translated question always; its options only when it has as many (else the source's)
        return tr.options.length === d.options.length ? { ...d, question: tr.question || d.question, options: tr.options } : { ...d, question: tr.question || d.question };
      });
    }

    // the list's entries (DocsAnswers.listHtml), `place(section id)` the section as the page names it
    /** @param {any} o @param {(id: string) => any} place */
    function entries(o, place) {
      const open = readable(o, all(o)).map((d) => ({ kind: 'question', state: valid(d, o.answers || {}) ? 'pending' : 'open', decision: d, place: place(d.section), other: o.drafts?.[d.id]?.other }));
      const done = (o.answeredQuestions || []).map((/** @type {any} */ a, /** @type {number} */ index) => ({ kind: 'answered', state: 'done', index, items: a.items, undo: !!a.commit }));
      return [...open, ...done];
    }

    // the translation's lines that match the source's `lines` (the first decision to the end of its section): from
    // the block aligned with the first decision to the end of the translation's section of the same index
    /** @param {any} o @param {{ start: number, end: number }} lines */
    function translationLines(o, lines) {
      const md = o.data.source.markdown;
      const tr = o.data.translation?.markdown;
      if (typeof tr !== 'string') return null;
      const first = g.DocModel.alignedLines(md, tr, lines);
      const src = sections().split(md);
      const at = src.findIndex((/** @type {any} */ s) => s.start <= lines.end && lines.end <= s.end);
      const end = sections().split(tr)[at]?.end;
      return first && end && end >= first.start ? { start: first.start, end } : null;
    }

    // answers given: on their way to the writer at once (several given meanwhile go together)
    /** @param {any} o @param {Answers} answers */
    function give(o, answers) {
      o.answers = { ...(o.answers || {}), ...answers };
      o.drafts = Object.fromEntries(Object.entries(o.drafts || {}).filter(([id]) => !o.answers[id]));
      if ((o.doc === 'intent' || (['spec', 'plan'].includes(o.doc) && o.pendingPick)) && !o.runId) {
        if (o.requesting || o.starting || o.answering) { o.answers = {}; return; }
        void send(o);
        return;
      }
      ctx.changed();
      ctx.wake(o);
    }
    // every question with a recommended option answered with it (a text typed in "Other" is the person's answer)
    /** @param {any} o */
    function acceptRecommended(o) {
      const list = all(o);
      /** @type {Array<[string, { other: string }]>} */
      const drafts = Object.entries(o.drafts || {});
      const typed = Object.fromEntries(drafts.filter(([, a]) => a.other.trim()));
      const answers = acceptAll(list, { ...typed, ...(o.answers || {}) });
      if (list.some((d) => valid(d, answers) && !valid(d, o.answers || {}))) give(o, answers);
    }

    // "Other"'s text typed: kept (a redraw shows it again), its Answer on once there is one
    /** @param {Event} e */
    function onInput(e) {
      const o = docs.open;
      const el = /** @type {HTMLTextAreaElement | null} */ (e.target);
      const id = el?.dataset?.docsDecision;
      if (!o || !el || !id || el.tagName !== 'TEXTAREA') return;
      o.drafts = { ...(o.drafts || {}), [id]: { other: String(el.value || '') } };
      const send = /** @type {HTMLButtonElement | null | undefined} */ (el.closest?.('[data-testid="docs-decision-card"]')?.querySelector?.('[data-docs-decision-send]'));
      if (!send) return;
      send.disabled = !String(el.value || '').trim();
      send.title = send.disabled ? t('docs.decision_write_answer') : '';
    }

    /** @param {any} o @param {(sel: string) => any} el */
    function pickAnswer(o, el) {
      const pick = el('[data-docs-pick]')?.dataset?.docsPick;
      const save = el('[data-docs-save-pick]')?.dataset?.docsSavePick;
      if (!pick && !save) return false;
      const id = el('[data-question]')?.dataset?.question;
      const d = all(o).find((q) => !id || q.id === id);
      if (!d || !['intent', 'spec', 'plan'].includes(o.doc) || valid(d, o.answers || {})) return true;
      const key = JSON.stringify(d);
      if (pick) {
        o.pendingPick = { key, pick, text: o.pendingPick?.key === key ? o.pendingPick.text : '' };
        ctx.changed();
        const block = $('#docs-intent-decisions');
        if (pick === 'other') block?.querySelector?.('textarea')?.focus?.();
        else block?.querySelector?.('[aria-pressed=true]')?.focus?.({ preventScroll: true });
        return true;
      }
      const draft = o.pendingPick;
      if (save !== d.id || draft?.key !== key) return true;
      const answer = draft.pick === 'unknown' ? { other: t('docs.read_unknown') }
        : draft.pick === 'other' ? { other: draft.text.trim() } : { option: Number(draft.pick) };
      if (valid(d, { [d.id]: answer })) give(o, { [d.id]: answer });
      return true;
    }

    // a click in the editor (`el`: closest(selector) of the click's target): an option (the answer), "Other", its
    // Answer, or a question's row in the section list (its card focused); true when it was one of them
    /** @param {(sel: string) => any} el */
    function click(el) {
      const o = docs.open;
      if (!o) return false;
      if (pickAnswer(o, el)) return true;
      const row = el('[data-docs-decision-row]')?.dataset?.docsDecisionRow;
      if (row) {
        const card = $(`#docs-notes [data-testid="docs-decision-card"][data-docs-decision="${row}"]`);
        card?.scrollIntoView?.({ block: 'nearest' });
        card?.querySelector?.('button.docs-decision-option')?.focus?.();
        return true;
      }
      const typed = el('[data-docs-decision-send]')?.dataset?.docsDecisionSend;
      if (typed) {
        const other = o.drafts?.[typed]?.other || '';
        if (other.trim()) give(o, { [typed]: { other } });
        return true;
      }
      const opt = el('[data-docs-option]');
      const id = opt?.dataset?.docsDecision;
      if (!id) return false;
      if (opt.dataset.docsOption === 'unknown') { give(o, { [id]: { other: t('docs.read_unknown') } }); return true; }
      if (opt.dataset.docsOption !== 'other') { give(o, { [id]: { option: Number(opt.dataset.docsOption) } }); return true; }
      if (!o.drafts?.[id]) o.drafts = { ...(o.drafts || {}), [id]: { other: '' } };
      ctx.changed();
      $(`#docs-notes textarea[data-docs-decision="${id}"]`)?.focus?.();
      return true;
    }

    // Guided choices are already explicit. No writer run or generated replacement is needed.
    /** @param {any} o @param {any} lines @param {any} b @param {any} list @param {any} answers */
    async function saveChoice(o, lines, b, list, answers) {
      const current = await api.readDoc(docs.projectId, o.item, o.doc, o.runId);
      const md = o.data.source.markdown;
      const pt = o.data.translation?.markdown;
      if (current.source.markdown !== md || current.translation?.markdown !== pt || docs.open !== o) throw new Error(t('docs.read_changed'));
      const tr = translationLines(o, lines);
      if (pt && list.some((d) => d.id.startsWith('N'))) {
        const first = parse(pt).find((d) => d.id === list.find((/** @type {Decision} */ q) => q.line === lines.start)?.id);
        if (!first || !tr) throw new Error(t('docs.read_changed'));
        tr.start = first.line;
      }
      const translated = batch(readable({ ...o, lang: 'pt' }, list), answers);
      const text = recordChoices(md, lines, b);
      return api.applyDocRequest(docs.projectId, o.item, o.doc, `req-${Date.now()}`, subject(list, answers), { lines, text },
        tr ? { lines: tr, text: recordChoices(pt, tr, translated) } : null, o.runId);
    }

    // the ONE writer turn of the answers given: the lines from the first decision to the end of its section replaced,
    // one commit whose subject is a chosen option (it enters reviewed, #326)
    /** @param {any} o */
    async function send(o) {
      const answers = o.answers || {};
      const list = all(o);
      const b = batch(list, answers);
      const ids = new Set(b.map((x) => x.id));
      if (!b.length) { o.answers = {}; return; } // the text changed meanwhile: no such question any more
      const md = o.data.source.markdown;
      const chosen = list.filter((d) => ids.has(d.id));
      const ends = sections().split(md).filter((/** @type {any} */ s) => chosen.some((d) => d.section === s.id)).map((/** @type {any} */ s) => s.end);
      const lines = { start: Math.min(...chosen.map((d) => d.line)), end: Math.max(...ends) };
      const prompt = [
        request(list, answers),
        `Lines ${lines.start}-${lines.end} of ${o.data.source.file}:`,
        md.split('\n').slice(lines.start - 1, lines.end).join('\n'),
        // #374 a partial set: the decisions not named in the request stay open, as written
        'Record only the decisions named above; leave every other decision of these lines open, exactly as written.',
        // #580 the translation only for a document that has one
        `Answer source_text with the lines that replace these lines, ${o.data.translation ? 'translation_text with the same lines in its translation, ' : ''}reply with one sentence.`,
      ].join('\n');
      const items = batch(readable(o, list), answers).map((x) => ({ id: x.id, question: x.question, choice: x.choice })); // as read
      const message = { role: 'user', text: items.map((x) => `${x.id}: ${x.choice}`).join('\n'), ts: new Date().toISOString() };
      const gone = () => { o.answers = Object.fromEntries(Object.entries(o.answers || {}).filter(([id]) => !ids.has(id))); }; // one given meanwhile stays
      const say = () => { if (docs.open === o) docs.chat?.setMessages?.(o.messages); };
      const direct = (o.doc === 'intent' && !o.runId) || (['intent', 'spec', 'plan'].includes(o.doc) && chosen.some((d) => o.pendingPick?.key === JSON.stringify(d)));
      if (!direct) o.messages = [...o.messages, message];
      o.requesting = true;
      say();
      ctx.changed();
      try {
        if (direct) {
          const done = await saveChoice(o, lines, b, list, answers);
          g.DocsActions?.published?.(done?.publish);
          gone();
          o.pendingPick = null;
          if (docs.open === o) await ctx.reload();
          return;
        }
        const turn = await api.requestEdit(o.runId, o.gate.approval_id, prompt, undefined, b);
        const out = turn?.output || {};
        if (typeof out.source_text !== 'string') throw new Error(t('docs.the_writer_gave_no_text'));
        const tr = translationLines(o, lines);
        // #374 a decision the writer's text dropped comes back (the recorded ones with their choice, the rest open)
        const text = keepDecisions(out.source_text, md.split('\n').slice(lines.start - 1, lines.end), lines.start, list, b);
        const done = await api.applyDocRequest(docs.projectId, o.item, o.doc, `req-${Date.now()}`, subject(list, answers), { lines, text },
          tr && typeof out.translation_text === 'string' ? { lines: tr, text: out.translation_text } : null, o.runId);
        g.DocsActions?.published?.(done?.publish); // #652 the answer published: what arrived, a conflict
        o.messages = [...o.messages, { role: 'agent', text: out.reply || turn.text || '', ts: new Date().toISOString() }];
        o.answeredQuestions = [...(o.answeredQuestions || []), { items, commit: done?.commit || null }];
        gone();
        o.requesting = false;
        if (docs.open !== o) return;
        o.problems = done?.problems || [];
        say();
        await ctx.reload();
      } catch (e) {
        o.messages = o.messages.filter((/** @type {any} */ m) => m !== message);
        gone(); // open again, to answer once more
        say();
        if (docs.open === o) ctx.editorError(errMsg(e));
      } finally {
        o.requesting = false;
        if (docs.open === o && direct) ctx.changed();
      }
    }

    // the next job of DocsRequests: the answers on their way, all in one turn
    /** @param {any} o */
    const next = (o) => (Object.keys(o.answers || {}).length ? () => send(o) : null);
    /** @param {any} o */
    const reopen = (o) => { o.answers = {}; };
    // the answers whose change was taken back are questions again (the document read again asks them)
    /** @param {any} o @param {(commit: string) => boolean} undone */
    function undone(o, undone) { o.answeredQuestions = (o.answeredQuestions || []).filter((/** @type {any} */ a) => !a.commit || !undone(a.commit)); }

    return { acceptRecommended, click, entries, next, onInput, reopen, undone };
  }

  g.DocsDecisions = { ...pure, cardHtml, create, recommendedHtml };
})(typeof window !== 'undefined' ? window : globalThis);
