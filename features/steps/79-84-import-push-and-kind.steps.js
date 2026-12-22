// Steps of the git pushes that cannot work: a run whose CI step opened no pull request (#79,
// fronts/build/features/project-wizard/next-steps/79-ci-no-pull-request.feature) and an import whose clone pushes over SSH
// only (#198, fronts/build/features/project-wizard/import/the-reading.feature). The gate card is run-environment.steps.js's.
//
// - #79 the "CI failed" gate (ci_failed) of a run whose CI step opened no pull request reads
//   "no PR was opened: <reason>" (data-testid="run-gate"), never "CI on  did not pass".
//
// E2E hooks, read only when CRAFTORIO_SIMULATION_ONLY=1 (no gh, no ssh, no git push, no network):
// - CRAFTORIO_E2E_CI_NO_PR=<reason>: a simulated run's CI step (fragments/pr-pipeline.yaml `ci`) answers
//   { pr_url: '', pr_number: 0, ci_status: 'failed', failure_class: 'infra', failure_log: <reason> }, so the run
//   goes to the ci_failed gate;
// - CRAFTORIO_E2E_GIT_PUSH=0: the import's push check of the clone fails as git does without credentials;
// - CRAFTORIO_E2E_GIT_SSH=1: this computer has an SSH key the git host accepts, so the warning offers Switch to SSH and the
//   simulated switch makes the next check pass.

const { expect } = require('@playwright/test');
const { Given, Then } = require('./fixtures');

const LOAD_TIMEOUT = 30000;

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const gateCard = (page) => page.getByTestId('run-gate').filter({ visible: true }).first();

Given("the app is open where a simulated run's CI step opens no pull request because {string}", async ({ e2e }, reason) => {
  await e2e.open({ env: { CRAFTORIO_E2E_CI_NO_PR: reason } });
});

// anywhere in the card, its collapsed Details (the gate's message) included
Then('the gate card does not say {string}', async ({ e2e }, words) => {
  const card = gateCard(e2e.window);
  await expect(card).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(card).not.toContainText(new RegExp(escapeRe(words), 'i'));
});

Given('the app is open where git cannot push to the repositories I import over HTTPS but can over SSH', async ({ e2e }) => {
  await e2e.open({ env: { CRAFTORIO_E2E_REPO_PUSH: '1', CRAFTORIO_E2E_GIT_PUSH: '0', CRAFTORIO_E2E_GIT_SSH: '1' } });
});
