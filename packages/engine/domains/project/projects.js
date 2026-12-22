// Projects: each project is a JSON file in <workspace>/projects/<id>.json pointing to
// a local folder (required) and, optionally, to a git repository.
// With no folder given, a project with a repository is cloned into <workspace>/repos/<owner>-<repo>
// (the same place git URLs given as repo_path go); #99: a new project of the wizard (fresh, with reposDir) gets
// an empty <workspace>/repos/<id>/, like an import; one without a repository and no reposDir an empty
// <workspace>/projects/<id>/ (the layout of the new projects made before #99, whose records keep that folder).
// #486: a project keeps its workflow set (`workflows: [{ name, origin, category? }]`) and its
// `defaultWorkflow` (a name); projectManifest reads a repository's `.craftorio/project.yaml` before
// the project is created. #790: the default comes from the project and its manifest only
// (projectDefaultWorkflow: the one order of packages/shared/default-workflow.js projectDefault, the
// clone taking the manifest's `default`); #791: `workflowKinds` ({ <kind>?: { name, inputs } }, #278 any
// kind of DefaultWorkflow.KINDS, the clone saving the manifest's `kinds`) and workflowForKind(project, kind),
// the workflow and inputs of a kind (DefaultWorkflow.kindEntry's order, the manifest read here);
// withManifest(project): the record the screens get, with its manifest's `default` and `kinds`.
// #639: the clone is a background job: a project has a `status` (`cloning | ready | failed`, none = ready),
// `cloneError` the reason of a failed clone; a `cloning` record no job of this process runs (the app closed
// during the clone) reads `failed`; retryClone clones a failed one again; checkAccess runs `git ls-remote`
// (#107: a refused access names its cause, repo-not-found | repo-no-access | not-a-git-repo).
// #640: cloneJob lets the onboarding (packages/engine/service/areas/project-onboarding.js) wait for a clone.
// #745: `platform` (github / gitlab) for a host its URL does not name (shared/platforms projectPlatform);
// #735: `kind` (backend / frontend / full-stack) and `runDefaults` the owner set (project-run-defaults.js).
// #267: `workflowInputs` ({ <kind>: { <input>: value } }), the project's own workflow parameters (Settings), cleaned
// against each kind's workflow (cleanWorkflowInputs: its `project: true` inputs) by updateProject's `workflowsOf`.
// #741: `onboarding: { step, picks, finished }`, the new-project wizard's state (service/areas/project-onboarding.js).
// #599: readProject's `active`: false while the onboarding is not finished (no run, roadmap or trigger starts on it),
// true once finished, without an onboarding and with `keptActive` (keepProjectsActive: the projects that existed when
// this version first opened the workspace); `importReadings`, the import's readings done (project-onboarding.js);
// #600: `deepAnalysis`, the deep analysis after "Activate" (service/project-onboarding-deep-analysis.js).
// #721: `importAnalysis: { status: analyzing | analyzed }`, the import's paid analysis asked for (a cut one is resumed).
// #627: `probeState`, what the last probe confirmed or adjusted (keepProbeState).
// #742: ownedFolder / folderChanges: the checks before a removal deletes the project's folder.
// #198: `pushAccess` (true / false), the repository's push permission the onboarding read (readRepoInfo).
// #633: `workModel` (light / standard / full, spec R9), how work on the project is documented, picked at onboarding.
// #885: `issueModel` ({ model, effort }, packages/shared/issue-model.js), the model the Product Owner writes this project's
// issues on; none: the workspace agent's.
// #105: a folder on this computer given as a file:// URL is the clone's `source` (the clone's origin, where a run
// pushes), not the project's repository: `repo` is the folder's own origin when it is a git URL, else none (local backlog).
// #98: `fromFiles` (a plain folder, or a repository without a commit): the job makes the project's repository from a
// copy of the folder's files (folder-import.js) instead of a clone; it never has the folder as origin, so nothing is
// pushed to the folder. A repository without a commit that had a platform origin keeps it: the copy's origin is `repo`.
// #197: readUpstreamStatus(folder, base), a fork's facts (behind / ahead of upstream/<base>, last sync) the
// Projects screen and the project page show with Sync with the original (workflows/sync-fork.yaml).
// #1017: a clone (or a folder's copy) that fails, and one interrupted (a `cloning` record read with no job), is
// recorded here once as project.clone.failed (@craftorio/shared/event-record), with no run, its cause masked
// (safeUrl) and onboarding:retry as its action; a retry that fails again records nothing more, one that works
// closes it (project.clone.completed), and removeProject closes all the import's records (project.import.removed).
// `importSubject(id)`: the subject those records share (the onboarding's install records use it too).

const fs = require('fs');
const path = require('path');
const { fileURLToPath } = require('url');
const {
  gitSync,
} = require('../../engine/engine-git');
const {
  cloneArgs,
  cloneFolder,
  execGit,
  isGitUrl,
  pushableUrl,
} = require('../workspace/workspace');
const { insideFolder } = require('../machine/platform-paths');
const { childEnv, PLATFORM_CLIS } = require('../../engine/child-env');
const { cleanConfig } = require('../local/local-preview');
const { simulationOnly } = require('../../engine/simulation');
const { safeUrl } = require('../../engine/push-access');
const { recordEvent, recordFailure } = require('@craftorio/shared/event-record');
// #486: without a given default, the first checked development (solo, team or build) workflow;
// #790 / #791: the default's order and the kinds' (shared with the screens)
const {
  KIND_ENTRIES,
  firstBuild,
  kindEntry,
  projectDefault,
} = require('@craftorio/shared/default-workflow');
const IssueModel = require('@craftorio/shared/issue-model');
const {
  cleanDocsFolder,
  parseAutoMerge,
  parsePrReview,
  readManifest,
} = require('./project-manifest');
const { cleanBranch } = require('./project-branches');
const {
  fits,
  savedKind,
} = require('@craftorio/shared/run-inputs');
// #98: a plain folder's import (a new repository from a copy of its files) and its size limit
const {
  commitFolderFiles,
  FILE_URL,
  FOLDER_IMPORT_LIMIT_BYTES,
} = require('./folder-import');
// #632: a project's id, the rule the onboarding wizard shows too (re-exported for agents, skills, discovery);
// #633: the work models a project may keep
const {
  WORK_MODELS,
  newProjectFolderName,
  slugify,
} = require('@craftorio/shared/onboarding-model');
const {
  findPlatform,
  knownVisibility,
} = require('@craftorio/shared/platforms');
// #735: the kinds and the keys a project's run defaults may override (read at call time: no load cycle)
const runDefaultsModule = () => require('./project-run-defaults');

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

const metaFile = (dir, id) => path.join(dir, `${id}.json`);

// #639: the clones this process runs, by project file; a new process starts with none
const jobs = new Map();
const jobKey = (dir, id) => path.resolve(metaFile(dir, id));
const INTERRUPTED = 'The clone was interrupted before it ended.';

// Persist cloneFailed across restarts so retries do not reopen the same failure.
/** #1017: the subject every record of a project's import shares (clone, install, removal). @param {string} id */
const importSubject = (id) => `project-import:${id}`;

