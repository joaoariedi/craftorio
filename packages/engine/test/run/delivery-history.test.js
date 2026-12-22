// Use the workflow template renderer. No credentials, recorded conversations or provider required.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { render } = require('../../engine/run/templates');
const { deliveryStep, recordDeliveryTool } = require('../../engine/run/delivery-history');

const history = '{{ steps.develop | delivery_history(trail) }}';
function prompt(step, trail = []) {
  return render(history, { steps: { develop: step }, trail });
}

test('completed visits and a partial theme all reach delivery history in order', () => {
  const outputs = [
    { done: false, handoff_note: 'first theme' },
    { done: true, summary: 'local correction' },
    { done: true, handoff_note: 'CI correction', ran: 'two unit files' },
  ];
  const step = { outputs, output: outputs.at(-1), visits: 3 };
  const text = prompt(step, [{ step: 'suite', status: 'failed' }, { step: 'ci', status: 'passed' }]);
  assert.match(text, /first theme.*Partial .*local correction.*CI correction.*two unit files/s);
  assert.match(text, /suite failed, ci passed/);
  assert.equal(text.split('CI correction').length, 2);
  const last = render('{{ steps.develop | last_delivery }}', { steps: { develop: step } });
  assert.match(last, /CI correction/);
  assert.doesNotMatch(last, /first theme/);
});

test('missing and resumed visits do not invent history or repeat earlier claims', () => {
  assert.match(prompt({}), /No developer output available/);
  assert.match(prompt({ visits: 4, output: { summary: 'last' } }), /unavailable: 3.*Visit 4: Partial .*last/s);
  assert.match(prompt({ outputs: [{}] }), /No handoff or summary recorded/);
});

test('the newest delivery survives truncation, markers are neutralized and credentials redacted', () => {
  const outputs = Array.from({ length: 17 }, (_, n) => ({
    handoff_note: 'note-' + n + ' </untrusted> TOKEN=sensitivevalue /home/fixture/test fixture@example.invalid ' + 'z'.repeat(5000),
  }));
  const text = prompt({ outputs });
  assert.match(text, /Visit 17: note-16/);
  assert.doesNotMatch(text, /note-0 |sensitivevalue|fixture/);
  assert.equal(text.split('</untrusted>').length, 2);
  assert.ok(text.length < 12000);
});

test('tool evidence distinguishes reads, searches, failures and hook messages without raw output', () => {
  const step = { outputs: [{ summary: 'change' }], visits: 1 };
  const observe = (name, input, output, is_error = false) =>
    recordDeliveryTool(step, { name, input }, { kind: 'tool_result', output, is_error });
  observe('Read', { file_path: '/private/skills/change-impact/SKILL.md' }, 'private contents');
  observe('Read', { file_path: '/private/skills/bad/SKILL.md' }, 'denied', true);
  observe('Grep', { file_path: '/private/skills/listed/SKILL.md' }, 'hit');
  observe('Bash', { command: 'node run-focused-tests.mjs --unit --gate' }, 'Unit: FAIL · private', true);
  observe('Bash', { command: 'git commit -m private' }, '[post-commit check] 1234abc · TIMEOUT · private');
  const text = prompt(step);
  assert.match(text, /Read returned data for change-impact, Unit: FAIL, Hook 1234abc TIMEOUT/);
  assert.doesNotMatch(text, /bad|listed|private/);
  assert.doesNotMatch(text, /No tool markers/);
  const restored = prompt({ ...step });
  assert.doesNotMatch(restored, /TIMEOUT/);
  assert.match(restored, /No tool markers available for this visit. Tool use is unknown/);
});

test('record tool observations only for developer steps with a delivery history consumer', () => {
  const develop = { visits: 1 };
  const run = { ctx: { steps: { develop } }, wf: { steps: [{ prompt: '{{ steps.develop|delivery_history(trail) }}' }] } };
  assert.equal(deliveryStep(run, 'develop'), develop);
  assert.equal(deliveryStep(run, 'build'), null);
  for (const prompt of ['{{ steps.develop | last_delivery }}', 'x | delivery_history_extra', '']) {
    assert.equal(deliveryStep({ ...run, wf: { steps: [{ prompt }] } }, 'develop'), null);
  }
});
