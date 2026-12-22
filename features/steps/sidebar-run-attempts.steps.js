// Steps of features/199-sidebar-run-attempts.feature (#199): the sidebar's run list (#nav-runs) draws
// one card per item: a run a Retry replaced is folded under the latest attempt, whose card says
// "attempt N" and shows that attempt's state; the card unfolds to the earlier attempts, each opening
// its run. Opening Runs, searching it, "Open run" and the Run screen's run id reuse app.steps.js,
// display-names.steps.js, fronts/build/features/steps/run.steps.js and roadmap.steps.js.
// Locators are the sidebar's existing ids, classes and data-testid only (skills/ui-conventions).
//
// The card's data-rq carries the latest attempt's run ID. Its data-kind identifies the queue group.
// - data-testid="nav-run-attempt": the card's attempt chip, only from attempt 2, reading "attempt N"
//   (pt-BR "tentativa N");
// - data-testid="nav-run-attempts": the card's fold / unfold control (a <summary> or a button);
// - data-testid="nav-run-earlier" shows the state, time and reason for the attempt in data-rq-earlier.
//   Clicking it opens that run.
// The chip, the control and the earlier attempts are inside the card element or inside its wrapper
// (the direct child of #nav-runs that holds the card).
//
// Seeding: the failed run is a feature.yaml run folder (events.jsonl, summary.json, like
// resumed-runs.steps.js) of the demo project, of the roadmap item's issues, recorded on the item.
// A past run enters the sidebar when it is opened ("Open run" in Workflows › Runs: the window then
// follows it, failed). The Retry is the run a Retry starts (#199's "Retry by hand" rule: the same
// issues, workflow and project after a failure), started as a simulation through window.api.startRun
// (as run-chat-orchestrator.steps.js does) and recorded on the roadmap item as its run; with slow
// simulated turns it is still running, short of any gate, when the sidebar is checked.

const fs = require('fs');
const path = require('path');
const { expect } = require('@playwright/test');
const { Given, When, Then } = require('./fixtures');
const { FEATURE } = require('../support/workflows');

const LOAD_TIMEOUT = 30000;
const MIN = 6e4;
const ERROR = 'The suite failed: 3 tests in test/report.test.js';
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const iso = (t) => new Date(t).toISOString();
const stamp = (t) => iso(t).slice(0, 10).replace(/-/g, '');

const runsDir = (e2e) => path.join(e2e.scratch, 'workspace', 'runs');
const roadmapFile = (e2e) => path.join(e2e.scratch, 'workspace', 'backlog', `${e2e.project.id}.roadmap.json`);
const titleOf = (x) => x.issues?.[0]?.title || x.title || '';

// the sidebar's card of a run (exact id), and the card with what belongs to it
const card = (page, runId) => page.getByTestId('run-queue-sidebar-item').and(page.locator(`[data-rq="${runId}"]`));
const cardGroup = (page, runId) => page.locator(`#nav-runs > :is([data-rq="${runId}"], .nav-run-group:has([data-rq="${runId}"]))`);
const earlier = (page, runId, fragment) => cardGroup(page, runId).getByTestId('nav-run-earlier').and(page.locator(`[data-rq-earlier$="${fragment}"]`));

function editRoadmap(e2e, fn) {
  const file = roadmapFile(e2e);
  const r = JSON.parse(fs.readFileSync(file, 'utf8'));
  const item = r.stages.flatMap((s) => s.items).find((x) => titleOf(x) === e2e.attemptsItem.title);
  expect(item, `a roadmap item "${e2e.attemptsItem.title}"`).toBeTruthy();
  fn(item);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ ...r, updatedAt: iso(Date.now()) }, null, 2));
  fs.renameSync(tmp, file);
}

function itemOf(e2e, title) {
  const r = JSON.parse(fs.readFileSync(roadmapFile(e2e), 'utf8'));
  const item = r.stages.flatMap((s) => s.items).find((x) => titleOf(x) === title);
  expect(item, `a roadmap item "${title}" on the demo roadmap`).toBeTruthy();
  return item;
}

// the run id of a run of this scenario, by the title of its roadmap item or its own id's end
function runIdOf(e2e, name) {
  const known = e2e.attempts?.[name];
  if (known) return known;
  const runs = runsDir(e2e);
  const id = (fs.existsSync(runs) ? fs.readdirSync(runs) : []).find((d) => d.endsWith(`-${name}`));
  expect(id, `a run "${name}" of this scenario`).toBeTruthy();
  return id;
}

