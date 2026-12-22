// #528 (and #529-#540, #495): an agent's whole `npm test` (scripts/test.js, #455) takes the
// machine-wide `suite` slot; the test files it runs must inherit it (SUITE_SLOT_ENV, as the suite
// step's child does), or a test that takes the slot itself (the base check's runBaseCheck, #527)
// waits for its own runner until it times out. Acceptance test written before the fix.
//
// Seam: scripts/test.js run as a whole suite (no file list) in agent mode, on a copy of the runner
// in a temp root whose test/ folder holds one probe file: the probe takes the suite slot (a short
// wait) and writes whether it got it. The copy's full flow (scripts/run.js) is absent and fails:
// only the probe's result is checked.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { SUITE_SLOT_ENV } = require('../../engine/machine-slot');

const root = path.join(__dirname, '..', '..', '..', '..');
const RUNNER = [
  'scripts/test.js', 'scripts/test-exit.js', 'scripts/test-reporter-agent.js', 'scripts/test-reporter-slowest.js',
  'scripts/test-shard.js', // #428 CI's shards (CRAFTORIO_TEST_SHARD)
  'scripts/source-tree.js', 'package.json', // the workspaces' test folders (phase 2 of the reorganisation study)
  'packages/engine/engine/agent-test-report.js', 'packages/engine/engine/machine-slot.js', 'packages/engine/engine/test-timeouts.js', 'packages/engine/engine/affected-tests.js',
  // affected-tests.js runs git with the engine's safe arguments
  'packages/engine/engine/engine-git.js',
  'packages/shared/event-record.js', // #1013: blocking.js records subprocess failures
  'packages/engine/engine/blocking.js', // #657: engine-git.js records how long it held the engine
  // #553: the name of the list file's variable (TEST_FILES_ENV)
  'packages/engine/engine/suite-command-line.js',
  // #695: affected-tests.js reads the tests' file reads and shares the comment remover
  'packages/engine/engine/source-text.js', 'packages/engine/engine/test-reads.js',
  // #495: affected-tests.js shares the import rule of the move check
  'packages/engine/engine/import-specifiers.js',
  // #244: affected-tests.js selects the front's tests by module
  'packages/engine/engine/front-module-selection.js',
  // #444: affected-tests.js resolves a branch base in the order of the worktree's resolver
  'packages/engine/engine/base-ref.js',
  // #684: affected-tests.js reads a failure's file from the folder a `cd <dir> &&` command runs in
  'packages/engine/engine/filtered-command.js', 'packages/engine/engine/package-script.js', 'packages/engine/engine/output-lines.js',
  // #719: filtered-command.js splits a command line with the suite's shared parser
  'packages/engine/engine/suite-command-parts.js',
  // T2b: the runner bridges the old MULTIAGENT_* names first
  'packages/engine/domains/workspace/legacy-env.js',
  // #239: source-tree.js matches the fronts' globs with the shared helper
  'packages/shared/globs.js',
  // #611: base-ref.js checks a branch name with the shared two-branch rule
  'packages/shared/project-branches.js',
];
// the packages the runner requires by name, linked as npm's workspace install does
const PACKAGES = { engine: 'packages/engine', shared: 'packages/shared' };

const PROBE = `const test = require('node:test');
const fs = require('fs');
const slot = require('@craftorio/engine/engine/machine-slot');
test('takes the suite slot', async () => {
  const out = { inheritEnv: process.env[slot.SUITE_SLOT_ENV] || null };
  try {
    const held = await slot.acquireSlot(slot.SUITE_SLOT, { waitMs: 3000, pollMs: 100, holder: 'probe' });
    out.got = true;
    out.inherited = !!held.inherited;
    held.release();
  } catch (e) {
    out.got = false;
    out.error = e.message;
  }
  fs.writeFileSync(process.env.PROBE_OUT, JSON.stringify(out));
});
`;

function copyRunner(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-slot-528-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  for (const f of RUNNER) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.copyFileSync(path.join(root, f), path.join(dir, f));
  }
  fs.mkdirSync(path.join(dir, 'node_modules', '@craftorio'), { recursive: true });
  for (const [name, folder] of Object.entries(PACKAGES)) fs.symlinkSync(path.join(dir, folder), path.join(dir, 'node_modules', '@craftorio', name), 'junction');
  fs.mkdirSync(path.join(dir, 'test'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'test', 'probe.test.js'), PROBE);
  fs.mkdirSync(path.join(dir, 'locks'), { recursive: true });
  return dir;
}

test('#528 an agent\'s whole npm test lends its suite slot to the test files it runs: a test taking the slot gets it at once', { timeout: 120000 }, (t) => {
  const dir = copyRunner(t);
  const out = path.join(dir, 'probe.json');
  const locks = path.join(dir, 'locks');
  const env = {
    ...process.env,
    CRAFTORIO_AGENT_MODE: '1', CRAFTORIO_TEST_CONCURRENCY: '1', CRAFTORIO_TEST_TIMEOUT_MS: '30000',
    CRAFTORIO_TEST_HUMAN_LOG: path.join(dir, 'human.log'), CRAFTORIO_LOCKS_DIR: locks, PROBE_OUT: out,
  };
  delete env.NODE_TEST_CONTEXT;
  delete env[SUITE_SLOT_ENV]; // this test may itself run inside a suite step or a base check
  const r = spawnSync(process.execPath, ['scripts/test.js'], { cwd: dir, encoding: 'utf8', env, timeout: 100000 });
  assert.equal(r.error?.code, undefined, 'the runner ends on its own');
  assert.equal(fs.existsSync(out), true, `the probe ran; human log: ${(() => { try { return fs.readFileSync(path.join(dir, 'human.log'), 'utf8').slice(0, 800); } catch { return ''; } })()}`);
  const probe = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(typeof probe.inheritEnv, 'string', 'the test process carries the runner\'s suite slot token');
  assert.equal(probe.got, true, `the probe got the slot without waiting for its own runner: ${probe.error || ''}`);
  assert.equal(probe.inherited, true, 'it got the runner\'s slot (inherited), not a second one');
  assert.equal(fs.existsSync(path.join(locks, 'suite.slot')), false, 'the runner frees the slot when it ends');
});
