// #627 (internals): what the launch cue of a probe leaves behind and how it ends: the folded button goes on with the
// live runs while the launched probe is live and nothing waits; opening the indicator's panel ends the cue; a second
// launch replaces the first one's; a run that waits for the person gets its number back after the cue. Only the probe's
// guard shows its question in the panel. Also ProbeStart's words in the platform's own noun. Seam: ../run-launch-page.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadPage, settle } = require('../agent-chat-page-harness');
const L = require('../run-launch-page');

const PROJECT = { id: 'p1', name: 'Web Shop', repo: 'https://gitlab.com/acme/web-shop.git', folder: '/ws/web-shop', exists: true, isGit: true, active: true };
const RECT = '{ left: 400, top: 300, width: 100, height: 40 }';

async function pageWith({ folded = false, others = [] } = {}) {
  const engine = L.fakeEngine({ others });
  const page = await loadPage({ api: { getSettings: async () => ({ setupDone: true }), listProjects: async () => [PROJECT], ...engine.api } });
  engine.attach(page);
  const flight = L.holdFlight(page);
  if (folded) await L.fold(page);
  const launch = async () => {
    const { runId } = engine.start({ file: 'probe.yaml', projectId: 'p1', mock: true, inputs: {} });
    page.run(`void RunQueue.launch('${runId}', ${RECT})`);
    await settle(5);
    return runId;
  };
  return { engine, flight, launch, page };
}

test('#627 opening the panel from the indicator ends the cue: nothing pulses nor speaks any more', async () => {
  const { flight, launch, page } = await pageWith();
  await launch();
  await L.landed(page, flight, { count: 1 });
  page.$('#nav-run-queue').click();
  await settle(5);
  const { pulsing, said } = L.cue(page);
  assert.deepEqual([pulsing, said, L.tids(page, 'run-launch-said').length], [false, '', 0]);
});

test('#627 the folded button keeps the count while the launched probe is live, and drops it when it ends', async () => {
  const { engine, flight, launch, page } = await pageWith({ folded: true });
  const runId = await launch();
  await L.landed(page, flight, { count: 1, folded: true });
  page.$('[data-testid="rail-queue"]').click();
  await settle(5);
  assert.deepEqual([L.cue(page, { folded: true }).pulsing, L.cue(page, { folded: true }).count], [false, '1']);
  engine.live.length = 0;
  engine.push({ run_id: runId, seq: 2, type: 'workflow.finished', status: 'success' });
  const gone = await L.waitFor(() => !/1/.test(L.cue(page, { folded: true }).count));
  assert.equal(gone, true, 'no live run, no count');
});

test('#627 a second launch replaces the cue of the first: one circle, said once', async () => {
  const { flight, launch, page } = await pageWith();
  await launch();
  await launch();
  assert.equal(L.tids(page, 'run-launch-dot').length, 1);
  await L.landed(page, flight, { count: 2 });
});

test('#627 with another run waiting for the person, the cue counts the live runs, then the indicator asks for the answer again', async () => {
  const gate = { approval_id: 'g1', step_id: 'review', message: 'Accept the work?', choices: [{ id: 'approve', label: 'Yes' }] };
  const { flight, launch, page } = await pageWith({ others: [L.liveRun('other-1', 'feature', 'p1', { waiting: 1, gates: [gate] }), L.liveRun('other-2', 'fix', 'p1')] });
  const button = page.$('#nav-run-queue');
  assert.deepEqual([L.cue(page).count, button.dataset.panel], ['1', 'actions'], 'one run waits for the person');
  await launch();
  await L.landed(page, flight, { count: 3 });
  button.click();
  await settle(5);
  assert.deepEqual([L.cue(page).pulsing, L.cue(page).count, button.dataset.panel], [false, '1', 'actions']);
});

test('#627 only the probe\'s guard shows its question in the panel: another workflow\'s decision stays as it was', async () => {
  const gate = (step_id) => ({ approval_id: 'g1', step_id, message: 'Accept the work?', choices: [{ id: 'approve', label: 'Yes' }] });
  const { page } = await pageWith({ others: [
    L.liveRun('feature-1', 'feature', 'p1', { waiting: 1, gates: [gate('guard')] }),
    L.liveRun('probe-1', 'probe', 'p1', { waiting: 1, gates: [gate('guard')] }),
  ] });
  page.$('#nav-run-queue').click();
  await settle(10);
  const rows = L.tids(page, 'run-queue-panel-item').map((el) => [el.dataset.rq, el.querySelector('[data-testid="run-queue-question"]') !== null]);
  assert.deepEqual(rows.sort(), [['feature-1', false], ['probe-1', true]]);
});

test('#627 run-queue.css: with reduced motion the launched indicator does not pulse', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'run-queue.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const reduced = [...css.matchAll(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{((?:[^{}]*\{[^{}]*\})*)/g)].map((m) => m[1]).join('');
  assert.match(reduced, /\[data-launched="true"\][^{}]*\{[^{}]*animation:\s*none/);
});

test('#627 the pull request choice speaks the platform\'s words, and is nothing without a remote', async () => {
  const { page } = await pageWith();
  page.sandbox.probeProject = PROJECT;
  assert.match(page.run("ProbeStart.choiceHtml(probeProject, { testid: 'x' })"), /Open a test merge request/);
  assert.equal(page.run("ProbeStart.choiceHtml({ ...probeProject, repo: null }, { testid: 'x' })"), '');
});
