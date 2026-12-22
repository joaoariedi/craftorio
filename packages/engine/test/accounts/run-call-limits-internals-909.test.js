// #909: internal details of the guarded call (packages/engine/domains/accounts/guarded-turn.js) the acceptance tests
// (run-call-limits.test.js) leave out: a call the provider refused, a record the ledger will never take, a damaged
// configuration, a removed account, the other reasons of a refusal, the ledger's check and a refusal whose text reads
// like a CLI's own error.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { guardTurn } = require('../../domains/accounts/guarded-turn');
const { checkWritable } = require('../../domains/accounts/ledger');
const { readConfig, writeConfig } = require('../../domains/accounts/store');
const { writeSettings } = require('../../domains/workspace/settings');
const { layout } = require('../../domains/workspace/workspace');
const { methods } = require('../../engine/run/turns');

const ACCOUNT = { id: 'main', name: 'Work key', provider: 'claude', type: 'api', dir: null };
const REFUSED = { code: 'CALL_REFUSED' };

async function setup(t, { account = {}, limits = { dailyUsd: 10 } } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-call-limits-internals-909-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const ws = layout(dir);
  writeSettings(ws, { timeZone: 'UTC' });
  await writeConfig(ws, { accounts: [{ ...ACCOUNT, ...account }], order: ['main'], limits: { main: limits } }, { revision: 0 });
  const ledger = path.join(dir, 'accounts', 'ledger.jsonl');
  const warnings = [];
  const made = [];
  return {
    ws, ledger, warnings, made,
    lines: () => (fs.existsSync(ledger) ? fs.readFileSync(ledger, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []),
    guard: (reply, fields = {}) => guardTurn(ws, {
      accountId: 'main', model: 'claude-opus-5-5', providerType: 'claude-code', runId: 'r1', simulated: false,
      checkBudget: () => {},
      call: async () => { made.push(1); return reply(); },
      started: () => true,
      warn: (message) => warnings.push(message),
      ...fields,
    }),
  };
}
const answer = (fields = {}) => ({ text: 'done', usage: null, costUsd: 1, ...fields });
const failing = (message, partial) => () => { throw Object.assign(new Error(message), { partial }); };

for (const message of ['Claude usage limit reached', 'Credit balance is too low', 'Not logged in · Please run /login']) {
  test(`#909 a call the provider refused with nothing spent is not recorded: ${message}`, async (t) => {
    const s = await setup(t);
    await assert.rejects(s.guard(failing(message, { usage: null, costUsd: null, modelCalls: 0 })), { message });
    assert.deepEqual(s.lines(), []);
  });
}

test('#909 a call that met the provider\'s limit after it used tokens is recorded', async (t) => {
  const s = await setup(t);
  await assert.rejects(s.guard(failing('Claude usage limit reached', { usage: { input: 5, output: 1 }, costUsd: null, modelCalls: 1 })));
  assert.deepEqual(s.lines().map((l) => l.tokens), [{ input: 5, output: 1, cache_read: 0, cache_write: 0 }]);
});

test('#909 a record the ledger refuses for its content is warned about and does not hold the next call', async (t) => {
  const s = await setup(t);
  assert.equal((await s.guard(() => answer({ usage: { input: 1.5 } }))).text, 'done');
  assert.equal(s.warnings.length, 1);
  await s.guard(() => answer({ costUsd: 2 }));
  assert.deepEqual(s.lines().map((l) => l.usd), [2]);
});

test('#909 a damaged configuration refuses the call: the account\'s type is not known', async (t) => {
  const s = await setup(t);
  fs.writeFileSync(path.join(s.ws.root, 'accounts', 'config.json'), '{');
  await assert.rejects(s.guard(answer), { ...REFUSED, message: /config\.json is damaged/ });
  assert.equal(s.made.length, 0);
});

test('#909 a call on an account removed meanwhile is made and recorded', async (t) => {
  const s = await setup(t);
  await writeConfig(s.ws, { accounts: [], order: [], limits: {} }, { revision: readConfig(s.ws).revision });
  await s.guard(answer);
  assert.deepEqual(s.lines().map((l) => l.accountId), ['main']);
});

test('#909 the refusal says a limit is missing, or the balance never given', async (t) => {
  await assert.rejects((await setup(t, { limits: {} })).guard(answer), { ...REFUSED, message: /"Work key".*neither a minimum balance nor a spending cap/ });
  await assert.rejects((await setup(t, { limits: { minBalanceUsd: 5 } })).guard(answer), { ...REFUSED, message: /"Work key".*balance was never given/ });
});

test('#909 the budget comes first and its message is kept', async (t) => {
  const s = await setup(t, { limits: {} });
  await assert.rejects(s.guard(answer, { checkBudget: () => { throw new Error('Monthly budget reached'); } }), { ...REFUSED, message: 'Monthly budget reached' });
});

test('#909 checking the ledger creates and changes nothing', async (t) => {
  const s = await setup(t);
  checkWritable(s.ws);
  assert.equal(fs.existsSync(s.ledger), false);
  fs.writeFileSync(s.ledger, 'kept');
  checkWritable(s.ws);
  assert.equal(fs.readFileSync(s.ledger, 'utf8'), 'kept');
  fs.rmSync(s.ledger);
  fs.mkdirSync(s.ledger);
  assert.throws(() => checkWritable(s.ws));
});

test('#909 a refusal that reads like an answer cut by the output limit asks for no shorter answer', () => {
  const run = { ...methods, wf: { providers: { claude: { type: 'claude-code' } } }, emitEvent() {}, setStatus() {} };
  const at = { agent: { provider: 'claude' }, agentName: 'a', stepId: 's', session: {}, again: false };
  const error = new Error('account "response exceeded the 5 output token maximum"');
  assert.equal(run.cutByOutputLimit(error, '', at), 'shorter');
  assert.equal(run.cutByOutputLimit(Object.assign(error, REFUSED), '', at), null);
});

test('one missing CLI amount holds the next real turn even when it keeps the same account', async (t) => {
  const s = await setup(t);
  await s.guard(() => answer({ costUsd: 0 }));
  await s.guard(() => answer({ usage: { input: 20 }, costUsd: 9, unrecognized: { model: 'claude-opus-5-5' } }));
  assert.deepEqual(s.lines().map(l => l.usd), [0, null]);
  await assert.rejects(s.guard(answer), { ...REFUSED, message: /one call/ });
  assert.equal(s.made.length, 2);
  await s.guard(answer, { model: 'claude-sonnet-5-5' });
  assert.equal(s.lines().at(-1).usd, 1);
});

test('a one-time grant cannot bypass the daily cap', async (t) => {
  const s = await setup(t);
  await s.guard(() => answer({ costUsd: 10 }));
  const config = readConfig(s.ws);
  require('../../domains/accounts/cost-policy').approveOnce(s.ws, config.accounts[0], 'unpriced', config.revision);
  await assert.rejects(s.guard(answer, { model: 'unpriced' }), { ...REFUSED, message: /daily cap/ });
  assert.equal(s.made.length, 1);
});
