// #916 acceptance (written before the code): the service says which account the next queued run should use, and why.
// Seams: the service's channels, as a window calls them, over a real queue (one run slot, held by a simulated run), and
// pickAccount (domains/accounts/run-choice.js), what a start asks. Every run is simulated: no model and no CLI is called.
// The contract this file pins (the names the issue leaves open are assumptions; the developer implements them):
// - accounts:nextRun (method nextRunAccount, no arguments) → { ok: true, next }, or { ok: false, reason, message }.
// - next: null with no new run in the queue, else
//     run          { title, issue (number | null), projectId, itemId (a roadmap item), parentRunId (a child run) }: the
//                  title and the issue are the queue row's; the link that does not apply is null or absent
//     provider     the id of the CLI's provider (claude, codex, grok), and model
//   and one of
//     account      { id, name }, with reason (chooseAccount's)
//     wait         { reason, nextAttempt (ISO | null) }: of the provider the start would end up waiting for, after the
//                  agent's fallback chain, which is the one in provider and model
//     unavailable  { reason, message }: no forecast
// - A damaged accounts file rejects the call, with the file's name.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pickAccount, releaseRun } = require('../../domains/accounts/run-choice');
const { readConfig, readState, writeConfig, writeState } = require('../../domains/accounts/store');
const roadmaps = require('../../domains/roadmap/roadmap');
const { validateSchema } = require('../../domains/workspace/json-schema');
const { writeSettings } = require('../../domains/workspace/settings');
const { makeRepo } = require('../repo-workflow-fixtures-485');
const { makeService, roadmapIssue, slowMockTurns, startRunAtWork, until, watchRuns, watchTurns } = require('../service/helpers');

const HOUR = 3600e3;
const inMs = (ms) => new Date(Date.now() + ms).toISOString();
const OPUS = 'claude-opus-5-5';
const HAIKU = 'claude-haiku-5-5'; // in the price table, which an API account needs
const LUNA = 'gpt-6-luna';
const SECRET = 'private-input-916';

// ---- Workflows ------------------------------------------------------------------------------------------------

// what a roadmap item gives its run
const ITEM_INPUTS = ['task: { type: string, required: true }', 'repo_path: { type: string, required: true }', 'issue: { type: string, default: "" }', 'issues: { type: array, default: [] }'];
// an override or a fallback only moves to a provider the workflow defines
const PROVIDERS = 'providers:\n  claude: { type: claude-code, command: claude }\n  codex: { type: codex-cli, command: codex }\n';
const workflow = (name, { inputs = ITEM_INPUTS, providers = PROVIDERS, agents, steps }) => `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: ${name} }
${inputs.length ? `inputs:\n${inputs.map((i) => `  ${i}`).join('\n')}\n` : ''}${providers}agents:
${agents.map((a) => `  ${a}`).join('\n')}
steps:
${steps.map((s) => `  - ${s}`).join('\n')}
`;
const agent = (name, { provider = 'claude', model = OPUS, more = '' } = {}) => `${name}: { provider: ${provider}, model: "${model}", session: ephemeral, capabilities: { tools: [read] }${more} }`;
const turn = (id, name = 'a') => `{ id: ${id}, agent: ${name}, prompt: "do ${id}" }`;
const GATE = '{ id: approve, type: human_approval, message: "Go on?" }';
const oneTurn = (options = {}, providers = PROVIDERS) => workflow('next-916', { providers, agents: [agent('a', options)], steps: [turn('work')] });

// ---- Workspace --------------------------------------------------------------------------------------------------

const windows = (usedPercent, weeklyHours = 48) => Object.fromEntries([['five-hour', 2], ['weekly', weeklyHours]]
  .map(([name, hours]) => [name, { reading: { usedPercent, readAt: inMs(0), end: inMs(Number(hours) * HOUR), noLimit: false } }]));
const subscription = (id, { provider = 'claude', state = {}, ...more } = {}) => ({ id, name: `Account ${id}`, provider, type: 'subscription', state: { windows: windows(10), ...state }, ...more });
const prepaid = (id) => ({ id, name: `Account ${id}`, provider: 'claude', type: 'api', limits: { minBalanceUsd: 5 }, state: { balance: { usd: 20, updatedAt: inMs(-HOUR) } } });
const THREE = [subscription('first'), subscription('second'), subscription('codex', { provider: 'codex' })];

