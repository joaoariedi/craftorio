// #606 (the full-screen project import): where it goes on from, its saves and its focus. Written after the code, beside
// the acceptance tests of project-import-606.test.js. Seam: the whole page on a real small DOM
// (packages/ui-kit/test/agent-chat-page-harness.js, whose focus() and document.activeElement work), the engine's
// channels faked at window.api by `engine()`, which keeps the wizard's step and picks as project-onboarding.js does:
// every onboarding starts at { step: 'repository', picks: {}, finished: false }.
// Assertions compare strings, booleans and plain data, never a DOM node.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');
const W = require('../project-wizard-helpers');

const PID = W.PID;
const APP_URL = 'https://github.com/acme/app';
const START = { step: 'repository', picks: {}, finished: false };
const PROJECT = { id: PID, name: 'App', repo: `${APP_URL}.git`, folder: '/ws/repos/app', status: 'ready', exists: true };
const done = (...facts) => ({ status: 'done', facts });
const READ = {
  ...W.ANALYZED,
  readings: {
    history: done({ key: 'people', value: 4, where: 'git log' }),
    branches: done({ key: 'baseBranch', value: 'main', where: 'git branch' }),
    ci: done({ key: 'ci', value: 'github-actions', where: '.github/workflows' }),
    tests: done({ key: 'tests', value: 'unit', where: 'package.json' }),
    docs: done(),
    sensitive: done(),
  },
};
// a new empty project: ready at once, nothing cloned nor read (project-onboarding.js create)
const CREATED = {
  projectId: PID, status: 'ready', cli: null,
  jobs: W.jobs({ clone: { status: 'skipped' }, facts: { status: 'skipped' }, profile: { status: 'done' } }),
};

// ---- helpers ---------------------------------------------------------------------------------------------------

/** The page over an engine that keeps the wizard saved; `state`: its onboarding state. */
async function engine({ state = READ, wizard = START, projects = [] } = {}) {
  const record = { wizard: W.clone(wizard), failSaves: 0 }; // failSaves: how many of the next saves are refused
  const answer = async () => ({ ...W.clone(state), wizard: W.clone(record.wizard) });
  const page = await loadPage({
    api: {
      getSettings: async () => ({ setupDone: true, language: { interface: 'en' } }),
      listProjects: async () => W.clone(projects),
      onboardingAccounts: async () => [],
      onboardingRepos: async () => [],
      startOnboarding: answer,
      createOnboarding: answer,
      onboardingStatus: async () => {
        if (record.unreadable) throw new Error('EBUSY: the project file is locked');
        return answer();
      },
      saveOnboardingWizard: async ({ step, picks }) => {
        if (record.failSaves > 0) { record.failSaves--; throw new Error('EBUSY: the project file is locked'); }
        record.wizard = { step, picks: W.clone(picks), finished: false };
        return answer();
      },
    },
  });
  return Object.assign(page, { record });
}

const root = (page) => page.$('#project-import');
const shown = (page, id) => { const el = page.$(`#${id}`); return !!el && !el.hidden; };
const screen = (page) => (shown(page, 'project-import') ? root(page).getAttribute('data-screen') : null);
const part = (page, testid, key) => page.$(`#project-import [data-testid="${testid}"]${key ? `[data-key="${key}"]` : ''}`);
const saves = (page) => W.clone(page.callsTo('saveOnboardingWizard').map(([data]) => data));
// what holds the focus, told by its id, else its test id and key
const focused = (page) => {
  const el = page.document.activeElement;
  return el?.id || [el?.dataset?.testid, el?.dataset?.key].filter(Boolean).join(':') || null;
};

// a click as a person makes it: the control takes the focus first
async function press(page, testid, within = null) {
  const el = within ? within.querySelector(`[data-testid="${testid}"]`) : part(page, testid);
  assert.equal(!!el, true, `the import shows data-testid="${testid}" (screen ${screen(page)})`);
  el.focus();
  el.click();
  await settle(15);
}

async function fill(page, id, text) {
  const el = page.$(`#${id}`);
  assert.equal(!!el, true, `the import shows #${id} (screen ${screen(page)})`);
  page.dom.type(el, text);
  await settle(5);
}

async function emit(page, state) {
  for (const fn of page.handlers.onOnboardingChanged || []) fn(W.clone(state));
  await settle(10);
}

async function open(page, projectId = null) {
  page.run(`window.ProjectImport.open(${JSON.stringify({ projectId })})`);
  await settle(15);
}

// the import started from a pasted address
async function imported(opts) {
  const page = await engine(opts);
  await open(page);
  await fill(page, 'import-url', APP_URL);
  await press(page, 'import-url-continue');
  return page;
}

// a new empty project created
async function created() {
  const page = await engine({ state: CREATED });
  await open(page);
  await press(page, 'import-new-empty');
  await fill(page, 'import-name', 'Notes');
  await press(page, 'import-continue');
  return page;
}

