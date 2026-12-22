// Steps of features/206-run-chat-no-flicker.feature (#206): while a run is live, the run chat leaves the
// messages already on the screen alone (a message that changes is updated in place, its avatar and frame
// kept; the orchestrator's events message gets new rows), so nothing blinks, an expanded section stays
// open, and the chat still follows the latest message ("Jump to latest" as before).
//
// The run is a simulated feature run (features/support/workflows.js) with Validation "Validated": it goes
// through several agents' turns and orchestrator lines, then waits at a gate card. Its Start, its Activity tab
// and its gate card are the existing steps (fronts/build/features/steps/run.steps.js,
// features/steps/display-names.steps.js "I switch the run to its chat").
//
// "The same one on the screen" is a black-box check from the page: the step sets a JS property (MARK) on the
// element node and later looks for it; an element drawn again (a new node) has none. A property, not an
// attribute: the page's in-place update may sync a node's attributes with its html, never its properties.

const { expect } = require('@playwright/test');
const { When, Then } = require('./fixtures');

// The scenarios that mark the chat while the run is live open the app with "Given the app is open with
// simulated turns of a few seconds" (fronts/build/features/steps/roadmap.steps.js: mock delay scale 1, an
// agent's turn of about 1.5 to 3 s): with the default 0.02 the run already waits at its gate when the
// chat opens, so no message arrives after the mark.
const LOAD_TIMEOUT = 30000;
// a simulated feature run (Validated) reaches its first gate in well under two minutes
const GATE_TIMEOUT = 120000;

const scroller = (page) => page.getByTestId('run-activity');
const chat = (page) => scroller(page).locator('.ra-list');
const jumpButton = (page) => scroller(page).getByTestId('run-activity-latest');
// the agents' turns and the gate: their number grows as the run goes on
const progress = (page) => chat(page).locator('[data-testid="run-chat-turn"], [data-testid="run-chat-gate"]');
// the property a step sets on a node to find the same node later (page.evaluate runs in the page's world)
const MARK = '__e2e206';

When('I expand the first list of the orchestrator\'s events in the run chat', async ({ e2e }) => {
  const events = chat(e2e.window).getByTestId('run-chat-events').filter({ visible: true }).first();
  await expect(events).toBeVisible({ timeout: GATE_TIMEOUT });
  await events.locator('summary').click();
  await expect(events).toHaveJSProperty('open', true);
  await events.evaluate((el, mark) => { el[mark] = 'expanded'; }, MARK);
  e2e.progressAtMark = await progress(e2e.window).count();
});

When('I note the messages in the run chat and their avatars', async ({ e2e }) => {
  const box = chat(e2e.window);
  await expect(box.locator(':scope > li').first()).toBeVisible({ timeout: GATE_TIMEOUT });
  e2e.notedMessages = await box.evaluate((root, mark) => {
    let n = 0;
    for (const msg of root.querySelectorAll(':scope > li')) {
      const avatar = msg.querySelector('.ra-face');
      if (!avatar) continue;
      msg[mark] = `message-${n}`;
      avatar[mark] = `avatar-${n}`;
      n += 1;
    }
    return n;
  }, MARK);
  expect(e2e.notedMessages, 'the run chat shows messages with an avatar').toBeGreaterThan(0);
  e2e.progressAtMark = await progress(e2e.window).count();
});

// at least one more agent's turn or the gate after the mark, then the run waits at its gate card
When('more of the run\'s messages arrive, up to its gate card', async ({ e2e }) => {
  const page = e2e.window;
  expect(e2e.progressAtMark, 'a step noted the run chat before').not.toBeUndefined();
  await expect.poll(() => progress(page).count(), { message: 'more messages arrive in the run chat', timeout: GATE_TIMEOUT })
    .toBeGreaterThan(e2e.progressAtMark);
  await expect(chat(page).getByTestId('run-chat-gate').first()).toBeVisible({ timeout: GATE_TIMEOUT });
});

Then('the list of the orchestrator\'s events I expanded is still open, the same one on the screen', async ({ e2e }) => {
  const found = await chat(e2e.window).evaluate((root, mark) => {
    const lists = [...root.querySelectorAll('[data-testid="run-chat-events"]')].filter((el) => el[mark] === 'expanded');
    const el = lists[0];
    return { count: lists.length, open: Boolean(el?.open), visible: Boolean(el && el.isConnected && el.getClientRects().length) };
  }, MARK);
  expect(found, 'the expanded list was not drawn again: the same node, still open and on the screen').toEqual({ count: 1, open: true, visible: true });
});

Then('every message I noted is still the same one on the screen, with the same avatar', async ({ e2e }) => {
  const kept = await chat(e2e.window).evaluate((root, { n, mark }) => {
    const all = [...root.querySelectorAll('*')];
    const out = [];
    for (let i = 0; i < n; i += 1) {
      const msg = all.find((el) => el[mark] === `message-${i}`);
      const avatar = msg && [...msg.querySelectorAll('*')].find((el) => el[mark] === `avatar-${i}`);
      out.push({ i, message: Boolean(msg), avatar: Boolean(avatar), text: (msg?.innerText || '').slice(0, 60) });
    }
    return out;
  }, { n: e2e.notedMessages, mark: MARK });
  const redrawn = kept.filter((k) => !k.message || !k.avatar);
  expect(redrawn, `messages or avatars drawn again: ${JSON.stringify(redrawn)}`).toEqual([]);
});

// The gate appears as an entry in the run's history. Only the main gate accepts a decision.
Then('the run chat shows a gate card waiting for my approval', async ({ e2e }) => {
  await expect(chat(e2e.window).getByTestId('run-chat-gate').first()).toBeVisible({ timeout: GATE_TIMEOUT });
});

Then('the run chat shows its latest message, the gate card, without a "Jump to latest" button', async ({ e2e }) => {
  const page = e2e.window;
  await expect(chat(page).getByTestId('run-chat-gate').last()).toBeInViewport({ timeout: LOAD_TIMEOUT });
  await expect(jumpButton(page)).toBeHidden();
});

When('I scroll the run chat up to its first message', async ({ e2e }) => {
  const s = scroller(e2e.window);
  await expect(s).toBeVisible({ timeout: LOAD_TIMEOUT });
  await s.evaluate((el) => { el.scrollTop = 0; el.dispatchEvent(new Event('scroll')); });
});

Then('the run chat offers a "Jump to latest" button', async ({ e2e }) => {
  await expect(jumpButton(e2e.window)).toBeVisible({ timeout: LOAD_TIMEOUT });
});

When('I click "Jump to latest" in the run chat', async ({ e2e }) => {
  await jumpButton(e2e.window).click();
});
