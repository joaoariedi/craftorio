// #896: every turn the engine starts outside a run (the Product Owner, the Oracle, the supervisor, the
// mockup designer, the documents' writer) runs on the provider's first enabled account of Settings, as a run's
// turns do, never on a disabled one; a conversation starts again when its account changes.
// Seam: each caller's own function with the service open on a scratch workspace (its Settings are the accounts
// followed), and the Claude CLI replaced by test/fixtures/fake-claude-account.js, which records the config
// folder it would sign in from (no model call).
// The set-up is the reported one: the CLI's default folder (~/.claude of a scratch home) is signed in to the
// disabled account, and the engine has no CLAUDE_CONFIG_DIR.
// The choice itself (order, limits, refusals): test/platform/turn-account.test.js.
require('../../domains/run').useRunComposition(); // #499: the retrospective test starts a run
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const workspace = require('../../domains/workspace/workspace');
const { PROVIDERS } = require('../../domains/workflow/workflow-builder');
const { makeService, roadmapProject } = require('./helpers');

const FAKE = path.join(__dirname, '..', 'fixtures', 'fake-claude-account.js');
const ROOT = path.join(__dirname, '..', '..', '..', '..');
const SKILLS = path.join(ROOT, 'skills');
const MODEL = 'claude-opus-5-5';
const installed = () => true;

function setEnv(t, vars) {
  for (const [k, v] of Object.entries(vars)) {
    const saved = process.env[k];
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
    t.after(() => { if (saved === undefined) delete process.env[k]; else process.env[k] = saved; });
  }
}

// Account B disabled in the CLI's default folder and listed first, accounts A (enabled) and C in their own
// folders. `turns(ask)`: the CLI turns `ask` started, each with the `account` it ran on.
async function setUp(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'turn-account-896-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dirs = { 'Claude A': path.join(home, 'account-a'), 'Claude B': path.join(home, '.claude'), 'Claude C': path.join(home, 'account-c') };
  for (const dir of Object.values(dirs)) fs.mkdirSync(dir);
  const { service, api } = makeService(t);
  const ws = service.workspace();
  const enable = (...names) => workspace.writeSettings(ws, {
    providers: { claude: { accounts: ['Claude B', 'Claude A', 'Claude C'].map((name) => ({ name, dir: dirs[name], enabled: names.includes(name) })) } },
  });
  enable('Claude A');

  const record = path.join(home, 'calls.jsonl');
  const fake = { command: process.execPath, args: [FAKE, '--record', record] };
  const real = { command: PROVIDERS.claude.command, args: PROVIDERS.claude.args };
  t.after(() => Object.assign(PROVIDERS.claude, real));
  Object.assign(PROVIDERS.claude, fake);
  // the "CLI" is node + a fake that calls no model: lift the simulation-only guard for this test
  setEnv(t, { HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: undefined, CRAFTORIO_SIMULATION_ONLY: undefined });

  const turns = async (ask) => {
    fs.rmSync(record, { force: true });
    // the fake's answer fits no schema: a caller that wants one fails after its turns
    const out = await Promise.resolve().then(ask).catch((e) => e);
    assert.ok(fs.existsSync(record), `the turn reached the CLI: ${out?.message?.text || out?.message}`);
    return fs.readFileSync(record, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
      .map((c) => ({ ...c, account: Object.keys(dirs).find((name) => dirs[name] === c.configDir) || c.configDir }));
  };
  const limit = (name) => fs.writeFileSync(path.join(dirs[name], 'limit'), `Claude AI usage limit reached|${Math.floor(Date.now() / 1000) + 3600}`);
  return { api, ws, home, dirs, enable, limit, turns, fake };
}

// ---- which account each caller's CLI gets ---------------------------------------------------------------

const BRIDGE = { start: async () => ({ url: 'http://127.0.0.1:9', token: 'test-token-896' }) };
function supervisorChat(s) {
  return require('../../domains/supervisor/supervisor-chat').createSupervisorChat({
    dir: () => path.join(s.home, 'supervisor'), tools: () => [], bridge: BRIDGE, mcpCommand: () => ({ command: process.execPath, args: ['-e', ''], env: {} }),
    skillsDirs: () => [SKILLS], resolveCommand: installed, refuseReal: () => {},
  });
}

// a finished run whose workflow names its own Claude provider
function recordedRun(s) {
  const runDir = path.join(s.home, 'run');
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'events.jsonl'), `${JSON.stringify({ type: 'workflow.started', file: 'analyzed-896.yaml' })}\n`);
  fs.writeFileSync(path.join(s.ws.workflows, 'analyzed-896.yaml'), JSON.stringify({ providers: { claude: { type: 'claude-code', ...s.fake } }, steps: [] }));
  return runDir;
}

