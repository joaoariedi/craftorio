// Steps of features/pulls.feature: the PRs / MRs screen, every open pull request of the project grouped
// by what it needs, the menu entry's count, Merge from the list, stacks and the empty state (#812). The
// sidebar's entry is app.steps.js's (`I open "PRs" in the sidebar`) and the platform's record of a merge
// is pr-merge.steps.js's (#810), reused. Locators are roles and data-testid only (skills/ui-conventions).
//
// What the screen exposes (the renderer's contract for these steps):
// - the Build area's entry "Pull requests" (GitHub; the scenarios' "PRs") / "Merge requests" (GitLab), a role="button"; inside it
//   data-testid="pulls-menu-count"  how many pull requests need me (a number), absent at 0
// - data-testid="pulls-screen"         the screen
// #231: the PRs screen IS the former lab Preview (pulls-preview.js), for everyone: no tab bar (no
// data-testid="pulls-tabs" / "pulls-tab-preview"), no old list (no "pulls-entry", "pulls-stack", "pulls-empty"),
// no Developer / Simulation mode condition. #812's steps below read it:
// - data-testid="pulls-preview"        the screen's box (kept)
// - section.pulls-group[data-group]    a group of the Open state: "needYou" ("Need you"), "agents", "waiting"
//                                      ("Waiting"), "others" ("Others"), its heading reading its name (kept)
// - data-testid="pulls-preview-entry"  one per pull request, data-number="<n>", its text "#<n>" and its title;
//                                      a stacked one says "stack <position>/<size>" (kept); a click selects it
// - the selected pull request's pane   the region (a <section> with an aria-label) holding
//                                      data-testid="pulls-preview-details" and "#<n>"; in it, NEW for #231, the
//                                      engine's mergeOptions: data-testid="pr-merge" ("Merge", no question),
//                                      "pr-merge-admin" ("Merge ignoring protection", asks a confirmation),
//                                      "pr-close" ("Close", asks a confirmation); no enabled pr-merge on a
//                                      stacked pull request that is not the bottom one; never "pr-ask-fix" ("Ask
//                                      for a fix") on a pull request no run opened. The list is read again after
//                                      an action.
// - data-testid="pulls-preview-empty"  why the list is empty, in data-reason (the old list's pulls-empty reasons,
//                                      carried over): "none" with no open pull request at all (no search, no
//                                      filter): "This project has no open pull request." (pulls.empty_none,
//                                      "merge request" on GitLab); "no_remote" (pulls.empty_no_remote), "no_cli"
//                                      (pulls.empty_no_cli, the platform's CLI named), "no_project" (no project in
//                                      the header); "No pull request matches these filters." stays for a search
// - on the Run screen, the run's PR card (data-testid="pr-monitor-card") carries NEW
//   data-testid="pr-open-pulls": it opens the PRs screen with that pull request's details open
//
// The platform's side (the feature's comment): the open pull requests are the E2E PR file's `pulls`
// (gh's `pr view --json` vocabulary), read by the fake platform of features/support/electron-main.js.

const fs = require('fs');
const path = require('path');
const { expect } = require('@playwright/test');
const { Given, When, Then } = require('./fixtures');
const { SIDEBAR_ALIASES, showScreen } = require('../support/area-menu');
const { LOAD_TIMEOUT, escapeRe, runScreenId } = require('../support/run-screen');
const { startedRuns } = require('../support/started-runs');
const workflows = require('../support/workflows');

const PR_FILE = 'pull-requests.json'; // in the launch's scratch folder (CRAFTORIO_E2E_PR_FILE)
const READ_TIMEOUT = 60000;
const MINUTE = 60000;

// #231: the groups of the new screen (pulls-preview.js GROUPS)
const GROUPS = { 'Need you': 'needYou', Waiting: 'waiting', Others: 'others' };

const entryName = (name) => new RegExp(`^${escapeRe(name)}(\\s+\\d+)?$`);
// #622: the entry's label in the new menu ("PRs" → "Pull requests"), looked up in each area's menu
const menuLabel = (name) => SIDEBAR_ALIASES[name]?.item || name;
async function menuEntry(page, name) {
  const entry = await showScreen(page, menuLabel(name));
  expect(entry, `a screen "${menuLabel(name)}" in an area of the bar`).not.toBeNull();
  return entry;
}
const screen = (page) => page.getByTestId('pulls-screen').filter({ visible: true }).first();
const pullCards = (scope) => scope.getByTestId('pulls-preview-entry');
const pullCard = (scope, number) => pullCards(scope).and(scope.locator(`[data-number="${number}"]`));
const groupOf = (scope, key) => scope.locator(`section.pulls-group[data-group="${key}"]`);
const group = (page, name) => {
  const key = GROUPS[name];
  expect(key, `a group of the PRs screen (${Object.keys(GROUPS).join(', ')})`).toBeTruthy();
  return groupOf(screen(page), key);
};

// ---- the platform's pull requests, in gh's vocabulary ------------------------------------------------

const check = (name, status, conclusion) => ({ __typename: 'CheckRun', name, workflowName: 'CI', status, conclusion });
const passed = [check('unit-tests', 'COMPLETED', 'SUCCESS'), check('lint', 'COMPLETED', 'SUCCESS')];

