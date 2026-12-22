// A project's page (fronts/analyser/views/project), for the steps of every front that open one of its screens or
// read what its settings hold (the Workflows block, the default workflow, the triggers card, the Ways of working
// button). #985: the page has no tabs of its own; its screens are reached from the sidebar (the areas Understand and
// Projects) or, while the sidebar is collapsed, from the compact select at the top of the page.
//
// The renderer's contract:
// - data-testid="project-page": the page (the hidden copies of earlier screens filtered out); each screen is a panel
//   #project-panel-<summary | runs | code | quality | probe | security | reports | settings>, one shown at a time; the Code
//   screen's switch is data-testid="project-code-city" / "project-code-conflicts" (aria-pressed);
// - data-testid="sidebar-menu": the sidebar's items, exactly one with aria-current="page"; an item's count follows
//   its name (data-testid="nav-count-security" / "nav-count-reports");
// - data-testid="area-menu-toggle": collapses and expands the sidebar (aria-expanded);
// - data-testid="project-nav-select" (#985): the compact select, shown only while the sidebar is collapsed: an
//   optgroup per area (Understand, Projects), an option per sidebar item, its count in the option's text.
// The scenarios keep the names of the old tabs ("Runs", "City", "Settings"…), in either interface language: SCREENS
// maps each one to its sidebar item.
// #267: revealInProjectSettings opens the section of the project settings that holds a setting.
const { expect } = require('@playwright/test');
const en = require('../../packages/shared/i18n/en.json');
const ptBR = require('../../packages/shared/i18n/pt-BR.json');
const { escapeRe, rail, showArea } = require('./area-menu');

// label: the item's name (an i18n key); tab: the old tab's name, where the sidebar has another one;
// code: the Code screen's view; section: the settings' section the item opens
const SCREENS = [
  { area: 'understand', label: 'project.tab_summary', panel: 'summary' },
  { area: 'understand', label: 'project.tab_security', panel: 'security' },
  { area: 'understand', label: 'project.tab_quality', panel: 'quality' },
  { area: 'understand', label: 'nav.item.tests', panel: 'quality' },
  { area: 'understand', label: 'nav.item.probe', panel: 'probe' },
  { area: 'understand', label: 'nav.item.activity', tab: 'project.tab_runs', panel: 'runs' },
  { area: 'understand', label: 'nav.item.code_map', tab: 'project.tab_code', view: 'project.city', panel: 'code', code: 'city' },
  { area: 'understand', label: 'project.conflict_map', panel: 'code', code: 'conflicts' },
  { area: 'understand', label: 'project.tab_reports', panel: 'reports' },
  { area: 'projects', label: 'nav.item.how_it_works', tab: 'project.tab_settings', panel: 'settings', section: 'how' },
  { area: 'projects', label: 'settings.tabs.general', panel: 'settings', section: 'general' },
  { area: 'projects', label: 'settings.tabs.advanced', panel: 'settings', section: 'advanced' },
];
const texts = (key) => (key ? [en[key], ptBR[key]] : []);
// an item's whole text in either language; its count may follow it ("Security7", "Security (7)")
const itemText = (screens) => new RegExp(`^\\s*(${screens.flatMap((s) => texts(s.label)).map(escapeRe).join('|')})[\\s(]*\\d*\\)?\\s*$`);

/** The screen `name` opens: a sidebar item's name, an old tab's, or a Code view's. */
function screenOf(name) {
  const found = SCREENS.find((s) => texts(s.label).includes(name)) || SCREENS.find((s) => [...texts(s.tab), ...texts(s.view)].includes(name));
  if (!found) throw new Error(`no screen of the project page is named "${name}"`);
  return found;
}

/** The visible project page. */
const projectPage = (page) => page.getByTestId('project-page').filter({ visible: true }).first();
const projectPanel = (page, id) => projectPage(page).locator(`#project-panel-${id}`);
const compactSelect = (page) => projectPage(page).getByTestId('project-nav-select');

