// #645: roadmapView gives a running item's wait for the machine's suite slot (`run.suiteWait`, what
// engine/suite-slot.js keeps on the live run), null when its run does not wait. The roadmap area is built
// from a small ctx over a real run's folder, with the live run's state in `active`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ISSUE_WORKFLOW, makeService, roadmapProject, until } = require('../service/helpers');

test('#645 a running item carries its run\'s place in the line of the machine\'s suite slot', async (t) => {
  const { service, api } = makeService(t);
  const ws = service.workspace();
  fs.writeFileSync(path.join(ws.workflows, 'fixture-issue.yaml'), ISSUE_WORKFLOW);
  const p = await roadmapProject(api, ws, t, [1], 'suite-wait-645');
  await api['roadmap:save']({ projectId: p.id, stages: [{ items: [{ workflow: 'fixture-issue.yaml', number: 1, mock: true }] }] });
  await api['roadmap:start']({ projectId: p.id, simulated: true });
  await until(() => !!api['backlog:get']({ projectId: p.id }).roadmap.stages[0].items[0].run);
  const { runId } = api['backlog:get']({ projectId: p.id }).roadmap.stages[0].items[0];

  const run = { runId, approvals: new Map(), suiteWait: { holder: 'run-a', place: 2, ahead: ['run-b'] } };
  const area = require('../../service/areas/roadmap')({
    ws, active: new Map([[runId, run]]), runAlive: () => true, projectWorkflowFiles: () => (file) => path.join(ws.workflows, file),
  });
  const waitShown = () => area.roadmapView(p.id).stages[0].items[0].run.suiteWait;
  assert.deepEqual(waitShown(), { holder: 'run-a', place: 2, ahead: ['run-b'] });
  run.suiteWait = null;
  assert.equal(waitShown(), null);
  api['run:stop']({ runId });
});
