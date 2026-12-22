// Steps of features/settings/agents/accounts-v2.feature (#919): Settings › Agents and accounts, the page
// Settings › Agents & CLIs becomes with Accounts v2 on (the accountsV2 flag of settings.json).
// Locators are roles and data-testid only (skills/ui-conventions).
//
// What the scenario expects of the UI (NEW: added by #919):
//   tabs       a tablist of role tab: Accounts, Distribution (#924: distribution.steps.js), Tools, Fallbacks, Model limits
//   accounts-v2-count     the header's count, "4 of 8 available"
//   accounts-v2-row       one account, in the order the accounts were registered; inside it
//                         accounts-v2-name (the name) and accounts-v2-state (the state's words, nothing else)
//   accounts-v2-interval  the select of 30 minutes, 1 hour and 2 hours, saved at once as accountCooldownMinutes
// and (NEW: added by #920):
//   accounts-v2-add          the header's button that opens accounts-v2-form, whose fields are
//                            accounts-v2-form-provider and -form-type (selects, by value) and -form-name
//   accounts-v2-form-submit  "Add and sign in": saves the account and opens its terminal in the dock
//   accounts-v2-signing-in   the notice while that terminal is open: the account's name, and to close the terminal
//   accounts-v2-row          a signed-out subscription has the button "Sign in" (accounts-v2-sign-in)
// and (NEW: added by #921), by role and accessible name only:
//   accounts-v2-row          has the button "Pause" or "Resume", and one that opens a menu (aria-haspopup="menu")
//                            whose name includes the account's; the menu has the entries "Rename" and "Remove"
//   the rename dialog        role dialog, with one textbox (the current name) and the button "Save"
//   confirm-modal            the app's confirm dialog (existing), which names the account to remove
//   the refusal notice       role alert or status inside the Accounts tab panel: the account's name and the run
// and (NEW: added by #922), the use of a subscription, window by window:
//   accounts-v2-usage-toggle the row's button that expands it: aria-expanded, aria-controls, data-account-id and a name
//                            that includes the account's
//   accounts-v2-usage        the details, shown only while the row is open, with role radio "Weekly" (first) and "5 hours";
//                            inside it accounts-v2-usage-left (the quota left), accounts-v2-usage-total (the tokens) and one
//                            accounts-v2-usage-model per model, with its name, tokens and share, most used first
// and (NEW: added by #923), what an API account spent and its balance, in the same expander and details:
//   accounts-v2-usage-balance  the balance with its source, and "Minimum to keep"; only with a minimum
//   accounts-v2-usage-period   one per cap set, with data-period day, week or month, in that order: the amount spent, the
//                              cap, what is left and the source
//   accounts-v2-usage-total    today's tokens and dollars; accounts-v2-usage-model has the model's dollars too
//   the button "Update balance" in the details opens a role dialog with one empty textbox (the amount in US$), the note
//                            that the balance is an estimate from then on, and the buttons "Save" and "Cancel"
// and (NEW: added by #929), a narrow page (its container under 900 px wide):
//   accounts-v2-row          stacked: its accounts-v2-state under its accounts-v2-name; wide: on the name's line, to its right
//   tabs                     narrow: Accounts, Distribution and More (role tab, accounts-v2-tab-more); More opens a role menu
//                            (accounts-v2-tab-more-menu) with the menuitems Tools, Fallbacks and Model limits; while one of
//                            them is open, More is the selected tab (aria-selected="true")
//   the Oracle               opened by the sidebar (fronts/ai/features/steps/oracle.steps.js), beside the page, which narrows
// and (NEW: added by #927), the situations "... signed in on its own folder ...": the folder holds a made-up sign-in file,
// as the start of exclusive use checks the folder's sign-in now (features/steps/exclusive-use.steps.js).
// and (NEW: added by #931), Settings › Advanced (data-spage="advanced"), its group of experimental features:
//   settings-experimental            the group, titled "Experimental features"; it holds, in this order, the switches
//   settings-experimental-<id>       the switch's input (checkbox or role switch) of accounts-v2, alternating and smart, its
//                                    accessible name the feature's ("Accounts v2", "Alternating", "Smart"); all off by default,
//                                    each saved at once through settings:set (accountsV2, accountsAlternating, accountsSmart)
//   settings-experimental-beta       the Beta badge, inside the label of its switch (the label holding the input, or for= it)
//   settings-experimental-reason-<id>  shown while the switch is disabled: why ("Accounts v2" for the two that need it,
//                                    "exclusive use" for Accounts v2 while an account is in exclusive use)
//   settings-experimental-error      what the service answered when it refused a change (turned off during exclusive use)
//   settings-experimental-note       runs in progress keep the value they started with
// and of the dock: region "Terminals", its tabs (role tab) with their Close button, term-pane and xterm's
// textbox "Terminal input" (all existing).
//
// The accounts are written with the engine's own store into the scratch workspace, before the flag is
// turned on: no CLI, no sign-in and no provider is called. importedAt is set, so the accounts of
// today's Settings are never imported over them.

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { expect } = require('@playwright/test');
const {
  After,
  Given,
  Then,
  When,
} = require('./fixtures');

