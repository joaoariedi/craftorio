// Steps of #730: the City has no Facts | City switch; the Quality screen of a project's page (#730's Health, the
// "Health" of these steps' names) shows the Oracle's latest report and its findings, each filed from there,
// and the git facts folded below them.
// Scenarios: fronts/build/features/projects.feature and fronts/analyser/features/city-and-quality/quality/health.feature (@issue-730).
// Opening the project, its screens from the sidebar (#985: "I open the {string} project tab", "the project tab {string} is selected") and
// the seeded git project with its report and synced backlog are projects.steps.js's and architecture.steps.js's.
// Locators are roles and data-testid only (skills/ui-conventions).
//
// What the screens expose (the renderer's contract for these steps, fronts/analyser/views/project/; the same
// test ids as the unit acceptance tests fronts/analyser/test/city-and-quality/project-health-730.test.js and fronts/build/test/projects/project-tabs-730):
// - #project-panel-city: the Code screen's City (the project city of #373), with no "architecture-mode-facts" /
//   "architecture-mode-city" switch;
// - #project-panel-health: inside the Quality screen. It holds, top to bottom: data-testid="architecture-report" (the Oracle's latest
//   report: "architecture-report-summary", and one "architecture-verdict" per area, its name and its verdict),
//   then one data-testid="architecture-finding" per finding (its title). A finding not filed yet has two
//   buttons: data-testid="architecture-create-issue" ("Create issue": files a `refactor` issue on GitHub /
//   GitLab) and "architecture-create-issue-prioritize" ("Create issue and prioritize": the same, then a
//   planned roadmap item). Once filed, both buttons are gone and data-testid="architecture-finding-issue"
//   (a link, "#<number>"; "architecture-finding-stage" the roadmap stage when prioritized) takes their place.
//   "Create issues" (data-testid="architecture-create-issues") files the findings shown. Below them,
//   data-testid="architecture-git-numbers" (a <details>, folded) holds data-testid="architecture-facts" (the
//   git facts: the hotspot table with each file's path).
// In simulation the issue is filed into the synced backlog (<workspace>/backlog/<project id>.json) with the
// next free number, its labels kept (packages/engine/domains/discovery/discovery-commit.js simulatedExec).

// - #257, a finding's files: data-testid="architecture-finding-target" is the finding's header file (its file name,
//   the folder shortened from the left, title = the full path, "+<n>" for the other files beside it, clickable);
//   one data-testid="architecture-finding-file" per file of an expanded finding, its text "<path>:<lines>",
//   clickable. Both open the shared read-only file view data-testid="file-view" (role="dialog"): "file-view-path",
//   one "file-view-line" per line (data-line="<n>", the finding's lines with the attribute data-marked, the first
//   one scrolled into view), "file-view-title" / "file-view-kind" / "file-view-severity" (the finding's),
//   "file-view-changed" when the file changed since the analysis's commit, "file-view-missing" when the file is
//   gone, "file-view-close". No textarea and no contenteditable inside.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { expect } = require('@playwright/test');
const { Given, When, Then } = require('../../../../features/steps/fixtures');

const root = path.join(__dirname, '..', '..', '..', '..');
const LOAD_TIMEOUT = 30000;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const visible = (locator) => locator.filter({ visible: true });
const projectPage = (page) => visible(page.getByTestId('project-page')).first();
const health = (page) => visible(projectPage(page).locator('#project-panel-health')).first();
const healthFinding = (page, title) => health(page).getByTestId('architecture-finding').filter({ hasText: title }).first();
const ISSUE_LINK = 'architecture-finding-issue';
const BUTTONS = { 'Create issue': 'architecture-create-issue', 'Create issue and prioritize': 'architecture-create-issue-prioritize' };
const buttonId = (label) => {
  const id = BUTTONS[label];
  if (!id) throw new Error(`unknown finding button "${label}": one of ${Object.keys(BUTTONS).join(', ')}`);
  return id;
};

// ---- the City ---------------------------------------------------------------------------------------------

Then('the City tab has no Facts and City switch', async ({ e2e }) => {
  const city = visible(projectPage(e2e.window).locator('#project-panel-city')).first();
  await expect(city).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(projectPage(e2e.window).getByTestId('architecture-mode-facts')).toHaveCount(0);
  await expect(projectPage(e2e.window).getByTestId('architecture-mode-city')).toHaveCount(0);
});

// ---- the Health tab --------------------------------------------------------------------------------------

