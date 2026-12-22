// #741 the run whose interview is on screen (DocsInterview.shownRunId, reported to the engine through
// reportNotifyContext as docRunId): the same run's document opened again (from the run queue) is not a leave, so the
// engine sends no nudge; leaving for the list is. Seam: the page part of docs-interview.js (controller, its clear(nextRunId))
// in a vm sandbox, as docs-interview-reconcile-333.test.js loads it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FILE = path.join(__dirname, '..', '..', 'views', 'docs', 'docs-interview.js');
const QUESTIONS = [{ id: 'pain', q: 'What hurts?', options: [{ id: 'a', label: 'A', recommended: true }, { id: 'b', label: 'B' }] }];

function page() {
  const box = { hidden: true, innerHTML: '', dataset: {}, addEventListener() {}, classList: { toggle() {} } };
  const reports = { count: 0 };
  const sandbox = {
    structuredClone, console, localStorage: undefined,
    esc: (s) => String(s),
    t: (k, p) => (p ? `${k} ${JSON.stringify(p)}` : k),
    api: { runEvents: async () => [] },
    document: { querySelector: (sel) => (sel === '#docs-interview-box' ? box : null) },
    DocsRun: { RUN_ENDED: ['run.finished', 'run.failed', 'run.cancelled'] },
    DocsPanels: { nextStepBar: () => '' },
    reportNotifyContext: () => { reports.count += 1; },
  };
  sandbox.window = sandbox;
  vm.runInNewContext(fs.readFileSync(FILE, 'utf8'), sandbox);
  return { m: sandbox.DocsInterview, reports };
}

function interviewOnScreen() {
  const { m, reports } = page();
  const docs = { open: null, projectId: 'p' };
  const c = m.controller({ docs, renderGate() {}, error() {}, reload: async () => {} });
  const o = { runId: 'r1', item: 'i1', doc: 'intent', data: { source: { markdown: '# x\n' } }, events: [], messages: [], problems: [], gate: null };
  docs.open = o;
  c.event(o, { type: 'step.finished', step_id: 'interview', output: { understanding: 'U1', questions: QUESTIONS } });
  c.render(o);
  return { m, c, reports };
}

test('#741 the interview on screen is reported as the shown run', () => {
  const { m, reports } = interviewOnScreen();
  assert.deepEqual([m.shownRunId(), reports.count > 0], ['r1', true]);
});

test('#741 clear(runId) with the run already shown (its document opened again) keeps it shown and reports nothing', () => {
  const { m, c, reports } = interviewOnScreen();
  const before = reports.count;
  c.clear('r1');
  assert.deepEqual([m.shownRunId(), reports.count], ['r1', before]);
});

test('#741 clear() with no run (the list) drops the shown run and reports the change', () => {
  const { m, c, reports } = interviewOnScreen();
  const before = reports.count;
  c.clear();
  assert.deepEqual([m.shownRunId(), reports.count], [null, before + 1]);
});

test('#741 clear(another run) is a leave: the shown run goes and the change is reported', () => {
  const { m, c, reports } = interviewOnScreen();
  const before = reports.count;
  c.clear('r2');
  assert.deepEqual([m.shownRunId(), reports.count], [null, before + 1]);
});
