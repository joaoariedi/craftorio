// Documents screen (#671, views/docs/docs.js): the markup of the panels the spec's mockups draw
// (craftorio-docs intents/2026-10-31-write-doc/images/): the editor's toolbar (mock-2), the review with its rubric checks
// and anchored notes (mock-4) and the sign-off gate (mock-5). Markup only, from the values docs.js
// passes (#319: the New item side panel became the composer of docs-new-item.js); #263 the toolbar's one highlighted
// primary action (data-docs-primary, the sign-off's Accept at the approval gate); the clicks are docs.js's (data-docs-*). #325 the editor's frame (editorHtml), its section list and links, the next step bar; #326 the section pane's change review box (docs-changes.js), each section's changes still to review and the bar's count. #329 the review keeps only its rubric checks (the verdict and the notes are docs-review.js's); no approval gate has a sign-off panel over the document any more (gateAnswers: Back to editing, Stop and a collapsed Details; a plan's issues preview is docs-signoff.js's, #331). Uses app.js globals (esc, t) and Select (select.js). Browser: window.DocsPanels.
(() => {
  // #322 a disabled control says what it waits for: ' disabled title="…"' ('' when enabled)
  const off = (why) => ` disabled title="${esc(why)}"`;
  // the reviewer's rubric checks ('' without any); #329 the score is the verdict and the open notes are listed apart,
  // pinned to their sections (docs-review.js, DocsReview)
  function review({ checks }) {
    if (!checks.length) return '';
    const result = (r) => {
      if (r === 'pass') return `<span class="docs-pill done">${t('docs.check_pass')}</span>`;
      if (r === 'note') return `<span class="docs-pill editing">${t('docs.check_note')}</span>`;
      return `<span class="docs-pill">${esc(r || '')}</span>`;
    };
    return `
      <div class="docs-section-head"><h3>${t('docs.review')}</h3></div>
      <ul class="docs-check-list">${checks.map((c) => `
        <li class="docs-check" data-testid="doc-review-check"><span class="docs-check-name" title="${esc(c.name)}">${esc(c.name)}</span>${result(c.result)}</li>`).join('')}</ul>`; // i18n-ignore
  }

  // #329 the approval gate's details: the gate's message and the front matter the approve writes (`from` → `to`, the
  // file's own keys). #566 they left the bar (Back to editing and Stop too: the writer's drawer and ⋯ › Pause this
  // document): ⋯ › Details shows them above the bar, as a panel (docs.js o.detailsOpen)
  function gateDetails({ from, to, message }) {
    const today = new Date().toISOString().slice(0, 10);
    const fm = `status: ${esc(from || 'draft')} → <span class="docs-fm-new">${esc(to || '')}</span> · approver: ${t('docs.your_git_name')} · date: ${today}`; // i18n-ignore
    return `
      <div class="docs-gate-details" data-testid="doc-gate-details" role="region" aria-label="${esc(t('docs.signoff_details'))}">
        ${message ? `<p class="muted small docs-gate-message" title="${esc(message)}">${esc(message)}</p>` : ''}
        <code class="docs-gate-fm-line" data-testid="doc-gate-frontmatter">${fm}</code>
      </div>`; // i18n-ignore
  }

  // #263 the label of an accepted document's primary action: the next stage (docs.js's primaryAction)
  const NEXT_STAGE = {
    intent: () => t('docs.write_the_spec'),
    plan: () => t('docs.create_the_issues'),
    spec: () => t('docs.write_the_plan'),
  };
  // #263 the one primary action ({ action, label, gate, disabled, why }, null: none), #325 the next step bar's
  // only filled button (docs-next-step): a gate answer carries data-docs-gate (#366 the sign-off at a run's edit
  // gate and at its approval gate), every one data-docs-primary="<action>"; a disabled one says why in
  // its title (and in the bar's status line, nextStepBar)
  // #327 `secondary` ({ gate, label, testid, disabled, why }): a ghost button before it (#366 "Review again" beside
  // the sign-off or "Record N decisions" at the edit gate, once the text changed after the review)
  // (#384) a list of them in order; one with `action` (the ghost "Apply N notes") carries data-docs-primary
  function secondaryButton(s) {
    if (Array.isArray(s)) return s.map(secondaryButton).join('');
    if (!s) return '';
    const data = s.action ? `data-docs-primary="${esc(s.action)}"` : `data-docs-gate="${esc(s.gate)}"`;
    return `<button type="button" class="btn ghost docs-secondary" data-testid="${esc(s.testid || 'docs-secondary')}" ${data}${s.disabled ? off(s.why || '') : ''}>${esc(s.label)}</button>`; // i18n-ignore
  }
  function primaryButton(primary) {
    if (!primary) return '';
    if (primary.none) return secondaryButton(primary.secondary); // #566 no main button: the status line says why
    const gate = primary.gate ? ` data-docs-gate="${esc(primary.gate)}"` : '';
    // off: why in its title; on: `help` (what the step does besides going there: accepting / signing the document)
    const state = primary.disabled ? off(primary.why || '') : primary.help ? ` title="${esc(primary.help)}"` : '';
    return `${secondaryButton(primary.secondary)}<button type="button" id="docs-next-step" class="btn primary docs-primary" data-testid="docs-next-step" data-docs-primary="${esc(primary.action)}"${gate}${state}>${esc(primary.label)}</button>`; // i18n-ignore
  }

  // #325 the bottom bar: the status line on the left (why the next step is off, or `note`), the next step on
  // the right, always in the same place
  // #326 `remaining`: the writer's changes still to review, said before the next step (nothing when none)
  const remainingText = (n) => t(n === 1 ? 'docs.changes_remaining_one' : 'docs.changes_remaining', { count: n });
  // #362 "1 change to review" / "2 changes to review": a section's count in words (frame C1), the git view's too
  const toReviewText = (n) => t('docs.changes_to_review', { count: n });
  // #329 `secondaries`: the gate's secondary answers (gateAnswers: details, Back to editing, Stop) in the same bar,
  // before the one filled next step (frame C5a)
  // #328 `moment`: the run's moment as plain text (DocsRun.hintText, "<moment> · usually takes ~X"), in the status line
  // instead of "The writer is working"; the moment itself, with its elapsed time, is in the band under the header
  // #374 `primary.status`: what the enabled step is about ("2 left"; #567 `primary.warn`: a warning, the step still on), when no note says more
  function nextStepBar(primary, note = '', remaining = 0, secondaries = '', moment = '') {
    let status = primary?.disabled ? primary.why || '' : note || primary?.status || '';
    if (moment && (!status || status === t('docs.the_writer_is_working'))) status = moment;
    const left = remaining > 0 ? remainingText(remaining) : '';
    return `
      <div id="docs-next-step-bar" class="docs-next-step-bar" data-testid="docs-next-step-bar">
        <p id="docs-next-step-status" class="${primary?.warn && status === primary.status ? 'warn' : 'muted'} small docs-next-step-status" data-testid="docs-next-step-status" role="status" title="${esc(status)}">${esc(status)}</p>
        ${left ? `<span id="docs-changes-remaining" class="badge warn docs-changes-remaining" data-testid="docs-changes-remaining">${esc(left)}</span>` : ''}
        ${secondaries}
        ${primaryButton(primary)}
      </div>`; // i18n-ignore
  }

  // the editor's toolbar (mock-2): the view tabs, the Markdown source toggle and Versions (#325: the primary action
  // left it for the next step bar)
  // #362 the view tabs of frame C1: One at a time (edit: the section and its change to review), Whole document
  // (preview: the whole text, the changes marked), the git view behind Compare versions (diff, doc-versions)
  // #332 (frames C6, C6b) one language shown, no EN / PT switch: `more` the discreet "More" menu (open: `moreOpen`) whose
  // entry shows the original read-only (null: no translation, no menu); `original` the banner while the original is
  // shown, with its way back; `lag` the line saying the shown translation is behind the last change
  // more / original: { mine, original } the languages' names ('Português (Brasil)', 'English')
  // #566 the ⋯ menu is always there, with the quiet actions: Compare versions (`versions`: the changes by request, also
  // while the plan's sign-off takes the document's place), Pause this document (`pause`: a run writes it), Details
  // (`details`: a gate to approve, its details), View the original (`more`: a translation shown)
  // #568 `approveOnly` (its label: "Approve the intention without writing the spec now"), first: approves and writes
  // nothing next; its accessible name is its visible label
  function moreItems({ more, pause, details, versions, approveOnly = null }) {
    const list = [];
    if (approveOnly) list.push({ id: 'approve-only', testid: 'docs-approve-only', attrs: 'data-docs-approve-only', label: approveOnly });
    if (versions) list.push({ id: 'versions', testid: 'docs-more-versions', attrs: 'data-docs-versions', label: t('docs.compare_versions') });
    if (pause) list.push({ id: 'pause', testid: 'docs-pause', attrs: 'data-docs-stop', label: t('docs.pause_document') });
    if (details) list.push({ id: 'details', testid: 'docs-more-details', attrs: 'data-docs-details', label: t('docs.signoff_details') });
    if (more) list.push({ id: 'original', testid: 'docs-view-original', attrs: 'data-docs-original="view"', label: t('docs.view_original', { language: more.original }) });
    return list;
  }
  // #566 (proposal: the ⋯ at the top right of the editor's head, as in the mockup) the menu in the title bar, out of the
  // section pane, so it stays when the plan's sign-off hides the document
  function moreMenu({ more = null, moreOpen = false, metadata = '', pause = false, details = false, versions = false, approveOnly = null }) {
    const list = moreItems({ more, pause, details, versions, approveOnly });
    const items = moreOpen ? `
          <div class="docs-more-pop" data-docs-more-pop>
            ${more ? `<p class="muted small docs-more-help">${esc(t('docs.more_help', { language: more.mine, original: more.original }))}</p>` : ''}
            ${list.length ? window.Menu.menuHtml(list, { label: t('docs.more'), testid: 'docs-more-items' }) : `<p class="muted small" data-testid="docs-more-items">${t('docs.more_nothing')}</p>`}
            ${metadata ? `<p class="muted small docs-more-help text-prose">${metadata}</p>` : ''}
          </div>` : '';
    return `
        <div class="docs-more">
          <button type="button" class="btn sm ghost btn-icon" data-testid="docs-more-menu" aria-label="${esc(t('docs.more'))}" title="${esc(t('docs.more'))}" data-docs-more aria-haspopup="menu" aria-expanded="${!!moreOpen}">${window.Icons?.icon?.('more') || '⋯'}<span class="docs-more-label">${t('docs.more')}</span></button>${items}
        </div>`; // i18n-ignore
  }
  function toolbar({ tab: current, source, more = null, original = false, lag = false }) {
    const tab = (id, label, extra = '') => `<button type="button" role="tab" class="${current === id ? 'active' : ''}" aria-selected="${current === id}" data-docs-tab="${id}"${extra}>${label}</button>`;
    const versions = ` data-testid="doc-versions" title="${t('docs.versions_help')}"`;
    const banner = original && more ? `
      <div class="docs-original-banner" data-testid="docs-original-banner" role="status">
        <span class="docs-original-text"><b>${esc(t('docs.original_banner', { language: more.original }))}</b> · ${t('docs.read_only')}</span>
        <button type="button" class="btn sm primary" data-testid="docs-original-back" data-docs-original="back">${esc(t('docs.original_back', { language: more.mine }))}</button>
      </div>` : '';
    const lagLine = lag && !original ? `
      <p class="docs-translation-lag" data-testid="docs-translation-lag" role="status">
        <span>${t('docs.translation_lag')}</span>
        <button type="button" class="btn sm ghost"${off(t('docs.translation_lag_retry_help'))}>${t('docs.try_again')}</button>
      </p>` : '';
    return `
      <details class="docs-display-options">
        <summary class="btn sm ghost">${t('docs.read_options')} ▾</summary>
        <div class="docs-toolbar" data-testid="doc-toolbar">
        <div class="seg sm" role="tablist" aria-label="${t('docs.view')}">${tab('edit', t('docs.view_one_at_a_time'))}${tab('preview', t('docs.view_whole_document'))}${tab('diff', t('docs.compare_versions'), versions)}</div>
        <div class="docs-toolbar-end">
          <button type="button" class="btn sm ghost${source ? ' active' : ''}" data-testid="doc-source" data-docs-toc="source" aria-pressed="${!!source}">${t('docs.markdown_source')}</button>
        </div>
        </div>
      </details>${banner}${lagLine}`; // i18n-ignore
  }

  // #325 the review state of a section in words (DocsSections.states' values)
  const SECTION_STATE = {
    changes: () => t('docs.section_state_changes'),
    decisions: () => t('docs.section_state_decisions'),
    reviewed: () => t('docs.section_state_reviewed'),
    'to-read': () => t('docs.section_state_to_read'),
  };
  const sectionTitle = (s) => s.title || t('docs.section_intro');

  // #325 the section list ({ sections: DocsSections.split's, states: DocsSections.states', current: the chosen
  // index }): one button per section with its title and its state in words; a state that cannot be told is left out
  // #326 pending: { [id]: n } the changes a section still has to review, a badge (nothing at 0)
  // #329 notes: { [id]: n } the review's open notes pinned to a section (DocsReview.counts), a neutral badge (nothing at 0)
  const notesText = (n) => window.DocsReview.openText(n);
  // #374 frame C2 decisions: { [section index]: { open: ['D1', …], decided: ['D4', …] } }:
  // under its section one row per open decision ("D1 · to decide", a click goes to its question: data-docs-decision-row, no
  // data-docs-section) and the recorded ones in a collapsed "Decided · N" group
  // #374 (frame C2): a row is dot · "D1 · question" · its state on the right; the text keeps "D1 · to decide"
  // in order (the question after it, put before the state by CSS order); questions: { [id]: question } ({} : none)
  function decisionRows(at, questions = {}) {
    if (!at) return '';
    const label = t('docs.decision_to_decide', { id: '\u0000' }).split('\u0000');
    const q = (id) => (questions[id] ? ` <span class="docs-decision-row-q" title="${esc(questions[id])}">${esc(questions[id])}</span>` : '');
    const row = (id) => `<li><button type="button" class="docs-decision-row" data-testid="docs-decision-row" data-docs-decision="${esc(id)}" data-docs-decision-row="${esc(id)}"><span class="docs-decision-row-dot" aria-hidden="true"></span><span class="docs-decision-row-id">${esc(`${label[0] || ''}${id}${(label[1] || '').replace(/[^·]*$/, '')}`.trim())}</span> <span class="docs-decision-row-state">${esc((label[1] || '').replace(/^[^·]*·/, '').trim())}</span>${q(id)}</button></li>`;
    const done = at.decided || [];
    const group = done.length ? `<li><details class="docs-decisions-decided" data-testid="docs-decisions-decided"><summary>${esc(t('docs.decisions_decided', { count: done.length }))}</summary><ul class="docs-decided-ids">${done.map((id) => `<li class="docs-decided-id"><span class="docs-decision-row-dot" aria-hidden="true"></span>${esc(id)}${questions[id] ? ` · <span class="docs-decision-row-q">${esc(questions[id])}</span>` : ''}</li>`).join('')}</ul></details></li>` : '';
    return (at.open || []).length || group ? `<li class="docs-decision-rows"><ul>${(at.open || []).map(row).join('')}${group}</ul></li>` : ''; // i18n-ignore
  }
  // the parts of a section row after its name: its state in words, the changes to review, the open notes' count
  function sectionTags(st, n, k) {
    const state = st ? ` <span class="docs-section-state">${SECTION_STATE[st]()}</span>` : '';
    const pend = n > 0 ? ` <span class="docs-section-pending" data-testid="docs-section-pending" title="${esc(remainingText(n))}">${esc(toReviewText(n))}</span>` : '';
    const note = k > 0 ? ` <span class="badge docs-section-notes" data-testid="docs-section-notes" title="${esc(notesText(k))}" aria-label="${esc(notesText(k))}">${k}</span>` : '';
    return `${state}${pend}${note}`;
  }
  function sectionList({ sections, states, current, guided = false, pending = {}, notes = {}, decisions = {}, questions = {} }) {
    const item = (s, i) => {
      const st = states[s.id] || null;
      if (guided && s.decisionId) {
        const group = sections[i - 1]?.decisionId ? '' : '<li class="docs-spec-questions">' + esc(t('docs.spec_questions')) + '</li>'; // i18n-ignore
        return group + '<li><button type="button" class="docs-section-item docs-spec-question" data-docs-section="' + esc(s.id) + '"' + (i === current ? ' aria-current="true"' : '') + ' title="' + esc(questions[s.decisionId] || s.title) + '"><span class="docs-section-dot" aria-hidden="true"></span>' + esc(s.title) + '</button></li>'; // i18n-ignore
      }
      return `<li><button type="button" class="docs-section-item" data-testid="docs-section-item" data-docs-section="${esc(s.id)}"${st ? ` data-state="${st}"` : ''}${i === current ? ' aria-current="true"' : ''} title="${esc(sectionTitle(s))}"><span class="docs-section-dot" aria-hidden="true">${i + 1}</span><span class="docs-section-name">${esc(sectionTitle(s))}</span>${sectionTags(st, Number(pending[s.id] || 0), Number(notes[s.id] || 0))}</button>${guided ? '<div class="docs-review-links"></div>' : ''}</li>${decisionRows(decisions[i], questions)}`;
    };
    const last = guided ? '<li class="docs-review-slot"></li><li class="docs-final-slot" hidden></li>' : ''; // i18n-ignore
    return `<ol class="docs-section-items">${sections.map(item).join('')}${last}</ol>`; // i18n-ignore
  }

  // #325 the previous / next section links under the section ({ prev, next }: sections or null, absent at an edge)
  function sectionNav({ prev, next }) {
    const link = (s, testid, label, arrow) => (s
      ? `<button type="button" class="btn sm ghost docs-section-link" data-testid="${testid}" data-docs-section="${esc(s.id)}" aria-label="${esc(`${label}: ${sectionTitle(s)}`)}">${arrow === '←' ? `← ${esc(sectionTitle(s))}` : `${esc(sectionTitle(s))} →`}</button>`
      : '<span></span>');
    return `${link(prev, 'docs-section-prev', t('docs.previous_section'), '←')}${link(next, 'docs-section-next', t('docs.next_section'), '→')}`; // i18n-ignore
  }

  // The header, reading pane, review and writer keep their places through every stage.
  // The interview occupies the body, and the final page also holds the Plan's issues.
  const editorHtml = () => `
    <div id="docs-editor-area" class="hidden">
      <div id="docs-editor" class="docs-editor docs-reading" data-testid="doc-editor" data-stage="intent">
        <div id="docs-editor-head" class="docs-editor-head"></div>
        <p id="docs-editor-error" class="error small"></p>
        <div id="docs-draft-refused" class="docs-draft-refused" data-testid="docs-draft-refused" role="alert" hidden></div>
        <div id="docs-remote-box" class="docs-remote-box" role="status"></div>
        <div id="docs-conflict-box" class="docs-conflict-box" hidden></div>
        <div id="docs-run-band" class="docs-run-band" data-testid="docs-run-band" role="status" hidden></div>
        <div class="docs-editor-main">
        <div id="docs-editor-body" class="docs-editor-body">
          <div id="docs-interview-box" class="docs-interview-box" hidden></div>
          <nav id="docs-section-list" class="docs-section-list" data-testid="docs-section-list" aria-label="${t('docs.sections')}">
            <div id="docs-section-items"></div>
          </nav>
          <div id="docs-read-finish" hidden></div>
          <section id="docs-section-pane" class="docs-section-pane" data-testid="docs-section-pane" aria-label="${t('docs.the_document')}">
            <div id="docs-toolbar-box" class="docs-toolbar-box"></div>
            <div id="docs-reading-tools"></div>
            <div id="docs-change-box" class="docs-change-box"></div>
            <iframe id="docs-reader" class="docs-reader" sandbox="allow-same-origin" title="${t('docs.the_document')}"></iframe>
            <article id="docs-review-step" class="docs-intent-question" hidden></article>
            <div id="docs-intent-decisions" hidden></div>
            <section id="docs-changes" class="docs-changes" data-testid="doc-changes"></section>
            <section id="docs-diff" class="docs-diff" data-testid="doc-diff" aria-label="${t('docs.diff')}"></section>
            <section id="docs-mocks" class="docs-mocks hidden" data-testid="doc-mocks" aria-label="${t('docs.mocks')}"></section>
            <div id="docs-section-nav" class="docs-section-nav"></div>
          </section>
        </div>
        <div id="docs-review-panel">
          <div id="docs-verdict" class="docs-verdict-box hidden"></div>
          <aside id="docs-notes" class="docs-notes hidden" aria-label="${t('docs.answers_title')}"></aside>
        </div>
        <section id="docs-writer-drawer" class="docs-writer-drawer" data-testid="docs-writer-drawer" aria-label="${t('docs.writer')}" hidden>
          <div class="docs-writer" data-testid="doc-writer-panel">
            <div id="docs-writer-head" class="docs-writer-head" data-testid="docs-writer-head"></div>
            <div id="docs-chat" class="docs-chat"></div>
          </div>
        </section>
        </div>
        <div class="docs-editor-foot">
          <button type="button" id="docs-writer-toggle" class="btn sm ghost docs-writer-toggle" data-testid="docs-writer-toggle" data-docs-writer-toggle aria-controls="docs-writer-drawer" aria-expanded="false">${t('docs.writer_open')}</button>
          <div id="docs-gate" class="docs-gate" role="group" aria-label="${t('docs.next_step')}"></div>
        </div>
      </div>
    </div>`;

  // the list's button that opens each document (#633: plan.md, written from the signed-off spec)
  const OPEN_LABEL = { intent: 'docs.read_open_intent', spec: 'docs.open_spec', plan: 'docs.open_plan' };
  const openLabel = (doc) => t(OPEN_LABEL[doc] || OPEN_LABEL.intent);

  // #566 the editor's steps on top: Intention, Spec, Plan, Roadmap (build, shipped and maintain stay on the item's card,
  // DocsList.SDLC). Each says its state in words (doc-step-state) and carries it in data-state.
  // the documents with a gate (DocModel.ACCEPTED's keys: intent, spec, plan)
  const editorSteps = () => [
    ...window.DocsList.SDLC.filter((s) => Object.hasOwn(window.DocModel.ACCEPTED, s.doc)).map((s) => ({ id: s.doc, name: s.name, file: s.file })),
    { id: 'roadmap', name: () => t('docs.stage_roadmap'), file: '' },
  ];
  // the words of each state; the open step's own (writing, reviewing, notes, …) come from docs.js (DocsPrimary.stepState)
  const STEP_WORDS = {
    approved: 'docs.step_state_approved', done: 'docs.step_state_approved', draft: 'docs.step_state_draft', notes: 'docs.step_state_notes',
    pending: 'docs.step_state_to_do', reading: 'docs.step_state_reading', ready: 'docs.step_state_ready', 'review-failed': 'docs.step_state_review_failed',
    reviewing: 'docs.step_state_reviewing', 'roadmap-done': 'docs.step_state_roadmap_done', skipped: 'docs.legend_skipped', writing: 'docs.step_state_writing',
  };
  // { current: the open step's id, state: its state, has(doc), approved(doc), roadmapDone } → the <li>s. #376 an earlier
  // step the item never had is skipped, not done. A step with its document (or the Roadmap once the issues are created)
  // other than the open one is a button that only shows it (data-docs-step-open).
  function stepper({ current, state, has, approved, preview = false, roadmapDone = false }) {
    const STEPS = editorSteps();
    const at = STEPS.findIndex((s) => s.id === current);
    const stateAt = (s, i) => {
      if (i === at) return state || 'draft';
      if (s.id === 'roadmap') return roadmapDone ? 'roadmap-done' : 'pending';
      if (approved(s.id)) return 'done';
      if (has(s.id)) return 'draft';
      return i < at ? 'skipped' : 'pending';
    };
    return STEPS.map((s, i) => {
      const cur = i === at;
      const st = stateAt(s, i);
      const label = esc(t(STEP_WORDS[st] || STEP_WORDS.draft));
      const words = `<span class="sr-only" data-testid="doc-step-state">${label}</span>`;
      const done = st === 'done' || st === 'roadmap-done';
      const name = `<span class="docs-step-num" aria-hidden="true">${done ? '✓' : i + 1}</span><span class="docs-step-text"><b>${s.name()}</b>${words}</span>`;
      const open = !cur && (s.id === 'roadmap' ? roadmapDone || preview : has(s.id));
      const inner = open ? `<button type="button" class="docs-step-open" data-docs-step-open="${s.id}" title="${esc(s.file || s.name())}">${name}</button>` : name;
      const doneClass = done ? ' done' : '';
      const skippedClass = st === 'skipped' ? ' skipped' : '';
      return `<li class="docs-step${cur ? ' current' : ''}${doneClass}${skippedClass}" data-testid="doc-step" data-state="${st}"${st === 'skipped' ? ` title="${label}"` : ''}${cur ? ' aria-current="step"' : ''}>${inner}</li>`;
    }).join('<li class="docs-step-arrow" aria-hidden="true">→</li>'); // i18n-ignore
  }

  // #566 a request asked while the writer or the reviewer is busy shows in the conversation at once, as yours and
  // waiting (not a sent message: no agent-chat-message); the one being applied leaves it for the sent message
  function waitingHtml(o) {
    const list = (o?.queue || []).filter((q) => !q.sending);
    return list.map((q) => `
      <div class="agent-chat-msg docs-chat-waiting" data-testid="docs-chat-waiting" data-role="user">
        <div class="sup-wmsg user"><div class="sup-wmsg-meta">${t('agent_chat.you')}${q.error ? '' : ` · ${t('docs.queue_count', { count: 1 })}`}</div><div>${esc(q.text)}</div>
        <p class="${q.error ? 'error' : 'muted'} small">${q.error ? esc(q.error) : t('docs.queue_wait')}</p></div>
      </div>`).join(''); // i18n-ignore
  }

  function passageChip(s, box) {
    const open = box.querySelector?.('details[open]')?.getAttribute('title') === s.text;
    return `<div class="docs-chip">
      <details data-testid="doc-selection-chip" title="${esc(s.text)}"${open ? ' open' : ''}>
        <summary>${esc(t('docs.review_passage'))} · ${esc(s.title || t('docs.selection'))}</summary>
        <div class="docs-chip-text">${esc(s.text)}</div>
      </details>
      <button type="button" class="docs-chip-x" data-docs-unselect aria-label="${esc(t('docs.clear_the_selection'))}">${window.Icons.icon('close')}</button>
    </div>`;
  }

  window.DocsPanels = {
    passageChip,
    NEXT_STAGE,
    editorHtml,
    gateDetails,
    moreMenu,
    nextStepBar,
    openLabel,
    review,
    sectionList,
    sectionNav,
    waitingHtml,
    stepper,
    toolbar,
  };
})();
