// #919 acceptance (written before the code): what `accounts:list` adds for the page that shows every account.
// Seam: the service's channels, as a window calls them. Every run is simulated: no model and no CLI is called.
// The contract this file pins (the names the issue leaves open are assumptions; the developer implements them):
// - each account: position, its index in the order of registration (config.accounts), whatever the priority is
// - each account: today, its use of the day in the workspace's time zone, with the names of the ledger's readTotals:
//     { usd, tokens: { input, output, cache, total }, complete, estimated }
// - waiting: the runs in progress that wait for an account now, [] when none:
//     [{ runId, title, agent, provider, reason, nextAttempt (ISO | null) }]
// What the list already answered (the owner's order among it) is in service.test.js and stays the same.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { recordCall } = require('../../domains/accounts/ledger');
const { readConfig, writeConfig, writeState } = require('../../domains/accounts/store');
const { writeSettings } = require('../../domains/workspace/settings');
const { makeService, until, watchRuns } = require('../service/helpers');

const HOUR = 3600e3;
const inMs = (ms) => new Date(Date.now() + ms).toISOString();
const HAIKU = 'claude-haiku-5-5'; // in the price table

// one turn, then a gate that keeps the run in progress once its wait is over
const WORKFLOW = `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: wait-919 }
inputs:
  task: { type: string, required: true }
providers:
  claude: { type: claude-code, command: claude }
agents:
  writer: { provider: claude, model: ${HAIKU}, session: ephemeral, capabilities: { tools: [read] } }
steps:
  - { id: work, agent: writer, prompt: "do work" }
  - { id: approve, type: human_approval, message: "Go on?" }
`;

// registered in this order; the owner's priority is another one
const REGISTERED = ['first', 'second', 'third'];
const PRIORITY = ['third', 'first', 'second'];

async function setup(t, { paused = [], state = {} } = {}) {
  const { service, api } = makeService(t);
  const ws = service.workspace();
  const { gates } = watchRuns(service);
  /** @type {any[]} */
  const events = [];
  service.events.on('run:event', (ev) => events.push(ev));
  writeSettings(ws, { accountsV2: true, timeZone: 'UTC' });
  const dirs = path.join(ws.root, 'profiles-919');
  await writeConfig(ws, /** @type {any} */ ({
    accounts: REGISTERED.map((id) => ({ id, name: `Account ${id}`, provider: 'claude', type: 'subscription', dir: path.join(dirs, id), paused: paused.includes(id) })),
    order: PRIORITY, strategy: 'priority', limits: {}, importedAt: inMs(0),
  }), { revision: 0 });
  for (const id of REGISTERED) fs.mkdirSync(path.join(dirs, id), { recursive: true });
  if (Object.keys(state).length) await writeState(ws, /** @type {any} */ ({ accounts: state }), { revision: 0 });

  const list = async () => {
    const answer = await api['accounts:list']();
    assert.equal(answer.ok, true, JSON.stringify(answer));
    return answer;
  };
  return {
    api, events, gates, list, ws,
    send: async (channel, arg) => {
      const answer = await api[channel]({ revision: readConfig(ws).revision, ...arg });
      assert.equal(answer.ok, true, JSON.stringify(answer));
    },
    positions: async () => Object.fromEntries((await list()).accounts.map((a) => [a.id, a.position])),
    async today(id) {
      const { today } = (await list()).accounts.find((a) => a.id === id);
      assert.equal(typeof today, 'object', 'the account has its use of the day');
      return today;
    },
    used: (id, call) => recordCall(ws, { id: `call-${Math.random()}`, time: inMs(0), accountId: id, model: HAIKU, tokens: null, usd: null, runId: null, ...call }),
    // a simulated run that finds no account: its id and the event of its wait
    async waits() {
      fs.writeFileSync(path.join(ws.workflows, 'wait-919.yaml'), WORKFLOW);
      const { runId } = await api['run:start']({ file: 'wait-919.yaml', inputs: { task: 'Fix the login' }, mock: true });
      const wait = () => events.find((e) => e.run_id === runId && e.type === 'run.waiting_credits');
      await until(wait);
      return { runId, wait: wait() };
    },
  };
}

// ---- The position ------------------------------------------------------------------------------------------

const IN_REGISTRATION = { first: 0, second: 1, third: 2 };

test('#919 each account has its position in the order of registration, and the list keeps the owner\'s order', async (t) => {
  const s = await setup(t);
  assert.deepEqual(await s.positions(), IN_REGISTRATION);
  const { accounts, distribution } = await s.list();
  assert.deepEqual([accounts.map((a) => a.id), distribution.order], [PRIORITY, PRIORITY]);
});

