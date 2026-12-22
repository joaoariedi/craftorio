const test = require('node:test');
const assert = require('node:assert/strict');
const I18n = require('@craftorio/shared/i18n');
const { RunChatModel } = require('../../views/runchat/run-chat-model');

const T = (m, s = 0) => new Date(Date.UTC(2026, 10, 27, 12, m, s)).toISOString();
test.afterEach(() => I18n.setLanguage('en'));

const { activity } = require('./run-chat-harness');
function events() {
  return [
    { seq: 0, type: 'workflow.started', run_id: 'r1', workflow: 'feature', ts: T(0) },
    { seq: 1, type: 'step.started', step_id: 'rule_check', visit: 1, step_type: 'check', agent: null, ts: T(1) },
    { seq: 2, type: 'log', level: 'info', kind: 'check', step_id: 'rule_check', status: 'skipped', message: 'rule_check: Rule checks skipped: the project has no check command.', ts: T(1, 1) },
    { seq: 3, type: 'step.finished', step_id: 'rule_check', visit: 1, ts: T(1, 2), output: { kind: 'check', status: 'skipped', command: '', findings: [], message: 'Rule checks skipped: the project has no check command.', round: 1 } },
  ];
}

function skippedRuleCheck() {
  const m = new RunChatModel();
  for (const ev of events()) m.apply(ev);
  const [it] = m.items.filter((i) => i.kind === 'orchestrator' && i.step === 'rule_check');
  assert.ok(it, 'the run chat has an orchestrator message for rule_check');
  return it;
}

function pillText(lang) {
  const { $, textOf } = activity(events(), lang);
  return textOf($('.ra-machine [data-status="skipped"]'));
}

test('#117 run chat: a skipped Rule checks step is not shown as passed', () => {
  assert.notEqual(skippedRuleCheck().state, 'passed');
});

test('#117 run chat (en): a skipped Rule checks step reads "Skipped", not "Passed"', () => {
  const label = pillText('en');
  assert.match(label, /Skipped/);
  assert.doesNotMatch(label, /Passed/);
});

test('#117 run chat (pt-BR): a skipped Rule checks step reads "Ignorado", not "Passou"', () => {
  const label = pillText('pt-BR');
  assert.match(label, /Ignorado/);
  assert.doesNotMatch(label, /Passou/);
});
