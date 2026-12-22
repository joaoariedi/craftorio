// #1010 acceptance: failures that reach the app's shared doors are recorded once (R15, R17, R18, R28 of the
// event center's spec). The boundaries, through their public seams:
// - a service channel: createService(...).api[<channel>] (sync throw, async rejection) and
//   .notifications[<send>] (packages/engine/service/index.js), reached through a probe front's channels;
// - a web request: createServer({ service, token }) on loopback (packages/engine/server/index.js):
//   POST /api/<channel>, a route outside a channel (a mockup live link) and the WebSocket's messages;
// - the control channel: createControlChannel({ service }) (packages/engine/control/index.js);
// - a notice: the notifications area's notify(notice) (packages/engine/service/areas/notifications.js).
// Records are read only through connectHub (packages/shared/event-record.js). The seven R28 cases come
// from packages/engine/test/helpers/failure-injection.js. No network beyond loopback, no model call.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const WebSocket = require('ws');
const EventRecord = require('@craftorio/shared/event-record');
const { makeService } = require('../service/helpers');
const { installedFronts } = require('../../service/fronts');
const { setupWorkspace } = require('../../domains/workspace/workspace');
const notifier = require('../../domains/workspace/notifications');
const {
  INNER, R28_CASES, SECRET, collect, disconnect, drain, inject, probeFront, runCase, sameValue, take, until,
} = require('../helpers/failure-injection');
const { openChannel, readCalls, request } = require('../helpers/control-endpoint');

const TOKEN = 'failure-boundaries-1010-token';
const UNCLASSIFIED = { name: 'shared.unclassified.failed', module: 'shared' };
const CHANNEL = { name: 'service.channel.failed', module: 'service' };
const NOTIFICATION = { name: 'service.notification.failed', module: 'service' };
const SERVER = { name: 'server.request.failed', module: 'transport' };
const CONTROL = { name: 'control.request.failed', module: 'transport' };
const NOTICE = { name: 'desktop.notification.failed', module: 'service-workspace' };

const failures = (records) => records.filter((r) => r.kind === 'failure');
const occurrences = (records) => failures(records).reduce((sum, r) => sum + r.count, 0);
const names = (records) => failures(records).map((r) => [r.name, r.module]);

// what must not change on the error a boundary recorded (R17)
function snapshot(value) {
  if (value === null || typeof value !== 'object') return { value };
  return {
    descriptors: JSON.stringify(Object.getOwnPropertyDescriptors(value)),
    keys: JSON.stringify(Object.keys(value)),
    json: JSON.stringify(value),
    message: value.message,
    status: value.status,
    code: value.code,
    stack: value.stack,
    frozen: Object.isFrozen(value),
  };
}

// What a hub received for one case at a boundary named `boundary`.
function assertRecords(kase, records, boundary) {
  if (kase.hub === 'throws') {
    assert.equal(occurrences(records) <= 1, true, 'never recorded twice');
    return;
  }
  const expected = kase.inner ? INNER : kase.named ? boundary : UNCLASSIFIED;
  assert.equal(occurrences(records), 1, `one occurrence, got ${JSON.stringify(names(records))}`);
  assert.deepEqual(names(records), [[expected.name, expected.module]]);
  if (kase.id === 'secret_in_error') assert.equal(JSON.stringify(records).includes(SECRET), false, 'the secret is in no record');
}

// a probe front under a temporary app root: its channels fail with what inject() armed
function probeInstalled(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'failure-1010-front-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  probeFront(root);
  return installedFronts(root);
}

async function listen(t, service, options = {}) {
  const { createServer } = require('../../server');
  const server = createServer({ service, token: TOKEN, ...options });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (channel, arg) => request(`${base}/api/${channel}`, { headers: { authorization: `Bearer ${TOKEN}` }, body: arg === undefined ? {} : { arg } });
  return { server, base, post };
}

// a WebSocket client of the server; resolves once open
async function socket(t, base) {
  const ws = new WebSocket(`${base.replace('http', 'ws')}/ws`, { headers: { Authorization: `Bearer ${TOKEN}` } });
  t.after(() => ws.terminate());
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  return ws;
}

// a service with no channels of its own: the server is the boundary
const fakeService = (extra = {}) => ({ api: {}, notifications: {}, events: { on() {}, off() {} }, manifest: [], ...extra });

