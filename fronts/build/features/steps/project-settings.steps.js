// Steps of the project's settings (#741): since the old New / Edit project dialog is gone, a project card's
// Edit opens the project's page with its settings open (data-testid="project-settings",
// fronts/analyser/views/project/project-settings.js). features/472-install-scripts.feature and
// fronts/build/features/workflows-repository.feature turn the per-project flags on there.
// Opening Edit reuses projects.steps.js ("I choose Edit on the project {string} in the Projects screen").
// #267: the settings are no longer one collapsible form but a page of sections (#608: How it works, the first and
// the default; Workflows, Workflow parameters, Documents, General, Advanced) with one save bar
// (fronts/build/features/projects/projects.feature).
//
// What the settings expose (the renderer's contract for these steps):
// - data-testid="project-settings": the settings panel, inside data-testid="project-page";
// - each per-project flag is a role="checkbox" named by its label ("Install dependencies without running
//   their scripts", "Prefer the repository's workflows"), in one of the sections: a step opens the section
//   that holds it (features/support/project-page.js revealInProjectSettings);
// - data-testid="project-settings-save": Save, in the save bar; a toast "Saved the settings of <name>" confirms it.
// #267 (NEW):
// - data-testid="project-settings-menu": the sections' list, on the left of data-testid="project-settings-content"
//   (the open section); at a narrow width (the app's minimum window, 1100 wide) the same items are pills above it;
// - data-testid="project-settings-nav-<id>" (only these carry the prefix): a section's item, <id> one of
//   how (#608), workflows, params, documents, general, advanced (the same contract as the unit tests,
//   fronts/build/test/projects/project-settings-sections-267.test.js); it holds the label and a summary of what the
//   section has chosen; the open one has aria-current="page" (or aria-selected="true");
// - Workflows (#291: the Feature and Fix rows gave way to the "Workflow per issue type" table, see the #291
//   section at the end; the Release and CI rows stay below it): a row per kind,
//   data-testid="settings-workflow-row-<kind>" (release, ci; feature and fix before #291), its
//   choices tiles as in the new-project wizard's step 3 (role="button" with aria-pressed, or role="radio" with
//   aria-checked, named by the choice's label, e.g. "Remote PR · tests first"); the workflow parameters the picked
//   tile sets are shown under the row (their labels and values as text, e.g. "Mode" … "Remote (pull request)");
// - Workflow parameters: one role="tab" per kind (named "Feature", "Fix", "Release", "CI"); each parameter
//   (a workflow input marked `project: true`) is data-testid="workflow-param-<input key>", shown only when its
//   `show_if` holds; an enum's choices are tiles (as above, named by the option's label), another input a
//   control named by its label; data-testid="param-origin-<key>" says where the value comes from ("workflow",
//   "repository", "detected" or "this project"), and data-testid="param-reset-<key>" ("Reset to default")
//   shows only on a value this project changed;
// - data-testid="project-settings-savebar": shown only with unsaved changes, it lists them (each change names
//   the parameter or the setting, e.g. "Push after the merge") and holds Discard
//   (data-testid="project-settings-discard") and Save (project-settings-save); nothing is saved before Save.

const { expect } = require('@playwright/test');
const { Then, When } = require('../../../../features/steps/fixtures');
const { projectSettings, revealInProjectSettings } = require('../../../../features/support/project-page');
const { ISSUE_TYPES, typeList, expectWorkflow, pickWorkflow, expectBadge } = require('../../../../features/support/issue-types');

