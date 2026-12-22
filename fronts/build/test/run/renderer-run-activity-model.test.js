const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function activity(events, more = {}) {
  const window = {
    I18n: require('@craftorio/shared/i18n'),
    Providers: require('@craftorio/shared/providers'),
    SessionCost: require('@craftorio/shared/session-cost'),
    RunChatModel: require('../../views/runchat/run-chat-model'),
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../../views/run/run-activity-model'), 'utf8'), { window });
  return JSON.parse(JSON.stringify(window.RunActivityModel.build({ events, ...more })));
}
const session = { agent: 'developer', model: 'unpriced-test', provider: 'codex' };
const message = (type, extra) => ({ type: 'session.' + type, session_id: 'one', step_id: 'develop', turn: 1, ...extra });
const stream = item => message('stream', { ts: 1234, item });
const start = [message('opened', { session }), message('message_sent', { ts: 1000, prompt: 'private' })];
const answer = message('message_received', {
  ts: 1500, text: 'Done.\n```json\n{"private": true}\n```',
  usage: { input: 50, output: 25, cache_read: 90, cache_write: 0, reasoning: 10 }, cost_usd: null,
});

test('Activity uses public answers and explicit tool results, keeping parallel calls paired in event order', () => {
  const events = [
    ...start,
    stream({ kind: 'thinking', text: 'private' }),
    stream({ kind: 'tool_call', name: 'shell', id: 'a', input: 'private' }),
    stream({ kind: 'tool_call', name: 'read', id: 'b' }),
    stream({ kind: 'tool_call', name: 'list', id: 'c' }),
    stream({ kind: 'tool_result', id: 'b', output: 'private', is_error: false }),
    stream({ kind: 'tool_result', id: 'a', is_error: true }),
    stream({ kind: 'tool_result', id: 'c', output: 'private' }),
  ];
  const [live] = activity(events);
  assert.equal(live.status, 'running');
  assert.equal(live.costUsd, null);
  assert.deepEqual(live.calls.map(c => [c.at, c.name, c.status]), [[1234, 'shell', 'failed'], [1234, 'read', 'done'], [1234, 'list', 'unknown']]);
  events.push(answer);
  const [item] = activity(events);
  assert.deepEqual(activity(events, { past: true }), [item]);
  assert.equal(item.id, live.id);
  assert.equal(item.status, 'done');
  assert.equal(item.text, 'Done.');
  assert.equal(item.tokens, 75);
  assert.equal(item.cacheRead, 90);
  assert.equal(item.cacheWrite, null);
  assert.equal(item.costUsd, null);
  assert.equal(item.start, 1000);
  assert.equal(item.end, 1500);
  assert.doesNotMatch(JSON.stringify(item), /private/);
});

test('Only a saved handoff explicitly delivered to the same agent appears as received', () => {
  const events = [...start, answer, { type: 'handoff.saved', session_id: 'one', step_id: 'develop', agent: 'developer', note: 'Next' },
    message('message_sent', { turn: 2, prompt: 'private' }),
    message('message_received', { turn: 2, cost_usd: 0.25 }),
    message('message_sent', { turn: 3, prompt: 'private<handoff_note>\nNext\n</handoff_note>' })];
  const rows = activity(events, { past: true });
  assert.equal(rows[0].handoff, 'Next');
  assert.equal(rows[1].receivedHandoff, '');
  assert.equal(rows[1].costUsd, 0.25);
  assert.equal(rows[2].receivedHandoff, 'Next');
  assert.equal(rows[2].status, 'unknown');
  assert.doesNotMatch(JSON.stringify(rows), /private/);
});

test('Activity follows machine outcomes and keeps each gate with its actual response', () => {
  const events = [
    { type: 'step.started', step_id: 'suite', visit: 2, step_type: 'suite', ts: 1 },
    { type: 'step.finished', step_id: 'suite', output: { status: 'hang' }, ts: 2 },
    { type: 'approval.requested', step_id: 'review', approval_id: 'a', choices: [{ id: 'revise', label: 'Revise' }], ts: 3 },
  ];
  const [suite, gate] = activity(events);
  assert.equal(suite.status, 'failed');
  assert.equal(suite.visit, 2);
  assert.equal(gate.status, 'waiting');
  events.push({ type: 'approval.resolved', approval_id: 'a', choice: 'revise', feedback: 'Check again', ts: 4 });
  const result = activity(events);
  assert.equal(result.length, 2);
  assert.equal(result[1].status, 'done');
  assert.equal(result[1].decision, 'Revise\nCheck again');
});

test('A supervisor decision replaces its pending row, excluding the private supervisor session', () => {
  const events = [
    { type: 'supervisor.started', step_id: 'build', ts: 1 },
    message('message_sent', { step_id: 'build:supervisor', prompt: 'private' }),
    message('message_received', { step_id: 'build:supervisor', text: 'private' }),
    { type: 'supervisor.decision', step_id: 'build', ts: 3, action: 'goto', goto: 'develop', explanation: 'Retry', instruction: 'private' },
  ];
  const rows = activity(events);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].agent, 'supervisor');
  assert.equal(rows[0].answeredGate, false);
  assert.equal(rows[0].decision, 'goto → develop');
  assert.equal(rows[0].text, 'Retry');
  assert.doesNotMatch(JSON.stringify(rows), /private/);
});

