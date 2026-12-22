// The steps only the exploratory battery needs (#222, features/exploratory/, docs/agents/testing/exploratory.md):
// a real restart of the same app on the same workspace and data folder (e2e.restart(), fixtures.js; "I reload
// the app" of app.steps.js only reloads the window), the Setup's Back, its ▶ Install confirmation opened and
// never confirmed, and a Next locked with its reason. Every other step of the battery is an existing one.
// Locators:
//   setup, setup-back, setup-next, setup-check-again   the first-run Setup (packages/ui-kit/setup.js)
//   setup-cli-<id>, setup-install-<id>                a tool's card and its ▶ Install button
//   confirm-modal                                     the app's confirm dialog, its action button (role button
//                                                     named "▶ Run", packages/ui-kit/command-hint.js) primary
//   home-empty, home-empty-create-project             Home of a new workspace and its "Create a project"
//   project-import, import-continue                   the project import (project-import.steps.js's other steps)

const { expect } = require('@playwright/test');
const { Given, When, Then } = require('./fixtures');
// the tools by the name their card reads: features/support/tools.js (shared with setup.steps.js)
const { cliId: toolId } = require('../support/tools');

const CHECK_TIMEOUT = 45000;
const LOAD_TIMEOUT = 30000;
const setup = (page) => page.getByTestId('setup');
const homeEmpty = (page) => page.getByTestId('home-empty');
const projectImport = (page) => page.getByTestId('project-import');

// P4: a first start where an http(s) repository URL is answered as not found without the network
// (CRAFTORIO_E2E_REPO_ACCESS, the hook of onboarding.steps.js, simulation only): nothing leaves the machine.
// A local folder is never simulated, so the edit to the local repository stays a real import.
Given('the app is open on a new workspace where GitHub says the repository I import does not exist', async ({ e2e }) => {
  await e2e.open({ empty: true, env: { CRAFTORIO_E2E_REPO_ACCESS: 'not-found' } });
});

// Home of a workspace with no project and no run (packages/ui-kit/views/dashboard/dashboard.js)
Then('Home says there is no project yet and offers to create one', async ({ e2e }) => {
  await expect(homeEmpty(e2e.window)).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(homeEmpty(e2e.window).getByTestId('home-empty-create-project')).toBeVisible();
});

When('I choose to create a project from Home', async ({ e2e }) => {
  await homeEmpty(e2e.window).getByTestId('home-empty-create-project').click();
  await expect(projectImport(e2e.window)).toHaveAttribute('data-screen', 'choose', { timeout: LOAD_TIMEOUT });
});

// the folder screen's Continue, once the folder was read
When('I go on from the folder in the import', async ({ e2e }) => {
  const go = projectImport(e2e.window).getByTestId('import-continue');
  await expect(go).toBeEnabled({ timeout: LOAD_TIMEOUT });
  await go.click();
  await expect(projectImport(e2e.window)).not.toHaveAttribute('data-screen', 'folder', { timeout: CHECK_TIMEOUT });
});

Then('the import does not let me create the empty project yet', async ({ e2e }) => {
  await expect(projectImport(e2e.window).getByTestId('import-continue')).toBeDisabled();
});

// a first start (empty workspace and data folder) on a machine whose AI CLIs answer as ready or signed out
// (the E2E hooks of orchestrator-ai-choice.steps.js, simulation only)
Given('the app is open on a new workspace of a machine where {string} and {string} are ready', async ({ e2e }, first, second) => {
  await e2e.open({ empty: true, env: { CRAFTORIO_E2E_CLI_READY: `${toolId(first)},${toolId(second)}` } });
});

Given('the app is open on a new workspace of a machine where {string} is ready and {string} is not signed in', async ({ e2e }, ready, signedOut) => {
  await e2e.open({ empty: true, env: { CRAFTORIO_E2E_CLI_READY: toolId(ready), CRAFTORIO_E2E_CLI_SIGNED_OUT: toolId(signedOut) } });
});

// quits the app and starts it again on the same folders: what was saved must still be there
When('I restart the app', async ({ e2e }) => {
  const page = await e2e.restart();
  await page.waitForLoadState('domcontentloaded');
});

When("I go back a step in the Setup", async ({ e2e }) => {
  const s = setup(e2e.window);
  const before = await s.locator('[aria-current="step"]').getAttribute('data-testid');
  await expect(s.getByTestId('setup-back')).toBeEnabled();
  await s.getByTestId('setup-back').click();
  await expect(s.locator('[aria-current="step"]')).not.toHaveAttribute('data-testid', before);
});

// C5: ▶ Install asks first (the confirm is then cancelled with "I press Cancel in the confirm dialog",
// fronts/build/features/steps/backlog.steps.js): never confirmed, nothing is installed
When("I press ▶ Install on the Setup's card of {string}", async ({ e2e }, name) => {
  const install = setup(e2e.window).getByTestId(`setup-install-${toolId(name)}`);
  await expect(install).toBeVisible({ timeout: CHECK_TIMEOUT });
  await install.click();
});

Then('the confirm dialog asks first, its action button in the action colour', async ({ e2e }) => {
  const confirm = e2e.window.getByTestId('confirm-modal');
  await expect(confirm).toBeVisible();
  const action = confirm.getByRole('button', { name: '▶ Run', exact: true });
  await expect(action).toBeVisible();
  await expect(action).toHaveClass(/primary/);
});

Then("the Setup's card of {string} still reads {string}", async ({ e2e }, name, status) => {
  await expect(setup(e2e.window).getByTestId(`setup-cli-${toolId(name)}`)).toContainText(status, { timeout: CHECK_TIMEOUT });
});

// C7: whatever the wording, a locked Next is disabled and says why in its title
Then("the Setup's Next is locked and says why", async ({ e2e }) => {
  const s = setup(e2e.window);
  await expect(s.getByTestId('setup-check-again'), 'the tools are checked').toBeEnabled({ timeout: CHECK_TIMEOUT });
  const next = s.getByTestId('setup-next');
  await expect(next).toBeDisabled();
  await expect(next).toHaveAttribute('title', /\S/);
});
