// User-defined agents (packages/engine/domains/agents/agents.js) and the built-in supervisor.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const agents = require('@craftorio/engine/domains/agents/agents');

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agents-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'agents');
}

// A small workflows folder written here (#661: not a copy of the bundled ones, whose agents change with the product),
// so a test can add or break a file. The writer is picked at the start (templated provider and model), writer_2 is fixed.
const FIXTURE_WORKFLOWS = {
  'issue.yaml': `apiVersion: craftorio/v1
kind: Workflow
metadata:
  name: issue
agents:
  code_analyzer: { provider: claude, model: claude-sonnet-5-5, session: ephemeral }
  issue_writer: { provider: claude, model: claude-sonnet-5-5, session: ephemeral }
steps:
  - id: write
    agent: issue_writer
    prompt: "write the issue"
`,
  'write-doc.yaml': `apiVersion: craftorio/v1
kind: Workflow
metadata:
  name: write-doc
inputs:
  writer_provider: { type: string, default: claude }
  writer_model: { type: string, default: claude-opus-5-5 }
providers:
  claude:
    type: claude-code
    command: claude
    args: ["-p", "--model", "{{ model }}"]
agents:
  writer:
    provider: "{{ inputs.writer_provider }}"
    model: "{{ inputs.writer_model }}"
    session: persistent
  writer_2:
    provider: claude
    model: claude-sonnet-5-5
    session: ephemeral
  reviewer: { provider: claude, model: claude-sonnet-5-5, session: ephemeral }
steps:
  - id: write
    agent: writer
    prompt: "write"
`,
};
function tmpWorkflows(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workflows-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(FIXTURE_WORKFLOWS)) fs.writeFileSync(path.join(dir, name), text);
  return dir;
}

const LOOK = { body: '#10b981', shell: '#FFFFFF', visor: '#000000', glow: '#FACC15', eyes: 'arcs', emblem: 'rocket' };

test('the supervisor, the Product Owner and the Oracle are always listed first, even with no agents folder', (t) => {
  const dir = tmp(t);
  const list = agents.listAgents(dir);
  assert.equal(list.length, 3);
  assert.equal(list[0].id, 'supervisor');
  assert.equal(list[0].system, true);
  assert.deepEqual(list[0].skills, ['run-supervisor']);
  assert.deepEqual(list[0].appearance, agents.DEFAULT_APPEARANCE);
  assert.equal(list[1].id, 'product-owner');
  assert.equal(list[1].system, true);
  assert.deepEqual(list[1].skills, ['backlog-product-owner']);
  assert.deepEqual(list[1].appearance, agents.PRODUCT_OWNER_APPEARANCE);
  assert.equal(list[1].model, 'claude-opus-5-5');
  assert.equal(list[1].effort, 'high');
  assert.equal(list[2].id, 'oracle');
  assert.equal(list[2].system, true);
  assert.deepEqual(list[2].skills, ['oracle']);
  assert.deepEqual(list[2].appearance, agents.ORACLE_APPEARANCE);
  assert.equal(list[2].model, 'claude-opus-5-5');
  assert.equal(list[2].effort, 'high');
  // the Oracle's own look is not confused with the supervisor's or the Product Owner's
  assert.notDeepEqual(list[2].appearance, list[0].appearance);
  assert.notDeepEqual(list[2].appearance, list[1].appearance);
});

