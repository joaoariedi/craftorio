// Dashboard flow previews, pending items and Analytics tabs.

const { expect } = require('@playwright/test');
const { When, Then } = require('./fixtures');
const { openScreen } = require('../support/area-menu');

// the stages in the order of the flow: label in the feature → data-home-phase
const STAGES = [
  ['Inbox', 'inbox'],
  ['Discovery', 'discovery'],
  ['Ready', 'ready'],
  ['Backlog To do', 'todo'],
  ['Running', 'running'],
  ['Merged locally', 'merged'],
  ['Released', 'released'],
];
const stageId = (label) => {
  const found = STAGES.find(([name]) => name === label);
  if (!found) throw new Error(`unknown stage "${label}" (one of ${STAGES.map(([n]) => n).join(', ')})`);
  return found[1];
};

const homeTab = (page, name) => page.getByTestId(`home-tab-${name.toLowerCase()}`);
const strip = (page) => page.getByTestId('home-flow-strip');
const stage = (page, label) => strip(page).locator(`[data-testid="home-stage-card"][data-home-phase="${stageId(label)}"]`);
const needsYou = (page) => page.getByTestId('home-needs-you');
const needsItems = (page, kind) => needsYou(page).locator(kind ? `[data-testid="home-needs-item"][data-kind="${kind}"]` : '[data-testid="home-needs-item"]');
const analyticsTabs = (page) => page.getByRole('tablist', { name: 'Analytics', exact: true });

Then('Home is on its {string} tab', async ({ e2e }, name) => {
  const tab = homeTab(e2e.window, name);
  await expect(tab).toHaveRole('tab');
  await expect(tab).toHaveAccessibleName(name);
  await expect(tab).toHaveAttribute('aria-selected', 'true');
});

When('I open the {string} tab of Home', async ({ e2e }, name) => {
  const page = e2e.window;
  // Home's tabs exist only on Home: from another screen (a scenario that just came from Agents), open Home first
  if (!(await homeTab(page, name).isVisible())) {
    await openScreen(page, 'Dashboard');
  }
  await homeTab(page, name).click();
});

Then('the flow strip shows its stages in the order of the flow, each with a count', async ({ e2e }) => {
  const page = e2e.window;
  await expect(strip(page)).toBeVisible();
  const stages = strip(page).getByTestId('home-stage-card');
  await expect(stages.first()).toBeVisible();
  const order = STAGES.map(([, id]) => id);
  const shown = await stages.evaluateAll((els) => els.map((el) => el.getAttribute('data-home-phase')));
  expect(shown.length, 'the strip shows stages').toBeGreaterThan(0);
  // every stage is known, shown once, in the flow's order (a stage without a screen is left out)
  const positions = shown.map((id) => order.indexOf(id));
  expect(positions, `the stages ${shown.join(', ')}`).not.toContain(-1);
  expect(positions, 'the stages follow the flow').toEqual([...positions].sort((a, b) => a - b));
  expect(new Set(shown).size, 'no stage twice').toBe(shown.length);
  for (const el of await stages.all()) {
    await expect(el.getByTestId('home-flow-count')).toHaveText(/^\s*\d+\s*$/);
  }
});

Then('the flow strip shows the stages {string} and {string}', async ({ e2e }, a, b) => {
  for (const label of [a, b]) {
    await expect(stage(e2e.window, label), `the stage "${label}"`).toBeVisible();
    await expect(stage(e2e.window, label).getByTestId('home-flow-count')).toHaveText(/^\s*\d+\s*$/);
  }
});

const preview = (page) => page.locator('#home-preview');

When(/^I open the "([^"]*)" stage of the flow( from the keyboard)?$/, async ({ e2e }, label, keyboard) => {
  const page = e2e.window;
  const card = stage(page, label);
  if (await card.getAttribute('aria-expanded') !== 'true') {
    if (keyboard) {
      await card.focus();
      await expect(card).toBeFocused();
      await card.press('Enter');
    } else {
      await card.click();
    }
  }
  await expect(card).toHaveAttribute('aria-expanded', 'true');
  const destination = preview(page).getByRole('button', { name: /^Open / });
  if (keyboard) await destination.press('Enter');
  else await destination.click();
});

Then('the {string} stage of the flow previews a link to {string}', async ({ e2e }, label, destination) => {
  const page = e2e.window;
  const card = stage(page, label);
  await expect(card.getByTestId('home-flow-count')).toHaveText(/^\d+$/);
  if (await card.getAttribute('aria-expanded') !== 'true') await card.click();
  await expect(card).toHaveAttribute('aria-controls', 'home-preview');
  await expect(preview(page).getByRole('button', { name: 'Open ' + destination + ' →', exact: true })).toBeVisible();
  await expect(homeTab(page, 'Overview')).toHaveAttribute('aria-selected', 'true');
});

Then('"What needs you" lists a waiting gate with its age', async ({ e2e }) => {
  const gate = needsItems(e2e.window, 'gate').first();
  await expect(gate).toBeVisible();
  // its age: "95 min", "1h 35m", "2 hours ago"…
  await expect(gate).toContainText(/\d+\s*(s|m|min|h|d|sec|second|minute|hour|day)/i);
});

Then('"What needs you" lists a failed roadmap item', async ({ e2e }) => {
  await expect(needsItems(e2e.window, 'failed-item').first()).toBeVisible();
});

Then('every item of "What needs you" offers one action', async ({ e2e }) => {
  const items = needsItems(e2e.window);
  await expect(items.first()).toBeVisible();
  for (const item of await items.all()) {
    await expect(item.getByRole('button').first(), 'the item\'s action').toBeEnabled();
  }
});

Then('Dashboard shows the project’s summary for today', async ({ e2e }) => {
  const page = e2e.window;
  await expect(page.getByRole('heading', { name: /Today in this project/ })).toBeVisible();
  await expect(page.getByText('Merged PRs', { exact: true })).toBeVisible();
  await expect(page.getByText('AI usage', { exact: true })).toBeVisible();
});

// a tab's name may be longer than the feature's word ("Repository performance" for "Performance")
Then('the Analytics tabs offer {string}, {string}, {string} and {string}', async ({ e2e }, a, b, c, d) => {
  const tabs = analyticsTabs(e2e.window);
  await expect(tabs).toBeVisible();
  for (const name of [a, b, c, d]) {
    await expect(tabs.getByRole('tab', { name }), `the Analytics tab "${name}"`).toBeVisible();
  }
});

Then('the Analytics tab {string} is selected', async ({ e2e }, name) => {
  await expect(analyticsTabs(e2e.window).getByRole('tab', { name, exact: true })).toHaveAttribute('aria-selected', 'true');
});

Then('the Backlog screen is shown', async ({ e2e }) => {
  const page = e2e.window;
  await expect(page.getByTestId('backlog-board').or(page.getByTestId('backlog-list')).first()).toBeVisible();
});
