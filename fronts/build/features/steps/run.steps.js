// Steps of fronts/build/features/run.feature (#222): the Start panel, a simulated run of the demo project, its
// gate card; the "Developer effort" field next to "Developer model" (#286); the chat of a run
// interrupted at a gate (#288: the note "Interrupted at <step>" and its Resume button); the hotfix lane (#787:
// the Start panel's rollback offer, the Run screen's hotfix banner and its verdict after the merge); AI
// Development's Warm Up step (#301), its affected suite's card and run report (#304), and the "Not
// tested green" pill of a run built without a green suite (#396), a deterministic step's "Live
// terminal" and "↗" on its card (#465), the Start panel's inputs of a
// chosen workflow (fronts/build/features/pipelines.feature, #378), the gate card's fixed shape and its
// visual baseline (#438). Locators are
// roles and data-testid only (skills/ui-conventions).

const fs = require('fs');
const path = require('path');
const { expect } = require('@playwright/test');
const { Given, When, Then } = require('../../../../features/steps/fixtures');
const { LOAD_TIMEOUT: SCREEN_TIMEOUT, openRunPanel, openRunSessions, openStartPanel, runAction, runScreenStatus, runTab } = require('../../../../features/support/run-screen');
const { FIX, FORK, LOCAL, REMOTE, fileOf } = require('../../../../features/support/workflows');
const { fitToBaseline } = require('../../../../features/support/baseline-size');

// a simulated run of feature (Validation "Validated") reaches its first gate in well under a minute
const GATE_TIMEOUT = 120000;

// #412: no Start in the header: the Start panel opens from Projects › the demo project's "Start workflow"
When('I open the Start panel', async ({ e2e }) => {
  await openStartPanel(e2e);
});

// A short enum (workflow-inputs.js MAX_PILLS/MAX_PILL_LABEL) is a radiogroup of pills; a longer one
// (e.g. Mode's "Remote (pull request)") is a <select>: both are "the field named {field}".
When('I pick {string} for {string}', async ({ e2e }, option, field) => {
  const page = e2e.window;
  // the field's accessible name may end with its note, "from the project" or "detected" (workflow-inputs.js
  // fieldHtml), on a project whose settings or files set the value: the name starts with the field
  const name = new RegExp(`^${field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?: (?:from the project|detected))?$`);
  const group = page.getByRole('radiogroup', { name });
  if (await group.count()) {
    await group.first().getByRole('radio', { name: option, exact: true }).click();
  } else {
    await page.getByRole('combobox', { name }).first().selectOption({ label: option });
  }
});

Then('{string} offers {string}, {string} and {string}', async ({ e2e }, field, a, b, c) => {
  const group = e2e.window.getByRole('radiogroup', { name: field, exact: true });
  for (const name of [a, b, c]) await expect(group.getByRole('radio', { name, exact: true })).toBeVisible();
});

Then('{string} is selected for {string}', async ({ e2e }, option, field) => {
  await expect(e2e.window.getByRole('radiogroup', { name: field, exact: true }).getByRole('radio', { name: option, exact: true })).toHaveAttribute('aria-checked', 'true');
});

When('I start a simulated run with the task {string}', async ({ e2e }, task) => {
  const page = e2e.window;
  await openStartPanel(e2e);
  await page.getByTestId('start-main-input').fill(task);
  await page.getByRole('checkbox', { name: /Simulation mode/ }).check();
  await page.getByTestId('start-workflow').click();
});

// #412: the run's status is on the Run screen's tab row
Then('the run is running', async ({ e2e }) => {
  const status = runScreenStatus(e2e.window);
  await expect(status).toBeVisible({ timeout: 30000 });
  await expect(status).not.toHaveAttribute('data-status', 'idle', { timeout: 30000 });
});

Then('a gate card waits for my approval', async ({ e2e }) => {
  await expect(e2e.window.getByTestId('run-gate').first()).toBeVisible({ timeout: GATE_TIMEOUT });
});

// #423: a run that only waits (at a human gate, or for its PR's merge) holds no run slot. The Run
// screen labels it: data-testid="run-queue-state", its text "Waiting · out of the queue".
Then('the run says it is waiting, out of the run queue', async ({ e2e }) => {
  const label = e2e.window.getByTestId('run-queue-state').filter({ visible: true }).first();
  await expect(label).toContainText(/waiting/i, { timeout: SCREEN_TIMEOUT });
  await expect(label).toContainText(/out of the queue/i);
});

// #423: Runs and the Roadmap show the slots in use against the runs waiting, data-testid=
// "run-slots-summary", e.g. "3/3 working · 5 waiting for merge" (the maximum is the machine's, so any)
Then('the run slots show {int} working and {int} waiting', async ({ e2e }, working, waiting) => {
  const summary = e2e.window.getByTestId('run-slots-summary').filter({ visible: true }).first();
  await expect(summary).toContainText(new RegExp(`(^|\\D)${working}/\\d+ working\\b`), { timeout: SCREEN_TIMEOUT });
  await expect(summary).toContainText(new RegExp(`(^|\\D)${waiting} waiting\\b`));
});

Then('the gate card shows its summary and its buttons', async ({ e2e }) => {
  const card = e2e.window.getByTestId('run-gate').first();
  await expect(card.getByText('Approval required', { exact: true })).toBeVisible();
  await expect(card.getByTestId('gate-what')).toBeVisible();
  await expect(card.getByTestId('gate-what')).toHaveText(/\S/);
  await expect(card).toContainText(/step:\s*[\w.-]+/); // kept in the markup for the Oracle context
  await expect(card.locator('.run-oracle-column')).toHaveCount(1);
  await expect(card.locator('.run-oracle-mark')).toHaveCount(0);
  const buttons = card.getByTestId('run-gate-choice');
  await expect(buttons.first()).toBeEnabled();
  expect(await buttons.count()).toBeGreaterThanOrEqual(2);
});

// ---- #438: the gate card's fixed shape --------------------------------------------------------------
// The shared gate above the tabs. In order: what happened as its title (gate-what), the recommendation in its own block
// (gate-recommendation), a "Before answering" line when there is one (gate-before-answering), the options
// as a choice list (gate-option, role radio, data-recommended="true" on the recommended one, pre-selected,
// its reason right under it; each option's one-line consequence: gate-option-consequence) in a fixed order
// (move forward first, "Stop the run" last), one Confirm button (gate-confirm), Details collapsed
// (gate-details, a <details>); the status is the border's colour, no ✖ / ✔ in the text.
// (escRe is this file's, further down)
const shapedGate = (page) => page.getByTestId('run-gate').filter({ visible: true }).first();
const topOf = async (locator) => (await locator.boundingBox()).y;

Then('the gate card says {string} as its title, then offers these options in this order:', async ({ e2e }, what, table) => {
  const card = shapedGate(e2e.window);
  await expect(card).toBeVisible({ timeout: GATE_TIMEOUT });
  const title = card.getByTestId('gate-what');
  await expect(title).toHaveCount(1);
  await expect(title).toContainText(what);
  const labels = table.raw().map((r) => r[0]);
  const options = card.getByTestId('gate-option');
  await expect(options).toHaveCount(labels.length);
  for (const [i, label] of labels.entries()) {
    const option = options.nth(i);
    // the option's label starts with the expected text ("Stop the run" also matches "Stop the run (branch kept to resume)")
    await expect(option.getByRole('radio', { name: new RegExp(`^${escRe(label)}`) })).toHaveCount(1);
    await expect(option.getByTestId('gate-option-consequence')).toHaveText(/\S/);
  }
  expect(await topOf(title), 'the title is above the options').toBeLessThan(await topOf(options.first()));
});

Then('the gate card recommends {string}, pre-selected with the reason {string} under it', async ({ e2e }, label, reason) => {
  const card = shapedGate(e2e.window);
  const block = card.getByTestId('gate-recommendation');
  await expect(block).toBeVisible({ timeout: SCREEN_TIMEOUT });
  await expect(block).toContainText(label);
  const recommended = card.locator('[data-testid="gate-option"][data-recommended="true"]');
  await expect(recommended).toHaveCount(1);
  await expect(recommended.getByRole('radio', { name: new RegExp(`^${escRe(label)}`) })).toBeChecked();
  await expect(recommended).toContainText(reason);
  // the only option pre-selected is the recommended one, wherever it sits in the list
  await expect(card.getByTestId('gate-option').getByRole('radio', { checked: true })).toHaveCount(1);
  const title = card.getByTestId('gate-what');
  const firstOption = card.getByTestId('gate-option').first();
  expect(await topOf(block), 'the recommendation is under the title').toBeGreaterThan(await topOf(title));
  expect(await topOf(block), 'the recommendation is above the options').toBeLessThan(await topOf(firstOption));
});

