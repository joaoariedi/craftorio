// #614 the limits are per machine: a run waiting for its pull request's checks with its tests on the project's CI
// (`ciWait`, set by the engine's pollAgain) holds no run slot of this computer, like a run waiting for a merge
// (#423): another run starts in its place, runs:slots counts it apart ("· 2 on their pull request"), and a run the app died in
// while it waited for the CI continues at start-up without a slot.
// Seams as waiting-runs-slot-423.test.js: the service areas on one small ctx, live runs as fake entries of ctx.active.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { ISSUE_WORKFLOW, makeService, roadmapProject } = require('../service/helpers');

const TS = '2026-12-11T10:00:00.000Z';

async function setup(t, { max = 1, perProject = null } = {}) {
  const { service, api } = makeService(t);
  const ws = service.workspace();
  api['settings:set']({ concurrentRuns: { enabled: true, max, perProject, countSimulations: true } });
  fs.writeFileSync(path.join(ws.workflows, 'fixture-issue.yaml'), ISSUE_WORKFLOW);
  const p = await roadmapProject(api, ws, t, [1, 2], 'ci-wait-614');
  const ctx = {
    ws,
    events: new EventEmitter(),
    withPrState: (pr) => (pr ? { ...pr, state: 'open', checkedAt: TS } : null),
    refreshPr: async (pr) => ({ ...pr, state: 'open' }),
    liveTitle: () => ({}),
    keepInterruptedMarks: () => {},
  };
  Object.assign(ctx, require('../../service/areas/runs')(ctx));
  Object.assign(ctx, require('../../service/areas/recover')(ctx));
  const live = (runId, { ciWait = null } = {}) => ctx.active.set(runId, {
    runId, projectId: p.id, mock: false, status: 'running', prMonitor: null, ciWait, stackHold: null,
    approvals: new Map(), pendingGates: () => [],
    wf: { metadata: { name: 'fixture-issue' }, steps: [] }, file: 'fixture-issue.yaml', ctx: { steps: {} }, inputs: {}, childRuns: [],
    agentNames: () => [], displayNames: () => ({ steps: {} }), pauseState: () => null, stop: () => {},
  });
  return { ctx, projectId: p.id, live };
}

test('#614 two runs waiting for the CI\'s checks hold no slot: a third starts, and the slots say how many are on their pull request', async (t) => {
  const s = await setup(t, { max: 1 });
  s.live('c1', { ciWait: 'ci' });
  s.live('c2', { ciWait: 'ci' });
  assert.equal(s.ctx.slotProblem({ mock: false, projectId: s.projectId }), '', 'the third run can start');
  s.live('w1');
  const slots = s.ctx.runSlots(s.projectId);
  assert.deepEqual([slots.used, slots.max, slots.waiting, slots.onCi], [1, 1, 2, 2]);
  assert.notEqual(s.ctx.slotProblem({ mock: false, projectId: s.projectId }), '', 'the one at work fills the only slot');
});

// the events of a run the app died in while its ci step polled the pull request's checks
function ciWaitEvents(runId, projectId, testsWhere) {
  return [
    { ts: TS, run_id: runId, type: 'workflow.started', workflow: 'fixture-issue', file: 'fixture-issue.yaml', project_id: projectId, inputs: { mode: 'remote', tests_where: testsWhere }, mock: true },
    { ts: TS, run_id: runId, type: 'step.started', step_id: 'ci', step_type: 'agent' },
    { ts: TS, run_id: runId, type: 'step.finished', step_id: 'ci', output: { pr_url: 'https://github.com/o/r/pull/7', ci_status: 'pending' } },
    { ts: TS, run_id: runId, type: 'step.transition', from: 'ci', to: 'ci' },
    { ts: TS, run_id: runId, type: 'step.probe', step_id: 'ci', probe: 'pr_checks', state: 'pending', action: 'poll' },
  ];
}

test('#614 restart: a run that died waiting for the CI continues without a slot; one testing here is refused by a full limit', async (t) => {
  const s = await setup(t, { max: 1 });
  s.live('run-at-work-now');
  const real = s.ctx.startWorkflowRun;
  const outcome = {};
  s.ctx.startWorkflowRun = (spec) => real(spec).then(
    () => { outcome[spec.recover.runId] = 'started'; },
    (e) => { outcome[spec.recover.runId] = e.message; throw e; },
  );
  s.ctx.reportInterruptedRun = () => {};
  const claim = (runId, testsWhere) => ({
    runId, mark: { runId }, owner: { release: () => {} }, events: ciWaitEvents(runId, s.projectId, testsWhere),
    spec: { file: 'missing-614.yaml', inputs: { mode: 'remote', tests_where: testsWhere }, mock: true, projectId: s.projectId }, started: { then: null, from: null },
  });
  await s.ctx.recoverLiveRuns([claim('run-ci', 'ci'), claim('run-here', 'local')]);
  for (const r of s.ctx.active.values()) if (r.runId !== 'run-at-work-now') r.stop?.();
  const refused = (id) => /runs in progress/.test(String(outcome[id]));
  assert.deepEqual([refused('run-ci'), refused('run-here')], [false, true], JSON.stringify(outcome));
});

test('#614 the roadmaps look for the next item when a run starts waiting for its checks, once, and not while it works', () => {
  const { givesSlotBack } = require('../../service/run-queue');
  const probe = (action) => ({ type: 'step.probe', step_id: 'ci', probe: 'pr_checks', action });
  const run = { inputs: { tests_where: 'ci' }, ciWait: null };
  assert.equal(givesSlotBack(run, probe('poll')), true, 'the first read that keeps waiting');
  assert.equal(givesSlotBack({ ...run, ciWait: 'ci' }, probe('poll')), false, 'already waiting');
  assert.equal(givesSlotBack(run, probe('agent')), false, 'news for the agent: it works');
  assert.equal(givesSlotBack({ inputs: { tests_where: 'local' } }, probe('poll')), false, 'tests on this computer keep the slot');
  assert.equal(givesSlotBack(run, { type: 'step.started', step_type: 'pr_monitor' }), true);
  assert.equal(givesSlotBack(run, { type: 'approval.requested' }), true);
});
