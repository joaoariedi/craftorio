const test = require('node:test');
const assert = require('node:assert/strict');
const { textOf } = require('@craftorio/ui-kit/test/mini-dom');

const RUN = '20261130-120000-uni00201';
const T0 = Date.parse('2026-11-30T12:00:00.000Z');
const at = (s) => new Date(T0 + s * 1000).toISOString();
const CHOICES = [{ id: 'take_major', label: 'Take the major upgrade' }, { id: 'accept_risk', label: 'Accept the risk' }];

// a run that: starts (with two inputs), has the developer answer, moves on (two transitions), runs a failing
// suite, switches an account, then waits at a gate
function events() {
  let seq = 0;
  const ev = (o) => ({ seq: ++seq, run_id: RUN, ...o });
  return [
    ev({ type: 'workflow.started', ts: at(0), workflow: 'security', file: 'security.yaml', inputs: { task: 'Fix the finding of next', package: 'next', fixed_version: '15.5.28' }, mock: true }),
    ev({ type: 'session.opened', ts: at(1), session_id: 's1', session: { agent: 'developer', provider: 'mock', model: 'claude-opus-5-5' } }),
    ev({ type: 'step.started', ts: at(1), step_id: 'try_major', agent: 'developer' }),
    ev({ type: 'session.message_sent', ts: at(2), session_id: 's1', turn: 1, step_id: 'try_major' }),
    ev({ type: 'session.message_received', ts: at(60), session_id: 's1', turn: 1, step_id: 'try_major', text: 'Upgraded next to 15.5.28.', cost_usd: 0, duration_ms: 58000 }),
    ev({ type: 'step.finished', ts: at(60), step_id: 'try_major' }),
    ev({ type: 'step.transition', ts: at(61), from: 'try_major', to: 'major_tests', when: 'true' }),
    ev({ type: 'step.started', ts: at(61), step_id: 'major_tests', visit: 1, iteration: 1, step_type: 'suite', agent: null }),
    ev({ type: 'step.log', ts: at(61), step_id: 'major_tests', path: 'logs/major_tests-1.log', command: 'npm test' }),
    ev({ type: 'log', ts: at(62), level: 'info', message: 'suite: npm test (round 1, timeout 30 min, log logs/major_tests-1.log)' }),
    ev({ type: 'log', ts: at(180), level: 'warn', kind: 'suite', step_id: 'major_tests', status: 'fail', failures: 2, message: 'major_tests: The suite failed in round 1 (`npm test`): 2 failing tests. Log: logs/major_tests-1.log' }),
    ev({ type: 'step.finished', ts: at(180), step_id: 'major_tests', visit: 1, iteration: 1, duration_ms: 119000, output: { kind: 'suite', status: 'fail', round: 1, scope: 'full', command: 'npm test', log: 'logs/major_tests-1.log', exit_code: 1, duration_ms: 118000, passed: 40, failed: 2, failures: [{ test: 'renews the cookie', file: 'app/api/session.test.ts' }], preexisting: [] } }),
    ev({ type: 'step.transition', ts: at(181), from: 'major_tests', to: 'major_gate', when: 'true' }),
    ev({ type: 'agent.account_switch', ts: at(182), agent: 'developer', step_id: 'try_major', from: 'personal', to: 'work', reason: 'usage limit' }),
    ev({ type: 'step.started', ts: at(183), step_id: 'major_gate', agent: 'human' }),
    ev({ type: 'approval.requested', ts: at(184), approval_id: 'a1', step_id: 'major_gate', message: 'Only a major upgrade of next fixes the finding.', choices: CHOICES }),
  ];
}

const { activity } = require('./run-chat-harness');

test('#201 Activity uses one message layout for each speaker, with author and timestamp', () => {
  const { box } = activity(events());
  const messages = [...box.querySelectorAll('.ra-line')];
  assert.deepEqual(messages.map(m => m.dataset.speaker), ['agent', 'machine', 'agent', 'human']);
  for (const message of messages) {
    assert.ok(message.querySelector('.ra-face').firstElementChild);
    assert.ok(message.querySelector('.ra-bubble .ra-message'));
    assert.ok(textOf(message.querySelector('.ra-by strong')).trim());
    assert.ok(textOf(message.querySelector('time')).trim());
  }
});