// the shared control endpoint (test/helpers/control-endpoint.js), with the last call it logged
async function openControl(t, service) {
  const { call } = await openChannel(t, service);
  const root = service.workspace().root;
  return { call, lastCall: () => readCalls(service, root).pop() };
}

// calls a channel as the renderer does: what it threw or rejected with
async function callApi(fn) {
  let answer;
  try {
    answer = fn();
  } catch (e) {
    return { threw: true, async: false, value: e };
  }
  if (answer && typeof answer.then === 'function') {
    try {
      return { threw: false, async: true, value: await answer };
    } catch (e) {
      return { threw: true, async: true, value: e };
    }
  }
  return { threw: false, async: false, value: answer };
}

// ---- boundary 1: the service's channels ------------------------------------------------------------------

test('#1010 a channel: each R28 case, sync throw and async rejection, leaves one record and the caller gets the same error', async (t) => {
  t.after(disconnect);
  const { service } = makeService(t, { installed: probeInstalled(t) });
  for (const channel of ['probe:fail', 'probe:failAsync']) {
    for (const kase of R28_CASES) {
      await t.test(`${channel}: ${kase.title}`, async () => {
        let before;
        const { error, outcome, records } = await runCase(kase, async (thrown) => {
          before = snapshot(thrown);
          inject(thrown);
          return callApi(() => service.api[channel]());
        });
        assert.equal(outcome.threw, true);
        assert.equal(outcome.async, channel === 'probe:failAsync', 'an async channel still rejects, a sync one still throws');
        assert.equal(sameValue(outcome.value, error), true, 'the same error object (or value)');
        assert.deepEqual(snapshot(error), before, 'message, status, code, stack, keys and JSON unchanged');
        assertRecords(kase, records, CHANNEL);
      });
    }
  }
});

test('#1010 a notification: each R28 case leaves one service.notification.failed record and the caller gets the same error', async (t) => {
  t.after(disconnect);
  const { service } = makeService(t, { installed: probeInstalled(t) });
  for (const kase of R28_CASES) {
    await t.test(kase.title, async () => {
      const { error, outcome, records } = await runCase(kase, async (thrown) => {
        inject(thrown);
        return callApi(() => service.notifications['probe:poke']());
      });
      assert.equal(outcome.threw, true);
      assert.equal(sameValue(outcome.value, error), true);
      assertRecords(kase, records, NOTIFICATION);
    });
  }
});

test('#1010 a channel that answers leaves no failure record and the same result', async (t) => {
  t.after(disconnect);
  const { service } = makeService(t, { installed: probeInstalled(t) });
  await drain();
  const hub = collect();
  assert.deepEqual(service.api['probe:ok'](), { ok: true });
  assert.deepEqual(names(await hub.settle()), []);
});

test('#1010 a thrown value that is no error (an object with no message) is recorded once as unclassified, and the caller gets it unchanged', async (t) => {
  t.after(disconnect);
  const { service } = makeService(t, { installed: probeInstalled(t) });
  await drain();
  const hub = collect();
  const odd = { why: 'probe gave up' };
  inject(odd);
  const outcome = await callApi(() => service.api['probe:fail']());
  assert.equal(outcome.threw, true);
  assert.equal(outcome.value === odd, true);
  const records = await hub.settle();
  assert.deepEqual(names(records), [[UNCLASSIFIED.name, UNCLASSIFIED.module]]);
  assert.equal(occurrences(records), 1);
});

// ---- boundary 2: the engine server's web requests ----------------------------------------------------------

test('#1010 a web request: each R28 case leaves one record and the same status and { error } body', async (t) => {
  t.after(disconnect);
  const service = fakeService({ api: { 'probe:fail': () => { throw take(); } } });
  const { post } = await listen(t, service);
  for (const kase of R28_CASES) {
    await t.test(kase.title, async () => {
      const { outcome, records } = await runCase(kase, async (thrown) => {
        inject(thrown);
        return post('probe:fail');
      });
      assert.equal(outcome.status, kase.answer.status);
      assert.deepEqual(outcome.json, { error: kase.answer.error });
      assert.equal(outcome.text.includes(SECRET), false, 'the secret is not in the answer');
      assertRecords(kase, records, SERVER);
    });
  }
});

