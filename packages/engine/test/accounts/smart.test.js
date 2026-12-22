// #915 acceptance (written before the code): the Smart strategy picks the subscription with the most quota to use per
// hour until renewal, and says why.
// Seams: chooseAccount (domains/accounts/choice.js) with a fixed `now`, and pickAccount / moveAccount / releaseRun
// (domains/accounts/run-choice.js) for the runs in progress.
// The contract this file pins (the names the issue leaves open are assumptions; the developer implements them):
// - chooseAccount(ws, { ..., running, expectedUse }): running is a Map of account id -> its runs in progress, and
//   expectedUse a Map of account id -> quota points its queue and work will use. An id missing from either counts as 0.
// - a pick made by Smart has `comparison`:
//     subscriptions  [{ accountId, window: 'weekly' | 'five-hour', pointsLeft, hoursLeft, perHour }], each one compared
//     runs           [{ accountId, runs }], each competitor, when prepaid accounts took part
//     missing        [accountId], the subscriptions that lack data, when Priority decided for that reason
// - `reason` keeps the code of the pass, and Priority and Alternating give no comparison.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chooseAccount } = require('../../domains/accounts/choice');
const { recordCall } = require('../../domains/accounts/ledger');
const { moveAccount, pickAccount, releaseRun } = require('../../domains/accounts/run-choice');
const { readConfig, writeConfig, writeState } = require('../../domains/accounts/store');
const { writeSettings } = require('../../domains/workspace/settings');
const { layout } = require('../../domains/workspace/workspace');

const HOUR = 3600e3;
const NOW = Date.parse('2026-12-16T15:00:00.000Z');
const MODEL = 'claude-haiku-5-5'; // in the price table, which an API account needs
const SHARED = { policy: 'subscriptions-and-api' };

const after = (hours, base = NOW) => new Date(base + Math.round(hours * HOUR)).toISOString();
// a window at this percentage that renews in `hours`, null when the renewal is not known
const win = (usedPercent, hours, base = NOW) => ({ reading: { usedPercent, readAt: after(-1, base), end: hours === null ? null : after(hours, base), noLimit: false } });
const NO_LIMIT = { reading: { usedPercent: null, readAt: after(-1), end: null, noLimit: true } };

// Accounts for `setUp`: a subscription by its weekly window (its 5-hour one is at 10%), or by the windows given
const sub = (id, weekly, { fiveHour = win(10, 2), ...more } = {}) => (
  { id, type: 'subscription', state: { windows: { ...(fiveHour && { 'five-hour': fiveHour }), ...(weekly && { weekly }) } }, ...more });
const prepaid = (id, usd = 20, limits = {}) => ({ id, type: 'api', limits: { minBalanceUsd: 5, ...limits }, state: { balance: { usd, updatedAt: after(-1) } } });
const postpaid = (id, spent = 0) => ({ id, type: 'api', limits: { dailyUsd: 10 }, state: {}, spent });

// The figures of the spec: 20 points in 15 minutes (80 per hour) and 52 points in 3 h 10 min (16.4 per hour)
const TRABALHO = sub('trabalho', win(70, 0.25));
const PESSOAL = sub('pessoal', win(38, 19 / 6));

// A workspace with these accounts, in this order, under Smart with its flag on
async function setUp(t, accounts, config = {}, settings = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-915-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const ws = layout(dir);
  writeSettings(ws, { timeZone: 'UTC', accountsV2: true, accountsSmart: true, ...settings });
  await writeConfig(ws, /** @type {any} */ ({
    accounts: accounts.map(({ id, type, paused = false }) => ({ id, name: `Account ${id}`, provider: 'claude', type, paused })),
    order: accounts.map((a) => a.id),
    limits: Object.fromEntries(accounts.filter((a) => a.limits).map((a) => [a.id, a.limits])),
    strategy: 'smart',
    threshold: 90,
    reserve: false,
    ...config,
  }), { revision: 0 });
  await writeState(ws, /** @type {any} */ ({ accounts: Object.fromEntries(accounts.map((a) => [a.id, a.state])) }), { revision: 0 });
  for (const { id, spent } of accounts) {
    if (spent) await recordCall(ws, { id: `call-${id}`, time: after(-1), accountId: id, model: MODEL, tokens: null, usd: spent, runId: null });
  }
  return ws;
}