function recordCloneFailure(dir, id, saved, error, cause) {
  if (saved.cloneFailed === true) return true;
  try {
    patchMeta(dir, id, { cloneFailed: true });
  } catch (err) {
    recordFailure(err, { name: 'project.clone.marker_failed', module: 'project', scope: { projectId: id } });
    return false;
  }
  recordFailure(error, {
    name: 'project.clone.failed',
    module: 'project',
    scope: { projectId: id },
    cause: safeUrl(cause),
    correlation: { subject: importSubject(id) },
    actions: [{ channel: 'onboarding:retry', params: { projectId: id } }],
  });
  return true;
}

// A successful retry also closes records created before cloneFailed existed.
function closeCloneFailure(id, open, retry) {
  if (!open && !retry) return;
  recordEvent({ kind: 'success', name: 'project.clone.completed', module: 'project', scope: { projectId: id }, correlation: { subject: importSubject(id) } });
}

/**
 * A saved project (its <id>.json) with its id, its status and whether its folder exists and is a git checkout.
 * @param {string} dir the workspace's projects folder
 * @param {string} id
 * The record is free-form (every field the onboarding and the settings saved), so the type stays loose.
 * @returns {any} the record plus { id: string, status: string, exists: boolean, isGit: boolean }
 */
function readProject(dir, id) {
  return readRecord(dir, id, true);
}

// readProject's body; #1017: `record` false for the record updateProject answers (a write, not a reading)
function readRecord(dir, id, record) {
  const p = JSON.parse(fs.readFileSync(metaFile(dir, id), 'utf8'));
  const orphan = p.status === 'cloning' && !jobs.has(jobKey(dir, id));
  const status = orphan ? 'failed' : (p.status || 'ready');
  const marked = orphan && record && recordCloneFailure(dir, id, p, new Error(p.cloneError || INTERRUPTED), p.cloneError || INTERRUPTED);
  return { ...p, id, ...(marked ? { cloneFailed: true } : {}), status, ...(orphan ? { cloneError: p.cloneError || INTERRUPTED } : {}), exists: isDir(p.folder), isGit: isDir(path.join(p.folder || '', '.git')), active: isActive(p) };
}

/** #599: a project is active (runs, roadmap and triggers start on it) once its onboarding is finished; one without
 * an onboarding, or kept active by keepProjectsActive (it existed before this version), is active. */
const isActive = (/** @type {any} */ p) => !p?.onboarding || p.onboarding.finished === true || p.keptActive === true;

// #599: the file (in the projects folder, not a record: no .json) saying keepProjectsActive ran in this workspace
const KEPT_ACTIVE_FILE = '.kept-active-599';

/**
 * #599: once per workspace, the first time a version with the import's readings opens it: every project that exists
 * then stays active (`keptActive: true` in its record), its old wizard finished or not, with or without runs; the
 * projects created later are active only once their onboarding is finished. Recorded in KEPT_ACTIVE_FILE, never again.
 * @param {string} dir the projects folder
 * @returns {string[]} the ids of the projects kept active (none after the first time)
 */
