// #916 internals: firstAgent (engine/run/first-agent.js) on workflow files of its own, the queue's next new run
// (service/run-queue.js) as its children leave it, and the answers of the accounts area for a queued run it cannot tell, over a fake queue. Nothing starts: no run, model or CLI.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { firstAgent } = require('../../engine/run/first-agent');
const accountsArea = require('../../service/areas/accounts');
const { createRunQueue } = require('../../service/run-queue');
const { writeSettings } = require('../../domains/workspace/settings');

const SECRET = 'private-value-916';

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'next-run-internals-916-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

// a workflow file with these agents and steps → the start of a run of it
function startOf(t, { agents, steps, inputs = '', defaults = '' }, more = {}) {
  const dir = folder(t);
  const file = path.join(dir, 'internals-916.yaml');
  fs.writeFileSync(file, `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: internals-916 }
${inputs}${defaults}providers:
  claude: { type: claude-code, command: claude }
  codex: { type: codex-cli, command: codex }
agents:
${agents.map((a) => `  ${a}`).join('\n')}
steps:
${steps.map((s) => `  - ${s}`).join('\n')}
`);
  return { file, inputs: {}, runsDir: path.join(dir, 'runs'), bundledWorkflow: false, ...more };
}
const agent = (name, more = '') => `${name}: { provider: claude, model: claude-opus-5-5, session: ephemeral, capabilities: { tools: [read] }${more} }`;
const OPUS = { provider: 'claude', model: 'claude-opus-5-5' };
const LUNA = { provider: 'codex', model: 'gpt-6-luna' };

test('#916 a fan-out gives its first agent that is not disabled', (t) => {
  const start = startOf(t, {
    agents: [agent('off', ', enabled: false'), 'on: { provider: codex, model: gpt-6-luna, session: ephemeral, capabilities: { tools: [read] } }', agent('last')],
    steps: ['{ id: both, agents: [off, on, last], prompt: "do it" }'],
  });
  assert.deepEqual(firstAgent(start)?.[0], LUNA);
});

test('#916 the chain of the workflow\'s defaults applies, without the entries a start skips', (t) => {
  const start = startOf(t, {
    defaults: 'defaults: { fallbacks: ["claude:claude-opus-5-5", "codex:gpt-6-luna"] }\n',
    agents: [agent('a')], steps: ['{ id: work, agent: a, prompt: "do it" }'],
  }, { fallbacks: { claude: ['claude:claude-haiku-5-5'] } });
  assert.deepEqual(firstAgent(start), [OPUS, LUNA]);
});

test('#916 a malformed entry of Settings\' chain and a provider the workflow lacks are skipped', (t) => {
  const start = startOf(t, { agents: [agent('a')], steps: ['{ id: work, agent: a, prompt: "do it" }'] },
    { fallbacks: { claude: ['not an entry', 'grok:grok-5', 'codex:gpt-6-luna'] } });
  assert.deepEqual(firstAgent(start), [OPUS, LUNA]);
});

test('#916 the first agent writes nothing, not even the run folder', (t) => {
  const start = startOf(t, { agents: [agent('a')], steps: ['{ id: work, agent: a, prompt: "do it" }'] });
  firstAgent(start);
  assert.equal(fs.existsSync(start.runsDir), false);
});

test('#916 the next new run follows the queue: the children as they came, each with its own start, then the items', () => {
  const returning = { runId: 'back', title: 'Back', slotQueued: true, slotQueuedAt: 1, projectId: 'p1' };
  const item = { itemId: 'i1', projectId: 'p2', title: 'Item', issue: 7, returning: false };
  const queue = createRunQueue({
    active: new Map([['back', returning]]), onlyWaits: () => false, runLabel: (r) => r.title ?? r.file, ctx: { queuedRoadmapItems: () => [item] },
  });
  const slots = ['p1', 'p2'].map((projectId) => ({ projectId, parentRunId: `parent-${projectId}` }));
  const starts = ['one.yaml', 'two.yaml'].map((file) => ({ file, inputs: { note: file }, mock: true }));
  slots.forEach((slot, i) => queue.addWaiter(slot, queue.childEntry({}, [{ number: i + 1 }], starts[i])));
  const child = (i) => ({ run: { title: starts[i].file, issue: i + 1, projectId: slots[i].projectId, itemId: null, parentRunId: slots[i].parentRunId }, child: starts[i] });
  assert.deepEqual(queue.nextNewRun(), child(0));
  queue.dropWaiter(slots[0]);
  assert.deepEqual(queue.nextNewRun(), child(1));
  queue.dropWaiter(slots[1]);
  assert.deepEqual(queue.nextNewRun(), { run: { title: 'Item', issue: 7, projectId: 'p2', itemId: 'i1', parentRunId: null }, child: null });
});

// the accounts area over a queue whose next run is `queued`
function areaWith(t, queued) {
  const root = folder(t);
  const ws = /** @type {any} */ ({ root, settings: path.join(root, 'settings.json'), runs: path.join(root, 'runs') });
  writeSettings(ws, /** @type {any} */ ({ accountsV2: true }));
  return accountsArea({ ws, host: {}, nextQueuedRun: () => queued, projectWorkflowFile: (_projectId, file) => file });
}
const RUN = { title: 'Next', issue: null, projectId: null, itemId: null, parentRunId: 'parent' };

test('#916 a child that goes on from an earlier run has no forecast: its conversations keep their account', async (t) => {
  const area = areaWith(t, { run: RUN, resumed: true, simulated: true, parent: { accountsV2: true }, start: async () => assert.fail('its start was asked') });
  const answer = /** @type {any} */ (await area.nextRunAccount());
  assert.deepEqual([answer.ok, answer.next.run, answer.next.unavailable.reason], [true, RUN, 'resumed-run']);
});

test('#916 a start that would be refused gives a reason that never repeats the value it was refused for', async (t) => {
  const start = startOf(t, {
    inputs: 'inputs:\n  size: { type: string, enum: [small, large], default: small }\n',
    agents: [agent('a')], steps: ['{ id: work, agent: a, prompt: "do it" }'],
  }, { inputs: { size: SECRET } });
  assert.throws(() => firstAgent(start), /size/, 'fixture: the start refuses the value');
  const area = areaWith(t, { run: RUN, file: start.file, simulated: true, parent: null, start: async () => start });
  const answer = /** @type {any} */ (await area.nextRunAccount());
  assert.equal(answer.next.unavailable.reason, 'cannot-start');
  assert.equal(JSON.stringify(answer).includes(SECRET), false);
});

test('#916 a damaged accounts file is an error also with nothing queued', async (t) => {
  const area = areaWith(t, null);
  assert.deepEqual(await area.nextRunAccount(), { ok: true, next: null });
  const root = folder(t);
  const ws = /** @type {any} */ ({ root, settings: path.join(root, 'settings.json') });
  writeSettings(ws, /** @type {any} */ ({ accountsV2: true }));
  fs.mkdirSync(path.join(root, 'accounts'));
  fs.writeFileSync(path.join(root, 'accounts', 'runs.json'), '{ "damaged');
  await assert.rejects(accountsArea({ ws, host: {}, nextQueuedRun: () => null }).nextRunAccount(), /runs\.json/);
});
