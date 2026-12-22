// @ts-check
// The event catalog (#999): every name an event may be recorded under (packages/shared/event-record.js) and the
// module that owns it, as packages/engine/modules.json names it.
//   EVENT_CATALOG                       { '<module.action.result>': { module } }, one entry per line, sorted
//   catalogProblems(catalog, modules)   one text per entry with a bad name or an unknown module ([] when all are fine)
// The name's first part may be an alias (`release` for `releases`): only `module` links the event to its module.
// A published name is never reused with another meaning.

/** @type {Record<string, { module: string }>} */
const EVENT_CATALOG = {
  'ci.check.failed': { module: 'run-git' },
  'control.request.failed': { module: 'transport' },
  'desktop.notification.failed': { module: 'service-workspace' },
  'engine.process.crashed': { module: 'transport' },
  'engine.process.interrupted': { module: 'transport' },
  'engine.startup.failed': { module: 'transport' },
  'platform.subprocess.failed': { module: 'platform' },
  'platform.worker.failed': { module: 'platform' },
  'po.label.failed': { module: 'po' },
  'project.clone.completed': { module: 'project' },
  'project.clone.failed': { module: 'project' },
  'project.clone.marker_failed': { module: 'project' },
  'project.import.removed': { module: 'project' },
  'project.install.completed': { module: 'service-projects' },
  'project.install.failed': { module: 'service-projects' },
  'provider.auth.failed': { module: 'providers' },
  'provider.turn.failed': { module: 'providers' },
  'release.deploy.completed': { module: 'releases' },
  'release.deploy.failed': { module: 'releases' },
  'roadmap.memory.waiting': { module: 'service-backlog' },
  'roadmap.refine.failed': { module: 'service' },
  'roadmap.refine.question': { module: 'service' },
  'roadmap.start.failed': { module: 'service-backlog' },
  'run.group.entered': { module: 'run-kernel' },
  'run.review.returned': { module: 'run-kernel' },
  'run.workflow.failed': { module: 'run-kernel' },
  'server.request.failed': { module: 'transport' },
  'service.channel.failed': { module: 'service' },
  'service.notification.failed': { module: 'service' },
  'service.task.failed': { module: 'service' },
  'shared.queue.overflowed': { module: 'shared' },
  'shared.unclassified.failed': { module: 'shared' },
  'supervisor.tool.failed': { module: 'supervisor' },
};

const NAME = /^[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*){2}$/;

/**
 * What is wrong with a catalog: one text per bad entry, naming the event.
 * @param {Record<string, { module?: string }>} catalog
 * @param {string[]} modules the module names of modules.json
 * @returns {string[]}
 */
function catalogProblems(catalog, modules) {
  return Object.entries(catalog).flatMap(([name, entry]) => {
    if (!NAME.test(name)) return [`${name}: the name is not module.action.result in lower case`];
    if (!entry.module) return [`${name}: the entry names no module`];
    return modules.includes(entry.module) ? [] : [`${name}: "${entry.module}" is not a module of modules.json`];
  });
}

module.exports = {
  catalogProblems,
  EVENT_CATALOG,
};
