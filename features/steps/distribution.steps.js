// Steps of features/settings/agents/distribution.feature (#924, #925): Settings › Agents and accounts › Distribution, the
// order and the limits new work follows. The accounts, the tabs and the Accounts list are accounts-v2.steps.js's.
// Locators are roles and data-testid only (skills/ui-conventions).
//
// What the scenarios expect of the UI (NEW: added by #924):
//   accounts-v2-dist-row        one account, in the priority order, with data-account-id; a person drags it, and a drop on the
//                               upper half of another row puts it before that one. Inside it:
//                               accounts-v2-dist-name, accounts-v2-dist-state (the state's words, nothing else),
//                               accounts-v2-dist-up and accounts-v2-dist-down (Move up, Move down) and, for an API account,
//                               accounts-v2-dist-limits, the button that opens its limits
//   accounts-v2-dist-announce   the live region: the moved account's name and its new position
//   accounts-v2-dist-threshold  the global select, by value ("90")
//   accounts-v2-dist-reserve    the checkbox of the switch, inside its label
//   accounts-v2-dist-policy     the radios "Subscriptions only", "API as reserve" and "Subscriptions and API", each in its label
//   accounts-v2-dist-refusal    why a save was refused
//   accounts-v2-limits-form     the limits dialog, with accounts-v2-limits-daily and accounts-v2-limits-save
// and (NEW: added by #925):
//   accounts-v2-dist-strategy   the radios "Priority", "Alternating" and "Smart", each in its label; the accessible name of the
//                               last two has "Beta"
//   accounts-v2-dist-next       the next run, only with a queue. Inside it accounts-v2-dist-next-run (the run's title),
//                               accounts-v2-dist-next-model, accounts-v2-dist-next-account (the expected account) and
//                               accounts-v2-dist-next-reason
//
// Every run is simulated (mock: true, and the app refuses any other). The account it uses and its wait are read from its
// events.jsonl: the session that names an account, and run.waiting_credits. Runs are left as they are: the app ends them.

const fs = require('fs');
const path = require('path');
const { expect } = require('@playwright/test');
const { Then, When } = require('./fixtures');
const { FEATURE, LOCAL } = require('../support/workflows');

const LOAD_TIMEOUT = 30000;
const RUN_TIMEOUT = 60000;
const { writeConfig } = require(path.join(__dirname, '..', '..', 'packages', 'engine', 'domains', 'accounts', 'store'));
const { visibleTestId, accountId, savedConfig } = require('../support/accounts');
const rowOf = (page, name) => visibleTestId(page, 'accounts-v2-dist-row').and(page.locator(`[data-account-id="${accountId(name)}"]`));
const MOVES = { 'Move up': 'accounts-v2-dist-up', 'Move down': 'accounts-v2-dist-down' };
const POLICIES = { 'Subscriptions only': 'subscriptions-only', 'API as reserve': 'api-reserve', 'Subscriptions and API': 'subscriptions-and-api' };
const STRATEGIES = { Priority: 'priority', Alternating: 'alternating', Smart: 'smart' };
const BETA = ['Alternating', 'Smart'];
// what the owner chooses with radios: the field of config.json, the group on the page and the value of each name
const CHOICES = {
  'API policy': { field: 'policy', group: 'accounts-v2-dist-policy', values: POLICIES },
  strategy: { field: 'strategy', group: 'accounts-v2-dist-strategy', values: STRATEGIES },
};

function moveButton(page, name, move) {
  if (!MOVES[move]) throw new Error(`no move "${move}" (known: ${Object.keys(MOVES).join(', ')})`);
  return rowOf(page, name).getByTestId(MOVES[move]);
}

// ---- the order -------------------------------------------------------------------------------------------------

