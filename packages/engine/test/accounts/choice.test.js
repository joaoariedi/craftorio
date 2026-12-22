// #906 acceptance (written before the code): which account takes the work, in the owner's order
// (packages/engine/domains/accounts/choice.js).
// The contract this file pins (the names the issue leaves open are assumptions; the developer implements them):
// - chooseAccount(ws, { provider, model, runId, now }) → { account, reason, skipped } or
//   { wait: { reason, nextAttempt }, skipped }. provider: an account's `provider` (claude | codex | grok); now: epoch ms;
//   account: the account of config.json; nextAttempt: UTC ISO or null.
//   skipped: [{ accountId, state, reasons }], the accounts of the provider that were passed over.
//   reason of a pick: 'below-threshold', 'unknown-quota' (no window has a figure), 'reserve' (a subscription at or above
//   its threshold) or 'within-limits' (an API account). reason of a wait: 'no-accounts' or 'none-eligible'.
// - describeAccount(ws, { accountId, now }) → { state, available, reasons }.
//   state: 'paused', 'session-expired', 'provider-unavailable', 'limit-reached', 'protected-balance', 'cap-reached' or
//   'connected'.
// - reasons: 'paused', 'sign-in-again', 'unavailable', 'quota' (a block, a window at 100% or at the threshold),
//   'type-to-confirm', the `blockedBy` codes of limits.js, and, in a choice only, 'model-not-supported',
//   'unknown-price' and 'policy'.
// Both may also return a promise.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { layout } = require('../../domains/workspace/workspace');
const { writeSettings } = require('../../domains/workspace/settings');
const { writeConfig, writeState } = require('../../domains/accounts/store');
const { recordCall } = require('../../domains/accounts/ledger');

// required inside each test: the module does not exist before the change
const load = () => require('../../domains/accounts/choice');

const NOW = Date.parse('2026-12-16T15:00:00.000Z');
const READ_AT = '2026-12-16T14:00:00.000Z';
const FIVE_HOUR_END = '2026-12-16T17:00:00.000Z';
const WEEK_END = '2026-12-20T00:00:00.000Z';
const TOMORROW = '2026-12-17T00:00:00.000Z'; // when a daily cap starts again
const PRICED = 'claude-haiku-5-5'; // in the Claude adapter's price table
const UNPRICED = 'claude-custom-unmetered';

function newWorkspace(t, settings = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'choice-906-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const ws = layout(dir);
  writeSettings(ws, { timeZone: 'UTC', accountsV2: true, ...settings });
  return ws;
}
const accountsDir = (ws) => path.join(ws.root, 'accounts');

const reading = (usedPercent, end) => ({ reading: { usedPercent, readAt: READ_AT, end, noLimit: false } });
const NO_LIMIT = { reading: { usedPercent: null, readAt: READ_AT, end: null, noLimit: true } };
// the windows of an account at these percentages
const used = (fiveHour, weekly = 10, ends = [FIVE_HOUR_END, WEEK_END]) => ({
  windows: { 'five-hour': reading(fiveHour, ends[0]), weekly: reading(weekly, ends[1]) },
});
const signIn = (state) => ({ signIn: { state, at: READ_AT } });
const balance = (usd) => ({ balance: { usd, updatedAt: READ_AT } });

// Accounts for `setUp`: what config.json, its limits and state.json hold, and the dollars spent today.
// A subscription is at 10% of both windows and an API account is under its daily cap unless the test says otherwise.
const sub = (id, state = {}, more = {}) => ({ id, fields: { type: 'subscription', ...more.fields }, limits: more.limits, state: { ...used(10), ...state } });
const api = (id, { limits = { dailyUsd: 10 }, state = {}, spent = 0, fields = {} } = {}) => ({ id, fields: { type: 'api', ...fields }, limits, state, spent });
const paused = { fields: { paused: true } };

