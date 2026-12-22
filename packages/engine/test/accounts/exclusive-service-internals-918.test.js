// #918 internals: the agents of a run that would wait (engine/run/accounts.js agentsToWait), and the edges of the start, the
// end and the flag that the acceptance tests (exclusive-service.test.js) leave out. No model and no CLI is called.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { readConfig, writeConfig } = require('../../domains/accounts/store');
const { readSettings, writeSettings } = require('../../domains/workspace/settings');
const { methods } = require('../../engine/run/accounts');
const createAccounts = require('../../service/areas/accounts');
const { makeService } = require('../service/helpers');

// what agentsToWait reads of a run
const runWith = (more = {}) => Object.assign(Object.create(methods), {
  accountsV2: true,
  accountPicks: new Map(),
  accountsBefore: new Map(),
  wf: {
    providers: { claude: { type: 'claude-code' }, codex: { type: 'codex-cli' } },
    defaults: { provider: 'claude' },
    agents: { writer: {}, checker: { provider: 'codex' }, supervisor: { provider: 'claude' } },
  },
  ...more,
});
const names = (run, provider) => run.agentsToWait(provider).map((a) => a.agent);

test('#918 an agent with the workflow\'s default provider waits, and so does the supervisor', () => {
  assert.deepEqual(names(runWith(), 'codex'), ['writer', 'supervisor']);
  assert.deepEqual(runWith().agentsToWait('claude'), [{ agent: 'checker', provider: 'codex' }]);
});

test('#918 a recovered run keeps the accounts of its log, and one with Accounts v2 off never waits', () => {
  assert.deepEqual(names(runWith({ accountsBefore: new Map([['claude', { id: 'a', reason: 'first-in-order' }]]) }), 'codex'), []);
  assert.deepEqual(names(runWith({ accountsV2: false }), 'codex'), []);
});

async function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'accounts-918-internals-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 }));
  const { api, service } = makeService(t, { cliHome: home });
  const ws = service.workspace();
  writeSettings(ws, { accountsV2: true, timeZone: 'UTC' });
  const accounts = /** @type {any[]} */ ([{ id: 'work', name: 'Work', provider: 'claude', type: 'subscription', dir: path.join(home, 'work') }]);
  await writeConfig(ws, { accounts, order: ['work'], importedAt: '2026-12-16T09:00:00.000Z' }, { revision: 0 });
  const events = [];
  // the area alone, so that a test decides what happens while the sign-in is checked
  const area = (/** @type {() => any} */ whileChecking, more = {}) => createAccounts({
    ws, host: { cliHome: home }, active: new Map(), nextQueuedRun: () => null, events: { emit: (name) => events.push(name) },
    accountStatus: async () => { await whileChecking(); return { signedIn: true }; }, ...more,
  });
  return { api, area, events, home, ws };
}

test('#918 the next queued run waits for its agent\'s own provider, whatever its fallback; one with no forecast is left out', async (t) => {
  const { area, home } = await setup(t);
  const file = path.join(home, 'queued-918.yaml');
  fs.writeFileSync(file, `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: queued-918 }
providers:
  claude: { type: claude-code, command: claude }
  codex: { type: codex-cli, command: codex }
agents:
  checker: { provider: codex, model: gpt-6-luna, session: ephemeral, capabilities: { tools: [read] }, fallbacks: ["claude:claude-haiku-5-5"] }
steps:
  - { id: check, agent: checker, prompt: "check" }
`);
  const start = async () => ({ file, inputs: {}, runsDir: path.join(home, 'runs'), bundledWorkflow: false });
  const queued = { run: { title: 'Next', projectId: null }, parent: null, resumed: false, start };
  const waiting = async (next) => /** @type {any} */ (await area(() => {}, { nextQueuedRun: () => next }).exclusiveUseOptions({ accountId: 'work' })).waiting;
  assert.deepEqual(await waiting(queued), [{ agent: 'checker', provider: 'codex', run: { title: 'Next' } }]);
  assert.deepEqual(await waiting({ ...queued, resumed: true }), []);
  assert.deepEqual(await waiting({ ...queued, parent: { accountsV2: false } }), []);
});

test('#918 a start is refused when the flag or the configuration changed while the sign-in was checked', async (t) => {
  const { area, events, ws } = await setup(t);
  const stale = await area(() => writeConfig(ws, { threshold: 75 }, { revision: 1 })).startExclusiveUse({ revision: 1, accountId: 'work' });
  assert.equal(/** @type {any} */ (stale).reason, 'stale-revision');
  const off = await area(() => writeSettings(ws, { accountsV2: false })).startExclusiveUse({ revision: 2, accountId: 'work' });
  assert.equal(/** @type {any} */ (off).reason, 'accounts-v2-off');
  assert.equal(readConfig(ws).exclusiveUse, null);
  assert.deepEqual(events, []);
});

test('#918 an end with none in force writes nothing and emits nothing', async (t) => {
  const { area, events, ws } = await setup(t);
  assert.deepEqual(await area(() => {}).endExclusiveUse({ revision: 1 }), { ok: true, revision: 1 });
  assert.equal(readConfig(ws).revision, 1);
  assert.deepEqual(events, []);
});

test('#918 a null flag also turns Accounts v2 off, so it is refused during exclusive use', async (t) => {
  const { api, area, ws } = await setup(t);
  await area(() => {}).startExclusiveUse({ revision: 1, accountId: 'work' });
  assert.throws(() => api['settings:set']({ accountsV2: null }), /exclusive use/i);
  assert.equal(readSettings(ws).accountsV2, true);
});
