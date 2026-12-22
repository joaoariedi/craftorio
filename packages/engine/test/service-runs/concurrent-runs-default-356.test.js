// #356 a fresh install runs several workflows at once: the SDLC flow writes the spec (a write-doc run)
// while the person makes the screen's mockup (the designer is a run too). Settings › Execution's
// concurrent runs are on by default in a new workspace, up to the machine profile's limit (2 when the
// machine is unknown); when the limit does refuse a run, the refusal names the run in the way.
// Acceptance tests, written before the code.
//
// Seams (as pr-monitor-service-809.test.js): the runs area on a small ctx (packages/engine/service/areas/runs.js
// gives `active` and slotProblem); the live write-doc run is a fake real (mock: false) entry of ctx.active,
// since automated checks never start real runs. #428: the machine is stubbed (machine-profile.js readMachine),
// so the profile's limit does not follow the test machine: an 8-thread, 16 GB machine allows 2 runs at once
// (a GitHub runner, 4 threads and 16 GB, allows 1 and refused the second run).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { setupWorkspace } = require('../../domains/workspace/workspace');
const workspace = require('../../domains/workspace/settings');
const machineProfile = require('../../domains/machine/machine-profile');

const GIB = 1024 ** 3;
const machine = (threads, gb) => ({ threads, totalBytes: gb * GIB, freeBytes: gb * GIB / 2, platform: 'linux' });

const SPEC_RUN = '20261206-171923-c5b0cc1e';

function freshCtx(t, hw = machine(8, 16)) {
  t.mock.method(machineProfile, 'readMachine', () => hw);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'concurrent-356-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ws = setupWorkspace(dir, { persist: false });
  const ctx = { ws, events: new EventEmitter() };
  Object.assign(ctx, require('../../service/areas/runs')(ctx));
  // the mockup of "Resumo do mês" being generated: a real code run holding a slot (#741: a write-doc run no
  // longer holds one, document runs have their own limit; document-runs-slots.test.js)
  ctx.active.set(SPEC_RUN, {
    runId: SPEC_RUN, projectId: 'craftorio-demo', mock: false, status: 'running', approvals: new Map(), prMonitor: null,
    wf: { metadata: { name: 'mockup-generate' } }, file: path.join(ws.workflows, 'mockup-generate.yaml'),
    inputs: { kind: 'spec', title: 'Resumo do mês' }, title: 'Resumo do mês',
    pendingGates: () => [], displayNames: () => ({ steps: {} }), stop: () => {},
  });
  return ctx;
}

test('#356 a fresh workspace allows several workflows at once', (t) => {
  const ctx = freshCtx(t);
  assert.equal(workspace.readSettings(ctx.ws).concurrentRuns.enabled, true);
});

test('#356 a workspace saved before keeps its setting: off when it saved none, on when it chose it', (t) => {
  const ctx = freshCtx(t);
  fs.writeFileSync(ctx.ws.settings, JSON.stringify({ language: { interface: 'pt-BR' } }));
  assert.equal(workspace.readSettings(ctx.ws).concurrentRuns.enabled, false);
  assert.match(ctx.slotProblem({ mock: false, projectId: 'craftorio-demo' }), /already running/);
  fs.writeFileSync(ctx.ws.settings, JSON.stringify({ concurrentRuns: { enabled: true, max: 2, perProject: null, countSimulations: false } }));
  assert.equal(workspace.readSettings(ctx.ws).concurrentRuns.enabled, true);
});

test('#356 a fresh workspace starts a mockup designer run while another run is active', (t) => {
  const ctx = freshCtx(t);
  assert.equal(machineProfile.proposeLimits(machineProfile.readMachine()).concurrentRuns, 2);
  assert.equal(ctx.slotProblem({ mock: false, projectId: 'craftorio-demo' }), '');
});

// #428 the same fresh workspace on a machine the profile sizes to 1 run (4 threads, 16 GB): the limit refuses
// the second run and names the run in the way and where to raise the limit
test('#356 a fresh workspace on a machine sized to one run refuses the second, naming the run in the way', (t) => {
  const ctx = freshCtx(t, machine(4, 16));
  assert.match(ctx.slotProblem({ mock: false, projectId: 'craftorio-demo' }), /^1 of 1 runs in progress \(mockup-generate "Resumo do mês"\).*Settings › Execution/);
});

test('#356 when the limit refuses a run, the refusal names the run in the way', (t) => {
  const ctx = freshCtx(t);
  workspace.writeSettings(ctx.ws, { concurrentRuns: { enabled: false, max: 2, perProject: null, countSimulations: false } });
  assert.match(ctx.slotProblem({ mock: false, projectId: 'craftorio-demo' }), /mockup-generate|Resumo do mês/);
});
