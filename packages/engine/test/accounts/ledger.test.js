// #903 acceptance (written before the code): the ledger of the accounts' calls, <workspace>/accounts/ledger.jsonl
// (packages/engine/domains/accounts/ledger.js).
// The contract this file pins (names are assumptions, the issue gives none; the developer implements them):
// - recordCall(ws, call, { waitMs }?) → Promise, resolved once the call is in the file (also when its id already was).
//   call: { id, time (UTC ISO), accountId, model, tokens: { input, output, cache_read, cache_write }, usd (what the
//   call reported; absent or null: no cost), runId (null: outside a run), simulated (true: kept under `simulation:`) }.
//   waitMs: how long to wait for the lock. The lock is the slot `ledger` of the accounts folder.
// - a line: { id, time, accountId, model, tokens, usd, source: 'official' | 'estimate' | 'unknown', runId }.
// - readTotals(ws, { accountId, period: 'day' | 'week' | 'month', now }) → { usd, complete, estimated, tokens, byModel,
//   unreadable }. now: the instant (epoch ms) whose day, week or month is read, Date.now() when absent.
//   complete: false when a call's cost is unknown; estimated: some dollars were calculated from tokens;
//   tokens: { input, output, cache, total } (tokenFigure: total = input + output);
//   byModel: [{ model, share, … }], share from 0 to 1; unreadable: the lines that could not be read.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { spawn, spawnSync } = require('child_process');
const { acquireSlot } = require('../../engine/machine-slot');
const { layout } = require('../../domains/workspace/workspace');
const { writeSettings } = require('../../domains/workspace/settings');
const { readConfig, readState, writeConfig, writeState } = require('../../domains/accounts/store');

// required inside each test: the module does not exist before the change
const load = () => require('../../domains/accounts/ledger');

const KEY = 'sk-test-903-never-saved';
const NOW = Date.parse('2026-12-16T15:00:00.000Z');
const TOKENS = { input: 100, output: 50, cache_read: 1000, cache_write: 10 };
const CALL = { id: 'c1', time: '2026-12-16T14:00:00.000Z', accountId: 'a1', model: 'model-a', tokens: TOKENS, usd: 0.5, runId: 'run-1' };
const TODAY = { accountId: 'a1', period: 'day', now: NOW };
const NO_TOKENS = { input: 0, output: 0, cache: 0, total: 0 };

function newWorkspace(t, settings = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-903-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const ws = layout(dir);
  writeSettings(ws, { timeZone: 'UTC', ...settings });
  return ws;
}
const accountsDir = (ws) => path.join(ws.root, 'accounts');
const ledgerFile = (ws) => path.join(accountsDir(ws), 'ledger.jsonl');
const ledgerText = (ws) => fs.readFileSync(ledgerFile(ws), 'utf8');
// every line parsed: a cut or mixed line throws
const savedLines = (ws) => ledgerText(ws).trimEnd().split('\n').map((l) => JSON.parse(l));

// ---- one line per call ------------------------------------------------------------------------------

test('#903 a call is saved as one line with the fields of the format', async (t) => {
  const { recordCall } = load();
  const ws = newWorkspace(t);
  await recordCall(ws, CALL);
  await recordCall(ws, { ...CALL, id: 'c2', runId: null });
  const line = { id: 'c1', time: CALL.time, accountId: 'a1', model: 'model-a', tokens: TOKENS, usd: 0.5, source: 'official', runId: 'run-1' };
  assert.deepEqual(savedLines(ws), [line, { ...line, id: 'c2', runId: null }]);
});

test('#903 a call id recorded again keeps the first record and counts once', async (t) => {
  const { readTotals, recordCall } = load();
  const ws = newWorkspace(t);
  await recordCall(ws, CALL);
  const before = ledgerText(ws);
  await recordCall(ws, { ...CALL, usd: 9, model: 'model-b' });
  assert.equal(ledgerText(ws), before);
  assert.equal((await readTotals(ws, TODAY)).usd, 0.5);
});