const LOAD_TIMEOUT = 30000;
const HOUR = 3600e3;
const engine = (m) => require(path.join(__dirname, '..', '..', 'packages', 'engine', m));
const { visibleTestId, accountId, accountRow: rowOf, savedConfig } = require('../support/accounts');
const configFile = (e2e) => path.join(e2e.scratch, 'workspace', 'accounts', 'config.json');
// where the service puts the folder of an account it adds: under the app's home, which is in the scratch folder
const profileFolder = (e2e, name) => path.join(e2e.scratch, 'home', '.craftorio', 'accounts', accountId(name));
const HISTORY = 'history.jsonl'; // a file of the CLI in that folder

// The calls of an account used this week and just now: [hours ago, model, input tokens, output tokens]. The last two
// are inside its 5 hours too
const CALLS = [
  [48, 'claude-opus-5-5', 4000, 1000],
  [24, 'claude-haiku-5-5', 2000, 500],
  [1, 'claude-sonnet-5-5', 1500, 500],
  [0.5, 'claude-haiku-5-5', 400, 100],
];
// The calls of a postpaid account, made just now with the cost they reported (the fifth figure): the least used model first
const CALLS_NOW = [
  [0, 'claude-sonnet-5-5', 3000, 1000, 3.5],
  [0, 'claude-opus-5-5', 5000, 1000, 9],
];
// the provider's own reading of a window that renews `hoursLeft` from now
const readingOf = (now, usedPercent, hoursLeft) => (
  { reading: { usedPercent, readAt: new Date(now).toISOString(), end: new Date(now + hoursLeft * HOUR).toISOString(), noLimit: false } });

// What each situation of the table saves: the account's own fields, its limits, what the app learned of it and its calls
const SITUATIONS = {
  'signed in': () => ({ learned: { signIn: 'signed-in' } }),
  'signed in, used this week and just now': (now) => ({
    learned: { signIn: 'signed-in', windows: { 'five-hour': readingOf(now, 55, 2), weekly: readingOf(now, 30, 72) } },
    calls: CALLS,
  }),
  'signed in, at 94 percent of its 5 hours': (now) => ({ learned: { signIn: 'signed-in', windows: { 'five-hour': readingOf(now, 94, 2), weekly: readingOf(now, 30, 72) } } }),
  // the two accounts of the Smart example (#925, domains/accounts/smart.js); the 5 hours are far from any limit
  'signed in, at 70 percent of its week, renewing in 15 minutes': (now) => ({ learned: { signIn: 'signed-in', windows: { 'five-hour': readingOf(now, 10, 2), weekly: readingOf(now, 70, 0.25) } } }),
  'signed in, at 38 percent of its week, renewing in 3 h 10 min': (now) => ({ learned: { signIn: 'signed-in', windows: { 'five-hour': readingOf(now, 10, 2), weekly: readingOf(now, 38, 3 + 1 / 6) } } }),
  'signed in, on its own folder': (now, dir) => ({ account: { dir }, learned: { signIn: 'signed-in' } }),
  'signed out': () => ({ learned: { signIn: 'sign-in-again' } }),
  paused: () => ({ account: { paused: true }, learned: { signIn: 'signed-in' } }),
  'at its usage limit': (now) => ({ learned: { signIn: 'signed-in', blockedUntil: new Date(now + 2 * HOUR).toISOString() } }),
  'above its minimum': () => ({ limits: { minBalanceUsd: 5 }, learned: { signIn: 'signed-in', balance: 42 } }),
  'below its minimum': () => ({ limits: { minBalanceUsd: 5 }, learned: { signIn: 'signed-in', balance: 2 } }),
  'used just now, under its daily and monthly caps': () => ({ limits: { dailyUsd: 20, monthlyUsd: 100 }, learned: { signIn: 'signed-in' }, calls: CALLS_NOW }),
  // #927, #928: the start of exclusive use checks the sign-in of the folder now, so these folders hold a made-up one
  // (SIGN_IN_FILES)
  'signed in on its own folder, its 5 hours renewing in 2 hours': (now, dir) => ({
    account: { dir }, signInFile: true, learned: { signIn: 'signed-in', windows: { 'five-hour': readingOf(now, 40, 2), weekly: readingOf(now, 30, 72) } },
  }),
  'signed in on its own folder, nothing read yet': (now, dir) => ({ account: { dir }, signInFile: true, learned: { signIn: 'signed-in' } }),
  'above its minimum, signed in on its own folder': (now, dir) => ({
    account: { dir }, signInFile: true, limits: { minBalanceUsd: 5 }, learned: { signIn: 'signed-in', balance: 42 },
  }),
};

// What the app's sign-in check reads in an account's own folder (domains/cli/provider-accounts.js): Claude's
// .credentials.json, Codex's auth.json. A made-up text in no provider's format: no CLI is called with it
const MADE_UP_SIGN_IN = 'made-up-sign-in-of-issue-927';
const SIGN_IN_FILES = {
  claude: ['.credentials.json', { claudeAiOauth: { accessToken: MADE_UP_SIGN_IN } }],
  codex: ['auth.json', { OPENAI_API_KEY: MADE_UP_SIGN_IN }],
};

