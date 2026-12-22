// @ts-check
// #1017: the record of a failed dependency install of an import (installDeps, service/areas/project-onboarding.js).
// A failed install is recorded once as project.install.failed, with no run: the command, a short excerpt of its
// output (no colour codes, an address's password masked) and onboarding:install-deps as its action. A retry that
// fails again records nothing more; one that works closes it (project.install.completed), also after a restart: the
// open failure is saved on the import's record (`installFailed`, projects.keepInstallFailure). The clone's failure is recorded by the clone job (domains/project/projects.js),
// never by follow; a removal closes both (projects.removeProject, project.import.removed) and forgets the import
// here; an install that ends after its import was removed records nothing. This process also keeps them by import
// (the record's createdAt).

const path = require('path');
const { recordEvent, recordFailure } = require('@craftorio/shared/event-record');
const { stripAnsi } = require('../engine/ci-reports');
const { safeUrl } = require('../engine/push-access');
const projects = require('../domains/project');

// the characters of a failed install's output its record keeps (the end, where npm says why)
const INSTALL_EXCERPT_CHARS = 1500;

// the open failure saved on the import's record (projects.keepInstallFailure); a record already gone keeps nothing
function keep(projectsDir, projectId, failed) {
  try { projects.keepInstallFailure(projectsDir, projectId, failed); } catch { /* the project was removed */ }
}

// the imports whose failed install is recorded and not closed yet, by projects folder, id and import (the
// record's createdAt: a project removed and imported again under the same id is another import)
const open = new Set();
const prefixOf = (projectsDir, projectId) => `${path.resolve(projectsDir)}\n${projectId}\n`;
const keyOf = (projectsDir, projectId, importedAt) => `${prefixOf(projectsDir, projectId)}${importedAt || ''}`;

/**
 * Records a failed install once, or closes the open record when the install worked.
 * @param {string} projectsDir
 * @param {{ id: string, createdAt?: string, installFailed?: boolean }} project the imported project the install ran for
 * @param {string} subject the import's subject (projects.importSubject), shared with the clone and the removal
 * @param {{ code?: number, output?: string, fallback?: string } | null | undefined} r installWithFallback's answer
 * @param {string} command the install command offered
 * @param {string} why the failure's reason
 * @param {{ wasFailed?: boolean, current?: { createdAt?: string, installFailed?: boolean } | null }} [opts] wasFailed: the install had failed
 *   before (a saved state, maybe of an earlier process): a success closes the record even when this process never
 *   opened it; current: the project's record read once the install ended (given: null or another import, i.e. the
 *   project was removed meanwhile or imported again, records nothing)
 */
function noteInstall(projectsDir, project, subject, r, command, why, { wasFailed = false, current } = {}) {
  if (current !== undefined && (!current || current.createdAt !== project.createdAt)) return;
  const projectId = project.id;
  const key = keyOf(projectsDir, projectId, project.createdAt);
  // the record's installFailed: a failure recorded by an earlier process, still open
  const saved = (current || project).installFailed === true;
  if (r?.code === 0) {
    // the hub keeps the open occurrence across restarts: the success with the same subject closes it
    if (open.delete(key) || wasFailed || saved) recordEvent({ kind: 'success', name: 'project.install.completed', module: 'service-projects', scope: { projectId }, correlation: { subject } });
    if (saved) keep(projectsDir, projectId, false);
    return;
  }
  if (open.has(key) || saved) return;
  open.add(key);
  keep(projectsDir, projectId, true);
  const excerpt = safeUrl(stripAnsi(String(r?.output || ''))).trim().slice(-INSTALL_EXCERPT_CHARS);
  recordFailure(new Error(safeUrl(why)), {
    name: 'project.install.failed',
    module: 'service-projects',
    scope: { projectId },
    correlation: { subject },
    evidence: { facts: { command: safeUrl(command), ...(r?.fallback ? { fallback: safeUrl(r.fallback) } : {}), excerpt } },
    actions: [{ channel: 'onboarding:install-deps', params: { projectId } }],
  });
}

/**
 * Forgets a removed project's open install failure (its removal closed the record).
 * @param {string} projectsDir
 * @param {string} projectId
 */
function forgetInstall(projectsDir, projectId) {
  const prefix = prefixOf(projectsDir, projectId);
  for (const key of open) if (key.startsWith(prefix)) open.delete(key);
}

module.exports = {
  forgetInstall,
  noteInstall,
};
