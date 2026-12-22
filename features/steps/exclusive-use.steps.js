// Steps of features/settings/agents/exclusive-use.feature (#927, #928): exclusive use, all work on one account for a while,
// started from the menu of an account in Settings › Agents and accounts. The accounts, the tabs, the list, the menu's
// Rename and Remove and the balance are accounts-v2.steps.js's; the distribution's controls are distribution.steps.js's.
// Locators are roles and data-testid only (skills/ui-conventions).
//
// What the scenario expects of the UI (NEW: added by #927):
//   the row's menu (aria-haspopup="menu", existing)  has the menuitem "Use only this account" before "Rename" and
//                                     "Remove" (accounts-v2-menu-exclusive; accounts-v2-menu-rename and -remove kept). For an
//                                     account that cannot start it (paused, signed out) the entry is disabled
//                                     (aria-disabled="true") and its title says why (the words "paused" or "sign in")
//   accounts-v2-exclusive-dialog      role dialog; Escape closes it without starting, and the focus goes back to the
//                                     row's menu button. Inside it:
//   accounts-v2-exclusive-duration-<id>  one per duration, in this order: window-renewal, five-hours, midnight,
//                                     until-turned-off; each holds its role radio and its end (a time, "midnight", or no
//                                     end). five-hours is checked when the dialog opens. window-renewal is disabled when the
//                                     renewal is not known, and then says so ("not known" or "unknown"). The dialog names
//                                     the workspace's time zone (its id, e.g. America/Sao_Paulo, or its offset, UTC-03:00)
//   accounts-v2-exclusive-waiting     the agents that will wait (each agent's name), or that none does ("no agent" / "none");
//                                     the dialog also says that runs in progress finish on their account ("in progress" ... "finish")
//   accounts-v2-exclusive-charges     an API account: role checkbox, unticked, above Start; it may be hidden by the kit's
//                                     switch, so its label is what the owner clicks
//   accounts-v2-exclusive-start       the Start button, disabled until the charges are ticked; absent when the account is
//                                     blocked (an API account under Subscriptions only: the dialog says "Subscriptions only")
//   accounts-v2-exclusive-refusal     what the service answered when it refused the start (stale revision: the accounts
//                                     changed / another window)
//   accounts-v2-state                 the row of the account in exclusive use reads "Exclusive use"
// and (NEW: added by #928):
//   accounts-v2-exclusive-banner      in the Accounts and Distribution tab panels during exclusive use: the account's name,
//                                     the end (a time, or "no end" / "turned off"), the suspended strategy's name and the
//                                     button "Return to distribution" (accounts-v2-exclusive-banner-end)
//   accounts-v2-row-end-exclusive     the button of the row in exclusive use that ends it
//   the distribution's controls       accounts-v2-dist-threshold, -dist-reserve, the radios of -dist-policy and
//                                     -dist-strategy and the -dist-limits buttons have aria-disabled="true" during exclusive
//                                     use, with their values still shown; the next run card (accounts-v2-dist-next) is hidden
//
// The start by another window calls the service as any window does (window.api.startExclusiveUse, channel
// accounts:startExclusiveUse), and the page is told (accounts:changed). Nothing here calls a CLI or a provider.

const path = require('path');
const { expect } = require('@playwright/test');
const { Then, When } = require('./fixtures');
const { writeConfig } = require(path.join(__dirname, '..', '..', 'packages', 'engine', 'domains', 'accounts', 'store'));
const { visibleTestId, accountId, accountRow: rowOf, savedConfig } = require('../support/accounts');

const LOAD_TIMEOUT = 30000;
const DURATIONS = ['window-renewal', 'five-hours', 'midnight', 'until-turned-off'];
const HOUR = 3600e3;
const menuButton = (page, name) => rowOf(page, name).getByRole('button', { name }).and(page.locator('[aria-haspopup="menu"]'));
const dialogOf = (page) => visibleTestId(page, 'accounts-v2-exclusive-dialog');
const durationOf = (page, id) => dialogOf(page).getByTestId(`accounts-v2-exclusive-duration-${id}`);
const bannerOf = (page) => visibleTestId(page, 'accounts-v2-exclusive-banner');