const textOf = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);

// A workspace whose only run slot is taken by a simulated run, started before Accounts v2 is on (so it is on no
// account), and these accounts, in this order. on: false leaves the flag off and saves no account; hold: false leaves the
// slot free; before(s): what to do before the slot is taken
async function setup(t, { accounts = THREE, config = {}, settings = {}, on = true, hold = true, before = async (/** @type {any} */ _s) => {} } = {}) {
  /** @type {string[]} */
  const projectIds = [];
  /** @type {any} */
  let api = null;
  // the first hook to run: a queued item must not start when the test's runs are stopped
  t.after(async () => { for (const projectId of projectIds) await api['roadmap:pause']({ projectId }); });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'next-run-916-'));
  const made = makeService(t, { cliHome: path.join(root, 'home') });
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  api = made.api;
  const { service } = made;
  const ws = service.workspace();
  const profile = (id) => path.join(root, 'profiles-916', id);
  const file = (name) => path.join(ws.root, 'accounts', name);
  const files = { config: file('config.json'), runs: file('runs.json'), state: file('state.json') };
  /** @type {any[]} */
  const events = [];
  service.events.on('run:event', (ev) => events.push(ev));
  api['settings:set']({ timeZone: 'UTC', concurrentRuns: { enabled: true, max: 1, perProject: null, countSimulations: true } });

  const s = {
    api, events, files, profile, root, service, ws, holder: '',
    saved: () => Object.fromEntries(Object.entries(files).map(([name, f]) => [name, textOf(f)])),
    change: (patch) => writeConfig(ws, patch, { revision: readConfig(ws).revision }),
    write: (text, name = 'next-916.yaml') => fs.writeFileSync(path.join(ws.workflows, name), text),
    queued: () => api['runs:queue']().queued,
    async hold() { s.holder = (await startRunAtWork(t, service, api, { file: 'fixture-service.yaml', inputs: {}, mock: true })).runId; },
    async turnOn() {
      writeSettings(ws, { accountsV2: true, accountsAlternating: true, accountsSmart: true, ...settings });
      for (const { id } of accounts) fs.mkdirSync(profile(id), { recursive: true });
      await writeConfig(ws, /** @type {any} */ ({
        accounts: accounts.map(({ state: _state, limits: _limits, ...account }) => ({ dir: profile(account.id), ...account })),
        order: accounts.map((a) => a.id),
        limits: Object.fromEntries(accounts.filter((a) => a.limits).map((a) => [a.id, a.limits])),
        importedAt: inMs(0),
        ...config,
      }), { revision: readConfig(ws).revision });
      await writeState(ws, /** @type {any} */ ({ accounts: Object.fromEntries(accounts.map((a) => [a.id, a.state])) }), { revision: readState(ws).revision });
    },
    async project(numbers, folder = fs.mkdtempSync(path.join(root, 'project-'))) {
      const p = await api['projects:create']({ name: 'demo', folder });
      projectIds.push(p.id);
      fs.mkdirSync(ws.backlog, { recursive: true });
      fs.writeFileSync(path.join(ws.backlog, `${p.id}.json`), JSON.stringify({ projectId: p.id, platform: 'github', repo: 'https://github.com/o/r', issues: numbers.map(roadmapIssue) }));
      return p.id;
    },
    // a started roadmap with one stage, an item per entry on the issues 1, 2…: no free slot lets them start
    async queue(items = [{}], { projectId = null } = {}) {
      const id = projectId ?? await s.project(items.map((_, i) => i + 1));
      await api['roadmap:save']({ projectId: id, stages: [{ name: 'One', items: items.map((item, i) => ({ workflow: 'next-916.yaml', number: i + 1, mock: true, ...item })) }] });
      await api['roadmap:start']({ projectId: id, simulated: true });
      assert.deepEqual(s.queued().filter((x) => x.itemId).map((x) => x.issue), items.map((_, i) => i + 1), 'fixture: the items wait for the slot');
      return id;
    },
    async forecast() {
      assert.equal(typeof api['accounts:nextRun'], 'function', 'the service has no channel accounts:nextRun');
      return api['accounts:nextRun']({});
    },
    async next() {
      const answer = await s.forecast();
      assert.equal(answer.ok, true, JSON.stringify(answer));
      return answer.next;
    },
    // the slot is freed and the first item starts: its events
    async starts(type) {
      const from = events.length;
      api['run:stop']({ runId: s.holder });
      const own = () => events.slice(from).filter((e) => e.run_id !== s.holder);
      await until(() => own().some((e) => e.type === type));
      const { run_id: runId } = own().find((e) => e.type === type);
      return own().filter((e) => e.run_id === runId);
    },
  };
  await before(s);
  if (hold) await s.hold();
  if (on) await s.turnOn();
  return s;
}

