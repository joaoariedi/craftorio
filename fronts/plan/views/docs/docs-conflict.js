// @ts-check
/* global api, $, esc, errMsg, fmtCost, t */
// #652 Documents screen (views/docs/docs.js): the same `##` section of a document changed here and on the remote
// (docs:conflicts, packages/engine/engine/docs-publish.js). show() draws, over the open document (#docs-conflict-box),
// one section at a time ("1 of N"): "Your version" and "<name>'s version, published <n> min ago" side by side, why it
// reaches the person (a product decision two people answered differently) and three answers, delegated from
// #docs-conflict: Keep mine, Keep theirs, Join both (the writer proposes one text with both ideas, docs:propose-join,
// with its turn's cost; the channel gives both versions one after the other and `error` when the turn fails; shown
// for editing and approval first, then
// docs:resolve-conflict with `join` and the text). Nothing is overwritten or forced: leaving the screen keeps both
// versions until it is answered. Browser: window.DocsConflict.
(() => {
  const g = /** @type {Record<string, any>} */ (/** @type {unknown} */ (globalThis)); // the page's window
  /** @typedef {{ item: string, doc: string, section: string, mine?: { text?: string }, theirs?: { text?: string, author?: string, at?: string } }} Conflict */
  // list: the conflicts of the open document; at: the one shown; joining: the joined text waiting for approval
  // proposing: the writer's joined text on its way (docs:propose-join); costUsd: what the writer's turn cost
  /** @type {{ projectId: string, item: string, doc: string, list: Conflict[], at: number, joining: string | null, proposing: boolean, busy: boolean, error: string, costUsd: number | null, done: () => any }} */
  const conflict = { projectId: '', item: '', doc: '', list: [], at: 0, joining: null, proposing: false, busy: false, error: '', costUsd: null, done: () => {} };

  const minutesAgo = (at) => Math.max(0, Math.floor((Date.now() - Date.parse(at || '')) / 60e3) || 0);

  const versionHtml = (version, label, text) => `
    <div class="docs-conflict-version" data-testid="docs-conflict-version" data-version="${version}">
      <h4 class="docs-conflict-label">${esc(label)}</h4>
      <pre class="docs-conflict-text">${esc(text || '')}</pre>
    </div>`;

  const button = (choice, label, primary = false) => `<button type="button" class="btn sm${primary ? ' primary' : ''}" data-testid="docs-conflict-${choice}" data-docs-conflict="${choice}"${conflict.busy ? ' disabled' : ''}>${esc(label)}</button>`;

  function html() {
    const c = conflict.list[conflict.at];
    if (!c) return '';
    const answers = conflict.proposing
      ? `<p class="muted small" role="status" data-testid="docs-conflict-joining">${esc(t('docs.conflict_joining'))}</p>`
      : conflict.joining == null
      ? `<div class="docs-conflict-versions">
          ${versionHtml('mine', t('docs.conflict_yours'), c.mine?.text)}
          ${versionHtml('theirs', t('docs.conflict_theirs', { name: c.theirs?.author || '', n: minutesAgo(c.theirs?.at) }), c.theirs?.text)}
        </div>
        <div class="row docs-conflict-actions">${button('mine', t('docs.conflict_keep_mine'))}${button('theirs', t('docs.conflict_keep_theirs'))}${button('join', t('docs.conflict_join'), true)}</div>`
      : `<label class="docs-conflict-join"><span class="muted small">${esc(t('docs.conflict_join_help'))}</span>
          <textarea id="docs-conflict-join-text" data-testid="docs-conflict-join-text" rows="10">${esc(conflict.joining)}</textarea></label>
        ${conflict.costUsd ? `<p class="muted small" data-testid="docs-conflict-join-cost">${esc(t('docs.conflict_join_cost', { cost: fmtCost(conflict.costUsd) }))}</p>` : ''}
        <div class="row docs-conflict-actions">${button('back', t('common.cancel'))}${button('approve-join', t('docs.conflict_approve_join'), true)}</div>`;
    return `
      <section id="docs-conflict" class="docs-conflict" data-testid="docs-conflict" data-section="${esc(c.section)}" aria-label="${esc(t('docs.conflict_title', { section: c.section }))}">
        <div class="docs-conflict-head">
          <b>${esc(t('docs.conflict_title', { section: c.section }))}</b>
          <span class="badge muted" data-testid="docs-conflict-count">${esc(t('docs.conflict_count', { n: conflict.at + 1, total: conflict.list.length }))}</span>
        </div>
        <p class="muted small" data-testid="docs-conflict-why">${esc(t('docs.conflict_why'))}</p>
        ${answers}
        ${conflict.error ? `<p class="error small" role="alert">${esc(conflict.error)}</p>` : ''}
      </section>`;
  }

  function render() {
    const box = $('#docs-conflict-box');
    if (!box) return;
    box.innerHTML = html();
    box.hidden = !conflict.list.length;
    const section = $('#docs-conflict');
    if (section && conflict.list.length) section.onclick = onClick;
    // the joined text as the person edits it: kept when the screen is drawn again (the sync every few minutes)
    const area = $('#docs-conflict-join-text');
    if (area) area.oninput = () => { conflict.joining = area.value; };
  }

  // Join both: the writer proposes one text with both ideas (docs:propose-join); its answer, or both versions one
  // after the other when it fails, waits in the text box for the person's approval
  async function propose(c) {
    conflict.proposing = true; conflict.error = ''; conflict.costUsd = null;
    render();
    try {
      const out = await api.proposeDocJoin(conflict.projectId, c.item, c.doc, c.section);
      if (typeof out?.text !== 'string' || !out.text.trim()) throw new Error(t('docs.the_writer_gave_no_text'));
      conflict.joining = out.text;
      conflict.costUsd = Number(out.costUsd) > 0 ? Number(out.costUsd) : null;
      // the writer's turn failed: the channel gives both versions one after the other, the person edits them
      if (out.error) conflict.error = t('docs.conflict_join_failed', { error: out.error });
    } catch (e) { conflict.error = errMsg(e); }
    conflict.proposing = false;
    render();
  }

  // one answer: the remote's copy gets it, the next conflict shows (none left: done(), the document read again)
  async function answer(choice, text) {
    const c = conflict.list[conflict.at];
    if (!c || conflict.busy) return;
    conflict.busy = true; conflict.error = '';
    render();
    try {
      const out = await api.resolveDocConflict(conflict.projectId, c.item, c.doc, c.section, choice, ...(text == null ? [] : [text]));
      conflict.joining = null;
      if (out?.publish?.status === 'conflict') {
        // still a conflict: another section of the document waits (the answer is kept, the next one shows), or the
        // remote changed this section again before the answer was published (asked again, with the newest versions)
        await show(conflict.projectId, conflict.item, conflict.doc, { done: conflict.done });
        conflict.busy = false;
        if (!conflict.list.length) { render(); await conflict.done(); return; }
        const again = conflict.list.findIndex((x) => x.section === c.section);
        if (again >= 0) {
          conflict.at = again;
          conflict.error = t('docs.conflict_changed_again', { section: c.section });
        }
        render();
        return;
      }
      conflict.list.splice(conflict.at, 1);
      conflict.at = Math.min(conflict.at, Math.max(0, conflict.list.length - 1));
    } catch (e) { conflict.error = errMsg(e); }
    conflict.busy = false;
    render();
    if (!conflict.list.length) await conflict.done();
  }

  function onClick(e) {
    const b = e.target.closest?.('[data-docs-conflict]');
    const choice = b?.dataset?.docsConflict;
    if (!choice || b.disabled || conflict.busy || conflict.proposing) return undefined;
    e.stopPropagation?.();
    const c = conflict.list[conflict.at];
    if (choice === 'join') return propose(c);
    if (choice === 'back') { conflict.joining = null; conflict.error = ''; render(); return undefined; }
    if (choice === 'approve-join') return answer('join', $('#docs-conflict-join-text')?.value || conflict.joining);
    return answer(choice);
  }

  // the open document's conflicts drawn (or the box emptied) → how many wait; `done` once every one is answered
  async function show(projectId, item, doc, { done = () => {} } = {}) {
    const list = await Promise.resolve(api.listDocConflicts?.(projectId)).catch(() => []);
    const mine = (list || []).filter((c) => c.item === item && c.doc === doc);
    // the same section shown again (a later sync): the person's place and joined text stay
    const shown = conflict.list[conflict.at];
    const same = conflict.projectId === projectId && conflict.item === item && conflict.doc === doc && shown && mine.findIndex((c) => c.section === shown.section);
    if (typeof same === 'number' && same >= 0) Object.assign(conflict, { list: mine, at: same, done });
    else Object.assign(conflict, { projectId, item, doc, list: mine, at: 0, joining: null, proposing: false, busy: false, error: '', done });
    render();
    return conflict.list.length;
  }

  // the document left: the box emptied (both versions stay on disk until answered)
  function clear() { conflict.list = []; conflict.joining = null; render(); }

  g.DocsConflict = {
    clear,
    show,
  };
})();