async function setUp(t, accounts, config = {}, settings = {}) {
  const ws = newWorkspace(t, settings);
  await writeConfig(ws, /** @type {any} */ ({
    accounts: accounts.map(({ id, fields }) => ({ id, name: `Account ${id}`, provider: 'claude', ...fields })),
    order: accounts.map((a) => a.id),
    limits: Object.fromEntries(accounts.filter((a) => a.limits).map((a) => [a.id, a.limits])),
    ...config,
  }), { revision: 0 });
  await writeState(ws, /** @type {any} */ ({ accounts: Object.fromEntries(accounts.map((a) => [a.id, a.state])) }), { revision: 0 });
  for (const { id, spent } of accounts) {
    if (spent) await recordCall(ws, { id: `call-${id}`, time: READ_AT, accountId: id, model: PRICED, tokens: null, usd: spent, runId: null });
  }
  return ws;
}

const choose = async (ws, request = {}) => load().chooseAccount(ws, { provider: 'claude', model: PRICED, runId: 'run-1', now: NOW, ...request });
const describe = async (ws, accountId) => load().describeAccount(ws, { accountId, now: NOW });
// the id of the pick, or 'wait'
const picked = (answer) => (answer.wait ? 'wait' : answer.account.id);
const skippedEntry = (answer, id) => answer.skipped.find((s) => s.accountId === id);
const reasonsOf = (answer, id) => Array.from(skippedEntry(answer, id)?.reasons ?? []);

// ---- priority ---------------------------------------------------------------------------------------

test("#906 the first eligible account in the owner's order is picked, whatever the order of the list", async (t) => {
  const ws = await setUp(t, [sub('a'), sub('b'), sub('c', {}, paused)], { order: ['c', 'b', 'a'] });
  const answer = await choose(ws);
  assert.equal(picked(answer), 'b');
  assert.equal(answer.account.name, 'Account b');
  assert.equal(answer.reason, 'below-threshold');
  assert.deepEqual(reasonsOf(answer, 'c'), ['paused']);
});

test('#906 only accounts of the requested provider are picked or listed as skipped', async (t) => {
  const ws = await setUp(t, [sub('x', {}, { fields: { provider: 'codex' } }), sub('a', used(100)), sub('b')]);
  const answer = await choose(ws);
  assert.equal(picked(answer), 'b');
  assert.equal(skippedEntry(answer, 'x') === undefined, true);
  assert.equal(picked(await choose(ws, { provider: 'codex', model: 'gpt-6-luna' })), 'x');
});

test('#906 accounts missing from the order come last, in the order of the list, and an unknown id in it is ignored', async (t) => {
  const accounts = [sub('c'), sub('a'), sub('b')];
  const order = ['ghost', 'b'];
  assert.equal(picked(await choose(await setUp(t, accounts, { order }))), 'b');
  const blocked = [accounts[0], accounts[1], sub('b', used(100))];
  assert.equal(picked(await choose(await setUp(t, blocked, { order }))), 'c');
});

for (const [strategy, flag] of [['alternating', 'accountsAlternating'], ['smart', 'accountsSmart']]) {
  test(`#906 until its own issue lands, ${strategy} chooses as priority`, async (t) => {
    const ws = await setUp(t, [sub('a', used(80)), sub('b', used(5))], { strategy }, { [flag]: true });
    assert.equal(picked(await choose(ws, { runId: 'run-1' })), 'a');
    assert.equal(picked(await choose(ws, { runId: 'run-2' })), 'a');
  });
}

// ---- reasons that exclude ---------------------------------------------------------------------------

for (const [what, account, reason, request = {}, config = {}] of /** @type {[string, any, string, object?, object?][]} */ ([
  ['a paused account', sub('a', {}, paused), 'paused'],
  ['a signed-out account', sub('a', signIn('sign-in-again')), 'sign-in-again'],
  ['an account whose provider is unavailable', sub('a', signIn('unavailable')), 'unavailable'],
  ["another provider's model", sub('a'), 'model-not-supported', { model: 'gpt-6-luna' }],
  ['an account out of quota', sub('a', used(100)), 'quota'],
  ['an account blocked by a limit notice', sub('a', { blockedUntil: FIVE_HOUR_END }), 'quota'],
  ['an API account under Subscriptions only', api('a'), 'policy', {}, { policy: 'subscriptions-only' }],
  ['a protected balance', api('a', { limits: { minBalanceUsd: 5 }, state: balance(5) }), 'min-balance'],
  ['a daily cap', api('a', { spent: 10 }), 'daily-cap'],
  ['a weekly cap', api('a', { limits: { weeklyUsd: 10 }, spent: 10 }), 'weekly-cap'],
  ['a monthly cap', api('a', { limits: { monthlyUsd: 10 }, spent: 10 }), 'monthly-cap'],
  ['an account whose type is to be confirmed', sub('a', {}, { fields: { type: null } }), 'type-to-confirm'],
  ['an unknown balance', api('a', { limits: { minBalanceUsd: 5 } }), 'unknown-balance'],
  ['an API account with no limits set', api('a', { limits: {} }), 'no-limits'],
])) {
  test(`#906 ${what} is excluded with its own reason`, async (t) => {
    const ws = await setUp(t, [account], { policy: 'subscriptions-and-api', ...config });
    const answer = await choose(ws, request);
    assert.equal(picked(answer), 'wait');
    assert.equal(answer.wait.reason, 'none-eligible');
    assert.deepEqual(reasonsOf(answer, 'a'), [reason]);
  });
}

