// Steps of fronts/build/features/projects.feature (#354): Projects back in the menu (Code & Build, before
// Backlog), out of Settings; the Projects screen's cards; a project's page, its screens reached from the
// sidebar or the compact select (#985); the one-line "Conflict map: in Projects › <project>"
// link that replaces the Roadmap's panel and Analytics › Performance's "Files most runs edit"; the
// card's Continue / Edit / Remove (#741, #742).
// Locators are roles and data-testid only (skills/ui-conventions).
//
// What the screens expose (the renderer's contract for these steps):
// - Settings' sections, the sidebar's items of the Settings area (#984): features/support/settings-sections.js's;
// - data-testid="projects-screen": the Projects screen, its header buttons "Open folder" and
//   "New project"; data-testid="project-card": one card per project, holding its name;
// - data-testid="project-page": a project's page, its name in a heading; it has no tabs of its
//   own (#985): its screens, the sidebar's items and the compact select are features/support/project-page.js's;
// - data-testid="project-overview": the Summary (its Project card holds the
//   folder, repository and unpushed commits);
// - data-testid="project-code-city" / "project-code-conflicts": the Code screen's two view buttons (aria-pressed);
// - data-testid="project-conflict-map": the Conflict map (its state says when the folder is not a
//   git repository);
// - data-testid="conflict-map-link": the one-line link on the Roadmap and on Analytics › Performance.
// - (#741) the old project dialog (data-testid="project-dialog") is gone: a step checks it is never shown.

const fs = require('fs');
const path = require('path');
const { expect } = require('@playwright/test');
const { When, Then } = require('../../../../features/steps/fixtures');
const { menuEntries } = require('../../../../features/support/area-menu');
const {
  compactSelect,
  expectProjectScreen,
  openProjectScreen,
  openProjectSettings,
  projectPage,
  screenOf,
} = require('../../../../features/support/project-page');
const { settingsSection } = require('../../../../features/support/settings-sections');

const LOAD_TIMEOUT = 30000;
const visible = (locator) => locator.filter({ visible: true });
const projectsScreen = (page) => visible(page.getByTestId('projects-screen')).first();
const projectCard = (projects, name) => projects.getByTestId('project-card').filter({ hasText: name }).first();
const conflictMapLink = (page, text) => visible(page.getByTestId('conflict-map-link')).filter({ hasText: text }).first();

Then('Settings has no {string} tab', async ({ e2e }, name) => {
  await expect(settingsSection(e2e.window, 'General')).toBeVisible();
  await expect(settingsSection(e2e.window, name)).toHaveCount(0);
});

Then('the Projects screen offers {string} and {string}', async ({ e2e }, a, b) => {
  const screen = projectsScreen(e2e.window);
  await expect(screen).toBeVisible({ timeout: LOAD_TIMEOUT });
  for (const name of [a, b]) {
    await expect(screen.getByRole('button', { name, exact: true }).first(), `the Projects screen's "${name}"`).toBeVisible();
  }
});

Then('the Projects screen lists the project {string}', async ({ e2e }, name) => {
  await expect(projectCard(projectsScreen(e2e.window), name)).toBeVisible({ timeout: LOAD_TIMEOUT });
});

When('I open the project {string} from the Projects screen', async ({ e2e }, name) => {
  const card = projectCard(projectsScreen(e2e.window), name);
  await expect(card).toBeVisible({ timeout: LOAD_TIMEOUT });
  // the card's title
  await card.getByText(name, { exact: true }).first().click();
});

Then('the project page of {string} is open', async ({ e2e }, name) => {
  const page = projectPage(e2e.window);
  await expect(page).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(page.getByRole('heading', { name, exact: true }).first()).toBeVisible();
});

// ---- #985: the sidebar is the page's only top-level navigation --------------------------------------------