async function openMenu(page, name) {
  await menuButton(page, name).click({ timeout: LOAD_TIMEOUT });
  const menu = page.getByRole('menu').filter({ visible: true });
  await expect(menu).toBeVisible();
  return menu;
}

// ---- #927: the menu and the dialog --------------------------------------------------------------------------------

Then(/^the menu of the account "([^"]+)" offers "([^"]+)" (?:before "([^"]+)"|disabled, saying why)$/, async ({ e2e }, name, entry, before) => {
  const page = e2e.window;
  const menu = await openMenu(page, name);
  const item = menu.getByRole('menuitem', { name: entry, exact: true });
  if (before) {
    const names = (await menu.getByRole('menuitem').allTextContents()).map((t) => t.trim());
    expect(names.indexOf(entry), `"${entry}" in the menu (${names.join(', ')})`).toBeGreaterThanOrEqual(0);
    expect(names.indexOf(entry), `"${entry}" comes before "${before}"`).toBeLessThan(names.indexOf(before));
    await expect(item).toBeEnabled();
  } else {
    // the shared menu (Menu.menuHtml) keeps a refused entry aria-disabled, its reason in its title (the tooltip)
    await expect(item).toBeDisabled();
    await expect(item).toHaveAttribute('title', /paused|sign in|signed out|session/i);
  }
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
});

When('I choose {string} in the menu of the account {string}', async ({ e2e }, entry, name) => {
  const page = e2e.window;
  const menu = await openMenu(page, name);
  await menu.getByRole('menuitem', { name: entry, exact: true }).click();
  await expect(dialogOf(page)).toHaveRole('dialog', { timeout: LOAD_TIMEOUT });
  await expect(dialogOf(page)).toContainText(name);
});

