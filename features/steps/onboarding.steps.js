// Steps the project import's scenarios share with the other screens' (fronts/build/features/project-wizard/): the
// repositories to import, the E2E hooks of the app a scenario opens, the imports' progress tray (onboarding-tray, each
// project a tray-item with data-status="cloning|analyzing|ready|analyzed|failed") and the project page's Next steps card.
// The import itself is fronts/build/features/steps/project-import.steps.js and project-import-questions.steps.js.
//
// A reachable repository without network: a local git repository under the scenario's scratch folder,
// imported by its file:// URL (git ls-remote and git clone accept it; no provider, so no gh / glab check).

const fs = require('fs');
const path = require('path');
const { fileURLToPath, pathToFileURL } = require('url');
const { execFileSync } = require('child_process');
const { expect } = require('@playwright/test');
const { Given, When, Then } = require('./fixtures');

const LOAD_TIMEOUT = 30000;
// the access check (git ls-remote, up to 30 s in the engine) and a local clone
const IMPORT_TIMEOUT = 45000;

const tray = (page) => page.getByTestId('onboarding-tray');
// the name is its own element (the tray's <strong>), read as text with no word after it: "missing-641failed" has no \b
const trayItem = (page, name) => tray(page).getByTestId('tray-item').filter({ has: page.getByText(name, { exact: true }) });

// a source file with branches (a measurable complexity), its version n so later commits change it
const sourceFile = (n) => `function route(kind, value) {\n  if (kind === 'a') return value + ${n};\n  if (kind === 'b') { for (let i = 0; i < value; i++) if (i % 2) return i; }\n  switch (kind) { case 'c': return -value; case 'd': return value * 2; default: return ${n}; }\n}\nmodule.exports = { route };\n`;

// a git repository with one commit (fixed identity, no machine config); withCode: a few source files
// and more commits on one of them, so the analysis has files to score (complexity and churn)
// files: more files of the first commit, { <relative path>: <text> }
function makeRepository(scratch, name, { withCode = false, files = {} } = {}) {
  const folder = path.join(scratch, 'folders', name);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'README.md'), `# ${name}\n`);
  fs.writeFileSync(path.join(folder, 'package.json'), JSON.stringify({ name, private: true, scripts: { test: 'node -e ""' } }, null, 2));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, rel)), { recursive: true });
    fs.writeFileSync(path.join(folder, rel), text);
  }
  if (withCode) {
    fs.mkdirSync(path.join(folder, 'src'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'src', 'router.js'), sourceFile(0));
    fs.writeFileSync(path.join(folder, 'src', 'util.js'), 'const add = (a, b) => a + b;\nmodule.exports = { add };\n');
  }
  const config = path.join(scratch, 'empty.gitconfig');
  if (!fs.existsSync(config)) fs.writeFileSync(config, '');
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: config, GIT_AUTHOR_DATE: '2026-10-01T10:00:00Z', GIT_COMMITTER_DATE: '2026-10-01T10:00:00Z' };
  const git = (args) => execFileSync('git', ['-c', 'user.name=E2E', '-c', 'user.email=e2e@example.com', '-c', 'core.autocrlf=false', ...args], { cwd: folder, env, encoding: 'utf8' });
  git(['init', '-q', '-b', 'main']);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'First commit']);
  if (withCode) {
    for (let n = 1; n <= 3; n++) {
      fs.writeFileSync(path.join(folder, 'src', 'router.js'), sourceFile(n));
      git(['commit', '-q', '-am', `Change the router (${n})`]);
    }
  }
  return pathToFileURL(folder).href;
}

Given('a local git repository is ready to import', async ({ e2e }) => {
  if (!e2e.scratch) throw new Error('no scratch folder: open the app first');
  e2e.localRepo = makeRepository(e2e.scratch, 'sample-repo');
});

// #315: its manifest declares how it works (kinds.<kind>.mode), which wins over what the history says
Given('a local git repository whose manifest declares the {string} mode for feature and fix is ready to import', async ({ e2e }, mode) => {
  if (!e2e.scratch) throw new Error('no scratch folder: open the app first');
  const manifest = [
    'version: 1',
    'workflows:',
    '  - name: feature',
    '  - name: fix',
    'kinds:',
    `  feature: { name: feature, mode: ${mode} }`,
    `  fix: { name: fix, mode: ${mode} }`,
    '',
  ].join('\n');
  e2e.localRepo = makeRepository(e2e.scratch, 'sample-repo', { withCode: true, files: { '.craftorio/project.yaml': manifest } });
});

