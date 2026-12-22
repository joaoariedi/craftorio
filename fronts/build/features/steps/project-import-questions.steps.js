// Steps of the-questions.feature and all-right.feature in fronts/build/features/project-wizard/import/ (#607, acceptance
// tests written before the code): the import's questions, its end and the project made active. The design:
// craftorio-docs assets/issues/project-import/ (mockup.html, layout.md). Reused from other step files: choosing the
// project, the reading and "What I understood" (project-import.steps.js), the local repositories (onboarding.steps.js),
// the Projects screen's cards (projects.steps.js), the project page's Next steps card (onboarding.steps.js).
// The repositories of "a local git repository of {string}" are features/support/import-repositories.js's.
//
// #720: every question of the rules that exists for the project has its own screen, in the rules' order (tasks,
// changes, test_environment | delivery, production_branch, work_branch, when_release, promote, release_candidate,
// release, publisher, test_order, ask_first, push, ai_merge), then tests_where when it exists; no fact skips one. There
// is no "All right?" review any more: the end (data-screen still "summary") shows only what was left unanswered, if
// anything, and Activate.
//
// What the screens expose (the renderer's contract for these steps), roles and data-testid only:
//   project-import            data-screen = the question's id in packages/shared/import-rules-data.js, tests_where, or
//                             summary (the end)
//   a question                the kit's question component (packages/ui-kit/question.js): question-option (role=radio,
//                             named by its label, a branch question's options by the branch, aria-checked),
//                             question-recommended, question-main, question-pick > question-pick-filter and
//                             question-pick-item[data-value], question-warning, question-balloon[data-kind],
//                             question-open, question-ready, question-note; the recommended option, or the person's own
//                             answer, already marked
//                             #720: question-proof, visible with the recommended option: what the reading saw and where
//                             (its text holds where, as import-fact-where says it: "git log", "git branch", a file),
//                             data-from="reading", or data-from="correction" when it comes from a correction made on
//                             "What I understood" (then the recommended mark never says the catalog's read_mark, "What
//                             I read" / "Foi o que li")
//   the end (summary)         #720: no import-summary-line (no review); import-unanswered, one per question left
//                             unanswered (none when everything was answered); import-activate
//   a project's card          project-questions, on an active project that never went through the questions
// What was saved is read back through the app's own window.api.listProjects().
// No step calls a model: the app runs with CRAFTORIO_SIMULATION_ONLY=1 (features/support/app.js).

const fs = require('fs');
const path = require('path');
const { expect } = require('@playwright/test');
const { Given, When, Then } = require('../../../../features/steps/fixtures');
const { importRepository } = require('../../../../features/support/import-repositories');
const { projectPage } = require('../../../../features/support/project-page');

const LOAD_TIMEOUT = 30000;
// a question waits for the readings it needs (#599)
const READING_TIMEOUT = 90000;
// #720: every question of the rules has its own screen (15 of them, tests_where too)
const MAX_QUESTIONS = 20;
const MAX_TABS = 60;
// a card with a title and one line (layout.md, section 6), and the tolerance for a window's scaling
const CARD_HEIGHT = 80;
const PIXEL = 1;

// #720: "What I read" in every catalog: the recommended mark of what the reading saw, never of a correction
const I18N_DIR = path.join(__dirname, '..', '..', '..', '..', 'packages', 'shared', 'i18n');
const READ_MARKS = ['en', 'pt-BR'].map((code) => JSON.parse(fs.readFileSync(path.join(I18N_DIR, `${code}.json`), 'utf8'))['project_import.read_mark']);
// the option whose words the design does not fix yet, by its id
const OPTION_IDS = { 'on the pull request': 'ci' };

const visible = (locator) => locator.filter({ visible: true });
const screen = (page) => page.getByTestId('project-import');
const options = (page) => visible(screen(page).getByTestId('question-option'));
const markedOption = (page) => visible(screen(page).locator('[data-testid="question-option"][aria-checked="true"]'));
const mainButton = (page) => screen(page).getByTestId('question-main');
const screenName = (page) => screen(page).getAttribute('data-screen');
const option = (page, label) => (OPTION_IDS[label]
  ? screen(page).locator(`[data-testid="question-option"][data-option-id="${OPTION_IDS[label]}"]`)
  : screen(page).getByRole('radio', { name: label, exact: true }));

