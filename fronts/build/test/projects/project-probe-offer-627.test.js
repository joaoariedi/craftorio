// #627 (acceptance tests, written before the code): right after "Activate project", on the project's page, the Oracle
// offers the probe: what it does, the test pull request as a choice, the last probe's time and cost, Run now and Leave
// it for later. Run now starts one run and the launch guides the eye to the live runs' indicator.
// Seam: the import driven to its end on the whole page (../project-wizard/project-import-607-page.js), with the runs'
// fake engine of packages/ui-kit/test/run-launch-page.js. The data-testids: probe-offer (the dialog), probe-offer-pr
// (a checkbox), probe-offer-limits, probe-offer-run, probe-offer-later, probe-offer-error.
const test = require('node:test');
const assert = require('node:assert/strict');
const { deferred } = require('@craftorio/ui-kit/test/agent-chat-page-harness');
const L = require('@craftorio/ui-kit/test/run-launch-page');
const P = require('../project-wizard/project-import-607-page');

const SLOW = { timeout: 60000 };
const PID = P.PID;
const NOTHING_YET = { report: null, limits: { known: false }, facts: [], decisions: [] };
const NEW = { step: 'understood', picks: { source: 'new', name: 'Web Shop' }, finished: false };

/** "All right?" reached, then Activate, the offer left as it comes. */
async function activated({ others, answer, folded = false, reduced = false, api = {}, ...opts } = {}) {
  const engine = L.fakeEngine({ others, answer });
  const page = await P.toSummary({ ...opts, api: { probeReport: async () => P.clone(NOTHING_YET), ...engine.api, ...api } });
  engine.attach(page);
  const flight = L.holdFlight(page);
  if (reduced) L.reduceMotion(page);
  if (folded) await L.fold(page);
  await P.activate(page, { offer: 'open' });
  return { page, flight, engine };
}
const offered = async (opts) => {
  const out = await activated(opts);
  L.need(out.page, 'probe-offer', 'the probe is offered after Activate');
  return out;
};
const open = (page) => L.shown(L.tid(page, 'probe-offer'));
async function press(page, testid) {
  L.need(page, testid).click();
  await P.settle(10);
}
const started = (page) => P.clone(page.callsTo('startRun').map(([opts]) => opts));
const nothingMoved = (page, flight) => {
  const { dot, pulsing, said } = L.cue(page);
  assert.deepEqual([flight.count(), dot, pulsing, said], [0, false, false, ''], 'no circle, no pulse, nothing said');
};

// ---- what it says ----------------------------------------------------------------------------------------------------

test('#627 once the project is active and its page open, the Oracle offers the probe: its tests run, nothing is changed', SLOW, async () => {
  const { page } = await offered();
  assert.deepEqual([page.record.project.active, P.screen(page), page.run('state.view')], [true, null, 'project']);
  const text = L.flat(L.tid(page, 'probe-offer'));
  assert.match(text, /Nothing is changed in your project/);
  assert.match(text, /tests/i, 'it says the project\'s tests run');
  assert.doesNotMatch(text, /read[- ]only/i);
  assert.deepEqual(['probe-offer-run', 'probe-offer-later'].map((id) => L.flat(L.need(page, id))), ['Run now', 'Leave it for later']);
  assert.equal(page.document.activeElement?.closest('[data-testid="probe-offer"]') == null, false, 'the dialog holds the focus');
});

test('#627 the offer in Portuguese', SLOW, async () => {
  const { page } = await offered({ lang: 'pt-BR' });
  const text = L.flat(L.tid(page, 'probe-offer'));
  assert.match(text, /Nada é alterado no seu projeto/);
  assert.match(text, /Seu time pode receber um aviso/i);
  assert.match(text, /testes/i);
  assert.doesNotMatch(text, /só leitura|somente leitura/i);
  assert.deepEqual(['probe-offer-run', 'probe-offer-later'].map((id) => L.flat(L.need(page, id))), ['Rodar agora', 'Deixar para depois']);
});

test('#627 a failed activation shows no offer; the one that works after it does', SLOW, async () => {
  let fail = true;
  let record = null;
  const { page } = await activated({ api: { finishOnboarding: async () => {
    if (fail) throw new Error('EBUSY');
    record.project = { ...record.project, active: true };
    return {};
  } } });
  record = page.record;
  assert.equal(open(page), false, 'nothing is offered');
  fail = false;
  await P.activate(page, { offer: 'open' });
  assert.equal(open(page), true, 'offered once the project is active (probe-offer)');
});

test('#627 a new empty project, with nothing to build or test, is not offered the probe', SLOW, async () => {
  const { page } = await activated({ wizard: NEW });
  assert.equal(page.record.project.active, true);
  assert.equal(open(page), false);
});

// ---- the time and cost -----------------------------------------------------------------------------------------------

test('#627 the offer shows the last probe\'s time and cost', SLOW, async () => {
  const { page } = await offered({ api: { probeReport: async () => ({ ...NOTHING_YET, limits: { known: true, duration_ms: 660000, cost_usd: 0.42 } }) } });
  const text = L.flat(L.need(page, 'probe-offer-limits'));
  assert.match(text, /\b11\s?m/i);
  assert.match(text, /0[.,]42/);
});

for (const [name, probeReport] of [
  ['before the first probe', async () => P.clone(NOTHING_YET)],
  ['when they cannot be read', async () => { throw new Error('EACCES'); }],
  ['when the last probe cost nothing (a simulated one)', async () => ({ ...NOTHING_YET, limits: { known: true, duration_ms: 660000, cost_usd: 0 } })],
]) {
  test(`#627 the time and cost are said as not known yet ${name}, never $0`, SLOW, async () => {
    const { page } = await offered({ api: { probeReport } });
    const text = L.flat(L.need(page, 'probe-offer-limits'));
    assert.match(text, /not known|unknown/i);
    assert.doesNotMatch(text, /\$\s?0/);
  });
}