// a folder with files and no .git, and one nobody made: the import's folder door (#98)
const NOT_A_REPO = '# not a repository\n';
Given('a local folder that is not a git repository is ready to import', async ({ e2e }) => {
  if (!e2e.scratch) throw new Error('no scratch folder: open the app first');
  const folder = path.join(e2e.scratch, 'folders', 'not-a-repo');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'README.md'), NOT_A_REPO);
  e2e.localRepo = pathToFileURL(folder).href;
});

Given('a local folder that does not exist is ready to import', async ({ e2e }) => {
  if (!e2e.scratch) throw new Error('no scratch folder: open the app first');
  e2e.localRepo = pathToFileURL(path.join(e2e.scratch, 'folders', 'never-made-98')).href;
});

Then('the local folder is unchanged and still has no git repository', async ({ e2e }) => {
  const folder = fileURLToPath(e2e.localRepo);
  expect(fs.readdirSync(folder), `what ${folder} holds`).toEqual(['README.md']);
  expect(fs.readFileSync(path.join(folder, 'README.md'), 'utf8')).toBe(NOT_A_REPO);
});

Then('the progress tray shows the project {string} as {word}', async ({ e2e }, name, status) => {
  await expect(trayItem(e2e.window, name)).toHaveAttribute('data-status', status, { timeout: IMPORT_TIMEOUT });
});

// ---- #642: the project page's Next steps card (project-next-steps), once an import is activated -------------------

const projectPage = (page) => page.getByTestId('project-page').filter({ visible: true }).first();
const nextSteps = (page) => projectPage(page).getByTestId('project-next-steps');

Then('the project page shows the Next steps card', async ({ e2e }) => {
  await expect(nextSteps(e2e.window)).toBeVisible({ timeout: LOAD_TIMEOUT });
});

When('I click {string} in the Next steps card', async ({ e2e }, label) => {
  await nextSteps(e2e.window).getByRole('button', { name: label, exact: true }).click();
});

// #35: the card's first entry with an action (its title, its button enabled)
Then('the first step of the Next steps card is {string} with the button {string}', async ({ e2e }, title, label) => {
  const first = nextSteps(e2e.window).getByTestId(/^next-step-/).filter({ has: e2e.window.getByRole('button') }).first();
  await expect(first).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(first).toContainText(title);
  const button = first.getByRole('button', { name: label, exact: true });
  await expect(button).toBeVisible();
  await expect(button).toBeEnabled();
});

// #40: a repository's own default workflow, not accepted yet (next-step-accept-workflows)
Then("the Next steps card asks to accept the repository's workflows", async ({ e2e }) => {
  const entry = nextSteps(e2e.window).getByTestId('next-step-accept-workflows');
  await expect(entry).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(entry).toContainText("Accept the repository's workflows");
});

Then("the Next steps card no longer asks to accept the repository's workflows", async ({ e2e }) => {
  await expect(projectPage(e2e.window)).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(nextSteps(e2e.window).getByTestId('next-step-accept-workflows')).toHaveCount(0, { timeout: LOAD_TIMEOUT });
});

// #744: the card's "Open the PO" opens the Product Owner's drawer on "Register an issue", for the card's project
Then("the Product Owner's chat is open on {string} for the project {string}", async ({ e2e }, mode, name) => {
  expect(mode, 'the only thing this step checks').toBe('Register an issue');
  const drawer = e2e.window.getByRole('complementary', { name: 'Product Owner', exact: true });
  await expect(drawer).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(drawer).toContainText(`Registering an issue for ${name}`, { timeout: LOAD_TIMEOUT });
});

// The repository is made in the scratch workspace (CRAFTORIO_WORKSPACE, features/support/app.js).
const workspaceFolder = (e2e, rel) => {
  if (!e2e.scratch) throw new Error('no scratch folder: open the app first');
  return path.join(e2e.scratch, 'workspace', ...rel.split('/'));
};
// git in the created repository, with no machine config (the scratch's empty one)
function gitIn(e2e, folder, args) {
  const config = path.join(e2e.scratch, 'empty.gitconfig');
  if (!fs.existsSync(config)) fs.writeFileSync(config, '');
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: config };
  return execFileSync('git', ['-C', folder, ...args], { env, encoding: 'utf8' }).trim();
}

// #724: CRAFTORIO_E2E_ONBOARDING_CLONE_DELAY_MS=<ms> (simulation only): the clone waits that long, then runs as usual.
Given('the app is open where the clone of an import takes {int} seconds', async ({ e2e }, seconds) => {
  await e2e.open({ env: { CRAFTORIO_E2E_ONBOARDING_CLONE_DELAY_MS: String(seconds * 1000) } });
});

// #738: CRAFTORIO_E2E_REPO_PUSH=0|1 (simulation only) stands for gh's permissions.push of the imported repository, a local
// file:// one included; with 0 "Create a fork" is simulated (no gh repo fork, no network).
Given("the app is open where I can't push to the repositories I import", async ({ e2e }) => {
  await e2e.open({ env: { CRAFTORIO_E2E_REPO_PUSH: '0' } });
});

