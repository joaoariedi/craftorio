// Steps of the probe's offer, launch, question and report (#627, acceptance tests written before the code):
// fronts/analyser/features/reports-and-analyses/probe.feature and the end of the import's main path
// (fronts/build/features/project-wizard/import/all-right.feature).
//
// What the renderer exposes, roles and data-testid only:
//   the offer      probe-offer (the shared Dialog, over the project's page), probe-offer-limits (the last probe's time
//                  and cost, or that they are not known yet), probe-offer-run, probe-offer-later
//   the launch     run-launch-dot (aria-hidden, none with reduced motion), then data-launched="true" on the visible
//                  live runs' indicator (#nav-run-queue, sidebar open), then run-launch-said (role=status)
//   the question   run-queue-question inside the run's run-queue-panel-item, the full text in its title
//   the report     project-probe[data-state], probe-summary, probe-step[data-step][data-status] with
//                  probe-step-outcome, probe-comparison, probe-fact-undo, probe-run
// Reused from other step files: the import (project-import*.steps.js, "I activate the project in the import, keeping
// the probe's offer open" among them), the indicator's panel (sidebar-footer.steps.js), the gate card (run.steps.js,
// roadmap.steps.js), the run's end (pr-monitor.steps.js), the Projects screen and its pages (projects.steps.js).
// No step calls a model or runs a command of the project: the app runs with CRAFTORIO_SIMULATION_ONLY=1.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { fileURLToPath } = require('url');
const { expect } = require('@playwright/test');
const { Given, When, Then } = require('../../../../features/steps/fixtures');
const { projectPage } = require('../../../../features/support/project-page');
const { startedRuns, workflowBase } = require('../../../../features/support/started-runs');

const LOAD_TIMEOUT = 30000;
// the question comes after the copy of the repository
const QUESTION_TIMEOUT = 60000;

const offer = (page) => page.getByTestId('probe-offer').filter({ visible: true });
const probeRuns = (e2e) => startedRuns(e2e).filter((ev) => workflowBase(ev.workflow) === 'probe');
const probeScreen = (page) => projectPage(page).getByTestId('project-probe');
const stepRow = (page, id) => probeScreen(page).locator(`[data-testid="probe-step"][data-step="${id}"]`);

// ---- the repository -----------------------------------------------------------------------------------------------

// committed: the import clones the repository, and the probe's copy is a clone of that one
Given('the tests of the repository to import point to a database on {string}', async ({ e2e }, host) => {
  if (!e2e.localRepo) throw new Error('no local repository: use "a local git repository … is ready to import" first');
  const folder = fileURLToPath(e2e.localRepo);
  fs.writeFileSync(path.join(folder, '.env.test'), `DATABASE_URL=postgres://${host}/shop\n`);
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(e2e.scratch, 'empty.gitconfig') };
  const git = (...args) => execFileSync('git', ['-c', 'user.name=E2E', '-c', 'user.email=e2e@example.com', '-c', 'core.autocrlf=false', ...args], { cwd: folder, env });
  git('add', '-f', '.env.test');
  git('commit', '-q', '-m', 'Point the tests to the shared database');
});

// ---- the offer ----------------------------------------------------------------------------------------------------