// the watch of a live run: `ask(question)` resolves when its answer is posted
function watchOf(t, s) {
  const runDir = recordedRun(s);
  const watches = require('../../fronts/build/domains/supervisor-watch').createWatches({
    events: new EventEmitter(), liveRun: () => ({ mock: false, runDir, wf: { metadata: { name: 'W' } } }), runFolder: () => runDir,
    workflowDirs: () => s.ws.workflows, skillsDirs: () => [SKILLS], resolveCommand: installed, batchMs: 60000,
  });
  t.after(() => watches.stop('r1'));
  const idle = async () => {
    const deadline = Date.now() + 20000;
    while (watches.state('r1').busy) {
      assert.ok(Date.now() < deadline, 'the watch answered');
      await new Promise((r) => { setTimeout(r, 10); });
    }
  };
  return { watches, start: () => { watches.start('r1'); return idle(); }, ask: (q) => { watches.ask('r1', q); return idle(); } };
}

function designer(s) {
  const { createScreen } = require('../../fronts/plan/domains/mockups');
  const { designerTurn, reviewTurn } = require('../../fronts/plan/domains/mockup-designer');
  const { slug } = createScreen(s.ws.root, 'p1', { title: 'Home', html: '<!doctype html><html><body><main data-mid="m1">Home</main></body></html>' });
  const payload = (message) => require('@craftorio/shared/mockup-model').buildChatMessage({ mockup: slug, version: '', message });
  return {
    ask: (message) => designerTurn({ workspace: s.ws.root, projectId: 'p1', slug, payload: payload(message), model: MODEL, skillsDirs: [SKILLS] }),
    review: () => reviewTurn({ workspace: s.ws.root, projectId: 'p1', slug, model: MODEL }),
    chat: () => require('../../fronts/plan/domains/mockups').readChat(s.ws.root, 'p1', slug).map((m) => m.text),
  };
}

const CALLERS = {
  'the Product Owner': async (t, s) => {
    const project = await roadmapProject(s.api, s.ws, t, [1, 2], 'turn-account-896');
    return () => s.api['po:ask']({ projectId: project.id, question: 'Analyze the backlog', mock: false, mode: 'plan', attachments: [], issues: [] });
  },
  'the refactor ranking and the file split': (t, s) => () => require('../../domains/refactor/refactor-priority').readOnlyTurn({
    data: 'The data.', folder: s.home, agent: { model: MODEL }, skillsDirs: [SKILLS], resolveCommand: installed, skills: [], rules: 'The rules.', schema: {}, stepId: 'rank', timeoutMs: 60000,
  }),
  'the Oracle': (t, s) => () => s.api['oracle:ask']({ question: 'What happened today?', mock: false }),
  'the supervisor chat': (t, s) => () => supervisorChat(s).ask({ question: 'Where am I?', mock: false }),
  'the run analysis': (t, s) => () => require('../../domains/supervisor/supervisor').analyzeRun({
    runDir: recordedRun(s), question: 'Why?', workflowsDir: s.ws.workflows, skillsDirs: [SKILLS], resolveCommand: installed,
  }),
  'the sessions report': (t, s) => () => require('../../domains/supervisor/supervisor').analyzeSessions({
    report: 'No session.', from: '2026-12-01', to: '2026-12-15', scope: 'runs', reportsDir: path.join(s.home, 'reports'), skillsDirs: [SKILLS], resolveCommand: installed, provider: PROVIDERS.claude,
  }),
  'the supervisor watch': (t, s) => watchOf(t, s).start,
  'the mockup designer': (t, s) => { const d = designer(s); return () => d.ask('Bigger title'); },
  'the mockup review': (t, s) => designer(s).review,
  'the documents\' Join both': (t, s) => () => require('../../fronts/plan/domains/docs-join').proposeJoin({
    conflict: { section: 'S', mine: { text: 'Mine.' }, theirs: { text: 'Theirs.', author: 'Ana' } }, cwd: s.home, model: MODEL,
  }),
};

