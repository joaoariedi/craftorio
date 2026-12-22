// #645: the line of a machine-wide slot (packages/engine/engine/machine-slot.js): the turns go in the order
// the waiting processes arrived, a place left behind never blocks, and a wait says its place and who is
// ahead. A run's side (engine/suite-slot.js): what its log and `suiteWait` say, and the place a recovered run
// keeps. Real processes are test/fixtures/slot-waiter.js; dir is a temp folder in every test, and inherit: ''
// because the suite running these tests may itself hold the `suite` slot.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { acquireSlot, acquireSlotSync, lineText, slotFile, slotLine, tryTake } = require('../../engine/machine-slot');
const { slotAsksFromEvents, suiteSlotOption, suiteSlotRun } = require('../../engine/suite-slot');
const { WorkflowRun } = require('../../engine/workflow');

const SLOT = 'suite';
const WAITER = path.join(__dirname, '..', 'fixtures', 'slot-waiter.js');

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slot-line-645-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}
const take = (dir, holder, opts = {}) => acquireSlot(SLOT, { dir, holder, inherit: '', pollMs: 10, waitMs: 5000, ...opts });
const holders = (dir) => slotLine(SLOT, { dir }).map((p) => p.holder);
async function until(what, ok) {
  const deadline = Date.now() + 20000;
  while (!ok()) {
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

// a waiting process: { child, ended }
function waiter(t, dir, holder, { log = path.join(dir, 'turns.log'), holdMs = 30 } = {}) {
  const child = spawn(process.execPath, [WAITER, dir, holder, log, String(holdMs)], { stdio: 'ignore' });
  const ended = new Promise((resolve) => child.on('exit', resolve));
  t.after(() => { child.kill('SIGKILL'); return ended; });
  return { child, ended };
}
const turns = (dir) => fs.readFileSync(path.join(dir, 'turns.log'), 'utf8').trim().split('\n');

// a place in the line as another process leaves it
function leavePlace(dir, { number = 1, token = 'abcd', touchedAgoMs = 0, ...data }) {
  const file = path.join(dir, `${SLOT}.${number}-${token}.wait`);
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid, host: os.hostname(), asked: Date.now() - 60e3, holder: 'left', ...data }));
  const at = new Date(Date.now() - touchedAgoMs);
  fs.utimesSync(file, at, at);
  return file;
}

test('#645 three waiting processes take turns in the order they arrived', { timeout: 60000 }, async (t) => {
  const dir = tmpDir(t);
  const held = await take(dir, 'holder');
  const waiting = [];
  for (const name of ['first', 'second', 'third']) {
    waiting.push(waiter(t, dir, name));
    await until(`${name} in the line`, () => holders(dir).includes(name));
  }
  assert.deepEqual(holders(dir), ['first', 'second', 'third']);
  held.release();
  await Promise.all(waiting.map((w) => w.ended));
  assert.deepEqual(turns(dir), ['start first', 'end first', 'start second', 'end second', 'start third', 'end third']);
  assert.deepEqual(holders(dir), [], 'no place is left behind');
});

test('#645 two processes arriving together at a free slot: one at a time, both get it', { timeout: 60000 }, async (t) => {
  const dir = tmpDir(t);
  const both = [waiter(t, dir, 'a', { holdMs: 200 }), waiter(t, dir, 'b', { holdMs: 200 })];
  await Promise.all(both.map((w) => w.ended));
  const [start, end, ...rest] = turns(dir);
  const [one, other] = start.endsWith('a') ? ['a', 'b'] : ['b', 'a'];
  assert.deepEqual([start, end, ...rest], [`start ${one}`, `end ${one}`, `start ${other}`, `end ${other}`]);
});

test('#645 a waiting process that was killed does not block the one behind it', { timeout: 60000 }, async (t) => {
  const dir = tmpDir(t);
  const held = await take(dir, 'holder');
  const killed = waiter(t, dir, 'killed');
  await until('the first waiter in the line', () => holders(dir).includes('killed'));
  const behind = take(dir, 'behind');
  killed.child.kill('SIGKILL');
  await killed.ended;
  held.release();
  const got = await behind;
  got.release();
  assert.ok(got.waitedMs < 5000);
  assert.equal(fs.readdirSync(dir).some((f) => f.endsWith('.wait')), false, 'its place is removed');
});