Then('the gate card says {string} before its options', async ({ e2e }, text) => {
  const card = shapedGate(e2e.window);
  const line = card.getByTestId('gate-before-answering');
  await expect(line).toBeVisible({ timeout: SCREEN_TIMEOUT });
  await expect(line).toContainText(text);
  expect(await topOf(line), '"Before answering" is above the options').toBeLessThan(await topOf(card.getByTestId('gate-option').first()));
});

Then(/^the gate card has one (disabled )?"([^"]+)" button, its Details collapsed and no ✖ or ✔ in its text$/, async ({ e2e }, disabled, confirm) => {
  const card = shapedGate(e2e.window);
  await expect(card).toBeVisible({ timeout: GATE_TIMEOUT });
  const button = card.getByTestId('gate-confirm');
  await expect(button).toHaveCount(1);
  if (disabled) await expect(button).toBeDisabled();
  else await expect(button).toBeEnabled();
  await expect(card.getByRole('button', { name: confirm, exact: true })).toHaveCount(1);
  const details = card.getByTestId('gate-details');
  await expect(details).toHaveCount(1);
  expect(await details.evaluate((d) => d.open), 'Details is collapsed').toBe(false);
  expect(await card.innerText()).not.toMatch(/[✖✔]/);
});

Then('the gate card looks like the baseline {string}', async ({ e2e }, name) => {
  const card = shapedGate(e2e.window);
  await expect(card).toBeVisible({ timeout: GATE_TIMEOUT });
  // Keep the app's width. Give the scrollable gate enough height for all its options,
  // so a locator screenshot cannot include the run id and tabs below the clipped card.
  const page = e2e.window;
  const width = await page.evaluate(() => window.innerWidth);
  await page.setViewportSize({ width, height: 1600 });
  await fitToBaseline(card, name);
  await expect(card).toBeInViewport({ ratio: 0.99 });
  await expect(card).toHaveScreenshot(name);
});

// the redesign (2026-11-28): the Workflow panel shows three inputs and folds the others under "Inputs (n)"
// (data-testid run-inputs-more), opened here when the pill is not among the three
Then('the run shows the pill {string}', async ({ e2e }, text) => {
  const page = e2e.window;
  await openRunPanel(page, 'Overview');
  const pill = page.getByTestId('input-pill').filter({ hasText: text }).filter({ visible: true }).first();
  const more = page.getByTestId('run-inputs-more').filter({ visible: true }).first();
  await expect(pill.or(more).first()).toBeVisible({ timeout: 30000 });
  if (!(await pill.count()) && !(await more.evaluate((d) => d.open))) await more.locator('summary').click();
  await expect(pill).toBeVisible({ timeout: 30000 });
});

// #233: Analytics › Run and the run page mark an estimated cost (a timed-out attempt) and an old
// run's stopped attempt ("cost not recorded")
When('I open the {string} Analytics tab', async ({ e2e }, name) => {
  await e2e.window.getByRole('tablist', { name: 'Analytics' }).getByRole('tab', { name, exact: true }).click();
});

// picks the run whose id contains `fragment` (searched first: the list shows the latest 80)
When('I pick the run {string} in Analytics', async ({ e2e }, fragment) => {
  const page = e2e.window;
  await page.getByTestId('an-run-search').fill(fragment);
  const option = page.getByTestId('an-run-pick').locator(`option[value*="${fragment}"]`);
  await expect(option).toHaveCount(1, { timeout: 30000 });
  await page.getByTestId('an-run-pick').selectOption(await option.getAttribute('value'));
  await expect(page.getByTestId('an-run-header')).toContainText(fragment, { timeout: 30000 });
});

Then('the run\'s total cost in Analytics is marked as estimated', async ({ e2e }) => {
  await expect(e2e.window.getByTestId('an-run-total-cost')).toContainText(/estimated/i);
});

Then('the cost of the agent {string} in Analytics is marked as estimated', async ({ e2e }, agent) => {
  await expect(e2e.window.getByTestId('an-agent-cost').filter({ hasText: agent }).first()).toContainText(/estimated/i);
});

// #308: Analytics › Run's "Tokens per agent" counts the sub-agents' model calls in the agent's
// tokens; a bar (data-testid an-agent-tokens) shows "of which sub-agents: n calls, m tokens"
// (data-testid an-agent-subagents) only when the agent's turns started sub-agents
const agentTokens = (page, agent) => page.getByTestId('an-agent-tokens').filter({ hasText: agent }).first();

Then('the tokens of the agent {string} in Analytics show {int} sub-agent calls and their tokens', async ({ e2e }, agent, calls) => {
  const line = agentTokens(e2e.window, agent).getByTestId('an-agent-subagents');
  await expect(line).toBeVisible({ timeout: 30000 });
  await expect(line).toContainText(new RegExp(`of which sub-agents: ${calls} calls?, [\\d.,]+\\s*[kKM]? tokens`));
});

Then('the tokens of the agent {string} in Analytics show its total and its cost per million tokens', async ({ e2e }, agent) => {
  const bar = agentTokens(e2e.window, agent);
  await expect(bar).toBeVisible({ timeout: 30000 });
  await expect(bar).toContainText(/\d/);
  await expect(bar).toContainText(/\/M/);
});

Then('the tokens of the agent {string} in Analytics show no sub-agent line', async ({ e2e }, agent) => {
  const bar = agentTokens(e2e.window, agent);
  await expect(bar).toBeVisible({ timeout: 30000 });
  await expect(bar.getByTestId('an-agent-subagents')).toHaveCount(0);
  await expect(bar).not.toContainText(/sub-agents/i);
});

When('I open the run from Analytics', async ({ e2e }) => {
  await e2e.window.getByTestId('an-run-header').getByRole('button', { name: 'Open run', exact: true }).click();
});

// #412: no cost KPI in the header any more: the Run screen marks the estimated part on the cost of
// the session it belongs to (data-testid session-cost, the same "estimated" badge)
Then('the run\'s total cost is marked as estimated', async ({ e2e }) => {
  await openRunSessions(e2e.window);
  const costs = e2e.window.getByTestId('session-cost').filter({ visible: true });
  await expect(costs.filter({ hasText: /estimated/i }).first()).toBeVisible({ timeout: 30000 });
});

Then('the run\'s {string} session shows {string}', async ({ e2e }, agent, text) => {
  await openRunSessions(e2e.window);
  const card = e2e.window.getByTestId('run-session-card').filter({ visible: true }).filter({ hasText: new RegExp(agent, 'i') }).first();
  await expect(card).toContainText(text, { timeout: 30000 });
});

Then('the developer check offers only Run App as a tool', async ({ e2e }) => {
  const card = shapedGate(e2e.window);
  await expect(card.locator('.gate-tools button:visible')).toHaveCount(1);
  await expect(card.getByRole('button', { name: /Run App/ })).toBeEnabled();
  await expect(card.locator('.gate-tools input[type="checkbox"]:visible, .run-gate-side:visible, [data-gate-oracle]:visible')).toHaveCount(0);
  for (const id of ['gate-next-turns', 'gate-recommendation']) await expect(card.getByTestId(id)).toBeHidden();
  await expect(card.getByTestId('gate-confirm')).toBeInViewport({ ratio: 1 });
});

When('I expand the developer gate details', async ({ e2e }) => {
  const card = shapedGate(e2e.window);
  e2e.pendingApproval = await card.getAttribute('data-approval');
  expect(e2e.pendingApproval).toBeTruthy();
  const details = card.getByTestId('gate-details');
  await details.getByText(/^Details/).first().click();
  await expect(details).toHaveJSProperty('open', true);
});

Then('the same developer gate still awaits my approval', async ({ e2e }) => {
  const card = shapedGate(e2e.window);
  await expect(card).toHaveAttribute('data-approval', e2e.pendingApproval);
  await expect(card.getByTestId('gate-confirm')).toBeVisible();
});

// #183: a human gate's "Interact with Oracle" button opens the Oracle's drawer beside the gate, with
// a context chip (the run, the issue, the step, the branch) and starter questions about the gate
const gateCard = (page) => page.getByTestId('run-gate').first();
const oracleDrawer = (page) => page.getByRole('complementary', { name: 'Oracle', exact: true });
const contextChip = (page) => oracleDrawer(page).getByTestId('oracle-context-chip');

When('I click the gate\'s "Interact with Oracle" button in Diagnostics', async ({ e2e }) => {
  const button = e2e.window.getByTestId('gate-oracle').filter({ visible: true });
  await expect(button).toHaveAccessibleName(/Interact with Oracle/);
  await button.click();
});

