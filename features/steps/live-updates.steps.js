// Steps of features/live-updates.feature (#603): a window onto an engine never keeps a stale state when
// its pushed channel (the browser UI's WebSocket, /ws) is silent or down. The served engine and its
// browser UI come from features/support/served.js (the fixture's openServed, "Given the engine is
// served on this machine" in engine-version.steps.js); the gate card's run comes from the Start panel
// (fronts/build/features/steps/run.steps.js).
//
// The relay: page.routeWebSocket on /ws, installed before the UI opens. It forwards both ways; with
// `hold` it drops what the engine pushes while the socket stays open (a silent channel); with `down`
// it closes the open sockets and every new one at once (a dropped channel), until it is up again.
// The engine's HTTP API (POST /api/<channel>, Authorization: Bearer <server token>, the token read
// from the served URL) seeds the served engine's project and Setup. The "already answered elsewhere"
// scenario and its steps were dropped (#220, see the feature).
//
// Locators are roles and data-testid only (skills/ui-conventions):
//   run-gate, run-gate-choice      the gate card (data-approval, data-run) and its choices (existing)
//   run-queue-sidebar-item         the pinned sidebar run, with data-kind="decision" while waiting
//   toast                          the shell's toast (existing)
//   connection-status              NEW: the shell's "Disconnected, reconnecting…" indicator

const { expect } = require('@playwright/test');
const { Given, When, Then } = require('./fixtures');
const { railArea } = require('../support/area-menu');

// The answer's own HTTP reply updates the window while the relay holds every push: the steps wait for that
// state with the suite's usual timeout (a fixed short wait after the click failed on a loaded CI machine, #696)
const LOAD_TIMEOUT = 30000;
const WS_URL = /\/ws(\?.*)?$/;

const visibleGate = (page) => page.getByTestId('run-gate').filter({ visible: true }).first();
const gateCard = (page, { run, approval }) => page.locator(`[data-testid="run-gate"][data-run="${run}"][data-approval="${approval}"]`).filter({ visible: true }).first();
const waitingRows = (page) => page.getByTestId('run-queue-sidebar-item').and(page.locator('[data-kind="decision"]'));
const connectionStatus = (page) => page.getByTestId('connection-status');

function relayOf(e2e) {
  expect(e2e.liveRelay, 'the live updates relay was installed before the UI opened').toBeTruthy();
  return e2e.liveRelay;
}

// the gate in view, remembered for the scenario's next steps: { approval, run }
async function theGate(e2e) {
  if (e2e.gate) return e2e.gate;
  const card = visibleGate(e2e.window);
  await expect(card).toBeVisible({ timeout: LOAD_TIMEOUT });
  e2e.gate = { approval: await card.getAttribute('data-approval'), run: await card.getAttribute('data-run') };
  expect(e2e.gate.approval, 'the gate card names its gate').toBeTruthy();
  return e2e.gate;
}

// a call to the served engine's HTTP API, as another client makes it → the channel's result
const { callEngine } = require('../support/engine-api');

Given('the served engine has a project {string}', async ({ e2e }, name) => {
  await callEngine(e2e, 'projects:create', { name });
});

Given('the browser\'s live updates from the engine go through a relay I control', async ({ e2e }) => {
  // a served engine on a new workspace opens the first-run Setup (#319) over every page: the scenarios
  // start from Home, as a workspace set up before does (setupDone true, saved before the window loads)
  await callEngine(e2e, 'settings:set', { setupDone: true });
  const relay = { hold: false, down: false, links: new Set() };
  const cut = (link) => {
    relay.links.delete(link);
    link.ws.close().catch(() => {});
    link.server.close().catch(() => {});
  };
  relay.cutAll = () => [...relay.links].forEach(cut);
  await e2e.window.routeWebSocket(WS_URL, (ws) => {
    if (relay.down) {
      ws.close().catch(() => {});
      return;
    }
    const server = ws.connectToServer();
    const link = { ws, server };
    relay.links.add(link);
    ws.onMessage((message) => server.send(message));
    server.onMessage((message) => { if (!relay.hold) ws.send(message); });
    ws.onClose(() => cut(link));
    server.onClose(() => cut(link));
  });
  e2e.liveRelay = relay;
});

