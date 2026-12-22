// #746 signing the Plan only saves it: the Documents screen creates the issues itself (backlog:create-issue) and
// keeps them in the approve's record through docs:signoff-created (packages/engine/fronts/plan/channels/plan-signoff.js):
// written once, refused for another project's run, a local issue (L-n) kept `local: true`; "Put in stage N of the
// Roadmap" (docs:place-issues) then places those local issues. The service is faked at its edges as in
// plan-signoff-channel-331.test.js (the run's events, the live runs, the workspace's folders), simulation only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const roadmaps = require('@craftorio/engine/domains/roadmap/roadmap');
const { itemIssues } = require('@craftorio/engine/domains/backlog/issues');

const load = () => require('@craftorio/engine/fronts/plan/channels/plan-signoff');

const PROJECT = 'proj';
const ITEM = 'monthly-summary';
const RUN = '20261212-110000-aaaa1111';
const CHOICES = { epic: { title: 'Monthly summary' }, stage: 'none', language: 'en', execution: 'together' };
const LOCAL = [4, 5, 6].map((n) => ({ number: n, title: `Monthly summary: step ${n - 3}`, url: null, local: true }));
const EPIC = { number: 3, title: 'Monthly summary', url: null, local: true };

function service(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'signoff-created-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const ws = { runs: path.join(root, 'runs'), backlog: path.join(root, 'backlog'), projects: path.join(root, 'projects'), settings: path.join(root, 'settings.json') };
  fs.mkdirSync(ws.runs, { recursive: true });
  fs.mkdirSync(ws.backlog, { recursive: true });
  const events = new EventEmitter();
  const active = new Map();
  const channels = load()({ ws, events, active });
  const call = (name, args) => {
    const c = channels.find((x) => x.channel === name);
    assert.ok(c, `the channel ${name} exists`);
    return c.fn(args);
  };
  const approve = async () => {
    active.set(RUN, { runId: RUN, projectId: PROJECT, mock: true, wf: { metadata: { name: 'write-doc' } }, inputs: { item: ITEM, title: 'Monthly summary' } });
    await call('docs:signoff-choose', { runId: RUN, choices: CHOICES });
  };
  const created = (args = {}) => call('docs:signoff-created', { projectId: PROJECT, item: ITEM, runId: RUN, created: LOCAL, epic: EPIC, ...args });
  const record = () => call('docs:plan-signoff', { projectId: PROJECT, item: ITEM, runId: RUN });
  const roadmap = () => roadmaps.readRoadmap(ws.backlog, PROJECT);
  return { ws, call, approve, created, record, roadmap };
}

const issuesOf = (stage) => stage.items.flatMap((x) => itemIssues(x)).sort((a, b) => a.number - b.number);

test('#746 docs:signoff-created keeps the issues the screen created as the approve\'s result, off the Roadmap', async (t) => {
  const s = service(t);
  await s.approve();
  await s.created();
  const rec = await s.record();
  assert.deepEqual(rec.result.created.map((c) => c.number), [4, 5, 6]);
  assert.equal(rec.result.epic.number, 3);
  assert.equal(rec.result.stage, null);
  assert.equal(s.roadmap().stages.length, 0);
});

test('#746 docs:signoff-created writes once: a second call keeps the first issues', async (t) => {
  const s = service(t);
  await s.approve();
  await s.created();
  await s.created({ created: [{ number: 9, title: 'Another', url: null, local: true }] });
  const rec = await s.record();
  assert.deepEqual(rec.result.created.map((c) => c.number), [4, 5, 6]);
});

test('#746 docs:signoff-created refuses a run of another project', async (t) => {
  const s = service(t);
  await s.approve();
  await assert.rejects(async () => s.created({ projectId: 'another' }));
  const rec = await s.record();
  assert.equal(rec.result, undefined);
});

test('#746 docs:signoff-created keeps a local issue and a local epic as local', async (t) => {
  const s = service(t);
  await s.approve();
  await s.created();
  const rec = await s.record();
  assert.deepEqual(rec.result.created.map((c) => c.local === true), [true, true, true]);
  assert.equal(rec.result.epic.local, true);
});

test('#746 "Put in stage N of the Roadmap" (docs:place-issues) places the local issues the screen created', async (t) => {
  const s = service(t);
  await s.approve();
  await s.created();
  const put = await s.call('docs:place-issues', { projectId: PROJECT, runId: RUN });
  assert.equal(put.error, undefined);
  assert.equal(put.result.stage.number, 1);
  const placed = issuesOf(s.roadmap().stages[0]);
  assert.deepEqual(placed.map((i) => i.number), [4, 5, 6]);
  assert.deepEqual(placed.map((i) => i.local === true), [true, true, true]);
  assert.equal(put.result.epic.number, 3); // the epic the screen created, not a second one
});

// ---- a plan approved with no run on it (its card's "Create issues"): runId null, the record kept by item ----------

const noRun = (s, args = {}) => s.call('docs:signoff-created', { projectId: PROJECT, item: ITEM, runId: null, created: LOCAL, epic: EPIC, ...args });

test('#746 with no run, docs:signoff-created keeps the issues by item in <backlog>/<project>.plan-signoffs.json', async (t) => {
  const s = service(t);
  await noRun(s);
  const file = path.join(s.ws.backlog, `${PROJECT}.plan-signoffs.json`);
  assert.equal(fs.existsSync(file), true);
  const kept = JSON.parse(fs.readFileSync(file, 'utf8'))[ITEM];
  assert.deepEqual(kept.result.created.map((c) => c.number), [4, 5, 6]);
  assert.equal(kept.result.epic.number, 3);
  assert.equal(kept.result.stage, null);
  assert.equal(kept.runId, null);
  const rec = await s.call('docs:plan-signoff', { projectId: PROJECT, item: ITEM, runId: null });
  assert.deepEqual(rec.result.created.map((c) => c.number), [4, 5, 6]);
  assert.equal(s.roadmap().stages.length, 0);
});

test('#746 with no run, docs:signoff-created writes once: a second call keeps the first issues', async (t) => {
  const s = service(t);
  await noRun(s);
  await noRun(s, { created: [{ number: 9, title: 'Another', url: null, local: true }] });
  const rec = await s.call('docs:plan-signoff', { projectId: PROJECT, item: ITEM, runId: null });
  assert.deepEqual(rec.result.created.map((c) => c.number), [4, 5, 6]);
});

test('#746 with no run, "Put in stage N of the Roadmap" (docs:place-issues with the item) places the kept issues once', async (t) => {
  const s = service(t);
  await noRun(s);
  const put = await s.call('docs:place-issues', { projectId: PROJECT, runId: null, item: ITEM });
  assert.equal(put.result.stage.number, 1);
  const placed = issuesOf(s.roadmap().stages[0]);
  assert.deepEqual(placed.map((i) => i.number), [4, 5, 6]);
  assert.deepEqual(placed.map((i) => i.local === true), [true, true, true]);
  const again = await s.call('docs:place-issues', { projectId: PROJECT, runId: null, item: ITEM });
  assert.equal(again.result.stage.number, 1);
  assert.equal(s.roadmap().stages.length, 1); // placed once
  const rec = await s.call('docs:plan-signoff', { projectId: PROJECT, item: ITEM, runId: null });
  assert.equal(rec.result.stage.number, 1);
});

test('#746 with no run, docs:place-issues refuses an item whose issues were not created', async (t) => {
  const s = service(t);
  await assert.rejects(async () => s.call('docs:place-issues', { projectId: PROJECT, runId: null, item: ITEM }));
  assert.equal(s.roadmap().stages.length, 0);
});
