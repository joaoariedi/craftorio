// Steps of features/165-ptbr-security-workflow.feature (#165): the Security workflow (workflows/security.yaml)
// in the interface language. With the interface in Português (Brasil), a Security run waiting at its major_gate
// shows the gate's message (rendered from its message_key with the run's package, fixed version, branch and
// tests), its choices and their help in Portuguese; the run's steps (each step's display_key) and the Start
// panel's inputs of the workflow (label/description keys) too. The steps check that the English texts are gone
// and that the run's own values (the package, the version) are still there, never the Portuguese wording.
//
// What the screen exposes (all existing, no new data-testid):
// - the gate card data-testid="run-gate" (its head names the step: "step: major_gate"), its message
//   data-testid="run-gate-message" (a card may fold it under its Details: read from the card's text, shown or
//   not), its choices data-testid="run-gate-choice" (buttons named by their label, described by their help,
//   data-choice = the choice's id);
// - the Run screen's steps data-testid="run-steps", one data-testid="run-step-card" per step (data-step = its
//   id), the steps that did not run behind the box's "Show all steps (n not run)" button, in both languages
//   "(<number> ..." in its name.
// The run is started the way the Start panel starts one (window.api.startRun, simulated), with a finding's data
// as its inputs (what the Security tab plans: security-workflow.js runInputsOf), then shown on the Run screen
// (window.showRun), as releases.steps.js does for a release run. Its major_tests suite is recorded failing
// (mockSequences.suite.major_tests), as packages/engine/test/slow/security/security-major-159.slow.test.js.
// "shows none of these English texts:" follows features/support/english-texts.js (a short text only as a whole
// element's text, a longer one anywhere in the part's text, folded parts included).
// Reuses app.steps.js ("the app is open", "I open {string} in the sidebar", "I open the {string} settings tab"),
// settings-language.steps.js ("I choose {string} as the {string} language"), interface-language.steps.js
// ("I click {string} on the demo project's card", "the Start panel shows none of these English texts:") and
// fronts/build/features/steps/run.steps.js ("I choose the workflow {string} in the Start panel",
// "the Start panel opens on the workflow {string}").

const { expect } = require('@playwright/test');
const { Given, When, Then } = require('./fixtures');
const { englishTextsIn, tableTexts } = require('../support/english-texts');
const { LOAD_TIMEOUT, escapeRe, visibleTestId } = require('../support/run-screen');
const { SECURITY } = require('../support/workflows');
const ptBR = require('@craftorio/shared/i18n/pt-BR.json');

// a simulated Security run goes confirm_finding → try_major → major_tests → major_gate in well under a minute
const GATE_TIMEOUT = 120000;
// the English choices of major_gate (workflows/security.yaml, help as of #167), by their id
const MAJOR_CHOICES = {
  take_major: { label: 'Take the major upgrade', help: 'The upgrade becomes the fix; failing tests go back to the developer, without asking you again on this major.' },
  accept_risk: { label: 'Accept the risk', help: 'Nothing lands; the finding is marked accepted with your reason.' },
};

const majorGateCard = (page) => page.getByTestId('run-gate').filter({ hasText: 'major_gate' }).first();

async function expectNoEnglish(locator, table, what) {
  const texts = tableTexts(table);
  await expect(locator, what).toBeAttached({ timeout: LOAD_TIMEOUT });
  await expect.poll(() => englishTextsIn(locator, texts), { message: `English texts left in ${what}`, timeout: LOAD_TIMEOUT }).toEqual([]);
}

Given('a simulated Security run of the package {string} that only a major upgrade to {string} fixes is open', async ({ e2e }, pkg, version) => {
  const page = e2e.window;
  const project = e2e.project;
  const res = await page.evaluate(async ({ file, pkg, version, projectId, folder }) => {
    try {
      const out = await window.api.startRun({
        file, mock: true, projectId,
        inputs: {
          task: `Fix the security finding of ${pkg}`, repo_path: folder, mode: 'local',
          tool: 'npm-audit', kind: 'dependency', major: true, package: pkg, fixed_version: version,
          group: `upgrade:${pkg}@${version}`, findings: ['1650000000000001'],
        },
        mockSequences: { suite: { major_tests: ['fail'] } },
      });
      return { runId: out?.runId || null, answer: out };
    } catch (e) { return { thrown: String(e?.message || e) }; }
  }, { file: SECURITY.file, pkg, version, projectId: project?.id, folder: project?.folder || project?.repo });
  expect(res.thrown, 'window.api.startRun rejected').toBeFalsy();
  expect(res.runId, `the Security run started (${JSON.stringify(res.answer)})`).toBeTruthy();
  await page.evaluate((runId) => window.showRun(runId, { running: true }), res.runId);
});

Then('the Security run waits at its major upgrade gate', async ({ e2e }) => {
  await expect(majorGateCard(e2e.window)).toBeVisible({ timeout: GATE_TIMEOUT });
});

// the gate's message keeps the run's values whatever the language
Then('the major upgrade gate names the package {string} and the version {string}', async ({ e2e }, pkg, version) => {
  const card = majorGateCard(e2e.window);
  await expect(card.getByTestId('run-gate-message')).toBeAttached({ timeout: LOAD_TIMEOUT });
  await expect(card).toContainText(new RegExp(`\\b${escapeRe(pkg)}\\b`), { timeout: LOAD_TIMEOUT });
  await expect(card).toContainText(version, { timeout: LOAD_TIMEOUT });
});

// both choices are offered, each with a help line, neither of them the English one
Then('the major upgrade gate offers its two choices with their help, not in English', async ({ e2e }) => {
  const card = majorGateCard(e2e.window);
  for (const [id, english] of Object.entries(MAJOR_CHOICES)) {
    const button = card.getByTestId('run-gate-choice').and(card.locator(`[data-choice="${id}"]`));
    await expect(button, `the choice ${id}`).toBeVisible({ timeout: LOAD_TIMEOUT });
    await expect(button).not.toHaveAccessibleName(english.label);
    await expect(button).toHaveAccessibleDescription(/\S/);
    await expect(button).not.toHaveAccessibleDescription(english.help);
  }
});

Then('the major upgrade gate shows none of these English texts:', async ({ e2e }, table) => {
  await expectNoEnglish(majorGateCard(e2e.window), table, 'the major upgrade gate');
});

// the Run screen's steps, the ones that did not run too (its "Show all steps (n not run)" button)
When("I show all the run's steps", async ({ e2e }) => {
  const tabs = e2e.window.getByRole('tablist', { name: ptBR['run.run_view'], exact: true });
  await tabs.getByRole('tab', { name: ptBR['run.summary'], exact: true }).click();
  await visibleTestId(e2e.window, 'run-overview-steps').click();
  const box = visibleTestId(e2e.window, 'run-steps');
  await expect(box.getByTestId('run-step-card').first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  const showAll = box.getByRole('button', { name: /\(\d+\s/ });
  await expect(showAll).toBeVisible({ timeout: LOAD_TIMEOUT });
  await showAll.click();
  // every step of the workflow is listed then, final_check and fix_dependency among them
  for (const id of ['fix_dependency', 'final_check']) {
    await expect(box.getByTestId('run-step-card').and(box.locator(`[data-step="${id}"]`))).toBeAttached({ timeout: LOAD_TIMEOUT });
  }
});

Then("the run's steps show none of these English texts:", async ({ e2e }, table) => {
  await expectNoEnglish(visibleTestId(e2e.window, 'run-steps'), table, "the run's steps");
});
