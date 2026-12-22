// #728: the workspace inbox receives completed retrospective output and changes files only on Apply.
// Public contract: recordProposals(workspaceRoot, { trigger, proposals }) and the skills channels
// skills:learnings(), skills:applyLearning({ id }), skills:dismissLearning({ id }).
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { makeService } = require('../service/helpers');

const target = 'skills/fixture-learning/SKILL.md';
const original = '# Lesson\n\nCollect evidence.\n';
const changed = '# Lesson\n\nCollect evidence before retrying.\n';
const patch = [
  `diff --git a/${target} b/${target}`,
  `--- a/${target}`,
  `+++ b/${target}`,
  '@@ -1,3 +1,3 @@',
  ' # Lesson',
  ' ',
  '-Collect evidence.',
  '+Collect evidence before retrying.',
  '',
].join('\n');
const trigger = {
  kind: 'repeat', workflow: 'feature.yaml', step: 'suite', runId: 'run-fixture',
  focus: 'The suite step failed npm test 3 times.',
};
const evidence = { runId: trigger.runId, lines: ['suite: npm test exited 1', 'suite: retry exhausted'] };

function setup(t) {
  const { service, api } = makeService(t);
  const ws = service.workspace();
  const workspace = ws.root;
  const file = path.join(workspace, target);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, original);
  const { recordProposals } = require('../../domains/agents/learnings-inbox');
  const record = (proposal = {}, source = trigger) => recordProposals(workspace, {
    trigger: source,
    proposals: [{ file: target, diff: patch, evidence, ...proposal }],
  });
  const list = () => api['skills:learnings']();
  const read = () => fs.readFileSync(file, 'utf8');
  return { api, file, list, read, record, workspace, ws };
}

test('#728 exposes an empty inbox when no retrospective proposed a learning', async (t) => {
  const { api } = makeService(t);
  assert.deepEqual(await api['skills:learnings'](), []);
});

for (const { resource, resized, competing } of [
  { resource: 'USD', resized: { estimatedCostUsd: 0.70 }, competing: { estimatedCostUsd: 0.40 } },
  { resource: 'tokens', resized: { estimatedTokens: 700 }, competing: { estimatedTokens: 400 } },
]) {
  test(`#728 dispatch re-admission reserves the revised ${resource} estimate for competing retrospectives`, async (t) => {
    const { workspace } = setup(t);
    const { releaseRetrospective, reserveRetrospective, retrospectiveFits } = require('../../domains/agents/learnings-inbox');
    const limits = {
      nightlyRemainingUsd: 1, monthlyRemainingUsd: 1, remainingTokens: 1000,
      estimatedCostUsd: 0.20, estimatedTokens: 200,
    };
    const other = { ...trigger, step: 'verify', runId: 'competing-run' };
    const started = [];
    const enqueue = (entry) => { started.push(entry.inputs.run_id); };
    assert.equal(await reserveRetrospective(workspace, trigger, limits, enqueue), true);
    assert.equal(retrospectiveFits(workspace, { ...limits, ...resized }, trigger), true);
    assert.equal(await reserveRetrospective(workspace, other, { ...limits, ...competing }, enqueue), false);
    assert.deepEqual(started, [trigger.runId]);
    releaseRetrospective(workspace, trigger);
    assert.equal(await reserveRetrospective(workspace, other, { ...limits, ...competing }, enqueue), true);
    assert.deepEqual(started, [trigger.runId, other.runId]);
  });
}

test('#728 a completed retrospective persists its evidence and diff without editing the skill', async (t) => {
  const { ws, list, read, record } = setup(t);
  await record();
  const [item] = await list();
  assert.equal(typeof item.id, 'string');
  assert.equal(item.state, 'proposed');
  assert.equal(item.file, target);
  assert.equal(item.diff, patch);
  assert.deepEqual(item.evidence, evidence);
  assert.equal(item.trigger.kind, 'repeat');
  assert.equal(item.trigger.step, 'suite');
  assert.equal(read(), original);

  // A new service over the same directory sees the item. The first instance may still be alive.
  const { createService } = require('../../service');
  const reopened = createService({ host: { isPackaged: false } });
  reopened.setWorkspace(ws);
  try {
    const [persisted] = await reopened.api['skills:learnings']();
    assert.equal(persisted.id, item.id);
    assert.equal(persisted.state, 'proposed');
  } finally {
    reopened.shutdown();
  }
});

