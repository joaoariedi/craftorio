// The analysis seed runs a service shares (#360, #487): the Architecture tab's seeds:run
// (channels/seeds.js) and the Ways of working interview (areas/workflow-interview.js) run a seed
// through here, so both see the same run in progress (one per project and seed at a time; a second
// one is refused as busy) and the last run's error. A run: the project's recorded tool (seedTools)
// through the shell, else one Oracle turn read-only in its daily budget (packages/engine/domains/oracle/oracle-seeds.js),
// simulated under mock or CRAFTORIO_SIMULATION_ONLY; saved under <workspace>/architecture/. The
// state lives per service context (a WeakMap on ctx), read at call time.
// #140: runSeed's `onItem` also gets each item of the turn (the onboarding's analysis log follows it).
// estimateSeed (#74): what a seed's run may cost, one rule for seeds:estimate and the interview's estimate.
// runDefaultsOf (#735): a project's run defaults over its last ways-of-working profile, for the run
// dialog's hints, the Backlog's queue and the Roadmap (runStartDefaults, #579: at a run's start, with the branch the
// project works on read, and a log line when none is known); runProjectId (#440): a run's project, named or found by its
// folder input; withProjectDefaults, a run's inputs over them
// (#267: and over the project's own workflow parameters of the file's kind, logged); withProjectParams (#267):
// that layer alone, for the starts whose inputs already hold the run defaults (roadmap, release, Monitor, PR fix,
// platform trigger); projectKindWorkflows
// (#267): the project's workflow of each Settings kind, what projects:update cleans `workflowInputs` against.
// projectRunMode (#687): the mode the project's runs take (its Feature / Fix parameters, the repository's kinds, then
// the run defaults), which its release takes too.
// A hotfix run's start (#787, hotfixLaneNotice) logs what its lane runs and postpones, and a missing smoke test.
// productOwnerWorkflows (#790, #791): what the Product Owner may plan on for a project (the channel
// po:ask, the chains, the live roadmap and the Oracle give it the same).

const { execFile, exec: execShell } = require('child_process');
const { engineGitEnv, withSafeGit } = require('../engine/engine-git');
const fs = require('fs');
const path = require('path');
const DefaultWorkflow = require('@craftorio/shared/default-workflow');
const { platformOrDefault } = require('@craftorio/shared/platforms');
const { isOn } = require('@craftorio/shared/run-inputs');
const agents = require('../domains/agents/agents');
const arch = require('../domains/oracle/oracle-architecture');
const oracleSeeds = require('../domains/oracle/oracle-seeds');
const projects = require('../domains/project/projects');
const {
  projectAutoMerge,
  projectPrEvidence,
  projectPrFooter,
  projectResolveConflicts,
  readManifest,
} = require('../domains/project/project-manifest');
const runDefaults = require('../domains/project/project-run-defaults');
const { samePath } = require('../domains/machine/platform-paths');
const { once } = require('../engine/read-once');
const simulation = require('../engine/simulation');
const { loadWorkflow } = require('../engine/workflow');
const {
  noBaseBranch,
  projectBaseBranchNow,
  projectBranches,
  runBranches,
} = require('../domains/project');
const { clientError, gitOut, requireId } = require('./common');

const TOOL_TIMEOUT_MS = 10 * 60e3;
const GIT_TIMEOUT_MS = 15e3;
const MAX_OUTPUT = 64 * 1024 * 1024;
const PROGRESS_TEXT = 160;

// ctx → { running: Map(`${projectId}/${seedId}` → { since, items, last }), errors: Map(key → message) }
const states = new WeakMap();
const stateOf = (ctx) => {
  if (!states.has(ctx)) states.set(ctx, { running: new Map(), errors: new Map() });
  return states.get(ctx);
};
const key = (p, seedId) => `${p.id}/${seedId}`;

// git in the project's folder → stdout trimmed, or null when it fails (not a repository, unknown commit); #599: the
// domain's, shared with the import's readings
const { git } = require('../domains/project').gitHistory;