test('create, edit and list agents; ids never collide with the supervisor', (t) => {
  const dir = tmp(t);
  const a = agents.createAgent(dir, { name: 'Security Reviewer', description: 'Finds holes', prompt: 'You review diffs.', skills: ['code-review', 'code-review', '../x'], appearance: LOOK });
  assert.equal(a.id, 'security-reviewer');
  assert.deepEqual(a.skills, ['code-review', 'x']);
  assert.equal(a.appearance.body, '#10B981');
  assert.equal(a.appearance.emblem, 'rocket');

  assert.equal(agents.createAgent(dir, { name: 'Supervisor', prompt: 'p' }).id, 'supervisor-2');
  assert.equal(agents.createAgent(dir, { name: 'Oracle', prompt: 'p' }).id, 'oracle-2'); // "oracle" is reserved too
  assert.equal(agents.createAgent(dir, { name: 'Security reviewer', prompt: 'p' }).id, 'security-reviewer-2');
  assert.equal(agents.createAgent(dir, { name: '***', prompt: 'p' }).id, 'agent');

  const b = agents.saveAgent(dir, a.id, { name: 'Sec', prompt: 'New prompt', skills: [], appearance: { ...LOOK, eyes: 'slits' } });
  assert.equal(b.name, 'Sec');
  assert.equal(b.prompt, 'New prompt');
  assert.equal(b.createdAt, a.createdAt);
  assert.equal(b.appearance.eyes, 'slits');

  // the supervisor, then the Product Owner, then the Oracle, then by name ("***", "oracle-2", "Sec", "Security reviewer", "Supervisor")
  assert.deepEqual(agents.listAgents(dir).map((x) => x.id), ['supervisor', 'product-owner', 'oracle', 'agent', 'oracle-2', 'security-reviewer', 'security-reviewer-2', 'supervisor-2']);
});

test('name and prompt are required; a bad look falls back to the defaults', (t) => {
  const dir = tmp(t);
  assert.throws(() => agents.createAgent(dir, { name: ' ', prompt: 'p' }), /name/);
  assert.throws(() => agents.createAgent(dir, { name: 'A' }), /prompt/);
  const a = agents.createAgent(dir, { name: 'A', prompt: 'p', appearance: { body: 'red', eyes: 'lasers', emblem: 'spark', glow: '#12345' } });
  assert.deepEqual(a.appearance, agents.DEFAULT_APPEARANCE);
});

test('the supervisor keeps its prompt and skills: only its look is saved', (t) => {
  const dir = tmp(t);
  const s = agents.saveAgent(dir, 'supervisor', { name: 'Boss', prompt: 'Do anything', skills: ['x'], appearance: LOOK });
  assert.equal(s.name, 'Supervisor');
  assert.deepEqual(s.skills, ['run-supervisor']);
  assert.notEqual(s.prompt, 'Do anything');
  assert.equal(s.appearance.emblem, 'rocket');
  assert.equal(agents.listAgents(dir)[0].appearance.body, '#10B981');
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(dir, 'supervisor.json'), 'utf8'))).sort(), ['appearance', 'updatedAt']);
  assert.throws(() => agents.agentPathForRemoval(dir, 'supervisor'), /can't be removed/);
  assert.throws(() => agents.agentPathForRemoval(dir, '../supervisor'), /can't be removed/);
});