Then('Limits per account lists, in the saved priority:', async ({ e2e }, table) => {
  const rows = visibleTestId(e2e.window, 'accounts-v2-dist-row');
  const expected = table.hashes();
  await expect(rows.getByTestId('accounts-v2-dist-name')).toHaveText(expected.map((r) => r.account), { timeout: LOAD_TIMEOUT });
  await expect(rows.getByTestId('accounts-v2-dist-state')).toHaveText(expected.map((r) => r.state));
  await expect.poll(() => savedConfig(e2e).order, { timeout: LOAD_TIMEOUT }).toEqual(expected.map((r) => accountId(r.account)));
});

When('I drag the account {string} above the account {string}', async ({ e2e }, name, target) => {
  const page = e2e.window;
  // held by its name, where there is no control
  await rowOf(page, name).getByTestId('accounts-v2-dist-name').dragTo(rowOf(page, target), { targetPosition: { x: 40, y: 4 }, timeout: LOAD_TIMEOUT });
});

// With the keyboard
When('I press {string} for the account {string}', async ({ e2e }, move, name) => {
  const button = moveButton(e2e.window, name, move);
  await button.focus({ timeout: LOAD_TIMEOUT });
  await expect(button).toBeFocused();
  await e2e.window.keyboard.press('Enter');
});

Then('{string} is announced at position {int}, and the focus stays on its {string}', async ({ e2e }, name, position, move) => {
  const page = e2e.window;
  const announced = page.getByTestId('accounts-v2-dist-announce');
  await expect(announced).toContainText(name, { timeout: LOAD_TIMEOUT });
  await expect(announced).toContainText(new RegExp(`\\b${position}\\b`));
  await expect.poll(() => savedConfig(e2e).order?.indexOf(accountId(name)), { timeout: LOAD_TIMEOUT }).toBe(position - 1);
  await expect(moveButton(page, name, move)).toBeFocused();
});

// ---- the threshold, the reserve and the policy -----------------------------------------------------------------

Then('the switching threshold is {int}%', async ({ e2e }, threshold) => {
  await expect(visibleTestId(e2e.window, 'accounts-v2-dist-threshold')).toHaveValue(String(threshold), { timeout: LOAD_TIMEOUT });
});

// The switch hides its checkbox: its label is what the owner clicks
When('I turn the reserve {string}', async ({ e2e }, to) => {
  const page = e2e.window;
  const reserve = page.getByTestId('accounts-v2-dist-reserve');
  await expect(reserve).toBeChecked({ checked: to !== 'on', timeout: LOAD_TIMEOUT });
  await page.locator('label').filter({ has: reserve }).click();
});

// `reserve` has no line in a file saved before it was changed: off
Then('the reserve is {string}', async ({ e2e }, value) => {
  const on = value === 'on';
  await expect(e2e.window.getByTestId('accounts-v2-dist-reserve')).toBeChecked({ checked: on, timeout: LOAD_TIMEOUT });
  await expect.poll(() => { const { revision, reserve = false } = savedConfig(e2e); return revision && reserve; }, { timeout: LOAD_TIMEOUT }).toBe(on);
});

// A strategy's name may go on with its badge and its line: it is found by its first word
When(/^I choose the (API policy|strategy) "([^"]+)"$/, async ({ e2e }, what, name) => {
  const page = e2e.window;
  const { field, group, values } = CHOICES[what];
  if (!values[name]) throw new Error(`no ${what} "${name}" (known: ${Object.keys(values).join(', ')})`);
  const radio = page.getByRole('radio', what === 'strategy' ? { name: new RegExp(`^${name}\\b`) } : { name, exact: true });
  // `has` is looked for inside each label, so the radio's locator cannot start from the group around the labels
  await visibleTestId(page, group).locator('label').filter({ has: radio }).click({ timeout: LOAD_TIMEOUT });
  await expect(radio).toBeChecked();
  if (BETA.includes(name)) await expect(radio).toHaveAccessibleName(/\bBeta\b/);
  await expect.poll(() => savedConfig(e2e)[field], { timeout: LOAD_TIMEOUT }).toBe(values[name]);
});

// ---- the limits of an API account ------------------------------------------------------------------------------

