// Steps of features/168-roadmap-station-states.feature (#168, #209: a station's round): the roadmap row's stations
// (fronts/build/views/backlog/backlog-roadmap.js stationHtml / stationAvatars, packages/shared/run-progress-model.js
// pipeline) and a Security item's findings (findingsHtml).
//
// What the screen exposes (features/support/roadmap-row.js for the rows):
// - a row data-testid="roadmap-item"; its lane data-testid="roadmap-pipeline", its stations data-testid="roadmap-station"
//   with data-step = the station's name (a group's: "Secret", "Review") and data-state (done | skipped | todo | …);
//   a station's glyph is role="img" named "<station>: <state word>" ("Review: not run");
// - a station's hover card: its first role="tooltip" (the card .rm-st-who, shown on hover of the glyph; the agents'
//   own cards nested in it are tooltips too, after it);
// - #168, new: a station that does not apply to the item carries the class st-na (faded); every agent avatar in a
//   station's hover card (a robot, the engine's gear, the owner) is data-testid="roadmap-station-agent";
// - a Security item's findings data-testid="roadmap-item-findings", one data-testid="roadmap-item-finding" per line.
// The items (and the run of the done one) are seeded into the scratch workspace before the screen opens, as
// fronts/build/features/steps/roadmap-findings.steps.js and scripts/screenshot/views/roadmap.js do.
// Reuses app.steps.js ("the app is open", "I open {string} in the sidebar"), backlog.steps.js ("I open the Roadmap"),
// roadmap.steps.js ("I switch the roadmap to {string}") and roadmap-findings.steps.js ("the roadmap has a planned
// Security item {string} fixing these findings:", "the roadmap item {string} shows {int} finding lines").

const fs = require('fs');
const os = require('os');
const path = require('path');
const { expect } = require('@playwright/test');
const { Given, When, Then } = require('./fixtures');
const { FIX, SECURITY } = require('../support/workflows');
const { scrollTo } = require('../support/scroll-to');

const LOAD_TIMEOUT = 30000;
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---- the scratch workspace, edited before the screen opens ---------------------------------------------

const roadmapFile = (e2e) => path.join(e2e.scratch, 'workspace', 'backlog', `${e2e.project.id}.roadmap.json`);
function editRoadmap(e2e, fn) {
  const file = roadmapFile(e2e);
  const r = JSON.parse(fs.readFileSync(file, 'utf8'));
  fn(r);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ ...r, updatedAt: new Date().toISOString() }, null, 2));
  fs.renameSync(tmp, file);
}

// a new item in a stage of its own at the end of the roadmap: a copy of a planned demo item, without its plan's extras
function pushItem(e2e, title, extra) {
  editRoadmap(e2e, (r) => {
    const model = r.stages.flatMap((s) => s.items).find((x) => x.status === 'planned' && !x.runId && !x.error);
    expect(model, 'a planned item in the demo roadmap').toBeTruthy();
    const number = 1680 + r.stages.length;
    const issue = { number, url: `https://github.com/example/demo-app/issues/${number}`, title, body: `${title} (#168).`, knownPullRequests: [] };
    const base = JSON.parse(JSON.stringify(model));
    for (const k of ['issues', 'reason', 'modeReason', 'origin', 'cost', 'files', 'release', 'then', 'findings']) delete base[k];
    const item = { ...base, id: `item-168-${number}`, ...issue, issues: [issue], status: 'planned', runId: null, runs: [], error: null, ...extra(number) };
    r.stages.push({ id: `stage-168-${number}`, name: `Stations ${number}`, note: '', items: [item] });
  });
}

// a planned Security item whose finding is of this kind (dependency | code | secret | malicious), nothing run yet
Given('the roadmap has a planned Security item {string} for a {string} finding', async ({ e2e }, title, kind) => {
  expect(['dependency', 'code', 'secret', 'malicious'], `a kind of security.yaml, not "${kind}"`).toContain(kind);
  const finding = kind === 'dependency' ? { package: 'lodash', fixed_version: '4.17.21' } : kind === 'secret' ? { rule: 'generic-api-key', file: 'src/config.js' } : {};
  pushItem(e2e, title, (number) => ({
    workflow: SECURITY.file, workflowName: SECURITY.name,
    inputs: { tool: kind === 'secret' ? 'gitleaks' : 'npm-audit', kind, mode: 'local', ...finding },
    findings: [{ id: `GHSA-e2e-168-${number}`, label: kind === 'dependency' ? 'lodash 4.17.20' : `${kind} finding` }],
  }));
});