/** The commits on the project's HEAD (#169: or on `ref`, e.g. origin's default branch) after `head` (a seed run's, an analysis' commit), or null when not known. */
async function commitsSince(p, head, ref = 'HEAD') {
  if (!head || !ref) return null; // not p.isGit: a worktree's or a submodule's .git is a file, and git reads those too
  const n = await git(p.folder, ['rev-list', '--count', `${head}..${ref}`]);
  return n != null && /^\d+$/.test(n) ? Number(n) : null;
}

/**
 * #782: whether the project's repository says it no longer has commit `head` (a rebase, a force-push and a gc). Only
 * git's own answer counts: a folder with no repository or a git that timed out is "not known", so false.
 */
async function commitGone(p, head) {
  if (!head || await git(p.folder, ['rev-parse', '--git-dir']) == null) return false;
  return new Promise((resolve) => {
    execFile('git', withSafeGit(['cat-file', '-e', `${head}^{commit}`]), { env: engineGitEnv(), cwd: p.folder, timeout: GIT_TIMEOUT_MS, windowsHide: true }, (err) => resolve(!!err && !err.killed));
  });
}

// #781: what a turn's item says it reads: a tool call with its target, or the model's words; null for the rest (a
// tool's result, the usage, the session), which leave the last reading on screen
function readingOf(it) {
  if (it?.kind === 'text') return it.text || null;
  if (it?.kind !== 'tool_call') return null;
  const on = it.input?.file_path || it.input?.path || it.input?.pattern || it.input?.command || '';
  return `${it.name || ''} ${on}`.trim() || null;
}

// #110: a tool call as { name, input } with only the input's short targets (cut like `last`)
const TOOL_INPUT_KEYS = ['command', 'description', 'file_path', 'path', 'pattern', 'query', 'url'];
function toolOfItem(it) {
  const input = Object.fromEntries(TOOL_INPUT_KEYS.filter((k) => typeof it.input?.[k] === 'string').map((k) => [k, it.input[k].slice(0, PROGRESS_TEXT)]));
  return { name: String(it.name || ''), input };
}

// A recorded tool's command, through the shell (the owner wrote it), in the project's folder → stdout
const runTool = (command, { cwd }) => new Promise((resolve, reject) => {
  execShell(command, { cwd, timeout: TOOL_TIMEOUT_MS, maxBuffer: MAX_OUTPUT, windowsHide: true }, (err, out, errOut) => {
    if (err) reject(new Error(`${command} failed: ${String(errOut || err.message).trim().slice(0, 500)}`));
    else resolve(String(out));
  });
});

// where the seeds' runs are saved: <workspace>/architecture/<project id>/seeds/<seed id>/<stamp>/
const seedsRoot = (ctx) => path.join(ctx.ws.root, 'architecture');

