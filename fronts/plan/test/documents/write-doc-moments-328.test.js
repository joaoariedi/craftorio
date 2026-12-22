// #328 (closes #320) the moments the Documents editor shows while a write-doc run works are read from the run's
// events, and each one is identifiable from what workflows/write-doc.yaml declares (no run here: the workflow is only
// loaded). The moment ids and the step → moment map are fronts/plan/views/docs/docs-run.js's (NEW, see
// docs-run-328.test.js for its whole contract):
//   STEP_MOMENTS = { scope, evidence, compete, draft: 'first-draft', review: 'reviewing', file_issues: 'filing-issues' }
//   (their step.started / step.finished events); 'applying' is a writer turn (session.message_sent /
//   session.message_received with step_id 'edit') of the human_edit step `edit`; 'merging' follows the accept of the
//   human_approval step `approval` (or an approved `merge_blocked`), whose transition carries `merge: local` (the
//   engine's action.executed 'merge: local' ends it).
// This test pins that coupling: a step renamed or a moment's step removed in write-doc.yaml breaks it here.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { loadWorkflow } = require('@craftorio/engine/engine/workflow');
const { root } = require('@craftorio/engine/test/engine-helpers');

const workflow = () => loadWorkflow(path.join(root, 'workflows', 'write-doc.yaml'));
const loadRun = () => require(path.join(__dirname, '..', '..', 'views', 'docs', 'docs-run.js'));
const MOMENTS = ['reading', 'first-draft', 'applying', 'reviewing', 'merging', 'filing-issues']; // #566: the new 'reading' moment

test('#328 every step docs-run.js maps to a moment is an agent step of write-doc.yaml', () => {
  const { STEP_MOMENTS } = loadRun();
  const steps = new Map(workflow().steps.map((s) => [s.id, s]));
  const map = Object.entries(STEP_MOMENTS || {});
  assert.equal(map.length > 0, true, 'no STEP_MOMENTS');
  assert.deepEqual(map.filter(([id]) => !steps.has(id)).map(([id]) => id), [], 'steps write-doc.yaml does not declare');
  assert.deepEqual(map.filter(([, m]) => !MOMENTS.includes(m)).map(([id, m]) => `${id}:${m}`), [], 'unknown moment ids');
  const gates = map.filter(([id]) => /^human_/.test(String(steps.get(id)?.type || ''))).map(([id]) => id);
  assert.deepEqual(gates, [], 'a gate waits for the person: it is no moment of the run');
});

test('#328 the draft group\'s steps are the first draft, the review the reviewer reading, file_issues the issues', () => {
  const { STEP_MOMENTS } = loadRun();
  const wf = workflow();
  const draftGroup = (wf.groups || []).find((g) => g.name === 'Draft');
  assert.ok(draftGroup, 'write-doc.yaml has no Draft group');
  // #566: scope and evidence are the 'reading' moment, the other draft steps the first draft
  assert.deepEqual(draftGroup.steps.map((id) => STEP_MOMENTS[id]), draftGroup.steps.map((id) => (['scope', 'evidence'].includes(id) ? 'reading' : 'first-draft')));
  const byAgent = (agent) => wf.steps.filter((s) => s.agent === agent && (!s.type || s.type === 'agent')).map((s) => s.id);
  assert.ok(byAgent('reviewer').every((id) => STEP_MOMENTS[id] === 'reviewing'));
  assert.equal(STEP_MOMENTS.automatic_review, 'reviewing');
  assert.equal(STEP_MOMENTS.automatic_apply, 'reviewing');
  assert.deepEqual(byAgent('issue_filer').map((id) => STEP_MOMENTS[id]), ['filing-issues']);
});

test('#328 "applying" and "merging" come from the edit gate\'s writer turns and the accept\'s local merge', () => {
  const steps = new Map(workflow().steps.map((s) => [s.id, s]));
  const edit = steps.get('edit');
  assert.deepEqual([edit?.type, edit?.agent], ['human_edit', 'writer'], 'the requests are writer turns of the `edit` gate');
  const approval = steps.get('approval');
  assert.equal(approval?.type, 'human_approval');
  const accepts = (approval.transitions || []).filter((t) => /choice == 'accept'/.test(String(t.when)));
  assert.equal(accepts.length > 0, true, 'no accept transition');
  assert.deepEqual(accepts.map((t) => t.merge), accepts.map(() => 'local'), 'each accept merges locally (the merging moment)');
  const blocked = steps.get('merge_blocked');
  assert.equal(blocked?.type, 'human_approval', 'a blocked merge is a gate (no moment)');
});
