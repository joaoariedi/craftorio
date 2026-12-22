// #584 (regression, written before the fix): a usage limit with no other account and no fallback
// chain makes the turn wait for the reset (`run.waiting_credits`), whether or not accounts are
// registered in Settings. The usual set-up (one Claude account, the one the computer is signed in
// with, nothing registered) has no `session.account`: recoverTurn
// (packages/engine/engine/run/accounts.js) only waited when the session had one, so the limit ended
// the step and the run. Same seams as test/platform/provider-accounts-312.test.js.
require('../../domains/run').useRunComposition(); // #499: these tests start runs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.CRAFTORIO_MOCK_DELAY_SCALE = '0.02';

const ONE_STEP = `apiVersion: craftorio/v1
kind: Workflow
metadata: { name: fixture-quota-wait-584 }
providers:
  claude:
    type: claude-code
    command: claude
    args: ["-p", "--output-format", "stream-json", "--verbose", "--model", "{{ model }}"]
    resume_args: ["--resume", "{{ session_id }}"]
agents:
  writer: { provider: claude, model: claude-opus-5-5, session: ephemeral }
steps:
  - id: write
    agent: writer
    prompt: "Write the document."
`;

function tmpDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A run expected to wait for the limit's reset: stopped as soon as it waits, or after 15 s
async function runUntilWaiting(t, options) {
  const { WorkflowRun } = require('../../engine/workflow');
  const dir = tmpDir(t, 'quota-wait-584-');
  const file = path.join(dir, 'wf.yaml');
  fs.writeFileSync(file, ONE_STEP);
  const run = new WorkflowRun({ file, inputs: {}, mock: true, runsDir: path.join(dir, 'runs'), skillsDirs: [], ...options });
  const events = [];
  let waits = 0; // #821: the turns that wait for credits, as the run waits
  run.on('event', (ev) => {
    events.push(ev);
    if (ev.type === 'run.waiting_credits') setImmediate(() => { waits = run.creditWaits.size; run.stop(); });
  });
  const guard = setTimeout(() => run.stop(), 15000);
  try { await run.start(); } finally { clearTimeout(guard); }
  return { events, waits, waitsAfter: run.creditWaits.size, finished: events.find((e) => e.type === 'workflow.finished') || {} };
}

for (const [label, accounts] of [['no accounts option', undefined], ['an empty accounts setting', {}]]) {
  test(`#584 one signed-in account, nothing registered (${label}): a usage limit waits for the reset instead of failing`, async (t) => {
    const before = Date.now();
    const { events, finished, waits, waitsAfter } = await runUntilWaiting(t, {
      ...(accounts ? { accounts } : {}),
      accountCooldownMs: 3600000,
      mockSequences: { usage_limits: ['claude'] },
    });
    const wait = events.find((e) => e.type === 'run.waiting_credits');
    assert.ok(wait, `the run waits for the limit (finished: ${finished.status} ${finished.error || ''})`);
    assert.equal(wait.agent, 'writer');
    assert.equal(wait.step_id, 'write');
    assert.equal(wait.provider, 'claude');
    // the mock's Claude message gives a reset in the past: the cooldown applies
    assert.equal(typeof wait.until, 'string', 'the waiting state gives the time the limit is back');
    assert.equal(Math.abs(Date.parse(wait.until) - (before + 3600000)) < 5 * 60000, true, `until ≈ now + 1 h: ${wait.until}`);
    assert.equal(finished.status, 'cancelled', 'stopped by the person, not failed');
    assert.deepEqual([waits, waitsAfter], [1, 0], '#821: the run says it waits for credits, only while it does');
  });
}

test('#584 out of credits with no reset time still fails the run, with or without an account registered', async (t) => {
  const dir = tmpDir(t, 'quota-wait-584-acc-');
  for (const accounts of [undefined, { claude: [{ name: 'Claude A', dir, enabled: true }] }]) {
    const { events, finished } = await runUntilWaiting(t, { ...(accounts ? { accounts } : {}), mockSequences: { credits_out: ['claude'] } });
    assert.equal(events.some((e) => e.type === 'run.waiting_credits'), false, 'no wait: buying credits is up to the person');
    assert.equal(finished.status, 'failed');
    assert.match(String(finished.error), /Credit balance is too low/);
  }
});

test('#584 isCreditsOut: out of credits, not a usage limit that resets', () => {
  const { isCreditsOut } = require('../../engine/providers');
  for (const m of ['Credit balance is too low', 'Your team has either used all available credits or reached its monthly spending limit.', 'insufficient_quota']) {
    assert.equal(isCreditsOut(m), true, m);
  }
  for (const m of ['Claude AI usage limit reached|1760227200', "You've hit your 5-hour limit · resets 5:40pm", "You've hit your usage limit. Upgrade to Plus to continue using Codex", "You've reached your free Grok Build usage limit"]) {
    assert.equal(isCreditsOut(m), false, m);
  }
});
