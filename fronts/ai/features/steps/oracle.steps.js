// Steps of fronts/ai/features/oracle.feature (#208): the Oracle's panel (docked on Home, the Dashboard before
// #254, a drawer elsewhere; opened by the sidebar's Oracle button) in a narrow window: the app never shifts sideways, the panel's header stays readable.
// #244: a routine wake-up is a code-only notice, the daily budget counts each turn's own cost (not
// Claude's cumulative session cost), the status shows the model and a fresh or resumed session.
// #184: the Oracle's memory is seeded with the owner's standing decisions, edited and saved by the
// owner, and imported from a pasted text (e.g. a Claude Code memory index).
// Locators are roles and data-testid only (skills/ui-conventions).

const fs = require('fs');
const path = require('path');
const { expect } = require('@playwright/test');
const { Given, When, Then } = require('../../../../features/steps/fixtures');
const { rail } = require('../../../../features/support/area-menu');
const { runTabRow, runScreenStatus } = require('../../../../features/support/run-screen');

// the Oracle's panel in view: the Dashboard's dock or the drawer (a closed drawer is aria-hidden and
// the dock of a hidden Dashboard is not rendered, so only the open one matches)
const oraclePanel = (page) => page.getByRole('complementary', { name: 'Oracle', exact: true });
const HEADER_BUTTONS = ['Night watch', 'Memory'];

const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

When('I open the Oracle', async ({ e2e }) => {
  const page = e2e.window;
  // a drawer the scenario left open (the Product Owner's, the Supervisor chat's) covers the sidebar:
  // the owner closes it first, by its backdrop, as a person would
  for (const backdrop of await page.locator('.drawer-backdrop:not(.hidden)').all()) {
    await backdrop.click({ position: { x: 5, y: 5 } });
    await expect(backdrop).toBeHidden();
  }
  const sidebar = page.getByTestId('sidebar-oracle');
  const rail = page.getByTestId('rail-oracle');
  await sidebar.or(rail).filter({ visible: true }).click();
  const panel = oraclePanel(page);
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId('oracle-activity')).toHaveAttribute('aria-pressed', 'true');
  await panel.getByTestId('oracle-conversation').click();
  await expect(panel.getByTestId('agent-chat-input')).toBeVisible();
});

When('I open the Oracle\'s {string} form', async ({ e2e }, button) => {
  const panel = oraclePanel(e2e.window);
  await panel.getByRole('button', { name: button, exact: true }).click();
  // the Night watch form has a Start button, the Memory form a Save button
  await expect(panel.getByRole('button', { name: /^(Start|Save|Edit)$/ }).first()).toBeVisible();
});

// one definition for both checks (#220, the suite's step budget): nothing scrolled sideways, and the
// sidebar still in view
Then('the page has not scrolled sideways and the sidebar is visible', async ({ e2e }) => {
  const shifted = await e2e.window.evaluate(() => {
    const boxes = [document.scrollingElement, document.querySelector('.shell'), document.querySelector('main.content'), document.querySelector('#view-dashboard')];
    return boxes.filter(Boolean).map((el) => ({ el: el.className || el.tagName, left: el.scrollLeft })).filter((x) => x.left !== 0);
  });
  expect.soft(shifted, 'boxes scrolled sideways').toEqual([]);
  const sidebar = rail(e2e.window); // #622: the bar of areas, at the window's left edge
  await expect.soft(sidebar, 'the sidebar').toBeInViewport();
  const box = await sidebar.boundingBox();
  expect.soft(box?.x, 'the sidebar\'s left edge').toBeGreaterThanOrEqual(0);
});

Then('the Oracle\'s title is readable, not covered by its header buttons', async ({ e2e }) => {
  const panel = oraclePanel(e2e.window);
  const title = panel.getByRole('heading', { name: 'Oracle', exact: true });
  await expect(title).toBeVisible();
  const t = await title.boundingBox();
  expect(t).not.toBeNull();
  expect(t.width).toBeGreaterThan(0);
  // not clipped: the whole word fits in its box
  expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  for (const name of HEADER_BUTTONS) {
    const button = panel.getByRole('button', { name, exact: true });
    await expect(button).toBeVisible();
    const b = await button.boundingBox();
    expect(overlaps(t, b), `"${name}" covers the title`).toBe(false);
  }
});

// ---- #244 ------------------------------------------------------------------------------------------

// a wake-up waits for its batch window (packages/engine/domains/oracle/oracle-wake.js BATCH_MS, 30 s) before it is posted
const WAKE_TIMEOUT = 90000;

When('I untick the Oracle wake-up {string}', async ({ e2e }, label) => {
  const box = e2e.window.getByRole('checkbox', { name: label, exact: true });
  await box.uncheck();
  await expect(box).not.toBeChecked();
});