Then('the Oracle drawer opens', async ({ e2e }) => {
  await expect(oracleDrawer(e2e.window)).toBeVisible();
});

Then('the gate card shows the automatic analysis', async ({ e2e }) => {
  const page = e2e.window;
  const analysis = gateCard(page).getByTestId('gate-oracle-analysis');
  await expect(analysis).toBeVisible({ timeout: GATE_TIMEOUT });
  await expect(analysis).toHaveText(/\S/, { timeout: GATE_TIMEOUT });
  e2e.gateAnalysis = (await analysis.innerText()).trim();
});

Then('the same automatic analysis appears in the Oracle feed', async ({ e2e }) => {
  const page = e2e.window;
  const text = e2e.gateAnalysis;
  const feedAnalysis = oracleDrawer(page).getByTestId('oracle-gate-analysis').filter({ hasText: text });
  await expect(feedAnalysis).toBeVisible({ timeout: GATE_TIMEOUT });
});

// the choices can still be clicked: nothing (the drawer, a backdrop) lies over them
Then('the gate card is still in view with its choices enabled', async ({ e2e }) => {
  const card = shapedGate(e2e.window);
  await expect(card).toBeInViewport();
  const choices = card.getByTestId('run-gate-choice');
  expect(await choices.count()).toBeGreaterThanOrEqual(2);
  for (const choice of await choices.all()) {
    await expect(choice).toBeEnabled();
    // a docked drawer narrows the run area: the choices may sit below the card's scroll (#221)
    await choice.scrollIntoViewIfNeeded();
    const onTop = await choice.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!hit && el.contains(hit);
    });
    expect(onTop, `the choice "${await choice.textContent()}" is covered`).toBe(true);
  }
});

Then('the Oracle\'s question box shows a context chip naming the gate\'s run and step', async ({ e2e }) => {
  const card = gateCard(e2e.window);
  const runId = await card.getAttribute('data-run');
  const step = (await card.textContent()).match(/step:\s*([\w.-]+)/)?.[1];
  expect(step, 'the gate card names its step').toBeTruthy();
  const chip = contextChip(e2e.window);
  await expect(chip).toBeVisible();
  await expect(chip).toContainText(`Run ${runId}`);
  await expect(chip).toContainText(step);
});

Then('the Oracle suggests {string}, {string}, {string} and {string}', async ({ e2e }, a, b, c, d) => {
  const drawer = oracleDrawer(e2e.window);
  for (const name of [a, b, c, d]) await expect(drawer.getByRole('button', { name, exact: true })).toBeEnabled();
});

When('I remove the Oracle\'s context chip', async ({ e2e }) => {
  await contextChip(e2e.window).getByRole('button', { name: /Remove/ }).click();
});

Then('the Oracle\'s question box has no context chip', async ({ e2e }) => {
  await expect(contextChip(e2e.window)).toHaveCount(0);
});

When('I ask the Oracle the suggested question {string}', async ({ e2e }, question) => {
  await oracleDrawer(e2e.window).getByRole('button', { name: question, exact: true }).click();
});

// Only a simulated chat answer describes whether the question started or continued a session.
Then('the Oracle shows a simulated answer', async ({ e2e }) => {
  const answer = oracleDrawer(e2e.window).getByRole('log', { name: 'Conversation with Oracle' })
    .getByRole('paragraph').filter({ hasText: /^This question (started a new|continued the same) session/ });
  await expect(answer).toBeVisible({ timeout: 30000 });
});

// #286: the developer's effort (developer_effort: default | low | medium | high | xhigh), a row of
// pills next to "Developer model" wherever the workflow's inputs are drawn (WorkflowInputs.fieldHtml):
// the Start panel, the Assign dialog, a roadmap item's Edit. Found by role (a pill row is a
// radiogroup named by its label); no new data-testid.
const visibleGroup = (page, name) => page.getByRole('radiogroup', { name, exact: true }).filter({ visible: true }).first();

// #777: a file, a name or a display title of workflows/ ("feature", "Feature", "feature.yaml"), the
// names of features/support/workflows.js; a retired alias is not offered
When('I choose the workflow {string} in the Start panel', async ({ e2e }, name) => {
  const page = e2e.window;
  await openStartPanel(e2e);
  await page.getByRole('combobox', { name: 'Workflow', exact: true }).selectOption(fileOf(name));
});

// #27: the Start panel just opened (its Start button data-testid="start-workflow") with that workflow chosen in its
// "Workflow" select (a name, a title or a file, as above)
Then('the Start panel opens on the workflow {string}', async ({ e2e }, name) => {
  const page = e2e.window;
  await expect(page.getByTestId('start-workflow')).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole('combobox', { name: 'Workflow', exact: true })).toHaveValue(fileOf(name), { timeout: 30000 });
});

// #40: the Start panel's hint (NEW: data-testid="start-drawer-awaiting-acceptance") that the project's default
// workflow awaits the owner's acceptance, holding a link (or button) to the Definitions page ("Definitions" in its name)
const awaitingHint = (page) => page.getByTestId('start-drawer-awaiting-acceptance').filter({ visible: true });
const definitionsLink = (page) => {
  const hint = awaitingHint(page);
  return hint.getByRole('link', { name: /Definitions/ }).or(hint.getByRole('button', { name: /Definitions/ })).first();
};

Then("the Start panel says the project's default workflow awaits acceptance, with a link to Definitions", async ({ e2e }) => {
  const page = e2e.window;
  await expect(awaitingHint(page)).toBeVisible({ timeout: 30000 });
  await expect(awaitingHint(page)).toContainText(/accept/i);
  await expect(definitionsLink(page)).toBeVisible();
});

When("I follow the Start panel's link to Definitions", async ({ e2e }) => {
  await definitionsLink(e2e.window).click();
});

// #378: the Start panel's inputs of the chosen workflow. A path input (project_path) is the
// "Project" select, required when the label's "*" shows (its accessible name "Project *"); every
// other input's control carries data-wi-input="<key>" (workflow-inputs.js), whether it is the main
// "Input" box, upfront or in the collapsed "Advanced parameters" (so attached, not necessarily visible).
const startInput = (page, key) => page.locator(`#inputs-form [data-wi-input="${key}"], #adv-form [data-wi-input="${key}"]`);

Then('the Start panel requires a project', async ({ e2e }) => {
  await expect(e2e.window.getByRole('combobox', { name: /^Project\s*\*/ })).toBeVisible();
});

Then('the Start panel has the input {string}', async ({ e2e }, key) => {
  await expect(startInput(e2e.window, key)).toHaveCount(1);
});

Then('the Start panel\'s input {string} defaults to {string}', async ({ e2e }, key, value) => {
  await expect(startInput(e2e.window, key)).toHaveValue(value);
});

// #611: a yes/no input of the chosen workflow is a switch (workflow-inputs.js: role="switch", named by its label,
// e.g. Fix's "Hotfix"); it may sit in "Advanced parameters", opened first when it is hidden there
When('I turn on {string} in the Start panel', async ({ e2e }, label) => {
  const page = e2e.window;
  const control = page.getByRole('switch', { name: label, exact: true })
    .or(page.getByRole('checkbox', { name: label, exact: true }))
    .filter({ visible: true }).first();
  if (!(await control.isVisible())) {
    const advanced = page.getByText('Advanced parameters', { exact: true }).filter({ visible: true });
    if (await advanced.count()) await advanced.first().click();
  }
  await expect(control).toBeVisible({ timeout: 30000 });
  await control.check();
});

// #611: before anything opens, the Start panel of an urgent fix (Fix with "Hotfix" on) in Remote mode on a project
// with two branches (#588) says where it goes (NEW: data-testid="start-hotfix-branches"): it starts from the
// production branch, its pull request goes there, and a second pull request brings it to the work branch; the
// production branch is named first, the work branch after it, and "two pull requests" is said
Then('the Start panel says the urgent fix starts from {string} with a pull request there, and a second pull request brings it to {string}', async ({ e2e }, production, work) => {
  const note = e2e.window.getByTestId('start-hotfix-branches').filter({ visible: true }).first();
  await expect(note).toBeVisible({ timeout: 30000 });
  await expect(note).toContainText(production);
  await expect(note).toContainText(work);
  await expect(note).toContainText(/two pull requests/i);
  const text = await note.innerText();
  const at = (name) => text.search(new RegExp(`(^|[^\\w-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\w-]|$)`));
  expect(at(production), `"${production}" (where it starts and lands) is named before "${work}" (where it is brought)`).toBeGreaterThanOrEqual(0);
  expect(at(production)).toBeLessThan(at(work));
});

