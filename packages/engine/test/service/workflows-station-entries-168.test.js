// #168: the stations a workflow lists to the UI (workflows:list) carry every entry, so a station is not
// applicable only when every way into it is guarded by an input the item does not meet.
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeService } = require('./helpers');
const RunProgress = require('../../../shared/run-progress-model');

const listed = (api, file) => {
  const wf = api['workflows:list']().find((w) => w.file === file);
  assert.ok(wf, `${file} is listed`);
  assert.ok(!wf.error, `${file} loads: ${wf.error}`);
  return wf;
};
const naOf = (wf, values) => RunProgress.workflowStations({ steps: wf.steps, groups: wf.groups || [], mode: values.mode ?? values.validation ?? null, values }).filter((s) => s.na).map((s) => s.name);

test('workflows:list: Security\'s Secret does not apply to a dependency item, and applies to a secret one', (t) => {
  const { api } = makeService(t);
  const wf = listed(api, 'security.yaml');
  assert.deepEqual(naOf(wf, { kind: 'dependency', mode: 'remote' }), ['Secret']);
  assert.deepEqual(naOf(wf, { kind: 'code', mode: 'remote' }), ['Secret']);
  assert.deepEqual(naOf(wf, { kind: 'secret', mode: 'remote' }), []);
});

// #746: no gate goes to file_issues any more (signing the plan only saves it; its issues are the Documents
// screen's Create issues), so write-doc has no input-guarded entry left: only Interview depends on the document
test('workflows:list: write-doc\'s only input-guarded station is Interview, for a spec or a plan', (t) => {
  const { api } = makeService(t);
  const wf = listed(api, 'write-doc.yaml');
  assert.deepEqual(naOf(wf, { document: 'intent' }), []);
  assert.deepEqual(naOf(wf, { document: 'spec' }), ['Interview']);
  assert.deepEqual(naOf(wf, { document: 'plan' }), ['Interview']);
});

// #333: the Interview group (interview, interview_answers) is entered only for an intent (`inputs.document ==
// 'intent'`, its one input guard; the bare `inputs.interview` term guards nothing, so an intent keeps it applicable)
test('workflows:list: write-doc\'s Interview applies to an intent, not to a spec or a plan', (t) => {
  const { api } = makeService(t);
  const wf = listed(api, 'write-doc.yaml');
  assert.equal(naOf(wf, { document: 'intent', interview: true }).includes('Interview'), false);
  assert.equal(naOf(wf, { document: 'spec', interview: true }).includes('Interview'), true);
});

test('workflows:list: a station also entered unguarded (sequential, another transition) applies whatever the mode', (t) => {
  const { api } = makeService(t);
  for (const [file, values] of [['analyze-project.yaml', { mode: 'auto' }], ['issue.yaml', { mode: 'validated' }], ['issue.yaml', { mode: 'auto' }]]) {
    assert.deepEqual(naOf(listed(api, file), values), [], `${file} with ${JSON.stringify(values)}`);
  }
});

test('workflows:list: a transition keeps its goto and when, whatever input it reads', (t) => {
  const { api } = makeService(t);
  const wf = listed(api, 'security.yaml');
  const review = wf.steps.find((s) => s.id === 'code_review');
  assert.ok(review, 'security.yaml has code_review');
  assert.ok(review.transitions.some((tr) => ['rotation_gate', 'history_gate', 'rewrite_history'].includes(tr.goto) && /inputs\.kind\s*==\s*['"]secret['"]/.test(tr.when || '')), 'the guarded entry into Secret is listed with its when');
  assert.ok(review.transitions.every((tr) => tr.when === undefined || typeof tr.when === 'string'));
});

test('workflows:list: feature\'s validation gates (inputs.validation) reach the stations in validated mode only', (t) => {
  // the list used to keep only `inputs.mode` transitions, so feature's `inputs.validation == 'validated'` gates were lost
  const { api } = makeService(t);
  const wf = listed(api, 'feature.yaml');
  const gates = (validation) => RunProgress.workflowStations({ steps: wf.steps, groups: wf.groups || [], mode: validation, values: { validation } }).filter((s) => s.gate).length;
  assert.ok(gates('validated') > 0, 'validated mode shows its human gate stations');
  assert.equal(gates('auto'), 0);
  assert.deepEqual(naOf(wf, { validation: 'validated' }), [], 'no feature station is na in validated mode');
});

test('workflows:list: every step lists its own routes as an array of step ids', (t) => {
  const { api } = makeService(t);
  const wf = listed(api, 'security.yaml');
  assert.ok(wf.steps.every((s) => Array.isArray(s.routes) && s.routes.every((r) => typeof r === 'string')));
});
