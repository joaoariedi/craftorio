// #714: read-only Oracle tools drill into a saved run rather than the project's checkout.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { callTool, oracleTools } = require('../../domains/oracle/oracle-tools');
const {
  gateRun, git, RUN_ID, HEADER_FAILURE, HEADER_DETAIL, TIMEOUT_FAILURE, TIMEOUT_DETAIL,
} = require('../fixtures/oracle-gate-714');

function toolsFor(runDir) {
  return oracleTools({
    runFolder: (runId) => {
      assert.equal(runId, RUN_ID);
      return runDir;
    },
  });
}

async function read(tools, name, args) {
  const result = await callTool(tools, name, { runId: RUN_ID, ...args });
  assert.equal(result.isError, false, result.text);
  return result.text;
}

test('#714 run_worktree_file and run_diff read the run branch by run ID', async (t) => {
  const { runDir } = gateRun(t);
  const tools = toolsFor(runDir);
  const file = await read(tools, 'run_worktree_file', { path: 'router.txt' });
  assert.match(file, /run checkout contents/);
  assert.doesNotMatch(file, /base checkout contents/);

  const diff = await read(tools, 'run_diff', {});
  assert.match(diff, /\+run checkout contents/);
  assert.match(diff, /-base checkout contents/);
  assert.doesNotMatch(diff, /base-only.txt/);
});

test('#714 run_test_output gives the selected failure with its full diagnostic', async (t) => {
  const { runDir } = gateRun(t);
  const [name, file] = HEADER_FAILURE;
  const output = await read(toolsFor(runDir), 'run_test_output', { file, test: name });

  assert.ok(output.includes(HEADER_FAILURE[2]));
  assert.ok(output.includes(HEADER_DETAIL), 'the detail omitted from the brief is available on demand');
  assert.ok(!output.includes(TIMEOUT_FAILURE[0]));
  assert.ok(!output.includes(TIMEOUT_DETAIL));
});

test('#714 run_events returns even the older visits of the requested step', async (t) => {
  const { runDir, events, writeEvents } = gateRun(t);
  const earlier = { ...events[5], visit: 1, output: { message: 'An earlier suite result' } };
  const later = events[5];
  const interleaved = Array.from({ length: 220 }, (_, i) => ({
    ...events[4], visit: i + 2, output: { message: 'Unrelated draft output' },
  }));
  writeEvents([...events.slice(0, 5), earlier, ...interleaved, later, events[6]]);

  const output = await read(toolsFor(runDir), 'run_events', { stepId: 'suite' });
  const selected = JSON.parse(output);
  assert.deepEqual(selected.map((event) => event.step_id), ['suite', 'suite']);
  assert.deepEqual(selected.map((event) => event.output.message), [
    'An earlier suite result', 'Latest verification stopped on headers',
  ]);
});

test('#714 a diff write option is refused before it can create a file', async (t) => {
  const { runDir, worktree } = gateRun(t);
  const tools = toolsFor(runDir);
  await read(tools, 'run_diff', {});
  const destination = path.join(worktree, 'forbidden.patch');
  const result = await callTool(tools, 'run_diff', { runId: RUN_ID, args: [`--output=${destination}`] });

  assert.equal(result.isError, true, 'the write request must be refused explicitly');
  assert.equal(fs.existsSync(destination), false);
});

test('#714 drill-down tools bound oversized results before returning them to the Oracle', async (t) => {
  const { runDir, worktree, events, writeEvents } = gateRun(t);
  const large = 'long diagnostic information\n'.repeat(20000);
  const filename = 'large.txt';
  fs.writeFileSync(path.join(worktree, filename), large);
  git(worktree, 'add', filename);
  git(worktree, 'commit', '-qm', 'Add a large branch file');
  fs.appendFileSync(path.join(runDir, 'logs', 'suite-2.log'), '    ' + large.replaceAll('\n', '\n    '));
  const largeSuite = { ...events[5], output: { ...events[5].output, details: large } };
  writeEvents([...events.slice(0, 5), largeSuite, events[6]]);

  const tools = toolsFor(runDir);
  for (const [name, args] of [
    ['run_worktree_file', { path: filename }],
    ['run_diff', {}],
    ['run_test_output', { file: TIMEOUT_FAILURE[1], test: TIMEOUT_FAILURE[0] }],
    ['run_events', { stepId: 'suite' }],
  ]) {
    const tool = tools.find((candidate) => candidate.name === name);
    assert.ok(tool, `Missing tool: ${name}`);
    const output = await tool.run({ runId: RUN_ID, ...args });
    assert.ok(Buffer.byteLength(String(output), 'utf8') < 128 * 1024, `${name} returned an oversized response`);
  }
});

// #1103: the gate turn's tools, scoped to the gate's run and project: read-only, wider than #714's four,
// and a read of another project is refused (with a reason) and audited unless the owner linked it.
const PROJECT_ID = 'router-project';
const WRITE_TOOLS = ['propose_action', 'delegate', 'request_agent', 'watch_run'];

