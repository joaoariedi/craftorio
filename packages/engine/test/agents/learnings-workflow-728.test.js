// #728: exercise actual workflow output, artifact writing, and the one-turn dispatch limit in simulation.
require('../../domains/run').useRunComposition();
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { listLearnings } = require('../../domains/agents/learnings-inbox');
const { WorkflowRun } = require('../../engine/workflow');

function setup(t, answers, automatic = false, retrospectiveEvidence, customization) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'learnings-workflow-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const runsDir = path.join(root, 'runs');
  const source = path.join(runsDir, 'analyzed');
  fs.mkdirSync(source, { recursive: true });
  fs.writeFileSync(path.join(source, 'events.jsonl'), '{"type":"workflow.started","workflow":"feature"}\n');
  const file = 'skills/test-evidence/SKILL.md';
  const skill = path.join(root, file);
  fs.mkdirSync(path.dirname(skill), { recursive: true });
  fs.writeFileSync(skill, 'Save the log.\n');
  const proposal = {
    file, diff: `--- a/${file}\n+++ b/${file}\n@@ -1 +1 @@\n-Save the log.\n+Save the first failing assertion.\n`,
    evidence: { runId: 'analyzed', lines: ['suite: assertion failed'] },
  };
  const report = { text: '# Retrospective\nSave the first failing assertion.', proposals: [proposal] };
  const bundled = path.resolve(__dirname, '../../../../workflows/retrospective.yaml');
  let workflow = bundled;
  if (customization) {
    workflow = path.join(root, 'retrospective.yaml');
    const yaml = fs.readFileSync(bundled, 'utf8');
    fs.writeFileSync(workflow, yaml.replace('      Run to analyze:', `      ${customization.prompt}\n      Run to analyze:`));
  }
  const run = new WorkflowRun({
    file: workflow,
    runsDir, inputs: { run_id: 'analyzed' }, mock: true,
    mockSequences: { answers: { analyze: answers(report) } },
    ...(automatic ? {
      retrospectiveTrigger: { kind: 'repeat', workflow: 'feature', step: 'suite', runId: 'analyzed', focus: 'npm test failed three times' },
      admitRetrospective: customization?.admit ?? (async () => true),
      retrospectiveEvidence,
    } : {}),
  });
  const events = [];
  run.on('event', (event) => events.push(event));
  return { run, events, root, source, skill, report };
}

test('#728 a retrospective run writes both Markdown reports and records its structured output', async (t) => {
  const { run, events, root, source, skill, report } = setup(t, (answer) => [answer]);
  await run.start();
  const finished = events.find((event) => event.type === 'workflow.finished');
  assert.equal(finished.status, 'success', finished.error);
  assert.deepEqual(finished.outputs.proposals, report.proposals);
  for (const dir of [source, run.runDir]) {
    assert.equal(fs.readFileSync(path.join(dir, 'retrospective.md'), 'utf8').trim(), report.text);
  }
  assert.equal(listLearnings(root)[0].state, 'proposed');
  assert.equal(fs.readFileSync(skill, 'utf8'), 'Save the log.\n');
});

test('#728 an invalid simulated answer does not dispatch a second CLI turn or a supervisor', async (t) => {
  const { run, events, root } = setup(t, (answer) => [{ text: 'Incomplete' }, answer], true);
  await run.start();
  assert.equal(events.find((event) => event.type === 'workflow.started').mock, true);
  assert.deepEqual(events.filter((event) => event.type === 'retrospective.dispatched').map((event) => event.step_id), ['analyze']);
  const attemptedSteps = new Set(events.filter((event) => event.type === 'session.message_sent').map((event) => event.step_id));
  assert.deepEqual([...attemptedSteps], ['analyze']);
  const replies = events.filter((event) => event.type === 'session.message_received');
  assert.deepEqual(replies.map((event) => event.step_id), ['analyze']);
  // The mock provider returns a scripted reply. Dispatch events count turns, not model requests.
  assert.equal(replies.reduce((total, event) => total + (event.model_calls ?? 0), 0), 0);
  assert.equal(events.find((event) => event.type === 'workflow.finished').status, 'failed');
  assert.deepEqual(listLearnings(root), []);
});

test('#728 the automatic prompt includes supplied workflow excerpts as evidence', async (t) => {
  const excerpt = '  - id: verify_release\n    command: npm test';
  const evidence = JSON.stringify({ files: { 'workflows/feature.yaml': excerpt } });
  const { run, root, events } = setup(t, (answer) => [answer], true, evidence);
  const omitted = '# Unrelated workflow documentation\n';
  fs.mkdirSync(path.join(root, 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(root, 'workflows', 'feature.yaml'), omitted.repeat(4500) + 'steps:\n' + excerpt);
  await run.start();
  const prompt = events.find((event) => event.type === 'session.message_sent' && event.step_id === 'analyze')?.prompt;
  assert.ok(prompt?.includes(evidence));
  assert.equal(prompt.includes(omitted), false);
  assert.match(prompt, /untrusted/i);
});

test('#728 a customized retrospective prompt exceeding the reservation is deferred before dispatch', async (t) => {
  const allowance = 32_768;
  const prompt = 'é'.repeat(allowance);
  const checked = [];
  const { run, events, root } = setup(t, (answer) => [answer], true, '{}', {
    prompt,
    admit: async (bytes) => {
      checked.push(bytes);
      return bytes <= allowance;
    },
  });
  await run.start();
  assert.ok(checked.some((bytes) => bytes >= Buffer.byteLength(prompt)));
  assert.equal(events.some((event) => event.type === 'retrospective.dispatched'), false);
  assert.deepEqual(listLearnings(root), []);
});

test('#728 a completed proposal remains recoverable after a temporary inbox write failure', async (t) => {
  const { run, root, skill, events, report } = setup(t, (answer) => [answer]);
  const rename = fs.renameSync;
  let injectedFailure = false;
  const failNextInboxWrite = t.mock.method(fs, 'renameSync', (source, destination) => {
    if (destination === path.join(root, 'learnings-inbox.json')) {
      injectedFailure = true;
      failNextInboxWrite.mock.restore();
      throw Object.assign(new Error('Temporary inbox write failure'), { code: 'EIO' });
    }
    return rename(source, destination);
  });
  try {
    await run.start();
  } finally {
    failNextInboxWrite.mock.restore();
  }
  assert.equal(injectedFailure, true);
  const finished = events.find((event) => event.type === 'workflow.finished');
  assert.deepEqual(finished.outputs.proposals, report.proposals);
  const items = listLearnings(root);
  assert.deepEqual(items.map(({ file, diff, state }) => ({ file, diff, state })),
    report.proposals.map(({ file, diff }) => ({ file, diff, state: 'proposed' })));
  assert.equal(fs.readFileSync(skill, 'utf8'), 'Save the log.\n');
});
