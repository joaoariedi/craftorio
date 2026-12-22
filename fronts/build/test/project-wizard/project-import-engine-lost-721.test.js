// #721 (map N28, N23): the import never says something is saved when the engine was not reached, and never shows a raw
// "Failed to fetch": a save that fails shows import-save-lost (with import-save-again, gone once a save reaches the
// engine); Activate without the engine says the project was not activated and does not claim the answers are kept. A
// folder holding other git repositories is refused in the interface language, under a folder's title, naming them.
// The whole page over a small real DOM (project-import-607-page.js), the engine faked at window.api.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('./project-import-607-page');

const LOST = () => { throw new TypeError('Failed to fetch'); };

test('#721 a save that does not reach the engine says the answers are not saved; Save again once it is back', { timeout: 30000 }, async () => {
  let down = false;
  const saves = [];
  const page = await P.toQuestions({
    api: {
      saveOnboardingWizard: async ({ step }) => {
        if (down) LOST();
        saves.push(step);
        return {};
      },
    },
  });
  assert.equal(!!P.part(page, 'import-save-lost'), false, 'nothing lost while the engine answers');
  down = true;
  await P.answer(page);
  await P.settle(20);
  const lost = P.part(page, 'import-save-lost');
  assert.equal(!!lost, true, 'import-save-lost says the last answer was not saved');
  assert.doesNotMatch(P.plain(lost), /failed to fetch/i);
  assert.match(P.plain(lost), /not saved/);
  assert.doesNotMatch(P.plain(P.root(page)), /failed to fetch/i, 'no raw error anywhere in the import');

  down = false;
  const before = saves.length;
  await P.press(page, 'import-save-again');
  await P.settle(20);
  assert.equal(saves.length > before, true, 'Save again sends the picks');
  assert.equal(!!P.part(page, 'import-save-lost'), false, 'saved: the warning goes');
});

test('#721 Activate without the engine: not activated, no "answers are kept", no raw "Failed to fetch"', { timeout: 30000 }, async () => {
  const page = await P.toSummary({ api: { updateProject: async () => LOST(), finishOnboarding: async () => LOST() } });
  await P.activate(page);
  const error = P.part(page, 'import-activate-error');
  assert.equal(!!error, true, 'import-activate-error');
  assert.equal(String(error.getAttribute('data-lost')), 'true');
  const text = P.plain(error);
  assert.doesNotMatch(text, /failed to fetch/i);
  assert.doesNotMatch(text, /answers are (kept|saved)/i);
  assert.match(text, /not activated/);
  P.onScreen(page, 'summary', 'it stays on the end');
});

test('#721 pt-BR: a folder holding other git repositories is refused in Portuguese, under a folder\'s title, naming them', { timeout: 30000 }, async () => {
  const engineSentence = 'The folder holds other git repositories (apps/web, apps/api): their files would not be copied into the new repository. Import each repository on its own, or move them out of the folder.';
  const page = await P.importPage({
    project: null,
    wizard: null,
    lang: 'pt-BR',
    api: {
      pickFolder: async () => '/home/ana/monorepo',
      inspectOnboardingFolder: async () => ({ state: 'plain' }),
      startOnboarding: async () => ({ status: 'failed', code: 'nested-repository', reason: engineSentence, nested: ['apps/web', 'apps/api'] }),
    },
  });
  page.run('window.I18n.setLanguage("pt-BR"); window.ProjectImport.open()');
  await P.settle(20);
  await P.press(page, 'import-use-folder');
  await P.click(page, P.root(page).querySelector('[data-act="pick-folder"]'), 'Choose… of the folder screen');
  await P.settle(20);
  await P.press(page, 'import-continue');
  await P.settle(20);
  const error = P.part(page, 'import-error');
  assert.equal(!!error, true, 'import-error');
  const text = P.plain(error);
  assert.match(text, /Esta pasta contém outros repositórios git/);
  assert.match(text, /apps\/web, apps\/api/);
  assert.doesNotMatch(text, /The folder holds|Confira o endereço|Check the address/);
  const nested = P.part(page, 'import-error-nested');
  assert.equal(!!nested, true, 'import-error-nested');
  assert.equal(!!nested.classList.contains('text-cut'), false, 'said whole, not cut');
});
