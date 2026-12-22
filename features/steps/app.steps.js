// Steps of features/app.feature, features/settings.feature and features/navigation.feature (#222,
// #254, #264): open the app, move through the menu (#622: the bar of areas and the menu beside it,
// features/support/area-menu.js), the header and the Oracle updates, the Workflows screen's tabs, Settings
// (#276: Execution's Memory guard group), the failed app update banner (#279), the Pipelines tab's
// cards (fronts/build/features/pipelines.feature, #378), the window kept on the app's page (#466), Settings ›
// About's warning when the app was started without Chromium's sandbox (#476), the app's log (#76).
// Locators are roles and data-testid only (skills/ui-conventions).

const fs = require('fs');
const path = require('path');
const { expect } = require('@playwright/test');
const { VISUAL_NOW } = require('../support/fixed-clock');
const { Given, When, Then } = require('./fixtures');
const { LOAD_TIMEOUT, runScreenStatus, demoProjectStart } = require('../support/run-screen');
const { openSettingsSection } = require('../support/settings-sections');
const { FEATURE } = require('../support/workflows');

const root = path.join(__dirname, '..', '..');
const {
  SIDEBAR_ALIASES, areaIds, areaItem, areaMenu, eachScreen, entryName, escapeRe, findScreen, openScreen, rail, railArea,
} = require('../support/area-menu');

const header = (page) => page.getByRole('banner');
const workflowsTabs = (page) => page.getByRole('tablist', { name: 'Workflows', exact: true });
const list = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);

// The project selector above the navigation opens a dialog with the projects and their actions.
const projectSelector = (page) => page.getByTestId('project-selector').filter({ visible: true });

Given('the app is open', async ({ e2e }) => {
  await e2e.open();
});

// the visual scenarios' opening: they render at a fixed clock, never the real one (#362)
Given('the app is open in the {word} theme', async ({ e2e }, theme) => {
  await e2e.open({ theme, now: VISUAL_NOW });
});

// #622: opens the area that holds the screen, then the screen (SIDEBAR_ALIASES for the old menu's names)
When('I open {string} in the sidebar', async ({ e2e }, name) => {
  await openScreen(e2e.window, name);
});

When('I reload the app', async ({ e2e }) => {
  await e2e.window.reload();
  await e2e.window.waitForLoadState('domcontentloaded');
});

// #85, #87: a workspace that never saved a setting. The demo seed writes settings.json with every
// default merged in (packages/engine/domains/workspace/settings.js writeSettings), so the key is taken
// out of the file; the Night watch permissions are their own file (oracle/night-permissions.json, not
// written by the demo seed). Then the page reloads so the renderer reads the workspace again.
const NEVER_SAVED = {
  'base check setting': (ws) => {
    const file = path.join(ws, 'settings.json');
    const settings = JSON.parse(fs.readFileSync(file, 'utf8'));
    delete settings.baseCheck;
    fs.writeFileSync(file, JSON.stringify(settings, null, 2));
  },
  // #129: the memory guard's default (off) comes from DEFAULT_SETTINGS, not from the seed's file
  'memory guard setting': (ws) => {
    const file = path.join(ws, 'settings.json');
    const settings = JSON.parse(fs.readFileSync(file, 'utf8'));
    delete settings.memoryGuard;
    fs.writeFileSync(file, JSON.stringify(settings, null, 2));
  },
  'Night watch permissions': (ws) => fs.rmSync(path.join(ws, 'oracle', 'night-permissions.json'), { force: true }),
};
Given('the workspace never saved its {string}', async ({ e2e }, what) => {
  const forget = NEVER_SAVED[what];
  if (!forget) throw new Error(`no "never saved" seeding for "${what}" (known: ${Object.keys(NEVER_SAVED).join(', ')})`);
  forget(path.join(e2e.scratch, 'workspace'));
  await e2e.window.reload();
  await e2e.window.waitForLoadState('domcontentloaded');
});

// #220: a soft assertion: a journey's independent checks (the "app opens" journey lists the entries in
// turn) all show in the report, not only the first that fails. #622: a screen of some area's menu (Home,
// Projects and Settings: their area's button in the bar, SIDEBAR_ALIASES)
Then('the sidebar offers {string}', async ({ e2e }, name) => {
  const page = e2e.window;
  const alias = SIDEBAR_ALIASES[name] || {};
  if (alias.area) {
    await areaIds(page);
    await expect.soft(rail(page).getByTestId(`rail-${alias.area}`), `the area "${name}" in the bar`).toBeVisible();
    return;
  }
  expect.soft(await findScreen(page, alias.item || name), `a screen "${name}" in an area of the bar`).not.toBeNull();
});

// #622: no area's menu holds a screen by that name (the bar's own buttons, the Oracle and the notices, are
// panels, not screens)
Then('the sidebar does not offer {string}', async ({ e2e }, name) => {
  expect(await findScreen(e2e.window, name), `no area of the bar holds a screen "${name}"`).toBeNull();
});