// no tabs, no compact select, no row in their place: what shows after the header is the open screen's panel
Then('the project page has no tabs of its own, its open screen right under its header', async ({ e2e }) => {
  const page = projectPage(e2e.window);
  await expect(page).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(visible(page.getByRole('tablist'))).toHaveCount(0);
  await expect(compactSelect(e2e.window)).toBeHidden();
  await expect.poll(() => page.locator('#project-head').evaluate((head) => {
    let next = head.nextElementSibling;
    while (next && !next.getBoundingClientRect().height) next = next.nextElementSibling;
    return next ? next.id : null;
  }), { message: "what follows the project's header", timeout: LOAD_TIMEOUT }).toMatch(/^project-panel-/);
});

// columns: entry (the item's name), shows (the screen: "City" and "Conflict map" are the Code screen's views; a
// settings entry opens its own section). From the sidebar the items are opened by keyboard.
Then(/^each project screen opens from the (sidebar|compact select), its entry the only current one:$/, async ({ e2e }, from, table) => {
  const page = e2e.window;
  for (const { entry, shows } of table.hashes()) {
    if (from === 'sidebar') await expect(compactSelect(page)).toBeHidden();
    else await expect(compactSelect(page)).toBeVisible();
    await openProjectScreen(page, entry, { keyboard: true, timeout: LOAD_TIMEOUT });
    await expectProjectScreen(page, entry);
    const { panel, code, section } = screenOf(shows);
    await expect(projectPage(page).locator(`#project-panel-${panel}`), `"${entry}" shows "${shows}"`).toBeVisible();
    if (code) await expect(projectPage(page).getByTestId(`project-code-${code}`), `"${entry}" shows "${shows}"`).toHaveAttribute('aria-pressed', 'true');
    if (section) await expect(projectPage(page).getByTestId(`project-settings-nav-${section}`), `"${entry}" shows "${shows}"`).toHaveAttribute('aria-current', 'page', { timeout: LOAD_TIMEOUT });
  }
});

When(/^I (collapse|expand) the sidebar$/, async ({ e2e }, what) => {
  const toggle = e2e.window.getByTestId('area-menu-toggle');
  const expanded = String(what === 'expand');
  await expect(toggle).not.toHaveAttribute('aria-expanded', expanded);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', expanded);
});

// the select's groups and options are the sidebar's own items of the two areas, in their order, counts aside
Then('the compact select is on {string} and offers every sidebar item of {string} and {string}', async ({ e2e }, open, a, b) => {
  const page = e2e.window;
  const select = compactSelect(page);
  await expect(select).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(select).toHaveAccessibleName(/\S/);
  await expectProjectScreen(page, open);
  const items = (await menuEntries(page)).filter((e) => ['understand', 'projects'].includes(e.area));
  const groups = await select.locator('optgroup').evaluateAll((els) => els.map((g) => ({
    label: g.label,
    options: [...g.querySelectorAll('option')].map((o) => o.textContent.trim().replace(/[\s(]*\d+\)?$/, '')),
  })));
  expect(groups).toEqual([[a, 'understand'], [b, 'projects']].map(([label, area]) => ({ label, options: items.filter((i) => i.area === area).map((i) => i.label) })));
});

// ---- the project page's screens, by the names the old tabs had or the sidebar's own ----------------------

When('I open the {string} project tab', async ({ e2e }, name) => {
  await openProjectScreen(e2e.window, name, { timeout: LOAD_TIMEOUT });
});

// the screen is open and its item is the sidebar's only current one ("City" and "Conflict map": the Code
// screen on that view; "Code" and "Settings": any item of that screen)
Then('the project tab {string} is selected', async ({ e2e }, name) => {
  await expectProjectScreen(e2e.window, name, { timeout: LOAD_TIMEOUT });
});

// The City and the Conflict map are the Code screen's two views, named in either language
const CODE_VIEWS = { City: 'city', Cidade: 'city', 'Conflict map': 'conflicts', 'Mapa de conflitos': 'conflicts' };
Then('the Code tab shows its {string}', async ({ e2e }, name) => {
  const view = CODE_VIEWS[name];
  if (!view) throw new Error(`unknown Code view "${name}": one of ${Object.keys(CODE_VIEWS).join(', ')}`);
  await expect(projectPage(e2e.window).getByTestId(`project-code-${view}`)).toHaveAttribute('aria-pressed', 'true', { timeout: LOAD_TIMEOUT });
});

