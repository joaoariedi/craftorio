// #724, #732: the imports' progress tray (fronts/build/views/projects/project-import-tray.js) on the real page
// (packages/ui-kit/test/renderer-app-harness.js, through project-wizard-helpers.js), brought over from the old dialog's
// tests (#607): hidden while the import is open; once closed it lists the imports running (a spinner) or failed (the reason,
// Retry); a finished one leaves about 5 s later with the toast "<name> imported"; and the Projects list (state.projects)
// is read again as an import goes.
// The clock: the sandbox's timers of 1 s or more are held and run by advance(ms).
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('@craftorio/ui-kit/test/page-pieces');
const W = require('../project-wizard-helpers');

const { PID, NAME } = W;
const FOLDER = '/ws/repos/p-new';
const named = (state) => ({ ...state, name: NAME });

function virtualClock(app) {
  const sb = app.sandbox;
  const { setTimeout: realSet, clearTimeout: realClear } = sb;
  const held = [];
  let now = 0;
  sb.setTimeout = (fn, ms, ...args) => {
    if (!(Number(ms) >= 1000)) return realSet(fn, ms, ...args);
    const timer = { at: now + Number(ms), run: () => fn(...args) };
    held.push(timer);
    return timer;
  };
  sb.clearTimeout = (timer) => {
    const at = held.indexOf(timer);
    if (at >= 0) held.splice(at, 1);
    else realClear(timer);
  };
  return async (ms) => {
    const end = now + ms;
    for (;;) {
      held.sort((a, b) => a.at - b.at);
      if (!held.length || held[0].at > end) break;
      const due = held.shift();
      now = due.at;
      due.run();
      await app.settle(2);
    }
    now = end;
    await app.settle(10);
  };
}

async function booted(api = {}) {
  const app = W.page({ api: { saveOnboardingWizard: async () => ({}), ...api } });
  await app.boot();
  return { advance: virtualClock(app), app };
}
const item = (app, id = PID) => H.findEl(W.trayMarkup(app), (e) => e.attrs['data-testid'] === 'tray-item' && e.attrs['data-project'] === id);
const hidden = (app) => W.isHidden(app, 'onboarding-tray');
const toastText = (app) => (app.el('#toast').classList.contains('hidden') ? '' : H.visibleText(String(app.el('#toast').innerHTML || '')));

test('#724 the tray is hidden while the import is open, whatever the imports do, and back once it closes', async () => {
  const { app } = await booted();
  app.sandbox.ProjectImport.open();
  await app.settle(10);
  const seen = [];
  for (const state of [W.CLONING, W.CLONE_FAILED, W.ANALYZING]) {
    await W.emit(app, named(state));
    seen.push(hidden(app));
  }
  app.sandbox.ProjectImport.close();
  await app.settle(10);
  assert.deepEqual([...seen, hidden(app)], [true, true, true, false]);
});

for (const [what, state] of [['cloning', W.CLONING], ['analyzing', W.ANALYZING]]) {
  test(`#724 an import ${what} is listed with its name and a spinner`, async () => {
    const { app } = await booted();
    await W.emit(app, named(state));
    const shown = item(app);
    assert.deepEqual([shown?.attrs['data-status'], W.hasSpinner(shown?.inner), H.visibleText(shown?.inner || '').includes(NAME)], [what, true, true]);
  });
}

test('#724 a failed import stays with its reason, and Retry calls api.retryOnboarding', async () => {
  const { advance, app } = await booted();
  await W.emit(app, named(W.CLONE_FAILED));
  await advance(10000);
  const shown = item(app);
  assert.equal(H.visibleText(shown?.inner || '').includes(W.CLONE_FAILED.reason), true, 'the reason in words');
  assert.equal(W.hasSpinner(shown.inner), false, 'no spinner on a failure');
  await W.clickRendered(app, H.findEl(shown.outer, (e) => e.attrs['data-act'] === 'retry'), ['#onboarding-tray']);
  assert.equal(app.callsTo('retryOnboarding')[0]?.[0], PID);
});

test('#725 a failed analysis of an imported project says why, with Retry, and stays', async () => {
  const { advance, app } = await booted();
  const jobs = { ...W.ANALYZED.jobs, projectMap: { status: 'failed', error: 'the model answered nothing' } };
  await W.emit(app, named({ ...W.ANALYZED, jobs }));
  await advance(10000);
  assert.equal(!!H.findEl(item(app)?.outer || '', (e) => e.attrs['data-act'] === 'retry'), true);
});

test('#724 a finished import leaves about 5 s later with the toast "<name> imported"; one still running stays', async () => {
  const { advance, app } = await booted();
  await W.emit(app, { ...W.CLONING, projectId: 'p-other', name: 'Other' });
  await W.emit(app, named(W.ANALYZED));
  assert.equal(!!item(app), true, 'still listed right after it finishes');
  await advance(6000);
  assert.deepEqual([!!item(app), !!item(app, 'p-other'), hidden(app)], [false, true, false]);
  assert.match(toastText(app), new RegExp(`${NAME} imported.*Open the project`));
});

test('#724 an import that finished while the person watched it leaves with no toast', async () => {
  const { advance, app } = await booted({ onboardingStatus: async () => W.clone(W.CLONING) });
  app.sandbox.ProjectImport.open({ projectId: PID });
  await app.settle(20);
  await W.emit(app, named(W.READY));
  app.sandbox.ProjectImport.close();
  await app.settle(10);
  await advance(6000);
  assert.deepEqual([toastText(app).includes('imported'), !!item(app)], [false, false]);
});

// ---- the Projects list (#732) ------------------------------------------------------------------------------------

const listed = (folder) => [{ id: PID, name: NAME, repo: 'https://github.com/o/new', folder }];
const cachedFolder = (app) => (app.state().projects || []).find((p) => p.id === PID)?.folder ?? null;

test('#732 the project the import created, then its folder once cloned, land in state.projects', async () => {
  let projects = [];
  const { app } = await booted({ listProjects: async () => W.clone(projects) });
  assert.equal((app.state().projects || []).length, 0);
  projects = listed(null);
  await W.emit(app, named(W.CLONING));
  assert.deepEqual([app.state().projects.length, cachedFolder(app)], [1, null]);
  projects = listed(FOLDER);
  await W.emit(app, named(W.READY));
  assert.equal(cachedFolder(app), FOLDER);
});

test('#732 a late answer of an older read never replaces the newer list', async () => {
  let next = async () => [];
  const { app } = await booted({ listProjects: async () => W.clone(await next()) });
  let answerOlder = () => {};
  next = () => new Promise((resolve) => { answerOlder = () => resolve(listed(null)); });
  await W.emit(app, named(W.CLONING));
  next = async () => listed(FOLDER);
  await W.emit(app, named(W.READY));
  answerOlder();
  await app.settle(10);
  assert.equal(cachedFolder(app), FOLDER);
});