test('#1010 a refused input (4xx) is the client\'s error: same answer, no failure record', async (t) => {
  t.after(disconnect);
  const refused = Object.assign(new Error('Unknown run: r-404.'), { status: 404 });
  const service = fakeService({ api: { 'probe:refuse': () => { throw refused; } } });
  const { post } = await listen(t, service);
  await drain();
  const hub = collect();
  const answer = await post('probe:refuse');
  const unknown = await post('probe:nothing');
  assert.deepEqual([answer.status, answer.json], [404, { error: 'Unknown run: r-404.' }]);
  assert.equal(unknown.status, 404);
  assert.deepEqual(names(await hub.settle()), []);
});

test('#1010 a failure outside a channel (the request\'s top-level catch) leaves one server.request.failed record', async (t) => {
  t.after(disconnect);
  const broken = new Error('Live link store is unreadable.');
  const service = fakeService({ mockupLiveLink: async () => { throw broken; } });
  const { base } = await listen(t, service, { mockupLiveLinks: true });
  await drain();
  const hub = collect();
  const answer = await request(`${base}/mockups/live/${'a'.repeat(48)}`, { method: 'GET' });
  assert.deepEqual([answer.status, answer.json], [500, { error: 'Live link store is unreadable.' }]);
  const records = await hub.settle();
  assert.deepEqual(names(records), [[SERVER.name, SERVER.module]]);
  assert.equal(occurrences(records), 1);
});

test('#1010 a failing WebSocket message leaves one server.request.failed record and the same console.error line', async (t) => {
  t.after(disconnect);
  const lines = [];
  t.mock.method(console, 'error', (...args) => { lines.push(args.map(String).join(' ')); });
  const service = fakeService({ notifications: { 'probe:poke': () => { throw new Error('Terminal is gone.'); } } });
  const { base } = await listen(t, service);
  await drain();
  const hub = collect();
  const ws = await socket(t, base);
  ws.send(JSON.stringify({ channel: 'probe:poke', arg: {} }));
  await until(() => lines.length > 0 && occurrences(hub.received()) > 0, 5000);
  const records = await hub.settle();
  assert.deepEqual(lines, ['probe:poke: Terminal is gone.']);
  assert.deepEqual(names(records), [[SERVER.name, SERVER.module]]);
  assert.equal(occurrences(records), 1);
});

// ---- boundary 3: the control channel ----------------------------------------------------------------------

test('#1010 the control channel: each R28 case leaves one record, the same answer and the same call log entry', async (t) => {
  t.after(disconnect);
  const { service } = makeService(t);
  const { call, lastCall } = await openControl(t, service);
  const own = service.workspace;
  for (const kase of R28_CASES) {
    await t.test(kase.title, async () => {
      // workflows:restore's guard reads the workspace: it fails there, outside the channel itself
      const status = kase.id === 'original_kept' ? 503 : 500;
      const { outcome, records } = await runCase(kase, async (thrown) => {
        service.workspace = () => { throw thrown; };
        try {
          return await call('workflows:restore', 'probe.yaml');
        } finally {
          service.workspace = own;
        }
      });
      assert.equal(outcome.status, status);
      assert.deepEqual(outcome.json, { error: kase.answer.error });
      assert.equal(outcome.text.includes(SECRET), false);
      const entry = lastCall();
      assert.deepEqual([entry.channel, entry.status, entry.error], ['workflows:restore', status, kase.answer.error]);
      assertRecords(kase, records, CONTROL);
    });
  }
});

// ---- boundary 4: a notice -------------------------------------------------------------------------------

function noticeArea(t, store) {
  const ws = setupWorkspace(fs.mkdtempSync(path.join(os.tmpdir(), 'failure-1010-notice-')), { persist: false });
  t.after(() => fs.rmSync(ws.root, { recursive: true, force: true }));
  const events = new EventEmitter();
  const shown = [];
  events.on('notify', (n) => shown.push(n.title));
  const area = require('../../service/areas/notifications')({ ws, store, events });
  return { area, events, shown };
}
const failedRun = () => notifier.runNotice({ type: 'workflow.finished', run_id: '20261217-000000-failure', status: 'failed' }, { workflow: 'feature', project: 'demo-app', mock: true });

