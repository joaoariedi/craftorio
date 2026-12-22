// #1048 the estimates the platform did not take (domains/backlog/kept-estimates.js): kept apart from the synced cache,
// so they survive a sync, and read as the issue's labels by the Backlog and by every way a run starts: the Roadmap
// (freshIssues, which reads the issue again from the platform) and by hand (withComplexityLabels). A label of the same
// group on the platform wins. The platform's CLI is faked at `exec`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const backlog = require('../../domains/backlog/backlog');
const { keepEstimate, readKept } = require('../../domains/backlog/kept-estimates');
const roadmaps = require('../../domains/roadmap/roadmap');
const { estimateItem } = require('../../domains/usage/cost-estimate');
const { parseBacklogFile } = require('../../service/areas/backlog-watch');
const { complexityOfIssues } = require('@craftorio/shared/issue-complexity');

const REPO = 'https://github.com/o/r';
const PROJECT = { id: 'p1', repo: REPO };
const KEPT = ['complexity:5', 'impact:4', 'area:engine'];
const URL_7 = `${REPO}/issues/7`;

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kept-1048-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

// the platform's issue #7, with `labels`
const platformOf = (labels) => async (_cli, args) => {
  const issue = { number: 7, title: 'Export', state: 'OPEN', url: URL_7, body: 'Text', author: { login: 'ana' }, authorAssociation: 'OWNER', assignees: [], labels: labels.map((name) => ({ name })), createdAt: 'c', updatedAt: '2026-12-17T10:00:00Z' };
  if (args[0] !== 'issue') return '[]';
  return JSON.stringify(args[1] === 'view' ? issue : [issue]);
};
const sync = (dir, labels) => backlog.syncBacklog({ dir, project: PROJECT, platform: 'github', exec: platformOf(labels) });
const namesOf = (issue) => issue.labels.map((l) => l.name);
const issueIn = (data) => data.issues.find((i) => i.number === 7);

// a synced backlog whose issue #7 has only `labels` on the platform and the estimate KEPT beside it
async function synced(t, labels = []) {
  const dir = tmp(t);
  keepEstimate(dir, PROJECT.id, 7, KEPT);
  const data = await sync(dir, labels);
  return { dir, data };
}

// what a Roadmap start of #7 gives its run, the issue read again from a platform that has `labels`
async function roadmapStart(dir, labels) {
  const item = { number: 7, url: URL_7, title: 'Export', issues: [{ number: 7, url: URL_7, title: 'Export', labels: [] }] };
  const cache = backlog.readBacklog(dir, PROJECT.id);
  const { issues } = await backlog.freshIssues({ item, platform: 'github', repo: REPO, cache, exec: platformOf(labels) });
  const inputs = backlog.runInputs(backlog.withIssuesRead(item, issues), { inputs: { complexity: { type: 'number' } } }, null);
  return { issues, complexity: inputs.complexity, recorded: backlog.recordedIssues(issues) };
}

test('#1048 the kept estimate is in the sync\'s answer and in the backlog read after it, and the synced cache has none', async (t) => {
  const { dir, data } = await synced(t, ['bug']);
  await sync(dir, ['bug']);
  const read = backlog.readBacklog(dir, PROJECT.id);
  assert.deepEqual([namesOf(issueIn(data)), namesOf(issueIn(read))], [['bug', ...KEPT], ['bug', ...KEPT]]);
  const cache = JSON.parse(fs.readFileSync(path.join(dir, `${PROJECT.id}.json`), 'utf8'));
  assert.deepEqual(namesOf(issueIn(cache)), ['bug']);
});

test('#1048 a Roadmap start sizes its run from the kept complexity and area, as from labels', async (t) => {
  const { dir } = await synced(t);
  const kept = await roadmapStart(dir, []);
  const labelled = await roadmapStart(dir, KEPT);
  assert.deepEqual([kept.complexity, kept.recorded], [5, labelled.recorded]);
  assert.equal(complexityOfIssues(kept.recorded), 5); // what the run's context allowance counts
});

test('#1048 a Roadmap start never writes the kept estimate into the synced cache', async (t) => {
  const { dir } = await synced(t);
  const { issues } = await roadmapStart(dir, ['bug']);
  backlog.cacheReadIssues(dir, PROJECT.id, issues);
  const cache = JSON.parse(fs.readFileSync(path.join(dir, `${PROJECT.id}.json`), 'utf8'));
  assert.deepEqual(namesOf(issueIn(cache)), ['bug']);
});

test('#1048 a start by hand takes the kept complexity and area', async (t) => {
  const { dir } = await synced(t);
  const [ref] = backlog.withComplexityLabels(dir, PROJECT.id, [{ number: 7, url: URL_7, title: 'Export' }]);
  assert.deepEqual(ref.labels, ['complexity:5', 'area:engine']);
});

test('#1048 the Roadmap estimates a planned item, and its copy of the issue, with the kept complexity', async (t) => {
  const dir = tmp(t);
  await sync(dir, []);
  roadmaps.saveStages(dir, PROJECT.id, [{ name: 'One', items: [{ workflow: 'feature.yaml', issues: [7], inputs: {} }] }], { issues: backlog.readBacklog(dir, PROJECT.id).issues });
  keepEstimate(dir, PROJECT.id, 7, KEPT);
  await sync(dir, []);
  const item = roadmaps.readRoadmap(dir, PROJECT.id).stages[0].items[0];
  assert.deepEqual(namesOf(item.issues[0]), KEPT);
  const past = [{ file: 'feature.yaml', status: 'success', startedAt: '2026-12-01T10:00:00Z', finishedAt: '2026-12-01T11:00:00Z', issues: [{ number: 1, labels: ['complexity:1'] }], sessions: [{ step_id: 'develop', cost_usd: 2 }] }];
  const estimate = estimateItem(item, past, { issues: backlog.readBacklog(dir, PROJECT.id).issues });
  assert.deepEqual([estimate.complexity, estimate.usd], [5, 10]);
});

test('#1048 a label of the same group on the platform wins; the other groups stay kept', async (t) => {
  const { dir } = await synced(t, ['Complexity:2']);
  assert.deepEqual(namesOf(issueIn(backlog.readBacklog(dir, PROJECT.id))), ['Complexity:2', 'impact:4', 'area:engine']);
  // added on the platform after the last sync: the start's own read has it
  const late = await synced(t);
  assert.equal((await roadmapStart(late.dir, ['complexity:1'])).complexity, 1);
});

test('#1048 the kept estimates are one file per project, each issue on its own, never read as another project', (t) => {
  const dir = tmp(t);
  keepEstimate(dir, 'p1', 7, ['complexity:2']);
  keepEstimate(dir, 'p1', 8, ['impact:1']);
  const kept = readKept(dir, 'p1');
  assert.deepEqual([kept[7].labels, kept[8].labels, readKept(dir, 'p2')], [['complexity:2'], ['impact:1'], {}]);
  assert.deepEqual(parseBacklogFile('p1.estimates.json'), { projectId: 'p1', file: 'estimates' });
});

test('#1048 a local issue with the same number takes no kept estimate', (t) => {
  const dir = tmp(t);
  keepEstimate(dir, 'p1', 1, ['complexity:5']);
  require('../../domains/backlog/local-backlog').createLocalIssue(dir, 'p1', { title: 'Local', body: 'x' });
  const own = backlog.readBacklog(dir, 'p1').issues[0];
  assert.deepEqual([own.number, own.local, own.labels], [1, true, []]);
});