function seedOf(rows, now, folderOf) {
  const at = new Date(now).toISOString();
  const seed = { accounts: [], limits: {}, state: {}, calls: [], signIns: [] };
  for (const { account: name, provider, type, situation } of rows) {
    if (!SITUATIONS[situation]) throw new Error(`no account situation "${situation}" (known: ${Object.keys(SITUATIONS).join(', ')})`);
    const id = accountId(name);
    const { account = {}, limits, calls = [], signInFile, learned: { signIn, balance, ...learned } } = SITUATIONS[situation](now, folderOf(name));
    if (signInFile) seed.signIns.push({ provider, dir: account.dir });
    seed.calls.push(...calls.map(([hoursAgo, model, input, output, usd = null], n) => (
      { id: `${id}-${n}`, time: new Date(now - hoursAgo * HOUR).toISOString(), accountId: id, model, tokens: { input, output }, usd })));
    seed.accounts.push({ id, name, provider, type, dir: null, ...account });
    if (limits) seed.limits[id] = limits;
    seed.state[id] = { ...learned, signIn: { state: signIn, at }, ...(balance === undefined ? {} : { balance: { usd: balance, updatedAt: at } }) };
  }
  return seed;
}

// The two other strategies have flags of their own (#925), off unless the phrase names them. "off" (#931): the accounts
// are saved as a period with the flag on left them, and settings.json is not written, so every flag is at its default
// (off): the owner turns it on in Settings › Advanced
Given(/^the app is open with Accounts v2( off|(?:, Alternating and Smart)? on) and these accounts, the last one first in priority:$/, async ({ e2e }, flags, table) => {
  await e2e.open();
  const workspace = engine('domains/workspace/workspace');
  const { writeConfig, writeState } = engine('domains/accounts/store');
  const ws = workspace.setupWorkspace(path.join(e2e.scratch, 'workspace'), { persist: false });
  e2e.accountsWorkspace = ws;
  const now = Date.now();
  const { recordCall } = engine('domains/accounts/ledger');
  const { accounts, limits, state, calls, signIns } = seedOf(table.hashes(), now, (name) => profileFolder(e2e, name));
  for (const { dir } of accounts.filter((a) => a.dir)) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, HISTORY), '{}\n');
  }
  for (const { provider, dir } of signIns) {
    const [file, content] = SIGN_IN_FILES[provider];
    fs.writeFileSync(path.join(dir, file), JSON.stringify(content));
  }
  const order = accounts.map((a) => a.id).reverse();
  await writeConfig(ws, { accounts, limits, order, importedAt: new Date(now).toISOString() }, { revision: 0 });
  await writeState(ws, { accounts: state }, { revision: 0 });
  for (const call of calls) await recordCall(ws, call);
  if (flags !== ' off') workspace.writeSettings(ws, { accountsV2: true, ...(flags.startsWith(',') && { accountsAlternating: true, accountsSmart: true }) });
  await e2e.window.reload();
  await e2e.window.waitForLoadState('domcontentloaded');
});

// More (#929) is found by its test id, not by its role: a tab at the end of the tab row today, it may become a menu
// button beside the tabs. Open: the tab's aria-selected, or More's aria-selected / aria-current while one of its
// tabs is shown. The row reads the visible tabs of the tab list, then More when it is shown
const moreOfTabs = (page) => visibleTestId(page, 'accounts-v2-tab-more');
const tabOrMore = (page, name) => (name === 'More'
  ? moreOfTabs(page)
  : page.getByRole('tab', { name, exact: true }).filter({ visible: true }));

Then('Agents and accounts has the tabs {string}, with {string} open', async ({ e2e }, names, open) => {
  const page = e2e.window;
  const isOpen = () => tabOrMore(page, open).first().evaluate((el) => el.getAttribute('aria-selected') === 'true'
    || !['false', null].includes(el.getAttribute('aria-current')));
  await expect.poll(isOpen, { timeout: LOAD_TIMEOUT, message: `"${open}" is the open tab` }).toBe(true);
  const shown = async () => {
    const tabs = await visibleTestId(page, 'accounts-v2-tabs').getByRole('tab').filter({ visible: true })
      .and(page.locator(':not([data-testid="accounts-v2-tab-more"])')).allTextContents();
    // an icon-only menu button names itself with aria-label
    const more = await moreOfTabs(page).evaluateAll((els) => els.map((el) => el.textContent.trim() || el.getAttribute('aria-label') || ''));
    return [...tabs, ...more].map((name) => name.trim());
  };
  await expect.poll(shown, { timeout: LOAD_TIMEOUT }).toEqual(names.split(',').map((name) => name.trim()));
});