test('#201 Activity names the speakers and preserves the answer and model', () => {
  const { $, box } = activity(events());
  assert.match(textOf($('.ra-agent')), /developer/i);
  assert.match(textOf($('.ra-agent')), /Upgraded next to 15.5.28/);
  assert.match(textOf($('[data-testid="run-chat-turn-model"]')), /claude-opus-5-5/);
  assert.match(textOf($('.ra-machine')), /Orchestrator/);
  assert.match(textOf($('.ra-human')), /Human decision/);
  assert.doesNotMatch(textOf(box), /fixed_version/);
});

test('#201 A failed suite carries a failure pill, elapsed time and its log only in details', () => {
  const { $ } = activity(events());
  assert.ok($('.ra-machine [data-status="failed"]'));
  assert.match(textOf($('.ra-times')), /119000ms/);
  assert.doesNotMatch(textOf($('.ra-machine')), /logs\//);
  assert.equal($('.ra-machine').closest('li')._turn.log, 'logs/major_tests-1.log');
});

test('#201 An account switch explains both accounts and the limit', () => {
  const { $ } = activity(events());
  const line = $('[data-testid="run-chat-account-switch"]');
  assert.match(textOf(line), /work.*personal.*limit/);
});

test('#201 Waiting gates link to the live gate, and an answer stays with its question', () => {
  let opened = 0;
  const { $, view, emit } = activity(events(), 'en', { gate() { opened++; } });
  view.approvals.set('a1', events().at(-1));
  emit();
  assert.equal($('[data-testid="run-chat-gate-state"]').dataset.state, 'waiting');
  $('[data-activity-gate]').click();
  assert.equal(opened, 1);
  view.approvals.clear();
  emit({ type: 'approval.resolved', approval_id: 'a1', choice: 'take_major', ts: at(190) });
  assert.equal($('[data-testid="run-chat-gate-state"]').dataset.state, 'answered');
  assert.match(textOf($('[data-testid="run-chat-reply"]')), /Take the major upgrade/);
  assert.equal($('[data-activity-gate]'), null);
});

test('#201 Read-only activity never offers a gate action', () => {
  const { $, view, emit } = activity(events(), 'en', { gate() {} });
  view.approvals.set('a1', events().at(-1));
  view.past = true;
  emit();
  assert.equal($('[data-activity-gate]'), null);
});

test('#201 pt-BR labels the decision, the account switch and the orchestrator', () => {
  const { $ } = activity(events(), 'pt-BR');
  assert.match(textOf($('.ra-human')), /Decisão humana/);
  assert.match(textOf($('.ra-human')), /Aguardando decisão/);
  assert.match(textOf($('.ra-machine')), /Orquestrador/);
  assert.match(textOf($('[data-testid="run-chat-account-switch"]')), /atingiu o limite/);
});

test('#201 Robots.speaker: the orchestrator\'s console and the people as in the proposal\'s drawings', () => {
  const sandbox = { window: {} };
  require('vm').runInNewContext(require('fs').readFileSync(require.resolve('@craftorio/ui-kit/robots.js'), 'utf8'), sandbox);
  const { speaker } = sandbox.window.Robots;
  const orch = speaker('orchestrator');
  assert.match(orch, /viewBox="-98\.6 -148 237\.04 275"/, 'the console, framed as in the proposal');
  for (const c of ['#3DDC97', '#FFB020', '#6EA8FF', '#090c14']) assert.ok(orch.includes(c), `the console's ${c}`);
  const ask = speaker('ask');
  const you = speaker('you');
  for (const svg of [ask, you]) assert.match(svg, /viewBox="-62\.74 -214 148 148"/, 'the person cut at the chest, in a square');
  assert.ok(ask.includes('#E0A93B') && ask.includes('>?</text>'), 'the question: amber shirt and "?"');
  assert.ok(you.includes('#4F7CC9') && you.includes('M9 24 L16 32 L28 13'), 'you: blue shirt and the check mark');
});