// #787: rollback first. The Start panel of an urgent fix (Fix with "Hotfix" on) asks whether a rollback solves it
// and, on a project with a previous release or deploy, offers it before the hotfix (NEW: data-testid=
// "start-hotfix-rollback", shown with the Hotfix switch on): its text asks "Does a rollback solve it?", names the
// release to go back to, and holds a button "Roll back to <release>"; it sits above the panel's Start button
// (data-testid="start-workflow"), so the rollback is read before the hotfix starts.
Then('the Start panel asks whether a rollback solves it, offering to roll back to {string} before the hotfix', async ({ e2e }, release) => {
  const page = e2e.window;
  const offer = page.getByTestId('start-hotfix-rollback').filter({ visible: true }).first();
  await expect(offer).toBeVisible({ timeout: 30000 });
  await expect(offer).toContainText(/rollback solve/i);
  await expect(offer).toContainText(release);
  await expect(offer.getByRole('button', { name: new RegExp(`roll ?back.*${escRe(release)}`, 'i') })).toBeVisible();
  const start = page.getByTestId('start-workflow').filter({ visible: true }).first();
  await expect(start).toBeVisible();
  const before = await offer.evaluate((el, other) => !!(el.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING), await start.elementHandle());
  expect(before, 'the rollback offer comes before the Start button of the hotfix').toBe(true);
});

// the field right after the other one in the same form; in the Start panel both may sit in
// "Advanced parameters", opened first when the field is hidden there
Then('the field {string} comes right after {string}', async ({ e2e }, field, before) => {
  const page = e2e.window;
  if (!(await visibleGroup(page, before).isVisible())) {
    const advanced = page.getByText('Advanced parameters', { exact: true }).filter({ visible: true });
    if (await advanced.count()) await advanced.first().click();
  }
  await expect(visibleGroup(page, before)).toBeVisible();
  await expect(visibleGroup(page, field)).toBeVisible();
  const next = await visibleGroup(page, before).evaluate((el) => {
    const own = el.closest('.wi-field') || el.parentElement;
    return own?.nextElementSibling?.querySelector('label')?.textContent?.trim() || '';
  });
  expect(next.startsWith(field), `the field after "${before}" is "${next}"`).toBe(true);
});

// each value matches a pill whose label reads as it ("High" → high, "Extra high" or "XHigh" →
// xhigh), in that order and no other pill
Then('{string} offers the choices {string}, {string}, {string}, {string} and {string}', async ({ e2e }, field, a, b, c, d, e) => {
  const radios = visibleGroup(e2e.window, field).getByRole('radio');
  const norm = (s) => String(s).toLowerCase().replace(/[^a-z]/g, '').replace(/^extra/, 'x');
  await expect(radios).toHaveCount(5);
  expect((await radios.allTextContents()).map(norm)).toEqual([a, b, c, d, e].map(norm));
});

// #340: a field offers an option, whatever control draws it (a row of pills, a select, a list of
// checkboxes for an input that takes several values); in the Start panel the field may sit in
// "Advanced parameters", opened first when it is hidden there
Then('the field {string} offers {string}', async ({ e2e }, field, option) => {
  const page = e2e.window;
  const control = page.getByRole('radiogroup', { name: field, exact: true })
    .or(page.getByRole('combobox', { name: field, exact: true }))
    .or(page.getByRole('group', { name: field, exact: true }))
    .or(page.getByRole('listbox', { name: field, exact: true }))
    .filter({ visible: true }).first();
  if (!(await control.isVisible())) {
    const advanced = page.getByText('Advanced parameters', { exact: true }).filter({ visible: true });
    if (await advanced.count()) await advanced.first().click();
  }
  await expect(control).toBeVisible();
  const choice = control.getByRole('radio', { name: option, exact: true })
    .or(control.getByRole('option', { name: option, exact: true }))
    .or(control.getByRole('checkbox', { name: option, exact: true }));
  await expect(choice.first()).toBeAttached();
});

// #288: the chat of a run interrupted at a human gate (the app closed while the gate waited) shows a
// note "Interrupted at <step>" (data-testid runchat-interrupted-note) instead of "Waiting for an
// answer.", and a Resume button (data-testid runchat-resume) that opens the Resume from step dialog
// (index.html #resume-modal: a dialog named "Resume from step", its step select labelled the same)
// with the stopped step preselected.
const LOAD_TIMEOUT = 30000;
const stepIdOf = (name) => name.trim().toLowerCase().replace(/\s+/g, '_');
const visibleTestId = (page, id) => page.getByTestId(id).filter({ visible: true }).first();
const resumeDialog = (page) => page.getByRole('dialog', { name: 'Resume from step', exact: true });

// A simulated software-development-local-hero run of the demo project, written like scripts/screenshot.js
// demoRoadmapRuns: develop and its screenshots done, then the gate `gate` (its readable name:
// "Developer check" → developer_check) asked for an answer. No summary.json and no owner.json: the
// app reads it as interrupted (packages/engine/domains/run/runs.js liveStatus). The run list reads the runs folder when the
// screen opens, so no reload is needed.
Given('the demo project has a run {string} interrupted at the gate {string}', async ({ e2e }, suffix, gate) => {
  const min = 6e4;
  const workflow = 'software-development-local-hero';
  const start = Date.now() - 3 * 3600e3;
  const runId = `${new Date(start).toISOString().slice(0, 10).replace(/-/g, '')}-201500-${suffix}`;
  const dir = path.join(e2e.scratch, 'workspace', 'runs', runId);
  const at = (m) => new Date(start + m * min).toISOString();
  const task = `A run interrupted at a gate (${suffix})`;
  const session = { agent: 'developer', provider: 'claude', model: 'claude-opus-5-5' };
  const events = [
    { ts: at(0), type: 'workflow.started', run_id: runId, workflow, file: `${workflow}.yaml`, project_id: e2e.project.id, mock: true, inputs: { task } },
    { ts: at(0), type: 'step.started', step_id: 'develop', step_type: 'agent', agent: 'developer' },
    { ts: at(0), type: 'session.opened', session_id: 's-develop', session },
    { ts: at(30), type: 'session.message_received', session_id: 's-develop', step_id: 'develop', text: 'Done.', cost_usd: 0.4, duration_ms: 30 * min, session },
    { ts: at(30), type: 'step.finished', step_id: 'develop', duration_ms: 30 * min, output: { summary: 'Implemented the task.' } },
    { ts: at(30), type: 'step.started', step_id: 'developer_screenshots', step_type: 'screenshots' },
    { ts: at(32), type: 'step.finished', step_id: 'developer_screenshots', duration_ms: 2 * min },
    { ts: at(32), type: 'step.started', step_id: stepIdOf(gate), step_type: 'human_approval' },
    { ts: at(32), type: 'approval.requested', step_id: stepIdOf(gate), approval_id: 'gate-288', message: 'The developer finished the implementation. Try it before the review and the tests run.' },
  ];
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'events.jsonl'), `${events.map((e) => JSON.stringify(e)).join('\n')}\n`);
});

// Workflows › Runs, after `I search the runs for`: expands the run's row, clicks its "Open run"
// (the card's only way to the run since #409: it opens the Details) and switches to Activity
When('I open the chat of the run {string} from the list', async ({ e2e }, fragment) => {
  const page = e2e.window;
  await rowButton(page, fragment, 'Open run');
  // A past run is rebuilt from its events. Wait for the selected workflow to finish loading.
  await expect.poll(() => page.evaluate((f) => (typeof state === 'object' && state.view === 'run' && String(state.run?.id || '').endsWith(f) && state.run?.workflow) || null, fragment), { timeout: LOAD_TIMEOUT }).toBeTruthy();
  await runTab(page, 'Activity').click({ timeout: LOAD_TIMEOUT });
});

Then('the run chat notes {string}', async ({ e2e }, text) => {
  const note = visibleTestId(e2e.window, 'runchat-interrupted-note');
  await expect(note).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(note).toContainText(text);
});

