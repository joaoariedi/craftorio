// Steps of fronts/build/features/workflow-runs.feature (#310): Workflows › Runs filtered by workflow. Opening the
// screen and moving between its tabs reuse app.steps.js ("I open {string} in the sidebar").
// Locators are roles and data-testid only (skills/ui-conventions):
//   runs-workflow-filter   the workflow filter beside the status chips: a <select> whose options read
//                          "<workflow name> (<run count>)" (the workflows that have runs) and
//                          "All workflows" (no filter)
//   run-list-row           one run of the list (data-run: the run id); its text names its workflow
// The status chips (All, Running, Success, Failed) are buttons named "<label> <count>", the active
// one with the class `active` (run-list.js RUN_FILTERS).
// A workflow is named in the steps as people read it ("AI development local hero"): it matches the
// workflow's display name, its slug or its file name whatever the case and the separators.

// #406 (Simulation mode on: the simulated runs are listed by default), the locators it adds:
//   runsboard-simulated    the "Show simulated" checkbox (ticked by default when Simulation mode is on)
//   runsboard-sim-hidden   NEW: the visible line shown while simulated runs are hidden, e.g.
//                          "2 simulated runs hidden · Show", holding a button named "Show" that ticks the box
//   runsboard-summary      the summary strip; its "Last 24 h" card reads "<n> succeeded · <m> failed"

const fs = require('fs');
const path = require('path');
const { expect } = require('@playwright/test');
const { Given, When, Then } = require('../../../../features/steps/fixtures');

const LOAD_TIMEOUT = 30000;

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// "AI development local hero" → matches "AI Development (local hero)", "ai-development-local-hero"…
const workflowRe = (name, { whole = false } = {}) => {
  const words = String(name).trim().split(/[\s_\-()]+/).filter(Boolean).map(escapeRe).join('[\\s_\\-()]+');
  return whole ? new RegExp(`^\\(?${words}\\)?(\\.ya?ml)?$`, 'i') : new RegExp(`(^|[^a-z0-9])${words}($|[^a-z0-9])`, 'i');
};
// an option's label without its run count: "AI development local hero (4)" → "AI development local hero"
const withoutCount = (label) => String(label).replace(/\s*\(\d+\)\s*$/, '').trim();
const countOf = (label) => Number((String(label).match(/\((\d+)\)\s*$/) || [])[1]);

const workflowFilter = (page) => page.getByTestId('runs-workflow-filter').filter({ visible: true }).first();
const runRows = (page) => page.getByTestId('run-list-row').filter({ visible: true });
const runRow = (page, fragment) => page.locator(`[data-testid="run-list-row"][data-run$="${fragment}"]`).filter({ visible: true });
const statusChip = (page, name) => page.getByRole('button', { name: new RegExp(`^${escapeRe(name)}(\\s+\\d+)?$`) }).filter({ visible: true }).first();

// the filter's options as { label, value }, once the workflows with runs are listed
async function filterOptions(page) {
  const select = workflowFilter(page);
  await expect(select).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect.poll(() => select.locator('option').count(), { timeout: LOAD_TIMEOUT }).toBeGreaterThan(1);
  return select.locator('option').evaluateAll((els) => els.map((o) => ({ label: o.textContent.trim(), value: o.value })));
}

async function optionOf(page, name) {
  const options = await filterOptions(page);
  const found = options.find((o) => workflowRe(name, { whole: true }).test(withoutCount(o.label)));
  expect(found, `the workflow filter offers "${name}" among: ${options.map((o) => o.label).join(' | ')}`).toBeTruthy();
  return found;
}