/** Opens a project screen as a person does: from the sidebar (its area first), or the compact select while it is collapsed. */
async function openProjectScreen(page, name, { keyboard = false, timeout = 30000 } = {}) {
  const screen = screenOf(name);
  if (await compactSelect(page).isVisible()) {
    const options = await compactSelect(page).locator('option').allTextContents();
    const index = options.findIndex((o) => itemText([screen]).test(o));
    expect(index, `the compact select offers "${name}": ${options.join(', ')}`).toBeGreaterThanOrEqual(0);
    await compactSelect(page).selectOption({ index });
  } else {
    const id = `rail-${screen.area}`;
    await expect(rail(page)).toBeVisible({ timeout });
    if ((await rail(page).getByTestId(id).getAttribute('aria-current')) !== 'true') await showArea(page, id);
    const item = page.getByTestId('sidebar-menu').getByRole('button', { name: itemText([screen]) });
    await expect(item, `the sidebar's "${name}"`).toBeVisible({ timeout });
    if (keyboard) await item.press('Enter');
    else await item.click();
  }
  await expect(projectPanel(page, screen.panel), `the screen of "${name}"`).toBeVisible({ timeout });
  return projectPage(page);
}

/** The project screen `name` is open, and its entry is the only current one of the sidebar (and the compact select's choice while that one shows). */
async function expectProjectScreen(page, name, { timeout = 30000 } = {}) {
  const screen = screenOf(name);
  await expect(projectPanel(page, screen.panel), `the screen of "${name}"`).toBeVisible({ timeout });
  await expect(projectPage(page).locator(':scope > [id^="project-panel-"]').filter({ visible: true }), 'one screen at a time').toHaveCount(1);
  // an old tab's name ("Code", "Settings") stands for every item of its screen; any other name is one item
  const tab = texts(screen.tab).includes(name);
  const items = tab ? SCREENS.filter((s) => s.panel === screen.panel) : [screen];
  if (screen.code && !tab) await expect(projectPage(page).getByTestId(`project-code-${screen.code}`)).toHaveAttribute('aria-pressed', 'true', { timeout });
  const current = page.getByTestId('sidebar-menu').locator('button[aria-current="page"]');
  await expect(current, 'one current item in the sidebar').toHaveCount(1, { timeout });
  await expect(current, `the sidebar's current item is the one of "${name}"`).toHaveText(itemText(items), { timeout });
  if (await compactSelect(page).isVisible()) {
    await expect(compactSelect(page).locator('option:checked'), `the compact select names the screen of "${name}"`).toHaveText(itemText(items), { timeout });
  }
}

/** Waits for the project page and opens its settings (on How it works), only when they are not open: the open section stays. → the project page locator */
async function openProjectSettings(page, timeout = 30000) {
  const shown = projectPage(page);
  await expect(shown).toBeVisible({ timeout });
  if (!(await projectPanel(page, 'settings').isVisible())) await openProjectScreen(page, 'Settings', { timeout });
  return shown;
}

/** #608: the settings open on How it works; what the Workflows section holds is read there. → the project page locator */
async function openProjectWorkflows(page, timeout = 30000) {
  const shown = await openProjectSettings(page, timeout);
  await shown.getByTestId('project-settings-nav-workflows').click();
  return shown;
}

/** The visible project settings (data-testid="project-settings", fronts/analyser/views/project/project-settings.js). */
const projectSettings = (page) => page.getByTestId('project-settings').filter({ visible: true }).first();

/**
 * #267: the project settings are a page of sections (How it works, Workflows, Workflow parameters, Documents, General, Advanced),
 * one shown at a time, each opened from its item (data-testid="project-settings-nav-<id>", a list on the left
 * or pills on top). A step that reads or changes one setting (a checkbox, the check commands) finds the section
 * holding it: the open one, else each section in turn. → the target, visible
 */
async function revealInProjectSettings(page, target, timeout = 30000) {
  await expect(projectSettings(page)).toBeVisible({ timeout });
  const shown = () => target.first().waitFor({ state: 'visible', timeout: 1500 }).then(() => true, () => false);
  if (await shown()) return target;
  const items = projectSettings(page).getByTestId(/^project-settings-nav-/);
  await expect(items.first(), 'the project settings list their sections').toBeVisible({ timeout });
  const count = await items.count();
  for (let i = 0; i < count; i++) {
    await items.nth(i).click();
    if (await shown()) return target;
  }
  await expect(target.first(), 'the setting is in no section of the project settings').toBeVisible({ timeout: 1000 });
  return target;
}

module.exports = {
  compactSelect,
  expectProjectScreen,
  openProjectScreen,
  openProjectSettings,
  openProjectWorkflows,
  projectPage,
  projectSettings,
  revealInProjectSettings,
  screenOf,
};
