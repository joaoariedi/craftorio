// Steps of features/215-lab-screens-developer-mode.feature (#215): Settings › Execution's old "Developer mode"
// (simulated runs) is now "Simulation mode" (data-setting="simulationMode", data-testid="settings-simulation-mode");
// a new "Developer mode" switch (data-setting="developerMode", data-testid="settings-developer-mode", off by
// default) shows the sidebar's lab screens: Inbox, Discovery, Findings, Errors (Documents is regular, #351), each with a blue LAB
// flag (span.nav-badge.nav-lab, data-testid="nav-lab-badge", text "LAB") in its usual place. Off, they are not in the sidebar, and a lab
// screen that is open goes back to Home.
// The switches are turned with control-channel.steps.js ("I turn on the {string} switch", by the checkbox's
// accessible name), the sidebar is read with app.steps.js. Locators are roles and data-testid only
// (skills/ui-conventions).
// The demo workspace (features/support/app.js) has both switches on, so the suite's scenarios that open a lab
// screen keep working; these scenarios start from a workspace that never saved either of them (the defaults).

const { expect } = require('@playwright/test');
const { Given, When, Then } = require('./fixtures');

const { menuEntries, railArea } = require('../support/area-menu');

const LOAD_TIMEOUT = 30000;

// a key set to undefined is dropped from settings.json when the launch merges the settings in (JSON.stringify)
Given('the app is open on a workspace that never turned on Simulation mode nor Developer mode', async ({ e2e }) => {
  await e2e.open({ settings: { simulationMode: undefined, developerMode: undefined } });
  await expect(railArea(e2e.window, 'Home')).toBeVisible({ timeout: LOAD_TIMEOUT });
});

// "with a LAB flag": a lab screen in Developer mode; "without" (#351): a regular screen such as Documents,
// in the sidebar whatever Developer mode, with no LAB flag. #622: the item is read in every area's menu
Then(/^the sidebar offers "([^"]*)" (with|without) a LAB flag$/, async ({ e2e }, name, withOrWithout) => {
  const flags = async () => (await menuEntries(e2e.window)).filter((e) => e.label === name).map((e) => e.lab);
  await expect.poll(flags, { message: `the screen "${name}" in an area of the bar, ${withOrWithout} its LAB flag`, timeout: LOAD_TIMEOUT })
    .toEqual([withOrWithout === 'with' ? 'LAB' : null]);
});

// what Settings › Execution saves, without leaving the open screen: the save is pushed back as settings:changed
// (packages/ui-kit/interface-language.js), as it is to every window, so this one hides its lab screens at once.
// It proves the push is followed; it does not open a second window.
When('Developer mode is turned off by a saved settings change', async ({ e2e }) => {
  await e2e.window.evaluate(async () => { await window.api.setSettings({ developerMode: false }); });
});

// Home's own tabs show only on Home (home.steps.js)
Then('the app is back on Home', async ({ e2e }) => {
  const page = e2e.window;
  await expect(page.getByTestId('home-tab-overview')).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(page.getByRole('main').getByRole('heading', { name: 'Errors', exact: true })).toBeHidden();
});