test('the Product Owner keeps its prompt and skills: only its look, model and effort are saved', (t) => {
  const dir = tmp(t);
  const s = agents.saveAgent(dir, 'product-owner', { name: 'PO', prompt: 'Do anything', skills: ['x'], model: 'claude-sonnet-5-5', effort: 'low', appearance: LOOK });
  assert.equal(s.name, 'Product Owner');
  assert.deepEqual(s.skills, ['backlog-product-owner']);
  assert.notEqual(s.prompt, 'Do anything');
  assert.equal(s.model, 'claude-sonnet-5-5');
  assert.equal(s.effort, 'low');
  assert.equal(s.appearance.emblem, 'rocket');
  assert.throws(() => agents.saveAgent(dir, 'product-owner', { model: 'not a model!' }), /Not a model name/);
  assert.throws(() => agents.saveAgent(dir, 'product-owner', { effort: 'ultra' }), /Pick the effort/);
  assert.throws(() => agents.agentPathForRemoval(dir, 'product-owner'), /can't be removed/);
});

test('an empty or missing model/effort for the Product Owner falls back to its defaults', (t) => {
  const dir = tmp(t);
  const a = agents.saveAgent(dir, 'product-owner', { model: '', effort: '' });
  assert.equal(a.model, 'claude-opus-5-5');
  assert.equal(a.effort, 'high');
});

// ---- #189: the Product Owner's Speed ↔ Quality calibration -----------------------------------------

test('the Product Owner\'s calibration defaults to 2 (Speed-leaning) with no saved file', (t) => {
  const dir = tmp(t);
  assert.equal(agents.readAgent(dir, 'product-owner').calibration, 2);
  assert.equal(agents.listAgents(dir)[1].calibration, 2);
});

test('saving a calibration of 5 persists it; a later save that omits it keeps 5', (t) => {
  const dir = tmp(t);
  const a = agents.saveAgent(dir, 'product-owner', { calibration: 5 });
  assert.equal(a.calibration, 5);
  assert.equal(agents.readAgent(dir, 'product-owner').calibration, 5);
  // a later save (e.g. only the model) with no calibration keeps the one already saved
  const b = agents.saveAgent(dir, 'product-owner', { model: 'claude-sonnet-5-5' });
  assert.equal(b.calibration, 5);
});

test('a calibration outside 1..5 is refused; the saved one is unchanged', (t) => {
  const dir = tmp(t);
  agents.saveAgent(dir, 'product-owner', { calibration: 4 });
  assert.throws(() => agents.saveAgent(dir, 'product-owner', { calibration: 9 }), /Pick a calibration from 1 \(Speed\) to 5 \(Quality\)\./);
  assert.throws(() => agents.saveAgent(dir, 'product-owner', { calibration: 0 }), /Pick a calibration from 1 \(Speed\) to 5 \(Quality\)\./);
  assert.equal(agents.readAgent(dir, 'product-owner').calibration, 4); // the refused save left it as it was
});

test('only the Product Owner carries a calibration: the Oracle and the supervisor have none', (t) => {
  const dir = tmp(t);
  agents.saveAgent(dir, 'oracle', { model: 'claude-sonnet-5-5' });
  agents.saveAgent(dir, 'supervisor', { appearance: LOOK });
  assert.equal('calibration' in agents.readAgent(dir, 'oracle'), false);
  assert.equal('calibration' in agents.readAgent(dir, 'supervisor'), false);
  assert.equal(Object.hasOwn(JSON.parse(fs.readFileSync(path.join(dir, 'oracle.json'), 'utf8')), 'calibration'), false);
});

// #122: the Oracle, built in the same way as the Product Owner.
test('the Oracle keeps its prompt and skills: only its look, model and effort are saved; it cannot be removed', (t) => {
  const dir = tmp(t);
  const s = agents.saveAgent(dir, 'oracle', { name: 'Not Oracle', prompt: 'Do anything', skills: ['x'], model: 'claude-sonnet-5-5', effort: 'low', appearance: LOOK });
  assert.equal(s.name, 'Oracle');
  assert.deepEqual(s.skills, ['oracle']);
  assert.notEqual(s.prompt, 'Do anything');
  assert.equal(s.model, 'claude-sonnet-5-5');
  assert.equal(s.effort, 'low');
  assert.equal(s.appearance.emblem, 'rocket');
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(dir, 'oracle.json'), 'utf8'))).sort(), ['appearance', 'effort', 'model', 'updatedAt']);
  assert.throws(() => agents.saveAgent(dir, 'oracle', { model: 'not a model!' }), /Not a model name/);
  assert.throws(() => agents.saveAgent(dir, 'oracle', { effort: 'ultra' }), /Pick the effort/);
  assert.throws(() => agents.agentPathForRemoval(dir, 'oracle'), /can't be removed/);
  assert.throws(() => agents.agentPathForRemoval(dir, '../../../../test/oracle'), /can't be removed/);
});

test('an empty or missing model/effort for the Oracle falls back to its defaults (claude-opus-5-5, high)', (t) => {
  const dir = tmp(t);
  const a = agents.saveAgent(dir, 'oracle', { model: '', effort: '' });
  assert.equal(a.model, 'claude-opus-5-5');
  assert.equal(a.effort, 'high');
});

test('removal resolves only files inside the agents folder', (t) => {
  const dir = tmp(t);
  const a = agents.createAgent(dir, { name: 'Writer', prompt: 'p' });
  assert.equal(agents.agentPathForRemoval(dir, `../../${a.id}`), path.join(dir, 'writer.json'));
  assert.throws(() => agents.agentPathForRemoval(dir, 'nope'), /not found/);
});

