// #729: decision points whose advice cannot come from a model session, and the red-landing answer of a
// verify_failed gate (lands_red: approve).
// Seams: createOracle(...).wake({ gates, banners }) with the appendRunEvent hook (the run events), and
// oracle-gate-brief.js gateOptions (the options the advice is checked against).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createOracle } = require('../../domains/oracle/oracle');
const { gateOptions } = require('../../domains/oracle/oracle-gate-brief');

const FAILURE = { name: 'signs in', file: 'test/auth.test.js', error: 'expected 200, got 500' };
const fenced = (advice) => `My view.\n\n\`\`\`json\n${JSON.stringify(advice)}\n\`\`\`\n`;
const hasNoOption = (advice) => advice.option === undefined || advice.option === null || advice.option === '';

function setup(t, overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oracle-advice-points-'));
  const modelRequests = [];
  const runEvents = [];
  const oracle = createOracle({
    dir: () => dir,
    tools: () => [],
    skillsDirs: () => [],
    settings: () => ({}),
    agent: () => ({ model: 'claude-opus-5-5', effort: 'high' }),
    refuseReal: () => { throw new Error('These tests use local substitutes only.'); },
    gateTurn: async (request) => {
      modelRequests.push(request);
      return { text: fenced({ state: 'ready', option: 'reject', confidence: 'high', reason: 'Fix it first.' }), costUsd: 0 };
    },
    appendRunEvent: (runId, event) => { runEvents.push({ ...event, runId }); },
    ...overrides,
  });
  t.after(() => {
    oracle.release();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, modelRequests, oracle, runEvents };
}

const gateAdvices = (runEvents, approvalId) => runEvents
  .filter((e) => e.type === 'oracle.advice' && e.approval_id === approvalId).map((e) => e.oracleAdvice);
const bannerAdvices = (runEvents, runId) => runEvents
  .filter((e) => e.type === 'oracle.advice' && e.key === 'banner' && e.runId === runId).map((e) => e.oracleAdvice);

// ---- another app process owns the Oracle ----

test('#729 a wake the Oracle cannot claim (another process) ends each gate and banner in failed with the reason', async (t) => {
  const { dir, modelRequests, oracle, runEvents } = setup(t);
  // a live process on this machine (the test runner's parent) holds the Oracle
  const now = new Date().toISOString();
  fs.writeFileSync(path.join(dir, 'owner.json'), JSON.stringify({ pid: process.ppid, host: os.hostname(), started_at: now, heartbeat_at: now, role: 'oracle' }));

  const res = await oracle.wake({
    gates: [{ runId: 'run-a', approvalId: 'gate-1', brief: 'The suite failed.', options: [{ id: 'approve' }, { id: 'reject' }], level: 3 }],
    banners: [{ runId: 'run-b', options: [{ id: 'develop' }, { id: 'test' }], level: 2 }],
    mock: true,
  });

  assert.equal(res?.skipped, 'another-process');
  assert.equal(modelRequests.length, 0, 'no session starts');
  const gate = gateAdvices(runEvents, 'gate-1').pop();
  assert.equal(gate?.state, 'failed');
  assert.match(String(gate?.reason || ''), /another app process/);
  assert.equal(hasNoOption(gate), true);
  const banner = bannerAdvices(runEvents, 'run-b').pop();
  assert.equal(banner?.state, 'failed');
  assert.match(String(banner?.reason || ''), /another app process/);
  assert.equal(hasNoOption(banner), true);
  assert.deepEqual(runEvents.filter((e) => e.type === 'approval.resolved' || e.type === 'run.resume').map((e) => e.type), []);
});

// ---- verify_failed: lands_red: approve ----

const VERIFY_FAILED = {
  lands_red: 'approve',
  shape: {
    options: [
      { id: 'approve', label: 'Approve', consequence: 'Goes on to open the pull request.' },
      { id: 'reject', label: 'Reject', consequence: 'Sends the change back to the developer.' },
    ],
  },
};

test('#729 a gate that declares lands_red marks that answer, whatever its consequence says', () => {
  const options = gateOptions(VERIFY_FAILED);
  assert.deepEqual(options.map((o) => [o.id, o.landsRed === true]), [['approve', true], ['reject', false]]);
  const plain = gateOptions({ shape: VERIFY_FAILED.shape });
  assert.deepEqual(plain.map((o) => [o.id, o.landsRed === true]), [['approve', false], ['reject', false]]);
  const approveReject = gateOptions({ lands_red: 'approve' });
  assert.deepEqual(approveReject.map((o) => [o.id, o.landsRed === true]), [['approve', true], ['reject', false]]);
});

for (const [name, checker, allowed] of [
  ['without a base check', undefined, false],
  ['with the red proved on the base', async () => ({ ok: false, command: 'node --test test/auth.test.js', text: 'fails on main too' }), true],
]) {
  test(`#729 verify_failed (lands_red: approve): an advice naming approve ${name}`, async (t) => {
    const { oracle, runEvents } = setup(t, {
      ...(checker ? { gateChecker: checker } : {}),
      gateTurn: async () => ({ text: fenced({ state: 'ready', option: 'approve', confidence: 'high', reason: 'The red is not this change\'s.' }), costUsd: 0 }),
    });
    const gate = { runId: 'run-v', approvalId: 'verify-1', brief: 'The verification failed.', options: gateOptions(VERIFY_FAILED), level: 3, failures: [FAILURE] };
    await oracle.wake({ gates: [gate], mock: true });

    const final = gateAdvices(runEvents, 'verify-1').pop();
    assert.ok(final, 'an advice is emitted');
    if (allowed) {
      assert.equal(final.state, 'ready');
      assert.equal(final.option, 'approve');
    } else {
      assert.equal(final.state, 'none');
      assert.equal(hasNoOption(final), true, `option: ${final.option}`);
    }
  });
}