// workflows/fix.yaml's groups, as its run records them
const FIX_GROUPS = [
  { name: 'Develop', steps: ['reproduce', 'develop', 'rule_check', 'secret_scan', 'secret_found', 'secret_scan_error'] },
  { name: 'Review', steps: ['code_review'] },
  { name: 'Validate', steps: ['suite', 'check_failed', 'check_environment', 'verify_change', 'validate', 'verify_failed'] },
  { name: 'Merge', steps: ['resolve_merge', 'merge_blocked', 'push_main', 'ci', 'ci_failed', 'pr_open', 'stack_follow', 'pr_monitor'] },
];
// the steps the run took, [step, minutes, agent]: Develop, then Validate, never Review
const FIX_PATH = [['reproduce', 6, 'developer'], ['develop', 20, 'developer'], ['suite', 3, null], ['verify_change', 4, 'verifier']];

// a done item on fix.yaml whose finished run (merged, an hour ago) went from Develop to Validate, past `station`
Given('the roadmap has a done Fix item {string} whose run never entered the {string} station', async ({ e2e }, title, station) => {
  const group = FIX_GROUPS.find((g) => g.name === station);
  expect(group, `a group of fix.yaml named "${station}"`).toBeTruthy();
  const steps = FIX_PATH.filter(([step]) => !group.steps.includes(step));
  const min = 6e4;
  const start = Date.now() - 90 * min;
  const d = new Date(start).toISOString();
  const runId = `${d.slice(0, 10).replace(/-/g, '')}-${d.slice(11, 19).replace(/:/g, '')}-run00168`;
  const projectId = e2e.project.id;
  const inputs = { task: title, mode: 'local' };
  const model = 'claude-sonnet-5-5';
  const iso = (t) => new Date(t).toISOString();
  const events = [{ ts: iso(start), type: 'workflow.started', workflow: FIX.name, file: FIX.file, project_id: projectId, mock: false, groups: FIX_GROUPS, inputs }];
  const progress = [];
  let t = start + 1e3;
  for (const [step, minutes, agent] of steps) {
    const ms = minutes * min;
    events.push({ ts: iso(t), type: 'step.started', step_id: step, step_type: agent ? 'agent' : 'suite', ...(agent ? { agent } : {}) });
    if (agent) events.push({ ts: iso(t + 500), type: 'session.opened', session_id: `s-${step}`, session: { agent, provider: 'claude', model } });
    events.push({ ts: iso(t + ms), type: 'step.finished', step_id: step, duration_ms: ms });
    progress.push({ step, visit: 1, type: agent ? 'agent' : 'suite', status: 'done', ts: iso(t), cost: agent ? 0.4 : 0, durationMs: ms, agents: agent ? [{ agent, provider: 'claude', model, cost: 0.4, durationMs: ms }] : [] });
    t += ms;
  }
  events.push({ ts: iso(t), type: 'workflow.finished', status: 'success' });
  const dir = path.join(e2e.scratch, 'workspace', 'runs', runId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'events.jsonl'), `${events.map((e, i) => JSON.stringify({ seq: i + 1, run_id: runId, ...e })).join('\n')}\n`);
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify({
    run_id: runId, workflow: FIX.name, project_id: projectId, mock: false, groups: FIX_GROUPS, inputs, status: 'success',
    started_at: iso(start), finished_at: iso(t), duration_ms: t - start, progress, sessions: [],
    local_merge: { branch: 'fix/run00168', base: 'main', commit: '168'.padEnd(40, 'a') },
  }, null, 2));
  pushItem(e2e, title, () => ({ workflow: FIX.file, workflowName: FIX.name, inputs: { mode: 'local' }, status: 'done', runId, runs: [runId] }));
});

// ---- the stations and their hover cards ----------------------------------------------------------------

const roadmapItem = (page, title) => page.getByTestId('roadmap-item').filter({ hasText: title }).first();
const stationOf = (page, title, name) => roadmapItem(page, title).getByTestId('roadmap-pipeline').locator(`[data-testid="roadmap-station"][data-step="${name}"]`);
const naClass = /(^|\s)st-na(\s|$)/;

async function visibleStation(page, title, name) {
  const station = stationOf(page, title, name);
  await expect(station, `the "${name}" station of "${title}"`).toHaveCount(1, { timeout: LOAD_TIMEOUT });
  await expect(station).toBeVisible();
  return station;
}

