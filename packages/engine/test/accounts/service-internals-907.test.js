// #907: internal details of the accounts' service (packages/engine/service/areas/accounts.js) and of the figures it
// shows (domains/accounts/limits.js) the acceptance tests leave out. The area is built alone, on a ctx of the test's.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');

const accountsArea = require('../../service/areas/accounts');
const { recordCall } = require('../../domains/accounts/ledger');
const { readBalance, readCaps, updateBalance } = require('../../domains/accounts/limits');
const { readConfig, writeConfig } = require('../../domains/accounts/store');
const { writeSettings } = require('../../domains/workspace/settings');
const { layout } = require('../../domains/workspace');

const DAY = 24 * 3600e3;

// signedInOnDefault: the sign-in probe of a CLI's default folder
async function setup(t, { config = {}, runsElsewhere = async () => [], signedInOnDefault = async () => true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'accounts-907-internals-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const ws = layout(root);
  writeSettings(ws, { accountsV2: true, timeZone: 'UTC' });
  await writeConfig(ws, /** @type {any} */ ({
    accounts: [
      { id: 'key', name: 'Key', provider: 'claude', type: 'api', dir: '/profiles/key' },
      { id: 'default', name: 'System default', provider: 'claude', type: 'subscription', dir: null },
    ],
    order: ['key', 'default'],
    limits: { key: { dailyUsd: 10 } },
    ...config,
  }), { revision: 0 });
  const active = new Map();
  const events = new EventEmitter();
  const ctx = { ws, active, events, host: { cliHome: path.join(root, 'home') }, runsElsewhere: () => runsElsewhere(active), signedInOnDefault };
  return { ws, active, events, area: accountsArea(ctx) };
}

const call = (id, fields) => ({ id, time: new Date().toISOString(), accountId: 'key', model: 'model-a', tokens: null, usd: null, runId: null, ...fields });
// a live run of this process with these sessions, as the engine keeps it
const liveRun = (...sessions) => ({ mock: false, sessions: new Map(sessions.map((s) => [s.id, s])), snapshot: (s) => s });

test('#907 spending of unknown cost is unknown, never zero, and the least it can be once some is known', async (t) => {
  const { ws } = await setup(t);
  const caps = () => readCaps(ws, { accountId: 'key' }).map(({ usd, leftUsd, source }) => ({ usd, leftUsd, source }));
  assert.deepEqual(caps(), [{ usd: 0, leftUsd: 10, source: 'official' }]);
  await recordCall(ws, call('c1', {}));
  assert.deepEqual(caps(), [{ usd: null, leftUsd: null, source: 'unknown' }]);
  await recordCall(ws, call('c2', { usd: 12 }));
  assert.deepEqual(caps(), [{ usd: 12, leftUsd: 0, source: 'estimate' }]);
});

test('#907 a balance is shown without a minimum, less the calls after it', async (t) => {
  const { ws } = await setup(t);
  assert.deepEqual(readBalance(ws, { accountId: 'key' }), { usd: null, source: 'unknown' });
  await updateBalance(ws, { accountId: 'key', usd: 20, now: Date.now() - DAY });
  assert.deepEqual(readBalance(ws, { accountId: 'key' }), { usd: 20, source: 'official' });
  await recordCall(ws, call('c1', { usd: 3 }));
  assert.deepEqual(readBalance(ws, { accountId: 'key' }), { usd: 17, source: 'estimate' });
});

test('#907 an account missing from the saved order is listed last, and a new one goes after it', async (t) => {
  const { ws, area } = await setup(t, { config: { order: ['default'] } });
  const list = /** @type {any} */ (await area.listAccounts());
  assert.deepEqual(list.distribution.order, ['default', 'key']);
  assert.deepEqual(list.accounts.map((a) => a.id), ['default', 'key']);
  await area.addAccount({ revision: 1, name: 'New', provider: 'codex', type: 'subscription', dir: null });
  const { accounts, order } = readConfig(ws);
  assert.deepEqual(order, ['default', 'key', accounts[2].id]);
});

test('#907 a run that starts in this process while the others are listed blocks the removal', async (t) => {
  const { ws, area } = await setup(t, {
    runsElsewhere: async (active) => { active.set('r1', liveRun({ id: 's1', provider: 'claude', closed_at: null })); return []; },
  });
  const answer = /** @type {any} */ (await area.removeAccount({ revision: 1, accountId: 'default' }));
  assert.equal(answer.reason, 'live-run');
  assert.equal(readConfig(ws).revision, 1);
});

test('#907 the orchestrator\'s session, open for the whole run, is on no account', async (t) => {
  const { active, area } = await setup(t);
  active.set('r1', liveRun({ id: 'orchestrator', provider: 'claude', closed_at: null }));
  assert.equal((await area.removeAccount({ revision: 1, accountId: 'default' })).ok, true);
});

for (const [what, change] of /** @type {[string, (area: any) => Promise<any>][]} */ ([
  ['another account is renamed', (area) => area.renameAccount({ revision: 1, accountId: 'key', name: 'Renamed' })],
  ['the account itself is removed', (area) => area.removeAccount({ revision: 1, accountId: 'default' })],
])) {
  test(`#907 a resume is refused as outdated when ${what} during its sign-in check`, async (t) => {
    /** @type {any} */
    let afterChange;
    const s = await setup(t, {
      config: {
        accounts: [
          { id: 'key', name: 'Key', provider: 'claude', type: 'api', dir: '/profiles/key' },
          { id: 'default', name: 'System default', provider: 'claude', type: 'subscription', dir: null, paused: true },
        ],
      },
      signedInOnDefault: async () => {
        assert.equal((await change(s.area)).ok, true);
        afterChange = readConfig(s.ws);
        return true;
      },
    });
    let emitted = 0;
    s.events.on('accounts:changed', () => { emitted += 1; });
    const answer = /** @type {any} */ (await s.area.resumeAccount({ revision: 1, accountId: 'default' }));
    assert.deepEqual({ ok: answer.ok, reason: answer.reason }, { ok: false, reason: 'stale-revision' });
    assert.equal(afterChange.revision, 2);
    assert.deepEqual(readConfig(s.ws), afterChange, 'only the other change is saved');
    assert.equal(emitted, 1, 'only the other change is announced');
  });
}

test('#907 an amount that is not finite is refused, not an error', async (t) => {
  const { area } = await setup(t);
  for (const usd of [NaN, Infinity, -1]) {
    const answer = /** @type {any} */ (await area.updateAccountBalance({ revision: 1, accountId: 'key', usd }));
    assert.equal(answer.reason, 'invalid-limit', String(usd));
  }
});