for (const [name, caller] of Object.entries(CALLERS)) {
  test(`#896 ${name} runs on the enabled account, not on the disabled one the CLI is signed in to`, { timeout: 60000 }, async (t) => {
    const s = await setUp(t);
    const ask = await caller(t, s);
    const turns = await s.turns(ask);
    assert.deepEqual([...new Set(turns.map((c) => c.account))], ['Claude A']);
    for (const c of turns) assert.equal(`${c.prompt}\n${c.argv.join('\n')}`.includes(s.dirs['Claude A']), false, 'the account folder is in the environment only');
  });
}

test('#896 the engine\'s own CLAUDE_CONFIG_DIR naming the disabled account changes nothing', { timeout: 60000 }, async (t) => {
  const s = await setUp(t);
  setEnv(t, { CLAUDE_CONFIG_DIR: s.dirs['Claude B'] });
  const turns = await s.turns(() => s.api['oracle:ask']({ question: 'What happened today?', mock: false }));
  assert.deepEqual(turns.map((c) => c.account), ['Claude A']);
});

test('#896 with no account registered a turn uses the CLI\'s own folder, and its conversation goes on', { timeout: 60000 }, async (t) => {
  const s = await setUp(t);
  workspace.writeSettings(s.ws, { providers: {} });
  const ask = () => s.api['oracle:ask']({ question: 'What happened today?', mock: false });
  const [first] = await s.turns(ask);
  const [second] = await s.turns(ask);
  assert.deepEqual([first.configDir, second.configDir, second.resumed], [path.join(s.home, '.claude'), path.join(s.home, '.claude'), first.session]);
});

test('#896 every account disabled: the Oracle answers that Settings has none enabled, and no CLI starts', { timeout: 60000 }, async (t) => {
  const s = await setUp(t);
  s.enable();
  const out = await s.api['oracle:ask']({ question: 'What happened today?', mock: false });
  assert.match(out.message.text, /account is disabled in Settings/);
  assert.equal(fs.existsSync(s.fake.args[2]), false, 'the CLI did not start');
});

// ---- a conversation and its account ---------------------------------------------------------------------

// `ask(question)` is one turn of the conversation; `opening` is in the prompt of a new one only; `history()`
// the questions the person still sees; `forget(state)` leaves the saved session as a version before #896 did
const oracleState = (s) => path.join(s.ws.root, 'oracle', 'state.json');
const CONVERSATIONS = {
  'the Oracle': (t, s) => ({
    ask: (question) => s.api['oracle:ask']({ question, mock: false }),
    opening: /Where the conversation stands/, saved: oracleState(s),
    history: () => fs.readFileSync(path.join(s.ws.root, 'oracle', 'messages.jsonl'), 'utf8'),
  }),
  'the supervisor chat': (t, s) => {
    const chat = supervisorChat(s);
    return { ask: (question) => chat.ask({ question, mock: false }), opening: /How you supervise a run/, saved: path.join(s.home, 'supervisor', 'chat.json'), history: () => JSON.stringify(chat.history()) };
  },
  'the supervisor watch': (t, s) => {
    const w = watchOf(t, s);
    let on = false;
    return {
      // the first question comes after the watch's greeting, its first turn
      ask: async (q) => { if (!on) { on = true; await w.start(); } await w.ask(q); },
      opening: /You are watching this workflow run live/, saved: null, history: () => JSON.stringify(w.watches.state('r1').messages),
    };
  },
  'the mockup designer': (t, s) => {
    const d = designer(s);
    return { ask: d.ask, opening: /Handoff note/, saved: path.join(s.ws.root, 'mockups', 'p1', 'chat', 'home.session.json'), history: () => d.chat().join('\n') };
  },
};