const LOAD_TIMEOUT = 30000;
const visible = (locator) => locator.filter({ visible: true });
const settings = (page) => projectSettings(page);
const setting = (page, label) => settings(page).getByRole('checkbox', { name: label, exact: true });
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const slug = (label) => String(label).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const SECTION_IDS = { 'how-it-works': 'how', 'workflow-parameters': 'params' };
const sectionId = (label) => SECTION_IDS[slug(label)] || slug(label);
const sectionItem = (page, label) => settings(page).getByTestId(`project-settings-nav-${sectionId(label)}`);
const sectionItems = (page) => settings(page).getByTestId(/^project-settings-nav-/);
const saveBar = (page) => visible(settings(page).getByTestId('project-settings-savebar'));
const workflowRow = (page, kind) => settings(page).getByTestId(`settings-workflow-row-${slug(kind)}`);
const param = (page, key) => settings(page).getByTestId(`workflow-param-${key}`);
const typeTable = (page) => settings(page).getByTestId('settings-type-table');
const typeSelect = (page, type) => settings(page).getByTestId(`settings-type-workflow-${type}`);
// a tile (or a radio) of a row or a parameter, named by its label (a tile may add a description after it, and a
// workflow tile splits "Title · text" into two spans, its tooltip (title) holding the whole label)
const choice = (scope, label) => {
  const name = new RegExp(`^\\s*${escapeRe(label)}`);
  return scope.getByRole('button', { name }).or(scope.getByRole('radio', { name }))
    .or(scope.getByTitle(label, { exact: true })).first();
};
const isPicked = (el) => el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-checked') === 'true';
const isOpen = (el) => ['page', 'true', 'step', 'location'].includes(el.getAttribute('aria-current') || '') || el.getAttribute('aria-selected') === 'true';
const rectOf = async (locator) => {
  const b = await locator.boundingBox();
  if (!b) throw new Error('not laid out');
  return b;
};

Then('the project settings show {string} turned {word}', async ({ e2e }, label, state) => {
  const box = setting(e2e.window, label);
  await revealInProjectSettings(e2e.window, box, LOAD_TIMEOUT);
  await expect(box, `the project setting "${label}"`).toBeVisible({ timeout: LOAD_TIMEOUT });
  if (state === 'on') await expect(box).toBeChecked();
  else if (state === 'off') await expect(box).not.toBeChecked();
  else throw new Error(`"turned ${state}": expected "on" or "off"`);
});

When('I turn on {string} in the project settings', async ({ e2e }, label) => {
  const box = setting(e2e.window, label);
  await revealInProjectSettings(e2e.window, box, LOAD_TIMEOUT);
  await box.check();
});

