// #975: the minute check of the automatic retrospectives (service/channels/nightwatch.js checkRetrospectives) does not
// hold the engine: a finding over the daily cap (#785) waits without its run's log being read, and the logs of the
// findings that may start are read while the channels answer. Checked by order and by count, never by a clock.
// #983: a finding that waits for budget or for a model's price costs nothing while nothing changes, and is asked about
// again when something that could let it start does (service/retrospective-wake.js). The reads of the recorded runs are
// counted in the index (node:sqlite), on the engine's thread, whoever asks for them.
// No run starts: the check is given a startWorkflowRun that only notes what it was asked, and CRAFTORIO_SIMULATION_ONLY
// stays on (only the check's own question, simulation.simulationOnly(), is answered "no", or it would not run at all).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { StatementSync } = require('node:sqlite');
const runs = require('../../domains/run/runs');
const learnings = require('../../domains/agents/learnings-inbox');
const localUsage = require('../../domains/local/local-usage');
const { setNightWatch } = require('../../domains/oracle/oracle-actions');
const { writeSettings } = require('../../domains/workspace/settings');
const { loadWorkflow } = require('../../engine/run/load');
const simulation = require('../../engine/simulation');
const createBudget = require('../../service/areas/budget');
const createUsage = require('../../service/areas/usage');
const createNightwatch = require('../../service/channels/nightwatch');
const createSkills = require('../../service/channels/skills');
const { BUNDLED_WORKFLOWS_DIR } = require('../../service/common');
const { makeService, untilTrue } = require('./helpers');

const FINDINGS = 4;
const PER_DAY = 5;
// more than one: a single turn of the event loop between two blocking reads is not enough
const ANSWERS = 5;
const HOUR = 3600e3;
const DAY = 24 * HOUR;
// #983: the waiting findings of the measured engine
const WAITING = 12;
const NO_ROOM = { claude: { monthlyUsd: 0.0001 } };
// channels/nightwatch.js REGRESSION_DELAY_MS: how long after a run's end it is looked at
const AFTER_END_MS = 10e3;

const turn = () => new Promise((resolve) => { setImmediate(resolve); });
const sourceId = (i) => `source-${i}`;

// a finished run whose log has a failed step and `lines` lines of streamed output; costUsd: what it spent
function writeRun(ws, runId, lines, costUsd = 0) {
  const dir = path.join(ws.runs, runId);
  const at = (ms) => new Date(Date.now() - 2 * HOUR + ms).toISOString();
  const events = [
    { type: 'workflow.started', run_id: runId, workflow: 'feature', file: 'feature.yaml', mock: false, inputs: {}, ts: at(0) },
    { type: 'step.started', step_id: 'suite', visit: 1, ts: at(1) },
    ...Array.from({ length: lines }, (_, i) => ({ type: 'session.stream', session_id: 's', turn: 1, ts: at(2), item: { kind: 'text', text: `line ${i} ${'x'.repeat(200)}` } })),
    { type: 'step.finished', step_id: 'suite', visit: 1, error: 'exit 1', output: { status: 'fail' }, ts: at(3) },
    { type: 'workflow.finished', status: 'success', ts: at(4) },
  ];
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'events.jsonl'), `${events.map((e) => JSON.stringify(e)).join('\n')}\n`);
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify({
    run_id: runId, workflow: 'feature', status: 'success', mock: false, inputs: {}, progress: [],
    sessions: costUsd ? [{ provider: 'claude', model: 'claude-opus-5-5', turns: 1, tokens: { input: 1, output: 1 }, cost_usd: costUsd }] : [],
    child_runs: [], local_merge: null, started_at: at(0), finished_at: at(4), duration_ms: 4,
  }));
}

