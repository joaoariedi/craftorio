// #833 the plan's issues on the Roadmap follow their size: placeOnRoadmap (packages/engine/fronts/plan/domains/
// plan-signoff.js, docs:place-issues) with execution 'each' puts the small issues next to each other (complexity 1–2,
// the `complexity` "Create issues" kept with each one) in one item while their sum stays within the Product Owner's
// largest group (PoCalibration.groupCap of its saved settings, 6 by default); a larger or unsized issue runs alone; 'together' keeps one item for all. The roadmap's refs carry no
// `complexity` (the run reads the issue's label).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const roadmaps = require('@craftorio/engine/domains/roadmap/roadmap');
const { itemIssues } = require('@craftorio/engine/domains/backlog/issues');
const { placeOnRoadmap, refOf } = require('@craftorio/engine/fronts/plan/domains/plan-signoff');

const PROJECT = 'proj';
const issue = (number, complexity) => ({ number, title: `Step ${number}`, url: `https://github.com/o/r/issues/${number}`, ...(complexity ? { complexity } : {}) });

function placed(t, issues, execution) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'signoff833-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  placeOnRoadmap({ roadmapDir: dir, projectId: PROJECT, issues, stage: 'new', workflow: 'feature.yaml', execution });
  return roadmaps.readRoadmap(dir, PROJECT).stages[0].items.map((x) => itemIssues(x));
}

test('#833 "each": small issues next to each other share one item while their complexity sums to 6 at most', (t) => {
  const items = placed(t, [issue(10, 2), issue(11, 1), issue(12, 2), issue(13, 2), issue(14, 4), issue(15, 1), issue(16)], 'each');
  assert.deepEqual(items.map((x) => x.map((i) => Number(i.number))), [[10, 11, 12], [13], [14], [15], [16]]);
});

test('#833 "together" keeps one item for every issue, whatever their size; the refs carry no complexity', (t) => {
  const items = placed(t, [issue(10, 1), issue(11, 5)], 'together');
  assert.deepEqual([items.map((x) => x.map((i) => Number(i.number))), items[0].some((i) => 'complexity' in i)], [[[10, 11]], false]);
});

test('#833 "each" follows the cap it is given (the PO\'s largest group), not a constant of its own', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'signoff833-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  placeOnRoadmap({ roadmapDir: dir, projectId: PROJECT, issues: [issue(10, 2), issue(11, 2), issue(12, 2)], stage: 'new', workflow: 'feature.yaml', execution: 'each', cap: 4 });
  const items = roadmaps.readRoadmap(dir, PROJECT).stages[0].items.map((x) => itemIssues(x).map((i) => Number(i.number)));
  assert.deepEqual(items, [[10, 11], [12]]);
});

// docs:place-issues reads the Product Owner's saved calibration and cost (agents/product-owner.json): Generous
// (cost 5) makes its largest group 4, so three issues of complexity 2 make two items, as the PO bundles them
test('#833 docs:place-issues bundles up to the Product Owner\'s saved group cap (Generous: 4)', async (t) => {
  const { EventEmitter } = require('events');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'signoff833-ch-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const ws = { runs: path.join(root, 'runs'), backlog: path.join(root, 'backlog'), projects: path.join(root, 'projects'), agents: path.join(root, 'agents'), settings: path.join(root, 'settings.json') };
  for (const d of [ws.runs, ws.backlog, ws.agents]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(ws.agents, 'product-owner.json'), JSON.stringify({ calibration: 2, cost: 5 }));
  const RUN = '20261213-110000-aaaa1111';
  const active = new Map([[RUN, { runId: RUN, projectId: PROJECT, mock: true, wf: { metadata: { name: 'write-doc' } }, inputs: { item: 'plan', title: 'Plan' } }]]);
  const channels = require('@craftorio/engine/fronts/plan/channels/plan-signoff')({ ws, events: new EventEmitter(), active });
  const call = (name, args) => channels.find((x) => x.channel === name).fn(args);
  await call('docs:signoff-choose', { runId: RUN, choices: { epic: { title: 'Plan' }, stage: 'none', language: 'en', execution: 'each' } });
  const created = [1, 2, 3].map((n) => ({ number: n, title: `Step ${n}`, url: null, local: true, complexity: 2 }));
  await call('docs:signoff-created', { projectId: PROJECT, item: 'plan', runId: RUN, created, epic: null });
  await call('docs:place-issues', { projectId: PROJECT, runId: RUN });
  const items = roadmaps.readRoadmap(ws.backlog, PROJECT).stages[0].items.map((x) => itemIssues(x).map((i) => Number(i.number)));
  assert.deepEqual(items, [[1, 2], [3]]);
});

test('#833 refOf keeps the complexity "Create issues" filed (the record), and no other new field', () => {
  assert.deepEqual([refOf(issue(10, 3)), refOf({ ...issue(11), local: true })], [
    { number: 10, title: 'Step 10', url: 'https://github.com/o/r/issues/10', complexity: 3 },
    { number: 11, title: 'Step 11', url: 'https://github.com/o/r/issues/11', local: true },
  ]);
});
