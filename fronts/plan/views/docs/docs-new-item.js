/* global api, $, esc, t, errMsg */
// Documents: the New document dialog starts an Intent interview. The interview takes its idea
// from ideaOf(item). Images are attached to the prompt via the shared PasteImage input helper.
(() => {
  const c = { idea: '', title: '', titleEdited: false, busy: false, error: '', early: [], pinned: null, ideas: {} };
  let hooks = { start: async () => null, open: async () => {}, items: () => [] };
  const root = () => $('#docs-new-item');
  const model = () => window.DocModel;

  // #363 the title suggested from the idea sums it up: its first clause without the "I want to…" / "Quero…" opening,
  // six words at most, cut at a word boundary and never ending in a preposition, an article or a conjunction
  // (English and Portuguese, the languages the owner writes ideas in), capitalised
  const TITLE_WORDS = 6;
  const OPENING = /^(?:(?:eu|n[oó]s|i|we)\s+)?(?:quero|queria|queremos|gostaria\s+de|gostar[ií]amos\s+de|preciso|precisamos|vamos|want\s+to|would\s+like\s+to|need\s+to)\s+|^(?:i'd|we'd)\s+like\s+to\s+|^let'?s\s+/i;
  const LEADING = new Set('de que that to'.split(' '));
  const DANGLING = new Set(('a à ao aos as às até cada com como da das de do dos e em entre essa esse esta este isso meu meus minha minhas na nas no nos '
    + 'nossa nosso num numa o onde os ou para pela pelas pelo pelos por pra pro que se sem seu seus sobre sua suas um uma '
    + 'about all an and as at but by each every for from how if in into its my of on onto or our over so some than that the '
    + 'their these this those to when where which with your').split(' '));
  const key = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  function suggest(idea) {
    const clause = String(idea || '').trim().split(/[.,;:!?\n]/)[0].trim();
    let words = clause.replace(OPENING, '').split(/\s+/).filter(Boolean);
    while (words.length > 1 && LEADING.has(key(words[0]))) words.shift();
    words = words.slice(0, TITLE_WORDS);
    while (words.length > 1 && DANGLING.has(key(words.at(-1)))) words.pop();
    const title = (words.length ? words : clause.split(/\s+/).slice(0, TITLE_WORDS)).join(' ');
    return title ? title[0].toUpperCase() + title.slice(1) : '';
  }
  const title = () => (c.titleEdited ? c.title : suggest(c.idea)).trim();
  function ideaHtml() {
    const type = (id, name, selected = false) => `<label><input type="radio" name="docs-kind" value="${id}" data-testid="docs-new-start-${id}" ${selected ? 'checked' : 'disabled'} />${esc(name)}${selected ? '' : `<small>${esc(t('docs.plan_soon'))}</small>`}</label>`;
    return `
      <header><h2 id="docs-new-heading">${t('docs.home_add')}</h2>
        <button type="button" class="btn sm ghost btn-icon" data-new-cancel aria-label="${esc(t('common.close'))}">${window.Icons.icon('close')}</button></header>
      <fieldset><legend>${t('docs.home_type')}</legend>
        <div class="docs-kind-options">${type('intent', t('docs.read_stages_intent'), true)}${type('rfc', 'RFC')}${type('prd', 'PRD')}</div>
      </fieldset>
      <p class="muted small">${t('docs.home_info')}</p>
      <label for="docs-new-idea">${t('docs.home_ask')}</label>
      <div class="docs-idea-field">
        <textarea id="docs-new-idea" data-testid="docs-new-idea" rows="4" maxlength="2000" placeholder="${esc(t('docs.home_idea'))}">${esc(c.idea)}</textarea>
        <div class="row">
          <input type="file" hidden id="docs-new-files" accept="image/png,image/jpeg,image/gif,image/webp" multiple />
          <button type="button" id="docs-new-attach" class="btn ghost sm btn-icon">${window.Icons.icon('paperclip')}${t('docs.attach_image')}</button>
          <span id="docs-new-length" class="muted small"></span>
        </div>
      </div>
      <label for="docs-new-title">${t('docs.new_title')} <span class="muted small" id="docs-new-suggestion">${t('docs.home_suggested')}</span></label>
      <input type="text" id="docs-new-title" data-testid="docs-new-title" maxlength="200" autocomplete="off" value="${esc(title())}" placeholder="${esc(t('docs.home_placeholder'))}" />
      <p id="docs-new-error" class="error small" role="alert">${esc(c.error)}</p>
      <footer><button type="button" data-new-cancel class="btn ghost">${t('common.cancel')}</button>
        <button type="button" id="docs-new-start" class="btn primary btn-icon" data-testid="docs-new-start"${c.idea.trim() && !c.busy ? '' : ' disabled'}>${t('docs.home_begin')}${window.Icons.icon('arrow-right')}</button></footer>`;
  }

  function render() {
    const el = root();
    if (!el || el.open || el.querySelectorAll?.('.paste-chip')?.length) return;
    el.innerHTML = ideaHtml();
    const ta = $('#docs-new-idea');
    if (ta) window.PasteImage?.attach(ta);
    sync();
  }

  function sync() {
    const name = $('#docs-new-title');
    if (name && !c.titleEdited) name.value = title();
    const hint = $('#docs-new-suggestion');
    if (hint) hint.hidden = c.titleEdited;
    const count = $('#docs-new-length');
    if (count) count.textContent = c.idea.length + ' / 2000';
    const error = $('#docs-new-error');
    if (error) error.textContent = c.error;
    const go = $('#docs-new-start');
    if (go) go.disabled = !c.idea.trim() || !title() || c.busy;
    for (const id of ['#docs-new-idea', '#docs-new-title', '#docs-new-attach']) {
      const el = $(id);
      if (el) el.disabled = c.busy;
    }
  }

  function onInput(e) {
    const id = e.target?.id || e.target?.dataset?.testid;
    if (id === 'docs-new-idea') { c.idea = String(e.target.value || ''); c.error = ''; sync(); }
    if (id === 'docs-new-title') {
      c.title = String(e.target.value || '');
      c.titleEdited = !!c.title.trim(); // emptied: the suggestion again
      sync();
    }
  }

  async function start() {
    const name = model().itemName(title());
    if (!c.idea.trim() || c.busy) return;
    if (!name) { c.error = t('docs.give_the_item_a_title'); sync(); return; }
    // #182 the folder is today's date and the name; an item of the same name, whatever its date, exists already
    if ((hooks.items() || []).some((it) => model().itemLabel(it.item) === name)) { c.error = t('docs.an_item_with_this_name_exists', { item: name }); sync(); return; }
    const req = { item: model().datedItem(name), doc: 'intent', title: title(), prompt: c.idea.trim(), interview: true };
    c.busy = true;
    c.error = '';
    c.early = [];
    sync();
    let out = null;
    try {
      const idea = $('#docs-new-idea');
      const images = await window.PasteImage?.collect(idea);
      if (root()?.querySelectorAll?.('.paste-chip.error')?.length) throw new Error(t('docs.home_attach_error'));
      if (images?.length) req.attachments = { prompt: images };
      out = await hooks.start(req);
    } catch (e) { c.error = errMsg(e); }
    c.busy = false;
    const events = c.early.splice(0).filter((x) => x.run_id === out?.runId);
    if (!out?.runId) { sync(); return; } // refused, or the owner kept an ended run's work
    c.ideas[req.item] = req.prompt; // Only a started interview keeps its idea.
    c.pinned = req.item;
    resetForm();
    try { await hooks.open(req.item, req.doc, out.runId, { creating: true, title: req.title, events }); }
    finally { render(); }
  }

  // the run's first events, sent before startRun answers: kept for the editor that opens on it
  function onRunEvent(ev) {
    if (ev && c.busy) c.early.push(ev);
  }

  function resetForm(discard = false) {
    const idea = $('#docs-new-idea');
    // Pending saves discard themselves when their chip has been cleared.
    if (discard) {
      for (const image of window.PasteImage?.attachments?.(idea) || []) {
        api.clipboardDiscardImage(image.path).catch(() => {});
      }
    }
    window.PasteImage?.clear(idea);
    Object.assign(c, { idea: '', title: '', titleEdited: false, error: '' });
    idea.value = '';
    $('#docs-new-files').value = '';
    sync();
    root().close();
    if (discard) render();
  }

  async function onClick(e) {
    const at = (sel) => e.target?.closest?.(sel) || null;
    if (c.busy) return;
    if (at('[data-new-cancel]')) return resetForm(true);
    if (at('#docs-new-attach')) return $('#docs-new-files').click();
    if (at('#docs-new-start')) return start();
  }

  function mount(h) {
    hooks = { ...hooks, ...h };
    const el = root();
    if (!el) return;
    const trigger = $('#docs-new-trigger');
    if (trigger) trigger.onclick = () => {
      el.showModal();
      $('#docs-new-idea')?.focus?.();
    };
    el.addEventListener('cancel', (e) => {
      e.preventDefault();
      if (!c.busy) resetForm(true);
    });
    el.addEventListener('change', (e) => {
      if (e.target.id !== 'docs-new-files' || c.busy) return;
      window.PasteImage?.add($('#docs-new-idea'), Array.from(e.target.files || []));
      e.target.value = '';
    });
    el.addEventListener('click', onClick);
    el.addEventListener('input', onInput);
    api.onEvent?.((ev) => { onRunEvent(ev); });
    render();
  }

  window.DocsNewItem = {
    ideaOf: (item) => c.ideas[item] || '',
    mount,
    onRunEvent,
    pinned: () => c.pinned,
    render,
    setIdea: (item, idea) => { c.ideas[item] = String(idea || ''); }, // #333 an item's idea (the screenshot demo's)
  };
})();