for (const [what, change] of /** @type {[string, (s: any) => Promise<any>][]} */ ([
  ['a new priority', (s) => s.send('accounts:saveDistribution', { order: ['second', 'third', 'first'] })],
  ['a pause', (s) => s.send('accounts:pause', { accountId: 'first' })],
  ['some use', (s) => s.used('second', { usd: 3 })],
])) {
  test(`#919 ${what} changes no position`, async (t) => {
    const s = await setup(t);
    await change(s);
    assert.deepEqual(await s.positions(), IN_REGISTRATION);
  });
}

// ---- The use of the day --------------------------------------------------------------------------------------

const TOKENS = { input: 1000, output: 200, cache_read: 50, cache_write: 0 };
const figures = ({ usd, complete, estimated, tokens }) => ({ usd, complete, estimated, total: tokens.total });

test('#919 an account has its tokens and dollars of today, without those of another day or another account', async (t) => {
  const s = await setup(t);
  await s.used('first', { usd: 2, tokens: TOKENS });
  await s.used('first', { usd: 1.5, tokens: TOKENS });
  await s.used('first', { usd: 40, tokens: TOKENS, time: inMs(-24 * HOUR) });
  await s.used('second', { usd: 7 });
  const { usd, tokens } = await s.today('first');
  assert.deepEqual({ usd, input: tokens.input, output: tokens.output }, { usd: 3.5, input: 2000, output: 400 });
});

test('#919 an account with no window known still has its tokens of today', async (t) => {
  const s = await setup(t);
  await s.used('first', { usd: 2, tokens: TOKENS });
  const { windows } = (await s.list()).accounts.find((a) => a.id === 'first');
  const { tokens } = await s.today('first');
  assert.deepEqual([windows['five-hour'].tokens, tokens.total > 0], [null, true]);
});

test('#919 the use of the day says whether it is complete or estimated', async (t) => {
  const s = await setup(t);
  await s.used('first', { usd: 2, tokens: TOKENS });
  await s.used('second', { tokens: TOKENS }); // priced from the table
  await s.used('third', { model: 'model-with-no-price', tokens: TOKENS });
  const said = async (id) => { const { complete, estimated } = await s.today(id); return { complete, estimated }; };
  assert.deepEqual(await said('first'), { complete: true, estimated: false });
  assert.deepEqual(await said('second'), { complete: true, estimated: true });
  assert.equal((await said('third')).complete, false);
});

test('#919 a damaged line of the ledger leaves the use of the day not complete', async (t) => {
  const s = await setup(t);
  await s.used('first', { usd: 2, tokens: TOKENS });
  fs.appendFileSync(path.join(s.ws.root, 'accounts', 'ledger.jsonl'), '{"id":"cut","time":"2026-12-16T14:0');
  const { usd, complete } = await s.today('first');
  assert.deepEqual({ usd, complete }, { usd: 2, complete: false });
});

test('#919 an account not used today has a complete zero', async (t) => {
  const s = await setup(t);
  assert.deepEqual(figures(await s.today('first')), { usd: 0, complete: true, estimated: false, total: 0 });
});

// ---- The runs that wait ---------------------------------------------------------------------------------------

test('#919 with no run waiting the list says so', async (t) => {
  const s = await setup(t);
  assert.deepEqual((await s.list()).waiting, []);
});

test('#919 a run in progress that waits is listed with its reason and next attempt, and leaves when it goes on', { timeout: 60000 }, async (t) => {
  const back = inMs(3000);
  const s = await setup(t, { paused: ['second', 'third'], state: { first: { blockedUntil: back } } });
  const { runId, wait } = await s.waits();
  const { title } = s.api['runs:active']().find((r) => r.runId === runId);
  const during = (await s.list()).waiting;
  assert.deepEqual([title, wait.reason, wait.next_attempt], ['Fix the login', 'none-eligible', back], 'fixture: the run\'s title, and the wait is the blocked account\'s');
  await until(() => s.gates.has(runId));
  const after = (await s.list()).waiting;
  assert.equal(s.api['runs:active']().some((r) => r.runId === runId), true, 'fixture: the run is still in progress');
  assert.deepEqual(during, [{ runId, title, agent: 'writer', provider: 'claude', reason: 'none-eligible', nextAttempt: back }]);
  assert.deepEqual(after, []);
});

test('#919 each run that waits is listed, and a stopped one leaves', { timeout: 60000 }, async (t) => {
  const s = await setup(t, { paused: REGISTERED });
  const one = await s.waits();
  const two = await s.waits();
  const ids = async () => ((await s.list()).waiting ?? []).map((w) => w.runId).sort();
  assert.deepEqual(await ids(), [one.runId, two.runId].sort());
  s.api['run:stop']({ runId: one.runId });
  await until(() => !s.api['runs:active']().some((r) => r.runId === one.runId));
  assert.deepEqual(await ids(), [two.runId]);
});
