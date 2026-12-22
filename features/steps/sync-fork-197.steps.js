// Steps of features/197-sync-fork.feature (#197): a fork shows how far it is behind (and ahead of) the
// original on its Projects card and on its page, with "Sync with the original", which opens the Start panel
// on the Sync fork workflow (workflows/sync-fork.yaml) for that project. The Start panel itself is
// run.steps.js's ("the Start panel opens on the workflow ..."). Locators are roles and data-testid only
// (skills/ui-conventions).
//
// Contract (what the screens expose for these steps, NEW in #197):
// - data-testid="project-upstream-status": on a fork's Projects card (data-testid="project-card") and on its
//   page (data-testid="project-page"), the line "Behind the original by <n> commit(s)", with the ahead count
//   when there is one ("… and ahead by <n> commit(s)"), or a line saying it is up to date with the original.
//   A project that is not a fork (no `fork` in its record) has no such line.
// - data-testid="project-sync-fork": next to it, the button named "Sync with the original" (also an entry of
//   the project's ⋮ menu). Enabled when the fork is behind: a click opens the Start panel (its Start button
//   data-testid="start-workflow") on that project with "sync-fork.yaml" chosen in its "Workflow" select.
//   Disabled (the `disabled` attribute) when it cannot sync, with the reason shown next to it in
//   data-testid="project-sync-fork-reason" (a fork with nothing to bring in: "… up to date with the original").
//   A project that is not a fork has no such button.
//
// Seed (the scenario's scratch workspace, as app.steps.js's addProject): a second project added through the
// engine's own projects module, with fork = { url: https://github.com/owner/<name>, upstream:
// https://github.com/example/<name> } (#738); its folder a git repository on `main` whose remotes are bare
// repositories of the scenario: `origin` (the fork) and `upstream` (the original). The original's commits the
// fork lacks are pushed to `upstream` from a second clone and never fetched into the folder; the fork's own
// commits are committed in the folder and pushed to `origin`. The app counts behind / ahead from the folder's
// remotes (fetch `upstream`, compare main with upstream/main): never from the network or the platform.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { expect } = require('@playwright/test');
const { Given, When, Then } = require('./fixtures');
const { LOAD_TIMEOUT } = require('../support/run-screen');

const root = path.join(__dirname, '..', '..');
const SYNC = 'Sync with the original';
const commits = (n) => `${n} commit${n === 1 ? '' : 's'}`;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const visible = (locator) => locator.filter({ visible: true });
const projectsScreen = (page) => visible(page.getByTestId('projects-screen')).first();
const projectCard = (page, name) => projectsScreen(page).getByTestId('project-card').filter({ hasText: name }).first();
const projectPage = (page) => visible(page.getByTestId('project-page')).first();

// ---- the seed: a fork project whose folder has the remotes origin (the fork) and upstream (the original) ----

function scratchOf(e2e) {
  const scratch = e2e.scratch || (process.env.CRAFTORIO_WORKSPACE && path.dirname(process.env.CRAFTORIO_WORKSPACE));
  if (!scratch) throw new Error('no scratch folder: open the app first');
  return scratch;
}

function git(e2e, cwd, args) {
  const config = path.join(scratchOf(e2e), 'empty.gitconfig');
  if (!fs.existsSync(config)) fs.writeFileSync(config, '');
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: config, GIT_AUTHOR_DATE: '2026-10-01T10:00:00Z', GIT_COMMITTER_DATE: '2026-10-01T10:00:00Z' };
  return execFileSync('git', ['-c', 'user.name=E2E', '-c', 'user.email=e2e@example.com', '-c', 'core.autocrlf=false', ...args], { cwd, env, encoding: 'utf8' }).trim();
}

function commitFile(e2e, cwd, name) {
  fs.writeFileSync(path.join(cwd, name), `${name} (simulated data)\n`);
  git(e2e, cwd, ['add', '-A']);
  git(e2e, cwd, ['commit', '-q', '-m', name]);
}

function bare(e2e, dir) {
  fs.mkdirSync(dir, { recursive: true });
  git(e2e, dir, ['init', '-q', '--bare', '-b', 'main']);
}

