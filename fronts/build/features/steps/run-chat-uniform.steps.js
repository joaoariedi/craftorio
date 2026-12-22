// #201: verify authors and geometry in the Activity feed, and answer in the single shared gate.
const { expect } = require('@playwright/test');
const { When, Then } = require('../../../../features/steps/fixtures');
const { LOAD_TIMEOUT, openRunPanel } = require('../../../../features/support/run-screen');

// a simulated Security run reaches major_gate in well under a minute
const GATE_TIMEOUT = 120000;
const chat = (page) => page.getByTestId('run-activity').locator('.ra-list');
const question = (page) => chat(page).getByTestId('run-chat-gate').last();
const gate = page => page.getByTestId('run-gate').filter({ visible: true });

When("I open the run's chat", async ({ e2e }) => {
  const page = e2e.window;
  await openRunPanel(page, 'Activity');
  await expect(chat(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
});

Then('the run chat asks me a question at the major upgrade gate, waiting for my answer', async ({ e2e }) => {
  const q = question(e2e.window);
  await expect(q).toBeVisible({ timeout: GATE_TIMEOUT });
  await expect(q).toHaveAttribute('data-speaker', 'human');
  await expect(q.getByTestId('run-gate-choice')).toHaveCount(0);
  await expect(q.getByTestId('run-chat-gate-state')).toHaveAttribute('data-state', 'waiting');
  await expect(gate(e2e.window).getByTestId('run-gate-choice')).toHaveCount(2);
});

// the same mould for all: an author, an avatar, and the same width (within a pixel) for every message
Then('every message of the run chat has its author, its avatar and the same width', async ({ e2e }) => {
  const shapes = await chat(e2e.window).evaluate((box) => [...box.querySelectorAll(':scope > li > article')].filter((el) => el.offsetParent !== null).map((el) => {
    const av = el.querySelector(':scope > .ra-face');
    return { cls: el.className, author: el.querySelector('.ra-by strong')?.textContent.trim(), speaker: el.dataset.speaker || null, width: Math.round(el.getBoundingClientRect().width), avatar: av ? Math.round(av.getBoundingClientRect().width) : 0 };
  }));
  expect(shapes.length, 'messages in the run chat').toBeGreaterThan(3);
  for (const s of shapes) {
    expect(s.cls, 'every message is the mould').toMatch(/\bra-line\b/);
    expect(['agent', 'machine', 'human'], `the author of ${s.cls}`).toContain(s.speaker);
    expect(s.author).toBeTruthy();
    expect(s.avatar, `the avatar of ${s.cls}`).toBe(36);
  }
  const widths = [...new Set(shapes.map((s) => s.width))];
  expect(Math.max(...widths) - Math.min(...widths), `one width for all (${widths.join(', ')})`).toBeLessThanOrEqual(1);
});

Then("the orchestrator's messages in the run chat show the orchestrator's console", async ({ e2e }) => {
  const orch = chat(e2e.window).locator(':scope > li > .ra-line[data-speaker="machine"]');
  expect(await orch.count(), "the orchestrator's messages").toBeGreaterThan(0);
  for (const m of await orch.all()) {
    await expect(m.locator(':scope > .ra-face svg')).toHaveCount(1);
    // the console's screen and its three status lights (Robots.speaker('orchestrator'))
    await expect(m.locator(':scope > .ra-face svg rect[fill="#090c14"]')).toHaveCount(1);
  }
});

When("I answer the run chat's question with {string}", async ({ e2e }, choice) => {
  const card = gate(e2e.window);
  const option = card.getByTestId('gate-option').filter({ has: e2e.window.locator(`[data-choice="${choice}"]`) });
  await option.getByRole('radio').check();
  await card.getByTestId('gate-confirm').click();
});

Then("the run chat's question says it was answered", async ({ e2e }) => {
  await expect(question(e2e.window).getByTestId('run-chat-gate-state')).toHaveAttribute('data-state', 'answered', { timeout: LOAD_TIMEOUT });
});

Then('my answer appears as mine in the original question on the right', async ({ e2e }) => {
  const q = question(e2e.window);
  const reply = q.getByTestId('run-chat-reply');
  await expect(reply).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(reply).toHaveAttribute('data-speaker', 'you');
  await expect(reply).not.toHaveText('');
  const [avatar, bubble] = await Promise.all([q.locator('.ra-face').boundingBox(), q.locator('.ra-bubble').boundingBox()]);
  expect(avatar.x).toBeGreaterThanOrEqual(bubble.x + bubble.width);
});
