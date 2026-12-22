// Steps of features/139-reports-result-modal.feature (#139): a report's result (the Reports tab of a
// project's page, fronts/analyser/views/project/project-seeds.js) opens in a full-screen modal instead of
// under the cards. Opening the project, the Reports tab, Run, Open result and the sandboxed frame reuse
// fronts/build's projects.steps.js and fronts/analyser's seeds.steps.js; "I press Escape" is
// fronts/plan's inbox.steps.js. Locators are roles and data-testid only (skills/ui-conventions).
//
// What the renderer exposes (the contract for these steps):
// - data-testid="seed-result-modal": the full-window backdrop of the modal, one at a time; inside it the
//   element role="dialog" aria-modal="true" whose aria-labelledby points at the report's name (so the
//   dialog's accessible name is the report's name); its head shows the name, the run's date and a Close
//   button data-testid="seed-result-close";
// - data-testid="seed-frame": the sandboxed iframe (sandbox="") of the result, inside the dialog;
// - Close, Esc and a click on the backdrop close it; the focus goes back to the button that opened it
//   ("seed-open-<id>", or the History entry's "Open" inside "seed-history-list-<id>"); the Reports tab
//   under it is unchanged (an open History list, opened by "seed-history-<id>", stays open).

const { expect } = require('@playwright/test');
const { When, Then } = require('./fixtures');
const { expectProjectScreen, projectPage } = require('../support/project-page');

const LOAD_TIMEOUT = 30000;
const visible = (locator) => locator.filter({ visible: true });
const section = (page) => visible(projectPage(page).getByTestId('seeds-section')).first();
const card = (page, id) => section(page).getByTestId(`seed-${id}`);
const backdrop = (page) => page.getByTestId('seed-result-modal');
// the dialog: the backdrop itself when it carries the role, else the dialog inside it
const dialog = (page) => visible(backdrop(page).getByRole('dialog').or(backdrop(page).and(page.getByRole('dialog')))).first();
const historyList = (page, id) => card(page, id).getByTestId(`seed-history-list-${id}`);
const firstHistoryOpen = (page, id) => historyList(page, id).getByRole('button', { name: 'Open', exact: true }).first();

Then('the result of {string} opens in a full-screen dialog over the Reports tab', async ({ e2e }, name) => {
  const page = e2e.window;
  await expect(visible(backdrop(page))).toHaveCount(1, { timeout: LOAD_TIMEOUT });
  const box = dialog(page);
  await expect(box).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(box).toHaveAttribute('aria-modal', 'true');
  await expect(box, 'the dialog is named after the report').toHaveAccessibleName(name, { timeout: LOAD_TIMEOUT });
  await expect(page.getByRole('dialog', { name, exact: true }), 'one result dialog').toHaveCount(1);
  // full screen: the backdrop covers the window
  const viewport = page.viewportSize() || await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
  const area = await visible(backdrop(page)).first().boundingBox();
  expect(area.width, 'as wide as the window').toBeGreaterThanOrEqual(viewport.width - 2);
  expect(area.height, 'as tall as the window').toBeGreaterThanOrEqual(viewport.height - 2);
  // the Reports tab is still there under it
  await expectProjectScreen(page, 'Reports', { timeout: LOAD_TIMEOUT });
  expect(await projectPage(page).getByTestId('seeds-section').count(), 'the Reports tab stays under the dialog').toBeGreaterThan(0);
});

Then("the result dialog shows the report's date and a Close button", async ({ e2e }) => {
  const box = dialog(e2e.window);
  await expect(box).toBeVisible({ timeout: LOAD_TIMEOUT });
  // the run's date as the app's locale writes it (en-US: 11/28/2026, 9:04:30 PM)
  await expect(box, "the run's date").toContainText(/\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}/, { timeout: LOAD_TIMEOUT });
  const close = box.getByTestId('seed-result-close');
  await expect(close).toBeVisible();
  await expect(close).toHaveAccessibleName(/close/i);
});

Then('the result dialog holds the result in its sandboxed frame, not under the report cards', async ({ e2e }) => {
  const page = e2e.window;
  const frame = dialog(page).getByTestId('seed-frame');
  await expect(frame).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(frame).toHaveAttribute('sandbox', '');
  // the dialog's frame is the only one: no result left under the cards
  await expect(page.getByTestId('seed-frame'), 'the only result frame is the dialog\'s').toHaveCount(1);
});

Then('no result dialog is open', async ({ e2e }) => {
  await expect(visible(backdrop(e2e.window))).toHaveCount(0, { timeout: LOAD_TIMEOUT });
  await expect(visible(e2e.window.getByRole('dialog'))).toHaveCount(0);
});

Then('the focus is back on {string} of the report {string}', async ({ e2e }, label, id) => {
  const button = card(e2e.window, id).getByTestId(`seed-open-${id}`);
  await expect(button).toHaveText(label);
  await expect(button).toBeFocused({ timeout: LOAD_TIMEOUT });
});

When('I open the History of the report {string}', async ({ e2e }, id) => {
  const button = card(e2e.window, id).getByTestId(`seed-history-${id}`);
  await expect(button).toBeVisible({ timeout: LOAD_TIMEOUT });
  await button.click();
  await expect(historyList(e2e.window, id)).toBeVisible({ timeout: LOAD_TIMEOUT });
});

When('I open the first run in the History of the report {string}', async ({ e2e }, id) => {
  const open = firstHistoryOpen(e2e.window, id);
  await expect(open).toBeVisible({ timeout: LOAD_TIMEOUT });
  await open.click();
});

When('I close the result dialog', async ({ e2e }) => {
  const close = dialog(e2e.window).getByTestId('seed-result-close');
  await expect(close).toBeVisible({ timeout: LOAD_TIMEOUT });
  await close.click();
});

Then('the History of the report {string} is still open', async ({ e2e }, id) => {
  await expect(historyList(e2e.window, id)).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(firstHistoryOpen(e2e.window, id)).toBeVisible();
  await expect(card(e2e.window, id).getByTestId(`seed-history-${id}`)).toHaveAttribute('aria-expanded', 'true');
});

Then("the focus is back on the first run's Open in the History of the report {string}", async ({ e2e }, id) => {
  await expect(firstHistoryOpen(e2e.window, id)).toBeFocused({ timeout: LOAD_TIMEOUT });
});