test('#906 a model name no provider recognizes does not exclude a subscription', async (t) => {
  const ws = await setUp(t, [sub('a')]);
  assert.equal(picked(await choose(ws, { model: 'in-house-model' })), 'a');
});

test('#906 a block that has passed and a signed-in account do not exclude', async (t) => {
  const ws = await setUp(t, [sub('a', { blockedUntil: READ_AT, ...signIn('signed-in') })]);
  assert.equal(picked(await choose(ws)), 'a');
});

// ---- threshold and reserve --------------------------------------------------------------------------

test('#906 accounts at 92% and 94% with a 90% threshold are both usable with the reserve on, neither with it off', async (t) => {
  const accounts = [sub('a', used(92)), sub('b', used(94))];
  const on = await setUp(t, accounts, { reserve: true });
  const answer = await choose(on);
  assert.equal(picked(answer), 'a');
  assert.equal(answer.reason, 'reserve');
  assert.equal((await describe(on, 'a')).available, true);
  assert.equal((await describe(on, 'b')).available, true);
  const second = await setUp(t, [sub('a', used(92), paused), accounts[1]], { reserve: true });
  assert.equal(picked(await choose(second)), 'b');

  const off = await choose(await setUp(t, accounts, { reserve: false }));
  assert.equal(picked(off), 'wait');
  assert.deepEqual(reasonsOf(off, 'a'), ['quota']);
  assert.deepEqual(reasonsOf(off, 'b'), ['quota']);
});

for (const [what, percents, limits, expected] of /** @type {[string, [number, number], object | undefined, string][]} */ ([
  ['a window at 89% is below a 90% threshold', [89, 10], undefined, 'a'],
  ['a window at exactly 90% has reached it', [90, 10], undefined, 'wait'],
  ['the weekly window alone reaching it counts', [10, 90], undefined, 'wait'],
  ["an account's own lower threshold replaces the global one", [65, 10], { threshold: 60 }, 'wait'],
  ["an account's own higher threshold replaces the global one", [92, 10], { threshold: 95 }, 'a'],
])) {
  test(`#906 with the reserve off, ${what}`, async (t) => {
    const ws = await setUp(t, [sub('a', used(...percents), { limits })], { threshold: 90, reserve: false });
    assert.equal(picked(await choose(ws)), expected);
  });
}

test('#906 with the reserve on, a subscription below its threshold goes before an earlier one above it', async (t) => {
  const ws = await setUp(t, [sub('a', used(92)), sub('b', used(50))], { reserve: true });
  const answer = await choose(ws);
  assert.equal(picked(answer), 'b');
  assert.equal(answer.reason, 'below-threshold');
  assert.deepEqual(reasonsOf(answer, 'a'), ['quota']);
});

test('#906 with the reserve on, a subscription with either window at 100% is not picked', async (t) => {
  const ws = await setUp(t, [sub('a', used(100)), sub('b', used(10, 100)), sub('c', used(99))], { reserve: true });
  assert.equal(picked(await choose(ws)), 'c');
  const full = await setUp(t, [sub('a', used(100)), sub('b', used(10, 100))], { reserve: true });
  assert.equal(picked(await choose(full)), 'wait');
});

// ---- policies ---------------------------------------------------------------------------------------

