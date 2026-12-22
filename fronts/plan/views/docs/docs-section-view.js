// Documents screen (#325, views/docs/docs.js): the editor's section list and the writer's drawer, split out of
// docs.js. create(ctx) → { sectionsOf, sectionAt, changeRanges, loadDiff, renderSections, chooseSection, drawerOpen, setDrawer }:
// the shown text's `##` sections (DocsSections.split) and the chosen one (o.section, kept by index across languages);
// the lines that changes still to review touched (each unreviewed change's touched sections, DocsDiff.compare of
// docs:read-at, read once per change in o.diffs, found again by key in the current source with DocModel.sections,
// in PT their DocModel.alignedLines); the list with each section's review state (DocsSections.states, DocsPanels.sectionList)
// and the previous / next links (DocsPanels.sectionNav); the drawer closed by default, opened by its button or a selection.
// #326 each section item with how many changes it still has to review (ctx.pendingBySection, DocsChanges), the
// review pane drawn again once a change is read (ctx.renderReview). #329 each section item with its open review notes
// (ctx.notesBySection(o, shown sections) → { [id]: n }).
// ctx: { docs (docs.js' state), shownMarkdown(o), liveChanges(o), kicker(o), renderDiff, renderReader, renderToolbar,
// pendingBySection(o), notesBySection(o, list), renderReview }.
// Uses app.js globals ($, esc, t, api, errMsg). Browser: window.DocsSectionView.
(() => {
  function create(ctx) {
    const { docs } = ctx;
    // Only omit an explicit empty ending. Keep the source indices and any free-form questions intact.
    function emptyQuestions(section) {
      if (!section || !['open-questions', 'perguntas-em-aberto', 'questoes-em-aberto'].includes(section.id)) return false;
      const body = section.text.split('\n').slice(1).join(' ').trim();
      return /^(?:none|no open (?:questions|decisions)|não há (?:perguntas|decisões|questões) em aberto|a entrevista resolveu todas as perguntas (?:de escopo desta versão|em aberto)|nenhuma (?:decisão|pergunta) ficou em aberto(?: na entrevista)?|todas as decisões da entrevista foram respondidas|all interview decisions have been answered)?\.?$/i.test(body);
    }

    const outcome = (s) => /^(proposed-outcome|proposed-result|resultado-proposto)$/.test(s.id);
    const question = (s) => /^(open-questions|open-decisions|(perguntas|questoes|decisoes)-em-aberto)$/.test(s.id);
    const pending = (o) => ['intent', 'spec', 'plan'].includes(o.doc) ? DocsDecisions.parse(o.data?.source?.markdown) : [];
    function choices(o) {
      if (!['intent', 'spec', 'plan'].includes(o.doc)) return [];
      const history = DocsDecisions.history(o.data?.source?.markdown || '');
      const translated = o.lang === 'pt' ? DocsDecisions.history(o.data?.translation?.markdown || '') : [];
      return history.map((d) => translated.find((x) => x.id === d.id && x.options.length === d.options.length) || d);
    }

    // Older Specs use the inline decision list and have no separate risk section.
    function legacySpec(o) {
      if (o.doc !== 'spec') return false;
      const source = DocsSections.split(o.data?.source?.markdown || '');
      return source.some(question) && !source.some((s) => /^(areas-of-concern|points-of-attention|risks|pontos-de-atencao)$/.test(s.id));
    }

    function decisionRows(o, list, source) {
      // A Plan can carry product questions alongside risk mitigations. Keep the
      // original section readable and give each mandatory answer its own row.
      if (!o.original && !DocsPrimary.isAccepted(o) && !legacySpec(o)) {
        const open = pending(o);
        const grouped = o.doc === 'intent' && source.some(outcome) && open.every((d) => d.section === source.find(question)?.id);
        if (open.length && !grouped) {
          return list.flatMap((s) => {
            const section = source[s.index];
            const rows = open.filter((d) => d.section === section.id).map((d) => ({
              ...s, id: s.id + '-' + d.id, decisionId: d.id, pending: true, title: t('docs.decision_to_decide', { id: d.id }),
            }));
            return rows.length && question(section) ? rows : [s, ...rows];
          });
        }
      }
      return null;
    }

    function sectionsOf(o) {
      const list = DocsSections.split(ctx.shownMarkdown(o));
      if (list.length < 2 || !['intent', 'spec', 'plan'].includes(o.doc) || o.source || o.tab !== 'edit') return list;
      const source = DocsSections.split(o.data?.source?.markdown);
      if (source.length !== list.length) return list;
      if (emptyQuestions(list.at(-1)) && emptyQuestions(source.at(-1))) list.pop();
      const rows = decisionRows(o, list, source);
      if (rows) return rows;
      if (o.doc === 'spec' || o.doc === 'plan') {
        const last = list.at(-1);
        if (!last || legacySpec(o) || !question(source[last.index]) || o.original || DocsPrimary.isAccepted(o)) return list;
        const open = pending(o);
        if (!open.length && !choices(o).length) return list;
        list.pop();
        for (const d of open) list.push({ ...last, id: last.id + '-' + d.id, decisionId: d.id, pending: true, title: t('docs.decision_to_decide', { id: d.id }) });
        return list;
      }
      const q = list.findIndex((s) => question(source[s.index]));
      const result = list.findIndex((s) => outcome(source[s.index]));
      if (q < 0 || result < 0) return list;
      const open = pending(o);
      if (!open.length && !choices(o).length) return list;
      const [section] = list.splice(q, 1);
      if (open.length) list.splice(list.findIndex((s) => outcome(source[s.index])), 0, { ...section, title: t('docs.read_pending_questions'), pending: true });
      return list;
    }

    function currentQuestion(o, id) {
      const d = pending(o).find((q) => !id || q.id === id);
      if (!d) return null;
      const pt = o.lang === 'pt' ? DocsDecisions.parse(o.data?.translation?.markdown) : [];
      const shown = pt.find((x) => x.id === d.id && x.options.length === d.options.length) || d;
      return { id: d.id, question: shown.question, options: shown.options.map((opt) => ({ label: opt.text, recommended: opt.recommended })) };
    }

    function decisionHtml(o, s, history) {
      if (s.pending) {
        const list = pending(o);
        const d = list.find((q) => !s.decisionId || q.id === s.decisionId);
        const draft = o.pendingPick?.key === JSON.stringify(d) ? o.pendingPick : null;
        return DocsInterview.pendingHtml(currentQuestion(o, d.id), draft, history.length + list.indexOf(d), history.length + list.length, DocsDecisions.valid(d, o.answers || {}));
      }
      if (!(outcome(s) || (o.doc !== 'intent' && s.index === 0)) || !history.length) return '';
      return '<h3>' + esc(t('docs.read_choices')) + '</h3>' + history.map((d) => { // i18n-ignore
        const options = d.options.map((opt) => opt.text);
        if (!options.includes(d.choice)) options.push(d.choice);
        const rows = options.map((text) => text === d.choice
          ? '<li class="docs-choice-picked"><b>✓ ' + esc(t('docs.read_selected')) + '</b> ' + esc(text) + '</li>' // i18n-ignore
          : '<li>' + esc(text) + '</li>'); // i18n-ignore
        return '<section><strong>' + esc(d.question) + '</strong><ul>' + rows.join('') + '</ul></section>'; // i18n-ignore
      }).join('');
    }

    const sectionAt = (o, list) => (list.length ? Math.min(Math.max(0, o.section), list.length - 1) : -1);

    // Comparisons follow Markdown order even when questions precede the outcome.
    function markdownAt(o, raw) {
      const shown = sectionsOf(o);
      return shown[sectionAt(o, shown)]?.index ?? sectionAt(o, raw);
    }

    // the change to review of commit `c`: its touched sections, read once per change (o.diffs), then the section
    // list, the Diff page and the marks of the reader drawn again
    function loadDiff(o, c) {
      o.diffs = o.diffs || {};
      if (o.diffs[c.commit] || !api.readDocAt) return;
      const entry = { loading: true };
      o.diffs[c.commit] = entry;
      // an answer without the two texts is an error too (never a guessed "no section changed")
      api.readDocAt(docs.projectId, o.item, o.doc, c.commit, o.runId)
        // #326 the texts for DocsChanges, #362 with the pt-BR text's (the review in the language shown)
        .then((r) => ({ sections: DocsDiff.compare(r.before, r.after), before: r.before, after: r.after, translation: r.translation || null }))
        .catch((e) => ({ error: errMsg(e) }))
        .then((d) => {
          if (o.diffs[c.commit] !== entry) return; // read again since (another run followed)
          o.diffs[c.commit] = d;
          if (docs.open !== o) return;
          ctx.renderDiff();
          renderSections();
          ctx.renderReview?.();
          if (JSON.stringify(changeRanges(o) || []) !== o.drawnChanges) ctx.renderReader();
        });
    }

    // the lines of the shown text that changes still to review touched ({ start, end }): [] without such a change,
    // undefined while one is being read or could not be read (not known: no state is guessed)
    function changeRanges(o) {
      const pending = window.DocsChanges.toReview(ctx.liveChanges(o), o.unreviewed); // #326 a chosen option enters reviewed
      if (!pending.length) return [];
      if (!api.readDocAt) return undefined;
      pending.forEach((c) => loadDiff(o, c));
      const diffs = pending.map((c) => o.diffs[c.commit]);
      if (diffs.some((d) => !d?.sections)) return undefined;
      const M = window.DocModel;
      const src = o.data?.source?.markdown || '';
      const tr = o.lang === 'pt' ? o.data?.translation?.markdown : null;
      const now = new Map(M.sections(src).map((s) => [s.key, s]));
      const out = [];
      for (const s of diffs.flatMap((d) => d.sections)) {
        const cur = s.touched && !s.removed ? now.get(s.key) : null;
        if (!cur) continue;
        const r = { start: cur.blocks[0].start, end: cur.blocks[cur.blocks.length - 1].end };
        if (!tr) { out.push(r); continue; }
        const [a, b] = [M.alignedLines(src, tr, { start: r.start }), M.alignedLines(src, tr, { start: r.end })];
        if (a && b) out.push({ start: a.start, end: b.end });
      }
      return out;
    }

    // #374 { [section index]: { open: ids, decided: ids } } the source's decisions by the index of their section; an
    // answered one (answers: o.answers, on their way to the writer) is decided, not "to decide"
    function decisionsAt(md, src, list, answers = {}) {
      /** @type {Record<number, { open: string[], decided: string[] }>} */
      const out = {};
      const at = (section) => {
        const k = src.findIndex((s) => s.id === section);
        if (k < 0 || k >= list.length) return null;
        out[k] = out[k] || { open: [], decided: [] };
        return out[k];
      };
      for (const d of DocsDecisions.decided(md)) at(d.section)?.decided.push(d.id);
      for (const d of DocsDecisions.parse(md)) at(d.section)?.[DocsDecisions.valid(d, answers) ? 'decided' : 'open'].push(d.id);
      return out;
    }

    // #374 (frame C2): { [id]: question } the open decisions' questions in the language shown (the source's
    // when the translation has none)
    function questionsOf(o, md) {
      const out = {};
      const shown = o.lang === 'pt' ? o.data?.translation?.markdown : '';
      for (const text of [md, shown]) {
        if (!text) continue;
        try { for (const d of DocsDecisions.parse(text)) if (d.question) out[d.id] = d.question; } catch { /* unparsable: no questions */ }
      }
      return out;
    }

    // the section list on the left (the stage and file kicker, each section with its review state) and the
    // previous / next links under the chosen section
    function sectionSelection(o) {
      if (!tracksReading(o) || o.tab !== 'edit' || o.source) return null;
      const list = sectionsOf(o);
      const s = list[sectionAt(o, list)];
      const file = o.lang === 'pt' && o.data.translation ? o.data.translation.file : o.data.source.file;
      return { file, help: s.pending ? currentQuestion(o, s.decisionId) : null, title: s.title, src: s.start + '-' + s.end, text: s.text, entire: s.id };
    }

    function clearPassage() {
      const o = docs.open;
      if (!o?.selection || o.editing || !tracksReading(o)) return;
      o.selection = null;
      ctx.renderChip();
      docs.chat?.refresh?.();
    }

    const answerFirst = DocsPrimary.answerFirst;

    function showPendingAnswer(o) {
      const q = sectionsOf(o).find((s) => s.pending);
      if (q) chooseSection(q.id);
      const send = q && $('#docs-intent-decisions [data-docs-save-pick]');
      if (!send) return ctx.editorError(answerFirst(o));
      if ((o.pendingPick && !send.disabled) || send.getAttribute('aria-busy') === 'true') return send.focus({ preventScroll: true });
      const hint = $('#docs-answer-required');
      hint.textContent = answerFirst(o);
      send.title = hint.textContent;
      hint.hidden = false;
      send.setAttribute('aria-describedby', hint.id);
      hint.scrollIntoView?.({ block: 'nearest' });
    }

    function finalMessage(o) {
      if (o.doc === 'plan' && o.nothingToFile) return t('docs.plan_complete_detail');
      if (o.doc === 'plan') return t(ctx.projectRepo?.() ? 'docs.plan_no_filing' : 'docs.plan_local_sign');
      return t('docs.read_explain', { next: t(o.doc === 'intent' ? 'docs.read_spec' : 'docs.read_plan') });
    }

    async function confirmReading(o, only) {
      if (pending(o).length) return showPendingAnswer(o);
      const p = DocsPrimary.primaryAction(o, docs.items);
      if (reviewing(o) || !approving(p) || p.disabled || o.confirming) return;
      const stage = ctx.stage(o.doc);
      const nextDoc = DocsPrimary.NEXT_DOC[o.doc];
      const planAction = t(o.nothingToFile ? 'docs.plan_sign' : 'docs.plan_sign_continue');
      const action = o.doc === 'plan' ? planAction : only ? t('docs.read_only_approve', { stage }) : t('docs.read_continue', { stage, next: ctx.stage(nextDoc) });
      const body = only ? t('docs.read_only_explain', { stage }) : finalMessage(o);
      const gate = o.gate;
      const version = o.data;
      o.confirming = true;
      try {
        if (!await confirmDialog(o.doc === 'plan' ? t('docs.plan_sign_question') : t('docs.read_confirm', { stage }), [body, p.status].filter(Boolean).join(' '), action, { tone: 'primary' })) return;
        if (docs.open !== o) return;
        const now = DocsPrimary.primaryAction(o, docs.items);
        if (pending(o).length || gate !== o.gate || version !== o.data || !tracksReading(o) || now?.action !== p.action || now.disabled) {
          ctx.editorError(t('docs.read_changed'));
          return;
        }
        return ctx.accept(o, only);
      } finally { o.confirming = false; }
    }

    // the heading above a block (the section the selection is in)
    function sectionTitle(block) {
      for (let el = block; el; el = el.previousElementSibling) if (/^H[1-6]$/.test(el.tagName)) return el.textContent;
      return '';
    }

    function onReaderSelect() {
      const o = docs.open;
      const doc = $('#docs-reader')?.contentDocument;
      const sel = doc?.getSelection?.();
      if (!o?.data || !sel || sel.isCollapsed || o.tab !== 'edit' || o.source || o.original) return; // #332 the original is read-only
      const node = sel.getRangeAt(0).startContainer;
      const block = (node.nodeType === 1 ? node : node.parentElement)?.closest('[data-src]');
      if (!block) return;
      const file = o.lang === 'pt' && o.data.translation ? o.data.translation.file : o.data.source.file;
      o.selection = { file, src: block.dataset.src, text: sel.toString().trim(), title: sectionTitle(block) };
      if (tracksReading(o)) {
        const win = doc.defaultView;
        if (win?.CSS?.highlights && win.Highlight) win.CSS.highlights.set('passage', new win.Highlight(sel.getRangeAt(0).cloneRange()));
        o.showNotes = false;
        $('#docs-editor').classList.remove('docs-review-visible');
      }
      ctx.renderChip();
      if (!drawerOpen()) setDrawer(true);
      if (tracksReading(o)) $('#docs-chat textarea')?.focus?.({ preventScroll: true });
      docs.chat?.refresh?.();
    }

    // A read receipt belongs to one section and its exact revision, independently of
    // the writer's commit queue. Store fingerprints only, never passages or messages.
    function receipts(o) {
      const list = sectionsOf(o);
      const src = DocsSections.split(o.data?.source?.markdown || '');
      const key = 'docs.read.v1:' + JSON.stringify([docs.projectId, o.item, o.doc, o.lang]);
      const restoring = o.readKey !== key;
      if (restoring) {
        o.readKey = key;
        o.readMarks = {};
        o.readTexts = new Map();
        try {
          const saved = JSON.parse(window.localStorage.getItem(key));
          if (saved?.marks) o.readMarks = saved.marks;
          if (typeof saved?.at === 'string') o.section = Math.max(0, list.findIndex((s) => s.id === saved.at));
        } catch { /* session only */ }
      }
      const history = choices(o);
      const stamp = (s) => window.DocModel.version(JSON.stringify(outcome(s) && history.length
        ? [s.text, src[s.index]?.text, history] : [s.text, src[s.index]?.text]));
      const read = (s) => !s.pending && o.readMarks[s.id] === stamp(s);
      o.reviewed = list.filter(read).map((s) => {
        o.readTexts?.set(s.id, s.text);
        return s.id;
      });
      const complete = list.length > 0 && o.reviewed.length === list.length;
      if (restoring) o.finishedReading = complete;
      if (list.some((s) => s.pending)) o.finishedReading = false;
      return { list, read, stamp, complete, at: sectionAt(o, list) };
    }

    function remember(o, at) {
      try { window.localStorage.setItem(o.readKey, JSON.stringify({ marks: o.readMarks, at })); } catch { /* session only */ }
    }

    // The draft can already be read between writing and the approval gate.
    function reviewing(o) {
      if (!DocsPrimary.MANUAL_REVIEW || !o.runId || o.gate) return false;
      const last = o.events?.findLast((e) => ['step.started', 'step.finished', 'step.failed', 'workflow.finished', 'approval.resolved'].includes(e.type));
      return last?.step_id === 'review' || (last?.step_id === 'draft' && last.type === 'step.finished' && !last.error);
    }

    // Reading progress is optional and independent of signing. Older
    // templates keep their inline questions and their original approval rules.
    function tracksReading(o) {
      if (!o?.data?.source?.markdown || !['intent', 'spec', 'plan'].includes(o.doc)
        || o.interview || o.original || DocsPrimary.isAccepted(o) || legacySpec(o)) return false;
      if (o.runId && !o.gate?.edit && !DocsPrimary.signoffGate(o.gate) && !reviewing(o)) return false;
      const sections = DocsSections.split(o.data.source.markdown);
      if (o.doc === 'plan' && (!sections.some((s) => s.id === 'order-of-work') || !sections.some((s) => s.id === 'proof'))) return false;
      const list = sectionsOf(o);
      // Fall back to the inline question cards when a legacy layout or a
      // mismatched translation prevents the guided reader from placing them.
      return !!list.length && (!pending(o).length || list.some((s) => s.pending));
    }

    const planPage = (o, primary) => o.doc === 'plan' && !o.original && !o.interview
      && (o.signoffFiled || o.creatingIssues || primary?.action === 'issues');
    const face = (state) => '<span class="docs-writer-face" aria-hidden="true">' + (window.Robots?.svg('writer', state, { visor: true }) || '') + '</span>'; // i18n-ignore
    const action = (id, label, primary = false) => '<button type="button" class="btn ' + (primary ? 'docs-read-forward' : 'ghost') + '" data-docs-read="' + id + '">' + label + '</button>'; // i18n-ignore
    const approving = (p) => ['accept', 'accept_without_run'].includes(p?.action);

    function reviewList(o) {
      if (!DocsPrimary.MANUAL_REVIEW) return [];
      return (ctx.reviewEntries?.(o) || []).filter((e) => e.kind === 'note');
    }

    function reviewDetails(o, hasScore) {
      const stale = !!$('#docs-verdict [data-testid="docs-review-stale"]');
      const details = '<details class="docs-review-details"><summary>' + esc(t('docs.review_details')) + '</summary>' // i18n-ignore
        + (hasScore ? '<p>' + esc(t('docs.review_score', { score: window.I18n.formatNumber(o.score) })) + (stale ? ' · ' + esc(t('docs.review_before_changes')) : '') + '</p>' : '') // i18n-ignore
        + (o.summary && !stale ? '<p>' + esc(o.summary) + '</p>' : '') // i18n-ignore
        + (o.checks?.length ? DocsPanels.review({ checks: o.checks }) : '')
        + (stale && o.gate?.edit && !DocsPrimary.isBusy(o) ? '<button type="button" class="link-btn" data-docs-gate="review_again">' + esc(t('docs.review_again')) + '</button>' : '') + '</details>'; // i18n-ignore
      return details;
    }

    function reviewSection(o, item, state) {
      const source = DocsSections.split(o.data.source.markdown);
      if (item.place.id === window.DocsReview.GENERAL) return null;
      return state.list.find((s) => !s.pending && source[s.index]?.id === item.place.id);
    }

    function reviewDocument(o, item, section) {
      const review = window.DocsReview;
      const body = (text) => text.replace(/^#{1,6} .*\n?/, '').trim();
      if (!section) return { html: item.passage ? esc(item.passage) : esc(item.note.text) };
      const text = body(section.text);
      const commit = item.note.commit;
      if (commit && section) {
        loadDiff(o, item.note);
        const diff = o.diffs[commit];
        const md = o.lang === 'pt' ? diff?.translation : diff;
        const find = (source) => DocsSections.split(source || '').find((part) => part.id === section.id);
        const old = find(md?.before);
        const latest = find(md?.after);
        // Never let a historical snapshot acknowledge a newer version of the document.
        if (old && latest?.text === section.text && old.text !== latest.text) {
          const mode = o.reviewMode?.commit === commit ? o.reviewMode.value : 'after';
          return { html: review.comparisonHtml(body(old.text), text, mode, DocsDiff), mode };
        }
        if (diff?.loading) return { html: '<span class="spinner" role="status" aria-label="' + esc(t('docs.read_saving')) + '"></span>' }; // i18n-ignore
      }
      const hint = commit ? '<p class="muted small">' + esc(t('docs.review_no_diff')) + '</p>' : ''; // i18n-ignore
      return { html: hint + review.passageHtml(text, item.passage, DocsDiff) };
    }

    function reviewQuestion(o, item, entries, back, state) {
      const n = item.note;
      const review = window.DocsReview;
      const section = reviewSection(o, item, state);
      const doc = reviewDocument(o, item, section);
      const prev = entries[item.index - 1];
      const next = entries[item.index + 1];
      const position = t('docs.review_position', { num: item.index + 1, total: entries.length });
      const arrow = (e, label, icon) => '<button type="button" class="btn ghost sm" aria-label="' + esc(t(label)) + '" ' // i18n-ignore
        + (e ? 'data-docs-read="point-' + e.index + '"' : 'disabled aria-describedby="docs-review-position" title="' + esc(position) + '"') + '>' + icon + '</button>'; // i18n-ignore
      const confirm = doc.mode && !state.read(section) && !(outcome(section) && choices(o).length);
      const proposal = item.state === 'open' ? review.composeHtml(n, DocsPrimary.isBusy(o), !!o.runId && !!o.gate)
        : reviewResult(item, entries, back, confirm, doc.mode);
      return '<div class="docs-review-context fit-box"><div><div class="docs-review-toolbar"><span>' // i18n-ignore
        + '<span id="docs-review-position">' + esc(position) + '</span>' + ' · ' + esc(t(review.noteLabel(item))) + '</span>' // i18n-ignore
        + arrow(prev, 'docs.review_previous_point', '‹') + arrow(next, 'docs.review_next_point', '›') + '</div>'
        + '<h2>' + esc(item.place.title) + '</h2><div class="docs-review-document">' + doc.html + '</div></div>' // i18n-ignore
        + '<aside class="docs-review-bubble"><b>' + face('idle') + esc(t('docs.review_writer_label')) + '</b>' // i18n-ignore
        + (n.error ? '<p class="error">' + esc(n.error) + '</p>' : '') + proposal + '</aside></div>'; // i18n-ignore
    }

    function reviewResult(item, entries, back, confirm, mode) {
      const n = item.note;
      const done = item.state === 'done';
      const result = done ? (n.answer === 'left' ? 'docs.note_left_as_is' : 'docs.answer_applied') : item.state === 'editing' ? 'docs.answer_editing' : 'docs.review_sending';
      const icon = item.state === 'pending' ? '<span class="spinner" aria-hidden="true"></span>' : done ? '✓ ' : ''; // i18n-ignore
      const edited = n.reviewRequest && n.reviewRequest !== n.text ? ' <small class="muted">' + esc(t('docs.review_edited')) + '</small>' : ''; // i18n-ignore
      const status = '<p role="status" data-review-state="' + esc(item.state) + '">' + icon + esc(t(result)) + edited + '</p>' // i18n-ignore
        + '<p>' + esc(n.reviewRequest || n.text) + '</p>'; // i18n-ignore
      if (!done) return status;
      const next = entries.find((e) => e.index > item.index && e.state === 'open') || entries.find((e) => e.state === 'open');
      const go = next ? action('point-' + next.index, esc(t('docs.review_next_point')) + ' →', true) : back;
      const why = mode === 'before' ? esc(t('docs.review_check_after')) : '';
      const check = '<button class="btn primary" type="button" data-docs-read="review-check"' + (why ? ' disabled aria-describedby="docs-review-check-hint" title="' + why + '"' : '') + '>' + esc(t('docs.review_checked')) + ' ✓</button>'; // i18n-ignore
      const read = n.commit && !mode && item.place.id !== window.DocsReview.GENERAL ? action('read-change', esc(t('docs.review_read_change')), true) : go;
      return status + '<div class="docs-review-buttons"><button type="button" class="btn ghost" data-docs-answer-undo="note:' + item.index + '">' // i18n-ignore
        + esc(t('docs.change_undo')) + '</button>' + (confirm ? check : read) + '</div>' // i18n-ignore
        + (confirm && why ? '<p class="muted small" id="docs-review-check-hint">' + why + '</p>' : ''); // i18n-ignore
    }

    function readingNext(o, { list, at, read, complete }, ready, enabled) {
      const next = complete ? (!ready && enabled ? action('finish', esc(t('docs.read_go_final')), true) : '')
        : action('mark', esc(t(read(list[at]) ? 'docs.read_pending' : o.reviewed.length === list.length - 1 ? 'docs.read_last' : 'docs.read_next')) + (o.reviewed.length === list.length - 1 && !read(list[at]) ? ' ✓' : ' →'), true);
      return next;
    }

    function selectedReview(o, entries, open) {
      return entries.find((e) => e.note === o.reviewPoint) || open.find((e) => e.note.severity === 'major') || open[0] || entries.find((e) => e.state !== 'done');
    }

    function renderReviewStep(o, primary, state, editor) {
      const side = editor.querySelector('.docs-review-slot');
      const page = $('#docs-review-step');
      if (!side || !page) return;
      const entries = reviewList(o);
      const failed = primary?.action === 'review_again';
      const waiting = !failed && reviewing(o);
      const open = entries.filter((e) => e.state === 'open');
      const active = selectedReview(o, entries, open);
      const hasScore = Number.isFinite(o.score);
      const required = open.filter((e) => e.note.severity === 'major').length;
      const status = waiting ? t('docs.run_moment_reviewing') : failed ? t('docs.review_again')
        : open.length ? window.DocsReview.reviewCounts(required, open.length - required)
        : entries.some((e) => e.state !== 'done') ? t('docs.read_saving')
        : entries.length || hasScore ? t('docs.notes_open_none') : t('docs.review_unavailable');
      const clock = waiting && $('#docs-run-band [data-testid="docs-run-elapsed"]');
      const header = '<button type="button" data-docs-read="notes" class="docs-review-status"><b>' + esc(t('docs.read_review')) + '</b><span>' + esc(status) // i18n-ignore
        + (clock ? ' · <span data-testid="docs-run-elapsed">' + esc(clock.textContent) + '</span>' : '') + '</span></button>'; // i18n-ignore
      const linked = new Set();
      const src = DocsSections.split(o.data.source.markdown);
      const link = (e, grouped) => window.DocsReview.noteLink(e, !!o.showNotes && active === e, grouped, entries.length);
      editor.querySelectorAll('.docs-section-item').forEach((button, i) => {
        const box = button.parentElement?.querySelector?.('.docs-review-links');
        if (!box) return;
        const matches = waiting ? [] : entries.filter((e) => e.place.id !== window.DocsReview.GENERAL && !state.list[i]?.pending && e.place.id === src[state.list[i]?.index]?.id);
        const html = matches.map((e) => { linked.add(e); return link(e, true); }).join('');
        if (box.drawn !== html) { box.drawn = html; box.innerHTML = html; }
      });
      const rows = waiting ? '' : entries.filter((e) => !linked.has(e)).map((e) => link(e, false)).join('');
      if (side.drawn !== header + rows) { side.drawn = header + rows; side.innerHTML = side.drawn; }
      editor.classList.toggle('docs-in-review', !!o.showNotes);
      page.hidden = !o.showNotes;
      if (!o.showNotes) return;
      editor.querySelectorAll('.docs-section-item[aria-current]').forEach((item) => item.removeAttribute('aria-current'));
      const item = waiting ? null : active;
      o.reviewPoint = item?.note;
      const back = state.complete ? action('finish', esc(t('docs.read_go_final'))) : action('revisit', esc(t('docs.read_again')));
      let html = '<h2>' + esc(status) + '</h2><p>' + (waiting ? esc(t('docs.review_locked')) : '') + '</p>' + back; // i18n-ignore
      if (item) {
        html = reviewQuestion(o, item, entries, back, state);
      }
      if (!waiting && (hasScore || o.checks?.length)) html += reviewDetails(o, hasScore);
      syncReviewPage(o, page, html, item);
    }

    function syncReviewPage(o, page, html, item) {
      if (page.drawn !== html || page.note !== item?.note) {
        page.drawn = html;
        page.note = item?.note;
        page.innerHTML = html;
        const field = page.querySelector?.('#docs-review-request');
        if (field && item) {
          field.value = item.note.reviewDraft ?? item.note.text;
          const button = page.querySelector('[data-docs-read="review-send"]');
          const hint = page.querySelector('#docs-review-send-hint');
          const lockedReason = button.title;
          const syncSend = () => {
            const reason = lockedReason || (!field.value.trim() ? t('docs.review_empty_request') : '');
            button.disabled = !!reason;
            hint.hidden = !reason;
            hint.textContent = reason;
            if (reason) {
              button.title = reason;
              button.setAttribute('aria-describedby', hint.id);
            } else {
              button.removeAttribute('title');
              button.removeAttribute('aria-describedby');
            }
          };
          field.oninput = () => {
            ctx.saveReviewDraft(o, item.note, field.value);
            syncSend();
          };
          syncSend();
        }
      }
    }

    function reviewClick(o, id) {
      const entries = reviewList(o);
      const current = entries.find((e) => e.note === o.reviewPoint);
      if (id === 'read-change' && current) return chooseSection(current.place.id);
      if (id.startsWith('version-')) {
        const value = id.slice(8);
        if (!current?.note.commit || !['before', 'after', 'compare'].includes(value)) return;
        o.reviewMode = { value, commit: current.note.commit };
        ctx.renderReview();
        return $('#docs-review-step [aria-pressed="true"]')?.focus({ preventScroll: true });
      }
      if (id === 'review-check' && current?.note.commit) {
        const state = receipts(o);
        const section = reviewSection(o, current, state);
        const { mode } = reviewDocument(o, current, section);
        if (!section || !mode || mode === 'before' || (outcome(section) && choices(o).length)) return;
        o.readMarks[section.id] = state.stamp(section);
        o.readTexts?.set(section.id, section.text);
        remember(o, section.id);
        return ctx.renderReview();
      }
      if (id === 'review-keep' || id === 'review-send') {
        if (current?.state !== 'open') return;
        if (id === 'review-keep') return ctx.onReviewNote('dismiss', current.index);
        const request = $('#docs-review-request')?.value.trim();
        if (!request || !o.runId || !o.gate || DocsPrimary.isBusy(o)) return;
        current.note.reviewRequest = request;
        return ctx.onReviewNote('apply', current.index);
      }
      const fromList = document.activeElement?.classList?.contains('docs-review-point');
      o.reviewPoint = id === 'notes' ? null : entries.find((e) => e.index === Number(id.slice(6)))?.note;
      o.reviewMode = null;
      o.finishedReading = false;
      o.showNotes = true;
      o.showChanges = false;
      setDrawer(false);
      $('#docs-section-pane').scrollTop = 0;
      ctx.renderReview();
      if (fromList) $('#docs-section-items .docs-review-point[aria-current="true"]')?.focus({ preventScroll: true });
    }

    // Use the same page for the preview, progress and recorded result. Creating
    // issues and placing them on the Roadmap remain two explicit actions.
    function showSignedPlan(o, primary, editor, finish) {
      const list = sectionsOf(o);
      const at = sectionAt(o, list);
      const next = list[at + 1];
      const available = o.signoffFiled || o.creatingIssues || (o.signoffAccept && !primary.disabled);
      o.showPlanIssues ??= !o.stepChosen;
      const issues = o.showPlanIssues;
      if ($('#docs-editor-head').dataset.currentStep !== (issues ? 'roadmap' : 'plan')) ctx.renderHead();
      editor.classList.add('docs-read-accept');
      editor.classList.toggle('docs-read-complete', issues);
      finish.hidden = !issues;
      const title = o.signoffFiled || o.creatingIssues ? '' : '<h2>' + esc(t('docs.signoff_title')) + '</h2>'; // i18n-ignore
      const preview = issues && available ? ctx.planPreview(o) : '';
      finish.innerHTML = issues ? title + (preview || '<p role="status" class="row"><span class="spinner" aria-hidden="true"></span>' + esc(t('docs.plan_preview_wait')) + '</p>') // i18n-ignore
        + action('revisit', esc(t('docs.read_again'))) : '';
      $('#docs-intent-decisions').hidden = true;
      $('#docs-review-step').hidden = true;
      const head = $('#docs-section-items .docs-kicker');
      if (head) head.innerHTML = '<b>' + esc(t('docs.plan_complete')) + '</b>'; // i18n-ignore
      editor.querySelectorAll('.docs-section-item').forEach((item, i) => {
        item.setAttribute('aria-current', String(!issues && i === at));
        item.classList.add('docs-read-checked');
        const dot = item.querySelector('.docs-section-dot');
        if (dot) dot.textContent = '✓';
      });
      $('#docs-section-nav').innerHTML = (next ? action('next-section', esc(t('docs.next_section')) + ' →', true)
        : '<button type="button" class="btn" data-docs-back>' + esc(t('docs.back_to_the_list')) + '</button>') // i18n-ignore
        + (available ? action('plan-issues', esc(t('docs.plan_to_roadmap'))) : '');
    }

    // A completed review has no separate landing page. Individual answers stay accessible for undo.
    function leaveEmptyReview(o, primary, state) {
      if (!o.showNotes || reviewing(o) || primary?.action === 'review_again') return false;
      const entries = reviewList(o);
      if (entries.some((e) => e.state !== 'done' || e.note === o.reviewPoint)) return false;
      if (!entries.length && !Number.isFinite(o.score) && !o.checks?.length) return false;
      o.showNotes = false;
      o.finishedReading = state.complete;
      const unread = state.list.find((s) => !state.read(s));
      if (unread) { chooseSection(unread.id); return true; }
      $('#docs-section-pane').scrollTop = 0;
      return false;
    }

    function inlineActions(o, primary) {
      return (reviewing(o) && primary?.action !== 'review_again') || (approving(primary) && !primary.disabled && !primary.warn)
        || (pending(o).length > 0 && (approving(primary) || primary?.action === 'apply_recommended'));
    }

    function showReviewPanel(o, primary) {
      if (o.tab !== 'edit' || o.source || o.original || o.interview || planPage(o, primary)) return false;
      return !$('#docs-notes').classList.contains('hidden') || !$('#docs-verdict').classList.contains('hidden');
    }

    function syncReading(o, primary) {
      const editor = $('#docs-editor');
      const active = tracksReading(o);
      const reading = o.tab === 'edit' && !o.source;
      const on = active && reading;
      const finish = $('#docs-read-finish');
      if (!finish) return;
      if (o.tracking !== active) renderSections();
      editor.classList.toggle('docs-tracking', on);
      $('#docs-writer-toggle').hidden = on || !!o.interview || o.original || !ctx.canAsk(o);
      if (!on) {
        editor.classList.remove('docs-in-review', 'docs-read-accept', 'docs-reading-review', 'docs-question-active', 'docs-review-actions', 'docs-read-complete');
        $('#docs-review-step').hidden = true;
        $('#docs-intent-decisions').hidden = true;
        $('#docs-reading-tools').innerHTML = '';
        $('#docs-reading-tools').drawn = null;
        finish.hidden = true;
        finish.innerHTML = '';
      }
      editor.classList.toggle('docs-review-visible', !on && showReviewPanel(o, primary));
      editor.classList.toggle('docs-compare-visible', !on || !!o.showChanges);
      if (reading && planPage(o, primary)) return showSignedPlan(o, primary, editor, finish);
      const state = active ? receipts(o) : null;
      if (DocsPrimary.MANUAL_REVIEW && on && leaveEmptyReview(o, primary, state)) return;
      const ready = on && !pending(o).length && o.finishedReading && !o.showNotes;
      finish.hidden = !ready;
      editor.classList.toggle('docs-read-complete', !!ready);
      if (active && approving(primary)) {
        const button = $('#docs-next-step');
        if (button) button.hidden = true;
      }
      if (!on) return;
      editor.classList.toggle('docs-reading-review', reviewing(o));
      editor.classList.toggle('docs-read-accept', inlineActions(o, primary));
      drawNavigation(o, primary, state, editor, ready, finish);
    }

    function renderDecisions(o, here, editor) {
      const block = $('#docs-intent-decisions');
      editor.classList.toggle('docs-question-active', !!here?.pending);
      if (!block || !here) return;
      const html = decisionHtml(o, here, choices(o));
      if (block.drawn !== html) {
        block.innerHTML = html;
        block.drawn = html;
      }
      block.oninput = (event) => {
        if (!event.target.matches('[data-docs-free-answer]') || !o.pendingPick) return;
        o.pendingPick.text = event.target.value;
        const send = block.querySelector('[data-docs-save-pick]');
        send.disabled = !o.pendingPick.text.trim();
        if (!send.disabled) {
          block.querySelector('#docs-answer-required').hidden = true;
          send.removeAttribute('aria-describedby');
        }
        send.title = send.disabled ? t('docs.decision_write_answer') : '';
      };
      block.hidden = !html;
    }

    function renderFinalLink(editor, enabled, ready) {
      const slot = editor.querySelector?.('.docs-final-slot');
      if (!slot) return;
      slot.hidden = !enabled;
      if (enabled && !slot.firstChild) slot.innerHTML = '<button type="button" data-docs-read="finish" class="docs-final-link"><span aria-hidden="true">→</span>' + esc(t('docs.read_final')) + '</button>'; // i18n-ignore
      slot.firstElementChild?.setAttribute('aria-current', String(ready));
      if (ready) slot.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }

    function drawFinish(o, primary, finish, approve, notes, r) {
      const canApprove = approving(primary) && !primary.disabled && !reviewing(o);
      const needsReview = primary?.action === 'apply_recommended' && notes;
      const message = !DocsPrimary.MANUAL_REVIEW ? (canApprove ? finalMessage(o) : primary?.why || primary?.status || t('docs.primary_wait_request'))
        : reviewing(o) && primary?.action !== 'review_again' ? t('docs.review_locked') : canApprove ? [finalMessage(o), window.DocsReview.reviewCounts(0, r.optional)].filter(Boolean).join(' ')
        : needsReview ? window.DocsReview.reviewCounts(r.majors.length, r.optional) + '. ' + t('docs.read_review_needed')
        : primary?.why || primary?.status || t('docs.read_review_wait');
      const proceed = canApprove ? approve : needsReview ? action('notes', esc(t('docs.read_review')), true) : '';
      const title = canApprove ? t('docs.sign_ready') : t('docs.read_final');
      finish.innerHTML = face(canApprove ? 'done' : 'thinking') + '<h2 tabindex="-1">' + esc(title) + '</h2><p>' // i18n-ignore
        + esc(message) + '</p>' + proceed // i18n-ignore
        + action('revisit', '← ' + esc(t('docs.read_again')));
    }

    function markSection(item, section, done, adjusting, i, o) {
      const dot = item.querySelector('.docs-section-dot');
      const changed = !done && !section.pending && !!o.readMarks[section.id];
      const status = adjusting ? t('docs.section_adjusting') : changed ? t('docs.section_reread') : '';
      item.classList.toggle('docs-read-checked', done && !status);
      item.classList.toggle('docs-read-changed', !!status);
      const name = item.querySelector('.docs-section-name');
      if (name) name.dataset.update = status;
      dot.textContent = adjusting ? '…' : changed ? '!' : section.decisionId ? '•' : done ? '✓' : String(i + 1);
      item.setAttribute('aria-label', status ? item.title + ' · ' + status : (done ? '✓ ' : '') + item.title);
    }

    function rereadPreview(o, section, state) {
      if (!section || section.pending || !o.readMarks[section.id] || state.read(section)) return '';
      let before = o.readTexts?.get(section.id);
      if (!before) {
        // On reopen the mark survives but the text does not. Try the latest change
        // and the review commit for this section. Only a matching stamp is trusted.
        const changes = ctx.liveChanges(o);
        const sourceId = DocsSections.split(o.data?.source?.markdown || '')[section.index]?.id;
        const note = reviewList(o).find((e) => e.place.id === sourceId && e.note.commit);
        const related = note && changes.find((c) => c.commit === note.note.commit);
        if (related) loadDiff(o, related);
        if (changes.at(-1)?.commit) loadDiff(o, changes.at(-1));
        for (const diff of Object.values(o.diffs || {})) {
          if (!diff?.before) continue;
          const shown = o.lang === 'pt' ? diff.translation?.before : diff.before;
          if (!shown) continue;
          const old = DocsSections.split(shown).find((part) => part.id === section.id);
          const source = old && DocsSections.split(diff.before)[old.index];
          if (source && window.DocModel.version(JSON.stringify([old.text, source.text])) === o.readMarks[section.id]) {
            before = old.text;
            break;
          }
        }
      }
      if (!before || before === section.text) return '';
      const parts = DocsDiff.textDiff(before, section.text);
      const side = (key, label) => '<div class="docs-change-side ' + key + '"><b class="docs-change-side-label">' + esc(t(label)) // i18n-ignore
        + '</b><p class="docs-change-text">' + parts[key].map((p) => p.changed ? '<mark>' + esc(p.text) + '</mark>' : esc(p.text)).join('') + '</p></div>'; // i18n-ignore
      return '<details class="docs-reread"><summary>' + esc(t('docs.review_since_read')) + '</summary><div class="docs-review-pair">' // i18n-ignore
        + side('before', 'docs.change_before') + side('after', 'docs.change_after') + '</div></details>';
    }

    function drawNavigation(o, primary, state, editor, ready, finish) {
      const { list, at, read, complete } = state;
      const open = pending(o).length > 0;
      renderDecisions(o, list[at], editor);
      const src = DocsSections.split(o.data?.source?.markdown || '');
      const adjusting = new Set(reviewList(o).filter((e) => e.state === 'pending').map((e) => e.place.id));
      const stage = ctx.stage(o.doc);
      // #834 the sections the list numbers: the Intent's pending questions are one, a Spec's or Plan's question row is not
      const count = t('docs.read_count', { n: o.reviewed.length, total: list.filter((s) => !s.decisionId).length });
      const head = $('#docs-section-items .docs-kicker');
      if (head) head.innerHTML = '<b>' + esc(ctx.kicker(o)) + '</b><span>' + esc(count) + '</span>'; // i18n-ignore
      editor.querySelectorAll('.docs-section-item').forEach((item, i) => {
        const dot = item.querySelector('.docs-section-dot');
        if (!dot || !list[i]) return;
        const done = read(list[i]);
        if (ready) item.removeAttribute('aria-current');
        else if (i === at) item.setAttribute('aria-current', 'true');
        if (!o.showNotes && !ready && i === at && item.closest?.('.docs-section-list')?.scrollHeight > 122) item.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        markSection(item, list[i], done, adjusting.has(src[list[i].index]?.id), i, o);
      });
      const r = DocsPrimary.toResolve(o);
      if (DocsPrimary.MANUAL_REVIEW) renderReviewStep(o, primary, state, editor);
      const tools = $('#docs-reading-tools');
      const notes = !$('#docs-notes').classList.contains('hidden') || !$('#docs-verdict').classList.contains('hidden');
      editor.classList.toggle('docs-review-actions', primary?.action === 'apply_recommended');
      const comparison = !o.showNotes && !ready ? rereadPreview(o, list[at], state) : '';
      const markup = $('#docs-change-box').firstElementChild ? action('compare', esc(t('docs.read_compare'))) : comparison;
      if (tools.drawn !== markup || tools.section !== list[at].id) {
        tools.drawn = markup;
        tools.section = list[at].id;
        tools.innerHTML = markup;
      }
      const nav = $('#docs-section-nav');
      const approve = action('approve', esc(o.doc === 'plan' ? t('docs.plan_sign') : t('docs.read_approve', { stage })), true);
      const enabled = open || approving(primary);
      renderFinalLink(editor, enabled, ready);
      const next = readingNext(o, state, ready, enabled);
      const hint = (read(list[at]) ? '' : t('docs.read_optional') + ' ') + t('docs.read_prompt');
      nav.innerHTML = list[at].pending && !complete ? '' : next
        + action('writer', face('idle') + esc(t('docs.read_change')))
        + '<p class="muted small">' + esc(hint) + '</p>'; // i18n-ignore
      if (!ready) finish.innerHTML = '';
      if (ready) {
        drawFinish(o, primary, finish, approve, notes, r);
      }
    }

    function readingClick(o, id) {
      if (planPage(o, DocsPrimary.primaryAction(o, docs.items))) {
        const list = sectionsOf(o);
        const next = list[sectionAt(o, list) + 1];
        if (id === 'next-section' && next) return chooseSection(next.id);
        o.showPlanIssues = id === 'plan-issues';
        return ctx.renderReview();
      }
      if (!tracksReading(o)) return;
      const { list, at, read, stamp } = receipts(o);
      if (id === 'writer') {
        if (list[at]?.pending) { o.selection = null; ctx.renderChip(); }
        o.showNotes = false;
        $('#docs-editor').classList.remove('docs-review-visible');
        setDrawer(true);
        $('#docs-chat textarea')?.focus({ preventScroll: true });
        return;
      }
      if (id === 'read-change' || id === 'notes' || id.startsWith('point-') || id.startsWith('version-') || id.startsWith('review-')) return DocsPrimary.MANUAL_REVIEW && reviewClick(o, id);
      if (id === 'compare') o.showChanges = !o.showChanges;
      if ((id === 'finish' || (id === 'mark' && list[at]?.pending)) && pending(o).length) {
        return showPendingAnswer(o);
      }
      if (id === 'revisit') { o.finishedReading = false; o.showNotes = false; }
      if (id === 'finish') {
        o.finishedReading = true;
        o.showNotes = false;
        setDrawer(false);
      }
      if (id === 'mark') {
        if (o.turning) return;
        o.readMarks[list[at].id] = stamp(list[at]);
        o.readTexts?.set(list[at].id, list[at].text);
        const next = [...list.slice(at + 1), ...list.slice(0, at)].find((s) => !read(s));
        remember(o, next?.id || list[at].id);
        o.turning = true;
        ctx.renderReview();
        const dot = $('#docs-section-items [aria-current="true"] .docs-section-dot');
        const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        if (!reduce) dot?.animate?.([{ transform: 'scale(.85)' }, { transform: 'scale(1.25)' }, { transform: 'scale(1)' }], 270);
        setTimeout(() => {
          o.turning = false;
          if (docs.open !== o || o.section !== at || o.showNotes || !tracksReading(o)) return;
          if (next) return chooseSection(next.id);
          o.finishedReading = receipts(o).complete;
          if (o.finishedReading) { o.showNotes = false; setDrawer(false); }
          ctx.renderReview();
          $('#docs-read-finish:not([hidden]) h2')?.focus({ preventScroll: true });
        }, reduce ? 0 : 300);
        return;
      }
      ctx.renderReview();
    }

    function renderSections() {
      const o = docs.open;
      const box = $('#docs-section-items');
      if (!o || !box) return;
      const list = sectionsOf(o);
      const i = sectionAt(o, list);
      // #327 'decisions' only for the sections with OPEN decisions (the source's, matched by index in PT)
      const md = o.data?.source?.markdown || '';
      const open = window.DocsDecisions ? DocsDecisions.openBySection(md) : null;
      const src = open ? DocsSections.split(md) : [];
      const marked = open ? list.map((s) => ({ ...s, decisions: open[src[s.index]?.id] || 0 })) : list;
      const states = DocsSections.states(marked, { changes: changeRanges(o), reviewed: o.reviewed });
      const pending = ctx.pendingBySection?.(o) || {}; // #326 the changes each section still has to review
      const notes = ctx.notesBySection?.(o, list) || {}; // #329 the review's open notes pinned to each section
      // #374 frame C2: the open decisions' rows and the "Decided · N" group under their section (matched by index in PT);
      // none over the Markdown source
      o.tracking = tracksReading(o);
      const decisions = open && !o.source && !o.tracking ? decisionsAt(md, src, list, o.answers || {}) : {};
      box.innerHTML = `<p class="docs-kicker">${esc(ctx.kicker(o))}</p>${DocsPanels.sectionList({ sections: list, states, current: i, guided: o.tracking && o.tab === 'edit' && !o.source, pending, notes, decisions, questions: open ? questionsOf(o, md) : {} })}`; // i18n-ignore
      const nav = $('#docs-section-nav');
      if (nav) nav.innerHTML = i < 0 || o.source ? '' : DocsPanels.sectionNav({ prev: list[i - 1] || null, next: list[i + 1] || null });
    }

    // a section chosen in the list or with a previous / next link: shown in the pane (the Markdown source left);
    // #327 an id of the other language's text (the source's or the translation's) picks the section of its index
    function chooseSection(id) {
      const o = docs.open;
      const other = (o.lang === 'pt' ? o.data?.source?.markdown : o.data?.translation?.markdown) || '';
      let at = sectionsOf(o).findIndex((s) => s.id === id);
      if (at < 0 && other) {
        const index = DocsSections.split(other).findIndex((s) => s.id === id);
        at = sectionsOf(o).findIndex((s) => s.index === index);
      }
      if (at < 0) return;
      o.showNotes = false;
      if (o.showPlanIssues) o.showPlanIssues = false;
      $('#docs-section-pane').scrollTop = 0;
      if ($('#docs-editor-error')?.textContent === answerFirst(o)) ctx.editorError('');
      if (tracksReading(o)) {
        if (at !== o.section && !o.editing) o.selection = null;
        o.showChanges = false;
        o.showNotes = false;
        o.finishedReading = false;
        remember(o, sectionsOf(o)[at]?.id);
      }
      o.section = at;
      o.source = false;
      ctx.renderToolbar();
      renderSections();
      ctx.renderReader();
      ctx.renderReview?.();
    }

    // the writer's drawer at the bottom; its button opens it (#328 the × of the drawer's header closes it)
    const drawerOpen = () => $('#docs-writer-drawer')?.hidden === false;
    function setDrawer(open) {
      const d = $('#docs-writer-drawer');
      if (!d) return;
      d.hidden = !open;
      d.toggleAttribute('hidden', !open);
      const b = $('#docs-writer-toggle');
      if (b) {
        b.setAttribute('aria-expanded', String(open));
        b.textContent = t('docs.writer_open');
      }
      if (open) docs.chat?.refresh?.();
    }

    return { changeRanges, chooseSection, drawerOpen, loadDiff, renderSections, sectionAt, markdownAt, sectionsOf, setDrawer, tracksReading, receipts, syncReading, readingClick, clearPassage, confirmReading, onReaderSelect, sectionSelection };
  }

  window.DocsSectionView = { create };
})();
