// Steps of fronts/build/features/project-wizard/import/*.feature (#606, acceptance tests written before the code): the
// new full-screen project import, part 1 (choosing the project, the reading while the person waits, "What I
// understood"). The design: craftorio-docs assets/issues/project-import/ (mockup.html, oraculo.json, regras.json).
// Reused from other step files: opening the app and its E2E hooks (app.steps.js, onboarding.steps.js: the GitHub
// repositories, the repository access, the push permission, the clone's delay, a failed analysis; 79-84-import-
// push-and-kind.steps.js: SSH), the local repositories and folders ("… is ready to import", whose file:// URL is left
// in e2e.localRepo), the progress tray, the Projects screen and its card's Continue (projects.steps.js).
//
// Every New project entry opens this import, with no switch (#607): the old wizard (#project-wizard) is gone. The
// questions, the end (#720: no "All right?" review) and Activate are project-import-questions.steps.js's.
//
// What the screen exposes (the renderer's contract for these steps), roles, ids and data-testid only:
//   project-import            #project-import, the whole window (not a dialog: no role="dialog", no aria-modal; a
//                             role="main" or region with an accessible name), data-screen = choose | folder | reading
//                             | understood | a question's id | summary; one visible h1 per screen; Escape never discards the import
//   header                    the screen's header bar (a <header> in the import): "New project" + the project's name
//                             once known; import-back (aria-label), import-later ("Continue later", from reading on)
//   choose                    #import-repo-filter, import-repo-list > import-repo (data-repo="owner/name";
//                             data-taken="true" + "already in Craftorio" when the repository is a project already,
//                             disabled); #import-url + import-url-continue; import-use-folder; import-new-empty (a
//                             name #import-name, a button named "Create…"); import-error (in the interface language,
//                             the address still editable); import-name-taken near #import-name; import-fork with the
//                             buttons "Create a fork" / "Work locally"
//   folder                    #import-folder-path (typed, then left: the folder is inspected), import-folder-state
//                             data-state = git | no-git | missing with a sentence, #import-name, a button named
//                             "Continue" (disabled for a missing folder)
//   reading                   import-oracle (the Oracle's face and introduction); import-fact data-key=<fact of #599>
//                             holding import-fact-where (where it was seen: "git log", "git branch", "package.json",
//                             or a file:line, #582: "AGENTS.md:3") or #776 import-fact-place (a place said in words,
//                             "the project's folder"); import-order-found (#582: one per text of the
//                             README / AI instructions that tries to give orders, holding its file:line);
//                             import-contradiction (#582: one per thing said that the files contradict, holding what
//                             was said, its file:line and the files' answer, which is kept);
//                             import-reading-progress ("n of 6"); import-clone-progress with the toggle import-terminal
//                             (the terminal a role="log"); import-push-warning with import-switch-ssh; import-next
//   understood                import-understood-line data-key=<key> (data-corrected="true" once corrected) with
//                             import-correct → import-correct-input + import-correct-done / import-correct-cancel;
//                             the line data-key="workflows" with import-accept-repo-workflows; import-confirm;
//                             import-no-ai (no AI, or the AI failed: said plainly, no line waits for the AI)
//                             #720: the lines in two blocks, import-understood-group data-group="project" | "team", each
//                             with a heading ("The project", "The team") and its lines; each line one short sentence in
//                             the interface language (a branch, a command or a file in <code>), with one import-correct
//                             named by the catalog's project_import.correct; no raw key (camelCase) nor English value
//   any screen (#582)         import-project-rule-conflict: one per rule of the project's AI instructions that goes
//                             against a choice made in Craftorio, its text holding the rule and its file:line
//
// E2E hook this file adds (simulation only, as the other CRAFTORIO_E2E_CLI_MISSING scenarios): a machine with none
// of the AI CLIs (claude, codex, grok) on the demo workspace (not a first start), so the import runs with no AI.
// No step calls a model: the app runs with CRAFTORIO_SIMULATION_ONLY=1 (features/support/app.js).

