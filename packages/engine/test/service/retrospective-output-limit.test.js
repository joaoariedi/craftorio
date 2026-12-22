// #785: an automatic retrospective whose first answer is cut by the model's output limit
// (Claude Code: "API Error: Claude's response exceeded the 8192 output token maximum") is retried
// once with a shorter answer, outside its one model turn, and its proposal still reaches the
// learnings inbox (#728). Seam: the mock provider's runTurn, its first call failing as the CLI does.
require('../../domains/run').useRunComposition();
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const providers = require('../../engine/providers');
const { listLearnings } = require('../../domains/agents/learnings-inbox');
const { WorkflowRun } = require('../../engine/workflow');

const OUTPUT_LIMIT = "Claude returned an error: success API Error: Claude's response exceeded the 8192 output token maximum. "
  + 'To configure this behavior, set the CLAUDE_CODE_MAX_OUTPUT_TOKENS environment variable.';

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'retro-output-limit-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const runsDir = path.join(root, 'runs');
  fs.mkdirSync(path.join(runsDir, 'analyzed'), { recursive: true });
  fs.writeFileSync(path.join(runsDir, 'analyzed', 'events.jsonl'), '{"type":"workflow.started","workflow":"feature"}\n');
  const file = 'workflows/feature.yaml';
  fs.mkdirSync(path.join(root, 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(root, file), 'Use cat to read files.\n');
  const proposal = {
    file,
    diff: `--- a/${file}\n+++ b/${file}\n@@ -1 +1 @@\n-Use cat to read files.\n+Read files with Read, one Bash command per call.\n`,
    evidence: { runId: 'analyzed', lines: ['acceptance_tests: 12 refused Bash calls'] },
  };
  const report = { text: '# Retrospective\nRead files with Read.', proposals: [proposal] };
  const run = new WorkflowRun({
    file: path.resolve(__dirname, '../../../../workflows/retrospective.yaml'),
    runsDir, inputs: { run_id: 'analyzed' }, mock: true,
    mockSequences: { answers: { analyze: [report] } },
    retrospectiveTrigger: { kind: 'repeat', workflow: 'feature', step: 'acceptance_tests', runId: 'analyzed', focus: 'refused Bash calls' },
    admitRetrospective: async () => true,
  });
  const events = [];
  run.on('event', (event) => events.push(event));
  return { run, events, root, proposal };
}

test('#785 a retro whose first answer hits the output limit ends with its proposal in the inbox', async (t) => {
  const { run, events, root, proposal } = setup(t);
  const runTurn = providers.runTurn;
  let cut = 0;
  t.mock.method(providers, 'runTurn', async (opts) => {
    if (opts.hint?.stepId === 'analyze' && !cut++) throw new Error(OUTPUT_LIMIT);
    return runTurn(opts);
  });
  await run.start();
  const finished = events.find((event) => event.type === 'workflow.finished');
  assert.equal(finished.status, 'success', finished.error);
  assert.equal(cut, 2, 'the cut answer is retried once');
  assert.deepEqual(listLearnings(root).map(({ file, diff }) => ({ file, diff })), [{ file: proposal.file, diff: proposal.diff }]);
  const retried = events.filter((event) => event.type === 'session.message_sent' && event.step_id === 'analyze');
  assert.equal(events.filter((event) => event.type === 'retrospective.dispatched').length, 1, 'one reserved turn');
  assert.ok(events.some((event) => event.kind === 'output_limit'), 'the cut is logged');
  assert.equal(retried.length, 1, 'the same turn, not a second one');
});

test('#785 a retro cut by the output limit twice files what it wrote as a partial analysis', async (t) => {
  const { run, events, root } = setup(t);
  const prompts = [];
  t.mock.method(providers, 'runTurn', async (opts) => {
    prompts.push(opts.prompt);
    opts.onItem({ kind: 'text', text: `## Analysis ${prompts.length}\nacceptance_tests read files with cat.` });
    throw new Error(OUTPUT_LIMIT);
  });
  await run.start();
  assert.equal(prompts.length, 2, 'retried once, then given up');
  assert.match(prompts[1], /shorter/i);
  const finished = events.find((event) => event.type === 'workflow.finished');
  assert.equal(finished.status, 'failed');
  assert.match(finished.error, /output token maximum/, 'the run ends with the cut, not a third attempt');
  assert.doesNotMatch(finished.error, /allow one model turn/);
  const items = listLearnings(root);
  assert.deepEqual(items.map(({ state, text, file }) => ({ state, text, file })),
    [{ state: 'partial', text: '## Analysis 2\nacceptance_tests read files with cat.', file: '' }]);
  assert.equal(items[0].evidence.runId, 'analyzed');
});

test('#785 a cut retro whose shorter answer fails for another reason files no partial analysis', async (t) => {
  const { run, events, root } = setup(t);
  let calls = 0;
  t.mock.method(providers, 'runTurn', async (opts) => {
    opts.onItem({ kind: 'text', text: '## Analysis\nacceptance_tests read files with cat.' });
    throw new Error(calls++ ? 'Claude returned an error: {"status": 400, "type": "invalid_request_error"}' : OUTPUT_LIMIT);
  });
  await run.start();
  assert.equal(calls, 2);
  const finished = events.find((event) => event.type === 'workflow.finished');
  assert.equal(finished.status, 'failed');
  assert.match(finished.error, /invalid_request_error/);
  assert.deepEqual(listLearnings(root).filter((item) => item.state === 'partial'), [], 'not cut twice: no partial note');
});