// a card that would change late (after the project page) shows up before it is checked
const START_PANEL_SETTLE = 1500;

// a table | repository | updated |, newest first (updated: a date, YYYY-MM-DD)
Given('the app is open where my GitHub account has the repositories:', async ({ e2e }, table) => {
  const repos = table.hashes().map((r) => ({ name: String(r.repository).trim(), private: false, updatedAt: `${String(r.updated).trim()}T10:00:00Z` }));
  await e2e.open({ env: { CRAFTORIO_E2E_GITHUB_REPOS: JSON.stringify(repos) } });
});

// ---- #22: the project page reads what the onboarding recorded --------------------------------------------------------
// A project "just onboarded" is what Activate leaves (written here, not through the import): the project
// record with its `kind` ('backend' | 'frontend' | 'full-stack') and its `workflows` (the Feature one with the variant
// it runs), the Next steps card left open (localStorage craftorio.nextSteps = { <projectId>: 'open' }), and
// its first idea kept as an Inbox card (api.createDiscoveryCard, column inbox) or none.
// What the card exposes (project-next-steps, as #642/#744):
// - next-step-idea ("Capture the first idea", its button "Open the Inbox"): with an idea in the project's Inbox
//   (api.listDiscoveryCards(projectId, 'inbox')) it shows data-testid="next-step-idea-done" and no "Open the Inbox",
//   or the entry is left out; with none it stays as before;
// - next-step-screenshots: absent for a backend project, or disabled with a no-interface reason
//   ("projeto sem interface" in Portuguese); frontend / full-stack projects keep it.
// the Feature variants by their label: features/support/workflows.js
const { FEATURE, FEATURE_VARIANTS } = require('../support/workflows');
const NO_INTERFACE = /no (user )?interface|without (an? |a user )?interface|no UI\b|sem interface/i;

async function seedOnboardedProject(e2e, name, { kind, variant = 'local-e2e', idea = null }) {
  const root = path.join(__dirname, '..', '..');
  const workspace = require(path.join(root, 'packages', 'engine', 'domains', 'workspace', 'workspace'));
  const projects = require(path.join(root, 'packages', 'engine', 'domains', 'project', 'projects'));
  const ws = workspace.setupWorkspace(path.join(e2e.scratch, 'workspace'), { persist: false });
  const created = await projects.createProject(ws.projects, { name, description: 'A project just onboarded (simulated data)' });
  const project = projects.updateProject(ws.projects, created.id, {
    repo: `https://github.com/example/${name}`,
    kind,
    workflows: [{ name: FEATURE.name, origin: 'bundled', category: 'build', variant }],
    defaultWorkflow: FEATURE.name,
  });
  await e2e.window.reload();
  await e2e.window.waitForLoadState('domcontentloaded');
  const res = await e2e.window.evaluate(async ({ projectId, idea }) => {
    try {
      localStorage.setItem('craftorio.nextSteps', JSON.stringify({ ...JSON.parse(localStorage.getItem('craftorio.nextSteps') || '{}'), [projectId]: 'open' }));
      if (idea) await window.api.createDiscoveryCard(projectId, idea, idea, 'idea');
      return {};
    } catch (e) {
      return { thrown: String(e?.message || e) };
    }
  }, { projectId: project.id, idea });
  expect(res?.thrown, `the onboarding of "${name}" could not be recorded`).toBeFalsy();
}

Given('the workspace has a just-onboarded {string} project {string} with the idea {string} in its Inbox', async ({ e2e }, kind, name, idea) => {
  await seedOnboardedProject(e2e, name, { kind, idea });
});

Given('the workspace has a just-onboarded {string} project {string} with no idea in its Inbox', async ({ e2e }, kind, name) => {
  await seedOnboardedProject(e2e, name, { kind });
});

Given('the workspace has a just-onboarded {string} project {string} whose Feature workflow is {string}', async ({ e2e }, kind, name, label) => {
  const variant = FEATURE_VARIANTS[label];
  if (!variant) throw new Error(`"${label}": expected one of ${Object.keys(FEATURE_VARIANTS).join(', ')}`);
  await seedOnboardedProject(e2e, name, { kind, variant });
});

Then('the Next steps card shows the first idea as captured', async ({ e2e }) => {
  const card = nextSteps(e2e.window);
  await expect(card).toBeVisible({ timeout: LOAD_TIMEOUT });
  // done, or left out: never an "Open the Inbox" to capture what is already there
  await expect(card.locator('button[data-next-step="idea"]:not([disabled])')).toHaveCount(0, { timeout: LOAD_TIMEOUT });
  const entry = card.getByTestId('next-step-idea');
  if (await entry.count()) await expect(card.getByTestId('next-step-idea-done'), 'the idea step marked done').toBeVisible();
});

