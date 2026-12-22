// #930 acceptance (written before the code): with the three flags of Accounts v2 off (accountsV2, accountsAlternating,
// accountsSmart), and with them absent from settings.json, a simulated run is today's run: it creates no
// <workspace>/accounts/ folder and its events carry only the fields a run with the flags off had before.
// Today's account fields, pinned by platform/provider-accounts-312 (not edited here): the session snapshot's `account`
// (the name of Settings' providers.<provider>.accounts) and agent.account_switch { agent, step_id, provider, from, to,
// reason, until }. Fields only a run with Accounts v2 on has (engine/run/accounts.js, sessions.js): workflow.started
// `accounts_v2`, the snapshot's `account_id` and `choice_reason`, the switch's `from_id`, `to_id` and `choice_reason`,
// the wait's `exclusive_use`, `limited_until` and `next_attempt`.
// Seam: a run built from the workspace's Settings (runOptionsFromSettings) on the mock provider, which plays the usage
// limit of the first account (`<provider>@<account>`). One run per case, both started in `before`.
require('../../domains/run').useRunComposition();
const { after, before, describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readSettings, writeSettings } = require('../../domains/workspace/settings');
const { setupWorkspace } = require('../../domains/workspace/workspace');
const { runOptionsFromSettings } = require('../../engine/run-settings');
const { WorkflowRun } = require('../../engine/workflow');

process.env.CRAFTORIO_SIMULATION_ONLY = '1';
process.env.CRAFTORIO_MOCK_DELAY_SCALE = '0.02';

const FLAGS = ['accountsV2', 'accountsAlternating', 'accountsSmart'];
const V2_ONLY = ['accounts_v2', 'account_id', 'choice_reason', 'from_id', 'to_id', 'exclusive_use', 'limited_until', 'next_attempt'];
const SWITCH_FIELDS = ['agent', 'from', 'provider', 'reason', 'step_id', 'to', 'until'];

const WORKFLOW = `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: flags-off-930 }
providers:
  claude: { type: claude-code, command: node, args: [] }
agents:
  a: { provider: claude, model: claude-haiku-5-5, session: ephemeral }
steps:
  - { id: work, agent: a, prompt: "do the work" }
`;

// Every key of the value, at any depth
function keysOf(value, into = new Set()) {
  if (Array.isArray(value)) for (const v of value) keysOf(v, into);
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) { into.add(k); keysOf(v, into); }
  }
  return into;
}

// A workspace whose Settings have today's two Claude accounts and the flags as `flags` says (absent: not in the file),
// and one simulated run on it, to its end
async function runWith(flags) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flags-off-930-'));
  const ws = setupWorkspace(path.join(root, 'ws'), { persist: false });
  const dir = (name) => path.join(root, 'profiles', name);
  for (const name of ['a', 'b']) fs.mkdirSync(dir(name), { recursive: true });
  writeSettings(ws, {
    timeZone: 'UTC', memoryGuard: { enabled: false, limitPercent: 25, floorPercent: 0 },
    providers: { claude: { accounts: [{ name: 'Claude A', dir: dir('a'), enabled: true }, { name: 'Claude B', dir: dir('b'), enabled: true }] } },
    ...(flags === 'off' ? Object.fromEntries(FLAGS.map((f) => [f, false])) : {}),
  });
  if (flags === 'absent') {
    const saved = JSON.parse(fs.readFileSync(ws.settings, 'utf8'));
    for (const f of FLAGS) delete saved[f];
    fs.writeFileSync(ws.settings, JSON.stringify(saved, null, 2));
  }
  const onDisk = JSON.parse(fs.readFileSync(ws.settings, 'utf8'));
  const savedFlags = Object.fromEntries(FLAGS.filter((f) => f in onDisk).map((f) => [f, onDisk[f]]));
  const file = path.join(root, 'wf.yaml');
  fs.writeFileSync(file, WORKFLOW);
  const options = runOptionsFromSettings({ settings: readSettings(ws), ws, mock: true });
  const run = new WorkflowRun({ file, inputs: {}, mock: true, runsDir: ws.runs, skillsDirs: [], ...options, mockSequences: { usage_limits: ['claude@Claude A'] } });
  /** @type {any[]} */
  const events = [];
  run.on('event', (ev) => events.push(structuredClone(ev)));
  await run.start();
  return {
    root, ws, events, savedFlags,
    of: (type) => events.filter((e) => e.type === type),
    accountsFolder: fs.existsSync(path.join(ws.root, 'accounts')),
    remove: () => fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }),
  };
}

for (const flags of ['off', 'absent']) {
  describe(`#930 a simulated run with the three flags ${flags}`, () => {
    /** @type {any} */
    let r;
    before(async () => { r = await runWith(flags); });
    after(() => r?.remove());

    test(`#930 (flags ${flags}) settings.json has the flags as the case says`, () => {
      assert.deepEqual(r.savedFlags, flags === 'off' ? { accountsV2: false, accountsAlternating: false, accountsSmart: false } : {});
    });

    test(`#930 (flags ${flags}) the run ends with success on today's accounts, after today's switch`, () => {
      const finished = r.of('workflow.finished')[0];
      assert.equal(finished?.status, 'success', finished?.error);
      assert.deepEqual(r.of('session.message_received').map((e) => e.session?.account ?? null), ['Claude B']);
      assert.deepEqual(r.of('agent.account_switch').map((e) => [e.from, e.to]), [['Claude A', 'Claude B']]);
    });

    test(`#930 (flags ${flags}) no accounts folder is created in the workspace`, () => {
      assert.equal(r.accountsFolder, false);
    });

    test(`#930 (flags ${flags}) workflow.started does not record accounts_v2`, () => {
      const [started] = r.of('workflow.started');
      assert.equal(started !== undefined, true, 'the run started');
      assert.equal('accounts_v2' in started, false);
    });

    test(`#930 (flags ${flags}) no event carries a field only Accounts v2 has`, () => {
      const found = [...keysOf(r.events)].filter((k) => V2_ONLY.includes(k));
      assert.deepEqual(found, []);
    });

    test(`#930 (flags ${flags}) the account switch has exactly today's fields`, () => {
      // the fields every event has (type, time, ...) are the envelope, not the switch's own
      const envelope = r.events.map((e) => new Set(Object.keys(e))).reduce((a, b) => new Set([...a].filter((k) => b.has(k))));
      const own = r.of('agent.account_switch').map((e) => Object.keys(e).filter((k) => !envelope.has(k)).sort());
      assert.deepEqual(own, [SWITCH_FIELDS]);
    });
  });
}