const fs = require('fs');
const path = require('path');
const { fileURLToPath } = require('url');
const { execFileSync } = require('child_process');
const { expect } = require('@playwright/test');
const { Given, When, Then } = require('../../../../features/steps/fixtures');

const LOAD_TIMEOUT = 30000;
// the access check (git ls-remote, up to 30 s in the engine) and a local clone
const IMPORT_TIMEOUT = 45000;
// the clone, then the six readings of #599
const READING_TIMEOUT = 90000;
// a title bar the window may keep above the screen (the import takes the rest of the window)
const TITLE_BAR = 48;

const I18N_DIR = path.join(__dirname, '..', '..', '..', '..', 'packages', 'shared', 'i18n');
const LANGUAGE_CODES = { English: 'en', 'Português (Brasil)': 'pt-BR' };
const FOLDER_STATES = ['git', 'no-git', 'missing'];
// #720: the two blocks of "What I understood", and the facts' raw English values (packages/shared/import-rules-data.js
// FACT_VALUES) that a sentence in another language never shows
const UNDERSTOOD_GROUPS = ['project', 'team'];
const ENGLISH_VALUES = ['yes', 'none', 'one', 'many', 'direct', 'reviewed', 'nothing', 'customers', 'few', 'empty', 'found', 'with-remote', 'local-only', 'per-merge', 'unknown', 'maintainer'];

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const visible = (locator) => locator.filter({ visible: true });
const screen = (page) => page.getByTestId('project-import');
const header = (page) => screen(page).locator('header').first();
const repoOptions = (page) => screen(page).getByTestId('import-repo-list').getByTestId('import-repo');
const repoOption = (page, repo) => screen(page).locator(`[data-testid="import-repo"][data-repo="${repo}"]`);
const fact = (page, key) => screen(page).locator(`[data-testid="import-fact"][data-key="${key}"]`);
const understoodLine = (page, key) => screen(page).locator(`[data-testid="import-understood-line"][data-key="${key}"]`);
const pushWarning = (page) => screen(page).getByTestId('import-push-warning');

const languageCode = (language) => {
  const code = LANGUAGE_CODES[language];
  if (!code) throw new Error(`no catalog for the language "${language}" (known: ${Object.keys(LANGUAGE_CODES).join(', ')})`);
  return code;
};

// the import's texts of a catalog (project_import.*), plural forms included
function importTexts(code) {
  const catalog = JSON.parse(fs.readFileSync(path.join(I18N_DIR, `${code}.json`), 'utf8'));
  const out = {};
  for (const [key, value] of Object.entries(catalog)) {
    if (!key.startsWith('project_import.')) continue;
    out[key] = typeof value === 'string' ? [value] : Object.values(value || {}).filter((v) => typeof v === 'string');
  }
  return out;
}
// a catalog text as a pattern: its {placeholders} stand for any words
const textPattern = (text) => new RegExp(escapeRe(text).replace(/\\\{[^\\]*\\\}/g, '.+?'));

// ---- the app ------------------------------------------------------------------------------------------------------

Given('the app is open on a machine with no AI CLI', async ({ e2e }) => {
  await e2e.open({ env: { CRAFTORIO_E2E_CLI_MISSING: 'claude,codex,grok' } });
});

// ---- the repository ------------------------------------------------------------------------------------------------

