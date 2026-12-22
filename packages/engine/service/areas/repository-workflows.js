// Service area (#485): a project's repository workflows, the ones its .craftorio/project.yaml
// declares with a `file` (packages/engine/domains/project/project-manifest.js). They are read from the checkout's HEAD (the
// committed text, never an uncommitted edit), written to <workspace>/repository-workflows/<project>/<sha>/
// for the engine and the builder, and accepted by the owner per commit: projects/<id>.json keeps
// { <file>: { commit, blob } }, and a later commit that changes the file asks again (#468's answer
// for a checkout's settings). The Workflows screen lists them (areas/workflows.js), a run loads them
// capped (packages/engine/engine/run/load.js loadRepositoryWorkflow).

const fs = require('fs');
const path = require('path');
const projects = require('../../domains/project/projects');
const {
  LEGACY_MANIFEST_FILE,
  MANIFEST_FILE,
  parseManifest,
} = require('../../domains/project/project-manifest');
const { editedWorkspaceCopy, repositoryEntry } = require('../../domains/workflow/workflows');
const { loadWorkflow } = require('../../engine/workflow');
const { headOf } = require('../../engine/git-head');
const { gitOut } = require('../common');

// a commit's hash, short or full: 40 characters for SHA-1, 64 for a SHA-256 repository
const SHA = /^[0-9a-f]{7,64}$/i;
const FULL_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;

// #657: what git says of a commit never changes, and the roadmap, the Workflows screen and the triggers ask it on
// every read: an answer about a full hash is asked once (the last COMMIT_READS kept). A git that failed is asked again.
const COMMIT_READS = 500;
const commitReads = new Map(); // folder, commit and arguments → git's output
function gitAtCommit(folder, commit, args) {
  if (!FULL_SHA.test(commit)) return gitOut(folder, args);
  const key = JSON.stringify([path.resolve(folder), commit, args]);
  if (commitReads.has(key)) return commitReads.get(key);
  const out = gitOut(folder, args);
  if (out == null) return null;
  commitReads.set(key, out);
  if (commitReads.size > COMMIT_READS) commitReads.delete(commitReads.keys().next().value);
  return out;
}

// the manifest at a commit and the folder it sits in: .craftorio/, else .multiagent/ (a repository set
// up before the rename to Craftorio, T2c); null when the commit has neither
function manifestAt(folder, rev) {
  // which of the two the commit has (an empty answer is an answer: most repositories have none)
  const present = gitAtCommit(folder, rev, ['ls-tree', '--full-tree', '--name-only', rev, '--', MANIFEST_FILE, LEGACY_MANIFEST_FILE]);
  if (present == null) return null;
  for (const file of [MANIFEST_FILE, LEGACY_MANIFEST_FILE]) {
    if (!present.split('\n').includes(file)) continue;
    const text = gitAtCommit(folder, rev, ['show', `${rev}:${file}`]);
    if (text != null) return { text, dir: path.posix.dirname(file) };
  }
  return null;
}
// the diff since the last accepted commit the screen shows, cut past this
const MAX_DIFF = 20000;