// what a forecast with an account says, beside its run
const said = (next) => ({ provider: next?.provider, model: next?.model, account: next?.account, reason: next?.reason });
const on = (id, { provider = 'claude', model = OPUS, reason = 'below-threshold' } = {}) => ({ provider, model, account: { id, name: `Account ${id}` }, reason });
const sessionOf = (events) => events.find((e) => e.type === 'session.message_received').session;

// the parent of two children that start together: the first takes the slot and stays in its turn, the second waits for it
async function waitingChild(t, s, { models = [OPUS, HAIKU], projectId = null } = {}) {
  s.write(workflow('child-916', { inputs: ['writer_model: { type: string, required: true }'], agents: [agent('a', { model: '{{ inputs.writer_model }}' })], steps: [turn('echo')] }), 'child-916.yaml');
  s.write(workflow('parent-916', {
    inputs: [], agents: [agent('a')],
    steps: [`{ id: children, type: workflow, workflow: child-916.yaml, inputs: { writer_model: "{{ item }}" }, foreach: [${models.map((m) => `"${m}"`).join(', ')}], max_parallel: 2 }`],
  }), 'parent-916.yaml');
  const working = watchTurns(s.service);
  const restore = slowMockTurns(t, 1e6);
  const { runId } = await s.api['run:start']({ file: 'parent-916.yaml', inputs: {}, mock: true, projectId });
  await until(() => working.size > 0 && s.queued().some((x) => x.parentRunId === runId));
  restore();
  return runId;
}

// ---- With a queue ----------------------------------------------------------------------------------------------

test('#916 the next roadmap item: its run, the model, the account and the reason', async (t) => {
  const s = await setup(t);
  s.write(oneTurn());
  const projectId = await s.queue([{}, {}]);
  const next = await s.next();
  const { title, issue, itemId, parentRunId } = next.run;
  const [row] = s.queued();
  assert.deepEqual({ title, issue, projectId: next.run.projectId, itemId, parentRunId: parentRunId ?? null }, { title: 'Issue 1', issue: 1, projectId, itemId: row.itemId, parentRunId: null });
  assert.deepEqual(said(next), on('first'));
});

test('#916 a waiting child run goes before the roadmap items, with its own inputs and its parent run', async (t) => {
  // the first child took the simulated turn of Alternating, on the first account
  const s = await setup(t, { hold: false, config: { strategy: 'alternating' } });
  s.write(oneTurn());
  const projectId = await s.project([1]);
  const parent = await waitingChild(t, s, { projectId });
  await s.queue([{}], { projectId });
  const [row] = s.queued();
  assert.equal(row.parentRunId, parent, 'fixture: the child is the first of the queue');
  const next = await s.next();
  const { title, issue, itemId, parentRunId } = next.run;
  assert.deepEqual({ title, issue, projectId: next.run.projectId, itemId: itemId ?? null, parentRunId }, { title: row.title, issue: null, projectId, itemId: null, parentRunId: parent });
  assert.deepEqual(said(next), on('second', { model: HAIKU, reason: 'next-in-turn' }));
});

// ---- The model is the start's ------------------------------------------------------------------------------------