// #147: the run's context allowance, an info line of its chat (NEW: data-testid="run-chat-context-allowance",
// one per run, from the engine's log event at the run's start). #309: a bundled workflow has no context keys,
// so its run gets the context guard rail (Settings › Execution, 200M by default) and the line reads
// "Context allowance: 200M (the context guard rail, Settings › Execution)" (costs.js contextAllowanceText()).
// The guard rail's value is a setting: only the line's form is checked. "At its start":
// once the first agent message (run-chat-turn) is drawn, none precedes the line.
const ALLOWANCE = /Context allowance:\s*\d+(?:[.,]\d+)?M \(the context guard rail, Settings › Execution\)/;
Then("the run chat shows the run's context allowance from the context guard rail before the agents' messages", async ({ e2e }) => {
  const page = e2e.window;
  const line = visibleTestId(page, 'run-chat-context-allowance');
  await expect(line).toBeVisible({ timeout: GATE_TIMEOUT });
  await expect(line).toContainText(ALLOWANCE);
  await expect(page.getByTestId('run-chat-context-allowance').filter({ visible: true })).toHaveCount(1);
  await expect(page.locator('#run-activity [data-testid="run-chat-turn"]').filter({ visible: true }).first()).toBeVisible({ timeout: GATE_TIMEOUT });
  const agentsBefore = await line.evaluate((el) => {
    const box = el.closest('#run-activity') || document;
    return [...box.querySelectorAll('[data-testid="run-chat-turn"]')]
      .filter((m) => m.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).length;
  });
  expect(agentsBefore, 'agent messages drawn before the context allowance line').toBe(0);
});

// checked once the chat has drawn its interrupted note
Then('the run chat does not say {string}', async ({ e2e }, text) => {
  const page = e2e.window;
  await expect(visibleTestId(page, 'runchat-interrupted-note')).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(page.getByText(text, { exact: true }).filter({ visible: true })).toHaveCount(0);
});

Then('the run chat offers a Resume button', async ({ e2e }) => {
  const button = visibleTestId(e2e.window, 'runchat-resume');
  await expect(button).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(button).toBeEnabled();
  await expect(button).toHaveAccessibleName(/Resume/);
});

When('I click Resume in the run chat', async ({ e2e }) => {
  await visibleTestId(e2e.window, 'runchat-resume').click();
});