function keepProjectsActive(dir) {
  const marker = path.join(dir, KEPT_ACTIVE_FILE);
  if (fs.existsSync(marker)) return [];
  const kept = [];
  for (const p of listProjects(dir)) {
    if (p.error) continue;
    if (p.keptActive !== true) patchMeta(dir, p.id, { keptActive: true });
    kept.push(p.id);
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(marker, JSON.stringify({ at: new Date().toISOString(), projects: kept }, null, 2));
  return kept;
}

/** #607: the project stays active while its questions are answered (`keptActive`, isActive). @param {string} dir @param {string} id */
const keepActive = (dir, id) => patchMeta(dir, id, { keptActive: true });

/**
 * #627: the probe's said-and-seen state on the record (`probeState`, fronts/analyser/areas/probe.js); not one of
 * updateProject's fields, so no screen's save writes it. @param {string} dir @param {string} id @param {any} state
 */
const keepProbeState = (dir, id, state) => patchMeta(dir, id, { probeState: state });

/** #1017: the import's install failed and its record is open (`installFailed`, read after a restart too); not an
 * updateProject field. @param {string} dir @param {string} id @param {boolean} failed */
const keepInstallFailure = (dir, id, failed) => patchMeta(dir, id, { installFailed: failed ? true : null });

// #639: merges `patch` into the saved record (keeps what an edit changed meanwhile); null fields are dropped
function patchMeta(dir, id, patch) {
  const next = { ...JSON.parse(fs.readFileSync(metaFile(dir, id), 'utf8')), ...patch };
  for (const k of Object.keys(patch)) if (patch[k] == null) delete next[k];
  fs.writeFileSync(metaFile(dir, id), JSON.stringify(next, null, 2));
}

// #639: the clone job: ends the record in ready (with the clone's manifest when no workflow was checked) or failed.
// #790: the manifest's `default` is the project's default (a given one wins); #791: its `kinds` map is saved too.
// #140: onStep(id, text) hears each step as it runs (the onboarding's analysis log): `$ git clone <url> <folder>`,
// or the copy of a plain folder; it never fails the clone.
// #1017: the job ends only the import it started (endClone): a project removed meanwhile, or removed and imported
// again under the same id, keeps its record, its failure records and its own clone job.
function startClone(dir, id, { git, defaultWorkflow = null, onStep = null, retry = false }) {
  const key = jobKey(dir, id);
  const step = (text) => { try { onStep?.(id, text); } catch { /* the log only */ } };
  let job = /** @type {Promise<void> | undefined} */ (undefined), started = /** @type {any} */ (null), settled = false;
  job = (async () => {
    let cloneTransport = null;
    try {
      const p = started = JSON.parse(fs.readFileSync(metaFile(dir, id), 'utf8'));
      if (p.fromFiles) {
        // #98: a plain folder (or a repository without a commit): a new repository from a copy of its files
        const from = fileURLToPath(p.source);
        step(`Copying the files of ${from} into a new repository at ${p.folder} (one first commit, no git clone)`);
        await commitFolderFiles(from, p.folder, { git, origin: p.repo || null });
      } else {
        // #79: cloned with the URL runs can push with; #105: from the folder. #198: SSH first (the probe through the
        // caller's git), else HTTPS with the platform CLI as the clone's credential helper (cloneArgs); the log and
        // the record (cloneTransport) say which and why
        const { url, cli, transport, reason, reasonKey, reasonParams } = await pushableUrl(p.source || p.repo, { run: git, cwd: path.dirname(p.folder) });
        if (transport) {
          step(`transport: ${transport === 'ssh' ? 'SSH' : 'HTTPS'} (${reason})`);
          cloneTransport = { transport, reason, ...(reasonKey ? { reasonKey, reasonParams: reasonParams || {} } : {}) };
        }
        step(`$ git clone ${url} ${p.folder}`);
        await git(cloneArgs({ cli }, url, p.folder), path.dirname(p.folder));
      }
      if (p.source && !p.fromFiles) {
        const from = fileURLToPath(p.source);
        const upstream = await git(['remote', 'get-url', 'upstream'], from).then((url) => String(url).trim(), () => '');
        if (upstream) await git(['remote', 'add', 'upstream', withoutCredentials(upstream)], p.folder);
      }
      const patch = { status: 'ready', cloneError: null, ...(cloneTransport ? { cloneTransport } : {}) };
      if (!cleanWorkflows(p.workflows).length) {
        const manifest = await projectManifest({ folder: p.folder });
        // #285: the manifest's `release_flow` (the release-flow templates write it) is the release entry's variant
        const workflows = cleanWorkflows(manifest?.workflows?.map((w) => ({ ...w, origin: 'manifest', ...(w.name === 'release' && manifest.release_flow ? { variant: manifest.release_flow } : {}) })));
        if (workflows.length) Object.assign(patch, { workflows, defaultWorkflow: cleanWorkflowName(defaultWorkflow) || manifest.default || firstBuild(workflows) });
        const workflowKinds = cleanWorkflowKinds(manifest?.kinds);
        if (workflowKinds && !cleanWorkflowKinds(p.workflowKinds)) patch.workflowKinds = workflowKinds;
      }
      // #286: the release flow read from the clone (after the manifest: a release_flow it names wins)
      const listed = patch.workflows || cleanWorkflows(p.workflows);
      const withFlow = await withDetectedReleaseFlow(p.folder, listed);
      if (withFlow !== listed) patch.workflows = withFlow;
      endClone(dir, id, started, { patch, retry });
    } catch (e) {
      endClone(dir, id, started, { error: e });
    } finally {
      if (jobs.get(key) === job) jobs.delete(key);
      settled = true;
    }
  })();
  // a job that ended before its first wait (its record could not be read) is not kept
  if (!settled) jobs.set(key, job);
  return job;
}

// #1017: a clone job's end, on the import it started only (`started`, its record's createdAt; null: none was read):
// ready, its open failure closed, or failed and recorded
function endClone(dir, id, started, /** @type {{ patch?: any, retry?: boolean, error?: any }} */ end) {
  try {
    const cur = started && fs.existsSync(metaFile(dir, id)) ? JSON.parse(fs.readFileSync(metaFile(dir, id), 'utf8')) : null;
    if (!cur || cur.createdAt !== started.createdAt) return;
    if (!('error' in end)) { patchMeta(dir, id, { ...end.patch, cloneFailed: null }); closeCloneFailure(id, cur.cloneFailed === true, end.retry); return; }
    const message = String(end.error?.message || end.error);
    patchMeta(dir, id, { status: 'failed', cloneError: message });
    recordCloneFailure(dir, id, cur, end.error, message);
  } catch { /* the project was removed */ }
}

// a new record's status: ready without a clone; failed with a caller's cloneError, never cloned (retryClone clones
// it; #107: the onboarding no longer saves a refused access check, it creates nothing)
const cloneState = (cloned, cloneError) => (!cloned ? { status: 'ready' } : cloneError ? { status: 'failed', cloneError: String(cloneError) } : { status: 'cloning' });

/** #640: the clone job this process runs for the project (a promise that never rejects), null when none runs. */
const cloneJob = (dir, id) => jobs.get(jobKey(dir, id)) || null;

/**
 * Every saved project, sorted by name; a record that cannot be read is { id, name, error }.
 * @param {string} dir the workspace's projects folder
 * @returns {any[]}
 */
function listProjects(dir) {
  if (!isDir(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      const id = f.slice(0, -5);
      try { return readProject(dir, id); } catch (e) { return { id, name: id, error: e.message }; }
    })
    .sort((a, b) => String(a.name).localeCompare(String(b.name)) || a.id.localeCompare(b.id));
}

const notEmpty = (folder) => isDir(folder) && fs.readdirSync(folder).length > 0;

// createProject's folder: its parent for a clone (the folder itself empty or missing), else the folder
// (#632 fresh: empty or missing) → the repository, read from the folder's origin when none was given
async function prepareFolder(folder, { repo, cloned, fresh, git }) {
  if (cloned) {
    if (notEmpty(folder)) throw new Error(`The folder ${folder} is not empty and is not a git repository; cannot clone into it.`);
    fs.mkdirSync(path.dirname(folder), { recursive: true });
    return repo;
  }
  // #99: also the clash with an imported project's clone in repos/<slug>, refused before anything is written
  if (fresh && notEmpty(folder)) throw new Error(`The folder ${folder} is not empty; a new project needs an empty folder. Choose another name.`);
  fs.mkdirSync(folder, { recursive: true });
  if (!repo && isDir(path.join(folder, '.git'))) return git(['remote', 'get-url', 'origin'], folder).then((s) => s.trim() || null, () => null);
  return repo;
}

// #105: the origin of the folder a file:// URL names, kept when it is a git URL (a platform's repository); else null
async function folderRemote(source, git) {
  let folder;
  try { folder = fileURLToPath(source); } catch { return null; }
  // #98: only the folder's own git (a plain folder inside another repository has no remote of its own)
  if (!fs.existsSync(path.join(folder, '.git'))) return null;
  const origin = await git(['remote', 'get-url', 'origin'], folder).then((s) => String(s || '').trim(), () => '');
  return origin && isGitUrl(origin) ? withoutCredentials(origin) : null;
}

// #105: an http(s) URL without its user:token part, so the project's record never holds a credential (#1000: up to
// the last `@` before the path, as the user may be an e-mail)
function withoutCredentials(url) {
  return String(url).replace(/^(https?:\/\/)[^/]+@/i, '$1');
}

// #105: the given repository, or for a file:// folder its remote (folderRemote) and the folder as the clone's source
async function repoAndSource(given, git) {
  const repo = String(given || '').trim() || null;
  if (!repo || !FILE_URL.test(repo)) return { repo, source: null };
  return { repo: await folderRemote(repo, git), source: repo };
}

// createProject's folder: the given one, else (#84) the clone's own name in reposDir, or its free sibling (name-2…)
// when that folder holds something else; #98: a copy of a folder's files needs an empty one (cloneFolder's fresh)
function projectFolder(given, { from, reposDir, fallback, fromFiles }) {
  return path.resolve(String(given || '').trim() || (from && reposDir ? cloneFolder(from, reposDir, { fresh: fromFiles }).dir : fallback));
}

/**
 * Creates a project. If `repo` is given and the folder is not a git repository, it returns at once
 * with status 'cloning' and clones the repository into it in the background (the folder must be
 * empty or not exist; #639); otherwise the project is 'ready' at once.
 * @param {{ name: string, folder?: string, repo?: string, description?: string, kind?: string | null }} data
 * @param {{ git?: Function, reposDir?: string, cloneError?: string }} opts reposDir: <workspace>/repos;
 *   cloneError (#640, the access check refused the repository): the project is saved 'failed' with
 *   that reason and nothing is cloned (retryClone clones it); fresh (#632, a new project): its folder must be
 *   empty or not exist; fromFiles (#98, a file:// plain folder or repository without a commit): the job makes a new
 *   repository from a copy of its files (folder-import.js commitFolderFiles) instead of cloning it; onStep (#140):
 *   the clone job's steps as they run (startClone)
 */
async function createProject(dir, data, /** @type {{ git?: typeof execGit, reposDir?: string | null, cloneError?: string | null, fresh?: boolean, fromFiles?: boolean, onStep?: ((id: string, text: string) => void) | null }} */ { git = execGit, reposDir = null, cloneError = null, fresh = false, fromFiles = false, onStep = null } = {}) {
  const name = String(data.name || '').trim();
  if (!name) throw new Error('Enter the project name.');
  fs.mkdirSync(dir, { recursive: true });

  // #108: the one rule the wizard shows too (slug, or the first free <slug>-2, -3…)
  const id = newProjectFolderName(name, fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)));

  const resolved = await repoAndSource(data.repo, git);
  const { source } = resolved;
  let { repo } = resolved;
  const from = source || repo;
  // #99: a new project's repository in reposDir, like an import; its record stays <dir>/<id>.json
  const folder = projectFolder(data.folder, { from, reposDir, fallback: path.join(fresh && reposDir ? reposDir : dir, id), fromFiles });

  const cloned = !!from && (fromFiles || !isDir(path.join(folder, '.git')));
  const prepared = await prepareFolder(folder, { repo: from, cloned, fresh, git });
  if (!source) repo = prepared;

  const localPreview = cleanLocalPreview(data.localPreview);
  // #472: install without the dependencies' scripts; #166: on by default for every project (the
  // user's own checkout too) until the owner turns it off; the project dialog's own choice wins
  const ignoreInstallScripts = typeof data.ignoreInstallScripts === 'boolean' ? data.ignoreInstallScripts : true;
  // #486: the workflows checked in Create Project's Workflows block, and the project's default;
  // none checked for a repository being cloned (its manifest could not be read before): the clone job reads it
  const given = cleanWorkflows(data.workflows);
  const defaultWorkflow = cleanWorkflowName(data.defaultWorkflow) || (given.length ? firstBuild(given) : null);
  // #286: an existing checkout's release flow, read from its files (a cloned one: after the clone, startClone)
  const workflows = cloned ? given : await withDetectedReleaseFlow(folder, given);
  // #791: the workflow of each kind, given (the wizard's or a caller's) or the manifest's at the clone
  const workflowKinds = cleanWorkflowKinds(data.workflowKinds);
  // #745: the platform the wizard picked for a host its URL does not name; #735: the confirmed kind
  const platform = cleanPlatform(data.platform);
  const kind = cleanKind(data.kind);
  const project = { name, description: data.description?.trim() || '', folder, repo, ...(source ? { source } : {}), ...(fromFiles && source ? { fromFiles: true } : {}), ...(platform ? { platform } : {}), ...(kind ? { kind } : {}), ...cloneState(cloned, cloneError), ...(localPreview ? { localPreview } : {}), ignoreInstallScripts, ...(data.preferRepositoryWorkflows === true ? { preferRepositoryWorkflows: true } : {}), ...(workflows.length ? { workflows } : {}), ...(defaultWorkflow ? { defaultWorkflow } : {}), ...(workflowKinds ? { workflowKinds } : {}), createdAt: new Date().toISOString() };
  fs.writeFileSync(metaFile(dir, id), JSON.stringify(project, null, 2));
  if (project.status === 'cloning') startClone(dir, id, { git, defaultWorkflow: data.defaultWorkflow, onStep });
  return readProject(dir, id);
}

