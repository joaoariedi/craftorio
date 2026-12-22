// #741: an unfinished onboarding resumes at its step; one editor for a project. Acceptance tests, written
// before the code (renderer side; the engine's are packages/engine/test/service-projects/project-onboarding-resume-741.test.js).
// The page is the real one (packages/ui-kit/test/renderer-app-harness.js), the wizard driven as
// project-wizard-helpers.js does; the engine is a fake api that echoes what the wizard saved.
//
// Contract assumed (implement these names):
// - api.saveOnboardingWizard({ projectId, step, picks }) (channel onboarding:save-wizard): the wizard calls it on
//   every change once the project exists (its step: an OnboardingModel step id; its picks: source, repository,
//   name, workflowsMode, analysis choice, refactor / finding picks, idea);
// - api.finishOnboarding(projectId) (channel onboarding:finish): called by Finish;
// - the onboarding state carries wizard: { step, picks, finished }; when api.startOnboarding (or
//   api.onboardingStatus) answers one, the wizard shows that step with those picks;
// - api.startOnboarding answering { exists: true, finished: true, projectId }: the wizard shows
//   data-testid="wizard-project-exists" with data-testid="wizard-open-existing" (opens the project's page);
// - window.ProjectWizard.open({ projectId }) opens the wizard on that project's onboarding (api.onboardingStatus);
// - Projects cards: a project with onboarding: { finished: false, step } reads "Onboarding not finished"
//   (projects.onboarding_not_finished) with a Continue button data-act="continue" (projects.continue_onboarding)
//   that opens the wizard on it; the card's Edit opens the project's page (its settings), never the old dialog;
//   the old New / Edit project dialog (data-testid="project-dialog", #project-modal) is gone from the page.
// - i18n keys (en.json and pt-BR.json): projects.onboarding_not_finished, projects.continue_onboarding,
//   onboarding.project_exists, onboarding.open_existing.
// #607: the old dialog left; its cases here (saving the step and picks, Finish, closed and opened again, Continue
// on the saved step) moved to the full-screen import's tests: project-import-resume-606, project-import-doors-607
// ("a card's Continue opens the full-screen import where it was left") and project-import-questions-607.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const H = require('@craftorio/ui-kit/test/page-pieces');
const { loadApp } = require('@craftorio/ui-kit/test/renderer-app-harness');
const W = require('../project-wizard-helpers');

const CATALOGS = path.join(__dirname, '..', '..', '..', '..', 'packages', 'shared', 'i18n');
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

const UNFINISHED = {
  id: 'p1', name: 'Shop', repo: 'https://github.com/o/shop.git', folder: 'C:/p/shop', exists: true, isGit: true,
  onboarding: { finished: false, step: 'analysis' },
};
const atStep = (projectId, step, picks) => ({ ...W.clone(W.READY), projectId, wizard: { step, picks: W.clone(picks), finished: false } });

// the page with a fake engine: startOnboarding answers the last saved wizard of the import, once there is one
function page({ projects = [], start = null, status = null } = {}) {
  let saved = null;
  return loadApp({
    storage: { 'craftorio.currentProject': projects[0]?.id || '' },
    api: {
      getSettings: async () => ({ setupDone: true }),
      listProjects: async () => W.clone(projects),
      listProjectRuns: async (id) => ({ runs: [], project: projects.find((p) => p.id === id) || null, local: null }),
      getBacklog: async () => ({ platform: 'github', syncedAt: null, issues: [], epics: [] }),
      getRepositoryPerformance: () => new Promise(() => {}),
      onboardingAccounts: async () => [],
      onboardingRepos: async () => [],
      architectureEstimate: async () => null,
      saveOnboardingWizard: async (data) => { saved = W.clone(data); return atStep(data?.projectId, data?.step, data?.picks); },
      finishOnboarding: async (id) => ({ ...W.clone(W.READY), projectId: id }),
      startOnboarding: async () => W.clone(start || (saved ? atStep(saved.projectId, saved.step, saved.picks) : W.CLONING)),
      onboardingStatus: async (id) => W.clone(status || { ...W.CLONING, projectId: id }),
      analyzeOnboarding: async (id) => ({ ...W.clone(W.ANALYZING), projectId: id }),
      retryOnboarding: async (id) => ({ ...W.clone(W.CLONING), projectId: id }),
    },
  });
}

async function booted(opts) {
  const app = page(opts);
  await app.boot();
  return app;
}

async function onProjects(opts) {
  const app = await booted(opts);
  app.run("showView('projects')");
  await app.settle(10);
  app.el('#project-modal-title').textContent = '';
  return app;
}

const cardsMarkup = (app) => String(app.el('#projects-list').innerHTML || '');
const clickCard = (app, act) => app.click('[data-testid="project-card"]', { dataset: { act, id: 'p1', testid: 'project-card' }, within: ['#projects-list'] });


test('#741 a project whose onboarding is not finished reads "Onboarding not finished" on its card', async () => {
  const app = await onProjects({ projects: [UNFINISHED] });
  assert.equal(H.visibleText(cardsMarkup(app)).includes('Onboarding not finished'), true, H.visibleText(cardsMarkup(app)));
});

test('#741 the card of an unfinished onboarding has a Continue button (data-act="continue")', async () => {
  const app = await onProjects({ projects: [UNFINISHED] });
  const btn = H.findEl(cardsMarkup(app), (e) => e.name === 'button' && e.attrs['data-act'] === 'continue');
  assert.equal(btn ? H.visibleText(btn.inner).trim() : null, 'Continue');
});

// owner, 2026-12-03: a card is the way into its project and holds no Edit (nor Start workflow, Open folder,
// Remove): those live on the project's page, the settings in its Settings tab
test('#741 a card has no Edit, Start workflow, Open folder or Remove: editing is the project page\'s Settings', async () => {
  const app = await onProjects({ projects: [{ ...UNFINISHED, onboarding: { finished: true, step: 'review' } }] });
  assert.match(cardsMarkup(app), /data-testid="project-card"/);
  assert.doesNotMatch(cardsMarkup(app), /data-act="(edit|run|open|remove)"/);
  assert.equal(app.el('#project-modal-title').textContent, '', 'the old dialog was not opened');
});

test('#741 the old New / Edit project dialog is gone from the page', () => {
  const app = loadApp();
  const holders = [...app.defs].filter(([, def]) => /data-testid="project-dialog"|id="project-modal"/.test(`${def.markup || ''}${def.modals || ''}`)).map(([id]) => id);
  assert.deepEqual(holders, []);
});

// ---- i18n -----------------------------------------------------------------------------------------

test('#741 the card\'s and the wizard\'s new texts are in en.json and pt-BR.json', () => {
  const en = readJson(path.join(CATALOGS, 'en.json'));
  const pt = readJson(path.join(CATALOGS, 'pt-BR.json'));
  const keys = ['projects.onboarding_not_finished', 'projects.continue_onboarding', 'onboarding.project_exists', 'onboarding.open_existing'];
  const missing = keys.flatMap((k) => [[en, 'en'], [pt, 'pt-BR']].filter(([c]) => !String(c[k] || '').trim()).map(([, l]) => `${l}:${k}`));
  assert.deepEqual(missing, []);
  assert.equal(en['projects.onboarding_not_finished'], 'Onboarding not finished');
});
