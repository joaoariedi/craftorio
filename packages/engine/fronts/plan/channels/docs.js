// Documents (#647, packages/engine/fronts/plan/domains/docs.js, craftorio-docs intents/2026-10-31-write-doc/spec.md): the work items'
// stage documents of a project's repository (docs/work/<item>/intent.md and spec.md, with their pt-BR
// translations where the project keeps them, #580 newDocShape), the only way the Documents screen reads or writes them. Each request of the editor
// is one commit (docs:apply-request), listed by docs:changes and undone one by one (docs:undo); the
// reviewer's queue is the changes not marked reviewed in the write-doc run's folder; docs:accept is
// the SDLC gate (Accept intent, Sign off spec) that changes the front matter and commits.
// Where they are written (spec R11): with a runId, the write-doc run's worktree, on the run's branch
// (`write-doc/<item>-<doc>-<runId>`, merged into the local base at the accept, merge: local); without
// a worktree (a simulated run, a folder without git) and without a run, the project's folder. The
// list adds the items of the write-doc runs in progress (their worktree's documents, with `runId`), and
// (#12) the state of the issues their `issue:` names, from the project's synced Backlog; (#363) a run's
// item without a title of its own (no document written yet) carries the run's `title` input, never the slug.
// The run's own steps are written here too, from its events, whether the screen is open or not: at
// its first step the document's skeleton (a new item) and the run's base commit
// (<runDir>/docs-base.json); at the end of `draft` the writer's draft, only when the run created the
// document (an existing one is never replaced whole: the writer edits it by request).
// A run stopped or failed leaves its commits on its branch, not merged (the worktree keeps them).
// #650 (spec R16): docs:intents lists every item's intent (the Intents tab); docs:read and docs:changes
// also read an item's maintain.md (written by the Monitor and the Night watch, areas/docs-maintain.js).
// #259 where the documents are: the project's docs setting (domains/project/docs-location.js), its own
// repository's docs/work by default, else another project's repository (craftorio-docs, `intents/`); a run's
// documents stay where it started (its `docs_folder` / `docs_repo` inputs).
// #652 the documents live on the remote when the location publishes (docs-location.js `push`, the person's setting or
// the manifest's team rule): each act made without a run (docs:create, docs:apply-draft, docs:apply-request, docs:undo,
// docs:accept) is one commit with the person's own git identity and one push (engine/docs-publish.js), its result
// gaining `publish: { status: 'pushed' | 'not_published' | 'conflict' | 'off', reason?, arrived? }`; docs:sync brings
// what the others published (the screen calls it on opening, on a document and every few minutes) and publishes what
// waits; docs:list's documents and docs:read carry `unpublished: { reason }` while an act waits (docs:list's also
// `conflict: true` while a section waits for an answer); docs:conflicts, docs:propose-join (the writer's joined text)
// and docs:resolve-conflict (Keep mine / Keep theirs / Join both) answer the same section changed on both sides. A
// write-doc run publishes when it ends (its local merge, then the same publish).
// #308 docs:location says where they are and whether the manifest's documents repository is missing (then
// docs:list and docs:intents are empty, never the product's own docs/work, and writes are refused).
// #319 docs:list also carries what the Documents card reads (DocModel.itemState): the intent's summary, a live
// write-doc run's state and its reviewer's score and notes, and docs.withDelivery's issues, Roadmap place, open PR and
// release; #331 an accepted plan's issues filed at its sign-off when its epic gave none (domains/plan-signoff.js
// withSignoffIssues). Limits (left out, never guessed): a build run, a merged PR waiting for a release, a stopped write-doc run,
// the spec's mockups.
// #859 a paused write-doc run (#368) is no longer live but keeps its worktree: docs:list lists its item (the newest run of
// the item, runStatus `paused`) and the editor's reads and writes go to that worktree; docs:accept waits for its Resume.
// #366 at the end of the `review` step the reviewer's output and the commits it read (<runDir>/docs-review.json):
// docs:changes returns it as `review` ({ visit, output, reviewed }), the verdict of a document opened later.
// #800 a writer's draft the lint refused is kept with its problems' messages (<runDir>/docs-draft.json): docs:list's item
// and docs:read of the run's document carry `draftRefused: { problems, at }` until a draft is written (docs:apply-draft
// with the run, the editor's Write the draft again), and the engine log names the problems.
// #894 the automatic review (#829) is applied fix by fix: a fix on a protected row, or with no counterpart in the other
// language, is left out; a protected row added, removed or moved refuses them all. The run's `document.review` event
// says it: { step_id, status: applied | partly_applied | not_applied | no_change, applied: [section], omitted:
// [{ section, reason, problems?, message? }], commit? }, section: a label (R27), a heading, `front matter` or `document`
// (all of it), reason: protected_text | protected_structure | translation_mismatch | document_changed | missing_base | missing_text | document_check | error.
// #897 the images attached to the run's inputs are saved and linked with its draft (docs-images.js), also by
// docs:apply-draft with the run; one that cannot be read is named in the engine log.