const mapOf = (/** @type {Record<string, number>} */ figures = {}) => new Map(Object.entries(figures));
const choose = (ws, { running = {}, expectedUse = {} } = {}) => /** @type {any} */ (chooseAccount(ws, /** @type {any} */ ({
  provider: 'claude', model: MODEL, runId: 'run-1', now: NOW, running: mapOf(running), expectedUse: mapOf(expectedUse),
})));
const picked = (answer) => (answer.wait ? 'wait' : answer.account.id);
const rowOf = (answer, id) => answer.comparison?.subscriptions?.find((row) => row.accountId === id) ?? {};
const missingIn = (answer) => Array.from(answer.comparison?.missing ?? []).sort();
const runsIn = (answer) => Object.fromEntries((answer.comparison?.runs ?? []).map((row) => [row.accountId, row.runs]));
const skippedIn = (answer) => Object.fromEntries(answer.skipped.map((e) => [e.accountId, Array.from(e.reasons)]));

// ---- score ------------------------------------------------------------------------------------------

for (const accounts of [[TRABALHO, PESSOAL], [PESSOAL, TRABALHO]]) {
  test(`#915 the quota that would be lost soonest goes first, with ${accounts[0].id} first in the order`, async (t) => {
    const answer = choose(await setUp(t, accounts));
    assert.equal(picked(answer), 'trabalho');
    assert.equal(answer.reason, 'below-threshold');
    const rows = ['trabalho', 'pessoal'].map((id) => rowOf(answer, id));
    assert.deepEqual(rows.map((r) => [r.window, Math.round(r.pointsLeft), Math.round(r.perHour)]), [['weekly', 20, 80], ['weekly', 52, 16]]);
    assert.deepEqual(rows.map((r) => Math.round(r.hoursLeft * 60)), [15, 190]);
  });
}

test("#915 an account's own threshold replaces the global one in the score", async (t) => {
  const ws = await setUp(t, [sub('a', win(50, 10)), sub('b', win(50, 10), { limits: { threshold: 95 } })]);
  const answer = choose(ws);
  assert.equal(picked(answer), 'b');
  assert.deepEqual(['a', 'b'].map((id) => rowOf(answer, id).pointsLeft), [40, 45]);
});

test("#915 equal scores follow the owner's order, whatever the runs in progress and the 5-hour windows", async (t) => {
  const accounts = [sub('a', win(50, 10), { fiveHour: win(80, 2) }), sub('b', win(50, 10), { fiveHour: win(5, 2) })];
  assert.equal(picked(choose(await setUp(t, accounts), { running: { a: 3 } })), 'a');
  const answer = choose(await setUp(t, accounts, { order: ['b', 'a'] }), { running: { b: 3 } });
  assert.equal(picked(answer), 'b');
  assert.equal(rowOf(answer, 'a').perHour, 4);
});

// ---- window -----------------------------------------------------------------------------------------

test('#915 the 5-hour window is scored only for an account whose weekly one has no limit', async (t) => {
  // b has 40 points in 2 hours of its 5-hour window; a has far more there, and only 4 per hour in its week
  const ws = await setUp(t, [sub('a', win(50, 10), { fiveHour: win(10, 0.25) }), sub('b', NO_LIMIT, { fiveHour: win(50, 2) })]);
  const answer = choose(ws);
  assert.equal(picked(answer), 'b');
  assert.deepEqual(['a', 'b'].map((id) => [rowOf(answer, id).window, rowOf(answer, id).perHour]), [['weekly', 4], ['five-hour', 20]]);
});

test('#915 a 5-hour window at the threshold excludes the account with the best weekly score', async (t) => {
  const ws = await setUp(t, [sub('low', win(50, 100)), sub('mid', win(50, 50)), sub('best', win(10, 1), { fiveHour: win(90, 2) })]);
  assert.equal(picked(choose(ws)), 'mid');
});

// ---- near renewal -----------------------------------------------------------------------------------

test('#915 a renewal a few seconds away counts as one minute', async (t) => {
  const answer = choose(await setUp(t, [PESSOAL, sub('a', win(70, 5 / 3600))]));
  assert.equal(picked(answer), 'a');
  assert.equal(Math.round(rowOf(answer, 'a').perHour), 1200); // 20 points x 60
});