const TEMPLATED = workflow('next-916', { inputs: [...ITEM_INPUTS, `writer_model: { type: string, default: "${OPUS}" }`], agents: [agent('a', { model: '{{ inputs.writer_model }}' })], steps: [turn('work')] });
for (const [what, text, item, expected] of /** @type {[string, string, any, any][]} */ ([
  ['an input of the item', TEMPLATED, { inputs: { writer_model: HAIKU } }, on('first', { model: HAIKU })],
  ['an input\'s default', TEMPLATED, {}, on('first')],
  ['an override of the item', oneTurn(), { agentOverrides: { a: { provider: 'codex', model: LUNA } } }, on('codex', { provider: 'codex', model: LUNA })],
  ['an override over an input', TEMPLATED, { inputs: { writer_model: HAIKU }, agentOverrides: { a: { model: 'claude-sonnet-5-5' } } }, on('first', { model: 'claude-sonnet-5-5' })],
])) {
  test(`#916 the model comes from ${what}, as at the start`, async (t) => {
    const s = await setup(t);
    s.write(text);
    await s.queue([item]);
    assert.deepEqual(said(await s.next()), expected);
    const events = await s.starts('session.message_received');
    const { provider, model } = events.find((e) => e.type === 'workflow.started').agents.a;
    const { account_id: id, choice_reason: reason } = sessionOf(events);
    assert.deepEqual({ provider, model, id, reason }, { provider: expected.provider, model: expected.model, id: expected.account.id, reason: expected.reason });
  });
}

test('#916 the model is the one of the owner\'s workspace copy when the repository\'s workflow runs', async (t) => {
  const s = await setup(t);
  const repo = makeRepo(t, {
    '.multiagent/project.yaml': 'version: 1\nworkflows:\n  - name: next-916\n    file: workflows/next-916.yaml\n    category: solo\n',
    '.multiagent/workflows/next-916.yaml': oneTurn({}, ''), // the owner's copy brings its providers
  });
  const projectId = await s.project([1], repo.dir);
  s.write(oneTurn({ provider: 'codex', model: LUNA }));
  await s.api['projects:update']({ id: projectId, patch: { preferRepositoryWorkflows: true } });
  const { file, commit } = (await s.api['workflows:list']({ projectId })).find((w) => w.origin === 'repository' && !w.error);
  await s.api['workflows:accept']({ projectId, file, commit });
  await s.queue([{}], { projectId });
  assert.deepEqual(said(await s.next()), on('codex', { provider: 'codex', model: LUNA }));
});

test('#916 a bundled workflow follows the chosen orchestrator AI', async (t) => {
  const s = await setup(t, { settings: { orchestratorProvider: 'codex' } });
  await s.queue([{ workflow: 'feature.yaml' }]);
  const next = await s.next();
  assert.deepEqual([next.provider, next.account], ['codex', { id: 'codex', name: 'Account codex' }]);
});

const ENTRY = workflow('next-916', {
  inputs: [...ITEM_INPUTS, 'entry: { type: string, default: "", starts: { revise: revise } }'],
  agents: [agent('a'), agent('b', { provider: 'codex', model: LUNA })],
  steps: [GATE, turn('draft'), turn('revise', 'b')],
});
for (const [what, inputs, expected] of /** @type {[string, any, any][]} */ ([
  ['the first one after a step with no agent', {}, on('first')],
  ['the one of the step an input starts the run at', { entry: 'revise' }, on('codex', { provider: 'codex', model: LUNA })],
])) {
  test(`#916 the agent is ${what}`, async (t) => {
    const s = await setup(t);
    s.write(ENTRY);
    await s.queue([{ inputs }]);
    assert.deepEqual(said(await s.next()), expected);
  });
}

// ---- Same choice as the start --------------------------------------------------------------------------------------

