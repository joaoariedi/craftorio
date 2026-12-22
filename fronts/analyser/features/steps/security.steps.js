// Steps of fronts/analyser/features/security.feature (#154): the Security tab of a project's page.
// Opening the project and its tabs are projects.steps.js's and project-health.steps.js's; the seeded git project
// is architecture.steps.js's. Locators are data-testid and roles only (skills/ui-conventions).
//
// What the tab exposes (fronts/analyser/views/project/project-security-view.js): data-testid="security-section";
// a tool as "security-tool-<id>" (a card before any run, a table row after) or "security-chip-<id>" (the closed
// line of tools), its status in "security-tool-status-<id>" and data-state; "security-run-all"; the tiles
// "security-tile-<severity>"; a finding as "security-finding" (data-state, data-severity) with its tools in
// "security-finding-tools", "security-create-issue", its issue in "security-finding-issue", "security-finding-more"
// (Details), "security-accept-risk", the form "security-risk-form" with "security-risk-save", and
// "security-finding-accepted"; the state filter's buttons carry data-psec-state. The open findings'
// count is on the sidebar's Security item, "nav-count-security" (#985). A machine without a tool: CRAFTORIO_E2E_CLI_MISSING=<cli> (simulation only).

const fs = require('fs');
const path = require('path');
const { expect } = require('@playwright/test');
const { Given, When, Then } = require('../../../../features/steps/fixtures');

const LOAD_TIMEOUT = 30000;
const RUN_TIMEOUT = 60000;
const visible = (locator) => locator.filter({ visible: true });
const projectPage = (page) => visible(page.getByTestId('project-page')).first();
const section = (page) => visible(projectPage(page).getByTestId('security-section')).first();
const findings = (page) => section(page).getByTestId('security-finding');
const finding = (page, target) => findings(page).filter({ hasText: target });
const tile = (page, severity) => section(page).getByTestId(`security-tile-${severity}`);

Given('the app is open on a machine without the security tool {string}', async ({ e2e }, cli) => {
  await e2e.open({ env: { CRAFTORIO_E2E_CLI_MISSING: cli } });
});

// the lock file is what suggests npm audit and OSV-Scanner
Given('the project {string} has a package-lock.json', async ({ e2e }, name) => {
  const folder = path.join(e2e.scratch, 'repos', name);
  fs.writeFileSync(path.join(folder, 'package.json'), JSON.stringify({ name, private: true }, null, 2));
  fs.writeFileSync(path.join(folder, 'package-lock.json'), JSON.stringify({ name, lockfileVersion: 3, packages: {} }, null, 2));
});

Then('the Security tab lists the tool {string} as {string}', async ({ e2e }, id, text) => {
  await expect(section(e2e.window)).toBeVisible({ timeout: LOAD_TIMEOUT });
  const tool = section(e2e.window).getByTestId(`security-tool-${id}`);
  await expect(tool).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(tool).toContainText(text);
});

When('I run all the security tools', async ({ e2e }) => {
  const button = section(e2e.window).getByTestId('security-run-all');
  await expect(button).toBeEnabled({ timeout: LOAD_TIMEOUT });
  await button.click();
  // the findings card comes with the run; Run all is back once it ended
  await expect(section(e2e.window).getByTestId('security-findings')).toBeVisible({ timeout: RUN_TIMEOUT });
  await expect(section(e2e.window).getByTestId('security-run-all')).toBeEnabled({ timeout: RUN_TIMEOUT });
});

Then('the Security tab shows {int} findings', async ({ e2e }, count) => {
  await expect(findings(e2e.window)).toHaveCount(count, { timeout: RUN_TIMEOUT });
});

Then('the Security tab counts {int} critical, {int} high, {int} medium and {int} low', async ({ e2e }, critical, high, medium, low) => {
  for (const [severity, n] of [['critical', critical], ['high', high], ['medium', medium], ['low', low]]) {
    await expect.soft(tile(e2e.window, severity), severity).toContainText(String(n));
  }
});

Then("the Security tab's count on its tab is {int}", async ({ e2e }, count) => {
  await expect(visible(e2e.window.getByTestId('sidebar-menu').getByTestId('nav-count-security'))).toHaveText(String(count), { timeout: LOAD_TIMEOUT });
});

Then('the finding {string} was found by {string}', async ({ e2e }, target, tools) => {
  await expect(finding(e2e.window, target).first().getByTestId('security-finding-tools')).toHaveText(tools);
});

Then('the finding {string} is fixed in {string}', async ({ e2e }, target, version) => {
  await expect(finding(e2e.window, target).first()).toContainText(`Fixed in ${version}`);
});

When('I create an issue for the finding {string}', async ({ e2e }, target) => {
  const button = finding(e2e.window, target).first().getByTestId('security-create-issue');
  await expect(button).toBeEnabled({ timeout: LOAD_TIMEOUT });
  await button.click();
});

When('I create and prioritize an issue for the finding {string}', async ({ e2e }, target) => {
  const button = finding(e2e.window, target).first().getByTestId('security-create-issue-prioritize');
  await expect(button).toBeEnabled({ timeout: LOAD_TIMEOUT });
  await button.click();
});

