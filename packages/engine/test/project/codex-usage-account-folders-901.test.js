// #901 internals: the account folders of packages/engine/domains/local/local-usage.js scanLocalUsage. A link to
// the default folder is read once, the other accounts stay out of the machine's figures, and a removed
// rollout of an account leaves the kept entries.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { scanLocalUsage } = require('../../domains/local/local-usage');

function writeRollout(dir, id, ts, used) {
  const day = path.join(dir, 'sessions', '2026', '12', '11');
  fs.mkdirSync(day, { recursive: true });
  const file = path.join(day, `rollout-${id}.jsonl`);
  fs.writeFileSync(file, [
    { timestamp: ts, type: 'session_meta', payload: { id } },
    { timestamp: ts, type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 10, output_tokens: 5 } }, rate_limits: { primary: { used_percent: used, window_minutes: 300, resets_at: 1797000000 } } } },
  ].map((o) => JSON.stringify(o) + '\n').join(''));
  return file;
}

function setUp(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-901i-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const main = path.join(home, '.codex');
  const other = path.join(root, 'other');
  writeRollout(main, 'main', '2026-12-11T10:00:00.000Z', 30);
  return { root, home, main, other };
}
const used = (r) => r.plans.codexAccounts.map((a) => a.plan?.windows[0].usedPercent ?? null);

test('#901 an account folder that links to the default one is read once', (t) => {
  const { root, home, main } = setUp(t);
  const link = path.join(root, 'link');
  fs.symlinkSync(main, link, 'junction');
  const r = scanLocalUsage({ home, codexDirs: [link] });
  assert.deepEqual(used(r), [30]);
  assert.equal(r.scan.files, 1);
});

test('#901 another account asked twice is read once, and only its plan is returned', (t) => {
  const { home, other } = setUp(t);
  writeRollout(other, 'old', '2026-12-11T11:00:00.000Z', 50);
  writeRollout(other, 'new', '2026-12-11T12:00:00.000Z', 70);
  const alone = scanLocalUsage({ home });
  const r = scanLocalUsage({ home, codexDirs: [other, other] });
  assert.deepEqual(used(r), [70, 70]);
  assert.equal(r.scan.files, 3);
  assert.deepEqual([r.records, [...r.sessions], r.plans.codex], [alone.records, [...alone.sessions], alone.plans.codex]);
  assert.equal('codexAccounts' in alone.plans, false);
});

test('#901 a removed rollout of an account is gone; a scan without the account keeps its entries', (t) => {
  const { home, other } = setUp(t);
  const file = writeRollout(other, 'old', '2026-12-11T11:00:00.000Z', 50);
  const states = new Map();
  scanLocalUsage({ home, states, codexDirs: [other] });
  assert.deepEqual(scanLocalUsage({ home, states }).gone, []);
  assert.equal(states.has(file), true);
  fs.rmSync(file);
  const r = scanLocalUsage({ home, states, codexDirs: [other] });
  assert.deepEqual(r.gone, [file]);
  assert.deepEqual(used(r), [null]);
});
