// #777: the import's first screen says what is wrong with each input, in pt-BR, on the whole page (project-import-607-page.js:
// a real small DOM, the engine faked at window.api), the import opened with no project:
// - a file instead of a folder: "Isto é um arquivo" (import-folder-state data-state="file"), never "Confira as permissões";
// - `~/x`: the home folder's x (the engine reads it, api.inspectOnboardingFolder answers the folder) and the import starts
//   with that folder's file:// URL;
// - text that is neither a folder's path nor a repository's address: import-error says so, nothing is started; a local
//   repository's file:// address is an address and starts the import;
// - a repository that does not exist: one sentence in the person's language, never git's `fatal:` line;
// - "already a project" is said of the path typed then: another path takes it away;
// - Tab out of the folder path: the focus moves to the next control, never to BODY.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('./project-import-607-page');

const SLOW = { timeout: 60000 };
const text = (page) => P.plain(P.root(page));

/** The import opened on its first screen (no project), in pt-BR, `api` over the fake engine. */
async function firstScreen(api = {}) {
  const page = await P.importPage({ lang: 'pt-BR', project: null, api });
  page.run('window.ProjectImport.open()');
  await P.settle(20);
  P.onScreen(page, 'choose');
  return page;
}

/**
 * Types `value` in the field `#id` and leaves it as a browser does on Tab: the next control is the one on screen when the
 * key is pressed, then change, focusout, and the focus goes to that control.
 */
async function typeAndLeave(page, id, value, next = null) {
  const el = page.$(`#${id}`);
  assert.equal(!!el, true, `the field #${id} (screen ${P.screen(page)})`);
  el.focus();
  page.dom.type(el, value);
  const to = next ? page.$(next) : null;
  el.dispatchEvent(new page.dom.classes.Event('change', { bubbles: true }));
  el.dispatchEvent(new page.dom.classes.FocusEvent('focusout', { bubbles: true }));
  to?.focus();
  await P.settle(20);
}

async function folderScreen(api) {
  const page = await firstScreen(api);
  await P.press(page, 'import-use-folder');
  P.onScreen(page, 'folder');
  return page;
}

const folderState = (page) => P.part(page, 'import-folder-state');

test('#777 a file instead of a folder says it is a file and to choose its folder, never to check permissions', SLOW, async () => {
  const page = await folderScreen({ inspectOnboardingFolder: async () => ({ state: 'file', folder: '/home/ana/notas.txt' }) });
  await typeAndLeave(page, 'import-folder-path', '/home/ana/notas.txt');
  const state = folderState(page);
  assert.equal(state?.getAttribute('data-state'), 'file');
  assert.match(P.plain(state), /Isto é um arquivo: escolha a pasta/, P.plain(state));
  assert.doesNotMatch(text(page), /permiss/i);
  await typeAndLeave(page, 'import-name', 'Notas');
  assert.equal(P.part(page, 'import-continue')?.disabled, true, 'a file cannot be imported');
});

test('#777 ~/x is the home folder\'s x: the import starts with the folder the engine read', SLOW, async () => {
  const asked = [];
  const page = await folderScreen({
    inspectOnboardingFolder: async (url) => { asked.push(url); return /~/.test(url) ? { state: 'repository', folder: '/home/ana/projetos/loja' } : { state: 'missing' }; },
    startOnboarding: async () => ({ status: 'failed', code: 'repo-not-found' }),
  });
  await typeAndLeave(page, 'import-folder-path', '~/projetos/loja');
  assert.deepEqual(asked, ['file:///~/projetos/loja']);
  assert.equal(folderState(page)?.getAttribute('data-state'), 'git', P.plain(folderState(page)));
  assert.doesNotMatch(text(page), /não existe/);
  await P.press(page, 'import-continue');
  assert.equal(page.callsTo('startOnboarding')[0]?.[0]?.repo, 'file:///home/ana/projetos/loja');
});

test('#777 text that is not an address nor a folder\'s path says so, and starts nothing', SLOW, async () => {
  const page = await firstScreen();
  await typeAndLeave(page, 'import-url', 'minha loja nova');
  await P.press(page, 'import-url-continue');
  const error = P.part(page, 'import-error');
  assert.equal(!!error, true, 'import-error');
  assert.match(P.plain(error), /Isto não é o caminho de uma pasta nem o endereço de um repositório/, P.plain(error));
  assert.deepEqual(page.callsTo('startOnboarding'), []);
  P.onScreen(page, 'choose');
});

test('#777 a local repository\'s file:// address is an address: the import starts with it, no "not an address"', SLOW, async () => {
  const page = await firstScreen({ startOnboarding: async () => ({ status: 'failed', code: 'repo-not-found' }) });
  await typeAndLeave(page, 'import-url', 'file:///home/ana/projetos/loja');
  await P.press(page, 'import-url-continue');
  assert.equal(page.callsTo('startOnboarding')[0]?.[0]?.repo, 'file:///home/ana/projetos/loja');
  assert.doesNotMatch(text(page), /não é o caminho de uma pasta/);
});

test('#777 a folder\'s path typed as the address opens the folder screen with it', SLOW, async () => {
  const page = await firstScreen({ inspectOnboardingFolder: async () => ({ state: 'plain', folder: '/home/ana/notas' }) });
  await typeAndLeave(page, 'import-url', '~/notas');
  await P.press(page, 'import-url-continue');
  P.onScreen(page, 'folder');
  assert.equal(page.$('#import-folder-path')?.value, '~/notas');
  assert.equal(folderState(page)?.getAttribute('data-state'), 'no-git');
});

test('#777 a repository that does not exist: one sentence in pt-BR, never git\'s fatal: line', SLOW, async () => {
  const page = await firstScreen({ startOnboarding: async () => ({ status: 'failed', code: 'repo-no-access', reason: 'fatal: Could not read from remote repository.' }) });
  await typeAndLeave(page, 'import-url', 'git@github.com:acme/nao-existe.git');
  await P.press(page, 'import-url-continue');
  const said = P.plain(P.part(page, 'import-error'));
  assert.match(said, /repositório/, said);
  assert.doesNotMatch(said, /fatal|Could not read/, said);
});

test('#777 "already a project" is said of the path typed then: another path takes it away', SLOW, async () => {
  const page = await folderScreen({
    inspectOnboardingFolder: async () => ({ state: 'repository' }),
    startOnboarding: async () => ({ exists: true, finished: true, projectId: 'loja' }),
  });
  await typeAndLeave(page, 'import-folder-path', '/home/ana/loja');
  await typeAndLeave(page, 'import-name', 'Loja');
  await P.press(page, 'import-continue');
  assert.equal(!!P.part(page, 'import-exists'), true, 'the path typed is already a project');
  await typeAndLeave(page, 'import-folder-path', '/home/ana/f0-pasta-com-repos');
  assert.equal(P.part(page, 'import-exists'), null, `no stale warning: ${text(page)}`);
});

test('#777 Tab out of the folder path moves the focus to the next control, never to BODY', SLOW, async () => {
  const page = await folderScreen({ inspectOnboardingFolder: async () => ({ state: 'repository' }) });
  await typeAndLeave(page, 'import-folder-path', '/home/ana/loja', '[data-testid="import-pick-folder"]');
  const at = page.document.activeElement;
  assert.notEqual(at, page.document.body, 'the focus is not on BODY');
  assert.equal(at?.getAttribute?.('data-testid'), 'import-pick-folder');
  assert.equal(P.root(page).contains(at), true, 'the focused control is the one on screen');
});