// `findings` deferred findings, one per recorded run, and `started` retrospectives started in the last 24 h;
// `priced: false`: the retrospective's model has no known price, so no budget lets one start; `inbox`: more of its file;
// `spentUsd`: what each recorded run spent; `refuse`: how many starts are refused, as with no free run slot
// → { api, ws, ctx, model, starts: the runs whose retrospective was asked for, check(): what the engine does every minute }
function setup(t, { started, lines = 5, findings = FINDINGS, priced = true, settings = {}, inbox = {}, spentUsd = 0, refuse = 0 }) {
  const { service, api } = makeService(t);
  const ws = service.workspace();
  for (let i = 0; i < findings; i++) writeRun(ws, sourceId(i), lines, spentUsd);
  // without a price the estimate is infinite and no finding ever starts
  const { model } = loadWorkflow(path.join(BUNDLED_WORKFLOWS_DIR, 'retrospective.yaml')).agents.retro;
  writeSettings(ws, { retrospectives: { mode: 'on' }, prices: priced ? { [model]: { input: 1, output: 1 } } : {}, ...settings });
  runs.listRuns(ws.runs); // indexed, as in an engine that is already running
  fs.writeFileSync(path.join(ws.root, 'learnings-inbox.json'), JSON.stringify({
    items: [],
    retrospectiveSince: Date.now() - HOUR,
    retrospectiveScan: { since: Date.now() - HOUR, failures: [], unreadIds: [] },
    occurrences: Array.from({ length: started }, (_, i) => ({ key: JSON.stringify(['repeat', 'feature', `earlier-${i}`]), runId: `earlier-${i}`, pending: false, cost: 0, tokens: 0, queuedAt: Date.now() - HOUR })),
    deferred: Array.from({ length: findings }, (_, i) => ({ kind: 'repeat', workflow: 'feature', step: `suite-${i}`, runId: sourceId(i), focus: 'The suite step failed.' })),
    ...inbox,
  }));
  const starts = [];
  /** @type {any} */
  const ctx = {
    ws, events: new EventEmitter(), activeRuns: () => [], active: new Map(), host: { cliHome: path.join(ws.root, 'cli-home') },
    startWorkflowRun: async ({ automaticRetrospective }) => {
      if (refuse-- > 0) throw new Error('A workflow is already running');
      starts.push(automaticRetrospective.trigger.runId);
      return { runId: `retrospective-${starts.length}` };
    },
  };
  Object.assign(ctx, createBudget(ctx), createUsage(ctx));
  t.mock.method(simulation, 'simulationOnly', () => false);
  let check;
  const timers = t.mock.method(globalThis, 'setInterval', (fn) => { check = fn; return { unref() {} }; });
  createNightwatch(ctx);
  timers.mock.restore();
  return { api, ws, ctx, model, starts, check };
}

test('#975 findings over the daily cap read no run log, and start once the cap allows', async (t) => {
  const { ws, starts, check } = setup(t, { started: PER_DAY });
  const read = t.mock.method(fs, 'readFileSync');
  const logsRead = () => read.mock.calls.map((c) => path.relative(ws.runs, String(c.arguments[0])).split(path.sep)).filter(([, file]) => file === 'events.jsonl').map(([id]) => id);
  for (let minute = 0; minute < 3; minute++) {
    check();
    for (let i = 0; i < 20; i++) await turn();
  }
  assert.deepEqual(starts, [], 'the cap is reached');
  assert.deepEqual(logsRead(), [], 'each minute read the whole log of every finding that cannot start');
  writeSettings(ws, { retrospectives: { perDay: 100 } });
  // the logs are read in a worker: as many checks as it takes, a minute at most
  for (const end = Date.now() + 60e3; starts.length < FINDINGS && Date.now() < end;) { check(); await turn(); }
  assert.deepEqual([...starts].sort(), Array.from({ length: FINDINGS }, (_, i) => sourceId(i)), 'kept, and started when the cap allows');
});

test('#975 projects:list answers while the logs of the findings that may start are read', async (t) => {
  const { api, starts, check } = setup(t, { started: 0, lines: 3000 });
  let answers = 0;
  const errors = t.mock.method(console, 'error', () => {});
  check();
  // a check that failed says so in the log and starts nothing: the loop ends there
  while (starts.length < FINDINGS && !errors.mock.callCount()) {
    await turn();
    await api['projects:list']();
    if (starts.length < FINDINGS) answers++;
  }
  assert.deepEqual(errors.mock.calls.map((c) => c.arguments.join(' ')), []);
  assert.equal(starts.length, FINDINGS);
  assert.ok(answers >= ANSWERS, `projects:list answered ${answers} time(s) while the logs were read: the engine was blocked until it ended`);
});

// what is read from now on of every recorded run: on this thread, the summaries (the usage) and the run list (its ids, or
// its rows at once);
// baselines: how often the month's usage was computed, in the worker
function countRunReads(t) {
  const all = t.mock.method(StatementSync.prototype, 'all');
  const baseline = t.mock.method(localUsage, 'budgetBaselineAsync');
  const reads = (sql) => all.mock.calls.filter((c) => sql.test(/** @type {any} */ (c.this).sourceSQL)).length;
  return () => ({ usage: reads(/\bsummary\b.* FROM runs\b/), runList: reads(/^SELECT run_id\b.* FROM runs$/), baselines: baseline.mock.callCount() });
}

// one minute's check, until it ended
async function minute({ ctx, check }) {
  check();
  await ctx.checkRetrospectives();
}