When('I save the project settings', async ({ e2e }) => {
  await settings(e2e.window).getByTestId('project-settings-save').click();
  await expect(e2e.window.getByText(/^Saved the settings of /).first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  e2e.projectSettingsPicks = null; // the picks are the saved values now
});

// ---- #267: the sections, the Workflows rows, the Workflow parameters and the save bar ----------------------

// in this order, each item holding its label and a summary (more text than the label); the list on the left
// of the open section, its items one under the other
Then('the project settings list the sections {string}, {string}, {string}, {string}, {string} and {string} on the left, each with a summary', async ({ e2e }, a, b, c, d, e, f) => {
  const page = e2e.window;
  const labels = [a, b, c, d, e, f];
  await expect(sectionItems(page)).toHaveCount(labels.length, { timeout: LOAD_TIMEOUT });
  const ids = await sectionItems(page).evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')));
  expect(ids, 'the sections, in this order').toEqual(labels.map((l) => `project-settings-nav-${sectionId(l)}`));
  for (const label of labels) {
    const item = sectionItem(page, label);
    await expect(item).toBeVisible();
    await expect(item).toContainText(label);
    const text = (await item.innerText()).replace(/\s+/g, ' ').trim();
    expect.soft(text.length, `the section "${label}" shows a summary next to its label ("${text}")`).toBeGreaterThan(label.length);
  }
  const nav = await rectOf(settings(page).getByTestId('project-settings-menu'));
  const content = await rectOf(settings(page).getByTestId('project-settings-content'));
  expect(nav.x + nav.width, 'the sections are listed on the left of the open section').toBeLessThanOrEqual(content.x + 1);
  const first = await rectOf(sectionItem(page, a));
  const second = await rectOf(sectionItem(page, b));
  expect(second.y, 'the sections are one under the other').toBeGreaterThanOrEqual(first.y + first.height - 1);
});

// a narrow window: the same items as pills in a row above the open section
Then("the project settings' sections are pills above the open section", async ({ e2e }) => {
  const page = e2e.window;
  await expect(sectionItems(page).first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  const nav = await rectOf(settings(page).getByTestId('project-settings-menu'));
  const content = await rectOf(settings(page).getByTestId('project-settings-content'));
  expect(nav.y + nav.height, 'the sections sit above the open section').toBeLessThanOrEqual(content.y + 1);
  const first = await rectOf(sectionItems(page).nth(0));
  const second = await rectOf(sectionItems(page).nth(1));
  expect(Math.abs(second.y - first.y), 'the first two sections are pills side by side').toBeLessThan(first.height / 2);
});

When('I open the {string} section of the project settings', async ({ e2e }, label) => {
  const item = sectionItem(e2e.window, label);
  await expect(item).toBeVisible({ timeout: LOAD_TIMEOUT });
  await item.click();
  await expect.poll(() => item.evaluate(isOpen), { message: `the section "${label}" is open`, timeout: LOAD_TIMEOUT }).toBe(true);
});

// #291: the Feature and Fix rows gave way to the table of the issue types; the Release and CI process stays below it
Then("the project settings' Workflows section has a row for {string} and {string}", async ({ e2e }, a, b) => {
  for (const kind of [a, b]) {
    const row = workflowRow(e2e.window, kind);
    await expect(row, `the Workflows row of "${kind}"`).toBeVisible({ timeout: LOAD_TIMEOUT });
    await expect(row).toContainText(kind);
  }
});

// remembers the tile picked before, which a Discard puts back ("the project settings have no unsaved changes").
// #291: a kind with no tiles row of its own that is an issue type ("revert") picks the workflow of that type's
// row in the "Workflow per issue type" table (its select, settings-type-workflow-<type>)
When('I pick {string} for the {string} workflow in the project settings', async ({ e2e }, label, kind) => {
  const row = workflowRow(e2e.window, kind);
  if (ISSUE_TYPES.includes(kind) && !(await row.count())) {
    const select = typeSelect(e2e.window, kind);
    await expect(select, `the workflow of the issue type "${kind}"`).toBeVisible({ timeout: LOAD_TIMEOUT });
    const before = await select.inputValue();
    const value = await pickWorkflow(select, label, LOAD_TIMEOUT);
    await expect(select).toHaveValue(value);
    e2e.projectSettingsPicks = { ...(e2e.projectSettingsPicks || {}), [kind]: { label, before, value, type: true } };
    return;
  }
  await expect(row).toBeVisible({ timeout: LOAD_TIMEOUT });
  const picked = row.locator('[aria-pressed="true"], [aria-checked="true"]');
  const before = (await picked.count())
    ? await picked.first().evaluate((el) => (el.getAttribute('title') || el.textContent || '').trim() || null)
    : null;
  const tile = choice(row, label);
  await tile.click();
  await expect.poll(() => tile.evaluate(isPicked), { message: `"${label}" is picked for "${kind}"` }).toBe(true);
  e2e.projectSettingsPicks = { ...(e2e.projectSettingsPicks || {}), [kind]: { label, before } };
});

// the workflow parameters the picked tile sets, shown under the row
Then('the {string} workflow row of the project settings shows {string} for {string}', async ({ e2e }, kind, value, label) => {
  const row = workflowRow(e2e.window, kind);
  await expect(row).toContainText(label, { timeout: LOAD_TIMEOUT });
  await expect(row).toContainText(value);
});

Then("the project settings' save bar lists the unsaved change {string}", async ({ e2e }, change) => {
  const bar = saveBar(e2e.window);
  await expect(bar, 'the save bar shows the unsaved changes').toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(bar).toContainText(change);
  await expect(bar.getByTestId('project-settings-discard')).toBeVisible();
  await expect(bar.getByTestId('project-settings-save')).toBeVisible();
});

// no save bar; a Workflows row picked in this scenario shows its earlier pick again (Discard put it back)
Then('the project settings have no unsaved changes', async ({ e2e }) => {
  const page = e2e.window;
  await expect(settings(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(saveBar(page)).toHaveCount(0, { timeout: LOAD_TIMEOUT });
  for (const [kind, { label, before, value, type }] of Object.entries(e2e.projectSettingsPicks || {})) {
    if (type) {
      // an issue type's select shows its earlier workflow again
      if (before !== value) await expect(typeSelect(page, kind), `the issue type "${kind}" shows its earlier workflow again`).toHaveValue(before, { timeout: LOAD_TIMEOUT });
      continue;
    }
    if (before === label) continue;
    const tile = choice(workflowRow(page, kind), label);
    await expect.poll(() => tile.evaluate(isPicked), { message: `"${label}" is no longer picked for "${kind}"` }).toBe(false);
    if (before) await expect.poll(() => choice(workflowRow(page, kind), before).evaluate(isPicked), { message: `"${before}" is picked again for "${kind}"` }).toBe(true);
  }
});

// #588: the project's two branches, in whichever section holds them (General's "Branch" group today; the step
// reveals it). The WORK branch (the runs' base, today's "Base branch": develop, staging, hml…) is the text field
// id="ps-base" (or data-testid="ps-base-branch" once it has one); the PRODUCTION branch (NEW: main, prod…, where
// a release ships) is data-testid="ps-production-branch", a text input, empty by default (empty: everything as
// with one branch). A change of either is an unsaved change the save bar names ("Production branch").
When('I set the work branch to {string} and the production branch to {string} in the project settings', async ({ e2e }, work, production) => {
  const page = e2e.window;
  const base = settings(page).getByTestId('ps-base-branch').or(settings(page).locator('#ps-base')).first();
  const prod = settings(page).getByTestId('ps-production-branch');
  await revealInProjectSettings(page, base, LOAD_TIMEOUT);
  await base.fill(work);
  await revealInProjectSettings(page, prod, LOAD_TIMEOUT);
  await expect(prod, 'the production branch field').toBeEditable({ timeout: LOAD_TIMEOUT });
  await prod.fill(production);
  await expect(base).toHaveValue(work);
  await expect(prod).toHaveValue(production);
});

When("I discard the project settings' changes", async ({ e2e }) => {
  await saveBar(e2e.window).getByTestId('project-settings-discard').click();
});

When("I open the {string} tab of the project's workflow parameters", async ({ e2e }, kind) => {
  const tab = settings(e2e.window).getByRole('tab', { name: kind, exact: true });
  await expect(tab).toBeVisible({ timeout: LOAD_TIMEOUT });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
});

// an enum's tile, else the option of its select
When("I pick {string} for the project's workflow parameter {string}", async ({ e2e }, option, key) => {
  const field = param(e2e.window, key);
  await expect(field).toBeVisible({ timeout: LOAD_TIMEOUT });
  const select = field.getByRole('combobox');
  if (await select.count()) await select.first().selectOption({ label: option });
  else await choice(field, option).click();
});

// the value shown (the picked tile, or the select's option) and where it comes from; "Reset to default" shows
// only on a value this project changed
Then("the project's workflow parameter {string} is {string}, from {string}", async ({ e2e }, key, value, origin) => {
  const page = e2e.window;
  const field = param(page, key);
  await expect(field, `the workflow parameter "${key}"`).toBeVisible({ timeout: LOAD_TIMEOUT });
  const select = field.getByRole('combobox');
  if (await select.count()) {
    await expect.poll(() => select.first().evaluate((el) => el.selectedOptions?.[0]?.textContent?.trim() || ''), { message: `"${key}" shows "${value}"` }).toBe(value);
  } else {
    await expect.poll(() => choice(field, value).evaluate(isPicked), { message: `"${key}" shows "${value}"` }).toBe(true);
  }
  // only the exception is shown (owner, 2026-12-03): the badge of a value at the workflow's default is drawn, hidden
  const from = settings(page).getByTestId(`param-origin-${key}`);
  if (origin.toLowerCase() === 'workflow') await expect(from, `"${key}" shows no origin badge at the workflow's default`).toBeHidden();
  else await expect(from).toBeVisible();
  await expect(from).toContainText(new RegExp(escapeRe(origin), 'i'));
  const reset = visible(settings(page).getByTestId(`param-reset-${key}`));
  if (origin.toLowerCase() === 'this project') await expect(reset, `"${key}" offers Reset to default`).toHaveCount(1);
  else await expect(reset, `"${key}" offers no Reset to default`).toHaveCount(0);
});

// its show_if does not hold (e.g. push_after_merge out of the Local mode)
Then("the project's workflow parameter {string} is not shown", async ({ e2e }, key) => {
  await expect(visible(param(e2e.window, key))).toHaveCount(0, { timeout: LOAD_TIMEOUT });
});

When("I reset the project's workflow parameter {string} to its default", async ({ e2e }, key) => {
  const reset = settings(e2e.window).getByTestId(`param-reset-${key}`);
  await expect(reset).toBeVisible({ timeout: LOAD_TIMEOUT });
  await reset.click();
});

// ---- #608: the "How it works" section, the choices the import asked --------------------------------------------
// - data-testid="project-settings-section-how": the section; a row per choice, data-testid="project-how-row", a button
//   with data-question="<the question's id in packages/shared/import-rules-data.js>", holding project-how-label,
//   project-how-value (the answer in force, by its option's label) and project-how-reason;
// - a row's click opens data-testid="project-how-card" in the section: the import's question card
//   (packages/ui-kit/question.js: question-option role="radio" named by its label, question-main); project-how-back
//   goes back to the rows, question-main keeps the marked answer in the draft;
// - data-testid="project-how-changed": what the unsaved answers move, one project-how-changed-item
//   (data-question="<id>") per question, shown before Save.
const howSection = (page) => settings(page).getByTestId('project-settings-section-how');
const howRow = (page, question) => howSection(page).locator(`[data-testid="project-how-row"][data-question="${question}"]`);
const howChanged = (page) => visible(howSection(page).getByTestId('project-how-changed-item'));

When('I answer {string} with {string} in How it works of the project settings', async ({ e2e }, question, label) => {
  const page = e2e.window;
  await expect(howRow(page, question), `the choice "${question}"`).toBeVisible({ timeout: LOAD_TIMEOUT });
  await howRow(page, question).click();
  const card = visible(howSection(page).getByTestId('project-how-card'));
  const option = card.getByRole('radio', { name: label, exact: true });
  await expect(option, `the answer "${label}" of "${question}"`).toBeVisible({ timeout: LOAD_TIMEOUT });
  await option.click();
  await expect(option).toHaveAttribute('aria-checked', 'true');
  await card.getByTestId('question-main').click();
  // the rows again, whether answering went back to them by itself or left the card open
  const back = visible(howSection(page).getByTestId('project-how-back'));
  await expect(async () => {
    if (await back.count()) await back.click({ timeout: 1000 });
    await expect(howRow(page, question)).toBeVisible({ timeout: 1000 });
  }, 'the choices are listed again once answered').toPass({ timeout: LOAD_TIMEOUT });
});

// the answer in force on its row, and the question it moves too, or "nothing": no consequence listed
Then('How it works of the project settings shows {string} answered {string}, also changing {string}', async ({ e2e }, question, label, moved) => {
  const page = e2e.window;
  await expect(howRow(page, question).getByTestId('project-how-value'), `the answer to "${question}"`).toContainText(label, { timeout: LOAD_TIMEOUT });
  if (moved === 'nothing') {
    await expect(howChanged(page), 'no consequence listed').toHaveCount(0, { timeout: LOAD_TIMEOUT });
    return;
  }
  const item = howChanged(page).and(page.locator(`[data-question="${moved}"]`));
  await expect(item, `"${moved}" is listed as changing too`).toHaveCount(1, { timeout: LOAD_TIMEOUT });
  await expect(item).toHaveText(/\S/);
});

// ---- #290: the Documents section's "Commit and push automatically" -----------------------------------------
// - data-testid="project-docs": where the documents live (#259, a native select: "This repository" or another
//   project, named by its name);
// - data-testid="docs-push-switch" (NEW): "Commit and push automatically", a role="checkbox" named by its label
//   (as the other flags: "the project settings show … turned …", "I turn on … in the project settings"), #799 on
//   by default for a repository with a remote, shown only while the documents live in another project's repository
//   (as soon as it is picked, before Save); turned off, saved as the project's docs.push false;
// - data-testid="docs-push-warning" (NEW): one line next to it, shown only when that repository is public.

When("I keep the project's documents in the repository of {string}", async ({ e2e }, name) => {
  const where = settings(e2e.window).getByTestId('project-docs');
  await revealInProjectSettings(e2e.window, where, LOAD_TIMEOUT);
  await where.selectOption({ label: name });
});

// a setting the open section does not show: a switch named by its label, or (#422) any control labelled so
// ("Merge method", "Minimum review score")
Then('the project settings do not offer {string}', async ({ e2e }, label) => {
  await expect(settings(e2e.window).getByTestId('project-settings-content')).toBeVisible({ timeout: LOAD_TIMEOUT });
  const control = setting(e2e.window, label).or(settings(e2e.window).getByLabel(label, { exact: true }));
  await expect(visible(control), `the project settings offer no "${label}"`).toHaveCount(0);
});

Then("the project settings warn that the documents' repository is public", async ({ e2e }) => {
  const warning = settings(e2e.window).getByTestId('docs-push-warning');
  await expect(warning, 'the warning that the documents repository is public').toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(warning).toContainText(/public/i);
});

// ---- #291: the Workflows section's "Workflow per issue type" table ------------------------------------------
// (spec R14, mockup settings-workflows-by-type.png of craftorio-docs intents/2026-12-05-workflows-by-intent)
// - data-testid="settings-type-table": the table, in the Workflows section, above the Release and CI rows;
// - data-testid="settings-type-row-<type>": a row per issue type (feat, fix, perf, refactor, style, test, docs,
//   build, ci, chore, revert, in this order); a row the filter hides is not shown (hidden or not rendered);
// - in a row: settings-type-workflow-<type> (a native select of the workflows, the option's value the workflow's
//   file name), settings-type-badge-<type> (data-badge="default|adjusted|repository|soon", "soon" read "coming
//   soon · uses feature"), settings-type-mode-<type> (Local merge / Remote PR, or one line where the workflow has
//   no modes), settings-type-proof-<type> (what the workflow proves), settings-type-manifest-note-<type> (only
//   when the repository's manifest sets the type's workflow);
// - settings-type-filter-all | -adjusted | -missing: the filters All / Adjusted / Not installed yet (the picked
//   one aria-pressed="true" or aria-selected="true");
// - settings-type-restore: "Restore defaults", an unsaved change like a pick (the save bar's Save keeps it).
// A pick is an unsaved change like the others ("I pick {string} for the {string} workflow in the project settings").
const TYPE_FILTERS = { all: 'all', adjusted: 'adjusted', 'not installed yet': 'missing' };

// exactly these rows are shown, in this order (all 11 with the filter All)
Then('the project settings list a workflow for the issue types {string}', async ({ e2e }, list) => {
  const page = e2e.window;
  const types = typeList(list);
  await expect(typeTable(page), 'the "Workflow per issue type" table').toBeVisible({ timeout: LOAD_TIMEOUT });
  const rows = visible(typeTable(page).getByTestId(/^settings-type-row-/));
  await expect(rows).toHaveCount(types.length, { timeout: LOAD_TIMEOUT });
  const ids = await rows.evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')));
  expect(ids, 'the issue types listed, in this order').toEqual(types.map((t) => `settings-type-row-${t}`));
  for (const t of types) await expect(typeSelect(page, t), `the workflow of the issue type "${t}"`).toBeVisible();
});

Then('the issue type {string} shows the workflow {string} badged {string}, with its mode and what it proves', async ({ e2e }, type, name, words) => {
  const page = e2e.window;
  const row = settings(page).getByTestId(`settings-type-row-${type}`);
  await expect(row, `the row of the issue type "${type}"`).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expectWorkflow(typeSelect(page, type), name, `the issue type "${type}" shows the workflow "${name}"`, LOAD_TIMEOUT);
  await expectBadge(row.getByTestId(`settings-type-badge-${type}`), words, `the badge of the issue type "${type}"`, LOAD_TIMEOUT, type);
  await expect(row.getByTestId(`settings-type-mode-${type}`), `the mode of the issue type "${type}"`).toHaveText(/\S/);
  await expect(row.getByTestId(`settings-type-proof-${type}`), `what the workflow of "${type}" proves`).toHaveText(/\S/);
});

// #433: the Mode column's tiles (feat's four, fix's two, perf's and refactor's Local merge / Remote PR) laid out in
// the window as it is: in every shown row, no tile overlaps another, each tile's icon and words stay inside its box
// (a word wider than its tile spills out of it: "Remote" over the next tile), and the tiles stay inside their cell
// (never over "What proves it"). A tile is a button with aria-pressed in settings-type-mode-<type>.
Then('the mode tiles of the issue types neither overlap nor spill out of their cells', async ({ e2e }) => {
  const page = e2e.window;
  await expect(typeTable(page), 'the "Workflow per issue type" table').toBeVisible({ timeout: LOAD_TIMEOUT });
  const cells = visible(typeTable(page).getByTestId(/^settings-type-mode-(?!tile)/));
  await expect(cells.first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  const problems = await cells.evaluateAll((els) => {
    const out = [];
    const inside = (a, b) => a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
    const overlap = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    const textRect = (el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect(); };
    for (const cell of els) {
      const type = cell.getAttribute('data-testid').replace('settings-type-mode-', '');
      const box = cell.getBoundingClientRect();
      const tiles = [...cell.querySelectorAll('button[aria-pressed]')].filter((t) => t.getBoundingClientRect().width > 0);
      const name = (t) => `${type} "${t.getAttribute('title') || t.textContent.replace(/\s+/g, ' ').trim()}"`;
      tiles.forEach((t, i) => {
        const r = t.getBoundingClientRect();
        if (r.right > box.right + 1) out.push(`${name(t)} goes ${Math.round(r.right - box.right)}px past its cell`);
        for (const part of t.children) {
          const p = part.children.length ? part.getBoundingClientRect() : textRect(part);
          if (p.width && !inside(p, r)) out.push(`${name(t)}: "${part.textContent.trim() || part.className}" spills out of the tile`);
        }
        tiles.slice(i + 1).filter((o) => overlap(r, o.getBoundingClientRect())).forEach((o) => out.push(`${name(t)} overlaps ${name(o)}`));
      });
    }
    return out;
  });
  expect(problems, 'the mode tiles of the issue types, laid out').toEqual([]);
});

// the buttons above the table: a filter ("All", "Adjusted", "Not installed yet", then on) or "Restore defaults"
// (one definition for both: the build/projects suite's step budget, #291 review)
When('I choose {string} above the issue types in the project settings', async ({ e2e }, label) => {
  const key = String(label).trim().toLowerCase();
  if (key === 'restore defaults') {
    const restore = settings(e2e.window).getByTestId('settings-type-restore');
    await expect(restore).toBeVisible({ timeout: LOAD_TIMEOUT });
    await restore.click();
    return;
  }
  const id = TYPE_FILTERS[key];
  if (!id) throw new Error(`"${label}": expected "All", "Adjusted", "Not installed yet" or "Restore defaults"`);
  const filter = settings(e2e.window).getByTestId(`settings-type-filter-${id}`);
  await expect(filter).toBeVisible({ timeout: LOAD_TIMEOUT });
  await filter.click();
  await expect.poll(() => filter.evaluate((el) => el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-selected') === 'true'), { message: `the filter "${label}" is on` }).toBe(true);
});

// ---- #422: auto-merge, per project (the settings save it in the project's record, `autoMerge: { enabled, method,
// require_review_score }`; a repository's .craftorio/project.yaml `auto_merge` is the starting value when none is saved)
// What the settings expose (NEW, the developer adds them), in whichever section holds them (the steps reveal it):
// - data-testid="project-auto-merge-toggle": "Auto-merge", a role="checkbox" named by its label (as the other flags:
//   "the project settings show … turned …", "I turn on … in the project settings"), off by default;
// - data-testid="project-auto-merge-method": "Merge method", labelled so (aria-label or <label>), shown only while
//   Auto-merge is on: a native select whose options are "Squash", "Merge", "Rebase" (squash|merge|rebase), or
//   tiles / radios named by those labels (the picked one aria-pressed or aria-checked "true"); "Squash" by default;
// - data-testid="project-auto-merge-score": "Minimum review score", labelled so, a number input shown only while
//   Auto-merge is on, empty by default (no minimum: require_review_score left out).
// Both are hidden while Auto-merge is off: "the project settings do not offer "Merge method"" checks it.
const autoMergeMethod = (page) => settings(page).getByTestId('project-auto-merge-method');
const autoMergeScore = (page) => settings(page).getByTestId('project-auto-merge-score');
const methodSelect = async (method) => {
  const own = await method.evaluate((el) => el.tagName === 'SELECT');
  if (own) return method;
  const inner = method.locator('select');
  return (await inner.count()) ? inner.first() : null;
};

// the methods offered in this order, the one picked, and the minimum review score ("none": the field is empty)
Then('the project settings offer the auto-merge methods {string}, {string} and {string}, with {string} picked, and the minimum review score {string}', async ({ e2e }, a, b, c, picked, score) => {
  const page = e2e.window;
  const method = autoMergeMethod(page);
  await revealInProjectSettings(page, method, LOAD_TIMEOUT);
  await expect(method, 'the auto-merge method').toBeVisible({ timeout: LOAD_TIMEOUT });
  const labels = [a, b, c];
  const select = await methodSelect(method);
  if (select) {
    const options = await select.evaluate((el) => [...el.options].map((o) => o.textContent.trim()));
    expect(options, 'the auto-merge methods, in this order').toEqual(labels);
    await expect.poll(() => select.evaluate((el) => el.selectedOptions?.[0]?.textContent?.trim() || ''), { message: `the auto-merge method "${picked}" is picked` }).toBe(picked);
  } else {
    for (const label of labels) await expect(choice(method, label), `the auto-merge method "${label}"`).toBeVisible();
    for (const label of labels) {
      await expect.poll(() => choice(method, label).evaluate(isPicked), { message: `the auto-merge method "${label}" is ${label === picked ? '' : 'not '}picked` }).toBe(label === picked);
    }
  }
  const field = autoMergeScore(page);
  await expect(field, 'the minimum review score').toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(field).toHaveValue(String(score).toLowerCase() === 'none' ? '' : String(score));
});

When('I pick the auto-merge method {string} and the minimum review score {int} in the project settings', async ({ e2e }, label, score) => {
  const page = e2e.window;
  const method = autoMergeMethod(page);
  await revealInProjectSettings(page, method, LOAD_TIMEOUT);
  const select = await methodSelect(method);
  if (select) await select.selectOption({ label });
  else await choice(method, label).click();
  await autoMergeScore(page).fill(String(score));
});
