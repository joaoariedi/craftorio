// The test → suite → test_failed → build → build_failed → evidence → verify_change block of the
// development workflow (#434). #630: software-development, software-development-local-hero and
// ai-development-local-hero became aliases of feature.yaml, so the block is pinned there (the
// golden of the three old files went with them).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadWorkflow } = require('../../engine/workflow');
const { root } = require('../engine-helpers');

const BLOCK = ['test', 'suite', 'test_failed', 'build', 'build_failed', 'evidence', 'verify_change'];

const load = (name) => loadWorkflow(path.join(root, 'workflows', `${name}.yaml`));
const gotos = (step) => (step.transitions || []).flatMap((t) => [t.goto, t.on_exhausted]).filter(Boolean);

test('feature: the test pipeline steps keep their order, and verify_change is followed by verify_failed', () => {
  const ids = load('feature').steps.map((s) => s.id);
  assert.deepEqual(ids.filter((id) => BLOCK.includes(id)), BLOCK);
  assert.equal(ids[ids.indexOf('verify_change') + 1], 'verify_failed');
});

test('feature: loads without warnings about the pipeline steps', () => {
  const warnings = (load('feature').warnings || []).map(String).filter((w) => BLOCK.some((id) => w.includes(`"${id}"`)));
  assert.deepEqual(warnings, []);
});

// #184: a Remote run whose CI does not run on pull requests opens its PR with pr_open instead of waiting in ci
// #232: a suite red caused by the environment (a blocked native module) goes to the check_environment gate
// #288: a breaking run goes on to its migration notes (and their human gate) before it lands; back at verify_change
// after a refused merge, its notes already written, straight to breaking_gate
// #425: it lands through clean_history (which goes on to ci, pr_open or push_main)
// #661: which steps the block leaves to is the workflow's business (a new step after verify_change moved the list
// every time); what must hold is that each exit is a step that exists outside the block, or the end of the run.
test('feature: the block leaves only to steps that exist outside it, or to the end', () => {
  const wf = load('feature');
  const ids = new Set(wf.steps.map((st) => st.id));
  const missing = [];
  for (const id of BLOCK) {
    const step = wf.steps.find((st) => st.id === id);
    const exits = [...gotos(step), ...(step.choices || []).map((c) => c.goto).filter(Boolean)].filter((g) => !BLOCK.includes(g));
    for (const g of exits) if (g !== 'end' && !ids.has(g)) missing.push(`${id} -> ${g}`);
  }
  assert.deepEqual(missing, [], 'exits to a step that does not exist');
});

test('feature: the test prompt checks pre-existing failures on the local base, not origin/', () => {
  const step = load('feature').steps.find((s) => s.id === 'test');
  assert.match(step.prompt, /pre-existing failures/);
  assert.doesNotMatch(step.prompt, /fails on\n`origin\//);
});

test('loadWorkflow rejects a step that points to an unknown step', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pipeline-434-'));
  try {
    const file = path.join(dir, 'wf.yaml');
    fs.writeFileSync(file, [
      'name: pinned',
      'agents:',
      '  dev: { provider: mock }',
      'steps:',
      '  - id: a',
      '    agent: dev',
      '    prompt: hi',
      '    transitions:',
      '      - when: "true"',
      '        goto: nowhere',
      '',
    ].join('\n'));
    assert.throws(() => loadWorkflow(file), /Step "a" points to unknown step "nowhere"/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
