// #1010: injected failures (R28 of the event center's spec) for the tests of a failure boundary, with no
// network beyond loopback and no model call. A boundary is a shared door a failure passes through: a
// service channel (`api`), a fire-and-forget notification, a web request of the engine server, the
// control channel, a notice. Each R28 case (R28_CASES, one named entry per line of the spec's
// "Injected failures" table) says what to throw and what the caller must still get.
//
// How a later boundary issue (#1013, #1020, #1031) uses it:
//
//   const { R28_CASES, runCase } = require('../helpers/failure-injection');
//   for (const kase of R28_CASES) {
//     test(`#1013 <boundary>: ${kase.title}`, async () => {
//       const { error, outcome, records } = await runCase(kase, async (thrown) => {
//         // make the boundary fail with `thrown` (a stub at the system's edge, or `take()` from a
//         // probe the boundary calls), then return what its caller got
//       });
//       // assert on `outcome` (the same as without recording) and on `records` (what a hub received)
//     });
//   }
//
// `probeFront(root)` writes a front package whose channels throw the value `inject()` armed, so a test
// reaches the real service wrapper (createService({ installed: installedFronts(root) })). Records are
// read only through `connectHub`, from the same recorder module the engine records with.

const fs = require('fs');
const path = require('path');
const { performance } = require('node:perf_hooks');
const EventRecord = require('@craftorio/shared/event-record');

// a token-shaped secret an error carries outside its message (never in a record or an answer)
const SECRET = `ghp_${'A1b2C3d4E5'.repeat(4).slice(0, 36)}`;

// the layer that recorded the error before the boundary did (R18: one occurrence across layers)
const INNER = { name: 'probe.inner.failed', module: 'shared' };

const known = (message) => Object.assign(new Error(message), { code: 'E_PROBE' });

// The seven cases of R28, in the order of the spec. `make()` builds the value thrown; `answer` is what a
// web request answers today for it ({ status, error }); `named`: the boundary records it under its own
// name (false: as shared.unclassified.failed); `hub`: 'connected', 'none' (no hub at the call) or
// 'throws' (a hub that fails to write); `inner`: recorded by an inner layer before the boundary sees it.
const R28_CASES = [
  { id: 'known_error', title: 'a known error leaves one record with the boundary\'s name and module', make: () => known('Probe disk is full.'), answer: { status: 500, error: 'Probe disk is full.' }, named: true, hub: 'connected' },
  { id: 'unknown_error', title: 'an unknown error leaves one unclassified record', make: () => 'probe exploded', answer: { status: 500, error: 'probe exploded' }, named: false, hub: 'connected' },
  { id: 'hub_unavailable', title: 'with no hub the caller gets the same result and the record waits for the hub', make: () => known('Probe lost the hub.'), answer: { status: 500, error: 'Probe lost the hub.' }, named: true, hub: 'none' },
  { id: 'write_failure', title: 'a hub that fails to write changes nothing for the caller', make: () => known('Probe could not write.'), answer: { status: 500, error: 'Probe could not write.' }, named: true, hub: 'throws' },
  { id: 'secret_in_error', title: 'a secret the error carries is in no record and no answer', make: () => Object.assign(new Error('Probe request refused.'), { request: { headers: { authorization: `Bearer ${SECRET}` } } }), answer: { status: 500, error: 'Probe request refused.' }, named: true, hub: 'connected' },
  { id: 'original_kept', title: 'the caller gets the same error object, its fields untouched', make: () => Object.freeze(Object.assign(new Error('Probe upstream answered 503.'), { status: 503, code: 'E_PROBE_UPSTREAM' })), answer: { status: 500, error: 'Probe upstream answered 503.' }, named: true, hub: 'connected' },
  { id: 'crosses_layers', title: 'an error an inner layer already recorded stays one occurrence', make: () => known('Probe failed deep down.'), answer: { status: 500, error: 'Probe failed deep down.' }, named: true, hub: 'connected', inner: true },
];

// ---- the value a probe throws -------------------------------------------------------------------------
let armed = null;
/** Arms the next failure: the next `take()` throws it. */
function inject(value) { armed = { value }; }
/** What a probe throws: the armed value (once), else a plain error. */
function take() {
  const next = armed ? armed.value : new Error('probe: nothing injected');
  armed = null;
  return next;
}