function gateToolsFor(runDir, scope = {}) {
  const { gateTools } = require('../../domains/oracle/oracle-tools');
  const audits = [];
  const cliCalls = [];
  const ctx = {
    runFolder: (runId) => (runId === RUN_ID ? runDir : null),
    execCli: async (cli, args) => { cliCalls.push([cli, ...(args || [])]); return '[]'; },
  };
  const tools = gateTools(ctx, { runId: RUN_ID, projectId: PROJECT_ID, audit: (record) => audits.push(record), ...scope });
  return { tools, audits, cliCalls };
}

test('#1103 the gate tools keep the #714 four and add the read-only run, issue and CI reads', async (t) => {
  const { runDir } = gateRun(t);
  const { tools } = gateToolsFor(runDir);
  const names = tools.map((tool) => tool.name);
  for (const name of ['run_diff', 'run_events', 'run_test_output', 'run_worktree_file', 'run_file', 'issue_view', 'ci_runs', 'run_commits']) {
    assert.ok(names.includes(name), `the gate turn can use ${name}`);
  }
  for (const name of WRITE_TOOLS) assert.ok(!names.includes(name), `the gate turn never gets ${name}`);
  assert.equal(names.some((name) => /^(?:answer|approve|reject|resolve|start|stop|cancel|exec|run_command|write|edit|delete|merge|push)/.test(name)), false,
    'no tool answers a gate, runs a command or writes');
});

test('#1103 the #714 reads still work through the scoped gate tools', async (t) => {
  const { runDir } = gateRun(t);
  const { tools, audits } = gateToolsFor(runDir);
  const file = await callTool(tools, 'run_worktree_file', { runId: RUN_ID, path: 'router.txt' });
  assert.equal(file.isError, false, file.text);
  assert.match(file.text, /run checkout contents/);
  const diff = await callTool(tools, 'run_diff', { runId: RUN_ID });
  assert.equal(diff.isError, false, diff.text);
  assert.match(diff.text, /\+run checkout contents/);
  assert.equal(audits.filter((record) => record.refused).length, 0, 'a read inside the gate\'s scope is not a refusal');
});

test('#1103 run_commits gives HEAD and the commits since a SHA of the gate\'s run', async (t) => {
  const { runDir, worktree } = gateRun(t);
  const since = git(worktree, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(worktree, 'cache.txt'), 'cache\n');
  git(worktree, 'add', 'cache.txt');
  git(worktree, 'commit', '-qm', 'Add the router cache');
  const head = git(worktree, 'rev-parse', 'HEAD');
  const { tools } = gateToolsFor(runDir);

  const result = await callTool(tools, 'run_commits', { runId: RUN_ID, since });
  assert.equal(result.isError, false, result.text);
  assert.ok(result.text.includes(head.slice(0, 7)), 'names HEAD');
  assert.match(result.text, /Add the router cache/);
  assert.doesNotMatch(result.text, /Preserve HTTP status/, 'only the commits after the given SHA');
});

test('#1103 an issue or CI read of another project is refused with a reason and audited', async (t) => {
  const { runDir } = gateRun(t);
  const { tools, audits, cliCalls } = gateToolsFor(runDir);
  for (const [name, args] of [['issue_view', { projectId: 'someone-else', number: 7 }], ['ci_runs', { projectId: 'someone-else' }]]) {
    const result = await callTool(tools, name, args);
    assert.equal(result.isError, true, `${name} of another project must be refused`);
    assert.match(result.text, /another project|outside|not (?:linked|related)|refused/i);
  }
  assert.equal(cliCalls.length, 0, 'a refused read never reaches gh / glab');
  const refusals = audits.filter((record) => record.refused);
  assert.equal(refusals.length, 2, 'each refusal is audited');
  assert.deepEqual(refusals.map((record) => record.tool), ['issue_view', 'ci_runs']);
  for (const record of refusals) {
    assert.equal(record.projectId, 'someone-else');
    assert.ok(String(record.reason || '').trim(), 'the audit records why');
  }
});

test('#1103 a run of another project is refused and audited', async (t) => {
  const { runDir } = gateRun(t);
  const { tools, audits } = gateToolsFor(runDir);
  const result = await callTool(tools, 'run_file', { runId: '20261212-100000-00000999', path: 'events.jsonl' });
  assert.equal(result.isError, true);
  assert.equal(audits.filter((record) => record.refused && record.tool === 'run_file').length, 1);
});

test('#1103 a project the owner linked as related is not refused for scope', async (t) => {
  const { runDir } = gateRun(t);
  const { tools, audits } = gateToolsFor(runDir, { linkedProjects: ['sister-project'] });
  const result = await callTool(tools, 'ci_runs', { projectId: 'sister-project' });
  assert.doesNotMatch(result.text, /another project|not (?:linked|related)|refused/i);
  assert.equal(audits.filter((record) => record.refused).length, 0);
});
