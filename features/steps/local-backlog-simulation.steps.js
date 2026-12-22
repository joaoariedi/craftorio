// Steps of features/38-local-backlog-simulation.feature (#38): in simulation, a project with no repository gets its
// first issue in its local backlog, marked as simulated: from the Product Owner's Create / Create + roadmap and from a
// simulated issue run's review (Create, Create and plan); the Backlog and the roadmap card mark it; one action removes
// the simulated issues.
// Reused: the wizard and the Next steps card (onboarding.steps.js), the Product Owner's drawer and the Backlog's buttons
// (fronts/build backlog.steps.js), the seeded project with no repository and the issue run's start
// (local-backlog.steps.js), "stage {int} of the roadmap has started" (fronts/build backlog-plan-roadmap.steps.js),
// "the run ends successfully" (fronts/build pr-monitor.steps.js).
//
// What the screens expose (the renderer's contract for these steps):
// - the Product Owner's drawer (aside "Product Owner"): the draft's buttons by their label ("Create + roadmap", exists);
//   after a simulated filing on a project with no repository, the answer "Filed L-n in the local backlog: …"
//   (po.filed_local, exists) instead of "Preview (simulated): nothing was filed…";
// - data-testid="backlog-issue" (exists): a row of the local backlog; inside it data-testid="backlog-simulated-badge"
//   (NEW) on a simulated issue only;
// - data-testid="backlog-clear-simulated" (NEW): the Backlog's button removing every simulated issue in one action
//   (a confirm dialog data-testid="confirm-modal" may ask first);
// - data-testid="roadmap-stage" / "roadmap-item" (exist); inside a roadmap item data-testid="roadmap-card-simulated"
//   (NEW) on the card of a simulated issue;
// - the roadmap bar data-testid="roadmap-bar", its ⋮ menu button "roadmap-menu-button" and menu "roadmap-menu" with the
//   menuitemcheckbox "Simulated" (exist, #750); the stage's ⋮ button "Stage actions" and its menuitem "Run this stage"
//   (exist, #282);
// - the gate card data-testid="run-gate" / "run-chat-gate" and its radio choices: the issue
//   workflow's review offers "Create the issue" and "Create and plan <workflow> (Roadmap)".

const { expect } = require('@playwright/test');
const { When, Then } = require('./fixtures');

const LOAD_TIMEOUT = 30000;
// a simulated run reaches a gate in well under a minute (run.steps.js GATE_TIMEOUT)
const GATE_TIMEOUT = 120000;

const poDrawer = (page) => page.getByRole('complementary', { name: 'Product Owner', exact: true });
const rows = (page) => page.getByTestId('backlog-issue').filter({ visible: true });
const simulatedRows = (page) => rows(page).filter({ has: page.getByTestId('backlog-simulated-badge') });
const visibleGates = (page) => page.getByTestId('run-gate').or(page.getByTestId('run-chat-gate')).filter({ visible: true });
const gateChoice = (page, re) => visibleGates(page).first().getByRole('radio', { name: re });
const confirmModal = (page) => page.getByTestId('confirm-modal');

// a confirm dialog that may follow an action: accepted (its button other than Cancel) when it shows
async function acceptConfirmIfAsked(page) {
  const dialog = confirmModal(page);
  const shown = await dialog.waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false);
  if (!shown) return;
  await dialog.getByRole('button').filter({ hasNotText: /^\s*Cancel\s*$/ }).last().click();
  await expect(dialog).toBeHidden({ timeout: LOAD_TIMEOUT });
}

// ---- the Product Owner ---------------------------------------------------------------------------------

When('I click {string} on the Product Owner\'s draft', async ({ e2e }, label) => {
  const button = poDrawer(e2e.window).getByRole('button', { name: label, exact: true }).last();
  await expect(button).toBeEnabled({ timeout: LOAD_TIMEOUT });
  await button.click();
});

Then('the Product Owner says the issue was filed in the local backlog', async ({ e2e }) => {
  const drawer = poDrawer(e2e.window);
  await expect(drawer).toContainText(/Filed \S+ in the local backlog/, { timeout: LOAD_TIMEOUT });
  await expect(drawer).not.toContainText('nothing was filed');
});

// ---- the Backlog ---------------------------------------------------------------------------------------

Then('the local backlog lists {int} issue(s), marked as simulated', async ({ e2e }, n) => {
  const page = e2e.window;
  await expect(rows(page)).toHaveCount(n, { timeout: LOAD_TIMEOUT });
  await expect(simulatedRows(page)).toHaveCount(n);
  await expect(simulatedRows(page).first().getByTestId('backlog-simulated-badge')).toBeVisible();
});