// the project screen's tabs: the report leads, the git facts are folded below it under "Git numbers"
Then("the Health tab shows the Oracle's report above the git facts of {string} and {string}, folded until opened", async ({ e2e }, a, b) => {
  const page = e2e.window;
  const git = health(page).getByTestId('architecture-git-numbers');
  const facts = health(page).getByTestId('architecture-facts');
  const report = health(page).getByTestId('architecture-report');
  await expect(report).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(git).toBeVisible();
  await expect(facts).toBeHidden();
  await git.locator(':scope > summary').click();
  await expect(facts).toBeVisible({ timeout: LOAD_TIMEOUT });
  for (const file of [a, b]) await expect(facts, `the facts' "${file}"`).toContainText(file, { timeout: LOAD_TIMEOUT });
  const factsBox = await facts.boundingBox();
  const reportBox = await report.boundingBox();
  expect(reportBox.y, 'the report comes above the git facts').toBeLessThan(factsBox.y);
});

Then('the Health tab shows the report summary {string} with a verdict for the areas {string} and {string}', async ({ e2e }, summary, a, b) => {
  const report = health(e2e.window).getByTestId('architecture-report');
  await expect(report.getByTestId('architecture-report-summary')).toContainText(summary, { timeout: LOAD_TIMEOUT });
  for (const area of [a, b]) {
    const row = report.getByTestId('architecture-verdict').filter({ hasText: new RegExp(`(^|\\s)${escapeRe(area)}(\\s|:|$)`) }).first();
    await expect(row, `the area "${area}"`).toBeVisible();
    // the area's name and a verdict after it
    await expect(row).toHaveText(new RegExp(`${escapeRe(area)}\\W*\\S.*\\S`));
  }
});

Then('the Health finding {string} offers {string} and {string}', async ({ e2e }, title, a, b) => {
  const row = healthFinding(e2e.window, title);
  await expect(row).toBeVisible({ timeout: LOAD_TIMEOUT });
  for (const label of [a, b]) {
    const button = row.getByTestId(buttonId(label));
    await expect(button, `the finding's "${label}"`).toHaveRole('button');
    await expect(button).toHaveAccessibleName(new RegExp(`^\\s*${escapeRe(label)}\\s*$`, 'i'));
    await expect(button).toBeEnabled();
  }
  await expect(row.getByTestId(ISSUE_LINK)).toHaveCount(0);
});

When('I click {string} on the Health finding {string}', async ({ e2e }, label, title) => {
  const button = healthFinding(e2e.window, title).getByTestId(buttonId(label));
  await expect(button).toBeVisible({ timeout: LOAD_TIMEOUT });
  await button.click();
});

// the synced backlog's issue filed for the finding: its title holds the finding's title
function filedIssue(e2e, name, title) {
  const projects = require(path.join(root, 'packages', 'engine', 'domains', 'project', 'projects'));
  const backlog = require(path.join(root, 'packages', 'engine', 'domains', 'backlog', 'backlog'));
  const ws = path.join(e2e.scratch, 'workspace');
  const project = projects.listProjects(path.join(ws, 'projects')).find((p) => p.name === name);
  if (!project) throw new Error(`no project "${name}" in the scratch workspace`);
  const data = backlog.readBacklog(path.join(ws, 'backlog'), project.id);
  const issue = (data?.issues || []).find((i) => String(i.title || '').includes(title));
  return { project, issue };
}

Then('the Health finding {string} shows the link to its issue instead of its buttons', async ({ e2e }, title) => {
  const row = healthFinding(e2e.window, title);
  const link = row.getByTestId(ISSUE_LINK);
  await expect(link).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(link).toHaveRole('link');
  await expect(link).toContainText(/#\d+/);
  for (const id of Object.values(BUTTONS)) await expect(row.getByTestId(id), `no "${id}" once filed`).toHaveCount(0);
});

Then('the synced backlog of {string} has the open issue of {string} labelled {string}', async ({ e2e }, name, title, label) => {
  await expect.poll(() => filedIssue(e2e, name, title).issue?.state || null, { timeout: LOAD_TIMEOUT, message: `an issue for "${title}"` }).toBe('open');
  const { issue } = filedIssue(e2e, name, title);
  expect((issue.labels || []).map((l) => (typeof l === 'string' ? l : l.name)), `the labels of #${issue.number}`).toContain(label);
  const link = healthFinding(e2e.window, title).getByTestId(ISSUE_LINK);
  await expect(link, 'the finding links this issue').toContainText(`#${issue.number}`);
});

// ---- a finding's files and the file view (#257) ----------------------------------------------------------

const fileView = (page) => visible(page.getByTestId('file-view')).first();
const viewLine = (view, n) => view.locator(`[data-testid="file-view-line"][data-line="${n}"]`);

// a commit on the seeded repository (architecture.steps.js seedRepo: scratch/repos/<name>, git with a fixed
// identity and no machine config) that appends a line to the file: it differs from the report's commit while
// the finding's lines (at the top of the file) stay as they were
Given('the file {string} of the project {string} changed since the analysis', async ({ e2e }, file, name) => {
  const folder = path.join(e2e.scratch, 'repos', name);
  const target = path.join(folder, file);
  if (!fs.existsSync(target)) throw new Error(`no "${file}" in the seeded project "${name}"`);
  fs.appendFileSync(target, '# changed after the analysis\n');
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(folder, '..', 'empty.gitconfig') };
  const git = (args) => execFileSync('git', ['-c', 'user.name=E2E', '-c', 'user.email=e2e@example.com', '-c', 'core.autocrlf=false', ...args], { cwd: folder, env, encoding: 'utf8' });
  git(['add', '-A']);
  git(['commit', '-q', '-m', `Change ${file} after the analysis`]);
});