module.exports = (ctx) => {
  const projectOf = (projectId) => {
    try { return projects.readProject(ctx.ws.projects, projectId); } catch { return null; }
  };

  // the manifest at HEAD of a project's folder: { head, manifest } or null (no folder, not git, no manifest)
  function headManifest(project) {
    if (!project?.folder || !project.exists) return null;
    const head = headOf(project.folder)?.commit;
    if (!head) return null;
    const at = manifestAt(project.folder, head);
    if (!at) return null;
    return { head, dir: at.dir, manifest: parseManifest(at.text, { appVersion: ctx.host?.appVersion }) };
  }

  const copiesDir = () => path.join(ctx.ws.root, 'repository-workflows');
  // whether a path is one of those copies (a resumed run records the file it ran)
  const isRepositoryCopy = (file) => path.resolve(String(file)).startsWith(copiesDir() + path.sep);

  // the committed text of a repository workflow, as a file of the workspace the engine can load
  function materialize(project, commit, rel) {
    const text = gitAtCommit(project.folder, commit, ['show', `${commit}:${rel}`]);
    if (text == null) return null;
    const dest = path.join(copiesDir(), path.basename(project.id), commit, path.posix.basename(rel));
    if (!fs.existsSync(dest)) {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, `${text}\n`);
    }
    return dest;
  }

  /**
   * The repository workflows of a project at its HEAD.
   * @returns {{ errors: string[], items: Array<{ file, entry, commit, changedCommit, accepted, acceptedCommit, path, diff }>, categories: object }}
   *   file: the workflow file's basename (what workflows:accept and run:start take); changedCommit: the
   *   last commit that changed the file, null once accepted (#794: the screen's reason to accept); categories:
   *   the category the manifest gives a workflow it names without a file ({ <name>: category })
   */
  function repositoryWorkflows(projectId) {
    const project = projectId ? projectOf(projectId) : null;
    const found = headManifest(project);
    if (!found) return { errors: [], items: [], categories: {} };
    const { head, dir, manifest } = found;
    if (manifest.errors.length) return { errors: manifest.errors, items: [], categories: {} };
    const categories = Object.fromEntries(manifest.workflows.filter((e) => !e.file && e.category).map((e) => [e.name, e.category]));
    const accepted = project.acceptedWorkflows || {};
    const items = [];
    for (const entry of manifest.workflows.filter((e) => e.file)) {
      const rel = `${dir}/${entry.file}`;
      const blob = gitAtCommit(project.folder, head, ['rev-parse', `${head}:${rel}`]);
      if (!blob) continue; // declared but never committed: nothing to accept yet
      const file = path.posix.basename(entry.file);
      const prev = accepted[file] || null;
      const ok = !!prev && prev.blob === blob;
      // what changed since the commit the owner accepted last
      const diff = prev && !ok ? (gitAtCommit(project.folder, head, ['diff', prev.commit, head, '--', rel]) || '').slice(0, MAX_DIFF) : '';
      const changedCommit = ok ? null : gitAtCommit(project.folder, head, ['log', '-1', '--format=%H', head, '--', rel]) || head;
      items.push({ file, entry, commit: head, changedCommit, accepted: ok, acceptedCommit: prev?.commit || null, path: materialize(project, head, rel), diff });
    }
    return { errors: [], items, categories };
  }

  // The owner accepts a repository workflow for one commit of the project's repository.
  function acceptWorkflow({ projectId, file, commit }) {
    const project = projectOf(projectId);
    if (!project) throw new Error(`Project not found: ${projectId}`);
    const sha = String(commit || '');
    if (!SHA.test(sha) || gitOut(project.folder, ['cat-file', '-e', `${sha}^{commit}`]) == null) throw new Error(`Commit ${sha} is not in the repository of ${project.name || projectId}.`);
    const at = manifestAt(project.folder, sha);
    const entry = at == null ? null : repositoryEntry(parseManifest(at.text).workflows, path.basename(String(file || '')));
    const blob = entry && gitOut(project.folder, ['rev-parse', `${sha}:${at.dir}/${entry.file}`]);
    if (!blob) throw new Error(`Workflow ${file} is not declared in ${MANIFEST_FILE} at commit ${sha.slice(0, 7)}.`);
    const full = gitOut(project.folder, ['rev-parse', `${sha}^{commit}`]);
    // #188: a workflow that does not load (e.g. a delegation to an agent it does not define) is refused here,
    // naming the cause, not when a run of it starts
    try { loadWorkflow(materialize(project, full, `${at.dir}/${entry.file}`)); } catch (e) {
      throw new Error(`Workflow ${file} at commit ${sha.slice(0, 7)} does not load: ${String(e?.message || e).split('\n')[0]}`);
    }
    projects.updateProject(ctx.ws.projects, project.id, { acceptedWorkflows: { ...(project.acceptedWorkflows || {}), [entry.file.split('/').pop()]: { commit: full, blob } } });
    return true;
  }

  // the one of `items` (repositoryWorkflows' list) a run of `file` means, or null
  function itemOf(items, file) {
    const entry = repositoryEntry(items.map((w) => w.entry), path.basename(String(file || '')));
    return items.find((w) => w.entry === entry) || null;
  }

  // The repository workflow a run of `file` in this project means, or null (the workspace's)
  const repositoryWorkflow = (projectId, file) => itemOf(repositoryWorkflows(projectId).items, file);

  // #133: projectWorkflowFile for several files of one project, the repository's workflows read once
  // (its git calls), on the first lookup: a screen that looks up each item's workflow in one draw
  function projectWorkflowFiles(projectId) {
    let items = null;
    return (file) => {
      if (projectId && !items) items = repositoryWorkflows(projectId).items;
      const repo = projectId ? itemOf(items, file) : null;
      if (!repo) return ctx.workflowPath(file).file;
      const edited = editedWorkspaceCopy([file, repo.file], ctx.workflowDirs());
      return edited && !projectOf(projectId)?.preferRepositoryWorkflows ? path.join(ctx.ws.workflows, edited) : repo.path;
    };
  }

  // The file to read `file`'s inputs and metadata from for a project, as a run of it finds it
  // (runs.js runWorkflowFile, without its acceptance check: the run refuses that when it starts): a
  // workflow only the repository declares has no workspace copy, so ctx.workflowPath cannot find it
  const projectWorkflowFile = (projectId, file) => projectWorkflowFiles(projectId)(file);

  return {
    acceptWorkflow,
    // #568: the triggers are read from the same committed manifest (areas/triggers.js)
    headManifest,
    isRepositoryCopy,
    projectWorkflowFile,
    projectWorkflowFiles,
    repositoryWorkflow,
    repositoryWorkflows,
  };
};
