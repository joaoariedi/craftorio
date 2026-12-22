// Steps of features/release-update.feature (#171): the stable branch's release check, its banner and Settings ›
// About's release check. Reuses app.steps.js ("I open {string} in the sidebar", "I open the {string} settings tab",
// "I reload the app"). Locators are roles and data-testid only (skills/ui-conventions).
//
// The simulation hook the developer implements (no network, no git in the suite):
//   CRAFTORIO_E2E_RELEASE_CHECK, set at launch, a JSON object
//     { "branch": "stable", "version": "9.9.0", "changelog": "<that version's CHANGELOG entry>" }
//   When set (CRAFTORIO_SIMULATION_ONLY=1 only), the main process's release check answers with it instead of
//   reading the checkout: `branch` stands for `git rev-parse --abbrev-ref HEAD`, `version` for the version
//   origin/stable carries (what `git ls-remote origin stable` moved to, package.json there), `changelog` for its
//   CHANGELOG.md entry. The check runs at start as in a real stable checkout, records its time and result (shown
//   in Settings › About), and the renderer shows the banner since 9.9.0 is newer than the app's version. A real
//   fetch / fast-forward / restart is never done in the suite ("Update now" is not clicked).
//   "Later" saves the dismissed version in the workspace (e.g. settings.json releaseCheck.dismissed), so a reload
//   (or the next start) with the same answer shows no banner.
//
// data-testids:
//   release-banner              the banner ("New version 9.9.0 available" / "Nova versão 9.9.0 disponível")
//   (banner text)               the version's changelog entry, inside the banner
//   release-update       button "Update now" / "Atualizar agora"
//   release-later        button "Later" / "Depois"
//   release-check-switch      Settings › About: the check's on/off switch (a checkbox, or role="switch" with
//                               aria-checked)
//   release-check-last Settings › About: the last check's time (with hours:minutes) and result (naming
//                               the version found, e.g. "New version 9.9.0 available")

const { expect } = require('@playwright/test');
const { Given, When, Then } = require('./fixtures');
const { railArea } = require('../support/area-menu');
const { LOAD_TIMEOUT } = require('../support/run-screen');

const banner = (page) => page.getByTestId('release-banner');
const BUTTONS = { 'Update now': 'release-update', Later: 'release-later' };

Given('the app is open on the stable branch with the new release {string} out, its changelog saying {string}', async ({ e2e }, version, changelog) => {
  await e2e.open({ env: { CRAFTORIO_E2E_RELEASE_CHECK: JSON.stringify({ branch: 'stable', version, changelog }) } });
});

Then('the release banner says {string}', async ({ e2e }, text) => {
  await expect(banner(e2e.window)).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(banner(e2e.window)).toContainText(text);
});

Then('the release banner shows the changelog entry {string}', async ({ e2e }, text) => {
  await expect(banner(e2e.window)).toContainText(text);
});

Then('the release banner offers {string} and {string}', async ({ e2e }, first, second) => {
  for (const name of [first, second]) {
    const button = banner(e2e.window).getByTestId(BUTTONS[name]);
    await expect(button).toBeVisible();
    await expect(button).toHaveRole('button');
    await expect(button).toHaveAccessibleName(name);
    await expect(button).toBeEnabled();
  }
});

When('I choose {string} on the release banner', async ({ e2e }, name) => {
  await banner(e2e.window).getByTestId(BUTTONS[name]).click();
});

Then('no release banner shows', async ({ e2e }) => {
  // the app has drawn (the sidebar's Home shows) and the window's check has answered before the absence
  // counts: the same check the banner makes (releaseCheck(false): the check in progress or its cached
  // answer), then the settings it reads to draw, both answered in order after the banner's own calls
  await expect(railArea(e2e.window, 'Home')).toBeVisible({ timeout: LOAD_TIMEOUT });
  const answered = await e2e.window.evaluate(async () => {
    const r = await window.api.releaseCheck(false);
    await window.api.getSettings();
    return r?.status || '';
  });
  expect(answered).not.toBe('');
  await expect(banner(e2e.window)).toHaveCount(0);
});

Then('the release check switch is on', async ({ e2e }) => {
  const toggle = e2e.window.getByTestId('release-check-switch');
  await expect(toggle).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(toggle).toBeChecked();
});

Then('the last release check shows its time and the result {string}', async ({ e2e }, version) => {
  const last = e2e.window.getByTestId('release-check-last');
  await expect(last).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(last).toContainText(version);
  await expect(last).toContainText(/\d{1,2}:\d{2}/);
});