// a table with no `state` column checks the names only (#931: accounts just imported, whose state the check of each
// folder decides). The import also adds a "System default" account per CLI signed in on its default folder
// (domains/accounts/import.js): the launch isolates HOME, but a CLI folder variable of this machine (CLAUDE_CONFIG_DIR,
// CODEX_HOME) reaches the app, so those rows are left out of a names-only table.
const SYSTEM_DEFAULT = 'System default';
Then('the accounts list reads, top to bottom:', async ({ e2e }, table) => {
  const rows = visibleTestId(e2e.window, 'accounts-v2-row');
  const expected = table.hashes();
  if (expected.length && !('state' in expected[0])) {
    const names = async () => (await rows.getByTestId('accounts-v2-name').allTextContents()).map((n) => n.trim()).filter((n) => n !== SYSTEM_DEFAULT);
    await expect.poll(names, { timeout: LOAD_TIMEOUT }).toEqual(expected.map((r) => r.account));
    return;
  }
  await expect(rows.getByTestId('accounts-v2-name')).toHaveText(expected.map((r) => r.account), { timeout: LOAD_TIMEOUT });
  if (expected.length && 'state' in expected[0]) await expect(rows.getByTestId('accounts-v2-state')).toHaveText(expected.map((r) => r.state));
});

// The distribution saved in accounts/config.json (#931): noted once, then compared, e.g. after Accounts v2 was turned
// off and on again
const DISTRIBUTION = ['order', 'strategy', 'policy', 'threshold', 'reserve', 'limits'];
const distributionOf = (e2e) => {
  const saved = savedConfig(e2e);
  return JSON.stringify(Object.fromEntries(DISTRIBUTION.map((key) => [key, saved[key] ?? null])));
};
Then(/^(?:I (note) the saved distribution of the accounts|the saved distribution of the accounts is the one I noted)$/, async ({ e2e }, note) => {
  if (note) {
    await expect.poll(() => savedConfig(e2e).order?.length ?? 0, { timeout: LOAD_TIMEOUT, message: 'accounts/config.json has an order' }).toBeGreaterThan(0);
    e2e.notedDistribution = distributionOf(e2e);
    return;
  }
  expect(e2e.notedDistribution, 'a distribution was noted before').toBeTruthy();
  await expect.poll(() => distributionOf(e2e), { timeout: LOAD_TIMEOUT }).toBe(e2e.notedDistribution);
});

When('the service pauses the account {string}', async ({ e2e }, name) => {
  const answer = await e2e.window.evaluate(async (id) => {
    try {
      const { revision } = await window.api.listAccounts();
      return await window.api.pauseAccount(revision, id);
    } catch (e) { return { thrown: String(e?.message || e) }; }
  }, accountId(name));
  expect(answer, 'window.api.pauseAccount').toMatchObject({ ok: true });
});

When('I choose {string} as the interval between attempts', async ({ e2e }, label) => {
  await visibleTestId(e2e.window, 'accounts-v2-interval').selectOption({ label });
});

// the file is replaced while it is saved: an unreadable moment is asked again
Then('the workspace keeps an interval of {int} minutes between attempts', async ({ e2e }, minutes) => {
  const file = path.join(e2e.scratch, 'workspace', 'settings.json');
  const saved = () => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')).accountCooldownMinutes; } catch { return null; }
  };
  await expect.poll(saved, { timeout: LOAD_TIMEOUT }).toBe(minutes);
});