for (const [field, change] of [
  ['apiKey', { apiKey: KEY }],
  ['apiKey', { tokens: { ...TOKENS, apiKey: KEY } }],
  ['usd', { usd: KEY }],
]) {
  test(`#903 a call with ${JSON.stringify(Object.keys(change)[0])} holding a key is refused, naming ${field} and never the key`, async (t) => {
    const { recordCall } = load();
    const ws = newWorkspace(t);
    await recordCall(ws, CALL);
    const before = ledgerText(ws);
    await assert.rejects(async () => recordCall(ws, { ...CALL, id: 'c2', ...change }), (e) => {
      assert.match(e.message, new RegExp(field));
      assert.equal(e.message.includes(KEY), false);
      return true;
    });
    assert.equal(ledgerText(ws), before);
  });
}

// ---- two processes ----------------------------------------------------------------------------------

// a process of test/fixtures/ledger-writer.js: { next() → its next line of output, record(calls) → its result }
function writer(t, ws, name) {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'fixtures', 'ledger-writer.js'), ws.root], {
    // a locks folder of its own, as two processes with another TMP have: the ledger's lock cannot depend on it
    env: { ...process.env, CRAFTORIO_LOCKS_DIR: path.join(ws.root, `locks-${name}`) }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
  let errors = '';
  child.stderr.on('data', (d) => { errors += d; });
  const ended = new Promise((resolve) => child.on('close', resolve));
  t.after(() => { child.kill('SIGKILL'); return ended; });
  const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const next = async () => {
    const { value, done } = await lines.next();
    if (done) { await ended; throw new Error(`the writer process ended: ${errors.slice(0, 600)}`); }
    return value;
  };
  return { next, record: async (calls) => { child.stdin.write(`${JSON.stringify(calls)}\n`); return JSON.parse(await next()); } };
}
async function twoWriters(t, ws) {
  const writers = ['one', 'two'].map((name) => writer(t, ws, name));
  for (const w of writers) assert.equal(await w.next(), 'ready');
  return writers;
}

test('#903 two processes writing two calls each at once leave four whole lines and no lock file', { timeout: 60000 }, async (t) => {
  load();
  const ws = newWorkspace(t);
  const writers = await twoWriters(t, ws);
  const results = await Promise.all(writers.map((w, i) => w.record([{ ...CALL, id: `${i}-first` }, { ...CALL, id: `${i}-second` }])));
  assert.deepEqual(results, [{ ok: true }, { ok: true }]);
  assert.deepEqual(savedLines(ws).map((l) => l.id).sort(), ['0-first', '0-second', '1-first', '1-second']);
  assert.deepEqual(fs.readdirSync(accountsDir(ws)), ['ledger.jsonl']);
});

test('#903 the same call recorded by two processes at once leaves one line and counts once', { timeout: 60000 }, async (t) => {
  const { readTotals } = load();
  const ws = newWorkspace(t);
  const writers = await twoWriters(t, ws);
  // several rounds: one alone could miss the moment both look for the id
  for (let round = 1; round <= 5; round++) {
    const results = await Promise.all(writers.map((w) => w.record([{ ...CALL, id: `round-${round}` }])));
    assert.deepEqual(results, [{ ok: true }, { ok: true }]);
    assert.equal(savedLines(ws).length, round);
  }
  assert.equal((await readTotals(ws, TODAY)).usd, 2.5);
});

// ---- totals -----------------------------------------------------------------------------------------