// ---- the test pull request -------------------------------------------------------------------------------------------

test('#627 Run now starts probe.yaml for this project, with no pull request unless it is ticked', SLOW, async () => {
  const { page } = await offered();
  const box = L.need(page, 'probe-offer-pr');
  assert.equal(box.checked, false, 'off by default');
  assert.match(L.flat(L.tid(page, 'probe-offer')), /your team may get a notice/i);
  await press(page, 'probe-offer-run');
  const [run] = started(page);
  assert.deepEqual([run?.file, run?.projectId, run?.inputs?.repo_path, run?.inputs?.open_pr], ['probe.yaml', PID, '/ws/repos/web-shop', false]);
});

test('#627 the pull request ticked is sent as open_pr', SLOW, async () => {
  const { page } = await offered();
  L.need(page, 'probe-offer-pr').click();
  await press(page, 'probe-offer-run');
  assert.deepEqual(started(page).map((r) => r.inputs.open_pr), [true]);
});

test('#627 a project without a remote repository does not see the pull request and sends open_pr: false', SLOW, async () => {
  const { page } = await offered({ project: { repo: null } });
  assert.equal(L.shown(L.tid(page, 'probe-offer-pr')), false);
  await press(page, 'probe-offer-run');
  assert.deepEqual(started(page).map((r) => r.inputs.open_pr), [false]);
});

test('#627 the run is simulated in simulation-only mode, and real otherwise', SLOW, async () => {
  const modes = [];
  for (const simulationOnly of [true, false]) {
    const { page } = await offered({ api: { appInfo: async () => ({ simulationOnly }) } });
    await press(page, 'probe-offer-run');
    modes.push(started(page).map((r) => r.mock));
  }
  assert.deepEqual(modes, [[true], [false]]);
});

// ---- left for later --------------------------------------------------------------------------------------------------

for (const [name, leave] of [
  ['Leave it for later', async (page) => press(page, 'probe-offer-later')],
  ['Escape', async (page) => { page.dom.keydown(page.document.activeElement, 'Escape'); await P.settle(10); }],
]) {
  test(`#627 ${name} starts nothing and leaves the person on the project's page, the focus on a visible control`, SLOW, async () => {
    const { page, flight } = await offered();
    await leave(page);
    assert.deepEqual([open(page), page.run('state.view'), started(page).length], [false, 'project', 0]);
    nothingMoved(page, flight);
    const focused = page.document.activeElement;
    assert.deepEqual([focused === page.document.body, L.shown(focused)], [false, true]);
  });
}

// ---- one run, or none ------------------------------------------------------------------------------------------------

test('#627 a second click on Run now starts nothing more', SLOW, async () => {
  const gate = deferred();
  const { page } = await offered({ answer: async (opts, start) => { await gate.promise; return start(opts); } });
  const button = L.need(page, 'probe-offer-run');
  button.click();
  button.click();
  await P.settle(5);
  button.click();
  gate.resolve();
  await P.settle(10);
  assert.equal(started(page).length, 1);
});

for (const [name, answer, reason] of [
  ['a refusal', async () => { throw new Error('1 of 1 runs in progress: wait for one to finish'); }, /1 of 1 runs in progress/],
  ['an answer that asks for confirmation', async () => ({ confirm: 'An ended run kept its work', kept: { runId: 'old-1' }, runId: 'old-1' }), /An ended run kept its work/],
]) {
  test(`#627 ${name} stays in the dialog with its reason, with no movement, and can be tried again`, SLOW, async () => {
    const { page, flight } = await offered({ answer });
    await press(page, 'probe-offer-run');
    assert.equal(open(page), true, 'the dialog stays');
    assert.match(L.flat(L.need(page, 'probe-offer-error')), reason);
    nothingMoved(page, flight);
    await press(page, 'probe-offer-run');
    assert.equal(started(page).length, 2, 'Run now works again');
  });
}

// ---- the launch ------------------------------------------------------------------------------------------------------

test('#627 the launch: the dialog closes, the circle flies, the indicator pulses with 1, and only then it is said where the run is', SLOW, async () => {
  const { page, flight } = await offered();
  await press(page, 'probe-offer-run');
  await L.inTheAir(page, flight);
  assert.equal(open(page), false, 'the dialog closed before the circle left');
  await L.landed(page, flight, { count: 1 });
  assert.equal(page.run('state.view'), 'project', 'the run is not opened by itself');
  const focused = page.document.activeElement;
  assert.deepEqual([focused === page.document.body, L.shown(focused)], [false, true], 'the focus is on a visible control');
});

test('#627 with the sidebar folded and two runs already live, the folded button pulses with 3', SLOW, async () => {
  const others = [L.liveRun('other-1', 'feature', 'x'), L.liveRun('other-2', 'fix', 'x')];
  const { page, flight } = await offered({ folded: true, others });
  await press(page, 'probe-offer-run');
  await L.inTheAir(page, flight);
  await L.landed(page, flight, { folded: true, count: 3 });
});

test('#627 with reduced motion the launch has no circle, and the same count and words', SLOW, async () => {
  const { page, flight } = await offered({ reduced: true });
  await press(page, 'probe-offer-run');
  assert.equal(!!(await L.waitFor(() => L.cue(page).said, 6000)), true, 'the words appear (run-launch-said)');
  assert.deepEqual([open(page), flight.count(), L.cue(page).count], [false, 0, '1']);
});
