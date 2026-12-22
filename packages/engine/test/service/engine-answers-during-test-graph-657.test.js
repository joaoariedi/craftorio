// #657: the engine answers the app while a run reads its project's import graph (the code → tests map of a turn,
// writeTestMap, and the affected tests of a suite round, affectedSelection, both in
// packages/engine/engine/run/test-requests.js; the class of a round's failures, suite-classes.js; the tests related
// to new ones, machine-actions.js relatedTests). That graph takes seconds on a big repository: built on the engine's
// own thread, it holds every channel until it ends. Checked by order, never by a clock: projects:list, asked again
// and again from the moment the work starts, answers ANSWERS times before the work ends.
require('../../domains/run').useRunComposition(); // #179: the run's own machine steps come with its composition too
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const machineActions = require('../../engine/machine-actions');
const { classifyOutput } = require('../../engine/suite-classes');
const { WorkflowRun } = require('../../engine/workflow');
const { makeRepo, tempDir } = require('../repo-workflow-fixtures-485');
const { makeService } = require('./helpers');

const FILES = 200;
// more than one: a single turn of the event loop before the same blocking work is not enough
const ANSWERS = 5;

const WORKFLOW = [
  'apiVersion: craftorio/v1',
  'kind: Workflow',
  'metadata:',
  '  name: fixture-graph-657',
  'inputs:',
  '  repo_path:',
  '    type: string',
  '    required: true',
  'agents:',
  '  developer:',
  '    provider: claude',
  '    model: mock-model',
  '    working_dir: "{{ inputs.repo_path }}"',
  'steps:',
  '  - id: develop',
  '    agent: developer',
  '    test_map: true',
  '    prompt: "Implement the task."',
  '',
].join('\n');

// a project of FILES sources (each requires the one before) and their tests, with src/m0.js changed by the last
// commit; the engine's service with that project; and a run on it, made but never started (no agent, no CLI)
async function setup(t) {
  const { api } = makeService(t);
  const files = { 'package.json': '{"name":"fx"}\n' };
  for (let i = 0; i < FILES; i++) {
    files[`src/m${i}.js`] = `${i ? `require('./m${i - 1}');\n` : ''}exports.n = ${i};\n`;
    files[`test/m${i}.test.js`] = `require('../src/m${i}');\n`;
  }
  const repo = makeRepo(t, files);
  repo.write({ 'src/m0.js': 'exports.n = 1000;\n' });
  repo.commit('change m0');
  await api['projects:create']({ name: 'demo', folder: repo.dir });

  const dir = tempDir(t, 'graph-657-');
  const file = path.join(dir, 'wf.yaml');
  fs.writeFileSync(file, WORKFLOW);
  const run = new WorkflowRun({ file, inputs: { repo_path: repo.dir }, mock: false, runsDir: path.join(dir, 'runs'), skillsDirs: [] });
  run.ctx.worktree_dir = repo.dir;
  return { api, run };
}

// starts `work` and asks projects:list in a loop until it ends → { result, answers: the ones given meanwhile }
async function answersDuring(api, work) {
  let ended = false;
  let answers = 0;
  const working = Promise.resolve(work()).finally(() => { ended = true; });
  while (!ended) {
    await new Promise((resolve) => setImmediate(resolve));
    const list = await api['projects:list']();
    assert.equal(list.length, 1);
    if (!ended) answers++;
  }
  return { result: await working, answers };
}

test('#657 projects:list answers while a turn\'s code → tests map is built', async (t) => {
  const { api, run } = await setup(t);
  const { result, answers } = await answersDuring(api, () => run.writeTestMap('developer'));
  assert.match(fs.readFileSync(result, 'utf8'), /- `src\/m0\.js`: `test\/m0\.test\.js`/, 'the map is the whole one');
  assert.ok(answers >= ANSWERS, `projects:list answered ${answers} time(s) while the map was built: the engine was blocked until it ended`);
});

test('#657 projects:list answers while a suite round\'s affected tests are selected', async (t) => {
  const { api, run } = await setup(t);
  const { result, answers } = await answersDuring(api, () => run.affectedSelection({ since: 'HEAD~1' }));
  assert.equal(result.mode, 'affected', result.why);
  assert.equal(result.files.length, FILES, 'every test reaches src/m0.js');
  assert.ok(answers >= ANSWERS, `projects:list answered ${answers} time(s) while the tests were selected: the engine was blocked until it ended`);
});

test('#657 projects:list answers while a red round\'s failures are classed in or outside the change', async (t) => {
  const { api, run } = await setup(t);
  const out = { failures: [{ test: 'm5', file: 'test/m5.test.js' }], command: 'node --test' };
  const { answers } = await answersDuring(api, () => classifyOutput(out, { mock: false, cwd: run.ctx.worktree_dir, changedFiles: ['src/m0.js'] }));
  assert.equal(out.in_change, 1);
  assert.match(out.failures[0].class_reason, /^imports src\/m0\.js/);
  assert.ok(answers >= ANSWERS, `projects:list answered ${answers} time(s) while the failures were classed: the engine was blocked until it ended`);
});

test('#657 projects:list answers while the tests related to new ones are listed', async (t) => {
  const { api, run } = await setup(t);
  const { result, answers } = await answersDuring(api, () => machineActions.real().relatedTests({ root: run.ctx.worktree_dir, tests: ['test/m0.test.js'] }));
  assert.equal(result.files.length, FILES - 1, 'every other test reaches src/m0.js');
  assert.ok(answers >= ANSWERS, `projects:list answered ${answers} time(s) while the related tests were listed: the engine was blocked until it ended`);
});
