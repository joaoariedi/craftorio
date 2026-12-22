// Run details show the notice, title and actions, progress and tabs. Activity includes the conversation.
// 3D opens an overlay over the active tab.
const { expect } = require('@playwright/test');
const { When, Then } = require('../../../../features/steps/fixtures');
const { LOAD_TIMEOUT, escapeRe, runScreenStatus, runTabRow, runTabs, runTab, openRunSessions } = require('../../../../features/support/run-screen');

const ROW_TOLERANCE = 2;
const overlay = (page) => page.getByTestId('run3d');
// the row's buttons, by name (the "+ When it finishes…" link-button too); a glyph may lead the name ("◆ Watch")
const rowButton = (page, name) => runTabRow(page).getByRole('button', { name: new RegExp(`(^|\\s)${escapeRe(name)}`) }).filter({ visible: true }).first();

async function expectHeaderOrder(page) {
  const tabs = runTabs(page);
  const row = runTabRow(page);
  const progress = page.getByTestId('run-progress-row');
  const title = row.getByTestId('run-screen-title');
  const gate = page.getByTestId('run-gate').filter({ visible: true }).first();
  const notice = await gate.count() ? gate : runScreenStatus(page);
  const overview = await runTab(page, 'Overview').getAttribute('aria-selected') === 'true';
  const host = overview ? page.getByTestId('run-overview') : row;
  await expect(host.getByTestId('run-progress-row')).toBeVisible({ timeout: LOAD_TIMEOUT });
  const pairs = [[notice, title], [title, tabs]];
  if (overview) pairs.push([tabs, progress]);
  for (const [above, below] of pairs) {
    await expect(above).toBeVisible({ timeout: LOAD_TIMEOUT });
    await expect(below).toBeVisible({ timeout: LOAD_TIMEOUT });
    const box = await above.boundingBox();
    expect(box.y + box.height).toBeLessThanOrEqual((await below.boundingBox()).y + ROW_TOLERANCE);
  }
}

Then('the {string} tab of the run is selected', async ({ e2e }, name) => {
  const page = e2e.window;
  await expect(runTab(page, name)).toHaveAttribute('aria-selected', 'true', { timeout: LOAD_TIMEOUT });
  if (name === 'Activity') await expect(page.getByTestId('run-activity')).toBeVisible({ timeout: LOAD_TIMEOUT });
  if (name === 'Overview') {
    const overview = page.getByTestId('run-overview');
    await expect(overview).toBeVisible({ timeout: LOAD_TIMEOUT });
    await expect(overview.getByTestId('run-overview-timeline')).toBeVisible({ timeout: LOAD_TIMEOUT });
  }
  for (const tab of await runTabs(page).getByRole('tab').all()) {
    const text = (await tab.innerText()).trim();
    if (!text.startsWith(name)) await expect(tab, `the "${text}" tab`).not.toHaveAttribute('aria-selected', 'true');
  }
});

When(/^I open the run's "([^"]+)" (tab|list|dialog)$/, async ({ e2e }, name, kind) => {
  const page = e2e.window;
  if (kind === 'dialog') {
    expect(name).toBe('Sessions');
    return openRunSessions(page);
  }
  if (kind === 'list') {
    expect(name).toBe('Steps');
    await runTab(page, 'Overview').click();
    const steps = page.getByTestId('run-steps');
    await expect(steps).toBeHidden();
    await page.getByTestId('run-overview-steps').click({ timeout: LOAD_TIMEOUT });
    await expect(steps).toBeVisible();
    return;
  }
  const tab = name === 'Deliveries and comparison' ? runTabs(page).getByTestId('run-tab-artifacts') : runTab(page, name);
  await tab.click();
  await expect(runTab(page, name)).toHaveAttribute('aria-selected', 'true', { timeout: LOAD_TIMEOUT });
});

Then('the run\'s header offers {string}', async ({ e2e }, name) => {
  await expect(rowButton(e2e.window, name)).toBeVisible({ timeout: LOAD_TIMEOUT });
});

