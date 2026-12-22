// Projects screen: the projects (a git folder or a cloned repository) and the runs of each.
// projects:inputHints: what the workflow input forms prefill (detected language, local branches).
// project:readFile (#257): a project file at an analysis's commit, for the read-only file view.
// projects:read-file (#256, renderer readProjectFolderFile): one file inside the project's folder as it is now,
// read-only, for the Security tab's file view; with redact: true (a file with a secret finding) its text goes
// through the baseline redaction (engine/redact-baseline.js), every line kept at its number.

const projects = require('../../domains/project/projects');
const { redactBaseline } = require('../../engine/redact-baseline');
const projectInputs = require('../../domains/project/project-inputs');
const { projectOfRepo } = require('../../domains/project/docs-location');
const {
  readProjectFile,
  readProjectFolderFile,
} = require('../../domains/project/project-file');
const {
  projectKindWorkflows,
  runDefaultsOf,
} = require('../seed-runs');
const {
  projectFacts,
  withAliases,
} = require('../../domains/project/project-run-defaults');
const { clientError, requireId, requireObject } = require('../common');
const { withUpstreamFacts } = require('../upstream-facts');
const {
  ANY,
  args,
  BOOL,
  FLAG,
  listOf,
  nullable,
  NUMBER,
  OBJECT,
  oneOf,
  PROJECT_ID,
  shape,
  STRING,
  text,
} = require('../schemas');

// A project, or null when the project is unknown.
const projectOf = (ctx, id) => { try { return id ? projects.readProject(ctx.ws.projects, id) : null; } catch { return null; } };

// a project's fields ({ name, folder, repo, workflows: [{ name, origin }], defaultWorkflow, ... }),
// checked by packages/engine/domains/project/projects.js
const PROJECT_DATA = OBJECT;

// #486: projects:manifest's one object, { url } (a remote repository) or { folder }
const manifestTarget = (arg) => {
  const target = requireObject(arg, 'manifest target');
  if (typeof target.url === 'string' && target.url.trim()) return { url: target.url.trim() };
  if (typeof target.folder === 'string' && target.folder.trim()) return { folder: target.folder.trim() };
  throw clientError('Invalid manifest target: expected { url } or { folder }.');
};

// #308 a repository git ls-remote cannot reach: a client error saying why (no access, not found, offline)
async function requireReachable(repo) {
  const access = await projects.checkAccess(repo);
  if (access.status === 'reachable') return;
  const { accessReason } = require('../areas/project-onboarding');
  const lead = access.status === 'no-access' ? 'there is no access to it, or it was not found' : null;
  const reason = String(accessReason(access) || '').trim().replace(/\.+$/, '');
  throw clientError(`Could not add ${repo}: ${lead ? `${lead}${reason ? ` (${reason})` : ''}` : reason || access.status}.`);
}

// #308 the Documents screen's Add of a repository the workspace already has: that project (a failed clone cloned
// again), never a second copy; null when there is none
async function existingOf(ctx, repo) {
  const found = projectOfRepo(ctx.ws.projects, repo, null);
  if (!found) return null;
  return found.status === 'failed' ? projects.retryClone(ctx.ws.projects, found.id) : found;
}

