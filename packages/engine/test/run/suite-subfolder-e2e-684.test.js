// #684 an E2E command that runs inside a subfolder (`cd frontend && npm run e2e`, Playwright specs in
// frontend/e2e/*.spec.ts): the reporter names a failure's file relative to that folder and without its
// extension (`e2e/arquivos`). classifyFailures (packages/engine/engine/affected-tests.js) resolves it
// against the folder the command `cd`s into and the spec extensions, so the import graph classes it;
// filteredCommand (packages/engine/engine/filtered-command.js) narrows `cd <dir> && <command>` with the
// files relative to <dir>, so a red scenario is rerun alone and checked on the base (runSuite, step `e2e`);
// a class that cannot be told says "cannot tell" in the message. A fixture git repository and a faked
// `run` (the child-process boundary): no process, browser or app starts.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { classifyFailures, OUTSIDE_CHANGE, IN_CHANGE } = require('../../engine/affected-tests');
const { filteredCommand } = require('../../engine/filtered-command');
const { runSuite } = require('../../engine/suite-step');

const COMMAND = 'cd frontend && npm run e2e';

function fixture(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'suite-subfolder-e2e-684-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  write('frontend/package.json', `${JSON.stringify({ name: 'frontend', scripts: { e2e: 'playwright test' } }, null, 1)}\n`);
  write('frontend/src/files.ts', 'export const files = () => [];\n');
  write('frontend/src/other.ts', 'export const other = 1;\n');
  write('frontend/e2e/arquivos.spec.ts', "import { files } from '../src/files';\ntest('CT-201', () => files());\n");
  write('frontend/e2e/outro.spec.ts', "import { other } from '../src/other';\ntest('CT-300', () => other);\n");
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.hooksPath=', ...args], { cwd: root, stdio: 'ignore' });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  return root;
}

test('#684 classifyFailures: a failure named relative to the folder the command cds into, without its extension, is classed by the import graph', (t) => {
  const root = fixture(t);
  const failures = [{ test: 'CT-201 toast', file: 'e2e/arquivos' }, { test: 'CT-300', file: 'e2e/outro' }];
  const out = classifyFailures({ root, command: COMMAND, changed: ['frontend/src/other.ts'], failures });
  assert.doesNotMatch(out[0].class_reason, /is not a file of the project/);
  assert.equal(out[0].class, OUTSIDE_CHANGE, out[0].class_reason);
  assert.equal(out[1].class, IN_CHANGE, out[1].class_reason);
});

test('#684 filteredCommand: `cd <dir> && <supported command>` takes the files relative to <dir>', (t) => {
  const root = fixture(t);
  assert.equal(filteredCommand(COMMAND, ['frontend/e2e/arquivos.spec.ts'], root), 'cd frontend && npm run e2e -- e2e/arquivos.spec.ts');
  assert.equal(filteredCommand('cd ./frontend/ && npm test', ['frontend/e2e/arquivos.spec.ts']), 'cd ./frontend/ && npm test -- e2e/arquivos.spec.ts');
  assert.equal(filteredCommand('cd frontend && make e2e', ['frontend/e2e/arquivos.spec.ts']), null, 'a command it cannot narrow after the cd');
});

// An `e2e` round of runSuite with the child-process boundary faked: Playwright, run from frontend/, names the
// red scenario `e2e/arquivos.spec.ts`; `alone` and `onBase` are the scenario's result rerun alone and on the base.
const RED = '  1) [chromium] › e2e/arquivos.spec.ts:2:1 › CT-201 toast \n\n    Error: toast not visible after 10000ms\n\n  1 failed\n  131 passed (90.0s)\n';
const GREEN = '  1 passed (3.0s)\n';
async function e2eRound(t, { alone, onBase = null }) {
  const cwd = fixture(t);
  const baseDir = onBase ? fixture(t) : null;
  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'suite-subfolder-e2e-684-run-'));
  t.after(() => fs.rmSync(runDir, { recursive: true, force: true, maxRetries: 3 }));
  const commands = [];
  const run = async ({ command, cwd: where, logFile }) => {
    commands.push([where === baseDir ? 'base' : 'branch', command]);
    const result = where === baseDir ? onBase : command === COMMAND ? 'red' : alone;
    fs.appendFileSync(logFile, result === 'red' ? RED : GREEN);
    return { code: result === 'red' ? 1 : 0, timedOut: false, error: null, running: [] };
  };
  const out = await runSuite({
    command: COMMAND, cwd, runDir, round: 4, run, stepId: 'e2e', logName: 'e2e-4', timeoutMs: 30 * 60e3,
    changedFiles: () => ['frontend/src/other.ts'], base: baseDir ? async () => ({ dir: baseDir, commit: 'abc1234def' }) : null,
  });
  return { out, commands };
}

const ALONE = 'cd frontend && npm run e2e -- e2e/arquivos.spec.ts';

test('#684 E2E round in a subfolder: a red scenario that passes alone is flaky, not counted', async (t) => {
  const { out, commands } = await e2eRound(t, { alone: 'green' });
  assert.deepEqual(commands, [['branch', COMMAND], ['branch', ALONE]]);
  assert.equal(out.status, 'pass', out.message);
  assert.deepEqual(out.flaky.map((f) => f.file), ['frontend/e2e/arquivos.spec.ts']);
});

test('#684 E2E round in a subfolder: a red scenario red alone is checked on the base, and red there too it is pre-existing', async (t) => {
  const { out, commands } = await e2eRound(t, { alone: 'red', onBase: 'red' });
  assert.deepEqual(commands.at(-1), ['base', ALONE]);
  assert.equal(out.base_check?.status, 'done', JSON.stringify(out.base_check));
  assert.equal(out.status, 'pass', out.message);
  assert.deepEqual(out.preexisting_failures.map((f) => f.file), ['frontend/e2e/arquivos.spec.ts']);
});

test('#684 E2E round in a subfolder: a failure whose class cannot be told says so in the message, not "in the change"', async (t) => {
  const { out } = await e2eRound(t, { alone: 'red' });
  assert.equal(out.status, 'fail');
  assert.deepEqual({ in_change: out.in_change, outside_change: out.outside_change, cannot_tell: out.cannot_tell }, { in_change: 1, outside_change: 0, cannot_tell: 1 });
  assert.match(out.message, /1 failing test \(cannot tell for 1\)/);
  assert.doesNotMatch(out.message, /in the change/);
});