// the visible rows, once the list has some
async function listedRows(page) {
  await expect(runRows(page).first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  return runRows(page);
}

When('I filter the runs by the workflow {string}', async ({ e2e }, name) => {
  const option = await optionOf(e2e.window, name);
  await workflowFilter(e2e.window).selectOption({ value: option.value });
});

When('I show the runs of all workflows', async ({ e2e }) => {
  const options = await filterOptions(e2e.window);
  const all = options.find((o) => /^All workflows\b/.test(o.label));
  expect(all, `the workflow filter offers "All workflows" among: ${options.map((o) => o.label).join(' | ')}`).toBeTruthy();
  await workflowFilter(e2e.window).selectOption({ value: all.value });
});

When('I click the {string} status chip of the runs', async ({ e2e }, name) => {
  const chip = statusChip(e2e.window, name);
  await chip.click();
  await expect(chip).toHaveClass(/\bactive\b/);
});

Then('the runs are still filtered by the workflow {string}', async ({ e2e }, name) => {
  const select = workflowFilter(e2e.window);
  await expect(select).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect.poll(async () => withoutCount(await select.evaluate((el) => el.selectedOptions[0]?.textContent.trim() || '')))
    .toMatch(workflowRe(name, { whole: true }));
});

// every row the list shows names that workflow (and no row of another workflow is left)
Then('every run row shows the workflow {string}', async ({ e2e }, name) => {
  const rows = await listedRows(e2e.window);
  const re = workflowRe(name);
  await expect.poll(async () => (await rows.evaluateAll((els) => els.map((el) => `${el.dataset.run}: ${el.innerText.replace(/\s+/g, ' ')}`)))
    .filter((text) => !re.test(text)), { timeout: LOAD_TIMEOUT, message: `rows not of the workflow "${name}"` }).toEqual([]);
});

Then(/^the run list (shows|does not show) the run "([^"]+)"$/, async ({ e2e }, mode, fragment) => {
  if (mode === 'shows') return expect(runRow(e2e.window, fragment).first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  await listedRows(e2e.window);
  await expect(runRow(e2e.window, fragment)).toHaveCount(0);
});

// the chip's count is of the runs the list shows (the list holds fewer than a page: no "Loading more…")
Then('the {string} status chip counts the runs listed', async ({ e2e }, name) => {
  const page = e2e.window;
  const rows = await listedRows(page);
  const chip = statusChip(page, name);
  await expect.poll(async () => {
    const shown = Number(((await chip.innerText()).match(/(\d+)\s*$/) || [])[1]);
    return shown === await rows.count() ? 'same' : `chip ${shown}, rows ${await rows.count()}`;
  }, { timeout: LOAD_TIMEOUT }).toBe('same');
});

// the "(n)" of the workflow's option is the number of rows listed under the "All" chip
Then('the workflow filter counts as many runs for {string} as the list shows', async ({ e2e }, name) => {
  const page = e2e.window;
  const rows = await listedRows(page);
  await expect.poll(async () => {
    const count = countOf((await optionOf(page, name)).label);
    return count === await rows.count() ? 'same' : `option ${count}, rows ${await rows.count()}`;
  }, { timeout: LOAD_TIMEOUT }).toBe('same');
});

// ---- #406: simulated runs listed by default in Simulation mode ----------------------------------------

