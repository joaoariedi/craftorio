// #424 show the run queue: the runs waiting for a free run slot (#423), in the order they will get it, and the live
// runs that only wait (a merge, a person's answer) apart from them, for the Runs screen and the sidebar indicator.
// Acceptance tests, written before the code.
//
// Seams (as waiting-runs-slot-423.test.js): the service areas built on one small ctx (runs.js gives `active`,
// activeRuns and startWorkflowRun; roadmap.js; recover.js); a live run is a fake entry of ctx.active, carrying the
// fields activeRuns() reads for its title and issue (ctx.liveTitle(r).title, r.issues[0].number) and its PR (r.pr).
// A run going back to work after only waiting is in slotAgain (`slotQueued: true`); a new run waiting for a slot is a
// child run (startWorkflowRun with `parent`) whose waitForSlot polls while the limit is full.
//
// The interface these tests assume (the developer implements it as named):
// - Channel `runs:queue` (method `runQueue`, params ['projectId'], projectId optional) in service/channels/runs.js,
//   served by ctx.runQueue(projectId?) from service/areas/runs.js.
// - ctx.runQueue(projectId = null) → { queued, waiting }:
//   - queued: the runs waiting for a free slot, in the order they will get it, each
//     { position (1-based), runId, title, issue (number|null), reason, since (ISO string), returning (boolean), pr? }.
//     reason 'returning' (returning: true) for a run going back to work after only waiting (a gate answer, a PR fix
//     round; pr = its PR number when it goes back to fix its PR), reason 'slot' (returning: false) for a new run
//     waiting for a free slot. Returning runs come first.
//   - waiting: the live runs that only wait and are not queued, each
//     { runId, title, issue, waits: 'merge' | 'gate', pr (number|null, for merge), gate (approval_id|null, for gate), since }.
//   - only the runs of `projectId` when it is given.
// Review round 1 (the reviewer's findings on this file):
// - a run going back from a gate (not in its PR monitor) carries no `pr`; a run in its PR monitor with an open gate
//   waits for the gate's answer (waits 'gate', its approval_id);
// - a new child run waiting for a slot links to its parent run (`parentRunId`: it has no run of its own yet);
// - a started roadmap's items no free slot lets start are queued after the runs, as advance would start them: the
//   stage run on its own (`scope`) when there is one, none while a release before the current stage is pending; each
//   { runId: null, itemId, projectId (the link to its item, also for another project's), stage (the stage number
//   "Stage N", release entries not counted), reason 'slot', returning: false }.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const roadmaps = require('../../domains/roadmap/roadmap');
const { ISSUE_WORKFLOW, makeService, roadmapProject } = require('../service/helpers');

const TS = '2026-12-07T10:00:00.000Z';
const GATE = { approval_id: 'review:1', step_id: 'review', message: 'Approve the plan?', choices: [], requested_at: TS };

