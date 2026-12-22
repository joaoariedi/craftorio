// #351 Documents is a regular screen: on a fresh install (no settings, Developer mode off) the sidebar
// lists Documents under Plan & Design, without a LAB badge; Inbox, Discovery and Errors stay lab screens
// (#215), shown with the LAB badge only in Developer mode. The page is the real one
// (test/renderer-app-harness.js loads index.html's scripts in a vm sandbox), booted by sidebar-nav-helpers.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, navEntries } = require('../renderer-app-harness');
const { labBadged, navButtons, page, shownCount } = require('../sidebar-nav-helpers');

const STILL_LAB = ['inbox', 'discovery', 'errors'];

test('#351 Documents registers a regular Plan nav entry (no lab flag)', () => {
  const docs = navEntries(loadApp().defs).filter((e) => e.id === 'docs');
  assert.ok(docs.length > 0, 'Documents has a nav entry');
  for (const e of docs) {
    assert.equal(e.area, 'plan', 'under Plan (#622)');
    assert.notEqual(e.lab, true, 'Documents is not a lab screen');
  }
});

test('#351 a fresh workspace (Developer mode off) lists Documents in the sidebar, without the LAB badge', async () => {
  const app = await page({ settings: {} });
  const docs = navButtons(app, 'docs');
  assert.ok(shownCount(docs) > 0, 'Documents is shown');
  assert.equal(labBadged(docs), false, 'Documents has no LAB badge');
  for (const id of STILL_LAB) assert.equal(shownCount(navButtons(app, id)), 0, `${id} stays hidden`);
});

test('#351 a deep link to Documents lands on it with Developer mode off', async () => {
  const app = await page({ settings: { developerMode: false }, appInfo: { startView: 'docs' } });
  assert.equal(app.state().view, 'docs');
});

test('#351 Developer mode still adds the other lab screens with the LAB badge; Documents stays unbadged', async () => {
  const app = await page({ settings: { developerMode: true } });
  for (const id of STILL_LAB) {
    assert.ok(shownCount(navButtons(app, id)) > 0, `${id} is shown`);
    assert.equal(labBadged(navButtons(app, id)), true, `${id} has the LAB badge`);
  }
  const docs = navButtons(app, 'docs');
  assert.ok(shownCount(docs) > 0, 'Documents is shown');
  assert.equal(labBadged(docs), false, 'Documents has no LAB badge');
});
