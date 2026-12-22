// The supervisor's read-only tools over the service (#28, packages/engine/domains/supervisor/supervisor-tools.js): workflows,
// projects, runs, skills, agents and usage, served to the supervisor's MCP session. ctx is built
// from a real service on a scratch workspace (as test/service/*.test.js does), wired the same way
// packages/engine/fronts/build/channels/supervisor.js wires it, since ctx itself is internal to packages/engine/service/index.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createService, BUNDLED_WORKFLOWS_DIR } = require('../../service');
const { setupWorkspace } = require('../../domains/workspace/workspace');
const { callTool, describeTools, supervisorTools, wholeItems, MAX_CHARS } = require('../../domains/supervisor/supervisor-tools');

const WORKFLOW = `apiVersion: craftorio/v1
kind: Workflow
metadata:
  name: fixture-supervisor-tools
agents:
  a: { provider: claude, model: m, session: ephemeral }
steps:
  - id: work
    agent: a
    prompt: "do the work"
`;

// Builds the ctx supervisorTools(ctx) expects, out of a real service's public api + workspace
// (the same functions packages/engine/fronts/build/channels/supervisor.js hands it), never its private internals.
function makeCtx(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'supervisor-tools-'));
  process.env.CRAFTORIO_SIMULATION_ONLY = '1'; // tests never call real models
  // #408: an empty CLI home, never the machine's transcripts
  const service = createService({ host: { trashItem: async () => {}, appVersion: '9.9.9', isPackaged: false, cliHome: path.join(dir, 'cli-home') } });
  t.after(async () => {
    for (const run of service.api['runs:active']()) {
      try { service.api['run:stop']({ runId: run.runId }); } catch { /* already ended */ }
    }
    service.shutdown();
  });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  service.setWorkspace(setupWorkspace(dir, { persist: false }));
  const { api } = service;
  fs.writeFileSync(path.join(service.workspace().workflows, 'fixture-supervisor-tools.yaml'), WORKFLOW);
  const ctx = {
    get ws() { return service.workspace(); },
    listWorkflows: () => api['workflows:list'](),
    loadBuilderWorkflow: (file) => api['builder:load'](file),
    listAllRuns: () => api['runs:list'](),
    activeRuns: () => api['runs:active'](),
    usageSnapshot: (scope) => api['usage:get']({ scope }),
    analyticsSnapshot: (opts) => api['analytics:get'](opts),
    workflowDirs: () => [service.workspace().workflows, BUNDLED_WORKFLOWS_DIR],
    runFolder: (runId) => {
      const runDir = path.join(service.workspace().runs, path.basename(String(runId || '')));
      if (!fs.existsSync(path.join(runDir, 'events.jsonl'))) throw new Error(`Run not found: ${runId}`);
      return runDir;
    },
  };
  return { ctx, api, service };
}

const until = async (fn) => { for (let i = 0; i < 200 && !fn(); i++) await new Promise((r) => setTimeout(r, 20)); assert.ok(fn()); };

test('callTool: list_workflows, list_projects, list_skills, list_agents and get_usage all answer with isError false and parseable JSON', async (t) => {
  const { ctx, api } = makeCtx(t);
  const tools = supervisorTools(ctx);

  const workflows = await callTool(tools, 'list_workflows', {});
  assert.equal(workflows.isError, false);
  assert.ok(JSON.parse(workflows.text).some((w) => w.file === 'fixture-supervisor-tools.yaml'));

  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'supervisor-tools-project-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const project = await api['projects:create']({ name: 'Demo project', folder });
  const projects = await callTool(tools, 'list_projects', {});
  assert.equal(projects.isError, false);
  assert.deepEqual(JSON.parse(projects.text).map((p) => p.id), [project.id]);

  const skills = await callTool(tools, 'list_skills', {});
  assert.equal(skills.isError, false);
  assert.ok(Array.isArray(JSON.parse(skills.text)));

  const agents = await callTool(tools, 'list_agents', {});
  assert.equal(agents.isError, false);
  assert.ok(JSON.parse(agents.text).some((a) => a.id === 'supervisor'));

  const usage = await callTool(tools, 'get_usage', {});
  assert.equal(usage.isError, false);
  assert.ok('budgets' in JSON.parse(usage.text) || typeof JSON.parse(usage.text) === 'object');
});

