// The bar of areas and the menu beside it (#622), for every step file that walks the menu: find the area
// that holds a screen, open it, then the screen. The menu keeps every area's items in the page and hides the
// ones of the other areas, so a step that looked a screen up in the whole navigation no longer finds it:
// it goes through openScreen / findScreen here (one place, so the old menu's names map in one table).
//
// The renderer's contract: <nav data-testid="nav-rail" aria-label="Areas">, one icon button per area
// (data-testid="rail-<area id>", aria-label and title = the area's name; the current area aria-current="true"),
// then its foot: rail-terminals and rail-settings. Beside it <nav data-testid="area-menu" aria-label="<area name>">
// holds a heading and the area's screens (the open one aria-current="page"). The shared project selector
// sits above the rail and area menu.
// Locators are roles and data-testid only (skills/ui-conventions). No test() or describe() here.

const { expect } = require('@playwright/test');

const LOAD_TIMEOUT = 30000; // its own: run-screen.js requires this file

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// a menu entry by its label; a count badge may follow it ("Backlog 2", or "Night watch ☾ 0" while a watch is
// on), and a lab screen's LAB flag (#215, Developer mode on: "Errors LAB")
const entryName = (name) => new RegExp(`^${escapeRe(name)}(\\s+LAB)?(\\s+(☾\\s+)?\\d+)?(\\s+LAB)?$`);
const rail = (page) => page.getByTestId('nav-rail');
const areaMenu = (page) => page.getByTestId('area-menu').filter({ visible: true });
const railArea = (page, name) => rail(page).getByRole('button', { name, exact: true });
const menuList = (page) => page.getByTestId('sidebar-menu');
const areaItem = (page, name) => menuList(page).getByRole('button', { name: entryName(name) });
// the area's screens shown: its buttons but the project selector and Findings, which opens an overlay over the
// window (a lab screen is hidden out of Developer mode)
const areaScreens = (page) => menuList(page).locator('button:not([data-testid="findings-button"])').filter({ visible: true });

// Names the scenarios gave the old sidebar's entries that are no screen of the new menu, and where they are
// now (the scenarios keep their words):
// - { area }: the area's own button in the bar (Home has no menu beside it);
// - { area, first: true }: the area, then its first screen, whatever the language (Projects → "All
//   projects", Settings → its first section, General);
// - { item }: the screen's new label (PRs → "Pull requests", MRs → "Merge requests" on a GitLab project);
// - { item, tab }: the Workflows screen, then its tab (Definitions, Builder and Pipelines were entries of
//   the old Workflows group; Runs is a screen of Automation by that name).
const SIDEBAR_ALIASES = {
  Dashboard: { area: 'home' },
  Home: { area: 'home' },
  'Início': { area: 'home' },
  Projects: { area: 'projects', first: true },
  Projetos: { area: 'projects', first: true },
  Settings: { area: 'settings', first: true },
  'Configurações': { area: 'settings', first: true },
  PRs: { item: 'Pull requests' },
  MRs: { item: 'Merge requests' },
  Definitions: { item: 'Workflows', tab: 'Definitions' },
  Builder: { item: 'Workflows', tab: 'Builder' },
  Construtor: { item: 'Workflows', tab: 'Construtor' },
  Pipelines: { item: 'Workflows', tab: 'Pipelines' },
};

