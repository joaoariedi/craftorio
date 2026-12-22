// @ts-check
// Runs plan-to-issues on signed Documents and files the validated draft. The kept sign-off
// checkpoints the draft, issue numbers and final edits so a retry resumes filing without a model turn.
// #938 the mockups the spec cites are read before that turn (plan-issue-mockups.js): one nobody else could open stops the
// job with an error, never the fallback, so Create issues reads the documents again.
const { createHash } = require('crypto');
const path = require('path');
const DocModel = require('@craftorio/shared/doc-model');
const Language = require('@craftorio/shared/language');
const { expectedSection } = require('@craftorio/shared/city-impact');
const backlog = require('@craftorio/engine/domains/backlog/backlog');
const issueFiling = require('@craftorio/engine/domains/backlog/issue-filing');
const projects = require('@craftorio/engine/domains/project');
const { readRunSummary } = require('@craftorio/engine/domains/run');
const workspace = require('@craftorio/engine/domains/workspace');
const simulation = require('@craftorio/engine/engine/simulation');
const {
  BUNDLED_WORKFLOWS_DIR,
  clientError,
  gitOut,
} = require('@craftorio/engine/service/common');
const docs = require('./docs');
const draft = require('./plan-issue-draft');
const { epicBody, legacyEpic } = require('./plan-issue-epic');
const { blockedMessage, readMockups } = require('./plan-issue-mockups');
const runFiles = require('./run-files');
const signoff = require('./plan-signoff');

const activeStates = ['starting', 'refining', 'filing'];
const digest = (text) => createHash('sha256').update(text).digest('hex');
const conflictKey = ({ document, reference, signedText }) => JSON.stringify([document, reference, signedText]);
/** @typedef {{ status: string, error?: string | null, summary?: Record<string, any> }} Finished */