module.exports = (ctx) => [
  // #197: a fork's record carries its upstream facts and whether a run of it is live (service/upstream-facts.js)
  {
    channel: 'projects:list',
    method: 'listProjects',
    schema: { result: listOf(OBJECT) },
    fn: () => {
      const activeRuns = typeof ctx.activeRuns === 'function' ? ctx.activeRuns() : [];
      return Promise.all(projects.listProjects(ctx.ws.projects).map(projects.withManifest).map((p) => withUpstreamFacts(p, { activeRuns, onChange: (id) => ctx.projectsChanged?.(id) })));
    },
  },
  // #197: { projectId, upstream: true } when a background fetch of `upstream` moved a fork's counts (ctx.projectsChanged)
  { event: 'projects:changed', method: 'onProjectsChanged' },
  // #308 `checkAccess: true` (the Documents screen's Add): git ls-remote first, a refused repository is a 400 in words
  // and nothing is created nor cloned; a repository already in the workspace answers its project (existingOf)
  { channel: 'projects:create', method: 'createProject', params: 'data', schema: { params: PROJECT_DATA, result: OBJECT }, fn: async (data) => {
    const { checkAccess, ...given } = requireObject(data, 'project');
    if (checkAccess === true && given.repo) {
      await requireReachable(String(given.repo));
      const existing = await existingOf(ctx, String(given.repo));
      if (existing) return existing;
    }
    return projects.createProject(ctx.ws.projects, given, { reposDir: ctx.ws.repos });
  } },
  // #304 a new documents repository ({ docs: { mode: 'new' } }) is refused by updateProject, which writes nothing:
  // the rest of the wizard's Finish (workflows, kind) is saved first, then the refusal reaches the toast
  { channel: 'projects:update', method: 'updateProject', params: ['id', 'patch'], schema: { params: args({ id: PROJECT_ID, patch: PROJECT_DATA }, ['id']), result: OBJECT }, fn: ({ id, patch: given }) => {
    const pid = requireId(id, 'project id');
    // #1017: the clone's status is the engine's own (updateProject takes it from the domain only)
    const patch = { ...(given || {}) };
    delete patch.status;
    const opts = { workflowsOf: (next) => projectKindWorkflows(ctx, next) };
    if (patch?.docs?.mode === 'new') {
      const { docs, ...rest } = patch;
      if (Object.keys(rest).length) projects.updateProject(ctx.ws.projects, pid, rest, opts);
    }
    return projects.updateProject(ctx.ws.projects, pid, patch, opts);
  } },
  // #742: a bare id (the record only) or { id, deleteFolder, confirmed, confirmName } (service/areas/project-remove.js)
  {
    channel: 'projects:remove',
    method: 'removeProject',
    params: 'id',
    schema: {
      // the id's own check (requireId) names it in its 400, as projects:update's does (#333)
      params: oneOf(text(200, 'The project id: the record only.'), args({ id: text(200, 'The project id.'), deleteFolder: FLAG, confirmed: FLAG, confirmName: text(200, 'The project\'s name, typed to delete a folder the app did not make.') }, ['id'])),
      result: oneOf(BOOL, OBJECT),
    },
    fn: (arg) => ctx.projectRemove(arg),
  },
  // the page options of runs:list (#200) as the second argument
  {
    channel: 'projects:runs',
    method: 'listProjectRuns',
    params: ['id', '...opts'],
    schema: { params: args({ id: PROJECT_ID, offset: NUMBER, limit: NUMBER, filter: ANY, showSim: FLAG, q: nullable(text(1000)) }, ['id']), result: OBJECT },
    fn: (opts) => ctx.projectRuns({ ...opts, id: requireId(opts.id, 'project id') }),
  },
  // #486: a repository's workflows manifest before Create Project clones it: its entries, or null
  { channel: 'projects:manifest', method: 'projectManifest', params: 'target', schema: { params: args({ url: STRING, folder: STRING }), result: nullable(OBJECT) }, fn: (target) => projects.projectManifest(manifestTarget(target)) },
  // #257: a project file at an analysis's commit for the read-only file view: { file, text, changed, atCommit, missing? }
  // (domains/project/project-file.js); a path outside the project folder is the client's error
  {
    channel: 'project:readFile',
    method: 'readProjectFile',
    params: ['projectId', 'file', '...opts'],
    schema: { params: args({ projectId: PROJECT_ID, file: text(4096, 'The file, relative to the project folder.'), commit: nullable(STRING) }, ['projectId', 'file']), result: OBJECT },
    fn: async ({ projectId, file, commit }) => {
      const p = projectOf(ctx, projectId);
      if (!p?.folder) throw clientError('Unknown project, or a project with no folder.');
      try {
        return await readProjectFile(p.folder, file, { commit: commit || null });
      } catch (e) {
        throw e?.outside ? clientError(e.message) : e;
      }
    },
  },
  // #735: and the project's run defaults (`runDefaults`), what the run dialog prefills before the workflow's own
  {
    channel: 'projects:inputHints',
    method: 'projectInputHints',
    params: 'id',
    schema: { params: nullable(STRING), result: OBJECT },
    fn: async (id) => {
      const p = projectOf(ctx, id);
      const hints = await projectInputs.inputHints(p?.folder || null);
      // #75: the kind the files say now, apart from the picked one (`kind` on the record) and from a saved analysis
      const detectedKind = p ? projectFacts(p.folder).kind : null;
      return { ...hints, detectedKind, runDefaults: p ? withAliases(await runDefaultsOf(ctx, p)) : null };
    },
  },
  // #256: one file of the project's folder for the Security tab's file view (domains/project/project-file.js); its
  // own method name: readProjectFile is #257's project:readFile, with positional arguments
  {
    channel: 'projects:read-file',
    method: 'readProjectFolderFile',
    params: 'data',
    schema: {
      params: args({ projectId: PROJECT_ID, file: text(4096, 'The file, relative to the project\'s folder.'), redact: { ...BOOL, description: 'A file with a secret finding: its text with the baseline redaction (token shapes, private key blocks).' } }, ['projectId', 'file']),
      result: shape({ text: STRING, missing: BOOL, truncated: BOOL, binary: BOOL }, ['text', 'missing', 'truncated', 'binary']),
    },
    fn: (data) => {
      const { projectId, file, redact } = requireObject(data, 'read-file arguments');
      const p = projectOf(ctx, requireId(projectId, 'project id'));
      if (!p?.folder) throw clientError(`Unknown project: ${projectId}.`);
      let out;
      try { out = readProjectFolderFile(p.folder, file); } catch (e) { throw clientError(e.message); }
      return redact === true ? { ...out, text: redactBaseline(out.text) } : out;
    },
  },
];