When('I open the {string} tab of Agents and accounts', async ({ e2e }, name) => {
  const tab = e2e.window.getByRole('tab', { name, exact: true }).filter({ visible: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
});

Then('Agents and accounts says {string}', async ({ e2e }, text) => {
  await expect(e2e.window.getByText(text, { exact: true }).filter({ visible: true })).toBeVisible({ timeout: LOAD_TIMEOUT });
});

// ---- #929: a narrow page -----------------------------------------------------------------------------------------

// The width the window gave the accounts when it was resized, per window: the stacked cards are then checked against
// it, so a page that the Oracle narrows (not a window that shrinks) is what stacks them
const widthWhenResized = new WeakMap();
const accountsWidth = (page) => visibleTestId(page, 'accounts-v2-row').first().evaluate((row) => row.getBoundingClientRect().width);

// The window's content, as a person resizes it (the main window's minimum is 1100x700); the height stays
When('the window is {int} pixels wide', async ({ e2e }, width) => {
  const native = await e2e.app.browserWindow(e2e.window);
  await native.evaluate((win, w) => { win.setContentSize(w, win.getContentSize()[1]); }, width);
  await expect.poll(() => e2e.window.evaluate(() => window.innerWidth), { timeout: LOAD_TIMEOUT }).toBe(width);
  await expect(visibleTestId(e2e.window, 'accounts-v2-row').first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  widthWhenResized.set(e2e.window, { window: width, accounts: await accountsWidth(e2e.window) });
});

// Stacked cards: in each row the state is under the name, nothing passes the row's edge, and every button of the row
// is the element a click at its centre reaches (no Oracle or other panel over it). After a resize, the window kept its
// width and the accounts got narrower (the Oracle took the space). Rows of a table: the state is on the name's line,
// to its right
Then(/^the accounts are shown as (stacked cards|rows of a table)$/, async ({ e2e }, layout) => {
  const page = e2e.window;
  const rows = visibleTestId(page, 'accounts-v2-row');
  await expect(rows.first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  const stacked = layout === 'stacked cards';
  const check = async () => rows.evaluateAll((els, isStacked) => els.map((row) => {
    const name = row.querySelector('[data-testid="accounts-v2-name"]').getBoundingClientRect();
    const state = row.querySelector('[data-testid="accounts-v2-state"]').getBoundingClientRect();
    const below = state.top >= name.bottom - 1;
    const beside = state.left >= name.right && state.top < name.bottom && state.bottom > name.top;
    const inside = row.scrollWidth <= row.clientWidth + 1;
    if (!isStacked) return beside;
    const reachable = Array.from(row.querySelectorAll('button')).filter((b) => b.offsetParent !== null).every((b) => {
      b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return r.right <= window.innerWidth && !!hit && (hit === b || b.contains(hit));
    });
    return below && inside && reachable;
  }).every(Boolean), stacked);
  // the layout follows the page's width when it changes: it may take a frame or two
  await expect.poll(check, { timeout: LOAD_TIMEOUT, message: `every account row is laid out as ${layout}, its buttons reachable` }).toBe(true);
  const before = widthWhenResized.get(page);
  if (!stacked || !before) return;
  expect(await page.evaluate(() => window.innerWidth), 'the window kept its width').toBe(before.window);
  expect(await accountsWidth(page), `the accounts got narrower than the ${Math.round(before.accounts)} px the window gave them`).toBeLessThan(before.accounts);
  expect(await accountsWidth(page), 'the accounts have less than 900 px').toBeLessThan(900);
});

// The tabs that do not fit are in the menu of More (a tab or a menu button, found by its test id)
When('I open the More tab of Agents and accounts, which lists {string}, and choose {string}', async ({ e2e }, names, entry) => {
  const page = e2e.window;
  await expect(moreOfTabs(page)).toHaveAttribute('aria-haspopup', 'menu', { timeout: LOAD_TIMEOUT });
  await moreOfTabs(page).click({ timeout: LOAD_TIMEOUT });
  const menu = page.getByRole('menu').filter({ visible: true });
  await expect(menu.getByRole('menuitem')).toHaveText(names.split(',').map((name) => name.trim()), { timeout: LOAD_TIMEOUT });
  await menu.getByRole('menuitem', { name: entry, exact: true }).click();
  await expect(menu).toHaveCount(0);
});

// ---- #920: add an account and sign in ------------------------------------------------------------------------

// a made-up text in no provider's key format; a failure never prints it
const TEST_KEY = 'made-up-test-key-of-issue-920';
const termDock = (page) => page.getByRole('region', { name: 'Terminals', exact: true });

When('I add the {string} subscription {string} and sign in', async ({ e2e }, provider, name) => {
  const page = e2e.window;
  await visibleTestId(page, 'accounts-v2-add').click({ timeout: LOAD_TIMEOUT });
  const form = visibleTestId(page, 'accounts-v2-form');
  await form.getByTestId('accounts-v2-form-provider').selectOption(provider);
  await form.getByTestId('accounts-v2-form-type').selectOption('subscription');
  await form.getByTestId('accounts-v2-form-name').fill(name);
  await form.getByRole('button', { name: 'Add and sign in', exact: true }).click();
});

Then('the sign-in notice names {string} and says to close the terminal', async ({ e2e }, name) => {
  const notice = visibleTestId(e2e.window, 'accounts-v2-signing-in');
  await expect(notice).toContainText(name, { timeout: LOAD_TIMEOUT });
  await expect(notice).toContainText(/close the terminal/i);
});

When('I type a test key in the terminal and close it', async ({ e2e }) => {
  const page = e2e.window;
  const input = termDock(page).getByTestId('term-pane').filter({ visible: true }).getByRole('textbox', { name: 'Terminal input' });
  await input.focus();
  await expect(input).toBeFocused();
  await page.keyboard.type(TEST_KEY);
  await page.keyboard.press('Enter');
  await termDock(page).getByRole('tab', { selected: true }).getByRole('button', { name: 'Close', exact: true }).click();
  await expect(termDock(page)).toBeHidden({ timeout: LOAD_TIMEOUT });
});

Then('the sign-in of {string} is over, and its row offers {string}', async ({ e2e }, name, action) => {
  const page = e2e.window;
  await expect(visibleTestId(page, 'accounts-v2-signing-in')).toHaveCount(0, { timeout: LOAD_TIMEOUT });
  const row = visibleTestId(page, 'accounts-v2-row').filter({ has: page.getByText(name, { exact: true }) });
  await expect(row.getByRole('button', { name: action })).toBeEnabled({ timeout: LOAD_TIMEOUT });
});

// The files under `dir` that hold `text`. A file that goes away meanwhile holds nothing; SQLite's -shm is an index of
// its -wal, locked while the app is open
function filesWith(dir, text) {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.endsWith('-shm'))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => {
      try { return fs.readFileSync(file).includes(text); } catch (e) {
        if (e.code === 'ENOENT') return false;
        throw e;
      }
    });
}

// The name proves that the search reads what the app saved
Then('the workspace and its runs keep the account {string} and no test key', async ({ e2e }, name) => {
  const workspace = path.join(e2e.scratch, 'workspace');
  expect(fs.existsSync(path.join(workspace, 'runs')), 'the runs folder is searched too').toBe(true);
  expect(filesWith(workspace, name)).toContain(configFile(e2e));
  expect(filesWith(workspace, TEST_KEY), 'the files that hold the test key').toEqual([]);
});

// ---- #921: pause, rename and remove --------------------------------------------------------------------------


async function chooseInMenu(page, name, entry) {
  const opener = rowOf(page, name).getByRole('button', { name }).and(page.locator('[aria-haspopup="menu"]'));
  await opener.click({ timeout: LOAD_TIMEOUT });
  await page.getByRole('menu').filter({ visible: true }).getByRole('menuitem', { name: entry, exact: true }).click();
}

const EXPANDER = 'the expander'; // the button of #922, whose words are free: it is found by its test id

// A button of the row, or an option of its radio control (#922): the kit's .seg hides the radio itself, so its label
// is what the owner clicks
When('I press {string} on the row of the account {string}', async ({ e2e }, action, name) => {
  const row = rowOf(e2e.window, name);
  const option = row.locator('label').filter({ has: e2e.window.getByRole('radio', { name: action, exact: true }) });
  const button = action === EXPANDER
    ? row.getByRole('button', { name }).and(e2e.window.getByTestId('accounts-v2-usage-toggle'))
    : row.getByRole('button', { name: action });
  await button.or(option).click({ timeout: LOAD_TIMEOUT });
});

When('I rename the account {string} to {string}', async ({ e2e }, name, newName) => {
  const page = e2e.window;
  await chooseInMenu(page, name, 'Rename');
  const dialog = page.getByRole('dialog').filter({ visible: true }).filter({ has: page.getByRole('textbox') });
  await expect(dialog.getByRole('textbox')).toHaveValue(name);
  await dialog.getByRole('textbox').fill(newName);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0, { timeout: LOAD_TIMEOUT });
  await expect(rowOf(page, newName)).toBeVisible({ timeout: LOAD_TIMEOUT });
});

When('I ask to remove the account {string} and confirm', async ({ e2e }, name) => {
  const page = e2e.window;
  await chooseInMenu(page, name, 'Remove');
  const confirm = page.getByTestId('confirm-modal');
  await expect(confirm).toContainText(name);
  await confirm.getByRole('button').filter({ hasNotText: /^\s*Cancel\s*$/ }).click();
  await expect(confirm).toBeHidden();
});

Then('the folder of the removed account {string} still has its files', async ({ e2e }, name) => {
  const saved = JSON.parse(fs.readFileSync(configFile(e2e), 'utf8')).accounts.map((a) => a.id);
  expect(saved).not.toContain(accountId(name));
  expect(fs.readdirSync(profileFolder(e2e, name))).toContain(HISTORY);
});

// ---- #922: the week and the 5 hours of a subscription ---------------------------------------------------------

Then('the use of {string} shows {string}, an official {string} left, {string} tokens and these models, most used first:', async ({ e2e }, name, label, left, total, table) => {
  const row = rowOf(e2e.window, name);
  await expect(row.getByTestId('accounts-v2-usage-toggle')).toHaveAttribute('aria-expanded', 'true', { timeout: LOAD_TIMEOUT });
  const usage = row.getByTestId('accounts-v2-usage');
  await expect(usage.getByRole('radio', { name: label, exact: true })).toBeChecked({ timeout: LOAD_TIMEOUT });
  await expect(usage.getByTestId('accounts-v2-usage-left')).toContainText(left);
  await expect(usage).toContainText(/official/i);
  await expect(usage.getByTestId('accounts-v2-usage-total')).toContainText(total);
  const models = usage.getByTestId('accounts-v2-usage-model');
  const expected = table.hashes();
  await expect(models).toHaveCount(expected.length);
  for (const [n, { model, tokens, share }] of expected.entries()) {
    for (const text of [model, tokens, share]) await expect(models.nth(n)).toContainText(text);
  }
});

// ---- #923: what an API account spent, and its balance ------------------------------------------------------------

const detailsOf = (page, name) => rowOf(page, name).getByTestId('accounts-v2-usage').filter({ visible: true });

Then('the details of {string} show these periods, with an official source:', async ({ e2e }, name, table) => {
  const periods = detailsOf(e2e.window, name).getByTestId('accounts-v2-usage-period');
  const expected = table.hashes();
  await expect(periods).toHaveCount(expected.length, { timeout: LOAD_TIMEOUT });
  for (const [n, { period, spent, cap, left }] of expected.entries()) {
    await expect(periods.nth(n)).toHaveAttribute('data-period', period);
    for (const text of [spent, cap, left, /official/i]) await expect(periods.nth(n)).toContainText(text);
  }
});

Then('the details of {string} show {string} tokens and {string} today, with these models, most used first:', async ({ e2e }, name, tokens, usd, table) => {
  const details = detailsOf(e2e.window, name);
  const total = details.getByTestId('accounts-v2-usage-total');
  for (const text of [tokens, usd]) await expect(total).toContainText(text, { timeout: LOAD_TIMEOUT });
  const models = details.getByTestId('accounts-v2-usage-model');
  const expected = table.hashes();
  await expect(models).toHaveCount(expected.length);
  for (const [n, row] of expected.entries()) {
    for (const text of [row.model, row.tokens, row.share, row.cost]) await expect(models.nth(n)).toContainText(text);
  }
});

Then('the details of {string} show an estimated balance of {string} and a minimum to keep of {string}', async ({ e2e }, name, usd, minimum) => {
  const balance = detailsOf(e2e.window, name).getByTestId('accounts-v2-usage-balance');
  for (const text of [usd, /estimate/i, /minimum to keep/i, minimum]) await expect(balance).toContainText(text, { timeout: LOAD_TIMEOUT });
});

When('I update the balance of the account {string} to {string}', async ({ e2e }, name, amount) => {
  const page = e2e.window;
  const opener = detailsOf(page, name).getByRole('button', { name: 'Update balance' });
  await opener.click({ timeout: LOAD_TIMEOUT });
  const dialog = page.getByRole('dialog').filter({ visible: true }).filter({ has: page.getByRole('textbox') });
  await expect(dialog).toContainText(/estimate/i);
  await expect(dialog.getByRole('textbox')).toHaveValue('');
  await dialog.getByRole('textbox').fill(amount);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0, { timeout: LOAD_TIMEOUT });
  await expect(opener).toBeFocused();
});