async function setup(t, { max = 1, perProject = null } = {}) {
  const { service, api } = makeService(t);
  const ws = service.workspace();
  api['settings:set']({ concurrentRuns: { enabled: true, max, perProject, countSimulations: true } });
  fs.writeFileSync(path.join(ws.workflows, 'fixture-issue.yaml'), ISSUE_WORKFLOW);
  const p = await roadmapProject(api, ws, t, [1, 2, 3], 'run-queue-424');
  const ctx = {
    ws,
    events: new EventEmitter(),
    withPrState: (pr) => (pr ? { ...pr, state: 'open', checkedAt: TS } : null),
    refreshPr: async (pr) => ({ ...pr, state: 'open' }),
    liveTitle: (r) => ({ title: `Title of ${r.runId}` }),
    keepInterruptedMarks: () => {},
  };
  Object.assign(ctx, require('../../service/areas/runs')(ctx));
  Object.assign(ctx, require('../../service/areas/roadmap')(ctx));
  Object.assign(ctx, require('../../service/areas/recover')(ctx));
  // a live run: at work (default), in its PR monitor, at a human gate, or queued for a slot again (slotQueued)
  const live = (runId, { prMonitor = null, gate = null, slotQueued = false, issue = null, pr = null, projectId = p.id, ...extra } = {}) => ctx.active.set(runId, {
    ...extra,
    runId, projectId, mock: false, status: 'running', prMonitor, stackHold: null, slotQueued, startedAt: Date.parse(TS),
    issues: issue ? [{ number: issue, title: `Issue ${issue}`, url: '' }] : [], pr: pr ? { number: pr, url: `https://example.test/pull/${pr}` } : null,
    approvals: new Map(gate ? [[gate.approval_id, {}]] : []), pendingGates: () => (gate ? [gate] : []),
    wf: { metadata: { name: 'fixture-issue' }, steps: [] }, file: 'fixture-issue.yaml', ctx: { steps: {} }, inputs: {}, childRuns: [],
    agentNames: () => [], displayNames: () => ({ steps: {} }), pauseState: () => null, stop: () => {},
  });
  return { api, ctx, ws, projectId: p.id, live };
}

const isIso = (s) => typeof s === 'string' && !Number.isNaN(Date.parse(s));

// a started roadmap of `projectId`: `entries` are stages ({ name, items: [issue numbers] }) or releases
// ({ release: name, shipped }), in order; `scope`: the name of the stage run on its own. planRoadmap saves it and
// gives the function that starts it (writes it running).
async function runningRoadmap(s, projectId, entries, opts = {}) {
  (await planRoadmap(s, projectId, entries, opts))();
}
async function planRoadmap(s, projectId, entries, { scope = null } = {}) {
  const stages = entries.filter((e) => !e.release).map((e) => ({ name: e.name, items: e.items.map((number) => ({ workflow: 'fixture-issue.yaml', number, mock: true })) }));
  const saved = (await s.api['roadmap:save']({ projectId, stages })).roadmap.stages;
  const byName = new Map(saved.map((x) => [x.name, x]));
  const list = entries.map((e, i) => (e.release
    ? { kind: 'release', id: `rel-424-${i}`, name: e.release, items: [], ...(e.shipped ? { status: 'shipped', runId: `rel-run-424-${i}` } : {}) }
    : byName.get(e.name)));
  return () => {
    const r = roadmaps.readRoadmap(s.ws.backlog, projectId);
    roadmaps.writeRoadmap(s.ws.backlog, projectId, { ...r, state: 'running', scope: scope ? { stage: byName.get(scope).id } : null, stages: list });
  };
}
const itemLine = (x) => `${x.position}:${x.issue}:stage ${x.stage}:${x.reason}:${x.returning}:${x.runId}:${!!x.itemId}`;

test('#424 nothing waits: the queue and the waiting list are both empty', async (t) => {
  const s = await setup(t, { max: 3 });
  s.live('w1');
  const q = s.ctx.runQueue?.();
  assert.deepEqual([q?.queued?.length ?? null, q?.waiting?.length ?? null], [0, 0]);
});

test('#424 a run in its PR monitor and a run at a human gate are in `waiting` (merge with its PR, gate with its id), not queued', async (t) => {
  const s = await setup(t, { max: 3 });
  s.live('m1', { prMonitor: 'pr_monitor', pr: 42, issue: 1 });
  s.live('g1', { gate: GATE, issue: 2 });
  const q = s.ctx.runQueue?.();
  const waiting = (q?.waiting || []).map((w) => `${w.runId}|${w.title}|${w.issue}|${w.waits}|${w.pr}|${w.gate}`).sort();
  assert.deepEqual(
    [q?.queued?.length ?? null, waiting.join(' ')],
    [0, 'g1|Title of g1|2|gate|null|review:1 m1|Title of m1|1|merge|42|null'],
  );
});