const FREE = used(10);
const AT_THRESHOLD = used(90);
const EXHAUSTED = used(100);
const API_FIRST = ['api', 'sub'];
const SUB_FIRST = ['sub', 'api'];
for (const [policy, what, state, reserve, order, expected] of /** @type {[string, string, object, boolean, string[], string][]} */ ([
  ['subscriptions-only', 'free', FREE, false, API_FIRST, 'sub'],
  ['subscriptions-only', 'at the threshold', AT_THRESHOLD, true, API_FIRST, 'sub'],
  ['subscriptions-only', 'at the threshold', AT_THRESHOLD, false, API_FIRST, 'wait'],
  ['subscriptions-only', 'exhausted', EXHAUSTED, true, API_FIRST, 'wait'],
  ['api-reserve', 'free', FREE, false, API_FIRST, 'sub'],
  ['api-reserve', 'at the threshold', AT_THRESHOLD, true, API_FIRST, 'sub'],
  ['api-reserve', 'at the threshold', AT_THRESHOLD, false, SUB_FIRST, 'api'],
  ['api-reserve', 'exhausted', EXHAUSTED, true, SUB_FIRST, 'api'],
  ['subscriptions-and-api', 'free', FREE, false, API_FIRST, 'api'],
  ['subscriptions-and-api', 'free', FREE, false, SUB_FIRST, 'sub'],
  ['subscriptions-and-api', 'at the threshold', AT_THRESHOLD, true, SUB_FIRST, 'api'],
  ['subscriptions-and-api', 'at the threshold', AT_THRESHOLD, false, SUB_FIRST, 'api'],
  ['subscriptions-and-api', 'exhausted', EXHAUSTED, true, SUB_FIRST, 'api'],
])) {
  test(`#906 ${policy}, the subscription ${what}, reserve ${reserve ? 'on' : 'off'}, ${order[0]} first in the order: ${expected}`, async (t) => {
    const ws = await setUp(t, [sub('sub', state), api('api')], { policy, reserve, order });
    const answer = await choose(ws);
    assert.equal(picked(answer), expected);
    if (expected === 'api') assert.equal(answer.reason, 'within-limits');
  });
}

test('#906 subscriptions-and-api falls back to the reserve of a subscription when the API account reached its cap', async (t) => {
  const ws = await setUp(t, [api('api', { spent: 10 }), sub('sub', AT_THRESHOLD)], { policy: 'subscriptions-and-api', reserve: true });
  const answer = await choose(ws);
  assert.equal(picked(answer), 'sub');
  assert.equal(answer.reason, 'reserve');
  assert.deepEqual(reasonsOf(answer, 'api'), ['daily-cap']);
});

test('#906 under api-reserve the API account takes over when no subscription is eligible, whatever the reason', async (t) => {
  const ws = await setUp(t, [sub('a', {}, paused), sub('b', signIn('sign-in-again')), api('api')], { policy: 'api-reserve', reserve: true });
  assert.equal(picked(await choose(ws)), 'api');
});

// ---- unknown price ----------------------------------------------------------------------------------

test('a listed Claude model can use the API before it has a token rate, but still respects its limits', async (t) => {
  const ws = await setUp(t, [api('capped', { spent: 10 }), api('api')], { policy: 'subscriptions-and-api' });
  const answer = await choose(ws, { model: 'claude-opus-5-5' });
  assert.equal(picked(answer), 'api');
  assert.ok(reasonsOf(answer, 'capped').includes('daily-cap'));
});

test('#906 an API account is skipped for a model with no known price, and a price in Settings makes it eligible', async (t) => {
  const accounts = [api('api'), sub('sub')];
  const config = { policy: 'subscriptions-and-api' };
  const unpriced = await choose(await setUp(t, accounts, config), { model: UNPRICED });
  assert.equal(picked(unpriced), 'sub'); // a subscription needs no price
  assert.deepEqual(reasonsOf(unpriced, 'api'), ['unknown-price']);
  const priced = await setUp(t, accounts, config, { prices: { [UNPRICED]: { input: 5, output: 25 } } });
  assert.equal(picked(await choose(priced, { model: UNPRICED })), 'api');
});

test('#906 a price in Settings that is not a number counts as unknown', async (t) => {
  const ws = await setUp(t, [api('api')], { policy: 'subscriptions-and-api' }, { prices: { [UNPRICED]: { input: 'cheap', output: 'cheap' } } });
  const answer = await choose(ws, { model: UNPRICED });
  assert.equal(picked(answer), 'wait');
  assert.deepEqual(reasonsOf(answer, 'api'), ['unknown-price']);
});

