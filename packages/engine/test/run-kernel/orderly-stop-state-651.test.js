// #651: what a recovery reads of an orderly stop (`run.stopping`): the turns it cut are lost turns (recorded:
// the stop counted them), with the conversation they ran in and when their step began; who asked the stop
// (stopOf); a run with no step yet (notStartedYet); and when a cut conversation may be continued (cutConversation).
const test = require('node:test');
const assert = require('node:assert/strict');
const { cutConversation, notStartedYet, recoveryStateFromEvents, resumedNotStarted, stopOf } = require('../../engine/run/resume');

const snap = (id, extra = {}) => ({ id, agent: 'dev', provider: 'claude', model: 'm', mode: 'ephemeral', turns: 0, cost_usd: 0, ...extra });

const CUT = [
  { seq: 1, type: 'workflow.started', ts: '2026-12-11T18:00:00.000Z' },
  { seq: 2, type: 'step.started', step_id: 'develop', visit: 1, ts: '2026-12-11T18:10:00.000Z' },
  { seq: 3, type: 'session.opened', session_id: 's2', session: snap('s2') },
  { seq: 4, type: 'session.message_sent', session_id: 's2', step_id: 'develop', turn: 1 },
  { seq: 5, type: 'session.stream', session_id: 's2', turn: 1, item: { kind: 'session', sessionId: 'claude-conv-1' } },
  { seq: 6, type: 'session.stream', session_id: 's2', turn: 1, item: { kind: 'tool_call', id: 't1', name: 'Edit', input: { file_path: 'src/a.js' } } },
  { seq: 7, type: 'session.stream', session_id: 's2', turn: 1, item: { kind: 'tool_result', id: 't1', output: 'ok' } },
];
// what WorkflowRun#stop({ restart: true }) writes before the process ends (the 2026-12-11 log of #567's run)
const STOP = (by) => [
  { seq: 8, type: 'run.stopping', by },
  { seq: 9, type: 'session.attempt_stopped', session_id: 's2', turn: 1, step_id: 'develop', attempt: 1, error: 'Cancelled', cost_usd: 0.4 },
  { seq: 10, type: 'session.closed', session_id: 's2', status: 'failed', session: snap('s2', { closed_at: '2026-12-11T18:18:48.000Z' }) },
];

test('a turn an orderly stop cut is a lost turn, already recorded, with its conversation and when its step began', () => {
  const [lost, ...more] = recoveryStateFromEvents([...CUT, ...STOP('restart')]).lostTurns;
  assert.equal(more.length, 0);
  assert.deepEqual([lost.session_id, lost.step_id, lost.turn, lost.recorded], ['s2', 'develop', 1, true]);
  assert.deepEqual(lost.calls.map((c) => [c.name, c.result?.output]), [['Edit', 'ok']]);
  assert.equal(lost.providerSessionId, 'claude-conv-1');
  assert.equal(lost.since, '2026-12-11T18:10:00.000Z');
});

test('a crash still gives its open turn, not recorded; an owner\'s stop and a recovered stop give none', () => {
  const [crash] = recoveryStateFromEvents(CUT).lostTurns;
  assert.deepEqual([crash.session_id, crash.recorded], ['s2', false]);
  assert.deepEqual(recoveryStateFromEvents([...CUT, ...STOP('owner')]).lostTurns, []);
  const recovered = [...CUT, ...STOP('restart'), { seq: 11, type: 'run.recovered', step_id: 'develop', after_seq: 10 }];
  assert.deepEqual(recoveryStateFromEvents(recovered).lostTurns, [], 'the recovery after the stop told them already');
});

test('stopOf: who asked the last stop since the last recovery', () => {
  assert.equal(stopOf(CUT), null);
  assert.equal(stopOf([...CUT, ...STOP('restart')]), 'restart');
  assert.equal(stopOf([...CUT, ...STOP('owner')]), 'owner');
  assert.equal(stopOf([...CUT, ...STOP('restart'), { type: 'run.recovered', step_id: 'develop' }]), null);
});

test('notStartedYet: a run with no step started, routed to or recovered at', () => {
  const opened = [{ type: 'workflow.started' }, { type: 'session.opened', session_id: 'orchestrator' }, { type: 'worktree.ready' }];
  assert.equal(notStartedYet(opened), true);
  assert.equal(notStartedYet([...opened, { type: 'run.recovered', step_id: 'plan' }]), false);
  assert.equal(notStartedYet(CUT), false);
  assert.equal(notStartedYet([...opened, { type: 'workflow.finished', status: 'cancelled' }]), false);
  assert.equal(resumedNotStarted(opened), false);
});

test('a run of Resume from step with no step yet is not started from the beginning: it stays for Resume from step', () => {
  const resumed = [{ type: 'workflow.started', resumed_from: { run_id: 'r1', step: 'develop' }, carried_steps: { plan: { output: {}, visits: 1 } } }, { type: 'worktree.ready' }];
  assert.equal(notStartedYet(resumed), false, 'its first step would redo the steps it carried');
  assert.equal(resumedNotStarted(resumed), true);
  assert.equal(resumedNotStarted([...resumed, { type: 'step.started', step_id: 'develop', visit: 1 }]), false, 'once a step started, it is recovered as any run');
});

test('cutConversation: only the same provider and account, a provider that resumes by id, a real run', () => {
  const providers = { claude: { resume_args: ['--resume', '{{ session_id }}'] }, grok: {} };
  const resume = { providerSessionId: 'claude-conv-1', provider: 'claude', account: 'A' };
  const session = (extra = {}) => ({ provider: 'claude', account: 'A', providerSessionId: null, ...extra });
  assert.equal(cutConversation({ resume, session: session(), providers, simulated: false }), true);
  assert.equal(cutConversation({ resume, session: session(), providers, simulated: true }), false, 'never in a simulation');
  assert.equal(cutConversation({ resume, session: session({ account: 'B' }), providers, simulated: false }), false, 'never on another account (#312)');
  assert.equal(cutConversation({ resume: { ...resume, provider: 'grok' }, session: session({ provider: 'grok' }), providers, simulated: false }), false, 'a provider that cannot resume by id');
  assert.equal(cutConversation({ resume, session: session({ providerSessionId: 'other' }), providers, simulated: false }), false, 'a session already in its own conversation');
  assert.equal(cutConversation({ resume: null, session: session(), providers, simulated: false }), false);
});