// A made-up line of the ledger: no model is called. The page is told of no line written from outside, so it shows it
// when the list is read again
When('a made-up call of the account {string} that cost {float} dollars is recorded', async ({ e2e }, name, usd) => {
  const { recordCall } = engine('domains/accounts/ledger');
  await recordCall(e2e.accountsWorkspace, {
    id: 'made-up-call-923', time: new Date().toISOString(), accountId: accountId(name), model: 'claude-sonnet-5-5', tokens: { input: 900, output: 100 }, usd,
  });
});

// The run as another process of the app records it: an open session on the account, and an owner that is alive. The
// owner is a Node process that only waits: it ends with the scenario (After), or with this worker (its stdin closes).
When('a real run of another live process is using the account {string}', async ({ e2e }, name) => {
  const id = accountId(name);
  e2e.savedAccounts = fs.readFileSync(configFile(e2e), 'utf8');
  const { provider } = JSON.parse(e2e.savedAccounts).accounts.find((a) => a.id === id);
  e2e.otherProcess = spawn(process.execPath, ['-e', 'process.stdin.resume()'], { stdio: ['pipe', 'ignore', 'ignore'] });
  const runId = '20261217-100000-0000921a';
  const ts = new Date().toISOString();
  const session = {
    id: 's1', agent: 'developer', provider, model: 'm', status: 'idle', opened_at: ts, closed_at: null,
    turns: 1, tokens: { input: 1, output: 1 }, cost_usd: 0, account: name, account_id: id,
  };
  const events = [
    { type: 'workflow.started', workflow: 'w', file: 'w.yaml', inputs: {}, mock: false },
    { type: 'session.opened', session_id: 's1', session },
  ];
  const dir = path.join(e2e.scratch, 'workspace', 'runs', runId);
  fs.mkdirSync(dir, { recursive: true });
  // a heartbeat ahead of the clock never goes stale during the scenario: the process decides
  fs.writeFileSync(path.join(dir, 'owner.json'), JSON.stringify({ pid: e2e.otherProcess.pid, host: os.hostname(), started_at: ts, heartbeat_at: new Date(Date.now() + 6 * HOUR).toISOString() }));
  fs.writeFileSync(path.join(dir, 'events.jsonl'), `${events.map((e, i) => JSON.stringify({ seq: i + 1, run_id: runId, ts, ...e })).join('\n')}\n`);
});