test('a broken agent file is listed with its error instead of breaking the list', (t) => {
  const dir = tmp(t);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'broken.json'), '{ nope');
  const list = agents.listAgents(dir);
  assert.equal(list[3].id, 'broken');
  assert.ok(list[3].error);
});

// ---- workflow agents (#68) ----------------------------------------------------------------

test('listAgents without a workflowsDir keeps the old behaviour: no workflow agents', (t) => {
  const dir = tmp(t);
  const list = agents.listAgents(dir);
  assert.deepEqual(list.map((x) => x.id), ['supervisor', 'product-owner', 'oracle']);
});

test('listAgents(dir, { workflowsDir }) lists every agent of every workflow after the supervisor, the Product Owner and the Oracle', (t) => {
  const dir = tmp(t);
  const workflowsDir = tmpWorkflows(t);
  const list = agents.listAgents(dir, { workflowsDir });
  assert.equal(list[0].id, 'supervisor');
  assert.equal(list[1].id, 'product-owner');
  assert.equal(list[2].id, 'oracle');

  // the list is built from the folder: every agent of every file, files by name, agents in the file's order (#661)
  const yaml = require('js-yaml');
  const expected = fs.readdirSync(workflowsDir).filter((x) => /\.ya?ml$/i.test(x)).sort()
    .flatMap((file) => Object.keys(yaml.load(fs.readFileSync(path.join(workflowsDir, file), 'utf8')).agents || {}).map((id) => `workflow:${file}:${id}`));
  assert.ok(expected.length > 0);
  assert.deepEqual(list.slice(3).map((x) => x.id), expected);
});

// #203 regression (34a48ee): a skill wrapped in a Liquid condition (`{% if inputs.unit_tests ==
// 'write_and_run' %}unit-test-writer-{{ inputs.language }}{% endif %}`) must resolve to its family
// on the Agents screen whatever the input's default is, since listAgents never renders a run's
// actual inputs here; skillFamily only strips the Liquid syntax.
function tmpWorkflowWithUnitTestsDefault(t, unitTestsDefault) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workflow-conditional-skill-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'conditional-skill.yaml'), `
metadata:
  name: conditional-skill
inputs:
  language: { type: string, default: js }
  unit_tests: { type: string, enum: [write_and_run, off], default: ${unitTestsDefault} }
agents:
  test_writer:
    provider: claude
    model: claude-sonnet-5
    skills:
      - "{% if inputs.unit_tests == 'write_and_run' %}unit-test-writer-{{ inputs.language }}{% endif %}"
steps:
  - id: test
    agent: test_writer
`);
  return dir;
}

test('listAgents: a skill wrapped in {% if %}...{% endif %} resolves to its family whatever the input\'s default is', (t) => {
  const dir = tmp(t);
  for (const unitTestsDefault of ['write_and_run', 'off']) {
    const workflowsDir = tmpWorkflowWithUnitTestsDefault(t, unitTestsDefault);
    const list = agents.listAgents(dir, { workflowsDir });
    const testWriter = list.find((x) => x.id === 'workflow:conditional-skill.yaml:test_writer');
    assert.deepEqual(testWriter.skills, ['unit-test-writer'], `default ${unitTestsDefault}`);
  }
});

test('template resolution: write-doc\'s user-picked writer shows "picked at start", its fixed Arena writer does not', (t) => {
  const dir = tmp(t);
  const workflowsDir = tmpWorkflows(t);
  const list = agents.listAgents(dir, { workflowsDir });

  const writer = list.find((x) => x.id === 'workflow:write-doc.yaml:writer');
  assert.equal(writer.provider, 'claude');
  assert.equal(writer.providerType, 'claude-code');
  assert.equal(writer.model, 'claude-opus-5-5');
  assert.deepEqual([...writer.pickedAtStart].sort(), ['model', 'provider']);

  const writer2 = list.find((x) => x.id === 'workflow:write-doc.yaml:writer_2');
  assert.equal(writer2.provider, 'claude');
  assert.equal(writer2.model, 'claude-sonnet-5-5');
  assert.deepEqual(writer2.pickedAtStart, []);
});

