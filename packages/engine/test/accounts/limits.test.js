// #905 acceptance (written before the code): the limits of an API account (packages/engine/domains/accounts/limits.js).
// The contract this file pins (the names the issue leaves open are assumptions; the developer implements them):
// - checkLimits(ws, { accountId, now }) → { allowed, blockedBy, balance, periods, complete, estimated, timeZone }
//   (a promise of it is accepted too). now: epoch ms.
//   blockedBy: every reason that blocks, [] when allowed: 'min-balance', 'unknown-balance', 'daily-cap', 'weekly-cap',
//   'monthly-cap', 'no-limits'.
//   balance: { usd (estimated; null: unknown), minUsd }, null for an account with no minimum.
//   periods: one per cap set, in the order day, week, month: { period, usd, capUsd, resetsAt (UTC ISO) }.
//   complete: false when some spending is unknown; estimated: the balance was lowered by recorded calls, or some
//   dollars were calculated from tokens; timeZone: the zone's name.
// - limitsProblems(limits) → string[], [] when the limits of an API account are valid.
// - updateBalance(ws, { accountId, usd, now }) → Promise; state.json keeps balance: { usd, updatedAt (UTC ISO) }.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { acquireSlot } = require('../../engine/machine-slot');
const { layout } = require('../../domains/workspace/workspace');
const { writeSettings } = require('../../domains/workspace/settings');
const { readConfig, readState, writeConfig, writeState } = require('../../domains/accounts/store');
const { recordCall } = require('../../domains/accounts/ledger');

// required inside each test: the module does not exist before the change
const load = () => require('../../domains/accounts/limits');

const ms = (iso) => Date.parse(iso);
const NOW = ms('2026-12-16T15:00:00.000Z'); // a Wednesday
const UPDATED = '2026-12-16T09:00:00.000Z';
const CALL = { id: 'c1', time: '2026-12-16T14:00:00.000Z', accountId: 'a1', model: 'model-a', tokens: null, usd: 1, runId: null };

const accountsDir = (ws) => path.join(ws.root, 'accounts');
const file = (ws, name) => path.join(accountsDir(ws), name);
const text = (ws, name) => fs.readFileSync(file(ws, name), 'utf8');

function newWorkspace(t, settings = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'limits-905-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const ws = layout(dir);
  writeSettings(ws, { timeZone: 'UTC', ...settings });
  return ws;
}
const setLimits = (ws, limits) => writeConfig(ws, { limits: { a1: limits } }, { revision: readConfig(ws).revision });
// a workspace with the API account a1 under these limits
async function withLimits(t, limits, settings) {
  const ws = newWorkspace(t, settings);
  await writeConfig(ws, { accounts: [{ id: 'a1', name: 'API', provider: 'claude', type: 'api' }], order: ['a1'] }, { revision: 0 });
  await setLimits(ws, limits);
  return ws;
}
const setBalance = (ws, usd, at = UPDATED) => load().updateBalance(ws, { accountId: 'a1', usd, now: ms(at) });
const check = async (ws, now = NOW) => load().checkLimits(ws, { accountId: 'a1', now });
// the calls of a1, each [time, usd], with ids of their own
async function spend(ws, ...calls) {
  for (const [time, usd] of calls) await recordCall(ws, { ...CALL, id: `${time}-${usd}`, time, usd });
}
const verdict = ({ allowed, blockedBy }) => ({ allowed, blockedBy: Array.from(blockedBy) });
const ALLOWED = { allowed: true, blockedBy: [] };
const blocked = (...blockedBy) => ({ allowed: false, blockedBy });

// ---- prepaid ----------------------------------------------------------------------------------------

test('#905 a balance equal to the minimum blocks, and a top-up releases it', async (t) => {
  const ws = await withLimits(t, { minBalanceUsd: 5 });
  await setBalance(ws, 5);
  const answer = await check(ws);
  assert.deepEqual(verdict(answer), blocked('min-balance'));
  assert.equal(answer.balance.usd, 5);
  assert.equal(answer.balance.minUsd, 5);
  await setBalance(ws, 5.01);
  assert.deepEqual(verdict(await check(ws)), ALLOWED);
});

test('#905 a balance under the minimum blocks, and a lower minimum releases it', async (t) => {
  const ws = await withLimits(t, { minBalanceUsd: 5 });
  await setBalance(ws, 4);
  assert.deepEqual(verdict(await check(ws)), blocked('min-balance'));
  await setLimits(ws, { minBalanceUsd: 3 });
  assert.deepEqual(verdict(await check(ws)), ALLOWED);
});

