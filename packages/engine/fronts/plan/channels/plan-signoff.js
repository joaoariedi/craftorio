// @ts-check
// #331 Plan sign-off (design frame C5b): what the Documents screen chose at a plan's approval gate, and what it
// finished once write-doc's file_issues step (workflows/write-doc.yaml) filed the plan's issues.
// - docs:signoff-choose { runId, choices: { epic: { id } | { title }, stage: 'new' | 'next' | 'none', language,
//   execution?: 'each' | 'together' (#376 the plan's recommendation: one roadmap item per issue or one for all) } }:
//   kept in <runDir>/plan-signoff.json before the accept (docs.js answerGate), with the run's project and item;
//   nothing else is written;
// - at file_issues' end (the run's event, whether the screen is open or not; a failed visit's event is ignored, the
//   next visit's counts) the created issues go under the epic and onto the roadmap (domains/plan-signoff.js
//   placePlanIssues; the project's default workflow for each item; the project's synced epics and platform). No
//   issue created (every step already filed): nothing is done. #833 the small issues share an item up to the Product
//   Owner's largest group (its saved calibration and cost, agents/product-owner.json). A run accepted without choices (another screen, the
//   phone) is left as before. The record: { projectId, item, runId, choices, filed, epicChoice, simulated,
//   result: { created, epic, stage }, error? } (`error`: the placement failed; `result` keeps what was done);
// - docs:plan-signoff { projectId, item, runId? } → the run's record (waiting for a placement in progress; `live`
//   whether the run still goes on, so the screen stops waiting for a run that ended without its issues), else
//   the item's latest record with a result (the done state after a restart; a newer one never filed is skipped),
//   #568 else its latest record never filed, with `live` (a plan opened from its card after its run failed filing
//   the issues: the screen reads why from that run's events), null when none;
// - docs:place-issues { projectId, runId } → after a failure, the placement again ("Try again": the epic once, the
//   chosen stage); else "Put on the roadmap" for issues left out: a new stage, the record kept.
// - #746 signing the Plan only saves it (write-doc no longer reaches file_issues; the accept still keeps its choices
//   here): the Documents screen creates the issues itself (backlog:create-issue, the epic then each step with
//   `parent` and `key`) and docs:signoff-created { projectId, item, runId, created, epic } keeps them as the record's
//   result, off the Roadmap (stage null; once only). The file_issues end above stays for the runs already past it.
//   A plan approved with no run (runId null): the record is kept by item in the workspace (domains/plan-signoff.js
//   writeKept) and docs:place-issues { projectId, runId: null, item } puts its issues in a new stage.
// Simulation (CRAFTORIO_SIMULATION_ONLY or a mock run): no platform call; the mock filer's issue and the epic get
// simulated numbers after the project's highest known one (Backlog and Roadmap), so the screens show them.
const fs = require('fs');
const path = require('path');
const signoff = require('../domains/plan-signoff');
const runFiles = require('../domains/run-files');
const backlog = require('@craftorio/engine/domains/backlog/backlog');
const projects = require('@craftorio/engine/domains/project/projects');
const roadmaps = require('@craftorio/engine/domains/roadmap/roadmap');
const workspace = require('@craftorio/engine/domains/workspace/workspace');
const simulation = require('@craftorio/engine/engine/simulation');
const agents = require('@craftorio/engine/domains/agents/agents');
const Language = require('@craftorio/shared/language');
const PoCalibration = require('@craftorio/shared/po-calibration');
const RoadmapModel = require('@craftorio/shared/roadmap-model');
const { clientError } = require('@craftorio/engine/service/common');
const { repositoryLanguage } = require('@craftorio/engine/domains/project/project-manifest');
const schemas = require('@craftorio/engine/service/schemas');

const { args, listOf, nullable, OBJECT, PROJECT_ID, RUN_ID, shape, text } = schemas;

const FILE = 'plan-signoff.json';
const SIMULATED_REPO = 'https://github.com/simulated/repository';
const CHOICES = shape({ epic: OBJECT, stage: text(10), language: nullable(text(20)), execution: nullable(text(10)) }, ['epic', 'stage']);
const executionOf = (choices) => choices?.execution || 'together'; // #376 an older record has none: #331's one item for all