// ---- unknown quota ----------------------------------------------------------------------------------

test('#906 an account with unknown quota can be picked, and the reason says the figure is unknown', async (t) => {
  const ws = await setUp(t, [sub('a', { windows: {} }), sub('b')]);
  const answer = await choose(ws);
  assert.equal(picked(answer), 'a');
  assert.equal(answer.reason, 'unknown-quota');
});

test('#906 a known window that reached the threshold counts when the other is unknown', async (t) => {
  const ws = await setUp(t, [sub('a', { windows: { 'five-hour': reading(90, FIVE_HOUR_END) } })]);
  const answer = await choose(ws);
  assert.equal(picked(answer), 'wait');
  assert.deepEqual(reasonsOf(answer, 'a'), ['quota']);
});

test('#906 a window the provider confirmed has no limit never blocks and is not reported as unknown', async (t) => {
  const ws = await setUp(t, [sub('a', { windows: { 'five-hour': NO_LIMIT, weekly: reading(10, WEEK_END) } })]);
  const answer = await choose(ws);
  assert.equal(picked(answer), 'a');
  assert.equal(answer.reason, 'below-threshold');
});

for (const [what, windows, reason] of /** @type {[string, object, string][]} */ ([
  ['one known window under the threshold and the other unknown', { weekly: reading(10, WEEK_END) }, 'below-threshold'],
  ['one window confirmed to have no limit and the other unknown', { 'five-hour': NO_LIMIT }, 'unknown-quota'],
  ['both windows confirmed to have no limit', { 'five-hour': NO_LIMIT, weekly: NO_LIMIT }, 'below-threshold'],
])) {
  test(`#906 a subscription with ${what} is picked as ${reason}`, async (t) => {
    const answer = await choose(await setUp(t, [sub('a', { windows })]));
    assert.equal(picked(answer), 'a');
    assert.equal(answer.reason, reason);
  });
}

// ---- wait -------------------------------------------------------------------------------------------

const LATER = '2026-12-18T00:00:00.000Z';

test('#906 an API account blocked by a notice and at its cap reads limit-reached and returns at the later of the two', async (t) => {
  for (const [blockedUntil, nextAttempt] of [[LATER, LATER], [FIVE_HOUR_END, TOMORROW]]) {
    const ws = await setUp(t, [api('a', { state: { blockedUntil }, spent: 10 })], { policy: 'subscriptions-and-api' });
    const answer = await choose(ws);
    assert.equal(answer.wait.nextAttempt, nextAttempt);
    assert.equal(skippedEntry(answer, 'a').state, 'limit-reached');
    assert.deepEqual(reasonsOf(answer, 'a').sort(), ['daily-cap', 'quota']);
  }
});

test('#906 an API account that is signed out or unavailable is never picked, though its limits allow it', async (t) => {
  for (const [signInState, state] of [['sign-in-again', 'session-expired'], ['unavailable', 'provider-unavailable']]) {
    const answer = await choose(await setUp(t, [api('a', { state: signIn(signInState) })], { policy: 'subscriptions-and-api' }));
    assert.equal(picked(answer), 'wait');
    assert.equal(answer.wait.nextAttempt, null);
    assert.equal(skippedEntry(answer, 'a').state, state);
  }
});