test('#915 a renewal in the past with no new window known is missing data', async (t) => {
  const answer = choose(await setUp(t, [PESSOAL, TRABALHO, sub('a', win(70, -0.5))]));
  assert.equal(picked(answer), 'pessoal');
  assert.deepEqual(missingIn(answer), ['a']);
});

// ---- expected use -----------------------------------------------------------------------------------

test('#915 the expected use of an account is subtracted before the division', async (t) => {
  const ws = await setUp(t, [TRABALHO, PESSOAL]);
  const answer = choose(ws, { expectedUse: { trabalho: 18 } });
  assert.equal(picked(answer), 'pessoal');
  assert.equal(rowOf(answer, 'trabalho').pointsLeft, 2);
  assert.equal(Math.round(rowOf(answer, 'trabalho').perHour), 8);
});

test("#915 an expected use above the quota left gives zero, never less, and a tie at zero follows the owner's order", async (t) => {
  const ws = await setUp(t, [PESSOAL, TRABALHO]);
  const answer = choose(ws, { expectedUse: { pessoal: 500, trabalho: 21 } });
  assert.equal(picked(answer), 'pessoal');
  assert.deepEqual(['pessoal', 'trabalho'].map((id) => [rowOf(answer, id).pointsLeft, rowOf(answer, id).perHour]), [[0, 0], [0, 0]]);
});

// ---- missing data -----------------------------------------------------------------------------------

// Trabalho has the best score, so a pick of Pessoal, the first in the order, is Priority's
for (const [what, incomplete] of /** @type {[string, any][]} */ ([
  ['no weekly percentage', sub('x', win(null, 10))],
  ['no weekly renewal', sub('x', win(50, null))],
  ['no reading of the 5-hour window', sub('x', win(50, 10), { fiveHour: null })],
  ['no 5-hour renewal', sub('x', win(50, 10), { fiveHour: win(10, null) })],
  ['no window that applies', sub('x', NO_LIMIT, { fiveHour: NO_LIMIT })],
])) {
  test(`#915 Priority decides when a subscription kept for the pass has ${what}`, async (t) => {
    const answer = choose(await setUp(t, [PESSOAL, TRABALHO, incomplete]));
    assert.equal(picked(answer), 'pessoal');
    assert.equal(answer.reason, 'below-threshold');
    assert.deepEqual(missingIn(answer), ['x']);
  });
}

test('#915 a subscription with no reading that Priority picks keeps the reason unknown-quota', async (t) => {
  const answer = choose(await setUp(t, [sub('x', null, { fiveHour: null }), TRABALHO]));
  assert.equal(picked(answer), 'x');
  assert.equal(answer.reason, 'unknown-quota');
  assert.deepEqual(missingIn(answer), ['x']);
});

for (const [what, excluded] of /** @type {[string, any][]} */ ([
  ['a paused account with no reading', sub('x', null, { fiveHour: null, paused: true })],
  ['an account above its threshold with no renewal', sub('x', win(95, null))],
])) {
  test(`#915 ${what} does not bring Priority back`, async (t) => {
    const answer = choose(await setUp(t, [PESSOAL, TRABALHO, excluded], { reserve: true }));
    assert.equal(picked(answer), 'trabalho');
    assert.deepEqual(missingIn(answer), []);
  });
}

test('#915 an estimated percentage is enough data', async (t) => {
  // the window that reached its limit used 1000 tokens, and the one in force 500: 50%, renewing in 167 hours
  const estimated = sub('a', { reference: { end: after(-24), tokens: 1000, unreported: 0 } });
  const ws = await setUp(t, [sub('b', win(88, 100)), estimated]);
  await recordCall(ws, { id: 'c1', time: after(-1), accountId: 'a', model: MODEL, tokens: { input: 500, output: 0 }, usd: null, runId: null });
  const answer = choose(ws);
  assert.equal(picked(answer), 'a');
  assert.equal(rowOf(answer, 'a').pointsLeft, 40);
});

test('#915 without enough data Priority covers subscriptions and prepaid accounts, and postpaid stays last', async (t) => {
  const incomplete = sub('x', win(50, null));
  const first = choose(await setUp(t, [postpaid('post'), prepaid('pre'), incomplete], SHARED), { running: { pre: 5 } });
  assert.equal(picked(first), 'pre');
  assert.deepEqual(missingIn(first), ['x']);
  assert.equal(picked(choose(await setUp(t, [postpaid('post'), incomplete, prepaid('pre')], SHARED), { running: { x: 5 } })), 'x');
});

