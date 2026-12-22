// Steps of the Oracle's advice at a decision point (#729), in run-gates.feature (a human gate of a
// simulated run) and resume.feature (the failure banner of a stopped run). The Oracle only recommends:
// the person still decides, so these steps never answer a gate nor resume a run. Reused: run.steps.js
// (the gate card, "I view the run {string} from the list"), resume.steps.js (the seeded stopped runs),
// display-names.steps.js ("I search the runs for"), app.steps.js ("I open {string} in the sidebar").
// Locators are roles and data-testid only (skills/ui-conventions). Simulation only
// (CRAFTORIO_SIMULATION_ONLY=1): the simulated Oracle gives its advice without calling a model.
//
// What the screens expose (NEW data-testids, the renderer's contract for these steps):
// - data-testid="oracle-advice": the Oracle's advice (oracleAdvice) at the decision point, on the gate card
//   (run-gate) and in the failure banner (run-fail-banner), with
//     data-state="thinking|ready|none|failed", data-option="<the option's id>" (empty when none),
//     data-confidence="high|medium|low", data-level="1".."5";
//   inside it:
//     data-testid="oracle-advice-option"    the recommended option's label as the screen names it (a gate
//                                           choice's label, the resume selector's step name)
//     data-testid="oracle-advice-reason"    the one-sentence reason (or, with no option, what is missing /
//                                           "nothing to decide yet: …")
//     data-testid="oracle-advice-evidence"  one per evidence item ({ kind, label, ref }), its label as text
// - data-testid="run-fail-banner": the Run screen's failure notice ("Stopped at …", index.html
//   #run-fail-banner), which holds run-fail-where and the Resume from step action.
// The gate's "Interact with Oracle" button (gate-oracle) opens the chat, secondary: it sits below the advice.

const { expect } = require('@playwright/test');
const { Then } = require('../../../../features/steps/fixtures');

// the simulated run reaches its gate first; the advice can be "thinking" for a moment after
const ADVICE_TIMEOUT = 120000;
const gateCard = (page) => page.getByTestId('run-gate').first();
const failBanner = (page) => page.getByTestId('run-fail-banner').filter({ visible: true }).first();

// the advice once the Oracle has made it: ready, an option and a one-sentence reason
async function readyAdvice(box) {
  const advice = box.getByTestId('oracle-advice');
  await expect(advice).toBeVisible({ timeout: ADVICE_TIMEOUT });
  await expect(advice).toHaveAttribute('data-state', 'ready', { timeout: ADVICE_TIMEOUT });
  await expect(advice).toContainText('Oracle');
  await expect(advice).toHaveAttribute('data-option', /\S/);
  await expect(advice).toHaveAttribute('data-confidence', /^(high|medium)$/);
  await expect(advice).toHaveAttribute('data-level', /^[1-5]$/);
  const reason = advice.getByTestId('oracle-advice-reason');
  await expect(reason).toHaveText(/\S/);
  expect((await reason.innerText()).trim(), 'the reason is one sentence, on one line').not.toMatch(/\n/);
  return advice;
}

Then('the gate card shows the Oracle\'s recommendation with its reason and its evidence', async ({ e2e }) => {
  const advice = await readyAdvice(gateCard(e2e.window));
  await expect(advice.getByTestId('oracle-advice-option')).toHaveText(/\S/);
  await expect(advice.getByTestId('oracle-advice-evidence').first()).toHaveText(/\S/);
});

// the Oracle's option is one of the gate's real choices, and it is the one selected (the person may pick another)
Then('the gate card pre-selects the option the Oracle recommends', async ({ e2e }) => {
  const card = gateCard(e2e.window);
  const advice = await readyAdvice(card);
  const label = (await advice.getByTestId('oracle-advice-option').innerText()).trim();
  await expect(card.getByRole('radio', { name: label, exact: true })).toBeChecked();
  await expect(card.getByRole('radio', { checked: true })).toHaveCount(1);
  await expect(card.getByTestId('gate-confirm')).toContainText(label);
});

// the chat with the Oracle is secondary: its button comes after the recommendation
Then('the gate card\'s "Interact with Oracle" button sits below the Oracle\'s recommendation', async ({ e2e }) => {
  const card = gateCard(e2e.window);
  const advice = await readyAdvice(card);
  const chat = card.getByTestId('gate-oracle');
  await expect(chat).toBeVisible();
  const a = await advice.boundingBox();
  const c = await chat.boundingBox();
  expect(c.y, 'the chat button starts below the advice').toBeGreaterThanOrEqual(a.y + a.height - 1);
});

Then('the failure banner says {string}', async ({ e2e }, text) => {
  await expect(failBanner(e2e.window).getByTestId('run-fail-where')).toHaveText(text, { timeout: ADVICE_TIMEOUT });
});

Then('the failure banner shows the Oracle\'s advice to resume from {string} with its reason', async ({ e2e }, step) => {
  const advice = await readyAdvice(failBanner(e2e.window));
  await expect(advice.getByTestId('oracle-advice-option')).toHaveText(step);
});

// The Oracle advises in place. Recovery stays in the banner, without a second assistant shortcut.
Then('the failure banner no longer offers {string}', async ({ e2e }, name) => {
  await expect(failBanner(e2e.window).getByRole('button', { name, exact: true })).toHaveCount(0);
});

Then('the failure banner still offers {string}', async ({ e2e }, name) => {
  const button = failBanner(e2e.window).getByRole('button', { name: new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') });
  await expect(button).toBeVisible();
  await expect(button).toBeEnabled();
});
