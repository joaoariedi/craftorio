// The steps of the projects with no repository (#25, #35): what the open screen never says, as the person sees it, the
// Product Owner's drawer (no "no repository" notice, its simulated draft) and a Backlog button that is not offered.
// Their local backlog is local-backlog.steps.js's.

const { expect } = require('@playwright/test');
const { Then } = require('./fixtures');

const LOAD_TIMEOUT = 30000;

const poDrawer = (page) => page.getByRole('complementary', { name: 'Product Owner', exact: true });
const openScreen = (page) => page.getByRole('main').filter({ visible: true }).first();
// what a refusal for a missing repository says, in English and in Português (Brasil)
// (no \b after "ó": JavaScript's \b counts it as a non-word character)
const NO_REPO = /has no repository|não tem reposit[óo]rio/i;

Then('the Product Owner\'s drawer does not say the project has no repository', async ({ e2e }) => {
  const drawer = poDrawer(e2e.window);
  await expect(drawer).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(drawer.getByTestId('po-no-repo-notice')).toHaveCount(0);
  await expect(drawer).not.toContainText(NO_REPO);
});

// the simulated Product Owner's draft (a request of eight words or more): its "Draft" section and "Create"
Then('the Product Owner\'s drawer shows a draft of the issue, ready to create', async ({ e2e }) => {
  const drawer = poDrawer(e2e.window);
  await expect(drawer.getByText('Draft', { exact: true }).last()).toBeVisible({ timeout: LOAD_TIMEOUT });
  const create = drawer.getByRole('button', { name: 'Create', exact: true }).last();
  await expect(create).toBeVisible();
  await expect(create).toBeEnabled();
});

Then('the Backlog does not offer {string}', async ({ e2e }, name) => {
  await expect(openScreen(e2e.window)).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(openScreen(e2e.window).getByRole('button', { name, exact: true }).filter({ visible: true })).toHaveCount(0, { timeout: LOAD_TIMEOUT });
});

Then('the open screen does not say {string}', async ({ e2e }, text) => {
  const screen = openScreen(e2e.window);
  await expect(screen).toBeVisible({ timeout: LOAD_TIMEOUT });
  // what the person sees: innerText leaves out the hidden panels and the hidden platform select's options that
  // the main element also holds (toContainText reads textContent, hidden text included)
  await expect.poll(() => screen.evaluate((el) => el.innerText), { timeout: LOAD_TIMEOUT }).not.toContain(text);
});