// a run picked an account and, unless it goes on, ended
async function took(s, runId, { simulated, goesOn = false }) {
  const { account } = /** @type {any} */ (await pickAccount(s.ws, { runId, provider: 'claude', model: HAIKU, simulated }));
  if (!goesOn) await releaseRun(s.ws, runId);
  return account.id;
}
// the last turn of the simulated runs is on the first account and the one of the real runs on the second
async function turns(s) {
  assert.deepEqual([await took(s, 'sim', { simulated: true }), await took(s, 'real-1', { simulated: false }), await took(s, 'real-2', { simulated: false })], ['first', 'first', 'second']);
}
// a tie in runs gives the subscription, and a run on it the prepaid account
const SHARED = { accounts: [prepaid('pre'), subscription('sub')], config: { strategy: 'smart', policy: 'subscriptions-and-api' } };
for (const [what, options, before, simulated, expected] of /** @type {[string, any, (s: any) => Promise<any>, boolean, any][]} */ ([
  ['Priority', { accounts: [subscription('first', { state: { windows: windows(95) } }), subscription('second')] }, async () => {}, true, ['second', 'below-threshold']],
  ['Alternating, on the simulated turn', { config: { strategy: 'alternating' } }, turns, true, ['second', 'next-in-turn']],
  ['Alternating, on the real turn', { config: { strategy: 'alternating' } }, turns, false, ['first', 'next-in-turn']],
  ['Smart, with no run in progress', SHARED, async () => {}, true, ['sub', 'below-threshold']],
  ['Smart, with a run in progress', SHARED, (s) => took(s, 'busy', { simulated: false, goesOn: true }), true, ['pre', 'within-limits']],
  ['Smart, where a simulated run does not count for a real one', SHARED, (s) => took(s, 'busy', { simulated: true, goesOn: true }), false, ['sub', 'below-threshold']],
])) {
  test(`#916 the forecast is what the start then picks under ${what}`, async (t) => {
    const s = await setup(t, options);
    s.write(oneTurn({ model: HAIKU }));
    await before(s);
    if (simulated) await s.queue();
    else {
      // a real item waits too; simulation-only refuses its Start, so the roadmap is written as started
      const projectId = await s.project([1]);
      await s.api['roadmap:save']({ projectId, stages: [{ name: 'One', items: [{ workflow: 'next-916.yaml', number: 1, mock: false }] }] });
      roadmaps.writeRoadmap(s.ws.backlog, projectId, { ...roadmaps.readRoadmap(s.ws.backlog, projectId), state: 'running' });
      assert.deepEqual(s.queued().map((x) => x.issue), [1], 'fixture: the real item waits for the slot');
    }
    const next = await s.next();
    assert.deepEqual([next.account.id, next.reason], expected);
    const picked = /** @type {any} */ (await pickAccount(s.ws, { runId: 'start-916', provider: next.provider, model: next.model, simulated }));
    assert.deepEqual([picked.account.id, picked.reason], expected);
  });
}

// ---- Why Smart picked it (#925) ---------------------------------------------------------------------------------------

// The contract: beside account and reason, under Smart, comparison { subscriptions: [{ accountId, window, pointsLeft, hoursLeft,
// perHour }], runs: [{ accountId, runs }] (prepaid accounts took part), missing: [accountId] (Priority decided) }, as
// domains/accounts/smart.js gives it. Absent in every other answer
const SMART = { strategy: 'smart' };
const week = (id, usedPercent, hours) => subscription(id, { state: { windows: windows(usedPercent, hours) } });
const hasComparison = (next) => Object.hasOwn(next, 'comparison');

test('#925 under Smart the answer compares the subscriptions: the points left and the time until renewal of each', async (t) => {
  const s = await setup(t, { accounts: [week('pessoal', 38, 3 + 1 / 6), week('trabalho', 70, 0.25)], config: SMART });
  s.write(oneTurn());
  await s.queue();
  const next = await s.next();
  assert.deepEqual(said(next), on('trabalho'));
  assert.equal(hasComparison(next), true, 'the answer has the comparison');
  const { subscriptions, ...others } = next.comparison;
  assert.deepEqual(others, {}, 'no prepaid account took part and no data was missing');
  const told = Object.fromEntries(subscriptions.map((x) => [x.accountId, [x.window, x.pointsLeft, Math.round(x.hoursLeft * 60)]]));
  assert.deepEqual(told, { trabalho: ['weekly', 20, 15], pessoal: ['weekly', 52, 190] });
});

test('#925 when the prepaid accounts take part the comparison has the runs in progress of each', async (t) => {
  const s = await setup(t, SHARED);
  s.write(oneTurn({ model: HAIKU }));
  await took(s, 'busy', { simulated: false, goesOn: true });
  await s.queue();
  const next = await s.next();
  assert.equal(next.account.id, 'pre');
  assert.deepEqual(next.comparison?.runs, [{ accountId: 'sub', runs: 1 }, { accountId: 'pre', runs: 0 }]);
  assert.deepEqual(next.comparison.subscriptions.map((x) => x.accountId), ['sub']);
});

