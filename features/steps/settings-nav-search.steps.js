// Steps of features/settings/general/settings-general.feature's #412 and #984 checks. #984: Settings has no
// menu of its own; its sections are the sidebar's items or, while the sidebar is collapsed, the options of a
// compact select on the page, never both (features/support/settings-sections.js). #412: the sidebar shows every
// section without scrolling at 1400x900; a labelled "Search settings" field (role="searchbox") finds a setting
// by its name across the sections; each section's header says changes are saved automatically.
// What the search exposes (the renderer's contract for these steps):
// - data-testid="settings-search-results" (NEW, #984): the list under the field, not shown while the field is empty;
// - data-testid="settings-search-result" (NEW, #984): in it, one button per section holding a match, its accessible
//   name the section's name; it opens the section with the match in view;
// - data-testid="settings-search-empty": a name no setting has.
// Opening Settings and its sections reuses app.steps.js. Locators are roles and data-testid only
// (skills/ui-conventions).

const { expect } = require('@playwright/test');
const { When, Then } = require('./fixtures');
const { expectSettingsSection, settingsMenu, settingsSection, settingsSelect } = require('../support/settings-sections');

const LOAD_TIMEOUT = 30000;
const search = (page) => page.getByRole('searchbox', { name: /search settings/i }).filter({ visible: true });
const results = (page) => page.getByTestId('settings-search-results').getByTestId('settings-search-result').filter({ visible: true });
const listOf = (names) => names.split(',').map((n) => n.trim()).filter(Boolean);
// the sections and their groups, as #622 set them
const GROUPS = [
  { label: 'App', options: ['General', 'Interface', 'Notifications'] },
  { label: 'Factory', options: ['Agents & CLIs', 'Execution', 'Backlog and roadmap', 'Budget', 'Oracle'] },
  { label: 'System', options: ['Data and cache', 'Advanced', 'About'] },
];

// the window is the size the scenario names (the app opens at 1400x900, features/support/app.js); each
// entry lies whole inside the sidebar menu's visible box and the window, and the menu does not scroll
Then('in a {int}x{int} window the Settings menu shows {string} without scrolling', async ({ e2e }, width, height, names) => {
  const page = e2e.window;
  const nav = page.getByTestId('sidebar-menu');
  await expect(settingsMenu(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
  expect(await page.evaluate(() => [window.innerWidth, window.innerHeight])).toEqual([width, height]);
  const navBox = await nav.boundingBox();
  const bottom = Math.min(navBox.y + navBox.height, height);
  for (const name of listOf(names)) {
    const entry = settingsSection(page, name);
    await expect.soft(entry, `the "${name}" entry`).toBeInViewport({ ratio: 1 });
    const box = await entry.boundingBox();
    expect.soft(box && box.y >= navBox.y && box.y + box.height <= bottom + 0.5, `"${name}" lies inside the menu's visible box`).toBe(true);
  }
  const [scrollHeight, clientHeight] = await nav.evaluate((el) => [el.scrollHeight, el.clientHeight]);
  expect.soft(scrollHeight, 'the menu does not scroll').toBeLessThanOrEqual(clientHeight + 1);
});

// #984: one list of sections at a time. The page (the <main> landmark) has no button named as a section; what
// scrolls in it, from the open section outwards, does not scroll sideways
Then(/^Settings offers its sections only in the (sidebar|compact select), with "([^"]*)" open and nothing cut sideways$/, async ({ e2e }, where, name) => {
  const page = e2e.window;
  const select = settingsSelect(page);
  if (where === 'sidebar') {
    await expect(settingsMenu(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
    await expect(select).toBeHidden();
    for (const section of GROUPS.flatMap((g) => g.options)) await expect.soft(settingsSection(page, section), `"${section}" in the sidebar`).toBeVisible();
  } else {
    await expect(select).toBeVisible({ timeout: LOAD_TIMEOUT });
    await expect(page.getByTestId('sidebar-menu')).toBeHidden();
    await expect(select).toHaveAccessibleName('Settings sections');
    const groups = await select.locator('optgroup').evaluateAll((els) => els.map((g) => ({ label: g.label, options: [...g.querySelectorAll('option')].map((o) => o.textContent.trim()) })));
    expect(groups).toEqual(GROUPS);
  }
  await expectSettingsSection(page, name);
  const main = page.getByRole('main').filter({ visible: true }).first();
  for (const section of GROUPS.flatMap((g) => g.options)) {
    await expect.soft(main.getByRole('button', { name: section, exact: true }), `no "${section}" menu item in the page`).toHaveCount(0);
  }
  const sideways = await page.getByTestId('settings-saved-note').filter({ visible: true }).evaluate((note) => {
    const out = [];
    for (let el = note.parentElement; el; el = el.parentElement) {
      if (getComputedStyle(el).overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 1) out.push(`${el.tagName.toLowerCase()}.${el.className}: ${el.scrollWidth} > ${el.clientWidth}`);
    }
    return out;
  });
  expect(sideways, 'what is wider than its box').toEqual([]);
});

// a query in the "Search settings" field, then Enter: the best match's section opens
When('I search Settings for {string}', async ({ e2e }, query) => {
  const box = search(e2e.window);
  await expect(box).toBeVisible({ timeout: LOAD_TIMEOUT });
  await box.fill(query);
  await box.press('Enter');
});

// #984: typing lists the sections holding a match; it opens none of them. "" for none: no list is shown, and the
// empty state (#412) says so for a name no setting has, not for an empty field
Then('the Settings search for {string} lists the sections {string}', async ({ e2e }, query, names) => {
  const page = e2e.window;
  await search(page).fill(query);
  const expected = listOf(names);
  await expect(page.getByTestId('settings-search-empty')).toBeVisible({ visible: !!query && !expected.length, timeout: LOAD_TIMEOUT });
  await expect(results(page)).toHaveCount(expected.length, { timeout: LOAD_TIMEOUT });
  for (const name of expected) await expect(results(page).and(page.getByRole('button', { name, exact: true })), `the result "${name}"`).toHaveCount(1);
  if (!expected.length) await expect(page.getByTestId('settings-search-results')).toBeHidden();
});

// #984: from the field, Tab reaches the result and Enter opens it
When('I open {string} from the Settings search results by keyboard', async ({ e2e }, name) => {
  const page = e2e.window;
  const result = results(page).and(page.getByRole('button', { name, exact: true }));
  await expect(result).toBeVisible({ timeout: LOAD_TIMEOUT });
  await search(page).focus();
  for (let i = await results(page).count(); i > 0; i--) {
    await page.keyboard.press('Tab');
    if (await result.evaluate((el) => el === document.activeElement)) break;
  }
  await expect(result, `Tab reaches the result "${name}"`).toBeFocused();
  await page.keyboard.press('Enter');
});

// the section is the current one in the sidebar (or the compact select's choice), its title shows, and its header
// (its title, then what it is for) says its changes save on their own
Then('the {string} settings section is open and says changes are saved automatically', async ({ e2e }, name) => {
  const page = e2e.window;
  await expectSettingsSection(page, name);
  await expect(page.getByRole('heading', { name, exact: true }).filter({ visible: true })).toBeVisible();
  await expect(page.getByTestId('settings-saved-note').filter({ visible: true })).toHaveText(/saved automatically/i);
});

// a setting's control, named by the setting (its aria-label), whole in the window
Then('the {string} setting is in view', async ({ e2e }, name) => {
  const control = e2e.window.getByLabel(name, { exact: true }).filter({ visible: true });
  await expect(control).toBeInViewport({ timeout: LOAD_TIMEOUT });
});