// the bar's areas, top to bottom, by data-testid (rail-home … rail-settings)
async function areaIds(page) {
  await expect(rail(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
  return rail(page).locator('button[data-area][data-testid^="rail-"]').evaluateAll((buttons) => buttons.map((b) => b.dataset.testid));
}

// opens an area by its button's data-testid and waits for its menu (an area without one, Home or Terminals,
// may hide it)
async function showArea(page, id) {
  const button = rail(page).getByTestId(id);
  await button.click();
  const name = await button.getAttribute('title');
  const menu = page.getByTestId('area-menu');
  await expect.poll(async () => !(await menu.isVisible()) || (await menu.getAttribute('aria-label')) === name,
    `the menu beside the bar shows the area "${name}"`).toBe(true);
}

// the menu's entry of the screen `name` ({ area, label, lab }, see menuEntries), null when no area holds it. Read
// without opening an area, so a Then leaves the open screen as it is; Settings' items are sections of one screen
// ("Notifications" is one), not screens. The menu redraws a moment after a settings or language change, so the
// answer counts once it has stayed the same for SETTLE ms.
const SETTLE = 1000;
async function findScreen(page, name) {
  const deadline = Date.now() + LOAD_TIMEOUT;
  let last = null;
  let since = 0;
  while (Date.now() < deadline) {
    const screens = (await menuEntries(page)).filter((e) => e.area !== 'settings');
    const found = screens.find((e) => e.label === name) || null;
    const now = JSON.stringify(found);
    if (!screens.length || now !== last) {
      last = screens.length ? now : null;
      since = Date.now();
    } else if (Date.now() - since >= SETTLE) return found;
    await page.waitForTimeout(100);
  }
  throw new Error(`the menu did not settle within ${LOAD_TIMEOUT} ms while looking for the screen "${name}"`);
}

// the menu's button of the screen `name`, its area shown (null when no area holds it)
async function showScreen(page, name) {
  await expect(rail(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
  if (await areaItem(page, name).count()) return areaItem(page, name).first();
  const entry = await findScreen(page, name);
  if (!entry) return null;
  await showArea(page, `rail-${entry.area}`);
  return areaItem(page, name).first();
}

// every entry the menu offers, whatever the area shown: [{ area, label, lab }], read without opening anything, so a
// Then leaves the open screen as it is. An entry hidden in its own area (a lab screen out of Developer mode, or its
// group) is not offered; an area's list hidden because another area is shown does not count.
async function menuEntries(page) {
  await expect(rail(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
  return menuList(page).getByRole('button', { includeHidden: true }).evaluateAll((buttons) => buttons.flatMap((b) => {
    const area = b.closest('div[data-area]');
    if (!area) return []; // the project selector, the sidebar's runs
    for (let n = b; n !== area; n = n.parentElement) if (getComputedStyle(n).display === 'none') return [];
    const badge = b.querySelector('[data-testid="nav-lab-badge"]');
    return [{ area: area.dataset.area, label: (b.querySelector('span')?.textContent || '').trim(), lab: badge ? badge.textContent.trim() : null }];
  }));
}

// opens the area that holds the screen, then the screen (SIDEBAR_ALIASES for the old menu's names)
async function openScreen(page, name) {
  const alias = SIDEBAR_ALIASES[name] || {};
  if (alias.area) {
    await areaIds(page);
    await showArea(page, `rail-${alias.area}`);
    if (alias.first) await areaScreens(page).first().click();
    return;
  }
  const target = alias.item || name;
  const screen = await showScreen(page, target);
  if (!screen) throw new Error(`no area of the bar holds the screen "${target}"${alias.item ? ` (the old menu's "${name}")` : ''}`);
  await screen.click();
  // a tab may carry a count too ("Definitions 1", a workflow waiting for acceptance)
  if (alias.tab) await page.getByRole('tablist', { name: 'Workflows', exact: true }).getByRole('tab', { name: entryName(alias.tab) }).click();
}

// every screen the menu opens: each area of the bar, then each screen of its menu (an area without screens,
// Home or Terminals, is a screen itself); `check(where)` runs on each, opened. Returns how many it opened.
async function eachScreen(page, check) {
  let screens = 0;
  for (const id of await areaIds(page)) {
    await showArea(page, id);
    const items = areaScreens(page);
    const n = await items.count();
    if (!n) {
      screens++;
      await check(`the area "${id}"`);
    }
    for (let i = 0; i < n; i++) {
      const item = items.nth(i);
      const name = (await item.innerText()).split('\n')[0].trim();
      await item.click();
      screens++;
      await check(`"${name}" of "${id}"`);
    }
  }
  return screens;
}

module.exports = {
  SIDEBAR_ALIASES,
  areaIds,
  areaItem,
  areaMenu,
  areaScreens,
  eachScreen,
  entryName,
  escapeRe,
  findScreen,
  menuEntries,
  openScreen,
  rail,
  railArea,
  showArea,
  showScreen,
};