test('#1010 a notice: each R28 case of the notification center leaves one record and the notice is still shown', async (t) => {
  t.after(disconnect);
  t.mock.method(console, 'error', () => {});
  const store = { putRunNotification: () => { throw take(); }, pruneNotifications() {}, unreadCount: () => 0 };
  const { area, shown } = noticeArea(t, store);
  const notice = failedRun();
  for (const kase of R28_CASES) {
    await t.test(kase.title, async () => {
      shown.length = 0;
      const { outcome, records } = await runCase(kase, async (thrown) => {
        inject(thrown);
        return callApi(() => area.notify(notice));
      });
      assert.equal(outcome.threw, false, 'the caller of notify is not affected, as today');
      assert.deepEqual(shown, [notice.title], 'the same notice is shown');
      assertRecords(kase, records, NOTICE);
    });
  }
});

test('#1010 a failure while emitting a notice leaves one desktop.notification.failed record', async (t) => {
  t.after(disconnect);
  t.mock.method(console, 'error', () => {});
  const { area, events } = noticeArea(t, null);
  events.on('notify', () => { throw new Error('The desktop refused the notice.'); });
  await drain();
  const hub = collect();
  await callApi(() => area.notify(failedRun()));
  const records = await hub.settle();
  assert.deepEqual(names(records), [[NOTICE.name, NOTICE.module]]);
  assert.equal(occurrences(records), 1);
});

// ---- R18: one failure through several layers is one occurrence --------------------------------------------

test('#1010 a channel failure over POST /api/<channel> is one record (the channel\'s), with today\'s status and body', async (t) => {
  t.after(disconnect);
  const { service } = makeService(t, { installed: probeInstalled(t) });
  const { post } = await listen(t, service);
  for (const channel of ['probe:fail', 'probe:failAsync']) {
    await drain();
    const hub = collect();
    inject(new Error('Probe ran out of slots.'));
    const answer = await post(channel);
    assert.deepEqual([answer.status, answer.json], [500, { error: 'Probe ran out of slots.' }]);
    const records = await hub.settle();
    assert.deepEqual(names(records), [[CHANNEL.name, CHANNEL.module]], channel);
    assert.equal(occurrences(records), 1, channel);
  }
});

test('#1010 a notification failure over the WebSocket is one record (the notification\'s) and the same console.error line', async (t) => {
  t.after(disconnect);
  const lines = [];
  t.mock.method(console, 'error', (...args) => { lines.push(args.map(String).join(' ')); });
  const { service } = makeService(t, { installed: probeInstalled(t) });
  const { base } = await listen(t, service);
  await drain();
  const hub = collect();
  const ws = await socket(t, base);
  inject(new Error('Probe terminal closed.'));
  ws.send(JSON.stringify({ channel: 'probe:poke', arg: {} }));
  await until(() => lines.includes('probe:poke: Probe terminal closed.') && occurrences(hub.received()) > 0, 5000);
  const records = await hub.settle();
  assert.equal(lines.includes('probe:poke: Probe terminal closed.'), true);
  assert.deepEqual(names(records), [[NOTIFICATION.name, NOTIFICATION.module]]);
  assert.equal(occurrences(records), 1);
});

test('#1010 a primitive a channel throws over POST /api/<channel> is one unclassified occurrence, with today\'s answer', async (t) => {
  t.after(disconnect);
  const { service } = makeService(t, { installed: probeInstalled(t) });
  const { post } = await listen(t, service);
  for (const channel of ['probe:fail', 'probe:failAsync']) {
    await drain();
    const hub = collect();
    inject('probe gave up');
    const answer = await post(channel);
    assert.deepEqual([answer.status, answer.json], [500, { error: 'probe gave up' }], channel);
    const records = await hub.settle();
    assert.deepEqual(names(records), [[UNCLASSIFIED.name, UNCLASSIFIED.module]], channel);
    assert.equal(occurrences(records), 1, `${channel}: the channel and the server are one occurrence`);
  }
});