test('#903 the totals of an account add its tokens and dollars, and share them per model without the cache', async (t) => {
  const { readTotals, recordCall } = load();
  const ws = newWorkspace(t);
  await recordCall(ws, { ...CALL, id: 'c1', model: 'model-a', tokens: { input: 100, output: 100, cache_read: 0, cache_write: 0 }, usd: 0.5 });
  await recordCall(ws, { ...CALL, id: 'c2', model: 'model-a', tokens: { input: 60, output: 40, cache_read: 0, cache_write: 0 }, usd: 0.25 });
  await recordCall(ws, { ...CALL, id: 'c3', model: 'model-b', tokens: { input: 70, output: 30, cache_read: 5000, cache_write: 200 }, usd: 1 });
  await recordCall(ws, { ...CALL, id: 'c4', accountId: 'a2', usd: 8 });
  const totals = await readTotals(ws, TODAY);
  assert.equal(totals.usd, 1.75);
  assert.equal(totals.complete, true);
  assert.equal(totals.estimated, false);
  assert.deepEqual(totals.tokens, { input: 230, output: 170, cache: 5200, total: 400 });
  assert.deepEqual(Object.fromEntries(totals.byModel.map((m) => [m.model, m.share])), { 'model-a': 0.75, 'model-b': 0.25 });
});

for (const period of ['day', 'week', 'month']) {
  test(`#903 with no ledger the totals of the ${period} are zero and complete, and no folder is created`, async (t) => {
    const { readTotals } = load();
    const ws = newWorkspace(t);
    const { usd, complete, estimated, tokens, byModel, unreadable } = await readTotals(ws, { ...TODAY, period });
    assert.deepEqual({ usd, complete, estimated, tokens, byModel, unreadable }, { usd: 0, complete: true, estimated: false, tokens: NO_TOKENS, byModel: [], unreadable: 0 });
    assert.equal(fs.existsSync(accountsDir(ws)), false);
  });
}

// ---- periods: New York, whose clocks change on 8 March and 1 November 2026 ------------------------------

for (const [period, now, start] of [
  ['day', '2026-03-08T18:00:00.000Z', '2026-03-08T05:00:00.000Z'], // the day the clocks go forward
  ['day', '2026-03-09T18:00:00.000Z', '2026-03-09T04:00:00.000Z'],
  ['week', '2026-03-08T18:00:00.000Z', '2026-03-02T05:00:00.000Z'], // a Sunday: the week of Monday 2
  ['week', '2026-03-09T18:00:00.000Z', '2026-03-09T04:00:00.000Z'],
  ['month', '2026-03-20T18:00:00.000Z', '2026-03-01T05:00:00.000Z'],
  ['day', '2026-11-01T18:00:00.000Z', '2026-11-01T04:00:00.000Z'], // the day the clocks go back
  ['day', '2026-11-02T18:00:00.000Z', '2026-11-02T05:00:00.000Z'],
  ['week', '2026-11-01T18:00:00.000Z', '2026-10-26T04:00:00.000Z'],
  ['week', '2026-11-02T18:00:00.000Z', '2026-11-02T05:00:00.000Z'],
  ['month', '2026-11-20T18:00:00.000Z', '2026-11-01T04:00:00.000Z'],
]) {
  test(`#903 in New York the ${period} of ${now} starts at ${start}, a call at that instant included`, async (t) => {
    const { readTotals, recordCall } = load();
    const ws = newWorkspace(t, { timeZone: 'America/New_York' });
    await recordCall(ws, { ...CALL, id: 'before', time: new Date(Date.parse(start) - 1).toISOString(), usd: 4 });
    await recordCall(ws, { ...CALL, id: 'at', time: start, usd: 1 });
    await recordCall(ws, { ...CALL, id: 'now', time: now, usd: 2 });
    assert.equal((await readTotals(ws, { accountId: 'a1', period, now: Date.parse(now) })).usd, 3);
  });
}

// ---- cost -------------------------------------------------------------------------------------------

