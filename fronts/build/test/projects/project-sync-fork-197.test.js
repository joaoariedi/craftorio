// #197 Sync a fork with the original, on the project's page (fronts/analyser/views/project/project.js), on the
// real page (packages/ui-kit/test/renderer-app-harness.js) as project-next-steps-744.test.js. Acceptance tests
// written before the code.
//
// The contract assumed here (new seams of #197):
// - a fork project's record (listProjects) carries `fork: { url, upstream }` (#738) and the facts
//   `upstreamBehind` / `upstreamAhead` (numbers, packages/engine/domains/project/projects.js readUpstreamStatus);
// - the page shows them in data-testid="project-upstream-status" ("Behind the original by N commits", and the
//   commits ahead), with a button data-testid="project-sync-fork" ("Sync with the original");
// - the button starts the Sync fork workflow on the project: api.startRun({ file: 'sync-fork.yaml', inputs, projectId });
// - a fork that is not behind has the button disabled (`disabled` attribute) with its reason in a non-empty `title`;
// - a project that is not a fork shows neither.
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('@craftorio/ui-kit/test/page-pieces');
const { loadApp } = require('@craftorio/ui-kit/test/renderer-app-harness');
const { clickRendered, pageMarkup } = require('../../../analyser/test/project-page-helpers');

const PID = 'p1';
const FORK = { url: 'https://github.com/me/demo', upstream: 'https://github.com/o/demo' };
const project = (extra) => ({ id: PID, name: 'Demo', repo: 'https://github.com/o/demo.git', folder: 'C:/ws/repos/demo', exists: true, isGit: true, workflows: [{ name: 'feature', category: 'feature' }], ...extra });
const clone = (x) => JSON.parse(JSON.stringify(x));

async function projectPage(record) {
  const calls = { startRun: [] };
  const app = loadApp({
    api: {
      listProjects: async () => [clone(record)],
      onboardingStatus: async () => null,
      refactorProposals: async () => [],
      getBacklog: async () => ({ issues: [] }),
      refactorCadence: async () => ({ on: false, every: 10, since: null }),
      startRun: async (spec) => { calls.startRun.push(clone(spec)); return { runId: 'run-sync-1' }; },
    },
  });
  await app.boot();
  app.run(`openProjectView(${JSON.stringify(PID)})`);
  await app.settle(30);
  return { app, calls };
}

const byTestId = (app, id) => H.findEl(pageMarkup(app, { defs: false }), (e) => e.attrs['data-testid'] === id);
const textOf = (el) => (el ? H.visibleText(el.inner) : '');

test('#197 a fork behind the original shows how far behind and ahead it is', { timeout: 30000 }, async () => {
  const { app } = await projectPage(project({ fork: FORK, upstreamBehind: 1721, upstreamAhead: 347 }));
  const status = textOf(byTestId(app, 'project-upstream-status'));
  assert.match(status, /Behind the original by 1[,.]?721 commits/);
  assert.match(status, /347/);
});

test('#197 a fork behind the original has an enabled "Sync with the original" button that starts the Sync fork workflow on the project', { timeout: 30000 }, async () => {
  const { app, calls } = await projectPage(project({ fork: FORK, upstreamBehind: 1721, upstreamAhead: 347 }));
  const button = byTestId(app, 'project-sync-fork');
  assert.equal(button === null, false, 'data-testid="project-sync-fork" on the page');
  assert.match(textOf(button), /Sync with the original/);
  assert.equal('disabled' in button.attrs, false, 'enabled');
  await clickRendered(app, button);
  await app.settle(10);
  assert.equal(calls.startRun.length, 1, 'a click starts one run');
  assert.match(String(calls.startRun[0].file), /(^|[\\/])sync-fork\.yaml$/);
  assert.equal(calls.startRun[0].projectId, PID);
});

test('#197 a fork that is not behind has the button disabled with the reason', { timeout: 30000 }, async () => {
  const { app } = await projectPage(project({ fork: FORK, upstreamBehind: 0, upstreamAhead: 2 }));
  const button = byTestId(app, 'project-sync-fork');
  assert.equal(button === null, false, 'data-testid="project-sync-fork" on the page');
  assert.equal('disabled' in button.attrs, true, 'disabled');
  assert.notEqual(String(button.attrs.title || '').trim(), '', 'its title says why');
});

test('#197 a project that is not a fork shows no upstream status and no sync button', { timeout: 30000 }, async () => {
  const { app } = await projectPage(project({}));
  assert.equal(H.findEl(pageMarkup(app, { defs: false }), (e) => e.attrs.id === 'pv-start') !== null, true, 'the page rendered');
  assert.equal(byTestId(app, 'project-upstream-status') === null, true, 'no upstream status');
  assert.equal(byTestId(app, 'project-sync-fork') === null, true, 'no sync button');
});
