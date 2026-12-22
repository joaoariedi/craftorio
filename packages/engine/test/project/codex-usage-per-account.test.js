// #901 acceptance: the Codex plan windows are read per account folder, not only from the default one.
//
// The contract these tests assume (packages/engine/domains/local/local-usage.js):
//
//   readLocalUsage({ home, codexDirs }) and readLocalUsageAsync({ home, index, codexDirs })
//     - `codexDirs`: the Codex accounts' config folders (an account's `dir` in Settings, what CODEX_HOME
//       would be: the rollouts are under <dir>/sessions);
//     - the result's `plans.codexAccounts`: one { dir, plan } per folder asked, in that order, `dir` as
//       it was given and `plan` in codexPlan()'s shape (windows, updatedAt), or null when no plan could
//       be read there. A plan that reports only the 5-hour window is a plan with that one window;
//     - `plans.codex` stays the default folder's plan;
//     - an account folder that is the default one is not scanned a second time (`scan`, `records`).
//
// Whether the records of the other account folders join the machine's totals is not fixed here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readLocalUsage, readLocalUsageAsync } = require('../../domains/local/local-usage');
const { openStore } = require('../../domains/workspace/store');

const jl = (...objs) => objs.map((o) => JSON.stringify(o)).join('\n') + '\n';
const RESETS_5H = 1797000000; // 2026-12-11T14:40:00Z
const RESETS_WEEK = 1797400000; // 2026-12-16T05:46:40Z
const fiveHours = (used) => ({ used_percent: used, window_minutes: 300, resets_at: RESETS_5H });
const weekly = (used) => ({ used_percent: used, window_minutes: 10080, resets_at: RESETS_WEEK });

function tempRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-901-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

// One rollout under the Codex config folder `dir`: a turn at `ts` with the plan's limits (none without `limits`).
function writeRollout(dir, { id, ts, limits }) {
  const day = path.join(dir, 'sessions', '2026', '12', '11');
  fs.mkdirSync(day, { recursive: true });
  fs.writeFileSync(path.join(day, `rollout-${id}.jsonl`), jl(
    { timestamp: ts, type: 'session_meta', payload: { id } },
    { timestamp: ts, type: 'turn_context', payload: { model: 'gpt-6-luna' } },
    { timestamp: ts, type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 5 } }, ...(limits ? { rate_limits: { plan_type: 'plus', ...limits } } : {}) } },
  ));
}

// A home whose default Codex folder was used at 10:00, and a second account used later, at 11:00.
function twoAccounts(t) {
  const root = tempRoot(t);
  const home = path.join(root, 'home');
  const first = path.join(home, '.codex');
  const second = path.join(root, 'codex-2');
  writeRollout(first, { id: 'first', ts: '2026-12-11T10:00:00.000Z', limits: { primary: fiveHours(30), secondary: weekly(12) } });
  writeRollout(second, { id: 'second', ts: '2026-12-11T11:00:00.000Z', limits: { primary: fiveHours(85), secondary: weekly(64) } });
  return { root, home, first, second };
}

const windows = (short, week) => [
  { label: '5-hour window', usedPercent: short, windowMinutes: 300, resetsAt: '2026-12-11T14:40:00.000Z' },
  { label: '7-day window', usedPercent: week, windowMinutes: 10080, resetsAt: '2026-12-16T05:46:40.000Z' },
];
const read = (accounts) => accounts?.map(({ dir, plan }) => ({ dir, windows: plan?.windows, updatedAt: plan?.updatedAt }));

test('#901 two Codex folders return their own windows and reading time, in the order asked', (t) => {
  const { home, first, second } = twoAccounts(t);
  const { plans } = readLocalUsage({ home, codexDirs: [second, first] });
  assert.deepEqual(read(plans.codexAccounts), [
    { dir: second, windows: windows(85, 64), updatedAt: '2026-12-11T11:00:00.000Z' },
    { dir: first, windows: windows(30, 12), updatedAt: '2026-12-11T10:00:00.000Z' },
  ]);
  assert.equal(plans.codex.windows[0].usedPercent, 30, 'the default plan is not replaced by the newer one of another account');
});

test('#901 the usage worker returns the same windows per account folder', async (t) => {
  const { home, first, second } = twoAccounts(t);
  const { plans } = await readLocalUsageAsync({ home, codexDirs: [first, second] });
  assert.deepEqual(read(plans.codexAccounts), [
    { dir: first, windows: windows(30, 12), updatedAt: '2026-12-11T10:00:00.000Z' },
    { dir: second, windows: windows(85, 64), updatedAt: '2026-12-11T11:00:00.000Z' },
  ]);
});

test('#901 a plan with only the 5-hour window is told apart from a plan that could not be read', (t) => {
  const root = tempRoot(t);
  const shortOnly = path.join(root, 'short-only');
  const noLimits = path.join(root, 'no-limits');
  const missing = path.join(root, 'missing');
  writeRollout(shortOnly, { id: 'short', ts: '2026-12-11T10:00:00.000Z', limits: { primary: fiveHours(0), secondary: null } });
  writeRollout(noLimits, { id: 'none', ts: '2026-12-11T10:00:00.000Z' });
  const { plans } = readLocalUsage({ home: path.join(root, 'home'), codexDirs: [shortOnly, noLimits, missing] });
  assert.deepEqual(plans.codexAccounts?.map((a) => a.plan && a.plan.windows), [[windows(0, 0)[0]], null, null]);
});

test('#901 an account on the default folder is read once', (t) => {
  const { home, first } = twoAccounts(t);
  // the same folder, also written with a trailing separator
  const { plans, records, scan } = readLocalUsage({ home, codexDirs: [first, first + path.sep] });
  assert.deepEqual(plans.codexAccounts?.map((a) => a.plan?.windows), [windows(30, 12), windows(30, 12)]);
  assert.equal(scan.files, 1);
  assert.equal(scan.parsedFiles, 1);
  assert.equal(records.length, 1);
});

test('#901 reading the accounts leaves the default folder\'s figures and index entries as they were', async (t) => {
  const { root, home, first, second } = twoAccounts(t);
  const store = openStore({ root, runs: path.join(root, 'runs'), backlog: path.join(root, 'backlog'), index: path.join(root, 'index.db') });
  const { DatabaseSync } = require('node:sqlite');
  const defaultRows = () => {
    const db = new DatabaseSync(store.path);
    try {
      return db.prepare('SELECT file, key, state FROM usage_files ORDER BY file').all()
        .filter((r) => r.file.startsWith(first + path.sep)).map((r) => [r.file, r.key, r.state]);
    } finally { db.close(); }
  };
  const figures = ({ records, sessions, plans }) => ({ records, sessions: [...sessions], plan: plans.codex });
  const machine = () => readLocalUsageAsync({ home, index: store.path });
  try {
    const before = figures(await machine());
    await machine(); // answered once the first call's entries are saved
    const rows = defaultRows();
    assert.equal(rows.length, 1);

    const asked = await readLocalUsageAsync({ home, index: store.path, codexDirs: [first, second] });
    assert.deepEqual(asked.plans.codexAccounts?.map((a) => a.plan?.windows[0].usedPercent), [30, 85]);

    assert.deepEqual(figures(await machine()), before);
    await machine(); // answered once any save of the call above is done
    assert.deepEqual(defaultRows(), rows);
  } finally { store.close(); }
});
