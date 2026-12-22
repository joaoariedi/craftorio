// #601 The probe report's commands are the ones given or proposed, not the ones the engine wrapped for its own
// run (cargo's --no-fail-fast, jest's --maxWorkers): said-and-seen.js compares them with the import's answers, and a
// wrapped command would look like a difference that is not there.
require('../../domains/run').useRunComposition();
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WorkflowRun } = require('../../engine/workflow');
const { seenOf } = require('../../domains/project/said-and-seen');
const { runSuite } = require('../../engine/suite-step');
const { runEach } = require('../../engine/suite-commands');

test('#601 a jest suite run with workers: the command run carries --maxWorkers, the one given does not', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'suite-given-601-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const cwd = path.join(dir, 'wt');
  const runDir = path.join(dir, 'run');
  fs.mkdirSync(cwd, { recursive: true });
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({ devDependencies: { jest: '^29.0.0' } }));
  const ran = [];
  const run = async ({ command, logFile }) => {
    ran.push(command);
    if (logFile) fs.appendFileSync(logFile, 'Tests:       2 passed, 2 total\n');
    return { code: 0, timedOut: false, error: null };
  };
  const out = await runSuite({ command: 'npx jest', cwd, runDir, round: 1, run, timeoutMs: 30e3, testWorkers: 3 });
  assert.equal(ran.length, 1);
  assert.match(ran[0], /--maxWorkers=3\b/);
  assert.match(out.command, /--maxWorkers=3\b/);
  assert.equal(out.step_command, 'npx jest');
});

test('#601 several detected test commands: step_command is the joined line as given', async () => {
  const stub = async (a) => ({ status: 'pass', command: `${a.command} --wrapped`, step_command: a.command, log: `logs/${a.logName}.log`, failures: [] });
  const entries = [{ folder: 'api', command: 'go test ./...' }, { folder: 'web', command: 'npm test' }];
  const out = await runEach(entries, { cwd: '/repo', round: 1 }, stub);
  assert.equal(out.step_command, '(cd api && go test ./...) && (cd web && npm test)');
  assert.deepEqual(out.commands.map((c) => c.command), ['go test ./... --wrapped', 'npm test --wrapped']);
});

function probeRun(t, state) {
  const ws = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'probe-ws-601-')));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true, maxRetries: 5 }));
  const runDir = path.join(ws, 'runs', 'run-601');
  fs.mkdirSync(runDir, { recursive: true });
  return Object.assign(Object.create(WorkflowRun.prototype), {
    mock: false, machine: { simulated: false }, runDir, runId: 'run-601', projectId: 'shop', startedAt: Date.now() - 5000,
    worktree: null, throwawayCopy: null, abort: new AbortController(), sessions: new Map(), childRuns: [],
    wf: { steps: [{ id: 'copy', type: 'throwaway_copy' }, { id: 'suite', type: 'suite' }, { id: 'report', type: 'probe_report' }] },
    ctx: { steps: state, trail: [], inputs: {}, vars: {}, worktree_dir: '' },
    emitEvent: () => {},
  });
}

const done = (output) => ({ output, outputs: [output], visits: 1 });

test('#601 the report keeps the suite command as given, not the one wrapped for the run', async (t) => {
  const suite = { status: 'pass', command: 'cargo test --no-fail-fast', step_command: 'cargo test', passed: 3, failed: 0, failures: [] };
  const out = await probeRun(t, { copy: done({ status: 'pass', dir: '' }), suite: done(suite) })
    .runProbeReportStep({ id: 'report', type: 'probe_report' });
  assert.equal(out.report.commands.suite, 'cargo test');
  assert.deepEqual(seenOf(out.report), [{ key: 'test_command', value: 'cargo test', where: 'probe: suite' }]);
});
