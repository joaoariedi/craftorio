// Steps of fronts/analyser/features/prioritize-product-owner-161.feature (#161): "Create issue and prioritize" on
// the Quality and Security tabs files the issue and puts it in "prioritized, waiting for the Product Owner"; the tab
// and the Roadmap count the waiting issues; "Plan with the Product Owner (n)" shows its estimate before the turn and
// the Product Owner's plan shows in its drawer to apply.
// Reuses architecture.steps.js (the seeded "billing-service", its report, backlog and roadmap), project-health.steps.js
// ("I click {string} on the Health finding {string}", "... shows the link to its issue instead of its buttons", "the
// roadmap of {string} does not plan the issue of {string}"), security.steps.js ("I run all the security tools", "I
// create and prioritize an issue for the finding {string}"), projects.steps.js ("I open the {string} project tab"),
// backlog.steps.js ("I open the Roadmap", "the Product Owner answers") and app.steps.js (sidebar, header).
// Locators are roles and data-testid only (skills/ui-conventions).
//
// What the screens expose (the renderer's contract for these steps; NEW for #161, the developer adds them):
// - on the Quality and Security tabs (inside the visible panel of data-testid="project-page"):
//   - data-testid="po-queue": the "prioritized, waiting for the Product Owner" box, its text saying "waiting for the
//     Product Owner", with data-testid="po-queue-count" (the number of waiting issues of that tab);
//   - data-testid="po-queue-plan": the button "Plan with the Product Owner (n)" (its accessible name starts so);
//   - data-testid="po-queue-plan-estimate": in or next to that button, the turn's estimate ("≈ 12k tokens",
//     "≈ US$ 0.05") or "no estimate yet", shown before the click;
// - a Quality finding filed this way: its row (data-testid="architecture-finding", exists) says "waiting for the
//   Product Owner" (e.g. in its architecture-finding-stage badge) instead of "#n · stage n";
// - on the Roadmap: data-testid="roadmap-po-queue" (its text saying "waiting for the Product Owner") holding
//   data-testid="po-queue-count";
// - in the Product Owner's drawer (aside "Product Owner"), the plan as #160's proposal: po-reorganize (exists),
//   po-reorganize-after, po-reorganize-stage, po-reorganize-item, po-reorganize-apply ("Apply"), and NEW
//   data-testid="po-reorganize-item-workflow" in each item: its workflow's display title ("Refactor", "Security").

// - "prioritizing uses the quick rule": Settings › prioritizeMode 'quick' written into the scratch workspace's
//   settings.json (read by the service on every Create issue and prioritize), for the earlier scenarios (#132, #137,
//   #158, #159, #207, #435, #730) that expect the issue placed on the roadmap right away.

const fs = require('fs');
const path = require('path');
const { expect } = require('@playwright/test');
const { Given, When, Then } = require('../../../../features/steps/fixtures');
const { expectProjectScreen, projectPage } = require('../../../../features/support/project-page');

Given('prioritizing uses the quick rule', async ({ e2e }) => {
  const file = path.join(e2e.scratch, 'workspace', 'settings.json');
  const settings = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  fs.writeFileSync(file, JSON.stringify({ ...settings, prioritizeMode: 'quick' }, null, 2));
});

const LOAD_TIMEOUT = 30000;
const WAITING = /waiting for the Product Owner/i;
const ESTIMATE = /≈\s*(US\$\s*\d|[\d.,]+\s*[kKMB]?\s*tokens)|no estimate yet/i;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const visible = (locator) => locator.filter({ visible: true });
const queue = (page) => visible(projectPage(page).getByTestId('po-queue')).first();
const planButton = (page) => visible(projectPage(page).getByTestId('po-queue-plan')).first();
const poDrawer = (page) => page.getByRole('complementary', { name: 'Product Owner', exact: true });

Then('the Health finding {string} says it is waiting for the Product Owner', async ({ e2e }, title) => {
  const row = visible(projectPage(e2e.window).locator('#project-panel-health')).first()
    .getByTestId('architecture-finding').filter({ hasText: title }).first();
  await expect(row).toContainText(WAITING, { timeout: LOAD_TIMEOUT });
  await expect(row.getByTestId('architecture-finding-stage')).not.toHaveText(/(stage|etapa)\s+\d+/i);
});

Then('the {string} project tab shows {int} issue(s) waiting for the Product Owner', async ({ e2e }, tab, n) => {
  await expectProjectScreen(e2e.window, tab);
  const box = queue(e2e.window);
  await expect(box).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(box).toContainText(WAITING);
  await expect(box.getByTestId('po-queue-count')).toHaveText(new RegExp(`(^|\\D)${n}(\\D|$)`), { timeout: LOAD_TIMEOUT });
});

Then('the {string} project tab offers {string}', async ({ e2e }, tab, label) => {
  await expectProjectScreen(e2e.window, tab);
  const button = planButton(e2e.window);
  await expect(button).toHaveRole('button', { timeout: LOAD_TIMEOUT });
  await expect(button).toHaveAccessibleName(new RegExp(`^\\s*${escapeRe(label)}`, 'i'), { timeout: LOAD_TIMEOUT });
  await expect(button).toBeEnabled();
});

// before any click: the estimate is shown in or next to the button, and no Product Owner answer exists yet
Then('planning with the Product Owner shows its cost estimate or says there is none yet, before the turn', async ({ e2e }) => {
  const estimate = visible(projectPage(e2e.window).getByTestId('po-queue-plan-estimate')).first();
  await expect(estimate).toHaveText(ESTIMATE, { timeout: LOAD_TIMEOUT });
  await expect(e2e.window.getByTestId('po-reorganize'), 'no plan before the turn').toHaveCount(0);
});

When('I click {string} on the {string} project tab', async ({ e2e }, label, tab) => {
  await expectProjectScreen(e2e.window, tab);
  const button = planButton(e2e.window);
  await expect(button).toHaveAccessibleName(new RegExp(`^\\s*${escapeRe(label)}`, 'i'), { timeout: LOAD_TIMEOUT });
  await button.click();
});

Then("the Product Owner's plan puts {string} in a roadmap stage on the workflow {string}, with {string}", async ({ e2e }, title, workflow, apply) => {
  const plan = poDrawer(e2e.window).getByTestId('po-reorganize').last();
  await expect(plan).toBeVisible({ timeout: LOAD_TIMEOUT });
  const item = plan.getByTestId('po-reorganize-after').getByTestId('po-reorganize-stage')
    .getByTestId('po-reorganize-item').filter({ hasText: title });
  await expect(item, `one planned item holding "${title}"`).toHaveCount(1);
  await expect(item.getByTestId('po-reorganize-item-workflow')).toHaveText(new RegExp(`^\\s*${escapeRe(workflow)}\\b`, 'i'));
  const button = plan.getByTestId('po-reorganize-apply');
  await expect(button).toBeEnabled();
  await expect(button).toHaveAccessibleName(apply);
});

Then('the Roadmap shows {int} issue(s) waiting for the Product Owner', async ({ e2e }, n) => {
  const box = visible(e2e.window.getByTestId('roadmap-po-queue')).first();
  await expect(box).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(box).toContainText(WAITING);
  await expect(box.getByTestId('po-queue-count')).toHaveText(new RegExp(`(^|\\D)${n}(\\D|$)`), { timeout: LOAD_TIMEOUT });
});
