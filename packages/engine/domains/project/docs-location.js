// #259 where a project's SDLC documents live (intent, spec, plan, test, maintain of each work item), the one
// place that answers it. The project record's `docs` (cleanDocs, projects.js):
//   - none, or { mode: 'project', folder? }: the project's own repository, `folder` (docs/work by default);
//   - { mode: 'repo', project: <id>, folder? }: another workspace project's repository (a documents repository,
//     e.g. Craftorio's craftorio-docs with its items under `intents/`); the app commits there, and pushes with
//     #290's `push` (Project Settings › Documents, "Commit and push automatically"; #799 on by default when that
//     repository has an `origin` remote, `push: false` turns it off);
//   - #304 { mode: 'local' }: only on this machine, <workspace>/documents/<id> (projects.localDocsDir, a git folder
//     without a remote made when the setting is saved): separate, never pushed.
// - docsLocation(projectsDir, projectOrId) → { mode, repo, folder, docsProjectId, separate, push, pushSource }:
//   `repo` the git folder the documents are in (absolute), `folder` relative to it with `/`, `push` whether the
//   documents are published (#652 below), `pushSource` who decided ('person' | 'team' | 'default', #799); throws a
//   plain error when the documents project is unknown or has no folder yet.
// - docsRunInputs(location) → { docs_repo, docs_folder, docs_branch, docs_push }: what a workflow declaring
//   `docs_folder` gets at its start (service/areas/runs.js): empty docs_repo / docs_branch and docs_push 'no' in
//   the project's own repository, so its prompts and its worktree are today's (the product is never pushed).
// #308 the order: the record's Settings `docs` (source 'settings'), else the repository's manifest `docs`
//   (.craftorio/project.yaml, source 'manifest': its repo matched to a workspace project by its remote, push by the rule below;
//   no such project, or its clone failed or still runs: { missing: true, missingRepo, repo: null }, never the
//   product's docs/work; a run of write-doc / sdlc-record is refused then), else the own repository's docs/work
//   (source 'default'). projectOfRepo(projectsDir, repo, selfId): that workspace project, whatever its status.
// #652 `push` (every act of the Documents screen published at once, engine/docs-publish.js): the person's own setting
//   first (the record's docs.push false: off on this computer; true: on), else the manifest's team rule (`docs.push:
//   true`), whatever the source; the documents folder of the product's own repository publishes too (only that
//   folder's commits). Local only (#304) never. #799 else the default: on for a separate documents repository
//   (`mode: 'repo'`, from the Settings or the manifest) whose folder has an `origin` remote, off otherwise.
// The names avoid `path` / `dir`: chain-model.js fills those inputs of a chained run with the previous
// run's folder.
// @ts-check
'use strict';

const projects = require('./projects');
const { listBranches } = require('./project-inputs');
const { DOCS_FOLDER } = require('../../engine/work-item');
const { readManifest } = require('./project-manifest');
const { originOf, sameRepo } = require('../workspace/workspace');
const { repoCloneUrl } = require('@craftorio/shared/onboarding-model');

/** @param {any} project */
function docsSetting(project) {
  const d = project?.docs;
  // #652 push: the person's own true / false, undefined when they chose nothing (the manifest's rule decides)
  const push = typeof d?.push === 'boolean' ? d.push : undefined;
  if (d && d.mode === 'repo' && d.project) return { mode: 'repo', project: String(d.project), folder: d.folder || DOCS_FOLDER, push };
  // #304 local only: the workspace's folder of the project (projects.localDocsDir), never pushed
  if (d && d.mode === 'local') return { mode: 'local', project: null, folder: DOCS_FOLDER, push: false };
  return { mode: 'project', project: null, folder: (d && d.mode === 'project' && d.folder) || DOCS_FOLDER, push: d?.mode === 'project' ? push : undefined };
}

// #652 whether the documents are published, and #799 who decided (`pushSource`): the person's own setting first
// (false: off on this computer), else the team's rule in the repository's manifest (`docs.push: true`), else the
// default: on for a separate documents repository with an `origin` remote (a git config read, no process), off
// otherwise (the product's own repository, a repository with nothing to push to, a missing one)
/**
 * @param {any} project @param {boolean | undefined} own
 * @param {{ mode: string, separate: boolean, repo: string | null }} where
 * @returns {{ push: boolean, pushSource: 'person' | 'team' | 'default' }}
 */
function publishes(project, own, { mode, separate, repo }) {
  if (typeof own === 'boolean') return { push: own, pushSource: 'person' };
  if (teamRule(project)) return { push: true, pushSource: 'team' };
  return { push: mode === 'repo' && separate && !!repo && !!originOf(repo), pushSource: 'default' };
}
// #652 the manifest turns publishing on for everybody (Project Settings says so next to the switch: `team`)
const teamRule = (project) => !!project?.folder && readManifest(project.folder).docs?.push === true;
const team = (project) => (teamRule(project) ? { team: true } : {});

// #308 whether the project record carries the owner's own Settings choice (it wins over the manifest)
const hasSetting = (project) => {
  const d = project?.docs;
  return !!d && ((d.mode === 'repo' && !!d.project) || d.mode === 'project' || d.mode === 'local');
};

