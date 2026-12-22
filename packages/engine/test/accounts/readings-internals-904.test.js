// #904: internal details of the account readings (packages/engine/domains/accounts/readings.js) the acceptance
// tests (readings.test.js) leave out: which window a notice is about, windows that follow one another, odd values.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { spawn } = require('child_process');
const { layout } = require('../../domains/workspace/workspace');
const { writeSettings } = require('../../domains/workspace/settings');
const { recordCall } = require('../../domains/accounts/ledger');
const { readState } = require('../../domains/accounts/store');
const {
  readAccount,
  recordClaudeEvent,
  recordCodexPlan,
  recordFailure,
} = require('../../domains/accounts/readings');

const at = (clock) => Date.parse(`2026-12-16T${clock}:00.000Z`);
const iso = (ms) => new Date(ms).toISOString();
const NOW = at('09:00');
const END = at('10:00');

function newWorkspace(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'readings-internals-904-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const ws = layout(dir);
  writeSettings(ws, { timeZone: 'UTC', accountsV2: true });
  return ws;
}
const used = (ws, time, total) => recordCall(ws, { id: `call-${time}`, time: iso(time), accountId: 'a1', model: 'model-a', tokens: { input: total } });
const event = (ws, unifiedWindows, now = NOW) => recordClaudeEvent(ws, { accountId: 'a1', event: { rate_limit_info: { unifiedWindows } }, now });
const fiveHour = (ws, utilization, end, now) => event(ws, { five_hour: { utilization, resetsAt: end / 1000 } }, now);
const plan = (ws, windows, updatedAt) => recordCodexPlan(ws, { accountId: 'a1', plan: { windows, updatedAt } });
const codexWindow = (windowMinutes, usedPercent, resetsAt = null) => ({ windowMinutes, usedPercent, resetsAt });
const notice = (ws, message, now) => recordFailure(ws, { accountId: 'a1', type: 'claude-code', message, now });
const read = (ws, now) => readAccount(ws, { accountId: 'a1', now }).windows;
const referenceOf = (ws, name = 'five-hour') => readState(ws).accounts.a1.windows?.[name]?.reference;

test('#904 a window that ended is followed by as many as the calls started', async (t) => {
  const ws = newWorkspace(t);
  await used(ws, at('06:00'), 1000);
  await fiveHour(ws, 1, END);
  await used(ws, at('20:00'), 300); // the second window after the renewal; recorded out of order
  await used(ws, at('11:00'), 900);
  const w = read(ws, at('21:00'))['five-hour'];
  assert.deepEqual([w.usedPercent, w.tokens, w.start], [30, 300, iso(at('20:00'))]);
  // between two windows there is none in force, so no figure
  const between = read(ws, at('17:00'))['five-hour'];
  assert.deepEqual([between.usedPercent, between.source, between.tokens], [null, 'unknown', null]);
});

test('#904 tokens recorded after the limit was reached count in the reference', async (t) => {
  const ws = newWorkspace(t);
  await fiveHour(ws, 1, END); // the event comes during the turn, before its call is in the ledger
  await used(ws, at('09:01'), 1000);
  await used(ws, at('12:00'), 250);
  assert.equal(read(ws, at('13:00'))['five-hour'].usedPercent, 25);
});

test('#904 a notice that names its window and states a time needs no earlier reading', async (t) => {
  const ws = newWorkspace(t);
  await used(ws, at('06:00'), 1000);
  await notice(ws, `You've hit your 5-hour limit. Claude AI usage limit reached|${END / 1000}`, NOW);
  assert.deepEqual(referenceOf(ws), { end: iso(END), tokens: 1000, unreported: 0 });
});

test('#904 a stated time that fits both windows ties the notice to neither', async (t) => {
  const ws = newWorkspace(t);
  await event(ws, { five_hour: { utilization: 0.5, resetsAt: END / 1000 }, seven_day: { utilization: 0.5, resetsAt: END / 1000 } });
  await notice(ws, `Claude AI usage limit reached|${END / 1000}`, NOW);
  assert.deepEqual([referenceOf(ws), referenceOf(ws, 'weekly')], [undefined, undefined]);
});

