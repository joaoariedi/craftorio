// Skills learnings inbox (#728). The region is named "Learnings inbox". Its pending count and
// cards use data-testid="learnings-count" and data-testid="learning-item" respectively.

const fs = require('node:fs');
const path = require('node:path');
const { expect } = require('@playwright/test');
const { Given, Then, When } = require('../../../../features/steps/fixtures');
const { changed, evidenceLine, original, proposed, runId, seedLearnings } = require('../support/learnings');

const workspace = (e2e) => path.join(e2e.scratch, 'workspace');
const inbox = (e2e) => e2e.window.getByRole('region', { name: 'Learnings inbox' });
const card = (e2e, name) => inbox(e2e).getByTestId('learning-item').filter({ hasText: name });

Given('a retrospective has proposed three edits to my skills, one of which is stale', async ({ e2e }) => {
  await e2e.open();
  await seedLearnings(workspace(e2e));
});

Then('the learnings inbox says no learnings are waiting', async ({ e2e }) => {
  await expect(inbox(e2e)).toContainText(/no learnings are waiting/i);
});

Then('the learnings inbox shows {int} waiting learning(s)', async ({ e2e }, count) => {
  await expect(inbox(e2e).getByTestId('learnings-count')).toHaveText(new RegExp(`\\b${count}\\b`));
});

Then('the learning for {string} shows the failed command and the proposed diff', async ({ e2e }, name) => {
  const item = card(e2e, name);
  await expect(item).toContainText(runId);
  await expect(item).toContainText(evidenceLine);
  await expect(item).toContainText(`-${original}`);
  await expect(item).toContainText(`+${proposed}`);
});

When('I choose {string} for the learning for {string}', async ({ e2e }, action, name) => {
  await card(e2e, name).getByRole('button', { name: action, exact: true }).click();
});

Then(/^my skill "([^"]+)" (still has its current|has the proposed) instructions$/, async ({ e2e }, name, state) => {
  const expected = state === 'has the proposed' ? proposed : { 'review-checks': changed }[name] ?? original;
  const file = path.join(workspace(e2e), 'skills', name, 'SKILL.md');
  await expect.poll(() => fs.readFileSync(file, 'utf8').trim().split('\n').at(-1)).toBe(expected);
});

Then('the learning for {string} is shown as stale', async ({ e2e }, name) => {
  await expect(card(e2e, name)).toContainText(/\bstale\b/i);
});