async function addForkProject(e2e, name, { behind, ahead }) {
  const scratch = scratchOf(e2e);
  const workspace = require(path.join(root, 'packages', 'engine', 'domains', 'workspace', 'workspace'));
  const projects = require(path.join(root, 'packages', 'engine', 'domains', 'project', 'projects'));
  const ws = workspace.setupWorkspace(path.join(scratch, 'workspace'), { persist: false });
  const original = `https://github.com/example/${name}`;
  const created = await projects.createProject(ws.projects, { name, description: 'A fork of an open-source project (simulated data)' });
  const project = projects.updateProject(ws.projects, created.id, { repo: original, fork: { url: `https://github.com/owner/${name}`, upstream: original } });
  const folder = project.folder;
  if (!folder) throw new Error(`the project ${name} has no folder`);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'package.json'), JSON.stringify({ name, private: true }, null, 2));
  const upstream = path.join(scratch, `upstream-197-${name}.git`);
  const origin = path.join(scratch, `origin-197-${name}.git`);
  const clone = path.join(scratch, `original-clone-197-${name}`);
  bare(e2e, upstream);
  bare(e2e, origin);
  if (!fs.existsSync(path.join(folder, '.git'))) git(e2e, folder, ['init', '-q', '-b', 'main']);
  git(e2e, folder, ['add', '-A']);
  git(e2e, folder, ['commit', '-q', '--allow-empty', '-m', 'The original project']);
  git(e2e, folder, ['remote', 'add', 'upstream', upstream]);
  git(e2e, folder, ['remote', 'add', 'origin', origin]);
  git(e2e, folder, ['push', '-q', 'upstream', 'main']);
  git(e2e, folder, ['fetch', '-q', 'upstream']);
  // the original moves on, from a second clone: never fetched into the project's folder
  git(e2e, scratch, ['clone', '-q', upstream, clone]);
  for (let i = 1; i <= behind; i++) commitFile(e2e, clone, `ORIGINAL-${i}.md`);
  if (behind) git(e2e, clone, ['push', '-q', 'origin', 'main']);
  // the fork's own commits, pushed to the fork
  for (let i = 1; i <= ahead; i++) commitFile(e2e, folder, `FORK-${i}.md`);
  git(e2e, folder, ['push', '-q', '-u', 'origin', 'main']);
  await e2e.window.reload();
  await e2e.window.waitForLoadState('domcontentloaded');
}

Given('the workspace has a fork project {string} that is {int} commit(s) behind and {int} commit(s) ahead of the original', async ({ e2e }, name, behind, ahead) => {
  await addForkProject(e2e, name, { behind, ahead });
});

Given('the workspace has a fork project {string} that is up to date with the original', async ({ e2e }, name) => {
  await addForkProject(e2e, name, { behind: 0, ahead: 0 });
});

// ---- the Projects screen ------------------------------------------------------------------------------

async function cardStatus(e2e, name) {
  const card = projectCard(e2e.window, name);
  await expect(card).toBeVisible({ timeout: LOAD_TIMEOUT });
  const status = visible(card.getByTestId('project-upstream-status')).first();
  await expect(status).toBeVisible({ timeout: LOAD_TIMEOUT });
  return status;
}

Then('the project {string} on the Projects screen says it is behind the original by {int} commit(s) and ahead of it by {int} commit(s)', async ({ e2e }, name, behind, ahead) => {
  const status = await cardStatus(e2e, name);
  await expect(status).toContainText(new RegExp(`Behind the original by ${commits(behind)}\\b`), { timeout: LOAD_TIMEOUT });
  await expect(status).toContainText(new RegExp(`ahead\\D*\\b${commits(ahead)}\\b`, 'i'), { timeout: LOAD_TIMEOUT });
});

When('I choose Sync with the original on the project {string} in the Projects screen', async ({ e2e }, name) => {
  const card = projectCard(e2e.window, name);
  await expect(card).toBeVisible({ timeout: LOAD_TIMEOUT });
  const button = visible(card.getByTestId('project-sync-fork')).first();
  await expect(button).toHaveAccessibleName(new RegExp(escapeRe(SYNC)));
  await expect(button).toBeEnabled({ timeout: LOAD_TIMEOUT });
  await button.click();
});

// checked once the Projects screen has drawn the fork's line (a previous step), so the absence means something
Then('the project {string} on the Projects screen says nothing about syncing with an original', async ({ e2e }, name) => {
  const card = projectCard(e2e.window, name);
  await expect(card).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(card.getByTestId('project-upstream-status')).toHaveCount(0);
  await expect(card.getByTestId('project-sync-fork')).toHaveCount(0);
  await expect(card.getByRole('button', { name: SYNC })).toHaveCount(0);
});

// ---- the project's page -------------------------------------------------------------------------------

Then("the project page's Sync with the original button is disabled with the reason {string}", async ({ e2e }, reason) => {
  const page = projectPage(e2e.window);
  await expect(page).toBeVisible({ timeout: LOAD_TIMEOUT });
  const button = visible(page.getByTestId('project-sync-fork')).first();
  await expect(button).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(button).toHaveAccessibleName(new RegExp(escapeRe(SYNC)));
  await expect(button).toBeDisabled({ timeout: LOAD_TIMEOUT });
  await expect(visible(page.getByTestId('project-sync-fork-reason')).first()).toContainText(new RegExp(escapeRe(reason), 'i'), { timeout: LOAD_TIMEOUT });
});

Then('the project page says nothing about syncing with an original', async ({ e2e }) => {
  const page = projectPage(e2e.window);
  await expect(page).toBeVisible({ timeout: LOAD_TIMEOUT });
  // drawn: one of its screens shows (#985: the page has no tabs)
  await expect(visible(page.locator('[id^="project-panel-"]')).first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(page.getByTestId('project-upstream-status')).toHaveCount(0);
  await expect(page.getByTestId('project-sync-fork')).toHaveCount(0);
  await expect(page.getByRole('button', { name: SYNC })).toHaveCount(0);
});