async function correct(page, key, text) {
  await press(page, 'import-correct', part(page, 'import-understood-line', key));
  await fill(page, 'import-correct-input', text);
  await press(page, 'import-correct-done');
}

// ---- the screen the engine's answer leads to -----------------------------------------------------------------------

test('#606 an import the engine starts at "repository" with no picks stays in the new import, on the reading', { timeout: 30000 }, async () => {
  const page = await imported();
  assert.equal(screen(page), 'reading');
  assert.equal(shown(page, 'project-wizard'), false, 'today\'s wizard stays closed');
});

test('#606 a new project the engine starts at "repository" with no picks goes to what was understood', { timeout: 30000 }, async () => {
  const page = await created();
  assert.equal(screen(page), 'understood');
  assert.equal(shown(page, 'project-wizard'), false, 'today\'s wizard stays closed');
});

// ---- leaving and coming back ------------------------------------------------------------------------------------------

test('#606 an import left on the reading comes back on the reading', { timeout: 30000 }, async () => {
  const page = await imported();
  await press(page, 'import-later');
  assert.equal(screen(page), null, 'Continue later closes the import');
  await open(page, PID);
  assert.equal(screen(page), 'reading');
});

test('#606 an import left on what was understood, nothing corrected, comes back there', { timeout: 30000 }, async () => {
  const page = await imported();
  await press(page, 'import-next');
  assert.equal(screen(page), 'understood');
  await press(page, 'import-later');
  await open(page, PID);
  assert.equal(screen(page), 'understood');
});

test('#606 a new project left on what was understood, nothing corrected, comes back there', { timeout: 30000 }, async () => {
  const page = await created();
  assert.equal(screen(page), 'understood');
  await press(page, 'import-later');
  await open(page, PID);
  assert.equal(screen(page), 'understood', 'it goes on from the same place');
});

// ---- saving -------------------------------------------------------------------------------------------------------------

test('#606 a correction whose save failed is sent again at the next change, and once saved no more', { timeout: 30000 }, async () => {
  const page = await engine({ wizard: { step: 'understood', picks: {}, finished: false }, projects: [PROJECT] });
  await open(page, PID);
  const before = saves(page).length; // opening may save the project's name
  page.record.failSaves = 1;
  // #720: a base branch equal to main says nothing of its own, so the tests' sentence is the one corrected
  await correct(page, 'tests', 'only e2e');
  await emit(page, READ);
  await emit(page, READ);
  const sent = saves(page).slice(before);
  assert.equal(sent.length, 2, 'the failed save and its second try');
  assert.deepEqual(sent.map((s) => [s.projectId, s.step, s.picks.corrections]), Array(2).fill([PID, 'understood', { tests: 'only e2e' }]));
});

test('#606 opening a project whose state cannot be read saves nothing over its corrections', { timeout: 30000 }, async () => {
  const wizard = { step: 'understood', picks: { corrections: { baseBranch: 'develop' } }, finished: false };
  const page = await engine({ wizard, projects: [PROJECT] });
  page.record.unreadable = true;
  await open(page, PID);
  await emit(page, READ);
  assert.equal(page.callsTo('onboardingStatus').length > 0, true, 'the state was asked for');
  assert.deepEqual(saves(page), []);
  assert.deepEqual(page.record.wizard, wizard);
});

// ---- the focus ------------------------------------------------------------------------------------------------------------

test('#606 each new screen moves the focus to its title', { timeout: 30000 }, async () => {
  const page = await imported();
  assert.deepEqual([screen(page), focused(page)], ['reading', 'project-import-title']);
  await press(page, 'import-next');
  assert.deepEqual([screen(page), focused(page)], ['understood', 'project-import-title']);
  await press(page, 'import-back');
  assert.deepEqual([screen(page), focused(page)], ['reading', 'project-import-title']);
});

test('#606 an event of the engine keeps the focus on the control that had it', { timeout: 30000 }, async () => {
  const page = await imported();
  part(page, 'import-later').focus();
  await emit(page, READ);
  assert.equal(focused(page), 'import-later');
});

test('#606 an event of the engine keeps the focus on the same line\'s Correct, not the first one\'s', { timeout: 30000 }, async () => {
  const page = await engine({ wizard: { step: 'understood', picks: {}, finished: false }, projects: [PROJECT] });
  await open(page, PID);
  const lines = Array.from(page.document.querySelectorAll('#project-import [data-testid="import-understood-line"]'));
  const keys = lines.filter((l) => l.querySelector('[data-testid="import-correct"]')).map((l) => l.dataset.key);
  assert.equal(keys.length > 1, true, `several lines can be corrected (${keys})`);
  const last = keys[keys.length - 1];
  part(page, 'import-understood-line', last).querySelector('[data-testid="import-correct"]').focus();
  await emit(page, READ);
  const line = page.document.activeElement?.closest?.('[data-testid="import-understood-line"]');
  assert.deepEqual([page.document.activeElement?.dataset?.testid, line?.dataset?.key], ['import-correct', last]);
});
