// Settings' sections (General, Interface… About), for every step that opens one or reads which is open (#984): the
// page has no menu of its own. The sections are the items of the Settings area in the sidebar or, while the sidebar is
// collapsed, the options of a compact select at the top of the page.
//
// The renderer's contract:
// - data-testid="sidebar-menu" holds the Settings area's list (div[data-area="settings"]), a button per section named by
//   its label, the open one aria-current="page"; other areas have items by the same names (Projects' General), hidden;
// - data-testid="settings-nav-select": the compact select, shown only while the sidebar is collapsed, an optgroup per
//   group (App, Factory, System) and an option per section, its text the section's name.
const { expect } = require('@playwright/test');
const { entryName } = require('./area-menu');

const LOAD_TIMEOUT = 30000;

const settingsMenu = (page) => page.getByTestId('sidebar-menu').locator('div[data-area="settings"]').filter({ visible: true });
/** A section's item in the sidebar, by its label in the language shown. */
const settingsSection = (page, name) => settingsMenu(page).getByRole('button', { name: entryName(name) });
const settingsSelect = (page) => page.getByTestId('settings-nav-select');

/** Waits for Settings' section list, in the sidebar or in the compact select. → whether it is the compact select */
async function sectionsInSelect(page) {
  await expect(settingsMenu(page).or(settingsSelect(page).filter({ visible: true })).first(), "Settings' sections").toBeVisible({ timeout: LOAD_TIMEOUT });
  return settingsSelect(page).isVisible();
}

/** The section `name` is the open one, and the only current one, where the sections are listed now. */
async function expectSettingsSection(page, name) {
  if (await sectionsInSelect(page)) {
    await expect(settingsSelect(page).locator('option:checked'), 'the compact select names the open section').toHaveText(name, { timeout: LOAD_TIMEOUT });
    return;
  }
  await expect(settingsSection(page, name), `"${name}" is the open section`).toHaveAttribute('aria-current', 'page', { timeout: LOAD_TIMEOUT });
  await expect(settingsMenu(page).locator('[aria-current="page"]'), 'one current section').toHaveCount(1);
}

/** Opens a section as a person does: from the sidebar, or from the compact select while it is collapsed. */
async function openSettingsSection(page, name) {
  if (await sectionsInSelect(page)) await settingsSelect(page).selectOption({ label: name });
  else await settingsSection(page, name).click();
  await expectSettingsSection(page, name);
}

module.exports = {
  expectSettingsSection,
  openSettingsSection,
  settingsMenu,
  settingsSection,
  settingsSelect,
};
