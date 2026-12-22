// #657: the run queue is pushed as it changes (event runs:queue-changed, packages/engine/service/run-queue-push.js), so
// no window asks for it in a loop: once for a burst of events, only when it changed, never while nobody listens.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { createRunQueuePush } = require('../../service/run-queue-push');
const { makeService } = require('../service/helpers');

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const queueOf = (...ids) => ({ queued: ids.map((runId) => ({ runId, since: new Date().toISOString() })), waiting: [], documents: [] });

function setup(t, { listen = true, lookMs = 1e6 } = {}) {
  const events = new EventEmitter();
  const s = { events, queue: queueOf(), reads: 0, pushed: [] };
  const push = createRunQueuePush({ runQueue: () => { s.reads++; return s.queue; }, ctx: { ws: {}, events }, pushMs: 5, lookMs });
  t.after(() => push.stopQueuePush());
  if (listen) events.on('runs:queue-changed', (q) => s.pushed.push(q.queued.map((x) => x.runId)));
  return { ...s, s, push };
}

test('#657 a burst of run events pushes the queue once, and again only when it changed', async (t) => {
  const { events, s } = setup(t);
  s.queue = queueOf('a');
  for (let i = 0; i < 20; i++) events.emit('run:event', { type: 'step.started' });
  await sleep(40);
  assert.deepEqual(s.pushed, [['a']]);
  assert.equal(s.reads, 1);
  s.queue = queueOf('a'); // the same but its "since"
  await sleep(2);
  events.emit('run:event', { type: 'step.finished' });
  await sleep(40);
  assert.deepEqual(s.pushed, [['a']]);
  s.queue = queueOf('a', 'b');
  events.emit('run:event', { type: 'approval.requested' });
  await sleep(40);
  assert.deepEqual(s.pushed, [['a'], ['a', 'b']]);
});

test('#657 a turn\'s stream reads nothing, nor does any event while no window listens', async (t) => {
  const one = setup(t);
  one.events.emit('run:event', { type: 'session.message_received' });
  const none = setup(t, { listen: false });
  none.events.emit('run:event', { type: 'step.started' });
  await sleep(40);
  assert.equal(one.s.reads + none.s.reads, 0);
});

test('#657 what no event says is seen by the engine\'s own look, and nothing is pushed once it stopped', async (t) => {
  const { push, s } = setup(t, { lookMs: 10 });
  s.queue = queueOf('item');
  await sleep(60);
  assert.deepEqual(s.pushed, [['item']]);
  push.stopQueuePush();
  s.queue = queueOf();
  await sleep(40);
  assert.equal(s.pushed.length, 1);
});

test('#657 the service pushes what runs:queue answers', async (t) => {
  const { api, service } = makeService(t);
  const pushed = new Promise((resolve) => { service.events.once('runs:queue-changed', resolve); });
  service.events.emit('run:event', { type: 'workflow.started', run_id: 'none' });
  assert.deepEqual(await pushed, await api['runs:queue']());
});