// #412: the run's status is on the Run screen's tab row (run-screen-status), no longer in the header.
// The status id (#266: the pill reads "Running", "Paused"…; its id stays in data-status). "idle": no
// run is on screen, or the one shown is idle.
Then('the run status shows {string}', async ({ e2e }, text) => {
  const page = e2e.window;
  await expect(rail(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
  const shown = page.getByTestId('run-screen-status').filter({ visible: true });
  if (text === 'idle' && !(await shown.count())) return;
  // soft (#220): a journey's later checks still report when the status is wrong
  await expect.soft(runScreenStatus(page)).toHaveAttribute('data-status', text, { timeout: LOAD_TIMEOUT });
});

// #412: no Start in the header; the Start panel opens from Projects › a project's page › "Start workflow"
Then('the Start a workflow button is enabled', async ({ e2e }) => {
  await expect(await demoProjectStart(e2e)).toBeEnabled({ timeout: LOAD_TIMEOUT });
});

When('I open the {string} settings tab', async ({ e2e }, name) => {
  // a section of Settings, by its label: an item of the sidebar, or of the compact select while it is collapsed (#984)
  await openSettingsSection(e2e.window, name);
});

// ---- Settings › Execution › Memory guard (#276) -------------------------------------------------------
// data-testids: memory-guard-enabled (checkbox), memory-guard-limit / memory-guard-floor (number
// inputs), memory-guard-limit-hint ("(8.0 GB on this machine)"). A field saves on change, like the
// rest of the Execution tab: setting a value fills it and leaves it (Tab).

const memoryGuard = (page, field) => page.getByTestId(`memory-guard-${field}`);

Then('the memory guard is on', async ({ e2e }) => {
  await expect(memoryGuard(e2e.window, 'enabled')).toBeChecked();
});

// field: limit | floor
Then("the memory guard's {word} is {int}", async ({ e2e }, field, value) => {
  await expect(memoryGuard(e2e.window, field)).toHaveValue(String(value));
});

When("I set the memory guard's {word} to {int}", async ({ e2e }, field, value) => {
  const input = memoryGuard(e2e.window, field);
  await input.fill(String(value));
  await input.press('Tab');
});

// the hint's GB figure is the limit's share of this machine's RAM (GiB or GB, one decimal)
Then("the memory guard's hint gives its limit in GB for this machine", async ({ e2e }) => {
  const os = require('os');
  const page = e2e.window;
  const limit = Number(await memoryGuard(page, 'limit').inputValue());
  const hint = memoryGuard(page, 'limit-hint');
  await expect(hint).toHaveText(/\d+(\.\d+)?\s*GB/);
  const shown = Number((await hint.innerText()).match(/(\d+(?:\.\d+)?)\s*GB/)[1]);
  const bytes = (os.totalmem() * limit) / 100;
  expect(shown).toBeGreaterThanOrEqual(Math.floor((bytes / 1024 ** 3) * 10) / 10 - 0.1);
  expect(shown).toBeLessThanOrEqual(Math.ceil((bytes / 1e9) * 10) / 10 + 0.1);
});

// the field's error state: aria-invalid, an error/invalid class, or the input's own :invalid
Then("the memory guard's {word} field shows an error", async ({ e2e }, field) => {
  const input = memoryGuard(e2e.window, field);
  await expect.poll(() => input.evaluate((el) => el.getAttribute('aria-invalid') === 'true'
    || /\b(error|invalid)\b/.test(el.className) || el.matches(':invalid'))).toBe(true);
});

// ---- the menu by the flow (#254), in the bar of areas (#622) -------------------------------------------

// | entry | items |: an entry is an area of the bar (its screens comma-separated, in that order in its menu;
// others may sit between them) or, with no items, an area's button alone; the entries follow each other
// top to bottom in the bar in the table's order
Then('the sidebar reads, top to bottom:', async ({ e2e }, table) => {
  const page = e2e.window;
  await areaIds(page);
  let lastY = -Infinity;
  for (const row of table.hashes()) {
    const button = railArea(page, row.entry);
    await expect(button, `the area "${row.entry}" in the bar`).toBeVisible();
    const box = await button.boundingBox();
    expect(box.y, `"${row.entry}" comes under the area above it`).toBeGreaterThan(lastY);
    lastY = box.y;
    const items = list(row.items);
    if (!items.length) continue;
    await button.click();
    await expect(areaMenu(page), `the menu of "${row.entry}"`).toHaveAttribute('aria-label', row.entry);
    let lastItem = -Infinity;
    for (const item of items) {
      const entry = areaItem(page, item);
      await expect(entry, `"${item}" in the menu of "${row.entry}"`).toBeVisible();
      const at = await entry.boundingBox();
      expect(at.y, `"${item}" comes after the screen above it in "${row.entry}"`).toBeGreaterThan(lastItem);
      lastItem = at.y;
    }
  }
});

// ---- the bar of areas and its menus (#622; locators: see SIDEBAR_ALIASES above) -----------------------

// The rail's buttons top to bottom, each by data-testid and with an accessible name.
Then('the bar of areas holds, top to bottom, {string}', async ({ e2e }, names) => {
  const page = e2e.window;
  let lastY = -Infinity;
  for (const name of list(names)) {
    const button = rail(page).getByTestId(`rail-${name.toLowerCase()}`);
    await expect(button, `the bar's "${name}"`).toBeVisible({ timeout: LOAD_TIMEOUT });
    await expect(button, `the bar's "${name}" has a name`).toHaveAccessibleName(/\S/);
    const box = await button.boundingBox();
    expect(box.y, `"${name}" comes under the button above it`).toBeGreaterThan(lastY);
    lastY = box.y;
  }
});

// Each area opens its menu, which lists the named screens in order.
Then('the navigation offers its shared controls and each area opens its menu:', async ({ e2e }, table) => {
  const page = e2e.window;
  await expect(rail(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
  for (const row of table.hashes()) {
    await railArea(page, row.area).click();
    const menu = areaMenu(page);
    await expect(menu, `the menu of "${row.area}"`).toHaveAttribute('aria-label', row.area);
    await expect(menu.getByRole('heading', { name: row.area, exact: true }), `the menu of "${row.area}" is titled`).toBeVisible();
    let lastY = -Infinity;
    for (const screen of list(row.screens)) {
      const item = areaItem(page, screen);
      await expect(item, `"${screen}" in the menu of "${row.area}"`).toBeVisible();
      const box = await item.boundingBox();
      expect(box.y, `"${screen}" comes after the screen above it in "${row.area}"`).toBeGreaterThan(lastY);
      lastY = box.y;
    }
  }
  await checkSharedNavigation(page);
});

async function checkSharedNavigation(page) {
  const picker = projectSelector(page);
  await expect(picker).toHaveCount(1);
  await expect(areaMenu(page).getByTestId('project-selector')).toHaveCount(0);
  const project = await picker.boundingBox();
  const areas = await rail(page).boundingBox();
  expect(project.y + project.height).toBeLessThanOrEqual(areas.y);

  const menu = areaMenu(page);
  const trigger = menu.getByTestId('sidebar-oracle');
  await expect(trigger).toHaveAccessibleName(/Oracle/);
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  const oracle = page.getByRole('complementary', { name: 'Oracle', exact: true });
  await expect(oracle.getByTestId('oracle-activity')).toHaveAttribute('aria-pressed', 'true');
  await expect(oracle.getByTestId('oracle-conversation')).toBeVisible();
  await oracle.getByTestId('oracle-close').click();
  await expect(trigger).toBeFocused();
  await expect(oracle).toBeHidden();
}

// keyboard: Up/Down move between the bar's buttons
Then('the {word} arrow on the {string} area of the bar moves the focus to {string}', async ({ e2e }, key, from, to) => {
  const page = e2e.window;
  await railArea(page, from).focus();
  await page.keyboard.press(`Arrow${key}`);
  await expect(railArea(page, to)).toBeFocused();
});

// the screen is open and its area is the current one: the area's button in the bar (the only one) and the
// screen in the menu beside it
Then('the {string} screen is open in the {string} area', async ({ e2e }, screen, area) => {
  const page = e2e.window;
  await expect(railArea(page, area), `"${area}" is the current area`).toHaveAttribute('aria-current', 'true', { timeout: LOAD_TIMEOUT });
  await expect(rail(page).locator('[aria-current="true"]'), 'one current area').toHaveCount(1);
  await expect(areaMenu(page)).toHaveAttribute('aria-label', area);
  await expect(areaItem(page, screen), `"${screen}" is the open screen`).toHaveAttribute('aria-current', 'page');
});

When('I choose the project {string} beside the menu', async ({ e2e }, name) => {
  const page = e2e.window;
  await projectSelector(page).click();
  await page.getByRole('listbox').filter({ visible: true })
    .getByRole('option', { name, exact: true }).click();
  await expect(projectSelector(page)).toHaveAttribute('title', name);
});

// the selector names its project: "Project: <name>. Change project"
Then('the project beside the menu is {string}', async ({ e2e }, name) => {
  await expect(projectSelector(e2e.window)).toHaveAttribute('aria-label', new RegExp(`:\\s*${escapeRe(name)}\\.`), { timeout: LOAD_TIMEOUT });
});

Then('the Workflows screen is on its {string} tab', async ({ e2e }, name) => {
  await expect(workflowsTabs(e2e.window).getByRole('tab', { name, exact: true })).toHaveAttribute('aria-selected', 'true');
});

// ---- the Pipelines tab's cards (#378: the bundled release-then-refactors pipeline) ---------------------
// A pipeline card is data-testid="pipeline-card" with data-pipe="<file name>" (its display name is
// not fixed); its description data-testid="pipeline-description"; each stage data-testid="pipeline-stage"
// (a workflow's carries data-goto="<workflow file>", the Product Owner's reads "Product Owner").
const LIST_TIMEOUT = 30000;
const pipelineCard = (page, file) => page.locator(`[data-testid="pipeline-card"][data-pipe="${file}"]`).filter({ visible: true });

Then('the Pipelines tab lists the pipeline {string}', async ({ e2e }, file) => {
  await expect(pipelineCard(e2e.window, file)).toHaveCount(1, { timeout: LIST_TIMEOUT });
});

Then('the pipeline {string} runs {string}, then {string}, then the Product Owner', async ({ e2e }, file, first, second) => {
  const stages = pipelineCard(e2e.window, file).getByTestId('pipeline-stage');
  await expect.soft(stages).toHaveCount(3);
  await expect.soft(stages.nth(0)).toHaveAttribute('data-goto', first);
  await expect.soft(stages.nth(1)).toHaveAttribute('data-goto', second);
  await expect.soft(stages.nth(2)).toContainText('Product Owner');
});

// #631: a removed bundled pipeline; the tab is loaded (some pipeline card shows) before checking it is absent
Then('the Pipelines tab does not list the pipeline {string}', async ({ e2e }, file) => {
  await expect(e2e.window.getByTestId('pipeline-card').filter({ visible: true }).first()).toBeVisible({ timeout: LIST_TIMEOUT });
  await expect.soft(pipelineCard(e2e.window, file)).toHaveCount(0);
});

// the description says the analysis is a real model call and gives a cost estimate (an amount in dollars)
Then('the description of the pipeline {string} says {string} and gives a cost estimate', async ({ e2e }, file, text) => {
  const description = pipelineCard(e2e.window, file).getByTestId('pipeline-description');
  await expect(description).toContainText(new RegExp(escapeRe(text), 'i'));
  await expect(description).toContainText(/\$\s?\d|\d(\.\d+)?\s*(USD|dollars?)\b/i);
});

// ---- project fixtures and Oracle notifications (#254) --------------------------------------

// A project with its own synced backlog of one open issue, added to the scratch workspace (`patch`: its
// other settings, `files`: files of its folder); the app reloads to read the project list again
async function addProject(e2e, name, title, { patch = {}, files = {} } = {}) {
  const workspace = require(path.join(root, 'packages', 'engine', 'domains', 'workspace', 'workspace'));
  const projects = require(path.join(root, 'packages', 'engine', 'domains', 'project', 'projects'));
  const { taskProgress } = require(path.join(root, 'packages', 'engine', 'domains', 'backlog', 'backlog'));
  const ws = workspace.setupWorkspace(path.join(e2e.scratch, 'workspace'), { persist: false });
  const repo = `https://github.com/example/${name}`;
  const created = await projects.createProject(ws.projects, { name, description: 'A second project (simulated data)' });
  const project = projects.updateProject(ws.projects, created.id, { repo, ...patch });
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(project.folder, { recursive: true });
    fs.writeFileSync(path.join(project.folder, file), text);
  }
  const now = new Date().toISOString();
  const issue = { number: 1, title, state: 'open', labels: [], body: '', url: `${repo}/issues/1`, author: 'octocat', assignees: [], tasks: taskProgress(''), createdAt: now, updatedAt: now };
  fs.mkdirSync(ws.backlog, { recursive: true });
  fs.writeFileSync(path.join(ws.backlog, `${project.id}.json`), JSON.stringify({ projectId: project.id, platform: 'github', repo, syncedAt: now, issues: [issue], epics: [], epicsError: null }, null, 2));
  await e2e.window.reload();
  await e2e.window.waitForLoadState('domcontentloaded');
}

Given('the workspace has a second project {string} whose backlog has the open issue {string}', async ({ e2e }, name, title) => {
  await addProject(e2e, name, title);
});

// #290: a second project (e.g. a documents repository) whose repository's visibility, as read from its platform
// (#158's repoVisibility), is "public" or "private"
Given('the workspace has a second project {string} whose repository is {word}', async ({ e2e }, name, visibility) => {
  if (!['public', 'private'].includes(visibility)) throw new Error(`"whose repository is ${visibility}": expected "public" or "private"`);
  await addProject(e2e, name, 'Write the first intent', {
    patch: { repoVisibility: { value: visibility, repo: `https://github.com/example/${name}` } },
  });
});

// #785: what the wizard saves for a Rust service the owner cannot push to (the issue's ai-memory): kind
// backend, the variant fork-code on its Feature workflow, its fork; its Cargo.toml gives the detected test
// command, "cargo test"
Given('the workspace has a backend fork project {string} whose backlog has the open issue {string}', async ({ e2e }, name, title) => {
  await addProject(e2e, name, title, {
    patch: {
      kind: 'backend',
      workflows: [{ name: FEATURE.name, origin: 'bundled', category: 'build', variant: 'fork-code' }],
      defaultWorkflow: FEATURE.name,
      fork: { url: `https://github.com/owner/${name}`, upstream: `https://github.com/example/${name}` },
    },
    files: { 'Cargo.toml': `[package]\nname = "${name}"\nversion = "0.1.0"\n` },
  });
});

When('I open Notifications in the Oracle updates', async ({ e2e }) => {
  const page = e2e.window;
  const oracle = page.getByRole('complementary', { name: 'Oracle', exact: true });
  if (!await oracle.isVisible()) {
    await page.getByTestId('sidebar-oracle').or(page.getByTestId('rail-oracle')).filter({ visible: true }).click();
  }
  await expect(oracle.getByTestId('oracle-activity')).toHaveAttribute('aria-pressed', 'true');
  await oracle.getByTestId('oracle-notifications').click();
});

Then('the notification centre is open', async ({ e2e }) => {
  await expect(e2e.window.getByRole('dialog', { name: 'Notifications', exact: true })).toBeVisible();
});

// ---- the notification centre's items (#417) ------------------------------------------------------------
// One item per run, updated in place with its final state (no "Run started" item left beside a "Run
// succeeded" one), keyed like the Backlog ("L-1" for a local issue, not "#1") and titled with its issue, and
// one item for the roadmap's end, in the interface language ("Roadmap finished: demo-app").
// Budget (e2e-suites.json, shell-and-home stepDefinitions 127 → 132): the suite had no step that sets up a
// roadmap, runs it or reads the centre's items, so "the demo roadmap holds only one stage, planning the local
// issues", "shows the notice … naming …, with the destination", "lists {int} item(s) with the destination" and
// "the notification centre's item of … shows the issue key …" are new, and "I run stage {int} of the roadmap
// as a simulation" comes from the backlog-local suite (+1); no step of the suite says the same, nor could two merge.
// What the centre exposes (the renderer's contract for these steps):
// - data-testid="notification-item" (NEW): one item of the centre (inside the dialog "Notifications");
// - data-testid="notification-issue-key" (NEW): inside a run's item, its issue's key as the Backlog shows it;
// - data-testid="notification-destination" (NEW): inside an item, the control opening where it leads
//   ("Open run", "Open Roadmap").
// A simulated run of the feature workflow validates automatically and ends without a gate (workflows.js);
// the two runs and the roadmap's end take a few minutes at most.
const RUNS_TIMEOUT = 300000;
const notificationCentre = (page) => page.getByRole('dialog', { name: 'Notifications', exact: true });
const notificationItems = (page) => notificationCentre(page).getByTestId('notification-item');
const notificationItem = (page, text) => notificationItems(page).filter({ hasText: text }).first();

// The demo project's local backlog holds only the two issues (L-1, L-2), and its roadmap only one planned
// stage of one Feature item each, so running that stage finishes the roadmap
Given('the demo roadmap holds only one stage, planning the local issues {string} and {string}', async ({ e2e }, first, second) => {
  if (!e2e.scratch || !e2e.project) throw new Error('no demo project: open the app first');
  const local = require(path.join(root, 'packages', 'engine', 'domains', 'backlog', 'local-backlog'));
  const dir = path.join(e2e.scratch, 'workspace', 'backlog');
  fs.mkdirSync(dir, { recursive: true });
  fs.rmSync(path.join(dir, `${e2e.project.id}.local-issues.json`), { force: true });
  const issues = [first, second].map((title) => local.createLocalIssue(dir, e2e.project.id, { title }));
  expect(issues.map((i) => i.number), 'the local issues are L-1 and L-2').toEqual([1, 2]);
  const file = path.join(dir, `${e2e.project.id}.roadmap.json`);
  const r = JSON.parse(fs.readFileSync(file, 'utf8'));
  const model = r.stages.flatMap((s) => s.items).find((x) => x.status === 'planned' && !x.runId && !x.error);
  expect(model, 'a planned item in the demo roadmap').toBeTruthy();
  const base = JSON.parse(JSON.stringify(model));
  for (const k of ['issues', 'reason', 'modeReason', 'origin', 'cost', 'files', 'release', 'then', 'findings', 'inputs']) delete base[k];
  const items = issues.map((i) => {
    const issue = { number: i.number, url: '', title: i.title, body: '', local: true, knownPullRequests: [] };
    return { ...base, id: `item-417-L${i.number}`, ...issue, issues: [issue], workflow: FEATURE.file, workflowName: FEATURE.name, status: 'planned', runId: null, runs: [], error: null };
  });
  const roadmap = { ...r, state: 'planned', error: null, pausedBy: null, scope: null, stages: [{ id: 'stage-417', name: 'Local issues', note: '', items }], updatedAt: new Date().toISOString() };
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(roadmap, null, 2));
  fs.renameSync(tmp, file);
});

// the item of a notice by its title (e.g. "Roadmap finished"), naming a text (e.g. the project) and leading there
Then('the notification centre shows the notice {string} naming {string}, with the destination {string}', async ({ e2e }, title, named, destination) => {
  const item = notificationItem(e2e.window, title);
  await expect(item).toBeVisible({ timeout: RUNS_TIMEOUT });
  await expect(item).toContainText(named);
  await expect(item.getByTestId('notification-destination')).toHaveText(destination);
});

// how many items lead to the same destination: one per run, whatever the run went through
Then('the notification centre lists {int} item(s) with the destination {string}', async ({ e2e }, n, destination) => {
  const leading = notificationItems(e2e.window).filter({ has: e2e.window.getByTestId('notification-destination').filter({ hasText: new RegExp(`^\\s*${escapeRe(destination)}\\s*$`) }) });
  await expect(leading).toHaveCount(n, { timeout: RUNS_TIMEOUT });
});

// a run's item, found by its issue's title: the issue's key as the Backlog shows it, its final state, its destination
Then('the notification centre\'s item of {string} shows the issue key {string}, the state {string} and the destination {string}', async ({ e2e }, title, key, state, destination) => {
  const items = notificationItems(e2e.window).filter({ hasText: title });
  await expect(items).toHaveCount(1, { timeout: RUNS_TIMEOUT });
  const item = items.first();
  await expect(item.getByTestId('notification-issue-key')).toHaveText(key);
  await expect(item).toContainText(state, { timeout: RUNS_TIMEOUT });
  await expect(item.getByTestId('notification-destination')).toHaveText(destination);
});

// ---- the header without the run's controls (#412) -----------------------------------------------------
// The header keeps occupancy, usage and the account. Run controls stay on the Run screen.
const HEADER_ITEMS = {
  '24/7': (page) => header(page).getByTestId('occupancy-chip'),
  Usage: (page) => header(page).getByTestId('usage-widget'),
  Account: (page) => header(page).getByTestId('account-chip'),
};

// reading order: on the same row (vertical centres within the other's height) left to right, else top to bottom
const comesAfter = (a, b) => {
  const sameRow = Math.abs((a.y + a.height / 2) - (b.y + b.height / 2)) < Math.max(a.height, b.height) / 2;
  return sameRow ? b.x >= a.x + a.width - 1 : b.y > a.y;
};

// | item |: 24/7, Usage, Account
Then('the header reads, left to right:', async ({ e2e }, table) => {
  const page = e2e.window;
  let prev = null;
  for (const { item } of table.hashes()) {
    const of = HEADER_ITEMS[item];
    expect(of, `a known header item (${Object.keys(HEADER_ITEMS).join(', ')})`).toBeTruthy();
    const el = of(page).first();
    await expect(el, `the header's "${item}"`).toBeVisible({ timeout: LOAD_TIMEOUT });
    const box = await el.boundingBox();
    if (prev) expect(comesAfter(prev.box, box), `"${item}" comes after "${prev.item}" in the header`).toBe(true);
    prev = { item, box };
  }
});

// nothing the header shows lies to the right of the account chip
Then('the account chip is at the right end of the header', async ({ e2e }) => {
  const page = e2e.window;
  const chip = HEADER_ITEMS.Account(page).first();
  await expect(chip).toBeVisible({ timeout: LOAD_TIMEOUT });
  const end = await chip.boundingBox();
  const controls = header(page).locator('button, select, a, [role="button"]').filter({ visible: true });
  for (const control of await controls.all()) {
    const box = await control.boundingBox();
    if (!box || (await control.getAttribute('data-testid')) === 'account-chip') continue;
    const name = (await control.getAttribute('aria-label')) || (await control.innerText()).trim();
    expect(box.x + box.width, `"${name}" ends before the account chip`).toBeLessThanOrEqual(end.x + end.width + 1);
  }
});

Then('the header shows no run status, no run KPIs, and no Start, Stop, Pause after current step or Open logs button', async ({ e2e }) => {
  const page = e2e.window;
  const bar = header(page);
  await expect(bar.getByTestId('occupancy-chip')).toBeVisible();
  await expect(bar.getByRole('combobox', { name: 'Project' })).toHaveCount(0);
  for (const name of [/^Oracle\b/, /^Notifications\b/]) await expect(bar.getByRole('button', { name })).toHaveCount(0);
  for (const id of ['run-status', 'run-id', 'run-total-cost', 'quick-start', 'run-pause', 'run-stop']) {
    await expect(bar.getByTestId(id), `the header's ${id}`).toHaveCount(0);
  }
  for (const name of ['Start', 'Stop', 'Pause after current step', 'Open logs']) {
    await expect(bar.getByRole('button', { name, exact: true }).filter({ visible: true }), `the header's "${name}" button`).toHaveCount(0);
  }
  for (const kpi of ['Time', 'Sessions', 'Tokens in / out', 'Reasoning', 'Cost']) {
    await expect(bar.getByText(kpi, { exact: true }).filter({ visible: true }), `the header's "${kpi}" KPI`).toHaveCount(0);
  }
});

// ---- a failed app update (#279) -----------------------------------------------------------------------
// <workspace>/oracle/app-update.json is the intent Self-healing writes before it applies merged fixes to
// the app: { from, to, subjects, roadmaps, appDir, at }. Still there with `at` over 2 minutes old: the new
// code did not start. The app then shows data-testid="app-update-failed-banner" (what was updated and
// `git -C <appDir> checkout <from>`, not role="banner": that is the header) with a "Dismiss" button,
// kept until dismissed. The app checks when the window loads, so the step reloads it.

const failedUpdateBanner = (page) => page.getByTestId('app-update-failed-banner');

Given('an app update from {string} to {string} was started {int} minutes ago without finishing', async ({ e2e }, from, to, minutes) => {
  const dir = path.join(e2e.scratch, 'workspace', 'oracle');
  fs.mkdirSync(dir, { recursive: true });
  const intent = {
    from, to,
    subjects: ['Fix the roadmap dispatch after a restart'],
    roadmaps: [],
    appDir: root,
    at: new Date(Date.now() - minutes * 60000).toISOString(),
  };
  fs.writeFileSync(path.join(dir, 'app-update.json'), JSON.stringify(intent, null, 2));
  await e2e.window.reload();
  await e2e.window.waitForLoadState('domcontentloaded');
});

Then('a banner says the app update to {string} did not start', async ({ e2e }, to) => {
  const banner = failedUpdateBanner(e2e.window);
  await expect(banner).toBeVisible({ timeout: 30000 });
  await expect(banner).toContainText(to);
  await expect(banner).toContainText('Fix the roadmap dispatch after a restart');
});

Then('the banner gives the command to go back to {string}', async ({ e2e }, from) => {
  await expect(failedUpdateBanner(e2e.window)).toContainText(new RegExp(`git -C .+ checkout ${escapeRe(from)}`));
});

When('I dismiss the failed app update banner', async ({ e2e }) => {
  await failedUpdateBanner(e2e.window).getByRole('button', { name: /^Dismiss/ }).click();
});

Then('no failed app update banner shows', async ({ e2e }) => {
  await expect(railArea(e2e.window, 'Home')).toBeVisible();
  await expect(failedUpdateBanner(e2e.window)).toHaveCount(0);
});

// ---- the window never leaves the app's page (#466) ----------------------------------------------------
// A form, a link or a dropped file must never navigate the window away from the app's index.html. A
// drop that Playwright dispatches is not a trusted event, so Chromium never navigates on it: the step
// records whether the app refused it (dragover and drop default-prevented, which is what keeps a real
// drop from opening the file), and the page is checked as well.

Then('the app is still on its own page', async ({ e2e }) => {
  const page = e2e.window;
  // a navigation, if one was triggered, has had the time to start
  await page.waitForTimeout(1000);
  expect(page.url(), 'the window is on the app\'s page').toMatch(/\/index\.html([?#].*)?$/);
  await expect(railArea(page, 'Home')).toBeVisible();
});

When('I drop an HTML file onto the Home screen, outside any drop box', async ({ e2e }) => {
  const page = e2e.window;
  await railArea(page, 'Home').click();
  const target = page.getByRole('main').first();
  await expect(target).toBeVisible({ timeout: LOAD_TIMEOUT });
  e2e.lastDrop = await target.evaluate((el) => {
    const data = new DataTransfer();
    data.items.add(new File(['<h1>Not the app</h1>'], 'report.html', { type: 'text/html' }));
    const fire = (type) => {
      const ev = new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true, composed: true });
      el.dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    fire('dragenter');
    const over = fire('dragover');
    const drop = fire('drop');
    return { over, drop };
  });
});

Then('the window refuses the dropped file', async ({ e2e }) => {
  expect(e2e.lastDrop, 'a file was dropped').toBeTruthy();
  expect(e2e.lastDrop.over, 'the window refuses a file dragged over it').toBe(true);
  expect(e2e.lastDrop.drop, 'the window refuses a file dropped on it').toBe(true);
});

// ---- started without Chromium's sandbox (#476) --------------------------------------------------------
// The Linux AppImage's launcher sets CRAFTORIO_NO_SANDBOX=1 when it falls back to --no-sandbox; the
// scenario sets it the same way. Settings › About's warning: data-testid="settings-sandbox-warning".

const sandboxWarning = (page) => page.getByTestId('settings-sandbox-warning');

Given('the app was started without the Chromium sandbox', async ({ e2e }) => {
  await e2e.open({ env: { CRAFTORIO_NO_SANDBOX: '1' } });
});

Then('Settings warns that the app runs without the sandbox', async ({ e2e }) => {
  await expect(sandboxWarning(e2e.window)).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(sandboxWarning(e2e.window)).toContainText(/sandbox/i);
});

Then('the sandbox warning mentions {string}', async ({ e2e }, text) => {
  await expect(sandboxWarning(e2e.window)).toContainText(text);
});

Then('Settings shows no sandbox warning', async ({ e2e }) => {
  // the About tab has drawn (its app version shows) before the warning's absence counts
  await expect(e2e.window.getByText('App version', { exact: true }).filter({ visible: true }).first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(sandboxWarning(e2e.window)).toHaveCount(0);
});

// ---- the app's log (#76) ------------------------------------------------------------------------------
// The main process's warnings and errors since before the app loaded, and its listeners of run:event
// (global.craftorioE2E, features/support/electron-main.js).

const logOf = async (e2e) => {
  const log = await e2e.app.evaluate(() => ({ warnings: global.craftorioE2E?.warnings, errors: global.craftorioE2E?.errors }));
  expect(Array.isArray(log.warnings) && Array.isArray(log.errors), 'the log is recorded').toBe(true);
  return log;
};
const runListeners = async (e2e) => {
  const n = await e2e.app.evaluate(() => global.craftorioE2E?.runEventListeners?.());
  expect(n, 'the listeners of run:event').toBeGreaterThan(0);
  return n;
};

Then("the app's log has no listener leak warning", async ({ e2e }) => {
  const { warnings } = await logOf(e2e);
  expect.soft(warnings.filter((w) => w.name === 'MaxListenersExceededWarning')).toEqual([]);
});

When('I note how many listeners follow the runs', async ({ e2e }) => {
  e2e.runListeners = await runListeners(e2e);
});

Then('as many listeners follow the runs as I noted', async ({ e2e }) => {
  expect(e2e.runListeners, 'noted in this scenario').toBeTruthy();
  expect(await runListeners(e2e)).toBe(e2e.runListeners);
});

// ---- no Supervisor in the header (#264)---------------------------------------------------------------

// every screen the menu opens (#622: each area of the bar, then each screen of its menu; an area without
// screens, Home or Terminals, is a screen itself)
Then('no screen of the menu shows a {string} button in the header', async ({ e2e }, name) => {
  const page = e2e.window;
  const inHeader = () => header(page).getByRole('button', { name: new RegExp(escapeRe(name)) });
  const screens = await eachScreen(page, (where) => expect(inHeader(), `the header on ${where}`).toHaveCount(0));
  expect(screens, 'the menu has screens').toBeGreaterThan(5);
});

// ---- one icon set (#503) --------------------------------------------------------------------------------
// The UI kit's icons (packages/ui-kit/icons.js, Icons.icon(name)) draw <svg class="ui-icon">. On the screen
// shown: every <svg> (inside a control or not, e.g. a PR card's status icons) is a kit icon, or an
// illustration (a chart, a ring, a robot, a brand logo: the files of scripts/inline-icons.js ILLUSTRATIONS)
// that says so with data-illustration on itself or an ancestor; and no control (button, menu item, tab,
// link) is drawn by a text glyph alone (×, ⋮, ☾, ✓, ↻: one or two characters that are neither letters nor
// digits) instead of a kit icon. Only what is shown is checked (a hidden template is not what the user
// sees); the screen must show at least one kit icon, so the check never passes on an empty window.
Then('every icon on the screen comes from the kit', async ({ e2e }) => {
  const { count, offenders } = await e2e.window.evaluate(() => {
    const shown = (el) => el.getClientRects().length > 0;
    const CONTROL = 'button, [role="button"], [role="menuitem"], [role="tab"], a';
    const label = (el) => {
      const control = el.closest(CONTROL);
      return control && (control.getAttribute('aria-label') || control.textContent.trim().slice(0, 40));
    };
    const svgs = [...document.querySelectorAll('svg')].filter((svg) => !svg.parentElement.closest('svg') && shown(svg));
    const kit = svgs.filter((svg) => svg.classList.contains('ui-icon'));
    const badSvgs = svgs.filter((svg) => !svg.classList.contains('ui-icon') && !svg.closest('[data-illustration]')).map((svg) => {
      const name = label(svg);
      return `${name ? `"${name}": ` : ''}${svg.outerHTML.slice(0, 80)}`;
    });
    const glyphs = [...document.querySelectorAll(CONTROL)]
      .filter((c) => shown(c) && !c.querySelector('svg.ui-icon') && /^[^\p{L}\p{N}\s]{1,2}$/u.test(c.textContent.trim()))
      .map((c) => `glyph "${c.textContent.trim()}"${c.getAttribute('aria-label') ? ` ("${c.getAttribute('aria-label')}")` : ''}: ${c.outerHTML.slice(0, 80)}`);
    const bad = [...badSvgs, ...glyphs];
    return { count: kit.length, offenders: bad.slice(0, 10).join('\n') + (bad.length > 10 ? `\n… and ${bad.length - 10} more` : '') };
  });
  expect(count, 'the screen shows kit icons').toBeGreaterThan(0);
  expect(offenders, `icons not drawn by the UI kit (an <svg> without class "ui-icon" or data-illustration, or a glyph), besides ${count} kit icons`).toBe('');
});

// #143 made tokens the default cost unit; the scenarios that read dollar amounts (#72, #117, #369, #421, #555,
// #615, #833) open with Settings › General › "Show costs in" already on Dollars, as the owner can choose
Given('the app is open with costs shown in dollars', async ({ e2e }) => {
  await e2e.open({ settings: { costUnit: 'dollars' } });
});
