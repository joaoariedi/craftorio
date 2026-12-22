// #1103 (internal, review 4): the gate's CI source. A ci_runs read is audited with the project and the ref it
// read, and the pack's ci item names where the gate's CI came from (the run's project, the branch read), so an
// escalation's CI fact counts only from that same source (oracle-gate-turn.js verifiedResolutions).
const test = require('node:test');
const assert = require('node:assert/strict');
const { callTool, gateTools } = require('../../domains/oracle/oracle-tools');
const { collectGateEvidence } = require('../../domains/oracle/oracle-gate-evidence');
const { gateRun, RUN_ID } = require('../fixtures/oracle-gate-714');

test('#1103 a ci_runs read is audited with its project and ref', async (t) => {
  const { runDir } = gateRun(t);
  const audits = [];
  const ctx = { runFolder: (runId) => (runId === RUN_ID ? runDir : null), execCli: async () => '[]' };
  const tools = gateTools(ctx, { runId: RUN_ID, projectId: 'router-project', linkedProjects: ['sister'], audit: (r) => audits.push(r) });
  await callTool(tools, 'ci_runs', { ref: 'feature-1103' });
  await callTool(tools, 'ci_runs', { projectId: 'sister', ref: 'feature-1103' });
  assert.deepEqual(audits.map((r) => [r.projectId, r.ref]), [['router-project', 'feature-1103'], ['sister', 'feature-1103']]);
});

test('#1103 the pack\'s ci item names its source: the run\'s project and the branch read', async (t) => {
  const { runDir, events } = gateRun(t);
  const project = events.find((e) => e.type === 'workflow.started')?.project_id || null;
  const pack = await collectGateEvidence({ runDir, events, ci: [], ciRef: 'feature-1103' });
  assert.deepEqual(pack.items.find((i) => i.kind === 'ci').source, { projectId: project, ref: 'feature-1103' });
  const unread = await collectGateEvidence({ runDir, events, ci: null });
  assert.deepEqual(unread.items.find((i) => i.kind === 'ci').source, { projectId: project, ref: null }, 'no ref read: no CI read can settle it');
});