// hovers the station's glyph: its card (the first tooltip in it) shows
async function hoverCard(page, title, name) {
  const station = await visibleStation(page, title, name);
  const glyph = station.getByRole('img').first();
  await scrollTo(glyph);
  await glyph.hover();
  const card = station.getByRole('tooltip').first();
  await expect(card, `the hover card of the "${name}" station`).toBeVisible();
  return card;
}

Then('the {string} station of the roadmap item {string} is shown as not applicable', async ({ e2e }, name, title) => {
  const station = await visibleStation(e2e.window, title, name);
  await expect(station).toHaveClass(naClass);
});

Then('the {string} station of the roadmap item {string} is not shown as not applicable', async ({ e2e }, name, title) => {
  const station = await visibleStation(e2e.window, title, name);
  await expect(station).not.toHaveClass(naClass);
  await expect(station).toHaveAttribute('data-state', 'todo');
});

// went past without entering: finished with (data-state skipped, not the "not reached" of a station to do), named "not run"
Then('the {string} station of the roadmap item {string} is shown as not run', async ({ e2e }, name, title) => {
  const station = await visibleStation(e2e.window, title, name);
  await expect(station).toHaveAttribute('data-state', 'skipped');
  await expect(station.getByRole('img', { name: new RegExp(`^${escapeRe(name)}: not run\\b`) })).toBeAttached();
});

Then('the hover card of the {string} station of the roadmap item {string} says {string} and shows no agents', async ({ e2e }, name, title, text) => {
  const card = await hoverCard(e2e.window, title, name);
  await expect(card).toContainText(text);
  await expect(card.getByTestId('roadmap-station-agent')).toHaveCount(0);
});

// the counterpart: the card lists who works (or worked) there, and not the text of a station left out
Then('the hover card of the {string} station of the roadmap item {string} shows its agents and does not say {string}', async ({ e2e }, name, title, text) => {
  const card = await hoverCard(e2e.window, title, name);
  await expect(card.getByTestId('roadmap-station-agent').first()).toBeAttached();
  await expect(card).not.toContainText(text);
});

// ---- a Security item's findings ------------------------------------------------------------------------

const shownLines = (page, title) => roadmapItem(page, title).getByTestId('roadmap-item-finding').filter({ visible: true });

// one line holds the label, and it counts the findings behind it ("×2", "· 2 advisories"): the count as a number of its own
Then('the roadmap item {string} shows the finding {string} on one line counting {int}', async ({ e2e }, title, label, count) => {
  const lines = shownLines(e2e.window, title).filter({ hasText: label });
  await expect(lines, `the lines naming "${label}"`).toHaveCount(1, { timeout: LOAD_TIMEOUT });
  const rest = (await lines.first().innerText()).replace(label, ' ');
  expect(rest, `the line "${label}" counts ${count}`).toMatch(new RegExp(`(^|\\D)${count}(\\D|$)`));
});

Then('the roadmap item {string} shows no two identical finding lines', async ({ e2e }, title) => {
  const lines = shownLines(e2e.window, title);
  await expect(lines.first()).toBeVisible({ timeout: LOAD_TIMEOUT });
  const texts = (await lines.allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim());
  const repeated = texts.filter((s, i) => texts.indexOf(s) !== i);
  expect(repeated, `finding lines shown twice in ${JSON.stringify(texts)}`).toEqual([]);
});

// ---- #209: a station's round, with a step of no group in between ---------------------------------------
// A live run (no summary.json; its runs/<id>/owner.json names a live process on this machine, the test
// worker, with a fresh heartbeat: packages/engine/domains/run/runs.js liveStatus says "running", run elsewhere)
// of a workflow the workspace does not have, so the roadmap and the Run screen draw it from what the run
// recorded: its trail and its groups, as an older hero workflow's run did, where rule_check is in no group and
// secret_scan is in Develop. The trail develop → rule_check → secret_scan → code_review → develop is the
// run's second time in Develop (secret_scan right after rule_check is not a new round): "Round 2", never 3.

const ROUND_GROUPS = [
  { name: 'Develop', steps: ['develop', 'secret_scan', 'secret_found', 'secret_scan_error'] },
  { name: 'Review', steps: ['code_review'] },
  { name: 'Validate', steps: ['suite', 'verify_change'] },
  { name: 'Merge', steps: ['push_main'] },
];
const AGENT_OF = { develop: 'developer', code_review: 'reviewer', verify_change: 'verifier' };

