// #645: a run waiting for its turn to test on this computer says its place in the line and who is ahead, on
// the Roadmap (a running item's line, through the light backlog:state, and the base check's line) and in the
// run's chat. The wait is `run.suiteWait` { holder, place, ahead } (packages/engine/engine/suite-slot.js);
// backlog-roadmap.js runs in its sandbox with backlog-live.js beside it, as the app does.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const I18n = require('@craftorio/shared/i18n');
const H = require('../roadmap-status-helpers');
const { RunChatModel } = require('../../views/runchat/run-chat-model');

const ALL = { showAll: true, since: 'total' };
const WAIT = { holder: 'run-a', place: 3, ahead: ['run-b', 'run-c'] };

function loaded() {
  const { R, sandbox } = H.loadRoadmap();
  vm.runInContext(H.read('views', 'backlog', 'backlog-live.js'), sandbox);
  return { R, L: sandbox.window.BacklogLive };
}

function shown(suiteWait) {
  const start = H.NOW - 5 * H.MIN;
  const progress = [{ step: 'suite', visit: 1, status: 'running', type: 'suite', startedAt: H.iso(start), agents: [] }];
  const item = { ...H.item('a', 'running', 1, 'Issue 1'), runId: 'run-x', runs: ['run-x'], run: H.run({ status: 'running', startedAt: H.iso(start), progress, suiteWait }) };
  return {
    roadmap: { state: 'running', updatedAt: H.iso(start), stages: [{ id: 's1', name: '', note: '', items: [item] }] },
    issues: [{ number: 1, title: 'Issue 1', labels: [] }],
  };
}

test('#645 the light backlog:state carries a run\'s wait, and a live reload shows it and drops it', () => {
  const { R } = loaded();
  const { backlogState } = require('@craftorio/engine/domains/backlog/backlog');
  const light = (wait) => backlogState({ projectId: 'p1', ...shown(wait) });
  const waitOf = (data) => data.roadmap.stages[0].items[0].run.suiteWait;
  const base = { ...shown(null) };
  base.roadmap.shape = light(null).roadmap.shape;
  assert.equal(light(WAIT).roadmap.shape, base.roadmap.shape, 'a wait is no edit of the stages');
  const waiting = R.mergeState(base, light(WAIT));
  assert.deepEqual(JSON.parse(JSON.stringify(waitOf(waiting))), WAIT);
  assert.equal(waitOf(R.mergeState(waiting, light(null))), null);
});

test('#645 a running item says its place in the line and who is ahead', () => {
  const { R } = loaded();
  const html = (wait) => R.html(shown(wait), ALL);
  assert.match(html(WAIT), /waiting for the suite slot \(run run-a has it\): place 3 in line, after run-b, run-c/);
  assert.doesNotMatch(html(null), /waiting for the suite slot/);
});

test('#645 the base check says its place in the line; a state without one reads as before', () => {
  const { L } = loaded();
  const html = (c) => L.baseCheckHtml({ status: 'waiting', ...c }, () => '10:00');
  assert.match(html(WAIT), /waiting for the suite slot \(run run-a has it\): place 3 in line, after run-b, run-c/);
  assert.match(html({ holder: 'run-a', place: 1, ahead: [] }), /\(run run-a has it\): next in line/);
  assert.match(html({ holder: 'run-a' }), />waiting for the suite slot</);
});

test('#645 the run\'s chat follows the place as it changes, in the interface language', (t) => {
  I18n.setLanguage('pt-BR');
  t.after(() => I18n.setLanguage('en'));
  const m = new RunChatModel();
  const params = { step: 'suite', holder: 'run-a', pid: 9 };
  m.apply({ seq: 1, type: 'workflow.started', run_id: 'r1', workflow: 'feature' });
  m.apply({ seq: 2, type: 'step.started', step_id: 'suite', visit: 1, step_type: 'suite', agent: null });
  m.apply({ seq: 3, type: 'log', level: 'info', kind: 'suite_slot', step_id: 'suite', message: 'suite: waiting', message_key: 'engine.suite_slot_waiting', message_params: { ...params, place: 2, ahead: 'run-b' } });
  const [it] = m.items.filter((i) => i.kind === 'orchestrator');
  assert.equal(it.waitingReason, 'suite: aguardando o slot da suíte (execução run-a, pid 9): 2º da fila, depois de run-b');
  m.apply({ seq: 4, type: 'log', level: 'info', kind: 'suite_slot', step_id: 'suite', message: 'suite: waiting', message_key: 'engine.suite_slot_waiting_next', message_params: { ...params, holder: 'run-b' } });
  assert.deepEqual([it.state, it.waitingReason], ['waiting', 'suite: aguardando o slot da suíte (execução run-b, pid 9): próximo da fila']);
});