test('list_workflows on the bundled workflows parses', async (t) => {
  const { ctx } = makeCtx(t);
  const tools = supervisorTools(ctx);

  const out = await callTool(tools, 'list_workflows', {});
  assert.equal(out.isError, false);
  const list = JSON.parse(out.text);
  assert.equal(list.length, ctx.listWorkflows().length);
});

// #661: the intent behind the old "the bundled list stays under MAX_CHARS" pin: a list that is too long is clipped in
// whole items and says so, whatever the product's size is today (a large synthetic list, not the real bundle)
test('a list over MAX_CHARS is clipped in whole items, parses, and says how many are left out (#661)', () => {
  const items = Array.from({ length: 400 }, (_, i) => ({ file: `w${i}.yaml`, description: 'x'.repeat(400) }));
  assert.ok(JSON.stringify(items).length > MAX_CHARS, 'the synthetic list must be over the limit');
  const text = wholeItems(items, 'workflows');
  assert.ok(text.length <= MAX_CHARS, `${text.length} chars`);
  const list = JSON.parse(text);
  const note = list[list.length - 1];
  const kept = list.slice(0, -1);
  assert.deepEqual(kept, items.slice(0, kept.length), 'the kept items are whole and in order');
  assert.equal(note.clipped, items.length - kept.length);
  assert.match(note.note, /more workflows left out/);
  assert.ok(kept.length > 0 && kept.length < items.length);
});

test('a list within MAX_CHARS is returned as it is, with no note (#661)', () => {
  const items = [{ file: 'a.yaml' }, { file: 'b.yaml' }];
  assert.deepEqual(JSON.parse(wholeItems(items, 'workflows')), items);
});