Given('the roadmap has a running item {string} whose run took the steps {string} with {string} in no group', async ({ e2e }, title, list, loose) => {
  const trail = list.split(',').map((s) => s.trim()).filter(Boolean);
  expect(trail.length, 'a trail of steps').toBeGreaterThan(1);
  expect(ROUND_GROUPS.flatMap((g) => g.steps), `"${loose}" in no group of the run`).not.toContain(loose);
  expect(trail, `the trail goes through "${loose}"`).toContain(loose);
  const min = 6e4;
  const start = Date.now() - 60 * min;
  const d = new Date(start).toISOString();
  const runId = `${d.slice(0, 10).replace(/-/g, '')}-${d.slice(11, 19).replace(/:/g, '')}-run00209`;
  const workflow = { name: 'dev-loop', file: 'dev-loop.yaml' }; // not in the workspace's workflows
  const inputs = { task: title, mode: 'local' };
  const model = 'claude-sonnet-5-5';
  const iso = (t) => new Date(t).toISOString();
  const events = [{ ts: iso(start), type: 'workflow.started', workflow: workflow.name, file: workflow.file, project_id: e2e.project.id, mock: false, groups: ROUND_GROUPS, inputs }];
  let t = start + 1e3;
  trail.forEach((step, i) => {
    const agent = AGENT_OF[step] || null;
    const visit = trail.slice(0, i + 1).filter((s) => s === step).length;
    events.push({ ts: iso(t), type: 'step.started', step_id: step, step_type: agent ? 'agent' : 'command', visit, ...(agent ? { agent } : {}) });
    if (agent) events.push({ ts: iso(t + 500), type: 'session.opened', session_id: `s-${step}-${visit}`, session: { agent, provider: 'claude', model } });
    // the last step is still running
    if (i < trail.length - 1) events.push({ ts: iso(t + 5 * min), type: 'step.finished', step_id: step, duration_ms: 5 * min });
    t += 5 * min + 1e3;
  });
  const dir = path.join(e2e.scratch, 'workspace', 'runs', runId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'events.jsonl'), `${events.map((e, i) => JSON.stringify({ seq: i + 1, run_id: runId, ...e })).join('\n')}\n`);
  // a live owner on this machine; a heartbeat ahead of the clock never goes stale during the scenario
  fs.writeFileSync(path.join(dir, 'owner.json'), JSON.stringify({ pid: process.pid, host: os.hostname(), started_at: iso(start), heartbeat_at: iso(Date.now() + 6 * 60 * min) }));
  pushItem(e2e, title, () => ({ workflow: workflow.file, workflowName: workflow.name, inputs: { mode: 'local' }, status: 'running', runId, runs: [runId] }));
});

// the station the run is at is its pill: it says the round, and so does its accessible name
Then('the {string} station of the roadmap item {string} says {string} and not {string}', async ({ e2e }, name, title, yes, no) => {
  const station = await visibleStation(e2e.window, title, name);
  await expect(station).toHaveAttribute('data-state', 'running');
  const pill = station.getByRole('button', { name: new RegExp(`\\b${escapeRe(name)}\\b`) });
  await expect(pill.getByTestId('status-label')).toHaveText(yes);
  await expect(pill).toHaveAccessibleName(new RegExp(`${escapeRe(yes)}\\)$`, 'i'));
  await expect(pill).not.toHaveAccessibleName(new RegExp(escapeRe(no), 'i'));
  await expect(station).not.toContainText(no);
});

// a click on the station's pill opens the run there
When('I open the run from the {string} station of the roadmap item {string}', async ({ e2e }, name, title) => {
  const station = await visibleStation(e2e.window, title, name);
  await station.getByRole('button', { name: new RegExp(`\\b${escapeRe(name)}\\b`) }).click();
  await expect(e2e.window.getByTestId('run-progress-row').filter({ visible: true }).first()).toBeVisible({ timeout: LOAD_TIMEOUT });
});

// the Run screen's progress row (fronts/build/views/run/run-header.js runStationsHtml): a station
// data-testid="run-station" data-step="<group>", its round in its tooltip ("Develop · round 2")
Then('the Run screen\'s {string} station says {string} and not {string}', async ({ e2e }, name, yes, no) => {
  const station = e2e.window.locator(`[data-testid="run-station"][data-step="${name}"]`).filter({ visible: true });
  await expect(station, `the Run screen's "${name}" station`).toHaveCount(1, { timeout: LOAD_TIMEOUT });
  await expect(station).toHaveAttribute('data-state', 'running');
  await station.hover();
  const tip = station.getByRole('tooltip');
  await expect(tip).toBeVisible();
  await expect(tip).toContainText(new RegExp(escapeRe(yes) + '$', 'i'));
  await expect(tip).not.toContainText(new RegExp(escapeRe(no), 'i'));
});
