// #922 acceptance (written before the code): what `accounts:list` adds for the details of a subscription's windows.
// Seam: the service's channel, as a window calls it, on accounts written with the accounts' own store and calls written
// with the ledger's recordCall. No model and no CLI is called.
// The contract this file pins, from the issue:
// - each window: models, [{ model, tokens, share }] from most to least used (a tie by the model's id), tokens being input +
//   output as in the window's `tokens`, or null when the window's start is not known; share is 0 to 1 (assumption: as in
//   the ledger's readTotals)
// - each window: complete, false when a call of the window reported no tokens or the ledger has a damaged line
// - each window: outdated, true when the provider gave a percentage that is no longer valid
// - the list: recordedSince, the `importedAt` of accounts/config.json, or null
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { recordCall } = require('../../domains/accounts/ledger');
const { writeConfig, writeState } = require('../../domains/accounts/store');
const { writeSettings } = require('../../domains/workspace/settings');
const { makeService } = require('../service/helpers');

const HOUR = 3600e3;
const FIVE_HOURS = 5 * HOUR;
const WEEK = 7 * 24 * HOUR;
const OPUS = 'claude-opus-5-5';
const SONNET = 'claude-sonnet-5-5';
const HAIKU = 'claude-haiku-5-5';

const tokens = (input, output = 0, cache = 0) => ({ input, output, cache_read: cache, cache_write: cache });

// The accounts "one" and "two", subscriptions, and "key", an API account. windows: of "one", from `now`
async function setup(t, { windows = () => ({}), imported = true } = {}) {
  const { service, api } = makeService(t);
  const ws = service.workspace();
  const now = Date.now();
  const at = (ms) => new Date(now + ms).toISOString();
  writeSettings(ws, { accountsV2: true, timeZone: 'UTC' });
  const account = (id, type) => ({ id, name: `Account ${id}`, provider: 'claude', type, dir: path.join(ws.root, 'profiles-922', id), paused: false });
  await writeConfig(ws, /** @type {any} */ ({
    accounts: [account('one', 'subscription'), account('two', 'subscription'), account('key', 'api'), account('untyped', null)],
    order: ['one', 'two', 'key', 'untyped'], limits: {}, ...(imported ? { importedAt: '2026-12-01T10:00:00.000Z' } : {}),
  }), { revision: 0 });
  await writeState(ws, /** @type {any} */ ({ accounts: { one: { windows: windows(at) } } }), { revision: 0 });

  let calls = 0;
  const list = async () => {
    const answer = await api['accounts:list']();
    assert.equal(answer.ok, true, JSON.stringify(answer));
    return answer;
  };
  return {
    at, list, ws,
    call: (model, used, ms, more = {}) => recordCall(ws, { id: `call-${++calls}`, time: at(ms), accountId: 'one', model, tokens: used, usd: null, runId: null, ...more }),
    account: async (id) => (await list()).accounts.find((a) => a.id === id),
    window: async (name = 'five-hour', id = 'one') => (await list()).accounts.find((a) => a.id === id).windows[name],
  };
}

// Readings of the provider: in force for two hours more (the 5 hours) and two days more (the week)
const reading = (usedPercent, readAt, end, noLimit = false) => ({ reading: { usedPercent, readAt, end, noLimit } });
const OPEN = (at) => ({ 'five-hour': reading(38, at(-HOUR), at(2 * HOUR)), weekly: reading(61, at(-HOUR), at(48 * HOUR)) });
const START = 2 * HOUR - FIVE_HOURS; // of the 5 hours, from now

const namesOf = ({ models }) => models?.map((m) => m.model);

// ---- The models of a window ------------------------------------------------------------------------------------

test('#922 the models of a window go from most to least used, with their tokens and share, and a tie goes by the id', async (t) => {
  const s = await setup(t, { windows: OPEN });
  await s.call(SONNET, tokens(100, 100), -HOUR);
  await s.call(OPUS, tokens(500, 50), -HOUR);
  await s.call(HAIKU, tokens(150, 50), -HOUR);
  await s.call(OPUS, tokens(40, 10), -HOUR / 2);
  assert.deepEqual((await s.window()).models, [
    { model: OPUS, tokens: 600, share: 0.6 },
    { model: HAIKU, tokens: 200, share: 0.2 },
    { model: SONNET, tokens: 200, share: 0.2 },
  ]);
});

test('#922 the tokens of the models add up to the window\'s total, which leaves the cache out', async (t) => {
  const s = await setup(t, { windows: OPEN });
  await s.call(OPUS, tokens(700, 33, 9000), -HOUR);
  await s.call(SONNET, tokens(11, 3, 500), -HOUR);
  const { tokens: total, models } = await s.window();
  assert.deepEqual([total, models?.map((m) => m.tokens)], [747, [733, 14]]);
});

test('#922 a call at the start of a window counts, one just before it or at its end does not', async (t) => {
  const s = await setup(t, { windows: OPEN });
  await s.call('before', tokens(1), START - 1);
  await s.call('at-start', tokens(20), START);
  await s.call('last', tokens(10), 2 * HOUR - 1);
  await s.call('at-end', tokens(5), 2 * HOUR);
  assert.deepEqual(namesOf(await s.window()), ['at-start', 'last']);
});

test('#922 each window has its own models', async (t) => {
  const s = await setup(t, { windows: OPEN });
  await s.call(OPUS, tokens(10), -HOUR);
  await s.call(SONNET, tokens(90), -24 * HOUR);
  await s.call(HAIKU, tokens(90), 48 * HOUR - WEEK - 1);
  assert.deepEqual([namesOf(await s.window('five-hour')), namesOf(await s.window('weekly'))], [[OPUS], [SONNET, OPUS]]);
});