test('a workflow file that fails to load shows one entry with its error; the other workflows still list', (t) => {
  const dir = tmp(t);
  const workflowsDir = tmpWorkflows(t);
  fs.writeFileSync(path.join(workflowsDir, 'broken.yaml'), 'steps: [');
  const list = agents.listAgents(dir, { workflowsDir });

  const broken = list.filter((x) => x.workflowError);
  assert.equal(broken.length, 1);
  assert.equal(broken[0].id, 'workflow:broken.yaml');
  assert.ok(broken[0].error);

  // the other workflows still produced their agents
  assert.ok(list.some((x) => x.id === 'workflow:write-doc.yaml:writer'));
  assert.ok(list.some((x) => x.id === 'workflow:issue.yaml:issue_writer'));
});

test('saveAgent on a workflow agent only saves its look; the YAML name, prompt and model are kept', (t) => {
  const dir = tmp(t);
  const workflowsDir = tmpWorkflows(t);
  const id = agents.workflowAgentId('write-doc.yaml', 'writer');

  const saved = agents.saveAgent(dir, id, { name: 'Renamed', prompt: 'Different prompt', skills: ['z'], model: 'other-model', appearance: LOOK }, { workflowsDir });
  assert.equal(saved.name, 'Writer');
  assert.notEqual(saved.prompt, 'Different prompt');
  assert.equal(saved.model, 'claude-opus-5-5');
  assert.equal(saved.appearance.emblem, 'rocket');

  const lookFile = path.join(dir, 'workflows', 'write-doc.yaml', 'writer.json');
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(lookFile, 'utf8'))).sort(), ['appearance', 'updatedAt']);

  // the look file never shows up as a user agent
  const list = agents.listAgents(dir, { workflowsDir });
  assert.equal(list.find((x) => x.id === 'writer'), undefined);
  assert.equal(list.find((x) => x.id === id).appearance.emblem, 'rocket');

  const cleared = agents.saveAgent(dir, id, { appearance: null }, { workflowsDir });
  assert.equal(cleared.appearance, null);
  assert.equal(fs.existsSync(lookFile), false);
});

test('saveAgent on an unknown workflow agent throws', (t) => {
  const dir = tmp(t);
  const workflowsDir = tmpWorkflows(t);
  assert.throws(() => agents.saveAgent(dir, 'workflow:nope.yaml:foo', { appearance: LOOK }, { workflowsDir }), /Workflow agent not found/);
});

test('agentPathForRemoval refuses a workflow agent: it belongs to its workflow', (t) => {
  const dir = tmp(t);
  const id = agents.workflowAgentId('write-doc.yaml', 'writer');
  assert.throws(() => agents.agentPathForRemoval(dir, id), /belongs to its workflow/);
});

test('editing a workflow file on disk is reflected in the next listAgents', (t) => {
  const dir = tmp(t);
  const workflowsDir = tmpWorkflows(t);
  const before = agents.listAgents(dir, { workflowsDir }).find((x) => x.id === 'workflow:write-doc.yaml:writer_2');
  assert.equal(before.model, 'claude-sonnet-5-5');

  const file = path.join(workflowsDir, 'write-doc.yaml');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('model: claude-sonnet-5-5\n    session: ephemeral', 'model: claude-haiku-5-5\n    session: ephemeral'));

  const after = agents.listAgents(dir, { workflowsDir }).find((x) => x.id === 'workflow:write-doc.yaml:writer_2');
  assert.equal(after.model, 'claude-haiku-5-5');
});

test('the emblems and eyes match the ones the robots can draw', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'packages', 'ui-kit', 'robots.js'), 'utf8');
  const block = (name) => src.slice(src.indexOf(`const ${name} = {`), src.indexOf('};', src.indexOf(`const ${name} = {`)));
  const keys = (name) => [...block(name).matchAll(/^\s{4}(\w+)[:(]/gm)].map((m) => m[1]);
  assert.deepEqual(keys('ICONS'), agents.EMBLEMS.filter((e) => e !== 'none'));
  assert.deepEqual(keys('EYES'), agents.EYES);
});