/** #639: clones a 'failed' project again: removes the partial folder and returns at once as 'cloning'. #140: onStep, startClone's. */
async function retryClone(dir, id, /** @type {{ git?: typeof execGit, onStep?: ((id: string, text: string) => void) | null }} */ { git = execGit, onStep = null } = {}) {
  const p = readProject(dir, id);
  if (p.status !== 'failed') throw new Error('Only a project whose clone failed can retry it.');
  if (!p.source && !p.repo) throw new Error('The project has no repository to clone.');
  fs.rmSync(p.folder, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(p.folder), { recursive: true });
  patchMeta(dir, id, { status: 'cloning', cloneError: null });
  startClone(dir, id, { git, onStep, retry: true });
  return readProject(dir, id);
}

/**
 * #639: whether `repo` can be cloned, from `git ls-remote` (never clones); 'no-git' when git is not installed.
 * #107: a refused one says its `cause`: 'not-a-git-repo' (a folder on this computer without git), 'repo-not-found'
 * (git found no repository at the URL: it does not exist, or the account cannot see it), else 'repo-no-access'
 * (the credentials were refused: a private repository, or a wrong URL asked without credentials).
 * @returns {Promise<{ status: 'reachable' | 'no-access' | 'no-network' | 'no-git', cause?: 'not-a-git-repo' | 'repo-not-found' | 'repo-no-access', message?: string }>}
 */