Then('the finding {string} shows its file as {string}, its full path {string} as a tooltip, and {string} for the other files', async ({ e2e }, title, name, full, more) => {
  const row = healthFinding(e2e.window, title);
  await expect(row).toBeVisible({ timeout: LOAD_TIMEOUT });
  const target = row.getByTestId('architecture-finding-target');
  await expect(target).toBeVisible();
  await expect(target).toContainText(name);
  await expect(target).toHaveAttribute('title', full);
  await expect(row, `the finding's "${more}" beside its file`).toContainText(more);
});

When('I open {string} of the finding {string}', async ({ e2e }, entry, title) => {
  const file = healthFinding(e2e.window, title).getByTestId('architecture-finding-file').filter({ hasText: new RegExp(`^\\s*${escapeRe(entry)}\\s*$`) }).first();
  await expect(file).toBeVisible({ timeout: LOAD_TIMEOUT });
  await file.click();
});

Then('the file view shows {string} read-only, with lines {int} to {int} marked', async ({ e2e }, file, from, to) => {
  const view = fileView(e2e.window);
  await expect(view).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(view).toHaveRole('dialog');
  await expect(view.getByTestId('file-view-path')).toContainText(file);
  for (let n = from; n <= to; n += 1) await expect(viewLine(view, n), `line ${n} is marked`).toHaveAttribute('data-marked');
  // the line after the range, when the file has it, is not
  const after = viewLine(view, to + 1);
  if (await after.count()) await expect(after, `line ${to + 1} is not marked`).not.toHaveAttribute('data-marked');
  if (from > 1) await expect(viewLine(view, from - 1), `line ${from - 1} is not marked`).not.toHaveAttribute('data-marked');
  await expect(viewLine(view, from), 'the view is scrolled to the range').toBeInViewport();
  await expect(view.locator('textarea, [contenteditable]:not([contenteditable="false"])'), 'the file view is read-only').toHaveCount(0);
});

Then("the file view shows the finding's title {string}, kind {string} and severity {string}", async ({ e2e }, title, kind, severity) => {
  const view = fileView(e2e.window);
  await expect(view).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(view.getByTestId('file-view-title')).toContainText(title);
  // the kind as written in the report ("duplicated-rule") or spelled out ("duplicated rule")
  await expect(view.getByTestId('file-view-kind')).toContainText(new RegExp(escapeRe(kind).replace(/-/g, '[-\\s]'), 'i'));
  await expect(view.getByTestId('file-view-severity')).toContainText(new RegExp(escapeRe(severity), 'i'));
});

Then(/^the file view (says|does not say) the file changed since the analysis$/, async ({ e2e }, verb) => {
  const view = fileView(e2e.window);
  await expect(view).toBeVisible({ timeout: LOAD_TIMEOUT });
  const note = view.getByTestId('file-view-changed');
  if (verb === 'says') await expect(note).toContainText(/changed since the analysis/i);
  else await expect(note).toHaveCount(0);
});

When('I close the file view', async ({ e2e }) => {
  const view = fileView(e2e.window);
  await expect(view).toBeVisible({ timeout: LOAD_TIMEOUT });
  await view.getByTestId('file-view-close').click();
  await expect(e2e.window.getByTestId('file-view').filter({ visible: true })).toHaveCount(0);
});

Then('the roadmap of {string} does not plan the issue of {string}', async ({ e2e }, name, title) => {
  const roadmaps = require(path.join(root, 'packages', 'engine', 'domains', 'roadmap', 'roadmap'));
  const { project, issue } = filedIssue(e2e, name, title);
  expect(issue, `an issue for "${title}"`).toBeTruthy();
  const roadmap = roadmaps.readRoadmap(path.join(e2e.scratch, 'workspace', 'backlog'), project.id);
  const planned = [...roadmaps.issueStages(roadmap).keys()].map(Number);
  expect(planned, `#${issue.number} is not on the roadmap`).not.toContain(Number(issue.number));
});