Then('the Next steps card still offers {string} for the first idea', async ({ e2e }, label) => {
  const entry = nextSteps(e2e.window).getByTestId('next-step-idea');
  await expect(entry).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(entry.getByRole('button', { name: label, exact: true })).toBeEnabled();
  await expect(nextSteps(e2e.window).getByTestId('next-step-idea-done')).toHaveCount(0);
});

Then('the Next steps card does not propose investigating screenshots', async ({ e2e }) => {
  const card = nextSteps(e2e.window);
  await expect(card).toBeVisible({ timeout: LOAD_TIMEOUT });
  const entry = card.getByTestId('next-step-screenshots');
  if (!(await entry.count())) return;
  // or kept, disabled, saying the project has no interface
  const button = entry.getByRole('button').first();
  await expect(button, 'the screenshots step of a project with no interface').toBeDisabled();
  await expect(entry, 'the reason: the project has no interface').toContainText(NO_INTERFACE);
});

Then('the Next steps card still lists the screenshots step', async ({ e2e }) => {
  const entry = nextSteps(e2e.window).getByTestId('next-step-screenshots');
  await expect(entry).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(entry).not.toContainText(NO_INTERFACE);
});

// #75: no screenshots step at all (a disabled one is not enough), once the card has drawn what it reads and after
// the settle time (the kind may be read after the card's first drawing)
Then('the Next steps card has no screenshots step', async ({ e2e }) => {
  const card = nextSteps(e2e.window);
  await expect(card).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(card.getByTestId('next-step-po-issue')).toBeVisible();
  await expect(card.getByTestId('next-step-screenshots')).toHaveCount(0, { timeout: LOAD_TIMEOUT });
  await e2e.window.waitForTimeout(START_PANEL_SETTLE);
  await expect(card).toBeVisible();
  await expect(card.getByTestId('next-step-screenshots')).toHaveCount(0);
});

// #725: CRAFTORIO_E2E_ONBOARDING_FAIL=<job>[,<job>] (simulation only): that job throws "The simulated <job> failed (e2e).",
// so it ends failed with that reason. The analyses in the owner's words → the onboarding's job ids:
const ONBOARDING_JOB = { 'ways of working': 'profile', 'project map': 'projectMap', facts: 'facts' };
Given('the app is open where the {string} analysis fails', async ({ e2e }, words) => {
  const job = ONBOARDING_JOB[words];
  if (!job) throw new Error(`unknown analysis "${words}": one of ${Object.keys(ONBOARDING_JOB).join(', ')}`);
  await e2e.open({ env: { CRAFTORIO_E2E_ONBOARDING_FAIL: job } });
});

// #107: CRAFTORIO_E2E_REPO_ACCESS=not-found|no-access (simulation only) stands for git ls-remote and gh's answer on any http(s)
// repository URL, without the network.
Given('the app is open where GitHub says the repository I import does not exist', async ({ e2e }) => {
  await e2e.open({ env: { CRAFTORIO_E2E_REPO_ACCESS: 'not-found' } });
});

Given('the app is open where GitHub says the repository I import is private and I have no access to it', async ({ e2e }) => {
  await e2e.open({ env: { CRAFTORIO_E2E_REPO_ACCESS: 'no-access' } });
});

// an imported project: a git repository (one commit) cloned into <workspace>/<rel>, recorded with the engine's own
// functions as a project with that folder and a GitHub URL, then the app reloads to read the project list again.
// Its name differs from the folder, so the folder's name is still free as a new project's id.
Given('the workspace has a project {string} imported into the folder {string}', async ({ e2e }, name, rel) => {
  const folder = workspaceFolder(e2e, rel);
  const slug = rel.split('/').pop();
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'README.md'), `# ${name}\n`);
  gitIn(e2e, folder, ['init', '-q', '-b', 'main']);
  gitIn(e2e, folder, ['add', '-A']);
  gitIn(e2e, folder, ['-c', 'user.name=E2E', '-c', 'user.email=e2e@example.com', 'commit', '-q', '-m', 'First commit']);
  e2e.importedHead = { folder, head: gitIn(e2e, folder, ['rev-parse', 'HEAD']) };
  const projects = require('@craftorio/engine/domains/project/projects');
  const ws = require('@craftorio/engine/domains/workspace/workspace').setupWorkspace(path.join(e2e.scratch, 'workspace'), { persist: false });
  await projects.createProject(ws.projects, { name, folder, repo: `https://github.com/example/${slug}`, description: 'An imported project (simulated data)' });
  await e2e.window.reload();
  await e2e.window.waitForLoadState('domcontentloaded');
});