test('#904 the provider\'s renewal replaces the one worked out from the ledger', async (t) => {
  const ws = newWorkspace(t);
  await fiveHour(ws, 0.5, END);
  await used(ws, at('12:00'), 500);
  await notice(ws, "You've hit your 5-hour limit", at('13:00')); // the window in force: 12:00 to 17:00
  assert.equal(referenceOf(ws)?.end, iso(at('17:00')));
  await fiveHour(ws, 1, at('15:30'), at('13:10'));
  const w = read(ws, at('13:10'))['five-hour'];
  assert.deepEqual([w.usedPercent, w.end, referenceOf(ws)?.end], [100, iso(at('15:30')), iso(at('15:30'))]);
});

test('#904 with no renewal, the same percentage read again once the first is outdated is a new reading', async (t) => {
  const ws = newWorkspace(t);
  await plan(ws, [codexWindow(300, 42)], iso(NOW));
  const later = at('15:00');
  assert.equal(read(ws, later)['five-hour'].usedPercent, null);
  await plan(ws, [codexWindow(300, 42)], iso(later));
  assert.equal(read(ws, later)['five-hour'].usedPercent, 42);
});

test('#904 a Codex window a minute short is found, and one with no length leaves the others unconfirmed', async (t) => {
  const ws = newWorkspace(t);
  await plan(ws, [codexWindow(299, 42), codexWindow(null, 7)], iso(NOW));
  const windows = read(ws, NOW);
  assert.deepEqual([windows['five-hour'].usedPercent, windows.weekly.noLimit, windows.weekly.readAt], [42, false, null]);
});

test('#904 values no reading can hold are unknown, and a plan with no time is ignored', async (t) => {
  const ws = newWorkspace(t);
  await plan(ws, [codexWindow(300, 42)], null);
  await event(ws, { five_hour: null });
  assert.deepEqual(readState(ws).accounts, {});
  await event(ws, { five_hour: { utilization: 0.07, resetsAt: 1e300 }, seven_day: { utilization: null, resetsAt: 'soon' } });
  const windows = read(ws, NOW);
  assert.deepEqual([windows['five-hour'].usedPercent, windows['five-hour'].end, windows.weekly.usedPercent], [7, null, null]);
});

test('#904 a weekly window that reached its limit gives the next weekly one its estimate', async (t) => {
  const ws = newWorkspace(t);
  const day = (n) => Date.parse(`2026-12-${n}T00:00:00.000Z`);
  await used(ws, day(14), 1000);
  await event(ws, { seven_day: { utilization: 0.9, resetsAt: day(20) / 1000 } });
  await notice(ws, "You've hit your weekly limit", NOW);
  await used(ws, day(21), 500);
  const { weekly } = read(ws, day(22));
  assert.deepEqual([weekly.usedPercent, weekly.source, weekly.start, weekly.end], [50, 'estimate', iso(day(21)), iso(day(28))]);
});

test('#904 a stated time within a minute of the renewal is the window\'s end, and the stderr tail names no window', async (t) => {
  const ws = newWorkspace(t);
  await used(ws, at('06:00'), 1000);
  await event(ws, { five_hour: { utilization: 0.8, resetsAt: END / 1000 }, seven_day: { utilization: 0.1, resetsAt: at('23:00') / 1000 } });
  await notice(ws, `Claude AI usage limit reached|${END / 1000 + 30}\n\nstderr: weekly report skipped`, NOW);
  assert.deepEqual([referenceOf(ws)?.end, referenceOf(ws, 'weekly')], [iso(END), undefined]);
});

// the same figure read again is identical, so it is not saved and the first reading's time still counts: the window
// reads as unknown at worst, until the next plan
test('#904 with no renewal, the same percentage read again before the first is outdated writes nothing', async (t) => {
  const ws = newWorkspace(t);
  await plan(ws, [codexWindow(300, 42)], iso(NOW));
  const { revision } = readState(ws);
  await plan(ws, [codexWindow(300, 42)], iso(at('13:59')));
  assert.equal(readState(ws).revision, revision);
  const w = read(ws, at('14:01'))['five-hour'];
  assert.deepEqual([w.usedPercent, w.source, w.readAt], [null, 'unknown', iso(NOW)]);
  await plan(ws, [codexWindow(300, 42)], iso(at('14:02')));
  assert.equal(read(ws, at('14:02'))['five-hour'].usedPercent, 42);
});