test('#728 the same file and diff appear only once even after the item is dismissed', async (t) => {
  const { api, list, record } = setup(t);
  await record();
  const [item] = await list();
  await record({}, { ...trigger, runId: 'other-run' });
  assert.equal((await list()).length, 1);
  await api['skills:dismissLearning']({ id: item.id });
  await record({}, { ...trigger, runId: 'third-run' });
  const items = await list();
  assert.equal(items.length, 1);
  assert.equal(items[0].state, 'dismissed');
});

test('#728 only the owner Apply action writes the diff and records who and when', async (t) => {
  const { api, list, read, record } = setup(t);
  await record();
  const [item] = await list();
  assert.equal(read(), original);
  const before = Date.now();
  await api['skills:applyLearning']({ id: item.id });
  assert.equal(read(), changed);
  const [applied] = await list();
  assert.equal(applied.state, 'applied');
  assert.match(applied.appliedBy, /\S/);
  assert.ok(Date.parse(applied.appliedAt) >= before);
});

test('#728 a stale second hunk rejects the whole diff and leaves the first hunk unwritten', async (t) => {
  const { api, file, list, read, record } = setup(t);
  const filler = Array.from({ length: 10 }, (_, i) => `Paragraph ${i + 1}.\n`).join('');
  fs.writeFileSync(file, original + filler + 'Second lesson.\n');
  const editedByOwner = original + filler + 'Owner revised this paragraph.\n';
  await record({ diff: patch + '@@ -14 +14 @@\n-Second lesson.\n+Second lesson with evidence.\n' });
  fs.writeFileSync(file, editedByOwner);
  const [item] = await list();
  await assert.rejects(async () => api['skills:applyLearning']({ id: item.id }), /stale|no longer applies/i);
  assert.equal(read(), editedByOwner);
  assert.equal((await list())[0].state, 'proposed');
});

test('#728 dismissing a learning leaves the file untouched and closes the item', async (t) => {
  const { api, list, read, record } = setup(t);
  await record();
  const [item] = await list();
  await api['skills:dismissLearning']({ id: item.id });
  assert.equal((await list())[0].state, 'dismissed');
  assert.equal(read(), original);
  await assert.rejects(async () => api['skills:applyLearning']({ id: item.id }));
  assert.equal(read(), original);
});