After({ tags: '@issue-921' }, async ({ e2e }) => { e2e.otherProcess?.kill(); });

Then('the removal of {string} is refused because of the run, and the saved accounts are unchanged', async ({ e2e }, name) => {
  const panel = e2e.window.getByRole('tabpanel', { name: 'Accounts', exact: true });
  const notice = panel.getByRole('alert').or(panel.getByRole('status')).filter({ visible: true }).filter({ hasText: new RegExp(`\\b${name}\\b`) });
  await expect(notice.first()).toContainText(/\brun\b/i, { timeout: LOAD_TIMEOUT });
  expect(fs.readFileSync(configFile(e2e), 'utf8')).toBe(e2e.savedAccounts);
});

// ---- #931: the experimental features of Settings › Advanced ---------------------------------------------------------

// Each switch, by the name the owner reads: its test id and the setting of settings.json it saves
const EXPERIMENTAL = {
  'Accounts v2': { id: 'accounts-v2', key: 'accountsV2' },
  Alternating: { id: 'alternating', key: 'accountsAlternating' },
  Smart: { id: 'smart', key: 'accountsSmart' },
};
const featureOf = (name) => {
  if (!EXPERIMENTAL[name]) throw new Error(`no experimental feature "${name}" (known: ${Object.keys(EXPERIMENTAL).join(', ')})`);
  return EXPERIMENTAL[name];
};
const advancedPage = (page) => page.locator('[data-spage="advanced"]').filter({ visible: true });
const experimentalGroup = (page) => advancedPage(page).getByTestId('settings-experimental');
const switchOf = (page, name) => experimentalGroup(page).getByTestId(`settings-experimental-${featureOf(name).id}`);
const reasonOf = (page, name) => experimentalGroup(page).getByTestId(`settings-experimental-reason-${featureOf(name).id}`);
const listOf = (names) => names.split(',').map((name) => name.trim());
// the saved value: a setting never written (or no settings.json yet) is off. The file is replaced while it is saved: an
// unreadable moment gives null, and a poll asks again
const savedFlag = (e2e, name) => {
  const file = path.join(e2e.scratch, 'workspace', 'settings.json');
  if (!fs.existsSync(file)) return false;
  try { return JSON.parse(fs.readFileSync(file, 'utf8'))[featureOf(name).key] === true; } catch { return null; }
};