When('I change the daily cap of the account {string} from {string} to {string}', async ({ e2e }, name, before, after) => {
  const page = e2e.window;
  const opener = rowOf(page, name).getByTestId('accounts-v2-dist-limits');
  await opener.click({ timeout: LOAD_TIMEOUT });
  const form = visibleTestId(page, 'accounts-v2-limits-form');
  const daily = form.getByTestId('accounts-v2-limits-daily');
  await expect(daily).toHaveValue(new RegExp(`^${before}([.,]00)?$`));
  await daily.fill(after);
  await form.getByTestId('accounts-v2-limits-save').click();
  await expect(form).toHaveCount(0, { timeout: LOAD_TIMEOUT });
  await expect(opener).toBeFocused();
});

// ---- another window --------------------------------------------------------------------------------------------

// Told, it is the service that saves it, as for any window. Not told, the engine's store writes the file from this
// process: the app sends no accounts:changed, and the page reads the list again only with a change or each minute
When(/^another window sets the switching threshold to (\d+)%(, and this window is not told)?$/, async ({ e2e }, value, untold) => {
  const threshold = Number(value);
  if (untold) {
    await writeConfig(e2e.accountsWorkspace, { threshold }, { revision: savedConfig(e2e).revision });
    return;
  }
  const answer = await e2e.window.evaluate(async (percent) => {
    try {
      const { revision } = await window.api.listAccounts();
      return await window.api.saveAccountDistribution(revision, undefined, percent);
    } catch (e) { return { thrown: String(e?.message || e) }; }
  }, threshold);
  expect(answer, 'window.api.saveAccountDistribution').toMatchObject({ ok: true });
});

Then('Distribution says that another window changed the accounts', async ({ e2e }) => {
  await expect(visibleTestId(e2e.window, 'accounts-v2-dist-refusal')).toContainText(/another window|changed/i, { timeout: LOAD_TIMEOUT });
});

// ---- the next simulated run ------------------------------------------------------------------------------------

// An API account takes only a model with a known price: the ones of the workflow's Claude agents, in US$ per million tokens
const PRICES = Object.fromEntries(['claude-fable-5-2', 'claude-haiku-5-5', 'claude-opus-5-5', 'claude-sonnet-5-5'].map((model) => [model, { input: 1, output: 5 }]));

// Started as the Start panel starts one (window.api.startRun), with Settings still open
async function startSimulatedRun(e2e) {
  const { project } = e2e;
  const res = await e2e.window.evaluate(async ({ file, inputs, prices, projectId }) => {
    try {
      await window.api.setSettings({ prices });
      const out = await window.api.startRun({ file, mock: true, projectId, inputs });
      return { runId: out?.runId || null, answer: out };
    } catch (e) { return { thrown: String(e?.message || e) }; }
  }, { file: FEATURE.file, inputs: { task: 'Add a /health endpoint', repo_path: project.folder || project.repo, ...LOCAL }, prices: PRICES, projectId: project.id });
  expect(res.thrown, 'window.api.startRun rejected').toBeFalsy();
  expect(res.runId, `the run started (${JSON.stringify(res.answer)})`).toBeTruthy();
  e2e.startedRunId = res.runId;
}

When('I start a simulated run on the accounts', async ({ e2e }) => startSimulatedRun(e2e));

// What the accounts did with the run first: the account of its first session on one, or "waits"
function accountOfRun(e2e) {
  let text = '';
  try { text = fs.readFileSync(path.join(e2e.scratch, 'workspace', 'runs', e2e.startedRunId, 'events.jsonl'), 'utf8'); } catch { /* not written yet */ }
  for (const line of text.split('\n')) {
    let event;
    try { event = JSON.parse(line); } catch { continue; } // the last line, still being written
    if (event.type === 'run.waiting_credits') return 'waits';
    if (event.type === 'session.opened' && event.session?.account_id) return event.session.account_id;
  }
  return null;
}

Then('the simulated run uses the account {string}', async ({ e2e }, name) => {
  await expect.poll(() => accountOfRun(e2e), { timeout: RUN_TIMEOUT }).toBe(accountId(name));
});