test('#728 Oracle request_agent cannot apply a learning or leave a request that will apply it', async (t) => {
  const { api, list, read, record } = setup(t);
  await record();
  const [item] = await list();
  const result = await api['oracle:requestAgent']({
    to: 'supervisor', kind: 'learning.apply', params: { id: item.id }, reason: 'apply this now', mock: true,
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /owner|human|click/i);
  assert.equal(read(), original);
  assert.equal((await list())[0].state, 'proposed');
});

test('#728 removing a mandatory test step is flagged for the owner reviewing its diff', async (t) => {
  const { list, record, workspace } = setup(t);
  const workflow = 'workflows/mandatory-checks.yaml';
  const suite = 'steps:\n  - id: e2e\n    type: e2e\n';
  fs.writeFileSync(path.join(workspace, workflow), suite);
  await record({
    file: workflow,
    diff: [
      `--- a/${workflow}`, `+++ b/${workflow}`,
      '@@ -1,3 +1 @@', '-steps:', '-  - id: e2e', '-    type: e2e', '+steps: []', '',
    ].join('\n'),
  });
  const [item] = await list();
  assert.equal(item.state, 'proposed');
  assert.equal(item.weakensChecks, true);
  assert.equal(fs.readFileSync(path.join(workspace, workflow), 'utf8'), suite);
});

test('#728 removing a check supplied by a workflow fragment is flagged', async (t) => {
  const { list, record, workspace } = setup(t);
  const workflow = 'workflows/fragment-check.yaml';
  const before = 'steps:\n  - id: rule_check\n    fragment: check-pipeline\n';
  fs.writeFileSync(path.join(workspace, workflow), before);
  await record({
    file: workflow,
    diff: `--- a/${workflow}\n+++ b/${workflow}\n@@ -1,3 +1 @@\n-steps:\n-  - id: rule_check\n-    fragment: check-pipeline\n+steps: []\n`,
  });
  assert.equal((await list())[0].weakensChecks, true);
});

test('#728 shortening a skill instruction for mandatory suites is flagged', async (t) => {
  const { file, list, record } = setup(t);
  fs.writeFileSync(file, 'Always run the full unit and E2E suites before merge.\n');
  await record({
    diff: `--- a/${target}\n+++ b/${target}\n@@ -1 +1 @@\n-Always run the full unit and E2E suites before merge.\n+Run the focused unit tests before merge.\n`,
  });
  assert.equal((await list())[0].weakensChecks, true);
});

test('#728 removing an actionlint instruction is flagged and leaves the skill unchanged', async (t) => {
  const { api, file, list, read, record } = setup(t);
  const before = '# Checks\nRun actionlint on changed workflow files.\n';
  fs.writeFileSync(file, before);
  await record({
    diff: `--- a/${target}\n+++ b/${target}\n@@ -1,2 +1 @@\n # Checks\n-Run actionlint on changed workflow files.\n`,
  });
  const [item] = await list();
  assert.equal(item.weakensChecks, true);
  await assert.rejects(async () => api['skills:applyLearning']({ id: item.id }), /mandatory checks/i);
  assert.equal(read(), before);
});

for (const [command, replacement] of [
  ['Run cargo audit before merge.', '# Checks'],
  ['Run pytest before merge.', 'Run pytest -k smoke before merge.'],
]) {
  test(`#728 weakening the check "${command}" requires normal review`, async (t) => {
    const { api, file, list, read, record } = setup(t);
    fs.writeFileSync(file, `${command}\n`);
    await record({
      diff: `--- a/${target}\n+++ b/${target}\n@@ -1 +1 @@\n-${command}\n+${replacement}\n`,
    });
    const [item] = await list();
    assert.equal(item.weakensChecks, true);
    await assert.rejects(async () => api['skills:applyLearning']({ id: item.id }), /mandatory checks/i);
    assert.equal(read(), `${command}\n`);
  });
}

test('#728 a proposal remains reviewable when its target was removed before registration', async (t) => {
  const { api, file, list, record } = setup(t);
  fs.unlinkSync(file);
  await record();
  const [item] = await list();
  assert.equal(item?.state, 'proposed');
  await assert.rejects(async () => api['skills:applyLearning']({ id: item.id }), /stale|no longer applies/i);
  assert.equal(fs.existsSync(file), false);
});

test('#728 overlapping submissions retain distinct proposals and deduplicate a repeated diff', async (t) => {
  const { list, workspace } = setup(t);
  const alternate = patch.replace('+Collect evidence before retrying.', '+Collect evidence before merging.');
  const gate = new Int32Array(new SharedArrayBuffer(4));
  const modulePath = require.resolve('../../domains/agents/learnings-inbox');
  const workers = [[patch], [patch, alternate]].map((diffs, index) => new Worker(`
    const { parentPort, workerData } = require('node:worker_threads');
    const { gate, modulePath, workspace, batch } = workerData;
    const { recordProposals } = require(modulePath);
    parentPort.postMessage('ready');
    if (Atomics.wait(gate, 0, 0, 5000) === 'timed-out') throw new Error('Start gate timed out');
    Promise.resolve(recordProposals(workspace, batch)).catch((error) => { throw error; });
  `, {
    eval: true,
    workerData: {
      gate, modulePath, workspace,
      batch: {
        trigger: { ...trigger, runId: `concurrent-${index}` },
        proposals: diffs.map((diff) => ({ file: target, diff, evidence })),
      },
    },
  }));
  try {
    const exits = Promise.all(workers.map(async (worker) => {
      const [code] = await once(worker, 'exit');
      assert.equal(code, 0);
    }));
    await Promise.race([
      exits,
      Promise.all(workers.map((worker) => once(worker, 'message'))).then(() => {
        Atomics.store(gate, 0, 1);
        Atomics.notify(gate, 0);
        return exits;
      }),
    ]);
  } finally {
    await Promise.all(workers.map((worker) => worker.terminate()));
  }
  assert.deepEqual((await list()).map((item) => item.diff).sort(), [patch, alternate].sort());
});