test('#905 a minimum of US$ 0 blocks at a balance of US$ 0 and allows any larger one', async (t) => {
  const ws = await withLimits(t, { minBalanceUsd: 0 });
  await setBalance(ws, 0);
  const answer = await check(ws);
  assert.deepEqual(verdict(answer), blocked('min-balance'));
  assert.equal(answer.balance.usd, 0);
  await setBalance(ws, 0.01);
  assert.deepEqual(verdict(await check(ws)), ALLOWED);
});

for (const minBalanceUsd of [5, 0]) {
  test(`#905 with a minimum of US$ ${minBalanceUsd} and no recorded balance the check blocks for its own reason, the balance unknown`, async (t) => {
    const ws = await withLimits(t, { minBalanceUsd });
    const answer = await check(ws);
    assert.deepEqual(verdict(answer), blocked('unknown-balance'));
    assert.equal(answer.balance.usd, null);
    assert.equal(answer.balance.minUsd, minBalanceUsd);
  });
}

// ---- estimated balance ------------------------------------------------------------------------------

test("#905 the account's calls from the update on lower the balance across months, and the answer marks an estimate", async (t) => {
  const ws = await withLimits(t, { minBalanceUsd: 5 });
  const updated = '2026-10-30T12:00:00.000Z';
  await setBalance(ws, 20, updated);
  await spend(ws,
    ['2026-10-30T11:59:59.999Z', 100], // before the update
    [updated, 1],
    ['2026-11-05T10:00:00.000Z', 2],
    ['2026-12-16T14:00:00.000Z', 4]);
  await recordCall(ws, { ...CALL, id: 'other', accountId: 'a2', usd: 100 });
  await recordCall(ws, { ...CALL, id: 'simulated', usd: 100, simulated: true });
  const answer = await check(ws);
  assert.equal(answer.balance.usd, 13);
  assert.equal(answer.estimated, true);
  assert.deepEqual(verdict(answer), ALLOWED);
});

test('#905 calls that bring the balance down to the minimum block the next one, whatever the floating point sum', async (t) => {
  const ws = await withLimits(t, { minBalanceUsd: 0.3 });
  await setBalance(ws, 0.4);
  await spend(ws, [CALL.time, 0.1]); // 0.4 - 0.1 is 0.30000000000000004
  assert.deepEqual(verdict(await check(ws)), blocked('min-balance'));
});

test('#905 a new Update balance starts the estimate again from the amount given', async (t) => {
  const ws = await withLimits(t, { minBalanceUsd: 5 });
  await setBalance(ws, 10);
  await spend(ws, ['2026-12-16T10:00:00.000Z', 6]);
  assert.deepEqual(verdict(await check(ws)), blocked('min-balance'));
  await setBalance(ws, 8, '2026-12-16T11:00:00.000Z');
  const answer = await check(ws);
  assert.equal(answer.balance.usd, 8);
  assert.deepEqual(verdict(answer), ALLOWED);
});

// ---- balance saved ----------------------------------------------------------------------------------

test('#905 Update balance during exclusive use saves the amount and its time, and keeps the rest of state.json and config.json', async (t) => {
  const { updateBalance } = load();
  const ws = await withLimits(t, { minBalanceUsd: 5 });
  await writeConfig(ws, { exclusiveUse: { accountId: 'a1', until: null } }, { revision: readConfig(ws).revision });
  const config = text(ws, 'config.json');
  const blockedUntil = '2026-12-17T00:00:00.000Z';
  await writeState(ws, { accounts: { a1: { blockedUntil }, a2: { blockedUntil: null } } }, { revision: 0 });
  await updateBalance(ws, { accountId: 'a1', usd: 12.5, now: ms(UPDATED) });
  assert.deepEqual(readState(ws).accounts, { a1: { blockedUntil, balance: { usd: 12.5, updatedAt: UPDATED } }, a2: { blockedUntil: null } });
  assert.equal(text(ws, 'config.json'), config);
});