test('#922 simulated calls and the calls of another account never count', async (t) => {
  const s = await setup(t, { windows: OPEN });
  await s.call(OPUS, tokens(10), -HOUR);
  await s.call(SONNET, tokens(99), -HOUR, { simulated: true });
  await s.call(HAIKU, tokens(99), -HOUR, { accountId: 'two' });
  assert.deepEqual((await s.window()).models, [{ model: OPUS, tokens: 10, share: 1 }]);
});

test('#922 a window with no call has no models, and one whose start is not known has null', async (t) => {
  const s = await setup(t, { windows: OPEN });
  await s.call(OPUS, tokens(10), -HOUR, { accountId: 'two' });
  const known = await s.window();
  const unknown = await s.window('five-hour', 'two');
  assert.deepEqual([known.start, known.models, unknown.start, unknown.models], [s.at(START), [], null, null]);
});

test('#922 an account whose type is not confirmed has the new fields in both windows, and an API account has no windows', async (t) => {
  const s = await setup(t);
  const { windows } = await s.account('untyped');
  assert.deepEqual(['five-hour', 'weekly'].map((name) => [windows[name].models, windows[name].outdated]), [[null, false], [null, false]]);
  assert.equal((await s.account('key')).windows, undefined);
});

// ---- What is not known ------------------------------------------------------------------------------------------

test('#922 a window is complete when its calls reported their tokens, whatever the calls outside it did', async (t) => {
  const s = await setup(t, { windows: OPEN });
  await s.call(OPUS, tokens(10), -HOUR);
  await s.call(OPUS, null, START - 1);
  assert.deepEqual([(await s.window('five-hour')).complete, (await s.window('weekly')).complete], [true, false]);
});

test('#922 a call with no tokens leaves its window not complete, and the tokens of the others stay', async (t) => {
  const s = await setup(t, { windows: OPEN });
  await s.call(OPUS, tokens(10), -HOUR);
  await s.call(OPUS, null, -HOUR);
  const { complete, tokens: total, models } = await s.window();
  assert.deepEqual([complete, total, models?.[0]], [false, 10, { model: OPUS, tokens: 10, share: 1 }]);
});

test('#922 a damaged line of the ledger leaves the windows not complete', async (t) => {
  const s = await setup(t, { windows: OPEN });
  await s.call(OPUS, tokens(10), -HOUR);
  fs.appendFileSync(path.join(s.ws.root, 'accounts', 'ledger.jsonl'), '{"id":"cut","time":"2026-12-16T14:0');
  assert.deepEqual([(await s.window('five-hour')).complete, (await s.window('weekly')).complete], [false, false]);
});

for (const [what, saved, outdated] of /** @type {[string, (at: (ms: number) => string) => any, boolean][]} */ ([
  ['a percentage past its renewal is outdated', (at) => reading(38, at(-3 * HOUR), at(-HOUR)), true],
  ['a percentage with no renewal, older than its window, is outdated', (at) => reading(38, at(-6 * HOUR), null), true],
  ['a percentage in force is not outdated', (at) => reading(38, at(-HOUR), at(2 * HOUR)), false],
  ['a percentage with no renewal, newer than its window, is not outdated', (at) => reading(38, at(-HOUR), null), false],
  ['a reading that gave no percentage is not outdated', (at) => reading(null, at(-3 * HOUR), at(-HOUR)), false],
  ['a window with no limit is not outdated', (at) => reading(null, at(-9 * HOUR), null, true), false],
  ['a window that was not read is not outdated', () => undefined, false],
])) {
  test(`#922 ${what}`, async (t) => {
    const s = await setup(t, { windows: (at) => { const own = saved(at); return own ? { 'five-hour': own } : {}; } });
    assert.equal((await s.window()).outdated, outdated);
  });
}

test('#922 an outdated window says when it was read, beside the figures that replace the percentage', async (t) => {
  const s = await setup(t, { windows: (at) => ({ 'five-hour': reading(38, at(-3 * HOUR), at(-2 * HOUR)) }) });
  await s.call(OPUS, tokens(10), -HOUR); // it starts the window that followed
  const { outdated, readAt, usedPercent, source, start, models } = await s.window();
  assert.deepEqual({ outdated, readAt, usedPercent, source, start, names: models?.map((m) => m.model) }, {
    outdated: true, readAt: s.at(-3 * HOUR), usedPercent: null, source: 'unknown', start: s.at(-HOUR), names: [OPUS],
  });
});

// ---- Since when use is recorded ------------------------------------------------------------------------------------

test('#922 the list says since when use is recorded', async (t) => {
  const s = await setup(t);
  assert.equal((await s.list()).recordedSince, '2026-12-01T10:00:00.000Z');
});

test('#922 with no import date recordedSince is null', async (t) => {
  const s = await setup(t, { imported: false });
  assert.equal((await s.list()).recordedSince, null);
});

// ---- What stays the same ---------------------------------------------------------------------------------------------

test('#922 guard: the figures a window already had keep their values', async (t) => {
  const s = await setup(t, { windows: OPEN });
  await s.call(OPUS, tokens(10, 2), -HOUR);
  const { usedPercent, leftPercent, source, tokens: total, readAt, start, end, noLimit } = await s.window();
  assert.deepEqual({ usedPercent, leftPercent, source, total, readAt, start, end, noLimit }, {
    usedPercent: 38, leftPercent: 62, source: 'official', total: 12, readAt: s.at(-HOUR), start: s.at(START), end: s.at(2 * HOUR), noLimit: false,
  });
});