Then('the local backlog lists {int} simulated issue(s)', async ({ e2e }, n) => {
  const page = e2e.window;
  await expect(simulatedRows(page)).toHaveCount(n, { timeout: LOAD_TIMEOUT });
  await expect(simulatedRows(page).first().getByTestId('backlog-simulated-badge')).toBeVisible();
});

Then('the local backlog lists no simulated issue', async ({ e2e }) => {
  const page = e2e.window;
  await expect(rows(page).first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(simulatedRows(page)).toHaveCount(0, { timeout: LOAD_TIMEOUT });
  await expect(page.getByTestId('backlog-simulated-badge').filter({ visible: true })).toHaveCount(0);
});

Then('the local backlog\'s issue {string} is not marked as simulated', async ({ e2e }, title) => {
  const row = rows(e2e.window).filter({ hasText: title }).first();
  await expect(row).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(row.getByTestId('backlog-simulated-badge')).toHaveCount(0);
});

When('I remove the simulated issues from the Backlog', async ({ e2e }) => {
  const page = e2e.window;
  const button = page.getByTestId('backlog-clear-simulated').filter({ visible: true }).first();
  await expect(button).toBeEnabled({ timeout: LOAD_TIMEOUT });
  await button.click();
  await acceptConfirmIfAsked(page);
});

// ---- the Roadmap ---------------------------------------------------------------------------------------

Then('the roadmap has one stage, whose one item is marked as simulated', async ({ e2e }) => {
  const page = e2e.window;
  const stages = page.getByTestId('roadmap-stage');
  await expect(stages).toHaveCount(1, { timeout: LOAD_TIMEOUT });
  const items = stages.first().getByTestId('roadmap-item');
  await expect(items).toHaveCount(1);
  await expect(items.first().getByTestId('roadmap-card-simulated')).toBeVisible();
});

// Simulated ticked in the roadmap bar's ⋮ menu (#750), then the stage's ⋮ menu › Run this stage (#282)
When('I run stage {int} of the roadmap as a simulation', async ({ e2e }, n) => {
  const page = e2e.window;
  const menu = page.getByTestId('roadmap-menu');
  if (!await menu.isVisible()) await page.getByTestId('roadmap-bar').getByTestId('roadmap-menu-button').click();
  const entry = menu.getByRole('menuitemcheckbox', { name: 'Simulated', exact: true });
  await expect(entry).toBeVisible({ timeout: LOAD_TIMEOUT });
  if ((await entry.getAttribute('aria-checked')) !== 'true') await entry.click();
  await expect(entry).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  const stage = page.getByTestId('roadmap-stage').filter({ hasText: new RegExp(`\\bStage ${n}\\b`) }).first();
  const button = stage.getByRole('button', { name: 'Stage actions', exact: true });
  await button.scrollIntoViewIfNeeded();
  await button.click();
  await page.getByRole('menu').filter({ visible: true }).first().getByRole('menuitem', { name: 'Run this stage', exact: true }).click();
  await acceptConfirmIfAsked(page);
});

// ---- the issue run's review ----------------------------------------------------------------------------

Then('the issue run waits for my review of its draft', async ({ e2e }) => {
  await expect(gateChoice(e2e.window, /^\s*Create the issue\b/)).toBeVisible({ timeout: GATE_TIMEOUT });
});

When('I choose to create the issue at the review', async ({ e2e }) => {
  const choice = gateChoice(e2e.window, /^\s*Create the issue\b/);
  await expect(choice).toBeEnabled({ timeout: LOAD_TIMEOUT });
  await choice.click();
  await visibleGates(e2e.window).first().getByTestId('gate-confirm').click();
});

// "Create and plan <workflow> (Roadmap)": the workflow is the run's assign_workflow. The review recommends
// "Create the issue" (#438: the gate shape's recommendation), so this choice asks once
// ("The workflow recommends Create the issue: … Create and plan … anyway?", gate_panel.workflow_recommends_reason)
When('I choose to create and plan the issue at the review', async ({ e2e }) => {
  const choice = gateChoice(e2e.window, /^\s*Create and plan\b/);
  await expect(choice).toBeEnabled({ timeout: LOAD_TIMEOUT });
  await choice.click();
  await visibleGates(e2e.window).first().getByTestId('gate-confirm').click();
  // A late run title must not reset the radio to the recommended plain Create.
  const dialog = confirmModal(e2e.window);
  await expect(dialog).toBeVisible({ timeout: LOAD_TIMEOUT });
  await dialog.getByRole('button', { name: /^Create and plan\b/ }).click();
  await expect(dialog).toBeHidden({ timeout: LOAD_TIMEOUT });
});