const proof = (page) => visible(screen(page).getByTestId('question-proof')).first();

// #720: the question screens gone through (e2e.importAsked, in order) and, for the ones gone on with the recommended
// answer, the proof shown with it (e2e.importProofs[<question>], '' when none was shown)
async function noteAsked(e2e, from) {
  const page = e2e.window;
  (e2e.importAsked ||= []).push(from);
  if (!(await markedOption(page).getByTestId('question-recommended').count())) return;
  const shown = await visible(screen(page).getByTestId('question-proof')).count();
  (e2e.importProofs ||= {})[from] = shown ? (await proof(page).innerText()).trim() : '';
}

// one click on the main button (or, with the keyboard, Tab to the marked answer and Enter), then the next screen
async function goOn(e2e, { keyboard = false } = {}) {
  const page = e2e.window;
  const from = await screenName(page);
  await expect(markedOption(page), `one answer marked on "${from}"`).toHaveCount(1, { timeout: READING_TIMEOUT });
  await expect(mainButton(page)).toBeEnabled();
  await noteAsked(e2e, from);
  if (keyboard) {
    await tabTo(page, () => !!document.activeElement?.matches('[data-testid="project-import"] [data-testid="question-option"][aria-checked="true"]'), 'the marked answer');
    await page.keyboard.press('Enter');
  } else {
    await mainButton(page).click();
  }
  await expect(screen(page)).not.toHaveAttribute('data-screen', from, { timeout: LOAD_TIMEOUT });
}

async function savedProject(page, name) {
  return page.evaluate(async (n) => (await window.api.listProjects()).find((p) => p.name === n || p.id === n) || null, name);
}

// Tab (never a click) until `reached` says the focused element is the one; `reached` runs in the page
async function tabTo(page, reached, what) {
  for (let i = 0; i < MAX_TABS; i++) {
    if (await page.evaluate(reached)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`the keyboard never reached ${what} in the import`);
}

// ---- the projects -------------------------------------------------------------------------------------------------

Given('a local git repository of {string} is ready to import', async ({ e2e }, kind) => {
  if (!e2e.scratch) throw new Error('no scratch folder: open the app first');
  e2e.localRepo = importRepository(e2e.scratch, kind).url;
});

Given('the app is open with {string} missing from the import machine', async ({ e2e }, tool) => {
  await e2e.open({ env: { CRAFTORIO_E2E_ONBOARDING_MISSING_TOOLS: tool } });
});

const missingTool = (page, tool) => visible(page.getByTestId('import-missing-tools')).getByTestId('import-missing-tool').and(page.locator(`[data-tool="${tool}"]`));

// #773: with the folder of the project's copy to run it in
Then('the import says how to install the missing tool {string} from {string}', async ({ e2e }, tool, site) => {
  const item = missingTool(e2e.window, tool);
  await expect(item).toContainText(site);
  await expect(item.getByTestId('import-tool-folder')).not.toBeEmpty();
});

// #773: Activate is not offered as a retry while the tool is still missing
Then('the import keeps {string} inactive because {string} is missing', async ({ e2e }, project, tool) => {
  const root = screen(e2e.window);
  await expect(missingTool(e2e.window, tool)).toBeVisible();
  await expect(root.getByTestId('import-activate')).toBeDisabled();
  await expect(root.getByTestId('import-activate-blocked')).toBeVisible();
  expect((await savedProject(e2e.window, project))?.onboarding?.finished).toBe(false);
});

Given('the app is open with simulated platform deployments', async ({ e2e }) => {
  await e2e.open({ env: { CRAFTORIO_E2E_IMPORT_DEPLOYMENTS: '1' } });
});

// a project of today: its settings saved as the project page saves them
Given('the project {string} works in a team on {string}, with {string} in production and the AI merging by itself', async ({ e2e }, name, work, production) => {
  const page = e2e.window;
  await page.waitForFunction(() => typeof window.api?.updateProject === 'function', null, { timeout: LOAD_TIMEOUT });
  const project = await savedProject(page, name);
  expect(project?.id, `the project "${name}"`).toBeTruthy();
  await page.evaluate(([id, patch]) => window.api.updateProject(id, patch), [project.id, {
    autoMerge: { enabled: true },
    productionBranch: production,
    runDefaults: { ...(project.runDefaults || {}), base_branch: work, mode: 'remote' },
  }]);
});

const questionsButton = (page, name) => visible(page.getByTestId('projects-screen')).first()
  .getByTestId('project-card').filter({ hasText: name }).first()
  .getByTestId('project-questions');

When('I go through the questions of the project {string} from the Projects screen', async ({ e2e }, name) => {
  await expect(questionsButton(e2e.window, name)).toBeVisible({ timeout: LOAD_TIMEOUT });
  await questionsButton(e2e.window, name).click();
});

Then('the project {string} on the Projects screen no longer offers the questions', async ({ e2e }, name) => {
  await expect(visible(e2e.window.getByTestId('project-card')).filter({ hasText: name }).first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(questionsButton(e2e.window, name)).toHaveCount(0);
});

// ---- a question ------------------------------------------------------------------------------------------------------

When('I confirm what the import understood', async ({ e2e }) => {
  await screen(e2e.window).getByTestId('import-confirm').click();
  await expect(screen(e2e.window)).not.toHaveAttribute('data-screen', 'understood', { timeout: LOAD_TIMEOUT });
});

// "and says why": the Oracle's reason; #720 "with its proof from "<where>"": the reason and the proof of what the reading
// saw there; "from my correction": the proof is the person's correction on "What I understood", never "What I read"
Then(/^the import (recommends|shows) "([^"]*)", already marked(, and says why|, with its proof from "[^"]*"|, from my correction)?$/, async ({ e2e }, how, label, tail) => {
  const page = e2e.window;
  await expect(option(page, label)).toHaveAttribute('aria-checked', 'true', { timeout: READING_TIMEOUT });
  await expect(markedOption(page)).toHaveCount(1);
  const mark = option(page, label).getByTestId('question-recommended');
  if (how === 'recommends') await expect(mark).toBeVisible();
  if (!tail) return;
  await expect(visible(screen(page).locator('[data-testid="question-balloon"][data-kind="reason"]')).first()).toHaveText(/\w+\s+\w+/);
  if (tail.startsWith(', with its proof')) {
    await expect(proof(page)).toBeVisible();
    await expect(proof(page)).toHaveAttribute('data-from', 'reading');
    await expect(proof(page)).toContainText(tail.match(/"([^"]*)"/)[1]);
  } else if (tail === ', from my correction') {
    await expect(proof(page)).toBeVisible();
    await expect(proof(page)).toHaveAttribute('data-from', 'correction');
    for (const read of READ_MARKS) await expect(mark, `the mark of a correction is not "${read}"`).not.toContainText(read);
  }
});