test("#903 a call with no cost is priced from its tokens at the owner's price, labelled an estimate in the line and the totals", async (t) => {
  const { readTotals, recordCall } = load();
  const ws = newWorkspace(t, { prices: { 'model-a': { input: 2, output: 10, cache_read: 1 } } });
  await recordCall(ws, { ...CALL, usd: null, tokens: { input: 1e6, output: 5e5, cache_read: 1e6, cache_write: 0 } });
  const [line] = savedLines(ws);
  assert.equal(line.source, 'estimate');
  assert.equal(line.usd, 8);
  const totals = await readTotals(ws, TODAY);
  assert.equal(totals.usd, 8);
  assert.equal(totals.estimated, true);
  assert.equal(totals.complete, true);
});

test("#903 without a price of the owner's, the CLI's own table prices the tokens", async (t) => {
  const { recordCall } = load();
  const ws = newWorkspace(t);
  await recordCall(ws, { ...CALL, model: 'claude-haiku-5-5', usd: null });
  const [line] = savedLines(ws);
  assert.equal(line.source, 'estimate');
  assert.ok(line.usd > 0);
});

for (const [what, change] of [
  ['tokens and no known price', { usd: null }],
  ['no tokens', { usd: null, tokens: null }],
]) {
  test(`#903 a call with no cost and ${what} is unknown and leaves the spending incomplete`, async (t) => {
    const { readTotals, recordCall } = load();
    const ws = newWorkspace(t);
    await recordCall(ws, CALL);
    await recordCall(ws, { ...CALL, id: 'c2', accountId: 'a2' });
    await recordCall(ws, { ...CALL, id: 'c3', ...change });
    const line = savedLines(ws)[2];
    assert.equal(line.usd, null);
    assert.equal(line.source, 'unknown');
    const totals = await readTotals(ws, TODAY);
    assert.equal(totals.complete, false);
    assert.equal(totals.usd, 0.5); // what is known still counts
    assert.equal((await readTotals(ws, { ...TODAY, accountId: 'a2' })).complete, true); // only that account
  });
}

test('#903 a reported cost of zero is official, also on a model with a price, and the spending stays complete', async (t) => {
  const { readTotals, recordCall } = load();
  const ws = newWorkspace(t, { prices: { 'model-a': { input: 2, output: 10 } } });
  await recordCall(ws, { ...CALL, usd: 0 });
  const [line] = savedLines(ws);
  assert.equal(line.usd, 0);
  assert.equal(line.source, 'official');
  const totals = await readTotals(ws, TODAY);
  assert.equal(totals.usd, 0);
  assert.equal(totals.complete, true);
  assert.equal(totals.estimated, false);
});

test('#903 a simulated call is kept under the simulation: prefix and changes no real total', async (t) => {
  const { readTotals, recordCall } = load();
  const ws = newWorkspace(t);
  await recordCall(ws, { ...CALL, usd: null, simulated: true });
  assert.equal(savedLines(ws)[0].accountId, 'simulation:a1');
  const { usd, complete, tokens, byModel } = await readTotals(ws, TODAY);
  assert.deepEqual({ usd, complete, tokens, byModel }, { usd: 0, complete: true, tokens: NO_TOKENS, byModel: [] });
});

// ---- failures ---------------------------------------------------------------------------------------

for (const [what, block, reason] of [
  ['the accounts folder cannot be created', (ws) => fs.writeFileSync(accountsDir(ws), 'a file in its place'), /EEXIST|ENOTDIR|exists|not a (directory|folder)/i],
  ['the file cannot be written', (ws) => fs.mkdirSync(ledgerFile(ws), { recursive: true }), /EISDIR|EPERM|EACCES|directory|folder|permi/i],
]) {
  test(`#903 when ${what} the caller gets an error naming the ledger and the reason`, async (t) => {
    const { recordCall } = load();
    const ws = newWorkspace(t);
    block(ws);
    await assert.rejects(async () => recordCall(ws, CALL), (e) => {
      assert.match(e.message, /ledger/i);
      assert.match(e.message, reason);
      return true;
    });
  });
}

