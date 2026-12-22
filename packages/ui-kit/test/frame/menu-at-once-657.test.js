// #657: the menu is drawn whole from nav-groups.js AREAS before any screen loads, so none is ever missing from it: an
// item clicked before its screen can open shows "Opening <screen>" and then the screen (view-registry.js). Seam: the
// real page's scripts in their order on a small real DOM (agent-chat-page-harness.js), looked at between two scripts.
const test = require('node:test');
const assert = require('node:assert/strict');
const { deferred, loadPage, settle } = require('../agent-chat-page-harness');
const { loadApp, navEntries } = require('../renderer-app-harness');
const { AREAS } = require('../../nav-groups');

const keyOf = ({ view, tab, section }) => [view, tab, section].filter(Boolean).join(':');
const wanted = AREAS.flatMap((a) => a.items.map((i) => `${a.id}/${keyOf(i)}`));
const items = (document) => [...document.querySelectorAll('nav.sidebar .nav-item[data-view]')];
// `area/view:tab:section=label`, in the menu's order of areas (the shown area's list is moved first)
const drawn = (document) => items(document)
  .map((el) => ({ area: el.dataset.area, key: `${el.dataset.area}/${keyOf(el.dataset)}`, label: el.querySelector('.nav-label')?.textContent.trim(), icon: !!el.querySelector('svg') }))
  .sort((a, b) => AREAS.findIndex((x) => x.id === a.area) - AREAS.findIndex((x) => x.id === b.area));
const item = (page, key) => items(page.document).find((el) => `${el.dataset.area}/${keyOf(el.dataset)}` === key);
const shownViews = (page) => [...page.document.querySelectorAll('.view')].filter((v) => !v.classList.contains('hidden')).map((v) => v.id);

test('#657 every item is in the menu, named and with its icon, before the first screen registers; the screens change none', async () => {
  let before = null;
  let registered = null;
  const page = await loadPage({
    afterScript: (src, { document, run }) => {
      if (src !== 'view-registry.js') return;
      registered = run('ViewRegistry.ids().length');
      before = { items: drawn(document), rail: [...document.querySelectorAll('nav.nav-rail [data-area]')].map((el) => el.dataset.area) };
    },
  });
  assert.equal(registered, 0, 'no screen yet');
  assert.deepEqual(before.items.map((i) => i.key), wanted);
  assert.deepEqual([...before.rail].sort(), AREAS.map((a) => a.id).sort());
  for (const i of before.items) {
    assert.equal(i.icon, true, `${i.key} has no icon`);
    assert.notEqual(i.label, i.key.split('/')[1].split(':')[0], `${i.key} shows its id`);
    assert.notEqual(i.label, '', `${i.key} has no name`);
  }
  assert.deepEqual(drawn(page.document), before.items, 'the same menu once every screen is in');
});

test('#657 what AREAS says of an item is what its screen says: the LAB badge, and the icon of a screen\'s own item', () => {
  const app = loadApp();
  const entries = navEntries(app.defs);
  const wrong = [];
  for (const i of AREAS.flatMap((a) => a.items)) {
    const entry = entries.find((e) => e.id === i.view && e.tab && e.tab === i.tab) || entries.find((e) => e.id === i.view);
    if (!entry) { // the project's tabs, named and drawn by AREAS alone
      if (!i.label || !app.defs.has(i.view)) wrong.push(`${keyOf(i)}: no nav entry`);
      continue;
    }
    if (!!entry.lab !== !!i.lab) wrong.push(`${keyOf(i)}: lab`);
    if (!i.label && entry.icon !== app.sandbox.Icons.icon(i.icon)) wrong.push(`${keyOf(i)}: icon`);
  }
  assert.deepEqual(wrong, []);
});

test('#657 an item clicked while the window still reads the workspace says it is opening, then its screen opens', async () => {
  const projects = deferred();
  const page = await loadPage({ api: { listProjects: () => projects.promise } });
  item(page, 'build/backlog').click();
  assert.deepEqual(shownViews(page), ['view-loading']);
  assert.match(page.$('#view-loading').textContent, /Opening Backlog/);
  assert.equal(item(page, 'build/backlog').getAttribute('aria-current'), 'page');
  assert.equal(page.$('[data-testid="rail-build"]').getAttribute('aria-current'), 'true');
  projects.resolve([]);
  await settle(20);
  assert.deepEqual(shownViews(page), ['view-backlog']);
  assert.equal(page.run('state.view'), 'backlog');
  assert.equal(item(page, 'build/backlog').getAttribute('aria-current'), 'page');
});

test('#657 an area clicked between two scripts opens its first screen once it is there', async () => {
  let opening = null;
  const page = await loadPage({
    afterScript: (src, { document }) => {
      if (src !== 'view-registry.js') return;
      document.querySelector('[data-testid="rail-terminals"]').click();
      opening = document.querySelector('#view-loading')?.textContent.trim();
    },
  });
  await settle(20);
  assert.match(String(opening), /Opening /);
  assert.equal(page.run('state.view'), 'sessions');
  assert.deepEqual(shownViews(page), ['view-sessions']);
});

test('#657 a start that fails half way still opens the screens', async () => {
  const page = await loadPage({ api: { listProjects: async () => { throw new Error('the engine is away'); } } });
  item(page, 'automation/skills').click();
  await settle(20);
  assert.deepEqual(shownViews(page), ['view-skills']);
});

test('#657 a page without some screens ends with no item that opens nothing', async () => {
  const page = await loadPage({ modules: ['build/backlog'] });
  const without = items(page.document).filter((el) => !page.run(`ViewRegistry.has(${JSON.stringify(el.dataset.view)})`));
  assert.deepEqual(without.map((el) => el.dataset.view), []);
  assert.ok(items(page.document).length < wanted.length, 'every screen is in this page: the test checks nothing');
  assert.ok(item(page, 'build/backlog'));
});

test('#657 the Findings button is in Automation\'s Developer mode group alone, whatever the area shown', async () => {
  const misplaced = [];
  const look = (when, document) => {
    const button = document.querySelector('nav.sidebar [data-testid="findings-button"]');
    if (button && !button.closest('.nav-group[data-group="developer"]')) misplaced.push(when);
  };
  const page = await loadPage({ afterScript: (src, { document }) => look(src, document) });
  look('the start', page.document);
  assert.deepEqual(misplaced, []);
  assert.ok(page.$('.area-list[data-area="automation"] [data-testid="findings-button"]'), 'the button is in no menu');
});