When(/^I go on with (the answer|every answer) already marked in the import( with the keyboard only)?$/, async ({ e2e }, how, keyboard) => {
  const page = e2e.window;
  if (how === 'the answer') { await goOn(e2e, { keyboard: !!keyboard }); return; }
  for (let i = 0; i < MAX_QUESTIONS && (await screenName(page)) !== 'summary'; i++) await goOn(e2e, { keyboard: !!keyboard });
  await expect(screen(page)).toHaveAttribute('data-screen', 'summary');
});

When(/^I accept the marked answers up to the "([^"]*)" import question( with the keyboard only)?$/, async ({ e2e }, question, keyboard) => {
  const page = e2e.window;
  for (let i = 0; i < MAX_QUESTIONS && ![question, 'summary'].includes(await screenName(page)); i++) await goOn(e2e, { keyboard: !!keyboard });
  await expect(screen(page)).toHaveAttribute('data-screen', question);
});

// #720: every question has its own screen, none skipped by a fact; the questions named in a table, one per row
Then(/^the import (asked|did not ask) me, each on its own screen, about:$/, async ({ e2e }, how, table) => {
  const named = table.raw().flat().map((cell) => String(cell || '').trim()).filter(Boolean);
  const asked = e2e.importAsked || [];
  expect(asked.length, 'the questions gone through in the import').toBeGreaterThan(0);
  if (how === 'asked') expect(named.filter((id) => !asked.includes(id)), `not asked (asked: ${asked.join(', ')})`).toEqual([]);
  else expect(named.filter((id) => asked.includes(id)), 'asked all the same').toEqual([]);
});

Then('every answer I went on with in the import was recommended with its proof from the reading', async ({ e2e }) => {
  const proofs = Object.entries(e2e.importProofs || {});
  expect(proofs.length, 'recommended answers gone on with').toBeGreaterThan(0);
  expect(proofs.filter(([, text]) => !/\S/.test(text)).map(([id]) => id), 'recommended without its proof').toEqual([]);
});