test('#904 the sign-in state is the latest failure\'s, and an earlier one that arrives late changes nothing', async (t) => {
  const ws = newWorkspace(t);
  const signIn = (now) => readAccount(ws, { accountId: 'a1', now }).signIn;
  await notice(ws, 'Not logged in · Please run /login', NOW);
  await notice(ws, 'API Error: 500 Internal server error', NOW + 2000);
  assert.equal(signIn(NOW + 2000), 'unavailable');
  await notice(ws, 'Not logged in · Please run /login', NOW + 1000);
  assert.equal(signIn(NOW + 2000), 'unavailable');
  await notice(ws, 'Not logged in · Please run /login', NOW + 3000);
  assert.equal(signIn(NOW + 3000), 'sign-in-again');
});

// a save lost to another one is tried again, and at most nine can come before it
test('#904 ten accounts saved at once are all kept', { timeout: 60000 }, async (t) => {
  const ws = newWorkspace(t);
  const ids = Array.from({ length: 10 }, (_, i) => `a${i}`);
  const unifiedWindows = { five_hour: { utilization: 0.5, resetsAt: END / 1000 } };
  await Promise.all(ids.map((accountId) => recordClaudeEvent(ws, { accountId, event: { rate_limit_info: { unifiedWindows } }, now: NOW })));
  assert.deepEqual(Object.keys(readState(ws).accounts).sort(), ids);
});

// a process of test/fixtures/readings-writer.js: { next() → its next line of output, record(reading) → its result }
function writer(t, ws, accountId) {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'fixtures', 'readings-writer.js'), ws.root, accountId], {
    env: { ...process.env, CRAFTORIO_LOCKS_DIR: path.join(ws.root, 'test-locks') }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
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
  return { next, record: async (reading) => { child.stdin.write(`${JSON.stringify(reading)}\n`); return JSON.parse(await next()); } };
}

test('#904 two processes saving readings at once keep both accounts', { timeout: 60000 }, async (t) => {
  const ws = newWorkspace(t);
  const ids = ['a1', 'a2'];
  const writers = ids.map((id) => writer(t, ws, id));
  for (const w of writers) assert.equal(await w.next(), 'ready');
  // several rounds: one alone could miss the moment both read the same revision
  for (let round = 1; round <= 5; round++) {
    const now = NOW + round * 1000;
    const results = await Promise.all(writers.map((w, i) => w.record({ utilization: (round * 10 + i) / 100, resetsAt: END / 1000, now })));
    assert.deepEqual(results, [{ ok: true }, { ok: true }]);
    const percents = ids.map((accountId) => readAccount(ws, { accountId, now }).windows['five-hour'].usedPercent);
    assert.deepEqual(percents, [round * 10, round * 10 + 1]);
  }
});

test('#904 a reading after a failure ends the unavailable state', async (t) => {
  const ws = newWorkspace(t);
  await notice(ws, 'API Error: 500 Internal server error', NOW);
  await fiveHour(ws, 0.5, END, NOW + 1000);
  assert.equal(readAccount(ws, { accountId: 'a1', now: NOW + 1000 }).signIn, 'signed-in');
});

test('Claude prepaid credit rejection clears only the operational balance, never a newer refill', async t => {
  const ws = newWorkspace(t);
  const { writeConfig } = require('../../domains/accounts/store');
  const { updateBalance } = require('../../domains/accounts/limits');
  await writeConfig(ws, { accounts: [{ id: 'a1', name: 'API', provider: 'claude', type: 'api' }], order: ['a1'], limits: { a1: { minBalanceUsd: 10 } } }, { revision: 0 });
  const message = 'Credit balance is too low';
  await notice(ws, 'usage limit reached', NOW);
  assert.equal(readState(ws).accounts.a1.balance, undefined);
  await notice(ws, message, NOW + 1);
  assert.equal(readState(ws).accounts.a1.balance.usd, 0);
  await updateBalance(ws, { accountId: 'a1', usd: 50, now: END });
  await notice(ws, message, NOW + 2);
  assert.equal(readState(ws).accounts.a1.balance.usd, 50);
  const { initialCredit } = require('../../domains/accounts/store');
  await notice(ws, 'insufficient_credits', END + 1);
  assert.equal(readState(ws).accounts.a1.balance.usd, 0);
  await notice(ws, message, END + 2);
  const exhausted = readState(ws).accounts.a1.balance;
  assert.equal(exhausted.usd, 0);
  assert.equal(initialCredit(ws, 'a1', exhausted), 50);
  await updateBalance(ws, { accountId: 'a1', usd: 200, now: END + 3 });
  assert.equal(initialCredit(ws, 'a1', readState(ws).accounts.a1.balance), 200);
});
