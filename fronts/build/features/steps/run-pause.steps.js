// Stage pause and live simulated runs used by the navigation and run-screen scenarios.
const { expect } = require('@playwright/test');
const { Given, When, Then } = require('../../../../features/steps/fixtures');
const { runScreenStatus, runScreenId, runTab, openRunSessions, closeRunSessions } = require('../../../../features/support/run-screen');

const SLOW_TURNS = 10;
// a slow simulated turn ends in at most ~35 s; the next step starts right after it
const TURN_TIMEOUT = 120000;
const LOAD_TIMEOUT = 30000;

const workingCard = (page) => page.locator('[data-testid="run-session-card"]:not([data-id="orchestrator"])').filter({ visible: true })
  .filter({ has: page.locator('[data-status="active"], [data-status="retrying"]') });
const stage = (page, n) => page.getByTestId('roadmap-stage').filter({ hasText: new RegExp(`\\bStage ${n}\\b`) }).first();
const roadmapItem = (page, title) => page.getByTestId('roadmap-item').filter({ hasText: title }).first();

Given('the app is open with slow simulated turns', async ({ e2e }) => {
  await e2e.open({ mockDelayScale: SLOW_TURNS });
});

// an agent (not the orchestrator) is in the middle of its turn; remembers it and the running step
When("an agent's turn of the run is under way", async ({ e2e }) => {
  const page = e2e.window;
  await expect(runScreenStatus(page)).toHaveAttribute('data-status', 'running', { timeout: LOAD_TIMEOUT });
  // Check the default before navigating, so a wrong initial tab cannot be hidden by our return.
  await expect(runTab(page, 'Overview')).toHaveAttribute('aria-selected', 'true');
  await openRunSessions(page);
  const card = workingCard(page).first();
  await expect(card).toBeVisible({ timeout: TURN_TIMEOUT });
  e2e.workingAgent = await card.getAttribute('data-agent');
  await closeRunSessions(page);
  await runTab(page, 'Overview').click();
  e2e.runId = (await runScreenId(page).innerText()).trim();
});

// Navigation still needs an existing paused run. The UI no longer offers a deferred pause.
When('the simulated run is paused through the engine', async ({ e2e }) => {
  const id = (await runScreenId(e2e.window).innerText()).trim();
  expect(id).not.toBe('');
  await e2e.window.evaluate((runId) => window.api.pauseRun(runId), id);
});

Then('the run\'s status is {string} with the id {string}', async ({ e2e }, label, id) => {
  const status = runScreenStatus(e2e.window);
  await expect(status).toHaveAttribute('data-status', id, { timeout: TURN_TIMEOUT });
  if (id === 'paused') await expect(status).toHaveText(new RegExp('^' + label + ' · .+ → .+$'));
  else await expect(status).toHaveText(label);
});

// ---- the roadmap's stage menu ---------------------------------------------------------------------

Then('the stage actions menu entry {string} pauses the stage', async ({ e2e }, name) => {
  const entry = e2e.window.getByRole('menu').filter({ visible: true }).first().getByRole('menuitem', { name, exact: true });
  await expect(entry).toBeVisible();
  await expect(entry).toHaveAttribute('data-testid', 'roadmap-stage-pause');
});

// the demo stage's runs are seeded (no live turn to wait for): the stage ends paused
Then('stage {int} is shown as paused, not failed', async ({ e2e }, n) => {
  const s = stage(e2e.window, n);
  const line = s.getByTestId('roadmap-stage-pause-state');
  await expect(line).toHaveAttribute('data-state', 'paused', { timeout: TURN_TIMEOUT });
  await expect(line).toContainText(/^Paused/);
  await expect(line).not.toContainText(/fail/i);
});

Then('the roadmap item {string} offers neither Retry nor Skip', async ({ e2e }, title) => {
  const item = roadmapItem(e2e.window, title);
  await expect(item).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(item.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
  await expect(item.getByRole('button', { name: 'Skip', exact: true })).toHaveCount(0);
});

Then('the roadmap item {string} is not shown as failed', async ({ e2e }, title) => {
  const item = roadmapItem(e2e.window, title);
  await expect(item).not.toHaveAttribute('data-status', 'failed');
  await expect(item.getByTestId('status-label').first()).not.toHaveAttribute('data-status', 'failed');
});
