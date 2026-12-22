// #651: which accounts are out, and until when, is kept in the workspace (WorkflowRun `accountsOutFile`,
// <workspace>/accounts-out.json, run/accounts.js): a run started after a restart (or another run) begins on the
// next account instead of trying the one already out. A simulation's limits never mark a real account out.
require('../../domains/run').useRunComposition();
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.CRAFTORIO_MOCK_DELAY_SCALE = '0.02';

const ONE_STEP = `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: fixture-accounts-651 }
providers:
  claude:
    type: claude-code
    command: claude
    args: ["-p", "--output-format", "stream-json", "--verbose", "--model", "{{ model }}"]
    resume_args: ["--resume", "{{ session_id }}"]
agents:
  writer: { provider: claude, model: claude-opus-5-5, session: ephemeral }
steps:
  - id: write
    agent: writer
    prompt: "Write the document."
`;

function tmpDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function setup(t) {
  const root = tmpDir(t, 'accounts-651-');
  const a = path.join(root, 'claude-a');
  const b = path.join(root, 'claude-b');
  fs.mkdirSync(a);
  fs.mkdirSync(b);
  const file = path.join(root, 'wf.yaml');
  fs.writeFileSync(file, ONE_STEP);
  return {
    root, file, outFile: path.join(root, 'accounts-out.json'),
    accounts: { claude: [{ name: 'Claude A', dir: a, enabled: true }, { name: 'Claude B', dir: b, enabled: true }] },
  };
}

async function runOnce(ws, options = {}) {
  const { WorkflowRun } = require('../../engine/workflow');
  const run = new WorkflowRun({ file: ws.file, inputs: {}, mock: true, runsDir: path.join(ws.root, 'runs'), skillsDirs: [], accounts: ws.accounts, accountsOutFile: ws.outFile, ...options });
  const events = [];
  run.on('event', (ev) => events.push(ev));
  await run.start();
  return events;
}

const opened = (events) => events.filter((e) => e.type === 'session.opened' && e.session?.agent === 'writer').map((e) => e.session.account);
const switches = (events) => events.filter((e) => e.type === 'agent.account_switch');

test('an account out stays out for the run that starts after a restart: it begins on the next one', async (t) => {
  const ws = setup(t);
  const first = await runOnce(ws, { mockSequences: { usage_limits: ['claude@Claude A'] } });
  assert.deepEqual(opened(first), ['Claude A', 'Claude B']);
  assert.equal(switches(first).length, 1);
  const kept = JSON.parse(fs.readFileSync(ws.outFile, 'utf8'));
  assert.ok(Date.parse(kept['simulation:claude|Claude A']) > Date.now(), 'kept with the time it is back');

  // a new run (the next start of the engine): no limit is hit, Claude A is not tried
  const second = await runOnce(ws);
  assert.deepEqual(opened(second), ['Claude B']);
  assert.equal(switches(second).length, 0);
  assert.equal(second.find((e) => e.type === 'workflow.finished')?.status, 'success');
});

test('an account back since, or one a simulation marked, is not out for a real choice', async (t) => {
  const ws = setup(t);
  fs.writeFileSync(ws.outFile, JSON.stringify({ 'simulation:claude|Claude A': new Date(Date.now() - 1000).toISOString(), 'claude|Claude B': new Date(Date.now() + 3600e3).toISOString() }));
  const events = await runOnce(ws);
  assert.deepEqual(opened(events), ['Claude A'], 'the simulation\'s entry is back already; the real one is not read by a simulation');
});