test('#915 without enough data a subscription in the reserve still goes before a postpaid account', async (t) => {
  const answer = choose(await setUp(t, [postpaid('post'), sub('x', win(92, null))], { ...SHARED, reserve: true }));
  assert.equal(picked(answer), 'x');
  assert.equal(answer.reason, 'reserve');
});

// ---- reserve ----------------------------------------------------------------------------------------

test('#915 with every subscription at its threshold the reserve scores up to 100%, and without it work waits', async (t) => {
  // the account's own threshold does not count in the reserve
  const accounts = [sub('a', win(94, 2)), sub('b', win(92, 2), { limits: { threshold: 80 } })];
  const answer = choose(await setUp(t, accounts, { reserve: true }));
  assert.equal(picked(answer), 'b');
  assert.equal(answer.reason, 'reserve');
  assert.deepEqual(['a', 'b'].map((id) => rowOf(answer, id).pointsLeft), [6, 8]);
  assert.deepEqual(choose(await setUp(t, accounts)).wait, { reason: 'none-eligible', nextAttempt: after(2) });
});

test('#915 a subscription below its threshold goes before a better score in the reserve', async (t) => {
  const answer = choose(await setUp(t, [sub('spent', win(92, 0.02)), sub('low', win(50, 100)), sub('mid', win(50, 50))], { reserve: true }));
  assert.equal(picked(answer), 'mid');
  assert.equal(answer.reason, 'below-threshold');
});

// ---- sharing with API -------------------------------------------------------------------------------

const A = sub('a', win(50, 10));
const A_BLOCKED = sub('a', win(100, 10));
const A_RESERVE = sub('a', win(95, 10));
// the postpaid account is first in the order, then the prepaid one: the owner's order alone never gives the answer
for (const [what, accounts, running, expected, reason] of /** @type {[string, any[], Record<string, number>, string, string?][]} */ ([
  ['a prepaid account with fewer runs goes before the subscription', [postpaid('c'), A, prepaid('b')], { a: 1 }, 'b', 'within-limits'],
  ['a tie in runs gives the subscription', [postpaid('c'), prepaid('b'), A], {}, 'a', 'below-threshold'],
  ['with the prepaid account at its minimum the subscription is picked', [postpaid('c'), prepaid('b', 5), A], { a: 1 }, 'a', 'below-threshold'],
  ['with both blocked the postpaid account is picked', [A_BLOCKED, prepaid('b', 5), postpaid('c')], {}, 'c', 'within-limits'],
  ['with the postpaid account at its cap too, work waits', [A_BLOCKED, prepaid('b', 5), postpaid('c', 10)], {}, 'wait'],
  ["two prepaid accounts with the same runs follow the owner's order", [postpaid('c'), A, prepaid('b2'), prepaid('b1')], { a: 2, b1: 1, b2: 1 }, 'b2', 'within-limits'],
  ['of two prepaid accounts the one with fewer runs is picked', [postpaid('c'), A, prepaid('b2'), prepaid('b1')], { a: 2, b2: 1 }, 'b1', 'within-limits'],
  ['an account with a minimum balance and a cap is prepaid', [postpaid('c'), A, prepaid('b', 20, { dailyUsd: 10 })], { a: 1 }, 'b', 'within-limits'],
  ['a subscription in the reserve goes before a postpaid account', [postpaid('c'), A_RESERVE], { a: 3 }, 'a', 'reserve'],
  ['a subscription in the reserve wins a tie with a prepaid account', [prepaid('b'), A_RESERVE], {}, 'a', 'reserve'],
  ['a subscription in the reserve with more runs loses to a prepaid account', [A_RESERVE, prepaid('b')], { a: 1 }, 'b', 'within-limits'],
])) {
  test(`#915 under subscriptions-and-api, ${what}`, async (t) => {
    const answer = choose(await setUp(t, accounts, { ...SHARED, reserve: true }), { running });
    assert.equal(picked(answer), expected);
    assert.equal(answer.reason, reason);
  });
}

