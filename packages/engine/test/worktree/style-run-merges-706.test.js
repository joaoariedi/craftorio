// #706: a Style run (workflows/style.yaml) end to end: the project's formatter, the formatting proof, the suite,
// the local merge and the push. The workflow has no agent step, so nobody but the engine can put its worktree on
// the run's branch: left on the detached HEAD it is created at, the merge refuses the formatting every time.
// Seam: the bundled workflow on the real machine adapter (a simulated run skips the formatter, the proof and the
// merge) in a throwaway repository whose origin is a local bare one. No model: the workflow has no agent,
// sendToAgent is replaced, and the simulation-only guard stays on.
process.env.CRAFTORIO_SIMULATION_ONLY = '1';
require('../../domains/run').useRunComposition(); // #499: these tests start runs, so they hand the run its composition
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { currentBranch } = require('../../engine/worktree');
const { WorkflowRun } = require('../../engine/workflow');
const { endedRun, fixture, git } =require('../worktree-helpers');

const workflow = (name) => path.join(__dirname, '..', '..', '..', '..', 'workflows', `${name}.yaml`);

const FORMATTED = 'function add(a, b) {\n  return a + b;\n}\nmodule.exports = { add };\n';
const PROJECT = {
  'package.json': '{ "name": "style-706", "version": "1.0.0", "private": true }\n',
  'src/add.js': 'function add(a,b){\nreturn a+b}\nmodule.exports={add}\n',
  'test/add.test.js': "const test = require('node:test');\nconst assert = require('node:assert');\nconst { add } = require('../src/add');\ntest('adds', () => assert.equal(add(1, 2), 3));\n",
  // the project's formatter: writes src/add.js formatted
  'tools/format.js': `require('fs').writeFileSync('src/add.js', ${JSON.stringify(FORMATTED)});\n`,
};

// A Style run on a clean project; a gate is rejected, so a merge that fails ends the run. `formatter`: more of the
// formatter's script.
async function styleRun(t, { formatter = '' } = {}) {
  const f = fixture(t, 'canonical');
  // the engine commits the formatting as the repository's user
  git(f.repo, 'config', 'user.name', 't');
  git(f.repo, 'config', 'user.email', 't@t');
  for (const [file, text] of Object.entries(PROJECT)) {
    fs.mkdirSync(path.dirname(path.join(f.repo, file)), { recursive: true });
    fs.writeFileSync(path.join(f.repo, file), text);
  }
  fs.appendFileSync(path.join(f.repo, 'tools/format.js'), formatter);
  git(f.repo, 'add', '-A');
  git(f.repo, 'commit', '-q', '-m', 'chore: the project');
  git(f.repo, 'push', '-q', 'origin', 'main');
  const run = new WorkflowRun({
    file: workflow('style'),
    inputs: { task: 'Format the code', repo_path: f.repo, format_command: 'node tools/format.js', test_command: 'node --test', push_after_merge: 'yes' },
    runsDir: path.join(f.tmp, 'runs'), worktreesDir: f.worktrees, skillsDirs: [],
  });
  run.sendToAgent = async (agent) => { throw new Error(`no agent in a style run: ${agent}`); };
  const events = [];
  let branchAtStart;
  run.on('event', (ev) => {
    events.push(ev);
    if (ev.type === 'step.started' && branchAtStart === undefined) branchAtStart = currentBranch(run.worktree.dir);
    if (ev.type === 'approval.requested') setImmediate(() => run.resolveApproval(ev.approval_id, false));
  });
  await run.start();
  const output = (id) => events.filter((e) => e.type === 'step.finished' && e.step_id === id).at(-1)?.output;
  const gates = events.filter((e) => e.type === 'approval.requested').map((e) => `${e.step_id}: ${e.message}`);
  return { f, run, gates, output, branchAtStart: await branchAtStart, finished: events.find((e) => e.type === 'workflow.finished') };
}

test('#706 a style run on a clean project merges the formatting into the local base and pushes it', { timeout: 90000 }, async (t) => {
  const r = await styleRun(t);
  assert.equal(r.output('format_proof')?.status, 'pass', r.output('format_proof')?.message);
  assert.deepEqual(r.output('format_proof').files, ['src/add.js']);
  assert.equal(r.output('suite')?.status, 'pass', r.output('suite')?.message);
  assert.deepEqual(r.gates, [], 'the merge asks nobody');
  assert.equal(r.branchAtStart, `run/${r.run.runId}`, 'the worktree is on the run\'s branch from its first step');
  assert.equal(r.finished?.status, 'success', r.finished?.error);
  assert.equal(git(r.f.repo, 'show', 'main:src/add.js'), FORMATTED.trim(), 'the local base has the formatting');
  assert.equal(git(r.f.origin, 'rev-parse', 'main'), git(r.f.repo, 'rev-parse', 'main'), 'origin has it too');
});

test('#706 a merge on a detached HEAD fails the run as the engine\'s own problem, with nobody asked to try again', { timeout: 90000 }, async (t) => {
  const r = await styleRun(t, { formatter: "require('child_process').execFileSync('git', ['checkout', '-q', '--detach']);\n" });
  assert.equal(r.output('suite')?.status, 'pass', r.output('suite')?.message);
  assert.deepEqual(r.gates, [], 'no gate offers the merge again');
  assert.equal(r.finished?.status, 'failed');
  assert.match(String(r.finished.error), /detached HEAD/);
  assert.match(String(r.finished.error), /a problem of Craftorio, not of your checkout/);
  assert.notEqual(git(r.f.repo, 'show', 'main:src/add.js'), FORMATTED.trim(), 'nothing merged');
  assert.equal(git(r.f.repo, 'show', `${r.run.worktree.branch}:src/add.js`), FORMATTED.trim(), 'a branch keeps the work');
});

test('#706 a detached merge still goes to an agent step that can repair it, and other refusals to their gate', () => {
  const run = { abort: new AbortController(), wf: { steps: [{ id: 'resolve_merge', agent: 'developer' }, { id: 'merge_blocked', type: 'human_approval' }] } };
  const route = (onError, code) => WorkflowRun.prototype.actionErrorRoute.call(run, { id: 'suite' }, { on_error: onError }, Object.assign(new Error('x'), { code }));
  assert.equal(route('merge_blocked', 'detached_head'), null);
  assert.equal(route('resolve_merge', 'detached_head')?.on_error, 'resolve_merge');
  assert.equal(route('merge_blocked', 'base_missing')?.on_error, 'merge_blocked');
});

test('#706 a workflow whose own step creates the branch still gets its worktree detached', { timeout: 60000 }, async (t) => {
  // test.yaml: its test writer creates test-<run id>; sdlc-record.yaml: its record step has a `branch:`
  for (const [name, inputs] of [['test', (f) => ({ repo_path: f.repo })], ['sdlc-record', (f) => ({ project_path: f.repo, item: 'demo' })]]) {
    const f = fixture(t, 'canonical');
    endedRun(path.join(f.tmp, 'runs'), '20261212-000511-7838da71', { summary: { status: 'success' } }); // the run sdlc-record records
    const run = new WorkflowRun({ file: workflow(name), inputs: inputs(f), mock: true, runsDir: path.join(f.tmp, 'runs'), worktreesDir: f.worktrees, skillsDirs: [] });
    await run.setupWorktree();
    assert.equal(await currentBranch(run.worktree.dir), null, name);
  }
});