test('#424 a run going back to fix its PR waits for a slot: queued first as returning with its PR, not in `waiting`', async (t) => {
  const s = await setup(t, { max: 1 });
  s.live('w1'); // holds the only slot
  s.live('r1', { prMonitor: 'pr_monitor', pr: 42, issue: 1, slotQueued: true });
  const q = s.ctx.runQueue?.();
  const first = q?.queued?.[0];
  assert.deepEqual(
    [q?.queued?.length ?? null, first?.position, first?.runId, first?.title, first?.issue, first?.reason, first?.returning, first?.pr, isIso(first?.since), (q?.waiting || []).some((w) => w.runId === 'r1')],
    [1, 1, 'r1', 'Title of r1', 1, 'returning', true, 42, true, false],
  );
});

test('#424 a new run waiting for a free slot is queued after the returning run, with reason slot', async (t) => {
  const s = await setup(t, { max: 1 });
  s.live('w1'); // holds the only slot
  s.live('r1', { slotQueued: true, issue: 1 });
  const abort = new AbortController();
  let waited = false;
  // a child run (a `type: workflow` step's) waits for its slot instead of being refused
  const started = s.ctx.startWorkflowRun({
    file: 'fixture-issue.yaml', inputs: {}, mock: true, projectId: s.projectId, allowKeptWork: true,
    parent: { run_id: 'parent-424', step_id: 'children' }, signal: abort.signal, onSlotWait: () => { waited = true; },
  }).catch(() => null);
  await new Promise((resolve) => setImmediate(resolve));
  const q = s.ctx.runQueue?.();
  abort.abort();
  await started;
  const queued = (q?.queued || []).map((e) => `${e.position}:${e.reason}:${e.returning}`).join(' ');
  assert.deepEqual([waited, queued], [true, '1:returning:true 2:slot:false']);
});

test('#424 runQueue(projectId) gives only that project\'s runs', async (t) => {
  const s = await setup(t, { max: 1 });
  s.live('w1');
  s.live('r1', { slotQueued: true });
  s.live('r2', { slotQueued: true, projectId: 'other-project-424' });
  s.live('m1', { prMonitor: 'pr_monitor', pr: 7 });
  s.live('m2', { prMonitor: 'pr_monitor', pr: 8, projectId: 'other-project-424' });
  const q = s.ctx.runQueue?.(s.projectId);
  assert.deepEqual(
    [(q?.queued || []).map((e) => `${e.position}:${e.runId}`).join(' '), (q?.waiting || []).map((w) => w.runId).join(' ')],
    ['1:r1', 'm1'],
  );
});

test('#424 the runs:queue channel is registered, served by runQueue with an optional projectId', async (t) => {
  const s = await setup(t, { max: 1 });
  let asked = 'not called';
  const entries = require('../../service/channels/runs')({ ...s.ctx, runQueue: (projectId) => { asked = projectId; return { queued: [], waiting: [] }; } });
  const entry = entries.find((e) => e.channel === 'runs:queue');
  const params = Array.isArray(entry?.params) ? entry.params.join(',') : null;
  const result = entry?.fn?.({ projectId: s.projectId });
  assert.deepEqual([entry?.method, params, asked === s.projectId, result?.queued?.length], ['runQueue', 'projectId', true, 0]);
});

test('#424 a run going back to work after a gate\'s answer (not in its PR monitor) is queued without a PR', async (t) => {
  const s = await setup(t, { max: 1 });
  s.live('w1'); // holds the only slot
  s.live('r1', { slotQueued: true, pr: 42, issue: 1 }); // it opened a PR earlier, but goes back from a gate
  const first = s.ctx.runQueue?.()?.queued?.[0];
  assert.deepEqual([first?.runId, first?.reason, first?.returning, first?.pr ?? null], ['r1', 'returning', true, null]);
});

