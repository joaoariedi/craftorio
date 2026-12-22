// #451: a run recovered at start-up while it waits at a human gate keeps that same gate (same id, same
// message): the recovery neither asks the gate again under a new id nor emits a new approval.requested
// (which woke the Oracle and notified the owner on every app start). A "crash" is a finished mock run whose
// folder is cut back to its first approval.requested, as in recover-live-runs-607.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readRun } = require('../../domains/run/runs');
const { setupWorkspace } = require('../../domains/workspace/workspace');
const { createService } = require('../../service');
const { RESUME_WORKFLOW } = require('./helpers');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DEAD_PID = 999999;

async function waitFor(fn, what, ms = 20000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(50);
  }
}

const untilIdle = (service) => waitFor(() => service.api['runs:active']().length === 0, 'the service to be idle', 60000);

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recover-gate-451-ws-'));
  const cliHome = fs.mkdtempSync(path.join(os.tmpdir(), 'recover-gate-451-cli-'));
  process.env.CRAFTORIO_SIMULATION_ONLY = '1';
  process.env.CRAFTORIO_MOCK_DELAY_SCALE ??= '0.05';
  const services = [];
  t.after(async () => {
    for (const s of services) {
      if (s.down) continue;
      for (const run of s.api['runs:active']()) {
        try { s.api['run:stop']({ runId: run.runId }); } catch { /* already ended */ }
      }
      await untilIdle(s.service).catch(() => {});
      s.service.shutdown();
    }
    for (let i = 0; ; i++) {
      try { fs.rmSync(dir, { recursive: true, force: true }); break; } catch (e) {
        if (i >= 100 || !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(e.code)) throw e;
        await sleep(100);
      }
    }
    fs.rmSync(cliHome, { recursive: true, force: true });
  });
  return { dir, cliHome, services };
}

function boot(sc, { autoApprove = true } = {}) {
  const service = createService({ host: { trashItem: async () => {}, appVersion: '9.9.9', isPackaged: false, cliHome: sc.cliHome } });
  const events = [];
  service.events.on('run:event', (ev) => {
    events.push(ev);
    if (autoApprove && ev.type === 'approval.requested') setImmediate(() => service.api['approval:resolve']({ runId: ev.run_id, id: ev.approval_id, answer: true }));
  });
  const s = { service, api: service.api, events, down: false };
  sc.services.push(s);
  service.setWorkspace(setupWorkspace(sc.dir, { persist: false }));
  fs.writeFileSync(path.join(service.workspace().workflows, 'fixture-resume.yaml'), RESUME_WORKFLOW);
  return s;
}

function shutdown(s) { s.service.shutdown(); s.down = true; }

const readLines = (runDir) => fs.readFileSync(path.join(runDir, 'events.jsonl'), 'utf8').split('\n').filter(Boolean);
const readEvents = (runDir) => readLines(runDir).map((l) => JSON.parse(l));

// the log cut back after event `cutIndex`, no summary, a stale owner and the active-run marker
function crash(ws, runDir, cutIndex) {
  const lines = readLines(runDir).slice(0, cutIndex + 1);
  fs.writeFileSync(path.join(runDir, 'events.jsonl'), lines.join('\n') + '\n');
  fs.rmSync(path.join(runDir, 'summary.json'), { force: true });
  fs.rmSync(path.join(runDir, 'result.md'), { force: true });
  const beat = new Date(Date.now() - 60000).toISOString();
  fs.writeFileSync(path.join(runDir, 'owner.json'), JSON.stringify({ pid: DEAD_PID, host: os.hostname(), started_at: beat, heartbeat_at: beat }));
  fs.writeFileSync(ws.activeRun, JSON.stringify([{ runId: path.basename(runDir), workflow: 'fixture-resume', mock: true, project: null, title: null }]));
  return lines.length;
}

const gatesOf = (s, runId) => s.api['runs:active']().find((r) => r.runId === runId)?.gates || [];

async function crashAtGate(t) {
  const sc = scratch(t);
  const a = boot(sc);
  const { runId } = await a.api['run:start']({ file: 'fixture-resume.yaml', inputs: {}, mock: true });
  await waitFor(() => a.events.some((e) => e.type === 'workflow.finished' && e.run_id === runId), 'the run to end');
  await untilIdle(a.service);
  const ws = a.service.workspace();
  const runDir = path.join(ws.runs, runId);
  shutdown(a);

  const before = readEvents(runDir);
  const askedAt = before.findIndex((e) => e.type === 'approval.requested');
  assert.ok(askedAt >= 0, 'the run asked its gate');
  const original = before[askedAt];
  const kept = crash(ws, runDir, askedAt);
  return { sc, runId, runDir, original, kept };
}