Then('the experimental features of Advanced are {string}, all off, with a Beta badge on {string} and a note that runs in progress keep the value they started with', async ({ e2e }, names, beta) => {
  const page = e2e.window;
  const group = experimentalGroup(page);
  await expect(group).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(group).toContainText('Experimental features');
  const expected = listOf(names);
  const ids = expected.map((name) => `settings-experimental-${featureOf(name).id}`);
  const inOrder = await group.locator(Object.values(EXPERIMENTAL).map(({ id }) => `[data-testid="settings-experimental-${id}"]`).join(', '))
    .evaluateAll((els) => els.map((el) => el.dataset.testid));
  expect(inOrder, 'the switches, top to bottom').toEqual(ids);
  for (const name of expected) {
    await expect.soft(switchOf(page, name)).toHaveAccessibleName(new RegExp(`\\b${name}\\b`));
    await expect.soft(switchOf(page, name)).not.toBeChecked();
    await expect.poll(() => savedFlag(e2e, name), { message: `${name} is off in settings.json` }).toBe(false);
  }
  const badged = listOf(beta);
  await expect.soft(group.getByTestId('settings-experimental-beta').filter({ visible: true })).toHaveCount(badged.length);
  for (const name of expected) {
    const hasBadge = await switchOf(page, name).evaluate((el) => {
      const label = el.closest('label') || (el.id && document.querySelector(`label[for="${el.id}"]`));
      return !!label && !!label.querySelector('[data-testid="settings-experimental-beta"]');
    });
    expect.soft(hasBadge, `${name} ${badged.includes(name) ? 'has' : 'has no'} Beta badge`).toBe(badged.includes(name));
  }
  const note = advancedPage(page).getByTestId('settings-experimental-note');
  await expect.soft(note).toContainText(/in progress/i);
  await expect.soft(note).toContainText(/start/i);
});

// Turned as the owner does, by the switch's label (the kit's switch may hide the input itself). It is first in the
// other position, so the step really turns it
When(/^I turn (on|off) the experimental feature "([^"]+)"$/, async ({ e2e }, to, name) => {
  const page = e2e.window;
  const input = switchOf(page, name);
  if (to === 'on') await expect(input).not.toBeChecked({ timeout: LOAD_TIMEOUT });
  else await expect(input).toBeChecked({ timeout: LOAD_TIMEOUT });
  await expect(input).toBeEnabled();
  await page.locator('label').filter({ has: input }).or(input).first().click();
});

// The switch on screen and the value saved in settings.json. Changeable: enabled, with no reason shown. Disabled: the
// reason says why. Refused: the switch went back on and the service's refusal is shown
Then(/^the experimental feature "([^"]+)" is (on|off), (and can be changed|disabled, saying it needs Accounts v2|disabled, saying an account is in exclusive use|the change refused because an account is in exclusive use)$/, async ({ e2e }, name, state, how) => {
  const page = e2e.window;
  const input = switchOf(page, name);
  const on = state === 'on';
  if (on) await expect(input).toBeChecked({ timeout: LOAD_TIMEOUT });
  else await expect(input).not.toBeChecked({ timeout: LOAD_TIMEOUT });
  await expect.poll(() => savedFlag(e2e, name), { timeout: LOAD_TIMEOUT, message: `${name} is ${state} in settings.json` }).toBe(on);
  if (how === 'and can be changed') {
    await expect.soft(input).toBeEnabled();
    await expect.soft(reasonOf(page, name)).toBeHidden();
    return;
  }
  if (how.startsWith('the change refused')) {
    await expect.soft(experimentalGroup(page).getByTestId('settings-experimental-error')).toContainText(/exclusive use/i, { timeout: LOAD_TIMEOUT });
    return;
  }
  await expect.soft(input).toBeDisabled({ timeout: LOAD_TIMEOUT });
  await expect.soft(reasonOf(page, name)).toContainText(how.endsWith('Accounts v2') ? /Accounts v2/ : /exclusive use/i, { timeout: LOAD_TIMEOUT });
});
