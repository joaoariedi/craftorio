// Test helper (not a test) for the launch of a probe (#627), on the whole page in the mini DOM
// (agent-chat-page-harness.js): the Start panel, the offer after Activate and the Probe screen start a run through
// one cue, so their tests share this.
// - fakeEngine({ others, answer }) → { api, live, start, push, attach(page) }: window.api's side of the runs. startRun
//   records a live run and pushes its workflow.started as the engine does; `others` runs are live before it; `answer`
//   (a function) replaces what startRun does (a refusal, a question);
// - holdFlight(page): every element.animate of the circle (data-testid="run-launch-dot") stays in the air until
//   `land()`; other animations end at once. Elements on screen get a size, hidden ones none;
// - reduceMotion(page): the person asked for reduced motion;
// - waitFor(fn, ms): the first truthy answer, or null once the time is over (never throws: the test says what lacks);
// - need / tid / shown / flat: reading the page;
// - cue(page, { folded }): what the launch shows now { dot, pulsing, count, said }, on the visible indicator.
const assert = require('node:assert/strict');
const { settle } = require('./agent-chat-page-harness');

const flat = (el) => String(el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const shown = (el) => !!el && el.isConnected !== false && !el.closest('.hidden') && !el.closest('[hidden]');
const tid = (page, id) => page.document.querySelector(`[data-testid="${id}"]`);
const tids = (page, id) => Array.from(page.document.querySelectorAll(`[data-testid="${id}"]`));

function need(page, id, why = '') {
  const el = tid(page, id);
  assert.equal(shown(el), true, `the page shows data-testid="${id}"${why ? ` (${why})` : ''}`);
  return el;
}

async function waitFor(fn, ms = 3000) {
  for (const end = Date.now() + ms; Date.now() < end;) {
    const value = fn();
    if (value) return value;
    await settle(1);
  }
  return fn() || null;
}

const liveRun = (runId, workflow, projectId, more = {}) => ({
  runId, workflow, file: `${workflow}.yaml`, mock: true, projectId, issues: null, startedAt: '2026-12-17T10:00:00.000Z', status: 'running',
  waiting: 0, gates: [], holdsSlot: false, inputs: {}, agent_names: {}, display: {}, ...more,
});

function fakeEngine({ others = [], answer = null } = {}) {
  const live = [...others];
  let page = null;
  let n = 0;
  const push = (ev) => { for (const fn of page?.handlers.onEvent || []) fn({ ts: '2026-12-17T10:00:00.000Z', ...ev }); };
  const start = (opts) => {
    const runId = `launched-${(n += 1)}`;
    const workflow = String(opts.file).replace(/\.ya?ml$/, '');
    live.push(liveRun(runId, workflow, opts.projectId, { mock: !!opts.mock, inputs: opts.inputs || {} }));
    push({ run_id: runId, seq: 1, type: 'workflow.started', workflow, version: '1', mock: !!opts.mock, project_id: opts.projectId, inputs: opts.inputs || {}, steps: [{ id: 'copy' }] });
    return { runId };
  };
  return {
    live, push, start,
    attach: (p) => { page = p; },
    api: {
      listActiveRuns: async () => structuredClone(live),
      runEvents: async () => [],
      runQueue: async () => ({ queued: [], waiting: [], documents: [] }),
      startRun: async (opts) => (answer ? answer(opts, start) : start(opts)),
    },
  };
}

function holdFlight(page) {
  const { Element } = page.dom.classes;
  const flights = [];
  Element.prototype.getBoundingClientRect = function rect() {
    const folded = page.document.querySelector('[data-testid="rail-queue"]')?.hidden === false;
    const size = shown(this) && !(folded && this.id === 'nav-run-queue') ? 20 : 0;
    return { top: size, left: size, x: size, y: size, right: size * 2, bottom: size * 2, width: size, height: size };
  };
  Element.prototype.animate = function animate() {
    const listeners = [];
    let end;
    const flight = {
      onfinish: null, oncancel: null, playState: 'running', cancel() {}, finish() {}, play() {}, pause() {},
      finished: new Promise((resolve) => { end = resolve; }),
      addEventListener(type, fn) { if (type === 'finish') listeners.push(fn); },
      removeEventListener() {},
    };
    const land = () => {
      flight.playState = 'finished';
      end(flight);
      flight.onfinish?.({ target: flight });
      for (const fn of listeners) fn({ target: flight });
    };
    if (this.getAttribute('data-testid') === 'run-launch-dot') flights.push(land);
    else setTimeout(land, 0);
    return flight;
  };
  return { count: () => flights.length, land: async () => { for (const land of flights.splice(0)) land(); await settle(1); } };
}

const reduceMotion = (page) => {
  page.sandbox.matchMedia = (query) => ({ matches: /reduced-motion:\s*reduce/.test(String(query)), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
};

async function fold(page) {
  page.$('[data-testid="area-menu-toggle"]').click();
  await settle(5);
  assert.equal(page.$('[data-testid="rail-queue"]').hidden, false, 'the sidebar is folded');
}

const pulsing = (el) => el?.getAttribute('data-launched') === 'true';

function cue(page, { folded = false } = {}) {
  const open = page.$('#nav-run-queue');
  const rail = page.$('[data-testid="rail-queue"]');
  const [visible, other] = folded ? [rail, open] : [open, rail];
  return {
    dot: shown(tid(page, 'run-launch-dot')),
    pulsing: pulsing(visible),
    elsewhere: pulsing(other),
    count: flat(visible?.querySelector(folded ? 'strong' : 'span')),
    said: flat(tid(page, 'run-launch-said')),
  };
}

/** From the circle in the air to the words: it lands, the visible indicator pulses with `count`, then it is said once. */
async function landed(page, flight, { folded = false, count }) {
  const now = () => cue(page, { folded });
  assert.deepEqual([now().pulsing, now().said], [false, ''], 'nothing pulses and nothing is said while the circle flies');
  await flight.land();
  await waitFor(() => now().pulsing || now().said);
  assert.deepEqual([now().pulsing, now().elsewhere, now().count], [true, false, String(count)], 'the visible indicator pulses with its count (data-launched, count)');
  assert.equal(!!(await waitFor(() => now().said, 6000)), true, 'then the Oracle says where the run is (run-launch-said)');
  const said = tids(page, 'run-launch-said');
  assert.deepEqual([said.length, said[0].getAttribute('role')], [1, 'status'], 'announced once');
  assert.equal(now().dot, false, 'the circle is gone');
}

/** The circle is in the air: hidden from assistive technology, and one only. */
async function inTheAir(page, flight) {
  assert.equal(!!(await waitFor(() => tid(page, 'run-launch-dot') && flight.count())), true, 'a circle leaves the pressed button (run-launch-dot, element.animate)');
  assert.deepEqual(tids(page, 'run-launch-dot').map((el) => el.closest('[aria-hidden="true"]') !== null), [true], 'one circle, hidden from assistive technology');
}

module.exports = {
  cue,
  fakeEngine,
  flat,
  fold,
  holdFlight,
  inTheAir,
  landed,
  liveRun,
  need,
  reduceMotion,
  shown,
  tid,
  tids,
  waitFor,
};