test('#645 a place nobody touches any more is dropped (another machine, a reused pid); a fresh one is kept', (t) => {
  const dir = tmpDir(t);
  leavePlace(dir, { token: 'a1', touchedAgoMs: 10 * 60e3, holder: 'reused pid' });
  leavePlace(dir, { token: 'a2', touchedAgoMs: 10 * 60e3, host: 'another-machine', holder: 'gone machine' });
  leavePlace(dir, { token: 'a3', host: 'another-machine', holder: 'alive elsewhere' });
  assert.deepEqual(holders(dir), ['alive elsewhere']);
});

test('#645 a run stopped while it waits leaves the line', async (t) => {
  const dir = tmpDir(t);
  const held = await take(dir, 'holder');
  const stop = new AbortController();
  const stopped = take(dir, 'stopped', { signal: stop.signal });
  assert.deepEqual(holders(dir), ['stopped']);
  stop.abort();
  await assert.rejects(stopped, /Cancelled/);
  assert.deepEqual(holders(dir), []);
  held.release();
});

test('#645 a waiter whose place was dropped (its computer slept) puts it back where it was', async (t) => {
  const dir = tmpDir(t);
  const held = await take(dir, 'holder');
  const first = take(dir, 'first');
  const [place] = slotLine(SLOT, { dir });
  const second = take(dir, 'second', { askedAt: Date.now() + 1000 });
  fs.unlinkSync(place.file);
  await until('the place is back', () => fs.existsSync(place.file));
  assert.deepEqual(holders(dir), ['first', 'second']);
  held.release();
  (await first).release();
  (await second).release();
});

test('#645 onWait says the place in the line and who is ahead, again each time the place changes', async (t) => {
  const dir = tmpDir(t);
  const held = await take(dir, 'run-a');
  const first = take(dir, 'run-b');
  const told = [];
  const second = take(dir, 'run-c', { onWait: (holder, { place, ahead }) => told.push([holder.holder, place, ahead]) });
  held.release();
  const b = await first;
  await until('run-c is told it is next', () => told.length > 1);
  b.release();
  (await second).release();
  assert.deepEqual(told, [['run-a', 2, ['run-b']], ['run-b', 1, []]]);
  assert.equal(lineText({ place: 3, ahead: ['run-b', 'run-d'] }), 'place 3 in line, after run-b, run-d');
  assert.equal(lineText({ place: 1, ahead: [] }), 'next in line');
});

test('#645 the synchronous wait and a single try follow the same line; another slot has its own', (t) => {
  const dir = tmpDir(t);
  const place = leavePlace(dir, { holder: 'ahead' });
  const sync = () => acquireSlotSync(SLOT, { dir, inherit: '', pollMs: 10, waitMs: 60 });
  assert.throws(sync, /still held/, 'the slot is free, but someone is ahead');
  assert.equal(tryTake(SLOT, { dir, inherit: '' }).held.holder, 'ahead');
  acquireSlotSync('screenshot', { dir, inherit: '', waitMs: 60 }).release();
  fs.unlinkSync(place);
  sync().release();
});

// ---- a run's wait ---------------------------------------------------------------------------------

// a run as suiteSlotOption reads it, and its whole-suite round's slot in `dir`
function runIn(dir, runId, slotAsks) {
  const events = [];
  const run = { runId, slotAsks, emitEvent: (type, data) => events.push({ type, ...data }) };
  const round = () => suiteSlotRun({ slot: { ...suiteSlotOption(run, 'suite').slot, dir, pollMs: 10 }, scope: 'full', run: async () => 'ran' });
  return { run, events, round };
}
const noInherit = (t) => {
  const { SUITE_SLOT_ENV } = require('../../engine/machine-slot');
  const before = process.env[SUITE_SLOT_ENV];
  delete process.env[SUITE_SLOT_ENV];
  t.after(() => { if (before !== undefined) process.env[SUITE_SLOT_ENV] = before; });
};