// n finished simulated (mock: true) ai-development-local-hero runs of the demo project that succeeded in
// the last hour, written in the runs folder as the engine writes them (packages/engine/engine/workflow.js,
// like agent-providers.steps.js seeds its failed run). Their ids end in "-sim00001", "-sim00002"…, the
// fragments the scenarios name. The Runs screen reads the runs folder when it opens: seed before opening it.
Given('the workspace has {int} simulated runs that succeeded in the last hour', async ({ e2e }, count) => {
  const min = 6e4;
  for (let i = 1; i <= count; i++) {
    const start = Date.now() - (60 - i) * min;
    const runId = `${new Date(start).toISOString().slice(0, 10).replace(/-/g, '')}-0${String(i).padStart(5, '0')}-sim${String(i).padStart(5, '0')}`;
    const dir = path.join(e2e.scratch, 'workspace', 'runs', runId);
    const at = (m) => new Date(start + m * min).toISOString();
    const workflow = 'ai-development-local-hero';
    const task = `A simulated run (${i} of ${count})`;
    const session = { id: 's-develop', agent: 'developer', provider: 'claude', model: 'claude-opus-5-5', status: 'success', turns: 1, cost_usd: 0 };
    const events = [
      { ts: at(0), type: 'workflow.started', workflow, file: `${workflow}.yaml`, project_id: e2e.project.id, mock: true, inputs: { task }, steps: [{ id: 'develop', type: 'agent', agent: 'developer' }] },
      { ts: at(1), type: 'step.started', step_id: 'develop', step_type: 'agent', agent: 'developer', visit: 1 },
      { ts: at(1), type: 'session.opened', session_id: 's-develop', session },
      { ts: at(2), type: 'session.status', session_id: 's-develop', status: 'success', session },
      { ts: at(2), type: 'step.finished', step_id: 'develop', status: 'success' },
      { ts: at(3), type: 'workflow.finished', status: 'success' },
    ].map((e, n) => ({ seq: n + 1, run_id: runId, ...e }));
    const summary = {
      run_id: runId, workflow, project_id: e2e.project.id, mock: true, inputs: { task }, status: 'success', started_at: at(0), finished_at: at(3), duration_ms: 3 * min, sessions: [session],
    };
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'events.jsonl'), `${events.map((e) => JSON.stringify(e)).join('\n')}\n`);
    fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify(summary, null, 2));
  }
});

const simulatedBox = (page, name) => page.getByRole('checkbox', { name, exact: true }).filter({ visible: true }).first();
const simHiddenLine = (page) => page.getByTestId('runsboard-sim-hidden').filter({ visible: true }).first();
// the "Last 24 h" card of the summary: "<n> succeeded · <m> failed"
async function succeededLast24h(page) {
  const summary = page.getByTestId('runsboard-summary').filter({ visible: true }).first();
  await expect(summary).toBeVisible({ timeout: LOAD_TIMEOUT });
  const m = (await summary.innerText()).match(/(\d+)\s*succeeded/i);
  expect(m, 'the runs summary gives the runs that succeeded in the last 24 h').toBeTruthy();
  return Number(m[1]);
}

Then('the {string} box of the runs is ticked', async ({ e2e }, name) => {
  const box = simulatedBox(e2e.window, name);
  await expect(box).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(box).toBeChecked();
});

When('I untick {string} on the runs', async ({ e2e }, name) => {
  const box = simulatedBox(e2e.window, name);
  await expect(box).toBeVisible({ timeout: LOAD_TIMEOUT });
  await box.uncheck();
});

// a visible line (not a tooltip) says how many simulated runs are hidden and offers to show them
Then('a line above the runs says {string} with a {string} action', async ({ e2e }, text, action) => {
  const line = simHiddenLine(e2e.window);
  await expect(line).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(line).toContainText(text);
  await expect(line.getByRole('button', { name: action, exact: true })).toBeVisible();
});

When('I click {string} on the hidden simulated runs line', async ({ e2e }, action) => {
  const line = simHiddenLine(e2e.window);
  await expect(line).toBeVisible({ timeout: LOAD_TIMEOUT });
  await line.getByRole('button', { name: action, exact: true }).click();
});

When('I note how many runs succeeded in the last 24 hours, per the runs summary', async ({ e2e }) => {
  e2e.runsSucceeded24h = await succeededLast24h(e2e.window);
});

Then('the runs summary counts {int} fewer runs succeeded in the last 24 hours than I noted', async ({ e2e }, fewer) => {
  expect(e2e.runsSucceeded24h, 'noted in this scenario').toEqual(expect.any(Number));
  await expect.poll(() => succeededLast24h(e2e.window), { timeout: LOAD_TIMEOUT }).toBe(e2e.runsSucceeded24h - fewer);
});