const bothCaps = { limits: { dailyUsd: 10, monthlyUsd: 10 }, spent: 10 };
for (const [what, accounts, config, expected] of /** @type {[string, any[], object, string | null][]} */ ([
  ['is the earliest renewal among the accounts', [sub('a', used(10, 100)), sub('b', used(100))], {}, FIVE_HOUR_END],
  ['of an account blocked by two windows is the later one', [sub('a', used(100, 100))], {}, WEEK_END],
  ['waits for a block that ends after the window', [sub('a', { ...used(100), blockedUntil: LATER })], {}, LATER],
  ['counts a window at the threshold with the reserve off', [sub('a', used(100, 90))], { reserve: false }, WEEK_END],
  ['ignores a window above the threshold but under 100% with the reserve on', [sub('a', used(100, 92))], { reserve: true }, FIVE_HOUR_END],
  ['of an API account is when its cap starts again', [api('a', { spent: 10 })], {}, TOMORROW],
  ['of an API account with two caps reached is the later one', [api('a', bothCaps)], {}, '2027-01-01T00:00:00.000Z'],
  ['is null when the only renewal is not known', [sub('a', used(100, 10, [null, WEEK_END]))], {}, null],
  ['is null when one of the two renewals of an account is not known', [sub('a', used(100, 100, [FIVE_HOUR_END, null]))], {}, null],
  ['skips an unknown renewal for another account\'s known one', [sub('a', used(100, 10, [null, WEEK_END])), sub('b', used(10, 100))], {}, WEEK_END],
])) {
  test(`#906 with nothing eligible, the next attempt ${what}`, async (t) => {
    const ws = await setUp(t, accounts, { policy: 'subscriptions-and-api', ...config });
    const { wait } = await choose(ws);
    assert.deepEqual({ ...wait }, { reason: 'none-eligible', nextAttempt: expected });
  });
}

// each would return before LATER if only time held it back
for (const [what, account, config = {}, model = PRICED] of /** @type {[string, any, object?, string?][]} */ ([
  ['a paused account', sub('a', used(100), paused)],
  ['a signed-out account', sub('a', { ...used(100), ...signIn('sign-in-again') })],
  ['an unavailable account', sub('a', { ...used(100), ...signIn('unavailable') })],
  ['an account whose type is to be confirmed', sub('a', used(100), { fields: { type: null } })],
  ['a protected balance', api('a', { limits: { minBalanceUsd: 5, dailyUsd: 10 }, state: balance(5), spent: 10 })],
  ['an unpriced API account', api('a', { spent: 10 }), {}, UNPRICED],
  ['an API account the policy excludes', api('a', { spent: 10 }), { policy: 'subscriptions-only' }],
])) {
  test(`#906 the renewal of ${what} does not count for the next attempt`, async (t) => {
    const ws = await setUp(t, [account, sub('b', { blockedUntil: LATER })], { policy: 'subscriptions-and-api', ...config });
    assert.equal((await choose(ws, { model })).wait.nextAttempt, LATER);
    const alone = await setUp(t, [account], { policy: 'subscriptions-and-api', ...config });
    assert.equal((await choose(alone, { model })).wait.nextAttempt, null);
  });
}

test("#906 no renewal counts when the model is another provider's", async (t) => {
  const ws = await setUp(t, [sub('a', used(100))]);
  const answer = await choose(ws, { model: 'gpt-6-luna' });
  assert.equal(answer.wait.nextAttempt, null);
  assert.deepEqual(reasonsOf(answer, 'a').sort(), ['model-not-supported', 'quota']);
});

test('#906 a provider with no account gives a wait with its own reason and no next attempt', async (t) => {
  const ws = await setUp(t, [sub('x', {}, { fields: { provider: 'codex' } })]);
  const answer = await choose(ws);
  assert.deepEqual({ ...answer.wait }, { reason: 'no-accounts', nextAttempt: null });
  assert.equal(answer.skipped.length, 0);
});

// ---- states -----------------------------------------------------------------------------------------