// the step select holds the step's id as its value, its option reads the readable name first
Then('the resume dialog opens with the step {string} preselected', async ({ e2e }, name) => {
  const dialog = resumeDialog(e2e.window);
  await expect(dialog).toBeVisible({ timeout: LOAD_TIMEOUT });
  const select = dialog.getByRole('combobox', { name: 'Resume from step', exact: true });
  await expect(select).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(select).toHaveValue(stepIdOf(name));
  await expect.poll(() => select.evaluate((el) => el.selectedOptions[0]?.textContent.trim() || '')).toMatch(new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`));
});

// ---- #301 / #304: AI Development (local hero), its Warm Up step and its affected suite -------------
// #301: a read-only agent step "Warm Up" (warm_up, agent mapper) before Develop, shown like any agent
// step: the Run screen's steps list (data-testid run-steps, NEW: the #steps box; one listitem per step,
// its first line the step's readable name, its second the agent's), the run chat's step tags. A failed
// Warm Up is a "Warm Up failed: ..." line of the chat (run-chat-fail, NEW), and Develop runs after it.
// #304: the suite step (scope affected) on the Run screen has a card (data-testid run-suite-card, NEW)
// with its scope (run-suite-scope, NEW: says the affected tests ran), why each file ran
// (run-suite-selection, NEW: output.selection, e.g. "imports packages/engine/domains/roadmap/roadmap.js") and, when the whole
// suite ran after them, a link to that run's log (run-suite-full-log, NEW). Analytics › Run, the run
// report, gives each suite round a row (an-suite-round, NEW) with the same scope and selection.
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const AI_DEV = 'ai-development-local-hero';

// A finished simulated ai-development-local-hero run of the demo project (events.jsonl, summary.json
// and the given files), days back, written like scripts/screenshot.js demoRoadmapRuns. `steps`:
// (at) => the events between workflow.started and workflow.finished. The run list reads the runs
// folder when the screen opens, so no reload is needed.
// `summary`: extra fields of summary.json (#396: `tested`)
function seedAiDevRun(e2e, suffix, task, steps, files = {}, summary = {}) {
  const min = 6e4;
  const start = Date.now() - 2 * 864e5;
  const runId = `${new Date(start).toISOString().slice(0, 10).replace(/-/g, '')}-101500-${suffix}`;
  const dir = path.join(e2e.scratch, 'workspace', 'runs', runId);
  const at = (m) => new Date(start + m * min).toISOString();
  const projectId = e2e.project.id;
  const inner = steps(at);
  const end = Math.max(...inner.map((e) => (Date.parse(e.ts) - start) / min)) + 1;
  // the steps the run went through, as workflow.started lists them (the Run screen builds its steps from it)
  const started = inner.filter((e) => e.type === 'step.started');
  const stepList = [...new Map(started.map((e) => [e.step_id, { id: e.step_id, type: e.step_type || 'agent', agent: e.agent }])).values()];
  // the engine's workflow.finished carries the run's summary (the Run screen reads `tested` from it, #396)
  const finishedSummary = summary.tested ? { summary: { tested: summary.tested, tested_failures: summary.tested_failures } } : {};
  const events = [
    { ts: at(0), type: 'workflow.started', run_id: runId, workflow: AI_DEV, file: `${AI_DEV}.yaml`, project_id: projectId, mock: true, inputs: { task }, steps: stepList },
    ...inner,
    { ts: at(end), type: 'workflow.finished', run_id: runId, status: 'success', ...finishedSummary },
  ].map((e, i) => ({ seq: i + 1, run_id: runId, ...e }));
  const all = {
    'events.jsonl': `${events.map((e) => JSON.stringify(e)).join('\n')}\n`,
    'summary.json': JSON.stringify({
      run_id: runId, workflow: AI_DEV, project_id: projectId, mock: true, inputs: { task }, status: 'success', started_at: at(0), finished_at: at(end), duration_ms: end * min, sessions: [], ...summary,
    }, null, 2),
    ...files,
  };
  for (const [rel, content] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
}

const agentTurn = (at, from, to, step, agent, text) => {
  // the session carries its id, as the engine's snapshot does: the Sessions list selects a card by it (#465)
  const session = { id: `s-${step}`, agent, provider: 'claude', model: 'claude-opus-5-5' };
  return [
    { ts: at(from), type: 'step.started', step_id: step, step_type: 'agent', agent, visit: 1 },
    { ts: at(from), type: 'session.opened', session_id: `s-${step}`, session },
    { ts: at(to), type: 'session.message_received', session_id: `s-${step}`, step_id: step, text, cost_usd: 0.1, duration_ms: (to - from) * 6e4, session },
  ];
};

// #301: the mapper crashed: warm_up finished with an error, develop ran after it, the run succeeded
Given('the demo project has a finished AI Development run {string} whose Warm Up failed', async ({ e2e }, suffix) => {
  seedAiDevRun(e2e, suffix, `A run whose Warm Up failed (${suffix})`, (at) => [
    { ts: at(1), type: 'step.started', step_id: 'warm_up', step_type: 'agent', agent: 'mapper', visit: 1 },
    { ts: at(1), type: 'session.opened', session_id: 's-warm_up', session: { agent: 'mapper', provider: 'claude', model: 'claude-opus-5-5' } },
    { ts: at(2), type: 'step.finished', step_id: 'warm_up', error: true, duration_ms: 6e4, output: { error: 'mapper crashed (simulated)' } },
    { ts: at(2), type: 'step.transition', from: 'warm_up', to: 'develop', when: '(sequential)' },
    ...agentTurn(at, 2, 20, 'develop', 'developer', 'Implemented the task without a map.'),
    { ts: at(20), type: 'step.finished', step_id: 'develop', duration_ms: 18 * 6e4, output: { summary: 'Implemented the task without a map.' } },
  ]);
});

// #304: the suite step's one visit, as the engine records it (packages/engine/engine/workflow.js, scope affected):
// test/roadmap.test.js ran first (logs/suite-1.log), passed, then the whole suite ran
// (logs/suite-1-full.log); the output keeps the selection and the affected round
Given('the demo project has a finished AI Development run {string} whose suite ran the affected tests, then the whole suite', async ({ e2e }, suffix) => {
  const files = ['test/roadmap.test.js'];
  const selection = {
    mode: 'affected', files, reasons: { 'test/roadmap.test.js': 'imports packages/engine/domains/roadmap/roadmap.js' }, changed: ['packages/engine/domains/roadmap/roadmap.js'], slow: [],
    why: 'the 1 affected test file(s) passed; the whole suite runs once before the merge',
  };
  seedAiDevRun(e2e, suffix, `A run with an affected suite (${suffix})`, (at) => [
    ...agentTurn(at, 1, 20, 'develop', 'developer', 'Done.'),
    { ts: at(20), type: 'step.finished', step_id: 'develop', duration_ms: 19 * 6e4, output: { summary: 'Implemented the task.' } },
    { ts: at(21), type: 'step.started', step_id: 'suite', step_type: 'suite', visit: 1 },
    { ts: at(21), type: 'log', level: 'info', kind: 'suite', step_id: 'suite', message: 'suite: 1 test file(s) reach the 1 changed file(s)\n- test/roadmap.test.js: imports packages/engine/domains/roadmap/roadmap.js' },
    {
      ts: at(25),
      type: 'step.finished',
      step_id: 'suite',
      duration_ms: 4 * 6e4,
      output: {
        kind: 'suite', status: 'pass', round: 1, scope: 'full', command: 'npm test', log: 'logs/suite-1-full.log', exit_code: 0, duration_ms: 3 * 6e4, passed: 412, failed: 0, failures: [], preexisting: [], selection,
        affected: { command: 'node --test test/roadmap.test.js', log: 'logs/suite-1.log', passed: 9, failed: 0, duration_ms: 6e4, files },
        message: 'The suite passed in round 1 (`npm test`).',
      },
    },
  ], {
    'logs/suite-1.log': '$ node --test test/roadmap.test.js   (simulated: nothing was run)\n',
    'logs/suite-1-full.log': '$ npm test   (simulated: nothing was run)\n',
  });
});

// Workflows › Runs, after `I search the runs for`: expands the run's row and clicks a button of it
async function rowButton(page, fragment, name) {
  const row = page.locator(`[data-testid="run-list-row"][data-run$="${fragment}"]`).filter({ visible: true }).first();
  await expect(row).toBeVisible({ timeout: LOAD_TIMEOUT });
  const button = row.getByRole('button', { name, exact: true });
  if (!(await button.isVisible())) await row.locator('.pr-row').first().click();
  await button.click();
}

When('I view the run {string} from the list', async ({ e2e }, fragment) => {
  await rowButton(e2e.window, fragment, 'Open run');
});

// #409: the card has no "Open in Analytics" any more: Open run, then the Run screen's own button
When('I open the run {string} in Analytics from the list', async ({ e2e }, fragment) => {
  await rowButton(e2e.window, fragment, 'Open run');
  // a button of the Run screen's tab row or an entry of its ⋮ menu (redesign 2026-11-28)
  await (await runAction(e2e.window, 'Open in Analytics')).click({ timeout: SCREEN_TIMEOUT });
  await expect(e2e.window.getByTestId('an-run-header')).toContainText(fragment, { timeout: LOAD_TIMEOUT });
});

// the Run screen's steps list: each step's lines (its readable name, then its agent or kind)
const stepLines = async (page) => {
  if (!await page.getByTestId('run-steps').isVisible()) {
    await runTab(page, 'Overview').click({ timeout: LOAD_TIMEOUT });
    await page.getByTestId('run-overview-steps').click({ timeout: LOAD_TIMEOUT });
  }
  const box = visibleTestId(page, 'run-steps');
  await expect(box.getByRole('listitem').first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  return box.getByRole('listitem').filter({ visible: true }).evaluateAll((els) => els.map((el) => el.innerText.split('\n').map((l) => l.trim()).filter(Boolean)));
};

Then('the run\'s steps show {string} right before {string}', async ({ e2e }, first, then) => {
  await expect.poll(async () => {
    const names = (await stepLines(e2e.window)).map((l) => l[0]);
    const i = names.indexOf(first);
    return i >= 0 && names[i + 1] === then ? 'in order' : names.join(' | ');
  }, { timeout: LOAD_TIMEOUT }).toBe('in order');
});

Then('the run\'s step {string} is run by the agent {string}', async ({ e2e }, step, agent) => {
  await expect.poll(async () => (await stepLines(e2e.window)).find((l) => l[0] === step)?.[1] || '', { timeout: LOAD_TIMEOUT }).toBe(agent);
});

// A failure in the conversation names the step and the error.
const failLine = (page, step) => page.getByTestId('run-chat-fail').filter({ hasText: new RegExp(`${escRe(step)} failed:`, 'i') }).first();

Then('the run chat says that {string} failed', async ({ e2e }, step) => {
  const line = failLine(e2e.window, step);
  await expect(line).toBeVisible({ timeout: LOAD_TIMEOUT });
});

Then('the run chat shows the step {string} after the failure of {string}', async ({ e2e }, step, failed) => {
  const page = e2e.window;
  const fail = failLine(page, failed);
  await expect(fail).toBeVisible({ timeout: LOAD_TIMEOUT });
  const tag = page.getByTestId('run-chat-step').filter({ visible: true }).filter({ hasText: new RegExp(`^${escRe(step)}\\b`) }).last();
  await expect(tag).toBeVisible({ timeout: LOAD_TIMEOUT });
  const after = await fail.evaluate((a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING), await tag.elementHandle());
  expect(after, `the "${step}" step shows after "${failed} failed"`).toBe(true);
});

// the suite step's card on the Run screen, by the step's readable name
const suiteCard = (page, step) => page.getByTestId('run-suite-card').filter({ visible: true }).filter({ hasText: step }).first();

Then('the {string} step card shows that the affected tests ran', async ({ e2e }, step) => {
  const card = suiteCard(e2e.window, step);
  await expect(card).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(card.getByTestId('run-suite-scope')).toContainText(/affected/i);
});

Then('the {string} step card explains the selection with {string}', async ({ e2e }, step, why) => {
  const card = suiteCard(e2e.window, step);
  await expect(card).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(card.getByTestId('run-suite-selection')).toContainText(why);
});

// the link names the whole suite's log (logs/suite-<visit>-full.log) in its text or its tooltip
Then('the {string} step card links the log of the whole suite\'s run', async ({ e2e }, step) => {
  const link = suiteCard(e2e.window, step).getByTestId('run-suite-full-log');
  await expect(link).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(link).toBeEnabled();
  const named = `${await link.textContent()} ${(await link.getAttribute('title')) || ''}`;
  expect(named, 'the link names the whole suite\'s log').toMatch(/suite-1-full\.log/);
});

const suiteRound = (page) => page.getByTestId('an-suite-round').filter({ visible: true }).first();

Then('the run report\'s suite round shows that the affected tests ran', async ({ e2e }) => {
  await expect(suiteRound(e2e.window)).toContainText(/affected/i, { timeout: LOAD_TIMEOUT });
});

Then('the run report\'s suite round explains the selection with {string}', async ({ e2e }, why) => {
  await expect(suiteRound(e2e.window)).toContainText(why, { timeout: LOAD_TIMEOUT });
});

// ---- #396: a run that reached the build without a green suite ------------------------------------
// The policy input suite_red_outside_change (ask | continue, default ask; label "Suite red outside
// the change", pills "Ask" and "Continue") is drawn like any enum input (a radiogroup): the Start
// panel's steps above check it. A run that reached the build without a green suite (the policy, or
// the owner's Continue at test_failed) records summary.json `tested: "not green"` with its failures
// and their class; the Run screen shows a pill "Not tested green" (data-testid run-tested-pill, NEW)
// and the run chat's summary says it too (data-testid runchat-tested, NEW).
// The run "-red00396" is seeded finished: its suite was red on a test outside the change (round 1),
// the policy was continue, the build ran and passed, the run succeeded.
Given('the demo project has a finished AI Development run {string} that reached the build with the suite red outside the change', async ({ e2e }, suffix) => {
  const task = `A run built with a red suite (${suffix})`;
  const failures = [{ test: 'roadmap sorts items by priority', file: 'test/legacy-sort.test.js', class: 'outside the change' }];
  seedAiDevRun(e2e, suffix, task, (at) => [
    ...agentTurn(at, 1, 20, 'develop', 'developer', 'Done.'),
    { ts: at(20), type: 'step.finished', step_id: 'develop', duration_ms: 19 * 6e4, output: { summary: 'Implemented the task.' } },
    { ts: at(21), type: 'step.started', step_id: 'suite', step_type: 'suite', visit: 1 },
    {
      ts: at(25),
      type: 'step.finished',
      step_id: 'suite',
      duration_ms: 4 * 6e4,
      output: {
        kind: 'suite', status: 'fail', round: 1, scope: 'full', command: 'npm test', log: 'logs/suite-1-full.log', exit_code: 1, duration_ms: 3 * 6e4, passed: 411, failed: 1, failures, preexisting: [],
        message: 'The suite failed in round 1 (`npm test`): 1 failure, outside the change.',
      },
    },
    { ts: at(25), type: 'step.transition', from: 'suite', to: 'build', when: "inputs.suite_red_outside_change == 'continue'" },
    { ts: at(26), type: 'step.started', step_id: 'build', step_type: 'build', visit: 1 },
    { ts: at(30), type: 'step.finished', step_id: 'build', duration_ms: 4 * 6e4, output: { status: 'pass', message: 'The build passed.' } },
  ], { 'logs/suite-1-full.log': '$ npm test   (simulated: nothing was run)\n' }, {
    inputs: { task, suite_red_outside_change: 'continue' },
    tested: 'not green',
    tested_failures: failures,
  });
});

Then('the run shows a {string} pill', async ({ e2e }, text) => {
  await openRunPanel(e2e.window, 'Overview');
  const pill = visibleTestId(e2e.window, 'run-tested-pill');
  await expect(pill).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(pill).toContainText(text);
});

// checked once the Run screen has drawn the run's suite card (the run is loaded)
Then('the run shows no {string} pill', async ({ e2e }, text) => {
  const page = e2e.window;
  await openRunPanel(page, 'Overview');
  await expect(page.getByTestId('run-suite-card').filter({ visible: true }).first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(page.getByTestId('run-tested-pill').filter({ visible: true })).toHaveCount(0);
  await expect(page.getByText(text, { exact: true }).filter({ visible: true })).toHaveCount(0);
});

Then('the run chat\'s summary says {string}', async ({ e2e }, text) => {
  const line = visibleTestId(e2e.window, 'runchat-tested');
  await expect(line).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(line).toContainText(text);
});

// ---- #71: a project with no tests -----------------------------------------------------------------
// The suite of such a run ends `not_run` and the run records `tested: "no tests"`: the same pills as
// #396 (run-tested-pill, runchat-tested) say the project has no tests. The answer of the supervisor on
// call at a gate (supervisor.decision, action `route`) shows in the run chat as data-testid
// "runchat-gate-answered" (NEW): "The supervisor answered …" with the answer.
const NOT_RUN_SUITE = {
  kind: 'suite', status: 'not_run', round: 1, scope: 'full', command: null, log: null, exit_code: null, duration_ms: 0, passed: null, failed: null, failures: [], preexisting: [],
  reason: 'the project has no tests', message: 'The suite was not run: the project has no tests.',
};
Given('the demo project has a finished AI Development run {string} whose suite was not run because the project has no tests', async ({ e2e }, suffix) => {
  seedAiDevRun(e2e, suffix, `A run on a project with no tests (${suffix})`, (at) => [
    ...agentTurn(at, 1, 20, 'develop', 'developer', 'Done.'),
    { ts: at(20), type: 'step.finished', step_id: 'develop', duration_ms: 19 * 6e4, output: { summary: 'Implemented the task.' } },
    { ts: at(21), type: 'step.started', step_id: 'suite', step_type: 'suite', visit: 1 },
    { ts: at(21), type: 'step.finished', step_id: 'suite', duration_ms: 1000, output: NOT_RUN_SUITE },
    { ts: at(21), type: 'step.transition', from: 'suite', to: 'build' },
    { ts: at(22), type: 'step.started', step_id: 'build', step_type: 'build', visit: 1 },
    { ts: at(25), type: 'step.finished', step_id: 'build', duration_ms: 3 * 6e4, output: { status: 'pass', message: 'The build passed.' } },
  ], {}, { tested: 'no tests', tested_failures: [] });
});

// ---- #81: a project with no test runner -----------------------------------------------------------
// The suite of such a run found no test command: the run goes on to the build and records
// `tested: "no test command"`; the same pill (run-tested-pill) says "Not tested: no test command".
const NO_COMMAND_SUITE = {
  ...NOT_RUN_SUITE, reason: 'no test command', message: 'The suite was not run: no test command.',
};
Given('the demo project has a finished AI Development run {string} whose suite was not run because there is no test command', async ({ e2e }, suffix) => {
  seedAiDevRun(e2e, suffix, `A run on a project with no test runner (${suffix})`, (at) => [
    ...agentTurn(at, 1, 20, 'develop', 'developer', 'Done.'),
    { ts: at(20), type: 'step.finished', step_id: 'develop', duration_ms: 19 * 6e4, output: { summary: 'Implemented the task.' } },
    { ts: at(21), type: 'step.started', step_id: 'suite', step_type: 'suite', visit: 1 },
    { ts: at(21), type: 'step.finished', step_id: 'suite', duration_ms: 1000, output: NO_COMMAND_SUITE },
    { ts: at(21), type: 'step.transition', from: 'suite', to: 'build' },
    { ts: at(22), type: 'step.started', step_id: 'build', step_type: 'build', visit: 1 },
    { ts: at(25), type: 'step.finished', step_id: 'build', duration_ms: 3 * 6e4, output: { status: 'pass', message: 'The build passed.' } },
  ], {}, { tested: 'no test command', tested_failures: [] });
});

Then('the run\'s pill does not say {string}', async ({ e2e }, text) => {
  await expect(visibleTestId(e2e.window, 'run-tested-pill')).not.toContainText(text);
});

Given('the demo project has a finished AI Development run {string} whose test gate the supervisor answered with {string}', async ({ e2e }, suffix, answer) => {
  seedAiDevRun(e2e, suffix, `A run whose gate the supervisor answered (${suffix})`, (at) => [
    ...agentTurn(at, 1, 20, 'develop', 'developer', 'Done.'),
    { ts: at(20), type: 'step.finished', step_id: 'develop', duration_ms: 19 * 6e4, output: { summary: 'Implemented the task.' } },
    { ts: at(21), type: 'step.started', step_id: 'test_failed', step_type: 'human_approval', visit: 1 },
    { ts: at(21), type: 'supervisor.started', step_id: 'test_failed', kind: 'escalation', error: '' },
    { ts: at(22), type: 'supervisor.decision', step_id: 'test_failed', kind: 'escalation', action: 'route', route: answer, explanation: 'The change is a README; a retry would fail the same way.' },
    { ts: at(22), type: 'step.finished', step_id: 'test_failed', duration_ms: 6e4, output: { choice: answer, by: 'supervisor' } },
    { ts: at(22), type: 'step.transition', from: 'test_failed', to: 'build' },
    { ts: at(23), type: 'step.started', step_id: 'build', step_type: 'build', visit: 1 },
    { ts: at(25), type: 'step.finished', step_id: 'build', duration_ms: 2 * 6e4, output: { status: 'pass', message: 'The build passed.' } },
  ]);
});

Then('the run chat says the supervisor answered the gate with {string}', async ({ e2e }, answer) => {
  const line = visibleTestId(e2e.window, 'runchat-gate-answered');
  await expect(line).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(line).toContainText(/supervisor answered/i);
  await expect(line).toContainText(new RegExp(escRe(answer), 'i'));
});

// ---- #465: a deterministic step's live terminal ---------------------------------------------------
// What the screen exposes:
// - data-testid="run-step-card" (NEW): the card of a step on the Run screen's Details, holding the
//   step's readable name ("Suite"); a deterministic step (suite, check, e2e) that is running or ended
//   offers the buttons "Live terminal" (an embedded tab of the terminal dock) and "↗" (an external
//   window), as the sessions' terminal buttons (term-dock.js termButtons), and no "Open in CLI".
// - the terminal dock: the region "Terminals" (#term-dock, aria-label), its tabs role="tab" (the active
//   one aria-selected="true"), a live tab marked read-only in its title ("… (read-only)"); the xterm
//   text is in the dock.
// - an agent's session: data-testid="run-session-card" with data-agent; selected, its details offer
//   "Live terminal" and "Open in CLI" (unchanged).
const stepCard = (page, step) => page.getByTestId('run-step-card').filter({ visible: true })
  .filter({ has: page.getByText(step, { exact: true }) }).first();
const termDock = (page) => page.getByRole('region', { name: 'Terminals', exact: true });

// The "↗" button is a kit icon (#503), named "<label> in an external window" (aria-label), no longer the glyph.
const cardButton = (card, name) => (name === '↗'
  ? card.getByRole('button', { name: /in an external window$/ })
  : card.getByRole('button', { name, exact: true }));

Then('the {string} step card offers {string} and {string}', async ({ e2e }, step, a, b) => {
  const card = stepCard(e2e.window, step);
  await expect(card).toBeVisible({ timeout: LOAD_TIMEOUT });
  for (const name of [a, b]) await expect(cardButton(card, name)).toBeVisible();
  await expect(cardButton(card, a)).toBeEnabled();
});

Then('the {string} step card offers no {string} button', async ({ e2e }, step, name) => {
  const card = stepCard(e2e.window, step);
  await expect(card).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(cardButton(card, name)).toHaveCount(0);
});

When('I click {string} on the {string} step card', async ({ e2e }, name, step) => {
  const card = stepCard(e2e.window, step);
  await expect(card).toBeVisible({ timeout: LOAD_TIMEOUT });
  await cardButton(card, name).click();
});

// the dock's active tab is the step's, marked read-only (its title, label or text says so)
Then('a read-only terminal tab opens for {string}', async ({ e2e }, step) => {
  const dock = termDock(e2e.window);
  await expect(dock).toBeVisible({ timeout: LOAD_TIMEOUT });
  const tab = dock.getByRole('tab', { selected: true });
  await expect(tab).toHaveCount(1, { timeout: LOAD_TIMEOUT });
  const said = async () => `${await tab.getAttribute('title') || ''} ${await tab.getAttribute('aria-label') || ''} ${await tab.innerText()}`;
  await expect.poll(said, { timeout: LOAD_TIMEOUT }).toMatch(new RegExp(escRe(step), 'i'));
  expect(await said(), 'the live tab says it is read-only').toMatch(/read-only/i);
});

Then('the terminal shows {string}', async ({ e2e }, text) => {
  await expect(termDock(e2e.window)).toContainText(text, { timeout: LOAD_TIMEOUT });
});

When('I select the run\'s {string} session', async ({ e2e }, agent) => {
  await openRunSessions(e2e.window);
  const card = e2e.window.locator(`[data-testid="run-session-card"][data-agent="${agent}"]`).filter({ visible: true }).first();
  await expect(card).toBeVisible({ timeout: LOAD_TIMEOUT });
  await card.click();
});

Then('the session offers {string} and {string}', async ({ e2e }, a, b) => {
  for (const name of [a, b]) {
    await expect(e2e.window.getByRole('button', { name, exact: true }).filter({ visible: true }).first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  }
});

// ---- #31: a simulated run spends nothing ------------------------------------------------------------------
// The run chat shows the run's cost (data-testid="runchat-cost", new for #31): for a
// simulated run, a zero amount ("$0.00", "US$ 0,00") or the word "Simulated" / "simulado", never an
// amount above zero (it showed "$0.56").
Then("the run chat shows that the run spent nothing", async ({ e2e }) => {
  const cost = visibleTestId(e2e.window, 'runchat-cost');
  await expect(cost).toBeVisible({ timeout: LOAD_TIMEOUT });
  const text = (await cost.innerText()).trim();
  // #143: costs read in tokens by default, so no spend is also "0 tokens"
  const amount = text.match(/\$\s?(\d[\d.,]*)/) || text.match(/^(\d[\d.,]*)\s*tokens?\b/i);
  if (!amount) expect(text, 'the run chat says the run is simulated').toMatch(/\bsimulated\b|\bsimulad[oa]\b/i);
  else expect(Number(amount[1].replace(/[.,]/g, '')), `the run's cost in the run chat ("${text}")`).toBe(0);
});

// ---- #787: the hotfix lane on the Run screen ---------------------------------------------------------------
// A hotfix runs the module tests and the smoke tests, postpones the full suite and the E2E tests, and runs the
// full suite after the merge, in a step "Verifying after the hotfix" that keeps the run open until that suite
// ends: green closes the run and says so, red offers "Revert the hotfix" in one click.
// What the Run screen exposes (the renderer's contract for these steps):
// - data-testid="run-hotfix-banner" (NEW): on every tab of a hotfix run, it says "Hotfix"; inside it,
//   data-testid="run-hotfix-ran" lists the tests it ran ("module tests", "smoke tests") and
//   data-testid="run-hotfix-postponed" the ones it postponed ("full suite", "E2E tests"); the banner says
//   the full suite runs after the merge ("after the merge").
// - data-testid="run-hotfix-verdict" (NEW): once the step "Verifying after the hotfix" runs, it names the step
//   and the result of the full suite after the merge ("green"/"passed" or "red"/"failed"); on red it holds the
//   button "Revert the hotfix", on green none.
// - data-testid="run-screen-status" (features/support/run-screen.js): data-status success once green closed it.
// Simulation (assumption for the developer): the full suite after the merge is a suite step whose id is
// HOTFIX_VERIFY_STEP, so its result comes from mockSequences.suite.<id> like any suite step
// (machine-steps.js suiteRound); rename the constant to the step id the workflow gives it.
const HOTFIX_VERIFY_STEP = 'hotfix_verify';
const HOTFIX_TIMEOUT = 150000; // a simulated run in Remote mode reaches its PR monitor in well under this
const HOTFIX_MODES = { Local: LOCAL, 'Remote (pull request)': REMOTE, 'Fork + PR': FORK };
const SUITE_RESULTS = { green: { mock: 'pass', said: /\bgreen\b|\bpassed\b/i }, red: { mock: 'fail', said: /\bred\b|\bfailed\b/i } };

const hotfixVerdict = (page) => visibleTestId(page, 'run-hotfix-verdict');

function suiteResult(result) {
  const r = SUITE_RESULTS[result];
  expect(r, `a result of the full suite (${Object.keys(SUITE_RESULTS).join(', ')})`).toBeTruthy();
  return r;
}

// Started as the Start panel starts one (window.api.startRun, simulated) with "Hotfix" on, the result of the full
// suite after the merge set by the simulation scenario, then shown on the Run screen (window.showRun)
When('I start a simulated hotfix of Fix in {string} mode whose full suite after the merge is {string}', async ({ e2e }, mode, result) => {
  expect(HOTFIX_MODES[mode], `a Mode of fix.yaml (${Object.keys(HOTFIX_MODES).join(', ')})`).toBeTruthy();
  const page = e2e.window;
  const project = e2e.project;
  const res = await page.evaluate(async ({ file, inputs, projectId, folder, step, mock }) => {
    try {
      const out = await window.api.startRun({
        file, mock: true, projectId,
        inputs: { task: 'Fix the crash at checkout', repo_path: folder, hotfix: true, ...inputs },
        mockSequences: { suite: { [step]: [mock] } },
      });
      return { runId: out?.runId || null, answer: out };
    } catch (e) { return { thrown: String(e?.message || e) }; }
  }, { file: FIX.file, inputs: HOTFIX_MODES[mode], projectId: project.id, folder: project.folder || project.repo, step: HOTFIX_VERIFY_STEP, mock: suiteResult(result).mock });
  expect(res.thrown, 'window.api.startRun rejected').toBeFalsy();
  expect(res.runId, `the run started (${JSON.stringify(res.answer)})`).toBeTruthy();
  e2e.startedRunId = res.runId;
  await page.evaluate((runId) => window.showRun(runId, { running: true }), res.runId);
});

Then('the run says it is a hotfix that ran the {string} and the {string}, and postponed the {string} and the {string} to after the merge', async ({ e2e }, ranA, ranB, laterA, laterB) => {
  const banner = visibleTestId(e2e.window, 'run-hotfix-banner');
  await expect(banner).toBeVisible({ timeout: HOTFIX_TIMEOUT });
  await expect(banner).toContainText(/hotfix/i);
  const ran = banner.getByTestId('run-hotfix-ran');
  const postponed = banner.getByTestId('run-hotfix-postponed');
  for (const name of [ranA, ranB]) await expect(ran).toContainText(new RegExp(escRe(name), 'i'));
  for (const name of [laterA, laterB]) await expect(postponed).toContainText(new RegExp(escRe(name), 'i'));
  for (const name of [laterA, laterB]) await expect(ran).not.toContainText(new RegExp(escRe(name), 'i'));
  await expect(banner).toContainText(/after the merge/i);
});

// red never closes the run as a success: the step keeps the run's verdict and the one-click revert
Then('the run\'s step {string} says its full suite after the merge was {string} and offers {string}', async ({ e2e }, step, result, action) => {
  const page = e2e.window;
  const verdict = hotfixVerdict(page);
  await expect(verdict).toBeVisible({ timeout: HOTFIX_TIMEOUT });
  await expect(verdict).toContainText(new RegExp(escRe(step), 'i'));
  await expect(verdict).toContainText(suiteResult(result).said);
  await expect(verdict.getByRole('button', { name: action, exact: true })).toBeVisible();
  await expect(verdict.getByRole('button', { name: action, exact: true })).toBeEnabled();
  await expect(runScreenStatus(page)).not.toHaveAttribute('data-status', 'success');
});

Then('the run closes after the step {string}, saying its full suite after the merge was {string}', async ({ e2e }, step, result) => {
  const page = e2e.window;
  await expect(runScreenStatus(page)).toHaveAttribute('data-status', 'success', { timeout: HOTFIX_TIMEOUT });
  const verdict = hotfixVerdict(page);
  await expect(verdict).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(verdict).toContainText(new RegExp(escRe(step), 'i'));
  await expect(verdict).toContainText(suiteResult(result).said);
  await expect(verdict.getByRole('button', { name: /revert/i })).toHaveCount(0);
});