// what a pull request needs, as the table says it → gh's fields
const STATES = {
  'ready to merge': () => ({ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', statusCheckRollup: passed, reviewDecision: 'APPROVED', latestReviews: [{ author: { login: 'ana' }, state: 'APPROVED' }] }),
  'changes requested': () => ({ mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', statusCheckRollup: passed, reviewDecision: 'CHANGES_REQUESTED', latestReviews: [{ author: { login: 'maria' }, state: 'CHANGES_REQUESTED' }] }),
  conflict: () => ({ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY', statusCheckRollup: passed, reviewDecision: 'APPROVED', latestReviews: [{ author: { login: 'ana' }, state: 'APPROVED' }] }),
  'CI running': () => ({ mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', statusCheckRollup: [check('unit-tests', 'IN_PROGRESS', null), check('lint', 'COMPLETED', 'SUCCESS')], reviewDecision: 'APPROVED', latestReviews: [{ author: { login: 'ana' }, state: 'APPROVED' }] }),
  "someone else's review": () => ({ mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', statusCheckRollup: passed, reviewDecision: 'REVIEW_REQUIRED', latestReviews: [], reviewRequests: [{ login: 'maria' }] }),
  // #621: a run's pull request is born a draft and stays one while its pipeline runs (gh's isDraft)
  'draft, testing': () => ({ isDraft: true, mergeable: 'MERGEABLE', mergeStateStatus: 'DRAFT', statusCheckRollup: [check('unit-tests', 'IN_PROGRESS', null), check('lint', 'COMPLETED', 'SUCCESS')], reviewDecision: '', latestReviews: [] }),
};

// #230: a request's web URL: GitHub's …/pull/<n>, GitLab's …/-/merge_requests/<n> (the GitLab launch sets e2e.platform)
const requestUrl = (e2e, number) => (e2e.platform === 'gitlab'
  ? `${e2e.project.repo}/-/merge_requests/${number}`
  : `${e2e.project.repo}/pull/${number}`);

// "dependabot[bot]" is gh's app author; anyone else a person
const authorOf = (who) => (/\[bot\]$/.test(who)
  ? { login: `app/${who.replace(/\[bot\]$/, '')}`, name: who.replace(/\[bot\]$/, ''), is_bot: true }
  : { login: who, is_bot: false });

function pullOf(e2e, row) {
  const number = Number(row.number);
  const state = STATES[row.state];
  expect(state, `a pull request's state (${Object.keys(STATES).join(', ')})`).toBeTruthy();
  return {
    number,
    title: row.title,
    url: requestUrl(e2e, number),
    author: authorOf(row.author || 'e2e-owner'),
    baseRefName: row.base || 'main',
    headRefName: row.head || `e2e/pr-${number}`,
    state: 'OPEN',
    isDraft: false,
    comments: [],
    ...state(),
  };
}

function writePulls(e2e, pulls) {
  const file = path.join(e2e.scratch, PR_FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ pulls }));
  fs.renameSync(tmp, file); // the app reads it at any moment: never half a file
}

// A finished run of Feature in Remote mode that opened the pull request (#797's shape): the PR has a run
function writeRunOf(e2e, pull, index) {
  const now = Date.now();
  const startedAt = new Date(now - (40 + index) * MINUTE).toISOString();
  const finishedAt = new Date(now - (10 + index) * MINUTE).toISOString();
  const stamp = startedAt.replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const runId = `${stamp}-pr${pull.number}`;
  const runDir = path.join(e2e.scratch, 'workspace', 'runs', runId);
  const { name: workflow, file } = workflows.FEATURE;
  const issue = { number: 3000 + pull.number, url: `${e2e.project.repo}/issues/${3000 + pull.number}`, title: pull.title, body: `A small change for the scenarios of #812: ${pull.title}.`, knownPullRequests: [] };
  const summary = {
    run_id: runId, workflow, project_id: e2e.project.id, status: 'success', mock: false, started_at: startedAt, finished_at: finishedAt, inputs: workflows.REMOTE, issues: [issue], sessions: [],
  };
  const events = [
    { ts: startedAt, type: 'workflow.started', workflow, file, project_id: e2e.project.id, inputs: workflows.REMOTE, issues: [issue], mock: false, run_dir: runDir },
    { ts: startedAt, type: 'step.started', step_id: 'pr_open', step_type: 'action' },
    { ts: finishedAt, type: 'step.finished', step_id: 'pr_open', duration_ms: 30 * MINUTE, output: { pr_url: pull.url, pr_number: pull.number } },
    { ts: finishedAt, type: 'workflow.finished', status: 'success', summary },
  ];
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'events.jsonl'), `${events.map((e, i) => JSON.stringify({ seq: i + 1, run_id: runId, ...e })).join('\n')}\n`);
  fs.writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify(summary));
}

// | number | title | author | state | run (yes/no) | base | head |: the platform's open pull requests; a
// "yes" run is written as the run that opened it
Given('the app is open with these pull requests open on the platform:', async ({ e2e }, table) => {
  await e2e.open({ env: { CRAFTORIO_E2E_PR_FILE: PR_FILE } });
  const rows = table.hashes();
  const pulls = rows.map((row) => pullOf(e2e, row));
  writePulls(e2e, pulls);
  rows.forEach((row, i) => { if (/^yes$/i.test(String(row.run || '').trim())) writeRunOf(e2e, pulls[i], i); });
  e2e.pulls = pulls;
  await reloadWithPulls(e2e);
});

Given('the app is open with no pull request open on the platform', async ({ e2e }) => {
  await e2e.open({ env: { CRAFTORIO_E2E_PR_FILE: PR_FILE } });
  writePulls(e2e, []);
  e2e.pulls = [];
  await reloadWithPulls(e2e);
});

// The scratch folder exists only once the app is open, so the PR file and the runs are written after the launch;
// the page is reloaded so its first read (the menu's count, at boot) already sees them, instead of waiting for the
// next timed read minutes later (as app.steps.js addProject)
async function reloadWithPulls(e2e) {
  await e2e.window.reload();
  await e2e.window.waitForLoadState('domcontentloaded');
}

// ---- the menu's entry --------------------------------------------------------------------------------

Then('the {string} menu entry counts {int} pull request(s) that need(s) me', async ({ e2e }, name, count) => {
  const entry = await menuEntry(e2e.window, name);
  await expect(entry).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(entry.getByTestId('pulls-menu-count')).toHaveText(String(count), { timeout: READ_TIMEOUT });
});

Then('the {string} menu entry shows no count', async ({ e2e }, name) => {
  const entry = await menuEntry(e2e.window, name);
  await expect(entry).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(entry.getByTestId('pulls-menu-count')).toHaveCount(0);
  await expect(entry).toHaveAccessibleName(entryName(menuLabel(name)));
  await expect(entry).not.toHaveAccessibleName(/\d/);
});

// ---- the screen's groups -----------------------------------------------------------------------------

async function expectUnder(e2e, numbers, name) {
  const page = e2e.window;
  await expect(screen(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
  // #231: the new screen is the PRs screen itself, no lab tab leads to it, no old list beside it
  await expect(screen(page).getByTestId('pulls-tab-preview')).toHaveCount(0);
  await expect(screen(page).getByTestId('pulls-entry')).toHaveCount(0);
  const g = group(page, name);
  await expect(g).toBeVisible({ timeout: READ_TIMEOUT });
  await expect(g).toContainText(name);
  for (const n of numbers) {
    await expect(pullCard(g, n), `the pull request #${n} under "${name}"`).toHaveCount(1, { timeout: READ_TIMEOUT });
    const title = e2e.pulls?.find((p) => p.number === n)?.title;
    if (title) await expect(pullCard(g, n)).toContainText(title);
    // in that group only
    for (const other of Object.keys(GROUPS).filter((x) => x !== name)) {
      await expect(pullCard(group(page, other), n), `the pull request #${n} not under "${other}"`).toHaveCount(0);
    }
  }
}

Then('the PRs screen lists the pull requests #{int} and #{int} under {string}', async ({ e2e }, a, b, name) => {
  await expectUnder(e2e, [a, b], name);
});

Then('the PRs screen lists the pull request #{int} under {string}', async ({ e2e }, n, name) => {
  await expectUnder(e2e, [n], name);
});

// ---- a pull request's pane (#231: the selected pull request's buttons) ---------------------------------

// the selected pull request's pane: the innermost region holding "PR details" (pulls-preview-details) and "#<n>"
const paneOf = (page, number) => screen(page).getByRole('region')
  .filter({ has: page.getByTestId('pulls-preview-details') })
  // (?!\d), not \b: the pane's text has no space between "#101" and the title ("#101Add ..."), so \b never matches
  .filter({ hasText: new RegExp(`[#!]${number}(?!\\d)`) })
  .last();

// selects the pull request's entry, then its pane shows it
const selectPull = async (page, number) => {
  await expect(screen(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
  const entry = pullCard(screen(page), number);
  await expect(entry, `the pull request #${number} on the PRs screen`).toHaveCount(1, { timeout: READ_TIMEOUT });
  await entry.click();
  const pane = paneOf(page, number);
  await expect(pane, `the pane of the pull request #${number}`).toBeVisible({ timeout: READ_TIMEOUT });
  return pane;
};

// the enabled buttons named Merge (pr-merge, or any button named "Merge") in a pane
const enabledMerges = (pane) => pane.getByTestId('pr-merge').or(pane.getByRole('button', { name: /^Merge$/ }))
  .evaluateAll((els) => els.filter((el) => !el.disabled && el.getAttribute('aria-disabled') !== 'true').length);

Then('the pull request #{int} offers Merge and Close', async ({ e2e }, number) => {
  const pane = await selectPull(e2e.window, number);
  const merge = pane.getByTestId('pr-merge');
  await expect(merge).toBeVisible({ timeout: READ_TIMEOUT });
  await expect(merge).toBeEnabled();
  await expect(merge).toHaveAccessibleName(/^Merge\b/);
  await expect(pane.getByTestId('pr-close')).toBeVisible();
  await expect(pane.getByTestId('pr-close')).toHaveAccessibleName(/^Close\b/);
});

// a stacked pull request above the bottom one: Close is there (the pane is read), no enabled Merge
Then('the pull request #{int} offers no Merge', async ({ e2e }, number) => {
  const pane = await selectPull(e2e.window, number);
  await expect(pane.getByTestId('pr-close')).toBeVisible({ timeout: READ_TIMEOUT });
  await expect.poll(() => enabledMerges(pane), { timeout: READ_TIMEOUT, message: `no enabled Merge on #${number}` }).toBe(0);
});

// "Ask for a fix" (pr-ask-fix) or another of the pane's buttons, by its name
Then('the pull request #{int} offers no {string}', async ({ e2e }, number, button) => {
  const pane = await selectPull(e2e.window, number);
  await expect(pane.getByTestId('pr-close')).toBeVisible({ timeout: READ_TIMEOUT });
  if (button === 'Ask for a fix') await expect(pane.getByTestId('pr-ask-fix')).toHaveCount(0);
  await expect(pane.getByRole('button', { name: button, exact: true })).toHaveCount(0);
});

// Merge asks no question (the confirmation is for "Merge ignoring protection" and Close)
When('I merge the pull request #{int} from the PRs screen', async ({ e2e }, number) => {
  const pane = await selectPull(e2e.window, number);
  await pane.getByTestId('pr-merge').click({ timeout: READ_TIMEOUT });
});

// merged: the list is read again and it leaves "Need you" (gone from the Open list, or shown as merged)
Then('the pull request #{int} no longer waits for me on the PRs screen', async ({ e2e }, number) => {
  const page = e2e.window;
  const left = async () => {
    const c = pullCard(group(page, 'Need you'), number);
    if (!(await c.count())) return 'left';
    return /\bMerged\b/.test(await c.first().innerText()) ? 'left' : 'still waiting';
  };
  await expect.poll(left, { timeout: READ_TIMEOUT }).toBe('left');
  await expect(paneOf(page, number).getByTestId('pr-merge')).toHaveCount(0);
});

// ---- a stack -----------------------------------------------------------------------------------------

// the stack's pull requests follow each other in the list from its bottom (merged first) to its top, each
// marked "stack <position>/<size>"
Then('the PRs screen shows the pull requests #{int}, #{int} and #{int} together as a stack, in that order', async ({ e2e }, a, b, c) => {
  const page = e2e.window;
  await expect(screen(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
  const stack = [a, b, c];
  const listed = () => pullCards(screen(page)).evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-number'))));
  const together = async () => {
    const all = await listed();
    const at = all.indexOf(a);
    return at < 0 ? all : all.slice(at, at + stack.length);
  };
  await expect.poll(together, { timeout: READ_TIMEOUT, message: `#${a}, #${b} and #${c} one after the other` }).toEqual(stack);
  for (const [i, n] of stack.entries()) {
    await expect(pullCard(screen(page), n), `#${n} marked as the stack's ${i + 1} of ${stack.length}`)
      // no leading \b: the card's text has no space between the title and its pill ("...modelstack 1/3")
      .toContainText(new RegExp(`stack\\s*${i + 1}\\s*/\\s*${stack.length}(?!\\d)`, 'i'));
  }
});

// ---- the empty state ---------------------------------------------------------------------------------

// #231: the new screen's empty text (pulls-preview-empty), with no search: the project has no open pull request
Then('the PRs screen says the project has no open pull request', async ({ e2e }) => {
  const page = e2e.window;
  await expect(screen(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
  const empty = screen(page).getByTestId('pulls-preview-empty');
  await expect(empty).toBeVisible({ timeout: READ_TIMEOUT });
  await expect(empty).toContainText(/no open pull request/i);
  await expect(empty).toHaveAttribute('data-reason', 'none');
  await expect(screen(page).getByTestId('pulls-tab-preview')).toHaveCount(0);
});

Then('the PRs screen lists no pull request', async ({ e2e }) => {
  const page = e2e.window;
  await expect(screen(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(pullCards(screen(page))).toHaveCount(0);
  for (const key of Object.values(GROUPS)) await expect(pullCards(groupOf(screen(page), key))).toHaveCount(0);
});

// ---- #231: a run's PR card opens the pull request's details on the PRs screen ---------------------------

When('I open the pull request from the run\'s PR card', async ({ e2e }) => {
  const card = e2e.window.getByTestId('pr-monitor-card').filter({ visible: true }).first();
  await expect(card).toBeVisible({ timeout: LOAD_TIMEOUT });
  await card.getByTestId('pr-open-pulls').click({ timeout: READ_TIMEOUT });
});

// the PRs screen is shown with that pull request's details open: its header reads "#<n>" and its link is the
// pull request's URL (GitHub's …/pull/<n>, GitLab's …/-/merge_requests/<n>)
Then('the PRs screen shows the details of the pull request #{int}', async ({ e2e }, number) => {
  const page = e2e.window;
  await expect(screen(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
  const head = screen(page).getByTestId('pull-detail-head');
  await expect(head).toBeVisible({ timeout: READ_TIMEOUT });
  await expect(head).toContainText(new RegExp(`[#!]${number}\\b`));
  await expect(head.getByTestId('pull-detail-github')).toHaveAttribute('href', new RegExp(`/(pull|merge_requests)/${number}$`));
});

// ---- #422: auto-merge, per project -----------------------------------------------------------------------
// The project's `auto_merge` lives in its repository's .craftorio/project.yaml (`auto_merge: { enabled, method:
// squash|merge|rebase, require_review_score? }`, off when absent). The step writes it in the demo project's folder
// (as docs.steps.js writes the manifest's `docs:`), then reloads the page so the screens read it from the start.
// What the PRs screen exposes (NEW, the developer adds it): data-testid="pull-auto-merge-state", on a pull
// request's entry (pulls-preview-entry) or in its pane, shown only when the project has auto-merge on, its text
// the auto-merge state, e.g. "Auto-merge on · waiting for checks", or the platform's reason when it refused.

Given('the demo project has auto-merge on', async ({ e2e }) => {
  const folder = e2e.project?.folder;
  expect(folder, 'the demo project has a folder').toBeTruthy();
  const dir = path.join(folder, '.craftorio');
  const file = path.join(dir, 'project.yaml');
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : 'version: 1\n';
  expect(before, 'the demo project\'s manifest sets no auto_merge yet').not.toMatch(/^auto_merge:/m);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, `${before.replace(/\n*$/, '\n')}auto_merge:\n  enabled: true\n  method: squash\n`);
  await e2e.window.reload();
  await e2e.window.waitForLoadState('domcontentloaded');
});

// #621: one step reads a pull request's states, by name (#422's auto-merge step made general, no new definition):
// - "auto-merge": data-testid="pull-auto-merge-state" (#422, above)
// - "review": NEW data-testid="pull-review-state", on a pull request's entry (pulls-preview-entry) or in its pane,
//   on every open pull request: "draft, testing" while it is a draft whose pipeline runs (gh's isDraft), "ready"
//   once it is ready for review (i18n in packages/shared/i18n/en.json and pt-BR.json)
const PULL_STATES = { 'auto-merge': 'pull-auto-merge-state', review: 'pull-review-state' };

Then('the pull request #{int} shows the {word} state {string}', async ({ e2e }, number, kind, text) => {
  const id = PULL_STATES[kind];
  expect(id, `a state of a pull request (${Object.keys(PULL_STATES).join(', ')})`).toBeTruthy();
  const page = e2e.window;
  const pane = await selectPull(page, number);
  const state = pullCard(screen(page), number).getByTestId(id)
    .or(pane.getByTestId(id)).first();
  await expect(state, `the ${kind} state of the pull request #${number}`).toBeVisible({ timeout: READ_TIMEOUT });
  await expect(state).toContainText(text);
});

// ---- #225: the PRs screen (the former Preview) reads the platform's open, merged and closed pull requests ----
//
// What the Preview exposes (the renderer's contract for these steps; pulls-preview.js). #231: it is the PRs
// screen itself, shown on opening "PRs" (no "Preview" tab any more, no Developer / Simulation mode condition):
// - data-testid="pulls-preview"              the Preview's box (exists)
// - data-testid="pulls-preview-state-tab"    NEW: one per state, data-state="open" | "merged" | "closed",
//                                            its text the state's name ("Open", "Merged", "Closed"); inside it
//   data-testid="pulls-preview-count"        NEW: how many pull requests the state holds (the number only)
// - data-testid="pulls-preview-entry"        a pull request of the list (exists), data-number="<n>"; inside a
//                                            merged or closed one
//   data-testid="pulls-preview-closed-by"    NEW: "Merged by <login> · <age>" (or "Closed · <age>"), the age in
//                                            the Preview's words ("3 h ago")
// - data-testid="pulls-preview-search"       NEW: the text search (an input), it narrows the list as I type
// - data-testid="pulls-preview-empty"        NEW: the list's empty result, "No pull request matches these filters."
// The state tabs and the search may sit in the screen's head (the tools slot), so they are looked for in the
// whole PRs screen; the entries in the Preview's box.

const preview = (page) => screen(page).getByTestId('pulls-preview');
const previewEntries = (page) => preview(page).getByTestId('pulls-preview-entry');
const previewEntry = (page, number) => previewEntries(page).and(page.locator(`[data-number="${number}"]`));
const stateTab = (page, state) => screen(page).getByTestId('pulls-preview-state-tab').and(page.locator(`[data-state="${String(state).toLowerCase()}"]`));
const HOUR = 60 * MINUTE;

// a row of the table → gh's `pr view --json` answer; an open one is ready to merge (#812's fields).
// #226: its detail fields too: body, labels, createdAt and reviews (the PR's side of the timeline); a row with
// `run` "yes" says "Closes #<issue>" and has ana's request for changes before the run's fix round; a row with a
// `read error` carries it as e2eReadError (the fake platform fails that pull request's detail with it)
function pullInState(e2e, row) {
  const number = Number(row.number);
  const state = String(row.state || 'open').trim().toLowerCase();
  expect(['open', 'merged', 'closed'], `a pull request's state (open, merged, closed): "${row.state}"`).toContain(state);
  const open = { ...pullOf(e2e, { ...row, state: 'ready to merge' }), ...detailFieldsOf(row, number) };
  Object.assign(open, changesOf(open)); // #227: its files and commits (CHANGES), for #301 and #302
  if (state === 'open') return open;
  const at = new Date(Date.now() - Number(row['hours ago'] || 1) * HOUR).toISOString();
  const by = String(row.by || '').trim() || 'e2e-owner';
  if (state === 'merged') return { ...open, number, state: 'MERGED', mergeStateStatus: 'UNKNOWN', mergedAt: at, closedAt: at, mergedBy: { login: by }, mergeCommit: { oid: `e2e225merge${number}` } };
  return { ...open, number, state: 'CLOSED', closedAt: at, mergedAt: null, mergedBy: null };
}

// #226: minutes ago of a run's story (writeStoryRunOf) and its pull request's events, in time order
const STORY = { started: 300, gateAsked: 240, gateApproved: 235, opened: 230, changesAsked: 180, fixAsked: 170, fixed: 150, approved: 60, finished: 30 };
const ago = (min) => new Date(Date.now() - min * MINUTE).toISOString();
const issueOf = (number) => 3000 + number;
const yes = (cell) => /^yes$/i.test(String(cell || '').trim());

function detailFieldsOf(row, number) {
  const run = yes(row.run);
  const labels = String(row.labels || '').split(',').map((l) => l.trim()).filter(Boolean).map((name) => ({ name }));
  const review = (state, min, body) => ({ id: `PRR_${number}_${min}`, author: { login: 'ana' }, state, body, submittedAt: ago(min) });
  const reviews = run
    ? [review('CHANGES_REQUESTED', STORY.changesAsked, 'Please answer 503 while the database is down.'), review('APPROVED', STORY.approved, '')]
    : [review('APPROVED', 20, '')];
  const readError = String(row['read error'] || '').trim();
  return {
    body: run ? `Closes #${issueOf(number)}. ${row.title}.` : `${row.title}.`,
    labels,
    createdAt: ago(run ? STORY.opened : 120),
    reviews,
    reviewRequests: [],
    ...(readError ? { e2eReadError: readError } : {}),
  };
}

// ---- #227: a pull request's files and commits, in gh's vocabulary ----------------------------------------
//
// CHANGES[number]: its commits, oldest first, each { oid, message, author, min (minutes ago), ci (gh's check
// conclusion), files: [{ path, status, additions, deletions, hunks }] }, the pull request's files as the platform
// shows them (its whole diff: `files`, same shape) and the owner's review (e2e-owner) on one of its commits. A
// hunk is { old, new (first line numbers), lines: [[' ' | '+' | '-', text]] }: the patch is built from it.
// The fake platform (features/support/electron-main.js) answers gh pr view and the REST reads from these fields:
// files / commits / reviews (gh pr view's), e2eFiles (REST pulls/<n>/files) and each commit's e2eCi / e2eFiles.

const lines = (n, text) => Array.from({ length: n }, (_, i) => text(i + 1));
const added = (texts) => ({ old: 0, new: 1, lines: texts.map((t) => ['+', t]) });
const patchOf = (hunks) => hunks.map((h) => {
  const olds = h.lines.filter(([k]) => k !== '+').length;
  const news = h.lines.filter(([k]) => k !== '-').length;
  return [`@@ -${olds ? h.old : 0},${olds} +${news ? h.new : 0},${news} @@`, ...h.lines.map(([k, t]) => `${k}${t}`)].join('\n');
}).join('\n');

const HEALTH_V1 = [
  "const express = require('express');", '', 'const router = express.Router();', '',
  "router.get('/', (req, res) => {", "  res.json({ status: 'ok' });", '});', '',
  ...lines(11, (i) => `// probe ${i}: answered by the health endpoint`), 'module.exports = router;',
]; // 20 lines
const HEALTH_FIX = ["router.get('/', async (req, res) => {", '  const up = await req.app.locals.db.ping();', "  if (!up) return res.status(503).json({ status: 'down' });", "  res.json({ status: 'ok' });", '  return undefined;', '// the database answers within 2 s'];
const HEALTH_V2 = [...HEALTH_V1.slice(0, 4), ...HEALTH_FIX, ...HEALTH_V1.slice(6)]; // 24 lines
const APP_HUNKS = [{ old: 1, new: 1, lines: [
  [' ', "const express = require('express');"], [' ', "const orders = require('./orders');"], ['+', "const health = require('./health');"], [' ', ''],
  [' ', 'const app = express();'], [' ', "app.use('/orders', orders);"], ['-', 'app.listen(3000);'], ['+', "app.use('/health', health);"], ['+', 'app.listen(process.env.PORT ?? 3000);'],
] }];
// 1200 lines: the large diff (over the engine's 1000-line limit, so pulls:detail leaves it out of its diffs and the
// details load it per file through pulls:files)
const REPORT = ['[', ...lines(1198, (i) => `  "probe ${i + 1}"${i < 1198 ? ',' : ''}`), ']'];
const ORDERS_D1 = [{ old: 10, new: 10, lines: [...lines(4, (i) => ['-', `  return db.orders.all(); // ${i}`]), ...lines(30, (i) => ['+', `  const page${i} = paginate(db.orders, ${i});`])] }];
const ORDERS_D2 = [{ old: 20, new: 20, lines: [['-', '  const size = 50;'], ['-', '  const max = 500;'], ['+', '  const size = settings.pageSize;'], ['+', '  const max = settings.maxPages * size;']] }];
const ORDERS_ALL = [{ old: 10, new: 10, lines: [...lines(6, (i) => ['-', `  return db.orders.all(); // ${i}`]), ...lines(32, (i) => ['+', `  const page${i} = paginate(db.orders, ${i});`])] }];
const SETTINGS_D2 = [{ old: 4, new: 4, lines: lines(5, (i) => ['+', `  pageSize${i === 1 ? '' : i}: 50,`]) }];
const ORDERS_TEST = [added(lines(25, (i) => `test('page ${i}', () => expect(page(${i})).toBeTruthy());`))];

const file = (p, status, additions, deletions, hunks) => ({ path: p, status, additions, deletions, hunks });
const CHANGES = {
  301: {
    commits: [
      { oid: 'c1e2e227301', message: 'Add the /health endpoint', author: 'e2e-owner', min: 240, ci: 'SUCCESS', files: [file('src/health.js', 'added', 20, 0, [added(HEALTH_V1)]), file('src/app.js', 'modified', 3, 1, APP_HUNKS)] },
      { oid: 'c2e2e227301', message: 'Test the /health endpoint', author: 'e2e-owner', min: 235, ci: 'FAILURE', files: [file('test/health.test.js', 'added', 40, 0, [added(lines(40, (i) => `test('health ${i}', () => {});`))]), file('fixtures/health-report.json', 'added', REPORT.length, 0, [added(REPORT)])] },
      // the fix round's commit (writeStoryRunOf's pr.fix `fixed` names it)
      { oid: 'e2e226fix301', message: 'Answer 503 while the database is down', author: 'e2e-owner', min: 155, ci: 'SUCCESS', files: [file('src/health.js', 'modified', 6, 2, [{ old: 5, new: 5, lines: [['-', HEALTH_V1[4]], ['-', HEALTH_V1[5]], ...HEALTH_FIX.map((t) => ['+', t])] }])] },
    ],
    files: [
      file('src/app.js', 'modified', 3, 1, APP_HUNKS),
      file('src/health.js', 'added', 24, 0, [added(HEALTH_V2)]),
      file('test/health.test.js', 'added', 40, 0, [added(lines(40, (i) => `test('health ${i}', () => {});`))]),
      file('fixtures/health-report.json', 'added', REPORT.length, 0, [added(REPORT)]),
    ],
    ownerReview: null,
  },
  302: {
    commits: [
      { oid: 'd1e2e227302', message: 'Paginate the orders list', author: 'maria', min: 180, ci: 'SUCCESS', files: [file('src/orders.js', 'modified', 30, 4, ORDERS_D1), file('test/orders.test.js', 'added', 25, 0, ORDERS_TEST)] },
      { oid: 'd2e2e227302', message: 'Read the page size from the settings', author: 'maria', min: 60, ci: 'SUCCESS', files: [file('src/orders.js', 'modified', 2, 2, ORDERS_D2), file('src/settings.js', 'modified', 5, 0, SETTINGS_D2)] },
    ],
    files: [
      file('src/orders.js', 'modified', 32, 6, ORDERS_ALL),
      file('src/settings.js', 'modified', 5, 0, SETTINGS_D2),
      file('test/orders.test.js', 'added', 25, 0, ORDERS_TEST),
    ],
    // e2e-owner asks for changes on the first commit, 2 h ago: "Since my review" is the second commit
    ownerReview: { min: 120, state: 'CHANGES_REQUESTED', body: 'Keep the page size in the settings.', on: 'd1e2e227302' },
  },
};

const CHANGE_TYPES = { added: 'ADDED', modified: 'MODIFIED', removed: 'DELETED', renamed: 'RENAMED' };
const restFile = (f) => ({ filename: f.path, status: f.status, additions: f.additions, deletions: f.deletions, changes: f.additions + f.deletions, patch: patchOf(f.hunks) });

// a pull's #227 fields: gh pr view's files, commits, changedFiles and reviews (the owner's review added, each review
// on a commit), the REST files (e2eFiles); none for a pull request without CHANGES
function changesOf(pull) {
  const c = CHANGES[pull.number];
  if (!c) return {};
  const head = c.commits[c.commits.length - 1].oid;
  const commitAt = (oid) => c.commits.find((x) => x.oid === oid);
  const onCommit = (r) => ({ ...r, commit: { oid: [...c.commits].reverse().find((x) => x.min >= (Date.now() - Date.parse(r.submittedAt)) / MINUTE)?.oid || head } });
  const owner = c.ownerReview && { id: `PRR_${pull.number}_owner`, author: { login: 'e2e-owner' }, state: c.ownerReview.state, body: c.ownerReview.body, submittedAt: ago(c.ownerReview.min), commit: { oid: commitAt(c.ownerReview.on).oid } };
  const reviews = [...(pull.reviews || []).map(onCommit), ...(owner ? [owner] : [])].sort((a, b) => Date.parse(a.submittedAt) - Date.parse(b.submittedAt));
  return {
    changedFiles: c.files.length,
    additions: c.files.reduce((n, f) => n + f.additions, 0),
    deletions: c.files.reduce((n, f) => n + f.deletions, 0),
    files: c.files.map((f) => ({ path: f.path, additions: f.additions, deletions: f.deletions, changeType: CHANGE_TYPES[f.status] })),
    e2eFiles: c.files.map(restFile),
    commits: c.commits.map((x) => ({
      oid: x.oid,
      messageHeadline: x.message,
      messageBody: '',
      authors: [{ login: x.author, name: x.author }],
      authoredDate: ago(x.min),
      committedDate: ago(x.min),
      e2eCi: x.ci,
      e2eFiles: x.files.map(restFile),
    })),
    reviews,
    latestReviews: owner ? [...(pull.latestReviews || []), { author: owner.author, state: owner.state, submittedAt: owner.submittedAt, commit: owner.commit }] : pull.latestReviews,
  };
}

// The run of Feature (Remote, Validated) that opened the pull request, with a gate and a fix round (#226): its
// events are the run's side of the details' timeline. Remembered in e2e.pullRuns[number] = { runId, issue,
// gates: { <step id>: <answered at> } }
function writeStoryRunOf(e2e, pull) {
  const startedAt = ago(STORY.started);
  const stamp = startedAt.replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const runId = `${stamp}-pr${pull.number}`;
  const runDir = path.join(e2e.scratch, 'workspace', 'runs', runId);
  const { name: workflow, file } = workflows.FEATURE;
  const inputs = { ...workflows.REMOTE, ...workflows.VALIDATED };
  const number = issueOf(pull.number);
  const issue = { number, url: `${e2e.project.repo}/issues/${number}`, title: pull.title, body: `A small change for the scenarios of #226: ${pull.title}.`, knownPullRequests: [] };
  const summary = {
    run_id: runId, workflow, project_id: e2e.project.id, status: 'success', mock: false, started_at: startedAt, finished_at: ago(STORY.finished), inputs, issues: [issue], sessions: [],
  };
  const gate = 'developer_check';
  const fix = { step_id: 'pr_monitor', url: pull.url, round: 1, ids: [`review:PRR_${pull.number}_${STORY.changesAsked}`], note: '', requests: [{ kind: 'changes_requested', author: 'ana' }] };
  const events = [
    { ts: startedAt, type: 'workflow.started', workflow, file, project_id: e2e.project.id, inputs, issues: [issue], mock: false, run_dir: runDir },
    { ts: ago(STORY.gateAsked), type: 'step.started', step_id: gate, step_type: 'human_approval' },
    { ts: ago(STORY.gateAsked), type: 'approval.requested', step_id: gate, approval_id: `gate-${gate}-226`, message: 'The developer finished the implementation. Try it before the review and the tests run.' },
    { ts: ago(STORY.gateApproved), type: 'approval.resolved', step_id: gate, approval_id: `gate-${gate}-226`, choice: 'continue', by: 'e2e-owner', wait_ms: (STORY.gateAsked - STORY.gateApproved) * MINUTE },
    { ts: ago(STORY.gateApproved), type: 'step.finished', step_id: gate, duration_ms: (STORY.gateAsked - STORY.gateApproved) * MINUTE },
    { ts: ago(STORY.gateApproved), type: 'step.started', step_id: 'pr_open', step_type: 'action' },
    { ts: ago(STORY.opened), type: 'step.finished', step_id: 'pr_open', duration_ms: (STORY.gateApproved - STORY.opened) * MINUTE, output: { pr_url: pull.url, pr_number: pull.number } },
    { ts: ago(STORY.opened), type: 'step.started', step_id: 'pr_monitor', step_type: 'pr_monitor' },
    { ts: ago(STORY.fixAsked), type: 'pr.fix', ...fix, status: 'requested', by: 'e2e-owner' },
    { ts: ago(STORY.fixed), type: 'pr.fix', ...fix, status: 'fixed', commit: `e2e226fix${pull.number}`, tokens: 12400 },
    { ts: ago(STORY.finished), type: 'step.finished', step_id: 'pr_monitor', duration_ms: (STORY.opened - STORY.finished) * MINUTE, output: { state: 'open', url: pull.url } },
    { ts: ago(STORY.finished), type: 'workflow.finished', status: 'success', summary },
  ];
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'events.jsonl'), `${events.map((e, i) => JSON.stringify({ seq: i + 1, run_id: runId, ...e })).join('\n')}\n`);
  fs.writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify(summary));
  (e2e.pullRuns ||= {})[pull.number] = { runId, issue: number, gates: { [gate]: events[3].ts } };
}

// | number | title | author | state (open / merged / closed) | by (who merged it) | hours ago (when) |
// #226, optional: | labels (comma-separated) | run (yes: a run opened it) | read error (its detail fails with it) |
async function seedPullsInState(e2e, table) {
  const rows = table.hashes();
  const pulls = rows.map((row) => pullInState(e2e, row));
  writePulls(e2e, pulls);
  rows.forEach((row, i) => { if (yes(row.run)) writeStoryRunOf(e2e, pulls[i]); });
  e2e.pulls = pulls;
  await reloadWithPulls(e2e);
}

Given('the app is open with these pull requests on the platform:', async ({ e2e }, table) => {
  await e2e.open({ env: { CRAFTORIO_E2E_PR_FILE: PR_FILE } });
  await seedPullsInState(e2e, table);
});

// ---- #230: the same screen on a GitLab project's merge requests ----------------------------------------
//
// The demo project's remote becomes https://gitlab.com/example/demo-app (its platform is the remote's:
// packages/shared/platforms, gitlab.js), so the screen reads its merge requests through glab. The scenario's
// requests are written in the same PR file and the same vocabulary as on GitHub (gh's fields, each url GitLab's
// …/-/merge_requests/<n>), so #227's files and commits and #228's review threads are reused as they are; the fake
// platform (features/support/electron-main.js) answers glab's commands from it, in GitLab's vocabulary (the feature's
// comment lists them).
const GITLAB_REPO = 'https://gitlab.com/example/demo-app';

function moveProjectToGitLab(e2e) {
  const root = path.join(__dirname, '..', '..');
  const workspace = require(path.join(root, 'packages', 'engine', 'domains', 'workspace', 'workspace'));
  const projects = require(path.join(root, 'packages', 'engine', 'domains', 'project', 'projects'));
  const ws = workspace.setupWorkspace(path.join(e2e.scratch, 'workspace'), { persist: false });
  const project = projects.updateProject(ws.projects, e2e.project.id, { repo: GITLAB_REPO });
  e2e.project = { ...e2e.project, ...project, repo: GITLAB_REPO };
  e2e.platform = 'gitlab';
}

// the same table as "the app is open with these pull requests on the platform:" (number, title, author, state, by,
// hours ago, labels, run, read error), on a project whose remote is on GitLab
Given('the app is open on a GitLab project with these merge requests:', async ({ e2e }, table) => {
  await e2e.open({ env: { CRAFTORIO_E2E_PR_FILE: PR_FILE } });
  moveProjectToGitLab(e2e);
  await seedPullsInState(e2e, table);
});

// the screen's heading (h1) reads the platform's word ("MRs"), and nothing shown on it (nor the heading's tooltip)
// says "pull request" or "PR": GitLab's words are "merge request" / "MR" (!<n> for a request's number). The screen's
// tabs ("Merge requests" for the default one), its empty and loading texts, the Preview's list and the details
// all follow the platform (menuLabel(currentPlatform()), the adapter's request noun).
Then('the PRs screen is titled {string} and speaks of merge requests, never of pull requests', async ({ e2e }, title) => {
  const page = e2e.window;
  await expect(screen(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
  const heading = screen(page).getByRole('heading', { level: 1 });
  await expect(heading).toHaveText(title, { timeout: READ_TIMEOUT });
  await expect(heading).not.toHaveAttribute('title', /pull request|\bPRs?\b/i);
  const shown = async () => (await screen(page).innerText()).replace(/\s+/g, ' ');
  // (an issue's "#<n>" is GitLab's word too: only the request's words are checked)
  // (a branch name such as "e2e/pr-301" is data, not wording: a "pr" glued to "/" or "-" is not the word)
  await expect.poll(async () => (await shown()).match(/[^.]{0,40}(pull requests?|(?<![\w/-])PRs?\b(?!-))[^.]{0,40}/i)?.[0] || null, {
    timeout: READ_TIMEOUT, message: 'the screen shows no "pull request" nor "PR"',
  }).toBeNull();
});

Then('the Preview\'s state tabs read:', async ({ e2e }, table) => {
  const page = e2e.window;
  for (const row of table.hashes()) {
    const tab = stateTab(page, row.state);
    await expect(tab, `the Preview's "${row.state}" tab`).toBeVisible({ timeout: READ_TIMEOUT });
    await expect(tab).toContainText(row.state);
    await expect(tab.getByTestId('pulls-preview-count'), `the count of the "${row.state}" tab`).toHaveText(String(row.count), { timeout: READ_TIMEOUT });
  }
});

// from a pull request's details (#226) it goes back to the list first
When('I open the Preview\'s {string} tab', async ({ e2e }, state) => {
  await backToList(e2e.window);
  await stateTab(e2e.window, state).click({ timeout: READ_TIMEOUT });
});

async function expectPreviewLists(page, numbers) {
  await expect(preview(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
  const listed = async () => (await previewEntries(page).evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-number'))))).sort((x, y) => x - y);
  await expect.poll(listed, { timeout: READ_TIMEOUT }).toEqual([...numbers].sort((x, y) => x - y));
}

Then('the Preview lists only the pull requests #{int} and #{int}', async ({ e2e }, a, b) => {
  await expectPreviewLists(e2e.window, [a, b]);
});

Then('the Preview lists only the pull request #{int}', async ({ e2e }, n) => {
  await expectPreviewLists(e2e.window, [n]);
});

Then('the Preview lists no pull request', async ({ e2e }) => {
  await expectPreviewLists(e2e.window, []);
});

Then('the pull request #{int} in the Preview says it was merged by {string} {int} hours ago', async ({ e2e }, number, who, hours) => {
  const page = e2e.window;
  const entry = previewEntry(page, number);
  await expect(entry, `the pull request #${number} in the Preview`).toHaveCount(1, { timeout: READ_TIMEOUT });
  const title = e2e.pulls?.find((p) => p.number === number)?.title;
  if (title) await expect(entry).toContainText(title);
  const closed = entry.getByTestId('pulls-preview-closed-by');
  await expect(closed).toBeVisible({ timeout: READ_TIMEOUT });
  await expect(closed).toContainText(/\bMerged\b/);
  await expect(closed).toContainText(new RegExp(`\\bby\\s+${escapeRe(who)}\\b`));
  await expect(closed).toContainText(new RegExp(`\\b${hours}\\s*(h|hours?)\\s+ago\\b`));
});

When('I search the Preview for {string}', async ({ e2e }, text) => {
  const search = screen(e2e.window).getByTestId('pulls-preview-search');
  await expect(search).toBeVisible({ timeout: READ_TIMEOUT });
  await search.fill(text);
});

Then('the Preview says no pull request matches', async ({ e2e }) => {
  const empty = preview(e2e.window).getByTestId('pulls-preview-empty');
  await expect(empty).toBeVisible({ timeout: READ_TIMEOUT });
  await expect(empty).toContainText(/no pull request matches/i);
});

// ---- #226: a pull request's details (pulls:detail) -------------------------------------------------------
//
// What the details expose (the renderer's contract for these steps; pulls-preview.js detailsHtml):
// - data-testid="pulls-preview-details"      the selected pull request's "PR details" button (exists)
// - the details' "← Preview list" button      a button whose name starts with "←" (exists)
// - data-testid="pull-detail-head"           NEW: the header: the title, the body, the labels and reviewers; in it
//   data-testid="pull-detail-label"          NEW: one per label, its name
//   data-testid="pull-detail-reviewer"       NEW: one per reviewer, its login (and its review state)
//   the "GitHub ↗" link                       a link whose name starts with "GitHub", href the pull request's URL
// - data-testid="pull-detail-run"            NEW: the run that opened it, absent for a pull request no run opened;
//                                            data-run-id="<run id>", its text has the workflow and "#<issue>"; in it
//   data-testid="pull-detail-gate"           NEW: one per gate, data-status="approved | passed | failed | waiting",
//                                            data-at="<ISO time>", its text the gate's name and who
//   data-testid="pull-detail-fix-rounds"     NEW: "<used> of <max>" fix rounds
// - data-testid="pull-detail-timeline"       NEW: the run's and the pull request's events in time order; in it
//   data-testid="pull-detail-event"          NEW: one per event, data-kind="run_started | gate | opened | checks |
//                                            review | fix_round | commit | comment" (mock-data.js's kinds)
//   data-testid="pull-detail-actor"          NEW: inside each event, who did it
// - data-testid="pull-detail-error"          NEW: the details of a pull request that cannot be read: why (the
//                                            platform's message), role="alert"

const detailHead = (page) => preview(page).getByTestId('pull-detail-head');
const detailRun = (page) => preview(page).getByTestId('pull-detail-run');
const backButton = (page) => preview(page).getByRole('button', { name: /^←/ });

// from the details (or the review) back to the Preview's list; nothing to do on the list
async function backToList(page) {
  if (await backButton(page).first().isVisible().catch(() => false)) {
    await backButton(page).first().click();
    if (await backButton(page).first().isVisible().catch(() => false)) await backButton(page).first().click(); // review → details → list
  }
}

When('I open the details of the pull request #{int} in the Preview', async ({ e2e }, number) => {
  const page = e2e.window;
  await expect(preview(page)).toBeVisible({ timeout: LOAD_TIMEOUT });
  await backToList(page);
  const entry = previewEntry(page, number);
  await expect(entry, `the pull request #${number} in the Preview`).toHaveCount(1, { timeout: READ_TIMEOUT });
  await entry.click();
  await preview(page).getByTestId('pulls-preview-details').click({ timeout: READ_TIMEOUT });
  await expect(backButton(page).first()).toBeVisible({ timeout: READ_TIMEOUT });
});

// | title | body | labels (comma-separated) | reviewers (comma-separated) | GitHub or GitLab (the link's URL, the link
// named after the platform: "GitHub ↗" / "GitLab ↗", #230) |, one per row
Then('the pull request\'s details read:', async ({ e2e }, table) => {
  const page = e2e.window;
  const want = table.rowsHash();
  const head = detailHead(page);
  await expect(head).toBeVisible({ timeout: READ_TIMEOUT });
  const list = (cell) => String(cell || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (want.title) await expect(head).toContainText(want.title);
  if (want.body) await expect(head).toContainText(want.body, { timeout: READ_TIMEOUT });
  for (const label of list(want.labels)) await expect(head.getByTestId('pull-detail-label').filter({ hasText: label }), `the label "${label}"`).toHaveCount(1);
  for (const who of list(want.reviewers)) await expect(head.getByTestId('pull-detail-reviewer').filter({ hasText: who }), `the reviewer "${who}"`).toHaveCount(1);
  for (const platform of ['GitHub', 'GitLab']) {
    if (!want[platform]) continue;
    const link = preview(page).getByRole('link', { name: new RegExp(`^${platform}`) }).first();
    await expect(link, `the "${platform}" link`).toBeVisible();
    await expect(link).toHaveAttribute('href', want[platform]);
    const other = platform === 'GitHub' ? 'GitLab' : 'GitHub';
    await expect(preview(page).getByRole('link', { name: new RegExp(`^${other}`) }), `no "${other}" link`).toHaveCount(0);
  }
});

// | gate | status | by |: the gate's name in words ("developer check" for developer_check); data-at is when it was
// answered in the run's events
Then('the details show the run that opened the pull request, workflow {string} for the issue #{int}, {int} of {int} fix rounds used, and its gates:', async ({ e2e }, workflow, issue, used, max, table) => {
  const page = e2e.window;
  const run = detailRun(page);
  await expect(run, 'the run panel').toBeVisible({ timeout: READ_TIMEOUT });
  const seeded = Object.values(e2e.pullRuns || {}).find((r) => r.issue === issue);
  if (seeded) await expect(run).toHaveAttribute('data-run-id', seeded.runId);
  await expect(run).toContainText(new RegExp(`\\b${escapeRe(workflow)}\\b`, 'i'));
  await expect(run).toContainText(`#${issue}`);
  await expect(run.getByTestId('pull-detail-fix-rounds')).toContainText(new RegExp(`\\b${used}\\s*(of|/)\\s*${max}\\b`));
  for (const row of table.hashes()) {
    const name = new RegExp(row.gate.trim().split(/[\s_]+/).map(escapeRe).join('[\\s_-]+'), 'i');
    const gate = run.getByTestId('pull-detail-gate').filter({ hasText: name });
    await expect(gate, `the gate "${row.gate}"`).toHaveCount(1);
    await expect(gate).toHaveAttribute('data-status', row.status.trim());
    await expect(gate).toContainText(row.by.trim());
    await expect(gate).toHaveAttribute('data-at', /^\d{4}-\d{2}-\d{2}T/);
    const answered = seeded?.gates?.[row.gate.trim().toLowerCase().replace(/[\s-]+/g, '_')];
    if (answered) expect(Math.abs(Date.parse(await gate.getAttribute('data-at')) - Date.parse(answered)), `the gate "${row.gate}" says when it was answered`).toBeLessThan(MINUTE);
  }
});

Then('the details show no run', async ({ e2e }) => {
  const page = e2e.window;
  await expect(detailHead(page)).toBeVisible({ timeout: READ_TIMEOUT });
  await expect(preview(page).getByTestId('pull-detail-timeline')).toBeVisible({ timeout: READ_TIMEOUT });
  await expect(detailRun(page)).toHaveCount(0);
  await expect(preview(page).getByTestId('pull-detail-gate')).toHaveCount(0);
});

// ---- #421: Craftorio's review of a person's pull request, in its details ------------------------------------
//
// What the details expose (the renderer's contract for these steps):
// - data-testid="pull-craftorio-review"      NEW: Craftorio's review of the pull request, absent when Craftorio did not
//                                            review it (a pull request a run opened has none); its text has the status
//                                            ("approved", "changes requested", "running"), the score and the owner's
//                                            threshold, and the review's cost and budget in dollars ("$0.40", "$2.00")
// The platform's side: the pull request's record in the PR file (CRAFTORIO_E2E_PR_FILE) carries
// craftorioReview: { status: 'approved' | 'changes_requested' | 'running', score, threshold, costUsd, budgetUsd }; the
// fake platform (features/support/electron-main.js) answers `gh pr list` / `gh pr view` with the whole record, so the
// pull item the screen reads has it as it is.

const REVIEW_STATUSES = { approved: 'approved', 'changes requested': 'changes_requested', running: 'running' };
const craftorioReview = (page) => preview(page).getByTestId('pull-craftorio-review');
const dollars = (text) => {
  const m = /^\$(\d+(?:\.\d+)?)$/.exec(String(text || '').trim());
  expect(m, `an amount in dollars ("$0.40"): "${text}"`).toBeTruthy();
  return Number(m[1]);
};

Given('Craftorio reviewed the pull request #{int} as {string} with score {int} of {int}, costing {string} of {string}', async ({ e2e }, number, status, score, threshold, cost, budget) => {
  const key = REVIEW_STATUSES[status.trim().toLowerCase()];
  expect(key, `a review status (${Object.keys(REVIEW_STATUSES).join(', ')}): "${status}"`).toBeTruthy();
  editPull(e2e, number, (p) => ({ ...p, craftorioReview: { status: key, score, threshold, costUsd: dollars(cost), budgetUsd: dollars(budget) } }));
});

Then('the details show Craftorio\'s review {string}, score {int} of {int}, costing {string} of {string}', async ({ e2e }, status, score, threshold, cost, budget) => {
  const page = e2e.window;
  await expect(detailHead(page)).toBeVisible({ timeout: READ_TIMEOUT });
  const review = craftorioReview(page);
  await expect(review, 'Craftorio\'s review').toBeVisible({ timeout: READ_TIMEOUT });
  await expect(review).toContainText(new RegExp(escapeRe(status.trim()).replace(/\s+/g, '[\\s_-]+'), 'i'));
  await expect(review, 'the score').toContainText(new RegExp(`(?<![\\d.])${score}(?![\\d.])`));
  await expect(review, 'the threshold').toContainText(new RegExp(`(?<![\\d.])${threshold}(?![\\d.])`));
  await expect(review, 'the cost').toContainText(cost.trim());
  await expect(review, 'the budget').toContainText(budget.trim());
});

Then('the details show no Craftorio review', async ({ e2e }) => {
  const page = e2e.window;
  await expect(detailHead(page)).toBeVisible({ timeout: READ_TIMEOUT });
  await expect(preview(page).getByTestId('pull-detail-timeline')).toBeVisible({ timeout: READ_TIMEOUT });
  await expect(craftorioReview(page)).toHaveCount(0);
});

// | event (run started, gate, opened, checks, review, fix round, commit, comment) | actor (empty: any) |: these
// events appear in this order (other events may sit between them), each with its actor
Then('the details\' timeline holds, in time order:', async ({ e2e }, table) => {
  const page = e2e.window;
  const timeline = preview(page).getByTestId('pull-detail-timeline');
  await expect(timeline).toBeVisible({ timeout: READ_TIMEOUT });
  const want = table.hashes().map((r) => ({ kind: r.event.trim().toLowerCase().replace(/\s+/g, '_'), actor: String(r.actor || '').trim() }));
  const events = timeline.getByTestId('pull-detail-event');
  const read = async () => events.evaluateAll((els) => els.map((el) => ({
    kind: el.getAttribute('data-kind'),
    actor: (el.querySelector('[data-testid="pull-detail-actor"]')?.textContent || '').trim(),
  })));
  // the wanted events as a subsequence of the shown ones, in order
  const matches = (shown) => {
    let i = 0;
    for (const e of shown) if (i < want.length && e.kind === want[i].kind && e.actor && (!want[i].actor || e.actor.includes(want[i].actor))) i++;
    return i === want.length;
  };
  await expect.poll(async () => matches(await read()), { timeout: READ_TIMEOUT, message: `the timeline holds ${JSON.stringify(want)} in this order` }).toBe(true);
  const shown = await read();
  expect(shown.filter((e) => !e.actor), 'every event says who did it').toEqual([]);
});

Then('the details say the pull request cannot be read: {string}', async ({ e2e }, why) => {
  const page = e2e.window;
  const error = preview(page).getByTestId('pull-detail-error');
  await expect(error).toBeVisible({ timeout: READ_TIMEOUT });
  await expect(error).toHaveAttribute('role', 'alert');
  await expect(error).toContainText(why);
  await expect(detailRun(page)).toHaveCount(0);
  await expect(preview(page).getByTestId('pull-detail-timeline')).toHaveCount(0);
});

// ---- #227: a pull request's Files changed and Commits tabs -----------------------------------------------
//
// What the details expose (the renderer's contract for these steps; pulls-preview.js):
// - the inspector's tabs, role="tab", named "Files changed" and "Commits" (a count badge may follow the name),
//   aria-selected="true" on the open one
// - the "Since my review" / "All changes" toggle: buttons with aria-pressed, shown with the Files changed and
//   Commits tabs (in the Preview's box or the screen's head), "All changes" pressed when the details open
// - data-testid="pull-file"                   NEW: one per file of the list, data-path="<path>", data-status="added |
//                                             modified | removed | renamed", data-viewed="true | false"; its text
//                                             has the path, "+<additions>" and "-<deletions>" (or "−"); a click
//                                             opens its diff
//   data-testid="pull-file-viewed"            NEW: in each file's row, the checkbox of the owner's mark
//                                             (pulls:viewed), data-path="<path>"
// - data-testid="pull-diff"                   NEW: the open file's diff, data-path="<path>"; in it
//   data-testid="pull-diff-line"              NEW: one per line, data-kind="context | add | del", data-old and
//                                             data-new (its numbers, empty on the side with none), the line's code
//                                             in its text
// - data-testid="pull-commit"                 NEW: one per commit of the Commits tab, oldest first, data-sha,
//                                             data-ci="passed | failed | running"; its text has the message, the
//                                             author, its age ("4 h ago") and its CI status; a click shows only
//                                             that commit's files in Files changed
// (the same data-testids as fronts/build/test/run-pull-requests/renderer-pulls-files-227.test.js)

const detailFiles = (page) => preview(page).getByTestId('pull-file');
const detailFile = (page, p) => detailFiles(page).and(page.locator(`[data-path="${p}"]`));
const detailDiff = (page, p) => preview(page).getByTestId('pull-diff').and(page.locator(`[data-path="${p}"]`));
const detailCommits = (page) => preview(page).getByTestId('pull-commit');
const CHANGE_KINDS = { added: 'add', removed: 'del', context: 'context' };

// a tab ("Files changed", "Commits") or a toggle ("Since my review", "All changes") of the details, by its name;
// #229: the Checks tab (its badge "<passed>/<total>") and a button of the details ("Open a fix run", no pressed state)
When('I choose {string} in the pull request\'s details', async ({ e2e }, name) => {
  const page = e2e.window;
  const re = new RegExp(`^\\s*${escapeRe(name)}(\\s+\\d+(\\s*\\/\\s*\\d+)?)?\\s*$`, 'i');
  const target = screen(page).getByRole('tab', { name: re }).or(screen(page).getByRole('button', { name: re })).filter({ visible: true }).first();
  await expect(target, `"${name}" in the pull request's details`).toBeVisible({ timeout: READ_TIMEOUT });
  // an action button ("Open a fix run") has no selected/pressed state and may leave the screen once clicked
  const hasState = (await target.getAttribute('aria-selected')) != null || (await target.getAttribute('aria-pressed')) != null;
  await target.click();
  if (!hasState) return;
  const chosen = async () => {
    const selected = await target.getAttribute('aria-selected');
    const pressed = await target.getAttribute('aria-pressed');
    return selected === 'true' || pressed === 'true';
  };
  await expect.poll(chosen, { timeout: READ_TIMEOUT, message: `"${name}" is chosen` }).toBe(true);
});

// | file | status | additions | deletions | viewed (yes / no) |: the list holds exactly these files (any order); the
// columns left out are not checked
Then('the details\' files read:', async ({ e2e }, table) => {
  const page = e2e.window;
  const rows = table.hashes();
  const want = rows.map((r) => r.file.trim()).sort();
  const listed = async () => (await detailFiles(page).evaluateAll((els) => els.map((el) => el.getAttribute('data-path')))).sort();
  await expect.poll(listed, { timeout: READ_TIMEOUT, message: 'the files of the details' }).toEqual(want);
  for (const r of rows) {
    const f = detailFile(page, r.file.trim());
    await expect(f).toBeVisible();
    await expect(f).toContainText(r.file.trim());
    if (r.status) await expect(f, `the status of ${r.file}`).toHaveAttribute('data-status', r.status.trim());
    if (r.additions) await expect(f, `the additions of ${r.file}`).toContainText(new RegExp(`\\+\\s*${Number(r.additions)}\\b`));
    if (r.deletions) await expect(f, `the deletions of ${r.file}`).toContainText(new RegExp(`[-−]\\s*${Number(r.deletions)}\\b`));
    if (r.viewed) await expect(f, `${r.file} viewed`).toHaveAttribute('data-viewed', yes(r.viewed) ? 'true' : 'false', { timeout: READ_TIMEOUT });
  }
});

When('I open the file {string} in the details', async ({ e2e }, p) => {
  const page = e2e.window;
  const f = detailFile(page, p);
  await expect(f, `the file ${p} in the details`).toHaveCount(1, { timeout: READ_TIMEOUT });
  await f.click();
  await expect(detailDiff(page, p), `the diff of ${p}`).toBeVisible({ timeout: READ_TIMEOUT });
});

// | line (its number) | change (added / removed / context) | text (the code, trimmed) |: each line is in the diff
Then('the diff of {string} shows these lines:', async ({ e2e }, p, table) => {
  const page = e2e.window;
  const diff = detailDiff(page, p);
  await expect(diff).toBeVisible({ timeout: READ_TIMEOUT });
  const read = async () => diff.getByTestId('pull-diff-line').evaluateAll((els) => els.map((el) => ({
    kind: el.getAttribute('data-kind'),
    number: String(el.getAttribute(el.getAttribute('data-kind') === 'del' ? 'data-old' : 'data-new') || '').trim(),
    text: (el.textContent || '').replace(/\s+/g, ' ').trim(),
  })));
  for (const r of table.hashes()) {
    const kind = CHANGE_KINDS[r.change.trim()];
    expect(kind, `a line's change (${Object.keys(CHANGE_KINDS).join(', ')})`).toBeTruthy();
    const text = r.text.replace(/\s+/g, ' ').trim();
    const found = async () => (await read()).some((l) => l.kind === kind && l.number === String(Number(r.line)) && l.text.includes(text));
    await expect.poll(found, { timeout: READ_TIMEOUT, message: `the diff of ${p} shows the ${r.change} line ${r.line} "${text}"` }).toBe(true);
  }
});

When('I mark the file {string} as viewed', async ({ e2e }, p) => {
  const page = e2e.window;
  const box = preview(page).getByTestId('pull-file-viewed').and(page.locator(`[data-path="${p}"]`));
  await expect(box, `the viewed mark of ${p}`).toBeVisible({ timeout: READ_TIMEOUT });
  await box.click();
  await expect(detailFile(page, p)).toHaveAttribute('data-viewed', 'true', { timeout: READ_TIMEOUT });
});

// in the Commits tab (opened first when its list is not shown), a click on the commit: Files changed then shows
// only that commit's files
When('I choose the commit {string} in the details', async ({ e2e }, message) => {
  const page = e2e.window;
  const row = detailCommits(page).filter({ hasText: message });
  if (!(await row.first().isVisible().catch(() => false))) {
    await screen(page).getByRole('tab', { name: /^\s*Commits(\s+\d+)?\s*$/i }).filter({ visible: true }).first().click({ timeout: READ_TIMEOUT });
  }
  await expect(row, `the commit "${message}" in the details`).toHaveCount(1, { timeout: READ_TIMEOUT });
  await row.click();
});

// | message | author | hours ago | CI (passed / failed / running) |: the Commits tab lists exactly these, in this order
Then('the details\' commits read:', async ({ e2e }, table) => {
  const page = e2e.window;
  const rows = table.hashes();
  const commits = detailCommits(page);
  const shown = async () => (await commits.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
  const inOrder = async () => {
    const texts = await shown();
    return texts.length === rows.length && rows.every((r, i) => texts[i].includes(r.message.trim()));
  };
  await expect.poll(inOrder, { timeout: READ_TIMEOUT, message: `the commits read ${JSON.stringify(rows.map((r) => r.message))} in this order` }).toBe(true);
  for (const [i, r] of rows.entries()) {
    const c = commits.nth(i);
    await expect(c).toContainText(r.author.trim());
    if (r['hours ago']) await expect(c, `the age of "${r.message}"`).toContainText(new RegExp(`(?<!\\d)${Number(r['hours ago'])}\\s*(h|hours?)\\s+ago`));
    if (r.CI) {
      await expect(c, `the CI of "${r.message}"`).toHaveAttribute('data-ci', r.CI.trim());
      await expect(c).toContainText(new RegExp(escapeRe(r.CI.trim()), 'i'));
    }
  }
});

// ---- #228: a pull request's review threads, the review draft and what it sends -----------------------------
//
// What the details and the review expose (the renderer's contract for these steps; pulls-preview.js):
// - data-testid="pr-thread"              NEW: one per review thread of the pull request in the details (every one,
//                                        resolved ones too), data-thread-id="<the platform's thread id>",
//                                        data-path="<file>", data-line="<line>", data-resolved="true | false"; its
//                                        head has "<file>:<line>" and the first comment's author. A resolved one is
//                                        collapsed: its comments are not shown until it is expanded. In it
//   data-testid="pr-thread-resolved"     NEW: the "Resolved" mark of a resolved thread
//   data-testid="pr-thread-comment"      NEW: one per comment of an expanded thread: its author and its text
//   data-testid="pr-agent-round"         NEW: inside a comment that is an agent's answer: "round <n>" (the fix round
//                                        that answered it: the run's pr.fix round whose ids hold the thread, its reply
//                                        posted after that round's "fixed")
//   data-testid="pr-thread-reply"        NEW: the reply's text box (role textbox) of an unresolved thread
//   data-testid="pr-thread-reply-send"   NEW: its "Reply" button; the reply shows in the thread at once
//   data-testid="pr-thread-resolve"      NEW: the "Resolve" button of an unresolved thread; the thread collapses at once
// - the details' "Review files" button   a button whose name starts with "Review files" (exists in the Files tab)
// - data-testid="pr-review-file"         NEW: in the review, one per changed file, data-path="<file>": shows its diff
// - data-testid="pr-diff-line"           NEW: one per line of the shown diff, data-path="<file>", data-line="<new-side
//                                        line>"; in it
//   data-testid="pr-diff-comment"        NEW: its "Comment on line <n>" button (may show on hover)
// - data-testid="pr-comment-composer"    NEW: the comment being written on a line: a role textbox, and
//   data-testid="pr-comment-to-agent"    NEW: "To the agent" (aria-pressed), the comment goes to the agents
//   data-testid="pr-comment-to-github"   NEW: "Straight to GitHub" (aria-pressed), the comment goes to GitHub
//   data-testid="pr-comment-add"         NEW: "Add to the draft"
// - data-testid="pr-review-draft"        NEW: the review draft (kept by the app: it survives closing the screen and a
//                                        reload); in it
//   data-testid="pr-draft-count"         NEW: how many comments the draft holds (the number only)
//   data-testid="pr-draft-comment"       NEW: one per comment, data-path, data-line, data-to="agent | github", its text
//   the review's kind                    radios named "Comment", "Approve", "Request changes"
//   data-testid="pr-publish"             NEW: "Publish on GitHub": the draft's GitHub comments as one review of that
//                                        kind; they leave the draft once posted
//   data-testid="pr-send-agents"         NEW: "Send to the agents": a fix round of the run that opened the pull request
//                                        with the draft's agent comments; they leave the draft once sent (absent on a
//                                        pull request no run opened)
//   data-testid="pr-review-error"        NEW: role="alert": a send the platform refused, its message and that write
//                                        access (permission) is missing; the draft is kept
//
// The platform's side (the feature's comment): the threads are the pull request's reviewThreads in gh's GraphQL
// vocabulary, its changed files `files` (gh pr view --json files) and e2eFiles (the REST pulls/<n>/files answer, with
// each file's patch); the E2E launch records in global.craftorioE2E.prActions { action: 'reply', thread },
// { action: 'resolve', number, thread } and { action: 'review', number, event: 'COMMENT' | 'APPROVE' |
// 'REQUEST_CHANGES', comments: [{ path, line, body }] } for each one the platform accepted; a pull request with
// e2eWriteError refuses them with that message and records nothing.

const REVIEW_KINDS = { Comment: 'COMMENT', Approve: 'APPROVE', 'Request changes': 'REQUEST_CHANGES' };
const NO_WRITE_ACCESS = 'HTTP 403: Resource not accessible by personal access token (https://docs.github.com/rest/pulls/reviews#create-a-review-for-a-pull-request)';
const AT_ONCE = 10000;
const FIX_ASKED_TIMEOUT = 150000;

const prActions = (e2e) => e2e.app.evaluate(() => global.craftorioE2E?.prActions || []);
const threadKey = (author, file, line) => `${author}|${file}|${line}`;
const at = (page, file, line) => page.locator(`[data-path="${file}"][data-line="${line}"]`);
const threadOf = (page, file, line) => preview(page).getByTestId('pr-thread').and(at(page, file, line));
const reviewDraft = (page) => preview(page).getByTestId('pr-review-draft');

// the pull request's file, as pulls.feature's launch wrote it
const readPulls = (e2e) => JSON.parse(fs.readFileSync(path.join(e2e.scratch, PR_FILE), 'utf8'));
function editPull(e2e, number, fn) {
  const answer = readPulls(e2e);
  expect(answer.pulls?.some((p) => p.number === number), `the pull request #${number} this scenario seeded`).toBe(true);
  writePulls(e2e, answer.pulls.map((p) => (p.number === number ? fn(p) : p)));
}

// a changed file of 40 added lines (any line of a thread or a comment is in its diff), in gh's two vocabularies, for a
// thread's file the pull request does not already change
function changedFiles(paths) {
  const patch = `@@ -0,0 +1,40 @@\n${Array.from({ length: 40 }, (_, i) => `+// line ${i + 1}`).join('\n')}`;
  return {
    files: paths.map((p) => ({ path: p, additions: 40, deletions: 0, changeType: 'MODIFIED' })),
    e2eFiles: paths.map((p) => ({ filename: p, status: 'modified', additions: 40, deletions: 0, changes: 40, patch })),
  };
}

// the run's reply on a thread it fixed (run-pr.js replyText), posted by the account the run works with
const agentReply = (number) => `Addressed in e2e226f by an AI agent (craftorio), at the repository owner's request. Resolving this thread is left to the reviewer. (#${number})`;

// | file | line | author | comment | resolved (yes/no) | answered in round (a fix round of the run that opened it, or empty) |
// A thread answered in a round is in that round's pr.fix events (ids, requests) of the run that opened the pull
// request (written by the launch's Given, #226), with the run's reply posted after the round's "fixed".
Given('the pull request #{int} on the platform has these review threads:', async ({ e2e }, number, table) => {
  const rows = table.hashes();
  const known = (e2e.reviewThreads ||= {});
  const threads = rows.map((row, i) => {
    const id = `PRRT_e2e228_${number}_${i + 1}`;
    const line = Number(row.line);
    const url = `${requestUrl(e2e, number)}#discussion_r228${number}${i + 1}`;
    const round = Number(String(row['answered in round'] || '').trim()) || 0;
    known[threadKey(row.author, row.file, line)] = { id, number, body: row.comment };
    const comments = [{ id: `PRRC_e2e228_${number}_${i + 1}`, databaseId: 228000 + i + 1, author: { login: row.author }, authorAssociation: 'COLLABORATOR', body: row.comment, url, createdAt: ago(STORY.changesAsked) }];
    if (round) comments.push({ id: `PRRC_e2e228_${number}_${i + 1}_r${round}`, databaseId: 228100 + i + 1, author: { login: 'e2e-owner' }, authorAssociation: 'OWNER', body: agentReply(number), url: `${url}_r${round}`, createdAt: ago(STORY.fixed - 2) });
    return { id, isResolved: yes(row.resolved), isOutdated: false, path: row.file, line, comments: { nodes: comments }, e2eRound: round, e2eRow: row };
  });
  const permissions = Object.fromEntries(rows.map((r) => [r.author, 'write']));
  // a pull request with #227's files (CHANGES) keeps them; a thread's file it lacks is added as a changed file
  const keepFiles = (p) => {
    const have = new Set((p.files || []).map((f) => f.path));
    const more = changedFiles([...new Set(rows.map((r) => r.file))].filter((f) => !have.has(f)));
    return { files: [...(p.files || []), ...more.files], e2eFiles: [...(p.e2eFiles || []), ...more.e2eFiles] };
  };
  editPull(e2e, number, (p) => ({
    ...p, ...keepFiles(p),
    reviewThreads: threads.map(({ e2eRound, e2eRow, ...t }) => t),
    e2ePermissions: { ...(p.e2ePermissions || {}), ...permissions },
  }));
  // the answered threads join their round in the run's events
  const run = e2e.pullRuns?.[number];
  const answered = threads.filter((t) => t.e2eRound);
  if (!answered.length) return;
  expect(run, `the run that opened the pull request #${number} (its "run" cell is "yes")`).toBeTruthy();
  const file = path.join(e2e.scratch, 'workspace', 'runs', run.runId, 'events.jsonl');
  const events = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((e) => {
    const mine = answered.filter((t) => e.type === 'pr.fix' && Number(e.round) === t.e2eRound);
    if (!mine.length) return e;
    return {
      ...e,
      ids: [...(e.ids || []), ...mine.map((t) => t.id)],
      requests: [...(e.requests || []), ...mine.map((t) => ({ kind: 'comment', id: t.id, thread: t.id, author: t.e2eRow.author, file: t.path, line: t.line, body: t.e2eRow.comment }))],
    };
  });
  fs.writeFileSync(file, `${events.map((e) => JSON.stringify(e)).join('\n')}\n`);
});

// | file | line | author | comment | state (open / resolved) | agent's answer ("round <n>" or empty) |: every thread
// shows, an open one with its comment (and the agent's answer marked with its round), a resolved one collapsed
Then('the details show the review threads, the resolved ones collapsed:', async ({ e2e }, table) => {
  const page = e2e.window;
  const rows = table.hashes();
  await expect(preview(page).getByTestId('pr-thread'), 'every review thread').toHaveCount(rows.length, { timeout: READ_TIMEOUT });
  for (const row of rows) {
    const where = `the thread of "${row.author}" on ${row.file}:${row.line}`;
    const thread = threadOf(page, row.file, row.line);
    await expect(thread, where).toHaveCount(1);
    await expect(thread).toContainText(row.author);
    const seeded = e2e.reviewThreads?.[threadKey(row.author, row.file, Number(row.line))];
    if (seeded) await expect(thread).toHaveAttribute('data-thread-id', seeded.id);
    const answer = String(row["agent's answer"] || '').trim();
    if (row.state.trim() === 'resolved') {
      await expect(thread, where).toHaveAttribute('data-resolved', 'true');
      await expect(thread.getByTestId('pr-thread-resolved')).toBeVisible();
      await expect(thread.getByText(row.comment), `${where} is collapsed`).toBeHidden();
      continue;
    }
    await expect(thread, where).toHaveAttribute('data-resolved', 'false');
    await expect(thread.getByTestId('pr-thread-comment').filter({ hasText: row.comment })).toBeVisible();
    if (answer) {
      const round = /(\d+)/.exec(answer)?.[1];
      await expect(thread.getByTestId('pr-agent-round'), `${where}: the agent's answer`).toHaveCount(1);
      await expect(thread.getByTestId('pr-agent-round')).toContainText(new RegExp(`\\bround\\s*${round}\\b`, 'i'));
    } else {
      await expect(thread.getByTestId('pr-agent-round'), `${where}: no agent's answer`).toHaveCount(0);
    }
  }
});

When('I reply {string} on the thread of {string} on {string} line {int}', async ({ e2e }, text, author, file, line) => {
  const thread = threadOf(e2e.window, file, line);
  await expect(thread).toContainText(author, { timeout: READ_TIMEOUT });
  await thread.getByTestId('pr-thread-reply').fill(text);
  await thread.getByTestId('pr-thread-reply-send').click();
});

// shown at once (before any read again), and posted on the platform once
Then('the thread of {string} on {string} line {int} shows my reply {string}, posted on the platform once', async ({ e2e }, author, file, line, text) => {
  const thread = threadOf(e2e.window, file, line);
  await expect(thread.getByTestId('pr-thread-comment').filter({ hasText: text })).toBeVisible({ timeout: AT_ONCE });
  const { id } = e2e.reviewThreads[threadKey(author, file, line)];
  const replies = async () => (await prActions(e2e)).filter((a) => a.action === 'reply' && a.thread === id).length;
  await expect.poll(replies, { timeout: READ_TIMEOUT }).toBeGreaterThan(0);
  expect(await replies(), 'the reply was posted once').toBe(1);
});

When('I resolve the thread of {string} on {string} line {int}', async ({ e2e }, author, file, line) => {
  const thread = threadOf(e2e.window, file, line);
  await expect(thread).toContainText(author, { timeout: READ_TIMEOUT });
  await thread.getByTestId('pr-thread-resolve').click();
});

Then('the thread of {string} on {string} line {int} is collapsed as resolved, resolved on the platform once', async ({ e2e }, author, file, line) => {
  const thread = threadOf(e2e.window, file, line);
  const { id, number, body } = e2e.reviewThreads[threadKey(author, file, line)];
  await expect(thread).toHaveAttribute('data-resolved', 'true', { timeout: AT_ONCE });
  await expect(thread.getByTestId('pr-thread-resolved')).toBeVisible();
  await expect(thread.getByText(body)).toBeHidden();
  const resolved = async () => (await prActions(e2e)).filter((a) => a.action === 'resolve' && a.thread === id).length;
  await expect.poll(resolved, { timeout: READ_TIMEOUT }).toBeGreaterThan(0);
  expect(await resolved(), 'the thread was resolved once').toBe(1);
  expect((await prActions(e2e)).find((a) => a.action === 'resolve' && a.thread === id)).toMatchObject({ number });
});

// from the details (the Files tab's "Review files") or the list's preview
When('I open the review of the pull request', async ({ e2e }) => {
  const page = e2e.window;
  const review = preview(page).getByRole('button', { name: /^Review files/ });
  if (!(await review.first().isVisible().catch(() => false))) await preview(page).getByRole('tab', { name: /^Files\b/ }).click({ timeout: READ_TIMEOUT });
  await review.first().click({ timeout: READ_TIMEOUT });
  await expect(reviewDraft(page)).toBeVisible({ timeout: READ_TIMEOUT });
});

// for "GitHub" (straight to GitHub) or "the agents" (to the agent)
When('I comment on {string} line {int} for {string}: {string}', async ({ e2e }, file, line, to, body) => {
  const page = e2e.window;
  const target = { GitHub: 'github', 'the agents': 'agent' }[to];
  expect(target, `a comment's target ("GitHub" or "the agents"): "${to}"`).toBeTruthy();
  const row = preview(page).getByTestId('pr-diff-line').and(at(page, file, line));
  if (!(await row.count())) await preview(page).getByTestId('pr-review-file').and(page.locator(`[data-path="${file}"]`)).click({ timeout: READ_TIMEOUT });
  await expect(row, `${file} line ${line} in the diff`).toHaveCount(1, { timeout: READ_TIMEOUT });
  await row.hover();
  await row.getByTestId('pr-diff-comment').click();
  const composer = preview(page).getByTestId('pr-comment-composer');
  await expect(composer).toBeVisible({ timeout: READ_TIMEOUT });
  const choice = composer.getByTestId(`pr-comment-to-${target}`);
  await choice.click();
  await expect(choice).toHaveAttribute('aria-pressed', 'true');
  await composer.getByRole('textbox').fill(body);
  await composer.getByTestId('pr-comment-add').click();
  const added = reviewDraft(page).getByTestId('pr-draft-comment').and(at(page, file, line));
  await expect(added).toContainText(body, { timeout: AT_ONCE });
  await expect(added).toHaveAttribute('data-to', target);
  (e2e.draftComments ||= {})[`${file}|${line}`] = body;
});

Then('the review draft holds {int} comment(s)', async ({ e2e }, count) => {
  const draft = reviewDraft(e2e.window);
  await expect(draft).toBeVisible({ timeout: READ_TIMEOUT });
  await expect(draft.getByTestId('pr-draft-count')).toHaveText(String(count), { timeout: READ_TIMEOUT });
  await expect(draft.getByTestId('pr-draft-comment')).toHaveCount(count);
});

// as "Comment", "Approve" or "Request changes"
When('I publish the review on GitHub as {string}', async ({ e2e }, kind) => {
  expect(REVIEW_KINDS[kind], `a review's kind (${Object.keys(REVIEW_KINDS).join(', ')})`).toBeTruthy();
  const draft = reviewDraft(e2e.window);
  await draft.getByRole('radio', { name: kind, exact: true }).check({ timeout: READ_TIMEOUT });
  await draft.getByTestId('pr-publish').click();
});

// one review of that kind holding only that comment (the agents' comments are not posted); nothing posted twice
Then('the platform received one review of the pull request #{int} as {string}, with only the comment on {string} line {int}', async ({ e2e }, number, kind, file, line) => {
  const reviews = async () => (await prActions(e2e)).filter((a) => a.action === 'review' && a.number === number);
  await expect.poll(async () => (await reviews()).length, { timeout: READ_TIMEOUT }).toBeGreaterThan(0);
  const got = await reviews();
  expect(got, `one review of the pull request #${number}`).toHaveLength(1);
  expect(got[0].event).toBe(REVIEW_KINDS[kind]);
  expect(got[0].comments).toEqual([expect.objectContaining({ path: file, line, body: e2e.draftComments?.[`${file}|${line}`] })]);
});

When('I send the review draft to the agents', async ({ e2e }) => {
  await reviewDraft(e2e.window).getByTestId('pr-send-agents').click({ timeout: READ_TIMEOUT });
});

// the run's events: a fix round asked (pr.fix "requested") of that round, holding the comment
Then('the developer was asked, in fix round {int}, to fix the comment on {string} line {int}: {string}', async ({ e2e }, round, file, line, body) => {
  const runs = path.join(e2e.scratch, 'workspace', 'runs');
  const asked = () => {
    const dirs = fs.existsSync(runs) ? fs.readdirSync(runs) : [];
    return dirs.some((d) => {
      const f = path.join(runs, d, 'events.jsonl');
      if (!fs.existsSync(f)) return false;
      return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).some((l) => {
        let e;
        try { e = JSON.parse(l); } catch { return false; }
        return e.type === 'pr.fix' && e.status === 'requested' && Number(e.round) === round
          && (e.requests || []).some((q) => q.file === file && Number(q.line) === line && String(q.body || '').includes(body));
      });
    });
  };
  await expect.poll(asked, { timeout: FIX_ASKED_TIMEOUT, message: `a fix round ${round} asked with the comment on ${file}:${line}` }).toBe(true);
});

// "lack" (the platform refuses my reviews, replies and resolutions with its 403) or "get" (it accepts them again)
Given('I {word} write access to the pull request #{int} on the platform', async ({ e2e }, change, number) => {
  expect(['lack', 'get'], `"lack" or "get" write access: "${change}"`).toContain(change);
  editPull(e2e, number, ({ e2eWriteError, ...p }) => (change === 'lack' ? { ...p, e2eWriteError: NO_WRITE_ACCESS } : p));
});

// the platform's message and the app's words that write access is missing; nothing was posted, the draft is kept
Then('the review says it could not be published: {string}', async ({ e2e }, why) => {
  const page = e2e.window;
  const error = reviewDraft(page).getByTestId('pr-review-error');
  await expect(error).toBeVisible({ timeout: READ_TIMEOUT });
  await expect(error).toHaveAttribute('role', 'alert');
  await expect(error).toContainText(why);
  await expect(error).toContainText(/permission|write access/i);
  expect((await prActions(e2e)).filter((a) => a.action === 'review'), 'no review was posted').toEqual([]);
});

// ---- #229: a pull request's Checks tab: its checks, a failed check's log, Rerun, Open a fix run -----------------
//
// What the Checks tab exposes (the renderer's contract for these steps; pulls-preview.js tabBodyHtml):
// - the details' "Checks" tab                  a role="tab" named "Checks" (exists), its badge "<passed>/<total>"
// - data-testid="pulls-check-row"              NEW: one per check of the pull request's head, data-name="<check name>",
//                                              data-bucket="pass | fail | pending | skipping" (mock-data.js's buckets);
//                                              its text has the name, the status ("passed", "failed", "running",
//                                              "skipped") and the duration ("40 s", "2 min"); in it
//   a link                                     to the check on the platform (role="link", href its detailsUrl)
//   a "Log" button                             NEW (a failed check): shows the end of its log in the app
//                                              (role="button" whose name holds "Log", e.g. data-testid pulls-check-log-open)
//   a "Rerun" button                           NEW (a failed check only): data-testid="pulls-check-rerun", named "Rerun"
// - data-testid="pulls-check-log"              NEW: the log excerpt of a check, data-name="<check name>": the last lines
//                                              of its log (never its first lines when the log is long)
// - "Open a fix run"                           NEW: a button of the details (data-testid="pulls-check-fix-run"), on a
//                                              pull request no run opened, with a failed check: it starts a run on the
//                                              pull request's branch and shows that run (the Run screen, run-screen-id)
// The platform's side: "these checks" writes the pull's statusCheckRollup (gh's CheckRun: name, workflowName, status,
// conclusion, startedAt, completedAt, detailsUrl, databaseId) with each check's whole log as e2eLog (the feature's comment
// says what the fake platform answers from it); a rerun is recorded in prActions as { action: 'rerun', number, check }.

const CHECK_STATES = { passed: ['COMPLETED', 'SUCCESS', 'pass'], failed: ['COMPLETED', 'FAILURE', 'fail'], running: ['IN_PROGRESS', null, 'pending'], skipped: ['COMPLETED', 'SKIPPED', 'skipping'] };
const LOG_LINES = 400; // a long log: its first line is not among the last lines the app shows
const checkRows = (page) => preview(page).getByTestId('pulls-check-row');
const checkRow = (page, name) => checkRows(page).and(page.locator(`[data-name="${name}"]`));
// what "these checks" seeded for a check of this scenario: { number, url, firstLine }
const seededCheck = (e2e, name) => Object.values(e2e.checks || {}).find((c) => c[name])?.[name];
const checkState = (status) => {
  const s = CHECK_STATES[String(status || '').trim()];
  expect(s, `a check's status (${Object.keys(CHECK_STATES).join(', ')}): "${status}"`).toBeTruthy();
  return s;
};
// "40 s" / "2 min" → seconds, and the words the tab shows for it
const secondsOf = (text) => {
  const m = /^\s*(\d+)\s*(s|min)\s*$/.exec(String(text || ''));
  expect(m, `a check's duration ("40 s", "2 min"): "${text}"`).toBeTruthy();
  return Number(m[1]) * (m[2] === 'min' ? 60 : 1);
};
const durationRe = (text) => { const [, n, unit] = /^\s*(\d+)\s*(s|min)\s*$/.exec(text); return new RegExp(`(?<!\\d)${n}\\s*${unit}(?!in)`); };
const logOf = (name, error) => [
  `e2e229 log line 1: Set up job ${name}`,
  ...lines(LOG_LINES - 4, (i) => `e2e229 log line ${i + 1}: npm run ${name}`),
  ...(error ? [error, '1 problem (1 error, 0 warnings)', '##[error]Process completed with exit code 1.'] : ['e2e229 done', 'Job succeeded', 'Cleaning up orphan processes']),
].join('\n');

// | check | status (passed / failed / running / skipped) | duration ("40 s", "2 min") | error (a failed check's log line) |:
// the checks of the pull request's head, each one a GitHub Actions job (its link), finished a few minutes ago
Given('the pull request #{int} on the platform has these checks:', async ({ e2e }, number, table) => {
  const known = ((e2e.checks ||= {})[number] = {});
  const rollup = table.hashes().map((row, i) => {
    const [status, conclusion] = checkState(row.status);
    const runId = 229000 + number;
    const jobId = runId * 10 + i + 1;
    const completedAt = new Date(Date.now() - 5 * MINUTE).toISOString();
    const startedAt = new Date(Date.parse(completedAt) - secondsOf(row.duration) * 1000).toISOString();
    const url = `${e2e.project.repo}/actions/runs/${runId}/job/${jobId}`;
    const error = String(row.error || '').trim();
    known[row.check] = { number, url, firstLine: `e2e229 log line 1: Set up job ${row.check}` };
    return {
      __typename: 'CheckRun', name: row.check, workflowName: 'CI', status, conclusion, startedAt, completedAt: conclusion ? completedAt : null, detailsUrl: url, databaseId: jobId, e2eLog: logOf(row.check, error),
    };
  });
  const failed = rollup.some((c) => c.conclusion === 'FAILURE');
  editPull(e2e, number, (p) => ({ ...p, statusCheckRollup: rollup, ...(failed ? { mergeStateStatus: 'UNSTABLE' } : {}) }));
});

// | check | status | duration | rerun (yes / no: it offers Rerun) |: the tab lists exactly these checks (any order), each
// with its status, its duration and its link to the check on the platform; the columns left out are not checked
Then('the details\' checks read, each linking to the platform:', async ({ e2e }, table) => {
  const page = e2e.window;
  const rows = table.hashes();
  const listed = async () => (await checkRows(page).evaluateAll((els) => els.map((el) => el.getAttribute('data-name')))).sort();
  await expect.poll(listed, { timeout: READ_TIMEOUT, message: 'the checks of the details' }).toEqual(rows.map((r) => r.check.trim()).sort());
  for (const r of rows) {
    const name = r.check.trim();
    const row = checkRow(page, name);
    await expect(row).toBeVisible();
    if (r.status) {
      await expect(row, `the status of ${name}`).toHaveAttribute('data-bucket', checkState(r.status)[2]);
      await expect(row).toContainText(new RegExp(`^\\s*${escapeRe(r.status.trim())}`, 'i'));
    }
    if (r.duration) await expect(row, `the duration of ${name}`).toContainText(durationRe(r.duration));
    const link = row.getByRole('link');
    await expect(link, `the link of ${name} to the platform`).toHaveCount(1);
    const seeded = seededCheck(e2e, name);
    if (seeded) await expect(link).toHaveAttribute('href', seeded.url);
    if (r.rerun) await expect(row.getByRole('button', { name: /\brerun\b/i }), `${name} offers Rerun: ${r.rerun}`).toHaveCount(yes(r.rerun) ? 1 : 0);
  }
});

// a button of the check's row, by a word of its name ("Log", "Rerun")
When('I choose {string} on the check {string}', async ({ e2e }, button, name) => {
  const row = checkRow(e2e.window, name);
  await expect(row, `the check ${name}`).toHaveCount(1, { timeout: READ_TIMEOUT });
  await row.getByRole('button', { name: new RegExp(`\\b${escapeRe(button)}\\b`, 'i') }).click({ timeout: READ_TIMEOUT });
});

// the excerpt holds the error line and the log's end, not its first line: the last lines, read in the app (no new window)
Then('the log of the check {string} shows its last lines, with {string}', async ({ e2e }, name, line) => {
  const page = e2e.window;
  const log = preview(page).getByTestId('pulls-check-log').and(page.locator(`[data-name="${name}"]`));
  await expect(log, `the log of the check ${name}`).toBeVisible({ timeout: READ_TIMEOUT });
  await expect(log).toContainText(line, { timeout: READ_TIMEOUT });
  await expect(log).toContainText('Process completed with exit code 1.');
  const seeded = seededCheck(e2e, name);
  if (seeded) await expect(log, 'only the last lines of the log').not.toContainText(seeded.firstLine);
});

// the platform was asked once to rerun it, and the tab says so at once (the check queued again: "running")
Then('the check {string} reads {string}, rerun on the platform once', async ({ e2e }, name, status) => {
  const row = checkRow(e2e.window, name);
  await expect(row, `the status of ${name}`).toHaveAttribute('data-bucket', checkState(status)[2], { timeout: READ_TIMEOUT });
  await expect(row).toContainText(new RegExp(`^\\s*${escapeRe(status)}`, 'i'));
  const reruns = async () => (await prActions(e2e)).filter((a) => a.action === 'rerun' && a.check === name).length;
  await expect.poll(reruns, { timeout: READ_TIMEOUT }).toBeGreaterThan(0);
  expect(await reruns(), `${name} was rerun once`).toBe(1);
  const seeded = seededCheck(e2e, name);
  if (seeded) expect((await prActions(e2e)).find((a) => a.action === 'rerun' && a.check === name)).toMatchObject({ number: seeded.number });
});

// a run whose start names the pull request's head branch, and the app shows that run (the Run screen); the pull request
// is not merged by it (the run follows its gates)
Then('a run started on the branch of the pull request #{int} and the app shows it', async ({ e2e }, number) => {
  const branch = e2e.pulls?.find((p) => p.number === number)?.headRefName;
  expect(branch, `the head branch of the pull request #${number} this scenario seeded`).toBeTruthy();
  const started = () => startedRuns(e2e).find((ev) => JSON.stringify(ev.inputs || {}).includes(branch) || JSON.stringify(ev).includes(`"${branch}"`));
  await expect.poll(() => Boolean(started()), { timeout: READ_TIMEOUT, message: `a run started on the branch ${branch}` }).toBe(true);
  const id = runScreenId(e2e.window);
  await expect(id, 'the run that started').toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(id).toContainText(started().dir, { timeout: LOAD_TIMEOUT });
  expect((await prActions(e2e)).filter((a) => a.action === 'merge' && a.number === number), 'the pull request was not merged').toEqual([]);
});