test('#905 Update balance reads again and saves when another write came first, keeping what that write saved', { timeout: 60000 }, async (t) => {
  const { updateBalance } = load();
  const ws = newWorkspace(t);
  await writeState(ws, { accounts: { a1: { blockedUntil: null } } }, { revision: 0 });
  const other = { a1: { blockedUntil: '2026-12-17T00:00:00.000Z' }, a2: { blockedUntil: '2026-12-18T00:00:00.000Z' } };
  const held = await acquireSlot('write', { dir: accountsDir(ws), holder: 'test' });
  let update;
  try {
    update = updateBalance(ws, { accountId: 'a1', usd: 7, now: ms(UPDATED) });
    update.catch(() => {}); // awaited below
    await new Promise((resolve) => setTimeout(resolve, 100)); // it has read revision 1 and waits for the lock
    fs.writeFileSync(file(ws, 'state.json'), JSON.stringify({ accounts: other, revision: 2 }));
  } finally {
    held.release();
  }
  await update;
  assert.deepEqual(readState(ws).accounts, { a1: { ...other.a1, balance: { usd: 7, updatedAt: UPDATED } }, a2: other.a2 });
});

for (const usd of [-0.01, NaN, Infinity, '5', null, undefined]) {
  test(`#905 a balance of ${typeof usd === 'string' ? `"${usd}"` : usd} is refused and nothing is written`, async (t) => {
    const { updateBalance } = load();
    const ws = newWorkspace(t);
    const update = async () => updateBalance(ws, { accountId: 'a1', usd, now: NOW });
    await assert.rejects(update, /balance|usd/i);
    assert.equal(fs.existsSync(accountsDir(ws)), false);
    await updateBalance(ws, { accountId: 'a1', usd: 9, now: ms(UPDATED) });
    const before = text(ws, 'state.json');
    await assert.rejects(update, /balance|usd/i);
    assert.equal(text(ws, 'state.json'), before);
  });
}

// ---- postpaid ---------------------------------------------------------------------------------------

test('#905 one expense counts in the day, the week and the month', async (t) => {
  const ws = await withLimits(t, { dailyUsd: 10, weeklyUsd: 20, monthlyUsd: 30 });
  await spend(ws, [CALL.time, 4]);
  const answer = await check(ws);
  assert.deepEqual(verdict(answer), ALLOWED);
  assert.deepEqual(answer.periods.map((p) => [p.period, p.usd, p.capUsd]), [['day', 4, 10], ['week', 4, 20], ['month', 4, 30]]);
  assert.equal(answer.complete, true);
  assert.equal(answer.estimated, false);
});

for (const [what, limits, reasons] of [
  ['the daily cap alone', { dailyUsd: 4, weeklyUsd: 20, monthlyUsd: 30 }, ['daily-cap']],
  ['the weekly cap alone', { dailyUsd: 10, weeklyUsd: 4, monthlyUsd: 30 }, ['weekly-cap']],
  ['the monthly cap alone', { dailyUsd: 10, weeklyUsd: 20, monthlyUsd: 4 }, ['monthly-cap']],
  ['every cap', { dailyUsd: 4, weeklyUsd: 3, monthlyUsd: 2 }, ['daily-cap', 'weekly-cap', 'monthly-cap']],
]) {
  test(`#905 spending that reaches ${what} blocks, and the answer names each cap reached`, async (t) => {
    const ws = await withLimits(t, limits);
    await spend(ws, [CALL.time, 4]);
    assert.deepEqual(verdict(await check(ws)), blocked(...reasons));
  });
}

test('#905 an account with a minimum and a cap is checked against both, and every limit reached is in the answer', async (t) => {
  const ws = await withLimits(t, { minBalanceUsd: 5, dailyUsd: 4 });
  await setBalance(ws, 20);
  assert.deepEqual(verdict(await check(ws)), ALLOWED);
  await spend(ws, [CALL.time, 4]);
  assert.deepEqual(verdict(await check(ws)), blocked('daily-cap'));
  await setBalance(ws, 9);
  const { allowed, blockedBy } = await check(ws);
  assert.equal(allowed, false);
  assert.deepEqual(Array.from(blockedBy).sort(), ['daily-cap', 'min-balance']);
});

test('#905 an account with neither a minimum nor a cap is blocked because no limit was set', async (t) => {
  assert.deepEqual(verdict(await check(await withLimits(t, {}))), blocked('no-limits'));
});

