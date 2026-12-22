// #773: a project stuck on a missing tool (the engine's status 'blocked', with missingTools and deps) on the real page
// (packages/ui-kit/test/renderer-app-harness.js, through project-wizard-helpers.js): the tray's "Tools missing" item says
// what is missing and opens the import at that list; the list names the folder of the project's copy and the exact
// command, offers the dependencies' install (api.installOnboardingDeps) and Check again; Activate waits, disabled.
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('@craftorio/ui-kit/test/page-pieces');
const W = require('../project-wizard-helpers');

const { PID, NAME } = W;
const FOLDER = '/ws/repos/p-new';
const MISSING = [{ tool: 'vitest', install: 'npm install --ignore-scripts', folder: FOLDER, dependencies: true }];
const DEPS = { status: 'missing', manager: 'npm', lockfile: null, folder: FOLDER, command: 'npm install --ignore-scripts' };
const blocked = (step) => ({ ...W.clone(W.READY), name: NAME, status: 'blocked', missingTools: MISSING, deps: DEPS, wizard: { step, picks: {}, finished: false } });

async function booted(step, api = {}) {
  const app = W.page({ api: { saveOnboardingWizard: async () => ({}), onboardingStatus: async () => blocked(step), ...api } });
  await app.boot();
  return app;
}
const importMarkup = (app) => W.markupOf(app, 'project-import');
const screenOf = (app) => app.el('#project-import')?.getAttribute?.('data-screen');

test('#773 the tray says what is missing and opens the import at that list', async () => {
  const app = await booted('tasks');
  await W.emit(app, blocked('tasks'));
  const item = H.findEl(W.trayMarkup(app), (e) => e.attrs['data-testid'] === 'tray-item' && e.attrs['data-project'] === PID);
  assert.match(H.visibleText(item?.inner || ''), /Missing: vitest\./);
  const open = H.findEl(item.outer, (e) => e.attrs['data-testid'] === 'tray-open-tools');
  assert.ok(open, 'the tray item offers to show what is missing');
  await W.clickRendered(app, open, ['#onboarding-tray']);
  await app.settle(30);
  assert.equal(app.sandbox.ProjectImport.projectId(), PID);
  // a question's screen shows no list: the end, which has it above Activate
  assert.equal(screenOf(app), 'summary');
  assert.ok(W.byTestId(importMarkup(app), 'import-missing-tools'), 'the list of what is missing is on screen');
});

test('#773 the list names the copy\'s folder and the command, installs there, and Activate waits', async () => {
  const app = await booted('summary', { installOnboardingDeps: async () => ({ ...blocked('summary'), deps: { ...DEPS, status: 'installing' } }) });
  app.sandbox.ProjectImport.open({ projectId: PID, tools: true });
  await app.settle(30);
  const html = importMarkup(app);
  const list = W.byTestId(html, 'import-missing-tools');
  assert.ok(list, 'the list of what is missing');
  // the folder and the command are <code> (the page's visibleText leaves code out)
  const codes = [...String(list.inner).matchAll(/<code[^>]*>([^<]*)<\/code>/g)].map((m) => m[1]);
  assert.ok(codes.includes(FOLDER), `the folder of the project's copy: ${codes}`);
  assert.ok(codes.includes('npm install --ignore-scripts'), `the exact command: ${codes}`);
  assert.ok(W.byTestId(html, 'import-recheck-tools'), 'Check again');
  const activate = W.byTestId(html, 'import-activate');
  assert.ok(activate && 'disabled' in activate.attrs, 'Activate waits while a tool is missing');
  assert.ok(W.byTestId(html, 'import-activate-blocked'), 'and says why');
  await W.clickRendered(app, W.byTestId(html, 'import-install-deps'), ['#project-import']);
  await app.settle(10);
  assert.deepEqual(app.callsTo('installOnboardingDeps')[0], [PID]);
});