// #158: where the finding was filed (local issue, advisory, platform issue) and why, in "security-filed-where";
// regexes so the translation's wording may vary
Then('the finding {string} says it was filed as a local issue because the repository is public', async ({ e2e }, target) => {
  const where = finding(e2e.window, target).first().getByTestId('security-filed-where');
  await expect(where).toBeVisible({ timeout: RUN_TIMEOUT });
  await expect(where).toHaveText(/local issue/i);
  await expect(where).toHaveText(/public|visibility/i);
  await expect(where).not.toHaveText(/advisory/i);
});

Then('the finding {string} does not link to an issue on the platform', async ({ e2e }, target) => {
  const row = finding(e2e.window, target).first();
  await expect(row.getByTestId('security-finding-issue')).toBeVisible({ timeout: RUN_TIMEOUT });
  // a platform issue is a link to its URL; a local issue has none
  await expect(row.getByRole('link', { name: /^#\d+$/ })).toHaveCount(0);
});

Then('the finding {string} shows its issue on a roadmap stage', async ({ e2e }, target) => {
  const row = finding(e2e.window, target).first();
  await expect(row.getByTestId('security-finding-stage')).toHaveText(/roadmap stage/i, { timeout: RUN_TIMEOUT });
  await expect(row.getByTestId('security-prioritize')).toHaveCount(0);
});

Then('{int} findings of {string} show the same issue', async ({ e2e }, count, target) => {
  const issues = finding(e2e.window, target).getByTestId('security-finding-issue');
  await expect(issues).toHaveCount(count, { timeout: RUN_TIMEOUT });
  const texts = await issues.allTextContents();
  expect(new Set(texts.map((t) => t.trim())).size, `the issues shown: ${texts.join(', ')}`).toBe(1);
  await expect(finding(e2e.window, target).getByTestId('security-create-issue')).toHaveCount(0);
});

// #159: on the Roadmap, a Security item lists its findings in its row (data-testid="roadmap-item-findings", one
// data-testid="roadmap-item-finding" each, "<package> <version>" like the Security tab); its workflow's group names
// the workflow (data-testid="roadmap-workflow-name", features/support/roadmap-row.js)
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const roadmapFindings = (page) => page.getByTestId('roadmap-item-finding');
const roadmapItemOf = (page, target) =>
  page.getByTestId('roadmap-item').filter({ has: roadmapFindings(page).filter({ hasText: target }) });
const workflowGroups = (page, name) =>
  page.getByTestId('roadmap-workflow').filter({ has: page.getByTestId('roadmap-workflow-name').filter({ hasText: new RegExp(`^\\s*${escapeRe(name)}\\s*$`, 'i') }) });

Then('the roadmap has {int} item(s) on the workflow {string}', async ({ e2e }, count, name) => {
  await expect(workflowGroups(e2e.window, name).first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(workflowGroups(e2e.window, name).getByTestId('roadmap-item')).toHaveCount(count);
});

Then('the roadmap item of the finding {string} is on the workflow {string}', async ({ e2e }, target, name) => {
  const page = e2e.window;
  await expect(roadmapItemOf(page, target)).toHaveCount(1, { timeout: LOAD_TIMEOUT });
  const group = page.getByTestId('roadmap-workflow').filter({ has: roadmapItemOf(page, target) });
  await expect(group.getByTestId('roadmap-workflow-name')).toHaveText(new RegExp(`^\\s*${escapeRe(name)}\\s*$`, 'i'));
});

// #187: one line per label (package and version), a repeated one with "×<count>" ("lodash 4.17.20 ×2")
Then('the roadmap item of the finding {string} lists {int} finding line(s)', async ({ e2e }, target, count) => {
  const item = roadmapItemOf(e2e.window, target);
  await expect(item.getByTestId('roadmap-item-findings')).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(item.getByTestId('roadmap-item-finding')).toHaveCount(count);
});

Then('the roadmap item of the finding {string} lists the findings {string} and {string}', async ({ e2e }, target, a, b) => {
  const item = roadmapItemOf(e2e.window, target);
  await expect(item.getByTestId('roadmap-item-findings')).toBeVisible({ timeout: LOAD_TIMEOUT });
  for (const other of [a, b]) {
    await expect(item.getByTestId('roadmap-item-finding').filter({ hasText: other }).first(), other).toBeVisible();
  }
});

Then('the roadmap item of the finding {string} does not list the finding {string}', async ({ e2e }, target, other) => {
  const item = roadmapItemOf(e2e.window, target);
  await expect(item.getByTestId('roadmap-item-findings')).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(item.getByTestId('roadmap-item-finding').filter({ hasText: other })).toHaveCount(0);
});

When('I accept the risk of the finding {string} because {string}', async ({ e2e }, target, reason) => {
  const row = finding(e2e.window, target).first();
  await row.getByTestId('security-finding-more').click();
  await row.getByTestId('security-accept-risk').click();
  const form = row.getByTestId('security-risk-form');
  await expect(form).toBeVisible({ timeout: LOAD_TIMEOUT });
  await form.getByRole('textbox').fill(reason);
  await form.getByTestId('security-risk-save').click();
});

When('I show the Security findings in the state {string}', async ({ e2e }, state) => {
  await section(e2e.window).locator(`[data-testid="security-filter-state"] [data-psec-state="${state}"]`).click();
});

Then('the finding {string} says its risk is accepted', async ({ e2e }, target) => {
  const row = finding(e2e.window, target).first();
  await expect(row).toHaveAttribute('data-state', 'accepted');
  await expect(row.getByTestId('security-finding-accepted')).toBeVisible();
});