When('the browser stops receiving live updates from the engine', async ({ e2e }) => {
  await theGate(e2e);
  relayOf(e2e).hold = true;
});

When('the browser\'s live connection to the engine drops', async ({ e2e }) => {
  const relay = relayOf(e2e);
  // the UI is up and its channel connected before it is cut
  await expect(railArea(e2e.window, 'Home')).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect.poll(() => relay.links.size, { timeout: LOAD_TIMEOUT, message: 'the browser\'s live connection is open' }).toBeGreaterThan(0);
  relay.down = true;
  relay.cutAll();
});

When('the browser\'s live connection to the engine comes back', async ({ e2e }) => {
  const relay = relayOf(e2e);
  relay.down = false;
  relay.hold = false;
});

// confirms the choice without waiting for the card to change: the Then steps check what the window shows
When('I answer the gate card with its first choice', async ({ e2e }) => {
  const page = e2e.window;
  const gate = await theGate(e2e);
  await expect(waitingRows(page).and(page.locator(`[data-rq="${gate.run}"]`))).toBeVisible({ timeout: LOAD_TIMEOUT });
  e2e.gatesBefore = await waitingRows(page).count();
  const card = gateCard(page, gate);
  const choice = card.getByRole('radio').first();
  await expect(choice).toBeEnabled({ timeout: LOAD_TIMEOUT });
  await choice.click();
  // A runs:active refresh can remove the answered card before Playwright polls again.
  // Watch the same approval across redraws and retain only its visible acknowledgement.
  e2e.answerWatch = await card.evaluateHandle((current) => {
    const { run, approval } = current.dataset;
    const result = { text: '', stop: () => observer.disconnect() };
    const observer = new MutationObserver(() => {
      const cards = document.querySelectorAll('[data-testid="run-gate"]');
      for (const node of cards) {
        if (node.dataset.run !== run || node.dataset.approval !== approval || !node.checkVisibility({ visibilityProperty: true })) continue;
        if (!/\banswered\b/i.test(node.innerText)) continue;
        result.text = node.innerText;
        observer.disconnect();
        break;
      }
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    return result;
  });
  await card.getByTestId('gate-confirm').click();
});

Then('the gate card shows the gate answered', async ({ e2e }) => {
  const page = e2e.window;
  const card = gateCard(page, await theGate(e2e));
  const watch = e2e.answerWatch;
  try {
    await expect.poll(() => watch.evaluate((result) => result.text), { timeout: LOAD_TIMEOUT }).toMatch(/\banswered\b/i);
  } finally {
    await watch.evaluate((result) => result.stop());
    await watch.dispose();
  }
  await expect(card.getByTestId('run-gate-choice').filter({ visible: true }).and(page.locator(':enabled'))).toHaveCount(0, { timeout: LOAD_TIMEOUT });
});

Then('the sidebar shows one less run waiting at a gate', async ({ e2e }) => {
  expect(e2e.gatesBefore, 'the sidebar listed the gate before the answer').toBeGreaterThanOrEqual(1);
  await expect(waitingRows(e2e.window)).toHaveCount(e2e.gatesBefore - 1, { timeout: LOAD_TIMEOUT });
});

Then('the run\'s entry in the sidebar is no longer waiting at a gate', async ({ e2e }) => {
  const { run } = await theGate(e2e);
  const page = e2e.window;
  await expect(waitingRows(page).and(page.locator(`[data-rq="${run}"]`))).toHaveCount(0, { timeout: LOAD_TIMEOUT });
});


Then('the shell shows that it is reconnecting, without a dialog', async ({ e2e }) => {
  const page = e2e.window;
  const status = connectionStatus(page);
  await expect(status).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(status).toContainText(/reconnecting/i);
  await expect(page.getByRole('dialog').filter({ visible: true })).toHaveCount(0);
});

Then('the reconnecting indicator clears within {int} seconds', async ({ e2e }, seconds) => {
  await expect(connectionStatus(e2e.window)).toBeHidden({ timeout: seconds * 1000 });
});