test('#645 a run that waits logs its place and who is ahead, shows it in suiteWait, and clears it on its turn', async (t) => {
  noInherit(t);
  const dir = tmpDir(t);
  const held = await take(dir, 'run-a');
  const ahead = take(dir, 'run-b');
  const { run, events, round } = runIn(dir, 'run-c');
  const turn = round();
  assert.deepEqual(run.suiteWait, { holder: 'run-a', place: 2, ahead: ['run-b'] });
  const [wait] = events;
  assert.equal(wait.message, `suite: waiting for the suite slot (run run-a, pid ${process.pid}): place 2 in line, after run-b`);
  assert.equal(require('@craftorio/shared/i18n').t(wait.message_key, wait.message_params, 'en'), wait.message);
  held.release();
  (await ahead).release();
  await (await turn)({ env: {} });
  assert.equal(run.suiteWait, null);
  assert.equal(events.at(-1).kind, 'suite_slot_turn');
  assert.equal(fs.existsSync(slotFile(SLOT, dir)), false);
});

test('#645 a screenshots step that waits says its place in the line too', () => {
  const events = [];
  const { slotWaitTeller } = require('../../engine/screenshot-step');
  slotWaitTeller({ emitEvent: (type, data) => events.push({ type, ...data }) }, 'screens')({ pid: 7, holder: 'run-a' }, { place: 2, ahead: ['run-b'] });
  assert.deepEqual(events.map((e) => [e.type, e.message]), [
    ['screenshots.waiting', undefined],
    ['log', 'screens: waiting for the screenshot slot (held by pid 7, run-a): place 2 in line, after run-b'],
  ]);
});

test('#645 slotAsksFromEvents: the waits the log leaves open, by step', () => {
  const asked = '2026-12-11T13:59:00.000Z';
  const wait = (step_id, asked_at = asked) => ({ type: 'log', kind: 'suite_slot', step_id, asked_at });
  const turn = (step_id) => ({ type: 'log', kind: 'suite_slot_turn', step_id });
  assert.deepEqual(slotAsksFromEvents([wait('suite'), turn('suite'), wait('e2e'), wait('e2e')]), { e2e: Date.parse(asked) });
  assert.deepEqual(slotAsksFromEvents([wait('suite'), { type: 'step.finished', step_id: 'suite' }]), {});
  assert.deepEqual(slotAsksFromEvents([{ type: 'log', kind: 'suite_slot', step_id: 'suite' }]), {}, 'a log written before #645');
});

test('#645 after a restart a recovered run takes its place back, ahead of who arrived after it', async (t) => {
  noInherit(t);
  const dir = tmpDir(t);
  const file = path.join(dir, 'wf.yaml');
  fs.writeFileSync(file, `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: fixture-slot-645 }
agents:
  writer: { provider: claude, model: m }
steps:
  - id: suite
    type: suite
`);
  const ts = new Date(Date.now() - 2 * 3600e3).toISOString();
  const events = [
    { seq: 1, ts, type: 'workflow.started', run_id: 'r645', inputs: {} },
    { seq: 2, ts, type: 'step.started', step_id: 'suite', visit: 1, step_type: 'suite' },
    { seq: 3, ts, type: 'log', kind: 'suite_slot', step_id: 'suite', asked_at: ts, message: 'suite: waiting' },
  ];
  const { slotAsks } = new WorkflowRun({ file, inputs: {}, mock: true, runsDir: path.join(dir, 'runs'), skillsDirs: [], recover: { runId: 'r645', events, worktree: null } });

  const held = await take(dir, 'run-a');
  const order = [];
  const later = take(dir, 'run-b').then((got) => { order.push('run-b'); got.release(); });
  const recovered = runIn(dir, 'r645', slotAsks);
  const turn = recovered.round().then((go) => { order.push('r645'); return go({ env: {} }); });
  assert.deepEqual(holders(dir), ['r645', 'run-b']);
  assert.equal(recovered.events[0].asked_at, ts, 'logged again with the first time, for another restart');
  held.release();
  await Promise.all([later, turn]);
  assert.deepEqual(order, ['r645', 'run-b']);
  // its next suite asks anew
  assert.deepEqual(recovered.run.slotAsks, {});
});
