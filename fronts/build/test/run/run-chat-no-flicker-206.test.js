const test = require('node:test');
const assert = require('node:assert/strict');

const RUN = '20261201-120000-flk00206';
const T0 = Date.parse('2026-12-01T12:00:00.000Z');
const at = (s) => new Date(T0 + s * 1000).toISOString();
let seq = 0;
const ev = (o) => ({ seq: ++seq, run_id: RUN, ...o });

const START = () => [
  ev({ type: 'workflow.started', ts: at(0), workflow: 'feature', file: 'feature.yaml', inputs: { task: 'Stop the flicker' }, mock: true }),
];
const TRANSITIONS = () => [
  ev({ type: 'step.transition', ts: at(1), from: 'plan', to: 'develop', when: 'true' }),
  ev({ type: 'step.transition', ts: at(2), from: 'develop', to: 'suite', when: 'true' }),
];
const SUITE = () => [
  ev({ type: 'step.started', ts: at(3), step_id: 'suite', visit: 1, iteration: 1, step_type: 'suite', agent: null }),
  ev({ type: 'step.log', ts: at(3), step_id: 'suite', path: 'logs/suite-1.log', command: 'npm test' }),
  ev({ type: 'log', ts: at(4), level: 'info', message: 'suite: npm test (round 1, timeout 30 min, log logs/suite-1.log)' }),
];
const DEVELOPER = () => [
  ev({ type: 'session.opened', ts: at(5), session_id: 's1', session: { agent: 'developer', provider: 'mock', model: 'claude-opus-5-5' } }),
  ev({ type: 'step.started', ts: at(5), step_id: 'develop', agent: 'developer' }),
];
const GATE = () => [
  ev({ type: 'step.started', ts: at(6), step_id: 'approve', agent: 'human' }),
  ev({ type: 'approval.requested', ts: at(7), approval_id: 'a1', step_id: 'approve', message: 'The long message of the gate.', brief: { headline: 'Approve the change?', body: 'The suite passed.' } }),
];

const { activity } = require('./run-chat-harness');
const sent = () => ev({ type: 'session.message_sent', session_id: 's1', turn: 1, step_id: 'develop', ts: at(5) });

test('#206 unrelated events retain the same message and avatar', () => {
  const { $, emit } = activity([...START(), ...SUITE()]);
  const button = $('.ra-message');
  const avatar = $('.ra-face');
  emit(...TRANSITIONS());
  assert.ok($('.ra-message') === button);
  assert.ok($('.ra-face') === avatar);
});

test('#206 usage and context events leave a live turn intact', () => {
  const { $, emit } = activity([...START(), ...DEVELOPER(), sent()]);
  const button = $('.ra-message');
  emit(ev({ type: 'session.usage', session_id: 's1', usage: { input: 50 } }),
    ev({ type: 'log', kind: 'context_allowance', message: 'reserve' }));
  assert.ok($('.ra-message') === button);
});

test('#206 a live suite finishes in place and retains expanded timing', () => {
  const { $, emit } = activity([...START(), ...SUITE()]);
  const machine = $('.ra-machine');
  const face = $('.ra-face');
  const times = $('.ra-times');
  times.open = true;
  emit(ev({ type: 'step.finished', step_id: 'suite', ts: at(15), output: { status: 'fail' } }));
  assert.ok($('.ra-machine') === machine);
  assert.ok($('.ra-face') === face);
  assert.ok($('.ra-times') === times && times.open);
  assert.ok($('[data-status="failed"]'));
});

test('#206 a gate answer updates the same message and avatar without losing focus', () => {
  const { $, document, emit } = activity([...START(), ...GATE()]);
  const question = $('.ra-human');
  const face = $('.ra-face');
  $('.ra-message').focus();
  emit(ev({ type: 'approval.resolved', approval_id: 'a1', choice: 'approve', ts: at(10) }));
  assert.ok($('.ra-human') === question);
  assert.ok($('.ra-face') === face);
  assert.ok(document.activeElement === $('.ra-message'));
  assert.equal($('[data-testid="run-chat-gate-state"]').dataset.state, 'answered');
});

test('#206 a burst of 50 tools updates the current turn once without duplicating it', () => {
  const { $, emit, box } = activity([...START(), ...DEVELOPER(), sent()]);
  const row = $('.ra-agent');
  emit(...Array.from({ length: 50 }, (_, id) => ev({ type: 'session.stream', session_id: 's1', turn: 1, item: { id, kind: 'tool_call', name: 'Read' } })));
  assert.equal(box.querySelectorAll('.ra-agent').length, 1);
  assert.ok(row === $('.ra-agent'));
  assert.equal(row.closest('li')._turn.calls.length, 50);
});

test('#206 thinking is private and a public reply updates the same robot', () => {
  const { $, box, emit, textOf } = activity([...START(), ...DEVELOPER(), sent()]);
  const face = $('.ra-face');
  emit(ev({ type: 'session.stream', session_id: 's1', turn: 1, item: { kind: 'thinking', text: 'private' } }));
  assert.doesNotMatch(textOf(box), /private/);
  emit(ev({ type: 'session.message_received', session_id: 's1', turn: 1, text: 'Ready' }));
  assert.ok(face === $('.ra-face'));
  assert.match(textOf(box), /Ready/);
});

test('#206 an expanded answer stays expanded while another turn is added', () => {
  const { $, emit } = activity([...START(), ...DEVELOPER(), sent()]);
  emit(ev({ type: 'session.message_received', session_id: 's1', turn: 1, text: 'Message '.repeat(100) }));
  const toggle = $('[data-activity-more]');
  toggle.click();
  emit(...GATE());
  assert.ok(toggle === $('[data-activity-more]'));
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
});
