// #721 (map N18, N25): the imports' tray (fronts/build/views/projects/project-import-tray.js) follows the engine after a
// restart without a page reload: once the engine is back (api.onReconnect) each import it shows as analysing is read
// again (api.onboardingStatus), so it shows the analysis the new engine resumed, ended or failed; and an analysed import
// says what its analyses really cost (tray-cost, from the jobs' costUsd).
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('@craftorio/ui-kit/test/page-pieces');
const W = require('../project-wizard-helpers');

const { PID, NAME } = W;
const named = (state) => ({ ...state, name: NAME });
const item = (app) => H.findEl(W.trayMarkup(app), (e) => e.attrs['data-testid'] === 'tray-item' && e.attrs['data-project'] === PID);
const costOf = (app) => H.findEl(item(app)?.inner || '', (e) => e.attrs['data-testid'] === 'tray-cost');

const ANALYZED_PAID = () => {
  const s = named(W.clone(W.ANALYZED));
  s.jobs = { ...s.jobs, profile: { ...s.jobs.profile, status: 'done', costUsd: 0.12 }, projectMap: { ...s.jobs.projectMap, status: 'done', costUsd: 0.3 } };
  return s;
};

// the page booted; reconnect(): every api.onReconnect handler the page registered, as the engine's return calls them
async function booted(api = {}) {
  const app = W.page({ api: { saveOnboardingWizard: async () => ({}), ...api } });
  await app.boot();
  const reconnect = async () => {
    for (const fn of app.apiHandlers.onReconnect || []) fn();
    await app.settle(20);
  };
  return { app, reconnect };
}

test('#721 the engine back: an import shown as analysing is read again and leaves "analysing" without a reload', async () => {
  let answer = named(W.clone(W.ANALYZING));
  const { app, reconnect } = await booted({ onboardingStatus: async () => W.clone(answer) });
  await W.emit(app, named(W.ANALYZING));
  assert.equal(item(app)?.attrs['data-status'], 'analyzing');
  answer = ANALYZED_PAID();
  await reconnect();
  assert.equal(app.callsTo('onboardingStatus').length >= 1, true, 'read again once the engine is back');
  assert.equal(item(app)?.attrs['data-status'], 'analyzed');
});

test('#721 a resumed analysis that failed after the restart shows its reason and Retry', async () => {
  const failed = named(W.clone(W.ANALYZED));
  failed.jobs = { ...failed.jobs, projectMap: { status: 'failed', error: 'The model did not answer.', code: 'failed', reason: 'The model did not answer.' } };
  const { app, reconnect } = await booted({ onboardingStatus: async () => W.clone(failed) });
  await W.emit(app, named(W.ANALYZING));
  await reconnect();
  const text = H.visibleText(item(app)?.inner || '');
  assert.match(text, /did not answer/);
  assert.equal(!!H.findEl(item(app)?.inner || '', (e) => e.attrs['data-act'] === 'retry'), true, 'Retry');
});

test('#721 an analysed import says what its analyses cost', async () => {
  const { app } = await booted();
  await W.emit(app, ANALYZED_PAID());
  assert.match(H.visibleText(costOf(app)?.inner || ''), /\$0\.42/);
});
