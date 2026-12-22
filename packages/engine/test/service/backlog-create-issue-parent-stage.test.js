// #746 acceptance, written before the code: signing the Plan only saves it; its issues are created as a separate
// step by the Documents screen, one call of `backlog:create-issue` per issue. The channel (today { projectId, title,
// body, labels }, a local issue in the workspace, answering the Backlog) gains three optional params:
// - `parent`: an epic's number; the new issue is its sub-issue (on the local backlog the link is kept in the local
//   issue). The epic itself is created by the same channel (the `epic` label, no `parent`).
// - `stage`: a Roadmap stage id; the new issue is placed in that stage as a planned item.
// - `key`: a stable key (`<item>/<plan step>`); a second call with the same key creates nothing and answers the
//   issue already created.
// Calls without them behave as today.
//
// Seams: the service (./helpers makeService, as backlog-local-35.test.js), 'projects:create' (no repo: the local
// backlog), 'backlog:create-issue', 'backlog:get', 'roadmap:save' / 'roadmap:get', and the local issues read back
// with local-backlog.js readLocalIssues. The created issue is found by its title in the answered Backlog.
// ASSUMPTION: the local issue keeps the link as a `parent` field holding the epic's number (a number, or its
// "L-<n>" key: compared as text without the "L-").
// Not tested here: the GitHub/GitLab path (the sub-issues API), no seam fakes `gh` for this channel.
process.env.CRAFTORIO_MOCK_DELAY_SCALE ??= '0.05';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const localBacklog = require('../../domains/backlog/local-backlog');
const { ISSUE_WORKFLOW, makeService } = require('./helpers');

async function setup(t, name) {
  const { service, api } = makeService(t);
  const ws = service.workspace();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), `service-create-issue-746-${name}-`));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const p = await api['projects:create']({ name: 'field notes', folder });
  return { api, ws, p };
}

const byTitle = (issues, title) => (issues || []).filter((i) => i.title === title);
const localIssues = (ws, projectId) => localBacklog.readLocalIssues(ws.backlog, projectId) || [];
const bare = (n) => String(n ?? '').replace(/^L-/, '');
const itemNumbers = (item) => (item.issues || [item]).map((i) => i.number);

// creates an issue through the channel and finds it by title in the Backlog it answers
async function create(api, params) {
  const backlog = await api['backlog:create-issue'](params);
  const found = byTitle(backlog?.issues, params.title);
  assert.equal(found.length, 1, `the answered Backlog lists "${params.title}" once`);
  return found[0];
}

test('#746 backlog:create-issue with `parent` (an epic created by the same channel) links the new local issue to the epic', async (t) => {
  const { api, ws, p } = await setup(t, 'parent');
  const epic = await create(api, { projectId: p.id, title: 'Export runs', body: 'The plan of export-runs.', labels: ['epic'] });
  assert.equal(Number.isInteger(epic.number) && epic.number > 0, true, `the epic's number: ${epic.number}`);

  const child = await create(api, { projectId: p.id, title: 'Export runs: CSV builder', body: 'Step 1.', labels: ['enhancement'], parent: epic.number });

  const stored = localIssues(ws, p.id).find((i) => i.number === child.number);
  assert.equal(bare(stored?.parent), String(epic.number), `the local issue's parent: ${JSON.stringify(stored?.parent)}`);
  const storedEpic = localIssues(ws, p.id).find((i) => i.number === epic.number);
  assert.equal(storedEpic?.parent ?? null, null, 'the epic itself has no parent');
});

test('#746 backlog:create-issue with `stage` places the new issue in that roadmap stage as a planned item', async (t) => {
  const { api, ws, p } = await setup(t, 'stage');
  fs.writeFileSync(path.join(ws.workflows, 'fixture-issue.yaml'), ISSUE_WORKFLOW);
  const first = await create(api, { projectId: p.id, title: 'Dark mode for the run log', body: 'Earlier work.' });
  await api['roadmap:save']({ projectId: p.id, stages: [{ name: 'Plan steps', items: [{ workflow: 'fixture-issue.yaml', issues: [{ number: first.number, local: true }], mock: true }] }] });
  const stageId = api['roadmap:get']({ projectId: p.id }).stages[0].id;
  assert.equal(typeof stageId === 'string' && stageId.length > 0, true, `the stage's id: ${stageId}`);

  const issue = await create(api, { projectId: p.id, title: 'Export runs: CSV builder', body: 'Step 1.', labels: ['enhancement'], stage: stageId });

  const roadmap = api['roadmap:get']({ projectId: p.id });
  assert.equal(roadmap.stages.length, 1, 'no stage was added');
  const stage = roadmap.stages.find((s) => s.id === stageId);
  const placed = (stage?.items || []).filter((x) => itemNumbers(x).includes(issue.number));
  assert.equal(placed.length, 1, `the stage's items: ${JSON.stringify((stage?.items || []).map(itemNumbers))}`);
  assert.equal(placed[0].status, 'planned');
  assert.equal(itemNumbers(stage.items[0]).includes(first.number), true, 'the item already there is kept');
});

test('#746 backlog:create-issue called twice with the same `key` creates one issue and answers it the second time', async (t) => {
  const { api, ws, p } = await setup(t, 'key');
  const params = { projectId: p.id, title: 'Export runs: CSV builder', body: 'Step 1.', labels: ['enhancement'], key: 'export-runs/1' };
  const first = await create(api, params);
  const second = await create(api, params);

  assert.equal(second.number, first.number);
  assert.equal(byTitle(localIssues(ws, p.id), 'Export runs: CSV builder').length, 1);
  assert.equal(byTitle((await api['backlog:get']({ projectId: p.id }))?.issues, 'Export runs: CSV builder').length, 1);
});

test('#746 backlog:create-issue with another `key` creates another issue', async (t) => {
  const { api, ws, p } = await setup(t, 'other-key');
  await create(api, { projectId: p.id, title: 'Export runs: CSV builder', body: 'Step 1.', key: 'export-runs/1' });
  await create(api, { projectId: p.id, title: 'Export runs: Export button', body: 'Step 2.', key: 'export-runs/2' });
  assert.equal(localIssues(ws, p.id).length, 2);
});

test('#746 backlog:create-issue without the new params behaves as before: one issue, no parent, on no stage', async (t) => {
  const { api, ws, p } = await setup(t, 'plain');
  const params = { projectId: p.id, title: 'Export runs as CSV', body: 'Steps to reproduce.' };
  const first = await create(api, params);
  const backlog = await api['backlog:create-issue'](params);

  assert.equal(byTitle(backlog?.issues, 'Export runs as CSV').length, 2, 'without a key, the same title twice is two issues');
  assert.equal(first.state, 'open');
  const stored = localIssues(ws, p.id).find((i) => i.number === first.number);
  assert.equal(stored?.parent ?? null, null);
  const roadmap = api['roadmap:get']({ projectId: p.id });
  assert.equal((roadmap?.stages || []).length, 0, 'the roadmap is not touched');
});
