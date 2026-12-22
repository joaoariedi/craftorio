// #854 exercises stage defaults and overrides through the real mock workflow constructor.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { WorkflowRun } = require('../../engine/workflow');
const { BUNDLED_WORKFLOWS_DIR } = require('../../service/common');

function setup(t) {
  const runsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'write-doc-models-'));
  t.after(() => fs.rmSync(runsDir, { recursive: true, force: true }));
  return (inputs = {}, options = {}) => new WorkflowRun({
    file: path.join(BUNDLED_WORKFLOWS_DIR, 'write-doc.yaml'),
    mock: true,
    runsDir,
    bundledWorkflow: true,
    inputs: { prompt: 'Export reports.', ...inputs },
    ...options,
  });
}

const models = (run, names = ['writer', 'reviewer']) => names.map((name) => {
  const { provider, model } = run.wf.agents[name];
  return [provider, model];
});

test('#854 Intent keeps the writer, interview and reviewer defaults', (t) => {
  const run = setup(t)({ interview: true });
  assert.deepEqual(models(run), [['claude', 'claude-opus-5-5'], ['claude', 'claude-haiku-5-5']]);
  assert.equal(run.wf.steps.find((step) => step.id === 'interview').agent, 'writer');
});

test('#854 Spec and Plan use Fable in document turns and issue refinement', (t) => {
  const makeRun = setup(t);
  for (const document of ['spec', 'plan']) {
    const run = makeRun({ document, writers: '5' });
    assert.deepEqual(models(run, ['writer', 'reviewer', 'writer_2', 'writer_5', 'issue_refiner']),
      Array.from({ length: 5 }, () => ['claude', 'claude-fable-5-2']));
    assert.deepEqual(models(run, ['writer_3', 'writer_4']), [['codex', 'gpt-6-luna'], ['grok', 'grok-4.7']]);
  }
});

test('#854 explicit model and provider choices take precedence over stage defaults', (t) => {
  const makeRun = setup(t);
  const inputOverrides = makeRun({
    document: 'spec',
    writer_model: 'claude-opus-5-5',
    reviewer_provider: 'grok',
    reviewer_model: 'grok-4.7',
  });
  assert.deepEqual(models(inputOverrides), [['claude', 'claude-opus-5-5'], ['grok', 'grok-4.7']]);
  const agentOverrides = makeRun({ document: 'plan' }, {
    agentOverrides: {
      writer: { provider: 'codex', model: 'gpt-6.1-terra' },
      reviewer: { model: 'claude-sonnet-5-5' },
    },
  });
  assert.deepEqual(models(agentOverrides), [['codex', 'gpt-6.1-terra'], ['claude', 'claude-sonnet-5-5']]);
});

test('#854 non-Claude defaults and an explicit Claude choice follow the selected provider', (t) => {
  const makeRun = setup(t);
  const providerInputs = makeRun({ document: 'plan', writer_provider: 'grok', reviewer_provider: 'codex' });
  assert.deepEqual(models(providerInputs), [['grok', 'grok-4.7'], ['codex', 'gpt-6-luna']]);
  const codex = makeRun({ document: 'plan' }, { orchestrator: 'codex' });
  assert.deepEqual(models(codex), [['codex', 'gpt-6.2-astra'], ['codex', 'gpt-6-luna']]); // the plan's Fable default, moved to Codex
  const claudeWriter = makeRun({
    document: 'spec', writer_provider: 'claude', writer_model: 'claude-opus-5-5',
  }, { orchestrator: 'codex' });
  assert.deepEqual(models(claudeWriter), [['claude', 'claude-opus-5-5'], ['codex', 'gpt-6-luna']]);
});