function create(ctx, { location, projectFolderOf }) {
  const pending = new Map();
  const keyOf = (dir, projectId, item) => JSON.stringify([dir, projectId, item]);
  const getRecord = (dir, projectId, item) => signoff.readKept(dir, projectId)[item];

  function publicState(record) {
    if (record?.result) return { state: 'done', record };
    const job = record?.refinement;
    if (!job) return null;
    return { state: job.state, count: Object.keys(job.numbers || {}).length, total: job.draft?.stages.flatMap((stage) => stage.issues).length || 0, error: job.error || null,
      ...(job.state === 'conflict' ? { conflicts: job.conflicts || [] } : {}) };
  }

  function progress({ projectId, item }) {
    const dir = ctx.ws.backlog;
    const record = getRecord(dir, projectId, item);
    const state = publicState(record);
    if (state && activeStates.includes(state.state) && !pending.has(keyOf(dir, projectId, item))) {
      const runId = record.refinement.refineRunId;
      if (state.state === 'refining' && runId) {
        if (ctx.active?.get?.(runId)) return state;
        try {
          const summary = readRunSummary(runFiles.runDir(ctx, runId));
          if (summary?.status === 'success') return start({ projectId, item, language: record.choices.language, epic: null });
        } catch { /* the run's folder can be removed before this read */ }
      }
      const error = 'Issue creation was interrupted. Try again to continue.';
      if (record.refinement.conflicts) return { ...state, state: 'conflict', conflicts: record.refinement.conflicts, error };
      return { ...state, state: 'error', error };
    }
    return state;
  }

  function start({ projectId, item, language, epic }) {
    if (!DocModel.isItemName(item)) throw clientError('Invalid work item.');
    const ws = ctx.ws;
    const dir = ws.backlog;
    const key = keyOf(dir, projectId, item);
    const saved = getRecord(dir, projectId, item);
    if (saved?.result || pending.has(key) || (saved?.refinement?.state === 'refining' && ctx.active?.get?.(saved.refinement.refineRunId))) return publicState(saved);
    const placed = signoff.latestPlaced({ runsDir: ws.runs, runDir: (id) => runFiles.runDir(ctx, id), projectId, items: [item] }).get(item);
    if (placed?.result) return publicState(placed);

    const loc = location(projectId);
    if (loc.missing) throw clientError('Add the documents repository before creating issues.');
    const plan = docs.readDoc(loc.repo, { item, doc: 'plan', folder: loc.folder });
    if (!DocModel.isAcceptedStatus('plan', plan.status)) throw clientError('Sign off the plan before creating issues.');
    const project = projects.readProject(ws.projects, projectId);
    const folder = projectFolderOf(projectId);
    if (!project || !folder) throw clientError('The project has no folder.');
    const backlogData = runFiles.syncedBacklog(ctx, projectId);
    const settings = workspace.readSettings(ws);
    const repository = projects.readManifest(folder).language;
    const issuesLanguage = Language.issuesLanguage(repository ? { language: { repository } } : { ...settings, language: { ...settings.language, issues: language || settings.language?.issues } });
    const chosenEpic = epic?.isNew === false && (backlogData?.epics || []).find((entry) => entry.number === Number(epic.number) && !!entry.local === !!epic.local);
    const title = DocModel.frontMatter(plan.source.markdown).title || DocModel.itemLabel(item);
    const refinement = saved?.refinement || { numbers: {}, finalized: [], epic: chosenEpic ? signoff.refOf(chosenEpic) : null };
    const record = { ...saved, projectId, item, choices: { epic: { title }, stage: 'none', language: issuesLanguage, execution: 'each' }, refinement };
    const save = () => signoff.writeKept(dir, projectId, record);
    const mock = simulation.simulationOnly();
    const remote = !!project.repo && !mock;
    const target = { repo: backlogData?.repo || project.repo, platform: backlog.platformOf(project, backlogData?.platform || settings.backlogPlatform) };
    const update = (state, error = null) => { Object.assign(refinement, { state, error }); save(); };
    const holdConflict = (conflicts, error = null) => {
      refinement.conflicts = conflicts;
      refinement.refineRunId = null;
      update('conflict', error);
    };
    update(refinement.draft ? 'filing' : 'starting');

    async function createEpic(data, createIssue, footer) {
      if (refinement.epic) return;
      if (!refinement.epicDraft) {
        let intent = null;
        if (!data.epic) {
          try { intent = docs.readDoc(loc.repo, { item, doc: 'intent', folder: loc.folder }); }
          catch { /* A saved draft can outlive its intent document. */ }
        }
        refinement.epicDraft = data.epic || legacyEpic({ title, intent, plan, language: data.language });
        save();
      }
      const body = epicBody({ epic: refinement.epicDraft, draft: data, file: plan.source.file, numbers: null });
      refinement.epic = await createIssue({ title: refinement.epicDraft.title, body, labels: ['epic'], key: `${item}/epic`, footer });
      save();
    }

    async function finalizeEpic(data, numbers, footer) {
      if (!refinement.epicDraft || refinement.epicFinalized) return;
      const body = epicBody({ epic: refinement.epicDraft, draft: data, file: plan.source.file, numbers });
      await issueFiling.replaceBody({ dir, projectId, target, issue: refinement.epic, body, parent: null, footer });
      refinement.epicFinalized = true;
      save();
    }

    const runRefinement = async (input, base) => {
      let previous = null;
      if (refinement.refineRunId && !refinement.conflicts) {
        try { previous = readRunSummary(runFiles.runDir(ctx, refinement.refineRunId)); } catch { /* the run was removed */ }
      }
      /** @type {Finished | null} */
      let event = previous?.status === 'success' ? { status: previous.status, summary: previous } : null;
      if (!event) {
        let end;
        /** @type {Promise<Finished>} */
        const finished = new Promise((resolve) => { end = resolve; });
        const run = await ctx.startWorkflowRun({ file: path.join(BUNDLED_WORKFLOWS_DIR, 'write-doc.yaml'), projectId, mock, onFinished: end,
          inputs: { refine_plan: true, item, document: 'plan', title, project_path: folder, base_branch: base,
            plan_issue_context: JSON.stringify(input) } });
        refinement.refineRunId = run.runId;
        update('refining');
        event = await finished;
      }
      if (event.status !== 'success') throw new Error(event.error || 'The plan-to-issues run did not finish.');
      return event;
    };

    const rememberConflicts = (conflicts, basis, sources) => {
      const recorded = new Map((refinement.conflicts || []).map((conflict) => [conflictKey(conflict), conflict]));
      refinement.conflictBases ||= {};
      refinement.conflictSources ||= {};
      for (const [name, hash] of Object.entries(basis.documents)) refinement.conflictSources[hash] = sources[name];
      for (const conflict of conflicts) {
        const key = conflictKey(conflict);
        refinement.conflictBases[key] ||= basis;
        recorded.set(key, conflict);
      }
      return holdConflict([...recorded.values()]);
    };

    const refine = async () => {
      let result;
      let basis;
      let blocked = false;
      try {
        const signed = ['intent', 'spec'].map((kind) => docs.readDoc(loc.repo, { item, doc: kind, folder: loc.folder }));
        if (signed.some((document) => !DocModel.isAcceptedStatus(document.doc, document.status))) throw new Error('The intent and spec must be signed off.');
        const base = projects.projectBaseBranchNow(project, gitOut, folder);
        if (!base) throw new Error('Set the project base branch before refining issues.');
        const records = loc.docsProjectId ? [projects.readProject(ws.projects, loc.docsProjectId), project] : [project];
        const mockups = await readMockups({ spec: signed[1].source.markdown, itemDir: path.posix.dirname(signed[1].source.file), repo: loc.repo, records });
        blocked = mockups.problems.length > 0;
        if (blocked) throw new Error(blockedMessage(mockups.problems));
        const maxParallel = ctx.runSlots?.(projectId)?.max || 1;
        const sources = Object.fromEntries([...signed, plan].map((document) => [document.doc, document.source.markdown]));
        const documents = Object.fromEntries(Object.entries(sources).map(([name, text]) => [name, digest(text)]));
        const previousConflicts = refinement.conflicts?.map((conflict, index) => ({ id: index + 1, ...conflict }));
        const input = { ...sources, previous_conflicts: previousConflicts,
          ...(mockups.images.length ? { mockups: mockups.images.map(({ name, file, requirements }) => ({ image: name, file: /^https?:/i.test(file) ? file : path.join(loc.repo, file), requirements })) } : {}),
          settings: { maxParallel, sequential: maxParallel === 1, language: issuesLanguage },
          backlog: (backlogData?.issues || []).filter((issue) => issue.state === 'open').map((issue) => ({ number: issue.number, title: issue.title, files: expectedSection(issue.body) || [] })),
          active: [...(ctx.active?.values?.() || [])].filter((run) => run.projectId === projectId)
            .map((run) => ({ issues: (run.issues || []).map((issue) => issue.number), title: run.inputs?.title || null })),
        };
        const actualSha = mock ? gitOut(folder, ['rev-parse', '--verify', 'HEAD']) : null;
        const event = await runRefinement(input, base);
        result = event.summary?.steps?.plan_to_issues?.output;
        const sha = event.summary?.worktree?.commit || actualSha;
        basis = { documents, sha };
        const conflicts = draft.conflictsOf(result);
        if (conflicts.length) return rememberConflicts(conflicts, basis, sources);
        if (previousConflicts) draft.assertReconciliations(result, previousConflicts.map((conflict) => refinement.conflictBases?.[conflictKey(conflict)]), {
          basis, unidentifiedBasis: refinement.unidentifiedBasis, sources, oldSources: refinement.conflictSources,
          readCode: (commit, file) => gitOut(folder, ['show', commit + ':' + file]),
        });
        refinement.draft = draft.normalizeDraft(result, {
          requirements: draft.requirementsOf(signed[1].source.markdown), language: issuesLanguage, plan: plan.source.markdown, mockups: mockups.images, sources,
          stamp: { date: DocModel.localDay(), base: event.summary?.worktree?.base || base, sha },
        });
        delete refinement.conflicts;
        delete refinement.conflictBases;
        delete refinement.conflictSources;
        delete refinement.unidentifiedBasis;
        return true;
      } catch (error) {
        if (refinement.conflicts || draft.reportsConflicts(result)) {
          if (!refinement.conflicts) refinement.unidentifiedBasis = basis;
          return holdConflict(refinement.conflicts || [], error.message);
        }
        update(blocked ? 'error' : 'fallback', error.message);
      }
    };

    const work = async () => {
      if (!refinement.draft && !await refine()) return;
      update('filing');
      const createIssue = async (values) => (await issueFiling.create({ dir, projectId, target, remote, requireLabels: true, ...values })).created;
      const data = refinement.draft;
      const footer = draft.footerOf(data);
      await createEpic(data, createIssue, footer);
      const { numbers } = refinement;
      const parent = refinement.epic.number;
      const ordered = data.stages.flatMap((stage) => stage.issues);
      for (const issue of ordered) {
        if (Object.hasOwn(numbers, issue.key)) continue;
        numbers[issue.key] = await createIssue({ title: issue.title, labels: issue.labels, parent, key: `${item}/refined/${issue.key}`,
          body: draft.issueBody(data, issue, numbers), footer });
        save();
      }
      for (const issue of ordered) {
        if (refinement.finalized.includes(issue.key)) continue;
        const blocks = ordered.filter((other) => other.dependsOn.includes(issue.key)).map((other) => numbers[other.key].number);
        if (blocks.length) await issueFiling.replaceBody({ dir, projectId, target, issue: numbers[issue.key], body: draft.issueBody(data, issue, numbers, blocks), parent, footer });
        refinement.finalized.push(issue.key);
        save();
      }
      await finalizeEpic(data, numbers, footer);
      const stages = data.stages.map(({ phase, name, issues }) => ({ phase, name, issues: issues.map((issue) => ({
        ...numbers[issue.key], complexity: issue.complexity, impact: issue.impact, provisional: !!issue.provisional,
        dependsOn: issue.dependsOn.map((key) => numbers[key].number),
      })) }));
      const coverage = data.requirements.map((requirement) => ({ requirement, issues: ordered.filter((issue) => issue.requirements.includes(requirement)).map((issue) => numbers[issue.key]) }));
      const assumptions = data.questions.map((question) => ({ ...question, issues: question.issues.map((key) => numbers[key]) }));
      const created = stages.flatMap((stage) => stage.issues).map(signoff.refOf);
      Object.assign(record, { refinement: { state: 'done' }, filed: created, result: { created, epic: refinement.epic, stage: null, stages, coverage, assumptions, ...(data.suggestions?.length ? { suggestions: data.suggestions } : {}) } });
      save();
    };

    const job = Promise.resolve().then(work).catch((error) => {
      try { update('error', error.message); } catch (recordError) { console.error('Plan issue filing:', recordError.message); }
    }).finally(() => pending.delete(key));
    pending.set(key, job);
    return publicState(record);
  }

  return { progress, start };
}

module.exports = { create };
