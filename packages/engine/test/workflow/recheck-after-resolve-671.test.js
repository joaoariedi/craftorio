// #671: after the developer resolves a merge conflict, every bundled workflow checks the result again (its suite
// step) before the merge; a red suite after the resolution goes back to the developer like any red suite; a push
// rejected because origin moved (#370) goes through the same path; a resolution that changes behaviour goes through
// the code review too; and `npm run check` (scripts/workflow-recheck-rule.js) catches a workflow that merges straight
// after resolve_merge.
//
// Seams: the bundled workflows (loadWorkflow, fragments expanded) and the transition the engine takes (the first
// whose `when` holds, evalExpr), walked step by step with every step green but the ones given (the rule's walk).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadWorkflow } = require('../../engine/workflow');
const { checkRecheckAfterResolve, walk } = require('../../../../scripts/workflow-recheck-rule');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const workflow = (name) => loadWorkflow(path.join(ROOT, 'workflows', `${name}.yaml`));
const stepOf = (wf, id) => wf.steps.find((s) => s.id === id);
const defaultsOf = (wf) => Object.fromEntries(Object.entries(wf.inputs || {}).filter(([, d]) => d?.default !== undefined).map(([k, d]) => [k, d.default]));
const inputsOf = (wf, over = {}) => ({ ...defaultsOf(wf), task: 'x', base_branch: 'main', mode: 'local', e2e_tests: 'off', build_command: 'npm run build', ...over });

const RESOLVED = { resolved: true, blocked: false, summary: 'Resolved.', files_changed: ['src/a.js'] };
const DEVELOP = { branch: 'b', summary: 's', files_changed: ['src/a.js'], touches_production: true };

const ids = (w) => w.visited.map((s) => s.id).join(' > ');
const ranSuite = (w) => w.visited.some((s) => s.id === 'suite' && s.type === 'suite');
const lands = (w) => w.last?.merge === 'local' || w.visited.at(-1)?.id === 'push_main';

const RESOLVING = fs.readdirSync(path.join(ROOT, 'workflows')).filter((f) => f.endsWith('.yaml'))
  .map((f) => f.replace(/\.yaml$/, '')).filter((name) => stepOf(workflow(name), 'resolve_merge')).sort();

test('#671 the bundled workflows that resolve a merge conflict are found', () => {
  for (const name of ['chore', 'feature', 'fix']) assert.ok(RESOLVING.includes(name), RESOLVING.join(', '));
});

for (const name of RESOLVING) {
  test(`#671 ${name}: a resolved merge conflict runs the suite before the merge`, () => {
    const wf = workflow(name);
    const w = walk(wf, 'resolve_merge', { inputs: inputsOf(wf), outputs: { develop: DEVELOP, resolve_merge: RESOLVED } });
    assert.equal(lands(w), true, `the resolution still lands: ${ids(w)}`);
    assert.equal(ranSuite(w), true, `the suite runs on the resolution before the merge: ${ids(w)}`);
    assert.deepEqual(checkRecheckAfterResolve(wf), [], 'npm run check finds nothing');
  });
}

test('#671 fix: a red suite after the resolution goes back to the developer with no merge', () => {
  const wf = workflow('fix');
  const red = { kind: 'suite', status: 'fail', round: 1, failures: [{ test: 'a', message: 'boom' }], message: '1 test fails.' };
  const w = walk(wf, 'resolve_merge', { inputs: inputsOf(wf), outputs: { develop: DEVELOP, resolve_merge: RESOLVED, suite: red }, stopAt: ['develop'] });
  assert.equal(w.visited.at(-1).id, 'develop', `the developer gets the failures: ${ids(w)}`);
  assert.equal(ranSuite(w), true, ids(w));
  // the same transition as any red suite: the same round limit
  const back = stepOf(wf, 'suite').transitions.find((t) => t.goto === 'develop');
  assert.equal(back.max_visits, 2);
  assert.equal(back.on_exhausted, 'verify_failed');
});

