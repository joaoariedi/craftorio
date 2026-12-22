// #651: the declared outputs the SDLC post-flow reads render to the right values (feature, fix,
// write-doc), and a `type: object` input takes an output object as it is (chain-model convertValue).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { loadWorkflow } = require('../../engine/run/load');
const { render } = require('../../engine/run/templates');
const { convertValue } = require('@craftorio/shared/chain-model');

const WORKFLOWS = path.join(__dirname, '..', '..', '..', '..', 'workflows');
const value = (name, out, scope) => JSON.parse(render(loadWorkflow(path.join(WORKFLOWS, `${name}.yaml`)).outputs[out].value, scope).trim());
const text = (name, out, scope) => render(loadWorkflow(path.join(WORKFLOWS, `${name}.yaml`)).outputs[out].value, scope).trim();

// #702: suite and e2e carry { status, passed, failed } (the runners' counts) for the test.md row
test('#651 feature evidence: the suite, the E2E (with their counts), the screenshots and the axe findings of the run', () => {
  const steps = {
    suite: { output: { status: 'pass', passed: 120, failed: 0 } },
    e2e: { output: { status: 'pass', passed: 3, failed: 0, message: '3 scenarios passed' } },
    evidence: { output: { screenshots: [{ path: 'evidence/a.png', caption: 'A' }] } },
    developer_screenshots: { output: { taken: 1, axe_findings: [] } },
  };
  const ev = value('feature', 'evidence', { steps, run: {} });
  assert.deepEqual([ev.suite, ev.e2e, ev.screenshots, ev.axe], [
    { status: 'pass', passed: 120, failed: 0 },
    { status: 'pass', passed: 3, failed: 0, message: '3 scenarios passed' },
    [{ path: 'evidence/a.png', caption: 'A' }],
    [],
  ]);
});

test('#702 feature evidence: 0 screenshots carry the reason the screenshot step gave', () => {
  const steps = { developer_screenshots: { output: { taken: 0, reason: 'no UI change', axe_findings: [] } } };
  const ev = value('feature', 'evidence', { steps, run: {} });
  assert.deepEqual([ev.screenshots, ev.screenshots_reason], [[], 'no UI change']);
});

test('#651 feature evidence: a step that did not run is "not run" or empty', () => {
  const ev = value('feature', 'evidence', { steps: {}, run: {} });
  assert.deepEqual([ev.suite, ev.e2e.status, ev.screenshots, ev.axe], [{ status: 'not run' }, 'not run', [], []]);
});

test('#651 fix outputs: the merged commit, the PR and the suite of the run', () => {
  const scope = { steps: { suite: { output: { status: 'pass', passed: 40, failed: 0 } }, ci: { output: { pr_url: 'https://x/pr/1' } } }, run: { issues: [], local_merge: { commit: 'abc' } } };
  assert.equal(text('fix', 'merged_commit', scope), 'abc');
  assert.equal(text('fix', 'pr_url', scope), 'https://x/pr/1');
  const ev = value('fix', 'evidence', scope);
  // #619: a fix runs the E2E suite too; a run where it did not run says "not run" as feature does
  assert.deepEqual([ev.suite, ev.e2e?.status, ev.screenshots, ev.axe], [{ status: 'pass', passed: 40, failed: 0 }, 'not run', [], []]);
  assert.equal(typeof ev.screenshots_reason === 'string' && ev.screenshots_reason.length > 0, true, 'a fix names why it took no screenshots');
  assert.equal(text('fix', 'pr_url', { steps: {}, run: {} }), '');
});

test('#619 fix evidence: the E2E suite of the run, with its counts', () => {
  const scope = { steps: { suite: { output: { status: 'pass', passed: 40, failed: 0 } }, e2e: { output: { status: 'pass', passed: 12, failed: 0 } } }, run: { issues: [] } };
  const ev = value('fix', 'evidence', scope);
  assert.deepEqual([ev.e2e?.status, ev.e2e?.passed, ev.e2e?.failed], ['pass', 12, 0]);
});

test('#651 write-doc issues: the filed issues, or an empty list', () => {
  const filed = [{ action: 'created', number: 7, url: 'https://x/7', title: 'Step 1' }];
  assert.deepEqual(value('write-doc', 'issues', { steps: { file_issues: { output: { filed } } }, run: {} }), filed);
  assert.deepEqual(value('write-doc', 'issues', { steps: {}, run: {} }), []);
});

test('#651 convertValue: an object input takes an object as it is, a JSON text parsed, nothing else', () => {
  const def = { type: 'object' };
  assert.deepEqual(convertValue({ suite: 'pass' }, def), { suite: 'pass' });
  assert.deepEqual(convertValue('{"suite":"pass"}', def), { suite: 'pass' });
  assert.equal(convertValue('not json', def), undefined);
  assert.equal(convertValue([1, 2], def), undefined);
});

// ---- sdlc-record's record step, rendered from the chained run's inputs ---------------------------------
// #702: a machine step (type: record_docs, no prompt); the run, its commit, PR, issues and evidence
// go to record-docs-step.js as inputs (tested in test/record-docs-702.test.js)