for (const [calls, cap, expected] of [
  [[0.1, 0.2], 0.3, blocked('daily-cap')],
  [[0.7, 0.1], 0.8, blocked('daily-cap')], // the sum is 0.7999999999999999
  [[0.0041, 0.0042], 0.01, ALLOWED], // rounded to cents it would reach the cap
]) {
  test(`#905 calls of US$ ${calls.join(' and ')} ${expected.allowed ? 'do not reach' : 'reach'} a cap of US$ ${cap}`, async (t) => {
    const ws = await withLimits(t, { dailyUsd: cap });
    await spend(ws, ...calls.map((usd) => [CALL.time, usd]));
    assert.deepEqual(verdict(await check(ws)), expected);
  });
}

// ---- resets: New York, whose clocks change on 8 March and 1 November 2026 ---------------------------------

for (const [period, limit, reason, now, start, reset] of [
  ['day', 'dailyUsd', 'daily-cap', '2026-03-08T18:00:00.000Z', '2026-03-08T05:00:00.000Z', '2026-03-09T04:00:00.000Z'],
  ['day', 'dailyUsd', 'daily-cap', '2026-11-01T18:00:00.000Z', '2026-11-01T04:00:00.000Z', '2026-11-02T05:00:00.000Z'],
  ['week', 'weeklyUsd', 'weekly-cap', '2026-03-08T18:00:00.000Z', '2026-03-02T05:00:00.000Z', '2026-03-09T04:00:00.000Z'],
  ['week', 'weeklyUsd', 'weekly-cap', '2026-11-01T18:00:00.000Z', '2026-10-26T04:00:00.000Z', '2026-11-02T05:00:00.000Z'],
  ['month', 'monthlyUsd', 'monthly-cap', '2026-03-20T18:00:00.000Z', '2026-03-01T05:00:00.000Z', '2026-04-01T04:00:00.000Z'],
  ['month', 'monthlyUsd', 'monthly-cap', '2026-11-20T18:00:00.000Z', '2026-11-01T04:00:00.000Z', '2026-12-01T05:00:00.000Z'],
]) {
  test(`#905 in New York the ${period} of ${now} counts from ${start} and starts again at ${reset}`, async (t) => {
    const ws = await withLimits(t, { [limit]: 5 }, { timeZone: 'America/New_York' });
    await spend(ws, [new Date(ms(start) - 1).toISOString(), 100], [start, 5]);
    const before = await check(ws, ms(now));
    assert.deepEqual(verdict(before), blocked(reason));
    assert.deepEqual(before.periods.map((p) => [p.period, p.usd, p.resetsAt]), [[period, 5, reset]]);
    assert.equal(before.timeZone, 'America/New_York');
    assert.deepEqual(verdict(await check(ws, ms(reset) - 1)), blocked(reason));
    const after = await check(ws, ms(reset));
    assert.deepEqual(verdict(after), ALLOWED);
    assert.equal(after.periods[0].usd, 0);
  });
}

test('#905 raising or lowering a cap keeps what was spent, and the next check uses the new cap', async (t) => {
  const ws = await withLimits(t, { dailyUsd: 4 });
  await spend(ws, [CALL.time, 4]);
  for (const [dailyUsd, expected] of [[4, blocked('daily-cap')], [6, ALLOWED], [3, blocked('daily-cap')]]) {
    await setLimits(ws, { dailyUsd });
    const answer = await check(ws);
    assert.deepEqual(verdict(answer), expected);
    assert.deepEqual([answer.periods[0].usd, answer.periods[0].capUsd], [4, dailyUsd]);
  }
});

// ---- invalid amounts --------------------------------------------------------------------------------

test('#905 a minimum from US$ 0, any cap above zero and both together are valid limits', () => {
  const { limitsProblems } = load();
  for (const limits of [{ minBalanceUsd: 0 }, { minBalanceUsd: 5 }, { dailyUsd: 0.01 }, { weeklyUsd: 1 }, { monthlyUsd: 1 }, { minBalanceUsd: 5, dailyUsd: 1, weeklyUsd: 2, monthlyUsd: 3 }]) {
    assert.deepEqual(limitsProblems(limits), [], JSON.stringify(limits));
  }
});

for (const [field, values] of [
  ['dailyUsd', [0, -1, NaN, Infinity, '5']],
  ['weeklyUsd', [0, -1, NaN, Infinity, '5']],
  ['monthlyUsd', [0, -1, NaN, Infinity, '5']],
  ['minBalanceUsd', [-1, NaN, Infinity, '5']],
]) {
  test(`#905 a ${field} out of range or not a number is refused with a reason that names it, also next to a valid limit`, () => {
    const { limitsProblems } = load();
    const valid = field === 'minBalanceUsd' ? { dailyUsd: 5 } : { minBalanceUsd: 5 };
    for (const value of values) {
      for (const limits of [{ [field]: value }, { ...valid, [field]: value }]) {
        assert.match(limitsProblems(limits).join('; '), new RegExp(field), `${field}: ${String(value)}`);
      }
    }
  });
}