// review round 2: "since when" comes from the run's own marks (engine/run/transitions.js prMonitorSince: when the PR
// monitor's wait for the merge began; areas/runs.js slotAgain slotQueuedAt: when it went back to the queue), not from
// the first time the queue was read
test('#424 since when: a returning run since it was queued again (slotQueuedAt), a merge since its PR monitor began (prMonitorSince)', async (t) => {
  const s = await setup(t, { max: 1 });
  s.live('w1'); // holds the only slot
  s.live('r1', { slotQueued: true, slotQueuedAt: Date.parse('2026-12-07T09:15:00.000Z') });
  s.live('m1', { prMonitor: 'pr_monitor', pr: 42, prMonitorSince: Date.parse('2026-12-06T08:30:00.000Z') });
  const q = s.ctx.runQueue?.();
  assert.deepEqual(
    [q?.queued?.find((e) => e.runId === 'r1')?.since ?? null, q?.waiting?.find((w) => w.runId === 'm1')?.since ?? null],
    ['2026-12-07T09:15:00.000Z', '2026-12-06T08:30:00.000Z'],
  );
});

test('#424 since when: a run at a human gate waits since the gate was requested', async (t) => {
  const s = await setup(t, { max: 3 });
  s.live('g1', { gate: GATE });
  assert.equal(s.ctx.runQueue?.()?.waiting?.find((w) => w.runId === 'g1')?.since ?? null, TS);
});

test('#424 a run in its PR monitor with an open gate waits for the gate\'s answer: waits gate, with the gate\'s id', async (t) => {
  const s = await setup(t, { max: 3 });
  s.live('m1', { prMonitor: 'pr_monitor', gate: GATE, pr: 42, issue: 1 });
  const w = (s.ctx.runQueue?.()?.waiting || []).find((x) => x.runId === 'm1');
  assert.deepEqual([w?.waits ?? null, w?.gate ?? null], ['gate', 'review:1']);
});

test('#424 a new child run waiting for a slot links to its parent run', async (t) => {
  const s = await setup(t, { max: 1 });
  s.live('w1'); // holds the only slot
  const abort = new AbortController();
  const started = s.ctx.startWorkflowRun({
    file: 'fixture-issue.yaml', inputs: {}, mock: true, projectId: s.projectId, allowKeptWork: true,
    parent: { run_id: 'parent-424', step_id: 'children' }, signal: abort.signal, onSlotWait: () => {},
  }).catch(() => null);
  await new Promise((resolve) => setImmediate(resolve));
  const q = s.ctx.runQueue?.();
  abort.abort();
  await started;
  const child = (q?.queued || []).find((e) => e.reason === 'slot');
  assert.deepEqual([child?.runId ?? null, child?.parentRunId ?? null], [null, 'parent-424']);
});

test('#424 a started roadmap\'s current stage items no free slot lets start are queued after the runs, with their stage', async (t) => {
  const s = await setup(t, { max: 1 });
  s.live('w1'); // holds the only slot
  s.live('r1', { slotQueued: true });
  await runningRoadmap(s, s.projectId, [{ name: 'One', items: [1, 2] }, { name: 'Two', items: [3] }]);
  const q = s.ctx.runQueue?.(s.projectId);
  const items = (q?.queued || []).filter((x) => x.itemId).map(itemLine).join(' ');
  const projects = (q?.queued || []).filter((x) => x.itemId).every((x) => x.projectId === s.projectId);
  assert.deepEqual([q?.queued?.[0]?.runId ?? null, items, projects], ['r1', '2:1:stage 1:slot:false:null:true 3:2:stage 1:slot:false:null:true', true]);
});

test('#424 a roadmap running one stage on its own queues that stage\'s items, not the first unfinished stage\'s', async (t) => {
  const s = await setup(t, { max: 1 });
  s.live('w1'); // holds the only slot
  await runningRoadmap(s, s.projectId, [{ name: 'One', items: [1, 2] }, { name: 'Two', items: [3] }], { scope: 'Two' });
  const items = (s.ctx.runQueue?.(s.projectId)?.queued || []).map(itemLine).join(' ');
  assert.equal(items, '1:3:stage 2:slot:false:null:true');
});

