// #885: the model the Product Owner writes issues on is configurable per project; Claude Opus 5.5 at high
// effort stays the default. Acceptance tests written before the code. Contract the developer provides:
// - a project (projects:update / updateProject) and the workspace's Product Owner agent (agents:save /
//   saveAgent) each take `issueModel: { model, effort }`, validated like the agent's own model and effort;
//   a save that omits it keeps the saved one;
// - an issue-mode question, and one that turns a spec (docs/work/<item>) into issues, runs on the project's
//   issueModel, else the agent's, else ISSUE_AGENT; every other question keeps the agent's model;
// - issue-refresh.js issueModel(issueMode, spec, agent) reads `agent.issueModel`.
// Seams: that function, the save functions, and po:ask on a scratch workspace with the model stubbed at
// providers.runTurn (calls no model, needs no Claude Code installed). The settings field:
// fronts/build/test/product-owner/renderer-po-issue-model-885.test.js.
const providers = require('../../engine/providers');
// the channels take resolveCommand as they load: replaced first, so the turns need no installed CLI
const realResolve = providers.resolveCommand;
providers.resolveCommand = (name, ...rest) => (name === 'claude' ? { file: 'claude', args: [] } : realResolve(name, ...rest));
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const simulation = require('../../engine/simulation');
const { makeService, roadmapProject } = require('../service/helpers');

const OPUS = 'claude-opus-5-5';
const SONNET = 'claude-sonnet-5-5';
const HAIKU = 'claude-haiku-5-5';
const PO = 'product-owner';

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'issue-model-885-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const pick = (a) => ({ model: a?.model, effort: a?.effort });

// --- the choice -----------------------------------------------------------------------------------------

const { issueModel } = require('../../domains/po/issue-refresh');
const CONFIGURED = { model: SONNET, effort: 'low', issueModel: { model: OPUS, effort: 'medium' } };

test('#885 with no issue model set, an issue is written on Opus 5.5 at high effort', () => {
  assert.deepEqual(pick(issueModel(true, '', { model: SONNET, effort: 'low' })), { model: OPUS, effort: 'high' });
});

test('#885 the configured issue model wins when registering an issue', () => {
  assert.deepEqual(pick(issueModel(true, '', CONFIGURED)), { model: OPUS, effort: 'medium' });
});

test('#885 the configured issue model wins when a spec becomes issues', () => {
  assert.deepEqual(pick(issueModel(false, 'home-screen', CONFIGURED)), { model: OPUS, effort: 'medium' });
});

test('#885 any other question keeps the agent\'s own model and effort', () => {
  assert.deepEqual(pick(issueModel(false, '', CONFIGURED)), { model: SONNET, effort: 'low' });
});

// --- po:ask ---------------------------------------------------------------------------------------------

// a workspace with a synced project; `ask` returns the model and effort of the CLI turn a question starts
async function workspace(t) {
  const { service, api } = makeService(t);
  const ws = service.workspace();
  const project = await roadmapProject(api, ws, t, [1, 2], 'issue-model-885');
  const real = { simulationOnly: simulation.simulationOnly, runTurn: providers.runTurn };
  t.after(() => { simulation.simulationOnly = real.simulationOnly; providers.runTurn = real.runTurn; });
  const turns = [];
  simulation.simulationOnly = () => false;
  providers.runTurn = async ({ model, effort }) => {
    turns.push({ model, effort });
    return { text: 'Fake answer: no model was called.', usage: { input: 10, output: 20, cache_read: 0, cache_write: 0, reasoning: 0 }, costUsd: 0.42, exitCode: 0 };
  };
  const ask = async (question, mode) => {
    turns.length = 0;
    const out = await api['po:ask']({ projectId: project.id, question, mock: false, mode, attachments: [], issues: [] });
    assert.ok(turns.length > 0, `the question reached the CLI: ${out.message?.text}`);
    return turns[0];
  };
  return { api, ws, project, ask };
}
const ISSUE = 'The city takes five seconds to open';
const setProject = (w, issue) => w.api['projects:update']({ id: w.project.id, patch: { issueModel: issue } });
const setAgent = (w, issue) => w.api['agents:save']({ id: PO, data: { model: SONNET, effort: 'low', issueModel: issue } });