test('#905 limits with neither a minimum nor a cap are refused, naming the fields that are missing', () => {
  const { limitsProblems } = load();
  for (const limits of [{}, { threshold: 80 }]) {
    const reason = limitsProblems(limits).join('; ');
    for (const field of ['minBalanceUsd', 'dailyUsd', 'weeklyUsd', 'monthlyUsd']) assert.match(reason, new RegExp(field));
  }
});

// ---- incomplete spending ----------------------------------------------------------------------------

for (const [what, damage] of [
  ['a call of unknown cost', (ws) => recordCall(ws, { ...CALL, id: 'unknown', usd: null })],
  ['a damaged ledger line', (ws) => { fs.mkdirSync(accountsDir(ws), { recursive: true }); fs.appendFileSync(file(ws, 'ledger.jsonl'), '{"id":"cut\n'); }],
]) {
  test(`#905 ${what} makes the answer incomplete without blocking, and the known dollars still count`, async (t) => {
    const ws = await withLimits(t, { minBalanceUsd: 5, dailyUsd: 4 });
    await setBalance(ws, 20);
    await damage(ws);
    const nothingKnown = await check(ws);
    assert.equal(nothingKnown.complete, false);
    assert.deepEqual(verdict(nothingKnown), ALLOWED);
    await spend(ws, [CALL.time, 4]);
    const answer = await check(ws);
    assert.equal(answer.complete, false);
    assert.equal(answer.periods[0].usd, 4);
    assert.equal(answer.balance.usd, 16);
    assert.deepEqual(verdict(answer), blocked('daily-cap'));
  });
}

test('#905 dollars calculated from tokens count towards a cap and mark the answer as an estimate', async (t) => {
  const ws = await withLimits(t, { dailyUsd: 2 }, { prices: { 'model-a': { input: 2, output: 10 } } });
  await recordCall(ws, { ...CALL, usd: null, tokens: { input: 1e6 } });
  const answer = await check(ws);
  assert.deepEqual(verdict(answer), blocked('daily-cap'));
  assert.equal(answer.estimated, true);
});

// ---- unreadable data --------------------------------------------------------------------------------

for (const [kind, limits] of [['prepaid', { minBalanceUsd: 5 }], ['postpaid', { dailyUsd: 5 }]]) {
  for (const [name, damage] of [
    ['config.json', (f) => fs.writeFileSync(f, '{ "limits"')],
    ['state.json', (f) => fs.writeFileSync(f, '{ "accounts"')],
    ['ledger.jsonl', (f) => fs.mkdirSync(f)], // a folder in its place cannot be read
  ]) {
    test(`#905 the check of a ${kind} account raises an error when ${name} cannot be read`, async (t) => {
      const ws = await withLimits(t, limits);
      await setBalance(ws, 20);
      assert.deepEqual(verdict(await check(ws)), ALLOWED);
      damage(file(ws, name));
      await assert.rejects(() => check(ws), name === 'ledger.jsonl' ? /EISDIR|EPERM|EACCES|ledger/i : new RegExp(name.replace('.', '\\.')));
    });
  }
}

// ---- a check only reads -----------------------------------------------------------------------------

test('#905 a check creates no folder in a workspace with no accounts data', async (t) => {
  const ws = newWorkspace(t);
  const before = fs.readdirSync(ws.root, { recursive: true }).sort();
  assert.equal((await check(ws)).allowed, false);
  assert.deepEqual(fs.readdirSync(ws.root, { recursive: true }).sort(), before);
});

test('#905 a check changes no file of the accounts', async (t) => {
  const ws = await withLimits(t, { minBalanceUsd: 5, dailyUsd: 4 });
  await setBalance(ws, 20);
  await spend(ws, [CALL.time, 1]);
  const saved = () => fs.readdirSync(accountsDir(ws)).sort().map((name) => [name, text(ws, name), fs.statSync(file(ws, name)).mtimeMs]);
  const before = saved();
  await check(ws);
  assert.deepEqual(saved(), before);
});
