// @ts-check
// Documents screen (#567, views/docs/docs.js): everything the open document sends to its writer, one at a time and by
// itself. A request typed in "Ask for a change", an applied note (docs-notes.js) and the answered questions
// (docs-decisions.js) share one line: what is asked while the writer or the reviewer is busy waits and goes as soon as the
// writer waits at its edit gate, with nothing for the person to click. create(ctx) → { ask, canAsk, leave, pump,
// restore, retry, send, sendWhy, stopped, wake }:
// - ask(text, attachments): the chat's send; now when the writer is free (a failure gives the text back to the box), else
//   in o.queue ("Your requests"); a draft no run is writing gets its writer first (wake);
// - send(o, { text, said, selection, attachments, reviewed }): ONE writer turn of the edit gate with the selection payload,
//   its answer swapped into both files as one commit (docs:apply-request) → { messages, commit, reply, before, after,
//   unchanged? } | { ok: false, error }; `said` what the chat shows (a note's text); `reviewed` (an answer of the list:
//   the person chose it) marks the commit reviewed, so it is no change to confirm; #808 `unchanged`: the writer left
//   the lines as they were (`reply` its words); `before` / `after` the source markdown around this answer; a selection
//   with `sections` (source section ids) asks for the whole sections from the first to the last of them; #858 only the
//   selected lines change (the service's DocModel.selectionAnswer): o.lastChange (DocsWriter.changeOf) is shown with
//   its Undo, and the lines the writer changed outside the selection are said in the chat;
// - pump(): what waits, sent in turn: the requests from the end of the document up (one that fails stays with its error and
//   is tried again on retry), then ctx.next(o)'s jobs. o.sending while it works;
// - leave(o) / restore(o): the requests waiting are kept while their document is closed, for the same run;
// - stopped(o): the run ended (or never started): what waits is given back, nothing waits for a writer that will not come.
// ctx: { docs, moment(o), readOnly(o), next(o), reopen(o), handBack(o), answered(o, note, res), changed, renderChip, renderGate, reload,
// startWriter }. Uses app.js globals (t, api, errMsg), DocModel, DocsPrimary, DocsWriter. Browser: window.DocsRequests.
(function (root) {
  'use strict';

  /** @type {Record<string, any>} */
  const g = /** @type {Record<string, any>} */ (/** @type {unknown} */ (root));

  /** @typedef {{ ok?: false, error?: string, messages?: any[], commit?: string | null, unchanged?: boolean, reply?: string, before?: string, after?: string }} Sent */

  /** @param {string} error @returns {Sent} */
  const refused = (error) => ({ ok: false, error });

  // The chat's pasted images ({ name, dataUrl }) saved as files (clipboard:saveImage, as PasteImage does), the
  // { path, name } run:request-edit reads
  /** @param {any[] | undefined} attachments */
  async function savedImages(attachments) {
    const out = [];
    for (const a of attachments || []) {
      if (a?.path) { out.push({ path: a.path, name: a.name }); continue; }
      const url = String(a?.dataUrl || '');
      if (!url.includes(',')) continue;
      const saved = await api.clipboardSaveImage(url.slice(url.indexOf(',') + 1), a.name || 'image.png');
      out.push({ path: saved.path, name: saved.name || a.name });
    }
    return out;
  }

  /** @param {any} ctx */
  function create(ctx) {
    const { docs } = ctx;
    /** @type {Set<string>} */
    const turns = new Set(); // the runs whose writer is answering this screen: never two turns at once, whatever is open
    /** @type {Map<string, any[]>} */
    const kept = new Map();
    const keyOf = (/** @type {any} */ o) => `${o.item}/${o.doc}/${o.runId || ''}`;
    const textOf = (/** @type {any} */ o, /** @type {any} */ sel) => String((sel?.file === o.data?.translation?.file ? o.data?.translation : o.data?.source)?.markdown || '');
    /** @param {any} o @param {any} selection */
    function payloadOf(o, selection) {
      const { source, translation } = o.data;
      const payload = g.DocModel.selectionPayload({ selection, source, translation });
      if (selection.sections) { // #808 whole sections, from the first to the last of them (DocsSections.span)
        const range = g.DocsSections.span(g.DocsSections.split(source.markdown), selection.sections);
        if (!range) throw new Error(t('docs.read_changed'));
        const passage = source.markdown.split('\n').slice(range.start - 1, range.end).join('\n');
        return { ...payload, lines: { start: range.start, end: range.end }, passage, context: { before: '', after: '' } };
      }
      if (!selection.entire) return payload;
      // Never silently rebase an entire section onto a different heading.
      const shown = translation && selection.file === translation.file ? translation : source;
      const section = g.DocsSections.split(shown.markdown).find((s) => s.id === selection.entire);
      const target = section && g.DocsSections.split(source.markdown)[section.index];
      if (!target || section.text !== selection.text || target.start !== payload.lines.start) throw new Error(t('docs.read_changed'));
      return { ...payload, lines: { start: target.start, end: target.end }, passage: target.text, context: { before: '', after: '' } };
    }

    // the translation's lines of the payload's: the same whole sections (by index), else the aligned block
    /** @param {any} o @param {any} selection @param {any} payload */
    function translationLines(o, selection, payload) {
      const { source, translation } = o.data;
      if (!translation) return null;
      const src = g.DocsSections.split(source.markdown);
      const trList = g.DocsSections.split(translation.markdown);
      if (selection.sections) {
        const range = g.DocsSections.span(src, selection.sections);
        return range && trList[range.first] && trList[range.last] ? { start: trList[range.first].start, end: trList[range.last].end } : null;
      }
      if (selection.entire) return trList[src.findIndex((s) => s.start === payload.lines.start)];
      return g.DocModel.alignedLines(source.markdown, translation.markdown, payload.lines);
    }

    // the writer waits for a request: its edit gate, no turn in flight, nobody reading; not on the read-only original (#332)
    /** @param {any} o */
    const free = (o) => !!(o?.gate?.edit && o.runId) && !o.requesting && !o.answering && !turns.has(o.runId) && !ctx.readOnly(o) && !ctx.moment(o);
    // a request can be asked: a text to change, and a writer to change it, now or once it waits (never on an approved one)
    /** @param {any} o */
    const canAsk = (o) => !!o?.data && !o.answering && o.doc !== 'maintain' && (!!o.gate?.edit || !g.DocsPrimary.isAccepted(o)) && !(o.gate && g.DocsPrimary.yesNoGate(o.gate));
    // #322 what a disabled Send waits for ('' when it can send)
    /** @param {any} o */
    function sendWhy(o) {
      if (!o) return '';
      if (o.answering) return t('docs.primary_wait_request');
      if (!canAsk(o)) return t('docs.the_writer_is_not_waiting');
      return o.selection ? '' : t('docs.select_a_passage_on_the_page');
    }

    /** @param {any} o */
    const shown = (o) => docs.open === o;
    /** @param {any} o @param {string} [error] */
    const showMessages = (o, error = '') => { if (shown(o)) docs.chat?.update?.({ messages: o.messages, error }); };

    // Clarification never applies a patch, even if the writer returns replacement text.
    /** @param {any} o @param {any} turn */
    function explain(o, turn) {
      const reply = turn?.output?.reply || turn?.text;
      if (!reply) throw new Error(t('docs.the_writer_gave_no_text'));
      o.messages = [...o.messages, { role: 'agent', text: reply, ts: new Date().toISOString() }];
      showMessages(o);
      return { messages: o.messages };
    }

    // what one applied answer did: the writer's words and the chat's reply, the source after it; o.lastChange set
    /** @param {any} o @param {{ before: string, lines: { start: number, end: number }, out: any, turn: any, done: any }} args */
    function outcome(o, { before, lines, out, turn, done }) {
      // #569 #808 the writer left the lines as they were: nothing changed, and the chat says so (never "already covered":
      // whether the text says what was asked is the person's to judge)
      const unchanged = !!done.unchanged;
      const said = out.reply || turn.text || '';
      // #858 the lines the writer changed outside the selection were left as they were: the chat says so
      const outside = Number(done.outside) || 0;
      const reply = [said, unchanged ? t('docs.request_unchanged') : '', outside ? t('docs.request_outside', { count: outside }) : ''].filter(Boolean).join('\n\n');
      // the document before and after this answer: a note checks the sections it named (docs-notes.js)
      // the same rule as the Documents service's commit (DocModel.selectionAnswer, replaceLines), so the two never differ
      const taken = () => { try { return g.DocModel.selectionAnswer(before, lines, out.source_text).text; } catch { return out.source_text; } };
      const after = unchanged ? before : g.DocModel.replaceLines(before, lines, taken());
      if (done.commit) o.lastChange = g.DocsWriter.changeOf({ commit: done.commit, before, after, outside }); // #858 shown with its Undo
      return { unchanged, said, reply, after };
    }

    /** @param {any} o @param {{ text: string, said?: string, selection: any, attachments?: any[], reviewed?: boolean }} req @returns {Promise<Sent>} */
    async function send(o, { text, said = text, selection, attachments = [], reviewed = false }) {
      if (!o?.gate?.edit || !o.runId) return refused(t('docs.the_writer_is_not_waiting'));
      if (!selection) return refused(t('docs.select_a_passage_first'));
      const message = { role: 'user', text: said, ts: new Date().toISOString() };
      try {
        const payload = payloadOf(o, selection);
        const prompt = selection.help ? [
          'Explain the decision and its options in the language of the user. Do not choose, edit, or apply anything. Put your answer only in reply. Leave the source and translation unchanged.',
          JSON.stringify(selection.help),
          text,
        ].join('\n') : [
          `Request: ${text}`,
          `Selection (${payload.anchor}, lines ${payload.lines.start}-${payload.lines.end} of ${payload.file}):`,
          JSON.stringify(payload),
          ...(selection.sections ? ['These lines are whole sections, their headings included: move text between them, or drop a heading, when the request asks it.'] : []), // #808
          `Answer source_text with the lines that replace these lines, ${o.data.translation ? 'translation_text with the same lines in its translation, ' : ''}reply with one sentence.`, // #580: no translation asked when the document has none
          'Change only these lines: a change to any other line of the document is not applied.', // #858
        ].join('\n');
        o.messages = [...o.messages, message];
        o.requesting = true; // the gate waits for this request's commit: the approve and Review again are off until then
        showMessages(o);
        ctx.changed();
        const images = await savedImages(attachments);
        const turn = await api.requestEdit(o.runId, o.gate.approval_id, prompt, images.length ? images : undefined);
        const out = turn?.output || {};
        if (selection.help) return explain(o, turn);
        if (typeof out.source_text !== 'string') throw new Error(t('docs.the_writer_gave_no_text'));
        const before = o.data.source.markdown;
        const tr = translationLines(o, selection, payload);
        const done = await api.applyDocRequest(docs.projectId, o.item, o.doc, `req-${Date.now()}`, text, { lines: payload.lines, text: out.source_text },
          tr && typeof out.translation_text === 'string' ? { lines: { start: tr.start, end: tr.end }, text: out.translation_text } : null, o.runId);
        g.DocsActions?.published?.(done?.publish); // #652 the request published: what arrived, a conflict
        // a failed mark only leaves the change to review, as any other
        if (reviewed && done.commit) await Promise.resolve(api.markDocReviewed(o.runId, done.commit)).catch(() => {});
        const { unchanged, said, reply, after } = outcome(o, { before, lines: payload.lines, out, turn, done });
        o.messages = [...o.messages, { role: 'agent', text: reply, ts: new Date().toISOString() }];
        o.requesting = false;
        if (shown(o)) {
          o.problems = done.problems || [];
          o.changeOpen = null;
          showMessages(o);
          await ctx.reload();
        }
        return { messages: o.messages, commit: done.commit || null, reply: said, before, after, ...(unchanged ? { unchanged } : {}) };
      } catch (e) {
        o.messages = o.messages.filter((/** @type {any} */ m) => m !== message);
        showMessages(o);
        return refused(errMsg(e));
      } finally {
        o.requesting = false;
      }
    }

    // `job` while the run's writer is this screen's: o.sending keeps the approve off between one request and the next
    /** @template T @param {any} o @param {() => Promise<T>} job @returns {Promise<T>} */
    async function holding(o, job) {
      const { runId } = o;
      turns.add(runId);
      o.sending = true;
      try { return await job(); } finally {
        turns.delete(runId);
        o.sending = false;
        if (docs.open?.runId === runId) docs.open.sending = false; // the same document opened again meanwhile
        ctx.changed();
      }
    }

    // the waiting request nearest the document's end, so the ones above keep their lines; none being edited or failed
    /** @param {any} o */
    function nextRequest(o) {
      /** @param {any} q */
      const line = (q) => { try { return payloadOf(o, q.selection).lines.start; } catch { return Number(String(q.selection?.src || '0').split('-')[0]); } };
      return [...(o.queue || [])].filter((q) => !q.error && !q.sending && q.id !== o.queueEditing).sort((a, b) => line(b) - line(a))[0] || null;
    }
    /** @param {any} o @param {any} q */
    async function sendWaiting(o, q) {
      const patch = (/** @type {any} */ p) => { o.queue = o.queue.map((/** @type {any} */ x) => (x.id === q.id ? { ...x, ...p } : x)); };
      patch({ sending: true }); // #566 the waiting message gives way to the sent one
      const res = await send(o, { text: q.text, selection: g.DocsWriter.locate(q.selection, textOf(o, q.selection)), attachments: q.attachments, reviewed: !!q.note });
      if (res.ok === false) patch({ sending: false, error: res.error, note: null });
      else o.queue = o.queue.filter((/** @type {any} */ x) => x.id !== q.id);
      if (q.note) ctx.answered(o, q.note, res);
      showMessages(o);
    }

    /** @param {any} o @returns {(() => Promise<any>) | null} */
    function nextJob(o) {
      const q = nextRequest(o);
      return q ? () => sendWaiting(o, q) : ctx.next(o);
    }
    async function pump() {
      const o = docs.open;
      if (!o || !free(o) || !nextJob(o)) return;
      await holding(o, async () => {
        for (let job = nextJob(o); job; job = shown(o) && o.gate?.edit && !ctx.readOnly(o) && !ctx.moment(o) ? nextJob(o) : null) await job();
      });
      if (!shown(o)) ctx.handBack(o);
      await pump(); // asked as the last one ended, or the document opened meanwhile
    }

    // what waits goes now, or at the run's next edit gate; a draft no run is writing gets its writer for it
    /** @param {any} o */
    async function wake(o) {
      if (free(o)) { await pump(); return; }
      if (o.runId || o.starting || o.gate) return;
      await ctx.startWriter();
      if (shown(o) && !o.runId) stopped(o); // no folder, the start failed, the ended run's work kept
    }

    // no writer will come: the waiting requests say so (Try again starts one), the answers and notes are open again
    /** @param {any} o */
    function stopped(o) {
      for (const q of o.queue || []) if (q.note) ctx.answered(o, q.note, refused('')); // a note reworded: open again, as written
      o.queue = (o.queue || []).map((/** @type {any} */ q) => ({ ...q, note: null, error: q.error || t('docs.queue_run_ended') }));
      ctx.reopen(o);
      ctx.changed();
      ctx.renderChip();
    }

    /** @param {any} o @param {string} id */
    function retry(o, id) {
      o.queue = o.queue.map((/** @type {any} */ q) => (q.id === id ? { ...q, error: null } : q));
      ctx.renderChip();
      return wake(o);
    }

    // a typed request the writer could not take: its text back in the box, before what was typed since
    /** @param {any} o @param {{ text: string, attachments: any[], selection: any, editing: any }} req @param {string} error */
    function giveBack(o, { text, attachments, selection, editing }, error) {
      if (!shown(o)) return;
      const input = docs.chat?.input;
      if (input) input.value = String(input.value || '').trim() ? `${text}\n${input.value}` : text;
      for (const a of attachments) docs.chat?.addAttachment?.(a);
      if (!o.selection) { o.selection = selection; o.editing = editing; } else if (editing) ctx.answered(o, editing.note, refused(error));
      showMessages(o, error);
      ctx.renderChip();
    }

    // the chat's send. A note's text reworded ("Edit", o.editing) is that note's answer
    /** @param {string} text @param {any[]} [attachments] */
    async function ask(text, attachments = []) {
      const o = docs.open;
      if (!canAsk(o)) return refused(t('docs.the_writer_is_not_waiting'));
      const { selection } = o;
      if (selection?.help && !o.runId) { o.selection = null; return refused(t('docs.the_writer_is_not_waiting')); }
      if (!selection) return refused(t('docs.select_a_passage_first'));
      if (!String(text || '').trim()) return refused(t('docs.queue_needs_text')); // the chat keeps the images
      const editing = o.editing?.selection === selection ? o.editing : null;
      o.selection = null;
      if (editing) o.editing = null;
      if (free(o)) {
        const req = { text, attachments, selection, editing };
        // not awaited: another request can be asked meanwhile (it waits)
        holding(o, async () => {
          const res = await send(o, { text, selection, attachments, reviewed: !!editing });
          if (res.ok === false) giveBack(o, req, res.error || '');
          else if (editing) ctx.answered(o, editing.note, res);
        }).then(pump);
      } else {
        // #328 the request with the passage and its section, in the language read
        const payload = payloadOf(o, selection);
        const req = g.DocsWriter.requestFor({ text, selection: { ...payload, passage: selection.text }, markdown: o.data.source.markdown });
        o.queue = g.DocsWriter.add(o.queue, { ...req, section: selection.title || req.section, selection: g.DocsWriter.marked(selection, textOf(o, selection)), attachments, note: editing?.note || null });
        wake(o);
      }
      ctx.renderChip();
      return { messages: o.messages };
    }

    /** @param {any} o */
    function leave(o) {
      if (!o?.runId) return;
      const queue = (o.queue || []).filter((/** @type {any} */ q) => !q.sending).map((/** @type {any} */ q) => ({ ...q, note: null }));
      if (queue.length) kept.set(keyOf(o), queue); else kept.delete(keyOf(o));
    }
    /** @param {any} o */
    function restore(o) {
      o.sending = turns.has(o.runId);
      const k = o.runId ? kept.get(keyOf(o)) : null;
      if (!k) return;
      kept.delete(keyOf(o));
      o.queue = k;
    }

    return { ask, canAsk, leave, pump, restore, retry, send, sendWhy, stopped, wake };
  }

  g.DocsRequests = { create };
})(typeof window !== 'undefined' ? window : globalThis);