// a feature.yaml run of the item's issues: develop, then its tests failed, an hour ago
Given('the roadmap item {string} has a run {string} that failed in its tests', async ({ e2e }, title, suffix) => {
  const item = itemOf(e2e, title);
  // a stored item of one issue keeps it on the item itself, with no `issues` list
  const issues = (item.issues?.length ? item.issues : [item]).filter((i) => i.number)
    .map((i) => ({ number: i.number, url: i.url || '', title: i.title || '' }));
  expect(issues.length, `the roadmap item "${title}" has issues`).toBeGreaterThan(0);
  const start = Date.now() - 60 * MIN;
  const end = start + 40 * MIN;
  const runId = `${stamp(start)}-101500-${suffix}`;
  const task = issues.map((i) => `#${i.number} ${i.title}`).join('\n');
  const head = { workflow: FEATURE.name, file: FEATURE.file, project_id: e2e.project.id, mock: false, inputs: { task }, issues };
  const events = [
    { ts: iso(start), type: 'workflow.started', ...head },
    { ts: iso(start + 1e3), type: 'step.started', step_id: 'develop', step_type: 'agent', agent: 'developer' },
    { ts: iso(start + 25 * MIN), type: 'step.finished', step_id: 'develop', duration_ms: 25 * MIN },
    { ts: iso(start + 25 * MIN), type: 'step.started', step_id: 'test', step_type: 'agent', agent: 'test_writer' },
    { ts: iso(end), type: 'step.finished', step_id: 'test', duration_ms: 15 * MIN, error: ERROR },
    { ts: iso(end), type: 'workflow.finished', status: 'failed', error: ERROR },
  ];
  const dir = path.join(runsDir(e2e), runId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'events.jsonl'), `${events.map((e, i) => JSON.stringify({ seq: i + 1, run_id: runId, ...e })).join('\n')}\n`);
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify({
    run_id: runId, workflow: FEATURE.name, project_id: e2e.project.id, mock: false, sessions: [], inputs: { task }, issues,
    status: 'failed', error: ERROR, started_at: iso(start), finished_at: iso(end), duration_ms: end - start,
  }, null, 2));
  e2e.attemptsItem = { title, issues, task, failed: runId };
  e2e.attempts = { ...e2e.attempts, [suffix]: runId };
  editRoadmap(e2e, (x) => Object.assign(x, { status: 'failed', runId, runs: [...(x.runs || []), runId], error: ERROR }));
});

// the run a Retry starts: the same issues, workflow and project, as a simulation, recorded on the item
When('I retry the roadmap item {string} as a simulated run', async ({ e2e }, title) => {
  const seeded = e2e.attemptsItem;
  expect(seeded?.title, `a failed run of the roadmap item "${title}" seeded first`).toBe(title);
  const page = e2e.window;
  const project = e2e.project;
  const res = await page.evaluate(async ({ file, task, issues, projectId, folder }) => {
    try {
      const out = await window.api.startRun({ file, mock: true, projectId, issues, confirmed: true, baseChoice: 'continue', inputs: { task, repo_path: folder } });
      return { runId: out?.runId || null, answer: out };
    } catch (e) { return { thrown: String(e?.message || e) }; }
  }, { file: FEATURE.file, task: seeded.task, issues: seeded.issues, projectId: project.id, folder: project.folder || project.repo });
  expect(res.thrown, 'window.api.startRun rejected').toBeFalsy();
  expect(res.runId, `the retry started (${JSON.stringify(res.answer)})`).toBeTruthy();
  e2e.attempts = { ...e2e.attempts, [title]: res.runId };
  editRoadmap(e2e, (x) => Object.assign(x, { status: 'running', runId: res.runId, runs: [...(x.runs || []), res.runId], error: null }));
});

// one card for the item: the latest attempt's, and no card of its own for the failed run
Then('the sidebar lists the roadmap item {string} as one card, the card of its new run', async ({ e2e }, title) => {
  const page = e2e.window;
  const latest = runIdOf(e2e, title);
  await expect(card(page, latest)).toHaveCount(1, { timeout: LOAD_TIMEOUT });
  await expect(card(page, latest)).toBeVisible();
  await expect(card(page, e2e.attemptsItem.failed)).toHaveCount(0);
});

Then('the sidebar card of {string} shows the attempt chip {string}', async ({ e2e }, name, text) => {
  const chip = cardGroup(e2e.window, runIdOf(e2e, name)).getByTestId('nav-run-attempt');
  await expect(chip).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(chip).toHaveText(new RegExp(`^\\s*${escapeRe(text)}\\s*$`, 'i'));
});

Then('the sidebar card of {string} shows that its run is running', async ({ e2e }, name) => {
  await expect(card(e2e.window, runIdOf(e2e, name))).toHaveAttribute('data-kind', 'live', { timeout: LOAD_TIMEOUT });
});

When('I unfold the sidebar card of {string}', async ({ e2e }, name) => {
  const toggle = cardGroup(e2e.window, runIdOf(e2e, name)).getByTestId('nav-run-attempts');
  await expect(toggle).toBeVisible({ timeout: LOAD_TIMEOUT });
  await toggle.click();
});

Then('the sidebar card of {string} lists the earlier attempt {string} as {string}, with why it failed', async ({ e2e }, name, fragment, label) => {
  const entry = earlier(e2e.window, runIdOf(e2e, name), fragment);
  await expect(entry).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(entry).toContainText(label);
  await expect(entry).toContainText(ERROR);
});

When('I click the earlier attempt {string} in the sidebar card of {string}', async ({ e2e }, fragment, name) => {
  await earlier(e2e.window, runIdOf(e2e, name), fragment).click();
});

Then('the sidebar lists the run {string} as its own card, reading {string}', async ({ e2e }, fragment, label) => {
  const page = e2e.window;
  const id = runIdOf(e2e, fragment);
  await expect(card(page, id)).toHaveCount(1, { timeout: LOAD_TIMEOUT });
  await expect(card(page, id)).toBeVisible();
  await expect(card(page, id)).toHaveAttribute('data-kind', 'failure');
  await expect(card(page, id)).toContainText(label);
});

Then('the sidebar card of {string} shows no attempt chip and nothing to unfold', async ({ e2e }, name) => {
  const group = cardGroup(e2e.window, runIdOf(e2e, name));
  await expect(group).toBeVisible({ timeout: LOAD_TIMEOUT });
  await expect(group.getByTestId('nav-run-attempt')).toHaveCount(0);
  await expect(group.getByTestId('nav-run-attempts')).toHaveCount(0);
  await expect(group.getByTestId('nav-run-earlier')).toHaveCount(0);
});
