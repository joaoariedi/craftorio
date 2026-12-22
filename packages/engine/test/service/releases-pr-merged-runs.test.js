// The Releases screen said "0 of 3 issues with a finished run" for three issues one successful run did and its PR
// merged: the runs' list carries a PR as { number, url } only, so releases.nextRelease (mergedRuns: Local merge or
// pr.state merged) dropped the run. releases:overview now reads the PR state of the project's runs (the PR cache,
// host.readPrJson here) before it counts, so a run merged by its PR counts like a Local merge; a PR that cannot be
// read leaves the count as it was. packages/engine/service/areas/releases.js (projectRuns, readUnreadPrs).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { fixture } = require('../worktree-helpers');
const { makeService, roadmapIssue } = require('./helpers');

const RUN = 'run-pr-merged-90';
const ISSUES = [90, 91, 92];

function writeRun(ws, projectId) {
  const dir = path.join(ws.runs, RUN);
  fs.mkdirSync(dir, { recursive: true });
  const [startedAt, finishedAt] = ['2026-12-13T13:00:00.000Z', '2026-12-13T13:30:00.000Z'];
  const issues = ISSUES.map((number) => ({ number, title: `Issue ${number}` }));
  const summary = { run_id: RUN, workflow: 'fixture-issue', project_id: projectId, status: 'success', mock: false, started_at: startedAt, finished_at: finishedAt, inputs: {}, issues, sessions: [] };
  const lines = [
    { ts: startedAt, run_id: RUN, type: 'workflow.started', workflow: 'fixture-issue', file: 'fixture-issue.yaml', project_id: projectId, inputs: {}, issues, mock: false, run_dir: dir },
    { ts: finishedAt, run_id: RUN, type: 'step.finished', step_id: 'pr_open', output: { pr_url: 'https://github.com/o/r/pull/77', pr_number: 77 } },
    { ts: finishedAt, run_id: RUN, type: 'workflow.finished', status: 'success', summary },
  ];
  fs.writeFileSync(path.join(dir, 'events.jsonl'), `${lines.map((e) => JSON.stringify(e)).join('\n')}\n`);
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify(summary));
}

async function seeded(t, prAnswer) {
  const f = fixture(t, 'canonical');
  if (!f) return null;
  const prReads = [];
  // the PR view answers prAnswer (a throw: a failed read); the platform's releases and labels answer nothing
  const readPrJson = async (cli, args) => {
    if (args.includes('view')) {
      prReads.push(args.join(' '));
      if (prAnswer instanceof Error) throw prAnswer;
      return prAnswer;
    }
    return [];
  };
  const { service, api } = makeService(t, { readPrJson });
  const ws = service.workspace();
  const p = await api['projects:create']({ name: 'pr-merged', folder: f.repo });
  await api['projects:update']({ id: p.id, patch: { repo: 'https://github.com/o/r', platform: 'github' } });
  fs.mkdirSync(ws.backlog, { recursive: true });
  fs.writeFileSync(path.join(ws.backlog, `${p.id}.json`), JSON.stringify({ projectId: p.id, platform: 'github', repo: 'https://github.com/o/r', issues: ISSUES.map(roadmapIssue) }));
  writeRun(ws, p.id);
  return { api, projectId: p.id, prReads };
}

const runsDone = (o) => o.next.readiness.find((r) => r.id === 'runs_done');

test('a successful run whose PR merged counts its three issues as done on the Releases screen', async (t) => {
  const s = await seeded(t, { state: 'MERGED', isDraft: false, mergeCommit: { oid: 'abc1234def' }, statusCheckRollup: [] });
  if (!s) return t.skip('no canonical path spelling on this machine');
  const o = await s.api['releases:overview']({ projectId: s.projectId });
  assert.deepEqual(o.next.issues.map((i) => i.number), ISSUES);
  assert.deepEqual(runsDone(o), { id: 'runs_done', ok: true, params: { done: 3, total: 3 } });
  assert.equal(s.prReads.length, 1, 'the PR read once');
  await s.api['releases:overview']({ projectId: s.projectId });
  assert.equal(s.prReads.length, 1, 'a merged PR is not read again');
});

test('a PR that cannot be read leaves the run out, as before', async (t) => {
  const s = await seeded(t, new Error('gh: could not connect'));
  if (!s) return t.skip('no canonical path spelling on this machine');
  const o = await s.api['releases:overview']({ projectId: s.projectId });
  assert.equal(o.next.issues.length, 0);
  assert.equal(runsDone(o).params.done, 0);
});
