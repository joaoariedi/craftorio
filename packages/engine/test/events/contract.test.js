// #999: the events module's contract (packages/engine/domains/events/index.js): each export called with a
// fixture, its result checked against its declared type (helpers/module-contract.js), and what its catalog
// promises. EVENT_CATALOG is { <name>: { module, … } }; catalogProblems(catalog, modules) answers one text per
// entry whose name is not `module.action.result` or whose module is not in `modules` (names of modules.json).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { allowanceOf, checkContract } = require('../helpers/module-contract');

const ENTRY = path.join(__dirname, '..', '..', 'domains', 'events', 'index.js');
const engineModules = () => Object.keys(require('../../modules.json').modules);

// the spec's signed policy table
const POLICY_EVENTS = {
  'ci.check.failed': 'run-git',
  'engine.process.interrupted': 'transport',
  'project.clone.failed': 'project',
  'project.install.failed': 'service-projects',
  'provider.auth.failed': 'providers',
  'release.deploy.completed': 'releases',
  'release.deploy.failed': 'releases',
  'roadmap.memory.waiting': 'service-backlog',
  'roadmap.refine.failed': 'service',
  'roadmap.refine.question': 'service',
  'roadmap.start.failed': 'service-backlog',
  'run.review.returned': 'run-kernel',
  'run.workflow.failed': 'run-kernel',
};

test('#999 the events entry keeps its contract', async (t) => {
  // #1006: startEvents connects this process's recorder and listens to the process: both undone after the test
  const PROCESS_EVENTS = ['uncaughtExceptionMonitor', 'exit'];
  const before = new Map(PROCESS_EVENTS.map((name) => [name, process.listeners(name)]));
  t.after(() => {
    require('@craftorio/shared/event-record').connectHub(null);
    for (const [name, kept] of before) for (const fn of process.listeners(name)) if (!kept.includes(fn)) process.removeListener(name, fn);
  });
  const fixtures = {
    // #1006: with no record, nothing is asked of the identity or written in the workspace
    startEvents: { args: [{ identity: () => ({ id: null, folder: null, cause: 'no identity in this test' }) }] },
    openWorkspaceEvents: { args: [path.join(__dirname, 'no-workspace')] },
    EVENT_CATALOG: {},
    catalogProblems: { args: [{ 'release.deploy.failed': { module: 'nowhere' } }, ['releases']] },
    // #1002: creating a hub touches no disk, so the folders need not exist
    createEventHub: { args: [{ root: path.join(__dirname, 'no-workspace'), instanceId: null, home: path.join(__dirname, 'no-home') }] },
    // #1004: an unknown caller (null) is a valid argument of each rule
    canSee: { args: [null, { scope: { projectId: 'shop' } }] },
    // #1103: the Oracle's specialist-opinion read refuses a sealed record with the same rule
    isSealed: { args: [{ sealed: true }] },
    createCallerContext: { args: [{ projects: ['shop'], globalEvents: true }] },
    createOwnerContext: { args: [] },
    visibleCursor: { args: [null, 'shop', null] },
    visibleHistory: { args: [null, 'shop', { records: [], skipped: 0 }] },
    visibleRecords: { args: [null, []] },
    // #1007: no router is a valid argument: it disconnects the one there was
    connectEventRouter: { args: [null] },
    createEventRouter: { args: [{ ruleFor: () => null }] },
  };
  const r = await checkContract({ entryFile: ENTRY, fixtures, allowance: allowanceOf('events') });
  assert.deepEqual(r.problems, []);
});

test('#999 events is an engine module of the module map', () => {
  const { modules } = require('../../modules.json');
  assert.deepEqual(modules.events && modules.events.paths, ['domains/events/']);
});

test('#999 the catalog links each event of the policy table to its module', () => {
  const { EVENT_CATALOG } = require(ENTRY);
  const linked = Object.fromEntries(Object.keys(POLICY_EVENTS).map((name) => [name, EVENT_CATALOG[name] && EVENT_CATALOG[name].module]));
  assert.deepEqual(linked, POLICY_EVENTS);
});

test('#999 the catalog has the group-entry event', () => {
  const { EVENT_CATALOG } = require(ENTRY);
  assert.equal(Object.keys(EVENT_CATALOG).some((name) => name.split('.').includes('group')), true);
});

test('#999 every catalog entry has a valid name and an existing module', () => {
  const { catalogProblems, EVENT_CATALOG } = require(ENTRY);
  assert.deepEqual(catalogProblems(EVENT_CATALOG, engineModules()), []);
});

test('#999 an entry with no module or an unknown one is a problem that names the event', () => {
  const { catalogProblems } = require(ENTRY);
  for (const entry of [{ module: 'nowhere' }, {}]) {
    const problems = catalogProblems({ 'release.deploy.failed': entry }, engineModules());
    assert.equal(problems.length, 1);
    assert.match(problems[0], /release\.deploy\.failed/);
  }
});

test('#999 a name that is not module.action.result in lower case is a problem', () => {
  const { catalogProblems } = require(ENTRY);
  for (const name of ['failed', 'release.failed', 'release.deploy.ci.failed', 'Release.Deploy.Failed', 'release..failed', 'release.deploy.', 'release.de ploy.failed']) {
    assert.equal(catalogProblems({ [name]: { module: 'releases' } }, engineModules()).length, 1, name);
  }
});
