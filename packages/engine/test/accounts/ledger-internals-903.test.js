// #903: internal details of the accounts ledger (packages/engine/domains/accounts/ledger.js) the acceptance
// tests (ledger.test.js) leave out: refused values, lines edited by hand, the end of a period and the totals per model.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { layout } = require('../../domains/workspace/workspace');
const { writeSettings } = require('../../domains/workspace/settings');
const { readSince, readTotals, recordCall } = require('../../domains/accounts/ledger');

const KEY = 'sk-test-903-never-shown';
const NOW = Date.parse('2026-12-16T15:00:00.000Z');
const TOKENS = { input: 100, output: 50, cache_read: 0, cache_write: 0 };
const CALL = { id: 'c1', time: '2026-12-16T14:00:00.000Z', accountId: 'a1', model: 'model-a', tokens: TOKENS, usd: 0.5, runId: null };
const TODAY = { accountId: 'a1', period: 'day', now: NOW };

function newWorkspace(t, settings = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-internals-903-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const ws = layout(dir);
  writeSettings(ws, { timeZone: 'UTC', ...settings });
  return ws;
}
const ledgerFile = (ws) => path.join(ws.root, 'accounts', 'ledger.jsonl');
const savedLines = (ws) => fs.readFileSync(ledgerFile(ws), 'utf8').trimEnd().split('\n').map((l) => JSON.parse(l));

for (const [what, change, field] of [
  ['a cost that is not a number', { usd: NaN }, /usd/],
  ['an infinite cost', { usd: Infinity }, /usd/],
  ['a negative cost', { usd: -1 }, /usd/],
  ['a fraction of a token', { tokens: { ...TOKENS, input: 0.5 } }, /tokens\.input/],
  ['a time that is not one', { time: KEY }, /time/],
  ['a month that does not exist', { time: '2026-13-01T00:00:00.000Z' }, /time/],
  ['a time outside UTC', { time: '2026-12-16T14:00:00.000-03:00' }, /time/],
  ['no model', { model: undefined }, /model/],
]) {
  test(`#903 a call with ${what} is refused before any folder is created`, async (t) => {
    const ws = newWorkspace(t);
    await assert.rejects(recordCall(ws, { ...CALL, ...change }), (e) => {
      assert.match(e.message, field);
      assert.equal(e.message.includes(KEY), false);
      return true;
    });
    assert.equal(fs.existsSync(path.join(ws.root, 'accounts')), false);
  });
}

test('#903 token counts the call leaves out are saved as zero, and a call with only zeros has an unknown cost', async (t) => {
  const ws = newWorkspace(t, { prices: { 'model-a': { input: 2, output: 10 } } });
  await recordCall(ws, { ...CALL, tokens: { input: 100 } });
  await recordCall(ws, { ...CALL, id: 'c2', usd: null, tokens: { input: 0, output: 0 } });
  const [partial, zeros] = savedLines(ws);
  assert.deepEqual(partial.tokens, { input: 100, output: 0, cache_read: 0, cache_write: 0 });
  assert.equal(zeros.usd, null);
  assert.equal(zeros.source, 'unknown');
});

for (const field of Object.keys(TOKENS)) {
  test(`#903 a call whose ${field} count is undefined is saved with a zero, counts once and is in the totals`, async (t) => {
    const ws = newWorkspace(t);
    const call = { ...CALL, tokens: { ...TOKENS, [field]: undefined } };
    await recordCall(ws, call);
    await recordCall(ws, call);
    assert.deepEqual(savedLines(ws).map((l) => l.tokens), [{ ...TOKENS, [field]: 0 }]);
    const totals = readTotals(ws, TODAY);
    assert.equal(totals.usd, 0.5);
    assert.equal(totals.unreadable, 0);
  });
}

test('#903 the other optional fields given as undefined are saved as null, and the line is readable', async (t) => {
  const ws = newWorkspace(t);
  await recordCall(ws, { ...CALL, tokens: undefined, usd: undefined, runId: undefined, simulated: undefined });
  const [line] = savedLines(ws);
  assert.deepEqual([line.accountId, line.tokens, line.usd, line.source, line.runId], ['a1', null, null, 'unknown', null]);
  assert.equal(readTotals(ws, TODAY).unreadable, 0);
});

test('#903 a line that is valid JSON but not of the format is unreadable, and a whole last line without its end counts', async (t) => {
  const ws = newWorkspace(t);
  await recordCall(ws, CALL);
  const line = fs.readFileSync(ledgerFile(ws), 'utf8').trimEnd();
  const foreign = JSON.stringify({ ...JSON.parse(line), id: 'c2', apiKey: KEY });
  fs.writeFileSync(ledgerFile(ws), `null\n${foreign}\n${line}`);
  const before = readTotals(ws, TODAY);
  assert.equal(before.usd, 0.5);
  assert.equal(before.unreadable, 2);
  await recordCall(ws, { ...CALL, id: 'c3' });
  assert.equal(savedLines(ws).length, 4);
  assert.equal(readTotals(ws, TODAY).usd, 1);
});

for (const [period, end] of [
  ['day', '2026-03-09T04:00:00.000Z'],
  ['week', '2026-03-09T04:00:00.000Z'], // 167 hours after Monday 2: the clocks go forward on Sunday
  ['month', '2026-04-01T04:00:00.000Z'],
]) {
  test(`#903 in New York the ${period} of 8 March 2026 ends at ${end}, a call at that instant left out`, async (t) => {
    const ws = newWorkspace(t, { timeZone: 'America/New_York' });
    await recordCall(ws, { ...CALL, id: 'last', time: new Date(Date.parse(end) - 1).toISOString(), usd: 1 });
    await recordCall(ws, { ...CALL, id: 'next', time: end, usd: 4 });
    assert.equal(readTotals(ws, { accountId: 'a1', period, now: Date.parse('2026-03-08T18:00:00.000Z') }).usd, 1);
  });

  test(`#905 in New York the totals say the ${period} of 8 March 2026 ends at ${end}, also without calls`, (t) => {
    const ws = newWorkspace(t, { timeZone: 'America/New_York' });
    const totals = readTotals(ws, { accountId: 'a1', period, now: Date.parse('2026-03-08T18:00:00.000Z') });
    assert.equal(new Date(totals.end).toISOString(), end);
  });
}