test('#903 when the lock is not obtained in time the caller gets an error, and the call is not in the ledger', { timeout: 60000 }, async (t) => {
  const { readTotals, recordCall } = load();
  const ws = newWorkspace(t);
  const held = await acquireSlot('ledger', { dir: accountsDir(ws), holder: 'test' });
  try {
    await assert.rejects(async () => recordCall(ws, CALL, { waitMs: 200 }), (e) => {
      assert.match(e.message, /ledger/i);
      assert.match(e.message, /held|lock|slot|wait/i);
      return true;
    });
  } finally {
    held.release();
  }
  assert.equal((await readTotals(ws, TODAY)).usd, 0);
  await recordCall(ws, CALL); // the same call can be recorded once the lock is free
  assert.equal((await readTotals(ws, TODAY)).usd, 0.5);
});

test('#903 a line cut short stays as it is, is counted as unreadable, and the next call gets a line of its own', async (t) => {
  const { readTotals, recordCall } = load();
  const ws = newWorkspace(t);
  await recordCall(ws, CALL);
  const cut = '{"id":"c2","time":"2026-12-16T14:0';
  fs.appendFileSync(ledgerFile(ws), cut);
  const damaged = ledgerText(ws);
  const before = await readTotals(ws, TODAY);
  assert.equal(before.usd, 0.5);
  assert.equal(before.unreadable, 1);
  assert.equal(ledgerText(ws), damaged);

  await recordCall(ws, { ...CALL, id: 'c3', usd: 0.25 });
  const lines = ledgerText(ws).trimEnd().split('\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[1], cut);
  assert.equal(JSON.parse(lines[2]).id, 'c3');
  const after = await readTotals(ws, TODAY);
  assert.equal(after.usd, 0.75);
  assert.equal(after.unreadable, 1);
});

test('#903 a call whose process died while writing it can be recorded again, past the lock and the cut line left behind', { timeout: 60000 }, async (t) => {
  const { readTotals, recordCall } = load();
  const ws = newWorkspace(t);
  await recordCall(ws, CALL);
  const whole = ledgerText(ws);
  fs.writeFileSync(ledgerFile(ws), whole.slice(0, -5)); // the id is in the cut line, the call is not recorded
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  fs.writeFileSync(path.join(accountsDir(ws), 'ledger.slot'), JSON.stringify({ pid: dead, host: os.hostname(), token: 'left', started: Date.now() }));
  await recordCall(ws, CALL);
  assert.equal(ledgerText(ws), `${whole.slice(0, -5)}\n${whole}`);
  const { usd, unreadable } = await readTotals(ws, TODAY);
  assert.deepEqual({ usd, unreadable }, { usd: 0.5, unreadable: 1 });
  assert.deepEqual(fs.readdirSync(accountsDir(ws)), ['ledger.jsonl']);
});

// ---- what stays as it was---------------------------------------------------------------------------

test('#903 recording a call leaves config.json and state.json alone and does not wait for their lock', { timeout: 60000 }, async (t) => {
  const { recordCall } = load();
  const ws = newWorkspace(t);
  await writeConfig(ws, { threshold: 80 }, { revision: 0 });
  await writeState(ws, { accounts: { a1: { blockedUntil: null } } }, { revision: 0 });
  const stored = () => ['config.json', 'state.json'].map((f) => fs.readFileSync(path.join(accountsDir(ws), f), 'utf8'));
  const before = stored();
  const held = await acquireSlot('write', { dir: accountsDir(ws), holder: 'test' });
  try { await recordCall(ws, CALL, { waitMs: 200 }); } finally { held.release(); }
  assert.deepEqual(stored(), before);
  assert.equal(savedLines(ws).length, 1);
  assert.equal((await writeConfig(ws, { threshold: 85 }, { revision: readConfig(ws).revision })).revision, 2);
  assert.equal(readState(ws).revision, 1);
});