async function checkAccess(repo, { git = lsRemote } = {}) {
  try {
    await git(['ls-remote', String(repo || '').trim(), 'HEAD']);
    return { status: 'reachable' };
  } catch (e) {
    const message = String(e?.message || e);
    if (e?.code === 'ENOENT') return { status: 'no-git', message };
    // the network first: an SSH host that cannot be resolved also says "Could not read from remote repository"
    if (e?.code === 'ETIMEDOUT' || /Could not resolve host|Failed to connect|Couldn't connect|Connection (timed out|refused)|timed out|Network is unreachable|No such host/i.test(message)) return { status: 'no-network', message };
    // not-a-git-repo only for a folder on this computer (an SSH URL with a wrong path says the same words)
    const cause = !isGitUrl(String(repo || '').trim()) && /does not appear to be a git repository|not a git repository/i.test(message) ? 'not-a-git-repo'
      : /not found|does not appear to be a git repository/i.test(message) ? 'repo-not-found' : 'repo-no-access';
    return { status: 'no-access', cause, message };
  }
}

// #639: git ls-remote with the allowlisted environment of the platform CLIs (their tokens), no prompt;
// the SSH agent's socket passes too, so an SSH URL the clone (full environment) reaches answers 'reachable'
const lsRemote = (args, cwd) => execGit(args, cwd, { env: childEnv(process.env, { platforms: PLATFORM_CLIS, passthrough: ['SSH_AUTH_SOCK', 'SSH_AGENT_PID'] }), timeout: 30000 });

// #198: the repository's push permission as the onboarding read it (true / false; anything else forgets it), so
// the push check after a restart skips a repository without push kept in "Work locally"
function patchPushAccess(next, patch) {
  if (patch.pushAccess === undefined) return;
  if (typeof patch.pushAccess === 'boolean') next.pushAccess = patch.pushAccess;
  else delete next.pushAccess;
}

// #885: the model that writes this project's issues; null: the workspace agent's again
function patchIssueModel(next, patch) {
  if (patch.issueModel === undefined) return;
  if (patch.issueModel) next.issueModel = IssueModel.checked(patch.issueModel);
  else delete next.issueModel;
}

// #259: where the project's SDLC documents live (docs-location.js); none: its own repository, docs/work
function patchDocs(next, patch, dir, id) {
  if (patch.docs === undefined) return;
  const docs = cleanDocs(patch.docs, dir, id);
  if (docs) next.docs = docs;
  else delete next.docs;
  // #304 local documents: the workspace folder is made now, a git repository without a remote
  if (docs?.mode === 'local') initLocalDocs(localDocsDir(dir, id));
}

// #304 the folder of a project's local-only documents: <workspace>/documents/<id>, never inside a repository
const localDocsDir = (projectsDir, id) => path.join(path.dirname(path.resolve(projectsDir)), 'documents', String(id));

// #304 a local git repository on main with one empty commit (the Documents channel's commits and the runs'
// worktrees need a branch), no remote, so nothing is ever pushed; an existing repository is left as it is
function initLocalDocs(folder) {
  if (fs.existsSync(path.join(folder, '.git'))) return;
  fs.mkdirSync(folder, { recursive: true });
  // #657: synchronous, the project's record is written in the same turn: once for a project, on an empty repository
  const git = (args) => gitSync(folder, args, { timeout: 10000, stderr: 'pipe' });
  git(['init', '-q']);
  git(['symbolic-ref', 'HEAD', 'refs/heads/main']);
  // the run identity's rule (worktree.js identityArgs): the user's own when git has one, else the fixed one
  let email = '';
  try { email = String(git(['config', 'user.email'])).trim(); } catch { /* none configured */ }
  const identity = email ? [] : [...require('../../engine/worktree').FALLBACK_IDENTITY];
  git([...identity, '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'docs: start the local documents']);
}

// #304 a new documents repository ({ mode: 'new', name, visibility }, the wizard's "Another repository › A new
// one"): never dropped silently (the documents would fall back to the product's docs/work). A simulated engine
// creates nothing outside the machine; a real one does not create it here either (the platform's CLI, the
// lockdown): both refuse with what to do, the project's record unchanged (updateProject writes nothing)
function refuseNewDocsRepo(v) {
  const name = String(v.name || '').trim() || '(no name)';
  if (simulationOnly()) throw new Error(`Simulation only: no documents repository is created (${name}); pick an existing repository or keep this one.`);
  throw new Error(`The documents repository ${name} is not created by Craftorio yet: create it on your platform${v.visibility === 'public' ? '' : ' (private)'}, add it to the workspace, then pick it in Project Settings › Documents.`);
}

/** The project's on/off settings of `patch` applied to `next` (updateProject). */
function patchFlags(next, patch) {
  // #138: a new issue the Product Owner registers joins the existing epic it matches clearly, with no extra click
  // #472: the dependency install of a run skips the packages' scripts (--ignore-scripts)
  // #554: the repository's copy of a workflow runs even when the workspace holds the owner's edited copy
  // #810: a merge from the app (the PR monitor's card) deletes the merged branch
  for (const key of [
    'autoEpic',
    'deleteBranchAfterMerge',
    'ignoreInstallScripts',
    'preferRepositoryWorkflows',
  ]) {
    if (patch[key] !== undefined) next[key] = !!patch[key];
  }
}

/**
 * The project record with `patch` applied. #267: `workflowsOf(next)` → { <kind>: { inputs } }, the project's
 * workflow of each kind, which `patch.workflowInputs` is cleaned against (none given: nothing is kept).
 */
function updateProject(dir, id, patch, { workflowsOf = null } = {}) {
  const cur = JSON.parse(fs.readFileSync(metaFile(dir, id), 'utf8'));
  const next = { ...cur };
  if (patch.name !== undefined) next.name = String(patch.name).trim() || cur.name;
  if (patch.description !== undefined) next.description = String(patch.description).trim();
  if (patch.repo !== undefined) next.repo = String(patch.repo).trim() || null;
  patchFlags(next, patch);
  // #422: the run's auto-merge of the PR/MR ({ enabled, method, require_review_score? }), the manifest's rule
  if (patch.autoMerge !== undefined) next.autoMerge = parseAutoMerge(patch.autoMerge);
  // #421: the PR review of the PRs people open (Project Settings' value, wins over the manifest's pr_review)
  if (patch.prReview !== undefined) next.prReview = parsePrReview(patch.prReview);
  // how to run a run's worktree from a gate (Run locally); overrides the workflow's orchestrator.local_preview
  if (patch.localPreview !== undefined) next.localPreview = cleanLocalPreview(patch.localPreview);
  // the fingerprint of the declared run command the owner confirmed (#115): a changed one asks again
  if (patch.localPreviewConfirmed !== undefined) next.localPreviewConfirmed = patch.localPreviewConfirmed ? String(patch.localPreviewConfirmed) : null;
  // #485: the repository workflows the owner accepted, { <file>: { commit, blob } } (a changed file asks again)
  if (patch.acceptedWorkflows !== undefined) next.acceptedWorkflows = { ...(patch.acceptedWorkflows || {}) };
  patchWorkflows(next, patch);
  // #360: each analysis seed's deterministic tool, { <seed id>: command }, run instead of the Oracle
  if (patch.seedTools !== undefined) next.seedTools = Object.fromEntries(Object.entries(patch.seedTools || {}).filter(([, c]) => String(c || '').trim()).map(([k, c]) => [k, String(c).trim()]));
  // #745: the project's git platform (github / gitlab) for a self-hosted host; null: read from the URL
  if (patch.platform !== undefined) next.platform = cleanPlatform(patch.platform);
  // #738: the owner's fork of the repository (Fork + PR, cleanFork)
  if (patch.fork !== undefined) next.fork = cleanFork(patch.fork, cur.repo);
  // #588: the production branch a version goes up to (any name); empty or not a branch name: none (one branch)
  if (patch.productionBranch !== undefined) next.productionBranch = cleanBranch(patch.productionBranch);
  patchPushAccess(next, patch);
  // #735: backend / frontend / full-stack as the owner confirmed it, and the run defaults edited on the project page
  if (patch.kind !== undefined) next.kind = cleanKind(patch.kind);
  if (patch.runDefaults !== undefined) next.runDefaults = cleanRunDefaults(patch.runDefaults);
  if (Array.isArray(patch.sensitivePaths)) next.sensitivePaths = cleanSensitivePaths(patch.sensitivePaths);
  // #267: the project's own workflow parameters per kind, against its workflows (workflowKinds already patched)
  if (patch.workflowInputs !== undefined) next.workflowInputs = cleanWorkflowInputs(patch.workflowInputs, workflowsOf ? workflowsOf(next) : {});
  patchDocs(next, patch, dir, id);
  patchOnboarding(next, patch);
  // #633: the work model picked at onboarding (light / standard / full); any other value keeps the previous one
  if (WORK_MODELS.includes(patch.workModel)) next.workModel = patch.workModel;
  patchIssueModel(next, patch);
  patchVisibility(next, patch);
  patchStatus(next, patch);
  if (patch.folder !== undefined) moveFolder(next, cur, patch.folder, jobs.has(jobKey(dir, id)));
  fs.writeFileSync(metaFile(dir, id), JSON.stringify(next, null, 2));
  return readRecord(dir, id, false);
}

// #158: updateProject's repository visibility read from its platform, { value, repo, at } (read again when the
// repo changes); anything but public / private / internal clears it
function patchVisibility(next, patch) {
  if (patch.repoVisibility === undefined) return;
  const v = patch.repoVisibility;
  next.repoVisibility = v && knownVisibility(v.value) ? { value: knownVisibility(v.value), repo: v.repo ? String(v.repo) : null, at: String(v.at || new Date().toISOString()) } : null;
}

// updateProject's workflows. #486: the project's set ({ name, origin, category? }) and its default for new
// items; #791: the workflow and inputs of each kind of work ({ feature?, fix?: { name, inputs } }); null or
// empty: none of its own. The Feature entry is the default workflow: whoever saves a new default (the
// Overview's Make default and Remove, the wizard's Finish) moves a saved Feature entry to it, its inputs kept
function patchWorkflows(next, patch) {
  const before = next.defaultWorkflow;
  if (patch.workflows !== undefined) next.workflows = cleanWorkflows(patch.workflows);
  if (patch.defaultWorkflow !== undefined) next.defaultWorkflow = cleanWorkflowName(patch.defaultWorkflow);
  if (patch.workflowKinds !== undefined) next.workflowKinds = cleanWorkflowKinds(patch.workflowKinds);
  else if (next.workflowKinds?.feature && next.defaultWorkflow && next.defaultWorkflow !== before) {
    next.workflowKinds = { ...next.workflowKinds, feature: { ...next.workflowKinds.feature, name: next.defaultWorkflow } };
  }
}

// #1017: updateProject's clone status, set by the engine itself (a restart's leftover in tests); the
// projects:update channel drops it, so a screen never sets it; applied before moveFolder, whose #639 rule (a
// failed clone pointed at another folder is ready) always wins
function patchStatus(next, patch) {
  if (['cloning', 'failed', 'ready'].includes(patch.status)) next.status = patch.status;
}

// updateProject's folder change: the old folder joins previousFolders; #639: a project whose clone failed,
// pointed at another folder (cloned by hand), is ready, so Retry never removes the owner's folder
function moveFolder(next, cur, value, cloning) {
  const folder = path.resolve(String(value).trim());
  if (!isDir(folder)) throw new Error(`Folder does not exist: ${folder}`);
  const moved = !cur.folder || path.resolve(cur.folder) !== folder;
  if (moved && cur.folder) next.previousFolders = [...new Set([...(cur.previousFolders || []), cur.folder])];
  if (moved && cur.status && cur.status !== 'ready' && !cloning) {
    next.status = 'ready';
    delete next.cloneError;
  }
  next.folder = folder;
}

// { install, command, url, cwd?, env? } with empty fields dropped; null without a command (the action is hidden)
const cleanLocalPreview = (v) => cleanConfig(v);

// #745: a known platform's id (github, gitlab), else null
const cleanPlatform = (v) => findPlatform(v)?.id || null;
// #738: the owner's fork of the repository (Fork + PR): { url (origin), upstream (the original), dependentPr? },
// null: none. dependentPr: how a dependent roadmap item's PR opens, 'wait-and-rebase' (default, not stored)
// or 'depends-on' (at once, "Depends on #<parent's PR>")
function cleanFork(v, repo) {
  if (!v?.url) return null;
  return {
    url: String(v.url).trim(),
    upstream: String(v.upstream || repo || '').trim() || null,
    ...(v.dependentPr === 'depends-on' ? { dependentPr: 'depends-on' } : {}),
  };
}
// #259 where the documents live: { mode: 'repo', project, folder } (another existing project), { mode: 'project',
// folder } (a folder of its own repository other than docs/work); anything else: null (its own docs/work).
// #308 `explicit: true` keeps { mode: 'project', folder: 'docs/work' }: the owner chose the own repository
// over what the repository's manifest declares (Project Settings sends it only when there is one).
// The folder's rule (relative, no `..` nor `.git`) is cleanDocsFolder, shared with the manifest's docs.
// #290 `push` (commit and push the documents automatically) kept only when it is a boolean. #652 the person's own
// choice: `false` turns publishing off on this computer over the manifest's team rule, `true` on, absent follows the
// manifest; the documents folder of the product's own repository keeps it too (only that folder is published).
// #304 { mode: 'local' }: documents only on this machine, in the workspace (localDocsDir), never pushed.
function cleanDocs(v, dir, id) {
  if (!v || typeof v !== 'object') return null;
  if (v.mode === 'local') return { mode: 'local' };
  if (v.mode === 'new') refuseNewDocsRepo(v);
  const folder = cleanDocsFolder(v.folder);
  const push = typeof v.push === 'boolean' ? { push: v.push } : {};
  if (v.mode === 'repo') {
    const other = String(v.project || '').trim();
    if (!other || other === id || !fs.existsSync(metaFile(dir, other))) return null;
    return { mode: 'repo', project: other, folder: folder || 'docs/work', ...push };
  }
  if (v.mode === 'project' && folder && folder !== 'docs/work') return { mode: 'project', folder, ...push };
  if (v.mode === 'project' && v.explicit === true) return { mode: 'project', folder: 'docs/work', explicit: true, ...push };
  if (v.mode === 'project' && v.push === true) return { mode: 'project', folder: 'docs/work', push: true };
  return null;
}
// #735: backend / frontend / full-stack, else null (detected from the facts)
const cleanKind = (v) => (runDefaultsModule().KINDS.includes(v) ? v : null);

function cleanSensitivePaths(paths) {
  const clean = paths.filter((file) => typeof file === 'string').map((file) => file.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, ''));
  return [...new Set(clean.filter((file) => file && !/^(?:\/|[A-Za-z]:)|[\x00-\x1f]/.test(file) && !file.split('/').includes('..')))];
}
// #735: the run defaults the owner set on the project page, only the known keys, empty ones dropped
function cleanRunDefaults(v) {
  const out = {};
  for (const k of runDefaultsModule().OVERRIDABLE) {
    const val = v?.[k];
    if (Array.isArray(val)) out[k] = val.map((s) => String(s).trim()).filter(Boolean);
    else if (typeof val === 'string' && val.trim()) out[k] = val.trim();
  }
  return Object.keys(out).length ? out : null;
}

// #741: the wizard's state, { step (a step id), picks (an object), finished }; null: none
function cleanOnboarding(v) {
  if (!v || typeof v !== 'object') return null;
  const picks = v.picks && typeof v.picks === 'object' && !Array.isArray(v.picks) ? JSON.parse(JSON.stringify(v.picks)) : {};
  return { step: String(v.step || 'start'), picks, finished: v.finished === true, ...(v.forkChoice === 'declined' ? { forkChoice: 'declined' } : {}) };
}

// #741: the new-project wizard's state (its step, the owner's picks, finished), so an onboarding resumes; #599: the
// import's readings done, kept so a restart does not read them again
function patchOnboarding(next, patch) {
  if (patch.onboarding !== undefined) next.onboarding = cleanOnboarding(patch.onboarding);
  if (patch.importUpstream !== undefined) {
    if (typeof patch.importUpstream === 'string' && /^https:\/\/[\w.-]+(?:\/[\w.-]+){2,}$/.test(patch.importUpstream)) next.importUpstream = patch.importUpstream;
    else delete next.importUpstream;
  }
  if (patch.importReadings !== undefined) next.importReadings = cleanImportReadings(patch.importReadings);
  if (patch.deepAnalysis !== undefined) next.deepAnalysis = cleanDeepAnalysis(patch.deepAnalysis);
  // #721: the import's paid analysis asked for, { status: analyzing | analyzed }: one cut by a restart goes on
  if (patch.importAnalysis !== undefined) {
    if (['analyzing', 'analyzed'].includes(patch.importAnalysis?.status)) next.importAnalysis = { status: patch.importAnalysis.status };
    else delete next.importAnalysis;
  }
}

const DEEP_STATUSES = ['waiting', 'running', 'ready', 'failed'];

// #600: the deep analysis after "Activate", { status, endedAt?, head? (the clone's HEAD at its end), analyses: { <id>: { status, attention?, error?, code? } } }; null: none
function cleanDeepAnalysis(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const analyses = {};
  for (const [id, a] of Object.entries(v.analyses && typeof v.analyses === 'object' ? v.analyses : {})) {
    if (!DEEP_STATUSES.includes(a?.status)) continue;
    analyses[id] = {
      status: a.status,
      ...(Number.isFinite(a.attention) ? { attention: a.attention } : {}),
      ...(a.error != null ? { error: String(a.error).slice(0, 2000) } : {}),
      ...(a.code != null ? { code: String(a.code) } : {}),
    };
  }
  return { status: DEEP_STATUSES.includes(v.status) ? v.status : 'waiting', ...(v.endedAt ? { endedAt: String(v.endedAt) } : {}), ...(v.head ? { head: String(v.head).slice(0, 64) } : {}), analyses };
}

// #599: the import's readings done, { <reading id>: { status: 'done', facts: [{ key, value, where }] } }; null: none
function cleanImportReadings(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out = {};
  for (const [id, r] of Object.entries(v)) {
    if (r?.status !== 'done') continue;
    const facts = (Array.isArray(r.facts) ? r.facts : []).filter((f) => f && typeof f.key === 'string' && f.key)
      .map((f) => ({ key: f.key, value: f.value ?? null, where: String(f.where ?? ''),
        ...(typeof f.count === 'number' ? { count: f.count } : {}), ...(typeof f.path === 'string' ? { path: f.path } : {}),
        ...(typeof f.framework === 'string' ? { framework: f.framework } : {}), ...(f.staticSite === true ? { staticSite: true } : {}),
        ...(typeof f.excerpt === 'string' ? { excerpt: f.excerpt } : {}),
        ...(f.evidence && typeof f.evidence === 'object' && !Array.isArray(f.evidence) ? { evidence: f.evidence } : {}),
      }));
    out[id] = { status: 'done', facts };
  }
  return Object.keys(out).length ? out : null;
}

// #486: a workflow's name without its .yaml suffix; null when empty
const cleanWorkflowName = (v) => String(v ?? '').trim().replace(/\.ya?ml$/i, '') || null;

// #486: [{ name, origin, category?, variant?, ci? }], one per name, in the given order; #729: the
// variant and the CI pick of the new-project wizard's step 3 kept
function cleanWorkflows(list) {
  const seen = new Set();
  const out = [];
  const opt = (key, v) => { const s = typeof v === 'string' ? v.trim() : ''; return s ? { [key]: s } : {}; };
  for (const w of Array.isArray(list) ? list : []) {
    const name = cleanWorkflowName(w?.name);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const category = String(w.category ?? '').trim();
    out.push({ name, origin: String(w.origin ?? '').trim() || 'workspace', ...(category ? { category } : {}), ...opt('variant', w.variant), ...opt('ci', w.ci) });
  }
  return out;
}

// #286: `workflows` (cleaned) with the release flow the repository's files show (release-analysis.js) as the release
// entry's variant (flowOf reads it); the same list when a variant is already given, the folder is no repository, or
// the flow is the default (milestone) or manual. A release entry added here is `origin: 'detected'`: it names the
// flow only, not a workflow the owner picked (the Product Owner's offer ignores it, default-workflow.js).
async function withDetectedReleaseFlow(folder, workflows) {
  if (workflows.some((w) => w.name === 'release' && w.variant) || !folder || !isDir(path.join(folder, '.git'))) return workflows;
  try {
    const { analyzeReleaseProcess, projectAfterFlowSwitch, RELEASE_FLOWS } = require('../releases');
    const { flow } = await analyzeReleaseProcess(folder);
    if (flow === 'milestone' || !RELEASE_FLOWS.includes(flow)) return workflows;
    return cleanWorkflows(projectAfterFlowSwitch({ workflows }, flow).workflows.map((w) => (w.name === 'release' && !w.origin ? { ...w, origin: 'detected' } : w)));
  } catch {
    return workflows;
  }
}

// #267: one saved value of a workflow parameter: a non-blank text (trimmed), a number, a boolean or a list of texts
function cleanParamValue(def, v) {
  const value = typeof v === 'string' ? v.trim()
    : Array.isArray(v) ? v.map((s) => String(s).trim()).filter(Boolean)
      : typeof v === 'number' || typeof v === 'boolean' ? v : undefined;
  if (value === undefined || value === '' || !fits(def, value)) return undefined;
  return value;
}

// #267: the project's own workflow parameters, { <kind>: { <input>: value } }, cleaned against `workflows`
// ({ <kind>: { inputs } }, each kind's workflow): only its `project: true` inputs, values inside their enum;
// a kind without a workflow is dropped; nothing left: null. #573: a project-wide input given under another kind
// is saved under Feature's (savedKind), unless Feature's own value is given too
function cleanWorkflowInputs(value, workflows) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out = {};
  for (const [kind, given] of Object.entries(value)) {
    const defs = workflows?.[kind]?.inputs;
    if (!defs || !given || typeof given !== 'object' || Array.isArray(given)) continue;
    for (const [k, v] of Object.entries(given)) {
      if (defs[k]?.project !== true) continue;
      const target = savedKind(kind, k);
      if (target !== kind && Object.hasOwn(value[target] || {}, k)) continue;
      const clean = cleanParamValue(defs[k], v);
      if (clean !== undefined) out[target] = { ...out[target], [k]: clean };
    }
  }
  return Object.keys(out).length ? out : null;
}

// #791: { <kind>: { name, inputs } } with only the known kinds, each a workflow name and a plain object of inputs; null when empty
function cleanWorkflowKinds(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out = {};
  for (const kind of KIND_ENTRIES) {
    const e = v[kind];
    const name = cleanWorkflowName(typeof e === 'string' ? e : e?.name);
    if (!name) continue;
    const inputs = e?.inputs && typeof e.inputs === 'object' && !Array.isArray(e.inputs) ? e.inputs : {};
    out[kind] = { name, inputs: JSON.parse(JSON.stringify(inputs)) };
  }
  return Object.keys(out).length ? out : null;
}

// #790: the repository's manifest of a project's folder (no folder, or none there: nothing declared)
const manifestOf = (project) => (project?.folder ? readManifest(project.folder) : null);

/**
 * #486, #790: the workflow file a project's new items use (`<name>.yaml`), always a value: the project's
 * `defaultWorkflow`, its manifest's `default`, the first build workflow of its set, `feature.yaml`
 * (DefaultWorkflow.projectDefault). Never a setting: a second argument is ignored.
 */
function projectDefaultWorkflow(project) {
  return `${projectDefault(project, manifestOf(project)?.default)}.yaml`;
}

/**
 * #791: the project's workflow of a kind of work (#278: any of DefaultWorkflow.KINDS, one per issue
 * type, each its own entry) → { name, inputs }: the record's `workflowKinds`, the manifest's `kinds`,
 * the wizard's picks, last the kind's bundled default (DefaultWorkflow.kindEntry).
 */
function workflowForKind(project, kind) {
  return kindEntry(project, manifestOf(project), kind);
}

/**
 * #790, #791: a project's record for the screens, which read no file: with `manifest` ({ default, kinds })
 * when its repository declares either, so DefaultWorkflow.current and kindEntry follow the engine's order.
 */
// #422: and its `auto_merge` when the manifest turns it on (Project Settings show it as the starting value)
// #420: and its `language` when the manifest sets one (the project page says the repository's content language)
function withManifest(project) {
  const m = manifestOf(project);
  const autoMerge = m?.auto_merge?.enabled ? { auto_merge: m.auto_merge } : {};
  const language = m?.language ? { language: m.language } : {};
  return m?.default || Object.keys(m?.kinds || {}).length || autoMerge.auto_merge || language.language
    ? { ...project, manifest: { default: m.default, kinds: m.kinds, ...autoMerge, ...language } }
    : project;
}

const AFTER_CLONE = 'The repository could not be read without credentials: its workflows manifest will be read after cloning.';

/**
 * #486: a repository's workflows manifest (.craftorio/project.yaml, packages/engine/domains/project/project-manifest.js) before the
 * project exists: from a local folder, or from a remote repository through its provider's contents
 * API (gh api / glab api), else an unauthenticated raw read for a public one. Never clones.
 * @param {{ url?: string, folder?: string }} target
 * @returns {Promise<{ workflows: object[], default: string|null, kinds: object, docs?: { repo: string|null, folder: string }, errors?: string[], preferenceErrors?: string[], problems?: object[], pending?: true, message?: string, mode?: string, auto_merge?: object, importInputs?: object, branches?: object }|null>}
 *   null: no manifest; errors: the manifest's own (invalid YAML, an unknown category), shown by the block;
 *   #790 / #791: `default` and `kinds` as the manifest declares them (what the wizard and the project page read)
 */
async function projectManifest(target, { exec, fetch = globalThis.fetch } = {}) {
  const { LEGACY_MANIFEST_FILE, MANIFEST_FILE, parseManifest } = require('./project-manifest');
  const entries = (text) => {
    const { workflows, default: def, kinds, errors, preferenceErrors, problems, release_flow: releaseFlow, docs, mode, auto_merge, autoMergeDeclared, importInputs, branches } = parseManifest(text);
    // #475 and its `docs` when it declares one: the wizard's unanswered documents question then leaves it to the manifest
    return { workflows, default: def, kinds, ...(releaseFlow ? { release_flow: releaseFlow } : {}), ...(docs ? { docs } : {}), ...(mode ? { mode } : {}),
      ...(autoMergeDeclared ? { auto_merge } : {}), ...(importInputs ? { importInputs } : {}), ...(branches ? { branches } : {}),
      ...(errors.length ? { errors } : {}), ...(preferenceErrors.length ? { preferenceErrors } : {}), ...(problems.length ? { problems } : {}) };
  };
  if (target?.folder) {
    const file = [MANIFEST_FILE, LEGACY_MANIFEST_FILE].map((f) => path.join(String(target.folder), ...f.split('/'))).find((f) => fs.existsSync(f));
    if (!file) return null;
    return entries(fs.readFileSync(file, 'utf8'));
  }
  const issues = require('../backlog/issues');
  const parsed = issues.parseRepoUrl(target?.url);
  if (!parsed) return null;
  const platform = issues.platformOfHost(parsed.host);
  const adapter = platform && issues.adapterOf(platform);
  if (adapter?.fileCommand) {
    let missing = 0;
    for (const name of [MANIFEST_FILE, LEGACY_MANIFEST_FILE]) {
      const { cli, args } = adapter.fileCommand(parsed, name);
      try {
        const out = await (exec || issues.execCli)(cli, args);
        return entries(decodeContents(out));
      } catch (e) {
        if (/\b404\b|not found/i.test(String(e?.message))) missing++;
        else break;
      }
    }
    if (missing === 2) return null;
  }
  // no CLI that can read it: a public repository's raw file
  for (const name of [MANIFEST_FILE, LEGACY_MANIFEST_FILE]) {
    const raw = require('@craftorio/shared/platforms').rawFileUrl(platform, parsed, name);
    try {
      const res = typeof fetch === 'function' ? await fetch(raw) : null;
      if (res?.ok) return entries(await res.text());
    } catch { /* offline: read after cloning */ break; }
  }
  return { workflows: [], default: null, kinds: {}, pending: true, message: AFTER_CLONE };
}

// gh api's contents JSON ({ content: base64 }) or a raw file's text
function decodeContents(out) {
  try {
    const doc = JSON.parse(out);
    if (doc && typeof doc.content === 'string') return Buffer.from(doc.content, doc.encoding || 'base64').toString('utf8');
  } catch { /* the raw text */ }
  return String(out ?? '');
}

/**
 * Removes only the project entry; the project folder is not deleted (#742: the service area
 * project-remove.js deletes it on request, with ownedFolder and folderChanges below).
 */
function removeProject(dir, id) {
  fs.rmSync(metaFile(dir, id), { force: true });
  // #1017: a removal closes every open record of the project's import (the clone's and the install's; their flags
  // go with the record)
  recordEvent({ kind: 'success', name: 'project.import.removed', module: 'project', scope: { projectId: id }, correlation: { subject: importSubject(id) } });
  return true;
}

/**
 * #742: whether `folder` is one the app made: a folder strictly inside one of `roots` (<workspace>/repos/, the
 * clones and, #99, the new projects' folders; <workspace>/projects/, the new projects' folders made before #99), never a root itself nor a path escaping it.
 */
function ownedFolder(folder, roots) {
  if (!folder) return false;
  return roots.filter(Boolean).some((root) => insideFolder(folder, root, { strict: true }));
}

/**
 * #742: what deleting a git folder would lose: dirty (`git status --porcelain`, the paths) and unpushed (the
 * local commits on no remote branch, `<hash> <subject>`, at most 50; none without a remote). A folder that is not a repository of
 * its own (no .git) loses nothing git knows: both empty.
 */
async function folderChanges(folder, { git = execGit } = {}) {
  if (!folder || !fs.existsSync(path.join(String(folder), '.git'))) return { dirty: [], unpushed: [] };
  const lines = (out) => String(out || '').split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean);
  const dirty = lines(await git(['status', '--porcelain'], folder).catch(() => '')).map((l) => l.slice(3) || l);
  // the issue's rule: commits ahead of a remote; a repository with no remote at all has no upstream to be ahead of
  const remotes = lines(await git(['remote'], folder).catch(() => ''));
  const unpushed = remotes.length ? lines(await git(['log', '--branches', '--not', '--remotes', '--format=%h %s', '-n', '50'], folder).catch(() => '')) : [];
  return { dirty, unpushed };
}