test('#915 only the best subscription competes with the prepaid accounts, and the comparison has the runs of each', async (t) => {
  // Pessoal has no run, but its score is lower: Trabalho is the one that competes
  const answer = choose(await setUp(t, [PESSOAL, TRABALHO, prepaid('b')], SHARED), { running: { trabalho: 2, b: 1 } });
  assert.equal(picked(answer), 'b');
  const { trabalho, b } = runsIn(answer);
  assert.deepEqual({ trabalho, b }, { trabalho: 2, b: 1 });
  assert.equal(Math.round(rowOf(answer, 'trabalho').perHour), 80);
});

test('#915 under api-reserve an API account is picked only when no subscription is eligible, in the order of the owner', async (t) => {
  const apis = [postpaid('c'), prepaid('b')];
  const config = { policy: 'api-reserve', reserve: true };
  const running = { trabalho: 5, a: 5, c: 5 };
  assert.equal(picked(choose(await setUp(t, [...apis, PESSOAL, TRABALHO], config), { running })), 'trabalho');
  assert.equal(picked(choose(await setUp(t, [...apis, A_RESERVE], config), { running })), 'a');
  assert.equal(picked(choose(await setUp(t, [...apis, A_RESERVE], { ...config, reserve: false }), { running })), 'c');
});

// ---- skipped ----------------------------------------------------------------------------------------

test('#915 the excluded accounts are skipped with their reasons, and the ones that lost the comparison are not', async (t) => {
  const excluded = [sub('off', win(10, 10), { paused: true }), sub('above', win(95, 10)), prepaid('empty', 5)];
  const ws = await setUp(t, [...excluded, PESSOAL, prepaid('b'), TRABALHO], { ...SHARED, reserve: true });
  const expected = { off: ['paused'], above: ['quota'], empty: ['min-balance'] };
  const bySubscription = choose(ws);
  assert.equal(picked(bySubscription), 'trabalho');
  assert.deepEqual(skippedIn(bySubscription), expected);
  const byPrepaid = choose(ws, { running: { trabalho: 1 } });
  assert.equal(picked(byPrepaid), 'b');
  assert.deepEqual(skippedIn(byPrepaid), expected);
});

test('#915 a subscription that lost the comparison of the reserve is not skipped', async (t) => {
  const answer = choose(await setUp(t, [sub('full', win(100, 10)), sub('a', win(94, 2)), sub('b', win(92, 2))], { reserve: true }));
  assert.equal(picked(answer), 'b');
  assert.deepEqual(skippedIn(answer), { full: ['quota'] });
});

// ---- flag -------------------------------------------------------------------------------------------

test('#915 with the flag off the pick is Priority\'s with no comparison, and turning it on needs no new save', async (t) => {
  const ws = await setUp(t, [PESSOAL, TRABALHO], {}, { accountsSmart: false });
  const { revision } = readConfig(ws);
  const off = choose(ws);
  assert.equal(picked(off), 'pessoal');
  assert.equal(off.comparison, undefined);
  writeSettings(ws, { accountsSmart: true });
  assert.equal(picked(choose(ws)), 'trabalho');
  const saved = JSON.parse(fs.readFileSync(path.join(ws.root, 'accounts', 'config.json'), 'utf8'));
  assert.equal(saved.strategy, 'smart');
  assert.equal(readConfig(ws).revision, revision);
});

for (const strategy of ['priority', 'alternating']) {
  test(`#915 ${strategy} ignores the score and gives no comparison`, async (t) => {
    const answer = choose(await setUp(t, [PESSOAL, TRABALHO], { strategy }, { accountsAlternating: true }));
    assert.equal(picked(answer), 'pessoal');
    assert.equal(answer.comparison, undefined);
  });
}

// ---- runs in progress, through pickAccount ----------------------------------------------------------

// One prepaid account and one subscription, the prepaid first in the order: a tie in runs gives the subscription.
// pickAccount takes no `now`, so the windows are relative to the clock.
async function live(t) {
  const now = Date.now();
  const subscription = sub('sub', win(50, 48, now), { fiveHour: win(10, 4, now) });
  const ws = await setUp(t, [prepaid('pre'), subscription], SHARED);
  const file = path.join(ws.root, 'accounts', 'runs.json');
  const request = (runId, more) => ({ runId, provider: 'claude', simulated: false, model: MODEL, ...more });
  return {
    ws,
    saved: () => JSON.parse(fs.readFileSync(file, 'utf8')),
    save: (content) => fs.writeFileSync(file, JSON.stringify(content)),
    pick: async (runId, more = {}) => /** @type {any} */ (await pickAccount(ws, request(runId, more))),
    move: async (runId, more = {}) => /** @type {any} */ (await moveAccount(ws, request(runId, more))),
  };
}

