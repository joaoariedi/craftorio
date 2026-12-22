// Diagnostics keeps the execution trail and the imported Oracle record scoped to the selected run.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const { createDom, textOf } = require('@craftorio/ui-kit/test/mini-dom');
const { withI18n } = require('@craftorio/shared/test/i18n-sandbox');
const { agentLabel, esc } = require('@craftorio/ui-kit/test/page-pieces');

function diagnostics(api = {}) {
  const { document, window, errors } = createDom();
  const $ = s => document.querySelector(s);
  document.body.innerHTML = '<div id="run-diagnostics"></div>';
  const inspected = [];
  const sandbox = withI18n({
    $, window, document, esc, agentLabel, timeOf: String, fmtNum: String, fmtDur: String, api,
    activityMachine() {}, StatusPill: require('@craftorio/ui-kit/status-pill'),
  });
  window.RunActivityModel = { build: view => view.rows };
  window.RunActivity = { inspect: m => inspected.push(m), close() {} };
  window.RunOverview = { snapshot: view => view.run, visitStatus: s => s.outcome || (s.status === 'done' ? 'success' : s.status) };
  window.RunTimeline = { render: () => '', bind() {}, close() {} };
  window.RunChatModel = require('../../views/runchat/run-chat-model');
  const context = vm.createContext(sandbox);
  for (const script of ['@craftorio/ui-kit/dialog.js', '@craftorio/ui-kit/question.js', '../../views/run/run-metrics.js', '../../views/run/run-diagnostics.js']) {
    vm.runInContext(fs.readFileSync(require.resolve(script), 'utf8'), context);
  }
  sandbox.RunMetrics = window.RunMetrics;
  return { $, document, errors, inspected, ...window.RunDiagnostics };
}

const run = id => ({ id, mock: true, finishedAt: 5000, steps: [] });

test('A retried visit opens only the turns from the chosen visit, including delegated work', () => {
  const { $, render, document, inspected, errors } = diagnostics();
  const steps = [1, 2].map(visit => ({ step: 'develop', visit, ts: 1000 * visit, durationMs: 900, type: 'agent', status: visit === 1 ? 'failed' : 'done' }));
  const rows = [1, 2, 2].map((visit, i) => ({ id: 'turn:' + i, agent: 'developer', step: 'develop', visit, start: 1000 * visit + i }));
  const view = { run: { ...run('test'), steps }, events: [], rows };
  render(view);
  const first = $('[data-rd-step="0"]');
  assert.ok(first.querySelector('[data-status="failed"]'));
  first.click();
  assert.equal(inspected[0], rows[0]);
  $('[data-rd-step="1"]').click();
  assert.equal(document.querySelectorAll('[data-rd-turn]').length, 2);
  $('[data-rd-turn="1"]').click();
  assert.equal(inspected[1], rows[2]);
  assert.deepEqual(errors, []);
});

test('A machine visit shows recorded exit status and protects public analysis from markup injection', () => {
  const { $, render, close, errors } = diagnostics();
  const step = { step: 'suite', type: 'suite', visit: 1, ts: 1, durationMs: 10, status: 'failed' };
  const events = [
    { type: 'step.finished', step_id: 'suite', ts: 11, output: { exit_code: 42, secret: 'private' } },
    { type: 'oracle.gate_analysis', ts: 12, text: '<img src=x> Analysis' },
  ];
  const rows = [{ kind: 'machine', id: 'step:suite', text: '4 tests failed', step: 'suite', visit: 1, testCommand: 'npm test' }];
  render({ run: { ...run('a'), steps: [step] }, events, rows });
  $('[data-rd-step]').click();
  assert.match(textOf($('[role="dialog"]')), /42/);
  assert.match(textOf($('[role="dialog"]')), /4 tests failed/);
  assert.match(textOf($('[role="dialog"]')), /npm test/);
  assert.doesNotMatch(textOf($('[role="dialog"]')), /private/);
  assert.match(textOf($('.rd-stream')), /Analysis/);
  assert.equal($('.rd-stream img'), null);
  close();
  assert.equal($('[role="dialog"]'), null);
  assert.deepEqual(errors, []);
});

// #822: the dialog a visit opens says what its row says
test('#822 A visit that routed on a failure reads the same in its row and in its dialog', () => {
  const { $, render, errors } = diagnostics();
  const step = { step: 'ci', type: 'agent', visit: 1, ts: 1, durationMs: 10, status: 'done', outcome: 'failed' };
  render({ run: { ...run('ci'), steps: [step] }, events: [], rows: [] });
  assert.ok($('[data-rd-step="0"] [data-status="failed"]'));
  $('[data-rd-step="0"]').click();
  const pill = $('[role="dialog"] [data-testid="status-label"]');
  assert.equal(pill.getAttribute('data-status'), 'failed');
  assert.deepEqual(errors, []);
});

test('Reviews are fetched once on completion and late responses cannot cross into another run', async () => {
  const requests = [];
  const { $, render } = diagnostics({ oracleHistory: () => new Promise(resolve => requests.push(resolve)) });
  const view = { run: run('alpha'), events: [], rows: [] };
  render(view);
  view.events.push({ type: 'log' });
  render(view);
  assert.equal(requests.length, 1);
  render({ run: run('beta'), events: [], rows: [] });
  const review = { kind: 'review', role: 'oracle', runId: 'alpha', text: 'Other run' };
  requests[1]([review, { ...review, runId: 'beta', text: 'Current run', tasks: [{ task: 'Check', status: 'done', evidence: 'Proof' }] }]);
  await new Promise(resolve => setImmediate(resolve));
  requests[0]([review]);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(textOf($('.rd-stream')), /Current run/);
  assert.match(textOf($('.rd-stream')), /Proof/);
  assert.doesNotMatch(textOf($('.rd-stream')), /Other run/);
});

test('Hydrating another execution clears the prior run and never offers a live question', () => {
  const { $, render } = diagnostics({ askOracleQuestion() { throw new Error('Unexpected request'); } });
  render({ run: run('old'), events: [{ type: 'oracle.gate_analysis', text: 'Analysis' }], rows: [] });
  assert.match(textOf($('#run-diagnostics')), /Analysis/);
  render({ run: { id: 'new', status: 'loading' } });
  assert.equal(textOf($('#run-diagnostics')), '');
});

test('The decision record shares the conversation viewport before the first question and after a refresh', () => {
  const { $, render } = diagnostics({ askOracleQuestion() { throw new Error('Unexpected request'); } });
  const view = { run: { ...run('live'), mock: false }, events: [{ type: 'oracle.gate_analysis', text: 'Analysis' }], rows: [] };
  render(view);
  const stream = $('.question-balloons .rd-stream');
  assert.match(textOf(stream), /Analysis/);
  assert.equal($('.question-balloons').hidden, false);
  const input = $('.question-ask-input');
  input.value = 'Draft';
  view.events.push({ type: 'oracle.gate_analysis', text: 'Update' });
  render(view);
  assert.match(textOf(stream), /Update/);
  assert.equal($('.question-ask-input').value, 'Draft');
  assert.equal($('.question-balloons .question-ask-input'), null);
});
