// Steps of fronts/build/features/workflows-repository.feature (#485): the workflows a repository declares in
// .multiagent/project.yaml (bundled ones by name, its own copies by file workflows/<x>.yaml under
// .multiagent/workflows/), listed on the Workflows screen's Definitions tab in their category sections.
// Opening the screen reuses app.steps.js ("I open {string} in the sidebar").
//
// data-testids (skills/ui-conventions):
//   workflow-category              a category section, data-category="solo|team|intake|release";
//                                  its heading (role heading) is the category's name
//   workflow-category-explanation  the section's one-line explanation
//   workflow-card                  a workspace workflow's card (the existing <article class="wf-card">), data-file
//   repository-workflow            a repository workflow's card (same markup), heading = its name
//   workflow-origin-badge          the card's origin badge, "repository @ <short sha>" for a repository's
//   workflow-acceptance            the card's acceptance state: "Not accepted" / "Accepted ..."
//   workflow-accept                the card's Accept button (a repository workflow not accepted yet)
//   workflows-manifest-error       the screen's report of a malformed repository manifest (role alert or status)
//   nav-workflows-acceptance       #794: the menu's orange indicator on Automation's "Workflows" entry (#622): text = the
//                                  count of the current project's repository workflows waiting for acceptance,
//                                  title names them; hidden with none
//   workflows-tab-acceptance       the same on the Workflows screen's Definitions tab
//   workflows-awaiting-acceptance  the block at the top of the Definitions page holding the waiting cards; a
//                                  repository-workflow card in it has the class awaiting-acceptance, and once
//                                  accepted the card sits in its category section
//   workflow-acceptance-reason     inside a waiting card, the line saying why: the commit's short sha and "changed"
// An indicator's count joins the accessible name of its button ("Definitions 1"), which entryName of
// app.steps.js allows: no aria-label on an indicator, it would change that name.
//
// The repository is the demo project's folder made a git repository (fixed identity, no machine
// config) with one commit holding the manifest, after the app opened; the app reloads to read it.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { expect } = require('@playwright/test');
const { Given, When, Then } = require('../../../../features/steps/fixtures');
const { showScreen } = require('../../../../features/support/area-menu');

const root = path.join(__dirname, '..', '..', '..', '..');
const LOAD_TIMEOUT = 30000;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const visible = (locator) => locator.filter({ visible: true });

const section = (page, name) => visible(page.getByTestId('workflow-category'))
  .filter({ has: page.getByRole('heading', { name: new RegExp(`^\\s*${escapeRe(name)}\\b`, 'i') }) }).first();
// the card's heading is the workflow's name, then maybe its version ("issue-tracker v0.2.0")
const nameRe = (name) => new RegExp(`^\\s*${escapeRe(name)}(\\s|$)`);
// a workspace workflow's card is workflow-card, a repository workflow's card is repository-workflow
const cardsOf = (scope) => scope.locator('[data-testid="workflow-card"], [data-testid="repository-workflow"]');
const card = (page, name) => visible(cardsOf(page))
  .filter({ has: page.getByRole('heading', { name: nameRe(name) }) }).first();

// git in the project's folder with a fixed identity, never the machine's config
function git(e2e, cwd, args) {
  const config = path.join(e2e.scratch, 'empty.gitconfig');
  if (!fs.existsSync(config)) fs.writeFileSync(config, '');
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: config, GIT_AUTHOR_DATE: '2026-10-01T10:00:00Z', GIT_COMMITTER_DATE: '2026-10-01T10:00:00Z' };
  return execFileSync('git', ['-c', 'user.name=E2E', '-c', 'user.email=e2e@example.com', '-c', 'core.autocrlf=false', ...args], { cwd, env, encoding: 'utf8' }).trim();
}

// Writes the files under the project's folder, commits them on main, keeps the head's sha, reloads the app
async function commitToProject(e2e, files) {
  const folder = e2e.project && e2e.project.folder;
  if (!folder) throw new Error('the demo project has no folder');
  fs.mkdirSync(folder, { recursive: true });
  if (!fs.existsSync(path.join(folder, '.git'))) git(e2e, folder, ['init', '-q', '-b', 'main']);
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, rel)), { recursive: true });
    fs.writeFileSync(path.join(folder, rel), content);
  }
  git(e2e, folder, ['add', '-A']);
  git(e2e, folder, ['commit', '-q', '-m', 'Declare the repository workflows']);
  e2e.repoHead = git(e2e, folder, ['rev-parse', 'HEAD']);
  await e2e.window.reload();
  await e2e.window.waitForLoadState('domcontentloaded');
}

