// Steps of features/214-nightwatch-badge.feature (#214): while the Night watch is on, its sidebar item
// carries a moon badge "☾ <n>" (n: the active runs; span#nav-nightwatch-badge.nav-badge.nw-moon, appended
// by fronts/ai/views/nightwatch/nightwatch.js mount(), its text set by renderBadge() from
// api.nightWatchState()). The badge and the item's label each read on one line, and the item is as tall
// as the other menu items, in English and in Português (Brasil). The Night watch is turned on through its
// screen (fronts/ai/features/steps/nightwatch.steps.js: "I start turning the Night watch on", "I confirm
// turning the Night watch on"); the language through Settings (settings-language.steps.js).
// Locators: the menu items have no role-named container of their own beyond the button, and the badge
// sits inside the button, so the item is read by its data-view and the badge by its id.
// "One line": the element's height is under 1.6 × its computed line-height (a "normal" line-height is
// taken as 1.2 × the font size).

const { expect } = require('@playwright/test');
const { Then } = require('./fixtures');
const { showArea } = require('../support/area-menu');

const item = (page, view) => page.locator(`nav.sidebar .nav-item[data-view="${view}"]`);
// #622: the menu shows one area at a time (the others' items are hidden): Night watch's, Automation, is
// shown first when another area is (Settings, after a language switch)
async function inAutomation(e2e) {
  const page = e2e.window;
  if (!(await item(page, 'nightwatch').isVisible())) await showArea(page, 'rail-automation');
  return page;
}
const label = (page, view) => item(page, view).locator(':scope > span:not(.nav-badge)');
const moonBadge = (page) => page.locator('#nav-nightwatch-badge');

// height and line-height of an element, in px
const lineBox = (locator) => locator.evaluate((el) => {
  const css = getComputedStyle(el);
  const font = parseFloat(css.fontSize) || 12;
  const lh = css.lineHeight === 'normal' ? font * 1.2 : parseFloat(css.lineHeight);
  const r = el.getBoundingClientRect();
  return { height: r.height, width: r.width, lineHeight: lh };
});

async function expectOneLine(locator, what) {
  await expect(locator).toBeVisible();
  await expect.poll(async () => {
    const b = await lineBox(locator);
    return b.height < 1.6 * b.lineHeight;
  }, { message: `${what} reads on one line` }).toBe(true);
}

async function activeRuns(page) {
  return page.evaluate(async () => {
    const s = await window.api.nightWatchState();
    return s?.runs?.active || 0;
  });
}

Then('the Night watch item\'s badge reads the moon and the number of active runs', async ({ e2e }) => {
  const page = await inAutomation(e2e);
  await expect(moonBadge(page)).toBeVisible();
  const n = await activeRuns(page);
  await expect(moonBadge(page)).toHaveText(`☾ ${n}`);
});

Then('the Night watch item\'s badge reads on one line', async ({ e2e }) => {
  const page = await inAutomation(e2e);
  await expectOneLine(moonBadge(page), 'the Night watch badge');
  // a badge of a moon and a number is wider than tall when it is on one line
  await expect.poll(async () => {
    const b = await lineBox(moonBadge(page));
    return b.width > b.height;
  }, { message: 'the Night watch badge is wider than tall' }).toBe(true);
});

Then('the Night watch item\'s label reads {string} on one line', async ({ e2e }, text) => {
  const page = await inAutomation(e2e);
  await expect(label(page, 'nightwatch')).toHaveText(text);
  await expectOneLine(label(page, 'nightwatch'), `the label "${text}"`);
});

// the label's full text stays reachable when it is cut with an ellipsis: the button's tooltip
Then('the Night watch item\'s tooltip names {string}', async ({ e2e }, text) => {
  await expect(item(await inAutomation(e2e), 'nightwatch')).toHaveAttribute('title', new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

// `other`: the visible label of another menu item (e.g. "Errors" / "Erros")
Then('the Night watch item is as tall as the {string} item', async ({ e2e }, other) => {
  const page = await inAutomation(e2e);
  const sibling = page.locator('nav.sidebar .nav-item[data-view]').filter({ has: page.locator(':scope > span:not(.nav-badge)', { hasText: new RegExp(`^${other}$`) }) });
  await expect(sibling).toHaveCount(1);
  await expect(item(page, 'nightwatch')).toBeVisible();
  await expect.poll(async () => {
    const [a, b] = await Promise.all([item(page, 'nightwatch').boundingBox(), sibling.boundingBox()]);
    return Math.abs(a.height - b.height);
  }, { message: `the Night watch item is as tall as "${other}" (within 1px)` }).toBeLessThanOrEqual(1);
});

// every visible badge of the sidebar: the moon, the Backlog's count, the Oracle's unread, a preview's "lab"
Then('every badge in the sidebar reads on one line', async ({ e2e }) => {
  const page = await inAutomation(e2e);
  const badges = page.locator('nav.sidebar .nav-badge').filter({ visible: true });
  await expect(badges.first()).toBeVisible();
  const count = await badges.count();
  for (let i = 0; i < count; i += 1) {
    const badge = badges.nth(i);
    const text = (await badge.textContent())?.trim();
    await expectOneLine(badge, `the sidebar badge "${text}"`);
  }
});