test('#925 when a subscription lacks data Priority decides, and the comparison names it', async (t) => {
  const s = await setup(t, { accounts: [week('first', 10, 48), subscription('unread', { state: { windows: {} } })], config: SMART });
  s.write(oneTurn());
  await s.queue();
  const next = await s.next();
  assert.equal(next.account.id, 'first');
  assert.deepEqual(next.comparison, { subscriptions: [], missing: ['unread'] });
});

test('#925 the comparison adds no account folder, run input or agent override to the answer', async (t) => {
  const s = await setup(t, { config: SMART });
  await queuePrivate(s);
  const answer = await s.forecast();
  assert.equal(hasComparison(answer.next), true, 'the answer has the comparison');
  assertNothingPrivate(answer, s);
});

for (const [what, options, text, field] of /** @type {[string, any, string, string][]} */ ([
  ['under Priority', {}, oneTurn(), 'account'],
  ['under Alternating', { config: { strategy: 'alternating' } }, oneTurn(), 'account'],
  ['under Smart with its flag off', { config: SMART, settings: { accountsSmart: false } }, oneTurn(), 'account'],
  ['in a wait under Smart', { config: SMART, accounts: [subscription('first', { paused: true })] }, oneTurn(), 'wait'],
  ['with no forecast under Smart', { config: SMART }, workflow('next-916', { agents: [agent('a')], steps: [GATE] }), 'unavailable'],
])) {
  test(`#925 guard: there is no comparison ${what}`, async (t) => {
    const s = await setup(t, options);
    s.write(text);
    await s.queue();
    const next = await s.next();
    assert.deepEqual([Object.hasOwn(next, field), hasComparison(next)], [true, false]);
  });
}

test('#925 the channel declares the comparison, and an answer without it is valid', (t) => {
  const { service } = makeService(t);
  const { result } = service.manifest.find((e) => e.channel === 'accounts:nextRun').schema;
  const errors = (more) => validateSchema({ ok: true, next: { run: { title: 'Issue 1' }, ...more } }, result, 'result').length;
  const score = { accountId: 'a', window: 'weekly', pointsLeft: 20, hoursLeft: 0.25, perHour: 80 };
  assert.deepEqual([errors({}), errors({ comparison: { subscriptions: [score] } }), errors({ comparison: { subscriptions: [], missing: ['a'] } })], [0, 0, 0]);
  assert.equal(errors({ comparison: 'words' }) > 0, true, 'a comparison of another shape is refused');
});

// ---- Without a queue -----------------------------------------------------------------------------------------------

test('#916 with nothing queued the answer is empty', async (t) => {
  const s = await setup(t);
  assert.deepEqual(await s.forecast(), { ok: true, next: null });
});

test('#916 a run going back to work is passed over: alone it gives an empty answer, else the new run after it', async (t) => {
  const atGate = { runId: '', id: '' };
  const s = await setup(t, {
    before: async ({ api, service }) => {
      const { gates } = watchRuns(service);
      const { runId } = await api['run:start']({ file: 'fixture-service.yaml', inputs: {}, mock: true });
      await until(() => gates.has(runId));
      Object.assign(atGate, { runId, id: gates.get(runId) });
    },
  });
  s.api['approval:resolve']({ ...atGate, answer: true });
  await until(() => s.queued().some((x) => x.returning));
  assert.deepEqual(await s.forecast(), { ok: true, next: null });
  s.write(oneTurn());
  await s.queue();
  assert.deepEqual(s.queued().map((x) => x.returning), [true, false]);
  const next = await s.next();
  assert.deepEqual([next.run.issue, next.account.id], [1, 'first']);
});

// ---- Nothing eligible ------------------------------------------------------------------------------------------------

const paused = (id, more = {}) => subscription(id, { paused: true, ...more });
const blocked = (id, hours, more = {}) => subscription(id, { state: { blockedUntil: inMs(hours * HOUR) }, ...more });
const CHAIN = `["codex:${LUNA}"]`;

