// #699 a live run of issue #2 of one repository refused a start of issue #2 of another repository:
// liveRunForIssues (packages/engine/service/areas/runs.js) matched issue numbers only. Two issues are
// the same work only when their repository is the same too; the refusal names the issue with its
// repository. Seams: the service with mock runs (test/service/helpers.js), a run waiting at its gate.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fixture } = require('../worktree-helpers');
const { ISSUE_WORKFLOW, makeService, until, watchRuns } = require('../service/helpers');
const { SUITE_SLOT_ENV } = require('../../engine/machine-slot');

let saved;
test.beforeEach(() => { saved = { locks: process.env.CRAFTORIO_LOCKS_DIR, inherit: process.env[SUITE_SLOT_ENV] }; delete process.env[SUITE_SLOT_ENV]; });
test.afterEach(() => {
  for (const [k, v] of [['CRAFTORIO_LOCKS_DIR', saved.locks], [SUITE_SLOT_ENV, saved.inherit]]) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

const issue = (repo, number) => ({ number, repo, url: `https://github.com/${repo}/issues/${number}`, title: `Issue ${number} of ${repo}` });

test('#699 a live run of owner/a#2 does not refuse owner/b#2, and still refuses owner/a#2 naming its repository', async (t) => {
  const { service, api } = makeService(t);
  const ws = service.workspace();
  const locks = fs.mkdtempSync(path.join(os.tmpdir(), 'live699-locks-'));
  t.after(() => fs.rmSync(locks, { recursive: true, force: true, maxRetries: 3 }));
  process.env.CRAFTORIO_LOCKS_DIR = locks;
  fs.writeFileSync(path.join(ws.workflows, 'fixture-issue.yaml'), ISSUE_WORKFLOW);
  api['settings:set']({ concurrentRuns: { enabled: true, max: 4, perProject: null, countSimulations: true } });
  const f = fixture(t, 'canonical');
  const start = (iss) => api['run:start']({ file: 'fixture-issue.yaml', inputs: { task: 'fix it', repo_path: f.repo }, mock: true, issues: [iss], confirmed: true });

  // a run of owner/a#2 waits at its gate
  const { gates } = watchRuns(service);
  const live = await start(issue('owner/a', 2));
  await until(() => gates.has(live.runId));

  // issue #2 of another repository is other work
  const other = await start(issue('owner/b', 2));
  assert.ok(other?.runId, 'owner/b#2 starts');
  assert.notEqual(other.runId, live.runId);

  // the same issue is still refused, named with its repository
  await assert.rejects(() => start(issue('owner/a', 2)), (err) => {
    assert.match(err.message, /owner\/a#2 already has a live run/);
    assert.equal(err.runId, live.runId);
    return true;
  });
});