test('#905 the sum from an instant has the call at that instant and the later months, not the other accounts', async (t) => {
  const ws = newWorkspace(t);
  const since = '2026-10-30T12:00:00.000Z';
  for (const [id, time, usd] of [['before', '2026-10-30T11:59:59.999Z', 100], ['at', since, 1], ['later', CALL.time, 2]]) {
    await recordCall(ws, { ...CALL, id, time, usd });
  }
  await recordCall(ws, { ...CALL, id: 'other', accountId: 'a2', usd: 100 });
  await recordCall(ws, { ...CALL, id: 'simulated', usd: 100, simulated: true });
  fs.appendFileSync(ledgerFile(ws), '{"id":"cut\n');
  const { usd, complete, estimated, unreadable } = readSince(ws, { accountId: 'a1', since });
  assert.deepEqual({ usd, complete, estimated, unreadable }, { usd: 3, complete: true, estimated: false, unreadable: 1 });
});

test('#905 the sum from an instant that is not one is refused, and one without a ledger is zero and creates no folder', (t) => {
  const ws = newWorkspace(t);
  assert.throws(() => readSince(ws, { accountId: 'a1', since: '2026-13-01T00:00:00.000Z' }), /ledger.*valid time/);
  assert.equal(readSince(ws, { accountId: 'a1', since: CALL.time }).usd, 0);
  assert.equal(fs.existsSync(path.join(ws.root, 'accounts')), false);
});

test('#903 each model has its own dollars, marks and share; no share is calculated without tokens', async (t) => {
  const ws = newWorkspace(t, { prices: { 'model-b': { input: 2, output: 10 } } });
  await recordCall(ws, { ...CALL, usd: 0, tokens: null });
  assert.deepEqual(readTotals(ws, TODAY).byModel.map((m) => [m.model, m.usd, m.complete, m.share]), [['model-a', 0, true, 0]]);
  await recordCall(ws, { ...CALL, id: 'c2', model: 'model-b', usd: null, tokens: { input: 1e6 } });
  await recordCall(ws, { ...CALL, id: 'c3', model: 'model-c', usd: null, tokens: { input: 1e6 } });
  assert.deepEqual(readTotals(ws, TODAY).byModel.map((m) => [m.model, m.usd, m.complete, m.estimated, m.share]), [
    ['model-a', 0, true, false, 0],
    ['model-b', 2, true, true, 0.5],
    ['model-c', 0, false, false, 0.5],
  ]);
});

// #904: readWindow(ws, { accountId, start, end }) (epoch ms, the end excluded; the name is an assumption) →
// { tokens: { input, output, cache, total }, unreported: how many of the calls reported no tokens }
const readWindow = (ws, query) => /** @type {any} */ (require('../../domains/accounts/ledger')).readWindow(ws, query);
const FROM = Date.parse('2026-12-16T09:17:00.000Z');
const TO = Date.parse('2026-12-16T14:17:00.000Z');
const WINDOW = { accountId: 'a1', start: FROM, end: TO };

test('#904 the tokens between two instants include a call at the start and leave out one at the end', async (t) => {
  const ws = newWorkspace(t);
  const times = { before: FROM - 1, start: FROM, last: TO - 1, end: TO };
  for (const [i, [id, time]] of Object.entries(times).entries()) {
    await recordCall(ws, { ...CALL, id, time: new Date(time).toISOString(), tokens: { input: 10 ** i, output: 0, cache_read: 5, cache_write: 2 } });
  }
  await recordCall(ws, { ...CALL, id: 'other', accountId: 'a2', time: new Date(FROM).toISOString() });
  await recordCall(ws, { ...CALL, id: 'simulated', simulated: true, time: new Date(FROM).toISOString() });
  assert.deepEqual(readWindow(ws, WINDOW), { tokens: { input: 110, output: 0, cache: 14, total: 110 }, unreported: 0 });
});

test('#904 the calls between two instants that reported no tokens are counted apart', async (t) => {
  const ws = newWorkspace(t);
  await recordCall(ws, { ...CALL, id: 'c1' });
  await recordCall(ws, { ...CALL, id: 'c2', tokens: null });
  await recordCall(ws, { ...CALL, id: 'c3', tokens: null, time: new Date(TO).toISOString() });
  const { tokens, unreported } = readWindow(ws, WINDOW);
  assert.deepEqual([tokens.total, unreported], [150, 1]);
});

test('#904 reading between two instants with no ledger gives zero and creates no folder', (t) => {
  const ws = newWorkspace(t);
  assert.deepEqual(readWindow(ws, WINDOW), { tokens: { input: 0, output: 0, cache: 0, total: 0 }, unreported: 0 });
  assert.equal(fs.existsSync(path.join(ws.root, 'accounts')), false);
});

test('#903 the simulated calls are read by the prefixed id, and an unknown period is refused', async (t) => {
  const ws = newWorkspace(t);
  await recordCall(ws, { ...CALL, simulated: true });
  assert.equal(readTotals(ws, { ...TODAY, accountId: 'simulation:a1' }).usd, 0.5);
  assert.throws(() => readTotals(ws, { ...TODAY, period: 'year' }), /ledger.*year/);
});