test('Replaying a recovered run keeps only the restored gate pending, without duplicating its first request', () => {
  const gate = { type: 'approval.requested', approval_id: 'gate', step_id: 'review', ts: 2 };
  const events = [
    { type: 'workflow.started', resumed_from: { run_id: 'prior-run', step: 'develop' }, inputs: { token: 'private' } },
    gate, { ...gate, approval_id: 'stale' }, gate,
    { type: 'run.recovered', kept_gate: 'gate', ts: 3, step_id: 'review' },
    { type: 'agent.fallback', step_id: 'develop', agent: 'developer', from: 'first', to: 'second', reason: 'private', seq: 5 },
  ];
  const rows = activity([...events, events.at(-1)]);
  assert.match(rows[0].text, /prior-run/);
  assert.deepEqual(rows.filter(r => r.kind === 'human').map(r => r.status), ['waiting', 'unknown']);
  assert.match(rows.at(-1).text, /first → second/);
  assert.equal(rows.length, 5);
  assert.doesNotMatch(JSON.stringify(rows), /private/);
});

test('An active machine turn follows the safe log path and fallback reasons only name the limit', () => {
  const [machine, change, account, fail] = activity([
    { type: 'workflow.started', display: { steps: { suite: 'Checks' } } },
    { type: 'step.started', step_id: 'suite', step_type: 'suite' },
    { type: 'step.log', step_id: 'suite', path: 'logs/test.log', command: 'npm test' },
    { type: 'agent.fallback', from: 'x:first', to: 'y:second', reason: 'usage limit private' },
    { type: 'agent.account_switch', from: 'A', to: 'B' },
    { type: 'step.finished', step_id: 'develop', error: true, output: { error: 'Unable to continue' } },
  ]);
  assert.equal(machine.log, 'logs/test.log');
  assert.equal(machine.testCommand, 'npm test');
  assert.equal(machine.stepName, 'Checks');
  assert.equal(change.fallback, true);
  assert.match(change.text, /x · first → y · second usage limit$/);
  assert.equal(account.accountSwitch, true);
  assert.equal(fail.failed, true);
  assert.equal(fail.error, 'Unable to continue');
});

test('Machine details omit unsafe paths and commands with arguments', () => {
  const [suite] = activity([
    { type: 'step.started', step_id: 'suite', step_type: 'suite' },
    { type: 'step.finished', step_id: 'suite', output: { command: 'npm test -- private', log: 'logs/../private', passed: 1, failed: 2, round: 2 } },
  ]);
  assert.deepEqual(suite.counts, { passed: 1, failed: 2 });
  assert.equal(suite.round, 2);
  assert.doesNotMatch(JSON.stringify(suite), /private/);
});

test('Only public subagent and model metadata are passed to Activity', () => {
  const [turn] = activity([
    message('opened', { session: { ...session, mode: 'review', effort: 'high' } }),
    message('message_sent', { prompt: 'private' }),
    stream({ kind: 'tool_call', name: 'Task', input: { subagent_type: 'Explore', description: 'Review changes', prompt: 'private' } }),
    stream({ kind: 'tool_call', name: 'Read', input: { description: 'private' } }),
    answer,
  ]);
  assert.equal(turn.mode, 'review');
  assert.equal(turn.effort, 'high');
  assert.deepEqual(turn.calls[0].subagent, { type: 'Explore', description: 'Review changes' });
  assert.equal(turn.calls[1].subagent, undefined);
  assert.doesNotMatch(JSON.stringify(turn), /private/);
});


test('A suite waiting on memory returns to running without a second turn', () => {
  const events = [
    { type: 'step.started', step_id: 'suite', step_type: 'suite' },
    { type: 'log', step_id: 'suite', kind: 'memory_hold', message: 'Waiting' },
  ];
  assert.equal(activity(events)[0].status, 'waiting');
  events.push({ type: 'log', message: 'suite: npm test (round 1, timeout 30 min, log logs/tests.log)' });
  const result = activity(events);
  assert.equal(result.length, 1);
  assert.equal(result[0].status, 'running');
  assert.equal(result[0].timeoutMin, 30);
});

test('A compact replay retains unlinked tool failures on their turn without guessing or exposing output', () => {
  const [a,b] = activity([...start,
    stream({ kind: 'tool_call', name: 'Read' }), stream({ kind: 'tool_call', name: 'Write' }),
    stream({ kind: 'tool_result', is_error: true, output: 'private' }), answer,
    message('message_sent', { turn: 2, ts: 2000 }), { ...stream({ kind: 'tool_call', name: 'Read' }), turn: 2 },
  ], { past: true });
  assert.deepEqual(a.calls.map(c => c.status), ['unknown','unknown']);
  assert.deepEqual(a.unlinkedFailures, [{ at: 1234, after: 2 }]);
  assert.deepEqual(b.unlinkedFailures, []);
  assert.doesNotMatch(JSON.stringify(a), /private/);
});

test('Activity uses the shared supervisor route and delegation metadata', () => {
  const [turn, supervisor] = activity([...start,
    stream({ kind: 'tool_call', name: 'Agent', input: { description: 'x'.repeat(205) } }), answer,
    { type: 'supervisor.decision', kind: 'escalation', action: 'route', route: 'accept', step_id: 'gate', ts: 2000 },
  ]);
  assert.deepEqual(turn.calls[0].subagent, { type: 'general-purpose', description: 'x'.repeat(200) + '…' });
  assert.equal(supervisor.answeredGate, true);
  assert.match(supervisor.decision, /accept/);
});