// #308 the workspace project whose repository is `repo` (its record's repo / source, or its folder's origin;
// a GitHub <owner>/<name> is its https URL, repoCloneUrl), whatever its clone's status
function projectOfRepo(projectsDir, repo, selfId) {
  const url = repoCloneUrl(repo);
  return projects.listProjects(projectsDir).find((p) => p.id !== selfId && p.folder
    && [p.repo, p.source, originOf(p.folder)].some((r) => r && sameRepo(r, url))) || null;
}

// #308 a project whose clone failed or is still running holds no documents yet: the location stays missing
// (the Documents screen's Add clones it again, projects:create)
const cloneReady = (p) => p.status !== 'failed' && p.status !== 'cloning';

/** @typedef {{ mode: string, repo: string | null, folder: string, docsProjectId: string | null, separate: boolean, push: boolean, pushSource: 'person' | 'team' | 'default', source: string, missing?: boolean, missingRepo?: string, manifest?: boolean, team?: boolean }} DocsLocation */

/**
 * #308 the location the project's manifest declares (`docs` of .craftorio/project.yaml), null when none
 * @param {string} projectsDir
 * @param {any} project
 * @returns {DocsLocation | null}
 */
function manifestLocation(projectsDir, project) {
  if (!project.folder) return null;
  const docs = readManifest(project.folder).docs;
  if (!docs) return null;
  const own = typeof project.docs?.push === 'boolean' ? project.docs.push : undefined;
  const base = { folder: docs.folder, source: 'manifest', ...team(project) };
  if (!docs.repo) return { mode: 'project', repo: project.folder, docsProjectId: null, separate: false, ...base, ...publishes(project, own, { mode: 'project', separate: false, repo: project.folder }) };
  const docsProject = projectOfRepo(projectsDir, docs.repo, project.id);
  // never the product's own folder: the Documents screen offers to add the missing repository
  if (!docsProject || !cloneReady(docsProject)) return { mode: 'repo', repo: null, docsProjectId: null, separate: true, missing: true, missingRepo: docs.repo, ...base, ...publishes(project, own, { mode: 'repo', separate: true, repo: null }) };
  const separate = docsProject.folder !== project.folder;
  return { mode: 'repo', repo: docsProject.folder, docsProjectId: docsProject.id, separate, ...base, ...publishes(project, own, { mode: 'repo', separate, repo: docsProject.folder }) };
}

/**
 * @param {string} projectsDir
 * @param {any} projectOrId
 * @returns {DocsLocation}
 */
function docsLocation(projectsDir, projectOrId) {
  const project = typeof projectOrId === 'string' ? projects.readProject(projectsDir, projectOrId) : projectOrId;
  if (!project) throw new Error('Unknown project.');
  if (!hasSetting(project)) {
    const declared = manifestLocation(projectsDir, project);
    if (declared) return declared;
  }
  const setting = docsSetting(project);
  const source = hasSetting(project) ? 'settings' : 'default';
  // #308 the owner's choice won over a manifest that declares one: Project Settings offers to follow it again
  const declared = source === 'settings' && !!project.folder && !!readManifest(project.folder).docs ? { manifest: true, ...team(project) } : {};
  // #304 local only: a git folder of the workspace, separate from the product, no remote
  if (setting.mode === 'local') {
    return { mode: 'local', repo: projects.localDocsDir(projectsDir, project.id), folder: setting.folder, docsProjectId: null, separate: true, push: false, pushSource: 'default', source, ...declared };
  }
  if (setting.mode !== 'repo') {
    const repo = project.folder || null;
    return { mode: 'project', repo, folder: setting.folder, docsProjectId: null, separate: false, ...publishes(project, setting.push, { mode: 'project', separate: false, repo }), source, ...declared };
  }
  let docsProject = null;
  try { docsProject = projects.readProject(projectsDir, String(setting.project)); } catch { docsProject = null; }
  if (!docsProject) throw new Error(`The documents project ${setting.project} of ${project.name || project.id} does not exist: choose another one in the project's Settings.`);
  if (!docsProject.folder) throw new Error(`The documents project ${docsProject.name || docsProject.id} has no folder yet.`);
  const separate = docsProject.folder !== project.folder;
  return { mode: 'repo', repo: docsProject.folder, folder: setting.folder, docsProjectId: docsProject.id, separate, ...publishes(project, setting.push, { mode: 'repo', separate, repo: docsProject.folder }), source, ...declared };
}

/** @param {{ repo: string | null, folder: string, separate: boolean, push?: boolean }} location */
async function docsRunInputs(location) {
  if (!location?.separate || !location.repo) return { docs_repo: '', docs_folder: location?.folder || DOCS_FOLDER, docs_branch: '', docs_push: 'no' };
  const { defaultBranch } = await listBranches(location.repo);
  return { docs_repo: location.repo, docs_folder: location.folder, docs_branch: defaultBranch || '', docs_push: location.push ? 'yes' : 'no' };
}

module.exports = {
  docsLocation,
  docsRunInputs,
  docsSetting,
  projectOfRepo,
};