for (const [name, conversation] of Object.entries(CONVERSATIONS)) {
  test(`#896 ${name} resumes on the same account and starts again when Settings enables another one`, { timeout: 60000 }, async (t) => {
    const s = await setUp(t);
    const c = conversation(t, s);
    const first = (await s.turns(() => c.ask('Question one'))).at(-1);
    const [second] = await s.turns(() => c.ask('Question two'));
    assert.deepEqual([second.account, second.resumed], ['Claude A', first.session]);
    s.enable('Claude C');
    const third = await s.turns(() => c.ask('Question three'));
    assert.deepEqual(third.map((x) => [x.account, x.resumed]), [['Claude C', null]]);
    assert.match(third[0].prompt, c.opening);
    const [fourth] = await s.turns(() => c.ask('Question four'));
    assert.deepEqual([fourth.account, fourth.resumed], ['Claude C', third[0].session]);
    for (const q of ['one', 'two', 'three', 'four']) assert.ok(c.history().includes(`Question ${q}`), `question ${q} is still in the chat`);
  });

  test(`#896 ${name} past the account's limit asks again in a new conversation on the next one`, { timeout: 60000 }, async (t) => {
    const s = await setUp(t);
    s.enable('Claude A', 'Claude C');
    const c = conversation(t, s);
    const first = (await s.turns(() => c.ask('Question one'))).at(-1);
    s.limit('Claude A');
    const turns = await s.turns(() => c.ask('Question two'));
    assert.deepEqual(turns.map((x) => [x.account, x.resumed]), [['Claude A', first.session], ['Claude C', null]]);
    assert.match(turns[1].prompt, c.opening);
    assert.ok(turns[1].prompt.includes('Question two'));
    const [next] = await s.turns(() => c.ask('Question three'));
    assert.deepEqual([next.account, next.resumed], ['Claude C', turns[1].session], 'the limit is remembered, the conversation goes on');
  });
}

for (const name of ['the Oracle', 'the supervisor chat', 'the mockup designer']) {
  test(`#896 ${name} starts again when its saved session has no account recorded`, { timeout: 60000 }, async (t) => {
    const s = await setUp(t);
    const c = CONVERSATIONS[name](t, s);
    await s.turns(() => c.ask('Question one'));
    const { account, ...before } = JSON.parse(fs.readFileSync(c.saved, 'utf8'));
    assert.equal(account, 'Claude A');
    fs.writeFileSync(c.saved, JSON.stringify(before));
    const [next] = await s.turns(() => c.ask('Question two'));
    assert.deepEqual([next.account, next.resumed], ['Claude A', null]);
  });
}

// ---- runs ------------------------------------------------------------------------------------------------

test('#896 an automatic retrospective, a run, still opens its session on the enabled account', { timeout: 60000 }, async (t) => {
  const s = await setUp(t);
  setEnv(t, { CRAFTORIO_SIMULATION_ONLY: '1' });
  const { WorkflowRun } = require('../../engine/workflow');
  const { runOptionsFromSettings } = require('../../engine/run-settings');
  fs.mkdirSync(path.join(s.ws.runs, 'analyzed'), { recursive: true });
  fs.writeFileSync(path.join(s.ws.runs, 'analyzed', 'events.jsonl'), '{"type":"workflow.started","workflow":"feature"}\n');
  const run = new WorkflowRun({
    ...runOptionsFromSettings({ settings: workspace.readSettings(s.ws), ws: s.ws, mock: true }),
    file: path.join(ROOT, 'workflows', 'retrospective.yaml'), runsDir: s.ws.runs, inputs: { run_id: 'analyzed' }, mock: true,
    mockSequences: { answers: { analyze: [{ text: '# Retrospective\nNothing to change.', proposals: [] }] } },
    retrospectiveTrigger: { kind: 'repeat', workflow: 'feature', step: 'develop', runId: 'analyzed', focus: 'refused Bash calls' },
    admitRetrospective: async () => true,
  });
  const accounts = [];
  run.on('event', (ev) => { if (ev.type === 'session.message_sent' && ev.step_id === 'analyze') accounts.push(run.sessions.get(ev.session_id).account); });
  await run.start();
  assert.deepEqual(accounts, ['Claude A']);
});
