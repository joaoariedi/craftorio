const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const { createDom, textOf } = require('@craftorio/ui-kit/test/mini-dom');
const { withI18n } = require('@craftorio/shared/test/i18n-sandbox');
const { agentLabel, esc } = require('@craftorio/ui-kit/test/page-pieces');

function activity() {
  const { document, window, errors } = createDom();
  const $ = s => document.querySelector(s);
  document.body.innerHTML = '<div id="run-activity"></div>';
  const sandbox = withI18n({
    $, window, document, esc, agentLabel, timeOf: String, fmtUsd: String, fmtNum: String,
    RunMetrics: { duration: ms => ms + 'ms' },
    StatusPill: require('@craftorio/ui-kit/status-pill'),
  });
  window.RunActivityModel = { build: view => view.rows };
  const context = vm.createContext(sandbox);
  for (const script of ['@craftorio/ui-kit/dialog.js', '../../views/run/run-activity.js']) {
    vm.runInContext(fs.readFileSync(require.resolve(script), 'utf8'), context);
  }
  return { $, document, errors, render: window.RunActivity.render };
}

test('Activity retains expanded answers while live turns arrive, and inspects only recorded data', () => {
  const { $, render, errors, document } = activity();
  const row = {
    id: 'turn:one:1', sessionId: 'one', kind: 'agent', agent: 'writer', step: 'draft', start: 10, turn: 1,
    text: '<img src=x>' + ' reply'.repeat(90), model: 'custom', handoff: 'continue here', receivedHandoff: 'start here',
    input: 0, output: 17, cacheRead: 3, cacheWrite: null, costUsd: null, status: 'done',
    unlinkedFailures: [{ at: 13, after: 2 }],
    calls: [{ at: 11, name: '<script>', status: 'unknown' }, { at: 12, name: 'Read', status: 'failed' }],
  };
  const view = { run: { id: 'r1' }, rows: [row] };
  let session;
  const actions = { sessions(id) { session = id; } };
  render(view, actions);
  const more = $('[data-activity-more]');
  more.click();
  const open = $('.ra-message');
  open.focus();
  view.rows.push({ id: 'gate:x', kind: 'human', text: 'Proceed?', decision: 'Continue', status: 'done', calls: [] });
  render(view, actions);
  assert.equal(more.getAttribute('aria-expanded'), 'true');
  assert.ok(document.activeElement === open);
  assert.match(textOf($('.ra-human')), /Continue/);
  open.click();
  assert.match(textOf($('.ra-sheet')), /No result recorded/);
  assert.match(textOf($('.ra-sheet')), /Tool failure without a matching call/);
  assert.match(textOf($('.ra-message')), /Tool failure without a matching call/);
  assert.match(textOf($('.ra-sheet')), /continue here/);
  assert.equal($('img'), null);
  assert.equal($('script'), null);
  $('[aria-controls="ra-input"]').click();
  assert.equal($('#ra-output').hidden, true);
  assert.equal($('#ra-input').hidden, false);
  assert.match(textOf($('#ra-input')), /start here/);
  $('[data-activity-session]').click();
  assert.equal(session, 'one');
  assert.equal($('.ra-sheet'), null);
  assert.deepEqual(errors, []);
});

test('An active approval links to its gate; history is read only and closes a previous inspector', () => {
  const { $, render, errors } = activity();
  let gates = 0;
  const actions = { gate: () => gates++ };
  const view = { run: { id: 'live' }, approvals: new Map([['id', {}]]),
    rows: [{ id: 'gate:id', kind: 'human', text: 'Choose', calls: [], status: 'waiting' }] };
  render(view, actions);
  $('[data-activity-gate]').click();
  assert.equal(gates, 1);
  $('.ra-message').click();
  assert.ok($('.ra-sheet'));
  render({ ...view, run: { id: 'history' }, past: true, rows: [] }, actions);
  assert.equal($('.ra-sheet'), null);
  assert.equal($('[data-activity-gate]'), null);
  assert.match(textOf($('.ra-tools')), /Read only/);
  assert.match(textOf($('.ra-empty')), /No activity/);
  assert.deepEqual(errors, []);
});

test('The event list, avatar, raw step id and translated labels survive a completed machine step', () => {
  const { $, render, errors } = activity();
  const machine = { id: 'one', kind: 'machine', step: 'test_ids', stepName: 'Test IDs', text: 'Checking', testCommand: 'npm test', stallMin: 5, calls: [], start: 3, status: 'running' };
  const view = { run: { id: 'live' }, rows: [machine] };
  render(view);
  const list = $('.ra-times');
  list.open = true;
  const face = $('.ra-face');
  const line = $('[data-testid="runchat-orchestrator-message"]');
  assert.match(textOf(line), /npm test/);
  assert.match(textOf(line), /nothing moves/);
  assert.ok($('[data-ra-start]'));
  machine.counts = { failed: 3 };
  machine.end = 9;
  machine.status = 'failed';
  machine.failed = true;
  render(view);
  assert.ok($('.ra-times') === list && list.open);
  assert.ok($('.ra-face') === face);
  assert.equal(line.dataset.state, 'failed');
  assert.match(textOf(line), /3 failed/);
  assert.equal($('[data-ra-start]'), null);
  assert.match(textOf(list), /6ms/);
  assert.equal(textOf($('[data-testid="run-chat-step"]')), 'Test IDs');
  assert.match(textOf($('[data-testid="run-chat-fail"]')), /Test IDs failed/);
  assert.deepEqual(errors, []);
});