/** The project of a channel's projectId, with a folder; a client error when unknown. */
function projectOf(ctx, projectId) {
  const id = requireId(projectId, 'project id');
  let p = null;
  try { p = projects.readProject(ctx.ws.projects, id); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (!p || !p.folder) throw clientError(`Unknown project: ${id}`);
  return p;
}

/** The project's recorded tool command for a seed, or null. */
const toolOf = (p, seedId) => (p.seedTools && p.seedTools[seedId]) || null;

/** #74: whether a record saved `at` is of this project, not of a removed one imported before under the same id. */
const sinceCreated = (p, at) => !p.createdAt || !(Date.parse(at) < Date.parse(p.createdAt));

/**
 * What a run of the seed may cost → { costUsd | null (not known), tokens | null (#143), free, basis }: free when no model is called (a
 * recorded tool, or `free`: the caller knows), else the mean of the project's last real runs; #74 `others`: of the
 * other projects' when it has none. Runs nothing.
 */
function estimateSeed(ctx, p, seedId, { free = false, others = false } = {}) {
  if (free || toolOf(p, seedId)) return { costUsd: 0, free: true, basis: 0 };
  const root = seedsRoot(ctx);
  // the Oracle's runs, dated as estimateCost reads them (a seed run's `date` is its folder)
  const runsOf = (id) => oracleSeeds.listSeedRuns(root, id, seedId).filter((r) => r.source === 'oracle').map((r) => ({ ...r, date: r.at }));
  const est = others ? arch.estimateFromOthers(root, p.id, runsOf) : arch.estimateCost(runsOf(p.id));
  // #143 tokens: the estimated input + output, absent when no run recorded tokens
  return { costUsd: est ? est.usd : null, ...(est?.tokens != null ? { tokens: est.tokens } : {}), free: false, basis: est ? est.basis : 0 };
}

/** The run of a seed in progress on a project ({ since, items, last, tool } copy, or null) and its last error. */
function runState(ctx, p, seedId) {
  const { running, errors } = stateOf(ctx);
  const now = running.get(key(p, seedId));
  return { running: now ? { ...now } : null, error: errors.get(key(p, seedId)) || null };
}

/**
 * Runs `seed` on project `p` → oracleSeeds.runSeed's answer ({ date, source, costUsd, simulated }, or
 * { refused }: busy when the same seed already runs on the project, or the Oracle's budget).
 */
async function runSeed(ctx, { project: p, seed, mock, onItem: follow = null }) {
  const { running, errors } = stateOf(ctx);
  const k = key(p, seed.id);
  if (running.has(k)) return { refused: { reason: 'busy', text: `The seed ${seed.id} is already running on this project (since ${running.get(k).since}).` } };
  const now = { since: new Date().toISOString(), items: 0, last: null };
  running.set(k, now);
  errors.delete(k);
  try {
    const simulated = !!mock || simulation.simulationOnly();
    const command = toolOf(p, seed.id);
    const head = p.isGit ? await git(p.folder, ['rev-parse', 'HEAD']) : null;
    const onItem = (it) => {
      now.items++;
      const reading = readingOf(it); // #781: the wizard's Oracle line says it
      if (reading) now.last = String(reading).slice(0, PROGRESS_TEXT);
      // #110: the tool call itself, so the wizard words it (LiveTurn.stepLabel) without guessing it from `last`
      if (reading) now.tool = it.kind === 'tool_call' ? toolOfItem(it) : null;
      // #140: the caller's own follower (the onboarding's analysis log); its error never stops the turn
      if (typeof follow === 'function') { try { follow(it); } catch { /* the log only */ } }
    };
    return await oracleSeeds.runSeed({
      root: seedsRoot(ctx), project: p, seed, mock: simulated, head, onItem,
      tool: command ? { command } : null, exec: runTool,
      oracle: simulated || command ? null : ctx.oracleService(), agent: agents.readAgent(ctx.ws.agents, agents.ORACLE_ID),
    });
  } catch (e) {
    errors.set(k, e.message);
    throw e;
  } finally {
    running.delete(k);
  }
}

// #588: a two-branch project's production branch, for a workflow that declares it (fix.yaml's urgent fix, release.yaml);
// #613: and how a version lands there, by pull request for a team that works by pull request (Remote or Fork mode)
function withProduction(project, defaults, base) {
  const branches = projectBranches(project, { manifest: project?.folder ? readManifest(project.folder) : null, base });
  if (!branches.twoBranches) return defaults;
  const byRequest = defaults.mode === 'remote' || defaults.mode === 'fork';
  return { ...defaults, production_branch: branches.production, ...(byRequest ? { production_landing: 'pull_request' } : {}) };
}

/** #735: a project's run defaults, from its last ways-of-working analysis' profile and its files (#613: and its
 * production branch, so the Start panel shows and sends what the run's start reads, runStartDefaults). */
async function runDefaultsOf(ctx, project) {
  const out = await runDefaults.projectRunDefaults({ project, profile: runDefaults.savedProfile(seedsRoot(ctx), project.id) });
  return withProduction(project, out, out.base_branch);
}

/** #735: runDefaultsOf without the git read of the default branch (base_branch null: the workflow's
 * own default), synchronous, so a run start (run:start, the Backlog's queue, the Roadmap) reserves
 * its run at once, with no await between reading its state and starting it. */
function runDefaultsNow(ctx, project) {
  // #975: a roadmap's draw asks it for each item: the project's files are read once (engine/read-once.js)
  return { ...once(`run defaults of ${project.id}`, () => runDefaults.runDefaultsWith({ project, profile: runDefaults.savedProfile(seedsRoot(ctx), project.id) })) };
}

const MODE_KINDS = ['feature', 'fix'];
// a `mode` origin of projectParams → the source the Releases screen names, strongest first
const MODE_SOURCES = [['project', 'project'], ['repository', 'repository'], ['detected', 'profile']];
/**
 * #687: the mode the project's runs take (Local, Remote, Fork), so its release works the same way: the `mode` a
 * Feature run, then a Fix run, of this project would get from projectParams (this project's parameters, the
 * repository's kinds, then the run defaults: the wizard's pick, the ways-of-working profile), the stronger origin of
 * either kind first; Local when none says. → { mode, source: project | repository | profile | default }
 * @param {any} ctx @param {any} project
 */
function projectRunMode(ctx, project) {
  let detected = {};
  try { detected = runDefaultsNow(ctx, project) || {}; } catch { /* no profile to read */ }
  const found = [];
  for (const kind of MODE_KINDS) {
    try {
      const shown = projects.withManifest(project);
      const file = `${DefaultWorkflow.kindWorkflowName(shown, shown.manifest, kind)}.yaml`;
      const wf = loadWorkflow(ctx.projectWorkflowFile(project.id, file));
      const params = projectParams(project, { file, wf, typed: {}, detected });
      if (params.values.mode) found.push({ mode: params.values.mode, origin: params.origins.mode });
    } catch { /* a workflow that does not load says nothing */ }
  }
  for (const [origin, source] of MODE_SOURCES) {
    const hit = found.find((f) => f.origin === origin);
    if (hit) return { mode: hit.mode, source };
  }
  return { mode: 'local', source: 'default' };
}

/** #579: runDefaultsNow with the branch the project works on read (projectBaseBranchNow, synchronous git), for a
 * run's start: its base_branch and its CI's triggers follow the project's branch, never the workflow's `main`. */
function runStartDefaults(ctx, project) {
  const defaultBranch = project?.folder ? projectBaseBranchNow(project, gitOut) : null;
  const out = runDefaults.runDefaultsWith({ project, profile: runDefaults.savedProfile(seedsRoot(ctx), project.id), defaultBranch });
  // the work branch the run defaults found (the saved profile before the repository's default branch)
  return withProduction(project, out, out.base_branch || defaultBranch);
}

// #588: a hotfix of a two-branch project (a workflow declaring `work_branch`, fix.yaml) starts from the production
// branch: base_branch becomes it, so every step merges, rebases and pushes there (Local) or its pull request goes there
// (#611: Remote and Fork too), and the work branch moves to `work_branch`, the branch the fix is then brought to
// (runBranches): push_main in Local, a second pull request (fix.yaml's bring_pr) in Remote and Fork, which the log
// says before the first one is opened. Fork: nothing tells beforehand whether the person may open a pull request to
// the original's production branch, so the log says at the start that the first one goes there and that the run
// stops at pr_open if the original refuses it. Anything else: the inputs unchanged. isOn: run-inputs.js's yes/no.
function urgentFixBranches(read, inputs, notices) {
  if (!read.wf.inputs?.work_branch || !isOn(inputs.hotfix)) return inputs;
  // the run's own branches (typed or the project's): projectBranches' rule on them
  const branches = projectBranches({ productionBranch: inputs.production_branch }, { base: inputs.base_branch });
  if (!branches.twoBranches) return inputs;
  const { from, bringTo } = runBranches(branches, { urgent: true });
  const mode = inputs.mode || read.wf.inputs.mode?.default;
  const request = platformOrDefault(inputs.git_platform).request.noun;
  const fork = mode === 'fork'
    ? ` The first one goes to the original's ${from}: if the original refuses a ${request} there, the run stops when it opens it.`
    : '';
  const message = mode === 'local'
    ? `Hotfix: the run starts from ${from}, lands there and is then brought to ${bringTo}.`
    : `Hotfix: the run starts from ${from}, opens its first ${request} to ${from} and, once it is merged, a second one from the same fix to ${bringTo}: two ${request}s.${fork}`;
  if (Array.isArray(notices)) notices.push({ level: 'info', message });
  return { ...inputs, base_branch: from, work_branch: bringTo };
}

// #787: a hotfix run of a workflow with the hotfix lane (fix.yaml: input `smoke_command`) says at its start what
// the lane runs before the merge (the module tests and a smoke test) and what it postpones (the whole suite and the
// E2E, run after the merge), and when no smoke test is configured (no smoke command and no E2E: hotfix_smoke skips)
// Read after overlayParams (the project's saved values in), an input left empty taking the workflow's default.
function hotfixLaneNotice(read, inputs, notices) {
  if (!Array.isArray(notices) || !read.wf.inputs?.smoke_command || !isOn(inputs.hotfix)) return;
  const val = (k) => String((inputs[k] ?? '') === '' ? (read.wf.inputs[k]?.default ?? '') : inputs[k]).trim();
  // what runs after the merge: the test command; the E2E only in the base's CI, which a Local run never starts
  const after = val('mode') === 'local'
    ? 'the whole suite (the test command) runs right after the merge; the E2E are not run after it (run them yourself or in your CI).'
    : 'the whole suite (the test command) runs right after the merge, and the CI on the base is started by hand when it allows it (the E2E run there).';
  notices.push({ level: 'info', message: `Hotfix lane: the run tests the files the change touches and a smoke test, has one quick review and merges; ${after}` });
  const e2eOn = read.wf.inputs.e2e_tests ? val('e2e_tests') === 'write_and_run' : !!val('e2e_command');
  if (!val('smoke_command') && !e2eOn) {
    notices.push({ level: 'warn', message: 'No smoke test configured (no smoke command, no E2E): the hotfix merges on its module tests and review only. Set the project\'s smoke command to add one.' });
  }
}

// #579: the run's log tells the person when its workflow starts from a base branch nobody set or detected
function warnNoBase(read, inputs, detected, notices) {
  if (!Array.isArray(notices) || !read.wf.inputs?.base_branch || inputs.base_branch || detected?.base_branch) return;
  if (!fs.existsSync(path.join(read.project.folder, '.git'))) return;
  const def = read.wf.inputs.base_branch.default;
  notices.push({ level: 'warn', message: `${noBaseBranch(read.project)} The run takes its workflow's default${def ? ` (${def})` : ''}.` });
}

/**
 * #735: the typed inputs over the project's run defaults (resolveRunInputs: typed > project), the
 * workflow's own defaults left to the engine; the inputs unchanged without a project or a workflow.
 * Synchronous (runDefaultsNow): run:start (channels/runs.js) and a platform trigger (#568,
 * areas/triggers.js) reserve their run before they return.
 * #267: the workflow's `project: true` inputs the run left empty follow resolveProjectInputs (this project's
 * `workflowInputs` of the file's kind > the repository's kinds > the detected run defaults); `notices` (an
 * array, optional) gets one log line naming the project values taken.
 * @param {any} ctx
 * @param {{ file: string, inputs: Record<string, any>, projectId: string, notices?: any[] | null }} opts
 */
function withProjectDefaults(ctx, { file, inputs, projectId, notices = null }) {
  const read = projectRead(ctx, projectId, file);
  if (!read) return inputs;
  const typed = givenOnly(inputs);
  const detected = runStartDefaults(ctx, read.project);
  const { values, sources } = runDefaults.resolveRunInputs({ typed, project: detected, workflow: { inputs: read.wf.inputs } });
  const out = { ...inputs };
  for (const [k, v] of Object.entries(values)) if (sources[k] === 'project') out[k] = v;
  warnNoBase(read, out, detected, notices);
  const overlaid = overlayParams(read, { file, inputs: out, typed, detected, notices });
  hotfixLaneNotice(read, overlaid, notices);
  return urgentFixBranches(read, overlaid, notices);
}

/**
 * #440: the project of a run: `projectId` when the start names one, else the project whose folder is the run's
 * repo_path or project_path (a start that named none still gets the project's settings), else null.
 * @param {any} ctx
 * @param {string | null | undefined} projectId
 * @param {Record<string, any> | null | undefined} inputs
 */
function runProjectId(ctx, projectId, inputs) {
  if (projectId) return projectId;
  const dirs = [inputs?.repo_path, inputs?.project_path].filter((d) => typeof d === 'string' && d.trim());
  if (!dirs.length) return null;
  try {
    return projects.listProjects(ctx.ws.projects).find((p) => p.folder && dirs.some((d) => samePath(d, p.folder)))?.id || null;
  } catch { return null; }
}

/**
 * #267: the `project: true` layer alone, for a start whose inputs already hold the run defaults (the roadmap's
 * backlog.runInputs, a release's, the Monitor's and a PR fix's own inputs): `run` is what the item or the start
 * itself set (those win), never the run defaults merged in; `notices` gets the log line naming the project values.
 * `computed`: the keys of `inputs` the start read from the project's files (a release's suites): a detected
 * value, so only this project's or the repository's value replaces it.
 * @param {any} ctx
 * @param {{ file: string, inputs: Record<string, any>, projectId: string, run?: Record<string, any>, computed?: string[], notices?: any[] | null }} opts
 */
function withProjectParams(ctx, { file, inputs, projectId, run = inputs, computed = [], notices = null }) {
  const read = projectRead(ctx, projectId, file);
  if (!read) return inputs;
  return overlayParams(read, { file, inputs: { ...inputs }, typed: givenOnly(run), detected: runDefaultsNow(ctx, read.project), computed, notices });
}

const givenOnly = (inputs) => Object.fromEntries(Object.entries(inputs || {}).filter(([, v]) => v !== undefined && v !== null && v !== ''));

// the project and the workflow a run of `file` reads, or null (no project, no folder, a workflow that does not load)
function projectRead(ctx, projectId, file) {
  if (!projectId) return null;
  try {
    const project = projects.readProject(ctx.ws.projects, projectId);
    const wf = once(`workflow ${file} of ${projectId}`, () => loadWorkflow(ctx.projectWorkflowFile(projectId, file)));
    return project?.folder && wf?.inputs ? { project, wf } : null;
  } catch { return null; }
}

/**
 * #267: the `project: true` values over `inputs` (a run's own value and the workflow's default left; a `computed`
 * key only under this project's or the repository's value), and the log line in `notices` (scripts/run.js prints it).
 * @param {{ project: any, wf: any }} read
 * @param {{ file: string, inputs: Record<string, any>, typed: Record<string, any>, detected: any, computed?: string[], notices?: any[] | null }} opts
 */
function overlayParams({ project, wf }, { file, inputs, typed, detected, computed = [], notices }) {
  const params = projectParams(project, { file, wf, typed, detected });
  const set = (k) => {
    const origin = params.origins[k];
    if (computed.includes(k)) return origin === 'project' || origin === 'repository';
    return origin !== 'run' && origin !== 'workflow';
  };
  for (const [k, v] of Object.entries(params.values)) if (set(k)) inputs[k] = v;
  const own = Object.keys(params.values).filter((k) => params.origins[k] === 'project');
  if (own.length && Array.isArray(notices)) notices.push({ level: 'info', message: `Project settings: ${own.map((k) => `${k}=${params.values[k]}`).join(', ')}` });
  // #422: the project's auto-merge reaches the run's PR monitor (engine/run/pr-auto-merge.js), unless the start set one
  const autoMerge = projectAutoMerge(project);
  if (autoMerge.enabled && inputs.auto_merge == null) {
    inputs.auto_merge = autoMerge;
    if (Array.isArray(notices)) notices.push({ level: 'info', message: `Project settings: auto-merge on (${autoMerge.method}) once every required check passes` });
  }
  // #667: the project's switch off: the run's PR monitor leaves a conflict with the base to the owner
  if (projectResolveConflicts(project) === false && inputs.resolve_conflicts == null) {
    inputs.resolve_conflicts = false;
    if (Array.isArray(notices)) notices.push({ level: 'info', message: 'Project settings: a conflict of the run\'s pull request with its base is left to you' });
  }
  // #427: the repository's Craftorio PR footer (off, or its own line; #612 or the cost told) reaches the PR steps
  // (ctx.pr_footer); the default needs nothing
  const prFooter = projectPrFooter(project);
  if ((!prFooter.enabled || prFooter.text || prFooter.cost) && inputs.pr_footer == null) {
    inputs.pr_footer = prFooter;
    if (!prFooter.enabled && Array.isArray(notices)) notices.push({ level: 'info', message: 'Project settings: no Craftorio footer in the PR/MR body' });
  }
  // #613: the issues a feature delivers into a work branch that is not the default stay open until the version goes up
  const closeAt = project?.folder ? readManifest(project.folder).close_issues_at : null;
  if (closeAt === 'release' && inputs.close_issues_at == null) {
    inputs.close_issues_at = closeAt;
    if (Array.isArray(notices)) notices.push({ level: 'info', message: 'Project settings: delivered issues stay open until the version goes up' });
  }
  // #616: the repository's choice for the run's evidence in the PR/MR body (ctx.pr_evidence); none: by its visibility
  const prEvidence = projectPrEvidence(project);
  if (prEvidence && inputs.pr_evidence == null) inputs.pr_evidence = prEvidence;
  return inputs;
}

// #267: the `project: true` inputs of a run of `file` for this project (resolveProjectInputs over its kind)
function projectParams(project, { file, wf, typed, detected }) {
  const shown = projects.withManifest(project);
  const kind = DefaultWorkflow.kindOfFile(shown, shown.manifest, file);
  return runDefaults.resolveProjectInputs({ workflow: { inputs: wf.inputs }, kind, repository: shown.manifest?.kinds || {}, detected, project, run: typed });
}

/**
 * #267: the project's workflow of each Settings kind (DefaultWorkflow.SETTINGS_KINDS), { <kind>: { file, inputs } },
 * what projects:update cleans its saved `workflowInputs` against; a workflow that does not load is left out.
 */
function projectKindWorkflows(ctx, project) {
  const shown = projects.withManifest(project);
  const out = {};
  for (const kind of DefaultWorkflow.SETTINGS_KINDS) {
    const name = DefaultWorkflow.kindWorkflowName(shown, shown.manifest, kind);
    if (!name) continue;
    try { out[kind] = { file: `${name}.yaml`, inputs: loadWorkflow(ctx.projectWorkflowFile(project.id, `${name}.yaml`)).inputs || {} }; } catch { /* left out */ }
  }
  return out;
}

/**
 * #790, #791: the usable workflows of a project: the workspace's and its repository's (#485), each file
 * once, as the Backlog lists them. A default or a kind may name a workflow only the repository declares:
 * without the project's listing DefaultWorkflow.resolve would fall back to feature.yaml.
 */
function projectListing(ctx, project) {
  const list = ctx.listWorkflows?.(project?.id ? { projectId: project.id } : {}) || [];
  return [...new Map(list.filter((w) => !w.error).map((w) => [w.file, w])).values()];
}

/**
 * #790, #791: the Product Owner's workflow options for a project: only the project's workflows
 * (DefaultWorkflow.projectWorkflows of projectListing), its default (projectDefaultWorkflow, the
 * project order, never a setting) and the workflow and inputs of every kind (#278: one per issue type;
 * projects.workflowForKind, already resolved: the manifest is read here, not by the Product Owner).
 * `chosen`: a workflow the owner picked (#235, the question's or the last recorded one): it stays on
 * the list even outside the project's, the owner's choice is never dropped.
 */
function productOwnerWorkflows(ctx, project, chosen = null) {
  const workflowKinds = project ? Object.fromEntries(DefaultWorkflow.KIND_ENTRIES.map((k) => [k, projects.workflowForKind(project, k)])) : null;
  const all = projectListing(ctx, project);
  const own = DefaultWorkflow.projectWorkflows(all, project, workflowKinds);
  const picked = own.some((w) => w.file === chosen) ? null : all.find((w) => w.file === chosen && w.inputs?.task);
  return {
    workflows: picked ? [...own, picked] : own,
    defaultWorkflow: projects.projectDefaultWorkflow(project),
    workflowKinds,
  };
}

module.exports = {
  commitGone,
  commitsSince,
  estimateSeed,
  git,
  givenOnly,
  overlayParams,
  productOwnerWorkflows,
  projectKindWorkflows,
  projectListing,
  projectOf,
  projectParams,
  projectRunMode,
  runDefaultsNow,
  runDefaultsOf,
  runProjectId,
  runSeed,
  runStartDefaults,
  runState,
  seedsRoot,
  sinceCreated,
  toolOf,
  withProjectDefaults,
  withProjectParams,
};