// the engine with WAITING findings that its first check left waiting
async function waiting(t, options) {
  const engine = setup(t, { started: 0, findings: WAITING, ...options });
  const errors = t.mock.method(console, 'error', () => {});
  await minute(engine);
  assert.deepEqual(errors.mock.calls.map((c) => c.arguments.join(' ')), []);
  assert.deepEqual(engine.starts, [], 'none may start yet');
  return engine;
}

// `count` findings start with no minute check, and what started them ended (nothing is left at work in the workspace)
async function startsAlone({ ctx, starts }, count = 1) {
  await untilTrue(() => starts.length >= count);
  await ctx.checkRetrospectives();
}

// the clock stands at noon, so that "today" and "24 hours later" never depend on when the test runs
function atNoon(t) {
  const noon = new Date();
  noon.setUTCHours(12, 0, 0, 0);
  t.mock.timers.enable({ apis: ['Date'], now: noon });
  return (/** @type {number} */ ms) => t.mock.timers.setTime(+noon + ms);
}

test('#983 the findings waiting for budget share one baseline of the usage, computed off the engine\'s thread', async (t) => {
  const reads = countRunReads(t);
  await waiting(t, { settings: { budgets: NO_ROOM } });
  assert.deepEqual({ usage: reads().usage, baselines: reads().baselines }, { usage: 0, baselines: 1 }, `${WAITING} waiting findings, one check`);
});

for (const [why, options] of /** @type {[string, any][]} */ ([
  ['budget', { settings: { budgets: NO_ROOM } }],
  ['a price', { priced: false }],
  ['a place in the daily cap', { started: PER_DAY }],
])) {
  test(`#983 a minute in which nothing changed reads no run and no usage for the findings waiting for ${why}`, async (t) => {
    const engine = await waiting(t, options);
    const reads = countRunReads(t);
    for (let i = 0; i < 3; i++) await minute(engine);
    assert.deepEqual(reads(), { usage: 0, runList: 0, baselines: 0 }, 'reads of every recorded run in 3 minutes without a change');
    assert.deepEqual(engine.starts, []);
  });
}

test('#983 a budget raised on the Usage screen starts a waiting finding, with no minute check', async (t) => {
  const engine = await waiting(t, { settings: { budgets: NO_ROOM } });
  await engine.ctx.setBudget({ provider: 'claude', budget: { monthlyUsd: 1000 } });
  await startsAlone(engine);
});

test('#983 a price saved on the Usage screen starts a waiting finding, with no minute check', async (t) => {
  const engine = await waiting(t, { priced: false });
  await engine.ctx.setPrice({ model: engine.model, price: { input: 1, output: 1 } });
  await startsAlone(engine);
});

test('#983 a place the rolling daily cap frees starts one waiting finding, and only one', async (t) => {
  const clock = atNoon(t);
  // one started 23 h ago, the others 1 h ago: one place an hour from now, on the same day
  const startedAt = (i) => ({ key: JSON.stringify(['repeat', 'feature', `earlier-${i}`]), runId: `earlier-${i}`, pending: false, cost: 0, tokens: 0, queuedAt: Date.now() - (i ? 1 : 23) * HOUR });
  const engine = await waiting(t, { inbox: { occurrences: Array.from({ length: PER_DAY }, (_, i) => startedAt(i)) } });
  clock(HOUR / 2);
  await minute(engine);
  assert.deepEqual(engine.starts, []);
  clock(HOUR);
  await minute(engine);
  await minute(engine);
  assert.equal(engine.starts.length, 1);
});

test('#983 the next day\'s budget starts a waiting finding', async (t) => {
  const clock = atNoon(t);
  const engine = await waiting(t, { settings: { budget: { dailyUsd: 5 } }, spentUsd: 5 });
  clock(6 * HOUR);
  await minute(engine);
  assert.deepEqual(engine.starts, [], 'the same day');
  clock(DAY);
  await minute(engine);
  assert.ok(engine.starts.length > 0);
});

test('#983 a reservation released starts the finding it left no budget for', async (t) => {
  const other = { kind: 'repeat', workflow: 'feature', step: 'earlier', runId: 'earlier', focus: '' };
  const engine = await waiting(t, {
    settings: { budgets: { claude: { monthlyUsd: 10 } } },
    inbox: { occurrences: [{ key: learnings.triggerKey(other), runId: other.runId, pending: true, cost: 10, tokens: 0, queuedAt: Date.now() }] },
  });
  learnings.releaseRetrospective(engine.ws.root, other);
  await minute(engine);
  assert.ok(engine.starts.length > 0);
});

