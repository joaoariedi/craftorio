// #619: an E2E round of a run (packages/engine/engine/suite-step.js runSuite, stepId `e2e`, not the mock).
// The import graph cannot place a `.feature`, so the base checkout decides: a scenario that passes on the
// base is the change's own (`in_change`), one red there too is pre-existing and one that hangs there too is
// outside the change; neither takes a repair round (workflows/*.yaml `e2e`). The same holds for every
// `e2e_selection`: the commands here are the ones workflows/fix.yaml renders for `full` and `changed`.
// `run` (the child-process boundary) is faked: no process, browser or app starts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadWorkflow, render } = require('../../engine/workflow');
const { runSuite } = require('../../engine/suite-step');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const FEATURE = 'features/run/sessions.feature';
const SCENARIO = 'Sessions › The sessions table drops its columns @screen-run @issue-320';

const commandFor = (selection) => {
  const e2e = loadWorkflow(path.join(ROOT, 'workflows', 'fix.yaml')).steps.find((s) => s.id === 'e2e');
  return render(String(e2e.command), { inputs: { e2e_selection: selection, e2e_command: 'npm run test:e2e', base_branch: 'main', issue: 'https://github.com/acme/shop/issues/12' } }).trim();
};

function checkout(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const files = {
    'package.json': JSON.stringify({ name: 'shop', scripts: { 'test:e2e': 'playwright test' } }),
    'src/app.js': 'module.exports = 1;\n',
    [FEATURE]: 'Feature: Sessions\n',
  };
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}

const REPORT = {
  red: `  1) [chromium] › .features-gen/${FEATURE}.spec.js:7:7 › ${SCENARIO} \n\n    Error: expected 3 columns, got 5\n\n  1 failed\n  3 passed (40.0s)\n`,
  green: '  4 passed (40.0s)\n',
  hang: '',
};

// An E2E round: the scenario is `branch` in every run on the branch and `onBase` in every run on the base.
async function e2eRound(t, { command, branch = 'red', onBase }) {
  const cwd = checkout(t, 'e2e-619-branch-');
  const baseDir = checkout(t, 'e2e-619-base-');
  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-619-run-'));
  t.after(() => fs.rmSync(runDir, { recursive: true, force: true, maxRetries: 3 }));
  const run = async ({ cwd: where, logFile }) => {
    const result = where === baseDir ? onBase : branch;
    fs.appendFileSync(logFile, REPORT[result]);
    if (result === 'hang') return { code: null, timedOut: true, error: null, running: [FEATURE] };
    return { code: result === 'green' ? 0 : 1, timedOut: false, error: null, running: [] };
  };
  return runSuite({
    command, cwd, runDir, round: 1, run, stepId: 'e2e', logName: 'e2e-1', timeoutMs: 30 * 60e3,
    changedFiles: () => ['src/app.js'], base: async () => ({ dir: baseDir, commit: 'abc1234def' }),
  });
}

const counts = (out) => ({ status: out.status, in_change: out.in_change, outside_change: out.outside_change });
const told = (out) => JSON.stringify({ base_check: out.base_check, failures: out.failures });

test('#619 E2E round: a scenario red on the branch and green on the base is in the change', async (t) => {
  const out = await e2eRound(t, { command: commandFor('full'), onBase: 'green' });
  assert.equal(out.base_check?.status, 'done', told(out));
  assert.deepEqual(counts(out), { status: 'fail', in_change: 1, outside_change: 0 }, told(out));
  assert.deepEqual(out.failures.map((f) => [f.file, f.class]), [[FEATURE, 'in the change']]);
});

test('#619 E2E round: a scenario that hangs alone on the branch and on the base is outside the change', async (t) => {
  const out = await e2eRound(t, { command: commandFor('full'), branch: 'hang', onBase: 'hang' });
  assert.deepEqual(counts(out), { status: 'fail', in_change: 0, outside_change: 1 }, told(out));
  assert.deepEqual(out.failures.map((f) => [f.file, f.class]), [[FEATURE, 'outside the change']]);
  assert.match(out.failures[0].class_reason, /hangs alone on the base too/);
});