// ---- #424: the run queue and the runs that only wait, on Workflows › Runs -------------------------------
// What the screen exposes (new for #424, the renderer's contract for these steps):
//   runs-queue-section     the "Queue" section, above the runs listing (above the first run-list-row),
//                          shown while something is queued; its title reads "Queue"
//   runs-queue-item        one queued run or roadmap item, in queue order (a returning run first, marked
//                          as going first); its text holds its position ("1"), its title, its issue
//                          ("#3912") and why it waits (e.g. "waiting for a free run slot")
//   runs-queue-since       inside runs-queue-item: since when it waits (a time or "2 min ago"), not empty
//   runs-waiting-section   the "Waiting" section: the live runs that hold no slot (#423), each waiting
//                          for a merge or for a person's answer
//   runs-waiting-item      one of them: its title and why it waits ("… person's answer" / "… merge")
//   runs-waiting-link      inside runs-waiting-item: the link to its gate (a person's answer) or its PR
// Simulated turns of a few seconds keep a queued item queued while it is checked (roadmap.steps.js).
const RUN_TIMEOUT = 240000; // a simulated local-hero run at mock delay scale 1 (roadmap.steps.js)
const queueSection = (page) => page.getByTestId('runs-queue-section').filter({ visible: true }).first();
const queueItems = (page) => queueSection(page).getByTestId('runs-queue-item');
const waitingItem = (page, title) => page.getByTestId('runs-waiting-section').filter({ visible: true }).first()
  .getByTestId('runs-waiting-item').filter({ hasText: title }).first();

Then('the Queue above the runs lists {string} at position {int}, with its issue {string}, why it waits and since when', async ({ e2e }, title, position, issue) => {
  const page = e2e.window;
  const section = queueSection(page);
  await expect(section).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(section).toContainText(/\bQueue\b/);
  const item = queueItems(page).nth(position - 1);
  await expect(item).toContainText(title, { timeout: LOAD_TIMEOUT });
  await expect(item).toContainText(new RegExp(`(^|\\D)${position}(\\D|$)`));
  await expect(item).toContainText(issue);
  await expect(item).toContainText(/slot/i);
  await expect(item.getByTestId('runs-queue-since')).toHaveText(/\S/);
  // above the runs listing; the list is drawn again while the run goes on, and a box read in that moment is null
  await expect(async () => {
    const firstRow = (await listedRows(page)).first();
    const [sectionBox, rowBox] = [await section.boundingBox(), await firstRow.boundingBox()];
    expect(sectionBox?.y, 'the Queue\'s top, above the first run of the list').toBeLessThan(rowBox?.y ?? 0);
  }).toPass({ timeout: LOAD_TIMEOUT });
});

// the queued item leaves the Queue once its run starts, while the screen stays open: no reload (a mark
// left on the page survives) and no click
Then('the Queue above the runs empties as {string} starts, without a reload', async ({ e2e }, title) => {
  const page = e2e.window;
  await page.evaluate(() => { window.__e2eQueueNoReload = true; });
  await expect(queueSection(page).getByTestId('runs-queue-item').filter({ hasText: title })).toHaveCount(0, { timeout: RUN_TIMEOUT });
  await expect(page.getByTestId('runs-queue-section').filter({ visible: true })).toHaveCount(0, { timeout: LOAD_TIMEOUT });
  expect(await page.evaluate(() => window.__e2eQueueNoReload === true), 'the page was not reloaded').toBe(true);
});

Then('the Waiting list of the runs shows {string} waiting for a person\'s answer, with a link to its gate', async ({ e2e }, title) => {
  const item = waitingItem(e2e.window, title);
  await expect(item).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(item).toContainText(/answer/i);
  await expect(item.getByTestId('runs-waiting-link')).toBeVisible();
});

When('I open the gate of {string} from the Waiting list', async ({ e2e }, title) => {
  const item = waitingItem(e2e.window, title);
  await expect(item).toBeVisible({ timeout: LOAD_TIMEOUT });
  await item.getByTestId('runs-waiting-link').click();
});