Then('the Overview shows the repository {string} and {int} commits not pushed', async ({ e2e }, repo, n) => {
  const overview = visible(projectPage(e2e.window).getByTestId('project-overview')).first();
  await expect(overview).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(overview).toContainText(repo);
  await expect(overview).toContainText(new RegExp(`(^|\\D)${n} commits?\\b`), { timeout: LOAD_TIMEOUT });
});

Then('the Conflict map tab says the project folder is not a git repository', async ({ e2e }) => {
  const tab = visible(projectPage(e2e.window).getByTestId('project-conflict-map')).first();
  await expect(tab).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(tab).toContainText(/not a git repository/i, { timeout: LOAD_TIMEOUT });
});

Then('the screen shows the link {string}', async ({ e2e }, text) => {
  await expect(conflictMapLink(e2e.window, text)).toBeVisible({ timeout: LOAD_TIMEOUT });
});

Then('the screen does not show {string}', async ({ e2e }, text) => {
  await expect(visible(e2e.window.getByText(text))).toHaveCount(0);
});

Then('the Roadmap draws no Conflict map panel', async ({ e2e }) => {
  await expect(e2e.window.getByTestId('roadmap-stage').first()).toBeVisible();
  await expect(visible(e2e.window.getByTestId('conflict-map'))).toHaveCount(0);
});

When('I follow the link {string}', async ({ e2e }, text) => {
  const link = conflictMapLink(e2e.window, text);
  await link.scrollIntoViewIfNeeded();
  await link.click();
});

// #741: the project dialog is gone; a project's settings (#472's toggles among them) are
// project-settings.steps.js's.

When("I choose New project in the Projects screen's header", async ({ e2e }) => {
  const screen = projectsScreen(e2e.window);
  await expect(screen).toBeVisible({ timeout: LOAD_TIMEOUT });
  await screen.getByRole('button', { name: 'New project', exact: true }).first().click();
});

// ---- #741: an unfinished onboarding resumes at its step; a card's Edit opens the project's settings -------
// What the Projects screen exposes (to be added by #741):
// - data-testid="project-onboarding-unfinished": on a project card whose onboarding (the new-project wizard)
//   was closed before Finish, the badge "Onboarding not finished", next to it a role="button" named
//   "Continue" that reopens the wizard at the step it was left on, with its picks;
// - the project's settings are the project page's (project-page) settings, data-testid="project-settings",
//   never the old New / Edit project dialog.

const unfinishedBadge = (card) => card.getByTestId('project-onboarding-unfinished');

Then('the project {string} on the Projects screen says its onboarding is not finished and offers Continue', async ({ e2e }, name) => {
  const card = projectCard(projectsScreen(e2e.window), name);
  await expect(card).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(unfinishedBadge(card)).toBeVisible();
  await expect(unfinishedBadge(card)).toContainText('Onboarding not finished');
  await expect(card.getByRole('button', { name: 'Continue', exact: true })).toBeVisible();
});

Then('the project {string} on the Projects screen does not say its onboarding is not finished', async ({ e2e }, name) => {
  const card = projectCard(projectsScreen(e2e.window), name);
  await expect(card).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(unfinishedBadge(card)).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Continue', exact: true })).toHaveCount(0);
});

When('I continue the onboarding of the project {string} from the Projects screen', async ({ e2e }, name) => {
  const card = projectCard(projectsScreen(e2e.window), name);
  await expect(card).toBeVisible({ timeout: LOAD_TIMEOUT });
  await card.getByRole('button', { name: 'Continue', exact: true }).click();
});