test('#451 a run recovered while waiting at a gate keeps the same gate (id, message) and emits no new approval.requested', async (t) => {
  const { sc, runId, runDir, original, kept } = await crashAtGate(t);
  const b = boot(sc, { autoApprove: false });
  await waitFor(() => gatesOf(b, runId).length > 0, 'the recovered run to wait at its gate');
  await sleep(300);

  const gates = gatesOf(b, runId);
  assert.equal(gates.length, 1, 'one gate open');
  assert.equal(gates[0].step_id, 'approve');
  assert.equal(gates[0].approval_id, original.approval_id, 'the same gate id as before the restart');
  assert.equal(gates[0].message, original.message, 'the same gate message');

  const after = readEvents(runDir).slice(kept);
  assert.deepEqual(after.filter((e) => e.type === 'approval.requested').map((e) => e.approval_id), [], 'no new gate event in the log');
  assert.equal(after.some((e) => e.type === 'step.started' && e.step_id === 'approve'), false, 'the gate step is not entered again');
  assert.equal(b.events.some((e) => e.type === 'approval.requested' && e.run_id === runId), false, 'no gate event heard live (it wakes the Oracle)');

  // the owner answers the gate they already saw: its id still works and the run ends
  assert.equal(b.api['approval:resolve']({ runId, id: original.approval_id, answer: true }), true);
  await waitFor(() => fs.existsSync(path.join(runDir, 'summary.json')), 'the recovered run to end');
});

test('#729 a run recovered at its gate shows the gate with the last Oracle advice recorded before the restart', async (t) => {
  const { sc, runId, runDir, original } = await crashAtGate(t);
  const advice = (state, extra = {}) => JSON.stringify({
    type: 'oracle.advice', ts: new Date().toISOString(), run_id: runId, approval_id: original.approval_id,
    oracleAdvice: { state, level: 2, confidence: 'high', evidence: [], at: '2026-12-12T15:02:11Z', ...extra },
  });
  // analysed before the restart (oracle.gate_analysis): the Oracle does not analyse it again
  const analysis = JSON.stringify({ type: 'oracle.gate_analysis', ts: new Date().toISOString(), run_id: runId, approvalId: original.approval_id, text: 'Analysed.' });
  fs.appendFileSync(path.join(runDir, 'events.jsonl'), [analysis, advice('thinking'), advice('ready', { option: 'approve', reason: 'The change matches the issue.' })].join('\n') + '\n');

  const b = boot(sc, { autoApprove: false });
  await waitFor(() => gatesOf(b, runId).length > 0, 'the recovered run to wait at its gate');
  const [gate] = gatesOf(b, runId);
  assert.equal(gate.approval_id, original.approval_id);
  assert.equal(gate.oracleAdvice?.state, 'ready', 'the latest recorded advice, not the thinking before it');
  assert.equal(gate.oracleAdvice?.option, 'approve');
  assert.equal(gate.oracleAdvice?.reason, 'The change matches the issue.');
});

test('#714 recovery keeps the gate and returns intact issue metadata from a large legacy startup event', async (t) => {
  const { sc, runId, runDir, original } = await crashAtGate(t);
  const [first, ...rest] = readLines(runDir);
  const started = JSON.parse(first);
  assert.equal(started.type, 'workflow.started');
  const issue = {
    number: 714,
    url: 'https://github.com/eduardogalbiati/craftorio/issues/714',
    title: 'Legacy gate 🧪',
    labels: ['type:fix'],
  };
  const legacyIssue = { body: '', ...issue };
  started.issues = [legacyIssue];
  const emojiOffset = Buffer.from(JSON.stringify(started)).indexOf('🧪');
  assert.ok(emojiOffset >= 0);
  // Put the first byte of the emoji at the end of the first 64 KiB read.
  legacyIssue.body = 'x'.repeat(64 * 1024 - 1 - emojiOffset);
  fs.writeFileSync(path.join(runDir, 'events.jsonl'), [JSON.stringify(started), ...rest, ''].join('\n'));
  assert.equal(readRun(path.dirname(runDir), runId)?.issues?.[0]?.title, issue.title);

  const b = boot(sc, { autoApprove: false });
  await waitFor(() => gatesOf(b, runId).length > 0, 'the run with a large startup event to recover its gate');
  const active = b.api['runs:active']().find((r) => r.runId === runId);
  assert.deepEqual(active.gates.map((gate) => gate.approval_id), [original.approval_id]);
  assert.deepEqual(active.issues, [issue]);
});