test('#983 a proposal dismissed starts the finding of the same step that waited for it, with no minute check', async (t) => {
  const trigger = { kind: 'repeat', workflow: 'feature', step: 'suite-0', runId: 'earlier', focus: '' };
  const engine = await waiting(t, {
    findings: 1,
    inbox: {
      items: [{ id: 'open', file: 'skills/x/SKILL.md', diff: '', evidence: { runId: 'earlier', lines: [] }, trigger, state: 'proposed', weakensChecks: false }],
      occurrences: [{ key: learnings.triggerKey(trigger), runId: 'earlier', pending: false, cost: 0, tokens: 0, linked: ['open'], queuedAt: Date.now() - 2 * DAY }],
    },
  });
  /** @type {any} */ (createSkills(engine.ctx).find((c) => c.channel === 'skills:dismissLearning')).fn({ id: 'open' });
  await startsAlone(engine);
  assert.deepEqual(engine.starts, [sourceId(0)]);
});

test('#983 only at night: the findings start once the Night watch does; on: as soon as the mode is saved', async (t) => {
  const engine = await waiting(t, { settings: { retrospectives: { mode: 'night', perDay: 1 } } });
  setNightWatch(engine.ws.oracle, { on: true, until: new Date(Date.now() + HOUR).toISOString(), by: 'test' });
  await minute(engine);
  assert.equal(engine.starts.length, 1);
  setNightWatch(engine.ws.oracle, { on: false });
  writeSettings(engine.ws, { retrospectives: { perDay: 2 } });
  await minute(engine);
  assert.equal(engine.starts.length, 1, 'the Night watch is off again');
  engine.ctx.events.emit('settings:changed', writeSettings(engine.ws, { retrospectives: { mode: 'on' } }));
  await startsAlone(engine, 2);
  assert.equal(engine.starts.length, 2);
});

test('#983 the runs that end are looked at once, with one new baseline, however many end together', async (t) => {
  const engine = await waiting(t, { settings: { budgets: NO_ROOM } });
  const later = [];
  const real = setTimeout;
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...rest) => (ms === AFTER_END_MS ? { unref: () => later.push(fn) } : real(fn, ms, ...rest)));
  for (const id of ['ended-1', 'ended-2']) {
    writeRun(engine.ws, id, 5);
    runs.indexRun(engine.ws.runs, id); // as areas/index-db.js does as it ends
    engine.ctx.events.emit('run:event', { type: 'workflow.finished', run_id: id, summary: { workflow: 'feature' } });
  }
  assert.equal(later.length, 2);
  const reads = countRunReads(t);
  for (const fn of later) fn();
  await engine.ctx.checkRetrospectives();
  for (let i = 0; i < 3; i++) await minute(engine);
  assert.deepEqual(reads(), { usage: 0, runList: 1, baselines: 1 });
});

test('#983 a start that was refused is tried again a minute later, and the finding is not lost', async (t) => {
  const clock = atNoon(t);
  const engine = setup(t, { started: 0, findings: 1, refuse: 1 });
  t.mock.method(console, 'error', () => {});
  await minute(engine);
  await minute(engine);
  assert.deepEqual(engine.starts, [], 'not before its time');
  clock(60e3);
  await minute(engine);
  assert.deepEqual(engine.starts, [sourceId(0)]);
});

test('#983 a run whose log could not be read is looked at again once it can be', async (t) => {
  const engine = await waiting(t, { findings: 1, priced: false });
  const log = path.join(engine.ws.runs, 'cut', 'events.jsonl');
  writeRun(engine.ws, 'cut', 5);
  const whole = fs.readFileSync(log, 'utf8');
  // it ended just now, and the line of its end is not in its log yet
  const summary = path.join(engine.ws.runs, 'cut', 'summary.json');
  fs.writeFileSync(summary, JSON.stringify({ ...JSON.parse(fs.readFileSync(summary, 'utf8')), finished_at: new Date().toISOString() }));
  fs.writeFileSync(log, whole.split('\n').slice(0, 2).join('\n'));
  runs.indexRun(engine.ws.runs, 'cut');
  const unread = () => learnings.readRetrospectiveScan(engine.ws.root)?.unreadIds;
  await minute(engine);
  await minute(engine);
  assert.deepEqual(unread(), ['cut']);
  const reads = countRunReads(t);
  await minute(engine);
  assert.equal(reads().runList, 0, 'only its own log is read again');
  fs.writeFileSync(log, whole);
  await minute(engine);
  assert.deepEqual(unread(), []);
});