// The repository's own copy of the bundled issue workflow under another name and category, declared by file
Given('the project\'s repository declares its own workflow {string} in the {string} category', async ({ e2e }, name, category) => {
  const yaml = fs.readFileSync(path.join(root, 'workflows', 'issue.yaml'), 'utf8')
    .replace(/^(\s*name:\s*)issue\s*$/m, `$1${name}`)
    .replace(/^(\s*category:\s*)\S+\s*$/m, `$1${category.toLowerCase()}`);
  await commitToProject(e2e, {
    '.multiagent/project.yaml': `version: 1\nworkflows:\n  - name: ${name}\n    file: workflows/${name}.yaml\n    category: ${category.toLowerCase()}\n`,
    [`.multiagent/workflows/${name}.yaml`]: yaml,
  });
});

Given('the project\'s repository has a malformed workflows manifest', async ({ e2e }) => {
  await commitToProject(e2e, { '.multiagent/project.yaml': 'workflows: [software-development\n  - : : not yaml\n' });
});

// only an accepted workflow is in its section: one waiting for acceptance sits on top of the page (#794)
Then('the workflow {string} is listed in the {string} section with a repository badge at the repository\'s latest commit', async ({ e2e }, name, category) => {
  const short = e2e.repoHead.slice(0, 7);
  const inSection = section(e2e.window, category).getByTestId('repository-workflow')
    .filter({ has: e2e.window.getByRole('heading', { name: nameRe(name) }) });
  await expect(inSection.first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(inSection.first().getByTestId('workflow-origin-badge')).toHaveText(new RegExp(`repository\\s*@\\s*${short}`, 'i'));
});

Then('the workflow {string} is not accepted', async ({ e2e }, name) => {
  const c = card(e2e.window, name);
  await expect(c.getByTestId('workflow-acceptance')).toHaveText(/not accepted/i, { timeout: LOAD_TIMEOUT });
  await expect(c.getByTestId('workflow-accept')).toBeEnabled();
});

When('I accept the workflow {string}', async ({ e2e }, name) => {
  await card(e2e.window, name).getByTestId('workflow-accept').click();
});

Then('the workflow {string} is accepted', async ({ e2e }, name) => {
  const c = card(e2e.window, name);
  await expect(c.getByTestId('workflow-acceptance')).toHaveText(/^(?!.*not accepted).*accepted/i, { timeout: LOAD_TIMEOUT });
  await expect(c.getByTestId('workflow-accept')).toHaveCount(0);
});

Then('the Workflows screen reports that the repository\'s manifest is malformed', async ({ e2e }) => {
  const error = visible(e2e.window.getByTestId('workflows-manifest-error')).first();
  await expect(error).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(error).toContainText(/project\.yaml/i);
});

// #289: a workflow an issue type runs (feature, fix…) may be listed by its type's card in Code & Build
Then('the workflow {string} is listed on the Workflows screen', async ({ e2e }, name) => {
  const page = e2e.window;
  const listed = visible(page.locator('[data-testid="workflow-card"], [data-testid="repository-workflow"], [data-testid="workflow-type-card"]'))
    .filter({ has: page.getByRole('heading', { name: new RegExp(`^\\s*${escapeRe(name)}(\\s|$)`, 'i') }) }).first();
  await expect(listed).toBeVisible({ timeout: LOAD_TIMEOUT });
});

// #631: a bundled workflow merged or renamed away; the screen is loaded (some card shows) before checking
Then('the workflow {string} is not listed on the Workflows screen', async ({ e2e }, name) => {
  await expect(visible(cardsOf(e2e.window)).first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect.soft(visible(cardsOf(e2e.window)).filter({ has: e2e.window.getByRole('heading', { name: nameRe(name) }) })).toHaveCount(0);
});

// ---- the Definitions tab's groups (#289) --------------------------------------------------------------
// The per-category sections' one-line explanations (#485) gave way to four groups. data-testids:
//   workflow-group           a group, data-group="code-build|ship-maintain|planning-design|monitor-improve",
//                            its heading "Code & Build" / "Ship & Maintain" / "Planning & Design" / "Monitor & Improve"
//   workflow-type-card       in Code & Build, one card per issue type, data-type="<type>"; data-installed="false"
//                            when the type's workflow is not installed
//   workflow-type-chip       the card's type chip (text = the type)
//   workflow-type-badge      the card's badge, "Default" or "Adjusted" (the project's own choice for the type)
//   workflow-type-filter     Code & Build's filter buttons, data-filter="all|adjusted|missing",
//                            labels All / Adjusted / Not installed
//   workflow-import-card     the "Import a workflow" card inside Code & Build
// The other workflows keep their workflow-card (data-file="<file>.yaml") inside their group.

const workflowsView = (page) => page.locator('#view-workflows');
const groups = (page) => visible(workflowsView(page).getByTestId('workflow-group'));
const group = (page, name) => groups(page)
  .filter({ has: page.getByRole('heading', { name: new RegExp(`^\\s*${escapeRe(name)}\\s*$`, 'i') }) }).first();
const listOf = (text) => text.split(',').map((s) => s.trim()).filter(Boolean);
const FILTER_KEYS = { all: 'all', adjusted: 'adjusted', 'not installed': 'missing' };
const typeCards = (page) => visible(group(page, 'Code & Build').getByTestId('workflow-type-card'));

// the groups in page order; the last two side by side (their tops level, the second to the right)
Then('the Workflows screen shows the groups {string} in order, the last two side by side', async ({ e2e }, list) => {
  const page = e2e.window;
  const names = listOf(list);
  await expect(groups(page)).toHaveCount(names.length, { timeout: LOAD_TIMEOUT });
  for (const [i, name] of names.entries()) {
    await expect(groups(page).nth(i).getByRole('heading', { name: new RegExp(`^\\s*${escapeRe(name)}\\s*$`, 'i') }).first()).toBeVisible();
  }
  const [a, b] = await Promise.all(names.slice(-2).map((n) => group(page, n).boundingBox()));
  expect(a && b, 'both side-by-side groups are laid out').toBeTruthy();
  expect(Math.abs(a.y - b.y), `"${names.at(-2)}" and "${names.at(-1)}" start at the same height`).toBeLessThan(8);
  expect(b.x, `"${names.at(-1)}" sits to the right of "${names.at(-2)}"`).toBeGreaterThanOrEqual(a.x + a.width - 1);
});

// one card per issue type, each with its type chip and a Default/Adjusted badge
Then('the {string} group shows a card for each issue type {string}', async ({ e2e }, name, list) => {
  const page = e2e.window;
  const types = listOf(list);
  const cards = visible(group(page, name).getByTestId('workflow-type-card'));
  await expect(cards).toHaveCount(types.length, { timeout: LOAD_TIMEOUT });
  for (const type of types) {
    const c = cards.and(page.locator(`[data-type="${type}"]`));
    await expect(c).toHaveCount(1);
    await expect.soft(c.getByTestId('workflow-type-chip')).toHaveText(new RegExp(`^\\s*${escapeRe(type)}\\s*$`, 'i'));
    await expect.soft(c.getByTestId('workflow-type-badge')).toHaveText(/^\s*(Default|Adjusted)\s*$/);
  }
});

Then('the {string} group offers the filters {string} and a card to import a workflow', async ({ e2e }, name, list) => {
  const g = group(e2e.window, name);
  const filters = visible(g.getByTestId('workflow-type-filter'));
  const labels = listOf(list);
  await expect(filters).toHaveText(labels.map((l) => new RegExp(`^\\s*${escapeRe(l)}(\\s+\\d+)?\\s*$`, 'i')), { timeout: LOAD_TIMEOUT });
  for (const [i, label] of labels.entries()) {
    await expect.soft(filters.nth(i)).toHaveAttribute('data-filter', FILTER_KEYS[label.toLowerCase()] || /./);
  }
  const importCard = visible(g.getByTestId('workflow-import-card'));
  await expect(importCard).toHaveCount(1);
  await expect(importCard).toContainText(/import a workflow/i);
});

// in that group and in no other one
Then('the workflow {string} is in the {string} group only', async ({ e2e }, file, name) => {
  const page = e2e.window;
  const byFile = `[data-testid="workflow-card"][data-file="${file}"]`;
  await expect(visible(group(page, name).locator(byFile))).toHaveCount(1, { timeout: LOAD_TIMEOUT });
  await expect(visible(groups(page).locator(byFile))).toHaveCount(1);
});

// the screen only (the sidebar keeps its own entries, e.g. "AI Arena")
Then('the Workflows screen does not show {string}', async ({ e2e }, text) => {
  await expect(groups(e2e.window).first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(visible(workflowsView(e2e.window).getByText(text))).toHaveCount(0);
});

When('I filter the issue types by {string}', async ({ e2e }, label) => {
  await visible(group(e2e.window, 'Code & Build').getByTestId('workflow-type-filter'))
    .filter({ hasText: new RegExp(`^\\s*${escapeRe(label)}(\\s+\\d+)?\\s*$`, 'i') }).first().click();
});

// "Not installed": every card shown has data-installed="false", and the installed type is hidden
Then('only the issue types not installed are shown, not {string}', async ({ e2e }, installed) => {
  const page = e2e.window;
  const cards = typeCards(page);
  await expect(cards.and(page.locator(`[data-type="${installed}"]`))).toHaveCount(0, { timeout: LOAD_TIMEOUT });
  await expect(cards.and(page.locator(':not([data-installed="false"])'))).toHaveCount(0);
});

// ---- what waits for the owner's acceptance (#794) -----------------------------------------------------

const indicator = (page, testid) => visible(page.getByTestId(testid));
const awaitingCard = (page, name) => visible(page.getByTestId('workflows-awaiting-acceptance')).getByTestId('repository-workflow')
  .filter({ has: page.getByRole('heading', { name: nameRe(name) }) });

async function expectCount(page, testid, count) {
  await expect(indicator(page, testid)).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(indicator(page, testid)).toHaveText(String(count), { timeout: LOAD_TIMEOUT });
}

async function expectCountNaming(page, testid, count, name) {
  await expectCount(page, testid, count);
  await expect(indicator(page, testid)).toHaveAttribute('title', new RegExp(escapeRe(name)));
}

const expectNoCount = (page, testid) => expect(indicator(page, testid)).toHaveCount(0, { timeout: LOAD_TIMEOUT });

// #622: the count is on Automation's Workflows entry, so its area is shown first (a hidden menu has no count to see)
const showWorkflowsEntry = async (page) => expect(await showScreen(page, 'Workflows'), 'the menu has a Workflows entry').not.toBeNull();

Then('the sidebar shows {int} workflow(s) waiting for acceptance, naming {string}', async ({ e2e }, count, name) => {
  await showWorkflowsEntry(e2e.window);
  await expectCountNaming(e2e.window, 'nav-workflows-acceptance', count, name);
});

Then('the sidebar shows no workflow waiting for acceptance', async ({ e2e }) => {
  await showWorkflowsEntry(e2e.window);
  await expectNoCount(e2e.window, 'nav-workflows-acceptance');
});

Then('the Definitions tab shows {int} workflow(s) waiting for acceptance', async ({ e2e }, count) => {
  await expectCount(e2e.window, 'workflows-tab-acceptance', count);
});

Then('the Definitions tab shows no workflow waiting for acceptance', async ({ e2e }) => {
  await expectNoCount(e2e.window, 'workflows-tab-acceptance');
});

Then('the workflow {string} is highlighted first, saying which commit changed it', async ({ e2e }, name) => {
  const page = e2e.window;
  const short = e2e.repoHead.slice(0, 7);
  await expect(visible(cardsOf(page)).first().getByRole('heading', { name: nameRe(name) })).toBeVisible({ timeout: LOAD_TIMEOUT });
  const c = awaitingCard(page, name);
  await expect(c).toHaveClass(/awaiting-acceptance/);
  await expect(c.getByTestId('workflow-acceptance')).toHaveText(/not accepted/i);
  const reason = c.getByTestId('workflow-acceptance-reason');
  await expect(reason).toContainText(short);
  await expect(reason).toContainText(/changed/i);
});

Then('the workflow {string} is no longer highlighted', async ({ e2e }, name) => {
  const page = e2e.window;
  const c = card(page, name);
  await expect(c).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(awaitingCard(page, name)).toHaveCount(0, { timeout: LOAD_TIMEOUT });
  await expect(c).not.toHaveClass(/awaiting-acceptance/);
  await expect(c.getByTestId('workflow-acceptance-reason')).toHaveCount(0);
});

// ---- which copy of a workflow a project's run uses (#554) ---------------------------------------------
// data-testid:
//   workflow-runs-line   on a workspace card and on a repository card of the same workflow name, the line
//                        saying which copy a project's run uses: "runs: workspace copy (your models)" on the
//                        workspace card whose edited copy runs; "runs: repository @ <short sha>" on the
//                        repository card whose copy runs; on the card whose copy does not run, a line saying
//                        it does not run for this project ("does not run ..."/"not used ...").
// The workspace's workflows folder is <scratch>/workspace/workflows (seeded with the bundled ones at start).

const workspaceWorkflowsDir = (e2e) => path.join(e2e.scratch, 'workspace', 'workflows');
const workspaceCard = (page, name) => visible(page.getByTestId('workflow-card'))
  .filter({ has: page.getByRole('heading', { name: nameRe(name) }) }).first();
const repositoryCard = (page, name) => visible(page.getByTestId('repository-workflow'))
  .filter({ has: page.getByRole('heading', { name: nameRe(name) }) }).first();
const runsLine = (c) => c.getByTestId('workflow-runs-line');

// The owner's edit of the seeded bundled copy (origin "modified"): its file differs from the seeded one
Given('the workspace holds an edited copy of the workflow {string}', async ({ e2e }, name) => {
  const file = path.join(workspaceWorkflowsDir(e2e), `${name}.yaml`);
  const yaml = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : fs.readFileSync(path.join(root, 'workflows', `${name}.yaml`), 'utf8');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${yaml.replace(/\s*$/, '')}\n# edited by the owner: the owner's models\n`);
  await e2e.window.reload();
  await e2e.window.waitForLoadState('domcontentloaded');
});

// The repository's own copy of a bundled workflow under the same name, declared by file
Given('the project\'s repository declares its own copy of the workflow {string}', async ({ e2e }, name) => {
  const yaml = fs.readFileSync(path.join(root, 'workflows', `${name}.yaml`), 'utf8')
    .replace(/^(\s*category:\s*)\S+\s*$/m, '$1intake');
  await commitToProject(e2e, {
    '.multiagent/project.yaml': `version: 1\nworkflows:\n  - name: ${name}\n    file: workflows/${name}.yaml\n    category: intake\n`,
    [`.multiagent/workflows/${name}.yaml`]: yaml,
  });
});

Then('the workspace card of the workflow {string} says a project\'s run uses the workspace copy with the owner\'s models', async ({ e2e }, name) => {
  const line = runsLine(workspaceCard(e2e.window, name));
  await expect(line).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(line).toHaveText(/runs:\s*workspace copy\s*\(your models\)/i);
});

Then('the repository card of the workflow {string} says it does not run for this project', async ({ e2e }, name) => {
  const line = runsLine(repositoryCard(e2e.window, name));
  await expect(line).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(line).toHaveText(/\b(does not run|not used|doesn't run)\b/i);
  await expect(line).not.toHaveText(/runs:\s*repository/i);
});

Then('the repository card of the workflow {string} says a project\'s run uses it at the repository\'s latest commit', async ({ e2e }, name) => {
  const short = e2e.repoHead.slice(0, 7);
  const line = runsLine(repositoryCard(e2e.window, name));
  await expect(line).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(line).toHaveText(new RegExp(`runs:\\s*repository\\s*@\\s*${short}`, 'i'));
});

Then('the workspace card of the workflow {string} says it does not run for this project', async ({ e2e }, name) => {
  const line = runsLine(workspaceCard(e2e.window, name));
  await expect(line).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(line).toHaveText(/\b(does not run|not used|doesn't run)\b/i);
  await expect(line).not.toHaveText(/runs:\s*workspace copy/i);
});