test('#915 three runs in progress go to the subscription, the prepaid account and the subscription', async (t) => {
  const s = await live(t);
  const answers = [await s.pick('r1'), await s.pick('r2'), await s.pick('r3')];
  assert.deepEqual(answers.map(picked), ['sub', 'pre', 'sub']);
  const { sub: onSub, pre } = runsIn(answers[2]);
  assert.deepEqual({ onSub, pre }, { onSub: 1, pre: 1 });
});

test('#915 two runs that start at once do not pick on the same count', async (t) => {
  const s = await live(t);
  const answers = await Promise.all([s.pick('r1'), s.pick('r2')]);
  assert.deepEqual(answers.map(picked).sort(), ['pre', 'sub']);
});

test('#915 the comparison comes with the pick and is not written in the entry of the run', async (t) => {
  const s = await live(t);
  const answer = await s.pick('r1');
  assert.equal(rowOf(answer, 'sub').window, 'weekly');
  const [entry] = s.saved().runs;
  assert.deepEqual(Object.keys(entry).sort(), ['accountId', 'host', 'name', 'pid', 'provider', 'reason', 'runId', 'simulated', 'time']);
  assert.equal(entry.reason, 'below-threshold');
});

test('#915 a run that ended does not count', async (t) => {
  const s = await live(t);
  assert.equal(picked(await s.pick('r1')), 'sub');
  await releaseRun(s.ws, 'r1');
  assert.equal(picked(await s.pick('r2')), 'sub');
});

test('#915 a run whose process is dead does not count', async (t) => {
  const s = await live(t);
  assert.equal(picked(await s.pick('r1')), 'sub');
  const { runs, turns } = s.saved();
  s.save({ runs: runs.map((e) => ({ ...e, pid: 999999999 })), turns });
  assert.equal(picked(await s.pick('r2')), 'sub');
});

test('#915 a simulated run does not count for a real one', async (t) => {
  const s = await live(t);
  assert.equal(picked(await s.pick('mock', { simulated: true })), 'sub');
  assert.equal(picked(await s.pick('r1')), 'sub');
  assert.equal(picked(await s.pick('r2')), 'pre');
});

test('#915 a real run counts for a simulated one', async (t) => {
  const s = await live(t);
  assert.equal(picked(await s.pick('r1')), 'sub');
  assert.equal(picked(await s.pick('mock', { simulated: true })), 'pre');
});

test('#915 a run of another host counts, as its process cannot be checked', async (t) => {
  const s = await live(t);
  assert.equal(picked(await s.pick('r1')), 'sub');
  const { runs, turns } = s.saved();
  s.save({ runs: runs.map((e) => ({ ...e, pid: 999999999, host: `not-${os.hostname()}` })), turns });
  assert.equal(picked(await s.pick('r2')), 'pre');
});

test('#915 a run that moves leaves the account it knows is out, though its score is the best', async (t) => {
  const s = await live(t);
  assert.equal(picked(await s.pick('r1')), 'sub');
  const answer = await s.move('r1', { out: new Map([['sub', Date.now() + HOUR]]) });
  assert.equal(picked(answer), 'pre');
  assert.deepEqual(skippedIn(answer), { sub: ['quota'] });
  assert.deepEqual(s.saved().runs.map((e) => e.accountId), ['pre']);
});

test('#915 the entry of a run does not count when that run moves', async (t) => {
  const s = await live(t);
  assert.equal(picked(await s.pick('r1')), 'sub');
  assert.equal(picked(await s.move('r1')), 'sub');
  assert.equal(s.saved().runs.length, 1);
});

test('#915 a run stays on its account when the other one has fewer runs', async (t) => {
  const s = await live(t);
  assert.equal(picked(await s.pick('r1')), 'sub');
  assert.equal(picked(await s.pick('r1')), 'sub');
  assert.equal(picked(await s.pick('r2')), 'pre');
});
