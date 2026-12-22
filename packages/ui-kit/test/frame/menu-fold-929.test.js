// #929 the navigation's temporary fold (view-registry.js foldMenu): on a phone's window, Agents and accounts folds the
// app's submenu while it is open. The fold is the navigation's own state (the shell's menu-collapsed, Expand's name and
// aria-expanded, the bar's runs button), never the owner's saved choice, and the menu comes back on leaving the page or
// on a wider window. Seam: the whole page in a small real DOM (agent-chat-page-harness.js), the window's width faked
// through matchMedia.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, settle } = require('../agent-chat-page-harness');

const SAVED = 'craftorio.menu.collapsed';

async function open({ collapsed = false } = {}) {
  const saved = { setupDone: true, accountsV2: true, timeZone: 'America/Sao_Paulo' };
  let faked = false;
  const page = await loadPage({
    storage: { [SAVED]: collapsed ? '1' : '0' },
    // the window's width, before the navigation asks for it: matches the 720 px query while window.narrow is set
    afterScript: (_, p) => {
      if (faked) return;
      faked = true;
      p.run(`window.narrow = false; window.widthListeners = [];
        window.matchMedia = (query) => ({ get matches() { return /max-width:\\s*720px/.test(String(query)) && window.narrow; }, media: query,
          addEventListener: (_, fn) => window.widthListeners.push(fn), removeEventListener() {}, addListener() {}, removeListener() {} });`);
    },
    api: {
      getSettings: async () => structuredClone(saved),
      setSettings: async () => structuredClone(saved),
      accountStatus: async () => ({ signedIn: true, loginCommand: null }),
      listAccounts: async () => ({
        ok: true, revision: 1, exclusiveUse: null, waiting: [], connectionTypes: [], accounts: [],
        distribution: { strategy: 'priority', strategyInForce: 'priority', threshold: 90, reserve: false, policy: 'subscriptions-only', order: [] },
      }),
      nextRunAccount: async () => ({ ok: true, next: null }),
    },
  });
  const doc = page.document;
  const shell = () => doc.querySelector('.shell');
  const toggle = () => doc.querySelector('[data-testid="area-menu-toggle"]');
  return {
    page,
    // the window resized: the media query's listeners hear it, as a browser's do
    width: async (px) => { page.run(`window.narrow = ${px <= 720}; window.widthListeners.forEach((fn) => fn());`); await settle(5); },
    visit: async (section) => { page.sandbox.Settings.open(section, {}); await settle(30); },
    state: () => ({
      folded: shell().classList.contains('menu-collapsed'),
      expanded: toggle().getAttribute('aria-expanded'),
      runs: !doc.querySelector('[data-testid="rail-queue"]').hidden,
      saved: page.sandbox.localStorage.getItem(SAVED),
    }),
    click: async (el) => { el.click(); await settle(5); },
    toggle,
  };
}

test('#929 on a phone\'s window Agents and accounts folds the menu without the owner\'s saved choice, and gives it back on leaving', async () => {
  const s = await open();
  await s.width(390);
  await s.visit('agents');
  assert.deepEqual(s.state(), { folded: true, expanded: 'false', runs: true, saved: '0' });
  await s.visit('general');
  assert.deepEqual(s.state(), { folded: false, expanded: 'true', runs: false, saved: '0' });
});

test('#929 a wider window gives the menu back on Agents and accounts', async () => {
  const s = await open();
  await s.width(390);
  await s.visit('agents');
  await s.width(1100);
  assert.deepEqual(s.state(), { folded: false, expanded: 'true', runs: true, saved: '0' });
});

test('#929 Expand on the folded page opens the menu until the page is left; the fold comes back on the next visit', async () => {
  const s = await open();
  await s.width(390);
  await s.visit('agents');
  await s.click(s.toggle());
  assert.deepEqual(s.state(), { folded: false, expanded: 'true', runs: false, saved: '0' });
  assert.equal(s.page.document.querySelector('.shell').classList.contains('menu-kept-open'), true);
  await s.click(s.toggle());
  assert.deepEqual(s.state(), { folded: true, expanded: 'false', runs: true, saved: '0' });
  await s.visit('general');
  await s.visit('agents');
  assert.equal(s.state().folded, true);
});

test('#929 a menu the owner collapsed stays collapsed after the page, and is saved as before', async () => {
  const s = await open({ collapsed: true });
  await s.width(390);
  await s.visit('agents');
  await s.visit('general');
  assert.deepEqual(s.state(), { folded: true, expanded: 'false', runs: true, saved: '1' });
});

// The owner's last word on a menu that was collapsed already: Expand then Collapse on the folded page leave it collapsed,
// on the page and after it, and the saved choice is still collapsed
test('#929 a collapsed menu expanded and collapsed again on the folded page stays collapsed after it, saved as collapsed', async () => {
  const s = await open({ collapsed: true });
  await s.width(390);
  await s.visit('agents');
  const steps = { page: s.state() };
  await s.click(s.toggle());
  steps.expanded = s.state();
  await s.click(s.toggle());
  steps.collapsed = s.state();
  await s.visit('general');
  steps.left = s.state();
  assert.deepEqual({
    page: steps.page, expanded: [steps.expanded.folded, steps.expanded.expanded], collapsed: steps.collapsed, left: steps.left,
  }, {
    page: { folded: true, expanded: 'false', runs: true, saved: '1' },
    expanded: [false, 'true'],
    collapsed: { folded: true, expanded: 'false', runs: true, saved: '1' },
    left: { folded: true, expanded: 'false', runs: true, saved: '1' },
  });
});