const fs = require('fs');
const os = require('os');
const { createHash } = require('crypto');
const path = require('path');
const docs = require('../domains/docs');
const planIssueJob = require('../domains/plan-issue-job');
const joiner = require('../domains/docs-join'); // #652 Join both
const runFiles = require('../domains/run-files');
const runs = require('@craftorio/engine/domains/run'); // #859 the paused write-doc runs
const signoff = require('../domains/plan-signoff');
const DocModel = require('@craftorio/shared/doc-model');
const { mergeReview } = require('@craftorio/shared/doc-automatic-review');
const Language = require('@craftorio/shared/language');
const { docsLocation } = require('@craftorio/engine/domains/project/docs-location');
const projects = require('@craftorio/engine/domains/project');
const publisher = require('@craftorio/engine/engine/docs-publish'); // #652
const { contentLanguage } = require('@craftorio/engine/engine/repository-language');
const { loadWorkflow } = require('@craftorio/engine/engine/workflow');
const releases = require('@craftorio/engine/domains/releases');
const roadmaps = require('@craftorio/engine/domains/roadmap/roadmap');
const { DOCS_FOLDER, docsTranslation } = require('@craftorio/engine/engine/work-item');
const { clientError, gitOut } = require('@craftorio/engine/service/common');
const schemas = require('@craftorio/engine/service/schemas');

const { args, INT, listOf, nullable, OBJECT, PROJECT_ID, RUN_ID, shape, STRING, text } = schemas;

const WORKFLOW = 'write-doc';
const BASE_FILE = 'docs-base.json';
const REVIEW_FILE = 'docs-review.json';
const DRAFT_FILE = 'docs-draft.json'; // #800 a refused draft
const AUTOMATIC_REVIEW_BASE = 'docs-automatic-review-base.json';
const ITEM = text(100);
const DOC = text(20);
const SHA = text(64);
// { lines: { start, end }, text }: the 1-based lines a request swaps in one file
const SWAP = shape({ lines: shape({ start: INT, end: INT }, ['start', 'end']), text: STRING }, ['lines', 'text']);
const RUN = nullable(RUN_ID);
const onDoc = (properties = {}, required = []) => args({ projectId: PROJECT_ID, item: ITEM, doc: DOC, runId: RUN, ...properties }, ['projectId', 'item', 'doc', ...required]);

// who accepts an intent or signs off a spec from this app
function owner() {
  try { return os.userInfo().username || 'owner'; } catch { return 'owner'; }
}

const gitName = (dir) => gitOut(dir, ['config', 'user.name']);

