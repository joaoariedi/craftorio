// #215 acceptance tests (written before the code): a new Developer mode (settings.developerMode, off by
// default) shows the lab screens; today's Developer mode becomes Simulation mode (settings.simulationMode).
// The page is the real one (test/renderer-app-harness.js loads index.html's scripts in a vm sandbox).
//
// Contract assumed (the developer implements it):
// - a view's nav entry may carry `lab: true` (view-registry.js). The lab entries are Inbox, Discovery
//   and Errors (Documents left the lab in #351), plus the Findings button (findings.js, data-testid="findings-button").
// - Developer mode off: a lab entry is not shown in the sidebar (its button not drawn, removed, or
//   hidden with the `hidden` class / attribute). On: shown, with a LAB badge, an element of class
//   `nav-badge nav-lab` inside the button. Non-lab entries are never affected and have no LAB badge.
// - turning Developer mode off (the Settings switch, data-setting="developerMode") while a lab screen
//   shows goes back to Home (the `dashboard` view); a deep link (appInfo.startView) to a hidden lab
//   screen does not land on it.
// - app.js: simulationMode() (settings.simulationMode, or state.simulationOnly) replaces devMode();
//   developerMode() is settings.developerMode; the body gets `sim-mode` (not `dev-mode`) in Simulation mode.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, navEntries } = require('../renderer-app-harness');
const { hasLabBadge, labBadged, navButtons, page, shownCount } = require('../sidebar-nav-helpers');

const LAB = ['inbox', 'discovery', 'errors']; // #351: Documents (docs) left the lab
const NON_LAB = ['backlog', 'agents', 'settings', 'dashboard'];
const findingsButtons = (app) => app.created.filter((el) => el.dataset.testid === 'findings-button');

test('#215 the lab views register their nav entry with lab: true; the other views do not', () => {
  const app = loadApp();
  const entries = navEntries(app.defs);
  for (const id of LAB) {
    const mine = entries.filter((e) => e.id === id);
    assert.ok(mine.length > 0, `${id} has a nav entry`);
    assert.deepEqual(mine.map((e) => e.lab === true), mine.map(() => true), `${id}'s nav entry is lab`);
  }
  const others = entries.filter((e) => !LAB.includes(e.id) && e.lab).map((e) => e.id);
  assert.deepEqual(others, [], 'no other view is lab');
});

test('#215 Developer mode off (default): the lab views and the Findings button are not shown in the sidebar', async () => {
  const app = await page({ settings: {} });
  for (const id of LAB) assert.equal(shownCount(navButtons(app, id)), 0, `${id} is not shown`);
  assert.equal(shownCount(findingsButtons(app)), 0, 'the Findings button is not shown');
});

test('#215 Developer mode off: Simulation mode on does not show the lab views', async () => {
  const app = await page({ settings: { simulationMode: true, developerMode: false } });
  for (const id of LAB) assert.equal(shownCount(navButtons(app, id)), 0, `${id} is not shown`);
});

test('#215 Developer mode on: the lab views and the Findings button are shown, each with the LAB badge', async () => {
  const app = await page({ settings: { developerMode: true } });
  for (const id of LAB) {
    assert.ok(shownCount(navButtons(app, id)) > 0, `${id} is shown`);
    assert.equal(labBadged(navButtons(app, id)), true, `${id} has the LAB badge (.nav-badge.nav-lab)`);
  }
  assert.ok(shownCount(findingsButtons(app)) > 0, 'the Findings button is shown');
  assert.equal(labBadged(findingsButtons(app)), true, 'the Findings button has the LAB badge');
});

test('#215 non-lab entries are shown, without a LAB badge, whether Developer mode is on or off', async () => {
  for (const developerMode of [false, true]) {
    const app = await page({ settings: { developerMode } });
    for (const id of NON_LAB) {
      const btns = navButtons(app, id);
      if (!btns.length) continue; // (a view without a menu entry)
      assert.ok(shownCount(btns) > 0, `${id} is shown (developerMode ${developerMode})`);
      assert.equal(btns.some(hasLabBadge), false, `${id} has no LAB badge (developerMode ${developerMode})`);
    }
  }
});

test('#215 a view registered with nav.lab follows Developer mode; one without it is always shown', async () => {
  for (const developerMode of [false, true]) {
    const app = await page({ settings: { developerMode } });
    // #622 a view's place is an item of an area (nav-groups.js AREAS)
    app.run("window.NavGroups.AREAS.find((a) => a.id === 'automation').items.push({ view: 'lab-test-215' }, { view: 'plain-test-215' })");
    app.run("registerView({ id: 'lab-test-215', nav: { label: 'Lab test', area: 'automation', lab: true }, markup: '' })");
    app.run("registerView({ id: 'plain-test-215', nav: { label: 'Plain test', area: 'automation' }, markup: '' })");
    await app.settle();
    assert.equal(shownCount(navButtons(app, 'lab-test-215')) > 0, developerMode, `the lab entry is shown only in Developer mode (on: ${developerMode})`);
    if (developerMode) assert.equal(labBadged(navButtons(app, 'lab-test-215')), true, 'with the LAB badge');
    assert.ok(shownCount(navButtons(app, 'plain-test-215')) > 0, 'the plain entry is shown');
    assert.equal(navButtons(app, 'plain-test-215').some(hasLabBadge), false, 'the plain entry has no LAB badge');
  }
});