Then('the simulated run waits for an account', async ({ e2e }) => {
  await expect.poll(() => accountOfRun(e2e), { timeout: RUN_TIMEOUT }).toBe('waits');
});

// ---- the next run (#925) ---------------------------------------------------------------------------------------

// The speed of the simulated turns that start from now on: the engine runs in the app's main process and reads it at
// the start of each turn. Returns the one it had
const setTurnDelay = (e2e, scale) => e2e.app.evaluate((_electron, value) => {
  const before = process.env.CRAFTORIO_MOCK_DELAY_SCALE;
  process.env.CRAFTORIO_MOCK_DELAY_SCALE = value;
  return before;
}, String(scale));

// One run at a time, simulations included (Concurrent runs off). The run in progress stays in its first turn until the
// step below stops it, so the started roadmap's items stay in the queue
When('a simulated run takes the only run slot, and the roadmap waits for it', async ({ e2e }) => {
  const page = e2e.window;
  await page.evaluate(() => window.api.setSettings({ concurrentRuns: { enabled: false, countSimulations: true } }));
  e2e.turnDelay = await setTurnDelay(e2e, 1e6);
  await startSimulatedRun(e2e);
  e2e.slotHolder = e2e.startedRunId;
  await expect.poll(() => accountOfRun(e2e), { timeout: RUN_TIMEOUT }).toBeTruthy();
  const queued = await page.evaluate(async (projectId) => {
    try {
      await window.api.startRoadmap(projectId, true, null, 'continue');
      return (await window.api.runQueue(projectId)).queued.length;
    } catch (e) { return { thrown: String(e?.message || e) }; }
  }, e2e.project.id);
  expect(queued, 'the items of the roadmap in the queue').toBeGreaterThan(0);
});

When('the run in progress is stopped, and the queued run {string} starts', async ({ e2e }, title) => {
  await setTurnDelay(e2e, e2e.turnDelay);
  await e2e.window.evaluate((runId) => window.api.stopRun(runId), e2e.slotHolder);
  const startedRun = () => {
    try {
      const { stages } = JSON.parse(fs.readFileSync(path.join(e2e.scratch, 'workspace', 'backlog', `${e2e.project.id}.roadmap.json`), 'utf8'));
      return stages.flatMap((s) => s.items).find((x) => x.title === title)?.runId ?? null;
    } catch { return null; } // being replaced
  };
  await expect.poll(startedRun, { timeout: RUN_TIMEOUT }).toBeTruthy();
  e2e.startedRunId = startedRun();
});

Then(/^Distribution shows (?:no next run|the next run "([^"]+)" on the account "([^"]+)")$/, async ({ e2e }, title, account) => {
  const page = e2e.window;
  const card = visibleTestId(page, 'accounts-v2-dist-next');
  // the page has drawn the distribution, so a missing card is not one still to come
  await expect(visibleTestId(page, 'accounts-v2-dist-strategy')).toBeVisible({ timeout: LOAD_TIMEOUT });
  if (!title) {
    await expect(card).toHaveCount(0);
    return;
  }
  await expect(card.getByTestId('accounts-v2-dist-next-account')).toContainText(account, { timeout: LOAD_TIMEOUT });
  await expect(card.getByTestId('accounts-v2-dist-next-run')).toContainText(title);
  await expect(card.getByTestId('accounts-v2-dist-next-model')).toHaveText(/opus|sonnet|haiku|fable/i);
});

// The times of both are in the unit tests: here the clock runs on while the scenario does
Then('the reason of the next run compares {int} points left of {string} with {int} of {string}', async ({ e2e }, points, name, otherPoints, other) => {
  const reason = visibleTestId(e2e.window, 'accounts-v2-dist-next-reason');
  for (const said of [name, new RegExp(`\\b${points}\\b`), other, new RegExp(`\\b${otherPoints}\\b`)]) {
    await expect(reason).toContainText(said, { timeout: LOAD_TIMEOUT });
  }
});
