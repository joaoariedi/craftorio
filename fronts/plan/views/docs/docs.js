/* global api */
// Documents (#829). The list (DocsList, DocModel.itemState) opens a document in
// the four-step reader (DocsSectionView). A new item starts write-doc.yaml, as
// do Discovery and Backlog cards (writeDocForCard). The optional interview
// (DocsInterview) and the writer's progress (DocsRun) precede the edit gate.
// Open the finished source and translation together. The document is read in
// a sandboxed iframe (DocsPage). A passage selection or a section can be sent
// to the writer through DocsRequests, with one commit per change. Product
// questions (DocsDecisions) require an explicit answer before signing.
// Manual review remains dormant behind DocsPrimary.MANUAL_REVIEW. Requests
// still have their own comparisons and undo (DocsChanges, DocsDiff).
// Signing commits the front matter (docs:accept) before answering the gate.
// A plan's last page owns its issue preview, creation and result (DocsSignoff).
// DocsLanguage controls the read-only original. Remote updates, publishing
// and conflicts use docs:sync and DocsConflict. Maintain has no writer.
// Registers itself with registerView (view-registry.js); uses app.js globals ($, esc, state, api,
// errMsg, openModal, closeModal, showToast, showView, confirmDialog), markdownHtml (artifact-render.js),
// DocModel (packages/shared/doc-model.js), CurrentProject and AgentChat.
(() => {
  const FILE = 'write-doc.yaml';
  const slugOf = (title) => window.DocModel.itemName(title); // read when called: the module may load later
  const { SDLC, acceptedStatus, docFile, fileName, itemFolder, statusBadge, statusLabel, stepOfDoc } = window.DocsList;

  // open: the document in the editor { item, doc, data (docs:read), runId, base (the commit the
  // run started from, docs:changes'), gate (the run's waiting approval.requested), changes,
  // unreviewed, notes and checks (the reviewer's), messages, selection, requesting (a request in
  // flight), sending (docs-requests.js at work), tab (edit | diff | preview), lang (en | pt), source (the markdown shown),
  // queue (the requests waiting), pendingNotes (the notes on their way to the writer), editing (a note reworded), changeOpen,
  // #325 section (the chosen section's index), reviewed (the section ids marked reviewed: local read receipts), #327 answers, drafts, answeredQuestions (docs-decisions.js), #328 drawer, queueEditing (docs-writer.js), events, pastRuns (docs-run.js) }
  // #650 view: the list's tab (items | intents), intents: docs:intents' rows; #182 sort: the Items' order (oldest | date)
  // #319 filter: the cards' filter group (all | you | running | done | stopped)
  // #652 news: what the remote brought last (docs:sync's or an act's `arrived`); timer: the sync every few minutes
  const docs = { projectId: null, items: [], intents: [], view: 'items', query: '', kind: '', sort: 'date', filter: 'all', seq: 0, open: null, chat: null, busy: false, early: [], news: [], timer: null };
  const projectFolder = () => (state.projects || []).find((p) => p.id === docs.projectId)?.folder || null;
  const projectRepo = () => (state.projects || []).find((p) => p.id === docs.projectId)?.repo || null; // #376 the sign-off's rows
  const listError = (msg) => { $('#docs-list-error').textContent = msg || ''; };
  const editorError = (msg) => { const p = $('#docs-editor-error'); if (p) p.textContent = msg || ''; };
  // #671 the header's project, also before the app's start has listed the projects
  const currentProjectId = async () => (await (window.CurrentProject?.resolve?.() ?? window.CurrentProject?.get?.())) || null;

  // #652 the remote: brought first, what arrived, Not published, the timer (docs-remote.js, DocsRemote)
  const { click: remoteClick, notPushed, published, renderRemote, startTimer, sync } = window.DocsRemote.create({ docs, reload: () => reload(), refresh: () => refresh() });

  // ---- the list ---------------------------------------------------------------------------------
  async function refresh() {
    const seq = ++docs.seq;
    docs.projectId = await currentProjectId();
    let [items, intents, location, error] = [[], [], null, '']; // #308 location: docs:location's answer
    if (docs.projectId) {
      await sync(); // #652 the remote's newest first
      try {
        [items, intents, location] = await Promise.all([api.listDocItems(docs.projectId), api.listDocIntents?.(docs.projectId) ?? [], api.docsLocation?.(docs.projectId) ?? null]);
      } catch (e) { error = errMsg(e); }
    }
    if (seq !== docs.seq) return; // a newer refresh answers
    docs.location = location || null;
    notPushed(docs.location?.push ? null : docs.location?.ahead); // #799 the commits on this computer only
    docs.items = items || [];
    docs.intents = Array.isArray(intents) ? intents : [];
    listError(error);
    renderList();
    DocsList.applyView(docs.view); $('#docs-list-area').removeAttribute('aria-busy');
  }

  // #650 an intent opens in the editor, with its write-doc run if any (#263 a draft starts no writer)
  async function openIntent(item) {
    if (docs.busy) return;
    const row = docs.intents.find((i) => i.item === item);
    const it = docs.items.find((i) => i.item === item);
    const runId = DocsList.runOf(it, 'intent');
    docs.busy = true;
    try {
      await openDoc(item, 'intent', runId);
      const o = docs.open;
      if (!o || o.item !== item) return;
      o.title = row?.title || it?.title || window.DocModel.itemLabel(item);
    } catch (e) {
      editorError(errMsg(e));
    } finally { docs.busy = false; }
  }

  // #670: the Product Owner proposes the epic and one issue per phase of a signed-off spec, each
  // screen task with its mockup, and checks that every mockup in scope has an issue (the Backlog's drawer);
  // #369 `request`: an accepted plan's sign-off with no run (its issues, language, epic and stage, docs-signoff.js)
  async function proposeIssues(item, request = null) {
    // the drawer plans for the Backlog's project: this item's, before the Backlog has loaded it
    window.BacklogActions?.focusProject?.(docs.projectId);
    showView('backlog');
    await window.BacklogPO?.ask(request || `Create the epic and one issue per phase from the signed-off spec ${itemFolder(docs.items.find((i) => i.item === item), item, docs.open?.item === item ? docs.open.data?.source?.file : null)}spec.md: every screen task names and embeds its mockup.`);
  }

  // the editor's Create the issues: #746 an accepted plan with no run creates its sign-off's preview (backlog:create-issue,
  // docs-signoff.js createIssues), any other document asks the Product Owner for the spec's
  function fileIssues(o) {
    if (o?.doc !== 'plan') return proposeIssues(o.item);
    return signoff.creates(o) ? signoff.createIssues(o) : undefined;
  }

  function renderList() {
    const project = (state.projects || []).find((p) => p.id === docs.projectId) || null; // #12 the issue links' page
    // #308 a missing documents repository: its notice and no New item, never docs/work/
    const notice = DocsAddRepo.notice(docs.projectId, docs.location, project?.name);
    DocsList.renderHome(docs, project, notice);
  }

  function onListClick(e) {
    if (DocsAddRepo.click(e, refresh)) return undefined;
    // #319 a card's action: docs-card-actions.js (DocsCardActions)
    const action = e.target.closest('[data-action]');
    if (action && !action.disabled) return DocsCardActions.run(action.dataset.action, docs.items.find((i) => i.item === action.dataset.item), { openDoc, openStep: (id, o) => DocsPrimary.openStep(id, o, { docs, openDoc }) });
    const open = e.target.closest('[data-docs-open]');
    if (open) return openDoc(open.dataset.item, open.dataset.docsOpen, open.dataset.run || null);
    return undefined;
  }


  // A new document: its write-doc run creates the skeleton in the run's worktree, drafts and edits it; `writers`: Arena mode (#648)
  async function startDoc(item, doc, title, writers = null) {
    if (docs.busy) return;
    docs.busy = true;
    listError('');
    try {
      await openDoc(item, doc, null, { creating: true, title }); // creating: its run writes the skeleton, the first read has nothing yet
      Object.assign(docs.open, { title: title || docs.open.title || item, writers });
      await startWriter();
      refresh();
    } catch (e) {
      listError(errMsg(e));
    } finally { docs.busy = false; }
  }

  // The write-doc run of a document → its startRun answer { runId }; folder: the project's (none: left out)
  async function runWriter(projectId, folder, { item, doc, title, writers, prompt, issue, interview, attachments }) { // #333 interview: the composer's way to start
    const inputs = { ...(folder ? { project_path: folder } : {}), item, document: doc, title: title || item, ...(writers ? { writers } : {}), ...(prompt ? { prompt } : {}), ...(interview === true ? { interview: true } : {}), ...(language.preferred() === 'pt' ? { docs_translation: 'pt-BR' } : {}) }; // #580 documents read in pt-BR: the writer keeps the translation
    // the run starts from and merges into the project's default branch (main, master, develop…)
    const hints = await api.projectInputHints?.(projectId).catch(() => null);
    if (hints?.defaultBranch) inputs.base_branch = hints.defaultBranch; // an issue's run records it (run.issues)
    // #805 baseChoice: this screen does not ask about a local base behind origin: a toast and the run's log say it
    const payload = { file: FILE, inputs, ...(attachments ? { attachments } : {}), mock: !!state.simulationOnly, projectId, baseChoice: 'continue', ...(issue ? { issues: [issue] } : {}) };
    if (payload.mock && window.e2eDocsMockSequences) { payload.mockSequences = window.e2eDocsMockSequences; delete window.e2eDocsMockSequences; } // #566 an E2E's simulated failure, once
    const out = await api.startRun(payload); // an ended run of the issue kept commits (#112, #170): from scratch or nothing (null)
    // The kept-work choice is outside the native New document dialog.
    const form = out?.kept && $('#docs-new-item')?.open ? $('#docs-new-item') : null;
    form?.close();
    let run;
    try { run = !out?.kept ? out : (await keptWorkDialog(out.kept) === 'scratch' ? await api.startRun({ ...payload, confirmed: true }) : null); }
    finally { if (!run && form?.isConnected) form.showModal(); }
    if (run?.baseCheck) baseStartedToast(run.baseCheck);
    return run;
  }

  async function startWriter() {
    const o = docs.open;
    const folder = projectFolder();
    if (!o || !folder) { if (o) { o.creating = false; renderGate(); } editorError(t('docs.the_project_has_no_folder')); return; }
    o.starting = true;
    docs.early = [];
    renderGate();
    try {
      const out = await runWriter(docs.projectId, folder, o);
      if (docs.open !== o || !out) return; // no out: the owner kept the ended run's work
      o.runId = out.runId; o.awaitingDraft = o.creating;
      const early = docs.early.splice(0).filter((ev) => ev.run_id === o.runId); // first events may come before startRun answers
      for (const ev of early) await onRunEvent(ev);
    } catch (e) {
      editorError(errMsg(e));
    } finally { o.starting = false; o.creating = false; if (docs.open === o) renderGate(); }
  }

  // ---- the editor ---------------------------------------------------------------------------------
  // runId: the write-doc run in progress on this document (the list's), its waiting gate found again
  async function openDoc(item, doc, runId, { creating = false, projectId = null, title = '', step = null } = {}) {
    if (!docs.open) docs.listPosition = DocsList.listPosition();
    docs.projectId = projectId || (await currentProjectId()) || docs.projectId;
    await sync(); // #652 the remote's newest before the document is read
    // opened before the list was read (DocsActions); the writer panel drawn in the saved language
    if (!docs.items.length && docs.projectId) docs.items = (await api.listDocItems(docs.projectId).catch(() => [])) || [];
    if (!docs.chat) mountChat();
    requests.leave(docs.open);
    docs.open = {
      stepChosen: step === doc, atRoadmap: step === 'roadmap',
      item, doc, data: null, runId: runId || null, creating, base: null, gate: null, changes: [], unreviewed: [], notes: [], checks: [], messages: [], selection: null, problems: [],
      tab: doc === 'maintain' ? 'preview' : 'edit', /* #650 maintain.md: no writer, opens whole */ lang: language.preferred(), original: false, moreOpen: false, source: false, queue: [], pendingNotes: [], changeOpen: null,
      section: 0, reviewed: [], answers: {}, drafts: {}, answeredQuestions: [], editing: null, drawer: { panel: 'closed', back: null }, queueEditing: null, events: [], pastRuns: null,
      // #369 any document opened from its card keeps its item's title (its sign-off, its epic)
      title: title || (docs.intents || []).find((i) => i.item === item)?.title || docs.items.find((i) => i.item === item)?.title || undefined,
    };
    if (DocsPrimary.MANUAL_REVIEW) notes.restore(docs.open);
    requests.restore(docs.open); // #329, #567 the notes and requests not sent when this document was left
    $('#docs-list-area').classList.add('hidden');
    const opening = docs.open, area = $('#docs-editor-area'); if (!creating || !area.querySelector?.('.docs-run-band .docs-interview-writing')) area.setAttribute('aria-busy', 'true'); area.classList.remove('hidden');
    setDrawer(false); interview.clear(runId || null); // #333 never the last document's interview on this one (#741 same run: no nudge)
    $('#docs-editor').dataset.stage = doc;
    renderHead();
    editorError('');
    docs.chat?.setMessages([]);
    try { if (runId) await restoreGate(opening);
    else if (doc === 'plan') await recallIssuesFailed(docs.open); // #568 its card: no run id once the run ended
    if (docs.open !== opening) return; run.load(opening); // #328 the run's events so far and the past runs' usual durations
    await reload(); if (docs.open !== opening) return; interview.render(opening); } finally { if (docs.open === opening) area.removeAttribute('aria-busy'); } // #333 its run's interview, kept while it lasts
    const opened = docs.open; // #652 the same section changed here and on the remote: its conflict over the document
    if (opened) await DocsConflict.show(docs.projectId, item, doc, { done: () => reload() });
    requests.pump();
  }

  async function restoreGate(o) {
    try {
      const run = (await api.listActiveRuns?.() || []).find((r) => r.runId === o.runId);
      if (docs.open !== o) return;
      o.paused = !run && DocsPrimary.isPausedRun(o, docs.items); // #859 its run paused: kept, Resume offered
      if (o.paused) return;
      if (!run) { await recallIssuesFailed(o); DocsPrimary.forgetRun(o, docs.items); await refresh(); return; }
      const g = (run.gates || [])[0];
      if (g && !interview.event(o, { ...g, type: 'approval.requested' })) o.gate = g.edit || g.step_id !== 'edit' ? g : { ...g, edit: { agent: 'writer' } }; // #333 the interview's gate is its own
    } catch (e) { editorError(errMsg(e)); }
  }

  // #568 a plan opened again after its run ended without filing the issues: the same reason and Try again. Opened on
  // the run, its events; opened from its card (docs:list gives no run id once the run ended), the run its latest
  // sign-off record names, when that run is over and filed nothing and the item knows no issues yet
  async function recallIssuesFailed(o) {
    if (o.doc !== 'plan') return;
    let runId = o.runId;
    if (!runId) {
      if (issuesFiledSince(o)) return;
      const rec = await api.planSignoff?.(docs.projectId, o.item, null).catch(() => null);
      if (!rec?.runId || rec.result || rec.live !== false) return;
      runId = rec.runId;
    }
    const events = (await api.runEvents?.(runId).catch(() => null)) || [];
    if (docs.open === o) o.issuesFailed = DocsRun.issuesFailed(events);
  }

  // #568 the plan's issues filed after the failed run (Try again through the Product Owner): its item knows them, or
  // the sign-off's preview has nothing left to create. The recalled failure is over then
  function issuesFiledSince(o) {
    const it = docs.items.find((i) => i.item === o.item);
    return DocsPrimary.hasIssues(it) || (!!it && DocsList.isDone(it)) || signoff.filed(o) || signoff.nothingToFile(o);
  }

  // the sign-off's state the header follows, before the gate's box is drawn
  function syncSignoff(o) {
    if (o.doc === 'plan') o.noIssueStep = !!o.runId; // #746 signing saves the Plan. Issue creation is a separate action.
    o.signoffAccept = signoff.acceptLabel(o);
    if (o.doc !== 'plan') return;
    const filed = signoff.filed(o); // #331 its issues filed at sign-off: the last stage, no "Create the issues"
    const offRoadmap = signoff.offRoadmap(o);
    if (filed !== !!o.signoffFiled || offRoadmap !== !!o.offRoadmap) {
      o.signoffFiled = filed; o.offRoadmap = offRoadmap; renderHead();
    } // #568 the step on top follows (DocsPrimary.shownStep)
    const nothing = signoff.nothingToFile(o); // #568 nothing left to create: no dead "Approve the plan" main button
    if (nothing !== !!o.nothingToFile) {
      o.nothingToFile = nothing;
      if (nothing) o.showPlanIssues = undefined; // The pending preview had selected Roadmap before the steps were read.
      renderHead();
    }
    o.creatingIssues = signoff.creatingNow(o);
    if (DocsPrimary.followRoadmap(o, o.creatingIssues)) { o.showPlanIssues = true; renderHead(); } // #566 the issues just created: the Roadmap step opens
  }

  function closeDoc() {
    requests.leave(docs.open); docs.open = null; run.stop(); interview.clear(); DocsConflict.clear(); // #652 both versions stay until answered
    $('#docs-editor-area').classList.add('hidden');
    $('#docs-list-area').classList.remove('hidden');
    DocsList.restorePosition(docs.listPosition, { reveal: true });
    refresh();
  }

  // The document, its translation and its changes read again (after a draft, a request, an undo).
  async function reload() {
    const o = docs.open;
    if (!o) return;
    const read = o.latestRead = Symbol();
    try {
      const [data, ch] = await Promise.all([
        api.readDoc(docs.projectId, o.item, o.doc, o.runId).catch((e) => {
          // a new item's run has not written its skeleton yet: the writer is working
          if (o.runId || o.starting || o.creating) return null;
          throw e;
        }),
        api.listDocChanges(docs.projectId, o.item, o.doc, o.base, o.runId),
      ]);
      if (docs.open !== o || read !== o.latestRead) return;
      editorError('');
      o.data = data;
      o.changes = ch.changes || [];
      o.unreviewed = ch.unreviewed || [];
      o.base = o.base || ch.base || null;
      const rec = DocsPrimary.MANUAL_REVIEW ? DocsChanges.recorded(o.reviewVisit, ch) : {}; // #366 the verdict kept (a document opened after its review), the commits it read
      if (rec.show) { o.reviewVisit = rec.show.visit; showReview(o, rec.show.output); } if (rec.reviewed) { o.reviewedChanges = rec.reviewed; if (rec.show) notes.recall(o); }
      if (!o.original || !language.more(o)) { o.original = false; o.lang = o.data?.translation ? language.preferred() : 'en'; } // #332 no pt-BR text yet: the English one; the preference changed, no original to show
    } catch (e) {
      if (docs.open !== o || read !== o.latestRead) return;
      editorError(errMsg(e));
    }
    renderEditor(); renderRemote(); // #652 Not published, with the reason
  }

  // the changes still in the document, oldest first; the draft is v1, each request the next version
  const liveChanges = (o) => o.changes.filter((c) => !c.undone);
  const versionOf = (o) => liveChanges(o).length + 1;
  const stepName = (doc) => SDLC[stepOfDoc(doc)]?.name() || '';

  function renderEditor() {
    const o = docs.open;
    if (!o) return;
    renderHead();
    if (tracksReading(o)) receipts(o);
    renderSections();
    renderToolbar();
    renderReader();
    review.render();
    renderChip();
    renderChanges();
    renderGate();
  }

  // #671 the title bar (mock-2) and the item's SDLC steps (living-doc.jpg)
  function sectionsStep(id, o) {
    if (o.tab === 'edit' && !o.source && !o.original && o.showPlanIssues && id === 'plan') return readingClick(o, 'revisit');
    if (o.tab === 'edit' && !o.source && !o.original && o.showPlanIssues === false && id === 'roadmap' && o.doc === 'plan') return readingClick(o, 'plan-issues');
    return DocsPrimary.openStep(id, o, { docs, openDoc });
  }
  function renderHead() {
    const o = docs.open;
    if (!o) return;
    const it = docs.items.find((i) => i.item === o.item);
    const title = it?.title || o.title || window.DocModel.itemLabel(o.item);
    const docOf = (doc) => (it?.docs || []).find((d) => d.doc === doc);
    const status = o.data?.status || docOf(o.doc)?.status || 'draft';
    const roadmapDone = o.signoffFiled ? !o.offRoadmap : window.DocModel.onRoadmap(it);
    const current = DocsPrimary.shownStep(o, it);
    $('#docs-editor-head').dataset.currentStep = current;
    const state = { [o.doc]: () => DocsPrimary.stepState(o, run.moment(o)), roadmap: () => roadmapDone ? 'roadmap-done' : 'pending' }[current]?.() || 'pending';
    const steps = DocsPanels.stepper({
      current, state, roadmapDone,
      preview: o.showPlanIssues === false && !o.nothingToFile && o.doc === 'plan' && (o.signoffFiled || DocsPrimary.isAccepted(o)),
      has: (doc) => !!docOf(doc) || doc === o.doc,
      approved: (doc) => DocsList.isAcceptedStatus(doc, (doc === o.doc && o.data?.status) || docOf(doc)?.status),
    });
    const version = `${esc(docFile(o.doc))} · v${versionOf(o)}${o.gate?.edit ? ` · ${t('docs.pill_editing')}` : ''}`; // i18n-ignore
    const folder = itemFolder(it, o.item, o.data?.source?.file); // #264 the documents' real folder
    $('#docs-editor-head').innerHTML = `
      <div class="docs-titlebar" data-testid="doc-titlebar">
        <button type="button" class="btn sm ghost docs-back" data-docs-back aria-label="${t('docs.back_to_the_list')}" title="${t('docs.back_to_the_list')}">${window.Icons.icon('arrow-left')}<span class="docs-back-label">${t('docs.documents')}</span></button>
        <span class="docs-titlebar-text" title="${esc(title)}">${esc(title)}</span>
        <span class="sr-only">
          <span data-testid="doc-folder" title="${esc(folder)}">${esc(folder)}</span>
          ${statusBadge(status, 'doc-status', 'docs-head-status')}
          <span class="mono muted small docs-version" data-testid="doc-version" title="${esc(o.data?.source?.file || '')}">${version}</span>
        </span>
        <span id="docs-more-box" class="docs-more-box"></span>
      </div>
      <ol class="docs-stepper" data-testid="doc-stepper">${steps}</ol>`; // i18n-ignore
    o.metadata = `${statusLabel(status)} · ${version}<br>${esc(folder)}`; // i18n-ignore
    renderMore();
  }
  // the markdown shown in the reader and the contents: the source or, in PT, its translation
  const shownMarkdown = (o) => (o.lang === 'pt' && o.data?.translation ? o.data.translation.markdown : o.data?.source?.markdown) || '';
  // the sections of the document with their anchors (docs-page.js)
  const outline = (md, doc) => DocsPage.outline(md, doc);

  // a review note's anchor ("costs", "#spec-r2") matches a section's id, key or slug
  const noteKey = (anchor) => String(anchor || '').replace(/^#/, '');
  const matchesNote = (sec, doc, anchor) => {
    const a = noteKey(anchor);
    return a === sec.id || a === sec.key || a === sec.slug || `${doc}-${a}` === sec.id;
  };

  // ---- #325 the sections and the writer's drawer (docs-section-view.js) ----------------------------
  function setDrawer(open) {
    showDrawer(open);
    if (!open) notes.stopEditing(); // #567 a note being reworded and not asked is open again
  }
  const { changeRanges, chooseSection, drawerOpen, loadDiff, renderSections, sectionAt, markdownAt, sectionsOf, setDrawer: showDrawer, tracksReading, receipts, syncReading, readingClick, clearPassage, confirmReading, onReaderSelect, sectionSelection } = DocsSectionView.create({
    docs, renderHead, projectRepo, canAsk: (o) => requests.canAsk(o), planPreview: (o) => signoff.html(o), reviewEntries: (o) => notes.entriesOf(o), saveReviewDraft: (o, n, value) => notes.saveDraft(o, n, value), onReviewNote: (kind, i) => notes.onNote(kind, i), shownMarkdown, liveChanges, stage: stepName, renderChip, editorError,
    accept: (o, only) => o.gate ? answerGate('accept', { next: !only }) : DocsPrimary.acceptWithoutRun(o, docs.projectId, { accepted: notes.onAccepted(o), refresh, reload, render: renderGate, error: editorError, next: only ? undefined : next(o) }),
    kicker: (o) => o.doc === 'spec' ? t('docs.spec_sections') : o.doc === 'intent' || o.doc === 'plan' ? t('docs.read_sections', { stage: stepName(o.doc) }) : t('docs.sections'), renderDiff, renderReader, renderToolbar,
    pendingBySection: (o) => review.pendingBySection(o), notesBySection: (o, list) => notes.bySection(o, list), renderReview: () => { review.render(); renderGate(); } });
  const review = DocsChanges.create({ docs, liveChanges, shownMarkdown, sectionAt: markdownAt, renderChip, setDrawer, accept: (c) => markReviewed(c), reload: () => reload(), editorError: (m) => editorError(m), showTab: (tab) => showTab(tab) }); // #326 one change at a time
  const decisions = DocsDecisions.create({ docs, changed: () => changed(), wake: (o) => requests.wake(o), reload: () => reload(), editorError: (m) => editorError(m) }); // #327, #567 the writer's questions
  const signoff = DocsSignoff.create({ docs, render: () => renderGate(), error: (m) => editorError(m), showView: (v) => showView(v), refresh: () => refresh(), later: () => closeDoc(), repo: projectRepo, repoLanguage: () => (state.projects || []).find((p) => p.id === docs.projectId)?.manifest?.language || null }); // #331 a plan's issues; #420 the repository's content language
  const notes = DocsNotes.create({ docs, outline, sectionsOf, sectionAt, matchesNote, noteKey, changed: () => changed(), renderChip, setDrawer, answerGate, yesNoGate: (g) => DocsPrimary.yesNoGate(g), editorError, stale: (o) => DocsChanges.changedSince(liveChanges(o), o.reviewedChanges), readOnly: (o) => language.readOnly(o),
    questions: decisions, liveChanges, send: (o, req) => requests.send(o, req), wake: (o) => requests.wake(o), undo: (commit) => review.undo(commit) }); // #329, #567 the list to answer; #366 stale: changed since the verdict; #332
  // #567 what is sent to the writer, one at a time: the requests waiting, then the answers, then the notes
  const requests = DocsRequests.create({ docs, moment: (o) => run.moment(o), readOnly: (o) => language.readOnly(o), changed: () => changed(), renderChip: () => renderChip(), reload: () => reload(), startWriter: () => startWriter(),
    next: (o) => decisions.next(o) || notes.next(o), reopen: (o) => { decisions.reopen(o); notes.reopen(o); }, handBack: (o) => notes.handBack(o), answered: (o, n, res) => notes.answered(o, n, res) });
  // the list to answer, the section list's counts and the next step, drawn again
  function changed() { renderSections(); renderGate(); }
  const run = DocsRun.create({
    docs,
    render: () => { if (docs.open && tracksReading(docs.open) !== docs.open.tracking) return renderEditor(); renderHead(); renderGate(); },
    onPreparing: (/** @type {any} */ o, /** @type {any} */ ev) => interview.event(o, ev),
  }); // #328 the run's moments; #566 the step's state on top
  const language = DocsLanguage.create({ docs, liveChanges, renderToolbar, settings: () => (typeof state !== 'undefined' ? state.settings : null), // #332
    redraw: (on) => { if (on && docs.open) writer.closeDrawer(docs.open); else if (on) setDrawer(false); renderSections(); /* #567 the original ends a queue edit too */ review.render(); renderChip(); renderReader(); renderDiff(); renderGate(); if (!on) requests.pump(); } });
  const writer = DocsWriter.create({ docs, moment: (o) => run.moment(o), setDrawer, drawerOpen, retry: (o, id) => requests.retry(o, id), wake: (o) => requests.wake(o), reopenNote: (o, n) => notes.answered(o, n, { ok: false }), readOnly: (o) => language.readOnly(o), undo: (c) => review.undo(c) }); // #328; #332 readOnly; #858 the last request's Undo
  const draftRefused = DocsDraftRefused.create({ docs, reload: () => reload(), editorError: (m) => editorError(m) }); // #800
  const interview = DocsInterview.controller({ docs, renderGate: () => renderGate(), error: (m) => editorError(m), reload: () => reload() }); // #333

  // #671 the toolbar of mock-2: the view tabs, the Markdown source and Versions; #332 the More menu with the original,
  // the original's banner and the translation's lag (frames C6, C6b)
  function renderToolbar() {
    const o = docs.open;
    const box = $('#docs-toolbar-box');
    if (!o || !box) return;
    box.innerHTML = window.DocsPanels.toolbar({ tab: o.tab, source: o.source, more: language.more(o), original: o.original, lag: language.lag(o) });
    $('#docs-editor-body')?.classList.toggle('docs-mode-diff', o.tab === 'diff');
    renderMore();
  }
  // #568 and "Approve … without writing … now" while the main button approves an intent or a spec
  const renderMore = () => docs.open && language.renderMore($('#docs-more-box'), docs.open, { pause: !!docs.open.runId, details: DocsPrimary.MANUAL_REVIEW && !!docs.open.gate && !DocsPrimary.yesNoGate(docs.open.gate), approveOnly: DocsPrimary.approveOnlyLabel(docs.open, docs.items) });

  // the reader's page (docs-page.js), in a sandboxed iframe without scripts: #325 the chosen section only (the
  // whole file in Markdown source), the blocks changes still to review touched marked
  function renderReader() {
    const frame = $('#docs-reader');
    const o = docs.open;
    if (!frame || !o) return;
    const list = sectionsOf(o);
    const sec = list[sectionAt(o, list)] || null;
    const changed = changeRanges(o) || [];
    o.drawnChanges = JSON.stringify(changed);
    // #362 Whole document (the preview tab, frame C1): the whole text with the changes marked
    frame.srcdoc = DocsPage.html(shownMarkdown(o), { doc: o.doc, kicker: `${stepName(o.doc)} · ${docFile(o.doc)} · v${versionOf(o)}`, reading: true, highlightChanges: o.tab === 'preview', source: o.source, range: o.tab === 'preview' ? null : sec, changed }); // i18n-ignore
    renderMocks();
  }

  // #650 the document's ```html mock blocks, each running in its own opaque-origin frame (DocsPage.mockFrame);
  // #325 the chosen section's
  function renderMocks() {
    const box = $('#docs-mocks');
    const o = docs.open;
    if (!box || !o) return;
    const secs = sectionsOf(o);
    const list = o.source ? [] : DocsPage.mocks(secs[sectionAt(o, secs)]?.text ?? shownMarkdown(o));
    box.classList.toggle('hidden', !list.length);
    DocsPage.mountMocks(box, list.length
      ? `<div class="docs-section-head"><h3>${t('docs.mocks')}</h3><span class="muted small">${t('docs.mocks_help')}</span></div>${list.map((m) => DocsPage.mockFrame(m.html, { title: t('docs.mock_title', { title: m.title }) })).join('')}`
      : '');
  }

  // A selection on the page: the block it starts in (its data-src) and its text, for the chip. The Edit
  // tab's text maps back to the lines a request replaces: the English source's, or (#321) the pt-BR
  // text's, which DocModel.selectionPayload maps to the source's lines. #325 it opens the writer's drawer.

  function renderChip() {
    const box = $('#docs-chip');
    const s = docs.open?.selection;
    if (!box) return;
    const whole = !s && sectionSelection(docs.open);
    if (docs.chat?.input) docs.chat.input.placeholder = t(whole?.help ? 'docs.read_help_prompt' : 'docs.read_ask');
    if (!s) $('#docs-reader')?.contentWindow?.CSS?.highlights?.delete('passage');
    if (whole && requests.canAsk(docs.open)) {
      box.innerHTML = whole.help ? `<p class="docs-question-help">${esc(whole.help.question)}</p>` : '<span class="muted small">' + esc(whole.title) + ' · ' + esc(t('docs.read_scope')) + '</span>'; // i18n-ignore
      writer.render();
      return;
    }
    const why = requests.sendWhy(docs.open);
    box.innerHTML = `<span class="muted small docs-chip-label">${t('docs.selected')}</span>${s ? `
      ${DocsPanels.passageChip(s, box)}` : ''}${why || !s ? `<p class="muted small" data-testid="doc-send-why">${esc(why || t('docs.select_a_passage_on_the_page'))}</p>` : ''}`;
    writer.render(); // #328 the drawer's header, the requests waiting
  }

  // ---- #671 the writer panel's controls (mock-2); the requests are docs-requests.js's, their queue docs-writer.js's ----
  function attachImages(files) {
    for (const file of [...(files || [])]) {
      const r = new FileReader();
      r.onload = () => docs.chat?.addAttachment({ name: file.name || 'image.png', type: file.type, size: file.size, dataUrl: r.result });
      r.readAsDataURL(file);
    }
  }

  // ---- the changes by request (#671: mock-3) -----------------------------------------------------
  // the change whose page is open: the one clicked, else the newest unreviewed one, else the newest
  function openChange(o) {
    const list = liveChanges(o);
    return list.find((c) => c.commit === o.changeOpen) || [...DocsChanges.toReview(list, o.unreviewed)].pop() || list[list.length - 1] || null;
  }

  // #326 the commits still to review (DocsChanges.toReview: a chosen option enters reviewed)
  const toReviewIds = (o) => DocsChanges.toReview(liveChanges(o), o.unreviewed).map((c) => c.commit);

  function renderChanges() {
    const o = docs.open;
    const box = $('#docs-changes');
    if (!o || !box) return;
    // #362 frame C1: the changes by request are the git view's (Compare versions), never under the sections
    box.innerHTML = o.tab === 'diff' ? DocsDiff.cards({ list: liveChanges(o), open: openChange(o), unreviewed: toReviewIds(o), problems: o.problems }) : '';
    renderDiff();
  }

  // a view tab (#362 One at a time, Whole document, Compare versions): a selection only lives in One at a time
  function showTab(tab) {
    const o = docs.open;
    o.source = false;
    o.tab = tab; o.selection = tab === 'edit' ? o.selection : null;
    renderSections(); renderToolbar(); renderReader(); review.render(); renderGate(); renderChanges(); renderChip();
    docs.chat?.refresh?.();
  }

  // The Diff tab's page (mock-3): the open change's head and actions, the sections it touched (read
  // at the change and its parent, docs:read-at, once per change: loadDiff) and the footnote
  function renderDiff() {
    const o = docs.open;
    const box = $('#docs-diff');
    if (!o || !box) return;
    const c = openChange(o);
    if (!c) { box.innerHTML = ''; return; } // #518 the changes list (DocsDiff.cards) says "No change yet", once
    o.diffs = o.diffs || {};
    if (o.tab === 'diff') loadDiff(o, c);
    const v = liveChanges(o).indexOf(c) + 2;
    box.innerHTML = DocsDiff.panel({
      doc: o.doc,
      from: v - 1,
      to: v,
      file: fileName((c.files || []).find((f) => /\.md$/.test(f) && !/\.pt-BR\.md$/.test(f)) || docFile(o.doc)),
      subject: c.subject,
      commit: c.commit,
      canUndo: !!o.runId && !o.original, // #332 the read-only original: no Undo, no Mark reviewed
      unreviewed: toReviewIds(o).includes(c.commit),
      diff: o.diffs[c.commit],
    });
  }

  async function markReviewed(commit) {
    const o = docs.open;
    if (!o?.runId) return;
    try { await api.markDocReviewed(o.runId, commit); review.answer(commit); o.focusReview = true; await reload(); } catch (e) { editorError(errMsg(e)); }
  }

  // ---- the review (#671: mock-4; #329 the verdict and the notes pinned to the sections: docs-notes.js, docs-review.js)
  const renderNotes = () => notes.render();

  // ---- the gates ----------------------------------------------------------------------------------
  // #328 frames C4a-f: the run's moment and what it means in the band under the header (hidden without one) → the bar's hint
  function renderBand(o) {
    const { band, clock, hint } = run.html(o);
    const inline = o.interview && $('#docs-interview-box .docs-intent-clock');
    if (inline) inline.innerHTML = clock;
    const el = $('#docs-run-band');
    if (el) run.paint(el, inline ? '' : band);
    return hint;
  }

  // merge_blocked: the local merge failed, a yes/no gate (try again, stop as failed); #322 the bar says why they are off;
  // #569 issues_blocked: the plan's issues could not be created, the reason and the next step in its message;
  // #568 said in plain words (DocsSignoff.failedHtml), "Try again" the bar's main button (DocsPrimary.primaryAction)
  function yesNoHtml(g, wait) {
    const stop = `<button type="button" class="btn ghost" data-testid="doc-gate-stop" data-docs-gate="no"${wait}>${t('docs.stop_as_failed')}</button>`;
    if (g.step_id === 'issues_blocked') return `${DocsSignoff.failedHtml(g.message, { said: true })}${stop}`;
    return `
        <p class="muted small docs-gate-message" title="${esc(g.message || '')}">${esc(g.message || '')}</p>
        <button type="button" class="btn" data-testid="doc-gate-retry" data-docs-gate="yes"${wait}>${t('docs.retry_the_merge')}</button>${stop}`;
  }

  function renderGateFooter(o, box, { primary, html, note, moment }) {
    // The signed Plan owns its Create issues action in the preview, never in the hidden footer.
    const footerAction = primary?.action === 'issues' && !o.original ? null : primary;
    const inline = o.interview && $('#docs-interview-box .docs-question-next');
    if (inline) box.innerHTML = '';
    (inline || box).innerHTML = interview.bar(o, `<div class="row docs-gate-panel">${html}</div>${DocsPanels.nextStepBar(footerAction, note, review.remaining(), '', moment)}`); // i18n-ignore; #333 the interview's bar while it asks
  }

  function renderGate() {
    const o = docs.open;
    draftRefused.render(o); // #800 the writer's draft the check refused, said with its problems; Write it again at the gate
    const box = $('#docs-gate');
    if (!o || !box) return;
    const status = o.data?.status;
    const g = o.gate;
    syncSignoff(o);
    let html = '';
    let note = ''; // #325 the next step bar's status line when the step is not off
    const moment = renderBand(o); // #328 the run's moment in the band under the header; its plain hint for the bar ('' when none)
    // a request still in flight: its commit lands before the gate is answered (#263 the tooltip says so)
    const wait = DocsPrimary.isBusy(o) ? ` disabled title="${esc(t('docs.primary_wait_request'))}"` : '';
    if (g && wait) note = t('docs.primary_wait_request'); // #322 the bar says why the gate's answers are off
    if (g?.edit && !DocsPrimary.signoffGate(g)) {
      html = ''; // a run started before #366: Send to review is the next step bar's (#325)
    } else if (g && DocsPrimary.yesNoGate(g)) {
      html = yesNoHtml(g, wait);
    } else if (g) {
      // #329 no sign-off panel over the document: the approve is the bar's; #566 the gate's details in ⋯ › Details
      if (o.detailsOpen) html = DocsPanels.gateDetails({ from: o.data?.status, to: acceptedStatus(o.doc), message: g.message });
    } else if (o.doc === 'maintain') {
      html = ''; // #650 the Monitor and the Night watch write it, no writer run
    } else if (o.issuesFailed != null) {
      html = DocsSignoff.failedHtml(o.issuesFailed); // #568 the run ended failed while filing the plan's issues ('' no reason recorded)
    } else if (DocsPrimary.atLastStage(o, docs.items) && !signoff.offRoadmap(o)) {
      html = `<p class="muted small" data-testid="doc-last-stage">${t('docs.last_stage')}</p>`; // #263
    } else if (o.starting || o.runId) {
      note = ''; // #566 the bar's status line says the run's moment and about how long (DocsRun.hintText)
    } else if (status !== acceptedStatus(o.doc)) {
      html = `<button type="button" class="btn" data-testid="docs-start-writer" data-docs-start>${t('docs.edit_with_the_writer')}</button>`;
    }
    // #332 on the original (read-only) nothing writes: the next step and the writer's drawer are off, saying why; the
    // way back is the banner's filled button
    const readOnly = language.readOnly(o);
    let primary = DocsPrimary.primaryAction(o, docs.items);
    if (readOnly) { primary = primary && { ...primary, disabled: true, why: readOnly, secondary: null }; html = ''; note = readOnly; }
    renderGateFooter(o, box, { primary, html, note, moment: readOnly ? '' : moment });
    language.lockToggle(o, $('#docs-writer-toggle'));
    renderToolbar();
    renderChip();
    renderNotes();
    syncReading(o, primary);
    docs.chat?.refresh?.();
  }

  // #568 `next: false`: approved without writing the next document now (⋯ › Approve … without writing … now)
  async function answerGate(choice, { next = true } = {}) {
    const o = docs.open;
    const g = o?.gate;
    if (!g || DocsPrimary.isBusy(o)) return;
    if (choice === 'accept' && DocsPrimary.toResolve(o).holding) return editorError(DocsPrimary.answerFirst(o));
    o.answering = true; o.detailsOpen = false;
    if (choice === 'accept' && drawerOpen()) setDrawer(false); // (review of #376) any accept closes the writer's drawer (a plan's: "Creating the issues…" in view)
    renderGate(); // #322 its answers off, with the reason, while this one is on its way
    const yesNo = DocsPrimary.yesNoGate(g);
    try {
      // the SDLC gate: the front matter changes and commits before the run hears accept; #331 a plan's sign-off choices first
      // #566 approving marks the writer's changes left reviewed, and the next document is written once this run ends
      if (choice === 'accept' && !yesNo) { const accepted = notes.onAccepted(o); for (const c of toReviewIds(o)) await api.markDocReviewed(o.runId, c); await signoff.choose(o).then(() => api.acceptDoc(docs.projectId, o.item, o.doc, o.runId)).then((out) => published(out?.publish)); accepted(); o.writeNext = (next && DocsPrimary.NEXT_DOC[o.doc]) || null; }
      await api.resolveApproval(g.approval_id, yesNo ? choice === 'yes' : choice, '', o.runId);
      if (g.step_id === 'issues_blocked' && choice === 'yes') signoff.resume(o); // #569 the issues tried again: creating once more
      if (o.gate === g) o.gate = null;
      await reload();
    } catch (e) {
      if (o.gate === g && choice === 'accept' && !yesNo) signoff.cancel(o); // #376 the plan's accept failed, the gate still open: the preview again (another gate's failed answer keeps the creating state)
      editorError(errMsg(e));
    } finally {
      o.answering = false;
      if (docs.open === o) { renderGate(); requests.pump(); } // a failed answer gives the gate back (#322), what waited goes
    }
  }

  // #263 what the primary action does (DocsPrimary.click)
  const next = (o) => () => writeNextDoc(o, DocsPrimary.NEXT_DOC[o.doc] || null);
  const applyRecommended = (o) => { decisions.acceptRecommended(o); return notes.applyAll(); };
  // #568 Try again after a run that ended failed while filing the plan's issues: filed again without a run (fileIssues)
  const retryIssues = (o) => { o.issuesFailed = null; return fileIssues(o); };
  const primaryHandlers = (o) => ({ answer: answerGate, issues: () => fileIssues(o), retryIssues: () => retryIssues(o), resume: () => window.showRun(o.runId), write: (doc) => startDoc(o.item, doc, o.title),
    applyRecommended: () => applyRecommended(o), skipReview: () => { o.skipReview = true; renderHead(); renderGate(); }, accept: () => DocsPrimary.acceptWithoutRun(o, docs.projectId, { accepted: notes.onAccepted(o), refresh, reload, render: renderGate, error: editorError, next: next(o) }) });

  // #671 ⋯ › Pause this document: the run stops after a confirmation (nothing is approved); #566 one word: pause
  async function stopRun() {
    const o = docs.open;
    if (!o?.runId) return;
    if (!(await confirmDialog(t('docs.pause_document'), t('docs.pause_document_message'), t('docs.pause_document')))) return;
    try { await api.stopRun(o.runId); } catch (e) { editorError(errMsg(e)); }
  }

  // the toolbar's Markdown source: the whole file, then back to the chosen section
  function toggleSource() {
    const o = docs.open;
    o.source = !o.source;
    if (o.source) { o.tab = 'edit'; o.selection = null; }
    renderToolbar();
    renderSections();
    renderReader();
    renderGate();
  }

  // the writer panel's controls (Attach image, the queue): true when the click was one of them
  function onWriterClick(el, o) {
    if (el('[data-docs-attach]')) { $('#docs-attach-file')?.click(); return true; }
    return interview.click(el) || writer.click(el, o); // #333 the interview's next step; #328 the drawer's ×, the requests waiting
  }

  // #568 Approve … without writing … now: the gate's accept, or docs:accept without a run, with nothing written next
  function menuClick(el, o) {
    const act = ['approve-only', 'versions', 'stop', 'details'].find((a) => el(`[data-docs-${a}]`));
    if (!act) return false;
    o.moreOpen = false;
    if (act === 'approve-only') {
      if (tracksReading(o)) { confirmReading(o, true); return true; }
      if (o.gate) answerGate('accept', { next: false });
      else DocsPrimary.acceptWithoutRun(o, docs.projectId, { accepted: notes.onAccepted(o), refresh, reload, render: renderGate, error: editorError });
    } else if (act === 'versions') showTab('diff');
    else if (act === 'stop') { renderToolbar(); stopRun(); } else { o.detailsOpen = !o.detailsOpen; renderGate(); }
    return true;
  }

  function onEditorClick(e) {
    const el = (sel) => e.target.closest(sel);
    const o = docs.open;
    if (el('[data-docs-back]')) return closeDoc();
    if (!o) return undefined;
    if (language.blocks(el, o)) return undefined; // #332 on the read-only original nothing writes
    const reading = el('[data-docs-read]')?.dataset.docsRead;
    if (reading === 'approve') return confirmReading(o, false);
    if (reading) return readingClick(o, reading);
    const back = el('[data-docs-answer-undo]'); // #567 an answer taken back
    if (back) return notes.undo(back.dataset.docsAnswerUndo);
    // #329 a note's Apply / Edit / Leave as it is first: the note itself carries data-docs-section (the section it is pinned to)
    for (const action of ['apply', 'edit', 'dismiss', 'more']) { // #566 the note's ⋯
      const note = el(`[data-docs-note-${action}]`);
      if (note) return notes.onNote(action, Number(note.getAttribute(`data-docs-note-${action}`)));
    }
    const section = el('[data-docs-section]'); // #325 a section item, a previous / next link
    if (section) return chooseSection(section.dataset.docsSection);
    if (el('[data-docs-writer-toggle]')) return drawerOpen() ? writer.closeDrawer(o) : setDrawer(true); // #567 closing ends a queue edit too
    if (el('[data-docs-unselect]')) { o.selection = null; renderChip(); return docs.chat?.refresh?.(); }
    const undo = el('[data-docs-undo]'), reviewed = el('[data-docs-reviewed]');
    if (undo) return review.undo(undo.dataset.docsUndo); // #569 its refusal said in plain words (DocsChanges)
    if (reviewed) return markReviewed(reviewed.dataset.docsReviewed);
    const adjust = el('[data-docs-adjust]'); // #326 Ask for an adjustment
    if (adjust) return review.adjust(adjust.dataset.docsAdjust);
    if (DocsInterview.selecting?.(e) || decisions.click(el)) return undefined; // #857 a text selection chooses nothing; #327 an option, "Other", a question's row
    return onEditorAction(el, o);
  }

  function onEditorAction(el, o) {
    const primary = el('[data-docs-gate], [data-docs-primary]');
    if (primary && tracksReading(o) && (primary.dataset.docsGate === 'accept' || primary.dataset.docsPrimary === 'accept_without_run')) return confirmReading(o, false);
    if (primary) return DocsPrimary.click(primary, primaryHandlers(o));
    if (menuClick(el, o)) return undefined; // #566 the ⋯ menu's items
    if (signoff.click(el)) return undefined; // #331 the issues' language, the roadmap stage, the done state's buttons
    if (el('[data-docs-start]')) return startWriter();
    const tab = el('[data-docs-tab]');
    if (tab) return showTab(tab.dataset.docsTab);
    if (language.click(el, o)) return undefined; // #332 the More menu, View the original / Back
    if (el('[data-docs-toc]')?.dataset.docsToc === 'source') return toggleSource();
    const step = el('[data-docs-step-open]'); // #566 a step on top only shows its document (the Roadmap: the plan's issues)
    if (step) return sectionsStep(step.dataset.docsStepOpen, o);
    if (onWriterClick(el, o) || draftRefused.click(el, o)) return undefined; // #800 Write the draft again
    const change = el('[data-docs-change]');
    if (change) { o.changeOpen = change.dataset.docsChange; return showTab('diff'); }
    return undefined;
  }

  // #364 the list shown: a listed item's run moving (its step, its gate, its end) redraws its card
  const LIST_EVENTS = ['step.started', 'step.finished', 'approval.requested', 'approval.resolved'];
  const movesListedRun = (ev) => (LIST_EVENTS.includes(ev.type) || DocsRun.RUN_ENDED.includes(ev.type))
    && docs.items.some((it) => it.runId === ev.run_id);
  // the reviewer's verdict: its notes, checks and score; #366 the commits it read guessed (reviewedAt) until reload's recorded
  function showReview(o, out) {
    const list = (v) => (Array.isArray(v) ? v : []); Object.assign(o, { notes: list(out.notes), pendingNotes: [], editing: null, answeredQuestions: [], checks: list(out.checks), score: out.score, summary: typeof out.summary === 'string' ? out.summary : '', reviewedChanges: DocsChanges.reviewedAt(liveChanges(o), o.unreviewed) });
    notes.recall(o); // #567 the answers given to these notes before (the document opened again)
    changed();
  }

  async function onRunEvent(ev) {
    const o = docs.open;
    if (!ev) return;
    if (!o) { if (movesListedRun(ev)) await refresh(); return; }
    if (o.starting && !o.runId) { docs.early.push(ev); return; }
    if (ev.run_id !== o.runId) return;
    run.push(o, ev); run.sync(); // #328 the run's moment, from its events
    if (interview.event(o, ev)) return; // #333 the interview's step and gate
    if (ev.type === 'session.message_received') requests.pump(); // #567 the writer is free: what waits goes
    // #568 the plan's issues not filed when the run ended (its reason, and Try again); a new filing visit, or one that filed them, forgets it
    if (ev.step_id === 'file_issues' || DocsRun.RUN_ENDED.includes(ev.type)) o.issuesFailed = DocsRun.issuesFailed(o.events);
    if (ev.type === 'step.finished' && !ev.error) await onStepFinished(o, ev); // #566 a failed step (on_error) has no output
    else if (ev.type === 'step.failed' || (ev.type === 'step.finished' && ev.error)) { renderHead(); renderGate(); } // #566 the review failed: Review again; a run ending with an error still reaches onRunEnded
    else if (ev.type === 'step.started' && !o.data) await reload(); // the new document's skeleton, written at the run's first step
    else if (ev.type === 'approval.requested') await onApprovalRequested(o, ev);
    else if (ev.type === 'approval.resolved') {
      if (o.gate?.approval_id === ev.approval_id) o.gate = null;
      renderGate();
    } else if (DocsRun.RUN_ENDED.includes(ev.type)) await onRunEnded(o, ev);
  }

  async function onStepFinished(o, ev) {
    if (ev.step_id === 'draft') {
      // the draft is in the run's worktree (channels/docs.js): read it again; #327 a run started for the person's answers replies once, when they are sent
      if (ev.output?.reply && !Object.keys(o.answers).length) o.messages = [...o.messages, { role: 'agent', text: ev.output.reply }];
      docs.chat?.setMessages(o.messages);
      if (DocsPrimary.MANUAL_REVIEW) await reload();
      else renderGate();
    } else if (DocsPrimary.MANUAL_REVIEW && ev.step_id === 'review' && ev.output) {
      o.reviewVisit = ev.visit; showReview(o, ev.output); await reload(); // #366 shown once; reload: the commits it read
    }
  }

  async function onApprovalRequested(o, ev) {
    // #829 Read the finished document before exposing the edit gate.
    if (ev.step_id === 'edit' && !DocsPrimary.MANUAL_REVIEW) {
      await reload();
      if (docs.open !== o || ev.run_id !== o.runId) return;
    }
    o.gate = ev;
    if (tracksReading(o)) receipts(o);
    renderSections(); renderReader();
    if (!ev.edit) writer.closeDrawer(o); // #567 a queue edit ends too; #325 the sign-off's answers and the next step lead, the chat waits
    renderGate();
    renderHead();
    await requests.pump(); // #566, #567 the requests, the answers and the notes given while the writer was busy
  }

  async function onRunEnded(o, ev) {
    DocsPrimary.forgetRun(o, docs.items); // #263 and the list read again
    o.gate = null;
    if (!DocsPrimary.isAccepted(o)) requests.stopped(o); // #567 ended before its edit gate: nothing waits for a writer that will not come
    const nextDoc = DocsRun.endedWell(ev) ? o.writeNext : null; // #566 a failed or paused run writes nothing next
    o.handoff = nextDoc; o.writeNext = null;
    renderGate();
    await refresh();
    await reload();
    try { await writeNextDoc(o, nextDoc); } finally { o.handoff = null; if (docs.open === o && nextDoc) renderGate(); }
  }

  async function writeNextDoc(o, doc) {
    if (!doc || docs.open !== o || DocsPrimary.nextTaken(docs.items.find((i) => i.item === o.item), doc)) return;
    await startDoc(o.item, doc, o.title);
  }

  // #671 the writer panel of mock-2: the selection and Attach image beside Ask (#566, the old Send)
  function mountChat() {
    if (!window.AgentChat?.create) return;
    docs.chat = window.AgentChat.create($('#docs-chat'), {
      agent: t('docs.intent_writer'),
      agentId: 'writer',
      placeholder: t('docs.read_ask'),
      sendLabel: t('docs.ask'),
      pasteImages: true,
      classes: { form: 'docs-chat-form' },
      send: (text, attachments) => {
        const o = docs.open;
        if (o && !o.selection) o.selection = sectionSelection(o);
        return requests.ask(text, attachments);
      },
      canSend: () => !!(docs.open?.selection || sectionSelection(docs.open)) && requests.canAsk(docs.open),
      inputEnabled: () => requests.canAsk(docs.open),
      sendTitle: () => sectionSelection(docs.open) && requests.canAsk(docs.open) ? '' : requests.sendWhy(docs.open), // #322 a disabled Send says what it waits for
      emptyHtml: () => `<p class="muted small docs-normal-hint">${t('docs.the_writer_answers_here')}</p><p class="muted small docs-help-hint">${t('docs.read_help_hint')}</p>`,
      afterHtml: () => DocsWriter.lastChangeHtml(docs.open) + DocsPanels.waitingHtml(docs.open), // #858 the last request's change; #566 the requests waiting
    });
    $('#docs-chat textarea')?.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || !e.ctrlKey || e.isComposing) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      const field = e.target;
      field.setRangeText('\n', field.selectionStart, field.selectionEnd, 'end');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }, true);
    docs.chat?.input?.setAttribute?.('aria-label', t('docs.review_your_request'));
    const compose = docs.chat.slot?.('compose');
    if (compose) compose.innerHTML = '<div id="docs-chip" class="docs-chip-box" data-testid="docs-selection-actions"></div><div id="docs-queue" class="docs-queue"></div><strong class="docs-request-title">' + esc(t('docs.review_your_request')) + '</strong>'; // i18n-ignore
    const actions = docs.chat.slot?.('actions');
    if (actions) {
      // #566 no Apply now / Queue: a request asked while the writer is busy waits in "Your requests" by itself
      actions.innerHTML = `
        <button type="button" class="btn sm ghost" data-testid="doc-attach-image" data-docs-attach title="${t('docs.attach_image')}" aria-label="${t('docs.attach_image')}">${window.Icons.icon('paperclip')}<span>${t('docs.attach_image')}</span></button>
        <input type="file" id="docs-attach-file" class="hidden" accept="image/*" multiple tabindex="-1" aria-hidden="true" />`;
      $('#docs-attach-file')?.addEventListener('change', (e) => { attachImages(e.target.files); e.target.value = ''; });
    }
  }

  // One document open in the editor, and a write-doc run followed from its events so far (the
  // screenshot seed's review state, scripts/screenshot/views/docs.js; a run resumed elsewhere). #346 `section`: a title RegExp.
  window.DocsActions = {
    openDoc: async (item, doc, { section = null, projectId = null, runId = null } = {}) => { showView('docs'); await openDoc(item, doc, runId, { projectId });const at = section && docs.open ? sectionsOf(docs.open).find((s) => section.test(s.title)) : null; if (at) chooseSection(at.id); },
    // #328 pastRuns: the past write-doc runs' events (the usual duration of each moment), as run.load reads them
    follow: async (runId, events = [], { pastRuns = null } = {}) => {
      if (!docs.open) return;
      if (docs.open.runId !== runId) docs.open.diffs = {}; // #325 the changes read from that run's worktree
      docs.open.runId = runId;
      if (pastRuns) docs.open.pastRuns = pastRuns;
      for (const ev of events) await onRunEvent({ run_id: runId, ...ev });
      if (pastRuns) renderGate();
    },
    // #652 an act's `publish` from the editor's modules (docs-primary.js, docs-requests.js, docs-decisions.js…)
    published: (publish) => published(publish),
  };

  // #649 "Write a document" on a Discovery card (views/discovery/discovery.js): the writer on a new intent named after the
  // card, in this editor; the run is the card's (DiscoveryRuns), its document comes back as a version → the run id.
  // #648 Enrich on a Backlog issue (views/backlog/backlog.js, `issue` { number, url, title }, `prompt`): the issue's spec
  window.writeDocForCard = async ({ projectId, cardId, title, issue = null, prompt = '' }) => {
    if (labScreenBlocked('docs')) { showToast(t('settings.execution.developer_lab_screen'), labHiddenReason('docs')); return null; } // #215, #388
    let known = []; // #182 the card's folder of an earlier run (a second Enrich reopens the spec), else dated today
    try { known = ((projectId && (await api.listDocItems(projectId))) || []).map((i) => i.item); } catch { /* none known */ }
    const item = window.DocModel.itemFor(known, slugOf(issue ? `issue-${issue.number}-${title}` : title) || 'card'), doc = issue ? 'spec' : 'intent';
    const folder = (state.projects || []).find((p) => p.id === projectId)?.folder || null;
    const out = await runWriter(projectId, folder, { item, doc, title, prompt, issue });
    if (!out?.runId) return null; // the owner kept the ended run's work: no writer, no editor
    if (cardId) window.DiscoveryRuns?.started(out.runId, { projectId, cardId, source: 'write-doc', item, doc });
    if (projectId && window.CurrentProject?.get() !== projectId) window.CurrentProject?.set?.(projectId, { redraw: false }); // the header follows
    docs.projectId = projectId || docs.projectId; showView('docs');
    await openDoc(item, doc, out.runId, { creating: true, projectId });
    if (docs.open) docs.open.title = title;
    return out.runId;
  };

  registerView({
    id: 'docs',
    nav: {
      label: 'Documents', area: 'plan' /* #351: a regular screen, no longer lab (#215) */, title: 'Write the intent and the spec of a work item with the writer',
      icon: window.Icons.icon('document'),
    },
    markup: () => `
      <section id="view-docs" class="view hidden">
        <div id="docs-list-area" aria-busy="true" class="docs-list-area">
          <div class="docs-list-main">
            <div class="page-head">
              <h1>${t('docs.documents')} <span class="muted small" id="docs-total"></span></h1>
              <button type="button" class="btn primary btn-icon" id="docs-new-trigger" data-testid="docs-new-trigger" disabled>${window.Icons.icon('plus')}${t('docs.home_add')}</button>
            </div>
            <dialog id="docs-new-item" class="docs-new-item" data-testid="docs-new-item" data-moment="idea" aria-labelledby="docs-new-heading"></dialog>
            ${DocsList.listBarHtml(docs.sort)}
            <div id="docs-list-tools" class="docs-list-tools"></div>
            <div id="docs-remote-news" class="docs-remote-news" data-testid="docs-remote-news" role="status" hidden></div>
            <p id="docs-list-error" class="error small"></p>
            <div id="docs-list" class="docs-list" data-testid="docs-list" role="tabpanel"></div>
            <div id="docs-intents" class="docs-list hidden" data-testid="docs-intents" role="tabpanel"></div>
          </div>
        </div>
        ${DocsPanels.editorHtml()}
      </section>`,
    mount() {
      $('#docs-list').onclick = onListClick;
      $('#docs-remote-news').onclick = remoteClick; // #799 the not-pushed line's link
      DocsList.bindHome(docs, renderList);
      // #319 the New item composer: Start runs the writer (runWriter) and the list shows the new item first
      DocsNewItem.mount({
        start: async (req) => {
          if (!docs.projectId) throw new Error(t('docs.choose_a_project_in_the_header')); return runWriter(docs.projectId, projectFolder(), req);
        },
        changed: () => refresh(),
        // #364 the item just started opens at once: the writer working there until its draft arrives (as writeDocForCard)
        open: async (item, doc, runId, { creating = false, title = '', events = [] } = {}) => {
          await openDoc(item, doc, runId, { creating, title });
          if (docs.open?.item !== item || docs.open.runId !== runId) return;
          for (const ev of events) await onRunEvent(ev); // sent before startRun answered
        },
        folder: () => docs.location?.folder || 'docs/work', // #259/#302 where the project's documents live
        items: () => docs.items,
      });
      $('#docs-intents').onclick = (e) => { const row = e.target.closest('[data-docs-intent]'); if (row) openIntent(row.dataset.docsIntent); };
      $('#docs-views').onclick = (e) => {
        const tab = e.target.closest('[data-docs-view]');
        if (!tab) return;
        $('#docs-list-more')?.removeAttribute?.('open');
        docs.view = tab.dataset.docsView === 'intents' ? 'intents' : 'items';
        DocsList.applyView(docs.view);
      };
      $('#docs-editor').addEventListener('click', onEditorClick);
      $('#docs-editor').addEventListener('click', (e) => {
        const options = $('#docs-toolbar-box details[open]');
        if (options && !options.contains(e.target)) options.open = false;
      });
      $('#docs-editor').addEventListener('pointerdown', (e) => { if (!e.target.closest('#docs-writer-drawer')) clearPassage(); });
      // the page has no script of its own: the selection is read from here
      $('#docs-reader').addEventListener('load', () => {
        const doc = $('#docs-reader').contentDocument; notes.markReader();
        doc?.addEventListener('pointerdown', clearPassage);
        const frame = $('#docs-reader');
        frame.readObserver?.disconnect();
        frame.style.height = '';
        if (doc?.body && window.ResizeObserver) {
          frame.readObserver = new ResizeObserver(() => {
            if (frame.contentDocument === doc && doc.body.offsetHeight) frame.style.height = Math.ceil(doc.body.getBoundingClientRect().height + 16) + 'px';
          });
          frame.readObserver.observe(doc.body);
        }
        doc?.addEventListener('mouseup', () => setTimeout(onReaderSelect, 0));
        doc?.addEventListener('keyup', (e) => { if (e.key !== 'Escape') onReaderSelect(); }); // #328 Esc's keyup never reopens it
        doc?.addEventListener('keydown', (e) => { if (!review.keydown(e)) writer.keydown(e); }); // #328 Esc closes the drawer, #362 Enter = Looks good
      });
      document.addEventListener('keydown', (e) => { if (docs.open && !$('#docs-editor-area')?.classList.contains('hidden') && !review.keydown(e)) writer.keydown(e); });
      api.onEvent?.((ev) => { onRunEvent(ev); });
    },
    // the menu's Documents entry goes back to the list (with its Items/Intents tabs) from an open document
    fromMenu() {
      if (!docs.open) return;
      requests.leave(docs.open); docs.open = null; run.stop(); interview.clear(); DocsConflict.clear();
      $('#docs-editor-area').classList.add('hidden');
      $('#docs-list-area').classList.remove('hidden');
      // #568 back on the Items tab: the document just left is a card there, never hidden behind the Intents tab
      docs.view = 'items'; DocsList.applyView('items');
    },
    show: () => { DocsNewItem.render(); startTimer(); return docs.open ? sync().then(() => reload()) : refresh(); }, // #652 brought first
  });
})();