// owner, 2026-12-03: a card holds no button (Start workflow, Open folder, Edit, Remove): a click on it opens the
// project's page, where those live. The card is opened by its title.
const openFromCard = async (page, name) => {
  const card = projectCard(projectsScreen(page), name);
  await expect(card).toBeVisible({ timeout: LOAD_TIMEOUT });
  await card.getByText(name, { exact: true }).first().click();
  await expect(projectPage(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
};
const openSettingsFromCard = async (page, name) => {
  await openFromCard(page, name);
  await openProjectSettings(page, LOAD_TIMEOUT);
};

// the project's settings, without expecting the old dialog (what opens is checked by the next step)
When('I open the settings of the project {string} from the Projects screen', async ({ e2e }, name) => {
  await openSettingsFromCard(e2e.window, name);
});

// reached from the project's card
When('I open the project {string} from the Projects screen and choose Start workflow', async ({ e2e }, name) => {
  await openFromCard(e2e.window, name);
  await startFromPage(e2e.window);
});

// #27: the project page's own "Start workflow" (pt-BR "Iniciar workflow"), not a Projects card's; it opens the
// Start panel on this project (its Start button data-testid="start-workflow"). The page's run list may offer a
// second Start for the same project: the first visible one, in the page's header, is clicked.
async function startFromPage(page) {
  const start = visible(projectPage(page).getByRole('button', { name: 'Start workflow', exact: true })).first();
  await expect(start).toBeVisible({ timeout: LOAD_TIMEOUT });
  await start.click();
  await expect(page.getByTestId('start-workflow')).toBeVisible({ timeout: LOAD_TIMEOUT });
}
When('I choose Start workflow on the project page', async ({ e2e }) => {
  await startFromPage(e2e.window);
});

Then('the settings of the project {string} are open', async ({ e2e }, name) => {
  const page = projectPage(e2e.window);
  await expect(page).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(page.getByRole('heading', { name, exact: true }).first()).toBeVisible();
  await expect(visible(page.getByTestId('project-settings')).first()).toBeVisible({ timeout: LOAD_TIMEOUT });
});

Then('the project dialog is not shown', async ({ e2e }) => {
  await expect(visible(e2e.window.getByTestId('project-dialog'))).toHaveCount(0);
});

// ---- #742: removing a project can delete its folder -----------------------------------------------------
// What the Remove project dialog exposes (the app's confirm dialog, data-testid="confirm-modal"):
// - a role="checkbox" named "Also delete the folder <path>" (its label holds the project's folder), unchecked
//   when the dialog opens; its "Remove" button removes the project from the list, and with the box ticked
//   deletes the folder too (unticked: the folder stays, as before #742).
// The project's folder is read from the app (window.api.listProjects) when Remove is chosen, then checked on
// the disk of the scenario's scratch workspace.

const confirmModal = (page) => page.getByTestId('confirm-modal');
const deleteFolderBox = (page) => confirmModal(page).getByRole('checkbox', { name: /^\s*Also delete the folder\b/ });

// Remove project: the last row of the project's Settings › Advanced (data-testid="project-remove")
When('I choose Remove project in the settings of the project {string}', async ({ e2e }, name) => {
  const page = e2e.window;
  const card = projectCard(projectsScreen(page), name);
  await expect(card).toBeVisible({ timeout: LOAD_TIMEOUT });
  const folder = await page.evaluate(async (n) => (await window.api.listProjects()).find((p) => p.name === n)?.folder || null, name);
  if (!folder) throw new Error(`the project "${name}" has no folder`);
  expect(fs.existsSync(folder), `the folder of "${name}" exists before Remove`).toBe(true);
  e2e.projectFolders = { ...(e2e.projectFolders || {}), [name]: folder };
  await openSettingsFromCard(page, name);
  await page.getByTestId('project-settings-nav-advanced').click();
  const remove = visible(page.getByTestId('project-remove')).first();
  await expect(remove).toBeVisible({ timeout: LOAD_TIMEOUT });
  await remove.click();
  await expect(confirmModal(page)).toBeVisible();
});

Then('the Remove project dialog offers to also delete the folder of {string}, unticked', async ({ e2e }, name) => {
  const folder = e2e.projectFolders?.[name];
  if (!folder) throw new Error(`choose Remove on the project "${name}" first`);
  const box = deleteFolderBox(e2e.window);
  await expect(box).toBeVisible();
  await expect(box).not.toBeChecked();
  await expect(confirmModal(e2e.window)).toContainText(folder);
});

When('I tick "Also delete the folder" in the Remove project dialog', async ({ e2e }) => {
  await deleteFolderBox(e2e.window).check();
  await expect(deleteFolderBox(e2e.window)).toBeChecked();
});

When('I confirm the Remove project dialog', async ({ e2e }) => {
  const modal = confirmModal(e2e.window);
  await modal.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(modal).toBeHidden({ timeout: LOAD_TIMEOUT });
});

Then('the Projects screen no longer lists the project {string}', async ({ e2e }, name) => {
  await expect(projectsScreen(e2e.window).getByTestId('project-card').filter({ hasText: name })).toHaveCount(0, { timeout: LOAD_TIMEOUT });
});

Then('the folder of the project {string} is still on the disk', async ({ e2e }, name) => {
  const folder = e2e.projectFolders?.[name];
  if (!folder) throw new Error(`choose Remove on the project "${name}" first`);
  // the removal has had time to delete it, if it wrongly did
  await e2e.window.waitForTimeout(500);
  expect(fs.existsSync(folder), `the folder ${folder}`).toBe(true);
});

Then('the folder of the project {string} is gone from the disk', async ({ e2e }, name) => {
  const folder = e2e.projectFolders?.[name];
  if (!folder) throw new Error(`choose Remove on the project "${name}" first`);
  await expect.poll(() => fs.existsSync(folder), { message: `the folder ${folder} is deleted`, timeout: LOAD_TIMEOUT }).toBe(false);
});

// ---- #420: the repository fixes the language of its content ---------------------------------------------
// A repository's .craftorio/project.yaml may say `language: <BCP-47>` (e.g. `en`): the language Craftorio writes
// the repository's issues, PRs, commits, branch names and documents in, whatever the person's interface language.
// The project page tells it, with the reason; without `language` the line is not shown (the assumption: the
// issue leaves "not shown" or "the person's choice" open, not shown is the quieter one).
// What the project page exposes (NEW, the developer adds it):
// - data-testid="project-repo-language": inside the project page (project-page), on the Summary or the page's
//   header, the line "Repository content: <language name>" (pt-BR "Conteúdo do repositório: <nome>"), the name in
//   the interface language ("English" for `en` in English), and next to it, visible (not only a tooltip), why: the
//   repository's .craftorio/project.yaml sets it (the file's path is named in the text). Absent without `language`.
// The project page reads the file when the app (re)loads: the scenario reloads the app after writing it.
const repoLanguage = (page) => visible(projectPage(page).getByTestId('project-repo-language'));

// writes `language: <code>` into the project's .craftorio/project.yaml (created when the repository has none; the
// demo project's folder is a plain folder and stays one: no git init, the Conflict map still says so)
When('the repository of the project {string} sets its content language to {string}', async ({ e2e }, name, code) => {
  const folder = await e2e.window.evaluate(async (n) => (await window.api.listProjects()).find((p) => p.name === n)?.folder || null, name);
  if (!folder) throw new Error(`the project "${name}" has no folder`);
  const dir = path.join(folder, '.craftorio');
  const file = path.join(dir, 'project.yaml');
  fs.mkdirSync(dir, { recursive: true });
  const kept = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() && !/^language\s*:/.test(l)) : ['version: 1'];
  fs.writeFileSync(file, [...kept, `language: ${code}`, ''].join('\n'));
});

Then("the project page says its repository's content is written in {string}, set by the repository's project file", async ({ e2e }, language) => {
  const line = repoLanguage(e2e.window).first();
  await expect(line).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(line).toContainText(language);
  await expect(line).toContainText('.craftorio/project.yaml');
});

Then("the project page does not say which language its repository's content is written in", async ({ e2e }) => {
  await expect(projectPage(e2e.window)).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(repoLanguage(e2e.window)).toHaveCount(0);
});