test('#619 E2E round: a scenario that hangs alone on the branch and passes on the base is in the change', async (t) => {
  const out = await e2eRound(t, { command: commandFor('full'), branch: 'hang', onBase: 'green' });
  assert.deepEqual(counts(out), { status: 'fail', in_change: 1, outside_change: 0 }, told(out));
});

for (const selection of ['full', 'changed']) {
  test(`#619 E2E round, e2e_selection ${selection}: a scenario already red on the base is pre-existing, not the change's`, async (t) => {
    const out = await e2eRound(t, { command: commandFor(selection), onBase: 'red' });
    assert.equal(out.base_check?.status, 'done', `the base was checked: ${told(out)}`);
    assert.equal(out.status, 'pass', `nothing for the developer to repair: ${told(out)}`);
    assert.deepEqual(out.preexisting_failures.map((f) => f.file), [FEATURE]);
  });
}

// Two scenarios of one .feature: A broke in the change (green on the base), B was already red on the base.
const A = { tag: '@issue-320', title: 'Sessions › The table drops its columns @issue-320' };
const B = { tag: '@issue-321', title: 'Sessions › The table sorts by date @issue-321' };
const redText = (scenarios) => `${scenarios.map((s, i) => `  ${i + 1}) [chromium] › .features-gen/${FEATURE}.spec.js:${7 + i}:7 › ${s.title} \n\n    Error: ${s.tag} broke\n`).join('\n')}\n  ${scenarios.length} failed\n  3 passed (40.0s)\n`;

for (const selection of ['full', 'changed']) {
  test(`#619 E2E round, e2e_selection ${selection}: the base result of one scenario does not stand for another of the same file in a later round`, async (t) => {
    const cwd = checkout(t, 'e2e-619-branch-');
    const baseDir = checkout(t, 'e2e-619-base-');
    const runDir = checkout(t, 'e2e-619-run-');
    const baseCacheDir = path.join(runDir, 'cache');
    const round = (n, redOnBranch) => runSuite({
      command: commandFor(selection), cwd, runDir, round: n, stepId: 'e2e', logName: `e2e-${n}`, timeoutMs: 30 * 60e3, baseCacheDir,
      changedFiles: () => ['src/app.js'], base: async () => ({ dir: baseDir, commit: 'abc1234def' }),
      // as Playwright: a --grep naming issue tags runs only their scenarios
      run: async ({ command, cwd: where, logFile }) => {
        const red = where === baseDir
          ? [B].filter((s) => !/--grep/.test(command) || command.includes(s.tag))
          : redOnBranch;
        fs.appendFileSync(logFile, red.length ? redText(red) : REPORT.green);
        return { code: red.length ? 1 : 0, timedOut: false, error: null, running: [] };
      },
    });
    const first = await round(1, [A]);
    assert.deepEqual(counts(first), { status: 'fail', in_change: 1, outside_change: 0 }, told(first));
    const second = await round(2, [B]);
    assert.equal(second.status, 'pass', `B is red on the base too: ${told(second)}`);
    assert.deepEqual(second.preexisting_failures.map((f) => f.test.trim()), [B.title]);
  });
}

test('#619 E2E round: a base check cut by its timeout does not say the scenario is green on the base', async (t) => {
  const out = await e2eRound(t, { command: commandFor('full'), onBase: 'hang' });
  assert.match(String(out.base_check?.reason), /timed out/, told(out));
  assert.equal(out.failures.length, 1, told(out));
  assert.doesNotMatch(String(out.failures[0].class_reason), /not on the base/, told(out));
});

test('#619 E2E round: a failure the base could not check is not said to be green on the base', async (t) => {
  // a command that takes no single file: the base check is skipped
  const out = await e2eRound(t, { command: 'make e2e', onBase: 'red' });
  assert.equal(out.base_check?.status, 'skipped', told(out));
  assert.equal(out.failures.length, 1, told(out));
  assert.doesNotMatch(String(out.failures[0].class_reason), /not on the base/, told(out));
});