test('#671 fix: a push rejected because origin moved (#370) is resolved, checked again, then merged', () => {
  const wf = workflow('fix');
  const moved = { moved: true, onto: 'abc123', summary: 'origin/main moved.' };
  const w0 = walk(wf, 'push_main', { inputs: inputsOf(wf), outputs: { push_main: moved }, stopAt: ['resolve_merge'] });
  assert.equal(w0.visited.at(-1).id, 'resolve_merge', ids(w0));
  const w = walk(wf, 'resolve_merge', { inputs: inputsOf(wf), vars: { push_rejected: 'abc123' }, outputs: { develop: DEVELOP, resolve_merge: RESOLVED } });
  assert.equal(lands(w), true, ids(w));
  assert.equal(ranSuite(w), true, `the suite runs before the merge again: ${ids(w)}`);
});

test('#671 fix: a resolution that changed behaviour is reviewed again, then tested, before the merge', () => {
  const wf = workflow('fix');
  const w = walk(wf, 'resolve_merge', { inputs: inputsOf(wf), outputs: { develop: DEVELOP, resolve_merge: { ...RESOLVED, behaviour_changed: true } } });
  assert.equal(lands(w), true, ids(w));
  assert.equal(w.visited[1].id, 'code_review', ids(w));
  assert.equal(ranSuite(w), true, ids(w));
});

test('#671 chore: a resolution that changed behaviour is reviewed again, then tested, before the merge', () => {
  const wf = workflow('chore');
  const w = walk(wf, 'resolve_merge', { inputs: inputsOf(wf), outputs: { develop: DEVELOP, resolve_merge: { ...RESOLVED, behaviour_changed: true } } });
  assert.equal(lands(w), true, ids(w));
  assert.equal(w.visited[1].id, 'code_review', ids(w));
  assert.equal(ranSuite(w), true, ids(w));
});

test('#671 deps (no code review): a resolution that changed behaviour still runs the suite', () => {
  const wf = workflow('deps');
  assert.equal(stepOf(wf, 'code_review'), undefined);
  const w = walk(wf, 'resolve_merge', { inputs: inputsOf(wf), outputs: { resolve_merge: { ...RESOLVED, behaviour_changed: true } } });
  assert.equal(w.visited[1].id, 'suite', ids(w));
});

test('#671 revert: a resolution runs the suite and the regression check again, and reopens the issue only once', () => {
  const wf = workflow('revert');
  const reopened = { reopened: true, summary: 'Reopened.' };
  const w = walk(wf, 'resolve_merge', { inputs: inputsOf(wf), outputs: { resolve_merge: RESOLVED, reopen_issue: reopened } });
  assert.equal(lands(w), true, ids(w));
  assert.equal(ids(w), 'resolve_merge > suite > regression_check');
});

test('#671 rule: a workflow that merges and pushes straight after resolve_merge is a finding', () => {
  const wf = workflow('fix');
  const resolve = stepOf(wf, 'resolve_merge');
  resolve.transitions = [
    { when: 'output.blocked', goto: 'merge_blocked' },
    { when: 'output.resolved', merge: 'local', goto: 'push_main', on_error: 'merge_blocked' },
    { when: 'true', goto: 'merge_blocked' },
  ];
  const findings = checkRecheckAfterResolve(wf);
  assert.equal(findings.length, 2, findings.join('\n'));
  assert.match(findings[0], /reaches the merge without the suite \(resolve_merge\).*#671/);
});

test('#671 rule: a workflow without resolve_merge or without a Local mode gives no finding', () => {
  assert.deepEqual(checkRecheckAfterResolve({ steps: [{ id: 'develop' }] }), []);
  const remoteOnly = { inputs: { mode: { enum: ['remote'] } }, steps: [{ id: 'resolve_merge', transitions: [{ when: 'true', merge: 'local', goto: 'push_main' }] }, { id: 'push_main' }] };
  assert.deepEqual(checkRecheckAfterResolve(remoteOnly), []);
});