test('list_workflows over a large workspace never cuts its JSON in the middle (#661)', async (t) => {
  const { ctx } = makeCtx(t);
  const real = ctx.listWorkflows();
  const copies = Array.from({ length: 300 }, (_, i) => ({ ...real[0], file: `copy-${i}.yaml`, name: `copy-${i}`, description: 'y'.repeat(500) }));
  const tools = supervisorTools({ ...ctx, listWorkflows: () => copies });
  const out = await callTool(tools, 'list_workflows', {});
  assert.equal(out.isError, false);
  assert.ok(!/\(clipped:/.test(out.text), 'callTool\'s own cut must not be reached');
  const list = JSON.parse(out.text);
  assert.equal(typeof list[list.length - 1].clipped, 'number');
});

test('list_agents on the bundled workflows parses, without prompts or avatars', async (t) => {
  const { ctx } = makeCtx(t);
  const tools = supervisorTools(ctx);

  const out = await callTool(tools, 'list_agents', {});
  assert.equal(out.isError, false);
  const list = JSON.parse(out.text);
  assert.ok(list.some((a) => a.id === 'supervisor'));
  for (const agent of list) {
    assert.ok(!('prompt' in agent), `${agent.id} carries its prompt`);
    assert.ok(!('appearance' in agent), `${agent.id} carries its avatar`);
  }
});

test('list_workflows items carry only the fields the tool describes, not the Workflows screen\'s builderProblems or update/bundle flags', async (t) => {
  const { ctx } = makeCtx(t);
  const tools = supervisorTools(ctx);

  const out = await callTool(tools, 'list_workflows', {});
  const list = JSON.parse(out.text);
  const described = ['agents', 'category', 'description', 'file', 'inputs', 'name', 'origin', 'outputs', 'steps', 'tags', 'version'];
  const item = list.find((w) => w.file === 'fixture-supervisor-tools.yaml');
  assert.ok(Object.keys(item).every((k) => described.includes(k)), `unexpected field in ${Object.keys(item)}`);
  const bundled = list.find((w) => w.file === 'feature.yaml');
  assert.deepEqual(Object.keys(bundled).sort(), described.sort());
  for (const w of list) {
    assert.ok(!('builderProblems' in w));
    assert.ok(!('updateAvailable' in w));
    assert.ok(!('restorable' in w));
    assert.ok(!('bundledVersion' in w));
    assert.ok(!('builder' in w));
  }
});

test('list_workflows inputs keep their enum but not the UI\'s label or options (#260: release.yaml pushed the list over MAX_CHARS)', async (t) => {
  const { ctx } = makeCtx(t);
  const tools = supervisorTools(ctx);

  const list = JSON.parse((await callTool(tools, 'list_workflows', {})).text);
  for (const w of list) {
    for (const [name, input] of Object.entries(w.inputs || {})) {
      assert.ok(!('label' in input), `${w.file} input ${name} carries its label`);
      assert.ok(!('options' in input), `${w.file} input ${name} carries its options`);
    }
  }
  const release = list.find((w) => w.file === 'release.yaml');
  assert.deepEqual(release.inputs.e2e_suite.enum, ['run', 'skip']);
  assert.equal(release.inputs.e2e_suite.default, 'run');
});

// #283: test.yaml and deps.yaml pushed the list over MAX_CHARS again; the engine's defaults read the same when absent
test('list_workflows drops the default session and web/mcp summary and the inputs\' i18n keys, keeps what differs', async () => {
  const workflows = [{
    file: 'w.yaml', origin: 'bundled', name: 'w',
    inputs: { mode: { type: 'enum', enum: ['write', 'off'], label_key: 'k.label', help_key: 'k.help', options_key: 'k.opts' } },
    agents: {
      writer: { provider: 'claude', session: 'persistent', capabilities: 'tools: read, edit · web: off · mcp: none' },
      filer: { provider: 'claude', session: 'ephemeral', capabilities: 'tools: read · web: on · mcp: github' },
    },
    steps: [{ id: 's', agent: 'writer' }],
  }];
  const tools = supervisorTools({ listWorkflows: () => workflows });
  const out = await callTool(tools, 'list_workflows', {});
  assert.equal(out.isError, false);
  const [w] = JSON.parse(out.text);
  assert.equal('session' in w.agents.writer, false);
  assert.equal(w.agents.writer.capabilities, 'read, edit', '#425: without the `tools: ` every summary starts with');
  assert.equal(w.agents.filer.session, 'ephemeral');
  assert.equal(w.agents.filer.capabilities, 'read · web: on · mcp: github');
  assert.deepEqual(Object.keys(w.inputs.mode).sort(), ['enum', 'type']);
});

// #281: perf.yaml pushed the list over MAX_CHARS again; what an earlier agent, the model or the item already says is not repeated
const listed = async (workflows) => {
  const out = await callTool(supervisorTools({ listWorkflows: () => workflows }), 'list_workflows', {});
  assert.equal(out.isError, false);
  return JSON.parse(out.text);
};

test('list_workflows gives a repeated capabilities summary as "as <agent>" and a repeated bash list as "bash: as <agent>", per workflow', async () => {
  const agents = {
    a: { provider: 'claude', model: 'm', capabilities: 'tools: read, edit, bash: npm git · web: off · mcp: none' },
    b: { provider: 'claude', model: 'm', capabilities: 'tools: read, edit, bash: npm git · web: off · mcp: none' },
    c: { provider: 'claude', model: 'm', capabilities: 'tools: read, bash: npm git · web: on · mcp: none' },
    d: { provider: 'claude', model: 'm', capabilities: 'tools: read, bash: * · web: off · mcp: none' },
    e: { provider: 'claude', model: 'm', capabilities: 'tools: edit, bash: * · web: on · mcp: none' },
  };
  const [first, second] = await listed([
    { file: 'one.yaml', name: 'one', agents, steps: [] },
    { file: 'two.yaml', name: 'two', agents: { z: agents.b }, steps: [] },
  ]);
  assert.equal(first.agents.a.capabilities, 'read, edit, bash: npm git');
  assert.equal(first.agents.b.capabilities, 'as a');
  assert.equal(first.agents.c.capabilities, 'read, bash: as a · web: on');
  assert.equal(first.agents.d.capabilities, 'read, bash: *');
  assert.equal(first.agents.e.capabilities, 'edit, bash: * · web: on');
  assert.equal(second.agents.z.capabilities, 'read, edit, bash: npm git');
});

// #333: write-doc's writers and reviewer repeat one long skill template, which pushed the list over MAX_CHARS
test('list_workflows gives a skills value an earlier agent of the same workflow gave as "as <agent>", per workflow', async () => {
  const agents = {
    a: { provider: 'claude', model: 'm', skills: ['writer-{{inputs.kind}}', 'context-economy'] },
    b: { provider: 'claude', model: 'm', skills: ['writer-{{inputs.kind}}', 'context-economy'] },
    c: { provider: 'claude', model: 'm', skills: ['context-economy', 'writer-{{inputs.kind}}'] },
    d: { provider: 'claude', model: 'm', skills: ['code-review'] },
    e: { provider: 'claude', model: 'm', skills: ['code-review'] },
    f: { provider: 'claude', model: 'm' },
  };
  const [first, second] = await listed([
    { file: 'one.yaml', name: 'one', agents, steps: [] },
    { file: 'two.yaml', name: 'two', agents: { z: agents.b }, steps: [] },
  ]);
  assert.deepEqual(first.agents.a.skills, ['writer-{{inputs.kind}}', 'context-economy']);
  assert.equal(first.agents.b.skills, 'as a');
  assert.deepEqual(first.agents.c.skills, ['context-economy', 'writer-{{inputs.kind}}']);
  assert.equal(first.agents.d.skills, 'code-review');
  assert.equal(first.agents.e.skills, 'as d');
  assert.equal('skills' in first.agents.f, false);
  assert.deepEqual(second.agents.z.skills, ['writer-{{inputs.kind}}', 'context-economy']);
});

test('list_workflows drops an agent\'s provider only when its model starts with "<provider>-"', async () => {
  const [w] = await listed([{
    file: 'w.yaml', name: 'w', steps: [],
    agents: {
      named: { provider: 'claude', model: 'claude-sonnet-5-5' },
      other: { provider: 'grok', model: 'claude-sonnet-5-5' },
      bare: { provider: 'claude', model: 'claude' },
      plain: { provider: 'codex', model: 'm' },
      nomodel: { provider: 'claude' },
    },
  }]);
  assert.equal('provider' in w.agents.named, false);
  assert.equal(w.agents.named.model, 'claude-sonnet-5-5');
  assert.equal(w.agents.other.provider, 'grok');
  assert.equal(w.agents.bare.provider, 'claude');
  assert.equal(w.agents.plain.provider, 'codex');
  assert.equal(w.agents.nomodel.provider, 'claude');
});

// an integer-like key would come first in any object, JSON.parse's too: a step without id or with a digits-only id reads "#<key>"
test('list_workflows gives the steps as a map keyed by id in the workflow\'s order, a step without id under "#<index>"', async () => {
  const [w] = await listed([{
    file: 'w.yaml', name: 'w', agents: {},
    steps: [{ id: 'zeta', agent: 'a', prompt: 'p' }, { id: 'alpha', type: 'suite' }, { type: 'measure', command: 'node b.js' }, { id: '7', type: 'suite' }],
  }]);
  assert.deepEqual(Object.keys(w.steps), ['zeta', 'alpha', '#2', '#7']);
  assert.deepEqual(w.steps.zeta, { agent: 'a', prompt: 'p' });
  assert.deepEqual(w.steps.alpha, { type: 'suite' });
  assert.deepEqual(w.steps['#2'], { type: 'measure', command: 'node b.js' });
  assert.deepEqual(w.steps['#7'], { type: 'suite' });
});

test('list_workflows gives a step an earlier workflow gave under the same id as {"as":"<workflow>"}, only with its own next (#613)', async () => {
  const steps = (gateNext) => [
    { id: 'merge_gate', type: 'human_approval', next: gateNext },
    { id: 'publish_the_branch', agent: 'a_long_agent_name', next: ['last'] },
    { id: 'last', agent: 'a_long_agent_name', next: ['merge_gate', 'end'] },
  ];
  const workflow = (file, gateNext) => ({ file, origin: 'bundled', name: file, agents: {}, steps: steps(gateNext) });
  const tools = supervisorTools({ listWorkflows: () => [workflow('one.yaml', ['last', 'end']), workflow('two.yaml', ['last', 'end']), workflow('three.yaml', ['end', 'last'])] });
  const [one, two, three] = JSON.parse((await callTool(tools, 'list_workflows', {})).text);
  // #621: an id that ends with its type (`merge_gate`) says it, so the type is left out
  assert.deepEqual(one.steps.merge_gate, { next: ['last', 'end'] }, 'the first one is given whole');
  assert.deepEqual(two.steps.merge_gate, { as: 'one' });
  assert.deepEqual(two.steps.last, { as: 'one' });
  assert.deepEqual(two.steps.publish_the_branch, { agent: 'a_long_agent_name' }, 'no next of its own: given whole');
  assert.deepEqual(three.steps.merge_gate, { next: ['end', 'last'] }, 'a step that differs is given whole');
});

test('list_workflows drops a tag that repeats the workflow\'s name or category, keeps the others', async () => {
  const [w, untagged] = await listed([
    { file: 'perf.yaml', name: 'perf', category: 'build', tags: ['perf', 'build', 'benchmark'], agents: {}, steps: [] },
    { file: 'x.yaml', name: 'x', agents: {}, steps: [] },
  ]);
  assert.deepEqual(w.tags, ['benchmark']);
  assert.equal(w.category, 'build');
  assert.equal('tags' in untagged, false);
});

test('callTool: list_runs answers isError false and its limit, projectId and status filters narrow the list', async (t) => {
  const { ctx, api } = makeCtx(t);
  const tools = supervisorTools(ctx);

  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'supervisor-tools-project-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const project = await api['projects:create']({ name: 'Runs project', folder });

  const { runId } = await api['run:start']({ file: 'fixture-supervisor-tools.yaml', inputs: {}, mock: true, projectId: project.id });
  await until(() => !api['runs:active']().some((r) => r.runId === runId));

  const all = await callTool(tools, 'list_runs', {});
  assert.equal(all.isError, false);
  const allRuns = JSON.parse(all.text);
  assert.ok(Array.isArray(allRuns.active));
  assert.ok(allRuns.runs.some((r) => r.runId === runId));

  const limited = JSON.parse((await callTool(tools, 'list_runs', { limit: 1 })).text);
  assert.equal(limited.runs.length, 1);

  const byProject = JSON.parse((await callTool(tools, 'list_runs', { projectId: project.id })).text);
  assert.deepEqual(byProject.runs.map((r) => r.runId), [runId]);
  assert.deepEqual(JSON.parse((await callTool(tools, 'list_runs', { projectId: 'nope' })).text).runs, []);

  const bySuccess = JSON.parse((await callTool(tools, 'list_runs', { status: 'success' })).text);
  assert.ok(bySuccess.runs.some((r) => r.runId === runId));
  assert.deepEqual(JSON.parse((await callTool(tools, 'list_runs', { status: 'failed' })).text).runs, []);
});

test('read_workflow: the YAML comes back with a "builder mode" header', async (t) => {
  const { ctx } = makeCtx(t);
  const tools = supervisorTools(ctx);
  const out = await callTool(tools, 'read_workflow', { file: 'fixture-supervisor-tools.yaml' });
  assert.equal(out.isError, false);
  assert.match(out.text, /^# fixture-supervisor-tools\.yaml \(builder mode: \w+\)\n\n/);
  assert.match(out.text, /name: fixture-supervisor-tools/);
});

test('read_workflow: a path like "../x" is reduced to its basename and cannot escape the workflows folder', async (t) => {
  const { ctx, service } = makeCtx(t);
  fs.writeFileSync(path.join(service.workspace().root, 'secret.txt'), 'TOP SECRET, outside workflows/');
  const tools = supervisorTools(ctx);
  const out = await callTool(tools, 'read_workflow', { file: '../secret.txt' });
  assert.equal(out.isError, true);
  assert.doesNotMatch(out.text, /TOP SECRET/);
});

test('callTool: run_report on an unknown run gives isError true', async (t) => {
  const { ctx } = makeCtx(t);
  const tools = supervisorTools(ctx);
  const out = await callTool(tools, 'run_report', { runId: 'does-not-exist' });
  assert.equal(out.isError, true);
});

test('callTool: an unknown tool name gives isError true', async (t) => {
  const { ctx } = makeCtx(t);
  const tools = supervisorTools(ctx);
  const out = await callTool(tools, 'no_such_tool', {});
  assert.equal(out.isError, true);
  assert.match(out.text, /Unknown tool: no_such_tool/);
});

test('callTool: output longer than MAX_CHARS is clipped with a "(clipped" note', async (t) => {
  const { ctx, service } = makeCtx(t);
  fs.writeFileSync(path.join(service.workspace().workflows, 'huge.yaml'), `# ${'x'.repeat(MAX_CHARS + 10000)}\n`);
  const tools = supervisorTools(ctx);
  const out = await callTool(tools, 'read_workflow', { file: 'huge.yaml' });
  assert.equal(out.isError, false);
  assert.ok(out.text.length < MAX_CHARS + 200);
  assert.match(out.text, /\(clipped/);
});

test('describeTools: the MCP tool list has a name, a description and an inputSchema, never the run function', () => {
  const tools = [{ name: 't', description: 'd', inputSchema: { type: 'object' }, run: () => 'x' }];
  const described = describeTools(tools);
  assert.deepEqual(described, [{ name: 't', description: 'd', inputSchema: { type: 'object' } }]);
  assert.ok(!('run' in described[0]));
});

test('list_workflows drops an input type its default already says (integer, boolean), keeps the others', async (t) => {
  const { ctx } = makeCtx(t);
  const list = JSON.parse((await callTool(supervisorTools(ctx), 'list_workflows', {})).text);
  const inputs = list.flatMap((w) => Object.values(w.inputs || {}));
  assert.ok(!inputs.some((i) => (i.type === 'integer' && Number.isInteger(i.default)) || (i.type === 'boolean' && typeof i.default === 'boolean')));
  assert.ok(inputs.some((i) => Number.isInteger(i.default) && !('type' in i)));
});

test('list_workflows omits a next that only names the following step or end after the last one, keeps every other next (#303)', async () => {
  const [w] = await listed([{ file: 'w.yaml', name: 'w', steps: [
    { id: 'plan', agent: 'a', next: ['build'] },
    { id: 'build', agent: 'a', next: ['review', 'end'] },
    { id: 'review', agent: 'a', next: ['plan'] },
    { id: 'abort', agent: 'a', next: ['end'] },
    { id: 'ship', agent: 'a', next: ['end'] },
  ] }]);
  assert.equal('next' in w.steps.plan, false, 'plan goes to the following step: no next');
  assert.deepEqual(w.steps.build.next, ['review', 'end'], 'several ways keep the list');
  assert.equal(w.steps.review.next, 'plan', 'a jump back keeps its next');
  assert.equal(w.steps.abort.next, 'end', 'end before the last step keeps its next');
  assert.equal('next' in w.steps.ship, false, 'end after the last step: no next');
});

// #548: refactor.yaml's task_check pushed the list over MAX_CHARS again
test('list_workflows gives a step\'s own id in its next as "self"; a step without an id keeps its next', async () => {
  const [w] = await listed([{ file: 'w.yaml', name: 'w', steps: [
    { id: 'clean', agent: 'a', next: ['clean', 'end'] },
    { id: 'poll', agent: 'a', next: ['poll'] },
    { agent: 'a', next: ['clean', 'end'] },
    { id: 'ship', agent: 'a', next: ['clean', 'end'] },
  ] }]);
  assert.deepEqual(w.steps.clean.next, ['self', 'end'], 'its own id among several reads self');
  assert.equal(w.steps.poll.next, 'self', 'its only next is itself: self');
  assert.deepEqual(w.steps['#2'].next, ['clean', 'end'], 'a step without an id keeps its next');
  assert.deepEqual(w.steps.ship.next, ['clean', 'end'], 'another step\'s id never reads self');
});

test('list_workflows gives a human_approval step as type gate', async () => {
  const [w] = await listed([{ file: 'w.yaml', name: 'w', steps: [{ id: 'ok', type: 'human_approval', next: ['end'] }, { id: 'work', agent: 'a', next: ['ok'] }] }]);
  assert.equal(w.steps.ok.type, 'gate');
  assert.equal(w.steps.work.type, undefined);
});

// #443: refactor.yaml's clean_history (#425) pushed the list over MAX_CHARS again
test('list_workflows omits a step\'s type when it is the step\'s id; a type that differs from the id stays', async () => {
  const [w] = await listed([{ file: 'w.yaml', name: 'w', agents: { a: { provider: 'claude' } }, steps: [
    { id: 'secret_scan', type: 'secret_scan', next: ['suite'] },
    { id: 'suite', type: 'suite' },
    { id: 'e2e', type: 'suite' },
    { id: 'work', type: 'agent', agent: 'a' },
  ] }]);
  assert.equal('type' in w.steps.secret_scan, false, 'its id names its type');
  assert.equal('type' in w.steps.suite, false);
  assert.equal(w.steps.e2e.type, 'suite', 'a type its id does not name stays');
  assert.deepEqual({ ...w.steps.work }, { agent: 'a' }, 'an agent step names its agent, so it never reads as a type');
});