// #746 a local issue (L-<n>) keeps `local: true`: the done state and the roadmap name it "L-<n>" (the domain's refOf)
const brief = (issues) => (issues || []).map(signoff.refOf);

module.exports = (ctx) => {
  const runDir = (runId) => runFiles.runDir(ctx, runId);
  const fileOf = (runId) => path.join(runDir(runId), FILE);
  const read = (runId) => { try { return JSON.parse(fs.readFileSync(fileOf(runId), 'utf8')); } catch { return null; } };
  const write = (runId, record) => { fs.mkdirSync(runDir(runId), { recursive: true }); fs.writeFileSync(fileOf(runId), JSON.stringify(record, null, 2)); return record; };
  const pending = new Map(); // runId → the placement in progress
  const projectOf = (projectId) => { try { return projects.readProject(ctx.ws.projects, projectId); } catch { return null; } };
  const synced = (projectId) => runFiles.syncedBacklog(ctx, projectId);
  const workflowOf = (projectId) => projects.projectDefaultWorkflow(projectOf(projectId) || {});
  // #833 the Product Owner's largest group (its saved calibration and cost, PoCalibration.groupCap): the plan's small
  // issues share a roadmap item up to it, as the PO bundles them
  const capOf = () => {
    let po = null;
    try { po = agents.readAgent(ctx.ws.agents, agents.PRODUCT_OWNER_ID); } catch { /* the defaults */ }
    return PoCalibration.groupCap(po?.calibration ?? PoCalibration.DEFAULT, po?.cost);
  };
  // #420: the language the project's repository sets for what goes into it (one of Language's codes), or null
  const repositoryLanguageOf = (projectId) => {
    const repository = repositoryLanguage(projectOf(projectId)?.folder);
    return repository ? Language.issuesLanguage({ language: { repository } }) : null;
  };

  // the item's latest placed record (run ids start with their time): the done state outlives the session; a newer
  // record with no result (chosen, never filed) is skipped, the screen shows nothing for it
  const latestOf = (projectId, item) => {
    const found = (any) => signoff.latestPlaced({ runsDir: ctx.ws.runs, runDir, projectId, items: [item], any, keptDir: ctx.ws.backlog }).get(item) || null;
    const placed = found(false);
    if (placed) return placed;
    const unfiled = found(true);
    return unfiled && { ...unfiled, live: !!ctx.active?.get?.(unfiled.runId) };
  };

  // the highest issue number the project knows (Backlog, Roadmap): simulated numbers come after it
  function highestNumber(projectId) {
    const fromBacklog = (synced(projectId)?.issues || []).map((i) => Number(i.number) || 0);
    let fromRoadmap = [];
    try { fromRoadmap = roadmaps.readRoadmap(ctx.ws.backlog, projectId).stages.flatMap((s) => (s.items || []).flatMap((x) => RoadmapModel.itemIssues(x).map((i) => Number(i.number) || 0))); } catch { /* none */ }
    return Math.max(0, ...fromBacklog, ...fromRoadmap);
  }

  // the platform write's target: the synced Backlog's platform and repository, else the project's
  function target(projectId, simulated) {
    const data = synced(projectId);
    const proj = projectOf(projectId);
    const repo = data?.repo || proj?.repo || (simulated ? SIMULATED_REPO : null);
    const out = { platform: backlog.platformOf(proj, data?.platform || workspace.readSettings(ctx.ws).backlogPlatform), repo, epics: data?.epics || [] };
    if (!simulated) return out;
    let next = highestNumber(projectId);
    // answers as gh does: a new issue's url, an issue's id
    const exec = async (cli, argv) => (argv[0] === 'issue' && argv[1] === 'create' ? `${repo}/issues/${(next += 1)}\n` : argv.join(' ').includes('--jq .id') ? String(next) : '');
    return { ...out, exec, number: () => (next += 1) };
  }

  // the epic and the stage for the record's filed issues; a failure is kept with what was done (the epic)
  async function placement(projectId, runId, record, to = target(projectId, record.simulated)) {
    const { choices, filed } = record;
    const done = record.result?.epic || null;
    try {
      const res = done
        ? { epic: done, stage: choices.stage === 'none' ? null : signoff.placeOnRoadmap({ roadmapDir: ctx.ws.backlog, projectId, issues: filed, stage: choices.stage, workflow: workflowOf(projectId), execution: executionOf(choices), cap: capOf() }) }
        : await signoff.placePlanIssues({
          roadmapDir: ctx.ws.backlog, projectId, platform: to.platform, repo: to.repo, issues: filed, epic: record.epicChoice,
          epics: to.epics, stage: choices.stage, workflow: workflowOf(projectId), epicDir: runDir(runId), execution: executionOf(choices), cap: capOf(),
          // #420: the project's repository language wins over the screen's choice
          issuesLanguage: repositoryLanguageOf(projectId) || choices.language || Language.issuesLanguage(workspace.readSettings(ctx.ws)), ...(to.exec ? { exec: to.exec } : {}),
        });
      const { error, ...kept } = record;
      return write(runId, { ...kept, result: { created: brief(filed), epic: res.epic, stage: res.stage } });
    } catch (e) {
      console.error('Plan sign-off:', e.message);
      return write(runId, { ...record, result: { created: brief(filed), epic: e.epic || done, stage: null }, error: e.message });
    }
  }

  async function place(r, filedOut) {
    const record = read(r.runId);
    if (!record?.choices || record.result) return;
    const simulated = !!r.mock || simulation.simulationOnly();
    let created = (filedOut || []).filter((i) => i && (i.action || 'created') === 'created');
    if (!created.length) return; // nothing filed: no epic, no stage
    const to = target(r.projectId, simulated);
    if (to.number) created = created.map((i) => { const n = Number(i.number) > 0 ? Number(i.number) : to.number(); return { ...i, number: n, url: `${to.repo}/issues/${n}` }; });
    const { epic } = record.choices;
    const epicChoice = epic?.id ? { id: epic.id } : { title: epic?.title || r.inputs?.title || r.inputs?.item };
    await placement(r.projectId, r.runId, { ...record, projectId: r.projectId, item: record.item || r.inputs?.item || null, filed: brief(created), epicChoice, simulated }, to);
  }

  function track(runId, job) {
    const done = job.finally(() => pending.delete(runId));
    pending.set(runId, done);
    return done;
  }

  function onRunEvent(ev) {
    if (ev?.type !== 'step.finished' || ev.step_id !== 'file_issues' || ev.error) return;
    const r = ctx.active?.get?.(ev.run_id);
    if (!r?.projectId || r.wf?.metadata?.name !== 'write-doc') return;
    track(r.runId, place(r, ev.output?.filed));
  }
  ctx.events?.on?.('run:event', onRunEvent);

  return [
    // the sign-off's choices, kept in the run's folder before the accept
    {
      channel: 'docs:signoff-choose',
      method: 'choosePlanSignoff',
      params: ['runId', 'choices'],
      schema: { params: args({ runId: RUN_ID, choices: CHOICES }, ['runId', 'choices']), result: OBJECT },
      fn: ({ runId, choices }) => {
        if (!signoff.STAGES.includes(choices.stage)) throw clientError(`Unknown roadmap stage choice "${choices.stage}".`);
        const execution = executionOf(choices);
        if (!signoff.EXECUTIONS.includes(execution)) throw clientError(`Unknown execution mode "${execution}".`);
        const r = ctx.active?.get?.(runId);
        return write(runId, { projectId: r?.projectId || null, item: r?.inputs?.item || null, runId, choices: { epic: choices.epic, stage: choices.stage, language: choices.language || null, execution } });
      },
    },
    // the sign-off's record: the choices and, once the issues were filed, the issues, their epic and stage
    {
      channel: 'docs:plan-signoff',
      method: 'planSignoff',
      params: ['projectId', 'item', 'runId'],
      schema: { params: args({ projectId: PROJECT_ID, item: text(100), runId: nullable(RUN_ID) }, ['projectId', 'item']), result: nullable(OBJECT) },
      fn: async ({ projectId, item, runId }) => {
        if (!runId) return latestOf(projectId, item);
        await pending.get(runId);
        const record = read(runId);
        return record && { ...record, live: !!ctx.active?.get?.(runId) };
      },
    },
    // #746 the issues the Documents screen created after the sign-off (backlog:create-issue, one call each), kept in the
    // run's record as a filed result off the Roadmap: its done state, the card's issues and docs:place-issues read it
    {
      channel: 'docs:signoff-created',
      method: 'recordPlanIssues',
      params: ['projectId', 'item', 'runId', 'created', 'epic'],
      schema: {
        params: args({ projectId: PROJECT_ID, item: text(100), runId: nullable(RUN_ID), created: listOf(OBJECT), epic: nullable(OBJECT) }, ['projectId', 'item', 'created']),
        result: OBJECT,
      },
      fn: async ({ projectId, item, runId, created, epic }) => {
        if (runId) await pending.get(runId);
        const fresh = { projectId, item, runId: runId || null, choices: { epic: epic ? { title: epic.title } : {}, stage: 'none', language: null, execution: 'together' } };
        // no run (a plan approved without one): the record kept by item in the workspace (domains/plan-signoff.js writeKept)
        const saved = signoff.readKept(ctx.ws.backlog, projectId)[item];
        const record = (runId ? read(runId) : saved) || fresh;
        if (record.projectId && record.projectId !== projectId) throw clientError('The run belongs to another project.');
        if (record.result) return record; // created once: the screen's retry keeps what is there
        if (saved?.refinement?.conflicts) throw clientError('Reconcile conflicts in the signed plan before creating issues.');
        const { error, ...kept } = record;
        const filed = brief(created).filter((i) => Number(i.number));
        const epicOf = epic && Number(epic.number) ? brief([epic])[0] : null;
        const unrefined = saved?.refinement?.state === 'fallback';
        const out = { ...kept, projectId, item, filed, result: { created: filed, epic: epicOf, stage: null, ...(unrefined ? { unrefined } : {}) } };
        return runId ? write(runId, out) : signoff.writeKept(ctx.ws.backlog, projectId, out);
      },
    },
    // "Try again" after a failed placement; "Put on the roadmap": the issues left out at sign-off go into a new stage
    {
      channel: 'docs:place-issues',
      method: 'placePlanOnRoadmap',
      params: ['projectId', 'runId', 'item'],
      schema: { params: args({ projectId: PROJECT_ID, runId: nullable(RUN_ID), item: nullable(text(100)) }, ['projectId']), result: OBJECT },
      fn: async ({ projectId, runId, item }) => {
        if (!runId) { // #746 a plan approved with no run: its kept record's issues go into a new stage
          const record = item ? signoff.readKept(ctx.ws.backlog, projectId)[item] : null;
          if (!record?.result) throw clientError('The plan\'s issues are not filed yet.');
          if (record.result.stage) return record;
          const stage = record.result.stages?.length
            ? signoff.placeRefinedStages({ roadmapDir: ctx.ws.backlog, projectId, stages: record.result.stages,
              workflow: workflowOf(projectId), sequential: ctx.runSlots?.(projectId)?.max === 1 })
            : signoff.placeOnRoadmap({ roadmapDir: ctx.ws.backlog, projectId, issues: record.result.created, stage: 'new', workflow: workflowOf(projectId), execution: executionOf(record.choices), cap: capOf() });
          return signoff.writeKept(ctx.ws.backlog, projectId, { ...record, choices: { ...record.choices, stage: 'new' }, result: { ...record.result, stage } });
        }
        await pending.get(runId);
        const record = read(runId);
        if (!record?.result) throw clientError('The plan\'s issues are not filed yet.');
        if (record.error && record.filed) return track(runId, placement(projectId, runId, record));
        if (record.result.stage) return record;
        const stage = signoff.placeOnRoadmap({ roadmapDir: ctx.ws.backlog, projectId, issues: record.result.created, stage: 'new', workflow: workflowOf(projectId), execution: executionOf(record.choices), cap: capOf() });
        return write(runId, { ...record, choices: { ...record.choices, stage: 'new' }, result: { ...record.result, stage } });
      },
    },
  ];
};
