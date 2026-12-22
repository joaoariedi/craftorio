// #697 the base check feeds the project's known flaky tests: a test red in the base check's whole suite and
// green on its re-run (#613's flaky sighting) also enters backlog/flaky-tests/<project>.json (flaky-tests.js,
// the list runs and the PR's CI rerun read), with count 1 and the time; a test red in both rounds does not.
// Seam: runBaseCheck (packages/engine/domains/project/base-health.js) with faked runSuite / rerunFiles / exec,
// as in base-health-rerun.test.js; the list read back through flaky-tests.js knownFlaky.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fixture } = require('../worktree-helpers');

const load = () => require('../../domains/project/base-health');
const loadStore = () => require('../../engine/base-health-store');
const loadFlaky = () => require('../../engine/flaky-tests');

const PROJECT = 'proj-697-flaky';
const FLAKY = { test: 'loads under load', file: 'test/load.test.js', error: 'timed out' };
const BROKEN = { test: 'cart totals include tax', file: 'test/cart.test.js', error: 'expected 110, got 100' };

let savedLocks;
test.beforeEach(() => { savedLocks = process.env.CRAFTORIO_LOCKS_DIR; });
test.afterEach(() => { if (savedLocks === undefined) delete process.env.CRAFTORIO_LOCKS_DIR; else process.env.CRAFTORIO_LOCKS_DIR = savedLocks; });

function tmpWs(t) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'bh697-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true, maxRetries: 3 }));
  fs.mkdirSync(path.join(ws, 'backlog'), { recursive: true });
  const locks = path.join(ws, 'locks');
  fs.mkdirSync(locks, { recursive: true });
  process.env.CRAFTORIO_LOCKS_DIR = locks;
  return { ws, locks };
}

const exec = async () => 'https://github.com/o/r/issues/901';
const runSuiteOf = (failures) => async () => ({ failures: failures.map((f) => ({ ...f })), log: 'suite red' });
const rerunOf = (stillRed) => async () => ({ failures: stillRed.map((f) => ({ ...f, error: 'still red' })), log: 'rerun log' });

test('#697 a test red in the base check\'s whole suite and green on its re-run enters the project\'s flaky list; one red twice does not', async (t) => {
  const { ws, locks } = tmpWs(t);
  const f = fixture(t, 'canonical');
  await load().runBaseCheck(ws, {
    projectId: PROJECT, repo: f.repo, base: 'main', platform: 'github', ghRepo: 'o/r', trigger: 'merge', onRed: 'fix',
    releaseHoldsBase: () => false, slot: { dir: locks, holder: 'base-check', pollMs: 20 },
    runSuite: runSuiteOf([FLAKY, BROKEN]), rerunFiles: rerunOf([BROKEN]), exec,
  });
  const listPath = loadStore().flakyListPath(ws, PROJECT);
  assert.equal(listPath.replace(/\\/g, '/').includes('/backlog/flaky-tests/'), true, `the list lives in backlog/flaky-tests: ${listPath}`);
  assert.equal(fs.existsSync(listPath), true, 'the list file is written');
  const entry = loadFlaky().knownFlaky(listPath, { file: FLAKY.file, test: FLAKY.test });
  assert.equal(entry === null, false, 'the test red then green is a known flaky test now');
  assert.equal(entry.count, 1);
  assert.equal(typeof entry.last_at, 'string');
  assert.equal(Number.isNaN(Date.parse(entry.last_at)), false, `last_at is a time: ${entry.last_at}`);
  assert.equal(loadFlaky().knownFlaky(listPath, { file: BROKEN.file, test: BROKEN.test }), null, 'red twice: a real failure, never flaky');
});

test('#697 a base check whose re-run stays red writes nobody into the flaky list', async (t) => {
  const { ws, locks } = tmpWs(t);
  const f = fixture(t, 'canonical');
  await load().runBaseCheck(ws, {
    projectId: PROJECT, repo: f.repo, base: 'main', platform: 'github', ghRepo: 'o/r', trigger: 'merge', onRed: 'fix',
    releaseHoldsBase: () => false, slot: { dir: locks, holder: 'base-check', pollMs: 20 },
    runSuite: runSuiteOf([BROKEN]), rerunFiles: rerunOf([BROKEN]), exec,
  });
  assert.deepEqual(loadFlaky().flakyRanking(loadStore().flakyListPath(ws, PROJECT)).map((e) => e.test), []);
});
