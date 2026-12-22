// One of two processes running a simulated run at the same time (test/accounts/journey.test.js, #930):
// node accounts-journey-run.js <workspace folder>. It prints "ready", then on the first line of stdin starts a simulated
// run of one step where two agents call at once, and prints one JSON line when it ends:
// { runId, status, error, accounts: [the account id of each answered call] }. Then it exits.
// An optional third argument, an instant in ms: the process's clock starts there and runs at real speed (the test
// prepares the workspace at the same instant, so a UTC midnight between them cannot renew a daily limit).
if (process.argv[3]) {
  const base = Number(process.argv[3]);
  const t0 = performance.now();
  const now = () => base + Math.floor(performance.now() - t0);
  const RealDate = Date;
  class FixedDate extends RealDate {
    constructor(/** @type {any[]} */ ...args) {
      if (args.length === 0) super(now());
      else super(.../** @type {[any]} */ (args));
    }

    static now() { return now(); }
  }
  global.Date = /** @type {any} */ (FixedDate);
}
const fs = require('fs');
const path = require('path');
const readline = require('readline');
require('../../domains/run').useRunComposition();
const { layout } = require('../../domains/workspace/workspace');
const { readSettings } = require('../../domains/workspace/settings');
const { runOptionsFromSettings } = require('../../engine/run-settings');
const { WorkflowRun } = require('../../engine/workflow');

process.env.CRAFTORIO_SIMULATION_ONLY = '1';
process.env.CRAFTORIO_MOCK_DELAY_SCALE = '0.02';

const ws = layout(process.argv[2]);
const file = path.join(ws.root, `journey-${process.pid}.yaml`);
fs.writeFileSync(file, `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: fixture-accounts-journey-930 }
agents:
  a: { provider: claude, model: claude-haiku-5-5, session: ephemeral }
  b: { provider: claude, model: claude-sonnet-5-5, session: ephemeral }
steps:
  - { id: both, agents: [a, b], prompt: "go" }
`);

const lines = readline.createInterface({ input: process.stdin });
lines.once('line', async () => {
  const options = runOptionsFromSettings({ settings: readSettings(ws), ws, mock: true });
  const run = new WorkflowRun({ file, inputs: {}, mock: true, runsDir: ws.runs, skillsDirs: [], ...options });
  /** @type {(string | null)[]} */
  const accounts = [];
  let finished = null;
  run.on('event', (ev) => {
    if (ev.type === 'session.message_received') accounts.push(ev.session?.account_id ?? null);
    if (ev.type === 'workflow.finished') finished = ev;
  });
  try {
    await run.start();
  } catch (e) {
    finished = { status: 'crashed', error: e.message };
  }
  console.log(JSON.stringify({ runId: run.runId, status: finished?.status ?? null, error: finished?.error ?? null, accounts }));
  lines.close();
  process.exit(0);
});
console.log('ready');
