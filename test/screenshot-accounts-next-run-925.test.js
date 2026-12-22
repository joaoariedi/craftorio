// #925 acceptance (written before the code): the simulated workspaces of the next run's card in Settings › Agents and
// accounts › Distribution (scripts/screenshot/views/settings.js). Modes of their own, since accounts-v2-distribution stays on
// Priority with no card (#924). The contract this file pins (the names are assumptions; the developer implements them): each
// mode is offered, has accounts and no exclusive use, and has the strategy below in force. The forecasts themselves are only
// in the answers (scripts/screenshot/channels.js). Plain Node, read through the engine's own rules.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const settings = require('../scripts/screenshot/views/settings');
const { readConfig } = require('@craftorio/engine/domains/accounts/store');
const workspace = require('@craftorio/engine/domains/workspace/workspace');

// the strategy in force, which needs its flag; null: any
for (const [mode, strategy] of /** @type {[string, string | null][]} */ ([
  ['accounts-v2-next-priority', 'priority'],
  ['accounts-v2-next-alternating', 'alternating'],
  ['accounts-v2-next-smart', 'smart'],
  ['accounts-v2-next-missing', 'smart'],
  ['accounts-v2-next-wait', null],
  ['accounts-v2-next-failed', null],
])) {
  test(`#925 --mode ${mode} is offered, with accounts${strategy ? ` and ${strategy} in force` : ''}`, async (t) => {
    assert.equal(settings.modes.includes(mode), true, 'the mode is listed');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'accounts-next-925-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const ws = workspace.setupWorkspace(dir, { persist: false });
    await settings.seed({ args: { mode }, ws, workspace, project: { id: 'demo-app' } });
    const config = readConfig(ws);
    assert.deepEqual([config.accounts.length > 0, config.exclusiveUse ?? null], [true, null]);
    if (strategy) assert.equal(config.strategyInForce, strategy);
  });
}