// Ends shown as a time: the app's own "19:10", or the locale's "7:10 PM"; the next 5 hours end 5 hours from now, give
// or take the minute the dialog took to open
async function checkDurations(page, what) {
  await expect(dialogOf(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
  for (const id of DURATIONS) {
    await expect(durationOf(page, id).getByRole('radio'), `the duration ${id}`).toBeChecked({ checked: id === 'five-hours', timeout: LOAD_TIMEOUT });
  }
  if (what.startsWith('no renewal')) {
    await expect(durationOf(page, 'window-renewal').getByRole('radio')).toBeDisabled();
    await expect(durationOf(page, 'window-renewal')).toContainText(/not known|unknown/i);
    return;
  }
  for (const id of DURATIONS) await expect(durationOf(page, id).getByRole('radio'), `the duration ${id}`).toBeEnabled();
  const shown = await page.evaluate((hour) => {
    const { TimeZone } = window;
    const tz = TimeZone.current();
    const times = [-60e3, 0, 60e3].map((d) => Date.now() + 5 * hour + d)
      .flatMap((t) => [TimeZone.formatTime(t, tz), TimeZone.formatLocale(t, { hour: 'numeric', minute: '2-digit' }, tz)]);
    return { zone: tz, offset: TimeZone.offsetLabel(Date.now(), tz), times };
  }, HOUR);
  const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  await expect(durationOf(page, 'window-renewal')).toContainText(/\d{1,2}[:h]\d{2}/);
  await expect(durationOf(page, 'five-hours')).toContainText(new RegExp(shown.times.map(escape).join('|')));
  await expect(durationOf(page, 'midnight')).toContainText(/00[:h]00|12:00\s*AM|midnight/i);
  await expect(dialogOf(page)).toContainText(new RegExp(`${escape(shown.zone)}|${escape(shown.offset)}`));
}

async function checkWaiting(page, agents) {
  const waiting = dialogOf(page).getByTestId('accounts-v2-exclusive-waiting');
  if (agents) {
    for (const agent of agents.split(',').map((a) => a.trim())) await expect(waiting).toContainText(agent, { timeout: LOAD_TIMEOUT });
  } else {
    await expect(waiting).toContainText(/no agent|none/i, { timeout: LOAD_TIMEOUT });
  }
  // the sentence on runs in progress belongs to the dialog, not to the list of who waits
  await expect(dialogOf(page)).toContainText(/in progress[^.]*finish/i);
}

// What the dialog offers: its durations, who waits, what it says of the account and of the service's answer, or that it
// closed without starting (one parameterised definition, within the suite's step budget)
Then(/^the exclusive use dialog (offers four durations, each with its end in the workspace's time zone, the next 5 hours chosen|offers no renewal of the 5-hour window, saying it is not known|says (?:no agent waits|these agents wait: "[^"]+"), and that runs in progress finish on their account|refuses the API account under Subscriptions only, with no Start|asks to confirm the charges above Start, which is enabled only once they are ticked|shows that the service refused the start because the accounts changed|is closed without starting, with the focus on the menu button of "[^"]+")$/, async ({ e2e }, what) => {
  const page = e2e.window;
  if (what.startsWith('offers')) {
    await checkDurations(page, what.replace(/^offers /, ''));
    return;
  }
  if (what.startsWith('says')) {
    await checkWaiting(page, what.match(/wait: "([^"]+)"/)?.[1]);
    return;
  }
  if (what.startsWith('is closed')) {
    await expect(dialogOf(page)).toHaveCount(0);
    await expect(menuButton(page, what.match(/"([^"]+)"$/)[1])).toBeFocused();
    expect(savedConfig(e2e).exclusiveUse ?? null, 'no exclusive use was saved').toBeNull();
    return;
  }
  const dialog = dialogOf(page);
  const start = dialog.getByTestId('accounts-v2-exclusive-start');
  if (what.startsWith('refuses')) {
    await expect(dialog).toContainText(/Subscriptions only/, { timeout: LOAD_TIMEOUT });
    await expect(start).toHaveCount(0);
    return;
  }
  if (what.startsWith('shows')) {
    await expect(dialog.getByTestId('accounts-v2-exclusive-refusal')).toContainText(/changed|another window|read again/i, { timeout: LOAD_TIMEOUT });
    expect(savedConfig(e2e).exclusiveUse ?? null, 'no exclusive use was saved').toBeNull();
    return;
  }
  const charges = dialog.getByTestId('accounts-v2-exclusive-charges');
  await expect(charges).toHaveRole('checkbox', { timeout: LOAD_TIMEOUT });
  await expect(charges).not.toBeChecked();
  await expect(start).toBeDisabled();
  const [box, button] = [await charges.locator('xpath=ancestor-or-self::label[1]').or(charges).first().boundingBox(), await start.boundingBox()];
  expect(box.y + box.height, 'the charges box is above Start').toBeLessThanOrEqual(button.y + 1);
  await dialog.locator('label').filter({ has: charges }).or(charges.filter({ visible: true })).first().click();
  await expect(charges).toBeChecked();
  await expect(start).toBeEnabled();
});

When('I press Escape in the exclusive use dialog', async ({ e2e }) => {
  const page = e2e.window;
  await expect(dialogOf(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
  await page.keyboard.press('Escape');
  await expect(dialogOf(page)).toHaveCount(0, { timeout: LOAD_TIMEOUT });
});

// Start, in the dialog: it closes once the start is saved, or stays with the service's refusal. End, from the row of the
// account or the banner: the saved exclusive use is gone
When(/^I (start|end) the exclusive use(?: from the row of "([^"]+)"| with "Return to distribution")?$/, async ({ e2e }, action, name) => {
  const page = e2e.window;
  if (action === 'start') {
    await dialogOf(page).getByTestId('accounts-v2-exclusive-start').click({ timeout: LOAD_TIMEOUT });
    const refusal = dialogOf(page).getByTestId('accounts-v2-exclusive-refusal');
    await expect.poll(async () => (await dialogOf(page).count()) === 0 || refusal.isVisible(), { timeout: LOAD_TIMEOUT }).toBe(true);
    return;
  }
  const button = name
    ? rowOf(page, name).getByTestId('accounts-v2-row-end-exclusive')
    : bannerOf(page).getByRole('button', { name: 'Return to distribution' });
  await button.click({ timeout: LOAD_TIMEOUT });
  await expect.poll(() => savedConfig(e2e).exclusiveUse ?? null, { timeout: LOAD_TIMEOUT }).toBeNull();
});

// ---- #928: the banner, the lock and the end -----------------------------------------------------------------------

Then(/^the (Accounts|Distribution) tab shows the exclusive use banner of "([^"]+)" (until an end time|with no end), the suspended strategy "([^"]+)" and "Return to distribution"$/, async ({ e2e }, tab, name, end, strategy) => {
  const page = e2e.window;
  await expect(page.getByRole('tab', { name: tab, exact: true }).filter({ visible: true })).toHaveAttribute('aria-selected', 'true');
  const banner = bannerOf(page);
  await expect(banner).toContainText(name, { timeout: LOAD_TIMEOUT });
  await expect(banner).toContainText(end.startsWith('until') ? /\d{1,2}[:h]\d{2}/ : /no end|turned off|turn it off/i);
  await expect(banner).toContainText(strategy);
  await expect(banner.getByRole('button', { name: 'Return to distribution' })).toBeEnabled();
  expect(savedConfig(e2e).exclusiveUse?.accountId).toBe(accountId(name));
});

// Locked: each control says it with aria-disabled and keeps its value in view
Then(/^the distribution (cannot be changed, its values still shown|can be changed again, with no exclusive use banner)$/, async ({ e2e }, what) => {
  const page = e2e.window;
  const locked = what.startsWith('cannot');
  const controls = [
    visibleTestId(page, 'accounts-v2-dist-threshold'),
    page.getByTestId('accounts-v2-dist-reserve'),
    visibleTestId(page, 'accounts-v2-dist-policy').getByRole('radio'),
    visibleTestId(page, 'accounts-v2-dist-strategy').getByRole('radio'),
    visibleTestId(page, 'accounts-v2-dist-limits'),
  ];
  await expect(visibleTestId(page, 'accounts-v2-dist-threshold')).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(bannerOf(page)).toHaveCount(locked ? 1 : 0, { timeout: LOAD_TIMEOUT });
  for (const control of controls) {
    for (const one of await control.all()) {
      if (locked) await expect(one).toHaveAttribute('aria-disabled', 'true', { timeout: LOAD_TIMEOUT });
      else await expect(one).not.toHaveAttribute('aria-disabled', 'true', { timeout: LOAD_TIMEOUT });
    }
  }
  await expect(visibleTestId(page, 'accounts-v2-dist-policy').getByRole('radio', { checked: true })).toHaveCount(1);
  await expect(visibleTestId(page, 'accounts-v2-dist-strategy').getByRole('radio', { checked: true })).toHaveCount(1);
  await expect(visibleTestId(page, 'accounts-v2-dist-row').first()).toBeVisible();
});

// As another window of the app does: the service saves it and tells every window. "this window is not told" (#931): the
// exclusive use is saved into the scenario's workspace as the service saves it, with no event, so the open page still
// shows what it read before (as a second window that started it before this one heard of it)
When(/^another window starts the exclusive use of "([^"]+)" until it is turned off(, and this window is not told)?$/, async ({ e2e }, name, untold) => {
  if (untold) {
    await writeConfig(e2e.accountsWorkspace, { exclusiveUse: { accountId: accountId(name), since: new Date().toISOString(), until: null } }, { revision: savedConfig(e2e).revision });
    return;
  }
  const answer = await e2e.window.evaluate(async (id) => {
    try {
      const { revision } = await window.api.listAccounts();
      return await window.api.startExclusiveUse(revision, id, 'until-turned-off', false);
    } catch (e) { return { thrown: String(e?.message || e) }; }
  }, accountId(name));
  expect(answer, 'window.api.startExclusiveUse').toMatchObject({ ok: true });
});