Then("the run's actions menu offers {string} and {string}", async ({ e2e }, a, b) => {
  const page = e2e.window;
  const more = runTabRow(page).getByTestId('run-actions-more');
  await more.click();
  const menu = page.getByTestId('run-actions-menu');
  await expect(menu.getByRole('menuitem', { name: /Ask the supervisor/ })).toHaveCount(0);
  for (const name of [a, b]) {
    const item = menu.getByRole('menuitem', { name: new RegExp(escapeRe(name) + '$') });
    await expect(item).toBeVisible();
    await expect(item).toBeEnabled();
  }
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
});

Then('the Run screen shows no {string} banner', async ({ e2e }, title) => {
  const page = e2e.window;
  await expect(runTabRow(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(page.getByTestId('run-chain-banner').filter({ visible: true })).toHaveCount(0);
  await expect(page.getByText(title, { exact: true }).filter({ visible: true })).toHaveCount(0);
});

// ---- #407: one tab row, the breadcrumb, the Events table ----------------------------------------------
// The Run screen holds one tablist ("Run view"), its tabs in the order given (" · " between them), each
// tab's aria-controls naming an element with role=tabpanel; Details' old side tablist ("Run details") is
// gone. The breadcrumb is data-testid="run-breadcrumb" in the Run header, its "Runs" item a link or a
// button. The Events table is data-testid="run-events" with its type chips (buttons, a count may follow
// the name), a search box, data-testid="run-events-count" ("showing N of M") and its rows
// data-testid="run-event", each with a "View JSON" button.

const breadcrumb = (page) => page.getByTestId('run-breadcrumb').filter({ visible: true }).first();
const listOf = (text) => text.split('·').map((s) => s.trim()).filter(Boolean);

Then('the Run screen has one tab row {string}, each tab controlling its panel', async ({ e2e }, tabs) => {
  const page = e2e.window;
  await expect(runTabRow(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(runTabRow(page).getByRole('tablist').filter({ visible: true })).toHaveCount(1);
  await expect(page.getByRole('tablist', { name: 'Run details', exact: true }).filter({ visible: true })).toHaveCount(0);
  const expected = listOf(tabs);
  const row = runTabs(page).getByRole('tab');
  await expect(row).toHaveCount(expected.length);
  for (const [i, tab] of (await row.all()).entries()) {
    const count = expected[i] === 'Deliveries and comparison' ? '(?:\\s+\\d+)?' : '';
    await expect(tab).toHaveAccessibleName(new RegExp(`^${escapeRe(expected[i])}${count}$`));
    const text = (await tab.innerText()).trim();
    const controls = await tab.getAttribute('aria-controls');
    expect(controls, `the "${text}" tab names its panel`).toBeTruthy();
    await expect(page.locator(`[id="${controls}"]`), `the "${text}" tab's panel`).toHaveAttribute('role', 'tabpanel');
  }
  await expectHeaderOrder(page);
});

Then('the run\'s breadcrumb starts with {string}', async ({ e2e }, start) => {
  await expect(breadcrumb(e2e.window)).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(breadcrumb(e2e.window)).toHaveText(new RegExp(`^\\s*${escapeRe(start).replace(/\s+/g, '\\s*')}`));
});

When('I open {string} from the run\'s breadcrumb', async ({ e2e }, name) => {
  const crumbs = breadcrumb(e2e.window);
  await expect(crumbs).toBeVisible({ timeout: LOAD_TIMEOUT });
  await crumbs.getByRole('link', { name, exact: true }).or(crumbs.getByRole('button', { name, exact: true })).first().click();
});

When('I expand {string} in Diagnostics', async ({ e2e }, label) => {
  const panel = e2e.window.getByRole('tabpanel', { name: 'Diagnostics', exact: true });
  const events = panel.getByTestId('run-events');
  await expect(events).toBeHidden();
  await panel.getByText(label, { exact: true }).click();
  await expect(events).toBeVisible({ timeout: LOAD_TIMEOUT });
});

Then('the run\'s events table offers the type chips {string}, a search and how many events it shows, each row with View JSON', async ({ e2e }, chips) => {
  const page = e2e.window;
  const events = page.getByTestId('run-events').filter({ visible: true }).first();
  await expect(events).toBeVisible({ timeout: LOAD_TIMEOUT });
  for (const chip of listOf(chips)) {
    await expect(events.getByRole('button', { name: new RegExp(`^${escapeRe(chip)}\\b`) }).first(), `the "${chip}" chip`).toBeVisible();
  }
  await expect(events.getByRole('searchbox').or(events.getByRole('textbox')).first()).toBeVisible();
  await expect(events.getByTestId('run-events-count')).toHaveText(/showing\s+\d+\s+of\s+\d+/i, { timeout: LOAD_TIMEOUT });
  const rows = events.getByTestId('run-event');
  await expect(rows.first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  for (const row of await rows.all()) await expect(row.getByRole('button', { name: 'View JSON', exact: true })).toBeVisible();
});

// ---- technical events in Diagnostics (#472) ----------------------------------------------------------------------------

Then('the run\'s events name the commands it runs from the repository, including {string}', async ({ e2e }, command) => {
  const events = e2e.window.getByTestId('run-events').filter({ visible: true }).first();
  await expect(events).toBeVisible({ timeout: LOAD_TIMEOUT });
  const line = events.getByTestId('run-event').filter({ hasText: /repositor/i }).filter({ hasText: command }).first();
  await expect(line).toBeVisible({ timeout: LOAD_TIMEOUT });
});

// ---- the 3D tab -------------------------------------------------------------------------------------

// opens the 3D view when the tab is enabled; a disabled 3D tab (no WebGL or no 3D bundle) says why
When('I open the run\'s 3D tab, or it says why it is unavailable', async ({ e2e }) => {
  const page = e2e.window;
  const tab = runTabs(page).getByTestId('run-3d');
  await expect(tab).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(tab).toHaveAttribute('role', 'tab');
  if (await tab.isDisabled()) {
    const reason = `${(await tab.getAttribute('title')) || ''} ${(await tab.getAttribute('aria-description')) || ''}`.trim();
    expect(reason, 'the disabled 3D tab says why').not.toBe('');
    e2e.run3dOpened = false;
    return;
  }
  await tab.click();
  await expect(overlay(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
  e2e.run3dOpened = true;
});

When('I close the run\'s 3D view if it opened', async ({ e2e }) => {
  const page = e2e.window;
  if (!e2e.run3dOpened) return;
  await overlay(page).getByTestId('run3d-close').click();
  await expect(overlay(page)).toHaveCount(0, { timeout: LOAD_TIMEOUT });
});

Then("the run header offers {string} before the actions menu", async ({ e2e }, stop) => {
  const row = runTabRow(e2e.window);
  await expect(row.getByTestId('run-pause')).toHaveCount(0);
  const buttons = [row.getByTestId('run-stop'), row.getByTestId('run-actions-more')];
  await expect(buttons[0]).toHaveAccessibleName(stop);
  await buttons[0].focus();
  for (const button of buttons.slice(1)) {
    await e2e.window.keyboard.press('Tab');
    await expect(button).toBeFocused();
  }
  const tabs = await runTabs(e2e.window).boundingBox();
  let last;
  for (const button of buttons) {
    await expect(button).toBeVisible({ timeout: LOAD_TIMEOUT });
    await expect(button).toBeEnabled();
    const box = await button.boundingBox();
    expect(box.y + box.height).toBeLessThanOrEqual(tabs.y);
    if (last) {
      expect(box.x).toBeGreaterThanOrEqual(last.x + last.width);
      expect(Math.abs(box.y - last.y)).toBeLessThanOrEqual(ROW_TOLERANCE);
    }
    last = box;
  }
});