// #582: a file of the local repository made by "… is ready to import" (written, or replaced, then committed with a
// fixed identity and no machine config, as onboarding.steps.js makes it), its text the step's docstring
Given("the local repository holds the file {string}, reading:", async ({ e2e }, rel, text) => {
  if (!e2e.localRepo) throw new Error('no local repository: use "a local git repository … is ready to import" first');
  const folder = fileURLToPath(e2e.localRepo);
  fs.mkdirSync(path.dirname(path.join(folder, rel)), { recursive: true });
  fs.writeFileSync(path.join(folder, rel), `${text}\n`);
  const config = path.join(e2e.scratch, 'empty.gitconfig');
  if (!fs.existsSync(config)) fs.writeFileSync(config, '');
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: config, GIT_AUTHOR_DATE: '2026-10-01T11:00:00Z', GIT_COMMITTER_DATE: '2026-10-01T11:00:00Z' };
  const git = (args) => execFileSync('git', ['-c', 'user.name=E2E', '-c', 'user.email=e2e@example.com', '-c', 'core.autocrlf=false', ...args], { cwd: folder, env, encoding: 'utf8' });
  git(['add', '--', rel]);
  git(['commit', '-q', '-m', `Write ${rel}`]);
});

// ---- opening, the screen, leaving ------------------------------------------------------------------------------------

