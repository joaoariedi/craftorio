const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, settle } = require('@craftorio/ui-kit/test/agent-chat-page-harness');

const RUN = '20261201-130000-rvw00206';
const T0 = Date.parse('2026-12-01T13:00:00.000Z');
const at = (s) => new Date(T0 + s * 1000).toISOString();
let seq = 0;
const evOf = (runId) => (o) => ({ seq: ++seq, run_id: runId, ...o });
const started = (ev) => ev({ type: 'workflow.started', ts: at(0), workflow: 'feature', file: 'feature.yaml', inputs: { task: 'Review fixes' }, mock: true });

async function openPage(runs, api = {}) {
  const page = await loadPage({ api: { listRuns: async () => ({ runs: [] }), ...api } });
  const open = async runId => {
    page.sandbox.__events = runs[runId];
    page.run('state.runId = __events[0].run_id; state.runs.set(state.runId, newRunView()); for (const e of __events) applyRunEvent(selectedView(), e)');
    page.sandbox.openRunChat({ runId, workflow: 'feature', running: true });
    await settle(20);
  };
  const emit = async (runId, o) => {
    for (const fn of page.handlers.onEvent || []) fn({ run_id: runId, seq: ++seq, ...o });
    await settle(20);
    page.run("PrMonitorCard.renderRun(selectedView())");
  };
  return { page, open, emit, box: () => page.$('#run-pr-monitor') };
}
// ---------------------------------------------------------------- the PR card (#811)
const URL = 'https://github.com/acme/app/pull/42';
const T1 = { id: 't1', kind: 'comment', author: 'alice', file: 'src/list.js', line: 12, url: `${URL}#discussion_r5001`, body: 'Rename this.', trusted: true };
const C1 = { id: 'c1', kind: 'ci_failed', author: null, file: null, line: null, url: 'https://github.com/acme/app/actions/runs/1/job/2', body: 'lint', trusted: true };
const monitor = (s, requests, extra = {}) => ({
  type: 'pr.monitor', step_id: 'pr_monitor', ts: at(s), url: URL, number: 42, state: 'failing', checked_at: at(s), head: 'h1',
  ci: { status: 'failed', failed: ['lint'] }, review: { status: 'changes_requested', by: ['alice'] }, conflicts: { status: 'none' },
  comments: { unanswered: 1 }, result: { ready: false, blockers: ['CI failed (lint)', 'changes requested by alice'] },
  merge_options: { merge: false, bypass: false, close: true, blockers: ['ci_failed', 'changes_requested'], ignores: [] },
  requests, ...extra,
});
const card = (box) => box.querySelector('.pr-monitor');
const boxFor = (box, id) => card(box)?.querySelector(`input[data-pr-request="${id}"]`) || null;

test('#206 review: after "Ask for a fix" the card the pr.fix event updates shows its requests unchecked and the note empty', async () => {
  const ev = evOf(RUN);
  const { page, open, emit, box } = await openPage(
    { [RUN]: [started(ev), ev(monitor(1, [T1, C1]))] },
    { askRunPrFix: async () => ({ queued: true }) },
  );
  await open(RUN);
  assert.ok(card(box()), 'the PR card is in the Run screen');
  boxFor(box(), 't1').click();
  const note = card(box()).querySelector('textarea.pr-fix-note');
  note.value = 'Also rename the test.';
  note.dispatchEvent(new page.sandbox.InputEvent('input', { bubbles: true }));
  const ask = card(box()).querySelector('[data-testid="pr-ask-fix"]');
  assert.equal(ask?.disabled, false, 'Ask for a fix is enabled by the draft');
  ask.click();
  await settle(10);
  assert.equal(page.callsTo('askRunPrFix').length, 1, 'the fix was asked');
  await emit(RUN, { type: 'pr.fix', step_id: 'pr_monitor', ts: at(30), url: URL, round: 1, status: 'requested', ids: ['t1'] });
  await emit(RUN, { type: 'pr.fix', step_id: 'pr_monitor', ts: at(60), url: URL, round: 1, status: 'fixed', ids: ['t1'], commit: 'abc1234' });
  assert.match(card(box()).querySelector('.pr-fix-round').textContent, /abc1234/);
  const checked = [...card(box()).querySelectorAll('input[data-pr-request]')].filter((b) => b.checked).map((b) => b.dataset.prRequest);
  assert.deepEqual(checked, [], 'no request is left checked after the fix was asked');
  assert.equal(card(box()).querySelector('textarea.pr-fix-note')?.value, '', 'the note is empty again');
});

test('#206 review: a read that reorders the requests leaves checked only the request in the draft', async () => {
  const ev = evOf(RUN);
  const { open, emit, box } = await openPage({ [RUN]: [started(ev), ev(monitor(1, [T1, C1]))] });
  await open(RUN);
  boxFor(box(), 't1').click();
  assert.equal(boxFor(box(), 't1')?.checked, true);
  // a new read: the same requests in another order (CI first), the card changes
  await emit(RUN, monitor(40, [C1, T1], { head: 'h2' }));
  assert.equal(card(box()).querySelector('input[data-pr-request]').dataset.prRequest, 'c1');
  assert.equal(boxFor(box(), 'c1')?.checked, false, 'the request outside the draft is not checked');
  assert.equal(boxFor(box(), 't1')?.checked, true, 'the drafted request stays checked');
});

const { activity } = require('./run-chat-harness');

test('#206 Activity follows a burst ending with workflow.finished when already at the bottom', () => {
  const { box, emit } = activity([started(evOf(RUN))]);
  Object.assign(box, { scrollTop: 600, scrollHeight: 1000, clientHeight: 400 });
  box.onscroll();
  emit({ type: 'approval.requested', approval_id: 'gate', step_id: 'review', message: 'Ready?' }, { type: 'workflow.finished', status: 'success' });
  assert.equal(box.scrollTop, box.scrollHeight);
});

test('#206 Activity leaves a reader in place on completion until Jump to latest', () => {
  const { $, box, emit } = activity([started(evOf(RUN))]);
  Object.assign(box, { scrollTop: 90, scrollHeight: 1000, clientHeight: 400 });
  box.onscroll();
  emit({ type: 'workflow.finished', status: 'success' });
  assert.equal(box.scrollTop, 90);
  assert.equal($('.ra-latest').hidden, false);
  $('.ra-latest').click();
  assert.equal(box.scrollTop, box.scrollHeight);
});

test('#206 a second run with the same turn id gets its own speaker and avatar', () => {
  const turn = { type: 'session.message_sent', step_id: 'develop', session_id: 's1', turn: 1, session: { agent: 'developer' } };
  const { $, view, emit } = activity([turn]);
  const first = $('.ra-face');
  view.events = [{ ...turn, session: { agent: 'reviewer' } }];
  view.run.id = 'next';
  emit();
  assert.ok(first !== $('.ra-face'));
  assert.equal($('.ra-agent').dataset.agent, 'reviewer');
});