module.exports = (ctx) => {
  // #259 where the project's documents are ({ repo, folder }), or a client error for an unknown project
  const location = (projectId) => {
    let loc = null;
    try { loc = docsLocation(ctx.ws.projects, projectId); } catch (e) {
      if (/documents project/.test(e.message)) throw clientError(e.message);
      loc = null;
    }
    // #308 the manifest's documents repository is not a workspace project yet: the screen offers to add it
    if (loc?.missing) return loc;
    if (!loc?.repo) throw clientError(`Unknown project or a project without a folder: ${projectId}`);
    return loc;
  };
  // the repository folder the project's documents are in
  const repo = (projectId) => {
    const loc = location(projectId);
    if (loc.missing) throw clientError(`The documents live in ${loc.missingRepo}, not a workspace project yet: add it from the Documents screen.`);
    return loc.repo;
  };
  const runDir = (runId) => runFiles.runDir(ctx, runId);
  const liveRun = (runId) => (runId && ctx.active?.get?.(runId)) || null;
  const isDocRun = (r) => DocModel.isWriteDocRun(r) && !r.inputs?.refine_plan; // #741: the engine's one rule (runs.js isDocumentRun)
  // #859 a paused write-doc run (#368), ended and no longer live: { runId, paused, inputs, worktree } from its summary.json,
  // its worktree (kept for Resume) when it is still there; null for any other run
  const pausedRun = (runId) => {
    if (!runId || liveRun(runId) || (!ctx.runFolder && !ctx.ws?.runs)) return null;
    let s = null;
    try { s = JSON.parse(fs.readFileSync(path.join(runDir(runId), 'summary.json'), 'utf8')); } catch { return null; }
    if (s?.status !== 'paused' || !isDocRun({ workflow: s.workflow, inputs: s.inputs })) return null;
    const wd = s.worktree && !s.worktree.removed ? s.worktree.work_dir : null;
    return { runId, paused: s.paused || null, inputs: s.inputs || {}, worktree: wd && fs.existsSync(wd) ? { workDir: wd } : null };
  };
  // the run whose worktree holds the documents: a live one, else a paused one (#859)
  const keptRun = (runId) => liveRun(runId) || pausedRun(runId);
  // a run's worktree, else the documents' repository folder
  const dirOf = (projectId, runId) => keptRun(runId)?.worktree?.workDir || repo(projectId);
  // #652 the act lands in a run's worktree (published when the run ends), not in the documents' repository
  const inWorktree = (runId) => !!keptRun(runId)?.worktree?.workDir;
  const runFolderOf = (r) => r.worktree?.workDir || r.inputs?.docs_repo || r.inputs?.project_path || null;
  // #259 the documents folder: a run's own (where it started), else the project's
  const runDocsFolder = (r) => r?.inputs?.docs_folder || DOCS_FOLDER;
  const folderOf = (projectId, runId) => {
    const r = keptRun(runId);
    return r ? runDocsFolder(r) : location(projectId).folder;
  };
  // #652 the location whose documents are published (no run: a run's worktree publishes when the run ends), else null
  const publishing = (projectId) => {
    const loc = location(projectId);
    return loc.missing || !loc.push || !loc.repo ? null : loc;
  };
  const publishOpts = (loc) => ({ folder: loc.folder, own: !loc.separate });
  // #652 who published what: the item's title as docs:list gives it
  const titled = (loc, arrived) => {
    if (!arrived?.length) return [];
    let titles = new Map();
    try { titles = new Map(docs.listItems(loc.repo, { folder: loc.folder }).map((it) => [it.item, it.title])); } catch { /* none */ }
    return arrived.map((a) => ({ ...a, title: titles.get(a.item) || DocModel.itemLabel(a.item) }));
  };
  // #652 an act's result with its publish (the act committed in the documents' repository, dirOf: no run, or a run
  // without a worktree); only a publish waits on git, so an act with publishing off (or in a run's worktree, published
  // when the run ends) still answers at once
  function published(projectId, runId, result) {
    if (inWorktree(runId)) return result;
    const loc = location(projectId);
    if (loc.missing) return result;
    if (!loc.push) return { ...result, publish: { status: 'off' } };
    return publisher.publishAct(loc.repo, publishOpts(loc))
      .then((publish) => ({ ...result, publish: { ...publish, arrived: titled(loc, publish.arrived) } }));
  }
  // #652 Join both's writer: the project's write-doc writer_provider / writer_model defaults (none: docs-join's own)
  const writerOf = (projectId) => {
    try {
      const inputs = loadWorkflow(ctx.projectWorkflowFile(projectId, `${WORKFLOW}.yaml`)).inputs || {};
      return { provider: inputs.writer_provider?.default || undefined, model: inputs.writer_model?.default || undefined };
    } catch { return {}; }
  };
  // #652 the acts waiting to be published, by `<item>|<doc>`
  const unpublishedOf = (loc) => {
    if (!loc || loc.missing || !loc.push || !loc.repo) return new Map();
    return new Map(publisher.pending(loc.repo).map((p) => [`${p.item}|${p.doc}`, { reason: String(p.reason || '') }]));
  };
  // #652 the documents with a conflict waiting for an answer, by `<item>|<doc>`
  const conflictedOf = (loc) => {
    if (!loc || loc.missing || !loc.push || !loc.repo) return new Set();
    return new Set(publisher.conflicts(loc.repo).map((c) => `${c.item}|${c.doc}`));
  };
  const savedBase = (runId) => {
    try { return JSON.parse(fs.readFileSync(path.join(runDir(runId), BASE_FILE), 'utf8')); } catch { return null; }
  };

  // #319 a live run's state for the Documents card (DocModel.itemState): waiting at an open gate (its step),
  // else running (the step it is in, prevStepId); a status it does not have is left out, never guessed
  function runState(r) {
    const gate = r.pendingGates?.()?.[0];
    // the reviewer's score and how many notes (write-doc's review step), once it reviewed
    const review = r.ctx?.steps?.review?.output;
    const reviewed = Number.isFinite(review?.score) ? { review: { score: review.score, notes: Array.isArray(review.notes) ? review.notes.length : 0 } } : {};
    // #366 an edit gate that signs off (it opens after the review); a run started before #366 has Send to review there
    const signoff = gate?.step_id === 'edit' && (gate.choices || []).some((c) => c?.id === 'accept') ? { signoff: true } : {};
    if (gate?.step_id) return { runStatus: 'waiting', runStep: gate.step_id, gate: { step: gate.step_id, ...signoff }, ...reviewed };
    if (r.status !== 'running') return {};
    return { runStatus: 'running', ...(r.prevStepId ? { runStep: r.prevStepId } : {}) };
  }

  // the write-doc runs of the project in progress, with the item and the document each writes
  const docRuns = (projectId) => [...(ctx.active?.values?.() || [])]
    .filter((r) => isDocRun(r) && r.projectId === projectId && r.inputs?.item)
    .map((r) => ({ runId: r.runId, item: r.inputs.item, doc: r.inputs.document || 'intent', title: String(r.inputs.title || '').trim(), dir: runFolderOf(r), folder: runDocsFolder(r), state: runState(r) }));

  // #859 the project's paused write-doc runs, each the newest run of its item (a later run, a resume included, wins):
  // the same rows as docRuns, runStatus `paused`, their documents read from the kept worktree
  function pausedDocRuns(projectId) {
    if (!ctx.ws?.runs) return [];
    const newest = new Map(); // item → its newest write-doc run (listRuns: newest first)
    try {
      for (const r of runs.listRuns(ctx.ws.runs)) {
        if (r && isDocRun(r) && r.projectId === projectId && r.inputs?.item && !newest.has(r.inputs.item)) newest.set(r.inputs.item, r);
      }
    } catch { return []; }
    return [...newest.values()].filter((r) => r.status === 'paused').map((r) => pausedRun(r.runId)).filter(Boolean)
      .map((r) => ({ runId: r.runId, item: r.inputs.item, doc: r.inputs.document || 'intent', title: String(r.inputs.title || '').trim(), dir: runFolderOf(r), folder: runDocsFolder(r), state: { runStatus: 'paused', ...(r.paused?.step ? { runStep: r.paused.step } : {}) } }));
  }

  function listWithRuns(projectId) {
    const loc = location(projectId);
    if (loc.missing) return []; // #308 never the product's own docs/work
    const waiting = unpublishedOf(loc); // #652
    const clashing = conflictedOf(loc); // #652 a section changed on both sides: the card's badge
    const mark = (it, d) => {
      const key = `${it.item}|${d.doc}`;
      return { ...d, ...(waiting.has(key) ? { unpublished: waiting.get(key) } : {}), ...(clashing.has(key) ? { conflict: true } : {}) };
    };
    const marked = (it) => (waiting.size || clashing.size ? { ...it, docs: (it.docs || []).map((d) => mark(it, d)) } : it);
    const items = new Map(docs.listItems(loc.repo, { folder: loc.folder }).map((it) => [it.item, marked(it)]));
    for (const run of [...pausedDocRuns(projectId), ...docRuns(projectId)]) {
      const there = run.dir ? docs.listItems(run.dir, { folder: run.folder }).find((it) => it.item === run.item) : null;
      const date = DocModel.itemDate(run.item);
      const it = there || items.get(run.item) || { item: run.item, name: DocModel.itemLabel(run.item), ...(date ? { date } : {}), stage: run.doc, docs: [] };
      items.set(run.item, { ...it, ...(!it.title && run.title ? { title: run.title } : {}), runId: run.runId, runDoc: run.doc, ...run.state, ...refusedDraft(run.runId, run.doc) });
    }
    const synced = syncedBacklog(projectId);
    const listed = docs.withIssueStates([...items.values()].sort((a, b) => a.item.localeCompare(b.item)), synced);
    const onRoadmap = roadmapCheck(projectId);
    return withSignedOff(projectId, docs.withDelivery(listed, { backlog: synced, onRoadmap, releases: shippedReleases(projectId) }), synced, onRoadmap);
  }

  // #331 an accepted plan whose epic gave no issues: the ones its sign-off filed (<runDir>/plan-signoff.json,
  // channels/plan-signoff.js), so its card and editor never offer to create them again
  function withSignedOff(projectId, items, synced, onRoadmap) {
    const asked = items.filter((it) => !(Array.isArray(it.issues) && it.issues.length) && (it.docs || []).some((d) => d.doc === 'plan' && DocModel.isAcceptedStatus('plan', d.status)));
    if (!asked.length || !ctx.ws?.runs) return items;
    const placed = signoff.latestPlaced({ runsDir: ctx.ws.runs, runDir, projectId, items: asked.map((it) => it.item), keptDir: ctx.ws.backlog }); // #746 a plan approved with no run too
    if (!placed.size) return items;
    const known = new Map((Array.isArray(synced?.issues) ? synced.issues : []).map((i) => [Number(i?.number), String(i?.state || '').toLowerCase() || null]));
    return signoff.withSignoffIssues(items, placed, { onRoadmap, stateOf: (n) => known.get(n) || null });
  }

  // #319 whether an issue number is on the project's Roadmap, null without a workspace Backlog folder
  function roadmapCheck(projectId) {
    if (!ctx.ws?.backlog) return null;
    try {
      const on = roadmaps.issueStages(roadmaps.readRoadmap(ctx.ws.backlog, projectId));
      return (n) => on.has(n) || on.has(String(n));
    } catch { return null; }
  }

  // #319 the project's shipped releases (releases.json), [] without them
  function shippedReleases(projectId) {
    if (!ctx.ws?.releases) return [];
    try { return releases.readReleases(ctx.ws.releases, projectId)?.releases || []; } catch { return []; }
  }

  // #12 the project's Backlog as last synced (closed issues included), null without one: the items' issue states
  const syncedBacklog = (projectId) => runFiles.syncedBacklog(ctx, projectId);

  // #580 how a new document of the project starts: with the pt-BR translation's skeleton only where the project keeps
  // one (docsTranslation: its manifest's docs.translation, or the item has one), else the source alone in the
  // project's language (pt-BR: the Portuguese section names)
  // (`wanted`: the write-doc run's docs_translation input, the person's documents language)
  function newDocShape(projectFolder, dir, { item, doc, folder, wanted = null }) {
    const project = projectFolder || dir;
    const translated = !!docsTranslation({ project, docs: dir, folder, item, wanted });
    const lang = Language.repositoryCode(contentLanguage(project) || contentLanguage(dir) || '') || 'en';
    return { translated, lang };
  }
  const projectFolderOf = (projectId) => {
    try { return projects.readProject(ctx.ws.projects, projectId)?.folder || null; } catch { return null; }
  };

  // the run's first step: its branch, the skeleton of a new document and its base commit
  function prepareRun(r) {
    const dir = runFolderOf(r);
    const item = r.inputs.item;
    const doc = r.inputs.document || 'intent';
    const folder = runDocsFolder(r);
    if (r.worktree) docs.ensureBranch(dir, `write-doc/${item}-${doc}-${r.runId}`);
    let fresh = false;
    try { docs.readDoc(dir, { item, doc, folder }); } catch {
      // #182 the run's prompts read <docs_folder>/<inputs.item>/: the folder is the item as given (whoever started the run dated it)
      docs.createDoc(dir, { item, doc, title: r.inputs.title || item, exact: true, folder, ...newDocShape(r.inputs.project_path, dir, { item, doc, folder, wanted: r.inputs.docs_translation }) });
      fresh = true;
    }
    const base = gitOut(dir, ['rev-parse', 'HEAD']);
    fs.mkdirSync(runDir(r.runId), { recursive: true });
    fs.writeFileSync(path.join(runDir(r.runId), BASE_FILE), JSON.stringify({ base, fresh }, null, 2));
  }

  // the writer's draft of a document the run created, kept by the service whoever watches the run (a
  // turn paid for); an existing document stays as it is and the edit goes on from it
  function writeDraft(r, output) {
    if (!savedBase(r.runId)?.fresh) return;
    const dir = runFolderOf(r);
    const doc = r.inputs.document || 'intent';
    const { problems, missing } = docs.applyDraft(dir, { item: r.inputs.item, doc, source: output.source_text, translation: output.translation_text || null, folder: runDocsFolder(r), ...attachedImages(r.runId) });
    logMissing(r.inputs.item, missing);
    // #580 a draft refused (e.g. no translation for a document that keeps one) is said, not dropped in silence;
    // #800 with the problems' words, and kept for docs:list / docs:read (the editor says it, Write the draft again)
    const refusal = recordDraft(r.runId, doc, problems);
    if (refusal) console.error(`Documents: the draft of ${r.inputs.item} was not written: ${refusal.problems.join(' ')}`);
  }

  // #897 the images attached to the run's inputs, for the draft: a live run's, else (paused, stopped) the ones its first
  // event recorded. Those of a change request (a gate's feedback) are not inputs: they stay in the run
  function attachedImages(runId) {
    const recorded = () => runs.readRunRecord(runDir(runId)).events.find((ev) => ev.type === 'workflow.started');
    const attachments = (liveRun(runId) || recorded())?.attachments || {};
    return { images: Object.values(attachments).flat(), run: runId };
  }
  const logMissing = (item, missing = []) => {
    if (missing.length) console.error(`Documents: attached images of ${item} could not be read, so they are not saved with the document: ${missing.join(', ')}`);
  };

  const problemTexts = (problems) => problems.map((p) => String(typeof p === 'string' ? p : p?.message || JSON.stringify(p)));

  // #800 a refused draft of a run's document (<runDir>/docs-draft.json: { doc, problems: [their messages], at }), the
  // lint's problems ({ rule, message, line }) or applyDraft's own words; a draft written later removes it.
  // → the refusal kept, null when the draft was written
  function recordDraft(runId, doc, problems) {
    const file = path.join(runDir(runId), DRAFT_FILE);
    if (!problems?.length) { fs.rmSync(file, { force: true }); return null; }
    const refusal = { doc, problems: problemTexts(problems), at: new Date().toISOString() };
    fs.mkdirSync(runDir(runId), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(refusal, null, 2));
    return refusal;
  }
  // #800 what docs:list and docs:read add to a run's document: `draftRefused: { problems, at }` while its draft is refused
  const refusedDraft = (runId, doc) => {
    if (!runId) return {};
    try {
      const r = JSON.parse(fs.readFileSync(path.join(runDir(runId), DRAFT_FILE), 'utf8'));
      return r?.doc === doc && Array.isArray(r.problems) ? { draftRefused: { problems: r.problems, at: r.at || null } } : {};
    } catch { return {}; }
  };

  // Tie the automatic changes to the reviewed text, including its translation. If either
  // changed while the agents were working, keep the current version.
  function automaticReviewContext(r) {
    const dir = runFolderOf(r);
    const target = { item: r.inputs.item, doc: r.inputs.document || 'intent', folder: runDocsFolder(r) };
    const current = docs.readDoc(dir, target);
    const original = [current.source.markdown, current.translation?.markdown ?? null];
    const revision = createHash('sha256').update(JSON.stringify(original)).digest('hex');
    return { dir, target, original, revision };
  }

  // #894 fix by fix: the safe ones are written in one commit, the others left out with their reason
  // (@craftorio/shared/doc-automatic-review.js). → the fields of the run's `document.review` event
  const refusedReview = (reason, more = {}) => ({ status: 'not_applied', applied: [], omitted: [{ section: 'document', reason, ...more }] });
  function applyAutomaticReview(r, output) {
    const file = path.join(runDir(r.runId), AUTOMATIC_REVIEW_BASE);
    if (!fs.existsSync(file)) return refusedReview('missing_base');
    if (typeof output?.source_text !== 'string') return refusedReview('missing_text');
    const { dir, target, original, revision } = automaticReviewContext(r);
    if (fs.readFileSync(file, 'utf8') !== revision) return refusedReview('document_changed');
    const proposed = [output.source_text, output.translation_text || null];
    if ((proposed[1] === null) !== (original[1] === null)) return refusedReview('translation_mismatch');
    const { texts: [source, translation], applied, omitted } = mergeReview(original, proposed);
    if (!applied.length) return { status: omitted.length ? 'not_applied' : 'no_change', applied, omitted };
    let written;
    try { written = docs.applyDraft(dir, { ...target, source, translation }); } catch (e) {
      docs.restoreDoc(dir, { ...target, source: original[0], translation: original[1] });
      throw e;
    }
    if (written.problems.length) {
      const problems = problemTexts(written.problems);
      return { status: 'not_applied', applied: [], omitted: [...omitted, ...applied.map((section) => ({ section, reason: 'document_check', problems }))] };
    }
    return { status: omitted.length ? 'partly_applied' : 'applied', applied, omitted, ...(written.commit ? { commit: written.commit } : {}) };
  }

  // #894 every automatic_apply that finished says in the run's events what reached the document, what did not and why;
  // whatever the result, the run goes on to the edit with the last valid text
  function recordAutomaticReview(r, output) {
    let result;
    try { result = applyAutomaticReview(r, output); } catch (e) {
      console.error('Documents:', e.message);
      result = refusedReview('error', { message: e.message });
    }
    r.emitEvent('document.review', { step_id: 'automatic_apply', ...result });
  }

  // #366 the reviewer's verdict kept with the commits it read (the document's live changes when it finished, one undone
  // before is not in its text): the editor shows it when the document is opened later and tells the changes made
  // after it (docs:changes' `review`)
  function writeReview(r, ev) {
    const dir = runFolderOf(r);
    const reviewed = docs.listChanges(dir, { base: savedBase(r.runId)?.base || null, item: r.inputs.item, doc: r.inputs.document || 'intent', folder: runDocsFolder(r) }).filter((c) => !c.undone).map((c) => c.commit);
    fs.mkdirSync(runDir(r.runId), { recursive: true });
    fs.writeFileSync(path.join(runDir(r.runId), REVIEW_FILE), JSON.stringify({ visit: ev.visit ?? null, output: ev.output, reviewed }, null, 2));
  }
  // the verdict docs:changes returns: the recorded one, else the live run's review step (no commits: not recorded)
  function savedReview(runId) {
    try { return JSON.parse(fs.readFileSync(path.join(runDir(runId), REVIEW_FILE), 'utf8')); } catch { /* not recorded */ }
    const st = liveRun(runId)?.ctx?.steps?.review;
    return st?.output ? { visit: st.visits ?? null, output: st.output } : null;
  }

  function onRunEvent(ev) {
    const r = ev && liveRun(ev.run_id);
    if (!isDocRun(r) || !r.inputs?.item || !runFolderOf(r)) return;
    try {
      if (ev.type === 'step.started' && !savedBase(r.runId)) prepareRun(r);
      else if (ev.type === 'step.finished' && ev.step_id === 'draft' && typeof ev.output?.source_text === 'string') writeDraft(r, ev.output);
      else if (ev.type === 'step.started' && ev.step_id === 'automatic_review') {
        fs.writeFileSync(path.join(runDir(r.runId), AUTOMATIC_REVIEW_BASE), automaticReviewContext(r).revision);
      }
      else if (ev.type === 'step.finished' && ev.step_id === 'automatic_apply' && !ev.error) recordAutomaticReview(r, ev.output);
      else if (ev.type === 'step.finished' && ev.step_id === 'review' && ev.output && !ev.error) writeReview(r, ev);
      else if (ev.type === 'workflow.finished') publishRun(r);
    } catch (e) { console.error('Documents:', e.message); }
  }
  // #652 a write-doc run publishes when it ends: its branch merged into the local base, the base's acts go to the
  // remote (a conflict waits on the Documents screen's conflict screen, like an act's)
  function publishRun(r) {
    const loc = r.projectId ? publishing(r.projectId) : null;
    if (!loc || process.env.CRAFTORIO_SIMULATION_ONLY === '1') return;
    publisher.publishAct(loc.repo, publishOpts(loc)).then((p) => {
      if (p.status !== 'pushed') console.error(`Documents: ${r.inputs.item} not published: ${p.reason}`);
    }, (e) => console.error('Documents:', e.message));
  }
  ctx.events?.on?.('run:event', onRunEvent);

  function needsSignoff(run) {
    return DocModel.isDocItemRun(run) && run.wf?.steps?.some((step) => step.id === 'automatic_review');
  }

  function requireAnswers(current) {
    if (DocModel.decisionCount(current.source.markdown) || DocModel.decisionCount(current.translation?.markdown)) {
      throw clientError('Answer all required product questions before signing off.');
    }
  }

  ctx.verifyDocumentApproval = (run, gate, answer) => {
    if (answer !== 'accept' || gate.step_id !== 'edit' || !needsSignoff(run)) return;
    const { item, document: doc = 'intent' } = run.inputs;
    const current = docs.readDoc(runFolderOf(run), { item, doc, folder: runDocsFolder(run) });
    requireAnswers(current);
    if (!DocModel.isAcceptedStatus(doc, current.status)) throw clientError('Sign off the document in Documents.');
  };

  const planIssues = planIssueJob.create(ctx, { location, projectFolderOf });
  const planIssueParams = { projectId: PROJECT_ID, item: ITEM };
  return [
    {
      channel: 'docs:refine-plan-issues',
      method: 'refinePlanIssues',
      params: ['projectId', 'item', 'language', 'epic'],
      schema: { params: args({ ...planIssueParams, language: nullable(text(20)), epic: nullable(OBJECT) }, ['projectId', 'item']), result: OBJECT },
      fn: (params) => planIssues.start(params),
    },
    {
      channel: 'docs:plan-issue-progress',
      method: 'planIssueProgress',
      params: ['projectId', 'item'],
      schema: { params: args(planIssueParams, ['projectId', 'item']), result: nullable(OBJECT) },
      fn: (params) => planIssues.progress(params),
    },
    // the project's work items with their documents' status and stage, and the runs writing them
    {
      channel: 'docs:list',
      method: 'listDocItems',
      params: ['projectId'],
      schema: { params: args({ projectId: PROJECT_ID }, ['projectId']), result: listOf(OBJECT) },
      fn: ({ projectId }) => listWithRuns(projectId),
    },
    // #650 every item's intent with its status and its link back (`from`, an incident's maintain.md): the
    // Documents' Intents tab; an intent a write-doc run writes is read from its worktree (accepted there
    // before the run merges it), with `runId`
    {
      channel: 'docs:intents',
      method: 'listDocIntents',
      params: ['projectId'],
      schema: { params: args({ projectId: PROJECT_ID }, ['projectId']), result: listOf(OBJECT) },
      fn: ({ projectId }) => {
        const loc = location(projectId);
        if (loc.missing) return [];
        const rows = new Map(docs.listIntents(loc.repo, { folder: loc.folder }).map((i) => [i.item, i]));
        for (const run of docRuns(projectId)) {
          const there = run.doc === 'intent' && run.dir ? docs.listIntents(run.dir, { folder: run.folder }).find((i) => i.item === run.item) : null;
          if (there) rows.set(run.item, { ...there, runId: run.runId });
        }
        return [...rows.values()].sort((a, b) => a.item.localeCompare(b.item));
      },
    },
    // #308 where the project's documents are (docs-location.js: source settings / manifest / default), with
    // `missing` and `missingRepo` when the manifest's documents repository is not a workspace project yet.
    // #799 `ahead`: publishing off on a separate repository with an origin, the documents commits origin/<base>
    // lacks (no fetch: the screen says they are on this computer only); absent otherwise (no origin: no origin/<base>),
    // never 0 by default
    {
      channel: 'docs:location',
      method: 'docsLocation',
      params: ['projectId'],
      schema: { params: args({ projectId: PROJECT_ID }, ['projectId']), result: OBJECT },
      fn: ({ projectId }) => {
        const loc = location(projectId);
        if (loc.missing || loc.push || loc.mode !== 'repo' || !loc.separate || !loc.repo) return loc;
        return publisher.ahead(loc.repo, { folder: loc.folder }).then((n) => (n === null ? loc : { ...loc, ahead: n }), () => loc);
      },
    },
    // one document and its translation, as markdown (a run's: from its worktree)
    {
      channel: 'docs:read',
      method: 'readDoc',
      params: ['projectId', 'item', 'doc', 'runId'],
      schema: { params: onDoc(), result: OBJECT },
      fn: ({ projectId, item, doc, runId }) => {
        const read = docs.readDoc(dirOf(projectId, runId), { item, doc, folder: folderOf(projectId, runId) });
        const waits = inWorktree(runId) ? null : unpublishedOf(location(projectId)).get(`${read.item}|${doc}`); // #652
        const said = { ...read, ...refusedDraft(runId, doc) }; // #800 the run's draft refused
        return waits ? { ...said, unpublished: waits } : said;
      },
    },
    // a new document from the playbook's skeleton (a new item: its intent), one commit
    {
      channel: 'docs:create',
      method: 'createDoc',
      params: ['projectId', 'item', 'doc', 'title', 'runId'],
      schema: { params: onDoc({ title: nullable(STRING) }), result: OBJECT },
      fn: ({ projectId, item, doc, title, runId }) => {
        const dir = dirOf(projectId, runId);
        const folder = folderOf(projectId, runId);
        return published(projectId, runId, docs.createDoc(dir, { item, doc, title: title || item, folder, ...newDocShape(projectFolderOf(projectId), dir, { item, doc, folder }) }));
      },
    },
    // the writer's whole draft, written only when it passes the machine lint
    {
      channel: 'docs:apply-draft',
      method: 'applyDocDraft',
      params: ['projectId', 'item', 'doc', 'source', 'translation', 'runId'],
      schema: { params: onDoc({ source: STRING, translation: nullable(STRING) }, ['source']), result: OBJECT },
      fn: ({ projectId, item, doc, source, translation, runId }) => {
        const images = runId ? attachedImages(runId) : {}; // #897
        const { missing, ...result } = docs.applyDraft(dirOf(projectId, runId), { item, doc, source, translation, folder: folderOf(projectId, runId), ...images });
        logMissing(item, missing);
        if (runId) recordDraft(runId, doc, result.problems); // #800 Write the draft again: written, or refused again
        return published(projectId, runId, result);
      },
    },
    // one request: the lines swapped in the source and its translation, one commit
    {
      channel: 'docs:apply-request',
      method: 'applyDocRequest',
      params: ['projectId', 'item', 'doc', 'messageId', 'request', 'source', 'translation', 'runId'],
      schema: { params: onDoc({ messageId: text(200), request: nullable(STRING), source: SWAP, translation: nullable(SWAP) }, ['messageId', 'source']), result: OBJECT },
      fn: ({ projectId, item, doc, messageId, request, source, translation, runId }) => published(projectId, runId, docs.applyRequest(dirOf(projectId, runId), { item, doc, messageId, request, source, translation, folder: folderOf(projectId, runId) })),
    },
    // the changes by request, newest last; `base` the commit the run started from (the run's own by default)
    {
      channel: 'docs:changes',
      method: 'listDocChanges',
      params: ['projectId', 'item', 'doc', 'base', 'runId'],
      schema: { params: args({ projectId: PROJECT_ID, item: nullable(ITEM), doc: nullable(DOC), base: nullable(SHA), runId: RUN }, ['projectId']), result: OBJECT },
      fn: ({ projectId, item, doc, base, runId }) => {
        const dir = dirOf(projectId, runId);
        const folder = folderOf(projectId, runId);
        const from = base || (runId ? savedBase(runId)?.base : null) || null;
        const changes = docs.listChanges(dir, { base: from, item, doc, folder });
        const pending = runId ? docs.unreviewed(dir, runDir(runId), { base: from, item, doc, folder }).map((c) => c.commit) : [];
        const review = runId ? savedReview(runId) : null; // #366
        return { changes, unreviewed: pending, base: from, ...(review ? { review } : {}) };
      },
    },
    // undo one request: a revert commit, the later requests stay
    {
      channel: 'docs:undo',
      method: 'undoDocChange',
      params: ['projectId', 'commit', 'runId'],
      schema: { params: args({ projectId: PROJECT_ID, commit: SHA, runId: RUN }, ['projectId', 'commit']), result: OBJECT },
      fn: ({ projectId, commit, runId }) => published(projectId, runId, docs.undoChange(dirOf(projectId, runId), { commit })),
    },
    // the reviewer saw this change: it leaves the run's unreviewed queue
    {
      channel: 'docs:mark-reviewed',
      method: 'markDocReviewed',
      params: ['runId', 'commit'],
      schema: { params: args({ runId: RUN_ID, commit: SHA }, ['runId', 'commit']), result: OBJECT },
      fn: ({ runId, commit }) => { docs.markReviewed(runDir(runId), commit); return { commit }; },
    },
    // #671 the source before a change by request and at it, for the Diff tab's sections
    {
      channel: 'docs:read-at',
      method: 'readDocAt',
      params: ['projectId', 'item', 'doc', 'commit', 'runId'],
      schema: { params: onDoc({ commit: SHA }, ['commit']), result: OBJECT },
      fn: ({ projectId, item, doc, commit, runId }) => docs.readAt(dirOf(projectId, runId), { item, doc, commit, folder: folderOf(projectId, runId) }),
    },
    // the SDLC gate: Accept intent / Sign off spec, the front matter of both languages, one commit
    {
      channel: 'docs:accept',
      method: 'acceptDoc',
      params: ['projectId', 'item', 'doc', 'runId'],
      schema: { params: onDoc(), result: OBJECT },
      // the approver: the repository's git identity, else the person at this machine
      fn: ({ projectId, item, doc, runId }) => {
        const dir = dirOf(projectId, runId);
        const target = { item, doc, folder: folderOf(projectId, runId) };
        const run = runId ? liveRun(runId) : null;
        if (pausedRun(runId)) throw clientError('Resume the paused run before signing off the document.'); // #859 its gate is the run's
        if (needsSignoff(run) && ![...run.approvals.values()].some(({ gate }) => gate.step_id === 'edit')) {
          throw clientError('Wait for the document to be ready before signing off.');
        }
        requireAnswers(docs.readDoc(dir, target));
        return published(projectId, runId, docs.acceptDoc(dir, { ...target, approver: gitName(dir) || owner() }));
      },
    },
    // #652 what the others published, brought (fetched, the copy moved forward) and the acts waiting published: the
    // screen calls it on opening, on a document and every few minutes; one fetch at a time per repository, no agent;
    // never throws (error: why the remote did not answer)
    {
      channel: 'docs:sync',
      method: 'syncDocs',
      params: ['projectId'],
      schema: { params: args({ projectId: PROJECT_ID }, ['projectId']), result: OBJECT },
      fn: async ({ projectId }) => {
        const loc = publishing(projectId);
        if (!loc) return { arrived: [], published: [], off: true };
        const synced = await publisher.syncDocs(loc.repo, publishOpts(loc));
        return { ...synced, arrived: titled(loc, synced.arrived) };
      },
    },
    // #652 the sections changed on both sides, one entry each: { item, doc, section, mine: { text }, theirs: { text,
    // author, at } }, kept in the copy until answered
    {
      channel: 'docs:conflicts',
      method: 'listDocConflicts',
      params: ['projectId'],
      schema: { params: args({ projectId: PROJECT_ID }, ['projectId']), result: listOf(OBJECT) },
      fn: ({ projectId }) => {
        const loc = publishing(projectId);
        return loc ? publisher.conflicts(loc.repo).map(({ item, doc, section, mine, theirs }) => ({ item, doc, section, mine, theirs })) : [];
      },
    },
    // #652 Join both: the writer's one text of the section with both versions' ideas (domains/docs-join.js, one turn;
    // simulated: the two versions one after the other), shown to the person to edit and approve; nothing is written
    {
      channel: 'docs:propose-join',
      method: 'proposeDocJoin',
      params: ['projectId', 'item', 'doc', 'section'],
      schema: { params: args({ projectId: PROJECT_ID, item: ITEM, doc: DOC, section: text(200) }, ['projectId', 'item', 'doc', 'section']), result: OBJECT },
      fn: async ({ projectId, item, doc, section }) => {
        const loc = publishing(projectId);
        const found = loc ? publisher.conflicts(loc.repo).find((c) => c.item === item && c.doc === doc && c.section === section) : null;
        if (!found) throw clientError(`No conflict on ${section} of the ${doc} of ${item}.`);
        const language = contentLanguage(loc.repo) || 'en';
        return joiner.proposeJoin({
          conflict: found, cwd: loc.repo, language, simulated: process.env.CRAFTORIO_SIMULATION_ONLY === '1', projectId,
          ...writerOf(projectId),
          usageFile: ctx.ws?.root ? path.join(ctx.ws.root, 'docs', 'join-usage.jsonl') : null,
        });
      },
    },
    // #652 the answer to one conflict: mine (the person's version on top of the other), theirs (the person's change
    // dropped), join (`text`, the section the writer proposed and the person approved); never forced
    {
      channel: 'docs:resolve-conflict',
      method: 'resolveDocConflict',
      params: ['projectId', 'item', 'doc', 'section', 'choice', 'text'],
      schema: { params: args({ projectId: PROJECT_ID, item: ITEM, doc: DOC, section: text(200), choice: text(10), text: nullable(STRING) }, ['projectId', 'item', 'doc', 'section', 'choice']), result: OBJECT },
      fn: async ({ projectId, item, doc, section, choice, text: joined }) => {
        const loc = publishing(projectId);
        if (!loc) throw clientError('The documents of this project are not published: there is no conflict to answer.');
        if (!publisher.CHOICES.includes(choice)) throw clientError(`Not an answer: ${choice} (${publisher.CHOICES.join(', ')}).`);
        if (choice === 'join' && !String(joined || '').trim()) throw clientError('Join both needs the joined section.');
        const out = await publisher.resolveConflict(loc.repo, { ...publishOpts(loc), item, doc, section, choice, text: joined ?? null });
        return { ...out, publish: { ...out.publish, arrived: titled(loc, out.publish.arrived) } };
      },
    },
  ];
};