test('#651 sdlc-record\'s record step renders the item and the branch named after the item and the run', () => {
  const wf = loadWorkflow(path.join(WORKFLOWS, 'sdlc-record.yaml'));
  const step = wf.steps.find((s) => s.id === 'record');
  const scope = { inputs: { item: 'write-doc', base_branch: 'main', run: 'r-0' }, run_id: 'r-1', steps: {} };
  assert.deepEqual([step.type, step.prompt, render(step.item, scope), render(step.branch, scope)],
    ['record_docs', undefined, 'write-doc', 'sdlc-record/write-doc-r-1']);
});

// ---- write-doc: the routes after the approval --------------------------------------------------------------

// the step the first transition whose condition holds goes to (a gate answered with `answer`)
const nextStep = (stepId, inputs, answer) => {
  const { evalExpr } = require('../../engine/workflow');
  const wf = loadWorkflow(path.join(WORKFLOWS, 'write-doc.yaml'));
  const step = wf.steps.find((s) => s.id === stepId);
  const scope = { inputs: { item: 'write-doc', ...inputs }, steps: {}, vars: {}, output: {}, ...answer };
  const tr = (step.transitions || []).find((x) => x.when === undefined || evalExpr(x.when, scope));
  return tr ? { goto: tr.goto, merge: tr.merge || null } : null;
};

// #746 (replaces #651's "goes on to file_issues"): signing the Plan only saves it; its issues are a separate step
// of the Documents screen (backlog:create-issue), never the run's
test('#746 write-doc: accepting a plan (the edit gate or the approval) merges it and ends, filing no issue', () => {
  assert.deepEqual(nextStep('edit', { document: 'plan' }, { choice: 'accept' }), { goto: 'end', merge: 'local' });
  assert.deepEqual(nextStep('approval', { document: 'plan' }, { choice: 'accept' }), { goto: 'end', merge: 'local' });
});

// #746 "also when the run is resumed": whatever a sign-off gate is answered, for any document, no transition of
// edit, approval or merge_blocked goes to file_issues (the step may stay in the file or go)
test('#746 write-doc: no transition of the sign-off gates (edit, approval, merge_blocked) goes to file_issues', () => {
  const wf = loadWorkflow(path.join(WORKFLOWS, 'write-doc.yaml'));
  const toFiling = wf.steps.filter((s) => ['edit', 'approval', 'merge_blocked'].includes(s.id))
    .flatMap((s) => (s.transitions || []).filter((x) => x.goto === 'file_issues').map((x) => `${s.id}: ${x.when}`));
  assert.deepEqual(toFiling, []);
});

test('#651 write-doc: accepting an intent or a spec merges it and ends (no issue is filed)', () => {
  for (const document of ['intent', 'spec']) {
    assert.deepEqual(nextStep('approval', { document }, { choice: 'accept' }), { goto: 'end', merge: 'local' }, document);
  }
});

// #746 (replaces #651's "still files its issues"): the retried merge of a plan ends as an intent's or a spec's
test('#746 write-doc: a plan whose merge was blocked, approved again, merges and ends without filing issues', () => {
  assert.deepEqual(nextStep('merge_blocked', { document: 'plan' }, { approved: true, rejected: false }), { goto: 'end', merge: 'local' });
  assert.deepEqual(nextStep('merge_blocked', { document: 'spec' }, { approved: true, rejected: false }), { goto: 'end', merge: 'local' });
});

test('#651 write-doc: Back to the edit and Stop never file issues for a plan', () => {
  assert.equal(nextStep('approval', { document: 'plan' }, { choice: 'revise' }).goto, 'edit');
  assert.equal(nextStep('approval', { document: 'plan' }, { choice: 'stop' }).goto, 'end');
});

// ---- the chain to sdlc-record: when a Code & Build run goes on --------------------------------------------

test('#651 a successful local feature/fix run (a merged commit) goes on to its chain; a failed one does not', () => {
  const { blockedReason } = require('@craftorio/shared/chain-model');
  for (const name of ['feature', 'fix']) {
    const outputDefs = loadWorkflow(path.join(WORKFLOWS, `${name}.yaml`)).outputs;
    assert.equal(blockedReason({ status: 'success', outputs: { merged_commit: 'abc', pr_url: '' }, outputDefs, mock: false }), '', name);
    assert.notEqual(blockedReason({ status: 'failed', outputs: { merged_commit: 'abc' }, outputDefs, mock: false }), '', name);
  }
});

test('#651 a feature/fix run with a PR but no merge commit pauses its chain (#341: a merged PR has one)', () => {
  const { blockedReason } = require('@craftorio/shared/chain-model');
  for (const name of ['feature', 'fix']) {
    const outputDefs = loadWorkflow(path.join(WORKFLOWS, `${name}.yaml`)).outputs;
    const reason = blockedReason({ status: 'success', outputs: { merged_commit: '', pr_url: 'https://example.test/pr/7' }, outputDefs, mock: false });
    assert.equal(typeof reason === 'string' && reason.length > 0, true, `${name}: ${JSON.stringify(reason)}`);
  }
});
