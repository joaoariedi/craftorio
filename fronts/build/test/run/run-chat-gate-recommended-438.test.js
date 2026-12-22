// #438 Activity delegates live choices to the shared run gate panel.
const test = require('node:test');
const assert = require('node:assert/strict');
const { withRegistries } = require('@craftorio/ui-kit/test/page-registries');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { withI18n } = require('@craftorio/shared/test/i18n-sandbox');
const { RunChatModel } = require('../../views/runchat/run-chat-model');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const appSrc = ['dom.js', 'page-state.js', 'view-registry.js', 'app.js'].map((f) => fs.readFileSync(path.join(ROOT, 'packages', 'ui-kit', f), 'utf8')).join('\n');
const gateSrc = fs.readFileSync(path.join(ROOT, 'packages', 'ui-kit', 'gate-panel.js'), 'utf8');

const RUN_ID = '20261207-100000-abcd1234';
const SHAPE = {
  what: 'The build ran out of disk space twice.',
  recommend: { option: 'stop', reason: 'the same error came back after the fix round.' },
  options: [
    { id: 'go_on', label: 'Go on anyway', consequence: 'the tests run on a red build.' },
    { id: 'retry', label: 'Retry the build', consequence: 'the build runs again on the same branch.' },
    { id: 'stop', label: 'Stop the run', consequence: 'the run ends and the branch keeps the work.' },
  ],
  details: ['Error: ENOSPC', 'Rounds: 2 of 2'],
};
const CHOICES = [{ id: 'go_on', label: 'Go on anyway' }, { id: 'retry', label: 'Retry the build' }, { id: 'stop', label: 'Stop the run' }];
const BRIEF = { headline: 'The build ran out of disk space twice.', body: '', recommendation: { source: 'workflow', answer: 'stop', label: 'Stop the run', reason: 'the same error came back after the fix round.' }, options: [] };

test('#438 run chat model: the gate item keeps the shape approval.requested carries', () => {
  const m = new RunChatModel();
  m.apply({ seq: 0, type: 'workflow.started', run_id: RUN_ID, workflow: 'fixture', ts: '2026-12-07T10:00:00.000Z' });
  m.apply({ seq: 1, type: 'approval.requested', run_id: RUN_ID, approval_id: 'a1', step_id: 'build_failed', message: 'The build failed.', choices: CHOICES, brief: BRIEF, shape: SHAPE, ts: '2026-12-07T10:00:01.000Z' });
  const gate = m.items.find((i) => i.kind === 'gate');
  assert.ok(gate, 'a gate item');
  assert.deepEqual(JSON.parse(JSON.stringify(gate.shape ?? null)), SHAPE);
});

function gateHtmlOf() {
  const esc = /const esc = \(s\) => [^\n]+/.exec(appSrc)?.[0];
  assert.ok(esc, 'esc not found in app.js: the source moved');
  const sandbox = {
    state: { runs: new Map([[RUN_ID, { run: { run_id: RUN_ID, mock: true }, events: [] }]]) },
    document: { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null },
    api: {},
    chat: { live: true, runId: RUN_ID },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  withI18n(sandbox);
  withRegistries(sandbox); // scripts register into PageBoot and Actions at load (#245)
  vm.createContext(sandbox);
  vm.runInContext(esc, sandbox);
  vm.runInContext(gateSrc, sandbox);
  return g => sandbox.gateOptionsHtml(g, g.choices.map(c => ({ c, key: c.id, label: c.label })), c => 'data-choice="' + c.id + '"');
}

// each answer button of the html → [choice id, highlighted, recommended]
function buttonsOf(html) {
  return [...html.matchAll(/<button\b[^>]*>/g)].map((m) => m[0]).filter((b) => /data-choice="/.test(b)).map((b) => [
    /data-choice="([^"]*)"/.exec(b)[1],
    /class="[^"]*\bprimary\b[^"]*"/.test(b),
    /data-recommended="true"/.test(b),
  ]);
}

const item = () => ({
  id: 'g1', kind: 'gate', approvalId: 'a1', stepId: 'build_failed', ts: Date.parse('2026-12-07T10:00:01.000Z'),
  message: 'The build failed.', choices: CHOICES, feedback: null, brief: BRIEF, shape: SHAPE, supervisor: null, report: '',
});

test('#438 run gate: the recommended answer (Stop, the last) is the highlighted one, not the first', () => {
  const html = gateHtmlOf()(item());
  assert.deepEqual(buttonsOf(html).map(([id, primary]) => [id, primary]), [['go_on', false], ['retry', false], ['stop', true]]);
});

test('#438 run gate: only the recommended answer is marked data-recommended="true"', () => {
  const html = gateHtmlOf()(item());
  assert.deepEqual(buttonsOf(html).map(([id, , rec]) => [id, rec]), [['go_on', false], ['retry', false], ['stop', true]]);
});
