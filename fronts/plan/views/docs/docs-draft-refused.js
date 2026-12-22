// @ts-check
// Documents screen (#800, views/docs/docs.js): the writer's draft the document check refused. A run's document read
// (docs:read) carries `draftRefused: { problems }` while the run's draft is not written (the engine keeps the refusal,
// packages/engine/fronts/plan/channels/docs.js): the editor says "The writer's draft was not written" with the problems,
// above the document (its skeleton is never shown as the writer's draft), and "Write the draft again" asks the writer
// for the whole draft again at its edit gate, naming the problems (ONE writer turn, run:request-edit), then writes it
// through docs:apply-draft (checked again: written, or refused again and said again). Nothing is sent before the click.
// Pure: refusalOf(o), whyNot(o) (why the action waits, '' when it may go), html(o) ('' with no refusal),
// prompt(o) (the writer's request). Page: create(ctx) → { render(o), click(el, o) }; ctx: { docs, reload, editorError }.
// Uses app.js's `api`. Browser: window.DocsDraftRefused; Node: module.exports.
(function (root) {
  'use strict';

  /** @type {Record<string, any>} */
  const g = /** @type {Record<string, any>} */ (/** @type {unknown} */ (root));
  const node = typeof module === 'object' && !!module.exports;
  /** @param {string} key @param {Record<string, any>} [params] @returns {string} */
  const t = (key, params) => (node ? require('@craftorio/shared/i18n') : g.I18n)?.t(key, params) ?? key;
  /** @param {any} s */
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] || c);

  /** the refusal of the open document's draft, null without one @param {any} o */
  const refusalOf = (o) => (Array.isArray(o?.data?.draftRefused?.problems) ? o.data.draftRefused : null);

  /** why Write the draft again waits ('' when it may go): the writer answers at its edit gate, one turn at a time @param {any} o */
  function whyNot(o) {
    if (o?.draftAgain || o?.requesting || o?.sending) return t('docs.draft_again_busy');
    if (o?.gate?.step_id !== 'edit' || !o.gate.approval_id) return t('docs.draft_again_waits');
    return '';
  }

  /** @param {any} o */
  function html(o) {
    const refusal = refusalOf(o);
    if (!refusal) return '';
    const why = whyNot(o);
    const problems = refusal.problems.map((p) => `<li>${esc(p)}</li>`).join('');
    const label = t(o.draftAgain ? 'docs.draft_again_writing' : 'docs.draft_again');
    return `<p class="docs-draft-refused-title" data-testid="docs-draft-refused-title"><b>${esc(t('docs.draft_not_written'))}</b></p>
      <ul class="docs-draft-refused-problems" data-testid="docs-draft-refused-problem">${problems}</ul>
      <button type="button" class="btn sm primary" data-docs-draft-again data-testid="docs-draft-again"${why ? ` disabled title="${esc(why)}"` : ''}>${esc(label)}</button>`;
  }

  /** the writer's request: the whole draft again, the problems named (English: the writer's prompt) @param {any} o */
  function prompt(o) {
    const refusal = refusalOf(o);
    const translated = typeof o?.data?.translation?.markdown === 'string';
    return [
      'Request: write the draft of this document again. Your previous draft was not written: the document check refused it.', // i18n-ignore
      `Problems to fix: ${(refusal?.problems || []).join(' ')}`, // i18n-ignore
      `Document: the ${o?.doc || 'intent'} of \`${o?.item}\`.`, // i18n-ignore
      `Answer source_text with the whole document (its front matter too), ${translated ? 'translation_text with the whole document in its translation, ' : ''}reply with one sentence.`, // i18n-ignore
    ].join('\n');
  }

  /** @param {{ docs: any, reload: () => Promise<any>, editorError: (m: string) => void }} ctx */
  function create(ctx) {
    /** @param {any} o */
    function render(o) {
      const box = g.document?.getElementById('docs-draft-refused');
      if (!box) return;
      const markup = o && ctx.docs.open === o ? html(o) : '';
      box.hidden = !markup;
      box.innerHTML = markup;
    }
    /** @param {any} o */
    async function writeAgain(o) {
      if (!refusalOf(o) || whyNot(o)) return;
      o.draftAgain = true;
      render(o);
      try {
        const turn = await g.api.requestEdit(o.runId, o.gate.approval_id, prompt(o));
        const out = turn?.output || {};
        if (typeof out.source_text !== 'string') throw new Error(t('docs.the_writer_gave_no_text'));
        const tr = typeof o.data?.translation?.markdown === 'string' && typeof out.translation_text === 'string' ? out.translation_text : null;
        await g.api.applyDocDraft(ctx.docs.projectId, o.item, o.doc, out.source_text, tr, o.runId);
      } catch (e) {
        ctx.editorError(e instanceof Error ? e.message : String(e));
      } finally {
        o.draftAgain = false;
        if (ctx.docs.open === o) await ctx.reload(); // written: the draft; refused again: its new problems
      }
    }
    /** @param {(sel: string) => any} el @param {any} o */
    function click(el, o) {
      if (!el('[data-docs-draft-again]')) return false;
      writeAgain(o);
      return true;
    }
    return { click, render };
  }

  const api = { create, html, prompt, refusalOf, whyNot };
  if (node) module.exports = api;
  else g.DocsDraftRefused = api;
})(typeof window !== 'undefined' ? window : globalThis);