/**
 * #197: how far a fork's local <base> is from the original: `upstream` <base> fetched first (a failed fetch reads
 * the last fetch's counts), then upstreamBehind (the original's commits the local <base> lacks) and upstreamAhead
 * (the local <base>'s own commits), worktree.compareWithRemote's counts. lastSync: the commit date of the last
 * commit both share (the merge base), ISO, null when unknown. Base: the given one, else the folder's default
 * (local-push defaultBase), returned as upstreamBase (the base the counts are of). `fetch: false` counts from the
 * last fetch only (local, no network). → null for a folder that is not a fork (no `upstream` remote), not a
 * repository, or whose upstream/<base> was never fetched.
 */
async function readUpstreamStatus(folder, base, { fetch = true } = {}) {
  const {
    compareWithRemote,
    repoRoot,
    tryGit,
    validBranchName,
  } = require('../../engine/worktree');
  const root = folder ? await repoRoot(folder) : null;
  if (!root || !(await tryGit(['remote', 'get-url', 'upstream'], root))) return null;
  // #177: the base-update's own defaultBase (local-push.js, a releases file, re-exports it)
  const name = base || await require('../../engine/base-update').defaultBase(root);
  if (!validBranchName(name)) return null;
  const { ahead, behind, compared } = await compareWithRemote({ root, base: name, fetch, remote: 'upstream' });
  if (!compared) return null;
  const shared = await tryGit(['merge-base', `refs/heads/${name}`, `refs/remotes/upstream/${name}`], root);
  const lastSync = (shared && await tryGit(['log', '-1', '--format=%cI', shared], root)) || null;
  return { upstreamBehind: behind, upstreamAhead: ahead, upstreamBase: name, lastSync };
}


module.exports = {
  checkAccess,
  cleanWorkflowInputs,
  cloneJob,
  createProject,
  FOLDER_IMPORT_LIMIT_BYTES,
  folderChanges,
  importSubject,
  keepActive,
  keepInstallFailure,
  keepProbeState,
  keepProjectsActive,
  listProjects,
  localDocsDir,
  ownedFolder,
  projectDefaultWorkflow,
  projectManifest,
  readProject,
  readUpstreamStatus,
  removeProject,
  retryClone,
  slugify,
  updateProject,
  withManifest,
  withoutCredentials,
  workflowForKind,
};