Then("the Oracle offers the probe over the project's page, saying that nothing is changed and that its time and cost are not known yet", async ({ e2e }) => {
  const page = e2e.window;
  await expect(offer(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(projectPage(page), "the project's page is open behind the offer").toBeVisible();
  await expect(offer(page)).toContainText('Nothing is changed in your project');
  // it runs the project's tests: never "read only", and an unknown cost is never $0
  await expect(offer(page)).toContainText(/\btests\b/i);
  await expect(offer(page)).not.toContainText(/read[- ]only/i);
  await expect(offer(page).getByTestId('probe-offer-limits')).toContainText(/not known/i);
  await expect(offer(page).getByTestId('probe-offer-limits')).not.toContainText('$0');
  await expect(offer(page).getByRole('button', { name: 'Run now', exact: true })).toBeVisible();
  await expect(offer(page).getByRole('button', { name: 'Leave it for later', exact: true })).toBeVisible();
});

When('I leave the probe for later', async ({ e2e }) => {
  await offer(e2e.window).getByTestId('probe-offer-later').click();
  await expect(offer(e2e.window)).toHaveCount(0, { timeout: LOAD_TIMEOUT });
});

Then("the project's page stays open and no probe has started", async ({ e2e }) => {
  await expect(projectPage(e2e.window)).toBeVisible();
  // a start would write its run folder right after the click
  await e2e.window.waitForTimeout(1000);
  expect(probeRuns(e2e)).toHaveLength(0);
});

// ---- the launch ---------------------------------------------------------------------------------------------------

// The cue lasts a moment, so what shows is written down as it happens (window.__probeLaunch): each mark once, in the
// order the page showed it, "launched" with the number the indicator had.
When('I run the probe from its offer', async ({ e2e }) => {
  const page = e2e.window;
  await expect(offer(page).getByTestId('probe-offer-run')).toBeEnabled({ timeout: LOAD_TIMEOUT });
  await page.evaluate(() => {
    const seen = { order: [], count: null, reduced: window.matchMedia('(prefers-reduced-motion: reduce)').matches };
    window.__probeLaunch = seen;
    const shown = (id) => [...document.querySelectorAll(`[data-testid="${id}"]`)].find((el) => el.getClientRects().length) || null;
    const mark = (name) => { if (!seen.order.includes(name)) seen.order.push(name); };
    const look = () => {
      if (!shown('probe-offer')) mark('closed');
      if (shown('run-launch-dot')) mark('dot');
      const indicator = document.querySelector('#nav-run-queue');
      if (indicator?.getAttribute('data-launched') === 'true') {
        mark('launched');
        seen.count ??= (indicator.textContent.match(/\d+/) || [null])[0];
      }
      if (shown('run-launch-said')?.textContent.trim()) mark('said');
    };
    new MutationObserver(look).observe(document.body, { attributes: true, characterData: true, childList: true, subtree: true });
  });
  await offer(page).getByTestId('probe-offer-run').click();
});

Then("the launch leads from the offer to the sidebar's live runs indicator, counting {int}, and only then the Oracle says where the probe is", async ({ e2e }, count) => {
  const page = e2e.window;
  await expect.poll(() => page.evaluate(() => window.__probeLaunch.order.includes('said')), { timeout: LOAD_TIMEOUT, message: 'the Oracle says where the probe is' }).toBe(true);
  const seen = await page.evaluate(() => window.__probeLaunch);
  expect(seen.order).toEqual(seen.reduced ? ['closed', 'launched', 'said'] : ['closed', 'dot', 'launched', 'said']);
  expect(seen.count, "the indicator's number").toBe(String(count));
  await expect(projectPage(page), 'the run does not open by itself').toBeVisible();
  const runs = probeRuns(e2e);
  expect(runs.map((ev) => ({ mock: ev.mock, open_pr: ev.inputs?.open_pr })), 'one simulated probe, with no pull request').toEqual([{ mock: true, open_pr: false }]);
});

// ---- the question -------------------------------------------------------------------------------------------------

Then('the probe asks {string} in the run queue panel', async ({ e2e }, question) => {
  const row = e2e.window.getByTestId('run-queue-panel').getByTestId('run-queue-panel-item').filter({ hasText: /probe/i });
  await expect(row.getByTestId('run-queue-question')).toContainText(question, { timeout: QUESTION_TIMEOUT });
  await expect(row.getByTestId('run-queue-question'), 'the full text on hover').toHaveAttribute('title', question);
});

// ---- the report ---------------------------------------------------------------------------------------------------

Then(/^(from the Oracle result dialog )?the Probe screen shows the report of a simulated first probe, its tests worked and its install not asked for$/, async ({ e2e }, fromDialog) => {
  const page = e2e.window;
  if (fromDialog) {
    const dialog = page.getByTestId('run-result');
    await expect(dialog).toBeVisible({ timeout: LOAD_TIMEOUT });
    await expect(dialog).toHaveAccessibleName('Your probe report is ready');
    await dialog.getByTestId('run-result-open').click();
    await expect(dialog).toHaveCount(0);
  }
  const screen = probeScreen(page);
  await expect(screen).toHaveAttribute('data-state', 'simulated', { timeout: LOAD_TIMEOUT });
  await expect(screen.getByTestId('probe-summary')).toContainText(/\S/);
  await expect(stepRow(page, 'suite')).toHaveAttribute('data-status', 'pass');
  await expect(stepRow(page, 'install')).toHaveAttribute('data-status', 'not_asked');
  for (const id of ['suite', 'install']) {
    const row = stepRow(page, id);
    if (!(await row.isVisible())) await row.locator('xpath=ancestor::details[1]').locator('summary').click();
    await expect(row).toBeVisible();
  }
  const outcome = (id) => stepRow(page, id).getByTestId('probe-step-outcome').innerText();
  expect(await outcome('suite'), 'each outcome has its own words').not.toBe(await outcome('install'));
  await expect(screen.getByTestId('probe-comparison')).toContainText(/nothing to compare/i);
  await expect(screen.getByTestId('probe-fact-undo'), 'a simulated probe adjusts nothing').toHaveCount(0);
  await expect(screen.getByRole('button', { name: 'Run again', exact: true })).toBeEnabled();
});