// #560: the `finished` event's checkbox ("Runs that finish …") says in its label what a finished run now gets
Then('the Oracle wake-up for finished runs mentions {string}', async ({ e2e }, words) => {
  const box = e2e.window.getByRole('checkbox', { name: /^Runs that finish/ });
  await expect(box).toBeVisible();
  await expect(box).toHaveAccessibleName(new RegExp(words, 'i'));
});

// the run of the gate card in view, stopped (confirmed in the "Stop workflow" dialog). #412: Stop is
// on the Run screen's tab row (run-tab-row › run-stop), the status there (run-screen-status)
When('I stop the run', async ({ e2e }) => {
  const page = e2e.window;
  e2e.stoppedRunId = await page.getByTestId('run-gate').first().getAttribute('data-run');
  expect(e2e.stoppedRunId, 'the gate card names its run').toBeTruthy();
  await runTabRow(page).getByRole('button', { name: 'Stop', exact: true }).click();
  await page.getByRole('dialog', { name: 'Stop workflow' }).getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(runScreenStatus(page)).toHaveText(/cancelled/i, { timeout: 30000 });
});

Then('the Oracle shows a notice for the run with the status {string} and its cost', async ({ e2e, $testInfo }, status) => {
  $testInfo.setTimeout($testInfo.timeout + WAKE_TIMEOUT);
  const panel = oraclePanel(e2e.window);
  await panel.getByTestId('oracle-activity').click();
  const notice = panel.getByTestId('oracle-run-notice').and(panel.locator(`[data-run="${e2e.stoppedRunId}"]`));
  await expect(notice).toBeVisible({ timeout: WAKE_TIMEOUT });
  await expect(notice).toContainText(new RegExp(status, 'i'));
  await expect(notice).toContainText(/\$\d+\.\d{2}/);
});

// a fresh workspace's chat holds no other turn: any simulated answer would be the wake-up's model turn
Then('the Oracle did not answer the run\'s wake-up with a model turn', async ({ e2e }) => {
  const panel = oraclePanel(e2e.window);
  await panel.getByTestId('oracle-conversation').click();
  await expect(panel).not.toContainText('Simulated Oracle');
});

// <workspace>/oracle/usage.jsonl: one line per turn, as packages/engine/domains/oracle/oracle.js recordUsage writes them, with the
// cost Claude reports for a resumed session (cumulative over the session)
Given('the Oracle\'s usage log holds one session today reporting the cumulative costs {string}', async ({ e2e }, list) => {
  const costs = list.split(',').map((c) => Number(c.trim()));
  const dir = path.join(e2e.scratch, 'workspace', 'oracle');
  fs.mkdirSync(dir, { recursive: true });
  const now = Date.now();
  const lines = costs.map((costUsd, i) => JSON.stringify({
    ts: new Date(now - (costs.length - i) * 1000).toISOString(), provider: 'claude', model: 'claude-opus-5-5', tokens: {}, costUsd, sessionId: 'e2e-session-244',
  }));
  fs.appendFileSync(path.join(dir, 'usage.jsonl'), `${lines.join('\n')}\n`);
});

Then('the Oracle is not paused by budget', async ({ e2e }) => {
  const panel = oraclePanel(e2e.window);
  await expect(panel.getByRole('textbox')).toBeEnabled();
  await expect(panel).not.toContainText('Paused by budget');
});

Then('the Oracle\'s footer shows {string}', async ({ e2e }, text) => {
  await expect(oraclePanel(e2e.window).getByText(text, { exact: true })).toBeVisible();
});

When('I ask the Oracle {string}', async ({ e2e }, question) => {
  const panel = oraclePanel(e2e.window);
  const box = panel.getByRole('textbox');
  await expect(box).toBeEnabled({ timeout: 30000 });
  await box.fill(question);
  const send = panel.getByRole('button', { name: 'Send', exact: true });
  await expect(send).toBeEnabled();
  await send.click();
});

// the model ("Opus 5.5"), or the session: "fresh" (the last turn started a new session) or "resumed"
// (it went on with the session); one definition for both (#220, the suite's step budget)
Then('the Oracle\'s status shows the {word} {string}', async ({ e2e }, part, value) => {
  const model = oraclePanel(e2e.window).getByTestId('oracle-model');
  expect(['model', 'session']).toContain(part);
  if (part === 'session') {
    await expect.poll(() => model.getAttribute('title'), { timeout: 30000 }).toContain(value);
  } else {
    await expect(model).toContainText(value, { timeout: 30000 });
  }
});