test('#1010 two independent requests failing with the same primitive are two occurrences', async (t) => {
  t.after(disconnect);
  const { service } = makeService(t, { installed: probeInstalled(t) });
  const { post } = await listen(t, service);
  await drain();
  const hub = collect();
  for (let i = 0; i < 2; i += 1) {
    inject('probe gave up');
    const answer = await post('probe:fail');
    assert.deepEqual([answer.status, answer.json], [500, { error: 'probe gave up' }]);
  }
  const records = await hub.settle();
  assert.equal(failures(records).every((r) => r.name === UNCLASSIFIED.name), true, JSON.stringify(names(records)));
  assert.equal(occurrences(records), 2);
});

test('#1010 a notification failing with an error whose message getter throws is one unclassified record, and the caller gets it unchanged', async (t) => {
  t.after(disconnect);
  const { service } = makeService(t, { installed: probeInstalled(t) });
  await drain();
  const hub = collect();
  const odd = new Error('hidden');
  Object.defineProperty(odd, 'message', { get() { throw new Error('no message here'); } });
  inject(odd);
  const outcome = await callApi(() => service.notifications['probe:poke']());
  assert.equal(outcome.threw, true);
  assert.equal(outcome.value === odd, true, 'the same error object');
  const records = await hub.settle();
  assert.deepEqual(names(records), [[UNCLASSIFIED.name, UNCLASSIFIED.module]]);
  assert.equal(occurrences(records), 1);
});

test('#1010 an async notification rejecting over the WebSocket is one record (the notification\'s) and no unhandled rejection', async (t) => {
  t.after(disconnect);
  const unhandled = [];
  const onUnhandled = (reason) => { unhandled.push(String(reason && reason.message ? reason.message : reason)); };
  process.on('unhandledRejection', onUnhandled);
  t.after(() => process.off('unhandledRejection', onUnhandled));
  // the handler's console.error line is the signal that it has handled the rejection
  const lines = [];
  t.mock.method(console, 'error', (...args) => { lines.push(args.map(String).join(' ')); });
  const { service } = makeService(t, { installed: probeInstalled(t) });
  const { base } = await listen(t, service);
  await drain();
  const hub = collect();
  const ws = await socket(t, base);
  inject(new Error('Probe terminal went away.'));
  ws.send(JSON.stringify({ channel: 'probe:pokeAsync', arg: {} }));
  const LINE = 'probe:pokeAsync: Probe terminal went away.';
  assert.equal(await until(() => lines.includes(LINE) || unhandled.length > 0, 5000), true, 'the handler logged the rejection');
  const records = await hub.settle();
  assert.deepEqual(unhandled, [], 'the server handles the rejection');
  assert.deepEqual(lines, [LINE]);
  assert.deepEqual(names(records), [[NOTIFICATION.name, NOTIFICATION.module]]);
  assert.equal(occurrences(records), 1);
});

test('#1010 a primitive a notification throws over the WebSocket keeps today\'s console.error line and is one unclassified occurrence', async (t) => {
  t.after(disconnect);
  const lines = [];
  t.mock.method(console, 'error', (...args) => { lines.push(args.map(String).join(' ')); });
  const { service } = makeService(t, { installed: probeInstalled(t) });
  const { base } = await listen(t, service);
  await drain();
  const hub = collect();
  const ws = await socket(t, base);
  inject('probe gave up');
  ws.send(JSON.stringify({ channel: 'probe:poke', arg: {} }));
  // before #1010 the handler logged `${channel}:` and e.message: a string has none
  const LINE = 'probe:poke: undefined';
  assert.equal(await until(() => lines.length > 0, 5000), true, 'the handler logged the failure');
  const records = await hub.settle();
  assert.deepEqual(lines, [LINE]);
  assert.deepEqual(names(records), [[UNCLASSIFIED.name, UNCLASSIFIED.module]]);
  assert.equal(occurrences(records), 1);
});

test('#1010 a channel whose notify reaches a listener that throws a string is one unclassified occurrence, and the caller gets the string', async (t) => {
  t.after(disconnect);
  t.mock.method(console, 'error', () => {});
  const { service } = makeService(t, { installed: probeInstalled(t) });
  const listener = () => { throw 'listener gave up'; }; // eslint-disable-line no-throw-literal
  service.events.on('notify', listener);
  t.after(() => service.events.off('notify', listener));
  await drain();
  const hub = collect();
  const outcome = await callApi(() => service.api['probe:notify'](failedRun()));
  assert.equal(outcome.threw, true);
  assert.equal(outcome.value, 'listener gave up');
  const records = await hub.settle();
  assert.deepEqual(names(records), [[UNCLASSIFIED.name, UNCLASSIFIED.module]]);
  assert.equal(occurrences(records), 1, `notify and the channel are one occurrence, got ${JSON.stringify(names(records))}`);
});