// the Settings switches as the page wires them (settings.js mount: [data-setting] inputs → setSettings)
function settingsSwitches(app) {
  const make = (setting, checked) => {
    const input = app.sandbox.document.createElement('input');
    input.type = 'checkbox';
    input.dataset.setting = setting;
    input.checked = checked;
    return input;
  };
  const s = app.state().settings || {};
  const inputs = { simulationMode: make('simulationMode', !!s.simulationMode), developerMode: make('developerMode', !!s.developerMode) };
  app.defs.get('settings').mount();
  assert.equal(typeof inputs.developerMode.onchange, 'function', 'Settings wires the Developer mode switch');
  assert.equal(typeof inputs.simulationMode.onchange, 'function', 'Settings wires the Simulation mode switch');
  return inputs;
}

test('#215 turning Developer mode off hides the lab entries at once, and an open lab screen goes back to Home', async () => {
  const app = await page({ settings: { developerMode: true } });
  const { developerMode } = settingsSwitches(app);
  app.run("showView('inbox')");
  await app.settle();
  assert.equal(app.state().view, 'inbox');
  developerMode.checked = false;
  await developerMode.onchange?.();
  await app.settle(10);
  assert.equal(app.state().view, 'dashboard', 'back to Home');
  for (const id of LAB) assert.equal(shownCount(navButtons(app, id)), 0, `${id} is hidden again`);
});

test('#215 turning Developer mode on from Settings shows the lab entries at once; Settings stays open', async () => {
  const app = await page({ settings: { developerMode: false } });
  const { developerMode } = settingsSwitches(app);
  app.run("showView('settings')");
  await app.settle();
  developerMode.checked = true;
  await developerMode.onchange?.();
  await app.settle(10);
  assert.equal(app.state().view, 'settings');
  for (const id of LAB) assert.ok(shownCount(navButtons(app, id)) > 0, `${id} is shown`);
});

test('#215 a deep link (start view) to a lab screen does not land on it while Developer mode is off', async () => {
  // #388: its lab panel shows in its place (state.view names the screen asked for)
  const off = await page({ settings: { developerMode: false }, appInfo: { startView: 'inbox' } });
  assert.match(String(off.el('#view-lab-locked').innerHTML), /data-testid="lab-locked"/);
  assert.equal(off.el('#view-lab-locked').classList.contains('hidden'), false);
  const on = await page({ settings: { developerMode: true }, appInfo: { startView: 'inbox' } });
  assert.equal(on.state().view, 'inbox');
});

// ---- Simulation mode (today's developer mode) --------------------------------------------------
const fn = (app, name) => app.run(`typeof ${name} === 'function' ? ${name}() : 'missing'`);
const bodyHas = (app, cls) => app.sandbox.document.body.classList.contains(cls);

test('#215 simulationMode() follows settings.simulationMode; developerMode() is independent of it', async () => {
  const sim = await page({ settings: { simulationMode: true, developerMode: false } });
  assert.equal(fn(sim, 'simulationMode'), true);
  assert.equal(fn(sim, 'developerMode'), false);
  const dev = await page({ settings: { simulationMode: false, developerMode: true } });
  assert.equal(fn(dev, 'simulationMode'), false);
  assert.equal(fn(dev, 'developerMode'), true);
  const none = await page({ settings: {} });
  assert.equal(fn(none, 'simulationMode'), false);
  assert.equal(fn(none, 'developerMode'), false);
});

test('#215 simulationMode() is true in a simulation-only app (state.simulationOnly) whatever the settings', async () => {
  const app = await page({ settings: { simulationMode: false, developerMode: false }, appInfo: { simulationOnly: true } });
  assert.equal(fn(app, 'simulationMode'), true);
  assert.equal(fn(app, 'developerMode'), false);
});

test('#215 the body gets sim-mode (never dev-mode) in Simulation mode; Developer mode alone does not set it', async () => {
  const sim = await page({ settings: { simulationMode: true } });
  assert.equal(bodyHas(sim, 'sim-mode'), true);
  assert.equal(bodyHas(sim, 'dev-mode'), false);
  const dev = await page({ settings: { developerMode: true } });
  assert.equal(bodyHas(dev, 'sim-mode'), false);
  assert.equal(bodyHas(dev, 'dev-mode'), false);
});
