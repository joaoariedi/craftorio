// One of two processes starting runs at the same time (test/accounts/run-choice.test.js, #908):
// node run-choice-writer.js <workspace folder>. It prints "ready", then for each line on stdin starts a simulated run
// that stays at its human gate, and prints one JSON line when it is there: { runId, accountId }, or { error } when the
// run ended instead. The runs stay open until the process is killed, as in a crash.
const fs = require('fs');
const path = require('path');
const readline = require('readline');
require('../../domains/run').useRunComposition();
const { layout } = require('../../domains/workspace/workspace');
const { readSettings } = require('../../domains/workspace/settings');
const { runOptionsFromSettings } = require('../../engine/run-settings');
const { WorkflowRun } = require('../../engine/workflow');

const ws = layout(process.argv[2]);
const file = path.join(ws.root, `writer-${process.pid}.yaml`);
fs.writeFileSync(file, `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: fixture-run-choice-writer-908 }
agents:
  a: { provider: claude, model: claude-opus-5-5, session: ephemeral }
steps:
  - { id: work, agent: a, prompt: "do the work" }
  - { id: review, type: human_approval, message: "Accept the work?" }
`);

const print = (answer) => console.log(JSON.stringify(answer));

readline.createInterface({ input: process.stdin }).on('line', () => {
  const options = runOptionsFromSettings({ settings: readSettings(ws), ws, mock: true });
  const run = new WorkflowRun({ file, inputs: {}, mock: true, runsDir: ws.runs, skillsDirs: [], ...options });
  let accountId = null;
  run.on('event', (ev) => {
    if (ev.type === 'session.message_received') accountId = ev.session?.account_id ?? null;
    if (ev.type === 'approval.requested') print({ runId: run.runId, accountId });
    if (ev.type === 'workflow.finished') print({ error: `the run ended: ${ev.status} ${ev.error || ''}` });
  });
  run.start();
});
console.log('ready');