Then('the import gives a reason mentioning {string}', async ({ e2e }, text) => {
  await expect(visible(screen(e2e.window).locator('[data-testid="question-balloon"][data-kind="reason"]')).first()).toContainText(text);
});

When('I mark {string} in the import', async ({ e2e }, label) => {
  await option(e2e.window, label).click();
  await expect(option(e2e.window, label)).toHaveAttribute('aria-checked', 'true');
});

// from wherever the focus is, Tab to the answers, the arrows to the one named, Enter to go on with it
When('I answer {string} in the import with the keyboard only', async ({ e2e }, label) => {
  const page = e2e.window;
  await expect(option(page, label)).toBeVisible({ timeout: READING_TIMEOUT });
  const from = await screenName(page);
  (e2e.importAsked ||= []).push(from);
  await tabTo(page, () => !!document.activeElement?.closest('[data-testid="project-import"] [data-testid="question-option"]'), 'the answers');
  const total = await options(page).count();
  const focused = () => option(page, label).evaluate((el) => el === document.activeElement);
  for (let i = 0; i < total && !(await focused()); i++) await page.keyboard.press('ArrowDown');
  expect(await focused(), `the arrows reach "${label}"`).toBe(true);
  await page.keyboard.press('Enter');
  await expect(screen(page)).not.toHaveAttribute('data-screen', from, { timeout: LOAD_TIMEOUT });
});

When("I filter the project's branches by {string} in the import and choose {string}", async ({ e2e }, text, branch) => {
  const root = screen(e2e.window);
  await markedOption(e2e.window).getByTestId('question-pick').click();
  const filter = visible(root.getByTestId('question-pick-filter'));
  await expect(filter).toBeVisible({ timeout: LOAD_TIMEOUT });
  await filter.fill(text);
  const items = visible(root.getByTestId('question-pick-item'));
  await expect(items, `the branches with "${text}"`).toHaveCount(1);
  await expect(items).toHaveAttribute('data-value', branch);
  await items.click();
  await expect(markedOption(e2e.window)).toContainText(branch);
});

Then('the import warns about the branch {string}, and lets me go on', async ({ e2e }, branch) => {
  const warning = visible(screen(e2e.window).getByTestId('question-warning'));
  await expect(warning).toHaveCount(1, { timeout: LOAD_TIMEOUT });
  await expect(warning).toContainText(branch);
  await expect(mainButton(e2e.window)).toBeEnabled();
});

Then('the import says once {string}, and lets me go on', async ({ e2e }, text) => {
  await expect(visible(screen(e2e.window).getByText(text))).toHaveCount(1);
  await expect(mainButton(e2e.window)).toBeEnabled();
});

Then("the import's Oracle answers the ready question {string} with {string}", async ({ e2e }, question, answer) => {
  const root = screen(e2e.window);
  await root.getByTestId('question-open').click();
  await root.getByTestId('question-ready').filter({ hasText: question }).click();
  await expect(visible(root.locator('[data-testid="question-balloon"][data-kind="answer"]')).last()).toContainText(answer, { timeout: LOAD_TIMEOUT });
});

Then("the import's Oracle answers my typed question {string} with {string}", async ({ e2e }, question, answer) => {
  const root = screen(e2e.window);
  await root.getByTestId('question-open').click();
  await root.getByTestId('question-ask-input').fill(question);
  await root.getByTestId('question-ask-send').click();
  await expect(visible(root.locator('[data-testid="question-balloon"][data-kind="answer"]')).last()).toContainText(answer, { timeout: LOAD_TIMEOUT });
});

Then("the import's answers are in the column from {int} to {int}, every card as tall as the others", async ({ e2e }, left, right) => {
  await expect(options(e2e.window).first()).toBeVisible({ timeout: READING_TIMEOUT });
  const boxes = await options(e2e.window).evaluateAll((els) => els.map((el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, height: b.height }; }));
  expect(boxes.length, 'more than one answer').toBeGreaterThan(1);
  for (const [i, box] of boxes.entries()) {
    for (const [side, want] of [['left', left], ['right', right], ['height', CARD_HEIGHT]]) {
      expect.soft(Math.abs(box[side] - want), `answer ${i + 1}: ${side} ${box[side]}, the design's ${want}`).toBeLessThanOrEqual(PIXEL);
    }
  }
});