// ---- reading the records ------------------------------------------------------------------------------
const MARKER = 'test.marker.completed';
const tick = () => new Promise((resolve) => { setImmediate(resolve); });
async function until(done, ms = 10000) {
  const deadline = performance.now() + ms;
  while (!done() && performance.now() < deadline) await tick();
  return done();
}

// Connects a hub that keeps what it receives. `settle()` resolves once every record made so far has
// arrived (a marker event recorded last comes back) and returns them, markers left out.
function collect() {
  const received = [];
  EventRecord.connectHub((record) => { received.push(record); });
  let marks = 0;
  const failures = () => received.filter((r) => r.name !== MARKER);
  async function settle() {
    marks += 1;
    const cause = `marker ${marks}`;
    EventRecord.recordEvent({ kind: 'success', name: MARKER, module: 'shared', cause });
    await until(() => received.some((r) => r.name === MARKER && r.cause === cause));
    return failures();
  }
  return { received: failures, settle };
}

// Drops what earlier tests left waiting, so a test sees only its own records.
async function drain() {
  await collect().settle();
}

/** Disconnects the hub (records then wait in memory). */
function disconnect() { EventRecord.connectHub(null); }

// Runs one R28 case: builds its error, records it from an inner layer when the case says so, sets the hub
// the case names, then `call(error)` makes the boundary fail with it and returns what the caller got.
// Resolves { error, outcome, records }: `records` are what a working hub received for the call (for
// 'none', once a hub connects after it; for 'throws', what reached a working hub after the failed one).
async function runCase(kase, call) {
  await drain();
  const error = kase.make();
  let hub = collect();
  if (kase.inner) EventRecord.recordFailure(error, INNER);
  if (kase.hub === 'none') disconnect();
  if (kase.hub === 'throws') EventRecord.connectHub(() => { throw new Error('hub: disk full'); });
  const outcome = await call(error);
  if (kase.hub !== 'connected') hub = collect();
  const records = await hub.settle();
  disconnect();
  return { error, outcome, records };
}

// The value thrown, as the caller compares it: a primitive as it is, an object by identity.
const sameValue = (a, b) => Object.is(a, b);

// A front package under `root` (fronts/probe) whose channels fail with what `inject()` armed:
// probe:fail (sync), probe:failAsync (async), probe:poke and probe:pokeAsync (fire-and-forget notifications,
// sync and async), probe:ok (answers { ok: true }) and probe:notify (hands its argument to the service's
// notify(notice), then answers { ok: true }).
function probeFront(root) {
  const dir = path.join(root, 'fronts', 'probe');
  fs.mkdirSync(path.join(dir, 'engine', 'channels'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: '@test/front-probe', craftorio: { front: 'probe' } }));
  const helper = JSON.stringify(__filename);
  fs.writeFileSync(path.join(dir, 'engine', 'channels', 'probe.js'), [
    '// #1010: a front whose channels fail with the injected value (packages/engine/test/helpers/failure-injection.js)',
    `const { take } = require(${helper});`,
    'module.exports = (ctx) => [',
    "  { channel: 'probe:fail', method: 'probeFail', schema: { result: { type: 'object' } }, fn: () => { throw take(); } },",
    "  { channel: 'probe:failAsync', method: 'probeFailAsync', schema: { result: { type: 'object' } }, fn: async () => { throw take(); } },",
    "  { channel: 'probe:ok', method: 'probeOk', schema: { result: { type: 'object' } }, fn: () => ({ ok: true }) },",
    "  { channel: 'probe:notify', method: 'probeNotify', schema: { result: { type: 'object' } }, fn: (notice) => { ctx.notify(notice); return { ok: true }; } },",
    "  { send: 'probe:poke', method: 'probePoke', fn: () => { throw take(); } },",
    "  { send: 'probe:pokeAsync', method: 'probePokeAsync', fn: async () => { throw take(); } },",
    '];',
    '',
  ].join('\n'));
  return dir;
}

module.exports = {
  INNER,
  R28_CASES,
  SECRET,
  collect,
  disconnect,
  drain,
  inject,
  probeFront,
  runCase,
  sameValue,
  take,
  until,
};