test('#1010 an error whose status is a Symbol is one record, keeps its fields, and POST /api/<channel> still answers 500 with its message', async (t) => {
  t.after(disconnect);
  const { service } = makeService(t, { installed: probeInstalled(t) });
  const { post } = await listen(t, service);
  const odd = () => Object.assign(new Error('Probe status is odd.'), { status: Symbol('odd'), code: 'E_ODD' });

  await drain();
  let hub = collect();
  const error = odd();
  const status = error.status;
  const before = snapshot(error);
  inject(error);
  const outcome = await callApi(() => service.api['probe:fail']());
  assert.equal(outcome.threw, true);
  assert.equal(outcome.value === error, true, 'the same error object');
  assert.deepEqual(snapshot(error), before);
  assert.equal(error.status === status, true, 'the same Symbol');
  let records = await hub.settle();
  assert.deepEqual(names(records), [[CHANNEL.name, CHANNEL.module]]);
  assert.equal(occurrences(records), 1);

  await drain();
  hub = collect();
  inject(odd());
  const answer = await post('probe:fail');
  assert.deepEqual([answer.status, answer.json], [500, { error: 'Probe status is odd.' }]);
  records = await hub.settle();
  assert.deepEqual(names(records), [[CHANNEL.name, CHANNEL.module]]);
  assert.equal(occurrences(records), 1);
});

test('#1010 a failure while building the notice shown leaves one desktop.notification.failed record, and the notice is still shown', async (t) => {
  t.after(disconnect);
  t.mock.method(console, 'error', () => {});
  // the center stores nothing: the notice shown cannot carry the row's id
  const store = { putRunNotification: () => undefined, pruneNotifications() {}, unreadCount: () => 0 };
  const { area, shown } = noticeArea(t, store);
  const notice = failedRun();
  await drain();
  const hub = collect();
  const outcome = await callApi(() => area.notify(notice));
  assert.equal(outcome.threw, false, 'the caller of notify is not affected, as today');
  assert.deepEqual(shown, [notice.title]);
  const records = await hub.settle();
  assert.deepEqual(names(records), [[NOTICE.name, NOTICE.module]]);
  assert.equal(occurrences(records), 1);
});

test('#1010 a channel failure through the control channel is one record (the channel\'s) and the call log entry is unchanged', async (t) => {
  t.after(disconnect);
  const { service } = makeService(t, { installed: probeInstalled(t) });
  const { call, lastCall } = await openControl(t, service);
  service.api['runs:list'] = service.api['probe:fail'];
  await drain();
  const hub = collect();
  inject(new Error('Probe index is locked.'));
  const answer = await call('runs:list');
  assert.deepEqual([answer.status, answer.json], [500, { error: 'Probe index is locked.' }]);
  const entry = lastCall();
  assert.deepEqual([entry.channel, entry.status, entry.error], ['runs:list', 500, 'Probe index is locked.']);
  const records = await hub.settle();
  assert.deepEqual(names(records), [[CHANNEL.name, CHANNEL.module]]);
  assert.equal(occurrences(records), 1);
});

test('#1010 recording at a boundary keeps the error the caller sees byte-identical', async (t) => {
  t.after(disconnect);
  const { service } = makeService(t, { installed: probeInstalled(t) });
  await drain();
  const hub = collect();
  const error = Object.assign(new Error('Probe quota exceeded.'), { status: 507, code: 'E_QUOTA', detail: { left: 0 } });
  const before = snapshot(error);
  inject(error);
  const outcome = await callApi(() => service.api['probe:fail']());
  assert.equal(outcome.value === error, true);
  assert.deepEqual(snapshot(error), before);
  // the same error handed to the recorder again by an outer layer is still one occurrence
  EventRecord.recordFailure(error, { name: 'probe.outer.failed', module: 'shared' });
  const records = await hub.settle();
  assert.deepEqual(names(records), [[CHANNEL.name, CHANNEL.module]]);
});