// the page global every entry calls (Projects' New project, the empty state, a card's Continue)
When('I open the new project import', async ({ e2e }) => {
  const page = e2e.window;
  await expect(page.getByRole('navigation').first().getByRole('button').first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  await page.waitForFunction(() => typeof window.ProjectImport?.open === 'function', null, { timeout: LOAD_TIMEOUT });
  await page.evaluate(() => window.ProjectImport.open());
  await expect(screen(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(screen(page)).toHaveAttribute('data-screen', 'choose');
});

Then('the new project import is open on its {string} screen', async ({ e2e }, name) => {
  await expect(screen(e2e.window)).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(screen(e2e.window)).toHaveAttribute('data-screen', name, { timeout: READING_TIMEOUT });
  await expect(e2e.window.getByTestId('project-wizard').filter({ visible: true }), 'the old wizard never opens').toHaveCount(0);
});

Then('the new project import is not shown', async ({ e2e }) => {
  await expect(screen(e2e.window)).toBeHidden();
});

Then('the new project import takes the whole window, not a dialog, with one heading', async ({ e2e }) => {
  const p = e2e.window;
  const root = screen(p);
  await expect(root).toBeVisible({ timeout: LOAD_TIMEOUT });
  const facts = await root.evaluate((el) => {
    let dialog = false;
    for (let x = el; x; x = x.parentElement) if (x.getAttribute('role') === 'dialog' || x.getAttribute('aria-modal') === 'true' || x.tagName === 'DIALOG') dialog = true;
    const named = !!((el.getAttribute('aria-label') || '').trim() || (el.getAttribute('aria-labelledby') || '').trim());
    const role = el.getAttribute('role') || (el.tagName === 'MAIN' ? 'main' : (el.tagName === 'SECTION' && named ? 'region' : ''));
    const box = el.getBoundingClientRect();
    return { dialog, role, named, width: box.width, height: box.height, innerWidth: window.innerWidth, innerHeight: window.innerHeight };
  });
  expect(facts.dialog, 'the import is not a dialog').toBe(false);
  expect(['main', 'region'], 'the import is a main region').toContain(facts.role);
  expect(facts.named, 'the import has an accessible name').toBe(true);
  expect(facts.width, 'the import is as wide as the window').toBeGreaterThanOrEqual(facts.innerWidth - 1);
  expect(facts.height, 'the import is as tall as the window').toBeGreaterThanOrEqual(facts.innerHeight - TITLE_BAR);
  await expect(visible(root.locator('h1')), 'one heading for the screen').toHaveCount(1);
});

Then("the import's title shows the project {string}", async ({ e2e }, name) => {
  await expect(header(e2e.window)).toContainText(name, { timeout: IMPORT_TIMEOUT });
});

When('I go back in the import', async ({ e2e }) => {
  await screen(e2e.window).getByTestId('import-back').click();
});

When('I press Escape in the import', async ({ e2e }) => {
  await e2e.window.keyboard.press('Escape');
});

When('I continue later in the import', async ({ e2e }) => {
  const later = screen(e2e.window).getByTestId('import-later');
  await expect(later).toBeVisible({ timeout: LOAD_TIMEOUT });
  await later.click();
  await expect(screen(e2e.window)).toBeHidden();
});

// ---- choose: GitHub's repositories ---------------------------------------------------------------------------------

// typed key by key, as the person does (what the box held is replaced)
When('I filter my repositories by {string} in the import', async ({ e2e }, text) => {
  const box = screen(e2e.window).locator('#import-repo-filter');
  await expect(box).toBeVisible({ timeout: LOAD_TIMEOUT });
  await box.clear();
  await box.pressSequentially(text);
  await expect(box).toHaveValue(text);
});

// a paste through the clipboard (Ctrl / Cmd+V), as the person does: the scenario is @serial (the machine's clipboard)
When("I paste {string} in the import's repository filter", async ({ e2e }, text) => {
  const box = screen(e2e.window).locator('#import-repo-filter');
  await expect(box).toBeVisible({ timeout: LOAD_TIMEOUT });
  await e2e.app.evaluate(({ clipboard }, t) => clipboard.writeText(t), text);
  await box.click();
  await box.press('ControlOrMeta+A');
  await box.press('ControlOrMeta+V');
});

// a table of one repository (owner/name) per row, no header, in the order shown
Then("the import's repository list shows, in order:", async ({ e2e }, table) => {
  const names = table.raw().map((r) => String(r[0] || '').trim()).filter(Boolean);
  const options = repoOptions(e2e.window);
  await expect(options).toHaveCount(names.length, { timeout: LOAD_TIMEOUT });
  await expect(visible(options)).toHaveCount(names.length);
  expect(await options.evaluateAll((els) => els.map((el) => el.getAttribute('data-repo')))).toEqual(names);
});

Then('the import shows the repository {string} as already in Craftorio, and it cannot be chosen', async ({ e2e }, repo) => {
  const option = repoOption(e2e.window, repo);
  await expect(option).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(option).toHaveAttribute('data-taken', 'true');
  await expect(option).toContainText(/already in Craftorio/i);
  const disabled = await option.evaluate((el) => el.disabled === true || el.getAttribute('aria-disabled') === 'true' || !!el.querySelector('button[disabled], [aria-disabled="true"]'));
  expect(disabled, `${repo} cannot be chosen`).toBe(true);
});

// keyboard only: from wherever the focus is, Tab (or the arrows inside the list) to the filter, the repository's name
// typed there, then on to its option and Enter; never a click
When('I choose the repository {string} with the keyboard only in the import', async ({ e2e }, repo) => {
  const p = e2e.window;
  await expect(screen(p)).toBeVisible({ timeout: LOAD_TIMEOUT });
  const name = repo.split('/').pop();
  let typed = false;
  for (let i = 0; i < 60; i++) {
    const at = await p.evaluate(() => {
      const el = document.activeElement;
      return { id: el?.id || '', testid: el?.closest?.('[data-testid="import-repo"]') ? 'import-repo' : '', repo: el?.closest?.('[data-testid="import-repo"]')?.getAttribute('data-repo') || '' };
    });
    if (at.id === 'import-repo-filter' && !typed) {
      await p.keyboard.type(name);
      typed = true;
    } else if (at.testid === 'import-repo' && at.repo === repo) {
      await p.keyboard.press('Enter');
      return;
    } else if (at.testid === 'import-repo') {
      await p.keyboard.press('ArrowDown');
    } else {
      await p.keyboard.press('Tab');
    }
  }
  throw new Error(`the keyboard never reached the repository ${repo} in the import`);
});

// ---- choose: any git address -----------------------------------------------------------------------------------------

async function importByAddress(e2e, address) {
  const root = screen(e2e.window);
  const field = root.locator('#import-url');
  await expect(field).toBeVisible({ timeout: LOAD_TIMEOUT });
  await field.fill(address);
  e2e.importAddress = address;
  await root.getByTestId('import-url-continue').click();
}

When('I import the local repository by its address', async ({ e2e }) => {
  if (!e2e.localRepo) throw new Error('no local repository: use "a local git repository … is ready to import" first');
  await importByAddress(e2e, e2e.localRepo);
});

When('I import the repository {string} by its address', async ({ e2e }, address) => {
  await importByAddress(e2e, address);
});

// the error in the interface language: one of that catalog's project_import texts, none of the English ones that
// differ from it; the address is still there to be edited
Then('the import says in {string} why the repository could not be read, and lets me edit the address', async ({ e2e }, language) => {
  const p = e2e.window;
  const code = languageCode(language);
  const error = screen(p).getByTestId('import-error');
  await expect(error).toBeVisible({ timeout: IMPORT_TIMEOUT });
  await expect(error).toHaveText(/\S/);
  await expect(p.locator('html')).toHaveAttribute('lang', code === 'en' ? /^en/ : code);
  const mine = importTexts(code);
  const english = importTexts('en');
  const text = (await error.innerText()).replace(/\s+/g, ' ').trim();
  const said = Object.values(mine).flat().filter((t) => t.length >= 12).some((t) => textPattern(t).test(text));
  expect(said, `the error "${text}" is one of the ${language} texts of the import`).toBe(true);
  if (code !== 'en') {
    const englishOnly = Object.entries(english).flatMap(([k, ts]) => ts.filter((t) => t.length >= 12 && !(mine[k] || []).includes(t)));
    const left = englishOnly.filter((t) => textPattern(t).test(text));
    expect(left, `English left in the error "${text}"`).toEqual([]);
  }
  const field = screen(p).locator('#import-url');
  await expect(field).toBeVisible();
  await expect(field).toBeEditable();
  if (e2e.importAddress) await expect(field).toHaveValue(e2e.importAddress);
});

// ---- choose: the fork -------------------------------------------------------------------------------------------------

Then('the import offers to create a fork or to work locally', async ({ e2e }) => {
  const offer = screen(e2e.window).getByTestId('import-fork');
  await expect(offer).toBeVisible({ timeout: IMPORT_TIMEOUT });
  await expect(offer.getByRole('button', { name: 'Create a fork', exact: true })).toBeVisible();
  await expect(offer.getByRole('button', { name: 'Work locally', exact: true })).toBeVisible();
});

When("I choose {string} in the import's fork offer", async ({ e2e }, label) => {
  await screen(e2e.window).getByTestId('import-fork').getByRole('button', { name: label, exact: true }).click();
});

// ---- choose: a folder, a new project from nothing ----------------------------------------------------------------------

When('I choose to use a folder on this computer in the import', async ({ e2e }) => {
  await screen(e2e.window).getByTestId('import-use-folder').click();
  await expect(screen(e2e.window)).toHaveAttribute('data-screen', 'folder');
});

// the folder made by "… is ready to import", by its plain path; leaving the field has it inspected
When("I type the local folder's path in the import", async ({ e2e }) => {
  if (!e2e.localRepo) throw new Error('no local folder: use "a local … is ready to import" first');
  const field = screen(e2e.window).locator('#import-folder-path');
  await expect(field).toBeVisible({ timeout: LOAD_TIMEOUT });
  await field.fill(fileURLToPath(e2e.localRepo));
  await field.press('Tab');
});

Then("the import's folder state is {string}, said in a sentence", async ({ e2e }, state) => {
  if (!FOLDER_STATES.includes(state)) throw new Error(`unknown folder state "${state}": one of ${FOLDER_STATES.join(', ')}`);
  const line = screen(e2e.window).getByTestId('import-folder-state');
  await expect(line).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(line).toHaveAttribute('data-state', state, { timeout: LOAD_TIMEOUT });
  await expect(line).toHaveText(/\w+\s+\w+/);
});

Then(/^the import (lets|does not let) me go on from the folder$/, async ({ e2e }, lets) => {
  const go = screen(e2e.window).getByRole('button', { name: 'Continue', exact: true });
  await expect(go).toBeVisible({ timeout: LOAD_TIMEOUT });
  if (lets === 'lets') await expect(go).toBeEnabled();
  else await expect(go).toBeDisabled();
});

When('I choose to start an empty project in the import', async ({ e2e }) => {
  await screen(e2e.window).getByTestId('import-new-empty').click();
  await expect(screen(e2e.window).locator('#import-name')).toBeVisible({ timeout: LOAD_TIMEOUT });
});

When('I name the project {string} in the import', async ({ e2e }, name) => {
  const field = screen(e2e.window).locator('#import-name');
  await expect(field).toBeVisible({ timeout: LOAD_TIMEOUT });
  await field.clear();
  await field.pressSequentially(name);
  await expect(field).toHaveValue(name);
});

Then(/^the import (says|no longer says) next to the name that it is already taken$/, async ({ e2e }, says) => {
  const line = screen(e2e.window).getByTestId('import-name-taken');
  if (says === 'says') {
    await expect(line).toBeVisible({ timeout: LOAD_TIMEOUT });
    await expect(line).toHaveText(/\S/);
  } else {
    await expect(line).toBeHidden({ timeout: LOAD_TIMEOUT });
  }
});

When('I create the empty project in the import', async ({ e2e }) => {
  const create = screen(e2e.window).getByRole('button', { name: /^Create\b/ });
  await expect(create).toBeEnabled({ timeout: LOAD_TIMEOUT });
  await create.click();
  e2e.emptyImport = true; // #627: activating it offers no probe
});

// ---- reading ------------------------------------------------------------------------------------------------------

Then('the Oracle introduces itself in the import', async ({ e2e }) => {
  const oracle = screen(e2e.window).getByTestId('import-oracle');
  await expect(oracle).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(oracle).toContainText(/\bOracle\b/);
});

Then('the import shows the fact {string} seen in {string}', async ({ e2e }, key, where) => {
  const item = fact(e2e.window, key);
  await expect(item).toBeVisible({ timeout: READING_TIMEOUT });
  await expect(item).toHaveText(/\S/);
  // a file or a command in import-fact-where; #776: a place said in words ("the project's folder") in import-fact-place,
  // never the whole line (a command such as "git log" could match the fact's sentence)
  await expect(item.getByTestId(/^import-fact-(where|place)$/)).toContainText(where);
});

// #582: text of the README or the AI instructions that tries to give orders is never obeyed, only pointed at: one
// import-order-found per piece of text, its text holding where it was seen (file:line)
Then('the import says that text trying to give orders was found in {string}', async ({ e2e }, where) => {
  const found = screen(e2e.window).getByTestId('import-order-found').filter({ hasText: where });
  await expect(found).toHaveCount(1, { timeout: READING_TIMEOUT });
  await expect(found).toBeVisible();
  await expect(found).toHaveText(/\w+\s+\w+/);
});

// #582: something the README or the AI instructions say that the files contradict, told at the import with where it
// was said and the files' answer, which is kept: one import-contradiction per thing said
Then('the import says that {string}, said in {string}, is contradicted by the files, which keep {string}', async ({ e2e }, said, where, kept) => {
  const told = screen(e2e.window).getByTestId('import-contradiction').filter({ hasText: said });
  await expect(told).toHaveCount(1, { timeout: READING_TIMEOUT });
  await expect(told).toBeVisible();
  await expect(told).toContainText(where);
  await expect(told).toContainText(kept);
});

// #582: a rule of the project's AI instructions that goes against what the person chose, shown at the import so the
// person decides there: one import-project-rule-conflict per rule, its text holding the rule and where (file:line)
Then("the import shows the rule {string} of the project's AI instructions, from {string}, against my choices", async ({ e2e }, rule, where) => {
  const conflict = screen(e2e.window).getByTestId('import-project-rule-conflict').filter({ hasText: rule });
  await expect(conflict).toHaveCount(1, { timeout: READING_TIMEOUT });
  await expect(conflict).toBeVisible();
  await expect(conflict).toContainText(where);
});

Then("the import's reading progress reads {string}", async ({ e2e }, text) => {
  await expect(screen(e2e.window).getByTestId('import-reading-progress')).toContainText(text, { timeout: READING_TIMEOUT });
});

Then('the import shows the clone of {string} in progress, and no fact yet', async ({ e2e }, name) => {
  const progress = screen(e2e.window).getByTestId('import-clone-progress');
  await expect(progress).toBeVisible({ timeout: IMPORT_TIMEOUT });
  await expect(progress).toContainText(name);
  await expect(screen(e2e.window).getByTestId('import-fact'), 'no reading is done before the clone').toHaveCount(0);
});

When("I open the clone's terminal in the import", async ({ e2e }) => {
  const toggle = screen(e2e.window).getByTestId('import-terminal');
  await expect(toggle).toBeVisible({ timeout: LOAD_TIMEOUT });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
});

Then("the import's clone terminal shows a {string} command line", async ({ e2e }, command) => {
  const log = visible(screen(e2e.window).getByRole('log')).first();
  await expect(log).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(log).toContainText(new RegExp(`(^|\\n|\\$\\s*)${escapeRe(command)}\\b`), { timeout: IMPORT_TIMEOUT });
});

Then('the import warns that the clone cannot push and offers to switch to SSH', async ({ e2e }) => {
  const warning = pushWarning(e2e.window);
  await expect(warning).toBeVisible({ timeout: READING_TIMEOUT });
  await expect(warning).toHaveText(/\S/);
  await expect(warning.getByTestId('import-switch-ssh')).toBeVisible();
});

When("I switch to SSH from the import's push warning", async ({ e2e }) => {
  await pushWarning(e2e.window).getByTestId('import-switch-ssh').click();
});

Then('the import no longer warns that the clone cannot push', async ({ e2e }) => {
  await expect(pushWarning(e2e.window)).toBeHidden({ timeout: IMPORT_TIMEOUT });
});

// ---- what I understood -------------------------------------------------------------------------------------------

When('I go on to what the import understood', async ({ e2e }) => {
  const next = screen(e2e.window).getByTestId('import-next');
  await expect(next).toBeEnabled({ timeout: READING_TIMEOUT });
  await next.click();
  await expect(screen(e2e.window)).toHaveAttribute('data-screen', 'understood', { timeout: LOAD_TIMEOUT });
});

When('I correct the understood line {string} to {string}', async ({ e2e }, key, text) => {
  const line = understoodLine(e2e.window, key);
  await expect(line).toBeVisible({ timeout: LOAD_TIMEOUT });
  await line.getByTestId('import-correct').click();
  const input = screen(e2e.window).getByTestId('import-correct-input');
  await expect(input).toBeVisible();
  await input.fill(text);
  await screen(e2e.window).getByTestId('import-correct-done').click();
});

Then('the understood line {string} reads {string}, marked as corrected', async ({ e2e }, key, text) => {
  const line = understoodLine(e2e.window, key);
  await expect(line).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(line).toHaveAttribute('data-corrected', 'true');
  await expect(line).toContainText(text);
});

// #720: two blocks, the project and the team; every line (but the workflows one) a sentence with its own Correct, in the
// interface language: no raw key, no catalog key, and in another language no English value nor English-only text
Then("the import's understanding reads, in {string}, as plain sentences in two blocks, the project and the team, each with its own Correct", async ({ e2e }, language) => {
  const code = languageCode(language);
  const root = screen(e2e.window);
  await expect(root).toHaveAttribute('data-screen', 'understood', { timeout: LOAD_TIMEOUT });
  for (const group of UNDERSTOOD_GROUPS) {
    const block = root.locator(`[data-testid="import-understood-group"][data-group="${group}"]`);
    await expect(block, `the block "${group}"`).toBeVisible({ timeout: READING_TIMEOUT });
    await expect(block.getByRole('heading').first()).toHaveText(/\S/);
    await expect(block.getByTestId('import-understood-line').first()).toBeVisible();
  }
  const mine = importTexts(code);
  const correct = (mine['project_import.correct'] || [])[0];
  const read = await root.locator('[data-testid="import-understood-line"]:not([data-key="workflows"])').evaluateAll((els) => els.map((el) => {
    const copy = el.cloneNode(true);
    copy.querySelectorAll('button, code, input, [data-testid="import-corrected"]').forEach((x) => x.remove());
    return {
      corrects: [...el.querySelectorAll('[data-testid="import-correct"]')].map((b) => (b.textContent || '').trim()),
      group: el.closest('[data-testid="import-understood-group"]')?.getAttribute('data-group') || '',
      key: el.getAttribute('data-key') || '',
      text: (copy.textContent || '').replace(/\s+/g, ' ').trim(),
    };
  }));
  expect(read.length, 'the sentences of what the import understood').toBeGreaterThan(0);
  const english = importTexts('en');
  const englishOnly = code === 'en' ? [] : Object.entries(english).flatMap(([k, ts]) => ts.filter((x) => x.length >= 12 && !(mine[k] || []).includes(x)));
  const problems = [];
  for (const { corrects, group, key, text } of read) {
    if (!UNDERSTOOD_GROUPS.includes(group)) problems.push(`${key}: outside the two blocks`);
    if (corrects.length !== 1 || corrects[0] !== correct) problems.push(`${key}: not one "${correct}" of its own (${corrects.join(', ')})`);
    if (text.split(' ').length < 3) problems.push(`${key}: "${text}" is not a sentence`);
    if (/\b[a-z]+[A-Z]\w*\b/.test(text) || text.includes('project_import.')) problems.push(`${key}: a raw key in "${text}"`);
    if (code === 'en') continue;
    const values = ENGLISH_VALUES.filter((v) => new RegExp(`(^|[^\\w-])${escapeRe(v)}($|[^\\w-])`).test(text));
    if (values.length) problems.push(`${key}: English values ${values.join(', ')} in "${text}"`);
    const left = englishOnly.filter((x) => textPattern(x).test(text));
    if (left.length) problems.push(`${key}: English left in "${text}"`);
  }
  expect(problems, `what the import understood, in ${language}`).toEqual([]);
});

Then("the import's understood workflows line offers to accept the repository's workflows {string} and {string}", async ({ e2e }, a, b) => {
  const line = understoodLine(e2e.window, 'workflows');
  await expect(line).toBeVisible({ timeout: READING_TIMEOUT });
  for (const name of [a, b]) await expect(line).toContainText(name);
  await expect(line.getByTestId('import-accept-repo-workflows')).toBeVisible();
  await expect(line.getByTestId('import-accept-repo-workflows')).toBeEnabled();
});

// no AI, or the AI failed: said in words, every line already filled by what code read, "That's right" usable
Then('the import says plainly that the AI did not help, and no line waits for it', async ({ e2e }) => {
  const root = screen(e2e.window);
  const note = root.getByTestId('import-no-ai');
  await expect(note).toBeVisible({ timeout: READING_TIMEOUT });
  await expect(note).toHaveText(/\w+\s+\w+/);
  const lines = root.getByTestId('import-understood-line');
  await expect(lines.first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(root.locator('[data-testid="import-understood-line"][aria-busy="true"]'), 'no line waits for the AI').toHaveCount(0);
  await expect(root.getByTestId('import-confirm')).toBeEnabled();
});