// ---- #416 ------------------------------------------------------------------------------------------
// The question box keeps its accessible label and carries the keyboard hint in a tooltip.
// Suggestions are buttons, and an update links a finished run by its issue.
// (data-testid="oracle-run-event", NEW; key and title as a link), runs that finish together in one.
// Budget (e2e-suites.json, agents-and-oracle-oracle): +1 scenario (the runs of issues finishing), +5 step
// definitions: these 3 (no step of the suite reads the question box, the suggestions or a run message) and
// app.steps.js "the demo roadmap holds only one stage…" and local-backlog-simulation.steps.js "I run stage
// {int} of the roadmap as a simulation", reused, new to the suite.

Then('the Oracle\'s question box is labelled {string} and its tooltip includes {string}', async ({ e2e }, label, hint) => {
  const panel = oraclePanel(e2e.window);
  const box = panel.getByRole('textbox', { name: label, exact: true });
  await expect(box).toBeVisible();
  await expect.poll(() => box.getAttribute('title')).toContain(hint);
});

Then('the Oracle starts the conversation with the suggested question {string} as a button', async ({ e2e }, question) => {
  const button = oraclePanel(e2e.window).getByRole('button', { name: question, exact: true });
  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute('data-testid', 'oracle-suggestion');
  await expect(button).toBeEnabled();
});

// the stage's two simulated runs, then the wake-up window (WAKE_TIMEOUT), before the message is posted
const RUNS_TIMEOUT = 300000;
Then('the Oracle tells in one message {string}, linking {string} and {string}', async ({ e2e, $testInfo }, sentence, first, second) => {
  $testInfo.setTimeout($testInfo.timeout + RUNS_TIMEOUT + WAKE_TIMEOUT);
  const panel = oraclePanel(e2e.window);
  await panel.getByTestId('oracle-activity').click();
  const events = panel.getByTestId('oracle-run-event');
  const message = events.filter({ hasText: sentence });
  await expect(message).toHaveCount(1, { timeout: RUNS_TIMEOUT + WAKE_TIMEOUT });
  for (const issue of [first, second]) {
    await expect(message.getByRole('link', { name: issue, exact: true })).toBeVisible();
  }
  // the issues name the runs, not their ids (e.g. 20261208-090825-ab12)
  await expect(message).not.toContainText(/\b\d{8}-\d{6}\b/);
  // grouped: no other run message names these issues
  await expect(events.filter({ hasText: first })).toHaveCount(1);
  await expect(events.filter({ hasText: second })).toHaveCount(1);
});

// ---- #184 ------------------------------------------------------------------------------------------

// the memory panel (data-testid="oracle-memory"): its saved view, or its form with the "Memory" text box
const memoryPanel = (page) => oraclePanel(page).getByTestId('oracle-memory');
const memoryBox = (page) => memoryPanel(page).getByRole('textbox', { name: 'Memory', exact: true });

// what the memory shows, saved view or form: its text plus the values of its text boxes
const memoryText = (page) => memoryPanel(page).evaluate((el) => [el.innerText, ...[...el.querySelectorAll('textarea')].map((t) => t.value)].join('\n'));

// the form in edit mode (the saved view offers "Edit")
async function editMemory(page) {
  const edit = memoryPanel(page).getByRole('button', { name: 'Edit', exact: true });
  if (await edit.isVisible()) await edit.click();
  await expect(memoryBox(page)).toBeEditable();
}

Then('the Oracle\'s memory mentions {string}', async ({ e2e }, text) => {
  await expect(memoryPanel(e2e.window)).toBeVisible();
  await expect.poll(() => memoryText(e2e.window).then((t) => t.toLowerCase())).toContain(text.toLowerCase());
});

When('I add the standing decision {string} to the Oracle\'s memory', async ({ e2e }, decision) => {
  const page = e2e.window;
  await editMemory(page);
  const box = memoryBox(page);
  // the seeded decisions are loaded before the edit
  await expect(box).not.toHaveValue('');
  const current = await box.inputValue();
  await box.fill(`${current.replace(/\s+$/, '')}\n- ${decision}\n`);
});

// "Import" in the memory form shows a box for the pasted text (data-testid="oracle-memory-import") with
// its own "Import" button; the decisions it finds are added to the memory's draft, saved with Save
When('I import into the Oracle\'s memory the pasted text:', async ({ e2e }, pasted) => {
  const page = e2e.window;
  await editMemory(page);
  await memoryPanel(page).getByRole('button', { name: 'Import', exact: true }).first().click();
  const importer = memoryPanel(page).getByTestId('oracle-memory-import');
  await expect(importer).toBeVisible();
  await importer.getByRole('textbox').fill(pasted);
  await importer.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(importer).toBeHidden();
});

When('I save the Oracle\'s memory', async ({ e2e }) => {
  const panel = memoryPanel(e2e.window);
  await panel.getByRole('button', { name: 'Save', exact: true }).click();
  // saved: the panel goes back to its view, which offers "Edit"
  await expect(panel.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
});