// ---- the end ------------------------------------------------------------------------------------------------------------

// #720: no "All right?" review: no line to go over, no question, nothing left unanswered, only Activate
Then('the import ends with nothing left unanswered and only the Activate button, with no "All right?" review', async ({ e2e }) => {
  const root = screen(e2e.window);
  await expect(root).toHaveAttribute('data-screen', 'summary', { timeout: LOAD_TIMEOUT });
  await expect(root.getByTestId('import-activate')).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(root.getByTestId('import-activate')).toBeEnabled();
  await expect(root.getByTestId('import-summary-line'), 'no line to review').toHaveCount(0);
  await expect(visible(root.getByTestId('question-option')), 'no question at the end').toHaveCount(0);
  await expect(root.getByTestId('import-unanswered'), 'nothing left unanswered').toHaveCount(0);
  await expect(root).not.toContainText('All right?');
});

// "I try to activate": the import may refuse (#719: a missing tool), so it is not waited to close
// #627: once the project is active its page opens and the Oracle offers the probe over it; the step leaves it for later
// (Escape with the keyboard), so what follows finds the page free, or keeps it open when asked to. A new empty
// project has nothing to probe: no offer (e2e.emptyImport, "I create the empty project in the import").
When(/^I (try to )?activate the project in the import( with the keyboard only)?(, keeping the probe's offer open)?$/, async ({ e2e }, tryOnly, keyboard, keepOffer) => {
  const page = e2e.window;
  const activate = screen(page).getByTestId('import-activate');
  await expect(activate).toBeEnabled({ timeout: LOAD_TIMEOUT });
  if (keyboard) {
    await tabTo(page, () => document.activeElement?.getAttribute('data-testid') === 'import-activate', 'the Activate button');
    await page.keyboard.press('Enter');
  } else {
    await activate.click();
  }
  if (tryOnly) return;
  await expect(screen(page)).toBeHidden({ timeout: LOAD_TIMEOUT });
  await expect(projectPage(page), "the project's page opens").toBeVisible({ timeout: LOAD_TIMEOUT });
  const offer = visible(page.getByTestId('probe-offer'));
  if (e2e.emptyImport) {
    await expect(offer, 'an empty project is not offered the probe').toHaveCount(0);
    return;
  }
  await expect(offer, "the probe's offer").toBeVisible({ timeout: LOAD_TIMEOUT });
  if (keepOffer) return;
  if (keyboard) await page.keyboard.press('Escape');
  else await offer.getByTestId('probe-offer-later').click();
  await expect(offer).toHaveCount(0, { timeout: LOAD_TIMEOUT });
});

// ---- what was saved --------------------------------------------------------------------------------------------------------

// #865: ", never pushing after the merge": push_after_merge saved "no", or not saved (the workflows' default "no")
Then(/^the project "([^"]*)" is saved as "(local|remote|fork)", working on "([^"]*)" with "([^"]*)" in production, and the AI (merges by itself|waits for my yes)(, never pushing after the merge)?$/, async ({ e2e }, name, mode, work, production, merge, noPush) => {
  await expect.poll(async () => {
    const p = await savedProject(e2e.window, name);
    return p && {
      mode: p.runDefaults?.mode ?? null,
      work: p.runDefaults?.base_branch ?? null,
      production: p.productionBranch ?? null,
      merges: p.autoMerge?.enabled === true,
      ...(noPush ? { push: p.workflowInputs?.feature?.push_after_merge ?? 'no' } : {}),
    };
  }, { timeout: LOAD_TIMEOUT, message: `the settings of "${name}"` }).toEqual({ mode, work, production, merges: merge === 'merges by itself', ...(noPush ? { push: 'no' } : {}) });
});

Then('the project {string} is saved with its tests left to the pull request', async ({ e2e }, name) => {
  await expect.poll(async () => (await savedProject(e2e.window, name))?.runDefaults?.tests_where ?? null, { timeout: LOAD_TIMEOUT }).toBe('ci');
});

// #582: the test command the summary showed (found in the docs, not edited) is the one saved with the project
Then('the project {string} is saved with the test command {string}', async ({ e2e }, name, command) => {
  await expect.poll(async () => (await savedProject(e2e.window, name))?.runDefaults?.test_command ?? null, { timeout: LOAD_TIMEOUT }).toBe(command);
});