test('#885 a project set to Opus 5.5 writes its issues on Opus, and the call is recorded with that model and its US$', async (t) => {
  const w = await workspace(t);
  await setProject(w, { model: OPUS, effort: 'medium' });
  assert.deepEqual(await w.ask(ISSUE, 'issue'), { model: OPUS, effort: 'medium' });
  const lines = fs.readFileSync(path.join(w.ws.backlog, 'product-owner.usage.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => [l.projectId, l.model, l.costUsd]), [[w.project.id, OPUS, 0.42]]);
});

test('#885 the project\'s issue model wins over the workspace agent\'s', async (t) => {
  const w = await workspace(t);
  await setAgent(w, { model: HAIKU, effort: 'high' });
  await setProject(w, { model: OPUS, effort: 'medium' });
  assert.deepEqual(await w.ask(ISSUE, 'issue'), { model: OPUS, effort: 'medium' });
});

test('#885 a project with no issue model uses the workspace agent\'s', async (t) => {
  const w = await workspace(t);
  await setAgent(w, { model: HAIKU, effort: 'medium' });
  assert.deepEqual(await w.ask(ISSUE, 'issue'), { model: HAIKU, effort: 'medium' });
});

test('#885 turning a spec into issues runs on the project\'s issue model', async (t) => {
  const w = await workspace(t);
  await setProject(w, { model: OPUS, effort: 'medium' });
  assert.deepEqual(await w.ask('Write the issues for the spec docs/work/home-screen', 'plan'), { model: OPUS, effort: 'medium' });
});

test('#885 a plan question keeps the agent\'s model when the project has an issue model', async (t) => {
  const w = await workspace(t);
  await w.api['agents:save']({ id: PO, data: { model: SONNET, effort: 'low' } });
  await setProject(w, { model: HAIKU, effort: 'medium' });
  assert.deepEqual(await w.ask('Analyze the backlog', 'plan'), { model: SONNET, effort: 'low' });
});

test('#885 a workspace without the setting writes issues on Opus 5.5 at high effort', async (t) => {
  const w = await workspace(t);
  assert.deepEqual(await w.ask(ISSUE, 'issue'), { model: OPUS, effort: 'high' });
});

test('#885 a project whose issue model is cleared writes its issues on the workspace agent\'s again', async (t) => {
  const w = await workspace(t);
  await setAgent(w, { model: HAIKU, effort: 'medium' });
  await setProject(w, { model: OPUS, effort: 'high' });
  await setProject(w, null);
  assert.deepEqual(await w.ask(ISSUE, 'issue'), { model: HAIKU, effort: 'medium' });
});

// --- saved ----------------------------------------------------------------------------------------------

async function savedProject(t) {
  const projects = require('../../domains/project/projects');
  const dir = tmp(t);
  const { id } = await projects.createProject(dir, { name: 'Demo', folder: path.join(dir, 'demo') });
  return { save: (patch) => projects.updateProject(dir, id, patch), read: () => projects.readProject(dir, id) };
}
function savedAgent(t) {
  const agents = require('../../domains/agents/agents');
  const dir = path.join(tmp(t), 'agents');
  return { save: (data) => agents.saveAgent(dir, PO, data), read: () => agents.readAgent(dir, PO) };
}

for (const [owner, open, other] of [['project', savedProject, { description: 'Other' }], ['Product Owner agent', savedAgent, { model: SONNET }]]) {
  test(`#885 the ${owner} keeps its issue model, also after a save that does not name it`, async (t) => {
    const { save, read } = await open(t);
    save({ issueModel: { model: OPUS, effort: 'medium' } });
    assert.deepEqual(pick(read().issueModel), { model: OPUS, effort: 'medium' });
    save(other);
    assert.deepEqual(pick(read().issueModel), { model: OPUS, effort: 'medium' });
  });

  test(`#885 the ${owner} refuses an issue model that is no model name and an unknown effort`, async (t) => {
    const { save } = await open(t);
    assert.throws(() => save({ issueModel: { model: 'not a model!', effort: 'high' } }), /Not a model name/);
    assert.throws(() => save({ issueModel: { model: OPUS, effort: 'ultra' } }), /Pick the effort/);
  });
}
