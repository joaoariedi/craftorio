// #1103 (internal): the facts each scoped gate read records in its audit, kept apart from the acceptance
// tests of oracle-gate-tools.test.js (#138: acceptance files stay as written first).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { callTool } = require('../../domains/oracle/oracle-tools');
const { gateRun, git, RUN_ID } = require('../fixtures/oracle-gate-714');

function gateToolsFor(runDir) {
  const { gateTools } = require('../../domains/oracle/oracle-tools');
  const audits = [];
  const ctx = {
    runFolder: (runId) => (runId === RUN_ID ? runDir : null),
    execCli: async () => '[]',
  };
  const tools = gateTools(ctx, { runId: RUN_ID, projectId: 'router-project', audit: (record) => audits.push(record) });
  return { tools, audits };
}

test('#1103 run_commits records the run, HEAD and the commit count in its audit', async (t) => {
  const { runDir, worktree } = gateRun(t);
  const since = git(worktree, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(worktree, 'cache.txt'), 'cache\n');
  git(worktree, 'add', 'cache.txt');
  git(worktree, 'commit', '-qm', 'Add the router cache');
  const head = git(worktree, 'rev-parse', 'HEAD');
  const { tools, audits } = gateToolsFor(runDir);

  const result = await callTool(tools, 'run_commits', { runId: RUN_ID, since });
  assert.equal(result.isError, false, result.text);
  assert.equal(audits[0].runId, RUN_ID);
  assert.deepEqual(audits[0].facts[1], { kind: 'commits', sha: head, since, count: 1 });
});

test('#1103 a passing suite can be read without a failure diagnostic', async (t) => {
  const { runDir, events, writeEvents } = gateRun(t);
  const sha = 'a'.repeat(40);
  writeEvents([...events, { ...events[5], output: { kind: 'suite', status: 'pass', commit: sha, clean: true } }]);
  const { tools, audits } = gateToolsFor(runDir);
  const result = await callTool(tools, 'run_test_output', { runId: RUN_ID });
  assert.equal(result.isError, false, result.text);
  assert.equal(JSON.parse(result.text).status, 'pass');
  assert.equal(audits[0].facts[0].sha, sha);
});
