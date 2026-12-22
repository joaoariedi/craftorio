// #657: the affected tests are selected off the engine's thread, so a run can be stopped, and another agent of
// the same step can ask for tests, while a selection is awaited (seconds on a big repository).
// - Stop during the selection: no test command runs to its end, neither a suite round's (affectedRound,
//   packages/engine/engine/run/machine-steps.js) nor an agent's request's (runTestRequest, run/test-requests.js);
//   a command started with a signal already aborted is stopped (runCommand, suite-run-command.js).
// - Stop while a turn's code → tests map is built: the turn never starts.
// - Two requests at once keep a number, so a log, each.
// Real selection over a real git repository and the real runSuite; the project's one test writes a marker file.
require('../../domains/run').useRunComposition(); // #179: the run's own machine steps come with its composition too
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const machineActions = require('../../engine/machine-actions');
const suiteStep = require('../../engine/suite-step');
const { WorkflowRun } = require('../../engine/workflow');
const { makeRepo, tempDir } = require('../repo-workflow-fixtures-485');

const STEP = { id: 'suite', type: 'suite', command: 'node --test', scope: 'affected', base_check: false };
const MARKER = 'ran.txt';
const FILLER = Object.fromEntries(['b', 'c', 'd', 'e', 'f'].map((n) => [`test/${n}.test.js`, "require('node:test');\n"]));

// a run on a project whose change reaches test/a.test.js only; `machine`: what replaces the real adapter's
function setup(t, machine = () => ({})) {
  const repo = makeRepo(t, {
    'package.json': '{"name":"fx"}\n',
    'src/a.js': 'module.exports = 1;\n',
    'test/a.test.js': `require('../src/a');\nrequire('fs').writeFileSync(require('path').join(__dirname, '..', '${MARKER}'), 'ran');\n`,
    ...FILLER,
  });
  repo.git('checkout', '-q', '-b', 'run-branch');
  repo.write({ 'src/a.js': 'module.exports = 2;\n' });
  repo.commit('change a');
  const runDir = path.join(tempDir(t, 'stop-657-'), 'runs', 'run-657');
  fs.mkdirSync(runDir, { recursive: true });
  const real = machineActions.real();
  const state = Object.create(WorkflowRun.prototype);
  Object.assign(state, {
    mock: false,
    mockSequences: {},
    wf: { agents: { one: {}, two: {} }, defaults: {}, steps: [STEP] },
    runDir,
    runId: 'run-657',
    worktree: { repo: repo.dir, base: 'main' },
    ctx: { worktree_dir: repo.dir, steps: {} },
    abort: new AbortController(),
    preexisting: [],
    suiteRuns: { engine: 0 },
    suiteFailedFiles: [],
    watchMemory: () => ({ stop() {} }),
    emitEvent: () => {},
  });
  state.machine = {
    ...real,
    simulated: false,
    runSuite: (opts) => suiteStep.runSuite(opts),
    noteFailingOnMain: () => {},
    confirmedOnMain: () => [],
    lastGreenOnMain: () => null,
    ...machine(state, real),
  };
  return { state, ran: () => fs.existsSync(path.join(repo.dir, MARKER)) };
}

// Stop pressed once the selection has started, before it ends
const stoppedWhileSelecting = (state, real) => ({
  affectedTests: (opts) => {
    const selecting = real.affectedTests(opts);
    state.abort.abort();
    return selecting;
  },
});

const suiteRound = (state) => state.suiteRound(STEP, { visits: 1, outputs: [] }, { execution: 1, reruns: 0, stopped: [] });

test('#657 a suite round that is not stopped runs the affected test (the fixture\'s own check)', { timeout: 60000 }, async (t) => {
  const { state, ran } = setup(t);
  const out = await suiteRound(state);
  assert.equal(out.scope, 'files', out.message);
  assert.equal(ran(), true, out.message);
});

test('#657 Stop while a suite round selects its tests: the round is cancelled and no test runs', { timeout: 60000 }, async (t) => {
  const { state, ran } = setup(t, stoppedWhileSelecting);
  const outcome = await suiteRound(state).then((out) => out.status, (e) => e.message);
  assert.equal(ran(), false, 'the test command ran to its end after Stop');
  assert.equal(outcome, 'Cancelled');
});

test('#657 Stop while an agent\'s `affected` request selects its tests: the request is cancelled and no test runs', { timeout: 60000 }, async (t) => {
  const { state, ran } = setup(t, stoppedWhileSelecting);
  state.suiteCommand = () => STEP.command;
  const outcome = await state.runTestRequest('one', 'develop', { affected: true, files: [] }).catch((e) => e.message);
  assert.equal(ran(), false, 'the test command ran to its end after Stop');
  assert.equal(outcome, 'Cancelled');
});

test('#657 Stop while a turn\'s test map is built: the turn never starts', async (t) => {
  const { state } = setup(t);
  let stop = false;
  const sent = [];
  Object.assign(state, {
    prepareRunBranch: async () => {},
    writeTestMap: async () => { if (stop) state.abort.abort(); return 'map.md'; },
    lostTurnNote: async () => null,
    runNotes: () => '',
    loadSkills: () => [],
    skillNames: () => [],
    stepAttachments: () => [],
    gateImages: [],
    sendToAgent: async (agent, prompt) => { sent.push(prompt); throw new Error('sent'); },
  });
  const turn = () => state.runAgentStep({ id: 'develop', prompt: 'The map: {{ test_map }}', test_map: true }, { visits: 1 }, 'one').catch((e) => e.message);
  assert.equal(await turn(), 'sent', 'the fixture starts a turn when nobody stops it');
  stop = true;
  assert.equal(await turn(), 'Cancelled');
  assert.deepEqual(sent, ['The map: map.md'], 'a turn started after Stop');
});

test('#657 a command started with a signal already aborted is stopped, not run to its end', { timeout: 60000 }, async (t) => {
  const dir = tempDir(t, 'stop-657-cmd-');
  const marker = path.join(dir, MARKER);
  fs.writeFileSync(path.join(dir, 'slow.js'), `setTimeout(() => require('fs').writeFileSync(${JSON.stringify(marker)}, 'ran'), 3000);\n`);
  const r = await suiteStep.runCommand({ command: `"${process.execPath}" slow.js`, cwd: dir, env: process.env, timeoutMs: null, signal: AbortSignal.abort(), logFile: path.join(dir, 'suite.log'), sweep: false });
  assert.equal(fs.existsSync(marker), false, 'the command ran to its end');
  assert.notEqual(r.code, 0);
});

test('#657 a request made while another one selects its tests has its own number and log', { timeout: 60000 }, async (t) => {
  const asked = [];
  let release;
  const selected = new Promise((resolve) => { release = resolve; });
  const { state } = setup(t, () => ({
    affectedTests: () => selected,
    runSuite: async (opts) => {
      asked.push({ file: opts.files[0], round: opts.round, log: opts.logName });
      return { status: 'pass', command: 'node --test', passed: 1, failed: 0, failures: [], preexisting: [], log: `logs/${opts.logName}.log` };
    },
  }));
  const first = state.runTestRequest('one', 'develop', { affected: true, files: [] });
  await state.runTestRequest('two', 'develop', { affected: false, files: ['test/b.test.js'] });
  release({ mode: 'affected', files: ['test/a.test.js'], reasons: {}, why: 'the change reaches it' });
  await first;
  assert.deepEqual(asked, [
    { file: 'test/b.test.js', round: 2, log: 'tests-develop-2' },
    { file: 'test/a.test.js', round: 1, log: 'tests-develop-1' },
  ]);
});