for (const [where, text, settings] of /** @type {[string, string, any][]} */ ([
  ['the agent\'s', oneTurn({ more: `, fallbacks: ${CHAIN}` }), {}],
  ['Settings\'', oneTurn(), { providers: { claude: { fallbacks: [`codex:${LUNA}`] } } }],
])) {
  test(`#916 with no eligible account ${where} fallback chain is tried, as at the start`, async (t) => {
    const s = await setup(t, { accounts: [paused('first'), subscription('codex', { provider: 'codex' })], settings });
    s.write(text);
    await s.queue();
    assert.deepEqual(said(await s.next()), on('codex', { provider: 'codex', model: LUNA }));
    const { account_id: id, choice_reason: reason } = sessionOf(await s.starts('session.message_received'));
    assert.deepEqual({ id, reason }, { id: 'codex', reason: 'below-threshold' });
  });
}

test('#916 with the fallbacks out too the answer is the wait the start then has', async (t) => {
  const s = await setup(t, { accounts: [blocked('first', 1), blocked('codex', 2, { provider: 'codex' })] });
  s.write(oneTurn({ more: `, fallbacks: ${CHAIN}` }));
  await s.queue();
  const { provider, model, account, wait } = await s.next();
  const back = readState(s.ws).accounts.codex.blockedUntil;
  assert.deepEqual({ provider, model, account: account ?? null, wait }, { provider: 'codex', model: LUNA, account: null, wait: { reason: 'none-eligible', nextAttempt: back } });
  const waits = (await s.starts('run.waiting_credits')).find((e) => e.type === 'run.waiting_credits');
  assert.deepEqual({ provider: waits.provider, reason: waits.reason, nextAttempt: waits.next_attempt }, { provider, ...wait });
});

test('#916 a wait with no known return has no next attempt', async (t) => {
  const s = await setup(t, { accounts: [paused('first'), paused('second')] });
  s.write(oneTurn());
  await s.queue();
  const { provider, model, account, wait } = await s.next();
  assert.deepEqual({ provider, model, account: account ?? null, wait }, { provider: 'claude', model: OPUS, account: null, wait: { reason: 'none-eligible', nextAttempt: null } });
});

// ---- No forecast possible ----------------------------------------------------------------------------------------------

function assertUnavailable(next, expected) {
  assert.deepEqual([next.account ?? null, next.wait ?? null], [null, null]);
  const { reason, message } = next.unavailable;
  assert.deepEqual([reason, typeof message, message.length > 0], [expected, 'string', true]);
}

const SIMULATED_PROVIDER = workflow('next-916', { providers: 'providers:\n  sim: { type: mock }\n', agents: [agent('a', { provider: 'sim', model: 'm' })], steps: [turn('work')] });
const NEW_INPUT = workflow('next-916', { inputs: [...ITEM_INPUTS, 'audience: { type: string, required: true }'], agents: [agent('a')], steps: [turn('work')] });
for (const [what, text, reason] of /** @type {[string, string, string][]} */ ([
  ['a workflow that no longer loads', 'apiVersion: craftorio/v1\nkind: Workflow\nagents: [ not a map\n', 'workflow-not-loaded'],
  ['a workflow with no agent that calls a model', workflow('next-916', { agents: [agent('a')], steps: [GATE] }), 'no-agent'],
  ['a provider that is no CLI of the app', SIMULATED_PROVIDER, 'no-account-provider'],
  ['a workflow that now requires an input the item lacks', NEW_INPUT, 'cannot-start'],
])) {
  test(`#916 ${what} gives the run and the reason, and the next entry is not tried`, async (t) => {
    const s = await setup(t);
    s.write(oneTurn());
    s.write(oneTurn(), 'other-916.yaml');
    await s.queue([{}, { workflow: 'other-916.yaml' }]);
    s.write(text);
    const next = await s.next();
    assert.deepEqual([next.run.title, next.run.issue], ['Issue 1', 1]);
    assertUnavailable(next, reason);
  });
}

test('#916 a child whose parent started with Accounts v2 off has no forecast', async (t) => {
  const s = await setup(t, { hold: false, on: false });
  const parent = await waitingChild(t, s);
  await s.turnOn();
  const next = await s.next();
  assert.equal(next.run.parentRunId, parent);
  assertUnavailable(next, 'parent-accounts-v2-off');
});

// ---- The start keeps its own choice --------------------------------------------------------------------------------------