const ALL_BLOCKED = { ...used(100), ...signIn('sign-in-again') };
const BALANCE_AND_CAP = { limits: { minBalanceUsd: 5, dailyUsd: 10 }, state: balance(5), spent: 10 };
for (const [what, account, state, reasons] of /** @type {[string, any, string, string[]][]} */ ([
  ['paused', sub('a', {}, paused), 'paused', ['paused']],
  ['paused, signed out and out of quota', sub('a', ALL_BLOCKED, paused), 'paused', ['paused', 'quota', 'sign-in-again']],
  ['signed out and out of quota', sub('a', ALL_BLOCKED), 'session-expired', ['quota', 'sign-in-again']],
  ['unavailable and out of quota', sub('a', { ...used(100), ...signIn('unavailable') }), 'provider-unavailable', ['quota', 'unavailable']],
  ['blocked until later', sub('a', { blockedUntil: LATER }), 'limit-reached', ['quota']],
  ['at 100%', sub('a', used(10, 100)), 'limit-reached', ['quota']],
  ['at the threshold with the reserve off', sub('a', used(90)), 'limit-reached', ['quota']],
  ['an API account at its minimum balance and its cap', api('a', BALANCE_AND_CAP), 'protected-balance', ['daily-cap', 'min-balance']],
  ['an API account at its daily cap', api('a', { spent: 10 }), 'cap-reached', ['daily-cap']],
  ['an API account at its weekly cap', api('a', { limits: { weeklyUsd: 10 }, spent: 10 }), 'cap-reached', ['weekly-cap']],
  ['an API account at its monthly cap', api('a', { limits: { monthlyUsd: 10 }, spent: 10 }), 'cap-reached', ['monthly-cap']],
  ['of a type to be confirmed', sub('a', {}, { fields: { type: null } }), 'connected', ['type-to-confirm']],
  ['an API account of unknown balance', api('a', { limits: { minBalanceUsd: 5 } }), 'connected', ['unknown-balance']],
  ['an API account with no limits', api('a', { limits: {} }), 'connected', ['no-limits']],
])) {
  test(`#906 an account ${what} reads ${state} with every reason, the same in the choice`, async (t) => {
    const ws = await setUp(t, [account], { policy: 'subscriptions-and-api', reserve: false });
    const described = await describe(ws, 'a');
    assert.equal(described.state, state);
    assert.equal(described.available, false);
    assert.deepEqual(Array.from(described.reasons).sort(), reasons);
    assert.equal(skippedEntry(await choose(ws), 'a').state, state);
  });
}

test('#906 an account nothing holds back reads connected and available, also above the threshold with the reserve on', async (t) => {
  const ws = await setUp(t, [sub('a'), sub('b', used(92)), api('c')], { policy: 'subscriptions-and-api', reserve: true });
  for (const id of ['a', 'b', 'c']) {
    const { state, available } = await describe(ws, id);
    assert.deepEqual({ id, state, available }, { id, state: 'connected', available: true });
  }
});

test('#906 policy, model and price are reasons of the choice and do not change the state', async (t) => {
  const ws = await setUp(t, [api('a')], { policy: 'subscriptions-only' });
  const entry = skippedEntry(await choose(ws, { model: UNPRICED }), 'a');
  assert.equal(entry.state, 'connected');
  assert.deepEqual(Array.from(entry.reasons).sort(), ['policy', 'unknown-price']);
  assert.equal((await describe(ws, 'a')).state, 'connected');
});

// ---- read only --------------------------------------------------------------------------------------

// every file under the workspace with its text
const filesOf = (ws) => fs.readdirSync(ws.root, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile())
  .map((e) => path.join(e.parentPath, e.name))
  .sort()
  .map((f) => [path.relative(ws.root, f), fs.readFileSync(f, 'utf8')]);

test('#906 a choice and a description write no file', async (t) => {
  const ws = await setUp(t, [sub('a', used(100)), api('b', { spent: 1 })], { policy: 'api-reserve' });
  const before = filesOf(ws);
  assert.equal(picked(await choose(ws)), 'b');
  await describe(ws, 'a');
  assert.deepEqual(filesOf(ws), before);
});

test('#906 a choice in a workspace with no accounts folder does not create it', async (t) => {
  const ws = newWorkspace(t);
  assert.equal((await choose(ws)).wait.reason, 'no-accounts');
  assert.equal(fs.existsSync(accountsDir(ws)), false);
});

for (const name of ['config.json', 'state.json']) {
  test(`#906 a damaged ${name} throws, never a pick or a wait, and is left as it is`, async (t) => {
    const ws = await setUp(t, [sub('a')]);
    const file = path.join(accountsDir(ws), name);
    fs.writeFileSync(file, '{ "accounts"');
    const reported = (e) => e.message.includes(`${name} is damaged`);
    await assert.rejects(choose(ws), reported);
    await assert.rejects(describe(ws, 'a'), reported);
    assert.equal(fs.readFileSync(file, 'utf8'), '{ "accounts"');
  });
}

test('#906 a ledger that cannot be read throws, never a pick or a wait', async (t) => {
  const ws = await setUp(t, [api('a')], { policy: 'subscriptions-and-api' });
  fs.mkdirSync(path.join(accountsDir(ws), 'ledger.jsonl')); // a folder: reading it as a file fails on every system
  await assert.rejects(choose(ws), { code: 'EISDIR' });
});