test('#424 a release pending before the current stage: its items wait for the release, not for a slot (none queued)', async (t) => {
  const s = await setup(t, { max: 1 });
  s.live('w1'); // holds the only slot
  await runningRoadmap(s, s.projectId, [{ release: '0.9.0' }, { name: 'One', items: [1, 2] }]);
  const q = s.ctx.runQueue?.(s.projectId);
  assert.deepEqual([Array.isArray(q?.queued), (q?.queued || []).length], [true, 0]);
});

test('#424 a shipped release entry before the stage: an item\'s stage is the stage number, release entries not counted', async (t) => {
  const s = await setup(t, { max: 1 });
  s.live('w1'); // holds the only slot
  await runningRoadmap(s, s.projectId, [{ release: '0.9.0', shipped: true }, { name: 'One', items: [1] }, { name: 'Two', items: [3] }]);
  const items = (s.ctx.runQueue?.(s.projectId)?.queued || []).map(itemLine).join(' ');
  assert.equal(items, '1:1:stage 1:slot:false:null:true');
});

// #916: the account forecast needs what a queued run starts with; it never goes into the queue's answer, which every
// window receives (runs:queue-changed)
test('#916 the entries of the queue keep exactly their fields, with no input or override of the run they start', async (t) => {
  const s = await setup(t, { max: 1 });
  s.live('w1'); // holds the only slot
  s.live('r1', { slotQueued: true, issue: 1 });
  const start = { inputs: { task: 'private-916' }, agentOverrides: { a: { model: 'private-916' } } };
  const { roadmap } = await s.api['roadmap:save']({ projectId: s.projectId, stages: [{ name: 'One', items: [{ workflow: 'fixture-issue.yaml', number: 2, mock: true, ...start }] }] });
  roadmaps.writeRoadmap(s.ws.backlog, s.projectId, { ...roadmaps.readRoadmap(s.ws.backlog, s.projectId), state: 'running', stages: roadmap.stages });
  const abort = new AbortController();
  const started = s.ctx.startWorkflowRun({
    file: 'fixture-issue.yaml', ...start, mock: true, projectId: s.projectId, allowKeptWork: true,
    parent: { run_id: 'parent-916', step_id: 'children' }, signal: abort.signal, onSlotWait: () => {},
  }).catch(() => null);
  await new Promise((resolve) => setImmediate(resolve));
  const q = s.ctx.runQueue();
  abort.abort();
  await started;
  assert.deepEqual(q.queued.map((e) => Object.keys(e).sort().join(' ')), [
    'issue position reason returning runId since title',
    'issue parentRunId position reason returning runId since title',
    'issue itemId position projectId reason returning runId since stage title',
  ]);
  assert.deepEqual(Object.keys(q).sort(), ['documents', 'queued', 'waiting']);
  assert.equal(JSON.stringify(q).includes('private-916'), false);
});

test('#424 the queue of every project names each roadmap item\'s project: the link to an item of another project', async (t) => {
  const s = await setup(t, { max: 1 });
  s.live('w1'); // holds the only slot
  const other = await roadmapProject(s.api, s.ws, t, [7], 'run-queue-424-other');
  // both saved before either runs: a save lets the service's own roadmap automation start the other's items
  const mine = await planRoadmap(s, s.projectId, [{ name: 'One', items: [1] }]);
  const theirs = await planRoadmap(s, other.id, [{ name: 'Elsewhere', items: [7] }]);
  mine();
  theirs();
  const links = (s.ctx.runQueue?.()?.queued || []).filter((x) => x.itemId).map((x) => `${x.issue}@${x.projectId === s.projectId ? 'mine' : x.projectId === other.id ? 'other' : x.projectId}`).sort();
  assert.deepEqual(links, ['1@mine', '7@other']);
});