test('#916 pausing the expected account before the start makes the run use, and record, another one', async (t) => {
  const s = await setup(t);
  s.write(oneTurn());
  await s.queue();
  assert.equal((await s.next()).account.id, 'first');
  const paused = await s.api['accounts:pause']({ accountId: 'first', revision: readConfig(s.ws).revision });
  assert.equal(paused.ok, true, JSON.stringify(paused));
  const { account, account_id: id } = sessionOf(await s.starts('session.message_received'));
  assert.deepEqual({ account, id }, { account: 'Account second', id: 'second' });
});

// ---- No side effect --------------------------------------------------------------------------------------------------------

test('#916 asking ten times changes no file and no turn, and starts nothing', async (t) => {
  const s = await setup(t, { config: { strategy: 'alternating' } });
  s.write(oneTurn());
  await turns(s);
  await s.queue();
  const state = () => ({ ...s.saved(), runs_folder: fs.readdirSync(s.ws.runs).sort(), active: s.api['runs:active']().map((r) => r.runId), queued: s.queued().length });
  const before = state();
  const answers = [];
  for (let i = 0; i < 10; i++) answers.push((await s.next()).account.id);
  assert.deepEqual(answers, Array(10).fill('second'));
  assert.deepEqual(state(), before);
});

test('#916 a forecast before any run has picked an account creates no accounts/runs.json', async (t) => {
  const s = await setup(t);
  s.write(oneTurn());
  await s.queue();
  assert.equal((await s.next()).account.id, 'first');
  assert.equal(fs.existsSync(s.files.runs), false);
});

// ---- Nothing private ---------------------------------------------------------------------------------------------------------

const PRIVATE = workflow('next-916', {
  inputs: [...ITEM_INPUTS, 'note: { type: string, default: "" }'], agents: [agent('a'), agent('b')], steps: [turn('work'), turn('check', 'b')],
});
// the item has an input and an override of an agent that is not the first one
async function queuePrivate(s) {
  s.write(PRIVATE);
  await s.queue([{ inputs: { note: SECRET }, agentOverrides: { b: { model: 'claude-sonnet-5-5' } } }]);
}
function assertNothingPrivate(answer, s) {
  const text = JSON.stringify(answer);
  for (const value of [SECRET, 'claude-sonnet-5-5', 'profiles-916', JSON.stringify(s.root).slice(1, -1), '"inputs"', '"agentOverrides"', '"dir"']) {
    assert.equal(text.includes(value), false, `the answer has ${value}: ${text}`);
  }
}

test('#916 the answer has no account folder, run inputs or agent overrides', async (t) => {
  const s = await setup(t);
  await queuePrivate(s);
  const answer = await s.forecast();
  assert.equal(answer.next.account.id, 'first');
  assertNothingPrivate(answer, s);
});

test('#916 the queue\'s answer and what the windows receive of it keep the start data out', async (t) => {
  const s = await setup(t);
  /** @type {any[]} */
  const pushed = [];
  s.service.events.on('runs:queue-changed', (queue) => pushed.push(queue));
  await queuePrivate(s);
  await until(() => pushed.some((queue) => queue.queued.length > 0));
  for (const queue of [s.api['runs:queue'](), ...pushed]) assertNothingPrivate(queue, s);
});

// ---- Refusal and errors ----------------------------------------------------------------------------------------------------------

test('#916 with Accounts v2 off the channel is refused as the other account channels, and creates no file', async (t) => {
  const s = await setup(t, { on: false });
  s.write(oneTurn());
  await s.queue();
  const { ok, reason, message, next } = await s.forecast();
  assert.deepEqual({ ok, reason, next }, { ok: false, reason: 'accounts-v2-off', next: undefined });
  assert.equal(typeof message === 'string' && message.length > 0, true, 'a message');
  assert.equal(fs.existsSync(path.dirname(s.files.config)), false);
});

for (const name of ['config', 'state', 'runs']) {
  test(`#916 a damaged ${name}.json is an error with the file's name, and is left as it is`, async (t) => {
    const s = await setup(t);
    s.write(oneTurn());
    await s.queue();
    assert.equal((await s.next()).account.id, 'first');
    fs.writeFileSync(s.files[name], '{ "damaged');
    await assert.rejects(s.forecast(), new RegExp(`${name}\\.json`));
    assert.equal(textOf(s.files[name]), '{ "damaged');
  });
}
